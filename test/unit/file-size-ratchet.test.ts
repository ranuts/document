// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyFileSizes } from '../../bin/verify-file-size.ts';

const ROOT = resolve(__dirname, '../..');

const FIRST_PARTY_PUBLIC_SCRIPTS = [
  'public/document_editor_service_worker.js',
  'public/history-recent.js',
  'public/landing-prefetch.js',
  'public/lang-switch.js',
  'public/open-local.js',
  'public/sw-register.js',
  'public/sw.js',
  'public/theme-presentation.js',
] as const;

describe('file-size ratchet gate', () => {
  it('enforces the 500-line ceiling on new/normal files and prevents grandfathered files from growing', () => {
    const report = verifyFileSizes(ROOT);
    expect(report.checked).toBeGreaterThan(100);
    expect(report.violations).toEqual([]);
  });
});

describe('first-party public/*.js contract guards', () => {
  it('parses cleanly with Node syntax checking and stays covered by oxlint', () => {
    const oxlint = JSON.parse(readFileSync(resolve(ROOT, '.oxlintrc.json'), 'utf8')) as {
      ignorePatterns?: string[];
    };
    const ignored = new Set(oxlint.ignorePatterns ?? []);

    for (const rel of FIRST_PARTY_PUBLIC_SCRIPTS) {
      const abs = resolve(ROOT, rel);
      expect(existsSync(abs), `${rel} should exist`).toBe(true);
      expect(ignored.has(rel), `${rel} must not be excluded from oxlint`).toBe(false);
      const check = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
      expect(check.status, `${rel} syntax error: ${check.stderr}`).toBe(0);
    }
  });
});
