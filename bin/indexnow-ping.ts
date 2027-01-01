#!/usr/bin/env node
/**
 * Zero-dependency IndexNow URL submission script for edit.chaxus.com.
 *
 * Fetches https://edit.chaxus.com/sitemap.xml (or reads dist/sitemap.xml with --local)
 * and submits all URLs to https://api.indexnow.org/indexnow.
 *
 * Usage:
 *   node bin/indexnow-ping.ts            # Fetch live sitemap and submit
 *   node bin/indexnow-ping.ts --dry-run  # Preview payload without sending
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HOST = 'edit.chaxus.com';
const KEY = 'c846970eafa6bc5b470b68c17180c726';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const SITEMAP_URL = `https://${HOST}/sitemap.xml`;
const DRY_RUN = process.argv.includes('--dry-run');
const USE_LOCAL = process.argv.includes('--local');

function extractUrls(xml: string): string[] {
  const urls: string[] = [];
  const re = /<loc>([^<]+)<\/loc>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const url = match[1].trim();
    if (url.startsWith(`https://${HOST}/`)) {
      urls.push(url);
    }
  }
  return [...new Set(urls)];
}

async function main() {
  const xml = USE_LOCAL
    ? readFileSync(resolve('dist/sitemap.xml'), 'utf8')
    : await fetch(SITEMAP_URL).then((r) => {
        if (!r.ok) throw new Error(`Failed to fetch ${SITEMAP_URL} (HTTP ${r.status})`);
        return r.text();
      });

  const urlList = extractUrls(xml);
  if (urlList.length === 0) {
    console.error(`No https://${HOST}/ URLs found in sitemap.`);
    process.exit(1);
  }

  if (DRY_RUN) {
    console.log(`[dry-run] Would submit ${urlList.length} URLs to ${ENDPOINT}`);
    console.log(`  keyLocation: ${KEY_LOCATION}`);
    console.log(`  sample: ${urlList.slice(0, 5).join(', ')}`);
    return;
  }

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList,
    }),
  });

  if (res.status === 200 || res.status === 202) {
    console.log(`IndexNow accepted ${urlList.length} URLs for ${HOST} (HTTP ${res.status}).`);
    return;
  }

  const body = await res.text().catch(() => '');
  console.error(`IndexNow submission failed (HTTP ${res.status}): ${body.slice(0, 300)}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
