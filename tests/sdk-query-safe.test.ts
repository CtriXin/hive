import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

const {
  consumeModelProxyEvidenceMock,
  ensureModelProxyMock,
  getModelProxyPortMock,
  registerModelProxyRouteMock,
} = vi.hoisted(() => ({
  consumeModelProxyEvidenceMock: vi.fn(() => undefined),
  ensureModelProxyMock: vi.fn(async () => 40123),
  getModelProxyPortMock: vi.fn(() => 40123),
  registerModelProxyRouteMock: vi.fn(),
}));

vi.mock('@anthropic-ai/claude-code', () => ({
  query: queryMock,
}));

vi.mock('../orchestrator/model-proxy.js', () => ({
  consumeModelProxyEvidence: consumeModelProxyEvidenceMock,
  ensureModelProxy: ensureModelProxyMock,
  getModelProxyPort: getModelProxyPortMock,
  registerModelProxyRoute: registerModelProxyRouteMock,
}));

import { safeQuery } from '../orchestrator/sdk-query-safe.js';

function singleMessageStream(message: Record<string, unknown>) {
  return (async function* () {
    yield message;
  })();
}

describe('safeQuery Claude hard-disable guard', () => {
  beforeEach(() => {
    queryMock.mockReset();
    consumeModelProxyEvidenceMock.mockClear();
    ensureModelProxyMock.mockClear();
    getModelProxyPortMock.mockClear();
    registerModelProxyRouteMock.mockClear();
  });

  it('blocks Claude launches before any SDK query starts', async () => {
    await expect(safeQuery({
      prompt: 'hello',
      options: {
        cwd: '/tmp/hive-safe-query',
        env: {
          HOME: '/tmp/hive-safe-query/home',
          CLAUDE_CONFIG_DIR: '/tmp/hive-safe-query/home/.claude',
        },
        model: 'claude-sonnet-4-6',
      },
    })).rejects.toThrow(/globally disabled/i);

    expect(queryMock).not.toHaveBeenCalled();
  });

  it('rewrites OpenAI bridge routes to the local model proxy before query', async () => {
    queryMock.mockReturnValue(singleMessageStream({
      type: 'result',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));

    await safeQuery({
      prompt: 'hello',
      options: {
        cwd: '/tmp/hive-safe-query',
        env: {
          HOME: '/tmp/hive-safe-query/home',
          CLAUDE_CONFIG_DIR: '/tmp/hive-safe-query/home/.claude',
          HIVE_MODEL_PROXY_MODE: 'openai-chat',
          HIVE_MODEL_PROXY_BASE_URL: 'http://127.0.0.1:19300/openai',
          HIVE_MODEL_PROXY_API_KEY: 'route-token',
        },
        model: 'gpt-5.4',
      },
    });

    expect(ensureModelProxyMock).toHaveBeenCalledTimes(1);
    expect(registerModelProxyRouteMock).toHaveBeenCalledWith(
      'gpt-5.4',
      'http://127.0.0.1:19300/openai',
      'route-token',
      'openai-chat',
      '',
      '',
      'gpt-5.4',
      false,
      '',
      '',
    );
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:40123');
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.ANTHROPIC_AUTH_TOKEN).toBe('proxy-managed');
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.HIVE_MODEL_PROXY_MODE).toBeUndefined();
  });

  it('rewrites direct domestic routes to the local model proxy before query', async () => {
    queryMock.mockReturnValue(singleMessageStream({
      type: 'result',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));

    await safeQuery({
      prompt: 'hello',
      options: {
        cwd: '/tmp/hive-safe-query',
        env: {
          HOME: '/tmp/hive-safe-query/home',
          CLAUDE_CONFIG_DIR: '/tmp/hive-safe-query/home/.claude',
          HIVE_MODEL_PROXY_MODE: 'direct',
          HIVE_MODEL_PROXY_BASE_URL: 'http://161.33.197.51:4001',
          HIVE_MODEL_PROXY_API_KEY: 'route-token',
        },
        model: 'K2.6',
      },
    });

    expect(ensureModelProxyMock).toHaveBeenCalledTimes(1);
    expect(registerModelProxyRouteMock).toHaveBeenCalledWith(
      'K2.6',
      'http://161.33.197.51:4001',
      'route-token',
      'direct',
      '',
      '',
      'K2.6',
      false,
      '',
      '',
    );
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:40123');
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.ANTHROPIC_AUTH_TOKEN).toBe('proxy-managed');
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.HIVE_MODEL_PROXY_MODE).toBeUndefined();
  });

  it('passes MMS wire model_id to the local model proxy when present', async () => {
    queryMock.mockReturnValue(singleMessageStream({
      type: 'result',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));

    await safeQuery({
      prompt: 'hello',
      options: {
        cwd: '/tmp/hive-safe-query',
        env: {
          HOME: '/tmp/hive-safe-query/home',
          CLAUDE_CONFIG_DIR: '/tmp/hive-safe-query/home/.claude',
          HIVE_MODEL_PROXY_MODE: 'openai-chat',
          HIVE_MODEL_PROXY_BASE_URL: 'http://127.0.0.1:19300/openai',
          HIVE_MODEL_PROXY_API_KEY: 'route-token',
          HIVE_MODEL_PROXY_WIRE_MODEL: 'deepseek-v4-pro[1m]',
        },
        model: 'deepseek-v4-pro',
      },
    });

    expect(registerModelProxyRouteMock).toHaveBeenCalledWith(
      'deepseek-v4-pro',
      'http://127.0.0.1:19300/openai',
      'route-token',
      'openai-chat',
      '',
      '',
      'deepseek-v4-pro[1m]',
      false,
      '',
      '',
    );
    expect(queryMock.mock.calls[0]?.[0]?.options?.env?.HIVE_MODEL_PROXY_WIRE_MODEL).toBeUndefined();
  });

  it('returns resolved-route transport evidence for direct Anthropic paths', async () => {
    queryMock.mockReturnValue(singleMessageStream({
      type: 'result',
      usage: {
        input_tokens: 10,
        output_tokens: 1,
        cache_read_input_tokens: 7,
        cache_creation_input_tokens: 2,
      },
    }));

    const result = await safeQuery({
      prompt: 'hello',
      options: {
        cwd: '/tmp/hive-safe-query',
        env: {
          HOME: '/tmp/hive-safe-query/home',
          CLAUDE_CONFIG_DIR: '/tmp/hive-safe-query/home/.claude',
          ANTHROPIC_MODEL: 'deepseek-v4-flash',
          ANTHROPIC_BASE_URL: 'http://127.0.0.1:4001',
          ANTHROPIC_AUTH_TOKEN: 'route-token',
          HIVE_MMS_PROVIDER_ID: 'newapi-personal-tokyo',
          HIVE_MMS_PROVIDER_PROFILE: 'deepseek',
          HIVE_MMS_PROTOCOL: 'anthropic_messages',
          HIVE_MMS_REQUEST_URL: 'http://127.0.0.1:4001/v1/messages',
          HIVE_MMS_REQUEST_PATH: '/v1/messages',
          HIVE_MMS_ROUTE_SOURCE: 'mms:model-routes.json',
        },
        model: 'deepseek-v4-flash',
      },
    });

    expect(result.transport_evidence?.[0]).toMatchObject({
      schema: 'cache_transport_evidence.v1',
      provider_id: 'newapi-personal-tokyo',
      protocol: 'anthropic_messages',
      request_path: '/v1/messages',
      usage: { cache_read_input_tokens: 7, cache_creation_input_tokens: 2 },
    });
  });
});
