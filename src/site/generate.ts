import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appIconKey } from '../probes/icon.ts';
import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
} from '../registry/loader.ts';
import type { AppSpec, AssayReport, CategorySpec, ParetoEntry, RuntimeStack } from '../schema/types.ts';
import { computeParetoFrontier } from '../scoring/pareto.ts';

export interface SiteIndexCategory {
  id: string;
  name: string;
  domain: string;
  tagline: string;
  measured: number;
  total: number;
  vmMeasured: number;
  nativeCount: number;
  cleanCount: number;
}

export interface SiteIndexRow {
  id: string;
  cat: string;
  catName: string;
  name: string;
  dev: string;
  icon: string | null;
  ver: string;
  mb: number;
  bytes: number;
  stack: RuntimeStack;
  tel: string[];
  net: number | null;
  ram: number | null;
  caps: number;
  capsTotal: number;
  pareto: boolean;
  dominatedBy: string[];
  pricing: AppSpec['pricing'];
  priceNote: string;
  oss: boolean;
  brew: string | null;
  web: string;
  arch: string;
  vm: boolean;
}

export interface SiteCategoryDetail {
  category: CategorySpec;
  apps: Record<
    string,
    {
      app: AppSpec;
      report: AssayReport;
      pareto: ParetoEntry;
    }
  >;
}

const DOMAIN_ORDER = [
  'Capture & Desktop',
  'Browsers & Web',
  'Dev & Code',
  'AI & Data',
  'Writing & Knowledge',
  'Communication & Work',
  'Media & Audio',
  'Photo & Design',
  'Security & Network',
  'System & Lifestyle',
];

function sortCategoriesByDomain(categories: CategorySpec[]): CategorySpec[] {
  const rank = (d?: string) => {
    const idx = DOMAIN_ORDER.indexOf(d ?? '');
    return idx === -1 ? 99 : idx;
  };
  return [...categories].sort((a, b) => {
    // Keep flagship screen-capture first inside Capture & Desktop.
    if (a.id === 'screen-capture') return -1;
    if (b.id === 'screen-capture') return 1;
    const dr = rank(a.domain) - rank(b.domain);
    if (dr !== 0) return dr;
    return a.name.localeCompare(b.name);
  });
}

function buildHtmlShell(meta: {
  measuredApps: number;
  totalApps: number;
  categoriesCount: number;
  nativePct: number;
  cleanPct: number;
  vmMeasuredApps: number;
  defaultCatId: string;
  defaultCatName: string;
}): string {
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>assay — Fresh macOS Software Finder</title>
<meta name="description" content="Find the lightest, cleanest macOS software in 5 seconds. Real .app X-Ray disk weight, native vs Electron stack anatomy, telemetry SDK scan, and VM RAM across 100 categories."/>
<style>
  :root[data-theme="light"] {
    color-scheme: light;
    --bg: #f6f8fa;
    --surface: #ffffff;
    --surface-2: #f1f5f9;
    --hover: #f5f8fc;
    --line: rgba(15, 23, 42, 0.06);
    --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 0 0 1px rgba(15, 23, 42, 0.045);
    --text: #0f172a;
    --text-2: #334155;
    --muted: #64748b;
    --accent: #0d9488;
    --accent-bg: #f0fdfa;
    --good: #059669;
    --good-bg: #ecfdf5;
    --sky: #0284c7;
    --sky-bg: #f0f9ff;
    --warn: #c2410c;
    --warn-bg: #fff7ed;
    --danger: #dc2626;
    --danger-bg: #fef2f2;
    --grid: #e2e8f0;
    --bar-track: #e8edf3;
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0c1016;
    --surface: #121821;
    --surface-2: #192230;
    --hover: #17202c;
    --line: rgba(226, 232, 240, 0.07);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(226, 232, 240, 0.06);
    --text: #e6edf3;
    --text-2: #cbd5e1;
    --muted: #7d8a9d;
    --accent: #2dd4bf;
    --accent-bg: rgba(45, 212, 191, 0.12);
    --good: #34d399;
    --good-bg: rgba(52, 211, 153, 0.12);
    --sky: #38bdf8;
    --sky-bg: rgba(56, 189, 248, 0.12);
    --warn: #fb923c;
    --warn-bg: rgba(251, 146, 60, 0.12);
    --danger: #f87171;
    --danger-bg: rgba(248, 113, 113, 0.12);
    --grid: #222d3d;
    --bar-track: #1f2937;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; background: var(--bg); color: var(--text);
    font: 13.5px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
  .muted { color: var(--muted); }

  /* Top sticky header */
  .topbar {
    position: sticky; top: 0; z-index: 20;
    background: color-mix(in srgb, var(--surface) 88%, transparent);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--line);
  }
  .topbar-in {
    max-width: 1360px; margin: 0 auto; height: 54px; padding: 0 20px;
    display: flex; align-items: center; gap: 14px;
  }
  .brand-wrap { display: flex; align-items: center; gap: 9px; text-decoration: none; color: var(--text); cursor: pointer; flex: 0 0 auto; }
  .brand-mark {
    width: 24px; height: 24px; border-radius: 7px;
    background: linear-gradient(135deg, #10b981, #0ea5e9);
    display: inline-flex; align-items: center; justify-content: center;
    color: #fff; font-weight: 700; font-size: 13px; letter-spacing: -0.04em;
  }
  .brand-name { font-weight: 680; font-size: 15px; letter-spacing: -0.025em; }
  .brand-sub { font-size: 12px; color: var(--muted); display: inline; }

  .search-wrap {
    flex: 1 1 280px; max-width: 440px; margin-left: auto;
    position: relative; display: flex; align-items: center;
  }
  .search {
    width: 100%; appearance: none; border: none; outline: none;
    background: var(--surface-2); color: var(--text);
    padding: 8px 34px 8px 13px; border-radius: 9px; font: inherit; font-size: 13px;
    transition: background 120ms ease;
  }
  .search::placeholder { color: var(--muted); }
  .search:focus { outline: none; background: var(--hover); box-shadow: inset 0 0 0 1px var(--line); }
  .kbd {
    position: absolute; right: 9px; pointer-events: none;
    font-size: 11px; color: var(--muted); background: var(--surface);
    padding: 1px 6px; border-radius: 5px; box-shadow: 0 0 0 1px var(--line);
  }

  .top-actions { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
  .seg { display: inline-flex; background: var(--surface-2); padding: 3px; border-radius: 9px; gap: 2px; }
  .mode-btn, .theme-btn, .menu-toggle {
    appearance: none; border: none; background: transparent; color: var(--muted);
    font: inherit; font-size: 12.5px; padding: 5px 10px; border-radius: 7px; cursor: pointer; white-space: nowrap;
  }
  .mode-btn:hover, .theme-btn:hover, .menu-toggle:hover { color: var(--text); }
  .mode-btn.on { background: var(--surface); color: var(--text); font-weight: 550; box-shadow: 0 1px 2px rgba(15,23,42,0.06); }
  .theme-btn { width: 32px; height: 32px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; }
  .theme-btn:hover { background: var(--surface-2); }
  .menu-toggle { display: none; background: var(--surface-2); color: var(--text); }

  /* Two-column airy workspace */
  .layout {
    max-width: 1360px; margin: 0 auto; padding: 18px 20px 64px;
    display: grid; grid-template-columns: 244px minmax(0, 1fr); gap: 22px; align-items: start;
  }

  /* Left 100-category rail */
  .rail {
    position: sticky; top: 72px; max-height: calc(100vh - 88px);
    display: flex; flex-direction: column;
    background: var(--surface); border-radius: 14px; box-shadow: var(--shadow);
    overflow: hidden;
  }
  .rail-head { padding: 10px 10px 8px; border-bottom: 1px solid var(--line); }
  .rail-filter {
    width: 100%; appearance: none; border: none; outline: none;
    background: var(--surface-2); color: var(--text);
    padding: 6px 10px; border-radius: 7px; font: inherit; font-size: 12px;
  }
  .rail-filter::placeholder { color: var(--muted); }
  .rail-list { overflow-y: auto; padding: 6px 8px 12px; flex: 1; scrollbar-width: thin; scrollbar-color: var(--grid) transparent; }
  .dom-group { margin-bottom: 8px; }
  .dom-title {
    display: flex; align-items: center; gap: 6px;
    font-size: 10.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;
    color: var(--muted); padding: 8px 8px 4px;
  }
  .dom-ico { width: 13px; height: 13px; flex: 0 0 auto; opacity: 0.78; }
  .cat-btn {
    width: 100%; appearance: none; border: none; background: transparent; color: var(--text-2);
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    text-align: left; font: inherit; font-size: 12.5px; padding: 6px 9px; border-radius: 7px; cursor: pointer;
  }
  .cat-btn:hover { background: var(--hover); color: var(--text); }
  .cat-btn.on { background: var(--accent-bg); color: var(--accent); font-weight: 600; }
  .cat-btn .cn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cat-btn .cc { font-size: 11px; color: var(--muted); flex: 0 0 auto; font-variant-numeric: tabular-nums; }
  .cat-btn.on .cc { color: var(--accent); opacity: 0.85; }

  /* Right content pane */
  .main { min-width: 0; }
  .cat-header {
    display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .cat-h1 { margin: 0; font-size: 20px; font-weight: 680; letter-spacing: -0.025em; }
  .cat-desc { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
  .macro-pills { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .stat-chip {
    font-size: 12px; color: var(--muted); background: var(--surface);
    padding: 5px 10px; border-radius: 8px; box-shadow: var(--shadow);
  }
  .stat-chip b { color: var(--text); font-weight: 600; }

  .toolbar {
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 12px;
  }
  .flt-btn {
    appearance: none; border: none; background: var(--surface); color: var(--muted);
    font: inherit; font-size: 12.5px; padding: 6px 11px; border-radius: 8px; cursor: pointer;
    box-shadow: var(--shadow); transition: background 100ms ease, color 100ms ease;
  }
  .flt-btn:hover { color: var(--text); background: var(--hover); }
  .flt-btn.on { background: var(--accent-bg); color: var(--accent); font-weight: 550; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 24%, transparent); }
  .flt-hint { margin-left: auto; font-size: 12px; color: var(--muted); }

  /* Fresh elevated borderless table sheet */
  .sheet { background: var(--surface); border-radius: 14px; box-shadow: var(--shadow); overflow: hidden; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  thead th {
    text-align: left; font-weight: 550; font-size: 11.5px; color: var(--muted);
    padding: 11px 14px; background: var(--surface); border-bottom: 1px solid var(--line);
    user-select: none; white-space: nowrap;
  }
  th.sortable { cursor: pointer; }
  th.sortable:hover, th.sortable.active { color: var(--text); }
  td { padding: 11px 14px; vertical-align: middle; white-space: nowrap; border-bottom: 1px solid var(--line); }
  tbody tr:last-child td { border-bottom: none; }
  .num { text-align: right; }

  .data-row { cursor: pointer; transition: background 90ms ease; }
  .data-row:hover { background: var(--hover); }
  .data-row:focus { outline: none; background: var(--hover); }
  .data-row.open { background: var(--surface-2); }

  .col-app { display: flex; align-items: center; gap: 10px; }
  .app-ico-wrap { position: relative; width: 24px; height: 24px; flex: 0 0 24px; }
  .app-ico {
    width: 24px; height: 24px; border-radius: 6px; object-fit: cover; display: block;
    box-shadow: 0 0 0 0.5px rgba(15, 23, 42, 0.10), 0 1px 2px rgba(15, 23, 42, 0.06);
  }
  :root[data-theme="dark"] .app-ico {
    box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.12), 0 1px 2px rgba(0, 0, 0, 0.35);
  }
  .app-mono {
    width: 24px; height: 24px; border-radius: 6px; display: inline-flex;
    align-items: center; justify-content: center; font-size: 10.5px; font-weight: 680;
    letter-spacing: -0.02em; user-select: none;
    box-shadow: inset 0 0 0 0.5px rgba(15, 23, 42, 0.08);
  }
  .pareto-pip {
    position: absolute; right: -2px; bottom: -2px; width: 8px; height: 8px;
    border-radius: 50%; background: var(--good); box-shadow: 0 0 0 1.8px var(--surface);
  }
  .app-title { font-weight: 580; color: var(--text); }
  .ver { font-size: 11.5px; color: var(--muted); }
  .cat-tag {
    font-size: 11px; color: var(--muted); background: var(--surface-2);
    padding: 2px 7px; border-radius: 5px; margin-left: 2px;
  }

  /* Proportional disk bar */
  .disk-cell { display: inline-flex; align-items: center; gap: 8px; justify-content: flex-end; }
  .bar-bg { width: 42px; height: 4px; border-radius: 99px; background: var(--bar-track); overflow: hidden; display: inline-block; }
  .bar-fg { height: 100%; border-radius: 99px; display: block; }
  .bar-good { background: var(--good); }
  .bar-sky { background: var(--sky); }
  .bar-warn { background: var(--warn); }

  /* Fresh low-saturation stack & telemetry pills */
  .pill {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 6px;
    font-size: 11.5px; font-weight: 520; line-height: 1.45;
  }
  .pill-ico { width: 12px; height: 12px; flex: 0 0 auto; display: block; }
  .pill-good { background: var(--good-bg); color: var(--good); }
  .pill-sky { background: var(--sky-bg); color: var(--sky); }
  .pill-warn { background: var(--warn-bg); color: var(--warn); }
  .pill-danger { background: var(--danger-bg); color: var(--danger); }
  .pill-muted { background: var(--surface-2); color: var(--muted); }

  .act-cell { display: inline-flex; justify-content: flex-end; align-items: center; gap: 5px; }
  .act-btn, .act-link {
    appearance: none; border: none; background: var(--surface-2); color: var(--text-2);
    padding: 4px 9px; font: inherit; font-size: 11.5px; font-weight: 500;
    border-radius: 7px; cursor: pointer; text-decoration: none; line-height: 1.35;
  }
  .act-btn:hover, .act-link:hover { background: var(--accent-bg); color: var(--accent); }

  /* Inline X-Ray expansion */
  .detail-row td { padding: 0; white-space: normal; background: var(--surface-2); }
  .xray { padding: 16px 20px 16px 32px; }
  .xray-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
  .xray-head .app-ico, .xray-head .app-mono { width: 36px; height: 36px; border-radius: 9px; font-size: 14px; }
  .xray-head-title { font-weight: 650; font-size: 14.5px; color: var(--text); display: flex; align-items: center; gap: 8px; }
  .xray-head-sub { font-size: 12px; color: var(--muted); margin-top: 1px; }
  .xray-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 20px; }
  .xray-grid .span-3 { grid-column: span 3; }
  .xk { display: block; font-size: 11px; color: var(--muted); margin-bottom: 2px; }
  .xv { font-size: 12.5px; color: var(--text); word-break: break-word; }
  .cap-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .cap-chip { font-size: 11.5px; padding: 2px 8px; border-radius: 6px; }
  .cap-chip.on { background: var(--good-bg); color: var(--good); font-weight: 500; }
  .cap-chip.off { background: var(--surface); color: var(--muted); opacity: 0.7; }
  .xray-foot {
    margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--line);
    display: flex; justify-content: space-between; align-items: center; font-size: 12px; gap: 12px; flex-wrap: wrap;
  }
  .ext-link { color: var(--accent); text-decoration: none; font-weight: 500; }
  .ext-link:hover { text-decoration: underline; }

  .pareto-wrap { padding: 16px; }
  .pareto-svg { width: 100%; height: auto; display: block; }
  .empty { padding: 48px 20px; text-align: center; color: var(--muted); font-size: 13.5px; }

  @media (max-width: 900px) {
    .topbar-in { height: auto; padding: 10px 14px; flex-wrap: wrap; gap: 8px 10px; }
    .search-wrap { order: 10; flex: 1 0 100%; max-width: none; margin-left: 0; }
    .kbd { display: none; }
    .top-actions { margin-left: auto; }
    .layout { grid-template-columns: 1fr; padding: 12px 14px 48px; }
    .brand-sub { display: none; }
    .menu-toggle { display: inline-flex; }
    .rail { display: none; position: fixed; top: 58px; left: 12px; right: 12px; z-index: 30; max-height: 70vh; }
    .rail.open { display: flex; }
    .xray-grid { grid-template-columns: 1fr; }
    .xray-grid .span-3 { grid-column: span 1; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-in">
    <button class="menu-toggle" id="menuToggle">Categories</button>
    <a class="brand-wrap" id="brandHome" href="#cat=${meta.defaultCatId}">
      <span class="brand-mark">a</span>
      <span class="brand-name">assay</span>
      <span class="brand-sub">Live macOS Software Finder</span>
    </a>
    <div class="search-wrap">
      <input class="search" id="q" type="search" placeholder="Search ${meta.totalApps.toLocaleString()} apps, stacks, or SDKs..." autocomplete="off"/>
      <span class="kbd">/</span>
    </div>
    <div class="top-actions">
      <div class="seg">
        <button class="mode-btn on" data-mode="table">Table</button>
        <button class="mode-btn" data-mode="pareto">Pareto</button>
      </div>
      <button class="theme-btn" id="themeBtn" title="Toggle light / dark theme">◐</button>
    </div>
  </div>
</header>

<div class="layout">
  <aside class="rail" id="rail">
    <div class="rail-head">
      <input class="rail-filter" id="catSearch" type="search" placeholder="Filter ${meta.categoriesCount} categories..." autocomplete="off"/>
    </div>
    <div class="rail-list" id="railList"></div>
  </aside>

  <main class="main">
    <div class="cat-header">
      <div>
        <h1 class="cat-h1" id="catTitle">${meta.defaultCatName}</h1>
        <p class="cat-desc" id="catDesc">Real .app bundle X-Ray, telemetry scan, and Pareto picks.</p>
      </div>
      <div class="macro-pills mono">
        <span class="stat-chip"><b>${meta.measuredApps.toLocaleString()}</b> / ${meta.totalApps.toLocaleString()} apps</span>
        <span class="stat-chip"><b>${meta.categoriesCount}</b> categories</span>
        <span class="stat-chip"><b>${meta.nativePct}%</b> native</span>
        <span class="stat-chip"><b>${meta.cleanPct}%</b> 0-SDK</span>
        ${meta.vmMeasuredApps > 0 ? `<span class="stat-chip"><b>${meta.vmMeasuredApps}</b> VM RAM</span>` : ''}
      </div>
    </div>

    <div class="toolbar">
      <button class="flt-btn on" data-flt="all">All</button>
      <button class="flt-btn" data-flt="pareto">Pareto picks</button>
      <button class="flt-btn" data-flt="native">Native / Rust</button>
      <button class="flt-btn" data-flt="clean">0 telemetry</button>
      <button class="flt-btn" data-flt="free">Free / OSS</button>
      ${meta.vmMeasuredApps > 0 ? '<button class="flt-btn" data-flt="vm">VM RAM</button>' : ''}
      <span class="flt-hint">Click any row for X-Ray · <span style="color:var(--good)">●</span> Pareto optimal</span>
    </div>

    <section class="sheet" id="viewTable">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="sortable" data-sort="name">App</th>
              <th class="num sortable" data-sort="size">Disk</th>
              <th>Stack</th>
              <th class="sortable" data-sort="tel">Telemetry</th>
              <th class="num sortable" data-sort="ram">Idle RAM</th>
              <th class="num sortable" data-sort="caps">Caps</th>
              <th>Pricing</th>
              <th class="num">Install</th>
            </tr>
          </thead>
          <tbody id="tbody">
            <tr class="detail-row" hidden><td colspan="8"></td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="sheet pareto-wrap" id="viewPareto" hidden>
      <div id="paretoHost"></div>
    </section>
  </main>
</div>

<script>
const root = document.documentElement;
const savedTheme = localStorage.getItem('assay-theme');
if (savedTheme === 'dark' || savedTheme === 'light') root.setAttribute('data-theme', savedTheme);
document.getElementById('themeBtn').addEventListener('click', () => {
  const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  root.setAttribute('data-theme', next);
  localStorage.setItem('assay-theme', next);
});

const railEl = document.getElementById('rail');
document.getElementById('menuToggle').addEventListener('click', () => railEl.classList.toggle('open'));

const STACK_INFO = {
  'native-swift-objc': ['Native', 'good'],
  'native-rust': ['Rust', 'good'],
  'tauri': ['Tauri', 'sky'],
  'qt': ['Qt', 'sky'],
  'gecko': ['Gecko', 'sky'],
  'flutter': ['Flutter', 'sky'],
  'catalyst': ['Catalyst', 'sky'],
  'dotnet': ['.NET', 'warn'],
  'electron': ['Electron', 'warn'],
  'chromium-cef': ['Chromium', 'warn'],
  'jvm': ['JVM', 'warn'],
  'unknown': ['—', 'muted'],
};

const STACK_SVGS = {
  // Swift bird / native speed wing
  'native-swift-objc': '<svg class="pill-ico" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.8 11.4c.7-1.6.4-3.7-.7-5.5-.6-1-1.5-2-2.6-2.8.8 1.4 1 3 .4 4.3-.4.8-1.1 1.4-2 1.8C7.1 8 5.2 6.3 3.7 4.4c1 1.8 2.2 3.5 3.6 4.8-1.5-.6-3.1-1.6-4.5-2.9.8 1.5 2 2.8 3.5 3.7-1.3.2-2.7 0-4-.6 1.5 1.7 3.8 2.7 6.3 2.5 1.8-.1 3.3-.9 4.4-2 .5.4 1.1.9 1.3 1.7.3-.6.1-1.4-.5-2.2z"/></svg>',
  // Rust precision gear
  'native-rust': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2"/></svg>',
  // Electron atom orbit
  'electron': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/><ellipse cx="8" cy="8" rx="6.2" ry="2.5"/><ellipse cx="8" cy="8" rx="6.2" ry="2.5" transform="rotate(60 8 8)"/><ellipse cx="8" cy="8" rx="6.2" ry="2.5" transform="rotate(120 8 8)"/></svg>',
  // Tauri dual-ring orbital
  'tauri': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true"><path d="M3.2 6.6A5.2 5.2 0 0 1 11.6 3.7"/><path d="M12.8 9.4A5.2 5.2 0 0 1 4.4 12.3"/><circle cx="6.2" cy="6.2" r="1.3" fill="currentColor" stroke="none"/><circle cx="9.8" cy="9.8" r="1.3" fill="currentColor" stroke="none"/></svg>',
  // Qt geometric cube frame
  'qt': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 2.4h9.4v9.4l-2 1.8H2.4V4.2l1.8-1.8z"/><circle cx="7.4" cy="7.6" r="2.2"/><path d="M8.9 9.1l1.7 1.7"/></svg>',
  // Chromium aperture wheel
  'chromium-cef': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.4"/><path d="M8 5.6h5.5M5.9 9.2L3.2 4.5M10.1 9.2l-2.7 4.7"/></svg>',
  // Gecko flame/fox curl
  'gecko': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.4 2.2c2.8 1.2 4.8 3.6 4.8 6.4a5.2 5.2 0 1 1-9.6-2.7c.4 1.3 1.4 2 2.5 2-.7-1.6 0-3.7 2.3-5.7z"/></svg>',
  // JVM coffee cup
  'jvm': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5h7.6v4.2a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6.5z"/><path d="M10.6 7.5h1.5a1.5 1.5 0 0 1 0 3h-1.5"/><path d="M5.5 4.2c0-.9.8-1.1.8-2M8 4.2c0-.9.8-1.1.8-2"/></svg>',
  // Flutter layered chevrons
  'flutter': '<svg class="pill-ico" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.4 1.8L3.2 8l1.9 1.9 8.1-8.1H9.4zm0 5.6L6 10.8l3.4 3.4h3.8l-3.4-3.4 3.4-3.4H9.4z"/></svg>',
  // Catalyst Mac + iPad dual screens
  'catalyst': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.8" y="3" width="8.6" height="7" rx="1.2"/><path d="M4.6 12.6h3.2"/><rect x="9.6" y="6.4" width="4.6" height="6.6" rx="1"/></svg>',
  // .NET connected diamond nodes
  'dotnet': '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><polygon points="8,2 14,8 8,14 2,8"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/></svg>',
  'unknown': '',
};

const TEL_CLEAN_SVG = '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l5 2v3.8c0 3.2-2.1 5.4-5 6.4-2.9-1-5-3.2-5-6.4V4l5-2z"/><path d="M5.7 8.1l1.6 1.6 3.1-3.2"/></svg>';
const TEL_WARN_SVG = '<svg class="pill-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><path d="M4.9 4.9a4.4 4.4 0 0 0 0 6.2M11.1 4.9a4.4 4.4 0 0 1 0 6.2M2.8 2.8a7.4 7.4 0 0 0 0 10.4M13.2 2.8a7.4 7.4 0 0 1 0 10.4"/></svg>';

const DOMAIN_SVGS = {
  'Capture & Desktop': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.5V3.5a1 1 0 0 1 1-1h2M10.5 2.5h2a1 1 0 0 1 1 1v2M13.5 10.5v2a1 1 0 0 1-1 1h-2M5.5 13.5h-2a1 1 0 0 1-1-1v-2"/><circle cx="8" cy="8" r="2"/></svg>',
  'Browsers & Web': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="5.8"/><ellipse cx="8" cy="8" rx="2.6" ry="5.8"/><path d="M2.4 8h11.2"/></svg>',
  'Dev & Code': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3.2L7 12.8"/></svg>',
  'AI & Data': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l1.4 4.1L13.5 7.5 9.4 8.9 8 13l-1.4-4.1L2.5 7.5l4.1-1.4L8 2z"/></svg>',
  'Writing & Knowledge': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h7.5L13 5v8.5H3V2.5z"/><path d="M5.5 7.5h5M5.5 10h3.5"/></svg>',
  'Communication & Work': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3.5h11v7.5h-6l-3 2.5V11H2.5V3.5z"/></svg>',
  'Media & Audio': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.8"/><polygon points="6.6,5.5 11,8 6.6,10.5" fill="currentColor" stroke="none"/></svg>',
  'Photo & Design': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><circle cx="6" cy="6.2" r="1.1"/><path d="M2.6 11.4l3.2-3 2.4 2.2 2-1.8 3.2 2.6"/></svg>',
  'Security & Network': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
  'System & Lifestyle': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5h11M2.5 11h11"/><circle cx="5.5" cy="5" r="1.5" fill="var(--surface)"/><circle cx="10.5" cy="11" r="1.5" fill="var(--surface)"/></svg>',
};

const MONO_PALETTE = [
  ['#ecfdf5', '#047857'], ['#f0f9ff', '#0369a1'], ['#eef2ff', '#4338ca'],
  ['#fdf2f8', '#be185d'], ['#fff7ed', '#c2410c'], ['#f0fdfa', '#0f766e'],
  ['#fefce8', '#a16207'], ['#f5f3ff', '#6d28d9'],
];

function monogramHtml(name, id) {
  let h = 0;
  const s = String(id || name || 'a');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  const [bg, fg] = MONO_PALETTE[Math.abs(h) % MONO_PALETTE.length];
  const words = String(name || '?').trim().split(/\\s+/);
  const letters = words.length >= 2 ? (words[0][0] + words[1][0]).toUpperCase() : String(name || '?').slice(0, 2).toUpperCase();
  return '<span class="app-mono" style="background:' + bg + ';color:' + fg + '">' + esc(letters) + '</span>';
}

function appIconHtml(iconKey, name, id, pareto, dominatedBy) {
  const pip = pareto
    ? '<span class="pareto-pip" title="Pareto optimal"></span>'
    : '';
  const inner = iconKey
    ? '<img class="app-ico" src="./icons/' + encodeURIComponent(iconKey) + '.webp" width="24" height="24" loading="lazy" decoding="async" alt="" onerror="this.outerHTML=this.dataset.fb" data-fb="' + esc(monogramHtml(name, id)) + '"/>'
    : monogramHtml(name, id);
  const tip = pareto ? 'Pareto optimal' : (dominatedBy && dominatedBy.length ? 'Dominated by ' + dominatedBy.join(', ') : '');
  return '<span class="app-ico-wrap" title="' + esc(tip) + '">' + inner + pip + '</span>';
}

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmtMB(mb) {
  if (mb >= 1024) return (mb / 1024).toFixed(2) + ' GB';
  if (mb >= 100) return mb.toFixed(0) + ' MB';
  if (mb >= 10) return mb.toFixed(1) + ' MB';
  return mb.toFixed(2) + ' MB';
}

function diskBar(mb) {
  const pct = Math.min(100, Math.max(4, ((Math.log10(Math.max(0.4, mb)) + 0.4) / 4.0) * 100));
  const cls = mb <= 35 ? 'bar-good' : mb <= 200 ? 'bar-sky' : 'bar-warn';
  return '<span class="bar-bg"><span class="bar-fg ' + cls + '" style="width:' + pct.toFixed(0) + '%"></span></span>';
}

let INDEX = null;
const CAT_CACHE = new Map();
let state = {
  cat: '${meta.defaultCatId}',
  q: '',
  catQ: '',
  flt: 'all',
  mode: 'table',
  sort: 'default',
  asc: true,
  openKey: null,
};

function parseHash() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (p.get('cat')) state.cat = p.get('cat');
  if (p.get('q')) { state.q = p.get('q'); document.getElementById('q').value = state.q; }
  if (p.get('flt')) state.flt = p.get('flt');
}

function syncHash() {
  const p = new URLSearchParams();
  if (state.cat) p.set('cat', state.cat);
  if (state.q.trim()) p.set('q', state.q.trim());
  if (state.flt !== 'all') p.set('flt', state.flt);
  history.replaceState(null, '', '#' + p.toString());
}

function matchesFilter(r) {
  if (state.flt === 'pareto' && !r.pareto) return false;
  if (state.flt === 'native' && r.stack !== 'native-swift-objc' && r.stack !== 'native-rust') return false;
  if (state.flt === 'clean' && r.tel.length > 0) return false;
  if (state.flt === 'free' && !r.oss && r.pricing !== 'free-oss' && r.pricing !== 'free-closed' && r.pricing !== 'built-in') return false;
  if (state.flt === 'vm' && !r.vm) return false;
  return true;
}

function matchesQuery(r, term) {
  if (!term) return true;
  const st = (STACK_INFO[r.stack] || [''])[0];
  const blob = (r.name + ' ' + r.dev + ' ' + r.catName + ' ' + st + ' ' + r.tel.join(' ') + ' ' + r.priceNote + ' ' + (r.brew || '')).toLowerCase();
  return term.split(/\\s+/).every(tok => blob.includes(tok));
}

function sortRows(rows) {
  const out = rows.slice();
  out.sort((a, b) => {
    if (state.sort === 'default') {
      if (a.pareto !== b.pareto) return a.pareto ? -1 : 1;
      return a.bytes - b.bytes;
    }
    let d = 0;
    if (state.sort === 'name') d = a.name.localeCompare(b.name);
    else if (state.sort === 'size') d = a.bytes - b.bytes;
    else if (state.sort === 'tel') d = a.tel.length - b.tel.length || a.bytes - b.bytes;
    else if (state.sort === 'ram') d = (a.ram ?? 999999) - (b.ram ?? 999999);
    else if (state.sort === 'caps') d = a.caps - b.caps || b.bytes - a.bytes;
    return state.asc ? d : -d;
  });
  return out;
}

function renderRail() {
  const host = document.getElementById('railList');
  const cq = state.catQ.trim().toLowerCase();
  const term = state.q.trim().toLowerCase();
  const matchCounts = new Map();
  if (term || state.flt !== 'all') {
    for (const r of INDEX.rows) {
      if (matchesFilter(r) && matchesQuery(r, term)) {
        matchCounts.set(r.cat, (matchCounts.get(r.cat) || 0) + 1);
      }
    }
  }
  const byDom = new Map();
  for (const c of INDEX.categories) {
    if (cq && !c.name.toLowerCase().includes(cq) && !c.domain.toLowerCase().includes(cq)) continue;
    if (!byDom.has(c.domain)) byDom.set(c.domain, []);
    byDom.get(c.domain).push(c);
  }
  let html = '';
  for (const [dom, cats] of byDom) {
    html += '<div class="dom-group"><div class="dom-title">' + (DOMAIN_SVGS[dom] || '') + '<span>' + esc(dom) + '</span></div>';
    for (const c of cats) {
      const cnt = (term || state.flt !== 'all') ? (matchCounts.get(c.id) || 0) : c.measured;
      html += '<button class="cat-btn ' + (c.id === state.cat && !term ? 'on' : '') + '" data-cat="' + esc(c.id) + '">'
        + '<span class="cn">' + esc(c.name) + '</span>'
        + '<span class="cc">' + cnt + '</span></button>';
    }
    html += '</div>';
  }
  host.innerHTML = html || '<div class="empty">No matching categories</div>';
  host.querySelectorAll('.cat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.cat = btn.dataset.cat;
      state.q = '';
      state.openKey = null;
      document.getElementById('q').value = '';
      railEl.classList.remove('open');
      syncHash();
      renderAll();
    });
  });
}

function renderPareto(rows) {
  const host = document.getElementById('paretoHost');
  if (!rows.length) { host.innerHTML = '<div class="empty">No apps match current filters.</div>'; return; }
  const W = 960, H = 340, padL = 54, padR = 30, padT = 26, padB = 36;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const logs = rows.map(r => Math.log10(Math.max(0.4, r.mb)));
  const minLog = Math.floor(Math.min(...logs, 0));
  const maxLog = Math.ceil(Math.max(...logs, 3));
  const span = Math.max(1, maxLog - minLog);
  const toX = mb => padL + ((Math.log10(Math.max(0.4, mb)) - minLog) / span) * plotW;
  const toY = score => padT + (1 - score) * plotH;
  const xTicks = [0.5, 1, 5, 10, 50, 100, 500, 1000, 3000].filter(v => Math.log10(v) >= minLog - 0.1 && Math.log10(v) <= maxLog + 0.1);
  const gridX = xTicks.map(v => {
    const x = toX(v).toFixed(1);
    return '<line x1="' + x + '" y1="' + padT + '" x2="' + x + '" y2="' + (padT + plotH) + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + x + '" y="' + (H - 10) + '" text-anchor="middle" fill="var(--muted)" font-size="11">' + (v >= 1000 ? (v/1000)+' GB' : v+' MB') + '</text>';
  }).join('');
  const gridY = [0, 0.5, 1].map(v => {
    const y = toY(v).toFixed(1);
    return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) + '" text-anchor="end" fill="var(--muted)" font-size="11">' + Math.round(v*100) + '%</text>';
  }).join('');
  const frontier = rows.filter(r => r.pareto).sort((a, b) => a.mb - b.mb);
  const line = frontier.length >= 2
    ? '<polyline fill="none" stroke="var(--good)" stroke-width="2" stroke-opacity="0.55" points="'
      + frontier.map(r => toX(r.mb).toFixed(1) + ',' + toY(r.caps / Math.max(1, r.capsTotal)).toFixed(1)).join(' ') + '"/>'
    : '';
  const pts = rows.slice(0, 40).map(r => {
    const cx = toX(r.mb), cy = toY(r.caps / Math.max(1, r.capsTotal));
    const fill = r.pareto ? 'var(--good)' : r.tel.length ? 'var(--danger)' : 'var(--sky)';
    const anchor = cx > W - 160 ? 'end' : 'start';
    const dx = anchor === 'end' ? -9 : 9;
    return '<g><circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (r.pareto ? 6 : 4.5) + '" fill="' + fill + '" fill-opacity="0.9"/>'
      + '<text x="' + (cx + dx).toFixed(1) + '" y="' + (cy + 4).toFixed(1) + '" text-anchor="' + anchor + '" fill="' + (r.pareto ? 'var(--text)' : 'var(--muted)') + '" font-size="11.5" font-weight="' + (r.pareto ? '600' : '400') + '">'
      + esc(r.name) + ' · ' + fmtMB(r.mb) + '</text></g>';
  }).join('');
  host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="pareto-svg" role="img" aria-label="Pareto Frontier">'
    + gridX + gridY + line + pts
    + '<text x="' + padL + '" y="14" fill="var(--muted)" font-size="11.5">Capabilities ↑ vs Disk Weight → (top-left dominates)</text></svg>';
}

async function loadCategoryDetail(catId) {
  if (CAT_CACHE.has(catId)) return CAT_CACHE.get(catId);
  const res = await fetch('./cat/' + encodeURIComponent(catId) + '.json');
  if (!res.ok) throw new Error('Failed to load X-Ray data');
  const data = await res.json();
  CAT_CACHE.set(catId, data);
  return data;
}

function renderXrayHtml(detail, appId, iconKey) {
  const entry = detail.apps[appId];
  if (!entry) return '<div class="xray muted">No X-Ray report found.</div>';
  const r = entry.report, b = r.bundle, rt = r.runtime, a = entry.app, p = entry.pareto;
  const caps = detail.category.capabilities.map(c =>
    '<span class="cap-chip ' + (a.capabilities[c.id] ? 'on' : 'off') + '">' + (a.capabilities[c.id] ? '✓ ' : '· ') + esc(c.label) + '</span>'
  ).join('');
  const ramStr = rt.idleFootprintBytes || rt.idleRssBytes
    ? fmtMB((rt.idleFootprintBytes || rt.idleRssBytes) / 1048576) + ' (' + (rt.idleFootprintBytes ? 'phys_footprint' : 'rss') + ', ' + (rt.sampleDurationSec || 0) + 's idle)'
    : rt.measuredInVm
      ? 'System / SIP launcher (no standalone footprint)'
      : 'Static X-Ray only (VM queue)';
  const netStr = rt.outboundDomains == null
    ? 'Static X-Ray only'
    : rt.outboundDomains.length === 0
      ? '0 outbound connections'
      : rt.outboundDomains.length + ' (' + rt.outboundDomains.slice(0, 6).join(', ') + (rt.outboundDomains.length > 6 ? '…' : '') + ')';
  const daemons = [].concat(b.loginItems || [], b.privilegedHelpers || []);
  const headIco = iconKey
    ? '<img class="app-ico" src="./icons/' + encodeURIComponent(iconKey) + '.webp" width="36" height="36" decoding="async" alt="" onerror="this.outerHTML=this.dataset.fb" data-fb="' + esc(monogramHtml(a.name, a.id)) + '"/>'
    : monogramHtml(a.name, a.id);
  const [stLabel, stTone] = STACK_INFO[b.runtimeStack] || ['—', 'muted'];
  return '<div class="xray">'
    + '<div class="xray-head">'
    + headIco
    + '<div><div class="xray-head-title">' + esc(a.name)
    + (b.shortVersion ? '<span class="ver mono">v' + esc(b.shortVersion) + '</span>' : '')
    + '<span class="pill pill-' + stTone + '">' + (STACK_SVGS[b.runtimeStack] || '') + esc(stLabel) + '</span>'
    + (p && p.isParetoOptimal ? '<span class="pill pill-good">● Pareto pick</span>' : '')
    + '</div><div class="xray-head-sub">' + esc(a.developer) + ' · ' + esc(a.priceNote) + '</div></div>'
    + '</div>'
    + '<div class="xray-grid">'
    + '<div><span class="xk">Bundle ID</span><span class="xv mono">' + esc(b.bundleId || '—') + '</span></div>'
    + '<div><span class="xk">Files / Arch / Min macOS</span><span class="xv mono">' + b.fileCount.toLocaleString() + ' files · ' + esc(b.arch) + ' · macOS ' + esc(b.minMacOS || '—') + '</span></div>'
    + '<div><span class="xk">Signing & Sandbox</span><span class="xv">' + (b.codeSigned ? 'Signed' : 'Unsigned') + ' · hardened=' + b.hardenedRuntime + ' · sandbox=' + b.sandboxed + '</span></div>'
    + '<div><span class="xk">Idle RAM (VM)</span><span class="xv mono">' + esc(ramStr) + '</span></div>'
    + '<div><span class="xk">Cold Start (VM)</span><span class="xv mono">' + (rt.coldStartMs != null ? rt.coldStartMs + ' ms' : '—') + '</span></div>'
    + '<div><span class="xk">Outbound Network (VM)</span><span class="xv mono">' + esc(netStr) + '</span></div>'
    + '<div><span class="xk">Telemetry SDKs</span><span class="xv mono">' + (b.staticTelemetrySdks.length ? esc(b.staticTelemetrySdks.join(', ')) : '0 detected') + '</span></div>'
    + '<div><span class="xk">Auto-Updater</span><span class="xv">' + (b.autoUpdaters.length ? esc(b.autoUpdaters.join(', ')) : 'None') + '</span></div>'
    + '<div><span class="xk">Login Items / Helpers</span><span class="xv mono">' + (daemons.length ? esc(daemons.join(', ')) : 'None') + '</span></div>'
    + '<div><span class="xk">Stack Evidence</span><span class="xv mono">' + esc((b.stackEvidence || []).join(', ') || '—') + '</span></div>'
    + '<div class="span-3"><span class="xk">Signer Authority</span><span class="xv">' + esc(b.signerAuthority || '—') + '</span></div>'
    + '<div class="span-3"><span class="xk">Embedded Frameworks</span><span class="xv mono">' + esc(b.embeddedFrameworks.length ? b.embeddedFrameworks.slice(0, 20).join(', ') + (b.embeddedFrameworks.length > 20 ? ' (+' + (b.embeddedFrameworks.length - 20) + ' more)' : '') : 'None (zero bundled third-party frameworks)') + '</span></div>'
    + '<div class="span-3"><span class="xk">Capabilities</span><div class="cap-list">' + caps + '</div></div>'
    + '</div>'
    + '<div class="xray-foot">'
    + '<span class="muted">Measured ' + esc(r.measuredAt.slice(0, 10)) + ' · ' + esc(r.mode) + ' · macOS ' + esc(r.hostMacOS) + ' (' + esc(r.hostArch) + ')</span>'
    + '<a class="ext-link" href="' + esc(a.website) + '" target="_blank" rel="noreferrer">' + esc(a.website.replace(/^https?:\\/\\//, '')) + ' ↗</a>'
    + '</div></div>';
}

function renderTable() {
  const term = state.q.trim().toLowerCase();
  const isGlobalSearch = term.length > 0;
  const catObj = INDEX.categories.find(c => c.id === state.cat) || INDEX.categories[0];

  document.getElementById('catTitle').textContent = isGlobalSearch
    ? 'Search: "' + state.q.trim() + '"'
    : catObj.name;
  document.getElementById('catDesc').textContent = isGlobalSearch
    ? 'Matching apps across all ' + INDEX.categories.length + ' categories.'
    : catObj.tagline;

  let rows = INDEX.rows.filter(r => {
    if (!isGlobalSearch && r.cat !== catObj.id) return false;
    return matchesFilter(r) && matchesQuery(r, term);
  });
  rows = sortRows(rows);
  const shown = isGlobalSearch ? rows.slice(0, 80) : rows;

  const tbody = document.getElementById('tbody');
  if (!shown.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty">No apps match this filter. Try clearing search or switching filters.</td></tr>';
    renderPareto([]);
    return;
  }

  tbody.innerHTML = shown.map(r => {
    const key = r.cat + ':' + r.id;
    const [stLabel, stTone] = STACK_INFO[r.stack] || ['—', 'muted'];
    const stIcon = STACK_SVGS[r.stack] || '';
    const telHtml = r.tel.length === 0
      ? '<span class="pill pill-good">' + TEL_CLEAN_SVG + '0 SDKs</span>' + (r.net != null ? ' <span class="muted mono">· ' + r.net + ' net</span>' : '')
      : '<span class="pill pill-danger" title="' + esc(r.tel.join(', ')) + '">' + TEL_WARN_SVG + r.tel.length + ' (' + esc(r.tel[0]) + (r.tel.length > 1 ? '+' + (r.tel.length - 1) : '') + ')</span>';
    const cmd = r.brew ? 'brew install --cask ' + r.brew : '';
    const isOpen = state.openKey === key;
    return '<tr class="data-row ' + (isOpen ? 'open' : '') + '" tabindex="0" data-key="' + esc(key) + '" data-cat="' + esc(r.cat) + '" data-id="' + esc(r.id) + '" data-icon="' + esc(r.icon || '') + '">'
      + '<td><div class="col-app">'
      + appIconHtml(r.icon, r.name, r.id, r.pareto, r.dominatedBy)
      + '<span class="app-title">' + esc(r.name) + '</span>'
      + (r.ver ? '<span class="ver mono">' + esc(r.ver) + '</span>' : '')
      + (isGlobalSearch ? '<span class="cat-tag">' + esc(r.catName) + '</span>' : '')
      + '</div></td>'
      + '<td class="num mono"><div class="disk-cell">' + diskBar(r.mb) + '<span>' + fmtMB(r.mb) + '</span></div></td>'
      + '<td><span class="pill pill-' + stTone + '">' + stIcon + esc(stLabel) + '</span></td>'
      + '<td>' + telHtml + '</td>'
      + '<td class="num mono">' + (r.ram != null ? fmtMB(r.ram) : '<span class="muted">—</span>') + '</td>'
      + '<td class="num mono">' + r.caps + '/' + r.capsTotal + '</td>'
      + '<td class="muted">' + esc(r.priceNote) + '</td>'
      + '<td class="num"><div class="act-cell">'
      + (cmd ? '<button class="act-btn" data-copy="' + esc(cmd) + '" title="Copy Homebrew install">brew</button>' : '')
      + '<a class="act-link" href="' + esc(r.web) + '" target="_blank" rel="noreferrer" title="Official website">↗</a>'
      + '</div></td></tr>'
      + '<tr class="detail-row" data-detail="' + esc(key) + '" ' + (isOpen ? '' : 'hidden') + '><td colspan="8"></td></tr>';
  }).join('');

  tbody.querySelectorAll('.data-row').forEach(row => {
    const toggle = async () => {
      const key = row.dataset.key, catId = row.dataset.cat, appId = row.dataset.id, iconKey = row.dataset.icon || '';
      const det = tbody.querySelector('.detail-row[data-detail="' + CSS.escape(key) + '"]');
      if (!det) return;
      if (!det.hidden) {
        det.hidden = true;
        row.classList.remove('open');
        state.openKey = null;
        return;
      }
      tbody.querySelectorAll('.detail-row').forEach(d => { d.hidden = true; });
      tbody.querySelectorAll('.data-row').forEach(r => r.classList.remove('open'));
      det.hidden = false;
      row.classList.add('open');
      state.openKey = key;
      det.firstElementChild.innerHTML = '<div class="xray muted">Loading X-Ray...</div>';
      try {
        const detail = await loadCategoryDetail(catId);
        if (state.openKey === key) det.firstElementChild.innerHTML = renderXrayHtml(detail, appId, iconKey);
      } catch (e) {
        det.firstElementChild.innerHTML = '<div class="xray muted">Failed to load X-Ray data.</div>';
      }
    };
    row.addEventListener('click', (e) => {
      if (e.target.closest('.act-btn, .act-link')) return;
      toggle();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
  });

  tbody.querySelectorAll('.act-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      navigator.clipboard?.writeText(btn.dataset.copy || '');
      const prev = btn.textContent;
      btn.textContent = 'copied';
      setTimeout(() => { btn.textContent = prev; }, 1000);
    });
  });

  renderPareto(shown);
}

function renderAll() {
  if (!INDEX) return;
  document.querySelectorAll('[data-flt]').forEach(b => b.classList.toggle('on', b.dataset.flt === state.flt));
  document.getElementById('viewTable').hidden = state.mode !== 'table';
  document.getElementById('viewPareto').hidden = state.mode !== 'pareto';
  renderRail();
  renderTable();
}

const qEl = document.getElementById('q');
window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== qEl && document.activeElement !== document.getElementById('catSearch')) {
    e.preventDefault(); qEl.focus();
  }
  if (e.key === 'Escape' && document.activeElement === qEl) {
    qEl.value = ''; state.q = ''; qEl.blur(); syncHash(); renderAll();
  }
});
qEl.addEventListener('input', () => { state.q = qEl.value; state.openKey = null; syncHash(); renderAll(); });
document.getElementById('catSearch').addEventListener('input', (e) => { state.catQ = e.target.value; renderRail(); });

document.querySelectorAll('[data-flt]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.flt = btn.dataset.flt;
    state.openKey = null;
    syncHash();
    renderAll();
  });
});

document.querySelectorAll('[data-mode]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b === btn));
    renderAll();
  });
});

document.querySelectorAll('th.sortable').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (state.sort === key) state.asc = !state.asc;
    else { state.sort = key; state.asc = key !== 'caps'; }
    document.querySelectorAll('th.sortable').forEach(h => h.classList.toggle('active', h === th));
    renderTable();
  });
});

document.getElementById('brandHome').addEventListener('click', (e) => {
  e.preventDefault();
  state.cat = '${meta.defaultCatId}'; state.q = ''; state.flt = 'all'; state.sort = 'default'; state.openKey = null;
  qEl.value = ''; syncHash(); renderAll();
});

(async () => {
  parseHash();
  const res = await fetch('./index.json');
  INDEX = await res.json();
  if (!INDEX.categories.some(c => c.id === state.cat) && INDEX.categories[0]) {
    state.cat = INDEX.categories[0].id;
  }
  renderAll();
})();
</script>
</body>
</html>`;
}

export async function buildStaticSite(repoRoot: string): Promise<{
  htmlPath: string;
  dataPath: string;
  indexPath: string;
  htmlBytes: number;
  indexBytes: number;
  measuredApps: number;
  totalApps: number;
}> {
  const categories = sortCategoriesByDomain(await loadCategories(repoRoot));
  const distDir = join(repoRoot, 'dist');
  const catOutDir = join(distDir, 'cat');
  const srcIconsDir = join(repoRoot, 'assets', 'icons');
  const distIconsDir = join(distDir, 'icons');
  await mkdir(catOutDir, { recursive: true });
  await mkdir(distIconsDir, { recursive: true });

  const availableIcons = new Set<string>();
  if (existsSync(srcIconsDir)) {
    const files = await readdir(srcIconsDir);
    for (const f of files) {
      if (f.endsWith('.webp')) availableIcons.add(f.slice(0, -5));
    }
    await cp(srcIconsDir, distIconsDir, { recursive: true, force: true });
  }

  const indexCategories: SiteIndexCategory[] = [];
  const indexRows: SiteIndexRow[] = [];
  const dataPayload: unknown[] = [];

  let measuredApps = 0;
  let totalApps = 0;
  let nativeApps = 0;
  let cleanApps = 0;
  let vmMeasuredApps = 0;

  for (const cat of categories) {
    const apps = await loadAppsForCategory(repoRoot, cat.id);
    const reports = await loadReportsForCategory(repoRoot, cat.id);
    const pareto = computeParetoFrontier(cat, apps, reports);
    const paretoById = new Map(pareto.map((p) => [p.appId, p]));

    totalApps += apps.length;
    measuredApps += reports.size;

    let catVm = 0;
    let catNative = 0;
    let catClean = 0;
    const catDetailApps: SiteCategoryDetail['apps'] = {};

    for (const app of apps) {
      const r = reports.get(app.id);
      if (!r) continue;
      const p = paretoById.get(app.id)!;
      const isNative = r.bundle.runtimeStack === 'native-swift-objc' || r.bundle.runtimeStack === 'native-rust';
      const isClean = r.bundle.staticTelemetrySdks.length === 0;
      if (isNative) { nativeApps++; catNative++; }
      if (isClean) { cleanApps++; catClean++; }
      if (r.runtime.measuredInVm) { vmMeasuredApps++; catVm++; }

      const iconKey = appIconKey(app);
      indexRows.push({
        id: app.id,
        cat: cat.id,
        catName: cat.name,
        name: app.name,
        dev: app.developer,
        icon: availableIcons.has(iconKey) ? iconKey : null,
        ver: r.bundle.shortVersion ?? r.bundle.version ?? '',
        mb: Number((r.bundle.logicalBytes / (1024 * 1024)).toFixed(2)),
        bytes: r.bundle.logicalBytes,
        stack: r.bundle.runtimeStack,
        tel: r.bundle.staticTelemetrySdks,
        net: r.runtime.outboundDomains ? r.runtime.outboundDomains.length : null,
        ram: p.idleMemoryMB,
        caps: p.capabilityCount,
        capsTotal: p.capabilityTotal,
        pareto: p.isParetoOptimal,
        dominatedBy: p.dominatedBy,
        pricing: app.pricing,
        priceNote: app.priceNote,
        oss: app.openSource,
        brew: app.install.brewCask ?? null,
        web: app.website,
        arch: r.bundle.arch,
        vm: r.runtime.measuredInVm,
      });

      catDetailApps[app.id] = { app, report: r, pareto: p };
    }

    indexCategories.push({
      id: cat.id,
      name: cat.name,
      domain: cat.domain ?? 'Other',
      tagline: cat.tagline,
      measured: reports.size,
      total: apps.length,
      vmMeasured: catVm,
      nativeCount: catNative,
      cleanCount: catClean,
    });

    const catDetail: SiteCategoryDetail = { category: cat, apps: catDetailApps };
    await writeFile(join(catOutDir, `${cat.id}.json`), JSON.stringify(catDetail), 'utf8');

    dataPayload.push({
      category: cat,
      apps,
      reports: Object.fromEntries(reports),
      pareto,
    });
  }

  const defaultCat = categories[0];
  const html = buildHtmlShell({
    measuredApps,
    totalApps,
    categoriesCount: categories.length,
    nativePct: measuredApps > 0 ? Math.round((nativeApps / measuredApps) * 100) : 0,
    cleanPct: measuredApps > 0 ? Math.round((cleanApps / measuredApps) * 100) : 0,
    vmMeasuredApps,
    defaultCatId: defaultCat?.id ?? 'screen-capture',
    defaultCatName: defaultCat?.name ?? 'Screen Capture',
  });

  const indexJson = JSON.stringify({
    generatedAt: new Date().toISOString(),
    measuredApps,
    totalApps,
    vmMeasuredApps,
    categories: indexCategories,
    rows: indexRows,
  });

  const htmlPath = join(distDir, 'index.html');
  const indexPath = join(distDir, 'index.json');
  const dataPath = join(distDir, 'data.json');
  await writeFile(htmlPath, html, 'utf8');
  await writeFile(indexPath, indexJson, 'utf8');
  await writeFile(dataPath, `${JSON.stringify(dataPayload)}\n`, 'utf8');

  return {
    htmlPath,
    dataPath,
    indexPath,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
    indexBytes: Buffer.byteLength(indexJson, 'utf8'),
    measuredApps,
    totalApps,
  };
}
