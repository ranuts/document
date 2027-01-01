import { readdirSync, readFileSync } from 'node:fs';
import type { PlaywrightTestConfig } from '@playwright/test';

// Longest-processing-time assignment uses measured per-file execution time,
// not file order or equal test counts. New specs receive the median weight.
export function balanceTestFiles(files: string[], timings: Record<string, number>, total: number): string[][] {
  if (!Number.isInteger(total) || total < 1) throw new Error('Shard count must be a positive integer');
  const measured = Object.values(timings)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const fallback = measured[Math.floor(measured.length / 2)] || 1;
  const weight = (file: string) => (timings[file] > 0 ? timings[file] : fallback);
  const shards: string[][] = Array.from({ length: total }, () => []);
  const loads: number[] = Array(total).fill(0);
  for (const file of [...new Set(files)].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const index = loads.indexOf(Math.min(...loads));
    shards[index].push(file);
    loads[index] += weight(file);
  }
  return shards.map((shardFiles) => shardFiles.sort());
}

export function selectShard(shards: string[][], shard: string): string[] {
  const match = /^(\d+)\/(\d+)$/.exec(shard);
  if (!match || Number(match[2]) !== shards.length) throw new Error(`Invalid CI shard: ${shard}`);
  const selected = shards[Number(match[1]) - 1];
  if (!selected?.length) throw new Error(`Empty or invalid CI shard: ${shard}`);
  return selected;
}

export function ciTestMatch(suite: 'preview' | 'pages' | 'browsers'): Pick<PlaywrightTestConfig, 'testMatch'> {
  const shard = process.env.E2E_SHARD;
  if (!shard) return {};
  const total = Number(shard.split('/')[1]);
  const files = (readdirSync(new URL('../test/e2e/', import.meta.url), { recursive: true }) as string[])
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => file.replaceAll('\\', '/'));
  let key: string = suite;
  if (suite === 'browsers') {
    const browser = process.env.E2E_BROWSER;
    if (!browser || !['webkit', 'firefox'].includes(browser))
      throw new Error('Browser shards require E2E_BROWSER=webkit or firefox');
    key = browser;
  }
  const timings = JSON.parse(readFileSync(new URL('./ci-shard-timings.json', import.meta.url), 'utf8')) as Record<
    string,
    Record<string, number>
  >;
  return {
    testMatch: selectShard(balanceTestFiles(files, timings[key], total), shard).map((file) => `**/test/e2e/${file}`),
  };
}
