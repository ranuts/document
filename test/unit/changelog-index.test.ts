// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const CHANGELOG_DIR = resolve(ROOT, 'docs/changelogs');

const REQUIRED_SECTIONS = [
  '## Context',
  '## Thinking and evaluation',
  '## Approach',
  '## Problems and fixes',
  '## Verification',
  '## Leftovers',
];

describe('docs/changelogs index and structure', () => {
  const readme = readFileSync(resolve(CHANGELOG_DIR, 'README.md'), 'utf8');
  const entries = readdirSync(CHANGELOG_DIR)
    .filter((file) => file !== 'README.md' && file.endsWith('.md'))
    .sort();

  it('indexes every process log in docs/changelogs/README.md', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const file of entries) {
      expect(readme, `${file} is missing from docs/changelogs/README.md`).toContain(file);
    }
  });

  it('enforces the 6-section template on all entries from 2026-12-06 onward', () => {
    const recent = entries.filter((file) => file >= '2026-12-06');
    expect(recent.length).toBeGreaterThan(0);
    for (const file of recent) {
      const content = readFileSync(resolve(CHANGELOG_DIR, file), 'utf8');
      for (const heading of REQUIRED_SECTIONS) {
        expect(content, `${file} is missing required section "${heading}"`).toContain(heading);
      }
    }
  });
});
