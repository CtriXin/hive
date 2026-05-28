import fs from 'fs';
import os from 'os';
import path from 'path';
import { bundleFilePath, invalidateMmsBundleCache, loadVerifiedMmsBundle, MmsBundleError } from '../orchestrator/mms-bundle.js';

export type ProviderProfileProtocol = 'anthropic_messages' | 'openai_chat' | 'responses';
export type ProviderProfileTransportPreference = ProviderProfileProtocol | 'anthropic_first';
export type JsonMap = Record<string, any>;

export interface ProviderProfileMatch {
  profileId: string;
  profile: JsonMap;
  protocol_preference?: ProviderProfileTransportPreference;
  score: number;
}

const USER_PROFILE_BASENAMES = ['provider-profiles.json', 'model-profiles.json'];
let cache: { signature: string; payload: JsonMap } | null = null;

function clean(value: unknown): string {
  return String(value || '').trim();
}

function lower(value: unknown): string {
  return clean(value).toLowerCase();
}

function normalizeModel(modelName: unknown): string {
  const model = lower(modelName);
  return model.includes('/') ? model.split('/').pop() || model : model;
}

function readJson(filePath: string): JsonMap {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function deepClone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function deepMerge(base: any, override: any): any {
  if (base && override && typeof base === 'object' && typeof override === 'object' && !Array.isArray(base) && !Array.isArray(override)) {
    const merged: JsonMap = { ...base };
    for (const [key, value] of Object.entries(override)) {
      merged[key] = deepMerge(merged[key], value);
    }
    return merged;
  }
  return override === null || override === undefined ? deepClone(base) : deepClone(override);
}

function mtimeSignature(filePath: string): string {
  try {
    return `${filePath}:${fs.statSync(filePath).mtimeMs}`;
  } catch {
    return `${filePath}:missing`;
  }
}

function firstExisting(paths: string[]): string {
  for (const candidate of paths) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return paths.find(Boolean) || '';
}

function builtinProfilePath(): string {
  const envPath = clean(process.env.MMS_PROVIDER_PROFILES_PATH || process.env.MMS_PROVIDER_PROFILE_PATH);
  if (envPath) return envPath;
  const roots = [
    clean(process.env.MMS_REPO_ROOT),
    path.resolve(process.cwd(), '..', 'multi-model-switch'),
    path.resolve(process.cwd(), '..', '..', 'multi-model-switch'),
    path.join(os.homedir(), 'auto-skills', 'CtriXin-repo', 'multi-model-switch'),
    `/Users/${process.env.USER || process.env.LOGNAME || ''}/auto-skills/CtriXin-repo/multi-model-switch`,
  ].filter(Boolean);
  return firstExisting(roots.map((root) => path.join(root, 'config', 'provider-profiles.json')));
}

function mmsConfigDirs(): string[] {
  const explicit = clean(process.env.MMS_CONFIG_DIR);
  const dirs = explicit
    ? [explicit]
    : [
      `/Users/${process.env.USER || process.env.LOGNAME || ''}/.config/mms`,
      path.join(os.homedir(), '.config', 'mms'),
    ];
  return [...new Set(dirs.filter(Boolean))];
}

function profilePaths(): string[] {
  const bundle = loadVerifiedMmsBundle();
  const bundleProfile = bundleFilePath(bundle, 'profile');
  if (bundleProfile) return [bundleProfile];
  if (bundle) throw new MmsBundleError('MMS latest-approved bundle is missing profile');

  const paths = [builtinProfilePath()];
  for (const dir of mmsConfigDirs()) {
    for (const basename of USER_PROFILE_BASENAMES) {
      paths.push(path.join(dir, basename));
    }
  }
  return paths.filter(Boolean);
}

export function invalidateProviderProfilesCache(): void {
  cache = null;
  invalidateMmsBundleCache();
}

export function loadProviderProfiles(): JsonMap {
  const paths = profilePaths();
  const signature = paths.map(mtimeSignature).join('|');
  if (cache?.signature === signature) return cache.payload;

  let payload: JsonMap = readJson(paths[0]);
  if (!payload.profiles || typeof payload.profiles !== 'object' || Array.isArray(payload.profiles)) {
    payload = { schema_version: 1, profiles: {} };
  }
  for (const overlayPath of paths.slice(1)) {
    const overlay = readJson(overlayPath);
    if (Object.keys(overlay).length > 0) payload = deepMerge(payload, overlay);
  }
  if (!payload.profiles || typeof payload.profiles !== 'object' || Array.isArray(payload.profiles)) {
    payload.profiles = {};
  }
  cache = { signature, payload };
  return payload;
}

function profileMatchScore(profileId: string, profile: JsonMap, providerId: string, baseUrl: string, modelName: string): number {
  const match = profile.match && typeof profile.match === 'object' ? profile.match : {};
  if (match.profile_only) return 0;
  const provider = lower(providerId);
  const base = lower(baseUrl);
  const model = normalizeModel(modelName);
  let score = 0;
  for (const item of match.provider_id_contains || []) if (lower(item) && provider.includes(lower(item))) score = Math.max(score, 70);
  for (const item of match.base_url_contains || []) if (lower(item) && base.includes(lower(item))) score = Math.max(score, 90);
  for (const item of match.model_prefixes || []) if (lower(item) && model.startsWith(lower(item))) score = Math.max(score, 50);
  if (profileId && [provider, model].includes(profileId.toLowerCase())) score = Math.max(score, 80);
  return score;
}

export function resolveProviderProfile(options: {
  runtime?: JsonMap;
  providerId?: string;
  baseUrl?: string;
  modelName?: string;
  profileId?: string;
} = {}): { profileId: string; profile: JsonMap; score: number } {
  const runtime = options.runtime || {};
  const profiles = loadProviderProfiles().profiles || {};
  const explicit = clean(options.profileId || runtime.profile || runtime.provider_profile);
  if (explicit && profiles[explicit] && typeof profiles[explicit] === 'object') {
    return { profileId: explicit, profile: deepClone(profiles[explicit]), score: 100 };
  }

  const providerId = clean(options.providerId || runtime.id || runtime.provider_id);
  const baseUrl = clean(options.baseUrl || runtime.openai_base_url || runtime.anthropic_base_url || runtime.base_url);
  const modelName = clean(options.modelName || runtime.model);
  let best = { profileId: '', profile: {} as JsonMap, score: 0 };
  for (const [candidateId, profile] of Object.entries(profiles)) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) continue;
    const score = profileMatchScore(candidateId, profile as JsonMap, providerId, baseUrl, modelName);
    if (score > best.score) best = { profileId: candidateId, profile: profile as JsonMap, score };
  }
  return best.profileId ? { ...best, profile: deepClone(best.profile) } : { profileId: '', profile: {}, score: 0 };
}

function normalizeUrl(value: unknown): string {
  const raw = lower(value).replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString().replace(/\/+$/, '');
  } catch {
    return raw;
  }
}

function urlMatches(baseUrl: string, candidate: unknown): boolean {
  const base = normalizeUrl(baseUrl);
  const target = normalizeUrl(candidate);
  return !!base && !!target && (base === target || base.startsWith(`${target}/`));
}

function modelMatchesCNFamily(modelName: unknown): boolean {
  const model = normalizeModel(modelName);
  return model.startsWith('kimi-')
    || model.startsWith('qwen')
    || model.startsWith('glm-')
    || model.startsWith('deepseek-')
    || model.startsWith('mimo-')
    || model.startsWith('minimax-');
}

function looksOpenAiChatUrl(value: unknown): boolean {
  const base = lower(value);
  return /(\/v1\/?$|\/openai(?:\/|$)|\/openapi\/v1\/?$|\/compatible-mode\/v1\/?$|\/paas\/v4\/?$)/i.test(base);
}

function looksAnthropicUrl(value: unknown): boolean {
  return /\/(?:apps\/)?anthropic(?:\/|$)/i.test(lower(value));
}

function hasAnthropicUrl(route?: JsonMap): boolean {
  if (!route || typeof route !== 'object' || Array.isArray(route)) return false;
  const anthropicBaseUrl = clean(route.anthropic_base_url);
  const openaiBaseUrl = clean(route.openai_base_url);
  if (anthropicBaseUrl && (openaiBaseUrl || looksAnthropicUrl(anthropicBaseUrl))) {
    return true;
  }

  const endpoints = route.endpoints && typeof route.endpoints === 'object' ? route.endpoints : {};
  for (const [key, value] of Object.entries(endpoints)) {
    if (key.toLowerCase().includes('anthropic') && clean(value)) return true;
  }

  const apiFormats = route.api_formats && typeof route.api_formats === 'object' ? route.api_formats : {};
  for (const [key, spec] of Object.entries(apiFormats)) {
    if (!key.toLowerCase().includes('anthropic') || !spec || typeof spec !== 'object') continue;
    if (clean((spec as JsonMap).base_url)) return true;
  }
  return false;
}

export function inferProtocolPreference(
  profile: JsonMap,
  baseUrl = '',
  modelId = '',
  route?: JsonMap,
): ProviderProfileTransportPreference | undefined {
  if (modelMatchesCNFamily(modelId) && hasAnthropicUrl(route)) {
    return 'anthropic_first';
  }

  const apiFormats = profile.api_formats && typeof profile.api_formats === 'object' ? profile.api_formats : {};
  for (const [key, spec] of Object.entries(apiFormats)) {
    if (!spec || typeof spec !== 'object') continue;
    if (!urlMatches(baseUrl, (spec as JsonMap).base_url)) continue;
    return key.includes('anthropic') ? 'anthropic_messages' : key.includes('openai') ? 'openai_chat' : undefined;
  }

  const endpoints = profile.endpoints && typeof profile.endpoints === 'object' ? profile.endpoints : {};
  for (const [key, value] of Object.entries(endpoints)) {
    if (!urlMatches(baseUrl, value)) continue;
    return key.includes('anthropic') ? 'anthropic_messages' : key.includes('openai') ? 'openai_chat' : undefined;
  }

  const base = lower(baseUrl);
  if (looksAnthropicUrl(base)) return 'anthropic_messages';
  if (looksOpenAiChatUrl(base)) return 'openai_chat';

  const protocols = new Set<string>([
    ...Object.keys(profile.body_patches || {}),
    ...Object.keys(profile.auth_headers || {}),
    ...Object.keys(profile.effort || {}),
  ]);
  if (protocols.has('anthropic_messages') && !protocols.has('openai_chat')) return 'anthropic_messages';
  if (protocols.has('openai_chat') && !protocols.has('anthropic_messages')) return 'openai_chat';
  return undefined;
}

export function matchProfile(
  modelId: string,
  baseUrl = '',
  providerId = '',
  profileId = '',
  route?: JsonMap,
): ProviderProfileMatch | null {
  const resolved = resolveProviderProfile({ modelName: modelId, baseUrl, providerId, profileId });
  if (!resolved.profileId) {
    const routePreference = inferProtocolPreference({}, baseUrl, modelId, route);
    return routePreference === 'anthropic_first'
      ? {
        profileId: '',
        profile: {},
        protocol_preference: routePreference,
        score: 0,
      }
      : null;
  }
  return {
    profileId: resolved.profileId,
    profile: resolved.profile,
    protocol_preference: inferProtocolPreference(resolved.profile, baseUrl, modelId, route),
    score: resolved.score,
  };
}

function lookupModelOverride(profile: JsonMap, modelName: string): JsonMap {
  const overrides = profile.model_overrides && typeof profile.model_overrides === 'object' ? profile.model_overrides : {};
  const model = normalizeModel(modelName);
  let bestKey = '';
  let bestValue: JsonMap = {};
  for (const [key, value] of Object.entries(overrides)) {
    const normalizedKey = lower(key);
    if (!normalizedKey || !model.startsWith(normalizedKey) || typeof value !== 'object' || Array.isArray(value)) continue;
    if (normalizedKey.length > bestKey.length) {
      bestKey = normalizedKey;
      bestValue = value as JsonMap;
    }
  }
  return bestValue;
}

function effectiveSection(profile: JsonMap, section: string, modelName: string): JsonMap {
  const base = profile[section] && typeof profile[section] === 'object' ? profile[section] : {};
  const override = lookupModelOverride(profile, modelName)[section];
  return override && typeof override === 'object' && !Array.isArray(override) ? deepMerge(base, override) : deepClone(base);
}

function pathParts(fieldPath: string): string[] {
  return clean(fieldPath).split('.').filter(Boolean);
}

function setPath(payload: JsonMap, fieldPath: string, value: any): void {
  const parts = pathParts(fieldPath);
  if (!parts.length) return;
  let cursor = payload;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) cursor[part] = {};
    cursor = cursor[part];
  }
  cursor[parts[parts.length - 1]] = deepClone(value);
}

function deletePath(payload: JsonMap, fieldPath: string): void {
  const parts = pathParts(fieldPath);
  if (!parts.length) return;
  const stack: Array<[JsonMap, string]> = [];
  let cursor = payload;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) return;
    stack.push([cursor, part]);
    cursor = cursor[part];
  }
  delete cursor[parts[parts.length - 1]];
  for (const [parent, key] of stack.reverse()) {
    if (parent[key] && typeof parent[key] === 'object' && !Array.isArray(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key];
    else break;
  }
}

function applyPatchMap(payload: JsonMap, patch: JsonMap): void {
  for (const [fieldPath, value] of Object.entries(patch || {})) {
    if (value === '__delete__') deletePath(payload, fieldPath);
    else setPath(payload, fieldPath, value);
  }
}

function normalizeEffort(value: unknown, config: JsonMap): string {
  const mapping = config.map && typeof config.map === 'object' ? config.map : {};
  let raw = lower(value || config.default || '');
  if (raw && mapping[raw]) raw = lower(mapping[raw]);
  const allowed = (config.allowed || []).map(lower).filter(Boolean);
  if (allowed.length && !allowed.includes(raw)) {
    const fallback = lower(config.default);
    return allowed.includes(fallback) ? fallback : allowed[0];
  }
  return raw || lower(config.default);
}

export function applyProfileBodyPatches(payload: JsonMap, options: {
  protocol: ProviderProfileProtocol;
  runtime?: JsonMap;
  providerId?: string;
  baseUrl?: string;
  modelName?: string;
  profileId?: string;
  thinkingEnabled?: boolean | null;
  reasoningEffort?: string | null;
  purpose?: string;
}): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const resolved = resolveProviderProfile({
    runtime: options.runtime,
    providerId: options.providerId,
    baseUrl: options.baseUrl,
    modelName: options.modelName || payload.model,
    profileId: options.profileId,
  });
  if (!resolved.profileId) return '';

  const modelName = clean(options.modelName || payload.model);
  const protocolPatches = resolved.profile.body_patches?.[options.protocol];
  if (protocolPatches && typeof protocolPatches === 'object') {
    const purpose = options.purpose || 'default';
    if (purpose !== 'default' && protocolPatches[purpose] && typeof protocolPatches[purpose] === 'object') {
      applyPatchMap(payload, protocolPatches[purpose]);
    } else {
      const thinking = effectiveSection(resolved.profile, 'thinking', modelName);
      const defaultEnabled = typeof thinking.default_enabled === 'boolean' ? thinking.default_enabled : undefined;
      const enabled = typeof options.thinkingEnabled === 'boolean' ? options.thinkingEnabled : defaultEnabled;
      const patchKey = enabled === true ? 'thinking_on' : enabled === false ? 'thinking_off' : '';
      if (patchKey && protocolPatches[patchKey] && typeof protocolPatches[patchKey] === 'object') {
        applyPatchMap(payload, protocolPatches[patchKey]);
      }
    }
  }

  const effortConfig = effectiveSection(resolved.profile, 'effort', modelName)[options.protocol];
  if (effortConfig?.path) {
    const thinking = effectiveSection(resolved.profile, 'thinking', modelName);
    const defaultEnabled = typeof thinking.default_enabled === 'boolean' ? thinking.default_enabled : undefined;
    const enabled = typeof options.thinkingEnabled === 'boolean' ? options.thinkingEnabled : defaultEnabled;
    if (enabled === false) deletePath(payload, effortConfig.path);
    else {
      const effort = normalizeEffort(options.reasoningEffort, effortConfig);
      if (effort) setPath(payload, effortConfig.path, effort);
    }
  }
  return resolved.profileId;
}

export function applyProfileAuthHeaders(headers: Record<string, string>, options: {
  protocol: ProviderProfileProtocol;
  apiKey: string;
  runtime?: JsonMap;
  providerId?: string;
  baseUrl?: string;
  modelName?: string;
  profileId?: string;
}): string {
  const resolved = resolveProviderProfile({
    runtime: options.runtime,
    providerId: options.providerId,
    baseUrl: options.baseUrl,
    modelName: options.modelName,
    profileId: options.profileId,
  });
  if (!resolved.profileId || !options.apiKey) return resolved.profileId;
  const auth = resolved.profile.auth_headers?.[options.protocol] || [];
  for (const spec of auth) {
    const normalized = lower(spec);
    if (normalized === 'authorization_bearer') headers.Authorization ??= `Bearer ${options.apiKey}`;
    if (normalized === 'x-api-key') headers['x-api-key'] ??= options.apiKey;
    if (normalized === 'api-key') headers['api-key'] ??= options.apiKey;
  }
  return resolved.profileId;
}
