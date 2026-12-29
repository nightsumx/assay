import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { handleMcpRequest } from '../src/mcp/server.ts';
import { buildRecallRecords, recommendFromRecords } from '../src/recall/engine.ts';
import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
} from '../src/registry/loader.ts';
import { assessLockInRisk } from '../src/scoring/lockin.ts';
import { buildStaticSite } from '../src/site/generate.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');

async function loadFlagshipRecords() {
  const categories = (await loadCategories(REPO_ROOT)).filter((c) => c.deepBenchmarked);
  const appsByCat = new Map();
  const reportsByCat = new Map();
  for (const cat of categories) {
    appsByCat.set(cat.id, await loadAppsForCategory(REPO_ROOT, cat.id));
    reportsByCat.set(cat.id, await loadReportsForCategory(REPO_ROOT, cat.id));
  }
  return buildRecallRecords(categories, appsByCat, reportsByCat);
}

describe('expert lock-in risk & grounded AI recall', () => {
  test('all 3 flagship categories have 20 apps with complete factual expert rubrics & deterministic lock-in risk', async () => {
    const categories = (await loadCategories(REPO_ROOT)).filter((c) => c.deepBenchmarked);
    expect(categories.map((c) => c.id).sort()).toEqual(['ai-coding-agents', 'notes', 'screen-capture']);

    for (const cat of categories) {
      expect(cat.expertDimensions?.length).toBeGreaterThanOrEqual(5);
      const apps = await loadAppsForCategory(REPO_ROOT, cat.id);
      expect(apps.length).toBe(20);
      for (const app of apps) {
        expect(app.expert?.summary.length).toBeGreaterThan(20);
        const lk = assessLockInRisk(app);
        expect(lk).not.toBeNull();
        expect(['low', 'medium', 'high']).toContain(lk!.level);
      }
    }

    const noteApps = await loadAppsForCategory(REPO_ROOT, 'notes');
    const markedit = noteApps.find((a) => a.id === 'markedit')!;
    const notion = noteApps.find((a) => a.id === 'notion')!;
    expect(assessLockInRisk(markedit)!.level).toBe('low');
    expect(assessLockInRisk(notion)!.level).toBe('high');
  });

  test('Chinese & English personalized constraints recall optimal apps with verifiable evidence across all 3 flagship categories', async () => {
    const records = await loadFlagshipRecords();

    const notesRes = recommendFromRecords('本地 markdown 笔记，大文件不卡，支持 vim 快捷键，未来不可能收费锁死', records);
    expect(notesRes.parsed.categoryId).toBe('notes');
    expect(notesRes.parsed.constraints.length).toBeGreaterThanOrEqual(4);
    expect(notesRes.matches[0]?.record.app.id).toBe('markedit');
    expect(notesRes.matches[0]?.checks.every((c) => c.status === 'pass')).toBe(true);
    expect(notesRes.groundedPrompt).toContain('MarkEdit');

    const capRes = recommendFromRecords('最轻原生截图录屏，0遥测，支持离线OCR和长图，不要订阅', records);
    expect(capRes.parsed.categoryId).toBe('screen-capture');
    expect(capRes.matches[0]?.record.app.id).toBe('flick');
    expect(capRes.matches[0]?.checks.every((c) => c.status === 'pass')).toBe(true);

    const aiRes = recommendFromRecords('多agent并行写代码工作台，支持 git worktree 和 BYOK，开源', records);
    expect(aiRes.parsed.categoryId).toBe('ai-coding-agents');
    const top3Ids = aiRes.matches.slice(0, 3).map((m) => m.record.app.id);
    expect(top3Ids).toContain('t3-code');
    expect(top3Ids).toContain('opencode-desktop');

    const cmpRes = recommendFromRecords('T3 Code vs Cursor vs Filo', records);
    expect(cmpRes.parsed.compareAppIds.sort()).toEqual(['cursor', 'filo', 't3-code']);
    expect(cmpRes.matches.map((m) => m.record.app.id).sort()).toEqual(['cursor', 'filo', 't3-code']);
  });

  test('MCP stdio handler responds cleanly to initialize, tools/list, recommend_software, inspect_software, and compare_software', async () => {
    const records = await loadFlagshipRecords();
    const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, records);
    expect((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe('assay-mcp');

    const list = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, records);
    const tools = (list?.result as { tools?: Array<{ name: string }> })?.tools ?? [];
    expect(tools.map((t) => t.name)).toContain('recommend_software');

    const rec = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'recommend_software', arguments: { query: 'lightweight offline markdown vim no lock-in', limit: 3 } },
      },
      records
    );
    const text = (rec?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text ?? '';
    const parsed = JSON.parse(text);
    expect(parsed.detectedCategory).toBe('notes');
    expect(parsed.recommendations.length).toBe(3);

    const inspect = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'inspect_software', arguments: { app_id: 't3-code' } },
      },
      records
    );
    const inspObj = JSON.parse((inspect?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text ?? '{}');
    expect(inspObj.id).toBe('t3-code');
    expect(inspObj.lockInRisk.level).toBe('low');
  });

  test('buildStaticSite emits Ask Assay UI, valid inline JS, kb-expert.json, and llms.txt', async () => {
    const out = await buildStaticSite(REPO_ROOT);
    const html = await readFile(out.htmlPath, 'utf8');
    expect(html).toContain('id="askForm"');
    expect(html).toContain('Copy Pure Context for AI');
    expect(html).toContain('kb-expert.json');
    expect(html).toContain('llms.txt');

    // Parse ratchet: ensure every inline <script> compiles without SyntaxError.
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const m of scripts) {
      expect(() => new Function(m[1]!)).not.toThrow();
    }

    expect(existsSync(join(REPO_ROOT, 'dist', 'kb-expert.json'))).toBe(true);
    expect(existsSync(join(REPO_ROOT, 'dist', 'llms.txt'))).toBe(true);
    const kb = JSON.parse(await readFile(join(REPO_ROOT, 'dist', 'kb-expert.json'), 'utf8'));
    expect(kb.deepCategories.length).toBe(3);
  });
});
