import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { AppSignals, AppSpec, AssayReport, CategorySpec, SignalsDataset } from '../schema/types.ts';

export async function loadSignals(repoRoot: string): Promise<Map<string, AppSignals>> {
  const path = join(repoRoot, 'results', 'signals.json');
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as SignalsDataset;
    return new Map(Object.entries(parsed.byApp ?? {}));
  } catch {
    return new Map();
  }
}

export async function loadCategories(repoRoot: string): Promise<CategorySpec[]> {
  const dir = join(repoRoot, 'categories');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml')).sort();
  const out: CategorySpec[] = [];
  for (const file of files) {
    const raw = await readFile(join(dir, file), 'utf8');
    const parsed = parseYaml(raw) as CategorySpec;
    if (!parsed?.id || !parsed?.name || !Array.isArray(parsed.capabilities)) {
      throw new Error(`Invalid category YAML: ${file}`);
    }
    out.push(parsed);
  }
  return out;
}

export async function loadAppsForCategory(repoRoot: string, categoryId: string): Promise<AppSpec[]> {
  const dir = join(repoRoot, 'apps', categoryId);
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml')).sort();
  } catch {
    return [];
  }
  const out: AppSpec[] = [];
  for (const file of files) {
    const raw = await readFile(join(dir, file), 'utf8');
    const parsed = parseYaml(raw) as AppSpec;
    if (!parsed?.id || parsed.category !== categoryId || !parsed?.name) {
      throw new Error(`Invalid app YAML: apps/${categoryId}/${file}`);
    }
    out.push(parsed);
  }
  return out;
}

export async function loadReportsForCategory(repoRoot: string, categoryId: string): Promise<Map<string, AssayReport>> {
  const dir = join(repoRoot, 'results', categoryId);
  const map = new Map<string, AssayReport>();
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return map;
  }
  for (const file of files) {
    const raw = await readFile(join(dir, file), 'utf8');
    const report = JSON.parse(raw) as AssayReport;
    if (report?.appId) {
      map.set(report.appId, report);
    }
  }
  return map;
}

export async function validateRegistry(repoRoot: string): Promise<{ categories: number; apps: number; errors: string[] }> {
  const errors: string[] = [];
  const categories = await loadCategories(repoRoot);
  let appCount = 0;

  for (const cat of categories) {
    const capIds = new Set(cat.capabilities.map((c) => c.id));
    const apps = await loadAppsForCategory(repoRoot, cat.id);
    appCount += apps.length;
    const seenIds = new Set<string>();

    for (const app of apps) {
      if (seenIds.has(app.id)) {
        errors.push(`Duplicate app id '${app.id}' in category '${cat.id}'`);
      }
      seenIds.add(app.id);

      for (const capId of capIds) {
        if (typeof app.capabilities?.[capId] !== 'boolean') {
          errors.push(`App '${app.id}' missing boolean capability '${capId}'`);
        }
      }
      for (const extraCap of Object.keys(app.capabilities ?? {})) {
        if (!capIds.has(extraCap)) {
          errors.push(`App '${app.id}' has unknown capability '${extraCap}'`);
        }
      }

      if (cat.deepBenchmarked) {
        if (!cat.expertDimensions || cat.expertDimensions.length < 5) {
          errors.push(`Deep category '${cat.id}' must define at least 5 expertDimensions`);
        }
        if (!app.expert) {
          errors.push(`App '${app.id}' in deep category '${cat.id}' is missing expert profile`);
        }
      }

      if (cat.expertDimensions && cat.expertDimensions.length > 0 && app.expert) {
        const dimMap = new Map(cat.expertDimensions.map((d) => [d.id, new Set(d.options.map((o) => o.value))]));
        for (const [dimId, validValues] of dimMap) {
          const val = app.expert.rubric?.[dimId];
          if (!val || !validValues.has(val)) {
            errors.push(`App '${app.id}' has invalid or missing expert rubric '${dimId}': '${val ?? ''}'`);
          }
        }
        for (const extraDim of Object.keys(app.expert.rubric ?? {})) {
          if (!dimMap.has(extraDim)) {
            errors.push(`App '${app.id}' has unknown expert rubric '${extraDim}'`);
          }
        }
        if (!app.expert.summary || app.expert.summary.trim().length < 20) {
          errors.push(`App '${app.id}' has missing or too-short expert.summary`);
        }
        if (
          !app.expert.lockIn?.storageFormat ||
          !app.expert.lockIn?.exportPortability ||
          typeof app.expert.lockIn?.accountRequired !== 'boolean' ||
          !app.expert.lockIn?.fundingModel
        ) {
          errors.push(`App '${app.id}' has incomplete expert.lockIn profile`);
        }
      }
    }
  }

  return { categories: categories.length, apps: appCount, errors };
}
