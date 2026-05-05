import { describe, expect, it } from 'vitest';
import { buildSdkEnv } from '../orchestrator/project-paths.js';
import { inferProxyBridgeMode } from '../orchestrator/model-proxy.js';
import { shouldUseOpenAiChatBridge } from '../orchestrator/transport-routing.js';

describe('deepseek transport routing', () => {
  it('keeps DeepSeek on direct Claude-compatible messages when route is a NewAPI root', () => {
    expect(shouldUseOpenAiChatBridge('deepseek-v4-flash', 'http://161.33.197.51:4001')).toBe(false);
    expect(inferProxyBridgeMode('deepseek-v4-flash', 'http://161.33.197.51:4001')).toBe('direct');

    const env = buildSdkEnv('deepseek-v4-flash', 'http://161.33.197.51:4001', 'sk-test');
    expect(env.HIVE_MODEL_PROXY_MODE).toBe('direct');
    expect(env.HIVE_MODEL_PROXY_BASE_URL).toBe('http://161.33.197.51:4001');
    expect(env.HIVE_MODEL_PROXY_API_KEY).toBe('sk-test');
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
  });

  it('still bridges DeepSeek direct vendor routes through openai-chat', () => {
    expect(shouldUseOpenAiChatBridge('deepseek-v4-flash', 'https://api.deepseek.com')).toBe(true);
    expect(inferProxyBridgeMode('deepseek-v4-flash', 'https://api.deepseek.com')).toBe('openai-chat');

    const env = buildSdkEnv('deepseek-v4-flash', 'https://api.deepseek.com', 'sk-test');
    expect(env.HIVE_MODEL_PROXY_MODE).toBe('openai-chat');
    expect(env.HIVE_MODEL_PROXY_BASE_URL).toBe('https://api.deepseek.com');
    expect(env.HIVE_MODEL_PROXY_API_KEY).toBe('sk-test');
  });
});
