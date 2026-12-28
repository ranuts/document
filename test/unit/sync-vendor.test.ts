// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyVendorFile,
  DEFAULT_VENDOR_TAG,
  parseArgs,
  parseSha256Sums,
  syncVendorTree,
  verifyFileSha256,
} from '../../bin/sync-vendor.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('bin/sync-vendor.mjs', () => {
  it('parses SHA256SUMS.txt entries including binary-mode asterisk prefixes', () => {
    const digestA = 'a'.repeat(64);
    const digestB = 'B'.repeat(64);
    const sums = parseSha256Sums(`${digestA}  sdkjs-offline.tar.gz\n${digestB} *web-apps-offline.tar.gz\n\n`);
    expect(sums.get('sdkjs-offline.tar.gz')).toBe(digestA);
    expect(sums.get('web-apps-offline.tar.gz')).toBe('b'.repeat(64));
  });

  it('verifies file SHA-256 and rejects tampered archives', () => {
    const dir = makeTempDir('sync-vendor-sha-');
    const archive = join(dir, 'bundle.tar.gz');
    writeFileSync(archive, 'verified payload', 'utf8');
    const expected = createHash('sha256').update('verified payload').digest('hex');

    expect(verifyFileSha256(archive, expected)).toBe(expected);
    expect(() => verifyFileSha256(archive, '0'.repeat(64))).toThrow(/SHA-256 mismatch/);
  });

  it('protects every NOTICE-documented sdkjs customization and blocks unwanted artifacts', () => {
    const protectedCases = [
      'common/wasm/x2t/x2t_helper.js',
      'common/wasm/x2t/x2t.worker.js',
      'common/wasm/x2t/x2t.wasm.br',
      'common/AllFonts.js',
      'slide/themes/themes.js',
      'common/Images/fonts_thumbnail.png',
      'common/Images/fonts_thumbnail@2x.png.bin',
    ];
    for (const rel of protectedCases) {
      expect(classifyVendorFile('sdkjs', rel), rel).toBe('protected');
    }

    expect(classifyVendorFile('sdkjs', 'common/wasm/x2t/x2t.wasm')).toBe('blocked');
    expect(classifyVendorFile('sdkjs', 'cell/sdk-all-min.js.map')).toBe('blocked');
    expect(classifyVendorFile('sdkjs', 'cell/sdk-all-min.js')).toBe('sync');
  });

  it('protects neutral web-apps entry HTML shells and blocks help bundles & source maps', () => {
    const protectedCases = [
      'apps/common/main/index.html',
      'apps/documenteditor/main/index.html',
      'apps/spreadsheeteditor/main/index_loader.html',
      'apps/presentationeditor/main/index.html',
      'apps/pdfeditor/main/index.html',
    ];
    for (const rel of protectedCases) {
      expect(classifyVendorFile('web-apps', rel), rel).toBe('protected');
    }

    expect(classifyVendorFile('web-apps', 'apps/documenteditor/main/resources/help/en/index.html')).toBe('blocked');
    expect(classifyVendorFile('web-apps', 'apps/documenteditor/main/app.js.map')).toBe('blocked');
    expect(classifyVendorFile('web-apps', 'apps/documenteditor/main/app.js')).toBe('sync');
    expect(classifyVendorFile('web-apps', 'apps/api/documents/api.js')).toBe('sync');
  });

  it('syncs updated vendor files while leaving protected files untouched and skipping blocked ones', () => {
    const src = makeTempDir('sync-vendor-src-');
    const dst = makeTempDir('sync-vendor-dst-');

    writeTree(dst, {
      'cell/sdk-all-min.js': 'old-cell-sdk',
      'word/sdk-all-min.js': 'same-word-sdk',
      'common/wasm/x2t/x2t_helper.js': 'repo-patched-x2t-helper',
      'common/AllFonts.js': 'repo-open-source-fonts',
    });

    writeTree(src, {
      'cell/sdk-all-min.js': 'new-cell-sdk',
      'word/sdk-all-min.js': 'same-word-sdk',
      'common/wasm/x2t/x2t_helper.js': 'upstream-x2t-helper',
      'common/AllFonts.js': 'upstream-proprietary-fonts',
      'common/wasm/x2t/x2t.wasm': 'uncompressed-wasm',
      'cell/sdk-all-min.js.map': 'source-map',
    });

    const dry = syncVendorTree({ component: 'sdkjs', sourceDir: src, targetDir: dst, dryRun: true });
    expect(dry.written).toEqual(['cell/sdk-all-min.js']);
    expect(dry.unchanged).toEqual(['word/sdk-all-min.js']);
    expect(dry.protectedFiles).toEqual(['common/AllFonts.js', 'common/wasm/x2t/x2t_helper.js']);
    expect(dry.blockedFiles).toEqual(['cell/sdk-all-min.js.map', 'common/wasm/x2t/x2t.wasm']);
    expect(readFileSync(join(dst, 'cell/sdk-all-min.js'), 'utf8')).toBe('old-cell-sdk');

    const applied = syncVendorTree({ component: 'sdkjs', sourceDir: src, targetDir: dst, dryRun: false });
    expect(applied.written).toEqual(['cell/sdk-all-min.js']);
    expect(readFileSync(join(dst, 'cell/sdk-all-min.js'), 'utf8')).toBe('new-cell-sdk');
    expect(readFileSync(join(dst, 'common/wasm/x2t/x2t_helper.js'), 'utf8')).toBe('repo-patched-x2t-helper');
    expect(readFileSync(join(dst, 'common/AllFonts.js'), 'utf8')).toBe('repo-open-source-fonts');
    expect(() => readFileSync(join(dst, 'common/wasm/x2t/x2t.wasm'))).toThrow();
    expect(() => readFileSync(join(dst, 'cell/sdk-all-min.js.map'))).toThrow();
  });

  it('validates CLI arguments cleanly', () => {
    expect(parseArgs([])).toEqual({
      component: 'all',
      tag: DEFAULT_VENDOR_TAG,
      fromDir: null,
      dryRun: false,
      skipPost: false,
    });
    expect(parseArgs(['--component', 'sdkjs', '--tag', 'ranuts-v9.3.0.133-3', '--dry-run'])).toMatchObject({
      component: 'sdkjs',
      tag: 'ranuts-v9.3.0.133-3',
      dryRun: true,
    });
    expect(() => parseArgs(['--component', 'invalid'])).toThrow(/Invalid --component/);
    expect(() => parseArgs(['--from-dir', '/tmp/x'])).toThrow(/--from-dir requires/);
    expect(() => parseArgs(['--unknown'])).toThrow(/Unrecognised argument/);
  });
});
