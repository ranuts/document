import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  css?: string[];
  assets?: string[];
  imports?: string[];
  dynamicImports?: string[];
}

type ViteManifest = Record<string, ManifestChunk>;
type OfflineCapability = 'webgpu' | 'pdf';

const ASSISTANT_ENTRY = 'lib/agent-plugin/agent-plugin.ts';
const GENERATED_ASSET = /^assets\/[A-Za-z0-9_.-]+\.(?:m?js|css|wasm|woff2)$/;

const CAPABILITIES: readonly OfflineCapability[] = ['webgpu', 'pdf'];

// Online-only dynamic dependencies never execute offline (install prompt, cloud LLM SDKs).
function isOnlineOnly(source: string): boolean {
  const normalized = '/' + source;
  return (
    /\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)@khmyznikov\/pwa-install\//.test(normalized) ||
    /\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)@anthropic-ai\/sdk\//.test(normalized)
  );
}

// ranui ships ~80 per-icon / per-spinner dynamic chunks; precache only the small set
// the app shell and controls can display offline, leaving the rest to runtime caching.
const USED_RANUI_DYNAMIC_ASSET =
  /\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)ranui\/dist\/(?:chunks|pure)\/(?:circle-spin|loading|loading-scene|chevron-down|close|close-circle|close-circle-fill|search|check|check-circle|check-circle-fill|warning-circle|warning-circle-fill|info-circle|info-circle-fill)(?:-[A-Za-z0-9_-]+)?\.js$/;

function isUnusedRanuiDynamicAsset(source: string): boolean {
  const normalized = '/' + source;
  if (!/\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)ranui\/dist\/(?:chunks|pure)\//.test(normalized)) {
    return false;
  }
  return !USED_RANUI_DYNAMIC_ASSET.test(normalized);
}

// Match source identities, never emitted hashes or arbitrary page-supplied URLs.
function capabilityFor(source: string): OfflineCapability | undefined {
  if (/\/node_modules\/@mlc-ai\/web-llm\//.test('/' + source)) return 'webgpu';
  if (
    /\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)pdfjs-dist\//.test('/' + source) ||
    /\/node_modules\/(?:(?:\.pnpm\/[^/]+\/node_modules\/)?)pdf-lib\//.test('/' + source) ||
    source.endsWith('/pdf-reference-reader.ts') ||
    /(?:^|\/)lib\/pdf-measure\/(?:overlay|pdf-persist|snap|mcp-bridge)\.ts$/.test(source)
  )
    return 'pdf';
  return undefined;
}

/** Follow edges within one capability; shared UI cycles never pull other engines in. */
function collectAssets(
  manifest: ViteManifest,
  roots: string[],
  assetOwners: Map<string, OfflineCapability>,
  allowed?: Set<string>,
  owner?: OfflineCapability,
) {
  const visited = new Set<string>();
  const assets = new Set<string>();
  const add = (asset: string) => {
    if (!GENERATED_ASSET.test(asset)) throw new Error(`Unsupported offline asset: ${asset}`);
    const capability = assetOwners.get(asset) ?? (/(?:^|\/)webllm\.worker-/.test(asset) ? 'webgpu' : undefined);
    if (!capability || capability === owner) assets.add(`/${asset}`);
  };
  const visit = (key: string) => {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing offline manifest dependency: ${key}`);
    const source = chunk.src ?? key;
    if (isOnlineOnly(source) || isUnusedRanuiDynamicAsset(source)) return;
    const capability = capabilityFor(source);
    if (capability && capability !== owner) return;
    if (allowed && !allowed.has(key)) return;
    for (const asset of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) add(asset);
    for (const imported of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) visit(imported);
  };
  for (const root of roots) visit(root);
  return { assets, visited };
}

/** Core app dependencies install first; optional inference assets need explicit opt-in. */
export async function stampOfflineAssets(directory: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(directory, '.vite', 'manifest.json'), 'utf8')) as ViteManifest;
  const entries = Object.entries(manifest)
    .filter(([, chunk]) => chunk.isEntry)
    .map(([key]) => key);
  const assistant = Object.keys(manifest).filter(
    (key) => key === ASSISTANT_ENTRY || manifest[key].src === ASSISTANT_ENTRY,
  );
  if (!entries.length || assistant.length !== 1) throw new Error('Missing offline app or assistant manifest entry');
  const assetOwners = new Map<string, OfflineCapability>();
  for (const [key, chunk] of Object.entries(manifest)) {
    const capability = capabilityFor(chunk.src ?? key);
    if (capability) for (const asset of [chunk.file, ...(chunk.assets ?? [])]) assetOwners.set(asset, capability);
  }
  const { assets: core } = collectAssets(manifest, [...entries, ...assistant], assetOwners);
  const capabilityAssets: Record<string, string[]> = {};
  // Traversing a runtime root can point back into the UI chunk. Cut those
  // shared edges at the already-collected core graph before following lazy imports.
  const runtimeKeys = new Set(Object.keys(manifest).filter((key) => !core.has(`/${manifest[key].file}`)));
  for (const capability of CAPABILITIES) {
    const roots = Object.keys(manifest).filter((key) => capabilityFor(manifest[key].src ?? key) === capability);
    const { assets } = collectAssets(manifest, roots, assetOwners, runtimeKeys, capability);
    if (capability === 'webgpu') {
      for (const chunk of Object.values(manifest))
        for (const asset of chunk.assets ?? []) if (/(?:^|\/)webllm\.worker-/.test(asset)) assets.add(`/${asset}`);
    }
    capabilityAssets[capability] = [...assets].filter((asset) => !core.has(asset)).sort();
  }
  const fonts = (await readdir(join(directory, 'ran-fonts'))).filter((name) => name.endsWith('.woff2'));
  for (const name of fonts) core.add(`/ran-fonts/${name}`);
  // Vite-only previews retain the stable token URL; production builds may
  // fingerprint it. Both shipped styles must work before any offline reload.
  for (const name of await readdir(directory))
    if (/^(?:ran-tokens(?:\.[A-Za-z0-9_-]+)?|app-tokens)\.css$/.test(name)) core.add(`/${name}`);
  if ((await readdir(join(directory, 'ran-fonts'))).includes('fonts.css')) core.add('/ran-fonts/fonts.css');
  const assets = [...core].sort();
  const path = join(directory, 'sw.js');
  const source = await readFile(path, 'utf8');
  const marker = 'const APP_ASSETS_TO_CACHE = []; // BUILD_APP_ASSETS';
  const assistantMarker = 'const ASSISTANT_CAPABILITY_ASSETS = {}; // BUILD_ASSISTANT_CAPABILITIES';
  if (!source.includes(marker) || !source.includes(assistantMarker))
    throw new Error('Missing offline asset build marker');
  await writeFile(
    path,
    source
      .replace(marker, `const APP_ASSETS_TO_CACHE = ${JSON.stringify(assets)}; // BUILD_APP_ASSETS`)
      .replace(
        assistantMarker,
        `const ASSISTANT_CAPABILITY_ASSETS = ${JSON.stringify(capabilityAssets)}; // BUILD_ASSISTANT_CAPABILITIES`,
      ),
  );
  return assets;
}

if (process.argv[1]?.endsWith('/offline-assets.ts')) await stampOfflineAssets(process.argv[2] ?? 'dist');
