#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pc from 'picocolors';
import { runMcpStdioServer } from './mcp/server.ts';
import { inspectAppBundle } from './probes/bundle.ts';
import { fetchAndExtractCaskApp, withCaskAppBundle } from './probes/fetch.ts';
import { appIconKey, ensureAppIcon, extractAppIconWebp, extractSiteIconWebp } from './probes/icon.ts';
import { emptyRuntimeAudit } from './probes/runtime.ts';
import { probeEcosystemSignals } from './probes/signals.ts';
import { EphemeralMacVmSession } from './probes/vm.ts';
import { buildRecallRecords, recommendFromRecords } from './recall/engine.ts';
import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
  loadSignals,
  validateRegistry,
} from './registry/loader.ts';
import type { AppSpec, AssayReport, CategorySpec, RuntimeStack, StaticBundleAudit } from './schema/types.ts';
import { computeParetoFrontier } from './scoring/pareto.ts';
import { buildStaticSite } from './site/generate.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS_DIR = join(REPO_ROOT, 'assets', 'icons');
const CACHE_ROOT = '/tmp/assay-cache';
const CACHE_APPS_DIR = join(CACHE_ROOT, 'apps');

function fmtSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(2)} MB`;
}

function fmtStack(stack: RuntimeStack): string {
  switch (stack) {
    case 'native-swift-objc': return pc.green('Native Swift/AppKit');
    case 'native-rust': return pc.green('Native Rust');
    case 'tauri': return pc.cyan('Tauri');
    case 'qt': return pc.yellow('Qt / C++');
    case 'electron': return pc.red('Electron');
    case 'chromium-cef': return pc.red('Chromium');
    case 'gecko': return pc.yellow('Gecko / C++');
    case 'jvm': return pc.red('JVM');
    case 'dotnet': return pc.yellow('.NET');
    case 'flutter': return pc.yellow('Flutter');
    case 'catalyst': return pc.yellow('Catalyst');
    default: return pc.dim('Unknown');
  }
}

async function hostMacOSVersion(): Promise<string> {
  const proc = Bun.spawn(['sw_vers', '-productVersion'], { stdout: 'pipe' });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return text.trim() || 'unknown';
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

async function stageAppForVm(appId: string, hostPath: string): Promise<string> {
  if (hostPath.startsWith('/System/') || hostPath.startsWith('/Applications/')) {
    return hostPath;
  }
  if (hostPath.startsWith(`${CACHE_APPS_DIR}/`)) {
    const strip = Bun.spawn(['xattr', '-dr', 'com.apple.quarantine', hostPath], { stdout: 'ignore', stderr: 'ignore' });
    await strip.exited;
    return hostPath;
  }
  await mkdir(CACHE_APPS_DIR, { recursive: true });
  const staged = join(CACHE_APPS_DIR, `${appId}.app`);
  await rm(staged, { recursive: true, force: true });
  const proc = Bun.spawn(['ditto', hostPath, staged], { stdout: 'ignore', stderr: 'ignore' });
  await proc.exited;
  const strip = Bun.spawn(['xattr', '-dr', 'com.apple.quarantine', staged], { stdout: 'ignore', stderr: 'ignore' });
  await strip.exited;
  return staged;
}

async function cmdInspect(appPath: string, asJson: boolean, iconOutPath?: string): Promise<void> {
  const resolved = resolve(appPath);
  if (!existsSync(resolved)) {
    console.error(`${pc.bold(pc.red('Not found'))} ${pc.yellow(resolved)}`);
    process.exit(1);
  }
  const audit = await inspectAppBundle(resolved);
  const iconExtracted = iconOutPath ? await extractAppIconWebp(resolved, resolve(iconOutPath)) : undefined;
  if (asJson) {
    console.log(JSON.stringify(iconOutPath ? { ...audit, iconOutPath: resolve(iconOutPath), iconExtracted } : audit, null, 2));
    return;
  }

  const name = resolved.split('/').pop() ?? resolved;
  const ver = audit.shortVersion ?? audit.version ?? '—';
  const telSummary = audit.staticTelemetrySdks.length === 0
    ? pc.green('0 static telemetry SDKs')
    : pc.red(`${audit.staticTelemetrySdks.length} detected (${audit.staticTelemetrySdks.join(', ')})`);

  console.log(`${pc.bold(pc.magenta('assay'))} ${pc.bold(name)} ${pc.dim(`v${ver}`)}`);
  console.log(`  Bundle ID      ${audit.bundleId ?? pc.dim('none')}`);
  console.log(`  Disk weight    ${pc.green(fmtSize(audit.logicalBytes))} ${pc.dim(`(${audit.fileCount.toLocaleString()} files, physical ${fmtSize(audit.physicalBytes)})`)}`);
  console.log(`  Stack          ${fmtStack(audit.runtimeStack)} ${audit.stackEvidence.length ? pc.dim(`[${audit.stackEvidence.join(', ')}]`) : ''}`);
  console.log(`  Architecture   ${audit.arch} ${pc.dim(`(min macOS ${audit.minMacOS ?? '—'}, daemon=${audit.isAgentDaemon})`)}`);
  console.log(`  Signing        ${audit.codeSigned ? pc.green('Signed') : pc.yellow('Unsigned')} ${pc.dim(`hardened=${audit.hardenedRuntime} sandbox=${audit.sandboxed}`)}`);
  if (audit.signerAuthority) {
    console.log(`  Authority      ${pc.dim(audit.signerAuthority)}`);
  }
  console.log(`  Telemetry      ${telSummary}`);
  if (audit.autoUpdaters.length > 0) {
    console.log(`  Auto-updater   ${pc.dim(audit.autoUpdaters.join(', '))}`);
  }
  if (iconOutPath) {
    console.log(`  Icon           ${iconExtracted ? pc.green(resolve(iconOutPath)) : pc.yellow('unavailable')}`);
  }
}

async function cmdValidate(): Promise<void> {
  const res = await validateRegistry(REPO_ROOT);
  if (res.errors.length > 0) {
    console.error(`${pc.bold(pc.red('Registry invalid'))}`);
    for (const err of res.errors) {
      console.error(`  ✗ ${err}`);
    }
    process.exit(1);
  }
  console.log(`${pc.bold(pc.magenta('assay'))} ${pc.green('✓')} Validated ${res.categories} categories, ${res.apps} apps`);
}

async function loadMeasuredByCask(): Promise<Map<string, AssayReport>> {
  const byCask = new Map<string, AssayReport>();
  const categories = await loadCategories(REPO_ROOT);
  for (const cat of categories) {
    const [apps, reports] = await Promise.all([
      loadAppsForCategory(REPO_ROOT, cat.id),
      loadReportsForCategory(REPO_ROOT, cat.id),
    ]);
    for (const app of apps) {
      const rep = reports.get(app.id);
      if (!rep) continue;
      const key = app.install.brewCask ? `cask:${app.install.brewCask}` : app.install.localPaths?.[0] ? `path:${app.install.localPaths[0]}` : null;
      if (!key) continue;
      const prev = byCask.get(key);
      if (!prev || (!prev.runtime.measuredInVm && rep.runtime.measuredInVm)) {
        byCask.set(key, rep);
      }
    }
  }
  return byCask;
}

async function runCategory(
  category: CategorySpec,
  opts: {
    fetchCasks: boolean;
    useVm: boolean;
    force: boolean;
    refreshStatic: boolean;
    localOnly: boolean;
    appFilter?: Set<string>;
    concurrency: number;
    sharedVms?: EphemeralMacVmSession[];
    cleanCacheAfter: boolean;
    globalMeasured?: Map<string, AssayReport>;
  }
): Promise<void> {
  const apps = await loadAppsForCategory(REPO_ROOT, category.id);
  const existingReports = await loadReportsForCategory(REPO_ROOT, category.id);
  const outDir = join(REPO_ROOT, 'results', category.id);
  await mkdir(outDir, { recursive: true });
  const macVer = await hostMacOSVersion();

  console.log(`${pc.bold(pc.magenta('assay'))} ${category.name} (${apps.length} apps, fetch=${opts.fetchCasks}, vm=${opts.useVm})`);

  interface PreparedApp {
    app: AppSpec;
    appPath: string;
    bundle: StaticBundleAudit;
    isCachedExtract: boolean;
  }

  const prepared: PreparedApp[] = [];
  const toRun = apps.filter((app) => {
    if (opts.appFilter && !opts.appFilter.has(app.id)) return false;
    if (opts.localOnly) {
      const hasLocal = (app.install.localPaths ?? []).some((p) => existsSync(p));
      if (!hasLocal) return false;
    }
    if (opts.force) return true;
    const prev = existingReports.get(app.id);
    if (!prev) return true;
    if (opts.useVm && !prev.runtime.measuredInVm) return true;
    if (opts.refreshStatic && !prev.runtime.measuredInVm) return true;
    return false;
  });

  if (toRun.length === 0) {
    console.log(`  ${pc.dim('All apps already measured (use --force to re-run)')}`);
    return;
  }

  // Phase 1: Parallel fetch + static X-ray on host (saturates M4 Max cores, zero host app mutation).
  await runPool(toRun, opts.concurrency, async (app) => {
    const dedupKey = app.install.brewCask
      ? `cask:${app.install.brewCask}`
      : app.install.localPaths?.[0]
        ? `path:${app.install.localPaths[0]}`
        : null;
    const cachedReport = !opts.force && !opts.refreshStatic && dedupKey ? opts.globalMeasured?.get(dedupKey) : undefined;
    if (cachedReport && (!opts.useVm || cachedReport.runtime.measuredInVm)) {
      const cloned: AssayReport = {
        ...cachedReport,
        appId: app.id,
        category: category.id,
        categoryMetrics: Object.fromEntries(category.metrics.map((m) => [m.id, null])),
      };
      await writeFile(join(outDir, `${app.id}.json`), `${JSON.stringify(cloned, null, 2)}\n`, 'utf8');
      return;
    }

    const localPath = (app.install.localPaths ?? []).find((p) => existsSync(p));
    try {
      let bundle: StaticBundleAudit;
      let vmReadyPath = localPath ?? '';

      if (!opts.useVm && !localPath && opts.fetchCasks && app.install.brewCask) {
        // Zero-copy in-place X-Ray directly on mounted DMG / extracted archive (3-5x faster, minimal disk).
        bundle = await withCaskAppBundle(
          app.id,
          app.install.brewCask,
          async (extractedPath) => {
            const audit = await inspectAppBundle(extractedPath);
            await ensureAppIcon({
              appPath: extractedPath,
              website: app.website,
              outWebpPath: join(ICONS_DIR, `${appIconKey(app)}.webp`),
              force: opts.force,
              allowSiteFallback: true,
            }).catch(() => {});
            // Store logical cache label with the real resolved `.app` bundle name rather than
            // an ephemeral temp mount path so installer/uninstaller regressions stay visible.
            return { ...audit, appPath: `/Applications/${basename(extractedPath)} (cask:${app.install.brewCask})` };
          },
          CACHE_ROOT
        );
      } else {
        let targetPath: string | null = localPath ?? null;
        if (!targetPath && opts.fetchCasks && app.install.brewCask) {
          targetPath = await fetchAndExtractCaskApp(app.id, app.install.brewCask, CACHE_ROOT);
        }
        if (!targetPath) {
          if (!opts.localOnly) {
            await ensureAppIcon({
              website: app.website,
              outWebpPath: join(ICONS_DIR, `${appIconKey(app)}.webp`),
              force: opts.force,
              allowSiteFallback: true,
            }).catch(() => {});
          }
          console.log(`  ${pc.dim('○')} ${app.name.padEnd(20)} ${pc.dim('not available locally')}`);
          return;
        }
        bundle = await inspectAppBundle(targetPath);
        await ensureAppIcon({
          appPath: targetPath,
          website: app.website,
          outWebpPath: join(ICONS_DIR, `${appIconKey(app)}.webp`),
          force: opts.force,
          allowSiteFallback: !opts.localOnly,
        }).catch(() => {});
        vmReadyPath = opts.useVm ? await stageAppForVm(app.id, targetPath) : targetPath;
        prepared.push({ app, appPath: vmReadyPath, bundle, isCachedExtract: !localPath });
      }

      // Always persist the real static X-ray immediately so an interrupted VM run
      // never discards already-computed bundle audits.
      const prev = existingReports.get(app.id);
      if (!opts.useVm || !prev || opts.force) {
        const report: AssayReport = {
          schemaVersion: 1,
          appId: app.id,
          category: category.id,
          measuredAt: new Date().toISOString(),
          hostArch: process.arch,
          hostMacOS: macVer,
          mode: 'local-static',
          bundle,
          runtime: emptyRuntimeAudit(),
          categoryMetrics: Object.fromEntries(category.metrics.map((m) => [m.id, null])),
        };
        await writeFile(join(outDir, `${app.id}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        if (dedupKey) opts.globalMeasured?.set(dedupKey, report);
      }

      if (!opts.useVm) {
        const tel = bundle.staticTelemetrySdks.length === 0
          ? pc.green('0 SDKs')
          : pc.red(`${bundle.staticTelemetrySdks.length} SDKs`);
        console.log(
          `  ${pc.green('✓')} ${app.name.padEnd(20)} ${fmtSize(bundle.logicalBytes).padStart(9)}  ${fmtStack(bundle.runtimeStack).padEnd(22)} ${tel}`
        );
      }
    } catch (err) {
      if (!opts.localOnly) {
        await ensureAppIcon({
          website: app.website,
          outWebpPath: join(ICONS_DIR, `${appIconKey(app)}.webp`),
          allowSiteFallback: true,
        }).catch(() => {});
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`  ${pc.yellow('✗')} ${app.name.padEnd(20)} ${pc.dim(msg.slice(0, 80))}`);
    }
  });

  // Phase 2: Ephemeral Tart VM runtime probes (reuses shared VM pool across categories).
  if (opts.useVm && prepared.length > 0 && opts.sharedVms && opts.sharedVms.length > 0) {
    let cursor = 0;
    await Promise.all(
      opts.sharedVms.map(async (vm) => {
        while (true) {
          const idx = cursor++;
          if (idx >= prepared.length) break;
          const item = prepared[idx]!;
          try {
            const runtime = await vm.measureRuntime(item.appPath);
            const hasValidRam = (runtime.idleFootprintBytes ?? runtime.idleRssBytes) != null;
            if (!hasValidRam) {
              console.log(
                `  ${pc.yellow('~')} ${item.app.name.padEnd(20)} ${fmtSize(item.bundle.logicalBytes).padStart(9)}  ${pc.dim('exited/headless-blocked in VM (kept static)')}`
              );
              continue;
            }
            const report: AssayReport = {
              schemaVersion: 1,
              appId: item.app.id,
              category: category.id,
              measuredAt: new Date().toISOString(),
              hostArch: vm.vmArch,
              hostMacOS: vm.vmMacOS,
              mode: 'vm-full',
              bundle: item.bundle,
              runtime,
              categoryMetrics: Object.fromEntries(category.metrics.map((m) => [m.id, null])),
            };
            await writeFile(join(outDir, `${item.app.id}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
            const dedupKey = item.app.install.brewCask
              ? `cask:${item.app.install.brewCask}`
              : item.app.install.localPaths?.[0]
                ? `path:${item.app.install.localPaths[0]}`
                : null;
            if (dedupKey) opts.globalMeasured?.set(dedupKey, report);
            const ramBytes = runtime.idleFootprintBytes ?? runtime.idleRssBytes;
            const ramStr = ramBytes != null ? fmtSize(ramBytes).padStart(9) : pc.dim('        —');
            const domCount = runtime.outboundDomains?.length ?? 0;
            const tel = item.bundle.staticTelemetrySdks.length === 0
              ? pc.green('0 SDKs')
              : pc.red(`${item.bundle.staticTelemetrySdks.length} SDKs`);
            const net = domCount === 0 ? pc.green('0 net') : pc.yellow(`${domCount} net`);
            console.log(
              `  ${pc.green('✓')} ${item.app.name.padEnd(20)} ${fmtSize(item.bundle.logicalBytes).padStart(9)}  ${ramStr}  ${fmtStack(item.bundle.runtimeStack).padEnd(22)} ${tel} · ${net}`
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
            console.log(
              `  ${pc.yellow('~')} ${item.app.name.padEnd(20)} ${fmtSize(item.bundle.logicalBytes).padStart(9)}  ${pc.dim(`static-only (${msg?.slice(0, 48)})`)}`
            );
          }
        }
      })
    );
  }

  if (opts.cleanCacheAfter) {
    // Remove only children inside CACHE_APPS_DIR so the VirtioFS directory inode
    // stays valid for the shared running VM pool across categories.
    const entries = await readdir(CACHE_APPS_DIR).catch(() => [] as string[]);
    await Promise.all(entries.map((e) => rm(join(CACHE_APPS_DIR, e), { recursive: true, force: true }).catch(() => {})));
  }

  const reports = await loadReportsForCategory(REPO_ROOT, category.id);
  const pareto = computeParetoFrontier(category, apps, reports);
  const winners = pareto.filter((p) => p.isParetoOptimal).map((p) => p.name);
  console.log(`  ${pc.dim(`Measured ${reports.size}/${apps.length} · Pareto:`)} ${pc.green(winners.join(', ') || 'none')}`);
}

async function cmdRun(target: string, flags: Set<string>): Promise<void> {
  const categories = await loadCategories(REPO_ROOT);
  const selected = target === 'all'
    ? categories
    : categories.filter((c) => c.id === target);

  if (selected.length === 0) {
    console.error(`${pc.bold(pc.red('Unknown category'))} ${target}`);
    process.exit(1);
  }

  const useVm = flags.has('--vm');
  const localOnly = flags.has('--local-only');
  const fetchCasks = !localOnly && (flags.has('--fetch') || useVm);
  const force = flags.has('--force');
  const refreshStatic = flags.has('--refresh-static');
  const vmCount = flags.has('--vm2') ? 2 : 1;
  const concArg = Array.from(flags).find((f) => f.startsWith('--concurrency='));
  const concurrency = Math.max(1, Math.min(16, Number(concArg?.slice('--concurrency='.length) ?? '4') || 4));
  const catFilterArg = Array.from(flags).find((f) => f.startsWith('--categories='));
  const appsFilterArg = Array.from(flags).find((f) => f.startsWith('--apps='));
  const appFilter = appsFilterArg
    ? new Set(appsFilterArg.slice('--apps='.length).split(',').map((s) => s.trim()).filter(Boolean))
    : undefined;
  let filtered = catFilterArg
    ? selected.filter((c) => new Set(catFilterArg.slice('--categories='.length).split(',')).has(c.id))
    : selected;
  const shardArg = Array.from(flags).find((f) => f.startsWith('--shard='));
  if (shardArg) {
    const [idxStr, totalStr] = shardArg.slice('--shard='.length).split('/');
    const shardIdx = Number(idxStr);
    const shardTotal = Number(totalStr);
    if (!Number.isInteger(shardIdx) || !Number.isInteger(shardTotal) || shardTotal < 1 || shardIdx < 0 || shardIdx >= shardTotal) {
      console.error(`${pc.bold(pc.red('Invalid --shard'))} ${shardArg} (expected e.g. --shard=0/10)`);
      process.exit(1);
    }
    filtered = filtered.filter((_, i) => i % shardTotal === shardIdx);
  }

  // Boot the ephemeral Tart VM pool ONCE and reuse across all selected categories
  // so multi-category runs pay the macOS boot cost only once.
  const allVms: EphemeralMacVmSession[] = [];
  const activeVms: EphemeralMacVmSession[] = [];
  if (useVm) {
    await mkdir(CACHE_APPS_DIR, { recursive: true });
    for (let i = 0; i < Math.min(2, Math.max(1, vmCount)); i++) {
      allVms.push(
        new EphemeralMacVmSession({
          baseVm: 'mac-test',
          settleSeconds: 8,
          cacheAppsDir: CACHE_APPS_DIR,
          slotId: `v${i + 1}`,
          slotIndex: i,
        })
      );
    }
    console.log(`${pc.bold(pc.magenta('assay'))} ${pc.dim(`Booting ${allVms.length} throwaway Tart VM(s)...`)}`);
    const startResults = await Promise.allSettled(
      allVms.map(async (vm, idx) => {
        if (idx > 0) await Bun.sleep(idx * 4000);
        await vm.start();
        return vm;
      })
    );
    for (const res of startResults) {
      if (res.status === 'fulfilled') {
        activeVms.push(res.value);
      } else {
        const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
        console.log(`  ${pc.yellow('!')} ${pc.dim(`VM slot failed to boot (${msg.slice(0, 80)})`)}`);
      }
    }
    if (activeVms.length === 0) {
      await Promise.all(allVms.map((vm) => vm.close()));
      throw new Error('All ephemeral Tart VMs failed to boot');
    }
    console.log(`${pc.bold(pc.magenta('assay'))} ${pc.green('✓')} ${activeVms.length} VM(s) ready`);
  }

  const globalMeasured = await loadMeasuredByCask();

  try {
    for (const cat of filtered) {
      await runCategory(cat, {
        fetchCasks,
        useVm,
        force,
        refreshStatic,
        localOnly,
        appFilter,
        concurrency,
        sharedVms: activeVms,
        cleanCacheAfter: target === 'all' || filtered.length > 1,
        globalMeasured,
      });
    }
  } finally {
    if (allVms.length > 0) {
      console.log(`${pc.bold(pc.magenta('assay'))} ${pc.dim(`Tearing down ${allVms.length} throwaway Tart VM(s)...`)}`);
      await Promise.all(allVms.map((vm) => vm.close()));
    }
  }
}

async function cmdExtractIcons(flags: Set<string>): Promise<void> {
  const categories = await loadCategories(REPO_ROOT);
  const localOnly = flags.has('--local-only');
  const siteOnly = flags.has('--site-only');
  const allowSiteFallback = siteOnly || (!localOnly && !flags.has('--no-site-fallback'));
  const force = flags.has('--force');
  const concArg = Array.from(flags).find((f) => f.startsWith('--concurrency='));
  const concurrency = Math.max(1, Math.min(16, Number(concArg?.slice('--concurrency='.length) ?? '8') || 8));
  let filtered = categories;
  const shardArg = Array.from(flags).find((f) => f.startsWith('--shard='));
  if (shardArg) {
    const [idxStr, totalStr] = shardArg.slice('--shard='.length).split('/');
    const shardIdx = Number(idxStr);
    const shardTotal = Number(totalStr);
    if (!Number.isInteger(shardIdx) || !Number.isInteger(shardTotal) || shardTotal < 1 || shardIdx < 0 || shardIdx >= shardTotal) {
      console.error(`${pc.bold(pc.red('Invalid --shard'))} ${shardArg}`);
      process.exit(1);
    }
    filtered = filtered.filter((_, i) => i % shardTotal === shardIdx);
  }

  await mkdir(ICONS_DIR, { recursive: true });
  const unique = new Map<string, AppSpec>();
  for (const cat of filtered) {
    const apps = await loadAppsForCategory(REPO_ROOT, cat.id);
    for (const app of apps) {
      const key = appIconKey(app);
      if (!unique.has(key)) unique.set(key, app);
    }
  }

  const todo = [...unique.entries()].filter(([key, app]) => {
    if (!force && existsSync(join(ICONS_DIR, `${key}.webp`))) return false;
    if (localOnly && !siteOnly) return (app.install.localPaths ?? []).some((p) => existsSync(p));
    return true;
  });

  console.log(`${pc.bold(pc.magenta('assay'))} extract-icons (${todo.length} pending / ${unique.size} unique, localOnly=${localOnly}, siteOnly=${siteOnly}, siteFallback=${allowSiteFallback}, concurrency=${concurrency})`);
  let nativeOk = 0;
  let siteOk = 0;
  let failed = 0;
  await runPool(todo, concurrency, async ([key, app]) => {
    const outPath = join(ICONS_DIR, `${key}.webp`);
    const localPath = (app.install.localPaths ?? []).find((p) => existsSync(p));
    try {
      let extracted = false;
      if (!siteOnly) {
        if (localPath) {
          extracted = await extractAppIconWebp(localPath, outPath);
        } else if (!localOnly && app.install.brewCask) {
          extracted = await withCaskAppBundle(
            app.id,
            app.install.brewCask,
            async (appPath) => extractAppIconWebp(appPath, outPath),
            CACHE_ROOT
          );
        }
      }
      if (extracted) {
        nativeOk++;
        console.log(`  ${pc.green('✓')} ${key} ${pc.dim('(native .app)')}`);
        return;
      }
      if (!existsSync(outPath) && allowSiteFallback && app.website && (await extractSiteIconWebp(app.website, outPath))) {
        siteOk++;
        console.log(`  ${pc.cyan('✓')} ${key} ${pc.dim('(site fallback)')}`);
        return;
      }
      failed++;
      console.log(`  ${pc.dim('○')} ${key} ${pc.dim(existsSync(outPath) ? 'kept existing icon' : 'no icon')}`);
    } catch (err) {
      if (!existsSync(outPath) && allowSiteFallback && app.website && (await extractSiteIconWebp(app.website, outPath).catch(() => false))) {
        siteOk++;
        console.log(`  ${pc.cyan('✓')} ${key} ${pc.dim('(site fallback after cask error)')}`);
        return;
      }
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`  ${pc.yellow('✗')} ${key} ${pc.dim(msg.slice(0, 72))}`);
    }
  });
  console.log(`${pc.bold(pc.magenta('assay'))} ${pc.green('✓')} Extracted ${nativeOk} native + ${siteOk} site icons (${failed} skipped/failed)`);
}

async function cmdAsk(query: string, flags: Set<string>): Promise<void> {
  const [categories, signalsByApp] = await Promise.all([
    loadCategories(REPO_ROOT),
    loadSignals(REPO_ROOT),
  ]);
  const appsByCat = new Map<string, AppSpec[]>();
  const reportsByCat = new Map<string, Map<string, AssayReport>>();
  await Promise.all(
    categories.map(async (cat) => {
      const [apps, reports] = await Promise.all([
        loadAppsForCategory(REPO_ROOT, cat.id),
        loadReportsForCategory(REPO_ROOT, cat.id),
      ]);
      appsByCat.set(cat.id, apps);
      reportsByCat.set(cat.id, reports);
    })
  );
  const records = buildRecallRecords(categories, appsByCat, reportsByCat, signalsByApp);
  const catArg = Array.from(flags).find((f) => f.startsWith('--cat='));
  const categoryId = catArg ? catArg.slice('--cat='.length) : null;
  const res = recommendFromRecords(query, records, { categoryId, limit: 5 });

  if (flags.has('--json')) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (flags.has('--prompt')) {
    console.log(res.groundedPrompt);
    return;
  }

  console.log(`${pc.bold(pc.magenta('assay ask'))} ${pc.dim(res.parsed.categoryId ?? 'all categories')}`);
  if (res.parsed.constraints.length > 0) {
    console.log(`  Constraints: ${res.parsed.constraints.map((c) => pc.cyan(c.label)).join(' · ')}`);
  }
  for (const [idx, m] of res.matches.entries()) {
    const { app, report, pareto, lockIn } = m.record;
    const ram = pareto.idleMemoryMB != null ? `${pareto.idleMemoryMB} MB RAM` : 'RAM —';
    const lock = lockIn ? `lock-in:${lockIn.level}` : '';
    console.log(
      `\n${pc.bold(`#${idx + 1} ${app.name}`)} ${pc.dim(`[${app.category}]`)}  ${pc.green(fmtSize(report.bundle.logicalBytes))}  ${fmtStack(report.bundle.runtimeStack)}  ${pc.dim(ram)}  ${pc.dim(lock)}`
    );
    if (app.expert?.summary) console.log(`  ${pc.dim(app.expert.summary)}`);
    if (m.checks.length > 0) {
      for (const ck of m.checks) {
        const mark = ck.status === 'pass' ? pc.green('✓') : ck.status === 'partial' ? pc.yellow('~') : pc.red('✗');
        console.log(`  ${mark} ${ck.label}: ${pc.dim(ck.evidence)}`);
      }
    }
    if (app.install.brewCask) console.log(`  ${pc.dim(`brew install --cask ${app.install.brewCask}`)}`);
  }
}

async function cmdProbeSignals(flags: Set<string>): Promise<void> {
  const forceGitRefresh = flags.has('--force');
  const skipGithub = flags.has('--no-github');
  console.log(`${pc.bold(pc.magenta('assay'))} Probing universal ecosystem signals (Homebrew analytics + Cask release cadence + GitHub)...`);
  const res = await probeEcosystemSignals(REPO_ROOT, { forceGitRefresh, skipGithub });
  console.log(`${pc.bold(pc.magenta('assay'))} ${pc.green('✓')} Wrote ${res.outPath}`);
  console.log(
    `  Apps: ${res.stats.totalApps} · Brew installs: ${res.stats.withInstalls} · Release cadence: ${res.stats.withReleases} · Born year: ${res.stats.withBornYear} · Maker: ${res.stats.withMaker} · GitHub: ${res.stats.withGithub} · Deprecated/disabled: ${res.stats.deprecated}`
  );
}

async function cmdBuildSite(): Promise<void> {
  const out = await buildStaticSite(REPO_ROOT);
  console.log(`${pc.bold(pc.magenta('assay'))} ${pc.green('✓')} Built static leaderboard`);
  console.log(`  ✓ ${out.htmlPath}  ${fmtSize(out.htmlBytes)}`);
  console.log(`  ✓ ${out.dataPath}  ${out.measuredApps} measured / ${out.totalApps} total apps`);
}

function printHelp(): void {
  console.log(`${pc.bold(pc.magenta('assay'))} — empirical software purity & bloat benchmark engine`);
  console.log(`  assay inspect <path.app> [--json] [--icon-out=<file.webp>]   Read-only X-ray + optional icon extract`);
  console.log(`  assay validate                                               Validate all category & app YAML specs`);
  console.log(`  assay run <category|all> [--fetch] [--vm]                    Run static (+ optional Tart VM) assay + icons`);
  console.log(`  assay ask "<query>" [--cat=<id>] [--json] [--prompt]         Grounded AI constraint recall over verified truth`);
  console.log(`  assay mcp                                                    Start stdio MCP server for external AI agents`);
  console.log(`  assay extract-icons [--shard=I/N] [--site-only] [--local-only]  Harvest native .app + Tier-2 site icons`);
  console.log(`  assay probe-signals [--force] [--no-github]                  Probe installs, GitHub stars & release cadence`);
  console.log(`  assay build-site                                             Generate static leaderboard into dist/`);
}

const args = process.argv.slice(2);
const cmd = args[0];
const flags = new Set(args.filter((a) => a.startsWith('--')));

if (!cmd || cmd === '-h' || cmd === '--help') {
  printHelp();
} else if (cmd === 'inspect') {
  const target = args[1];
  if (!target) { printHelp(); process.exit(1); }
  const iconOutArg = Array.from(flags).find((f) => f.startsWith('--icon-out='));
  await cmdInspect(target, flags.has('--json'), iconOutArg?.slice('--icon-out='.length));
} else if (cmd === 'validate') {
  await cmdValidate();
} else if (cmd === 'run') {
  const target = args[1];
  if (!target) { printHelp(); process.exit(1); }
  await cmdRun(target, flags);
} else if (cmd === 'ask') {
  const query = args.slice(1).filter((a) => !a.startsWith('--')).join(' ');
  if (!query) { printHelp(); process.exit(1); }
  await cmdAsk(query, flags);
} else if (cmd === 'mcp') {
  await runMcpStdioServer(REPO_ROOT);
} else if (cmd === 'extract-icons') {
  await cmdExtractIcons(flags);
} else if (cmd === 'probe-signals') {
  await cmdProbeSignals(flags);
} else if (cmd === 'build-site') {
  await cmdBuildSite();
} else {
  console.error(`${pc.bold(pc.red('Unknown command'))} ${cmd}`);
  printHelp();
  process.exit(1);
}
