import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const LATEST_APPROVED_SCHEMA = 'mms.model_registry.latest_approved.v1';
const MANIFEST_RELATIVE_PATH = path.join('generated', 'model-registry.latest-approved.json');
const EXPLICIT_MANIFEST_ENV = ['HIVE_MMS_BUNDLE', 'MMS_MODEL_REGISTRY_BUNDLE'];

export class MmsBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MmsBundleError';
  }
}

export interface VerifiedMmsBundleFile {
  path: string;
  canonical_path: string;
  legacy_alias_path: string;
  legacy_alias_compat: boolean;
  sensitivity: string;
  sha256: string;
}

export interface VerifiedMmsBundle {
  schema: 'hive.mms_bundle.verified.v1';
  configRoot: string;
  manifestPath: string;
  routeSource: string;
  revisions: {
    bundle: string;
    model_registry: string;
    route: string;
    policy: string;
    profile: string;
    capability: string;
  };
  files: Record<string, VerifiedMmsBundleFile>;
}

let cache: { signature: string; bundle: VerifiedMmsBundle | null } | null = null;

function clean(value: unknown): string {
  return String(value || '').trim();
}

function expandHome(filePath: string): string {
  if (filePath === '~') return os.homedir();
  return filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath;
}

function getMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function selectManifestPath(): { path: string } | null {
  for (const key of EXPLICIT_MANIFEST_ENV) {
    const value = clean(process.env[key]);
    if (value) return { path: expandHome(value) };
  }

  const strictRoot = clean(process.env.MMS_CONFIG_ROOT);
  if (strictRoot) {
    return { path: path.join(expandHome(strictRoot), MANIFEST_RELATIVE_PATH) };
  }

  const compatRoot = clean(process.env.MMS_CONFIG_DIR);
  if (compatRoot) {
    const manifest = path.join(expandHome(compatRoot), MANIFEST_RELATIVE_PATH);
    if (getMtimeMs(manifest) !== null) return { path: manifest };
  }

  return null;
}

function configRootForManifest(manifestPath: string): string {
  const parent = path.dirname(manifestPath);
  return path.basename(parent) === 'generated' ? path.dirname(parent) : parent;
}

function readJsonObject(filePath: string): Record<string, any> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (error: any) {
    if (error?.code === 'ENOENT') {
      throw new MmsBundleError(`MMS latest-approved manifest is missing: ${filePath}`);
    }
    throw new MmsBundleError(`MMS latest-approved JSON is invalid: ${filePath}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MmsBundleError(`MMS latest-approved JSON root must be an object: ${filePath}`);
  }
  return parsed as Record<string, any>;
}

function safeFilePath(configRoot: string, canonicalPath: unknown, name: string): string {
  const relative = clean(canonicalPath);
  if (!relative) throw new MmsBundleError(`MMS latest-approved file entry missing canonical_path: ${name}`);
  if (path.isAbsolute(relative) || relative.split(/[\\/]+/).includes('..')) {
    throw new MmsBundleError(`MMS latest-approved file entry escapes config root: ${name}`);
  }
  const root = path.resolve(configRoot);
  const filePath = path.resolve(configRoot, relative);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    throw new MmsBundleError(`MMS latest-approved file entry escapes config root: ${name}`);
  }
  return filePath;
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function verifyManifestFiles(configRoot: string, manifest: Record<string, any>): Record<string, VerifiedMmsBundleFile> {
  const rawFiles = manifest.files;
  if (!rawFiles || typeof rawFiles !== 'object' || Array.isArray(rawFiles)) {
    throw new MmsBundleError('MMS latest-approved manifest has no files');
  }

  const files: Record<string, VerifiedMmsBundleFile> = {};
  for (const [name, entry] of Object.entries(rawFiles)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new MmsBundleError(`MMS latest-approved file entry is invalid: ${name}`);
    }
    const record = entry as Record<string, any>;
    const filePath = safeFilePath(configRoot, record.canonical_path, name);
    if (getMtimeMs(filePath) === null) {
      throw new MmsBundleError(`MMS latest-approved file is missing: ${name}: ${filePath}`);
    }
    const actual = sha256File(filePath);
    const expected = clean(record.sha256);
    if (!expected) throw new MmsBundleError(`MMS latest-approved file entry missing sha256: ${name}`);
    if (actual !== expected) throw new MmsBundleError(`MMS latest-approved hash mismatch: ${name}: ${filePath}`);
    files[name] = {
      path: filePath,
      canonical_path: clean(record.canonical_path),
      legacy_alias_path: clean(record.legacy_alias_path),
      legacy_alias_compat: Boolean(record.legacy_alias_compat),
      sensitivity: clean(record.sensitivity),
      sha256: actual,
    };
  }
  return files;
}

function bundleSignature(selection: { path: string } | null): string {
  if (!selection) return 'none';
  return `${selection.path}:${getMtimeMs(selection.path) ?? 'missing'}`;
}

export function loadVerifiedMmsBundle(): VerifiedMmsBundle | null {
  const selection = selectManifestPath();
  const signature = bundleSignature(selection);
  if (!selection) {
    if (cache?.signature === signature) return cache.bundle;
    cache = { signature, bundle: null };
    return null;
  }

  if (getMtimeMs(selection.path) === null) {
    throw new MmsBundleError(`MMS latest-approved manifest is missing: ${selection.path}`);
  }

  const manifest = readJsonObject(selection.path);
  if (manifest.schema !== LATEST_APPROVED_SCHEMA) {
    throw new MmsBundleError(`unexpected MMS latest-approved schema: ${clean(manifest.schema)}`);
  }

  const configRoot = configRootForManifest(selection.path);
  const files = verifyManifestFiles(configRoot, manifest);
  const bundleRevision = clean(manifest.bundle_revision);
  const bundle: VerifiedMmsBundle = {
    schema: 'hive.mms_bundle.verified.v1',
    configRoot,
    manifestPath: selection.path,
    routeSource: `mms:latest-approved:${bundleRevision}`,
    revisions: {
      bundle: bundleRevision,
      model_registry: clean(manifest.model_registry_revision),
      route: clean(manifest.route_revision),
      policy: clean(manifest.policy_revision),
      profile: clean(manifest.profile_revision),
      capability: clean(manifest.capability_revision),
    },
    files,
  };
  cache = { signature, bundle };
  return bundle;
}

export function bundleFilePath(bundle: VerifiedMmsBundle | null, name: string): string | null {
  return bundle?.files[name]?.path ?? null;
}

export function getMmsRouteSource(): string {
  return loadVerifiedMmsBundle()?.routeSource || 'mms:model-routes.json';
}

export function getMmsBundleRunMetadata(): Record<string, unknown> {
  const bundle = loadVerifiedMmsBundle();
  if (!bundle) return { active: false, source: 'legacy' };
  return {
    active: true,
    source: 'latest-approved',
    config_root: bundle.configRoot,
    manifest_path: bundle.manifestPath,
    route_source: bundle.routeSource,
    revisions: bundle.revisions,
    files: Object.fromEntries(
      Object.entries(bundle.files).map(([key, value]) => [
        key,
        { path: value.path, sensitivity: value.sensitivity, sha256: value.sha256 },
      ]),
    ),
  };
}

export function invalidateMmsBundleCache(): void {
  cache = null;
}
