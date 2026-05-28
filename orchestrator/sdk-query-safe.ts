// orchestrator/sdk-query-safe.ts — Unified model query layer
// All worker models go through Claude Code SDK for full agent capabilities
// (tool use, file I/O, multi-turn). No model-name prefix needed —
// Claude Code CLI accepts any model name.

import { query } from '@anthropic-ai/claude-code';
import type { SDKMessage } from '@anthropic-ai/claude-code';
import {
  consumeModelProxyEvidence,
  ensureModelProxy,
  getModelProxyPort,
  registerModelProxyRoute,
} from './model-proxy.js';
import type { CacheTransportEvidence, CacheTransportEvidenceUsage } from './types.js';

const DEFAULT_WORKER_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

export interface SafeQueryOptions {
  prompt: string;
  options: {
    cwd: string;
    env: Record<string, string>;
    model?: string;
    maxTurns?: number;
    resume?: string;
  };
  onMessage?: (message: SDKMessage) => void | Promise<void>;
  timeoutMs?: number;
}

export interface SafeQueryResult {
  messages: SDKMessage[];
  exitError: Error | null;
  transport_evidence?: CacheTransportEvidence[];
}

/**
 * All workers go through Claude Code SDK agent loop.
 * Claude Code CLI does NOT validate model names (Ug() returns true).
 */
export async function safeQuery(opts: SafeQueryOptions): Promise<SafeQueryResult> {
  if (!opts.options.model) {
    throw new Error('safeQuery requires explicit options.model to avoid implicit Claude fallback');
  }
  assertClaudeDisabled(opts.options.model);
  const queryModel = opts.options.model;
  opts.options.env = await prepareSdkEnvForQuery(queryModel, opts.options.env);
  assertClaudeManualOnlyGuard(opts.options.model, opts.options.env);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS;
  let timeoutHandle: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(
      () => reject(new Error(`Worker timeout after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs,
    );
    timeoutHandle.unref?.();
  });
  try {
    const result = await Promise.race([claudeCodeQuery(opts), timeoutPromise]);
    result.transport_evidence = collectTransportEvidence(queryModel, opts.options.env, result.messages);
    return result;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

async function prepareSdkEnvForQuery(modelId: string, env: Record<string, string>): Promise<Record<string, string>> {
  const proxyMode = env.HIVE_MODEL_PROXY_MODE?.trim();
  if (proxyMode !== 'openai-chat' && proxyMode !== 'direct') {
    return env;
  }

  const baseUrl = env.HIVE_MODEL_PROXY_BASE_URL?.trim();
  const apiKey = env.HIVE_MODEL_PROXY_API_KEY?.trim();
  const wireModel = env.HIVE_MODEL_PROXY_WIRE_MODEL?.trim();
  const providerId = env.HIVE_MODEL_PROXY_PROVIDER_ID?.trim() || env.HIVE_MMS_PROVIDER_ID?.trim() || '';
  const profileId = env.HIVE_MODEL_PROXY_PROFILE_ID?.trim() || env.HIVE_MMS_PROVIDER_PROFILE?.trim() || '';
  const fallbackUsed = env.HIVE_MODEL_PROXY_FALLBACK_USED === '1' || env.HIVE_MMS_FALLBACK_USED === '1';
  const fallbackReason = env.HIVE_MODEL_PROXY_FALLBACK_REASON?.trim() || env.HIVE_MMS_FALLBACK_REASON?.trim() || '';
  const routeSource = env.HIVE_MODEL_PROXY_ROUTE_SOURCE?.trim() || env.HIVE_MMS_ROUTE_SOURCE?.trim() || '';
  if (!baseUrl || !apiKey) {
    throw new Error(`Model proxy bridge is missing route config for "${modelId}"`);
  }

  const port = await ensureModelProxy();
  if (!port) {
    throw new Error(`Model proxy is unavailable for "${modelId}"`);
  }

  if (wireModel && wireModel !== modelId) {
    registerModelProxyRoute(modelId, baseUrl, apiKey, proxyMode, providerId, profileId, wireModel, fallbackUsed, fallbackReason, routeSource);
  } else {
    registerModelProxyRoute(modelId, baseUrl, apiKey, proxyMode, providerId, profileId, modelId, fallbackUsed, fallbackReason, routeSource);
  }
  const nextEnv = { ...env };
  nextEnv.ANTHROPIC_BASE_URL = `http://127.0.0.1:${getModelProxyPort()}`;
  nextEnv.ANTHROPIC_AUTH_TOKEN = 'proxy-managed';
  delete nextEnv.HIVE_MODEL_PROXY_MODE;
  delete nextEnv.HIVE_MODEL_PROXY_BASE_URL;
  delete nextEnv.HIVE_MODEL_PROXY_API_KEY;
  delete nextEnv.HIVE_MODEL_PROXY_WIRE_MODEL;
  delete nextEnv.HIVE_MODEL_PROXY_PROVIDER_ID;
  delete nextEnv.HIVE_MODEL_PROXY_PROFILE_ID;
  delete nextEnv.HIVE_MODEL_PROXY_FALLBACK_USED;
  delete nextEnv.HIVE_MODEL_PROXY_FALLBACK_REASON;
  delete nextEnv.HIVE_MODEL_PROXY_ROUTE_SOURCE;
  return nextEnv;
}

function normalizeUsageFromMessages(messages: SDKMessage[]): CacheTransportEvidenceUsage {
  const usage: CacheTransportEvidenceUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    cached_tokens: 0,
  };
  for (const msg of messages) {
    if (msg.type !== 'result' || !(msg as any).usage) continue;
    const raw = (msg as any).usage;
    usage.input_tokens += Number(raw.input_tokens || raw.prompt_tokens || 0) || 0;
    usage.output_tokens += Number(raw.output_tokens || raw.completion_tokens || 0) || 0;
    usage.cache_read_input_tokens += Number(raw.cache_read_input_tokens || raw.cache_read_tokens || 0) || 0;
    usage.cache_creation_input_tokens += Number(raw.cache_creation_input_tokens || raw.cache_creation_tokens || 0) || 0;
    usage.cached_tokens += Number(raw.cached_tokens || raw.cache_tokens || raw.cache_read_tokens || raw.prompt_tokens_details?.cached_tokens || 0) || 0;
  }
  return usage;
}

function collectTransportEvidence(modelId: string, env: Record<string, string>, messages: SDKMessage[]): CacheTransportEvidence[] {
  const proxyEvidence = consumeModelProxyEvidence(env.ANTHROPIC_MODEL || modelId) || consumeModelProxyEvidence(modelId);
  const sdkUsage = normalizeUsageFromMessages(messages);
  if (proxyEvidence) {
    return [{
      ...proxyEvidence,
      usage: {
        input_tokens: sdkUsage.input_tokens || proxyEvidence.usage.input_tokens,
        output_tokens: sdkUsage.output_tokens || proxyEvidence.usage.output_tokens,
        cache_read_input_tokens: proxyEvidence.usage.cache_read_input_tokens || sdkUsage.cache_read_input_tokens,
        cache_creation_input_tokens: proxyEvidence.usage.cache_creation_input_tokens || sdkUsage.cache_creation_input_tokens,
        cached_tokens: proxyEvidence.usage.cached_tokens || sdkUsage.cached_tokens,
      },
    }];
  }
  const requestUrl = env.HIVE_MMS_REQUEST_URL || '';
  const requestPath = env.HIVE_MMS_REQUEST_PATH || '';
  if (!requestUrl && !requestPath) return [];
  return [{
    schema: 'cache_transport_evidence.v1',
    model: env.ANTHROPIC_MODEL || modelId,
    provider_id: env.HIVE_MMS_PROVIDER_ID || '',
    protocol: env.HIVE_MMS_PROTOCOL || 'anthropic_messages',
    request_url: requestUrl,
    request_path: requestPath,
    route_source: env.HIVE_MMS_ROUTE_SOURCE || 'mms:model-routes.json',
    provider_profile: env.HIVE_MMS_PROVIDER_PROFILE || '',
    fallback_used: env.HIVE_MMS_FALLBACK_USED === '1',
    fallback_reason: env.HIVE_MMS_FALLBACK_REASON || '',
    evidence_source: 'resolved_route',
    usage: sdkUsage,
  }];
}

function assertClaudeDisabled(modelId: string): void {
  if (!modelId.startsWith('claude-')) return;
  throw new Error(`Claude model "${modelId}" is globally disabled in Hive runtime.`);
}

function assertClaudeManualOnlyGuard(modelId: string, env: Record<string, string>): void {
  if (!modelId.startsWith('claude-')) return;

  const baseUrl = env.ANTHROPIC_BASE_URL?.trim();
  const authToken = env.ANTHROPIC_AUTH_TOKEN?.trim();
  const claudeConfigDir = env.CLAUDE_CONFIG_DIR?.trim();
  const homeDir = env.HOME?.trim();

  if (!baseUrl || !authToken) {
    throw new Error(
      `Blocked automatic Claude launch for "${modelId}": explicit ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN are required because OAuth Claude is manual-only.`,
    );
  }
  if (!claudeConfigDir || !homeDir) {
    throw new Error(
      `Blocked automatic Claude launch for "${modelId}": isolated HOME and CLAUDE_CONFIG_DIR are required because OAuth Claude is manual-only.`,
    );
  }
}

// ── Claude Code SDK path (for claude-* models) ──

async function claudeCodeQuery(opts: SafeQueryOptions): Promise<SafeQueryResult> {
  const modelId = opts.options.model!;

  // Claude Code CLI --model flag lowercases model names internally,
  // breaking case-sensitive proxies (e.g. "MiniMax-M2.7" → "minimax-m2.7").
  // For non-Claude models, we rely on ANTHROPIC_MODEL env var (set by buildSdkEnv)
  // which is sent as-is in the API request body, preserving original casing.
  // Only pass --model for Claude models where the CLI knows the name natively.
  const passModelFlag = modelId.startsWith('claude-');

  const stream = query({
    prompt: opts.prompt,
    options: {
      ...opts.options,
      // Workers run autonomously — bypass interactive permission prompts
      permissionMode: 'bypassPermissions',
      model: passModelFlag ? modelId : undefined,
    },
  });

  const messages: SDKMessage[] = [];
  let exitError: Error | null = null;

  try {
    for await (const msg of stream) {
      messages.push(msg);
      await opts.onMessage?.(msg);
    }
  } catch (err: any) {
    const isExitCode1 = err.message?.includes('exited with code 1');
    if (isExitCode1 && messages.length > 0) {
      exitError = err;
    } else {
      throw err;
    }
  }

  return { messages, exitError };
}

/**
 * Extract token usage from collected SDK messages.
 */
export function extractTokenUsage(messages: SDKMessage[]): { input: number; output: number } {
  let input = 0;
  let output = 0;
  for (const msg of messages) {
    if (msg.type === 'result' && (msg as any).usage) {
      input += (msg as any).usage.input_tokens || 0;
      output += (msg as any).usage.output_tokens || 0;
    }
  }
  return { input, output };
}

/**
 * Extract assistant text from collected SDK messages.
 */
export function extractTextFromMessages(messages: SDKMessage[]): string {
  let text = '';
  for (const msg of messages) {
    if (msg.type === 'assistant') {
      const content = (msg as any).message?.content;
      if (Array.isArray(content)) {
        text += content.map((b: any) => b.type === 'text' ? b.text : '').join('');
      } else if (typeof content === 'string') {
        text += content;
      }
    }
  }
  return text.trim();
}
