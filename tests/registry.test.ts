import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { appIconKey, ensureAppIcon } from '../src/probes/icon.ts';
import { validateRegistry } from '../src/registry/loader.ts';
import { buildStaticSite } from '../src/site/generate.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');

describe('registry & static leaderboard generation', () => {
  test('all category and app YAML specs pass strict schema validation', async () => {
    const res = await validateRegistry(REPO_ROOT);
    expect(res.errors).toEqual([]);
    expect(res.categories).toBeGreaterThanOrEqual(100);
    expect(res.apps).toBeGreaterThanOrEqual(2000);
  });

  test('icon probe extracts authentic native 64x64 WebP icon and respects cache', async () => {
    expect(appIconKey({ id: 'foo', install: { brewCask: 'Bar Baz' } })).toBe('bar-baz');
    const outPath = join('/tmp', `assay-test-icon-${Date.now()}.webp`);
    try {
      const src = await ensureAppIcon({
        appPath: '/System/Applications/Utilities/Screenshot.app',
        outWebpPath: outPath,
        allowSiteFallback: false,
      });
      expect(src).toBe('native');
      expect(existsSync(outPath)).toBe(true);
      const st = await stat(outPath);
      expect(st.size).toBeGreaterThan(200);
      const cached = await ensureAppIcon({
        appPath: '/System/Applications/Utilities/Screenshot.app',
        outWebpPath: outPath,
        allowSiteFallback: false,
      });
      expect(cached).toBe('cached');
    } finally {
      await rm(outPath, { force: true }).catch(() => {});
    }
  });

  test('buildStaticSite emits fresh light/dark 100-category finder with split index and lazy X-Ray', async () => {
    const out = await buildStaticSite(REPO_ROOT);
    expect(out.htmlBytes).toBeGreaterThan(2000);
    expect(out.htmlBytes).toBeLessThan(100_000);
    expect(out.indexBytes).toBeGreaterThan(1000);
    const html = await readFile(out.htmlPath, 'utf8');
    expect(html).toContain('data-theme="light"');
    expect(html).toContain(':root[data-theme="dark"]');
    expect(html).toContain('Screen Capture');
    expect(html).toContain('class="detail-row"');
    expect(html).toContain('data-mode="pareto"');
    expect(html).toContain('id="capBar"');
    expect(html).not.toContain('id="colSeg"');
    expect(html).toContain('id="thead"');
    expect(html).toContain('id="langBtn"');
    expect(html).toContain('data-flt="active"');
    expect(html).toContain('data-flt="indie"');
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    // Parse the emitted inline JS to catch any template-literal escape/syntax errors at test time.
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();
    const idx = JSON.parse(await readFile(out.indexPath, 'utf8')) as {
      categories: Array<{ id: string; deep?: boolean; dims?: unknown[]; caps?: unknown[]; metrics?: Array<{ id: string; primary?: boolean }> }>;
      rows: Array<{ id: string; cat: string; i365?: number; r1y?: number; born?: number; maker?: string; bm?: Record<string, number>; wk?: number }>;
    };
    expect(idx.categories.length).toBeGreaterThanOrEqual(100);
    expect(idx.rows.length).toBeGreaterThan(200);
    expect(idx.rows.filter((r) => typeof r.i365 === 'number').length).toBeGreaterThan(1500);
    expect(idx.rows.filter((r) => typeof r.r1y === 'number').length).toBeGreaterThan(1500);
    expect(idx.rows.filter((r) => typeof r.born === 'number').length).toBeGreaterThan(1500);
    expect(idx.rows.filter((r) => r.maker === 'team' || r.maker === 'indie').length).toBeGreaterThan(1500);
    const scCat = idx.categories.find((c) => c.id === 'screen-capture');
    expect(scCat?.metrics?.some((m) => m.id === 'shot-png-kb' && m.primary)).toBe(true);
    expect(scCat?.metrics?.some((m) => m.id === 'clip-10s-mp4-kb' && m.primary)).toBe(true);
    expect(idx.rows.filter((r) => r.cat === 'screen-capture' && typeof r.wk === 'number').length).toBeGreaterThanOrEqual(18);
    expect(idx.rows.filter((r) => r.cat === 'screen-capture' && typeof r.bm?.['shot-png-kb'] === 'number').length).toBeGreaterThanOrEqual(3);
    const notesCat = idx.categories.find((c) => c.id === 'notes');
    expect(notesCat?.deep).toBe(true);
    expect(notesCat?.dims?.length).toBe(5);
    expect(notesCat?.caps?.length).toBe(5);
    const zhPack = JSON.parse(await readFile(join(REPO_ROOT, 'dist', 'i18n-zh.json'), 'utf8')) as {
      cats: Record<string, [string, string]>;
      summaries: Record<string, string>;
    };
    expect(Object.keys(zhPack.cats).length).toBe(idx.categories.length);
    expect(Object.keys(zhPack.summaries).length).toBeGreaterThanOrEqual(60);
  });
});
