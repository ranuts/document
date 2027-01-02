import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_MAX_LINES = 500;
const SOURCE_ROOTS = ['lib', 'packages', 'styles', 'bin'] as const;
const SOURCE_EXTENSIONS = new Set(['.ts', '.css']);
const BASELINE_REL_PATH = 'bin/file-size-baseline.json';

export interface FileSizeViolation {
  file: string;
  lines: number;
  limit: number;
}

export interface FileSizeReport {
  checked: number;
  violations: FileSizeViolation[];
  baseline: Record<string, number>;
}

function collectSourceFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        const ext = dot >= 0 ? entry.name.slice(dot) : '';
        if (!SOURCE_EXTENSIONS.has(ext)) continue;
        if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts')) continue;
        files.push(relative(root, full).replace(/\\/g, '/'));
      }
    }
  };
  for (const sub of SOURCE_ROOTS) walk(join(root, sub));
  return files.sort();
}

function countLines(filePath: string): number {
  const content = readFileSync(filePath, 'utf8');
  if (content.length === 0) return 0;
  return content.split('\n').length;
}

export function loadFileSizeBaseline(root: string): Record<string, number> {
  const p = join(root, BASELINE_REL_PATH);
  if (!existsSync(p)) return {};
  return JSON.parse(readFileSync(p, 'utf8')) as Record<string, number>;
}

export function verifyFileSizes(root: string, maxLines = DEFAULT_MAX_LINES): FileSizeReport {
  const recorded = loadFileSizeBaseline(root);
  const files = collectSourceFiles(root);
  const violations: FileSizeViolation[] = [];
  const nextBaseline: Record<string, number> = {};

  for (const rel of files) {
    const lines = countLines(join(root, rel));
    const cap = recorded[rel] ?? maxLines;
    if (lines > cap) {
      violations.push({ file: rel, lines, limit: cap });
    }
    if (lines > maxLines) {
      nextBaseline[rel] = Math.min(lines, cap);
    }
  }

  return { checked: files.length, violations, baseline: nextBaseline };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const write = process.argv.includes('--write');
  const report = verifyFileSizes(root);

  if (write) {
    const fresh: Record<string, number> = {};
    for (const rel of collectSourceFiles(root)) {
      const lines = countLines(join(root, rel));
      if (lines > DEFAULT_MAX_LINES) fresh[rel] = lines;
    }
    writeFileSync(join(root, BASELINE_REL_PATH), `${JSON.stringify(fresh, null, 2)}\n`, 'utf8');
    console.log(
      `Recorded ${Object.keys(fresh).length} oversized files (> ${DEFAULT_MAX_LINES} lines) in ${BASELINE_REL_PATH}.`,
    );
  } else if (report.violations.length > 0) {
    console.error(`File-size ratchet failed (${report.violations.length} violation(s)):`);
    for (const v of report.violations) {
      console.error(`  ${v.file}: ${v.lines} lines (limit ${v.limit})`);
    }
    console.error('Split oversized files rather than raising the baseline.');
    process.exitCode = 1;
  } else {
    console.log(
      `File-size ratchet passed (${report.checked} files checked, ${Object.keys(report.baseline).length} grandfathered).`,
    );
  }
}
