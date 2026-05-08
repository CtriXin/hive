import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeModelProxyEvidence,
  ensureModelProxy,
  getModelProxyPort,
  inferProxyBridgeMode,
  registerModelProxyRoute,
  resolveProxyTargetUrl,
  stopModelProxy,
} from '../orchestrator/model-proxy.js';
import { invalidateProviderProfilesCache } from '../src/provider-profiles.js';

const originalRoutesPath = process.env.MMS_ROUTES_PATH;
const originalProfilesPath = process.env.MMS_PROVIDER_PROFILES_PATH;
const originalConfigDir = process.env.MMS_CONFIG_DIR;

afterEach(() => {
  stopModelProxy();
  invalidateProviderProfilesCache();
  if (originalRoutesPath === undefined) {
    delete process.env.MMS_ROUTES_PATH;
  } else {
    process.env.MMS_ROUTES_PATH = originalRoutesPath;
  }
  if (originalProfilesPath === undefined) {
    delete process.env.MMS_PROVIDER_PROFILES_PATH;
  } else {
    process.env.MMS_PROVIDER_PROFILES_PATH = originalProfilesPath;
  }
  if (originalConfigDir === undefined) {
    delete process.env.MMS_CONFIG_DIR;
  } else {
    process.env.MMS_CONFIG_DIR = originalConfigDir;
  }
});

describe('model-proxy target URL normalization', () => {
  it('avoids duplicating /v1 for bridge routes that already end with /v1', () => {
    expect(
      resolveProxyTargetUrl('https://chat.example.test/openapi/v1', '/v1/messages'),
    ).toBe('https://chat.example.test/openapi/v1/messages');
  });

  it('preserves provider prefixes such as /openai', () => {
    expect(
      resolveProxyTargetUrl('https://bridge.example.test/openai', '/v1/messages'),
    ).toBe('https://bridge.example.test/openai/v1/messages');
  });

  it('appends the request path for plain host routes', () => {
    expect(
      resolveProxyTargetUrl('http://127.0.0.1:4001', '/v1/messages'),
    ).toBe('http://127.0.0.1:4001/v1/messages');
  });

  it('preserves query params for messages requests', () => {
    expect(
      resolveProxyTargetUrl('https://api.z.ai/api/anthropic', '/v1/messages?beta=true'),
    ).toBe('https://api.z.ai/api/anthropic/v1/messages?beta=true');
  });

  it('preserves query params for count_tokens requests', () => {
    expect(
      resolveProxyTargetUrl('https://api.z.ai/api/anthropic', '/v1/messages/count_tokens?beta=true'),
    ).toBe('https://api.z.ai/api/anthropic/v1/messages/count_tokens?beta=true');
  });

  it('detects gateway-family /openai routes as chat bridge targets', () => {
    expect(inferProxyBridgeMode('gpt-5.4', 'http://127.0.0.1:19300/openai')).toBe('openai-chat');
  });

  it('routes deepseek plain-host routes through openai-chat bridge mode', () => {
    expect(inferProxyBridgeMode('deepseek-v4-flash', 'http://127.0.0.1:4001')).toBe('openai-chat');
    expect(inferProxyBridgeMode('deepseek-v4-flash', 'http://127.0.0.1:4001/anthropic')).toBe('direct');
  });

  it('keeps direct anthropic routes in passthrough mode', () => {
    expect(inferProxyBridgeMode('gpt-5.4', 'https://relay.example.com/anthropic')).toBe('direct');
    expect(inferProxyBridgeMode('kimi-for-coding', 'https://relay.example.com/openai')).toBe('direct');
  });

  it('bridges OpenAI SSE responses into Anthropic streaming events', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamPath = '';
    let upstreamBody = '';
    const upstream = http.createServer((req, res) => {
      upstreamPath = req.url || '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        res.write('data: {"id":"chunk-1","model":"gpt-5.4","choices":[{"index":0,"delta":{"role":"assistant","content":"OK"},"finish_reason":null}]}\r\n\r\n');
        res.write('data: {"id":"chunk-2","model":"gpt-5.4","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":1}}\r\n\r\n');
        res.end('data: [DONE]\r\n\r\n');
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/openai`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'gpt-5.4': {
          primary: {
            provider_id: 'test-openai',
            anthropic_base_url: upstreamBaseUrl,
            openai_base_url: upstreamBaseUrl,
            api_key: 'bridge-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    registerModelProxyRoute('gpt-5.4', upstreamBaseUrl, 'bridge-key', 'openai-chat');

    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'gpt-5.4',
        max_tokens: 16,
        stream: true,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    const payload = await resp.text();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(upstreamPath).toBe('/openai/v1/chat/completions');
    expect(JSON.parse(upstreamBody).stream).toBe(true);
    expect(payload).toContain('event: message_start');
    expect(payload).toContain('"type":"text_delta"');
    expect(payload).toContain('"text":"OK"');
    expect(payload).toContain('event: message_stop');
  });

  it('forwards MMS model_id aliases instead of logical route keys', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamBody = '';
    const upstream = http.createServer((req, res) => {
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-wire',
          model: 'deepseek-v4-pro[1m]',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 4 } },
        }));
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/openai`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'deepseek-v4-pro': {
          primary: {
            provider_id: 'test-deepseek',
            model_id: 'deepseek-v4-pro[1m]',
            anthropic_base_url: upstreamBaseUrl,
            openai_base_url: upstreamBaseUrl,
            api_key: 'bridge-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'deepseek-v4-pro',
        max_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Reply OK' }],
      }),
    });

    await resp.text();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(JSON.parse(upstreamBody).model).toBe('deepseek-v4-pro[1m]');
    expect(consumeModelProxyEvidence('deepseek-v4-pro[1m]')).toMatchObject({
      schema: 'cache_transport_evidence.v1',
      model: 'deepseek-v4-pro[1m]',
      provider_id: 'test-deepseek',
      protocol: 'anthropic_messages',
      request_url: `${upstreamBaseUrl}/v1/messages`,
      request_path: '/openai/v1/messages',
      usage: { cached_tokens: 4 },
    });
  });

  it('repairs bridged streaming tool inputs before emitting Anthropic deltas', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    const logs: string[] = [];
    const originalError = console.error;
    const upstream = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        res.write('data: {"id":"chunk-1","model":"gpt-5.4","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call-1","type":"function","function":{"name":"run_command","arguments":"{\\"command\\":\\"node\\",\\"args\\":\\"[\\\\\\"--version\\\\\\"]\\"}"}}]},"finish_reason":null}]}\n\n');
        res.write('data: {"id":"chunk-2","model":"gpt-5.4","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":11,"completion_tokens":5}}\n\n');
        res.end('data: [DONE]\n\n');
      });
    });

    console.error = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };

    try {
      await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
      const upstreamPort = (upstream.address() as any).port;
      const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/openai`;
      fs.writeFileSync(routesPath, JSON.stringify({
        version: 1,
        generated_at: new Date().toISOString(),
        routes: {
          'gpt-5.4': {
            primary: {
              provider_id: 'test-openai',
              anthropic_base_url: upstreamBaseUrl,
              openai_base_url: upstreamBaseUrl,
              api_key: 'bridge-key',
            },
          },
        },
      }));
      process.env.MMS_ROUTES_PATH = routesPath;

      await ensureModelProxy();
      registerModelProxyRoute('gpt-5.4', upstreamBaseUrl, 'bridge-key', 'openai-chat');

      const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'gpt-5.4',
          max_tokens: 16,
          stream: true,
          tools: [{
            name: 'run_command',
            input_schema: {
              type: 'object',
              properties: {
                command: { type: 'string' },
                args: { type: 'array', items: { type: 'string' } },
              },
              required: ['command', 'args'],
            },
          }],
          messages: [{ role: 'user', content: 'Run version check' }],
        }),
      });

      const payload = await resp.text();

      expect(resp.status).toBe(200);
      expect(payload).toContain('"type":"tool_use"');
      expect(payload).toContain('"name":"run_command"');
      expect(payload).toContain('\\"args\\":[\\"--version\\"]');
      expect(payload).not.toContain('\\"args\\":\\"');
      expect(logs.some((line) => line.includes('tool_input_repaired tool=run_command'))).toBe(true);
    } finally {
      console.error = originalError;
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it('bridges non-streaming Anthropic requests through OpenAI SSE routes', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    const upstream = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
        });
        res.write('data: {"id":"chunk-1","model":"gpt-5.4","choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":null}]}\n\n');
        res.write('data: {"id":"chunk-2","model":"gpt-5.4","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":9,"completion_tokens":1}}\n\n');
        res.end('data: [DONE]\n\n');
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/openai`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'gpt-5.4': {
          primary: {
            provider_id: 'test-openai',
            anthropic_base_url: upstreamBaseUrl,
            openai_base_url: upstreamBaseUrl,
            api_key: 'bridge-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'gpt-5.4',
        max_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    const payload = await resp.json();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(payload).toMatchObject({
      content: [{ type: 'text', text: 'OK' }],
      model: 'gpt-5.4',
      stop_reason: 'end_turn',
      usage: {
        input_tokens: 9,
        output_tokens: 1,
      },
    });
  });

  it('forces deepseek OpenAI bridge requests into disabled thinking mode', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamBody = '';
    const upstream = http.createServer((req, res) => {
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
        });
        res.write('data: {"id":"chunk-1","model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":null}]}\n\n');
        res.write('data: {"id":"chunk-2","model":"deepseek-v4-flash","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":9,"completion_tokens":1}}\n\n');
        res.end('data: [DONE]\n\n');
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/openai`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'deepseek-v4-flash': {
          primary: {
            provider_id: 'test-openai',
            anthropic_base_url: upstreamBaseUrl,
            openai_base_url: upstreamBaseUrl,
            api_key: 'bridge-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    registerModelProxyRoute('deepseek-v4-flash', upstreamBaseUrl, 'bridge-key', 'openai-chat');

    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'deepseek-v4-flash',
        max_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    const payload = await resp.json();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(JSON.parse(upstreamBody).thinking).toEqual({ type: 'disabled' });
    expect(payload).toMatchObject({
      content: [{ type: 'text', text: 'OK' }],
      model: 'deepseek-v4-flash',
    });
  });

  it('adapts deepseek direct thinking blocks into text for multi-turn compatibility', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamBody = '';
    const upstream = http.createServer((req, res) => {
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        res.write('event: content_block_start\n');
        res.write('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sig-1"}}\n\n');
        res.write('event: content_block_delta\n');
        res.write('data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"step-1"}}\n\n');
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'deepseek-v3': {
          primary: {
            provider_id: 'newapi',
            anthropic_base_url: upstreamBaseUrl,
            api_key: 'deepseek-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    registerModelProxyRoute('deepseek-v3', upstreamBaseUrl, 'deepseek-key', 'direct');

    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'deepseek-v3',
        max_tokens: 16,
        stream: true,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    const payload = await resp.text();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(JSON.parse(upstreamBody).thinking).toEqual({ type: 'disabled' });
    expect(payload).toContain('"type":"text"');
    expect(payload).toContain('"type":"text_delta"');
    expect(payload).not.toContain('"type":"thinking_delta"');
    expect(payload).not.toContain('"signature":"sig-1"');
  });

  it('applies provider profile body patches and auth headers before direct forwarding', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamBody = '';
    let upstreamApiKey = '';
    const upstream = http.createServer((req, res) => {
      upstreamApiKey = String(req.headers['api-key'] || '');
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          content: [{ type: 'text', text: 'OK' }],
          model: 'mimo-v2.5-pro',
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        }));
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/anthropic`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'mimo-v2.5-pro': {
          primary: {
            provider_id: 'mimo-direct',
            anthropic_base_url: upstreamBaseUrl,
            api_key: 'mimo-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    registerModelProxyRoute('mimo-v2.5-pro', upstreamBaseUrl, 'mimo-key', 'direct', 'mimo-direct');

    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'mimo-v2.5-pro',
        max_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    await resp.json();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(upstreamApiKey).toBe('mimo-key');
    expect(JSON.parse(upstreamBody).thinking).toEqual({ type: 'enabled' });
  });

  it('prefers anthropic for CN dual-URL gateways and adds system cache_control', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    let upstreamPath = '';
    let upstreamBody = '';
    let openaiHit = false;
    let upstreamStarted = false;
    const logs: string[] = [];
    const originalError = console.error;
    const upstream = http.createServer((req, res) => {
      if ((req.url || '').startsWith('/openapi')) openaiHit = true;
      upstreamPath = req.url || '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => { upstreamBody += chunk; });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          content: [{ type: 'text', text: 'OK' }],
          model: 'qwen3.6-plus',
          stop_reason: 'end_turn',
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 42,
            cache_creation_input_tokens: 0,
            output_tokens: 1,
          },
        }));
      });
    });

    console.error = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };

    try {
      await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
      upstreamStarted = true;
      const upstreamPort = (upstream.address() as any).port;
      const anthropicBaseUrl = `http://127.0.0.1:${upstreamPort}/anthropic`;
      const openaiBaseUrl = `http://127.0.0.1:${upstreamPort}/openapi/v1`;

      fs.writeFileSync(path.join(tempRoot, 'provider-profiles.json'), JSON.stringify({
        profiles: {
          'newapi-personal-tokyo': {
            label: 'NewAPI Tokyo',
            match: { provider_id_contains: ['newapi-personal-tokyo'] },
            api_formats: {
              openai_chat: { base_url: openaiBaseUrl, request_path: '/chat/completions' },
              anthropic_messages: { base_url: anthropicBaseUrl, request_path: '/v1/messages' },
            },
            auth_headers: {
              anthropic_messages: ['x-api-key'],
              openai_chat: ['authorization_bearer'],
            },
          },
        },
      }));
      fs.writeFileSync(routesPath, JSON.stringify({
        version: 1,
        generated_at: new Date().toISOString(),
        routes: {
          'qwen3.6-plus': {
            primary: {
              provider_id: 'newapi-personal-tokyo',
              anthropic_base_url: anthropicBaseUrl,
              openai_base_url: openaiBaseUrl,
              api_key: 'qwen-key',
            },
          },
        },
      }));
      process.env.MMS_ROUTES_PATH = routesPath;
      process.env.MMS_CONFIG_DIR = tempRoot;
      invalidateProviderProfilesCache();

      await ensureModelProxy();
      const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'qwen3.6-plus',
          system: 'stable multi-review pack',
          max_tokens: 16,
          stream: false,
          messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        }),
      });

      await resp.json();
      expect(resp.status).toBe(200);
      expect(openaiHit).toBe(false);
      expect(upstreamPath).toBe('/anthropic/v1/messages');
      const parsed = JSON.parse(upstreamBody);
      expect(Array.isArray(parsed.system)).toBe(true);
      expect(parsed.system.at(-1)).toMatchObject({
        type: 'text',
        text: 'stable multi-review pack',
        cache_control: { type: 'ephemeral' },
      });
      expect(logs.some((line) => line.includes('cache_read_input_tokens=42'))).toBe(true);
    } finally {
      console.error = originalError;
      if (upstreamStarted) {
        await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
      }
    }
  });

  it('keeps MiniMax direct routes on compatibility shim', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-model-proxy-'));
    const routesPath = path.join(tempRoot, 'model-routes.json');
    const upstream = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        res.write('event: content_block_start\n');
        res.write('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sig-mm"}}\n\n');
        res.write('event: content_block_delta\n');
        res.write('data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"mm-step"}}\n\n');
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (upstream.address() as any).port;
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}`;
    fs.writeFileSync(routesPath, JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      routes: {
        'MiniMax-M2.7': {
          primary: {
            provider_id: 'newapi',
            anthropic_base_url: upstreamBaseUrl,
            api_key: 'minimax-key',
          },
        },
      },
    }));
    process.env.MMS_ROUTES_PATH = routesPath;

    await ensureModelProxy();
    registerModelProxyRoute('MiniMax-M2.7', upstreamBaseUrl, 'minimax-key', 'direct');

    const resp = await fetch(`http://127.0.0.1:${getModelProxyPort()}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'MiniMax-M2.7',
        max_tokens: 16,
        stream: true,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      }),
    });

    const payload = await resp.text();
    await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));

    expect(resp.status).toBe(200);
    expect(payload).toContain('"type":"text"');
    expect(payload).toContain('"type":"text_delta"');
    expect(payload).not.toContain('"signature":"sig-mm"');
    expect(payload).not.toContain('"type":"thinking_delta"');
  });
});
