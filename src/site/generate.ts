import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appIconKey } from '../probes/icon.ts';
import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
  loadSignals,
} from '../registry/loader.ts';
import type {
  AppSignals,
  AppSpec,
  AssayReport,
  BornSource,
  CategoryMetricDef,
  CategorySpec,
  LockInRiskLevel,
  MaintenanceStatus,
  MakerType,
  ParetoEntry,
  RuntimeStack,
} from '../schema/types.ts';
import { assessLockInRisk, type LockInAssessment } from '../scoring/lockin.ts';
import { computeParetoFrontier } from '../scoring/pareto.ts';
import { ZH_I18N_PACK } from './i18n-zh.ts';

export interface SiteIndexCategory {
  id: string;
  name: string;
  domain: string;
  tagline: string;
  deep?: boolean;
  dims?: Array<{
    id: string;
    label: string;
    description: string;
    options: Array<{ value: string; label: string; score: number }>;
  }>;
  metrics?: CategoryMetricDef[];
  caps?: Array<{ id: string; label: string; description: string }>;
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
  cold?: number | null;
  cpu?: number | null;
  wk?: number | null;
  bm?: Record<string, number>;
  blk?: Record<string, string>;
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
  i365?: number | null;
  i30?: number | null;
  rank?: number | null;
  stars?: number | null;
  r1y?: number | null;
  cad?: number | null;
  lastRel?: string | null;
  st?: MaintenanceStatus | null;
  dep?: boolean;
  born?: number | null;
  bornSrc?: BornSource | null;
  maker?: MakerType | null;
  makerEnt?: string | null;
  lic?: string | null;
  lockIn?: LockInRiskLevel;
  lockFactors?: string[];
  summary?: string;
  summaryZh?: string;
  rubric?: Record<string, string>;
  capMap?: Record<string, boolean>;
}

export interface SiteCategoryDetail {
  category: CategorySpec;
  apps: Record<
    string,
    {
      app: AppSpec;
      report: AssayReport;
      pareto: ParetoEntry;
      lockIn: LockInAssessment | null;
      signals?: AppSignals | null;
    }
  >;
}

const DIM_SHORT_EN: Record<string, string> = {
  'markdown-fidelity': 'Markdown',
  'large-file-scale': 'Large File',
  'keyboard-ergonomics': 'Keyboard',
  'sync-ownership': 'Ownership',
  'extensibility': 'Plugins',
  'capture-engine': 'Engine',
  'compression-rdo': 'Output',
  'workflow-friction': 'Flow',
  'annotation-depth': 'Annotate',
  'privacy-locality': 'Locality',
  'workbench-type': 'Archetype',
  'worktree-isolation': 'Worktrees',
  'provider-freedom': 'Providers',
  'diff-review': 'Diff UX',
  'keyboard-flow': 'Keyboard',
};

const RUBRIC_SHORT_EN: Record<string, string> = {
  'full-gfm-math': 'GFM + Math',
  'standard-md': 'Std GFM',
  'partial-md': 'Partial MD',
  'proprietary-blocks': 'Proprietary',
  'native-100k-plus': '100K+ Native',
  'virtualized-10k': '10K–100K',
  'sluggish-large': 'Slow Large',
  'cloud-paginated': 'Cloud Blocks',
  'vim-full-keyboard': 'Vim + Full',
  'rich-shortcuts': 'Rich Keys',
  'basic-shortcuts': 'Basic Keys',
  'byo-files-git-icloud': 'BYO Folder',
  'e2ee-optional': 'E2EE / Host',
  'vendor-cloud': 'Vendor Cloud',
  'plugin-ecosystem': 'Plugin API',
  'css-scripts': 'CSS / Scripts',
  'minimal-closed': 'Minimal',
  'native-sck-metal': 'SCK + Metal',
  'native-avfoundation': 'AppKit / AV',
  'qt-native-cpp': 'Qt / C++',
  'electron-web': 'Electron',
  'rdo-optimal': 'RDO Tiny',
  'standard-codec': 'Standard',
  'heavy-raw': 'Heavy',
  'zero-chrome-instant': '2-Step Fast',
  'hud-balanced': 'Fast HUD',
  'studio-heavy': 'Multi-Step',
  'full-ocr-translate': 'OCR + Trans',
  'full-markup-ocr': 'Markup + OCR',
  'basic-markup': 'Basic',
  'record-only': 'Record Only',
  '100-offline-local': '100% Local',
  'local-optional-cloud': 'Opt Cloud',
  'cloud-centric': 'Cloud',
  'multi-agent-orchestrator': 'Multi-Agent',
  'agentic-ide': 'Agentic IDE',
  'terminal-agent-mux': 'Term Mux',
  'desktop-ai-shell': 'AI Shell',
  'native-worktree': 'Native WT',
  'branch-manual': 'Manual Tab',
  'single-workspace': 'Single WS',
  'multi-agent-byok': 'CLI + BYOK',
  'byok-models': 'BYOK',
  'vendor-locked': 'Locked',
  'inline-hunk-revert': 'Inline Hunk',
  'side-by-side-diff': 'Side Diff',
  'chat-log-only': 'Log Only',
  'command-palette-first': 'Cmd Palette',
  'standard-ide': 'IDE Keys',
  'mouse-driven': 'Mouse UI',
};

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
    --bg-main: #ffffff;
    --bg-side: #f5f5f7;
    --surface: #f5f5f7;
    --surface-2: #fafafa;
    --fill: #f0f1f4;
    --fill-hover: #e5e7ec;
    --hover: #f7f8fa;
    --inset: #f6f7f9;
    --seg-active: #ffffff;
    --seg-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 0 0 0.5px rgba(0, 0, 0, 0.04);
    --sep: #eceef2;
    --line: #e8eaef;
    --field-border: #d0d4de;
    --float-shadow: 0 6px 20px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04);
    --fg: #18191c;
    --fg-2: #3d4049;
    --muted: #6c707c;
    --comment: #8a8f9c;
    --accent: #0071e3;
    --accent-hover: #0066cc;
    --accent-text: #0066cc;
    --accent-bg: rgba(0, 113, 227, 0.09);
    --good: #23864e;
    --good-bg: rgba(35, 134, 78, 0.09);
    --sky: #1e73be;
    --sky-bg: rgba(30, 115, 190, 0.09);
    --warn: #b36b18;
    --warn-bg: rgba(179, 107, 24, 0.10);
    --danger: #c4433c;
    --danger-bg: rgba(196, 67, 60, 0.09);
    --violet: #6d55c7;
    --bar-good: #2aa66a;
    --bar-sky: #348fd6;
    --bar-warn: #db9327;
    --bar-danger: #d45b67;
    --bar-violet: #8b74e8;
    --bar-muted: #9aa0ad;
    --grid: #e4e6ec;
    --scrollbar: rgba(0, 0, 0, 0.16);
    --scrollbar-hover: rgba(0, 0, 0, 0.28);
    --mark-bg: #18191c;
    --mark-fg: #f3f4f6;
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg-main: #18191c;
    --bg-side: #131416;
    --surface: #202126;
    --surface-2: #1c1d21;
    --fill: #232429;
    --fill-hover: #2c2e35;
    --hover: #1e2024;
    --inset: #131417;
    --seg-active: #2c2e35;
    --seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
    --sep: rgba(255, 255, 255, 0.055);
    --line: rgba(255, 255, 255, 0.05);
    --field-border: rgba(255, 255, 255, 0.14);
    --float-shadow: 0 14px 40px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.35);
    --fg: #eceef0;
    --fg-2: #b4b8c0;
    --muted: #7e838e;
    --comment: #646974;
    --accent: #3170d6;
    --accent-hover: #3e7ee6;
    --accent-text: #74a6f7;
    --accent-bg: rgba(59, 123, 230, 0.14);
    --good: #5cb88a;
    --good-bg: rgba(92, 184, 138, 0.11);
    --sky: #6ba8d8;
    --sky-bg: rgba(107, 168, 216, 0.11);
    --warn: #d4a14c;
    --warn-bg: rgba(212, 161, 76, 0.11);
    --danger: #d46a73;
    --danger-bg: rgba(212, 106, 115, 0.12);
    --violet: #9e8bd6;
    --bar-good: #4aa879;
    --bar-sky: #5593c7;
    --bar-warn: #cc943d;
    --bar-danger: #c9616b;
    --bar-violet: #8c78c8;
    --bar-muted: #5b606c;
    --grid: rgba(255, 255, 255, 0.07);
    --scrollbar: rgba(255, 255, 255, 0.13);
    --scrollbar-hover: rgba(255, 255, 255, 0.24);
    --mark-bg: #25272d;
    --mark-fg: #eceef0;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; background: var(--bg-main); color: var(--fg);
    font: 13.5px/1.5 "Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  .mono { font-family: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
  .tnum { font-variant-numeric: tabular-nums; }
  .muted { color: var(--comment); }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--scrollbar); border-radius: 99px; }
  ::-webkit-scrollbar-thumb:hover { background: var(--scrollbar-hover); }

  /* Filo two-surface workbench shell: seamless sidebar + pure canvas */
  .shell {
    display: flex; min-height: 100vh; width: 100%;
    background: var(--bg-main);
  }

  /* Left Sidebar (Filo SidePanel / PageList) */
  .rail {
    width: 238px; flex: 0 0 238px;
    position: sticky; top: 0; height: 100vh;
    display: flex; flex-direction: column;
    background: var(--bg-side);
    border-right: 1px solid var(--line);
  }
  .rail-brand {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 14px 14px 6px; flex: 0 0 auto;
  }
  .brand-wrap {
    display: inline-flex; align-items: center; gap: 9px; min-width: 0;
    text-decoration: none; color: var(--fg); cursor: pointer;
  }
  .brand-mark {
    width: 24px; height: 24px; border-radius: 7px; flex: 0 0 24px;
    background: var(--mark-bg); color: var(--mark-fg);
    display: inline-flex; align-items: center; justify-content: center;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  }
  .brand-meta { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
  .brand-name { font-weight: 600; font-size: 14.5px; letter-spacing: -0.02em; }
  .brand-sub { font-size: 10.5px; color: var(--comment); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .brand-badge {
    font-size: 11px; color: var(--comment); font-variant-numeric: tabular-nums;
    padding: 1px 6px; border-radius: 6px; background: var(--hover); flex: 0 0 auto;
  }

  /* Filo PanelSearch: bare at rest, filled on hover & focus */
  .rail-head { padding: 4px 10px 8px; flex: 0 0 auto; }
  .panel-search {
    display: flex; align-items: center; gap: 7px; height: 30px;
    padding: 0 9px; border-radius: 7px; color: var(--comment);
    transition: background 110ms ease, box-shadow 110ms ease;
  }
  .panel-search:hover { background: var(--hover); }
  .panel-search:focus-within {
    background: var(--hover);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 65%, transparent);
    color: var(--fg-2);
  }
  .panel-search svg { width: 14px; height: 14px; flex: 0 0 auto; }
  .rail-filter {
    width: 100%; min-width: 0; appearance: none; border: none; outline: none;
    background: transparent; color: var(--fg); font: inherit; font-size: 13px;
  }
  .rail-filter::placeholder { color: var(--comment); }

  .rail-list {
    overflow-y: auto; padding: 2px 8px 12px 10px; flex: 1;
    scrollbar-width: thin; scrollbar-color: var(--scrollbar) transparent;
  }
  .dom-group { padding-bottom: 10px; }
  .dom-title {
    display: flex; align-items: center; gap: 6px;
    font-size: 12px; font-weight: 450; color: var(--comment);
    padding: 6px 8px 4px;
  }
  .dom-ico { width: 13px; height: 13px; flex: 0 0 auto; opacity: 0.72; }
  .cat-btn {
    width: 100%; appearance: none; border: none; background: transparent; color: var(--fg-2);
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    text-align: left; font: inherit; font-size: 13px; height: 30px; padding: 0 9px;
    border-radius: 8px; cursor: pointer; transition: background 90ms ease, color 90ms ease;
  }
  .cat-btn:hover { background: var(--hover); color: var(--fg); }
  /* Filo rule: sidebar selection is neutral grey fill, never loud blue/teal */
  .cat-btn.on { background: var(--fill-hover); color: var(--fg); font-weight: 520; }
  .cat-btn .cn { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cat-btn .cc { font-size: 11.5px; color: var(--comment); flex: 0 0 auto; font-variant-numeric: tabular-nums; }
  .cat-btn.on .cc { color: var(--muted); }
  .deep-dot {
    font-size: 9.5px; font-weight: 550; letter-spacing: 0.02em;
    padding: 1px 5px; border-radius: 99px;
    background: var(--sky-bg); color: var(--sky);
    line-height: 1.3; flex: 0 0 auto;
  }
  .rail-foot {
    flex: 0 0 auto; padding: 10px 16px; border-top: 1px solid var(--line);
    display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--comment);
  }
  .rail-foot a { color: var(--comment); text-decoration: none; }
  .rail-foot a:hover { color: var(--fg); }

  .main { flex: 1; min-width: 0; background: var(--bg-main); }
  .main-in { max-width: none; margin: 0; padding: 18px 24px 56px 24px; }

  .page-head {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: 16px; flex-wrap: wrap; padding-bottom: 12px;
  }
  .page-head-left { min-width: 0; flex: 1 1 260px; }
  .head-title-row { display: flex; align-items: center; gap: 10px; }
  .cat-h1 { margin: 0; font-size: 21px; font-weight: 560; letter-spacing: -0.02em; line-height: 1.25; color: var(--fg); }
  .cat-desc { margin: 3px 0 0; font-size: 13px; color: var(--comment); line-height: 1.45; }
  .page-aside { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 0 0 auto; padding-top: 2px; }

  /* Global Search (Filo flatField) */
  .search-wrap { position: relative; display: flex; align-items: center; width: 232px; }
  .search-ico { position: absolute; left: 10px; width: 13.5px; height: 13.5px; color: var(--comment); pointer-events: none; }
  .search {
    width: 100%; height: 30px; appearance: none; outline: none;
    border: 1px solid transparent;
    background: var(--fill); color: var(--fg);
    padding: 0 30px 0 30px; border-radius: 9px; font: inherit; font-size: 12.5px;
    transition: background 110ms ease, border-color 110ms ease;
  }
  .search::placeholder { color: var(--comment); }
  .search:hover { background: var(--fill-hover); }
  .search:focus { background: var(--inset); border-color: var(--field-border); }
  .kbd {
    position: absolute; right: 7px; pointer-events: none;
    font-size: 10.5px; color: var(--comment);
    padding: 0 5px; border-radius: 4px; background: var(--hover); line-height: 18px;
  }

  /* Filo Segmented Control & Quiet Ghost Controls */
  .seg {
    display: inline-flex; align-items: center; flex-shrink: 0;
    background: var(--fill); padding: 2px; border-radius: 10px; gap: 1px;
  }
  .seg-btn {
    appearance: none; border: none; background: transparent; color: var(--muted);
    font: inherit; font-size: 12.5px; height: 26px; padding: 0 11px; border-radius: 8px;
    cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px;
    transition: color 100ms ease, background 100ms ease;
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.on {
    background: var(--seg-active); color: var(--fg); font-weight: 500;
    box-shadow: var(--seg-shadow);
  }
  .seg-btn svg { width: 13px; height: 13px; }
  .lang-btn {
    appearance: none; border: none; background: var(--fill); color: var(--fg-2);
    font: inherit; font-size: 12px; font-weight: 500; height: 30px; padding: 0 10px;
    border-radius: 9px; cursor: pointer; white-space: nowrap;
    transition: background 100ms ease, color 100ms ease;
  }
  .lang-btn:hover { background: var(--fill-hover); color: var(--fg); }
  .menu-toggle {
    display: none; appearance: none; border: none; background: var(--fill); color: var(--fg);
    font: inherit; font-size: 12.5px; height: 30px; padding: 0 10px; border-radius: 8px; cursor: pointer;
  }

  .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 8px; }
  .stat-card {
    display: flex; flex-direction: column; gap: 2px; min-width: 0;
    border-radius: 9px; background: var(--surface); padding: 10px 14px;
  }
  .stat-lbl { font-size: 11.5px; color: var(--muted); line-height: 1.3; }
  .stat-val {
    font-size: 20px; font-weight: 560; line-height: 25px;
    letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--fg);
  }
  .stat-val.good { color: var(--good); }
  .stat-val.sky { color: var(--sky); }
  .stat-note { font-size: 11.5px; line-height: 15px; color: var(--comment); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .stack-strip {
    padding: 2px 2px 0; margin-bottom: 11px; display: flex; flex-direction: column; gap: 6px;
  }
  .stack-strip-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .stack-legend { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .stack-leg-item {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums;
  }
  .stack-leg-item b { color: var(--fg-2); font-weight: 520; }
  .leg-dot { width: 6px; height: 6px; border-radius: 99px; flex: 0 0 6px; display: inline-block; }
  .stack-meter {
    display: flex; height: 4px; width: 100%; gap: 2px;
    border-radius: 99px; overflow: hidden; background: var(--surface);
  }
  .stack-seg { height: 100%; transition: width 220ms ease; min-width: 3px; }

  .ask-box {
    background: var(--surface); border-radius: 10px;
    padding: 9px 11px; margin-bottom: 14px;
  }
  .ask-row { display: flex; align-items: center; gap: 8px; }
  .ask-ico { width: 14px; height: 14px; color: var(--muted); flex: 0 0 auto; }
  .ask-in {
    flex: 1; min-width: 0; height: 32px; appearance: none; outline: none;
    border: none; background: var(--inset); color: var(--fg);
    padding: 0 11px; border-radius: 7px; font: inherit; font-size: 13px;
  }
  .ask-in::placeholder { color: var(--comment); }
  .ask-go {
    appearance: none; border: none; background: var(--accent); color: #fff;
    font: inherit; font-size: 12.5px; font-weight: 520; height: 32px; padding: 0 13px;
    border-radius: 7px; cursor: pointer; white-space: nowrap; transition: background 110ms ease;
  }
  .ask-go:hover { background: var(--accent-hover); }
  .ask-clr {
    appearance: none; border: none; background: transparent; color: var(--muted);
    font: inherit; font-size: 12.5px; height: 32px; padding: 0 10px; border-radius: 7px; cursor: pointer;
  }
  .ask-clr:hover { background: var(--hover); color: var(--fg); }
  .ask-presets { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 7px; }
  .ask-preset {
    appearance: none; border: none; background: var(--inset); color: var(--muted);
    font: inherit; font-size: 11.5px; padding: 3px 8px; border-radius: 6px; cursor: pointer;
    transition: background 100ms ease, color 100ms ease;
  }
  .ask-preset:hover { background: var(--fill-hover); color: var(--fg); }
  .ask-panel { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--sep); }
  .ask-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
  .ask-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .ask-chip {
    font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 99px;
    background: var(--sky-bg); color: var(--sky);
  }
  .ask-tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .ask-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .ask-card {
    background: var(--inset); border: 1px solid var(--line); border-radius: 10px;
    padding: 12px 14px; display: flex; flex-direction: column; gap: 7px;
  }
  .ask-card-top { display: flex; align-items: center; gap: 9px; }
  .ask-rank { font-size: 11px; font-weight: 600; color: var(--accent-text); flex: 0 0 auto; }
  .ask-card-name { font-weight: 560; font-size: 13.5px; color: var(--fg); }
  .ask-card-stats { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11.5px; }
  .ask-card-sum { font-size: 12px; color: var(--fg-2); line-height: 1.45; margin: 0; }
  .ask-checks { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; }
  .ask-ck { display: flex; align-items: baseline; gap: 5px; line-height: 1.38; color: var(--fg-2); }
  .ask-ck.pass b { color: var(--good); }
  .ask-ck.partial b { color: var(--warn); }
  .ask-ck.fail b { color: var(--danger); }
  .ask-card-foot { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--sep); display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .llm-bar {
    margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: var(--inset);
    border: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px;
  }
  .llm-inputs { display: grid; grid-template-columns: 1.3fr 1.1fr 0.9fr auto; gap: 6px; }
  .llm-in {
    appearance: none; border: 1px solid var(--field-border); outline: none;
    background: var(--fill); color: var(--fg);
    padding: 0 10px; height: 32px; border-radius: 8px; font: inherit; font-size: 12px;
  }
  .llm-out { font-size: 12.5px; color: var(--fg-2); white-space: pre-wrap; line-height: 1.55; margin: 0; }

  .sec-head {
    display: flex; align-items: center; justify-content: space-between;
    gap: 12px; flex-wrap: wrap; margin-bottom: 6px; padding: 0 2px;
  }
  .sec-title-wrap { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .sec-title { margin: 0; font-size: 15px; font-weight: 540; color: var(--fg); letter-spacing: -0.015em; }
  .sec-sub { font-size: 12px; color: var(--comment); }

  .toolbar { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-bottom: 6px; }
  .flt-btn {
    appearance: none; border: none; background: transparent; color: var(--muted);
    font: inherit; font-size: 12.5px; height: 27px; padding: 0 10px; border-radius: 7px;
    cursor: pointer; transition: background 90ms ease, color 90ms ease;
  }
  .flt-btn:hover { background: var(--fill); color: var(--fg); }
  .flt-btn.on { background: var(--fill-hover); color: var(--fg); font-weight: 520; }

  .cap-bar {
    display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-bottom: 8px;
    padding: 0 2px;
  }
  .cap-bar-lbl { font-size: 12px; color: var(--comment); margin-right: 4px; }
  .cap-flt {
    appearance: none; border: none; background: var(--surface); color: var(--muted);
    font: inherit; font-size: 11.5px; height: 24px; padding: 0 9px; border-radius: 6px; cursor: pointer;
    transition: background 90ms ease, color 90ms ease;
  }
  .cap-flt:hover { background: var(--fill-hover); color: var(--fg); }
  .cap-flt.on { background: var(--fill-hover); color: var(--fg); font-weight: 520; }
  .cap-clr {
    margin-left: auto; appearance: none; border: none; background: transparent; color: var(--comment);
    font: inherit; font-size: 12px; cursor: pointer; padding: 3px 8px; border-radius: 6px;
  }
  .cap-clr:hover { color: var(--fg); background: var(--hover); }

  [hidden] { display: none !important; }
  .sheet { background: transparent; overflow: visible; }
  .table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: thin; scrollbar-color: var(--scrollbar) transparent; }
  table { width: 100%; border-collapse: separate; border-spacing: 0; }
  thead th {
    text-align: left; font-weight: 500; font-size: 11.5px; color: var(--comment);
    padding: 8px 9px; background: var(--bg-main); border-bottom: 1px solid var(--sep);
    user-select: none; white-space: nowrap;
  }
  thead th:first-child, td:first-child { padding-left: 4px; }
  thead th:last-child, td:last-child { padding-right: 4px; }
  thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--bg-main); box-shadow: 1px 0 0 var(--sep); }
  tbody .data-row td { background: var(--bg-main); transition: background 80ms ease; }
  tbody .data-row td:first-child { position: sticky; left: 0; z-index: 2; box-shadow: 1px 0 0 var(--sep); }
  tbody .data-row:hover td, tbody .data-row:focus td { background: var(--hover); }
  tbody .data-row.open td { background: var(--fill); }
  tbody .data-row.ask-hit td { background: color-mix(in srgb, var(--accent-bg) 55%, var(--bg-main)); }
  th.sortable { cursor: pointer; transition: color 100ms ease; }
  th.sortable:hover, th.sortable.active { color: var(--fg); }
  td { padding: 9px 9px; vertical-align: middle; white-space: nowrap; border-bottom: 1px solid var(--sep); color: var(--fg-2); }
  tbody tr:last-child td { border-bottom: none; }
  .num { text-align: right; }

  .data-row { cursor: pointer; }
  .data-row:focus { outline: none; }

  .col-app { display: flex; align-items: center; gap: 10px; }
  .app-ico-wrap { position: relative; width: 24px; height: 24px; flex: 0 0 24px; }
  .app-ico {
    width: 24px; height: 24px; border-radius: 6px; object-fit: cover; display: block;
  }
  .app-mono {
    width: 24px; height: 24px; border-radius: 6px; display: inline-flex;
    align-items: center; justify-content: center; font-size: 10.5px; font-weight: 600;
    letter-spacing: -0.02em; user-select: none;
  }
  .m0 { background: var(--sky-bg); color: var(--sky); }
  .m1 { background: var(--good-bg); color: var(--good); }
  .m2 { background: var(--accent-bg); color: var(--accent-text); }
  .m3 { background: var(--warn-bg); color: var(--warn); }
  .m4 { background: var(--danger-bg); color: var(--danger); }
  .m5 { background: rgba(167, 139, 250, 0.14); color: var(--violet); }
  .pareto-pip {
    position: absolute; right: -2px; bottom: -2px; width: 7px; height: 7px;
    border-radius: 50%; background: var(--bar-good); box-shadow: 0 0 0 1.8px var(--bg-main);
  }
  .app-title { font-weight: 520; color: var(--fg); }
  .ver { font-size: 11.5px; color: var(--comment); }
  .col-app .ver{margin-left:auto;padding-left:8px}
  .cat-tag {
    font-size: 11px; color: var(--comment); background: var(--hover);
    padding: 1px 7px; border-radius: 5px; margin-left: 2px;
  }
  .dep-tag {
    font-size: 10px; font-weight: 600; color: var(--danger); background: var(--danger-bg);
    padding: 1px 6px; border-radius: 5px;
  }
  .sig-sub { font-size: 11px; color: var(--comment); margin-left: 4px; }
  .pop-cell { display: inline-flex; align-items: baseline; gap: 4px; justify-content: flex-end; }

  /* Sleek Filo ProjectList-style proportional disk & numeric benchmark bar */
  .disk-cell, .bm-cell { display: inline-flex; align-items: center; gap: 7px; justify-content: flex-end; color: var(--fg); }
  .bar-bg { width: 38px; height: 4px; border-radius: 99px; background: var(--sep); overflow: hidden; display: inline-block; flex: 0 0 auto; }
  .bm-bg { width: 26px; height: 4px; border-radius: 99px; background: var(--sep); overflow: hidden; display: inline-block; flex: 0 0 auto; }
  .bar-fg { height: 100%; border-radius: 99px; display: block; }
  .bar-good { background: var(--bar-good); }
  .bar-sky { background: var(--bar-sky); }
  .bar-warn { background: var(--bar-warn); }
  .bench-box { background: var(--fill); border-radius: 10px; padding: 12px 15px; margin-bottom: 12px; }
  .bench-title { font-size: 11px; font-weight: 550; color: var(--muted); margin-bottom: 9px; letter-spacing: 0.01em; }
  .bench-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 18px; }
  .bench-val { font-size: 13.5px; font-weight: 540; color: var(--fg); }
  .cell-na { font-size: 11px; color: var(--comment); opacity: .58; user-select: none; }
  .cell-blk { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px; font-size: 11px; font-weight: 500; line-height: 1.45; white-space: nowrap; }
  .blk-warn { background: var(--warn-bg); color: var(--warn); }
  .blk-sky { background: var(--sky-bg); color: var(--sky); }
  .blk-muted { background: var(--fill); color: var(--muted); }
  .ux-pass { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; font-weight: 500; white-space: nowrap; }
  .ux-ok { color: var(--good); }
  .ux-mid { color: var(--sky); }
  .ux-bad { color: var(--danger); }
  .bench-blk-row { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--sep); font-size: 11.5px; color: var(--muted); align-items: center; }

  .dim-cell { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; }
  .dim-dot { width: 5px; height: 5px; border-radius: 50%; flex: 0 0 5px; }
  .dim-dot.s3 { background: var(--bar-good); }
  .dim-dot.s2 { background: var(--bar-sky); }
  .dim-dot.s1 { background: var(--comment); opacity: 0.55; }
  .dim-dot.s0 { background: var(--bar-warn); }
  .dim-t3 { color: var(--fg); font-weight: 480; }
  .dim-t2 { color: var(--fg-2); }
  .dim-t1 { color: var(--muted); }
  .dim-t0 { color: var(--warn); }
  .q-tag { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--fg-2); }
  .q-tag .pill-ico { opacity: 0.85; }
  .q-good .pill-ico, .q-txt-good { color: var(--good); }
  .q-sky .pill-ico, .q-txt-sky { color: var(--sky); }
  .q-muted { color: var(--comment); }
  .stack-sub { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; margin-left: 6px; }
  .stack-sub.good { color: var(--good); }
  .stack-sub.sky { color: var(--sky); }
  .stack-sub.warn { color: var(--warn); }
  .stack-sub.muted { color: var(--comment); }

  .pill {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 6px;
    font-size: 11.5px; font-weight: 500; line-height: 1.4;
  }
  .pill-ico { width: 12px; height: 12px; flex: 0 0 auto; display: block; }
  .pill-good { background: var(--good-bg); color: var(--good); }
  .pill-sky { background: var(--sky-bg); color: var(--sky); }
  .pill-warn { background: var(--warn-bg); color: var(--warn); }
  .pill-danger { background: var(--danger-bg); color: var(--danger); max-width: 158px; overflow: hidden; text-overflow: ellipsis; }
  .pill-txt { overflow: hidden; text-overflow: ellipsis; }
  .pill-muted { background: transparent; color: var(--muted); padding: 2px 0; font-weight: 450; }

  /* Quiet ghost action buttons (Filo table action discipline) */
  .act-cell { display: inline-flex; justify-content: flex-end; align-items: center; gap: 4px; }
  .act-btn, .act-link {
    appearance: none; border: none; background: transparent; color: var(--muted);
    padding: 4px 8px; font: inherit; font-size: 12px; font-weight: 480;
    border-radius: 6px; cursor: pointer; text-decoration: none; line-height: 1.3;
    transition: background 90ms ease, color 90ms ease;
  }
  .act-btn:hover, .act-link:hover { background: var(--fill-hover); color: var(--fg); }

  /* Inline X-Ray expansion (inset Filo detail drawer) */
  .detail-row td { padding: 0; white-space: normal; background: var(--inset); border-bottom: 1px solid var(--sep); }
  .xray { padding: 18px 22px 18px 28px; position: sticky; left: 0; max-width: min(100vw - 32px, 1080px); }
  .xray-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--sep); }
  .xray-head .app-ico, .xray-head .app-mono { width: 36px; height: 36px; border-radius: 9px; font-size: 14px; }
  .xray-head-title { font-weight: 560; font-size: 15px; color: var(--fg); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .xray-head-sub { font-size: 12.5px; color: var(--comment); margin-top: 2px; }
  .expert-box {
    background: var(--fill); border-radius: 10px; padding: 13px 15px; margin-bottom: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .expert-summary { font-size: 13px; color: var(--fg); margin: 0; line-height: 1.5; }
  .expert-rubric { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 18px; }
  .xray-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 20px; }
  .xray-grid .span-3 { grid-column: span 3; }
  .xk { display: block; font-size: 11px; color: var(--comment); margin-bottom: 2px; }
  .xv { font-size: 12.5px; color: var(--fg); word-break: break-word; }
  .cap-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 3px; }
  .cap-chip { font-size: 11.5px; padding: 2px 8px; border-radius: 6px; }
  .cap-chip.on { background: var(--good-bg); color: var(--good); font-weight: 500; }
  .cap-chip.off { background: var(--fill); color: var(--comment); }
  .xray-foot {
    margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--sep);
    display: flex; justify-content: space-between; align-items: center; font-size: 12px; gap: 12px; flex-wrap: wrap;
  }
  .ext-link { color: var(--accent-text); text-decoration: none; font-weight: 500; }
  .ext-link:hover { text-decoration: underline; }

  .pareto-wrap { padding: 18px 20px; }
  .pareto-svg { width: 100%; height: auto; display: block; }
  .empty { padding: 48px 20px; text-align: center; color: var(--comment); font-size: 13.5px; }

  @media (max-width: 960px) {
    .main-in { padding: 16px 16px 48px; }
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .menu-toggle { display: inline-flex; align-items: center; }
    .rail {
      display: none; position: fixed; top: 0; left: 0; bottom: 0; z-index: 40;
      width: 276px; box-shadow: var(--float-shadow);
    }
    .rail.open { display: flex; }
    .search-wrap { width: 100%; order: 10; }
    .kbd { display: none; }
    .xray-grid, .expert-rubric, .bench-grid, .ask-cards, .llm-inputs { grid-template-columns: 1fr; }
    .xray-grid .span-3 { grid-column: span 1; }
  }
</style>
</head>
<body>
<div class="shell">
  <aside class="rail" id="rail">
    <div class="rail-brand">
      <a class="brand-wrap" id="brandHome" href="#cat=${meta.defaultCatId}">
        <span class="brand-mark" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 10.5h2.2l1.8-5.4 2.4 7.2 2-4.6 1.3 2.8h1.9"/></svg>
        </span>
        <span class="brand-meta">
          <span class="brand-name">assay</span>
          <span class="brand-sub">Live macOS Software Finder</span>
        </span>
      </a>
      <span class="brand-badge">${meta.measuredApps.toLocaleString()}</span>
    </div>
    <div class="rail-head">
      <label class="panel-search">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6L14 14"/></svg>
        <input class="rail-filter" id="catSearch" type="search" placeholder="Filter ${meta.categoriesCount} categories..." autocomplete="off"/>
      </label>
    </div>
    <div class="rail-list" id="railList"></div>
    <div class="rail-foot">
      <a href="./llms.txt" target="_blank" rel="noreferrer">llms.txt</a>
      <span>·</span>
      <a href="./kb-expert.json" target="_blank" rel="noreferrer">kb.json</a>
      <span>·</span>
      <span>${meta.categoriesCount} <span data-i18n="statCats">categories</span></span>
    </div>
  </aside>

  <main class="main">
    <div class="main-in">
      <header class="page-head">
        <div class="page-head-left">
          <div class="head-title-row">
            <button class="menu-toggle" id="menuToggle" type="button">Categories</button>
            <h1 class="cat-h1" id="catTitle">${meta.defaultCatName}</h1>
          </div>
          <p class="cat-desc" id="catDesc">Real .app bundle X-Ray, telemetry scan, and Pareto picks.</p>
        </div>
        <div class="page-aside">
          <div class="search-wrap">
            <svg class="search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6L14 14"/></svg>
            <input class="search" id="q" type="search" placeholder="Search ${meta.totalApps.toLocaleString()} apps..." autocomplete="off"/>
            <span class="kbd">/</span>
          </div>
          <div class="seg" role="radiogroup" aria-label="View mode">
            <button class="seg-btn on" type="button" data-mode="table">Table</button>
            <button class="seg-btn" type="button" data-mode="pareto">Pareto</button>
          </div>
          <button class="lang-btn" id="langBtn" type="button" title="Switch language / 切换中英文">中文</button>
          <div class="seg" role="radiogroup" aria-label="Theme">
            <button class="seg-btn on" type="button" data-theme-set="light" title="Light theme">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1"/></svg>
            </button>
            <button class="seg-btn" type="button" data-theme-set="dark" title="Dark Obsidian theme">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.8A5.6 5.6 0 0 1 6.2 2.8a5.6 5.6 0 1 0 7 7z"/></svg>
            </button>
          </div>
        </div>
      </header>

      <section class="kpi-grid" id="kpiStrip" aria-label="Category metrics">
        <div class="stat-card">
          <div class="stat-lbl">Measured Apps</div>
          <div class="stat-val">${meta.measuredApps.toLocaleString()}</div>
          <div class="stat-note">of ${meta.totalApps.toLocaleString()} across ${meta.categoriesCount} categories</div>
        </div>
        <div class="stat-card">
          <div class="stat-lbl">Native / Rust</div>
          <div class="stat-val good">${meta.nativePct}%</div>
          <div class="stat-note">Swift, Objective-C &amp; Rust bundles</div>
        </div>
        <div class="stat-card">
          <div class="stat-lbl">0 Telemetry SDKs</div>
          <div class="stat-val sky">${meta.cleanPct}%</div>
          <div class="stat-note">Static binary &amp; framework audit</div>
        </div>
        <div class="stat-card">
          <div class="stat-lbl">VM RAM Probes</div>
          <div class="stat-val">${meta.vmMeasuredApps}</div>
          <div class="stat-note">Ephemeral Tart macOS snapshots</div>
        </div>
      </section>

      <div class="stack-strip" id="stackBar" hidden></div>

      <section class="ask-box" aria-label="Grounded AI Software Recall">
        <form class="ask-row" id="askForm">
          <svg class="ask-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.8l1.5 4.3L13.8 7.6 9.5 9.1 8 13.4 6.5 9.1 2.2 7.6l4.3-1.5L8 1.8z"/></svg>
          <input class="ask-in" id="askInput" type="text" placeholder="Ask AI over pure verified truth (EN / 中文) — e.g. 本地 markdown 笔记，大文件不卡，支持 vim，防锁死" autocomplete="off"/>
          <button class="ask-go" type="submit">Ask AI</button>
          <button class="ask-clr" id="askClear" type="button" hidden>Clear</button>
        </form>
        <div class="ask-presets">
          <button class="ask-preset" type="button" data-ask="本地 markdown 笔记，大文件不卡，支持 vim 快捷键，未来不可能收费锁死">Notes · 本地MD / 大文件 / Vim / 防锁死</button>
          <button class="ask-preset" type="button" data-ask="最轻原生截图录屏，0遥测，支持离线OCR和长图，不要订阅">Capture · 最轻原生 / 离线OCR / 长图 / 买断</button>
          <button class="ask-preset" type="button" data-ask="多agent并行写代码工作台，支持 git worktree 和 BYOK，开源">AI Workbench · 多Agent / Worktree / BYOK / 开源</button>
          <button class="ask-preset" type="button" data-ask="T3 Code vs Cursor vs Filo">Compare · T3 Code vs Cursor vs Filo</button>
        </div>
        <div class="ask-panel" id="askPanel" hidden></div>
      </section>

      <div class="sec-head">
        <div class="sec-title-wrap">
          <h2 class="sec-title" id="secTitle">Leaderboard</h2>
          <span class="sec-sub" id="secSub"><span data-i18n="fltHintClick">Click any row for X-Ray</span> · <span style="color:var(--bar-good)">●</span> <span data-i18n="fltHintPareto">Pareto</span></span>
        </div>
      </div>

      <div class="toolbar">
        <button class="flt-btn on" data-flt="all" data-i18n="fltAll">All</button>
        <button class="flt-btn" data-flt="pareto" data-i18n="fltPareto">Pareto picks</button>
        <button class="flt-btn" data-flt="native" data-i18n="fltNative">Native / Rust</button>
        <button class="flt-btn" data-flt="clean" data-i18n="fltClean">0 telemetry</button>
        <button class="flt-btn" data-flt="free" data-i18n="fltFree">Free / OSS</button>
        <button class="flt-btn" data-flt="active" data-i18n="fltActive">Active</button>
        <button class="flt-btn" data-flt="indie" data-i18n="fltIndie">Indie</button>
        <button class="flt-btn" data-flt="lowlock" data-i18n="fltLowlock">Low lock-in</button>
        ${meta.vmMeasuredApps > 0 ? '<button class="flt-btn" data-flt="vm" data-i18n="fltVm">VM RAM</button>' : ''}
      </div>

      <div class="cap-bar" id="capBar" hidden></div>

      <section class="sheet" id="viewTable">
        <div class="table-wrap">
          <table>
            <thead id="thead">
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
    </div>
  </main>
</div>

<script>
const root = document.documentElement;
function applyTheme(t) {
  const next = t === 'dark' ? 'dark' : 'light';
  root.setAttribute('data-theme', next);
  document.querySelectorAll('[data-theme-set]').forEach(b => b.classList.toggle('on', b.dataset.themeSet === next));
}
applyTheme(localStorage.getItem('assay-theme') || 'light');
document.querySelectorAll('[data-theme-set]').forEach(btn => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.themeSet;
    applyTheme(next);
    localStorage.setItem('assay-theme', next);
  });
});

const railEl = document.getElementById('rail');
document.getElementById('menuToggle').addEventListener('click', () => railEl.classList.toggle('open'));
document.addEventListener('click', (e) => {
  if (railEl.classList.contains('open') && !railEl.contains(e.target) && !e.target.closest('#menuToggle')) {
    railEl.classList.remove('open');
  }
});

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
  'System & Lifestyle': '<svg class="dom-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5h11M2.5 11h11"/><circle cx="5.5" cy="5" r="1.5" fill="var(--bg-side)"/><circle cx="10.5" cy="11" r="1.5" fill="var(--bg-side)"/></svg>',
};

function monogramHtml(name, id) {
  let h = 0;
  const s = String(id || name || 'a');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  const cls = 'm' + (Math.abs(h) % 6);
  const words = String(name || '?').trim().split(/\\s+/);
  const letters = words.length >= 2 ? (words[0][0] + words[1][0]).toUpperCase() : String(name || '?').slice(0, 2).toUpperCase();
  return '<span class="app-mono ' + cls + '">' + esc(letters) + '</span>';
}

function appIconHtml(iconKey, name, id, pareto, dominatedBy) {
  const pip = pareto
    ? '<span class="pareto-pip" title="Pareto optimal"></span>'
    : '';
  const inner = iconKey
    ? '<img class="app-ico" src="./icons/' + encodeURIComponent(iconKey) + '.webp" width="24" height="24" loading="lazy" decoding="async" alt="" onerror="this.outerHTML=this.dataset.fb" data-fb="' + esc(monogramHtml(name, id)) + '"/>'
    : monogramHtml(name, id);
  const tip = pareto ? t('paretoTip', 'Pareto optimal') : (dominatedBy && dominatedBy.length ? t('dominatedBy', 'Dominated by ') + dominatedBy.join(', ') : '');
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
function fmtCompact(n) {
  if (n == null) return '—';
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\\.0$/, '') + 'M';
  if (n >= 10000) return Math.round(n / 1000) + 'K';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\\.0$/, '') + 'K';
  return String(n);
}
function fmtRelAge(isoDate) {
  if (!isoDate) return '';
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(isoDate + 'T00:00:00Z')) / 86400000));
  if (!Number.isFinite(days)) return '';
  if (days < 1) return t('relToday', 'today');
  if (days < 60) return t('relDaysAgo', '{n}d', { n: days });
  if (days < 365) return t('relMonthsAgo', '{n}mo', { n: Math.round(days / 30) });
  return t('relYearsAgo', '{n}y', { n: (days / 365).toFixed(1).replace(/\\.0$/, '') });
}
function statusMeta(st) {
  if (st === 'active') return [t('stActive', 'Active'), 's3', 'good'];
  if (st === 'regular') return [t('stRegular', 'Regular'), 's2', 'sky'];
  if (st === 'slow') return [t('stSlow', 'Slow'), 's1', 'muted'];
  if (st === 'dormant') return [t('stDormant', 'Dormant (>2y)'), 's0', 'warn'];
  if (st === 'deprecated') return [t('stDeprecated', 'Deprecated'), 's0', 'danger'];
  if (st === 'disabled') return [t('stDisabled', 'Disabled'), 's0', 'danger'];
  return ['—', 's1', 'muted'];
}
function popScore(r) {
  return (r.i365 || 0) + (r.stars ? r.stars * 2 : 0);
}
function popCellHtml(r, compact) {
  const tipParts = [];
  if (r.i365 != null) tipParts.push('Homebrew 365d: ' + r.i365.toLocaleString() + (r.rank ? ' (#' + r.rank + ')' : '') + (r.i30 != null ? ' · 30d: ' + r.i30.toLocaleString() : ''));
  if (r.stars != null) tipParts.push('GitHub ★ ' + r.stars.toLocaleString());
  const tip = tipParts.join(' | ');
  if (r.i365 == null && r.stars == null) return '<td class="num mono muted">—</td>';
  const inner = r.i365 != null
    ? '<span>' + fmtCompact(r.i365) + '</span>' + (!compact && r.stars != null ? '<span class="sig-sub">★' + fmtCompact(r.stars) + '</span>' : '')
    : '<span>★' + fmtCompact(r.stars) + '</span>';
  return '<td class="num mono" title="' + esc(tip) + '"><span class="pop-cell">' + inner + '</span></td>';
}
function relCellHtml(r) {
  if (r.st === 'deprecated' || r.st === 'disabled') {
    const [lbl] = statusMeta(r.st);
    return '<td title="' + esc(lbl + (r.lastRel ? ' · ' + r.lastRel : '')) + '"><span class="dim-cell"><i class="dim-dot s0"></i><span class="dim-t0">' + esc(lbl) + '</span></span></td>';
  }
  if (r.r1y == null) return '<td class="muted">—</td>';
  const [stLbl, dotCls] = statusMeta(r.st);
  const age = r.lastRel ? fmtRelAge(r.lastRel) : (r.r1y === 0 ? t('relOver2y', '>2y') : '');
  const txt = r.r1y + (isZh() ? t('relPerYr', '次/年') : '/yr') + (age ? ' · ' + age : '');
  const tip = stLbl + ' · ' + r.r1y + '/yr' + (r.cad ? ' (' + t('relEveryDays', 'every {n}d', { n: r.cad }) + ')' : '') + (r.lastRel ? ' · ' + r.lastRel : '');
  const txtCls = r.st === 'active' ? 'dim-t3' : r.st === 'regular' ? 'dim-t2' : r.st === 'dormant' ? 'dim-t0' : 'dim-t1';
  return '<td class="mono" title="' + esc(tip) + '"><span class="dim-cell"><i class="dim-dot ' + dotCls + '"></i><span class="' + txtCls + '">' + esc(txt) + '</span></span></td>';
}
function bornSrcLabel(src) {
  if (src === 'wikidata') return t('bornWiki', 'Wikidata');
  if (src === 'github') return t('bornGh', 'GitHub repo');
  if (src === 'brew-cask') return t('bornBrew', 'Homebrew Cask first seen');
  return '';
}
function bornCellHtml(r) {
  if (!r.born) return '<td class="num mono muted">—</td>';
  const approx = r.bornSrc === 'brew-cask';
  const txt = (approx ? '≤' : '') + r.born;
  const tip = (approx ? '≤' : '') + r.born + ' · ' + bornSrcLabel(r.bornSrc);
  return '<td class="num mono' + (approx ? ' muted' : '') + '" title="' + esc(tip) + '">' + esc(txt) + '</td>';
}
function makerCellHtml(r) {
  if (!r.maker) return '<td class="muted">—</td>';
  const isIndie = r.maker === 'indie';
  const lbl = isIndie ? t('mkIndie', 'Indie') : t('mkTeam', 'Team');
  const tip = lbl + (r.makerEnt ? ' · ' + r.makerEnt : '');
  return '<td title="' + esc(tip) + '"><span class="' + (isIndie ? 'q-txt-sky' : 'q-muted') + '" style="font-size:12px">' + esc(lbl) + '</span></td>';
}
function sourceCellHtml(r) {
  if (r.oss) {
    const lbl = t('srcOss', 'OSS') + (r.lic ? ' · ' + r.lic : '');
    return '<td title="' + esc(lbl) + '"><span class="q-txt-good" style="font-size:12px">' + esc(lbl) + '</span></td>';
  }
  return '<td><span class="q-muted" style="font-size:12px">' + esc(t('srcClosed', 'Closed')) + '</span></td>';
}

function diskBar(mb) {
  const pct = Math.min(100, Math.max(4, ((Math.log10(Math.max(0.4, mb)) + 0.4) / 4.0) * 100));
  const cls = mb <= 35 ? 'bar-good' : mb <= 200 ? 'bar-sky' : 'bar-warn';
  return '<span class="bar-bg"><span class="bar-fg ' + cls + '" style="width:' + pct.toFixed(0) + '%"></span></span>';
}
function tMetShort(m) { return (isZh() && (m.shortLabelZh || m.labelZh)) || m.shortLabel || m.label; }
function tMetLabel(m) { return (isZh() && m.labelZh) || m.label; }
function tMetDesc(m) { return (isZh() && m.descriptionZh) || m.description || m.label; }
function fmtMetricVal(val, m) {
  if (val == null) return '—';
  const u = m.unit || '';
  if (u === 'KB') return val >= 10240 ? (val / 1024).toFixed(1) + ' MB' : Math.round(val).toLocaleString() + ' KB';
  if (u === 'ms') return val >= 1000 ? (val / 1000).toFixed(2) + ' s' : Math.round(val).toLocaleString() + ' ms';
  if (u === 'pass') return val >= 1 ? t('uxPass', 'Pass') : (val > 0 ? t('uxPartial', 'Partial') : t('uxFail', 'Fail'));
  if (u === '×') return (m.decimals != null ? val.toFixed(m.decimals) : val.toFixed(1)) + '×';
  if (u === '%') return (m.decimals != null ? val.toFixed(m.decimals) : val.toFixed(1)) + '%';
  if (u === '') return m.decimals != null ? val.toFixed(m.decimals) : String(val);
  const num = m.decimals != null ? Number(val).toFixed(m.decimals) : (Number.isInteger(val) ? val.toLocaleString() : val.toFixed(1));
  return num + ' ' + u;
}
function bmBar(val, min, max, dir) {
  const span = Math.max(1e-9, max - min);
  const ratio = max > 0 ? Math.min(1, Math.max(0.12, val / max)) : 0.5;
  const norm = max === min ? 0.5 : (val - min) / span;
  const good = dir === 'higher-is-better' ? norm : 1 - norm;
  const cls = good >= 0.66 ? 'bar-good' : good >= 0.33 ? 'bar-sky' : 'bar-warn';
  return '<span class="bm-bg"><span class="bar-fg ' + cls + '" style="width:' + Math.round(ratio * 100) + '%"></span></span>';
}
function gateMeta(g) {
  if (g === 'license') return [t('gateLicense', 'License'), t('gateLicenseTip', 'Verified in Tart VM: requires paid license activation'), 'warn'];
  if (g === 'login') return [t('gateLogin', 'Login'), t('gateLoginTip', 'Verified in Tart VM: requires mandatory cloud sign-in'), 'warn'];
  if (g === 'builtin') return [t('gateBuiltin', 'Built-in'), t('gateBuiltinTip', 'SIP-protected macOS system binary with no standalone process'), 'muted'];
  if (g === 'hw-gpu') return [t('gateHwGpu', 'HW GPU'), t('gateHwGpuTip', 'Requires hardware MediaEngine encoder unavailable in headless Tart VM'), 'sky'];
  if (g === 'mic-tcc') return [t('gateMicTcc', 'Mic TCC'), t('gateMicTccTip', 'Requires interactive microphone TCC grant before recording'), 'warn'];
  if (g === 'gif-only') return [t('gateGifOnly', 'GIF only'), t('gateGifOnlyTip', 'Outputs animated GIF only (no MP4 encoder)'), 'na'];
  if (g === 'not-supported') return [t('gateNotSupported', 'N/A'), t('gateNotSupportedTip', 'Not supported by this tool'), 'na'];
  return null;
}
function bmCellHtml(r, m, range) {
  const val = r.bm && r.bm[m.id];
  if (val == null) {
    if (m.requiresCap && r.capMap && r.capMap[m.requiresCap] === false) {
      return '<td class="num"><span class="cell-na" title="' + esc(t('naCapTip', 'Not part of this tool’s feature scope')) + '">' + esc(t('naCap', 'N/A')) + '</span></td>';
    }
    const g = r.blk && (r.blk[m.id] || (m.requiresCap && r.blk[m.requiresCap]) || r.blk.all);
    const gm = g ? gateMeta(g) : null;
    if (gm) {
      if (gm[2] === 'na') {
        return '<td class="num"><span class="cell-na" title="' + esc(gm[1]) + '">' + esc(gm[0]) + '</span></td>';
      }
      return '<td class="num"><span class="cell-blk blk-' + gm[2] + '" title="' + esc(gm[1]) + '">' + esc(gm[0]) + '</span></td>';
    }
    return '<td class="num mono muted" title="' + esc(t('unmeasuredTip', 'Supported by this tool, not yet benchmarked')) + '">—</td>';
  }
  if (m.unit === 'pass') {
    const cls = val >= 1 ? 'ux-ok' : (val > 0 ? 'ux-mid' : 'ux-bad');
    const sym = val >= 1 ? '✓' : (val > 0 ? '△' : '✗');
    const lbl = fmtMetricVal(val, m);
    return '<td class="num" title="' + esc(tMetLabel(m) + ': ' + lbl + ' — ' + tMetDesc(m)) + '"><span class="ux-pass ' + cls + '">' + sym + ' ' + esc(lbl) + '</span></td>';
  }
  const tip = tMetLabel(m) + ': ' + fmtMetricVal(val, m) + (m.unit === 'KB' && val >= 10240 ? ' (' + Math.round(val).toLocaleString() + ' KB)' : '');
  const bar = range && range.count > 1 ? bmBar(val, range.min, range.max, m.direction) : '';
  return '<td class="num mono" title="' + esc(tip) + '"><div class="bm-cell">' + bar + '<span>' + esc(fmtMetricVal(val, m)) + '</span></div></td>';
}
function fmtCold(ms) { return ms == null ? '—' : (ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms'); }
function fmtWake(wk) { return wk == null ? '—' : (wk >= 10 ? Math.round(wk) + '/s' : wk.toFixed(1) + '/s'); }
function fmtCpu(cpu) { return cpu == null ? '—' : (cpu >= 10 ? cpu.toFixed(0) + '%' : cpu.toFixed(cpu < 1 ? 2 : 1) + '%'); }

let INDEX = null;
let ZH = null;
const CAT_CACHE = new Map();
const META_TOTAL = ${meta.totalApps};
const META_CATS = ${meta.categoriesCount};
const EN_STATIC = {
  brandSub: 'macOS Software X-Ray',
  menuBtn: 'Categories',
  modeTable: 'Table',
  modePareto: 'Pareto',
  askGo: 'Ask AI',
  askClear: 'Clear',
  statApps: 'apps',
  statCats: 'categories',
  statNative: 'native',
  statClean: '0-SDK',
  statVm: 'VM RAM',
  fltAll: 'All',
  fltPareto: 'Pareto picks',
  fltNative: 'Native / Rust',
  fltClean: '0 telemetry',
  fltFree: 'Free / OSS',
  fltActive: 'Active',
  fltIndie: 'Indie',
  fltLowlock: 'Low lock-in',
  fltVm: 'VM RAM',
  fltHintClick: 'Click any row for X-Ray',
  fltHintPareto: 'Pareto',
};
let state = {
  cat: '${meta.defaultCatId}',
  lang: 'en',
  q: '',
  ask: '',
  askTopIds: new Set(),
  askResult: null,
  llmOpen: false,
  llmAnswer: '',
  catQ: '',
  flt: 'all',
  cols: 'expert',
  reqCaps: new Set(),
  mode: 'table',
  sort: 'default',
  asc: true,
  openKey: null,
};

function isZh() { return state.lang === 'zh' && Boolean(ZH); }
function t(key, enFallback, vars) {
  let s = (isZh() && ZH.ui[key]) || enFallback;
  if (vars) { for (const [k, v] of Object.entries(vars)) s = s.replace('{' + k + '}', String(v)); }
  return s;
}
function tDom(dom) { return (isZh() && ZH.domains[dom]) || dom; }
function tCatName(c) { return (isZh() && ZH.cats[c.id] && ZH.cats[c.id][0]) || c.name; }
function tCatDesc(c) { return (isZh() && ZH.cats[c.id] && ZH.cats[c.id][1]) || c.tagline; }
function tDimShort(d) { return (isZh() && (d.labelZh || (ZH.dims[d.id] && ZH.dims[d.id][0]))) || d.shortLabel || (INDEX && INDEX.shortDims && INDEX.shortDims[d.id]) || d.label; }
function tDimLabel(d) { return (isZh() && (d.labelZh || (ZH.dims[d.id] && ZH.dims[d.id][1]))) || d.label; }
function tDimDesc(d) { return (isZh() && (d.descriptionZh || (ZH.dims[d.id] && ZH.dims[d.id][2]))) || d.description || d.label; }
function tCapLabel(c) { return (isZh() && ZH.caps[c.id] && ZH.caps[c.id][0]) || c.label; }
function tCapDesc(c) { return (isZh() && ZH.caps[c.id] && ZH.caps[c.id][1]) || c.description || c.label; }
function tLockLevel(lv) {
  if (!lv) return '—';
  if (isZh() && ZH.lockLevels[lv]) return ZH.lockLevels[lv];
  return lv === 'medium' ? 'MED' : lv.toUpperCase();
}
function tLockFactor(f) { return (isZh() && ZH.lockFactors[f]) || f; }
function tStackLabel(stack) {
  if (isZh() && ZH.stacks[stack]) return ZH.stacks[stack];
  return (STACK_INFO[stack] || ['—'])[0];
}
function tSummary(cat, id, enSum, zhSum) { return (isZh() && (zhSum || ZH.summaries[cat + ':' + id])) || enSum || ''; }
function tPrice(note) {
  if (!isZh() || !note) return note || '';
  return String(note)
    .replace('Built-in macOS', 'macOS 内置')
    .replace('Free / Commercial', '免费 / 商业')
    .replace('Free / OSS', '免费 / 开源')
    .replace('Free / Cloud', '免费 / 云服务')
    .replace('OSS / Sync buyout', '开源 / 同步买断')
    .replace('OSS / Pro', '开源 / 专业版')
    .replace('Free / ', '免费 / ')
    .replace(/^Free\\b/, '免费')
    .replace('buyout', '买断')
    .replace('/mo', '/月')
    .replace('/yr', '/年');
}

async function ensureZhLoaded() {
  if (ZH) return true;
  try {
    const res = await fetch('./i18n-zh.json');
    if (res.ok) { ZH = await res.json(); return true; }
  } catch {}
  return false;
}

function applyStaticChrome() {
  const zh = isZh();
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  document.getElementById('langBtn').textContent = zh ? 'EN' : '中文';
  document.querySelector('.brand-sub').textContent = t('brandSub', EN_STATIC.brandSub);
  document.getElementById('menuToggle').textContent = t('menuBtn', EN_STATIC.menuBtn);
  document.getElementById('q').placeholder = t('searchPh', 'Search {n} apps, stacks, or SDKs...', { n: META_TOTAL.toLocaleString() });
  document.getElementById('catSearch').placeholder = t('catSearchPh', 'Filter {n} categories...', { n: META_CATS });
  document.getElementById('askInput').placeholder = t('askPh', 'Ask AI over pure verified truth (EN / 中文) — e.g. 本地 markdown 笔记，大文件不卡，支持 vim，防锁死');
  document.querySelector('.ask-go').textContent = t('askGo', EN_STATIC.askGo);
  document.getElementById('askClear').textContent = t('askClear', EN_STATIC.askClear);
  document.querySelector('[data-mode="table"]').textContent = t('modeTable', EN_STATIC.modeTable);
  document.querySelector('[data-mode="pareto"]').textContent = t('modePareto', EN_STATIC.modePareto);
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.dataset.i18n;
    el.textContent = t(k, EN_STATIC[k] || el.textContent);
  });
}

function parseHash() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (p.get('cat')) state.cat = p.get('cat');
  if (p.get('q')) { state.q = p.get('q'); document.getElementById('q').value = state.q; }
  if (p.get('ask')) { state.ask = p.get('ask'); document.getElementById('askInput').value = state.ask; }
  if (p.get('flt')) state.flt = p.get('flt');
  const hl = p.get('lang');
  const saved = localStorage.getItem('assay-lang');
  if (hl === 'zh' || hl === 'en') state.lang = hl;
  else if (saved === 'zh' || saved === 'en') state.lang = saved;
  else if ((navigator.language || '').toLowerCase().startsWith('zh')) state.lang = 'zh';
}

function syncHash() {
  const p = new URLSearchParams();
  if (state.cat) p.set('cat', state.cat);
  if (state.lang === 'zh') p.set('lang', 'zh');
  if (state.q.trim()) p.set('q', state.q.trim());
  if (state.ask.trim()) p.set('ask', state.ask.trim());
  if (state.flt !== 'all') p.set('flt', state.flt);
  history.replaceState(null, '', '#' + p.toString());
}

function matchesFilter(r) {
  if (state.flt === 'pareto' && !r.pareto) return false;
  if (state.flt === 'native' && r.stack !== 'native-swift-objc' && r.stack !== 'native-rust') return false;
  if (state.flt === 'clean' && r.tel.length > 0) return false;
  if (state.flt === 'free' && !r.oss && r.pricing !== 'free-oss' && r.pricing !== 'free-closed' && r.pricing !== 'built-in') return false;
  if (state.flt === 'active' && r.st !== 'active' && r.st !== 'regular') return false;
  if (state.flt === 'indie' && r.maker !== 'indie') return false;
  if (state.flt === 'lowlock' && r.lockIn !== 'low') return false;
  if (state.flt === 'vm' && !r.vm) return false;
  return true;
}

const RUBRIC_FULL_EN = {};
function indexRubricLabels() {
  for (const c of (INDEX && INDEX.categories) || []) {
    for (const d of c.dims || []) {
      for (const o of d.options || []) RUBRIC_FULL_EN[o.value] = o.label;
    }
  }
}
function fmtRubric(v, opt) { return (isZh() && ((opt && (opt.labelZh || opt.shortLabelZh)) || (ZH.rubric[v] && ZH.rubric[v][1]))) || (opt && opt.label) || RUBRIC_FULL_EN[v] || v || '—'; }
function fmtRubricShort(v, opt) { return (isZh() && ((opt && (opt.shortLabelZh || opt.labelZh)) || (ZH.rubric[v] && ZH.rubric[v][0]))) || (opt && opt.shortLabel) || (INDEX && INDEX.shortRubric && INDEX.shortRubric[v]) || (opt && opt.label) || RUBRIC_FULL_EN[v] || v || '—'; }
function lockRank(lv) { return lv === 'low' ? 0 : lv === 'medium' ? 1 : lv === 'high' ? 2 : 3; }

const ASK_CAT_HINTS = [
  { id: 'notes', re: /(笔记|markdown|\\bmd\\b|写作|知识库|双链|大纲|\\bpkm\\b|\\bnote\\b|\\bnotes\\b|obsidian|typora|markedit|notion|logseq|siyuan|joplin)/i },
  { id: 'screen-capture', re: /(截图|录屏|滚屏|长图|\\bgif\\b|\\bocr\\b|贴图|打码|screenshot|screen[\\s-]?capture|screen[\\s-]?record|snip|\\bflick\\b|cleanshot|shottr|pixpin|snipaste)/i },
  { id: 'ai-coding-agents', re: /(工作台|写代码|编程|多\\s*agent|智能体|worktree|ai\\s*ide|coding\\s*agent|workbench|t3[\\s-]?code|\\bfilo\\b|conductor|\\bcmux\\b|\\bcursor\\b|opencode|antigravity|devin|windsurf|\\bkiro\\b|\\btrae\\b|\\bzed\\b|claude\\s*code|codex)/i },
];

function runAskRecall(rawQuery) {
  const raw = String(rawQuery || '').trim();
  if (!raw || !INDEX) return null;
  const lower = raw.toLowerCase();
  const rows = INDEX.rows;
  const compareIds = [];
  if (/(?:\\bvs\\b|对比|比较|pk)/i.test(raw)) {
    const seen = new Set();
    for (const r of rows) {
      const n = r.name.toLowerCase(), id = r.id.toLowerCase();
      if (n.length >= 3 && (lower.includes(n) || lower.includes(id)) && !seen.has(r.id)) {
        seen.add(r.id); compareIds.push(r.id);
      }
    }
  }
  let catId = null;
  for (const h of ASK_CAT_HINTS) { if (h.re.test(raw)) { catId = h.id; break; } }
  if (!catId && compareIds.length) {
    const first = rows.find(r => r.id === compareIds[0]);
    if (first) catId = first.cat;
  }
  if (!catId) {
    for (const c of INDEX.categories) {
      if (lower.includes(c.id) || lower.includes(c.name.toLowerCase())) { catId = c.id; break; }
    }
  }
  let maxSizeMB = null, maxRamMB = null;
  const constraints = [];
  const flags = {};
  const sm = raw.match(/(?:体积|大小|包|disk|size|<|小于|不超过)\\s*[<≤]?\\s*(\\d+(?:\\.\\d+)?)\\s*(mb|m|gb|g)/i)
    || raw.match(/(\\d+(?:\\.\\d+)?)\\s*(mb|m|gb|g)\\s*(?:以内|以下)/i);
  if (sm && !/(内存|ram|memory)/i.test(sm[0])) {
    maxSizeMB = sm[2].toLowerCase().startsWith('g') ? Number(sm[1]) * 1024 : Number(sm[1]);
    constraints.push({ id: 'maxSizeMB', label: 'Disk ≤ ' + maxSizeMB + ' MB' });
  }
  const rm = raw.match(/(?:内存|ram|memory)\\s*(?:小于|不超过|<|≤)?\\s*(\\d+(?:\\.\\d+)?)\\s*(mb|m|gb|g)/i);
  if (rm) {
    maxRamMB = rm[2].toLowerCase().startsWith('g') ? Number(rm[1]) * 1024 : Number(rm[1]);
    constraints.push({ id: 'maxRamMB', label: 'Idle RAM ≤ ' + maxRamMB + ' MB' });
  }
  const addF = (id, label, re) => { if (re.test(raw)) { flags[id] = true; constraints.push({ id, label }); } };
  addF('nativeOnly', 'Native Swift / Rust', /(原生|native|swift|rust|不要\\s*electron|非\\s*electron|拒[绝]?electron|no\\s*electron)/i);
  addF('lightweight', 'Lightweight / Low RAM', /(最轻|轻快|轻量|不吃内存|省内存|低内存|小体积|lightweight|lightest|tiny|low\\s*ram|low\\s*memory|minimal)/i);
  addF('zeroTelemetry', '0 Telemetry SDKs', /(0\\s*遥测|零遥测|无遥测|隐私|干净|不偷跑|zero\\s*telemetry|no\\s*telemetry|clean|private)/i);
  addF('openSource', 'Open Source', /(开源|open[\\s-]?source|\\boss\\b|\\bmit\\b|\\bgpl\\b)/i);
  addF('noSubscription', 'No Subscription', /(不要订阅|非订阅|买断|一次性|免费|no\\s*sub|one-time|buyout|free)/i);
  addF('lowLockIn', 'Low Lock-in', /(未来.*收费|收费.*概率|不锁死|防锁死|不割韭菜|数据所有权|可迁移|永不跑路|low\\s*lock[\\s-]?in|no\\s*lock[\\s-]?in|future[\\s-]?proof)/i);
  addF('offline', '100% Offline / No Account', /(离线|免登录|不登录|不用账号|纯本地|offline|no\\s*account|no\\s*login|local[\\s-]?only)/i);
  addF('popular', 'Popular / High Adoption', /(热门|主流|用户多|用户量|装机量|口碑|popular|mainstream|widely\\s*used|high\\s*adoption)/i);
  addF('activeMaintenance', 'Actively Maintained', /(活跃|高频更新|发版频繁|持续维护|经常更新|不要停更|别停更|没停更|active|actively\\s*maintained|frequently\\s*updated)/i);
  if (catId === 'notes' || !catId) {
    addF('notes_plain_files', 'Plain Local Files', /(本地\\s*markdown|本地文件|纯本地|本地\\s*md|plain\\s*files|local\\s*files|local\\s*markdown)/i);
    addF('notes_full_md', 'Full Markdown', /(markdown|\\bmd\\b|语法|latex|公式|mermaid|\\bgfm\\b)/i);
    addF('notes_large_file', '100K+ Large File', /(大文件|百万行|100\\s*万|10\\s*万|不卡|卡顿|流畅|large\\s*file|huge\\s*file|100k|1m\\s*lines)/i);
    addF('notes_keyboard_vim', 'Vim & Keyboard', /(vim|键盘|快捷键|手感|keyboard|shortcut)/i);
    addF('notes_backlinks', 'Backlinks', /(双链|图谱|backlink|wiki[\\s-]?link|graph)/i);
  }
  if (catId === 'screen-capture' || !catId) {
    addF('cap_scroll', 'Scrolling Capture', /(长图|滚屏|滚动|scroll)/i);
    addF('cap_ocr', 'Offline OCR / Translate', /(ocr|提字|文字识别|翻译|translate)/i);
    addF('cap_record', 'Video / GIF', /(录屏|录像|视频|gif|mp4|record)/i);
    addF('cap_pin', 'Desktop Pin', /(贴图|置顶|pin)/i);
    addF('cap_rdo', 'RDO Compression', /(体积小|压缩|rdo|small\\s*gif|small\\s*mp4|compact)/i);
  }
  if (catId === 'ai-coding-agents' || !catId) {
    addF('ai_multi_agent', 'Multi-Agent', /(多\\s*agent|多智能体|并行|编排|orchestrat|parallel|multi[\\s-]?agent)/i);
    addF('ai_worktree', 'Git Worktrees', /(worktree|分支隔离|隔离)/i);
    addF('ai_byok', 'BYOK / Provider Freedom', /(byok|自带\\s*key|自定义模型|本地模型|ollama|不锁厂商|多模型|claude\\s*code|codex|provider)/i);
    addF('ai_diff', 'Inline Diff', /(diff|回滚|审阅|checkpoint|review)/i);
    addF('ai_mcp', 'MCP Support', /(\\bmcp\\b)/i);
    addF('ai_terminal', 'Terminal-First', /(终端|terminal|ghostty|tmux|\\bmux\\b)/i);
  }

  let pool = rows;
  if (compareIds.length >= 2) {
    const s = new Set(compareIds);
    pool = rows.filter(r => s.has(r.id) && (!catId || r.cat === catId));
    if (!pool.length) pool = rows.filter(r => s.has(r.id));
  } else if (catId) {
    pool = rows.filter(r => r.cat === catId);
  } else {
    const toks = lower.split(/\\s+/).filter(Boolean);
    const filtered = rows.filter(r => toks.some(t => (r.name + ' ' + r.catName + ' ' + (r.summary || '') + ' ' + r.priceNote).toLowerCase().includes(t)));
    if (filtered.length) pool = filtered;
  }

  const scored = pool.map(r => {
    const checks = [];
    const rub = r.rubric || {};
    const cm = r.capMap || {};
    const push = (label, status, evidence) => checks.push({ label, status, evidence });
    if (maxSizeMB != null) push('Disk ≤ ' + maxSizeMB + ' MB', r.mb <= maxSizeMB ? 'pass' : 'fail', fmtMB(r.mb));
    if (maxRamMB != null) push('RAM ≤ ' + maxRamMB + ' MB', r.ram == null ? 'partial' : r.ram <= maxRamMB ? 'pass' : 'fail', r.ram != null ? fmtMB(r.ram) : 'unmeasured');
    if (flags.nativeOnly) {
      const ok = r.stack === 'native-swift-objc' || r.stack === 'native-rust';
      push('Native', ok ? 'pass' : (r.stack === 'tauri' || r.stack === 'qt') ? 'partial' : 'fail', (STACK_INFO[r.stack] || [r.stack])[0] + ' · ' + fmtMB(r.mb));
    }
    if (flags.lightweight) {
      const ok = r.mb <= 60 && (r.ram == null || r.ram <= 90);
      const part = r.mb <= 200 && (r.ram == null || r.ram <= 200);
      push('Lightweight', ok ? 'pass' : part ? 'partial' : 'fail', fmtMB(r.mb) + (r.ram != null ? ' · ' + fmtMB(r.ram) + ' RAM' : ''));
    }
    if (flags.zeroTelemetry) push('0 Telemetry', r.tel.length === 0 ? 'pass' : 'fail', r.tel.length === 0 ? '0 static SDKs' : r.tel.length + ' SDKs');
    if (flags.openSource) push('Open Source', r.oss ? 'pass' : 'fail', r.oss ? r.priceNote : 'Closed');
    if (flags.noSubscription) {
      const ok = r.pricing === 'free-oss' || r.pricing === 'free-closed' || r.pricing === 'one-time-buyout' || r.pricing === 'built-in';
      push('No Subscription', ok ? 'pass' : r.pricing === 'freemium' ? 'partial' : 'fail', r.priceNote);
    }
    if (flags.lowLockIn) {
      const lv = r.lockIn || (r.oss ? 'low' : 'medium');
      push('Lock-in Risk', lv === 'low' ? 'pass' : lv === 'medium' ? 'partial' : 'fail', lv.toUpperCase() + (r.lockFactors ? ' · ' + r.lockFactors.slice(0, 2).join(', ') : ''));
    }
    if (flags.offline) {
      const noAcct = !(r.lockFactors || []).includes('Account required');
      push('Offline / No Account', noAcct ? 'pass' : 'fail', noAcct ? 'No account required' : 'Account required');
    }
    if (flags.popular) {
      const ok = (r.i365 != null && r.i365 >= 10000) || (r.stars != null && r.stars >= 5000);
      const part = (r.i365 != null && r.i365 >= 1500) || (r.stars != null && r.stars >= 1000);
      const ev = [r.i365 != null ? fmtCompact(r.i365) + ' brew/yr' : '', r.stars != null ? '★' + fmtCompact(r.stars) : ''].filter(Boolean).join(' · ') || 'unmeasured';
      push('Popular', (r.i365 == null && r.stars == null) ? 'partial' : ok ? 'pass' : part ? 'partial' : 'fail', ev);
    }
    if (flags.activeMaintenance) {
      const st = r.st;
      const ok = !r.dep && (st === 'active' || (r.r1y != null && r.r1y >= 4));
      const part = !r.dep && (st === 'regular' || (r.r1y != null && r.r1y >= 1));
      push('Actively Maintained', r.dep ? 'fail' : r.r1y == null ? 'partial' : ok ? 'pass' : part ? 'partial' : 'fail', r.dep ? 'Deprecated/Disabled' : r.r1y != null ? r.r1y + '/yr' + (r.lastRel ? ' · ' + r.lastRel : '') : 'unmeasured');
    }
    if (flags.notes_plain_files) push('Plain Local Files', cm['local-files'] ? 'pass' : 'fail', cm['local-files'] ? 'Plain .md files' : 'Non-plain DB/Cloud');
    if (flags.notes_full_md) { const v = rub['markdown-fidelity']; push('Markdown', v === 'full-gfm-math' ? 'pass' : v === 'standard-md' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.notes_large_file) { const v = rub['large-file-scale']; push('100K+ Large File', v === 'native-100k-plus' ? 'pass' : v === 'virtualized-10k' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.notes_keyboard_vim) { const v = rub['keyboard-ergonomics']; push('Vim & Keyboard', v === 'vim-full-keyboard' ? 'pass' : v === 'rich-shortcuts' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.notes_backlinks) push('Backlinks', cm['backlinks'] ? 'pass' : 'fail', cm['backlinks'] ? 'Supported' : 'No backlinks');
    if (flags.cap_scroll) push('Scrolling Capture', cm['scrolling-capture'] ? 'pass' : 'fail', cm['scrolling-capture'] ? 'Supported' : 'No');
    if (flags.cap_ocr) push('Offline OCR', cm['offline-ocr'] ? 'pass' : 'fail', rub['annotation-depth'] === 'full-ocr-translate' ? 'OCR + Translate' : cm['offline-ocr'] ? 'Offline OCR' : 'No');
    if (flags.cap_record) push('Video / GIF', cm['screen-recording'] ? 'pass' : 'fail', cm['screen-recording'] ? 'MP4 / GIF' : 'Screenshot only');
    if (flags.cap_pin) push('Desktop Pin', cm['desktop-pin'] ? 'pass' : 'fail', cm['desktop-pin'] ? 'Supported' : 'No');
    if (flags.cap_rdo) { const v = rub['compression-rdo']; push('RDO Compression', v === 'rdo-optimal' ? 'pass' : v === 'standard-codec' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.ai_multi_agent) { const v = rub['workbench-type']; push('Multi-Agent', (v === 'multi-agent-orchestrator' || v === 'terminal-agent-mux') ? 'pass' : v === 'agentic-ide' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.ai_worktree) { const v = rub['worktree-isolation']; push('Git Worktrees', v === 'native-worktree' ? 'pass' : v === 'branch-manual' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.ai_byok) { const v = rub['provider-freedom']; push('BYOK / Freedom', v === 'multi-agent-byok' ? 'pass' : (v === 'byok-models' || cm['byok']) ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.ai_diff) { const v = rub['diff-review']; push('Diff & Revert', v === 'inline-hunk-revert' ? 'pass' : v === 'side-by-side-diff' ? 'partial' : 'fail', fmtRubric(v)); }
    if (flags.ai_mcp) push('MCP Tools', cm['mcp_support'] ? 'pass' : 'fail', cm['mcp_support'] ? 'Supported' : 'No');
    if (flags.ai_terminal) { const v = rub['workbench-type']; push('Terminal-First', v === 'terminal-agent-mux' ? 'pass' : 'partial', fmtRubric(v)); }

    let cScore = 0;
    for (const c of checks) cScore += c.status === 'pass' ? 100 : c.status === 'partial' ? 45 : -55;
    const norm = checks.length ? cScore / checks.length : 50;
    const score = norm + (r.pareto ? 12 : 0) + (r.caps / Math.max(1, r.capsTotal)) * 14
      + Math.max(0, 12 - Math.log10(Math.max(1, r.mb)) * 3.5)
      + (r.ram != null ? Math.max(0, 8 - Math.log10(Math.max(10, r.ram)) * 2.5) : 0)
      + (r.lockIn === 'low' ? 6 : r.lockIn === 'medium' ? 2 : r.lockIn === 'high' ? -4 : 0)
      - (r.dep ? 12 : r.st === 'dormant' ? 5 : 0)
      - r.tel.length * 8;
    return { row: r, score, checks };
  });
  scored.sort((a, b) => b.score - a.score || a.row.bytes - b.row.bytes);
  const top = scored.slice(0, 6);
  const promptLines = [
    'Answer strictly from these verified macOS .app X-Ray, Tart VM RAM, and expert rubric facts (zero web noise):',
    'User request: ' + raw,
    'Parsed constraints: ' + (constraints.map(c => c.label).join(' | ') || 'Best overall'),
    '',
    ...top.map(m => {
      const r = m.row;
      return '- ' + r.name + ' [' + r.cat + '] | ' + r.stack + ' | ' + fmtMB(r.mb)
        + ' | ' + (r.ram != null ? fmtMB(r.ram) + ' VM RAM' : 'RAM unmeasured')
        + ' | ' + (r.tel.length ? r.tel.length + ' SDKs (' + r.tel.join(',') + ')' : '0 SDKs')
        + ' | ' + r.priceNote + (r.lockIn ? ' | lock-in:' + r.lockIn : '')
        + (r.summary ? ' | ' + r.summary : '')
        + (m.checks.length ? ' | Checks: ' + m.checks.map(c => c.status.toUpperCase() + ':' + c.label + '=' + c.evidence).join('; ') : '');
    }),
  ];
  return { raw, catId, compareIds, constraints, matches: top, groundedPrompt: promptLines.join('\\n') };
}

function renderAskPanel() {
  const panel = document.getElementById('askPanel');
  const clearBtn = document.getElementById('askClear');
  const res = state.askResult;
  clearBtn.hidden = !res;
  if (!res) { panel.hidden = true; panel.innerHTML = ''; return; }
  panel.hidden = false;
  const chipsHtml = (res.catId ? '<span class="ask-chip">' + esc(t('askCatPrefix', 'Category: ')) + esc(tCatName(INDEX.categories.find(c => c.id === res.catId) || { id: res.catId, name: res.catId })) + '</span>' : '')
    + res.constraints.map(c => '<span class="ask-chip">' + esc(c.label) + '</span>').join('');
  const cardsHtml = res.matches.slice(0, 3).map((m, idx) => {
    const r = m.row;
    const [, stTone] = STACK_INFO[r.stack] || ['—', 'muted'];
    const stLabel = tStackLabel(r.stack);
    const lockTone = r.lockIn === 'low' ? 'good' : r.lockIn === 'medium' ? 'sky' : 'warn';
    const cmd = r.brew ? 'brew install --cask ' + r.brew : '';
    const cks = m.checks.slice(0, 5).map(c =>
      '<div class="ask-ck ' + c.status + '"><b>' + (c.status === 'pass' ? '✓' : c.status === 'partial' ? '~' : '✗') + '</b><span>' + esc(c.label) + ': <span class="muted">' + esc(c.evidence) + '</span></span></div>'
    ).join('');
    const sumTxt = tSummary(r.cat, r.id, r.summary, r.summaryZh);
    return '<div class="ask-card">'
      + '<div class="ask-card-top"><span class="ask-rank mono">#' + (idx + 1) + '</span>'
      + appIconHtml(r.icon, r.name, r.id, r.pareto, r.dominatedBy)
      + '<span class="ask-card-name">' + esc(r.name) + '</span></div>'
      + '<div class="ask-card-stats">'
      + '<span class="pill pill-' + stTone + '">' + (STACK_SVGS[r.stack] || '') + esc(stLabel) + '</span>'
      + '<span class="mono">' + fmtMB(r.mb) + '</span>'
      + (r.ram != null ? '<span class="mono muted">' + fmtMB(r.ram) + ' RAM</span>' : '')
      + (r.lockIn ? '<span class="pill pill-' + lockTone + '">' + esc(t('thLockIn', 'lock-in')) + ': ' + esc(tLockLevel(r.lockIn)) + '</span>' : '')
      + '</div>'
      + (sumTxt ? '<p class="ask-card-sum">' + esc(sumTxt) + '</p>' : '')
      + (cks ? '<div class="ask-checks">' + cks + '</div>' : '')
      + '<div class="ask-card-foot">'
      + '<button class="act-btn" data-jump="' + esc(r.cat + ':' + r.id) + '" data-jcat="' + esc(r.cat) + '">' + esc(t('inspectXray', 'Inspect X-Ray ↓')) + '</button>'
      + '<div class="act-cell">'
      + (cmd ? '<button class="act-btn" data-copy="' + esc(cmd) + '">brew</button>' : '')
      + '<a class="act-link" href="' + esc(r.web) + '" target="_blank" rel="noreferrer">↗</a>'
      + '</div></div></div>';
  }).join('');

  const savedBase = localStorage.getItem('assay-llm-base') || 'https://api.openai.com/v1';
  const savedModel = localStorage.getItem('assay-llm-model') || 'gpt-4o-mini';
  const savedKey = localStorage.getItem('assay-llm-key') || '';
  const llmHtml = state.llmOpen
    ? '<div class="llm-bar"><div class="llm-inputs">'
      + '<input class="llm-in" id="llmBase" placeholder="OpenAI-compatible Base URL" value="' + esc(savedBase) + '"/>'
      + '<input class="llm-in" id="llmKey" type="password" placeholder="API Key (browser localStorage only)" value="' + esc(savedKey) + '"/>'
      + '<input class="llm-in" id="llmModel" placeholder="Model" value="' + esc(savedModel) + '"/>'
      + '<button class="ask-go" type="button" id="llmRunBtn">' + esc(t('byokRun', 'Synthesize')) + '</button>'
      + '</div>'
      + (state.llmAnswer ? '<p class="llm-out">' + esc(state.llmAnswer) + '</p>' : '<span class="muted" style="font-size:11.5px">' + esc(t('byokHint', 'Feeds ONLY verified assay truth above to your own LLM endpoint. Zero proxy, zero key storage on server.')) + '</span>')
      + '</div>'
    : '';

  panel.innerHTML = '<div class="ask-meta"><div class="ask-chips">' + (chipsHtml || '<span class="ask-chip">' + esc(t('askBestPicks', 'Best verified picks')) + '</span>') + '</div>'
    + '<div class="ask-tools">'
    + '<button class="act-btn" type="button" id="copyPromptBtn">' + esc(t('copyPrompt', 'Copy Pure Context for AI')) + '</button>'
    + '<button class="act-btn" type="button" id="toggleLlmBtn">' + esc(state.llmOpen ? t('byokHide', 'Hide BYOK LLM') : t('byokShow', 'BYOK LLM ▾')) + '</button>'
    + '</div></div>'
    + (cardsHtml ? '<div class="ask-cards">' + cardsHtml + '</div>' : '<div class="empty">' + esc(t('askNoMatch', 'No matching apps found.')) + '</div>')
    + llmHtml;

  panel.querySelector('#copyPromptBtn')?.addEventListener('click', (e) => {
    navigator.clipboard?.writeText(res.groundedPrompt);
    const b = e.currentTarget;
    b.textContent = t('copiedPrompt', 'Copied pure truth ✓');
    setTimeout(() => { b.textContent = t('copyPrompt', 'Copy Pure Context for AI'); }, 1400);
  });
  panel.querySelector('#toggleLlmBtn')?.addEventListener('click', () => {
    state.llmOpen = !state.llmOpen;
    renderAskPanel();
  });
  panel.querySelector('#llmRunBtn')?.addEventListener('click', async () => {
    const base = (panel.querySelector('#llmBase').value || '').replace(/\\/+$/, '');
    const key = panel.querySelector('#llmKey').value || '';
    const model = panel.querySelector('#llmModel').value || 'gpt-4o-mini';
    localStorage.setItem('assay-llm-base', base);
    localStorage.setItem('assay-llm-model', model);
    if (key) localStorage.setItem('assay-llm-key', key);
    if (!base || !key) { state.llmAnswer = 'Enter your OpenAI-compatible Base URL and API key first.'; renderAskPanel(); return; }
    state.llmAnswer = 'Synthesizing from pure verified data...';
    renderAskPanel();
    try {
      const resp = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model, temperature: 0.1, messages: [{ role: 'user', content: res.groundedPrompt }] }),
      });
      const data = await resp.json();
      state.llmAnswer = data?.choices?.[0]?.message?.content || ('API error: ' + JSON.stringify(data).slice(0, 200));
    } catch (err) {
      state.llmAnswer = 'Request failed: ' + (err && err.message ? err.message : String(err));
    }
    renderAskPanel();
  });
  panel.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.copy || '');
      const prev = btn.textContent; btn.textContent = 'copied';
      setTimeout(() => { btn.textContent = prev; }, 1000);
    });
  });
  panel.querySelectorAll('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetKey = btn.dataset.jump;
      const targetCat = btn.dataset.jcat;
      if (targetCat && state.cat !== targetCat) { state.cat = targetCat; state.q = ''; state.reqCaps = new Set(); document.getElementById('q').value = ''; }
      renderAll();
      const row = document.querySelector('.data-row[data-key="' + CSS.escape(targetKey) + '"]');
      if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.click(); }
    });
  });
}

function matchesQuery(r, term) {
  if (!term) return true;
  const st = (STACK_INFO[r.stack] || [''])[0];
  const zhCat = (ZH && ZH.cats[r.cat] && ZH.cats[r.cat][0]) || '';
  const zhSt = (ZH && ZH.stacks[r.stack]) || '';
  const blob = (r.name + ' ' + r.dev + ' ' + r.catName + ' ' + zhCat + ' ' + st + ' ' + zhSt + ' ' + r.tel.join(' ') + ' ' + r.priceNote + ' ' + (r.brew || '')).toLowerCase();
  return term.split(/\\s+/).every(tok => blob.includes(tok));
}

function sortRows(rows, catObj) {
  const out = rows.slice();
  const dimsById = new Map(((catObj && catObj.dims) || []).map(d => [d.id, d]));
  const dimScore = (r, dimId) => {
    const val = r.rubric && r.rubric[dimId];
    const def = dimsById.get(dimId);
    const opt = def && def.options ? def.options.find(o => o.value === val) : null;
    return opt ? opt.score : -1;
  };
  out.sort((a, b) => {
    if (state.sort === 'default') {
      if (a.pareto !== b.pareto) return a.pareto ? -1 : 1;
      return a.bytes - b.bytes;
    }
    let d = 0;
    if (state.sort === 'name') d = a.name.localeCompare(b.name);
    else if (state.sort === 'size') d = a.bytes - b.bytes;
    else if (state.sort === 'tel') d = a.tel.length - b.tel.length || a.bytes - b.bytes;
    else if (state.sort === 'ram') {
      if (a.ram == null && b.ram == null) return a.bytes - b.bytes;
      if (a.ram == null) return 1;
      if (b.ram == null) return -1;
      d = a.ram - b.ram;
    } else if (state.sort === 'cold' || state.sort === 'wk' || state.sort === 'cpu') {
      const av = a[state.sort], bv = b[state.sort];
      if (av == null && bv == null) return a.bytes - b.bytes;
      if (av == null) return 1;
      if (bv == null) return -1;
      d = av - bv;
    } else if (state.sort.startsWith('bm:')) {
      const mid = state.sort.slice(3);
      const av = a.bm && a.bm[mid], bv = b.bm && b.bm[mid];
      if (av == null && bv == null) return a.bytes - b.bytes;
      if (av == null) return 1;
      if (bv == null) return -1;
      d = av - bv;
    }
    else if (state.sort === 'pop') d = popScore(a) - popScore(b) || b.bytes - a.bytes;
    else if (state.sort === 'rel') d = (a.r1y ?? -1) - (b.r1y ?? -1) || popScore(a) - popScore(b);
    else if (state.sort === 'born') d = (a.born ?? 9999) - (b.born ?? 9999) || popScore(b) - popScore(a);
    else if (state.sort === 'maker') d = String(a.maker || 'z').localeCompare(String(b.maker || 'z')) || popScore(b) - popScore(a);
    else if (state.sort === 'oss') d = (a.oss ? 0 : 1) - (b.oss ? 0 : 1) || popScore(b) - popScore(a);
    else if (state.sort === 'caps') d = a.caps - b.caps || b.bytes - a.bytes;
    else if (state.sort === 'lockin') d = lockRank(a.lockIn) - lockRank(b.lockIn) || a.bytes - b.bytes;
    else if (state.sort.startsWith('dim:')) {
      const dimId = state.sort.slice(4);
      d = dimScore(a, dimId) - dimScore(b, dimId) || b.bytes - a.bytes;
    }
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
    const zhName = (ZH && ZH.cats[c.id] && ZH.cats[c.id][0]) || '';
    const zhDom = (ZH && ZH.domains[c.domain]) || '';
    if (cq && !c.name.toLowerCase().includes(cq) && !c.domain.toLowerCase().includes(cq) && !zhName.toLowerCase().includes(cq) && !zhDom.toLowerCase().includes(cq)) continue;
    if (!byDom.has(c.domain)) byDom.set(c.domain, []);
    byDom.get(c.domain).push(c);
  }
  let html = '';
  for (const [dom, cats] of byDom) {
    html += '<div class="dom-group"><div class="dom-title">' + (DOMAIN_SVGS[dom] || '') + '<span>' + esc(tDom(dom)) + '</span></div>';
    for (const c of cats) {
      const cnt = (term || state.flt !== 'all') ? (matchCounts.get(c.id) || 0) : c.measured;
      html += '<button class="cat-btn ' + (c.id === state.cat && !term ? 'on' : '') + '" data-cat="' + esc(c.id) + '">'
        + '<span class="cn">' + esc(tCatName(c)) + (c.deep && INDEX.categories.some(x => !x.deep) ? '<span class="deep-dot">' + esc(t('deepBadge', 'DEEP')) + '</span>' : '') + '</span>'
        + '<span class="cc">' + cnt + '</span></button>';
    }
    html += '</div>';
  }
  host.innerHTML = html || '<div class="empty">' + esc(t('emptyCats', 'No matching categories')) + '</div>';
  host.querySelectorAll('.cat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.cat = btn.dataset.cat;
      state.q = '';
      state.openKey = null;
      state.reqCaps = new Set();
      if (state.sort.startsWith('dim:') || state.sort.startsWith('bm:') || state.sort === 'lockin' || state.sort === 'cold' || state.sort === 'wk' || state.sort === 'cpu') state.sort = 'default';
      document.getElementById('q').value = '';
      railEl.classList.remove('open');
      syncHash();
      renderAll();
    });
  });
}

function renderPareto(rows) {
  const host = document.getElementById('paretoHost');
  if (!rows.length) { host.innerHTML = '<div class="empty">' + esc(t('paretoEmpty', 'No apps match current filters.')) + '</div>'; return; }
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
    return '<line x1="' + x + '" y1="' + padT + '" x2="' + x + '" y2="' + (padT + plotH) + '" stroke="var(--sep)" stroke-dasharray="3 3" stroke-width="1"/>'
      + '<text x="' + x + '" y="' + (H - 10) + '" text-anchor="middle" fill="var(--comment)" font-size="11">' + (v >= 1000 ? (v/1000)+' GB' : v+' MB') + '</text>';
  }).join('');
  const gridY = [0, 0.5, 1].map(v => {
    const y = toY(v).toFixed(1);
    return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--sep)" stroke-dasharray="3 3" stroke-width="1"/>'
      + '<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) + '" text-anchor="end" fill="var(--comment)" font-size="11">' + Math.round(v*100) + '%</text>';
  }).join('');
  const frontier = rows.filter(r => r.pareto).sort((a, b) => a.mb - b.mb);
  const line = frontier.length >= 2
    ? '<polyline fill="none" stroke="var(--bar-good)" stroke-width="2" stroke-opacity="0.65" points="'
      + frontier.map(r => toX(r.mb).toFixed(1) + ',' + toY(r.caps / Math.max(1, r.capsTotal)).toFixed(1)).join(' ') + '"/>'
    : '';
  const ordered = rows.slice(0, 40).slice().sort((a, b) => (b.pareto ? 1 : 0) - (a.pareto ? 1 : 0) || a.mb - b.mb);
  const placed = ordered.map(r => {
    const cx = toX(r.mb), cy = toY(r.caps / Math.max(1, r.capsTotal));
    return [cx - 7, cx + 7, cy - 7, cy + 7];
  });
  const fits = (x0, x1, y0, y1) => {
    if (x0 < padL || x1 > W - 6 || y0 < padT - 4 || y1 > padT + plotH + 6) return false;
    for (const b of placed) {
      if (x0 < b[1] && x1 > b[0] && y0 < b[3] && y1 > b[2]) return false;
    }
    return true;
  };
  const pts = ordered.map(r => {
    const cx = toX(r.mb), cy = toY(r.caps / Math.max(1, r.capsTotal));
    const fill = r.pareto ? 'var(--bar-good)' : r.tel.length ? 'var(--bar-danger)' : 'var(--bar-sky)';
    const lbl = r.name + ' · ' + fmtMB(r.mb);
    const lw = lbl.length * 6.5 + 8;
    const cands = [
      { ax: 'start', tx: cx + 10, ty: cy + 4, x0: cx + 8, x1: cx + 10 + lw, y0: cy - 8, y1: cy + 7 },
      { ax: 'end', tx: cx - 10, ty: cy + 4, x0: cx - 10 - lw, x1: cx - 8, y0: cy - 8, y1: cy + 7 },
      { ax: 'start', tx: cx + 10, ty: cy - 10, x0: cx + 8, x1: cx + 10 + lw, y0: cy - 22, y1: cy - 7 },
      { ax: 'start', tx: cx + 10, ty: cy + 18, x0: cx + 8, x1: cx + 10 + lw, y0: cy + 6, y1: cy + 21 },
      { ax: 'end', tx: cx - 10, ty: cy - 10, x0: cx - 10 - lw, x1: cx - 8, y0: cy - 22, y1: cy - 7 },
      { ax: 'end', tx: cx - 10, ty: cy + 18, x0: cx - 10 - lw, x1: cx - 8, y0: cy + 6, y1: cy + 21 },
    ];
    let pick = null;
    for (const c of cands) {
      if (fits(c.x0, c.x1, c.y0, c.y1)) { pick = c; placed.push([c.x0, c.x1, c.y0, c.y1]); break; }
    }
    const labelSvg = pick
      ? '<text x="' + pick.tx.toFixed(1) + '" y="' + pick.ty.toFixed(1) + '" text-anchor="' + pick.ax + '" fill="' + (r.pareto ? 'var(--fg)' : 'var(--comment)') + '" font-size="11" font-weight="' + (r.pareto ? '550' : '400') + '">' + esc(lbl) + '</text>'
      : '';
    return '<g><title>' + esc(r.name + ' · ' + fmtMB(r.mb) + ' · ' + r.caps + '/' + r.capsTotal + ' caps') + '</title>'
      + '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (r.pareto ? 5.5 : 4) + '" fill="' + fill + '" fill-opacity="0.92"/>'
      + labelSvg + '</g>';
  }).join('');
  const legendSvg = '<g transform="translate(' + (W - padR - 256) + ',10)" font-size="11" fill="var(--comment)">'
    + '<circle cx="0" cy="0" r="3.5" fill="var(--bar-good)"/><text x="8" y="3.5">' + esc(t('fltHintPareto', 'Pareto')) + '</text>'
    + '<circle cx="92" cy="0" r="3.5" fill="var(--bar-sky)"/><text x="100" y="3.5">' + esc(t('zeroSdk', '0 SDKs')) + '</text>'
    + '<circle cx="174" cy="0" r="3.5" fill="var(--bar-danger)"/><text x="182" y="3.5">' + esc(t('thTel', 'Telemetry')) + '</text>'
    + '</g>';
  host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="pareto-svg" role="img" aria-label="Pareto Frontier">'
    + gridX + gridY + line + pts + legendSvg
    + '<text x="' + padL + '" y="14" fill="var(--comment)" font-size="11.5">' + esc(t('paretoAxis', 'Capabilities ↑ vs Disk Weight → (top-left dominates)')) + '</text></svg>';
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
  if (!entry) return '<div class="xray muted">' + esc(t('noXray', 'No X-Ray report found.')) + '</div>';
  const r = entry.report, b = r.bundle, rt = r.runtime, a = entry.app, p = entry.pareto;
  const caps = detail.category.capabilities.map(c =>
    '<span class="cap-chip ' + (a.capabilities[c.id] ? 'on' : 'off') + '">' + (a.capabilities[c.id] ? '✓ ' : '· ') + esc(tCapLabel(c)) + '</span>'
  ).join('');
  const ramStr = rt.idleFootprintBytes || rt.idleRssBytes
    ? fmtMB((rt.idleFootprintBytes || rt.idleRssBytes) / 1048576) + ' (' + (rt.idleFootprintBytes ? 'phys_footprint' : 'rss') + ', ' + (rt.sampleDurationSec || 0) + (isZh() ? t('xIdleSec', '秒静默') : 's idle') + ')'
    : rt.measuredInVm
      ? t('xSipLauncher', 'System / SIP launcher (no standalone footprint)')
      : t('xStaticOnly', 'Static X-Ray only (VM queue)');
  const netStr = rt.outboundDomains == null
    ? t('xStaticOnly', 'Static X-Ray only')
    : rt.outboundDomains.length === 0
      ? t('xZeroOutbound', '0 outbound connections')
      : rt.outboundDomains.length + (isZh() ? ' ' + t('xOutboundCount', '个域名') : '') + ' (' + rt.outboundDomains.slice(0, 6).join(', ') + (rt.outboundDomains.length > 6 ? '…' : '') + ')';
  const daemons = [].concat(b.loginItems || [], b.privilegedHelpers || []);
  const headIco = iconKey
    ? '<img class="app-ico" src="./icons/' + encodeURIComponent(iconKey) + '.webp" width="36" height="36" decoding="async" alt="" onerror="this.outerHTML=this.dataset.fb" data-fb="' + esc(monogramHtml(a.name, a.id)) + '"/>'
    : monogramHtml(a.name, a.id);
  const [, stTone] = STACK_INFO[b.runtimeStack] || ['—', 'muted'];
  const stLabel = tStackLabel(b.runtimeStack);
  const exp = a.expert;
  const lk = entry.lockIn;
  const sig = entry.signals;
  let sigCells = '';
  if (sig) {
    const userParts = [];
    if (sig.brewInstalls365d != null) {
      userParts.push('Brew ' + sig.brewInstalls365d.toLocaleString() + '/yr' + (sig.brewRank365d ? ' (#' + sig.brewRank365d + ')' : '') + (sig.brewInstalls30d != null ? ' · ' + sig.brewInstalls30d.toLocaleString() + '/30d' : ''));
    }
    if (sig.githubStars != null) {
      const ghLink = sig.githubRepo ? '<a class="ext-link" href="https://github.com/' + esc(sig.githubRepo) + '" target="_blank" rel="noreferrer">★ ' + sig.githubStars.toLocaleString() + '</a>' : ('★ ' + sig.githubStars.toLocaleString());
      userParts.push(ghLink + (sig.githubForks != null ? ' · ' + sig.githubForks.toLocaleString() + ' forks' : ''));
    }
    const relUnit = isZh() ? t('relPerYr', '次/年') : '/yr';
    const relStr = sig.releases1y != null
      ? sig.releases1y + relUnit + (sig.cadenceDays ? ' (' + t('relEveryDays', 'every {n}d', { n: sig.cadenceDays }) + ')' : '') + (sig.lastReleaseAt ? ' · ' + sig.lastReleaseAt : (sig.releases1y === 0 ? ' · ' + t('relOver2y', '>2y ago') : '')) + (sig.releaseSource ? ' · ' + sig.releaseSource : '')
      : '—';
    const [mLbl, , mTone] = statusMeta(sig.status);
    const mHtml = sig.status
      ? '<span class="pill pill-' + mTone + '">' + esc(mLbl) + '</span>' + (sig.autoUpdates ? ' <span class="muted">· ' + esc(t('xAutoUpdates', 'Auto-updates')) + '</span>' : '')
      : (sig.autoUpdates ? esc(t('xAutoUpdates', 'Auto-updates')) : '—');
    const bornStr = sig.bornYear != null
      ? (sig.bornSource === 'brew-cask' ? '≤' : '') + sig.bornYear + (sig.bornSource ? ' (' + bornSrcLabel(sig.bornSource) + ')' : '')
      : '—';
    const makerStr = sig.makerType
      ? (sig.makerType === 'indie' ? t('mkIndie', 'Indie') : t('mkTeam', 'Team')) + (sig.makerEntity ? ' · ' + sig.makerEntity : '')
      : (sig.makerEntity || '—');
    const srcStr = a.openSource
      ? t('srcOss', 'Open Source') + (sig.licenseSpdx ? ' · ' + sig.licenseSpdx : '')
      : t('srcClosed', 'Closed Source');
    sigCells = '<div><span class="xk">' + esc(t('xUsers', 'Users (Homebrew / GitHub)')) + '</span><span class="xv mono">' + (userParts.length ? userParts.join(' · ') : '—') + '</span></div>'
      + '<div><span class="xk">' + esc(t('xReleases', 'Release Cadence')) + '</span><span class="xv mono">' + esc(relStr) + '</span></div>'
      + '<div><span class="xk">' + esc(t('xMaint', 'Maintenance Status')) + '</span><span class="xv">' + mHtml + '</span></div>'
      + '<div><span class="xk">' + esc(t('xBorn', 'Born Year')) + '</span><span class="xv mono">' + esc(bornStr) + '</span></div>'
      + '<div><span class="xk">' + esc(t('xMaker', 'Maker (Team / Indie)')) + '</span><span class="xv">' + esc(makerStr) + '</span></div>'
      + '<div><span class="xk">' + esc(t('xSource', 'Source & License')) + '</span><span class="xv">' + esc(srcStr) + '</span></div>';
  }
  let expertHtml = '';
  if (exp) {
    const lkTone = lk && lk.level === 'low' ? 'good' : lk && lk.level === 'medium' ? 'sky' : 'warn';
    const dimLookup = new Map((detail.category.expertDimensions || []).map(d => [d.id, d]));
    const rubCells = Object.entries(exp.rubric || {}).map(([k, v]) => {
      const def = dimLookup.get(k);
      const opt = def && def.options ? def.options.find(o => o.value === v) : null;
      const lbl = def ? tDimLabel(def) : k;
      const valTxt = fmtRubric(v, opt);
      return '<div><span class="xk">' + esc(lbl) + '</span><span class="xv">' + esc(valTxt) + '</span></div>';
    }).join('');
    expertHtml = '<div class="expert-box">'
      + '<p class="expert-summary">' + esc(tSummary(detail.category.id, a.id, exp.summary, exp.summaryZh)) + '</p>'
      + (lk ? '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="pill pill-' + lkTone + '">' + esc(t('lockInTitle', 'Lock-in / Paywall Risk: ')) + esc(tLockLevel(lk.level)) + '</span><span class="muted" style="font-size:12px">' + esc(lk.factors.map(tLockFactor).join(' · ')) + '</span></div>' : '')
      + (rubCells ? '<div class="expert-rubric">' + rubCells + '</div>' : '')
      + '</div>';
  }
  let benchHtml = '';
  const cmObj = r.categoryMetrics || {};
  const catMets = (detail.category.metrics || []).filter(m => cmObj[m.id] != null);
  const blkEntries = Object.entries(r.benchmarkBlocked || {}).map(([k, g]) => [k, gateMeta(g)]).filter(([, gm]) => gm && gm[2] !== 'na');
  if (catMets.length || blkEntries.length) {
    const seenReasons = new Set();
    const blkChips = [];
    for (const [, gm] of blkEntries) {
      const sig = gm[0] + '|' + gm[1];
      if (seenReasons.has(sig)) continue;
      seenReasons.add(sig);
      blkChips.push('<span><span class="cell-blk blk-' + gm[2] + '">' + esc(gm[0]) + '</span> ' + esc(gm[1]) + '</span>');
    }
    benchHtml = '<div class="bench-box"><div class="bench-title">' + esc(t('xBenchTitle', 'Empirical Benchmarks (Tart macOS VM)')) + '</div>'
      + (catMets.length
        ? '<div class="bench-grid">' + catMets.map(m => '<div title="' + esc(tMetDesc(m)) + '"><span class="xk">' + esc(tMetLabel(m)) + '</span><span class="bench-val mono">' + esc(fmtMetricVal(cmObj[m.id], m)) + '</span></div>').join('') + '</div>'
        : '')
      + (blkChips.length ? '<div class="bench-blk-row"' + (catMets.length ? '' : ' style="margin-top:0;padding-top:0;border-top:none"') + '>' + blkChips.join('') + '</div>' : '')
      + '</div>';
  }
  const cpuWakeStr = (rt.idleCpuPercent != null || rt.idleWakeupsPerSec != null)
    ? (rt.idleCpuPercent != null ? fmtCpu(rt.idleCpuPercent) + ' CPU' : '') + (rt.idleCpuPercent != null && rt.idleWakeupsPerSec != null ? ' · ' : '') + (rt.idleWakeupsPerSec != null ? fmtWake(rt.idleWakeupsPerSec) + ' wakeups' : '')
    : '—';
  return '<div class="xray">'
    + '<div class="xray-head">'
    + headIco
    + '<div><div class="xray-head-title">' + esc(a.name)
    + (b.shortVersion ? '<span class="ver mono">v' + esc(b.shortVersion) + '</span>' : '')
    + '<span class="pill pill-' + stTone + '">' + (STACK_SVGS[b.runtimeStack] || '') + esc(stLabel) + '</span>'
    + (p && p.isParetoOptimal ? '<span class="pill pill-good">' + esc(t('paretoPick', '● Pareto pick')) + '</span>' : '')
    + '</div><div class="xray-head-sub">' + esc(a.developer) + ' · ' + esc(tPrice(a.priceNote)) + '</div></div>'
    + '</div>'
    + benchHtml
    + expertHtml
    + '<div class="xray-grid">'
    + sigCells
    + '<div><span class="xk">' + esc(t('xBundleId', 'Bundle ID')) + '</span><span class="xv mono">' + esc(b.bundleId || '—') + '</span></div>'
    + '<div><span class="xk">' + esc(t('xFilesArch', 'Files / Arch / Min macOS')) + '</span><span class="xv mono">' + b.fileCount.toLocaleString() + ' ' + esc(t('xFilesUnit', 'files')) + ' · ' + esc(b.arch) + ' · macOS ' + esc(b.minMacOS || '—') + '</span></div>'
    + '<div><span class="xk">' + esc(t('xSigning', 'Signing & Sandbox')) + '</span><span class="xv">' + esc(b.codeSigned ? t('xSigned', 'Signed') : t('xUnsigned', 'Unsigned')) + ' · ' + esc(t('xHardened', 'hardened')) + '=' + b.hardenedRuntime + ' · ' + esc(t('xSandbox', 'sandbox')) + '=' + b.sandboxed + '</span></div>'
    + '<div><span class="xk">' + esc(t('xIdleRam', 'Idle RAM (VM)')) + '</span><span class="xv mono">' + esc(ramStr) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xColdStart', 'Cold Start (VM)')) + '</span><span class="xv mono">' + esc(fmtCold(rt.coldStartMs)) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xIdleCpuWake', 'Idle CPU / Wakeups (VM)')) + '</span><span class="xv mono">' + esc(cpuWakeStr) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xOutbound', 'Outbound Network (VM)')) + '</span><span class="xv mono">' + esc(netStr) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xTelemetry', 'Telemetry SDKs')) + '</span><span class="xv mono">' + (b.staticTelemetrySdks.length ? esc(b.staticTelemetrySdks.join(', ')) : esc(t('xZeroDetected', '0 detected'))) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xUpdater', 'Auto-Updater')) + '</span><span class="xv">' + (b.autoUpdaters.length ? esc(b.autoUpdaters.join(', ')) : esc(t('xNone', 'None'))) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xLoginItems', 'Login Items / Helpers')) + '</span><span class="xv mono">' + (daemons.length ? esc(daemons.join(', ')) : esc(t('xNone', 'None'))) + '</span></div>'
    + '<div><span class="xk">' + esc(t('xStackEvidence', 'Stack Evidence')) + '</span><span class="xv mono">' + esc((b.stackEvidence || []).join(', ') || '—') + '</span></div>'
    + '<div class="span-3"><span class="xk">' + esc(t('xSignerAuth', 'Signer Authority')) + '</span><span class="xv">' + esc(b.signerAuthority || '—') + '</span></div>'
    + '<div class="span-3"><span class="xk">' + esc(t('xFrameworks', 'Embedded Frameworks')) + '</span><span class="xv mono">' + esc(b.embeddedFrameworks.length ? b.embeddedFrameworks.slice(0, 20).join(', ') + (b.embeddedFrameworks.length > 20 ? ' (+' + (b.embeddedFrameworks.length - 20) + ' ' + t('xMore', 'more') + ')' : '') : t('xZeroFrameworks', 'None (zero bundled third-party frameworks)')) + '</span></div>'
    + '<div class="span-3"><span class="xk">' + esc(t('xCapabilities', 'Capabilities')) + '</span><div class="cap-list">' + caps + '</div></div>'
    + '</div>'
    + '<div class="xray-foot">'
    + '<span class="muted">' + esc(t('xMeasured', 'Measured')) + ' ' + esc(r.measuredAt.slice(0, 10)) + ' · ' + esc(r.mode) + ' · macOS ' + esc(r.hostMacOS) + ' (' + esc(r.hostArch) + ')</span>'
    + '<a class="ext-link" href="' + esc(a.website) + '" target="_blank" rel="noreferrer">' + esc(a.website.replace(/^https?:\\/\\//, '')) + ' ↗</a>'
    + '</div></div>';
}

function renderCapBar(catObj, isGlobalSearch) {
  const bar = document.getElementById('capBar');
  const caps = (!isGlobalSearch && catObj && catObj.caps && catObj.caps.length) ? catObj.caps : null;
  if (!caps) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const activeCount = state.reqCaps.size;
  const barTitle = isZh()
    ? tCatName(catObj).split('与')[0] + t('capBarSuffix', '业务筛选：')
    : catObj.name.split('&')[0].trim() + ' filters:';
  bar.innerHTML = '<span class="cap-bar-lbl">' + esc(barTitle) + '</span>'
    + caps.map(c =>
      '<button type="button" class="cap-flt ' + (state.reqCaps.has(c.id) ? 'on' : '') + '" data-cap="' + esc(c.id) + '" title="' + esc(tCapDesc(c)) + '">'
      + (state.reqCaps.has(c.id) ? '✓ ' : '') + esc(tCapLabel(c)) + '</button>'
    ).join('')
    + (activeCount ? '<button type="button" class="cap-clr" id="capClrBtn">' + esc(t('capClear', 'Clear')) + ' (' + activeCount + ')</button>' : '');
  bar.querySelectorAll('[data-cap]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.cap;
      if (state.reqCaps.has(id)) state.reqCaps.delete(id);
      else state.reqCaps.add(id);
      state.openKey = null;
      renderTable();
    });
  });
  bar.querySelector('#capClrBtn')?.addEventListener('click', () => {
    state.reqCaps = new Set();
    state.openKey = null;
    renderTable();
  });
}

function renderKpiAndStack(scopeRows, catObj, isGlobalSearch) {
  const kpi = document.getElementById('kpiStrip');
  const bar = document.getElementById('stackBar');
  const zh = isZh();
  const total = scopeRows.length;
  const nativeCnt = scopeRows.filter(r => r.stack === 'native-swift-objc' || r.stack === 'native-rust').length;
  const cleanCnt = scopeRows.filter(r => r.tel.length === 0).length;
  const paretoCnt = scopeRows.filter(r => r.pareto).length;
  const vmCnt = scopeRows.filter(r => r.vm).length;
  const sortedMb = scopeRows.map(r => r.mb).sort((a, b) => a - b);
  const medianMb = total ? sortedMb[Math.floor(total / 2)] : null;
  const nativePct = total ? Math.round((nativeCnt / total) * 100) : 0;
  const cleanPct = total ? Math.round((cleanCnt / total) * 100) : 0;
  const siteMeasured = INDEX.measuredApps || INDEX.rows.length;
  const siteTotal = INDEX.totalApps || siteMeasured;

  kpi.innerHTML =
    '<div class="stat-card">'
      + '<div class="stat-lbl">' + (isGlobalSearch ? (zh ? '匹配软件' : 'Matched Apps') : (zh ? '本类实测' : 'Measured in Category')) + '</div>'
      + '<div class="stat-val">' + (isGlobalSearch ? total.toLocaleString() : total + ' / ' + (catObj ? catObj.total : total)) + '</div>'
      + '<div class="stat-note">' + (zh ? '全站 ' + siteMeasured.toLocaleString() + ' / ' + siteTotal.toLocaleString() + ' 款 · ' + INDEX.categories.length + ' 分类' : siteMeasured.toLocaleString() + ' / ' + siteTotal.toLocaleString() + ' across ' + INDEX.categories.length + ' categories') + '</div>'
    + '</div>'
    + '<div class="stat-card">'
      + '<div class="stat-lbl">' + (zh ? '原生 / Rust 占比' : 'Native / Rust') + '</div>'
      + '<div class="stat-val good">' + nativePct + '%</div>'
      + '<div class="stat-note">' + (zh ? nativeCnt + ' / ' + total + ' 款 · 全站 ${meta.nativePct}%' : nativeCnt + ' of ' + total + ' apps · ${meta.nativePct}% site-wide') + '</div>'
    + '</div>'
    + '<div class="stat-card">'
      + '<div class="stat-lbl">' + (zh ? '0 遥测 SDK' : '0 Telemetry SDKs') + '</div>'
      + '<div class="stat-val sky">' + cleanPct + '%</div>'
      + '<div class="stat-note">' + (zh ? cleanCnt + ' / ' + total + ' 款纯净 · 全站 ${meta.cleanPct}%' : cleanCnt + ' of ' + total + ' clean · ${meta.cleanPct}% site-wide') + '</div>'
    + '</div>'
    + '<div class="stat-card">'
      + '<div class="stat-lbl">' + (zh ? '包体积中位数' : 'Median Disk') + '</div>'
      + '<div class="stat-val">' + (medianMb != null ? fmtMB(medianMb) : '—') + '</div>'
      + '<div class="stat-note">' + (zh ? paretoCnt + ' 款帕累托优选' + (vmCnt > 0 ? ' · ' + vmCnt + ' 款 VM 内存' : '') : paretoCnt + ' Pareto picks' + (vmCnt > 0 ? ' · ' + vmCnt + ' VM RAM' : '')) + '</div>'
    + '</div>';

  if (!total) { bar.hidden = true; return; }
  const groups = [
    { label: zh ? '原生 Swift/ObjC' : 'Native Swift/ObjC', color: 'var(--bar-good)', n: scopeRows.filter(r => r.stack === 'native-swift-objc').length },
    { label: 'Rust', color: 'var(--bar-violet)', n: scopeRows.filter(r => r.stack === 'native-rust').length },
    { label: 'Tauri / Qt / Flutter', color: 'var(--bar-sky)', n: scopeRows.filter(r => ['tauri','qt','gecko','flutter','catalyst'].includes(r.stack)).length },
    { label: 'Electron / Chromium', color: 'var(--bar-warn)', n: scopeRows.filter(r => r.stack === 'electron' || r.stack === 'chromium-cef').length },
    { label: zh ? 'JVM / .NET / 其他' : 'JVM / .NET / Other', color: 'var(--bar-muted)', n: scopeRows.filter(r => r.stack === 'jvm' || r.stack === 'dotnet' || r.stack === 'unknown').length },
  ].filter(g => g.n > 0);
  bar.hidden = false;
  bar.innerHTML = '<div class="stack-strip-top"><div class="stack-legend">'
    + groups.map(g => '<span class="stack-leg-item"><i class="leg-dot" style="background:' + g.color + '"></i><span>' + g.label + '</span><b>' + g.n + '</b></span>').join('')
    + '</div><span class="muted tnum" style="font-size:11.5px">' + (zh ? total + ' 个安装包' : total + ' bundles') + '</span></div>'
    + '<div class="stack-meter">'
    + groups.map(g => '<span class="stack-seg" style="width:' + (g.n / total * 100).toFixed(2) + '%;background:' + g.color + '" title="' + g.label + ': ' + g.n + ' (' + Math.round(g.n / total * 100) + '%)"></span>').join('')
    + '</div>';
}

function renderTable() {
  const term = state.q.trim().toLowerCase();
  const isGlobalSearch = term.length > 0;
  const catObj = INDEX.categories.find(c => c.id === state.cat) || INDEX.categories[0];
  const hasExpertDims = !isGlobalSearch && Boolean(catObj && catObj.dims && catObj.dims.length > 0);
  renderCapBar(catObj, isGlobalSearch);

  document.getElementById('catTitle').textContent = isGlobalSearch
    ? t('searchTitle', 'Search: "{q}"', { q: state.q.trim() })
    : tCatName(catObj);
  document.getElementById('catDesc').textContent = isGlobalSearch
    ? t('searchDesc', 'Matching apps across all {n} categories.', { n: INDEX.categories.length })
    : tCatDesc(catObj);

  const baseScopeRows = INDEX.rows.filter(r => isGlobalSearch ? matchesQuery(r, term) : r.cat === catObj.id);
  renderKpiAndStack(baseScopeRows, catObj, isGlobalSearch);

  const dims = hasExpertDims ? catObj.dims : [];
  const primaryMetrics = (!isGlobalSearch && catObj && catObj.metrics) ? catObj.metrics.filter(m => m.primary) : [];
  const hasBench = primaryMetrics.length > 0;
  const hasVmPerf = !isGlobalSearch && baseScopeRows.some(r => r.wk != null || r.cold != null);
  const bmRanges = {};
  for (const m of primaryMetrics) {
    const vals = baseScopeRows.map(r => r.bm && r.bm[m.id]).filter(v => v != null);
    bmRanges[m.id] = vals.length ? { min: Math.min(...vals), max: Math.max(...vals), count: vals.length } : null;
  }
  const colCount = 12 + primaryMetrics.length + (hasVmPerf ? 3 : 0) + (hasExpertDims ? dims.length + 1 : 0);
  const thead = document.getElementById('thead');
  const thCls = (k, extra) => 'class="' + (extra ? extra + ' ' : '') + 'sortable' + (state.sort === k ? ' active' : '') + '" data-sort="' + esc(k) + '"';
  const sortArrow = (k) => state.sort === k ? (state.asc ? ' ↑' : ' ↓') : '';
  const benchHead = primaryMetrics.map(m =>
    '<th ' + thCls('bm:' + m.id, 'num') + ' data-dir="' + esc(m.direction) + '" title="' + esc(tMetDesc(m)) + '">' + esc(tMetShort(m)) + sortArrow('bm:' + m.id) + '</th>'
  ).join('');
  const vmHead = '<th ' + thCls('ram', 'num') + '>' + esc(t('thRam', 'RAM')) + sortArrow('ram') + '</th>'
    + (hasVmPerf
      ? '<th ' + thCls('cold', 'num') + ' title="Cold launch to first active process in Tart VM">' + esc(t('thCold', 'Cold')) + sortArrow('cold') + '</th>'
        + '<th ' + thCls('wk', 'num') + ' title="Idle interrupt wakeups/sec (lower = less battery drain)">' + esc(t('thWake', 'Wakeups')) + sortArrow('wk') + '</th>'
        + '<th ' + thCls('cpu', 'num') + ' title="Steady-state idle CPU% in Tart VM">' + esc(t('thIdleCpu', 'Idle CPU')) + sortArrow('cpu') + '</th>'
      : '');
  const expertHead = hasExpertDims
    ? dims.map(d => '<th ' + thCls('dim:' + d.id) + ' title="' + esc(tDimDesc(d)) + '">' + esc(tDimShort(d)) + sortArrow('dim:' + d.id) + '</th>').join('')
      + '<th ' + thCls('lockin') + ' title="' + esc(t('lockInTitle', 'Deterministic lock-in & paywall risk')) + '">' + esc(t('thLockIn', 'Lock-in')) + sortArrow('lockin') + '</th>'
    : '';
  thead.innerHTML = '<tr>'
    + '<th ' + thCls('name') + '>' + esc(t('thApp', 'App')) + sortArrow('name') + '</th>'
    + (hasBench ? vmHead + benchHead : expertHead)
    + '<th ' + thCls('size', 'num') + '>' + esc(t('thDisk', 'Disk')) + sortArrow('size') + '</th>'
    + '<th>' + esc(t('thStack', 'Stack')) + '</th>'
    + '<th ' + thCls('tel') + '>' + esc(t('thTel', 'Telemetry')) + sortArrow('tel') + '</th>'
    + (hasBench ? expertHead : '')
    + '<th ' + thCls('pop', 'num') + ' title="Homebrew 365d installs & GitHub stars">' + esc(t('thUsers', 'Users')) + sortArrow('pop') + '</th>'
    + '<th ' + thCls('rel') + ' title="Releases in past 365 days & last update">' + esc(t('thReleases', 'Releases')) + sortArrow('rel') + '</th>'
    + '<th ' + thCls('born', 'num') + ' title="First released / created year (Wikidata / GitHub / Homebrew Cask)">' + esc(t('thBorn', 'Born')) + sortArrow('born') + '</th>'
    + '<th ' + thCls('maker') + ' title="Team / Company vs Indie developer (Apple Developer ID & GitHub)">' + esc(t('thMaker', 'Maker')) + sortArrow('maker') + '</th>'
    + '<th ' + thCls('oss') + ' title="Open Source (SPDX license) vs Closed Source">' + esc(t('thSource', 'Source')) + sortArrow('oss') + '</th>'
    + (hasBench ? '' : vmHead)
    + '<th>' + esc(t('thPricing', 'Pricing')) + '</th>'
    + '<th class="num">' + esc(t('thInstall', 'Install')) + '</th>'
    + '</tr>';
  thead.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort === key) state.asc = !state.asc;
      else {
        state.sort = key;
        state.asc = key.startsWith('bm:') ? th.dataset.dir !== 'higher-is-better' : (key !== 'caps' && key !== 'pop' && key !== 'rel' && !key.startsWith('dim:'));
      }
      renderTable();
    });
  });

  let rows = INDEX.rows.filter(r => {
    if (!isGlobalSearch && r.cat !== catObj.id) return false;
    if (!isGlobalSearch && state.reqCaps.size > 0) {
      const cm = r.capMap || {};
      for (const cid of state.reqCaps) { if (!cm[cid]) return false; }
    }
    return matchesFilter(r) && matchesQuery(r, term);
  });
  rows = sortRows(rows, catObj);
  const shown = isGlobalSearch ? rows.slice(0, 80) : rows;
  const secTitle = document.getElementById('secTitle');
  const secSub = document.getElementById('secSub');
  if (secTitle) secTitle.textContent = isZh() ? '实测榜单' : 'Leaderboard';
  if (secSub) {
    secSub.innerHTML = (isZh()
      ? '显示 ' + shown.length + ' / ' + baseScopeRows.length + ' 款 · '
      : shown.length + ' of ' + baseScopeRows.length + ' shown · ')
      + esc(t('fltHintClick', 'Click any row for X-Ray'))
      + ' · ' + esc(t('scrollHint', 'Scroll horizontally for all metrics'))
      + (hasBench ? ' · <span class="cell-na">' + esc(t('naCap', 'N/A')) + '</span> ' + esc(t('legendNa', 'not supported')) + ' · <span class="cell-blk blk-warn">' + esc(t('gateLicense', 'License')) + '</span> <span class="cell-blk blk-sky">' + esc(t('gateHwGpu', 'HW GPU')) + '</span> ' + esc(t('legendBlk', 'blocked')) : '')
      + ' · <span style="color:var(--bar-good)">●</span> ' + esc(t('fltHintPareto', 'Pareto'));
  }

  const tbody = document.getElementById('tbody');
  if (!shown.length) {
    tbody.innerHTML = '<tr><td colspan="' + colCount + '" class="empty">' + esc(t('emptyRows', 'No apps match this filter. Try clearing search or switching filters.')) + '</td></tr>';
    renderPareto([]);
    return;
  }

  tbody.innerHTML = shown.map(r => {
    const key = r.cat + ':' + r.id;
    const [, stTone] = STACK_INFO[r.stack] || ['—', 'muted'];
    const stLabel = tStackLabel(r.stack);
    const stIcon = STACK_SVGS[r.stack] || '';
    const cmd = r.brew ? 'brew install --cask ' + r.brew : '';
    const isOpen = state.openKey === key;
    const isHit = state.askTopIds && state.askTopIds.has(key);
    const rCatObj = isGlobalSearch ? INDEX.categories.find(c => c.id === r.cat) : null;
    const appCell = '<td><div class="col-app">'
      + appIconHtml(r.icon, r.name, r.id, r.pareto, r.dominatedBy)
      + '<span class="app-title">' + esc(r.name) + '</span>'
      + (r.dep ? '<span class="dep-tag">' + esc(t('depTag', 'Deprecated')) + '</span>' : '')
      + (isGlobalSearch ? '<span class="cat-tag">' + esc(rCatObj ? tCatName(rCatObj) : r.catName) + '</span>' : '')
      + (r.ver ? '<span class="ver mono">' + esc(r.ver) + '</span>' : '')
      + '</div></td>';
    const actCell = '<td class="num"><div class="act-cell">'
      + (cmd ? '<button class="act-btn" data-copy="' + esc(cmd) + '" title="' + esc(t('copyBrewTitle', 'Copy Homebrew install')) + '">brew</button>' : '')
      + '<a class="act-link" href="' + esc(r.web) + '" target="_blank" rel="noreferrer" title="' + esc(t('webTitle', 'Official website')) + '">↗</a>'
      + '</div></td>';

    let expertCells = '';
    if (hasExpertDims) {
      const dimCells = dims.map(d => {
        const val = r.rubric && r.rubric[d.id];
        const opt = d.options ? d.options.find(o => o.value === val) : null;
        const sc = opt ? Math.max(0, Math.min(3, opt.score)) : 1;
        const txt = fmtRubricShort(val, opt);
        const tip = tDimLabel(d) + ': ' + fmtRubric(val, opt);
        return '<td title="' + esc(tip) + '"><span class="dim-t' + sc + '" style="font-size:12px">' + esc(txt) + '</span></td>';
      }).join('');
      const lk = r.lockIn;
      const lkLbl = tLockLevel(lk);
      const lkTip = r.lockFactors && r.lockFactors.length ? r.lockFactors.map(tLockFactor).join(' · ') : '';
      const lkHtml = lk === 'high'
        ? '<span class="pill pill-warn" title="' + esc(lkTip) + '">' + esc(lkLbl) + '</span>'
        : '<span class="' + (lk === 'medium' ? 'q-txt-sky' : 'q-muted') + '" style="font-size:12px" title="' + esc(lkTip) + '">' + esc(lkLbl) + '</span>';
      expertCells = dimCells + '<td>' + lkHtml + '</td>';
    }
    const shortSdk = r.tel.length ? r.tel[0].replace('Firebase / Google Analytics', 'Firebase/GA').replace('AppCenter / Visual Studio', 'AppCenter') : '';
    const telHtml = r.tel.length === 0
      ? '<span class="q-tag q-good">' + TEL_CLEAN_SVG + '<span class="q-muted">' + esc(t('zeroSdk', '0 SDKs')) + '</span></span>' + (r.net != null ? ' <span class="muted mono" style="font-size:11.5px">· ' + r.net + ' ' + esc(t('netUnit', 'net')) + '</span>' : '')
      : '<span class="pill pill-danger" title="' + esc(r.tel.join(', ')) + '">' + TEL_WARN_SVG + '<span class="pill-txt">' + r.tel.length + ' (' + esc(shortSdk) + (r.tel.length > 1 ? '+' + (r.tel.length - 1) : '') + ')</span></span>';
    const stackHtml = stTone === 'warn'
      ? '<span class="pill pill-warn">' + stIcon + esc(stLabel) + '</span>'
      : '<span class="q-tag ' + (stTone === 'good' ? 'q-good' : stTone === 'sky' ? 'q-sky' : 'q-muted') + '">' + stIcon + esc(stLabel) + '</span>';
    const benchCells = primaryMetrics.map(m => bmCellHtml(r, m, bmRanges[m.id])).join('');
    const rtGate = r.blk && r.blk.runtime ? gateMeta(r.blk.runtime) : null;
    const rtEmpty = rtGate ? '<span class="cell-blk blk-' + rtGate[2] + '" title="' + esc(rtGate[1]) + '">' + esc(rtGate[0]) + '</span>' : '<span class="muted">—</span>';
    const vmCells = '<td class="num mono">' + (r.ram != null ? fmtMB(r.ram) : rtEmpty) + '</td>'
      + (hasVmPerf
        ? '<td class="num mono' + (r.cold == null ? ' muted' : '') + '">' + (r.cold != null ? esc(fmtCold(r.cold)) : rtEmpty) + '</td>'
          + '<td class="num mono' + (r.wk == null ? ' muted' : r.wk >= 30 ? ' dim-t0' : r.wk <= 5 ? ' q-txt-good' : '') + '">' + (r.wk != null ? esc(fmtWake(r.wk)) : rtEmpty) + '</td>'
          + '<td class="num mono' + (r.cpu == null ? ' muted' : r.cpu >= 20 ? ' dim-t0' : r.cpu <= 1 ? ' q-txt-good' : '') + '">' + (r.cpu != null ? esc(fmtCpu(r.cpu)) : rtEmpty) + '</td>'
        : '');
    const midCells = (hasBench ? vmCells + benchCells : expertCells)
      + '<td class="num mono"><div class="disk-cell">' + diskBar(r.mb) + '<span>' + fmtMB(r.mb) + '</span></div></td>'
      + '<td>' + stackHtml + '</td>'
      + '<td>' + telHtml + '</td>'
      + (hasBench ? expertCells : '')
      + popCellHtml(r, false)
      + relCellHtml(r)
      + bornCellHtml(r)
      + makerCellHtml(r)
      + sourceCellHtml(r)
      + (hasBench ? '' : vmCells)
      + '<td class="muted" title="' + esc(tPrice(r.priceNote)) + '">' + esc(tPrice(r.priceNote)) + '</td>';

    return '<tr class="data-row ' + (isOpen ? 'open' : '') + (isHit ? ' ask-hit' : '') + '" tabindex="0" data-key="' + esc(key) + '" data-cat="' + esc(r.cat) + '" data-id="' + esc(r.id) + '" data-icon="' + esc(r.icon || '') + '">'
      + appCell + midCells + actCell + '</tr>'
      + '<tr class="detail-row" data-detail="' + esc(key) + '" ' + (isOpen ? '' : 'hidden') + '><td colspan="' + colCount + '"></td></tr>';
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
      det.firstElementChild.innerHTML = '<div class="xray muted">' + esc(t('loadingXray', 'Loading X-Ray...')) + '</div>';
      try {
        const detail = await loadCategoryDetail(catId);
        if (state.openKey === key) det.firstElementChild.innerHTML = renderXrayHtml(detail, appId, iconKey);
      } catch (e) {
        det.firstElementChild.innerHTML = '<div class="xray muted">' + esc(t('failedXray', 'Failed to load X-Ray data.')) + '</div>';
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
      btn.textContent = t('copied', 'copied');
      setTimeout(() => { btn.textContent = prev; }, 1000);
    });
  });

  if (state.openKey) {
    const openRow = tbody.querySelector('.data-row[data-key="' + CSS.escape(state.openKey) + '"]');
    const openDet = tbody.querySelector('.detail-row[data-detail="' + CSS.escape(state.openKey) + '"]');
    if (openRow && openDet && CAT_CACHE.has(openRow.dataset.cat)) {
      openDet.firstElementChild.innerHTML = renderXrayHtml(CAT_CACHE.get(openRow.dataset.cat), openRow.dataset.id, openRow.dataset.icon || '');
    }
  }

  renderPareto(shown);
}

function renderAll() {
  if (!INDEX) return;
  applyStaticChrome();
  document.querySelectorAll('[data-flt]').forEach(b => b.classList.toggle('on', b.dataset.flt === state.flt));
  document.getElementById('viewTable').hidden = state.mode !== 'table';
  document.getElementById('viewPareto').hidden = state.mode !== 'pareto';
  renderRail();
  renderTable();
  if (state.askResult) renderAskPanel();
}

document.getElementById('langBtn').addEventListener('click', async () => {
  const next = state.lang === 'zh' ? 'en' : 'zh';
  if (next === 'zh') await ensureZhLoaded();
  state.lang = next;
  localStorage.setItem('assay-lang', next);
  syncHash();
  renderAll();
});

const qEl = document.getElementById('q');
window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== qEl && document.activeElement !== document.getElementById('catSearch') && document.activeElement !== document.getElementById('askInput')) {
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

function applyAsk(query) {
  state.ask = String(query || '').trim();
  state.llmAnswer = '';
  document.getElementById('askInput').value = state.ask;
  if (!state.ask) {
    state.askResult = null;
    state.askTopIds = new Set();
    syncHash();
    renderAskPanel();
    renderAll();
    return;
  }
  const res = runAskRecall(state.ask);
  state.askResult = res;
  state.askTopIds = new Set((res ? res.matches.slice(0, 3) : []).map(m => m.row.cat + ':' + m.row.id));
  if (res && res.catId && INDEX.categories.some(c => c.id === res.catId)) {
    if (state.cat !== res.catId) state.reqCaps = new Set();
    state.cat = res.catId;
    state.q = '';
    document.getElementById('q').value = '';
  }
  syncHash();
  renderAskPanel();
  renderAll();
}

document.getElementById('askForm').addEventListener('submit', (e) => {
  e.preventDefault();
  applyAsk(document.getElementById('askInput').value);
});
document.getElementById('askClear').addEventListener('click', () => applyAsk(''));
document.querySelectorAll('.ask-preset').forEach(btn => {
  btn.addEventListener('click', () => applyAsk(btn.dataset.ask || ''));
});

document.getElementById('brandHome').addEventListener('click', (e) => {
  e.preventDefault();
  state.cat = '${meta.defaultCatId}'; state.q = ''; state.ask = ''; state.askResult = null; state.askTopIds = new Set(); state.flt = 'all'; state.cols = 'expert'; state.reqCaps = new Set(); state.sort = 'default'; state.openKey = null;
  qEl.value = ''; document.getElementById('askInput').value = ''; syncHash(); renderAskPanel(); renderAll();
});

(async () => {
  parseHash();
  const [res] = await Promise.all([
    fetch('./index.json'),
    state.lang === 'zh' ? ensureZhLoaded() : Promise.resolve(false),
  ]);
  INDEX = await res.json();
  indexRubricLabels();
  if (!INDEX.categories.some(c => c.id === state.cat) && INDEX.categories[0]) {
    state.cat = INDEX.categories[0].id;
  }
  if (state.ask) {
    applyAsk(state.ask);
  } else {
    renderAll();
  }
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
  const [rawCats, signalsByApp] = await Promise.all([
    loadCategories(repoRoot),
    loadSignals(repoRoot),
  ]);
  const categories = sortCategoriesByDomain(rawCats);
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
      const lk = assessLockInRisk(app);
      const isNative = r.bundle.runtimeStack === 'native-swift-objc' || r.bundle.runtimeStack === 'native-rust';
      const isClean = r.bundle.staticTelemetrySdks.length === 0;
      if (isNative) { nativeApps++; catNative++; }
      if (isClean) { cleanApps++; catClean++; }
      if (r.runtime.measuredInVm) { vmMeasuredApps++; catVm++; }

      const iconKey = appIconKey(app);
      const sig = signalsByApp.get(`${cat.id}/${app.id}`) ?? null;
      const row: SiteIndexRow = {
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
      };
      if (r.runtime.coldStartMs != null) row.cold = r.runtime.coldStartMs;
      if (r.runtime.idleCpuPercent != null) row.cpu = r.runtime.idleCpuPercent;
      if (r.runtime.idleWakeupsPerSec != null) row.wk = r.runtime.idleWakeupsPerSec;
      const bmEntries = Object.entries(r.categoryMetrics ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)) as Array<[string, number]>;
      if (bmEntries.length > 0) row.bm = Object.fromEntries(bmEntries);
      if (r.benchmarkBlocked && Object.keys(r.benchmarkBlocked).length > 0) row.blk = r.benchmarkBlocked;
      if (sig) {
        if (sig.brewInstalls365d != null) row.i365 = sig.brewInstalls365d;
        if (sig.brewInstalls30d != null) row.i30 = sig.brewInstalls30d;
        if (sig.brewRank365d != null) row.rank = sig.brewRank365d;
        if (sig.githubStars != null) row.stars = sig.githubStars;
        if (sig.releases1y != null) row.r1y = sig.releases1y;
        if (sig.cadenceDays != null) row.cad = sig.cadenceDays;
        if (sig.lastReleaseAt != null) row.lastRel = sig.lastReleaseAt;
        if (sig.status != null) row.st = sig.status;
        if (sig.deprecated || sig.disabled) row.dep = true;
        if (sig.bornYear != null) row.born = sig.bornYear;
        if (sig.bornSource != null) row.bornSrc = sig.bornSource;
        if (sig.makerType != null) row.maker = sig.makerType;
        if (sig.makerEntity != null) row.makerEnt = sig.makerEntity;
        if (sig.licenseSpdx != null) row.lic = sig.licenseSpdx;
      }
      if (app.expert && lk) {
        row.lockIn = lk.level;
        row.lockFactors = lk.factors;
        row.summary = app.expert.summary;
        if (app.expert.summaryZh) row.summaryZh = app.expert.summaryZh;
        row.rubric = app.expert.rubric;
        row.capMap = app.capabilities;
      }
      indexRows.push(row);

      catDetailApps[app.id] = { app, report: r, pareto: p, lockIn: lk, signals: sig };
    }

    const measuredMetricIds = new Set<string>();
    for (const r of reports.values()) {
      for (const [k, v] of Object.entries(r.categoryMetrics ?? {})) {
        if (typeof v === 'number' && Number.isFinite(v)) measuredMetricIds.add(k);
      }
    }
    const activeMetrics = (cat.metrics ?? []).filter((m) => measuredMetricIds.has(m.id));
    indexCategories.push({
      id: cat.id,
      name: cat.name,
      domain: cat.domain ?? 'Other',
      tagline: cat.tagline,
      ...(activeMetrics.length > 0 ? { metrics: activeMetrics } : {}),
      ...(cat.deepBenchmarked
        ? {
            deep: true,
            dims: (cat.expertDimensions ?? []).map((d) => ({
              id: d.id,
              label: d.label,
              ...(d.shortLabel ? { shortLabel: d.shortLabel } : {}),
              ...(d.labelZh ? { labelZh: d.labelZh } : {}),
              description: d.description,
              ...(d.descriptionZh ? { descriptionZh: d.descriptionZh } : {}),
              options: d.options,
            })),
            caps: cat.capabilities.map((c) => ({
              id: c.id,
              label: c.label,
              description: c.description,
            })),
          }
        : {}),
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
  const rawHtml = buildHtmlShell({
    measuredApps,
    totalApps,
    categoriesCount: categories.length,
    nativePct: measuredApps > 0 ? Math.round((nativeApps / measuredApps) * 100) : 0,
    cleanPct: measuredApps > 0 ? Math.round((cleanApps / measuredApps) * 100) : 0,
    vmMeasuredApps,
    defaultCatId: defaultCat?.id ?? 'screen-capture',
    defaultCatName: defaultCat?.name ?? 'Screen Capture',
  });
  const scriptMatch = rawHtml.match(/<script>([\s\S]*?)<\/script>/);
  let minJs = '';
  if (scriptMatch) {
    const built = await Bun.build({
      entrypoints: ['/virtual/assay.js'],
      files: { '/virtual/assay.js': scriptMatch[1]! },
      minify: true,
      target: 'browser',
    });
    if (!built.success || !built.outputs[0]) {
      throw new Error(`Failed to minify inline site script: ${built.logs.map((l) => l.message).join('; ')}`);
    }
    minJs = (await built.outputs[0].text()).trim();
  }
  const html = rawHtml
    .replace(/<style>([\s\S]*?)<\/style>/, (_, css: string) =>
      '<style>'
      + css
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\s+/g, ' ')
          .replace(/\s*([{:;,}])\s*/g, '$1')
          .replace(/;}/g, '}')
          .trim()
      + '</style>',
    )
    .replace(/<script>[\s\S]*?<\/script>/, () => `<script>${minJs}</script>`)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

  const indexJson = JSON.stringify({
    generatedAt: new Date().toISOString(),
    measuredApps,
    totalApps,
    vmMeasuredApps,
    shortDims: DIM_SHORT_EN,
    shortRubric: RUBRIC_SHORT_EN,
    categories: indexCategories,
    rows: indexRows,
  });

  const htmlPath = join(distDir, 'index.html');
  const indexPath = join(distDir, 'index.json');
  const dataPath = join(distDir, 'data.json');
  const kbExpertPath = join(distDir, 'kb-expert.json');
  const llmsTxtPath = join(distDir, 'llms.txt');

  const deepCats = categories.filter((c) => c.deepBenchmarked);
  const expertKb = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    description: 'Pure verified macOS software truth database (real .app X-Ray, Tart VM phys_footprint RAM, static telemetry SDKs, objective lock-in risk, and expert domain rubrics).',
    deepCategories: deepCats.map((c) => ({
      id: c.id,
      name: c.name,
      tagline: c.tagline,
      capabilities: c.capabilities,
      metrics: c.metrics,
      expertDimensions: c.expertDimensions ?? [],
      apps: indexRows.filter((r) => r.cat === c.id),
    })),
  };

  const llmsTxt = [
    '# assay — Verified macOS Software Ground-Truth Database',
    '',
    '> Pure empirical macOS .app X-Ray (disk bytes, Swift/Rust/Electron stack, signing, telemetry SDKs), ephemeral Tart macOS VM runtime probes (phys_footprint RAM, cold start, outbound domains), objective lock-in risk factors, and domain-expert rubrics.',
    '',
    `## Coverage`,
    `- ${measuredApps} / ${totalApps} macOS apps measured across ${categories.length} categories (${vmMeasuredApps} with real macOS VM RAM probes).`,
    `- Deep expert-audited categories: ${deepCats.length} / ${categories.length} categories with unified 5-axis domain rubrics and structural lock-in risk.`,
    '',
    '## Machine-Readable Endpoints',
    '- `/kb-expert.json` — Compact ground-truth knowledge base for all deep expert-audited categories.',
    '- `/index.json` — Full 100-category summary table across all measured macOS apps.',
    '- `/cat/<category-id>.json` — Complete per-category static X-Ray, VM runtime audit, lock-in risk, and expert rubric details.',
    '',
    '## Local CLI & MCP Server',
    '- `bun run assay ask "<natural language requirements>"` — Instant constraint-grounded recall.',
    '- `bun run assay mcp` — Stdio MCP server (`recommend_software`, `inspect_software`, `compare_software`, `list_categories`).',
    '',
  ].join('\n');

  await writeFile(htmlPath, html, 'utf8');
  await writeFile(indexPath, indexJson, 'utf8');
  await writeFile(dataPath, `${JSON.stringify(dataPayload)}\n`, 'utf8');
  await writeFile(kbExpertPath, `${JSON.stringify(expertKb, null, 2)}\n`, 'utf8');
  await writeFile(llmsTxtPath, llmsTxt, 'utf8');
  await writeFile(join(distDir, 'i18n-zh.json'), JSON.stringify(ZH_I18N_PACK), 'utf8');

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
