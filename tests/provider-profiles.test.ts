import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyProfileAuthHeaders,
  applyProfileBodyPatches,
  invalidateProviderProfilesCache,
  matchProfile,
} from '../src/provider-profiles.js';

const MMS_ROOT = [
  path.resolve(process.cwd(), '..', 'multi-model-switch'),
  path.resolve(process.cwd(), '..', '..', '..', 'multi-model-switch'),
  '/Users/xin/auto-skills/CtriXin-repo/multi-model-switch',
].find((candidate) => fs.existsSync(path.join(candidate, 'mms_provider_profiles.py')))
  || path.resolve(process.cwd(), '..', 'multi-model-switch');
const MMS_PROFILE_PATH = path.join(MMS_ROOT, 'config', 'provider-profiles.json');
const originalProfilesPath = process.env.MMS_PROVIDER_PROFILES_PATH;
const originalConfigDir = process.env.MMS_CONFIG_DIR;
let tempConfigDir = '';

beforeEach(() => {
  tempConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-provider-profiles-'));
  process.env.MMS_PROVIDER_PROFILES_PATH = MMS_PROFILE_PATH;
  process.env.MMS_CONFIG_DIR = tempConfigDir;
  invalidateProviderProfilesCache();
});

afterEach(() => {
  invalidateProviderProfilesCache();
  fs.rmSync(tempConfigDir, { recursive: true, force: true });
  if (originalProfilesPath === undefined) delete process.env.MMS_PROVIDER_PROFILES_PATH;
  else process.env.MMS_PROVIDER_PROFILES_PATH = originalProfilesPath;
  if (originalConfigDir === undefined) delete process.env.MMS_CONFIG_DIR;
  else process.env.MMS_CONFIG_DIR = originalConfigDir;
});

describe('provider profile loader', () => {
  it('matches mimo, deepseek, and glm profiles with protocol preference', () => {
    expect(matchProfile('mimo-v2.5-pro', 'https://api.xiaomimimo.com/anthropic', 'mimo-direct')).toMatchObject({
      profileId: 'mimo',
      protocol_preference: 'anthropic_messages',
    });
    expect(matchProfile('deepseek-v4-pro', 'https://api.deepseek.com', 'deepseek')).toMatchObject({
      profileId: 'deepseek',
      protocol_preference: 'openai_chat',
    });
    expect(matchProfile('glm-4.6', 'https://api.z.ai/api/anthropic', 'glm-direct')).toMatchObject({
      profileId: 'glm',
      protocol_preference: 'anthropic_messages',
    });
  });

  it('prefers anthropic_first for CN models on dual-URL gateway profiles', () => {
    expect(matchProfile(
      'qwen3-max',
      'https://unprofiled.example.com',
      'newapi-personal-tokyo',
      '',
      {
        anthropic_base_url: 'https://unprofiled.example.com',
        openai_base_url: 'https://unprofiled.example.com',
      },
    )).toMatchObject({
      profileId: '',
      protocol_preference: 'anthropic_first',
      score: 0,
    });

    fs.writeFileSync(path.join(tempConfigDir, 'provider-profiles.json'), JSON.stringify({
      profiles: {
        'newapi-personal-tokyo': {
          label: 'NewAPI Tokyo',
          match: {
            provider_id_contains: ['newapi-personal-tokyo'],
            base_url_contains: ['tokyo.example.com'],
          },
          api_formats: {
            openai_chat: {
              base_url: 'https://tokyo.example.com/openapi/v1',
              request_path: '/chat/completions',
            },
            anthropic_messages: {
              base_url: 'https://tokyo.example.com/anthropic',
              request_path: '/v1/messages',
            },
          },
          auth_headers: {
            anthropic_messages: ['x-api-key'],
            openai_chat: ['authorization_bearer'],
          },
        },
      },
    }));
    invalidateProviderProfilesCache();

    const dualRoute = {
      anthropic_base_url: 'https://tokyo.example.com/anthropic',
      openai_base_url: 'https://tokyo.example.com/openapi/v1',
    };

    for (const modelId of ['kimi-k2.5', 'qwen3.6-plus', 'glm-5', 'deepseek-v4', 'mimo-v2.5-pro', 'minimax-m2.7']) {
      expect(matchProfile(
        modelId,
        dualRoute.openai_base_url,
        'newapi-personal-tokyo',
        '',
        dualRoute,
      )).toMatchObject({
        profileId: 'newapi-personal-tokyo',
        protocol_preference: 'anthropic_first',
      });
    }

    expect(matchProfile(
      'gpt-5.4',
      dualRoute.openai_base_url,
      'newapi-personal-tokyo',
      '',
      dualRoute,
    )).toMatchObject({
      profileId: 'newapi-personal-tokyo',
      protocol_preference: 'openai_chat',
    });
  });

  it('applies profile body patches and auth headers', () => {
    const payload = {
      model: 'deepseek-v4-pro',
      messages: [],
      output_config: { effort: 'high', format: 'markdown' },
    };
    const profileId = applyProfileBodyPatches(payload, {
      protocol: 'anthropic_messages',
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/anthropic',
      modelName: 'deepseek-v4-pro',
      thinkingEnabled: true,
      reasoningEffort: 'xhigh',
    });
    expect(profileId).toBe('deepseek');
    expect(payload).toMatchObject({
      thinking: { type: 'enabled' },
      output_config: { effort: 'max', format: 'markdown' },
    });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    expect(applyProfileAuthHeaders(headers, {
      protocol: 'anthropic_messages',
      apiKey: 'sk-glm',
      providerId: 'glm-direct',
      baseUrl: 'https://api.z.ai/api/anthropic',
      modelName: 'glm-4.6',
    })).toBe('glm');
    expect(headers['x-api-key']).toBe('sk-glm');
    expect(headers.Authorization).toBe('Bearer sk-glm');
  });

  it('cross-checks profile identity with the MMS Python loader fixture', () => {
    const cases = [
      { name: 'mimo', model: 'mimo-v2.5-pro', baseUrl: 'https://api.xiaomimimo.com/anthropic', providerId: 'mimo-direct' },
      { name: 'deepseek', model: 'deepseek-v4-pro', baseUrl: 'https://api.deepseek.com', providerId: 'deepseek' },
      { name: 'glm', model: 'glm-4.6', baseUrl: 'https://api.z.ai/api/anthropic', providerId: 'glm-direct' },
    ];
    const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(MMS_ROOT)})
import mms_provider_profiles as profiles
profiles.load_provider_profiles.cache_clear()
cases = ${JSON.stringify(cases)}
out = []
for case in cases:
    profile_id, profile = profiles.resolve_provider_profile(
        provider_id=case['providerId'],
        base_url=case['baseUrl'],
        model_name=case['model'],
    )
    out.append({'name': case['name'], 'profileId': profile_id, 'label': profile.get('label', '')})
print(json.dumps(out, ensure_ascii=False))
`;
    const expected = JSON.parse(execFileSync('python3', ['-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, PYTHONPATH: MMS_ROOT, MMS_CONFIG_DIR: tempConfigDir },
    }));
    const actual = cases.map((item) => {
      const match = matchProfile(item.model, item.baseUrl, item.providerId);
      return { name: item.name, profileId: match?.profileId || '', label: match?.profile.label || '' };
    });
    expect(actual).toEqual(expected);
  });
});
