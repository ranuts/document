// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it.each(['index.js', 'index.cjs'])(
  'does not trust WebAssembly.Memory({ address: "i64" }) in @wllama/wllama 4.x: %s',
  (file) => {
    const source = readFileSync(`packages/agent-core/node_modules/@wllama/wllama/esm/${file}`, 'utf8');
    // wllama 4.0 removed the buggy isSupportMem64 Memory constructor probe entirely.
    expect(source).not.toMatch(/address:\s*['"]i64['"]/);
  },
);
