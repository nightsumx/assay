#!/usr/bin/env bun
/**
 * Tier-2 official website / GitHub avatar icon fallback harvester.
 * Only fetches icons for apps that do not yet have a native `.app` extracted icon in `assets/icons/`.
 */
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { appIconKey, encodeIconWebp } from '../src/probes/icon.ts';
import { loadAppsForCategory, loadCategories } from '../src/registry/loader.ts';
import type { AppSpec } from '../src/schema/types.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');
const ICONS_DIR = join(REPO_ROOT, 'assets', 'icons');
await mkdir(ICONS_DIR, { recursive: true });

async function fetchImageBytes(url: string): Promise<{ bytes: Uint8Array; ext: string } | null> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15' },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('svg')) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength < 250) return null;
    const ext = ct.includes('png')
      ? '.png'
      : ct.includes('webp')
        ? '.webp'
        : ct.includes('jpeg') || ct.includes('jpg')
          ? '.jpg'
          : ct.includes('icon') || url.toLowerCase().endsWith('.ico')
            ? '.ico'
            : '.png';
    return { bytes: buf, ext };
  } catch {
    return null;
  }
}

async function discoverCandidateUrls(website: string): Promise<string[]> {
  const urls: string[] = [];
  let parsed: URL;
  try {
    parsed = new URL(website);
  } catch {
    return urls;
  }
  const host = parsed.hostname;

  // GitHub repos: owner avatar is almost always the real crisp app/org logo.
  if (host === 'github.com' || host === 'www.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0]) urls.push(`https://github.com/${parts[0]}.png?size=128`);
  }

  // Try fetching homepage HTML for apple-touch-icon / high-res icon link.
  try {
    const res = await fetch(website, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15' },
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 60_000);
      const linkMatches = html.matchAll(/<link\b[^>]*rel=["']([^"']*icon[^"']*)["'][^>]*>/gi);
      const found: Array<{ prio: number; href: string }> = [];
      for (const m of linkMatches) {
        const tag = m[0];
        const rel = (m[1] ?? '').toLowerCase();
        const hrefM = tag.match(/href=["']([^"']+)["']/i);
        if (!hrefM?.[1]) continue;
        const href = hrefM[1];
        if (href.toLowerCase().endsWith('.svg') || href.startsWith('data:')) continue;
        const prio = rel.includes('apple-touch-icon') ? 0 : href.toLowerCase().endsWith('.png') ? 1 : 2;
        try {
          found.push({ prio, href: new URL(href, res.url).toString() });
        } catch {}
      }
      found.sort((a, b) => a.prio - b.prio);
      for (const f of found.slice(0, 3)) urls.push(f.href);
    }
  } catch {}

  urls.push(`${parsed.origin}/apple-touch-icon.png`);
  urls.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  return [...new Set(urls)];
}

async function harvestOne(app: AppSpec, key: string): Promise<boolean> {
  const outWebp = join(ICONS_DIR, `${key}.webp`);
  if (existsSync(outWebp)) return true;
  const urls = await discoverCandidateUrls(app.website);
  for (const url of urls) {
    const img = await fetchImageBytes(url);
    if (!img) continue;
    const tmp = join('/tmp', `assay-site-ico-${key}-${Date.now()}${img.ext}`);
    try {
      await writeFile(tmp, img.bytes);
      let inputForWebp = tmp;
      if (img.ext === '.ico') {
        const pngTmp = `${tmp}.png`;
        const p = Bun.spawn(['sips', '-s', 'format', 'png', tmp, '--out', pngTmp], { stdout: 'ignore', stderr: 'ignore' });
        if ((await p.exited) === 0 && existsSync(pngTmp)) inputForWebp = pngTmp;
      }
      const ok = await encodeIconWebp(inputForWebp, outWebp);
      await rm(`${tmp}.png`, { force: true }).catch(() => {});
      if (ok) return true;
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }
  return false;
}

const cats = await loadCategories(REPO_ROOT);
const missing = new Map<string, AppSpec>();
for (const c of cats) {
  const apps = await loadAppsForCategory(REPO_ROOT, c.id);
  for (const a of apps) {
    const key = appIconKey(a);
    if (!existsSync(join(ICONS_DIR, `${key}.webp`)) && !missing.has(key)) {
      missing.set(key, a);
    }
  }
}

console.log(`Tier-2 site icon fallback: ${missing.size} missing icon keys`);
const entries = [...missing.entries()];
let okCount = 0;
let cursor = 0;
const concurrency = Number(process.argv[2] ?? '8') || 8;
await Promise.all(
  Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= entries.length) break;
      const [key, app] = entries[i]!;
      if (await harvestOne(app, key)) okCount++;
    }
  })
);
console.log(`Tier-2 harvested ${okCount} / ${entries.length} icons into assets/icons/`);
