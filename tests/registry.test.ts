import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { validateRegistry } from '../src/registry/loader.ts';
import { buildStaticSite } from '../src/site/generate.ts';
import { readFile } from 'node:fs/promises';

const REPO_ROOT = resolve(import.meta.dir, '..');

describe('registry & static leaderboard generation', () => {
  test('all category and app YAML specs pass strict schema validation', async () => {
    const res = await validateRegistry(REPO_ROOT);
    expect(res.errors).toEqual([]);
    expect(res.categories).toBeGreaterThanOrEqual(10);
    expect(res.apps).toBeGreaterThanOrEqual(200);
  });

  test('buildStaticSite emits Sum Style borderless dark/light leaderboard with inline X-Ray rows', async () => {
    const out = await buildStaticSite(REPO_ROOT);
    expect(out.htmlBytes).toBeGreaterThan(2000);
    const html = await readFile(out.htmlPath, 'utf8');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain(':root[data-theme="light"]');
    expect(html).toContain('Screen Capture');
    expect(html).toContain('class="detail-row"');
    expect(html).toContain('data-mode="pareto"');
  });
});
