// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';

const readCss = (file: string): string =>
  readFileSync(file, 'utf8').replace(/@import\s+['"](\.[^'"]+)['"]\s*;/g, (_, rel: string) =>
    readCss(resolve(dirname(file), rel)),
  );

it('resolves every assistant design-token role against the installed foundation or host hooks', () => {
  const host = readCss('styles/assistant.css');
  const foundation = readFileSync('public/ran-tokens.css', 'utf8');
  const definitions = new Set([...`${foundation}\n${host}`.matchAll(/(--ran-[\w-]+)\s*:/g)].map((m) => m[1]));
  const missing = [...new Set([...host.matchAll(/var\((--ran-[\w-]+)/g)].map((m) => m[1]))].filter(
    (name) => !definitions.has(name),
  );
  // Fallbacks cannot silently conceal a misspelled or removed design role.
  expect(missing).toEqual([]);
});
