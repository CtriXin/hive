import { normalizeModelId } from './model-defaults.js';
import { matchProfile, type JsonMap } from '../src/provider-profiles.js';

export function isAlwaysOpenAiBridgeModel(modelId: string): boolean {
  return /^(gpt-|gemini-|o[134]-)/i.test(normalizeModelId(modelId));
}

export function isDeepSeekModel(modelId: string): boolean {
  return /^deepseek/i.test(normalizeModelId(modelId));
}

function routeLooksAnthropic(baseUrl: string): boolean {
  try {
    const pathname = new URL(baseUrl).pathname.replace(/\/+$/, '').toLowerCase();
    return pathname.endsWith('/anthropic');
  } catch {
    return /\/anthropic\/?$/i.test(baseUrl);
  }
}

function routeLooksOpenAiChat(baseUrl: string): boolean {
  try {
    const pathname = new URL(baseUrl).pathname.replace(/\/+$/, '').toLowerCase();
    return pathname.endsWith('/v1')
      || pathname.endsWith('/openai')
      || pathname.endsWith('/openapi/v1')
      || pathname.endsWith('/compatible-mode/v1')
      || pathname.endsWith('/paas/v4');
  } catch {
    return /(\/v1|\/openai|\/openapi\/v1|\/compatible-mode\/v1|\/paas\/v4)\/?$/i.test(baseUrl);
  }
}

function routeIsLoopback(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return /(^|:\/\/)(localhost|127\.0\.0\.1|\[?::1\]?)(?::|\/|$)/i.test(baseUrl);
  }
}

export function shouldUseOpenAiChatBridge(modelId: string, baseUrl?: string, route?: JsonMap): boolean {
  const normalizedModel = normalizeModelId(modelId);
  if (normalizedModel.startsWith('claude-')) return false;

  const profile = matchProfile(modelId, baseUrl || '', '', '', route);
  if (profile?.protocol_preference === 'openai_chat') return true;
  if (profile?.protocol_preference === 'anthropic_messages'
    || profile?.protocol_preference === 'anthropic_first') return false;

  if (isAlwaysOpenAiBridgeModel(modelId)) return true;
  if (baseUrl && !routeLooksAnthropic(baseUrl) && routeLooksOpenAiChat(baseUrl)) return true;
  if (!isDeepSeekModel(modelId)) return false;
  if (!baseUrl) return true;

  try {
    const url = new URL(baseUrl);
    return /^(.+\.)?api\.deepseek\.com$/i.test(url.hostname) || routeIsLoopback(baseUrl);
  } catch {
    return /(^|:\/\/)(?:.+\.)?api\.deepseek\.com(?:\/|$)/i.test(baseUrl) || routeIsLoopback(baseUrl);
  }
}
