// orchestrator/model-proxy.ts — Model name case-restoration + thinking adaptation proxy
// 1. Claude Code CLI lowercases model names → proxy restores correct casing
// 2. Some models (MiniMax-M2.7) return "thinking" content blocks → proxy converts to "text"
// 3. GPT/Gemini/O-series and direct DeepSeek routes can bridge to chat/completions locally

import http from 'http';
import https from 'https';
import { Transform } from 'stream';
import { URL } from 'url';
import { loadMmsRoutes } from './mms-routes-loader.js';
import { getMmsRouteSource } from './mms-bundle.js';
import {
  applyAnthropicRequestCompat,
  adaptAnthropicToOpenAI,
  convertResponseToAnthropic,
} from './openai-bridge.js';
import { shouldUseOpenAiChatBridge } from './transport-routing.js';
import {
  applyProfileAuthHeaders,
  applyProfileBodyPatches,
  matchProfile,
  type ProviderProfileProtocol,
} from '../src/provider-profiles.js';
import { logToolInputRepair, repairToolInput } from './tool-input-repair.js';
import type { CacheTransportEvidence, CacheTransportEvidenceUsage } from './types.js';

type BridgeMode = 'direct' | 'openai-chat';

interface ModelMapping {
  correctName: string;
  baseUrl: string;
  apiKey: string;
  bridgeMode: BridgeMode;
  providerId?: string;
  profileId?: string;
  routeSource?: string;
  fallbackUsed?: boolean;
  fallbackReason?: string;
}

let proxyServer: http.Server | null = null;
let proxyPort = 0;
const caseMap = new Map<string, ModelMapping>();
const evidenceByModel = new Map<string, CacheTransportEvidence>();

function normalizeEvidenceUsage(usage: any): CacheTransportEvidenceUsage {
  const promptDetails = usage?.prompt_tokens_details;
  return {
    input_tokens: Number(usage?.input_tokens ?? usage?.prompt_tokens ?? 0) || 0,
    output_tokens: Number(usage?.output_tokens ?? usage?.completion_tokens ?? 0) || 0,
    cache_read_input_tokens: Number(usage?.cache_read_input_tokens ?? usage?.cache_read_tokens ?? 0) || 0,
    cache_creation_input_tokens: Number(usage?.cache_creation_input_tokens ?? usage?.cache_creation_tokens ?? 0) || 0,
    cached_tokens: Number(
      usage?.cached_tokens
      ?? usage?.cache_tokens
      ?? usage?.cache_read_tokens
      ?? (promptDetails && typeof promptDetails === 'object' ? promptDetails.cached_tokens : 0)
      ?? 0,
    ) || 0,
  };
}

function requestPathFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return '';
  }
}

function recordProxyEvidence(mapping: ModelMapping, protocol: CacheTransportEvidence['protocol'], requestUrl: string, usage: any): void {
  const evidence: CacheTransportEvidence = {
    schema: 'cache_transport_evidence.v1',
    model: mapping.correctName,
    provider_id: mapping.providerId || '',
    protocol,
    request_url: requestUrl,
    request_path: requestPathFromUrl(requestUrl),
    route_source: mapping.routeSource || getMmsRouteSource(),
    provider_profile: mapping.profileId || '',
    fallback_used: Boolean(mapping.fallbackUsed),
    fallback_reason: mapping.fallbackReason || '',
    evidence_source: 'model_proxy',
    usage: normalizeEvidenceUsage(usage),
  };
  evidenceByModel.set(mapping.correctName.toLowerCase(), evidence);
}

export function consumeModelProxyEvidence(modelId: string): CacheTransportEvidence | undefined {
  const key = modelId.toLowerCase();
  const evidence = evidenceByModel.get(key);
  if (evidence) evidenceByModel.delete(key);
  return evidence;
}

function needsThinkingCompatibilityShim(modelId: string): boolean {
  return /^(minimax|deepseek)/i.test(modelId);
}

export function getModelProxyPort(): number {
  return proxyPort;
}

export function isModelProxyRunning(): boolean {
  return proxyServer !== null && proxyPort > 0;
}

function isGatewayFamilyModel(modelId: string): boolean {
  return /^(gpt-|gemini-|o[134]-|deepseek)/i.test(modelId);
}

export function inferProxyBridgeMode(modelId: string, baseUrl: string, route?: Record<string, any>): BridgeMode {
  if (!isGatewayFamilyModel(modelId)) return 'direct';
  return shouldUseOpenAiChatBridge(modelId, baseUrl, route) ? 'openai-chat' : 'direct';
}

export function resolveProxyTargetUrl(baseUrl: string, requestPath: string): string {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const url = new URL(normalizedBase);
  const requestUrl = new URL(
    requestPath.startsWith('/') ? requestPath : `/${requestPath}`,
    'http://model-proxy.local',
  );
  const normalizedPath = requestUrl.pathname;
  const basePath = url.pathname.replace(/\/$/, '');

  let finalPath = normalizedPath;
  if (basePath && basePath !== '/') {
    finalPath = basePath.endsWith('/v1') && normalizedPath.startsWith('/v1/')
      ? `${basePath}${normalizedPath.slice(3)}`
      : `${basePath}${normalizedPath}`;
  }

  url.pathname = finalPath;
  url.search = requestUrl.search;
  return url.toString();
}

export function registerModelProxyRoute(
  modelId: string,
  baseUrl: string,
  apiKey: string,
  bridgeMode: BridgeMode = inferProxyBridgeMode(modelId, baseUrl),
  providerId = '',
  profileId = '',
  wireModelId = modelId,
  fallbackUsed = false,
  fallbackReason = '',
  routeSource = getMmsRouteSource(),
): void {
  const correctName = wireModelId.trim() || modelId;
  const mapping = {
    correctName,
    baseUrl,
    apiKey,
    bridgeMode,
    providerId,
    profileId,
    routeSource,
    fallbackUsed,
    fallbackReason,
  };
  caseMap.set(modelId.toLowerCase(), mapping);
  caseMap.set(correctName.toLowerCase(), mapping);
}

function buildCaseMap(): void {
  caseMap.clear();
  const table = loadMmsRoutes();
  if (!table) return;

  for (const [modelId, route] of Object.entries(table.routes)) {
    if (modelId.startsWith('claude-')) continue;
    const profile = matchProfile(
      modelId,
      route.anthropic_base_url || route.openai_base_url,
      route.provider_id,
      '',
      route,
    );
    const prefersAnthropic = profile?.protocol_preference === 'anthropic_first'
      || profile?.protocol_preference === 'anthropic_messages';
    const baseUrl = (prefersAnthropic
      ? (route.anthropic_base_url || route.openai_base_url)
      : (route.openai_base_url || route.anthropic_base_url)) || '';
    if (!baseUrl) continue;
    registerModelProxyRoute(
      modelId,
      baseUrl,
      route.api_key,
      prefersAnthropic && route.anthropic_base_url
        ? 'direct'
        : inferProxyBridgeMode(modelId, baseUrl, route),
      route.provider_id,
      profile?.profileId || '',
      route.model_id || modelId,
      false,
      '',
      route.route_source || getMmsRouteSource(),
    );
  }
}

// ── Thinking → Text adaptation ──
// Converts "thinking" content blocks to "text" so Claude Code SDK can parse them.
// Works on both streaming (SSE line-by-line) and non-streaming (full JSON) responses.

function adaptThinkingLine(line: string): string {
  if (!line.includes('thinking')) return line;

  // SSE content_block_start: {"type":"thinking"} → {"type":"text"}
  // Also handle "thinking":"..." → "text":"..."
  return line
    .replace(/"type"\s*:\s*"thinking_delta"/g, '"type":"text_delta"')
    .replace(/"type"\s*:\s*"thinking"/g, '"type":"text"')
    .replace(/"thinking"\s*:\s*"/g, '"text":"')
    .replace(/"signature"\s*:\s*"[^"]*"\s*,?\s*/g, '');
}

function logAnthropicCacheUsage(modelId: string, payload: any): CacheTransportEvidenceUsage | undefined {
  const usage = payload?.usage;
  if (!usage || typeof usage !== 'object') return undefined;
  const normalized = normalizeEvidenceUsage(usage);
  if (!('cache_read_input_tokens' in usage) && !('cache_creation_input_tokens' in usage)) return normalized;
  const cacheRead = Number(usage.cache_read_input_tokens || 0);
  const cacheCreated = Number(usage.cache_creation_input_tokens || 0);
  console.error(
    `[hive] anthropic cache model=${modelId || '(unknown)'}`
    + ` cache_read_input_tokens=${cacheRead}`
    + ` cache_creation_input_tokens=${cacheCreated}`,
  );
  return normalized;
}

function logAnthropicCacheUsageFromLine(modelId: string, line: string): CacheTransportEvidenceUsage | undefined {
  if (!line.startsWith('data:')) return undefined;
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return undefined;
  try {
    return logAnthropicCacheUsage(modelId, JSON.parse(data));
  } catch {
    // Ignore partial/vendor-specific SSE payloads.
    return undefined;
  }
}

function createAnthropicResponseTransform(
  modelId: string,
  adaptThinking: boolean,
  onUsage?: (usage: CacheTransportEvidenceUsage) => void,
): Transform {
  let buffer = '';
  return new Transform({
    transform(chunk, _encoding, callback) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      // Keep last incomplete line in buffer
      buffer = lines.pop() || '';

      for (const line of lines) {
        const usage = logAnthropicCacheUsageFromLine(modelId, line);
        if (usage) onUsage?.(usage);
        this.push((adaptThinking ? adaptThinkingLine(line) : line) + '\n');
      }
      callback();
    },
    flush(callback) {
      if (buffer) {
        const usage = logAnthropicCacheUsageFromLine(modelId, buffer);
        if (usage) onUsage?.(usage);
        this.push(adaptThinking ? adaptThinkingLine(buffer) : buffer);
      }
      callback();
    },
  });
}

function adaptNonStreamingResponse(body: string): string {
  try {
    const parsed = JSON.parse(body);
    if (!parsed.content || !Array.isArray(parsed.content)) return body;

    let changed = false;
    for (const block of parsed.content) {
      if (block.type === 'thinking') {
        block.type = 'text';
        if (block.thinking !== undefined) {
          block.text = block.thinking;
          delete block.thinking;
        }
        delete block.signature;
        changed = true;
      }
    }
    return changed ? JSON.stringify(parsed) : body;
  } catch {
    return body;
  }
}

function estimateAnthropicInputTokens(body: any): number {
  const raw = JSON.stringify({
    system: body?.system || '',
    messages: body?.messages || [],
    tools: body?.tools || [],
  });
  return Math.max(1, Math.ceil(raw.length / 4));
}

function extractThinkingEnabled(body: any): boolean | undefined {
  const type = typeof body?.thinking?.type === 'string' ? body.thinking.type.toLowerCase() : '';
  if (type === 'enabled') return true;
  if (type === 'disabled') return false;
  return undefined;
}

function extractReasoningEffort(body: any): string | undefined {
  return typeof body?.reasoning_effort === 'string'
    ? body.reasoning_effort
    : typeof body?.output_config?.effort === 'string'
      ? body.output_config.effort
      : typeof body?.reasoning?.effort === 'string'
        ? body.reasoning.effort
        : undefined;
}

function applyProfileRequestCompat(
  body: any,
  headers: Record<string, string>,
  mapping: ModelMapping,
  protocol: ProviderProfileProtocol,
): void {
  applyProfileBodyPatches(body, {
    protocol,
    providerId: mapping.providerId,
    profileId: mapping.profileId,
    baseUrl: mapping.baseUrl,
    modelName: mapping.correctName,
    thinkingEnabled: extractThinkingEnabled(body),
    reasoningEffort: extractReasoningEffort(body),
  });
  applyProfileAuthHeaders(headers, {
    protocol,
    apiKey: mapping.apiKey,
    providerId: mapping.providerId,
    profileId: mapping.profileId,
    baseUrl: mapping.baseUrl,
    modelName: mapping.correctName,
  });
}

function normalizeSystemBlock(block: unknown): any {
  return typeof block === 'string' ? { type: 'text', text: block } : block;
}

function ensureAnthropicSystemCacheControl(body: any): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  if (typeof body.system === 'string') {
    if (!body.system) return;
    body.system = [{
      type: 'text',
      text: body.system,
      cache_control: { type: 'ephemeral' },
    }];
    return;
  }
  if (!Array.isArray(body.system) || body.system.length === 0) return;

  body.system = body.system.map(normalizeSystemBlock);
  const target = [...body.system]
    .reverse()
    .find((block: any) => block && typeof block === 'object' && !Array.isArray(block) && (!block.type || block.type === 'text'));
  if (target && !target.cache_control) {
    target.cache_control = { type: 'ephemeral' };
  }
}

function writeAnthropicStream(res: http.ServerResponse, payload: any): void {
  const chunks: string[] = [];
  chunks.push('event: message_start\n');
  chunks.push(`data: ${JSON.stringify({
    type: 'message_start',
    message: {
      id: `msg_proxy_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: payload.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: payload.usage?.input_tokens || 0,
        output_tokens: 0,
      },
    },
  })}\n\n`);

  const blocks = Array.isArray(payload.content) ? payload.content : [];
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'text') {
      chunks.push('event: content_block_start\n');
      chunks.push(`data: ${JSON.stringify({
        type: 'content_block_start',
        index,
        content_block: {
          type: 'text',
          text: '',
        },
      })}\n\n`);
      chunks.push('event: content_block_delta\n');
      chunks.push(`data: ${JSON.stringify({
        type: 'content_block_delta',
        index,
        delta: {
          type: 'text_delta',
          text: block.text || '',
        },
      })}\n\n`);
      chunks.push('event: content_block_stop\n');
      chunks.push(`data: ${JSON.stringify({ type: 'content_block_stop', index })}\n\n`);
      continue;
    }

    if (block.type === 'tool_use') {
      chunks.push('event: content_block_start\n');
      chunks.push(`data: ${JSON.stringify({
        type: 'content_block_start',
        index,
        content_block: {
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: block.input || {},
        },
      })}\n\n`);
      chunks.push('event: content_block_stop\n');
      chunks.push(`data: ${JSON.stringify({ type: 'content_block_stop', index })}\n\n`);
    }
  }

  chunks.push('event: message_delta\n');
  chunks.push(`data: ${JSON.stringify({
    type: 'message_delta',
    delta: {
      stop_reason: payload.stop_reason || 'end_turn',
      stop_sequence: null,
    },
    usage: {
      output_tokens: payload.usage?.output_tokens || 0,
    },
  })}\n\n`);
  chunks.push('event: message_stop\n');
  chunks.push('data: {"type":"message_stop"}\n\n');

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  res.end(chunks.join(''));
}

function emitSseEvent(res: http.ServerResponse, event: string, payload: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function mapOpenAiFinishReason(reason: string | null | undefined): string {
  return reason === 'tool_calls'
    ? 'tool_use'
    : reason === 'stop' || !reason
      ? 'end_turn'
      : reason;
}

interface ToolBridgeState {
  anthropicIndex: number;
  id: string;
  name: string;
  started: boolean;
  inputChunks: string[];
}

interface OpenAiBridgeState {
  model: string;
  nextIndex: number;
  textIndex: number | null;
  content: any[];
  toolCalls: Map<number, ToolBridgeState>;
  tools: any[];
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  stopReason: string;
}

function createOpenAiBridgeState(modelId: string, inputTokens = 0, tools: any[] = []): OpenAiBridgeState {
  return {
    model: modelId,
    nextIndex: 0,
    textIndex: null,
    content: [],
    toolCalls: new Map(),
    tools,
    inputTokens,
    outputTokens: 0,
    cachedTokens: 0,
    stopReason: 'end_turn',
  };
}

function ensureTextBlock(state: OpenAiBridgeState, res?: http.ServerResponse): number {
  if (state.textIndex !== null) return state.textIndex;
  const index = state.nextIndex++;
  state.textIndex = index;
  state.content[index] = { type: 'text', text: '' };
  if (res) {
    emitSseEvent(res, 'content_block_start', {
      type: 'content_block_start',
      index,
      content_block: {
        type: 'text',
        text: '',
      },
    });
  }
  return index;
}

function closeTextBlock(state: OpenAiBridgeState, res?: http.ServerResponse): void {
  if (state.textIndex === null) return;
  if (res) {
    emitSseEvent(res, 'content_block_stop', {
      type: 'content_block_stop',
      index: state.textIndex,
    });
  }
  state.textIndex = null;
}

function appendTextDelta(
  state: OpenAiBridgeState,
  text: string,
  res?: http.ServerResponse,
): void {
  if (!text) return;
  const index = ensureTextBlock(state, res);
  state.content[index].text += text;
  if (res) {
    emitSseEvent(res, 'content_block_delta', {
      type: 'content_block_delta',
      index,
      delta: {
        type: 'text_delta',
        text,
      },
    });
  }
}

function getOrCreateToolCall(
  state: OpenAiBridgeState,
  openAiIndex: number,
): ToolBridgeState {
  let entry = state.toolCalls.get(openAiIndex);
  if (!entry) {
    entry = {
      anthropicIndex: state.nextIndex++,
      id: `toolu_proxy_${Date.now()}_${openAiIndex}`,
      name: '',
      started: false,
      inputChunks: [],
    };
    state.toolCalls.set(openAiIndex, entry);
  }
  return entry;
}

function maybeStartToolCall(
  state: OpenAiBridgeState,
  entry: ToolBridgeState,
  res?: http.ServerResponse,
): void {
  if (entry.started || !entry.name) return;
  closeTextBlock(state, res);
  state.content[entry.anthropicIndex] = {
    type: 'tool_use',
    id: entry.id,
    name: entry.name,
    input: {},
  };
  entry.started = true;
  if (res) {
    emitSseEvent(res, 'content_block_start', {
      type: 'content_block_start',
      index: entry.anthropicIndex,
      content_block: {
        type: 'tool_use',
        id: entry.id,
        name: entry.name,
        input: {},
      },
    });
  }
}

function appendToolDelta(
  state: OpenAiBridgeState,
  openAiIndex: number,
  toolCallDelta: any,
  res?: http.ServerResponse,
): void {
  const entry = getOrCreateToolCall(state, openAiIndex);
  if (typeof toolCallDelta.id === 'string' && toolCallDelta.id) {
    entry.id = toolCallDelta.id;
  }
  if (typeof toolCallDelta.function?.name === 'string' && toolCallDelta.function.name) {
    entry.name = toolCallDelta.function.name;
  }
  maybeStartToolCall(state, entry, res);

  const argsChunk = typeof toolCallDelta.function?.arguments === 'string'
    ? toolCallDelta.function.arguments
    : '';
  if (!argsChunk) return;

  entry.inputChunks.push(argsChunk);
}

function finalizeToolCalls(state: OpenAiBridgeState, res?: http.ServerResponse): void {
  for (const entry of state.toolCalls.values()) {
    maybeStartToolCall(state, entry, res);
    const rawInput = entry.inputChunks.join('');
    let input: Record<string, unknown> = {};
    if (state.content[entry.anthropicIndex]) {
      try {
        const parsed = rawInput ? JSON.parse(rawInput) as unknown : {};
        input = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
      } catch {
        input = rawInput ? { raw: rawInput } : {};
      }
      const repaired = repairToolInput(entry.name, input, state.tools);
      logToolInputRepair(repaired.repair);
      state.content[entry.anthropicIndex].input = repaired.input;
      if (res && entry.started) {
        emitSseEvent(res, 'content_block_delta', {
          type: 'content_block_delta',
          index: entry.anthropicIndex,
          delta: {
            type: 'input_json_delta',
            partial_json: JSON.stringify(repaired.input),
          },
        });
      }
    }
    if (res && entry.started) {
      emitSseEvent(res, 'content_block_stop', {
        type: 'content_block_stop',
        index: entry.anthropicIndex,
      });
    }
  }
}

async function* iterateOpenAiSse(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    while (true) {
      const splitMatch = buffer.match(/\r?\n\r?\n/);
      const splitIndex = splitMatch ? splitMatch.index ?? -1 : -1;
      if (splitIndex < 0) break;
      const eventChunk = buffer.slice(0, splitIndex);
      buffer = buffer.slice(splitIndex + splitMatch![0].length);
      const dataLines = eventChunk
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      for (const dataLine of dataLines) {
        if (!dataLine) continue;
        if (dataLine === '[DONE]') {
          return;
        }
        yield JSON.parse(dataLine);
      }
    }
  }
}

async function bridgeOpenAIRequest(
  mapping: ModelMapping,
  parsedBody: any,
  requestPath: string,
  res: http.ServerResponse,
): Promise<void> {
  const compatibleBody = applyAnthropicRequestCompat(parsedBody);
  if (requestPath.includes('/count_tokens')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ input_tokens: estimateAnthropicInputTokens(compatibleBody) }));
    return;
  }

  const isStreaming = !!compatibleBody.stream;
  const adapted = adaptAnthropicToOpenAI(
    { ...compatibleBody, stream: true },
    mapping.baseUrl,
    mapping.apiKey,
  );
  const adaptedBody = JSON.parse(adapted.body);
  applyProfileRequestCompat(adaptedBody, adapted.headers, mapping, 'openai_chat');

  const response = await fetch(adapted.url, {
    method: 'POST',
    headers: adapted.headers,
    body: JSON.stringify(adaptedBody),
  });

  const rawText = !response.ok || !response.body || !(response.headers.get('content-type') || '').includes('text/event-stream')
    ? await response.text()
    : '';
  if (!response.ok) {
    recordProxyEvidence(mapping, 'openai_chat_completions', adapted.url, {});
    res.writeHead(response.status, { 'Content-Type': 'application/json' });
    res.end(rawText);
    return;
  }

  if (!response.body || rawText) {
    const parsedRaw = JSON.parse(rawText);
    const anthropicResult = convertResponseToAnthropic(parsedRaw, compatibleBody.tools || []);
    recordProxyEvidence(mapping, 'openai_chat_completions', adapted.url, parsedRaw?.usage || anthropicResult?.usage || {});
    if (isStreaming) {
      writeAnthropicStream(res, anthropicResult);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(anthropicResult));
    return;
  }

  const state = createOpenAiBridgeState(
    compatibleBody.model,
    estimateAnthropicInputTokens(compatibleBody),
    compatibleBody.tools || [],
  );
  if (isStreaming) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    emitSseEvent(res, 'message_start', {
      type: 'message_start',
      message: {
        id: `msg_proxy_${Date.now()}`,
        type: 'message',
        role: 'assistant',
        model: state.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: state.inputTokens,
          output_tokens: 0,
        },
      },
    });
  }

  for await (const chunk of iterateOpenAiSse(response.body)) {
    if (typeof chunk.model === 'string' && chunk.model) {
      state.model = chunk.model;
    }
    if (chunk.usage?.prompt_tokens) {
      state.inputTokens = chunk.usage.prompt_tokens;
    }
    if (chunk.usage?.completion_tokens) {
      state.outputTokens = chunk.usage.completion_tokens;
    }
    if (chunk.usage?.prompt_tokens_details?.cached_tokens) {
      state.cachedTokens = chunk.usage.prompt_tokens_details.cached_tokens;
    } else if (chunk.usage?.cached_tokens || chunk.usage?.cache_read_tokens) {
      state.cachedTokens = Number(chunk.usage.cached_tokens || chunk.usage.cache_read_tokens || 0);
    }

    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta || {};

    if (typeof delta.content === 'string' && delta.content) {
      appendTextDelta(state, delta.content, isStreaming ? res : undefined);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const toolCallDelta of delta.tool_calls) {
        appendToolDelta(
          state,
          typeof toolCallDelta.index === 'number' ? toolCallDelta.index : 0,
          toolCallDelta,
          isStreaming ? res : undefined,
        );
      }
    }

    if (choice.finish_reason) {
      state.stopReason = mapOpenAiFinishReason(choice.finish_reason);
    }
  }

  closeTextBlock(state, isStreaming ? res : undefined);
  finalizeToolCalls(state, isStreaming ? res : undefined);

  const anthropicResult = {
    content: state.content.filter(Boolean),
    model: state.model,
    stop_reason: state.stopReason,
    usage: {
      input_tokens: state.inputTokens,
      output_tokens: state.outputTokens,
      cached_tokens: state.cachedTokens,
    },
  };
  recordProxyEvidence(mapping, 'openai_chat_completions', adapted.url, {
    input_tokens: state.inputTokens,
    output_tokens: state.outputTokens,
    cached_tokens: state.cachedTokens,
  });

  if (isStreaming) {
    emitSseEvent(res, 'message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: anthropicResult.stop_reason,
        stop_sequence: null,
      },
      usage: {
        output_tokens: anthropicResult.usage.output_tokens,
      },
    });
    emitSseEvent(res, 'message_stop', { type: 'message_stop' });
    res.end();
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(anthropicResult));
}

function forwardRequest(
  targetUrl: string,
  apiKey: string,
  body: string,
  reqHeaders: http.IncomingHttpHeaders,
  isStreaming: boolean,
  adaptThinking: boolean,
  res: http.ServerResponse,
  profileContext?: {
    protocol: ProviderProfileProtocol;
    providerId?: string;
    profileId?: string;
    baseUrl: string;
    modelName: string;
    fallbackUsed?: boolean;
    fallbackReason?: string;
  },
): void {
  const url = new URL(targetUrl);
  const isHttps = url.protocol === 'https:';
  const mod = isHttps ? https : http;
  const accept = Array.isArray(reqHeaders.accept) ? reqHeaders.accept.join(', ') : (reqHeaders.accept || '*/*');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    'Authorization': `Bearer ${apiKey}`,
    'anthropic-version': (reqHeaders['anthropic-version'] as string) || '2023-06-01',
    'Accept': accept,
  };
  if (profileContext) {
    applyProfileAuthHeaders(headers, {
      protocol: profileContext.protocol,
      apiKey,
      providerId: profileContext.providerId,
      profileId: profileContext.profileId,
      baseUrl: profileContext.baseUrl,
      modelName: profileContext.modelName,
    });
  }

  const fwdReq = mod.request(
    {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers,
    },
    (fwdRes) => {
      let observedUsage: CacheTransportEvidenceUsage | undefined;
      const recordForwardEvidence = (usage?: CacheTransportEvidenceUsage | any) => {
        if (!profileContext) return;
        recordProxyEvidence(
          {
            correctName: profileContext.modelName,
            baseUrl: profileContext.baseUrl,
            apiKey,
            bridgeMode: 'direct',
            providerId: profileContext.providerId,
            profileId: profileContext.profileId,
            fallbackUsed: profileContext.fallbackUsed,
            fallbackReason: profileContext.fallbackReason,
          },
          'anthropic_messages',
          targetUrl,
          usage || observedUsage || {},
        );
      };
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(fwdRes.headers)) {
        if (v) headers[k] = Array.isArray(v) ? v.join(', ') : v;
      }

      if (isStreaming) {
        res.writeHead(fwdRes.statusCode || 502, headers);
        fwdRes.on('end', () => recordForwardEvidence(observedUsage));
        fwdRes.pipe(createAnthropicResponseTransform(profileContext?.modelName || '', adaptThinking, (usage) => {
          observedUsage = usage;
        })).pipe(res);
      } else {
        let responseBody = '';
        fwdRes.on('data', (chunk) => { responseBody += chunk; });
        fwdRes.on('end', () => {
          const adapted = adaptThinking
            ? adaptNonStreamingResponse(responseBody)
            : responseBody;
          let parsedBody: any = null;
          try {
            parsedBody = JSON.parse(adapted);
            observedUsage = logAnthropicCacheUsage(profileContext?.modelName || '', parsedBody);
          } catch {
            // Ignore non-JSON upstream responses.
          }
          recordForwardEvidence(parsedBody?.usage || observedUsage);
          if (adapted !== responseBody) {
            delete headers['content-length'];
          }
          res.writeHead(fwdRes.statusCode || 502, headers);
          res.end(adapted);
        });
      }
    },
  );

  fwdReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: { message: err.message } }));
  });

  fwdReq.write(body);
  fwdReq.end();
}

export async function ensureModelProxy(): Promise<number> {
  if (proxyServer) return proxyPort;

  buildCaseMap();
  if (caseMap.size === 0) {
    console.error('  ⚠️ Model proxy: no MMS routes found, proxy not started');
    return 0;
  }

  return new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }

      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        let parsed: any;
        try {
          parsed = JSON.parse(body);
        } catch {
          res.writeHead(400);
          res.end('Invalid JSON');
          return;
        }

        const requestModel = (parsed.model || '').toLowerCase();
        const mapping = caseMap.get(requestModel);

        if (!mapping) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: `Model proxy: unknown model "${parsed.model}"`,
              type: 'model_not_found',
            },
          }));
          return;
        }

        // Restore correct model name casing
        parsed.model = mapping.correctName;
        parsed = applyAnthropicRequestCompat(parsed);
        if (mapping.bridgeMode === 'openai-chat') {
          try {
            await bridgeOpenAIRequest(mapping, parsed, req.url || '/v1/messages', res);
          } catch (err: any) {
            if (!res.headersSent) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
            }
            res.end(JSON.stringify({ error: { message: err.message } }));
          }
          return;
        }

        const targetUrl = resolveProxyTargetUrl(mapping.baseUrl, req.url || '/v1/messages');
        const adaptThinking = needsThinkingCompatibilityShim(mapping.correctName);
        applyProfileBodyPatches(parsed, {
          protocol: 'anthropic_messages',
          providerId: mapping.providerId,
          profileId: mapping.profileId,
          baseUrl: mapping.baseUrl,
          modelName: mapping.correctName,
          thinkingEnabled: extractThinkingEnabled(parsed),
          reasoningEffort: extractReasoningEffort(parsed),
        });
        ensureAnthropicSystemCacheControl(parsed);
        forwardRequest(
          targetUrl,
          mapping.apiKey,
          JSON.stringify(parsed),
          req.headers,
          !!parsed.stream,
          adaptThinking,
          res,
          {
            protocol: 'anthropic_messages',
            providerId: mapping.providerId,
            profileId: mapping.profileId,
            baseUrl: mapping.baseUrl,
            modelName: mapping.correctName,
            fallbackUsed: mapping.fallbackUsed,
            fallbackReason: mapping.fallbackReason,
          },
        );
      });
    });

    server.on('error', reject);

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      proxyPort = typeof addr === 'object' && addr ? addr.port : 0;
      proxyServer = server;
      console.error(
        `  🔀 Model proxy on :${proxyPort}`
        + ` (${caseMap.size} models, case + selective thinking adaptation)`,
      );
      resolve(proxyPort);
    });
  });
}

export function stopModelProxy(): void {
  if (proxyServer) {
    proxyServer.close();
    proxyServer = null;
    proxyPort = 0;
  }
}
