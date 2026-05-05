// orchestrator/openai-bridge.ts — Shared Anthropic ↔ OpenAI bridge helpers

import { logToolInputRepair, repairToolInput } from './tool-input-repair.js';

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | Array<{
    type: string;
    text?: string;
    id?: string;
    name?: string;
    input?: unknown;
    content?: unknown;
    tool_use_id?: string;
  }>;
}

interface OpenAIMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface AdaptedOpenAIRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export function applyAnthropicRequestCompat(anthropicBody: any): any {
  const modelId = typeof anthropicBody?.model === 'string' ? anthropicBody.model : '';
  if (!/^deepseek/i.test(modelId)) return anthropicBody;

  // DeepSeek V4 defaults to thinking mode on some routes. Hive's current
  // Claude Code SDK loop does not replay reasoning_content across tool turns,
  // so force non-thinking mode for stable multi-turn/tool execution.
  return {
    ...anthropicBody,
    thinking: { type: 'disabled' },
  };
}

export function resolveOpenAIChatTargetUrl(baseUrl: string): string {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const url = new URL(normalizedBase);
  const normalizedPath = '/v1/chat/completions';
  const basePath = url.pathname.replace(/\/$/, '');

  let finalPath = normalizedPath;
  if (basePath && basePath !== '/') {
    finalPath = basePath.endsWith('/v1') && normalizedPath.startsWith('/v1/')
      ? `${basePath}${normalizedPath.slice(3)}`
      : `${basePath}${normalizedPath}`;
  }

  url.pathname = finalPath;
  url.search = '';
  return url.toString();
}

export function convertMessages(anthropicMessages: AnthropicMessage[]): OpenAIMessage[] {
  const result: OpenAIMessage[] = [];

  for (const msg of anthropicMessages) {
    if (typeof msg.content === 'string') {
      result.push({ role: msg.role, content: msg.content });
      continue;
    }

    const textParts: string[] = [];
    const toolCalls: OpenAIMessage['tool_calls'] = [];

    for (const block of msg.content) {
      if (block.type === 'text' && block.text) {
        textParts.push(block.text);
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id!,
          type: 'function',
          function: { name: block.name!, arguments: JSON.stringify(block.input || {}) },
        });
      } else if (block.type === 'tool_result') {
        result.push({
          role: 'tool',
          content: typeof block.content === 'string'
            ? block.content
            : JSON.stringify(block.content),
          tool_call_id: block.tool_use_id as string,
        });
      }
    }

    if (textParts.length > 0 || toolCalls.length > 0) {
      const openaiMsg: OpenAIMessage = { role: msg.role };
      if (textParts.length > 0) {
        openaiMsg.content = textParts.join('\n');
      }
      if (toolCalls.length > 0) {
        openaiMsg.tool_calls = toolCalls;
      }
      result.push(openaiMsg);
    }
  }

  return result;
}

export function convertTools(anthropicTools: any[]): any[] {
  return anthropicTools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.input_schema || {},
    },
  }));
}

export function adaptAnthropicToOpenAI(
  anthropicBody: any,
  openaiBaseUrl: string,
  apiKey: string,
): AdaptedOpenAIRequest {
  const compatibleAnthropicBody = applyAnthropicRequestCompat(anthropicBody);
  const normalizedBaseUrl = openaiBaseUrl.replace(/\/$/, '');
  const openaiBody: any = {
    model: compatibleAnthropicBody.model,
    messages: convertMessages(compatibleAnthropicBody.messages || []),
    max_tokens: compatibleAnthropicBody.max_tokens,
    temperature: compatibleAnthropicBody.temperature,
    stream: compatibleAnthropicBody.stream || false,
    thinking: compatibleAnthropicBody.thinking,
  };

  if (compatibleAnthropicBody.system) {
    const systemContent = typeof compatibleAnthropicBody.system === 'string'
      ? compatibleAnthropicBody.system
      : (compatibleAnthropicBody.system as any[]).map((s: any) => s.text).join('\n');
    openaiBody.messages.unshift({
      role: 'system',
      content: systemContent,
    });
  }

  if (compatibleAnthropicBody.tools?.length > 0) {
    openaiBody.tools = convertTools(compatibleAnthropicBody.tools);
  }

  return {
    url: resolveOpenAIChatTargetUrl(normalizedBaseUrl),
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'x-api-key': apiKey,
    },
    body: JSON.stringify(openaiBody),
  };
}

function parseToolArguments(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { raw };
  }
}

export function convertResponseToAnthropic(openaiResponse: any, anthropicTools: any[] = []): any {
  const choice = openaiResponse.choices?.[0];
  if (!choice) {
    return {
      content: [{ type: 'text', text: '' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 0, output_tokens: 0 },
    };
  }

  const content: any[] = [];

  if (choice.message?.content) {
    content.push({ type: 'text', text: choice.message.content });
  }

  if (choice.message?.tool_calls) {
    for (const tc of choice.message.tool_calls) {
      const repaired = repairToolInput(
        String(tc.function?.name || ''),
        parseToolArguments(tc.function?.arguments),
        anthropicTools,
      );
      logToolInputRepair(repaired.repair);
      content.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input: repaired.input,
      });
    }
  }

  const stopReason = choice.finish_reason === 'tool_calls'
    ? 'tool_use'
    : choice.finish_reason === 'stop'
      ? 'end_turn'
      : choice.finish_reason || 'end_turn';

  return {
    content,
    model: openaiResponse.model,
    stop_reason: stopReason,
    usage: {
      input_tokens: openaiResponse.usage?.prompt_tokens || 0,
      output_tokens: openaiResponse.usage?.completion_tokens || 0,
    },
  };
}
