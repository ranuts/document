#!/usr/bin/env node
/**
 * Whitelist-protected vendor sync for ranuts/sdkjs and ranuts/web-apps.
 *
 * Downloads the prebuilt offline release tarball + SHA256SUMS.txt from the
 * ranuts thin-fork GitHub Releases, verifies the SHA-256 digest before
 * extracting, and copies files into public/sdkjs/ and public/web-apps/ while
 * preserving every repo-local customized file documented in NOTICE Section 5(a)
 * and blocking unwanted artifacts (uncompressed x2t.wasm, source maps, help).
 *
 * Usage:
 *   node bin/sync-vendor.ts [--component sdkjs|web-apps|all] [--tag ranuts-v9.3.0.133-2] [--dry-run]
 *   node bin/sync-vendor.ts --component sdkjs --from-dir /path/to/extracted/sdkjs [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type VendorComponent = 'sdkjs' | 'web-apps';

export type VendorFileDisposition = 'sync' | 'protected' | 'blocked';

export interface VendorComponentConfig {
  readonly repo: string;
  readonly asset: string;
  readonly topDir: string;
  readonly targetRel: string;
}

export interface SyncVendorOptions {
  component: VendorComponent;
  sourceDir: string;
  targetDir: string;
  dryRun?: boolean;
}

export interface SyncVendorResult {
  component: VendorComponent;
  dryRun: boolean;
  totalScanned: number;
  written: string[];
  unchanged: string[];
  protectedFiles: string[];
  blockedFiles: string[];
}

export interface SyncVendorCliOptions {
  component: VendorComponent | 'all';
  tag: string;
  fromDir: string | null;
  dryRun: boolean;
  skipPost: boolean;
}

const ROOT = resolve(import.meta.dirname, '..');

export const DEFAULT_VENDOR_TAG = 'ranuts-v9.3.0.133-2';

export const VENDOR_COMPONENTS: Readonly<Record<VendorComponent, VendorComponentConfig>> = Object.freeze({
  sdkjs: Object.freeze({
    repo: 'ranuts/sdkjs',
    asset: 'sdkjs-offline.tar.gz',
    topDir: 'sdkjs',
    targetRel: 'public/sdkjs',
  }),
  'web-apps': Object.freeze({
    repo: 'ranuts/web-apps',
    asset: 'web-apps-offline.tar.gz',
    topDir: 'web-apps',
    targetRel: 'public/web-apps',
  }),
});

/**
 * Repo-local customized paths documented in NOTICE Section 5(a) and pinned by
 * test/unit/vendor-contract.test.ts. These must never be overwritten by a
 * vendor tarball sync.
 */
export const PROTECTED_VENDOR_PATHS: Readonly<Record<VendorComponent, readonly (string | RegExp)[]>> = Object.freeze({
  sdkjs: Object.freeze([
    'common/wasm/x2t/x2t_helper.js',
    'common/wasm/x2t/x2t.worker.js',
    'common/wasm/x2t/x2t.wasm.br',
    'common/AllFonts.js',
    'slide/themes/themes.js',
    /^common\/Images\/fonts_thumbnail.*\.png(?:\.bin)?$/,
  ]),
  'web-apps': Object.freeze([/^apps\/(?:common|[^/]+\/main)\/index[^/]*\.html$/]),
});

/**
 * Artifacts that must never be copied into public/ even if present in a
 * tarball (uncompressed 42 MB x2t.wasm, source maps, trimmed help trees).
 */
export const BLOCKED_VENDOR_PATHS: Readonly<Record<VendorComponent, readonly (string | RegExp)[]>> = Object.freeze({
  sdkjs: Object.freeze(['common/wasm/x2t/x2t.wasm', /\.map$/]),
  'web-apps': Object.freeze([/^apps\/[^/]+\/main\/resources\/help(?:\/|$)/, /\.map$/]),
});

function matchesAny(relPath: string, rules: readonly (string | RegExp)[]): boolean {
  for (const rule of rules) {
    if (typeof rule === 'string' ? relPath === rule : rule.test(relPath)) return true;
  }
  return false;
}

export function normalizeRelPath(relPath: string): string {
  return relPath.replaceAll('\\', '/').replace(/^\/+/, '');
}

export function classifyVendorFile(component: VendorComponent, relPath: string): VendorFileDisposition {
  const normalized = normalizeRelPath(relPath);
  const protectedRules = PROTECTED_VENDOR_PATHS[component];
  const blockedRules = BLOCKED_VENDOR_PATHS[component];
  if (!protectedRules || !blockedRules) {
    throw new Error(`Unknown vendor component: ${component}`);
  }
  if (matchesAny(normalized, protectedRules)) return 'protected';
  if (matchesAny(normalized, blockedRules)) return 'blocked';
  return 'sync';
}

export function parseSha256Sums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    sums.set(match[2].trim(), match[1].toLowerCase());
  }
  return sums;
}

export function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function verifyFileSha256(filePath: string, expectedHash: string): string {
  const actual = sha256File(filePath);
  const expected = expectedHash.toLowerCase();
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${filePath}: expected ${expected}, got ${actual}`);
  }
  return actual;
}

function walkFiles(baseDir: string, currentDir: string = baseDir, acc: string[] = []): string[] {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(baseDir, fullPath, acc);
    } else if (entry.isFile()) {
      const rel = normalizeRelPath(fullPath.slice(baseDir.length + 1));
      acc.push(rel);
    }
  }
  return acc;
}

export function syncVendorTree({
  component,
  sourceDir,
  targetDir,
  dryRun = false,
}: SyncVendorOptions): SyncVendorResult {
  if (!existsSync(sourceDir)) {
    throw new Error(`Source directory does not exist: ${sourceDir}`);
  }
  const files = walkFiles(sourceDir).sort();
  const written: string[] = [];
  const unchanged: string[] = [];
  const protectedFiles: string[] = [];
  const blockedFiles: string[] = [];

  for (const rel of files) {
    const disposition = classifyVendorFile(component, rel);
    if (disposition === 'protected') {
      protectedFiles.push(rel);
      continue;
    }
    if (disposition === 'blocked') {
      blockedFiles.push(rel);
      continue;
    }
    const srcPath = join(sourceDir, rel);
    const destPath = join(targetDir, rel);
    if (existsSync(destPath) && readFileSync(srcPath).equals(readFileSync(destPath))) {
      unchanged.push(rel);
      continue;
    }
    written.push(rel);
    if (!dryRun) {
      mkdirSync(dirname(destPath), { recursive: true });
      copyFileSync(srcPath, destPath);
    }
  }

  return {
    component,
    dryRun,
    totalScanned: files.length,
    written,
    unchanged,
    protectedFiles,
    blockedFiles,
  };
}

export function parseArgs(argv: string[]): SyncVendorCliOptions {
  const opts: SyncVendorCliOptions = {
    component: 'all',
    tag: DEFAULT_VENDOR_TAG,
    fromDir: null,
    dryRun: false,
    skipPost: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--skip-post') {
      opts.skipPost = true;
    } else if (arg === '--component' && argv[i + 1]) {
      opts.component = argv[++i] as VendorComponent | 'all';
    } else if (arg === '--tag' && argv[i + 1]) {
      opts.tag = argv[++i];
    } else if (arg === '--from-dir' && argv[i + 1]) {
      opts.fromDir = resolve(argv[++i]);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node bin/sync-vendor.ts [options]',
          '',
          'Options:',
          '  --component <sdkjs|web-apps|all>  Component to sync (default: all)',
          `  --tag <release-tag>               GitHub Release tag (default: ${DEFAULT_VENDOR_TAG})`,
          '  --from-dir <dir>                  Sync from a local extracted directory (no download)',
          '  --dry-run                         Verify & report changes without writing to public/',
          '  --skip-post                       Skip post-sync locale-fill hook for web-apps',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`Unrecognised argument: ${arg}`);
    }
  }
  if (!['sdkjs', 'web-apps', 'all'].includes(opts.component)) {
    throw new Error(`Invalid --component "${opts.component}". Expected sdkjs, web-apps, or all.`);
  }
  if (opts.fromDir && opts.component === 'all') {
    throw new Error('--from-dir requires --component sdkjs or --component web-apps');
  }
  return opts;
}

async function downloadToFile(url: string, destPath: string): Promise<void> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(destPath, bytes);
}

async function syncComponentFromRelease(
  component: VendorComponent,
  tag: string,
  dryRun: boolean,
): Promise<SyncVendorResult> {
  const cfg = VENDOR_COMPONENTS[component];
  const baseUrl = `https://github.com/${cfg.repo}/releases/download/${encodeURIComponent(tag)}`;
  const workDir = mkdtempSync(join(tmpdir(), `ranuts-sync-${component}-`));
  try {
    const sumsPath = join(workDir, 'SHA256SUMS.txt');
    const archivePath = join(workDir, cfg.asset);
    console.log(`[sync-vendor] Downloading ${cfg.repo}@${tag} (${cfg.asset})...`);
    await downloadToFile(`${baseUrl}/SHA256SUMS.txt`, sumsPath);
    const sums = parseSha256Sums(readFileSync(sumsPath, 'utf8'));
    const expectedHash = sums.get(cfg.asset);
    if (!expectedHash) {
      throw new Error(`SHA256SUMS.txt from ${cfg.repo}@${tag} does not list ${cfg.asset}`);
    }
    await downloadToFile(`${baseUrl}/${cfg.asset}`, archivePath);
    const verifiedHash = verifyFileSha256(archivePath, expectedHash);
    console.log(`[sync-vendor] Verified SHA-256 (${verifiedHash.slice(0, 12)}...) for ${cfg.asset}`);

    const extractDir = join(workDir, 'extracted');
    mkdirSync(extractDir, { recursive: true });
    execFileSync('tar', ['-xzf', archivePath, '-C', extractDir], { stdio: 'inherit' });

    const sourceDir = join(extractDir, cfg.topDir);
    return syncVendorTree({
      component,
      sourceDir,
      targetDir: resolve(ROOT, cfg.targetRel),
      dryRun,
    });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const components: VendorComponent[] = opts.component === 'all' ? ['sdkjs', 'web-apps'] : [opts.component];
  const results: SyncVendorResult[] = [];

  for (const component of components) {
    const cfg = VENDOR_COMPONENTS[component];
    const result = opts.fromDir
      ? syncVendorTree({
          component,
          sourceDir: opts.fromDir,
          targetDir: resolve(ROOT, cfg.targetRel),
          dryRun: opts.dryRun,
        })
      : await syncComponentFromRelease(component, opts.tag, opts.dryRun);
    results.push(result);
    console.log(
      `[sync-vendor] ${component}${opts.dryRun ? ' (dry-run)' : ''}: ` +
        `${result.written.length} updated, ${result.unchanged.length} unchanged, ` +
        `${result.protectedFiles.length} protected, ${result.blockedFiles.length} blocked ` +
        `(scanned ${result.totalScanned})`,
    );
  }

  const webAppsResult = results.find((r) => r.component === 'web-apps');
  if (!opts.dryRun && !opts.skipPost && webAppsResult && webAppsResult.written.length > 0) {
    console.log('[sync-vendor] Running bin/locale-fill.ts to preserve filled web-apps locale keys...');
    execFileSync(process.execPath, [resolve(ROOT, 'bin/locale-fill.ts')], { cwd: ROOT, stdio: 'inherit' });
  }

  if (!opts.dryRun) {
    console.log('[sync-vendor] Done. Next: pnpm test test/unit/vendor-contract.test.ts && pnpm run lint:ts');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[sync-vendor] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
