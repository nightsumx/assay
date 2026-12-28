import type { AppSpec, AssayReport, CategorySpec, ParetoEntry } from '../schema/types.ts';

/**
 * Computes mathematical Pareto dominance across a category:
 * App A dominates App B iff A has:
 *   - >= capability coverage (higher is better)
 *   - <= disk size MB (lower is better)
 *   - <= telemetry SDK count (lower is better)
 * with strict superiority in at least one dimension.
 *
 * Zero opaque composite weights — every trade-off stays inspectable.
 */
export function computeParetoFrontier(
  category: CategorySpec,
  apps: AppSpec[],
  reportsByAppId: Map<string, AssayReport>
): ParetoEntry[] {
  const totalCaps = Math.max(1, category.capabilities.length);
  const entries: ParetoEntry[] = [];

  for (const app of apps) {
    const report = reportsByAppId.get(app.id);
    if (!report) continue;

    const capabilityCount = category.capabilities.filter((c) => app.capabilities[c.id] === true).length;
    const sizeMB = Number((report.bundle.logicalBytes / (1024 * 1024)).toFixed(2));
    const idleMemoryMB = report.runtime.idleFootprintBytes != null
      ? Number((report.runtime.idleFootprintBytes / (1024 * 1024)).toFixed(1))
      : report.runtime.idleRssBytes != null
        ? Number((report.runtime.idleRssBytes / (1024 * 1024)).toFixed(1))
        : null;

    entries.push({
      appId: app.id,
      name: app.name,
      capabilityScore: Number((capabilityCount / totalCaps).toFixed(4)),
      capabilityCount,
      capabilityTotal: totalCaps,
      sizeMB,
      idleMemoryMB,
      telemetryCount: report.bundle.staticTelemetrySdks.length,
      isParetoOptimal: true,
      dominatedBy: [],
    });
  }

  for (const target of entries) {
    for (const candidate of entries) {
      if (candidate.appId === target.appId) continue;

      const capGe = candidate.capabilityCount >= target.capabilityCount;
      const sizeLe = candidate.sizeMB <= target.sizeMB;
      const telLe = candidate.telemetryCount <= target.telemetryCount;
      const strict =
        candidate.capabilityCount > target.capabilityCount ||
        candidate.sizeMB < target.sizeMB ||
        candidate.telemetryCount < target.telemetryCount;

      if (capGe && sizeLe && telLe && strict) {
        target.isParetoOptimal = false;
        target.dominatedBy.push(candidate.appId);
      }
    }
  }

  return entries.sort((a, b) => {
    if (a.isParetoOptimal !== b.isParetoOptimal) return a.isParetoOptimal ? -1 : 1;
    if (b.capabilityCount !== a.capabilityCount) return b.capabilityCount - a.capabilityCount;
    return a.sizeMB - b.sizeMB;
  });
}
