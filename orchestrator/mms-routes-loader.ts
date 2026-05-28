// orchestrator/mms-routes-loader.ts — Read MMS model-routes.json (read-only, never writes)
// Fuzzy matching delegated to discuss-lib's fuzzyResolveModel for single-source logic.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fuzzyResolveModel } from './discuss-lib/config.js';
import { bundleFilePath, getMmsBundleRunMetadata, getMmsRouteSource, loadVerifiedMmsBundle, invalidateMmsBundleCache, MmsBundleError } from './mms-bundle.js';
import { normalizeMmsRoutesPayload } from './mms-routes-contract.js';

export interface MmsRoute {
  anthropic_base_url: string;
  api_key: string;
  provider_id: string;
  model_id?: string;
  use_count?: number;
  priority?: number;
  role: string;
  openai_base_url?: string;
  capabilities?: string[];
  native_clis?: string[];
  bridge_clis?: string[];
  cli_modes?: Record<string, string>;
  route_source?: string;
  fallback_routes?: MmsFallbackRoute[];
}

export interface MmsFallbackRoute {
  anthropic_base_url: string;
  api_key: string;
  provider_id: string;
  model_id?: string;
  use_count?: number;
  priority?: number;
  role: string;
  openai_base_url?: string;
  capabilities?: string[];
  native_clis?: string[];
  bridge_clis?: string[];
  cli_modes?: Record<string, string>;
  route_source?: string;
}

export interface MmsRouteTable {
  _meta?: Record<string, unknown>;
  routes: Record<string, MmsRoute>;
}

interface RouteCache {
  mtimeMs: number;
  policyMtimeMs: number | null;
  policyPath: string;
  policyProject: string;
  routeSource: string;
  table: MmsRouteTable;
}

export interface MmsLineupLeaf {
  provider_id?: string;
  model_id?: string;
  max_context_tokens?: number;
  context_reference_url?: string;
  context_reference_checked_at?: string;
}

export interface MmsLineupEntry {
  primary?: MmsLineupLeaf;
  fallbacks?: MmsLineupLeaf[];
  display_name?: string;
  tier?: string;
  priority?: number;
  tags?: string[];
}

export interface MmsLineupTable {
  version?: number;
  generated_at?: string;
  source_routes_hash?: string;
  routes: Record<string, MmsLineupEntry>;
}

interface LineupCache {
  path: string;
  mtimeMs: number;
  table: MmsLineupTable;
}

interface MmsModelPolicy {
  models?: Record<string, unknown>;
  projects?: Record<string, unknown>;
}

function normalizeResolvedRoute(route: MmsRoute): MmsRoute {
  // Preserve the provider identity exported by MMS. GPT/O-series/Gemini routes
  // that point at OpenAI-compatible endpoints are adapted later by buildSdkEnv +
  // the model proxy, so rewriting them here can silently switch traffic onto a
  // different fallback provider and make model_channel_map pins lie.
  return route;
}

/**
 * Resolve the MMS config directory.
 * In sandboxed environments (e.g. Claude Code gateway), os.homedir() may point
 * to a nested sandbox dir. We check multiple candidate paths.
 */
function findMmsRoutesPath(): string {
  const bundle = loadVerifiedMmsBundle();
  const bundlePath = bundleFilePath(bundle, 'router');
  if (bundlePath) return bundlePath;
  if (bundle) throw new MmsBundleError('MMS latest-approved bundle is missing router');

  // env override
  if (process.env.MMS_ROUTES_PATH) {
    return process.env.MMS_ROUTES_PATH;
  }

  const candidates = [
    // Real user home (outside sandbox) — highest priority
    '/Users/' + (process.env.USER || process.env.LOGNAME || '') + '/.config/mms/model-routes.json',
    // Standard path (may be sandboxed)
    path.join(os.homedir(), '.config', 'mms', 'model-routes.json'),
  ];

  for (const candidate of candidates) {
    if (candidate && getMtimeMs(candidate) !== null) {
      return candidate;
    }
  }

  return candidates[0];
}

let resolvedPath: string | null = null;

function getMmsRoutesPath(): string {
  const bundle = loadVerifiedMmsBundle();
  const bundlePath = bundleFilePath(bundle, 'router');
  if (bundlePath) return bundlePath;
  if (bundle) throw new MmsBundleError('MMS latest-approved bundle is missing router');
  if (process.env.MMS_ROUTES_PATH) {
    return process.env.MMS_ROUTES_PATH;
  }
  if (!resolvedPath) {
    resolvedPath = findMmsRoutesPath();
  }
  return resolvedPath;
}

let cache: RouteCache | null = null;
let lineupCache: LineupCache | null = null;

function getMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

export function loadMmsRoutes(): MmsRouteTable | null {
  const bundle = loadVerifiedMmsBundle();
  const routesPath = getMmsRoutesPath();
  const mtimeMs = getMtimeMs(routesPath);
  const policyPath = getMmsPolicyPath();
  const policyMtimeMs = getMtimeMs(policyPath);
  const policyProject = getMmsPolicyProject();
  const routeSource = bundle?.routeSource || getMmsRouteSource();
  if (mtimeMs === null) {
    if (bundle) throw new MmsBundleError(`MMS latest-approved router is missing: ${routesPath}`);
    return null;
  }

  if (
    cache &&
    cache.mtimeMs === mtimeMs &&
    cache.policyMtimeMs === policyMtimeMs &&
    cache.policyPath === policyPath &&
    cache.policyProject === policyProject &&
    cache.routeSource === routeSource
  ) {
    return cache.table;
  }

  try {
    const raw = fs.readFileSync(routesPath, 'utf-8');
    const parsed = normalizeMmsRoutesPayload(JSON.parse(raw)) as MmsRouteTable | null;
    if (!parsed || !parsed.routes || typeof parsed.routes !== 'object') {
      if (bundle) throw new MmsBundleError(`Invalid MMS latest-approved router payload: ${routesPath}`);
      return null;
    }
    const filtered = applyMmsModelPolicy(annotateRouteSource(parsed, routeSource), loadMmsModelPolicy(policyPath), policyProject);
    cache = { mtimeMs, policyMtimeMs, policyPath, policyProject, routeSource, table: filtered };
    return filtered;
  } catch (error) {
    if (bundle || error instanceof MmsBundleError) {
      throw error;
    }
    return null;
  }
}

function getMmsPolicyPath(): string {
  const bundle = loadVerifiedMmsBundle();
  const bundlePath = bundleFilePath(bundle, 'policy');
  if (bundlePath) return bundlePath;
  if (bundle) throw new MmsBundleError('MMS latest-approved bundle is missing policy');
  const explicit = process.env.MMS_MODEL_POLICY_PATH || process.env.MMS_POLICY_PATH;
  if (explicit) return explicit;
  const routesPath = getMmsRoutesPath();
  return path.join(path.dirname(routesPath), 'model-policy.json');
}

function getMmsPolicyProject(): string {
  return (process.env.MMS_POLICY_PROJECT || process.env.HIVE_MMS_POLICY_PROJECT || 'hive').trim() || 'hive';
}

function loadMmsModelPolicy(policyPath: string): MmsModelPolicy | null {
  if (getMtimeMs(policyPath) === null) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf-8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as MmsModelPolicy : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean) : [];
}

function projectPolicy(policy: MmsModelPolicy | null, project: string): Record<string, unknown> {
  const projects = policy?.projects;
  const direct = projects && typeof projects === 'object' ? projects[project] : null;
  return direct && typeof direct === 'object' && !Array.isArray(direct) ? direct as Record<string, unknown> : {};
}

function modelPolicy(policy: MmsModelPolicy | null, modelId: string): Record<string, unknown> {
  const models = policy?.models;
  const direct = models && typeof models === 'object' ? models[modelId] : null;
  return direct && typeof direct === 'object' && !Array.isArray(direct) ? direct as Record<string, unknown> : {};
}

function isPolicyModelVisible(policy: MmsModelPolicy | null, project: string, modelId: string): boolean {
  if (!policy) return true;
  const projectConfig = projectPolicy(policy, project);
  const allowed = new Set(stringList(projectConfig.allowed_models));
  const hidden = new Set([...stringList(projectConfig.hidden_models), ...stringList(projectConfig.disabled_models)]);
  const defaultVisible = projectConfig.default_visible !== false;
  if (hidden.has(modelId)) return false;
  if (allowed.size > 0 || projectConfig.default_visible === false) return allowed.has(modelId);

  const config = modelPolicy(policy, modelId);
  const hideIn = stringList(config.hide_in);
  const showIn = stringList(config.show_in);
  if (config.visible === false || config.hidden === true || hideIn.includes(project)) return false;
  if (showIn.length > 0 && !showIn.includes(project)) return false;
  return defaultVisible;
}

function applyMmsModelPolicy(table: MmsRouteTable, policy: MmsModelPolicy | null, project: string): MmsRouteTable {
  if (!policy) return table;
  const routes = Object.fromEntries(
    Object.entries(table.routes).filter(([modelId]) => isPolicyModelVisible(policy, project, modelId)),
  );
  return {
    ...table,
    _meta: {
      ...(table._meta ?? {}),
      model_policy_project: project,
      model_policy_applied: true,
    },
    routes,
  };
}

function annotateRouteSource(table: MmsRouteTable, routeSource: string): MmsRouteTable {
  if (!routeSource) return table;
  const routes = Object.fromEntries(
    Object.entries(table.routes).map(([modelId, route]) => [
      modelId,
      {
        ...route,
        route_source: route.route_source || routeSource,
        fallback_routes: (route.fallback_routes || []).map((fallback) => ({
          ...fallback,
          route_source: fallback.route_source || route.route_source || routeSource,
        })),
      },
    ]),
  );
  return {
    ...table,
    _meta: {
      ...(table._meta ?? {}),
      route_source: routeSource,
    },
    routes,
  };
}

function getMmsLineupPath(): string {
  const bundle = loadVerifiedMmsBundle();
  const bundlePath = bundleFilePath(bundle, 'lineup');
  if (bundlePath) return bundlePath;
  if (bundle) throw new MmsBundleError('MMS latest-approved bundle is missing lineup');
  const explicit = process.env.MMS_LINEUP_PATH || process.env.MMS_ROUTES_LINEUP_PATH;
  if (explicit) return explicit;
  const routesPath = getMmsRoutesPath();
  return path.join(path.dirname(routesPath), 'model-routes.lineup.json');
}

function normalizeLineupLeaf(value: unknown): MmsLineupLeaf | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.provider_id === 'string' ? { provider_id: record.provider_id } : {}),
    ...(typeof record.model_id === 'string' ? { model_id: record.model_id } : {}),
    ...(typeof record.max_context_tokens === 'number' ? { max_context_tokens: record.max_context_tokens } : {}),
    ...(typeof record.context_reference_url === 'string' ? { context_reference_url: record.context_reference_url } : {}),
    ...(typeof record.context_reference_checked_at === 'string' ? { context_reference_checked_at: record.context_reference_checked_at } : {}),
  };
}

function normalizeLineupEntry(value: unknown): MmsLineupEntry | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const fallbacks = Array.isArray(record.fallbacks)
    ? record.fallbacks.map(normalizeLineupLeaf).filter((item): item is MmsLineupLeaf => Boolean(item))
    : [];
  return {
    ...(normalizeLineupLeaf(record.primary) ? { primary: normalizeLineupLeaf(record.primary) } : {}),
    ...(fallbacks.length ? { fallbacks } : {}),
    ...(typeof record.display_name === 'string' ? { display_name: record.display_name } : {}),
    ...(typeof record.tier === 'string' ? { tier: record.tier } : {}),
    ...(typeof record.priority === 'number' ? { priority: record.priority } : {}),
    ...(Array.isArray(record.tags) ? { tags: record.tags.filter((item): item is string => typeof item === 'string') } : {}),
  };
}

export function loadMmsLineup(): MmsLineupTable | null {
  const lineupPath = getMmsLineupPath();
  const mtimeMs = getMtimeMs(lineupPath);
  if (mtimeMs === null) return null;
  if (lineupCache && lineupCache.path === lineupPath && lineupCache.mtimeMs === mtimeMs) {
    return lineupCache.table;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(lineupPath, 'utf-8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const rawRoutes = record.routes && typeof record.routes === 'object' && !Array.isArray(record.routes)
      ? record.routes as Record<string, unknown>
      : {};
    const routes: Record<string, MmsLineupEntry> = {};
    for (const [modelId, entry] of Object.entries(rawRoutes)) {
      const normalized = normalizeLineupEntry(entry);
      if (normalized) routes[modelId] = normalized;
    }
    const table: MmsLineupTable = {
      ...(typeof record.version === 'number' ? { version: record.version } : {}),
      ...(typeof record.generated_at === 'string' ? { generated_at: record.generated_at } : {}),
      ...(typeof record.source_routes_hash === 'string' ? { source_routes_hash: record.source_routes_hash } : {}),
      routes,
    };
    lineupCache = { path: lineupPath, mtimeMs, table };
    return table;
  } catch {
    return null;
  }
}

export function getMmsLineupEntry(modelId: string): MmsLineupEntry | undefined {
  return loadMmsLineup()?.routes[modelId];
}

export interface ResolvedModelRoute {
  modelId: string;   // actual model ID resolved (may differ from input)
  route: MmsRoute;
}

function hasCapability(route: Pick<MmsRoute, 'capabilities'>, capability: string): boolean {
  return Array.isArray(route.capabilities) && route.capabilities.includes(capability);
}

export function getClaudeCliMode(route: Pick<MmsRoute, 'cli_modes' | 'capabilities' | 'bridge_clis'>): string {
  const cliMode = route.cli_modes?.claude?.trim().toLowerCase();
  if (cliMode) return cliMode;
  if (hasCapability(route, 'bridge_required')) return 'bridge';
  if (Array.isArray(route.bridge_clis) && route.bridge_clis.includes('claude')) return 'bridge';
  return 'direct';
}

export function isClaudeCodeDirectRoute(route: Pick<MmsRoute, 'cli_modes' | 'capabilities' | 'bridge_clis'>): boolean {
  const mode = getClaudeCliMode(route);
  return mode === 'direct' || mode === 'compat' || mode === 'native';
}

/**
 * Resolve a model ID to its MMS route.
 * Tries exact → case-insensitive → prefix (highest priority).
 * Returns both the resolved model ID and the route.
 */
export function resolveModelRouteFull(modelId: string): ResolvedModelRoute | null {
  const table = loadMmsRoutes();
  if (!table) {
    return null;
  }

  // Exact match
  if (table.routes[modelId]) {
    return { modelId, route: normalizeResolvedRoute(table.routes[modelId]) };
  }

  // Case-insensitive match
  const lower = modelId.toLowerCase();
  for (const [key, route] of Object.entries(table.routes)) {
    if (key.toLowerCase() === lower) {
      return { modelId: key, route: normalizeResolvedRoute(route) };
    }
  }

  // Prefix fallback — 'minimax' → MiniMax-M2.7 (highest priority)
  return resolveModelByPrefix(modelId);
}

/**
 * Resolve a model ID with channel blacklist support.
 * If the primary route's provider is blacklisted, falls back to the first
 * non-blacklisted fallback route.
 */
export function resolveModelRouteFullWithBlacklist(
  modelId: string,
  blacklist?: string[],
): ResolvedModelRoute | null {
  const resolved = resolveModelRouteFull(modelId);
  if (!resolved || !blacklist?.length) {
    return resolved;
  }

  const isBlocked = (pid: string) =>
    blacklist.some((b) => b.trim().toLowerCase() === pid.trim().toLowerCase());

  if (!isBlocked(resolved.route.provider_id)) {
    return resolved;
  }

  // Primary blocked — try fallbacks in order
  for (const fb of resolved.route.fallback_routes || []) {
    if (!isBlocked(fb.provider_id)) {
      return {
        modelId: resolved.modelId,
        route: {
          ...resolved.route,
          anthropic_base_url: fb.anthropic_base_url,
          api_key: fb.api_key,
          provider_id: fb.provider_id,
          priority: fb.priority,
          role: fb.role,
        },
      };
    }
  }

  // All blocked
  return null;
}

/** Convenience: returns just the route (backward compat) */
export function resolveModelRoute(modelId: string): MmsRoute | null {
  return resolveModelRouteFull(modelId)?.route ?? null;
}

export function getAvailableModelIds(): string[] {
  const table = loadMmsRoutes();
  if (!table) {
    return [];
  }

  return Object.entries(table.routes)
    .sort((a, b) => (b[1].priority ?? 0) - (a[1].priority ?? 0))
    .map(([id]) => id);
}

/**
 * Resolve a fuzzy prefix (e.g. 'minimax', 'kimi', 'qwen') to the best
 * specific model ID in MMS routes. Picks the highest-priority match.
 *
 * Delegates matching to discuss-lib's fuzzyResolveModel (single-source),
 * then looks up the route in hive's own loaded MMS table.
 */
export function resolveModelByPrefix(
  prefix: string,
): { modelId: string; route: MmsRoute } | null {
  const table = loadMmsRoutes();
  if (!table) return null;

  // Fast path: exact match (no delegation needed)
  if (table.routes[prefix]) {
    return { modelId: prefix, route: normalizeResolvedRoute(table.routes[prefix]) };
  }

  // Delegate fuzzy matching to discuss-lib, passing the same routes file
  const resolved = fuzzyResolveModel(prefix, {
    model_routes_path: getMmsRoutesPath(),
  });
  if (resolved && table.routes[resolved]) {
    return { modelId: resolved, route: normalizeResolvedRoute(table.routes[resolved]) };
  }

  const lower = prefix.toLowerCase();
  const matches = Object.entries(table.routes).filter(([modelId]) => modelId.toLowerCase().startsWith(lower));
  matches.sort((a, b) => {
    const priorityDelta = (b[1].priority ?? 0) - (a[1].priority ?? 0);
    return priorityDelta || b[0].localeCompare(a[0]);
  });
  const best = matches[0];
  return best ? { modelId: best[0], route: normalizeResolvedRoute(best[1]) } : null;
}

/**
 * Get fallback routes for a model (alternate channels for same model).
 * Used for channel retry before model downgrade on 429.
 */
export function getModelFallbackRoutes(modelId: string): MmsFallbackRoute[] {
  const route = resolveModelRoute(modelId);
  return route?.fallback_routes ?? [];
}

export function isMmsAvailable(): boolean {
  return loadMmsRoutes() !== null;
}

export function invalidateCache(): void {
  cache = null;
  lineupCache = null;
  resolvedPath = null;
  invalidateMmsBundleCache();
}

export interface MmsRoutesMeta {
  file_path: string;
  exists: boolean;
  route_count: number;
  mtime_iso: string | null;
  size_bytes: number | null;
  route_source?: string;
  bundle?: Record<string, unknown>;
}

export function getMmsRoutesMeta(): MmsRoutesMeta {
  const routesPath = getMmsRoutesPath();
  const table = loadMmsRoutes();
  let mtimeIso: string | null = null;
  let sizeBytes: number | null = null;
  try {
    const stat = fs.statSync(routesPath);
    mtimeIso = new Date(stat.mtimeMs).toISOString();
    sizeBytes = stat.size;
  } catch {
    // ignore
  }
  return {
    file_path: routesPath,
    exists: getMtimeMs(routesPath) !== null,
    route_count: table ? Object.keys(table.routes).length : 0,
    mtime_iso: mtimeIso,
    size_bytes: sizeBytes,
    route_source: getMmsRouteSource(),
    bundle: getMmsBundleRunMetadata(),
  };
}

// ── MMS Channel Cache (read-only scan of ~/.config/mms/cache/models_*.json) ──

export interface MmsChannelCache {
  raw_models: string[];
  working_url: string | null;
  base_source: string;
  error: string | null;
  error_kind: string | null;
}

export interface MmsChannelInfo {
  id: string;
  raw_models: string[];
  model_count: number;
  working_url: string | null;
  base_source: string;
  error: string | null;
  error_kind: string | null;
  anthropic_base_url?: string;
  route_role: 'main' | 'fallback' | 'none';
}

function getMmsCacheDir(): string {
  const routesPath = getMmsRoutesPath();
  return path.join(path.dirname(routesPath), 'cache');
}

function loadMmsChannelCache(channelId: string): MmsChannelCache | null {
  const cacheDir = getMmsCacheDir();
  const filePath = path.join(cacheDir, `models_${channelId}.json`);
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as MmsChannelCache;
  } catch {
    return null;
  }
}

export function listMmsChannels(): MmsChannelInfo[] {
  const cacheDir = getMmsCacheDir();
  if (!fs.existsSync(cacheDir)) return [];

  const table = loadMmsRoutes();
  const mainProviders = new Set<string>();
  const fallbackProviders = new Set<string>();

  if (table) {
    for (const route of Object.values(table.routes)) {
      mainProviders.add(route.provider_id);
      for (const fb of route.fallback_routes || []) {
        fallbackProviders.add(fb.provider_id);
      }
    }
  }

  // Load anthropic_base_urls.json for URL mapping
  // Values may be {url, ts} objects (not plain strings)
  let baseUrls: Record<string, { url: string; ts?: string }> = {};
  try {
    const baseUrlPath = path.join(cacheDir, 'anthropic_base_urls.json');
    const raw = fs.readFileSync(baseUrlPath, 'utf-8');
    baseUrls = JSON.parse(raw) as Record<string, { url: string; ts?: string }>;
  } catch {
    // ignore
  }

  const channels: MmsChannelInfo[] = [];

  for (const file of fs.readdirSync(cacheDir)) {
    const match = file.match(/^models_(.+)\.json$/);
    if (!match) continue;

    const channelId = match[1];
    const cache = loadMmsChannelCache(channelId);
    if (!cache) continue;

    const baseUrlKey = Object.keys(baseUrls).find((k) => k.startsWith(channelId + '::'));
    const baseUrlEntry = baseUrlKey ? baseUrls[baseUrlKey] : undefined;
    const anthropicBaseUrl = baseUrlEntry
      ? (typeof baseUrlEntry === 'string' ? baseUrlEntry : baseUrlEntry.url)
      : undefined;

    let role: 'main' | 'fallback' | 'none' = 'none';
    if (mainProviders.has(channelId)) role = 'main';
    else if (fallbackProviders.has(channelId)) role = 'fallback';

    channels.push({
      id: channelId,
      raw_models: cache.raw_models,
      model_count: cache.raw_models.length,
      working_url: cache.working_url,
      base_source: cache.base_source,
      error: cache.error,
      error_kind: cache.error_kind,
      anthropic_base_url: anthropicBaseUrl,
      route_role: role,
    });
  }

  return channels.sort((a, b) => {
    const roleOrder = { main: 0, fallback: 1, none: 2 };
    if (roleOrder[a.route_role] !== roleOrder[b.route_role]) {
      return roleOrder[a.route_role] - roleOrder[b.route_role];
    }
    return a.id.localeCompare(b.id);
  });
}
