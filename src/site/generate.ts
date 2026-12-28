import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
} from '../registry/loader.ts';
import type { AppSpec, AssayReport, CategorySpec, ParetoEntry, RuntimeStack } from '../schema/types.ts';
import { computeParetoFrontier } from '../scoring/pareto.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stackMeta(stack: RuntimeStack): { label: string; tone: 'good' | 'muted' | 'warn' } {
  switch (stack) {
    case 'native-swift-objc': return { label: 'Native', tone: 'good' };
    case 'native-rust': return { label: 'Rust', tone: 'good' };
    case 'tauri': return { label: 'Tauri', tone: 'muted' };
    case 'qt': return { label: 'Qt', tone: 'muted' };
    case 'electron': return { label: 'Electron', tone: 'warn' };
    case 'chromium-cef': return { label: 'Chromium', tone: 'warn' };
    case 'jvm': return { label: 'JVM', tone: 'warn' };
    case 'flutter': return { label: 'Flutter', tone: 'muted' };
    case 'catalyst': return { label: 'Catalyst', tone: 'muted' };
    default: return { label: '—', tone: 'muted' };
  }
}

function fmtSizeMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${mb.toFixed(0)} MB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(2)} MB`;
}

function renderParetoSvg(entries: ParetoEntry[]): string {
  if (entries.length === 0) return '';
  const W = 880;
  const H = 280;
  const padL = 52;
  const padR = 28;
  const padT = 24;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const logVals = entries.map((e) => Math.log10(Math.max(0.4, e.sizeMB)));
  const minLog = Math.floor(Math.min(...logVals, 0));
  const maxLog = Math.ceil(Math.max(...logVals, 3));
  const spanLog = Math.max(1, maxLog - minLog);

  const toX = (mb: number) => padL + ((Math.log10(Math.max(0.4, mb)) - minLog) / spanLog) * plotW;
  const toY = (score: number) => padT + (1 - score) * plotH;

  const xTicks = [0.5, 1, 5, 10, 50, 100, 500, 1000].filter(
    (v) => Math.log10(v) >= minLog - 0.15 && Math.log10(v) <= maxLog + 0.15
  );

  const gridLines = xTicks.map((v) => {
    const x = toX(v).toFixed(1);
    return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${x}" y="${H - 10}" text-anchor="middle" fill="var(--muted)" font-size="11">${v >= 1 ? v : v.toFixed(1)} MB</text>`;
  }).join('');

  const yLines = [0, 0.5, 1].map((v) => {
    const y = toY(v).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${Math.round(v * 100)}%</text>`;
  }).join('');

  const frontier = entries
    .filter((e) => e.isParetoOptimal)
    .sort((a, b) => a.sizeMB - b.sizeMB);
  const frontierPath = frontier.length >= 2
    ? `<polyline fill="none" stroke="var(--good)" stroke-width="1.5" stroke-opacity="0.55" points="${frontier.map((e) => `${toX(e.sizeMB).toFixed(1)},${toY(e.capabilityScore).toFixed(1)}`).join(' ')}"/>`
    : '';

  const points = entries.map((e) => {
    const cx = toX(e.sizeMB).toFixed(1);
    const cy = toY(e.capabilityScore).toFixed(1);
    const fill = e.isParetoOptimal ? 'var(--good)' : e.telemetryCount > 0 ? 'var(--warn)' : 'var(--muted)';
    const labelAnchor = Number(cx) > W - 150 ? 'end' : 'start';
    const dx = labelAnchor === 'end' ? -10 : 10;
    return `<g>
      <circle cx="${cx}" cy="${cy}" r="${e.isParetoOptimal ? 5.5 : 4.5}" fill="${fill}"/>
      <text x="${Number(cx) + dx}" y="${Number(cy) + 4}" text-anchor="${labelAnchor}" fill="${e.isParetoOptimal ? 'var(--text)' : 'var(--muted)'}" font-size="11.5" font-weight="${e.isParetoOptimal ? '600' : '400'}">${esc(e.name)} · ${e.sizeMB} MB</text>
    </g>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" class="pareto-svg" role="img" aria-label="Pareto Frontier">
    ${gridLines}
    ${yLines}
    ${frontierPath}
    ${points}
    <text x="${padL}" y="13" fill="var(--muted)" font-size="11">Capabilities ↑ vs Disk Weight → (top-left dominates)</text>
  </svg>`;
}

function renderCategoryHtml(
  category: CategorySpec,
  apps: AppSpec[],
  reports: Map<string, AssayReport>,
  isFirst: boolean
): string {
  const pareto = computeParetoFrontier(category, apps, reports);
  const paretoById = new Map(pareto.map((p) => [p.appId, p]));

  const measuredApps = apps
    .filter((a) => reports.has(a.id))
    .sort((a, b) => {
      const pa = paretoById.get(a.id);
      const pb = paretoById.get(b.id);
      if ((pa?.isParetoOptimal ?? false) !== (pb?.isParetoOptimal ?? false)) {
        return pa?.isParetoOptimal ? -1 : 1;
      }
      return (reports.get(a.id)?.bundle.logicalBytes ?? 0) - (reports.get(b.id)?.bundle.logicalBytes ?? 0);
    });

  const pendingApps = apps.filter((a) => !reports.has(a.id));

  const rowsHtml = measuredApps.map((app) => {
    const r = reports.get(app.id)!;
    const p = paretoById.get(app.id)!;
    const stack = stackMeta(r.bundle.runtimeStack);
    const netDomains = r.runtime.outboundDomains;
    const netCount = netDomains?.length ?? null;
    const telBase = r.bundle.staticTelemetrySdks.length === 0
      ? `<span class="tone-good">0</span>`
      : `<span class="tone-warn">${r.bundle.staticTelemetrySdks.length} (${esc(r.bundle.staticTelemetrySdks.join(', '))})</span>`;
    const telText = netCount == null
      ? telBase
      : `${telBase} <span class="${netCount === 0 ? 'muted' : 'tone-warn'}">· ${netCount} net</span>`;
    const installCmd = app.install.brewCask ? `brew install --cask ${app.install.brewCask}` : '';
    const isNative = r.bundle.runtimeStack === 'native-swift-objc' || r.bundle.runtimeStack === 'native-rust';
    const isFree = app.pricing === 'free-oss' || app.pricing === 'free-closed' || app.pricing === 'built-in' || app.openSource;
    const searchBlob = `${app.name} ${app.developer} ${category.name} ${stack.label} ${r.bundle.staticTelemetrySdks.join(' ')} ${app.priceNote} ${isNative ? 'native' : ''} ${isFree ? 'free oss' : ''}`.toLowerCase();

    const capDetail = category.capabilities
      .map((c) => `<span class="cap-item ${app.capabilities[c.id] ? 'on' : 'off'}">${app.capabilities[c.id] ? '✓' : '·'} ${esc(c.label)}</span>`)
      .join('');

    const netText = netDomains == null
      ? '<span class="muted">VM pending</span>'
      : netDomains.length === 0
        ? '<span class="tone-good">0 outbound connections</span>'
        : `<span class="tone-warn">${netDomains.length} (${esc(netDomains.slice(0, 6).join(', '))}${netDomains.length > 6 ? '…' : ''})</span>`;
    const coldText = r.runtime.coldStartMs != null ? `${r.runtime.coldStartMs} ms` : '—';
    const ramDetail = p.idleMemoryMB != null
      ? `${p.idleMemoryMB} MB (${r.runtime.idleFootprintBytes != null ? 'phys_footprint' : 'rss'}, ${r.runtime.sampleDurationSec ?? 0}s idle)`
      : 'VM pending';

    return `<tr class="data-row" tabindex="0" data-app="${esc(app.id)}" data-cat="${esc(category.id)}" data-search="${esc(searchBlob)}" data-size="${r.bundle.logicalBytes}" data-caps="${p.capabilityCount}" data-tel="${r.bundle.staticTelemetrySdks.length}" data-ram="${p.idleMemoryMB ?? 999999}" data-pareto="${p.isParetoOptimal ? '1' : '0'}" data-native="${isNative ? '1' : '0'}" data-free="${isFree ? '1' : '0'}">
      <td class="col-app">
        <span class="dot ${p.isParetoOptimal ? 'dot-good' : 'dot-dim'}" title="${p.isParetoOptimal ? 'Pareto optimal' : `Dominated by ${esc(p.dominatedBy.join(', '))}`}"></span>
        <span class="app-title">${esc(app.name)}</span>
        <span class="ver">${esc(r.bundle.shortVersion ?? r.bundle.version ?? '')}</span>
      </td>
      <td class="num mono">${fmtSizeMB(r.bundle.logicalBytes)}</td>
      <td class="tone-${stack.tone}">${esc(stack.label)}</td>
      <td class="mono">${telText}</td>
      <td class="num mono">${p.idleMemoryMB != null ? `${p.idleMemoryMB} MB` : '<span class="muted">—</span>'}</td>
      <td class="num mono">${p.capabilityCount}/${p.capabilityTotal}</td>
      <td class="muted">${esc(app.priceNote)}</td>
      <td class="num act-cell">
        ${installCmd ? `<button class="act-btn" data-copy="${esc(installCmd)}" title="Copy Homebrew install command">brew</button>` : ''}
        <a class="act-link" href="${esc(app.website)}" target="_blank" rel="noreferrer" title="Official site">↗</a>
      </td>
    </tr>
    <tr class="detail-row" data-detail-for="${esc(app.id)}" hidden>
      <td colspan="8">
        <div class="xray">
          <div class="xray-grid">
            <div><span class="k">Bundle ID</span><span class="v mono">${esc(r.bundle.bundleId ?? '—')}</span></div>
            <div><span class="k">Files / Arch</span><span class="v mono">${r.bundle.fileCount.toLocaleString()} files · ${esc(r.bundle.arch)} · min macOS ${esc(r.bundle.minMacOS ?? '—')}</span></div>
            <div><span class="k">Signing</span><span class="v">${r.bundle.codeSigned ? 'Signed' : 'Unsigned'} · hardened=${r.bundle.hardenedRuntime} · sandbox=${r.bundle.sandboxed} · daemon=${r.bundle.isAgentDaemon}</span></div>
            <div><span class="k">Idle RAM</span><span class="v mono">${esc(ramDetail)}</span></div>
            <div><span class="k">Cold Start</span><span class="v mono">${esc(coldText)}</span></div>
            <div><span class="k">Outbound Net</span><span class="v mono">${netText}</span></div>
            <div><span class="k">Auto-updater</span><span class="v">${r.bundle.autoUpdaters.length ? esc(r.bundle.autoUpdaters.join(', ')) : 'None'}</span></div>
            <div><span class="k">Stack Evidence</span><span class="v mono">${esc(r.bundle.stackEvidence.join(', ') || '—')}</span></div>
            <div><span class="k">Authority</span><span class="v">${esc(r.bundle.signerAuthority ?? '—')}</span></div>
            <div class="span-2"><span class="k">Frameworks</span><span class="v mono">${esc(r.bundle.embeddedFrameworks.length > 0 ? r.bundle.embeddedFrameworks.join(', ') : 'None (zero bundled third-party frameworks)')}</span></div>
            <div class="span-2"><span class="k">Capabilities</span><span class="v cap-list">${capDetail}</span></div>
          </div>
          <div class="xray-foot">
            <span class="muted">Measured ${esc(r.measuredAt.slice(0, 10))} · ${esc(r.mode)} · macOS ${esc(r.hostMacOS)} (${esc(r.hostArch)})</span>
            <a class="ext-link" href="${esc(app.website)}" target="_blank" rel="noreferrer">${esc(app.website.replace(/^https?:\/\//, ''))} ↗</a>
          </div>
        </div>
      </td>
    </tr>`;
  }).join('');

  const pendingHtml = pendingApps.length
    ? `<details class="pending-fold">
        <summary>Queued for VM assay (${pendingApps.length})</summary>
        <div class="pending-list">${pendingApps.map((a) => `<span>${esc(a.name)}</span>`).join('')}</div>
      </details>`
    : '';

  return `<section class="cat-pane" data-cat="${esc(category.id)}" ${isFirst ? '' : 'hidden'}>
    <div class="view-table">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th data-sort="name">App</th>
              <th class="num sortable active" data-sort="size">Disk</th>
              <th>Stack</th>
              <th class="sortable" data-sort="tel">Telemetry</th>
              <th class="num sortable" data-sort="ram">Idle RAM</th>
              <th class="num sortable" data-sort="caps">Caps</th>
              <th>Pricing</th>
              <th class="num">Install</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${pendingHtml}
    </div>
    <div class="view-pareto" hidden>
      ${renderParetoSvg(pareto)}
    </div>
  </section>`;
}

export async function buildStaticSite(repoRoot: string): Promise<{
  htmlPath: string;
  dataPath: string;
  htmlBytes: number;
  measuredApps: number;
  totalApps: number;
}> {
  const categories = await loadCategories(repoRoot);
  const panes: string[] = [];
  const dataPayload: unknown[] = [];
  let measuredApps = 0;
  let totalApps = 0;

  categories.forEach((cat, idx) => {
    void idx;
  });

  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i]!;
    const apps = await loadAppsForCategory(repoRoot, cat.id);
    const reports = await loadReportsForCategory(repoRoot, cat.id);
    const pareto = computeParetoFrontier(cat, apps, reports);
    totalApps += apps.length;
    measuredApps += reports.size;
    panes.push(renderCategoryHtml(cat, apps, reports, i === 0));
    dataPayload.push({
      category: cat,
      apps,
      reports: Object.fromEntries(reports),
      pareto,
    });
  }

  const catTabs = categories
    .map((c, i) => {
      const count = (dataPayload[i] as { reports: Record<string, unknown> })?.reports
        ? Object.keys((dataPayload[i] as { reports: Record<string, unknown> }).reports).length
        : 0;
      return `<button class="tab-btn ${i === 0 ? 'on' : ''}" data-cat-tab="${esc(c.id)}">${esc(c.name)} <span class="tab-n">${count}</span></button>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>assay — Live macOS Software Finder</title>
<style>
  :root[data-theme="dark"] {
    --bg: #0f1014;
    --surface: #15171d;
    --surface-2: #1b1e26;
    --hover: #1e212b;
    --grid: #222530;
    --text: #e6e8ee;
    --muted: #7f8494;
    --good: #34c78a;
    --warn: #d97777;
  }
  :root[data-theme="light"] {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-2: #eef0f4;
    --hover: #f1f3f7;
    --grid: #e4e7ee;
    --text: #14161c;
    --muted: #6c7282;
    --good: #16935f;
    --warn: #c44747;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--bg); color: var(--text); font: 13.5px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif; -webkit-font-smoothing: antialiased; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
  .muted { color: var(--muted); }
  .tone-good { color: var(--good); }
  .tone-warn { color: var(--warn); }
  .tone-muted { color: var(--muted); }

  .bar { position: sticky; top: 0; z-index: 10; background: var(--surface); }
  .bar-top { max-width: 1120px; margin: 0 auto; display: flex; align-items: center; gap: 12px; padding: 10px 20px 6px; }
  .bar-cats { max-width: 1120px; margin: 0 auto; display: flex; align-items: center; gap: 4px; padding: 0 20px 8px; overflow-x: auto; scrollbar-width: none; }
  .bar-cats::-webkit-scrollbar { display: none; }
  .brand { font-weight: 650; font-size: 14px; letter-spacing: -0.02em; }
  .stat-line { font-size: 12px; color: var(--muted); }
  .tab-btn, .mode-btn, .theme-btn, .act-btn {
    appearance: none; border: none; background: transparent; color: var(--muted);
    font: inherit; font-size: 12.5px; padding: 5px 10px; border-radius: 6px; cursor: pointer; white-space: nowrap;
  }
  .tab-n { font-size: 11px; opacity: 0.65; margin-left: 2px; font-variant-numeric: tabular-nums; }
  .tab-btn:hover, .mode-btn:hover, .theme-btn:hover { color: var(--text); background: var(--hover); }
  .tab-btn.on, .mode-btn.on { color: var(--text); background: var(--surface-2); font-weight: 500; }

  .search {
    flex: 1 1 200px; max-width: 320px; margin-left: auto;
    appearance: none; border: none; outline: none;
    background: var(--surface-2); color: var(--text);
    padding: 6px 11px; border-radius: 6px; font: inherit; font-size: 12.5px;
  }
  .search::placeholder { color: var(--muted); }
  .search:focus { outline: none; background: var(--hover); }

  .controls { display: flex; align-items: center; gap: 4px; }
  .shell { max-width: 1120px; margin: 0 auto; padding: 16px 20px 64px; }

  .table-wrap { background: var(--surface); border-radius: 8px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th {
    text-align: left; font-weight: 500; font-size: 12px; color: var(--muted);
    padding: 10px 14px; background: var(--surface); user-select: none; white-space: nowrap;
  }
  th.sortable { cursor: pointer; }
  th.sortable:hover, th.sortable.active { color: var(--text); }
  td { padding: 10px 14px; vertical-align: middle; white-space: nowrap; }
  .num { text-align: right; }

  .data-row { cursor: pointer; background: var(--surface); }
  .data-row:hover { background: var(--hover); }
  .data-row:focus { outline: none; background: var(--hover); }
  .data-row.open { background: var(--surface-2); }

  .col-app { display: flex; align-items: center; gap: 8px; }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; }
  .dot-good { background: var(--good); }
  .dot-dim { background: var(--grid); }
  .app-title { font-weight: 550; color: var(--text); }
  .ver { font-size: 11.5px; color: var(--muted); }

  .act-cell { display: flex; justify-content: flex-end; align-items: center; gap: 4px; }
  .act-btn, .act-link { background: var(--surface-2); color: var(--text); padding: 4px 8px; font-size: 11.5px; border-radius: 6px; text-decoration: none; line-height: 1.3; }
  .act-btn:hover, .act-link:hover { background: var(--grid); }
  .filter-bar { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
  .flt-btn { appearance: none; border: none; background: transparent; color: var(--muted); font: inherit; font-size: 12px; padding: 4px 9px; border-radius: 6px; cursor: pointer; }
  .flt-btn:hover { color: var(--text); background: var(--surface); }
  .flt-btn.on { color: var(--text); background: var(--surface-2); font-weight: 500; }
  .flt-note { margin-left: auto; font-size: 12px; color: var(--muted); }

  .detail-row td { padding: 0; white-space: normal; background: var(--surface-2); }
  .xray { padding: 14px 18px 14px 28px; }
  .xray-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 20px; }
  .xray-grid .span-2 { grid-column: span 2; }
  .k { display: inline-block; width: 96px; font-size: 12px; color: var(--muted); vertical-align: top; }
  .v { font-size: 12.5px; color: var(--text); word-break: break-word; }
  .cap-list { display: inline-flex; flex-wrap: wrap; gap: 6px 12px; }
  .cap-item.on { color: var(--text); }
  .cap-item.off { color: var(--muted); opacity: 0.55; }
  .xray-foot { margin-top: 12px; display: flex; justify-content: space-between; align-items: center; font-size: 12px; gap: 12px; flex-wrap: wrap; }
  .ext-link { color: var(--text); text-decoration: none; padding: 2px 6px; border-radius: 4px; background: var(--surface); }
  .ext-link:hover { text-decoration: underline; }

  .pareto-svg { width: 100%; height: auto; background: var(--surface); border-radius: 8px; display: block; }
  .pending-fold { margin-top: 12px; font-size: 12px; color: var(--muted); }
  .pending-fold summary { cursor: pointer; padding: 6px 4px; list-style: none; }
  .pending-fold summary::-webkit-details-marker { display: none; }
  .pending-list { display: flex; flex-wrap: wrap; gap: 8px; padding: 6px 4px; }
  .pending-list span { background: var(--surface); padding: 3px 8px; border-radius: 5px; }

  @media (max-width: 680px) {
    html, body { font-size: 14.5px; }
    .search { max-width: none; margin-left: 0; order: 3; flex-basis: 100%; }
    .xray-grid { grid-template-columns: 1fr; }
    .xray-grid .span-2 { grid-column: span 1; }
  }
</style>
</head>
<body>
<nav class="bar">
  <div class="bar-top">
    <span class="brand">assay</span>
    <span class="stat-line mono">${measuredApps}/${totalApps} measured · ${categories.length} categories</span>
    <input class="search" id="q" type="search" placeholder="Find app, stack, or SDK... (/)" autocomplete="off"/>
    <div class="controls">
      <button class="mode-btn on" data-mode="table">Table</button>
      <button class="mode-btn" data-mode="pareto">Pareto</button>
      <button class="theme-btn" id="themeBtn" title="Toggle theme">◐</button>
    </div>
  </div>
  <div class="bar-cats">${catTabs}</div>
</nav>
<main class="shell">
  <div class="filter-bar">
    <button class="flt-btn on" data-flt="all">All</button>
    <button class="flt-btn" data-flt="pareto">Pareto picks</button>
    <button class="flt-btn" data-flt="native">Native</button>
    <button class="flt-btn" data-flt="clean">0 telemetry</button>
    <button class="flt-btn" data-flt="free">Free / OSS</button>
    <span class="flt-note">Click any row for X-Ray · <span class="tone-good">●</span> Pareto frontier</span>
  </div>
  ${panes.join('\n')}
</main>
<script>
const root = document.documentElement;
document.getElementById('themeBtn').addEventListener('click', () => {
  root.setAttribute('data-theme', root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
});

const q = document.getElementById('q');
let activeFilter = 'all';
let activeCat = document.querySelector('[data-cat-tab].on')?.dataset.catTab || '';

function setActiveCat(id) {
  activeCat = id;
  document.querySelectorAll('[data-cat-tab]').forEach(b => b.classList.toggle('on', b.dataset.catTab === id));
  document.querySelectorAll('.cat-pane').forEach(p => { p.hidden = p.dataset.cat !== id; });
}

function applyFilters() {
  const t = q.value.trim().toLowerCase();
  const counts = {};
  document.querySelectorAll('.data-row').forEach(row => {
    const textOk = !t || (row.dataset.search || '').includes(t);
    const fltOk = activeFilter === 'all'
      || (activeFilter === 'pareto' && row.dataset.pareto === '1')
      || (activeFilter === 'native' && row.dataset.native === '1')
      || (activeFilter === 'clean' && row.dataset.tel === '0')
      || (activeFilter === 'free' && row.dataset.free === '1');
    const match = textOk && fltOk;
    row.hidden = !match;
    const cat = row.dataset.cat || '';
    if (match) counts[cat] = (counts[cat] || 0) + 1;
    const det = document.querySelector('.detail-row[data-detail-for="' + row.dataset.app + '"]');
    if (det && !match) { det.hidden = true; row.classList.remove('open'); }
  });
  let firstMatchCat = null;
  document.querySelectorAll('[data-cat-tab]').forEach(btn => {
    const id = btn.dataset.catTab;
    const c = counts[id] || 0;
    const badge = btn.querySelector('.tab-n');
    if (badge) badge.textContent = String(c);
    if (c > 0 && !firstMatchCat) firstMatchCat = id;
  });
  if ((t || activeFilter !== 'all') && (counts[activeCat] || 0) === 0 && firstMatchCat) {
    setActiveCat(firstMatchCat);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== q) { e.preventDefault(); q.focus(); }
  if (e.key === 'Escape' && document.activeElement === q) { q.value = ''; q.blur(); applyFilters(); }
});
q.addEventListener('input', applyFilters);

document.querySelectorAll('[data-flt]').forEach(btn => {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.flt;
    document.querySelectorAll('[data-flt]').forEach(b => b.classList.toggle('on', b === btn));
    applyFilters();
  });
});

document.querySelectorAll('.data-row').forEach(row => {
  const toggle = () => {
    const det = document.querySelector('.detail-row[data-detail-for="' + row.dataset.app + '"]');
    if (!det) return;
    const open = det.hidden;
    det.hidden = !open;
    row.classList.toggle('open', open);
  };
  row.addEventListener('click', (e) => {
    if (e.target.closest('.act-btn, .act-link')) return;
    toggle();
  });
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
});

document.querySelectorAll('.act-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const val = btn.dataset.copy || '';
    navigator.clipboard?.writeText(val);
    const prev = btn.textContent;
    btn.textContent = 'copied';
    setTimeout(() => btn.textContent = prev, 1000);
  });
});

document.querySelectorAll('[data-mode]').forEach(btn => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b === btn));
    document.querySelectorAll('.cat-pane').forEach(p => {
      p.querySelector('.view-table').hidden = mode !== 'table';
      p.querySelector('.view-pareto').hidden = mode !== 'pareto';
    });
  });
});

document.querySelectorAll('[data-cat-tab]').forEach(btn => {
  btn.addEventListener('click', () => setActiveCat(btn.dataset.catTab));
});

document.querySelectorAll('th.sortable').forEach(th => {
  let asc = th.dataset.sort !== 'caps';
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    const tbody = th.closest('table').querySelector('tbody');
    th.closest('tr').querySelectorAll('th.sortable').forEach(h => h.classList.remove('active'));
    th.classList.add('active');
    const pairs = Array.from(tbody.querySelectorAll('.data-row')).map(row => [
      row,
      tbody.querySelector('.detail-row[data-detail-for="' + row.dataset.app + '"]')
    ]);
    pairs.sort((a, b) => {
      const av = Number(a[0].dataset[key] || 0);
      const bv = Number(b[0].dataset[key] || 0);
      return asc ? av - bv : bv - av;
    });
    asc = !asc;
    pairs.forEach(([r, d]) => { tbody.appendChild(r); if (d) tbody.appendChild(d); });
  });
});
</script>
</body>
</html>`;

  const distDir = join(repoRoot, 'dist');
  await mkdir(distDir, { recursive: true });
  const htmlPath = join(distDir, 'index.html');
  const dataPath = join(distDir, 'data.json');
  await writeFile(htmlPath, html, 'utf8');
  await writeFile(dataPath, `${JSON.stringify(dataPayload, null, 2)}\n`, 'utf8');

  return {
    htmlPath,
    dataPath,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
    measuredApps,
    totalApps,
  };
}
