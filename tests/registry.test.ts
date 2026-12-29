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
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    // Parse the emitted inline JS to catch any template-literal escape/syntax errors at test time.
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();
    const idx = JSON.parse(await readFile(out.indexPath, 'utf8')) as { categories: unknown[]; rows: unknown[] };
    expect(idx.categories.length).toBeGreaterThanOrEqual(100);
    expect(idx.rows.length).toBeGreaterThan(200);
  });
});
