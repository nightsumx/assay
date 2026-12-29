import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppSignals, AppSpec, MaintenanceStatus, SignalsDataset } from '../schema/types.ts';
import { loadAppsForCategory, loadCategories } from '../registry/loader.ts';
import { loadBrewCaskIndex, type BrewCaskEntry } from './fetch.ts';

const BREW_ANALYTICS_BASE = 'https://formulae.brew.sh/api/analytics/cask-install';
const BREW_CASK_GIT_URL = 'https://github.com/Homebrew/homebrew-cask.git';
const BREW_CASK_META_DIR = '/tmp/assay-cache/homebrew-cask-meta';
const GIT_REFRESH_TTL_MS = 6 * 60 * 60 * 1000;

const GH_URL_RE = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i;
const GH_RESERVED_OWNERS = new Set([
  'orgs',
  'topics',
  'features',
  'apps',
  'marketplace',
  'sponsors',
  'settings',
  'homebrew',
  'about',
  'pricing',
  'enterprise',
  'collections',
  'explore',
]);

const NON_RELEASE_VERB_RE =
  /^(add|remove|fix|update|deprecate|disable|use|set|migrate|rename|move|switch|change|drop|bump|audit|style|livecheck|revert|cleanup|clean|refactor|simplify|correct|allow|require|prefer|replace|mark|unmark)\b/i;

export interface BrewAnalyticsItem {
  number: number;
  cask: string;
  count: string;
  percent?: string;
}

export interface BrewAnalyticsResponse {
  items?: BrewAnalyticsItem[];
}

export interface CaskReleaseStats {
  releases1y: number;
  releases2y: number;
  lastTs: number | null;
}

export interface GithubRepoStats {
  repo: string;
  stars: number;
  forks: number;
  archived: boolean;
  releases1y: number;
  releases2y: number;
  lastReleaseTs: number | null;
}

export function extractGithubRepoFromUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const m = rawUrl.match(GH_URL_RE);
  if (!m) return null;
  const owner = m[1]!;
  const repo = m[2]!.replace(/\.git$/i, '').replace(/[?#].*$/, '');
  if (!owner || !repo) return null;
  if (GH_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return `${owner}/${repo}`;
}

export function resolveAppGithubRepo(app: AppSpec, cask?: BrewCaskEntry): string | null {
  return (
    extractGithubRepoFromUrl(app.website) ??
    extractGithubRepoFromUrl(cask?.homepage) ??
    extractGithubRepoFromUrl(cask?.url)
  );
}

/**
 * Parses a single `git log --no-merges --format=%ct|%s` line from homebrew-cask
 * and returns the matched canonical token if the commit is a version release bump.
 */
export function matchBrewVersionBumpCommit(
  subject: string,
  aliasToCanonical: Map<string, string>
): string | null {
  const trimmed = subject.trim();
  const sp = trimmed.indexOf(' ');
  if (sp <= 0) return null;
  const first = trimmed.slice(0, sp);
  const rest = trimmed.slice(sp + 1).trim();

  // Standard Homebrew cask format: `<token> <version>` (e.g. `obsidian 1.16.2`, `parallels 27.1.0-58756`)
  if (!first.endsWith(':')) {
    const canonical = aliasToCanonical.get(first);
    if (canonical && /\d/.test(rest) && !NON_RELEASE_VERB_RE.test(rest)) {
      return canonical;
    }
  }

  // Occasional manual bump commits: `update <token> to 1.2.3` / `bump <token> 1.2.3`
  const m = trimmed.match(/^(?:update|bump)\s+([a-z0-9@._-]+)\s+(?:to\s+)?v?\d/i);
  if (m) {
    const canonical = aliasToCanonical.get(m[1]!.toLowerCase());
    if (canonical) return canonical;
  }

  return null;
}

export function computeMaintenanceStatus(input: {
  deprecated: boolean;
  disabled: boolean;
  githubArchived: boolean | null;
  releases1y: number | null;
  releases2y: number | null;
  lastReleaseTs: number | null;
  nowSec: number;
}): MaintenanceStatus | null {
  if (input.disabled) return 'disabled';
  if (input.deprecated || input.githubArchived) return 'deprecated';
  if (input.releases1y == null) return null;

  const daysSince = input.lastReleaseTs != null ? (input.nowSec - input.lastReleaseTs) / 86400 : null;
  if (input.releases1y >= 12 || (input.releases1y >= 4 && daysSince != null && daysSince <= 45)) {
    return 'active';
  }
  if (input.releases1y >= 2 || (daysSince != null && daysSince <= 180)) {
    return 'regular';
  }
  if (input.releases1y >= 1 || (input.releases2y ?? 0) >= 1) {
    return 'slow';
  }
  return 'dormant';
}

export function deriveAppSignals(params: {
  cask?: BrewCaskEntry;
  analytics30d: Map<string, { count: number; rank: number }>;
  analytics90d: Map<string, { count: number; rank: number }>;
  analytics365d: Map<string, { count: number; rank: number }>;
  caskReleases: Map<string, CaskReleaseStats>;
  githubRepo: string | null;
  githubStats: GithubRepoStats | null;
  nowSec: number;
}): AppSignals {
  const { cask, analytics30d, analytics90d, analytics365d, caskReleases, githubRepo, githubStats, nowSec } = params;

  const tokenKeys = cask ? [cask.token, ...(cask.old_tokens ?? [])] : [];
  const sumAnalytics = (m: Map<string, { count: number; rank: number }>) => {
    let total = 0;
    let found = false;
    let bestRank: number | null = null;
    for (const k of tokenKeys) {
      const hit = m.get(k);
      if (hit) {
        found = true;
        total += hit.count;
        if (bestRank == null || hit.rank < bestRank) bestRank = hit.rank;
      }
    }
    return { count: found ? total : null, rank: bestRank };
  };

  const a30 = sumAnalytics(analytics30d);
  const a90 = sumAnalytics(analytics90d);
  const a365 = sumAnalytics(analytics365d);

  const isVersionedCask = Boolean(cask && cask.version && cask.version !== 'latest');
  const caskRel = cask && isVersionedCask ? caskReleases.get(cask.token) ?? { releases1y: 0, releases2y: 0, lastTs: null } : null;
  const ghHasReleases = Boolean(githubStats && (githubStats.releases1y > 0 || githubStats.releases2y > 0 || githubStats.lastReleaseTs != null));

  let releases1y: number | null = null;
  let releases2y: number | null = null;
  let lastReleaseTs: number | null = null;
  let releaseSource: AppSignals['releaseSource'] = null;

  if (caskRel && (caskRel.releases1y > 0 || !ghHasReleases)) {
    releases1y = caskRel.releases1y;
    releases2y = caskRel.releases2y;
    lastReleaseTs = caskRel.lastTs;
    releaseSource = 'brew-cask';
  } else if (githubStats && ghHasReleases) {
    releases1y = githubStats.releases1y;
    releases2y = githubStats.releases2y;
    lastReleaseTs = githubStats.lastReleaseTs;
    releaseSource = 'github-releases';
  }

  const cadenceDays = releases1y != null && releases1y >= 2 ? Math.max(1, Math.round(365 / releases1y)) : null;
  const lastReleaseAt = lastReleaseTs != null ? new Date(lastReleaseTs * 1000).toISOString().slice(0, 10) : null;
  const deprecated = Boolean(cask?.deprecated);
  const disabled = Boolean(cask?.disabled);

  const status = computeMaintenanceStatus({
    deprecated,
    disabled,
    githubArchived: githubStats?.archived ?? null,
    releases1y,
    releases2y,
    lastReleaseTs,
    nowSec,
  });

  return {
    brewInstalls30d: a30.count,
    brewInstalls90d: a90.count,
    brewInstalls365d: a365.count,
    brewRank365d: a365.rank,
    githubRepo: githubStats?.repo ?? githubRepo,
    githubStars: githubStats?.stars ?? null,
    githubForks: githubStats?.forks ?? null,
    githubArchived: githubStats?.archived ?? null,
    releases1y,
    releases2y,
    cadenceDays,
    lastReleaseAt,
    releaseSource,
    deprecated,
    disabled,
    autoUpdates: typeof cask?.auto_updates === 'boolean' ? cask.auto_updates : null,
    status,
  };
}

async function fetchBrewAnalyticsMap(windowName: '30d' | '90d' | '365d'): Promise<Map<string, { count: number; rank: number }>> {
  const url = `${BREW_ANALYTICS_BASE}/${windowName}.json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!res.ok) throw new Error(`Failed to fetch Homebrew analytics (${windowName}): ${res.status}`);
  const data = (await res.json()) as BrewAnalyticsResponse;
  const out = new Map<string, { count: number; rank: number }>();
  for (const item of data.items ?? []) {
    const count = Number(String(item.count ?? '0').replace(/,/g, ''));
    if (item.cask && Number.isFinite(count)) {
      out.set(item.cask, { count, rank: item.number });
    }
  }
  return out;
}

async function runCmd(cmd: string[], timeoutMs = 180_000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) return { stdout, stderr: 'timed out', exitCode: 124 };
    return { stdout, stderr, exitCode };
  } finally {
    clearTimeout(timer);
  }
}

async function ensureBrewCaskMetaRepo(forceRefresh: boolean): Promise<string> {
  const sinceDate = new Date(Date.now() - 735 * 86400 * 1000).toISOString().slice(0, 10);
  await mkdir('/tmp/assay-cache', { recursive: true });
  const headFile = join(BREW_CASK_META_DIR, 'FETCH_HEAD');
  const exists = existsSync(join(BREW_CASK_META_DIR, 'HEAD'));
  if (!exists) {
    const res = await runCmd(
      ['git', 'clone', '--bare', '--filter=blob:none', `--shallow-since=${sinceDate}`, BREW_CASK_GIT_URL, BREW_CASK_META_DIR],
      240_000
    );
    if (res.exitCode !== 0) {
      throw new Error(`Failed to clone homebrew-cask metadata: ${res.stderr.slice(0, 200)}`);
    }
    return sinceDate;
  }

  let needFetch = forceRefresh;
  if (!needFetch) {
    const st = await stat(existsSync(headFile) ? headFile : join(BREW_CASK_META_DIR, 'HEAD')).catch(() => null);
    if (!st || Date.now() - st.mtimeMs > GIT_REFRESH_TTL_MS) needFetch = true;
  }
  if (needFetch) {
    await runCmd(
      ['git', '-C', BREW_CASK_META_DIR, 'fetch', '--quiet', `--shallow-since=${sinceDate}`, 'origin', 'HEAD:HEAD'],
      120_000
    );
  }
  return sinceDate;
}

async function parseBrewCaskReleaseHistory(
  aliasToCanonical: Map<string, string>,
  nowSec: number
): Promise<Map<string, CaskReleaseStats>> {
  const res = await runCmd(
    ['git', '-C', BREW_CASK_META_DIR, 'log', '--no-merges', '--format=%ct|%s'],
    60_000
  );
  if (res.exitCode !== 0) {
    throw new Error(`Failed to read homebrew-cask git log: ${res.stderr.slice(0, 200)}`);
  }
  const yearAgo = nowSec - 365 * 86400;
  const twoYearsAgo = nowSec - 730 * 86400;
  const stats = new Map<string, CaskReleaseStats>();

  for (const line of res.stdout.split('\n')) {
    const sep = line.indexOf('|');
    if (sep <= 0) continue;
    const ts = Number(line.slice(0, sep));
    if (!Number.isFinite(ts) || ts < twoYearsAgo) continue;
    const token = matchBrewVersionBumpCommit(line.slice(sep + 1), aliasToCanonical);
    if (!token) continue;

    let entry = stats.get(token);
    if (!entry) {
      entry = { releases1y: 0, releases2y: 0, lastTs: null };
      stats.set(token, entry);
    }
    entry.releases2y++;
    if (ts >= yearAgo) entry.releases1y++;
    if (entry.lastTs == null || ts > entry.lastTs) entry.lastTs = ts;
  }
  return stats;
}

async function fetchGithubStatsBatch(
  repos: string[],
  nowSec: number
): Promise<{ ok: boolean; map: Map<string, GithubRepoStats> }> {
  const map = new Map<string, GithubRepoStats>();
  if (repos.length === 0) return { ok: true, map };

  const authCheck = await runCmd(['gh', 'auth', 'status'], 10_000);
  if (authCheck.exitCode !== 0) {
    return { ok: false, map };
  }

  const yearAgoMs = (nowSec - 365 * 86400) * 1000;
  const twoYearsAgoMs = (nowSec - 730 * 86400) * 1000;
  const CHUNK_SIZE = 45;
  const chunks: string[][] = [];
  for (let i = 0; i < repos.length; i += CHUNK_SIZE) {
    chunks.push(repos.slice(i, i + CHUNK_SIZE));
  }

  const CONCURRENCY = 4;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= chunks.length) break;
      const batch = chunks[idx]!;
      const fields = batch
        .map((full, j) => {
          const [owner, name] = full.split('/');
          return `r${j}: repository(owner: "${owner}", name: "${name}") { nameWithOwner stargazerCount forkCount isArchived releases(first: 100, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { publishedAt isDraft isPrerelease } } }`;
        })
        .join('\n');
      const query = `query {\n${fields}\n}`;
      const res = await runCmd(['gh', 'api', 'graphql', '-f', `query=${query}`], 45_000);
      if (!res.stdout.trim()) continue;
      try {
        const parsed = JSON.parse(res.stdout) as {
          data?: Record<
            string,
            {
              nameWithOwner?: string;
              stargazerCount?: number;
              forkCount?: number;
              isArchived?: boolean;
              releases?: { nodes?: Array<{ publishedAt?: string | null; isDraft?: boolean; isPrerelease?: boolean }> };
            } | null
          >;
        };
        const data = parsed.data ?? {};
        for (let j = 0; j < batch.length; j++) {
          const node = data[`r${j}`];
          if (!node) continue;
          const key = batch[j]!.toLowerCase();
          let r1y = 0;
          let r2y = 0;
          let lastTs: number | null = null;
          for (const rel of node.releases?.nodes ?? []) {
            if (rel.isDraft || rel.isPrerelease || !rel.publishedAt) continue;
            const ms = Date.parse(rel.publishedAt);
            if (!Number.isFinite(ms)) continue;
            const sec = Math.floor(ms / 1000);
            if (lastTs == null || sec > lastTs) lastTs = sec;
            if (ms >= twoYearsAgoMs) r2y++;
            if (ms >= yearAgoMs) r1y++;
          }
          map.set(key, {
            repo: node.nameWithOwner ?? batch[j]!,
            stars: Number(node.stargazerCount ?? 0),
            forks: Number(node.forkCount ?? 0),
            archived: Boolean(node.isArchived),
            releases1y: r1y,
            releases2y: r2y,
            lastReleaseTs: lastTs,
          });
        }
      } catch {
        // Ignore partial GraphQL parse errors for missing/renamed repos
      }
    }
  });
  await Promise.all(workers);
  return { ok: true, map };
}

export async function probeEcosystemSignals(
  repoRoot: string,
  opts?: { forceGitRefresh?: boolean; skipGithub?: boolean }
): Promise<{ dataset: SignalsDataset; outPath: string; stats: { totalApps: number; withInstalls: number; withReleases: number; withGithub: number; deprecated: number } }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const [categories, caskIndex, a30, a90, a365, gitSince] = await Promise.all([
    loadCategories(repoRoot),
    loadBrewCaskIndex(),
    fetchBrewAnalyticsMap('30d'),
    fetchBrewAnalyticsMap('90d'),
    fetchBrewAnalyticsMap('365d'),
    ensureBrewCaskMetaRepo(Boolean(opts?.forceGitRefresh)),
  ]);

  const allApps: Array<{ catId: string; app: AppSpec; cask?: BrewCaskEntry; ghRepo: string | null }> = [];
  const aliasToCanonical = new Map<string, string>();
  const uniqueGhRepos = new Map<string, string>(); // lower -> original casing

  for (const cat of categories) {
    const apps = await loadAppsForCategory(repoRoot, cat.id);
    for (const app of apps) {
      const cask = app.install.brewCask ? caskIndex.get(app.install.brewCask) : undefined;
      if (cask) {
        aliasToCanonical.set(cask.token.toLowerCase(), cask.token);
        for (const oldTok of cask.old_tokens ?? []) {
          aliasToCanonical.set(oldTok.toLowerCase(), cask.token);
        }
      } else if (app.install.brewCask) {
        aliasToCanonical.set(app.install.brewCask.toLowerCase(), app.install.brewCask);
      }
      const ghRepo = resolveAppGithubRepo(app, cask);
      if (ghRepo && !uniqueGhRepos.has(ghRepo.toLowerCase())) {
        uniqueGhRepos.set(ghRepo.toLowerCase(), ghRepo);
      }
      allApps.push({ catId: cat.id, app, cask, ghRepo });
    }
  }

  const [caskReleases, ghResult] = await Promise.all([
    parseBrewCaskReleaseHistory(aliasToCanonical, nowSec),
    opts?.skipGithub
      ? Promise.resolve({ ok: false, map: new Map<string, GithubRepoStats>() })
      : fetchGithubStatsBatch(Array.from(uniqueGhRepos.values()), nowSec),
  ]);

  const byApp: Record<string, AppSignals> = {};
  let withInstalls = 0;
  let withReleases = 0;
  let withGithub = 0;
  let deprecated = 0;

  for (const item of allApps) {
    const ghStats = item.ghRepo ? ghResult.map.get(item.ghRepo.toLowerCase()) ?? null : null;
    const sig = deriveAppSignals({
      cask: item.cask,
      analytics30d: a30,
      analytics90d: a90,
      analytics365d: a365,
      caskReleases,
      githubRepo: item.ghRepo,
      githubStats: ghStats,
      nowSec,
    });
    const key = `${item.catId}/${item.app.id}`;
    byApp[key] = sig;
    if (sig.brewInstalls365d != null) withInstalls++;
    if (sig.releases1y != null) withReleases++;
    if (sig.githubStars != null) withGithub++;
    if (sig.deprecated || sig.disabled) deprecated++;
  }

  const dataset: SignalsDataset = {
    schemaVersion: 1,
    measuredAt: new Date(nowSec * 1000).toISOString(),
    sources: {
      brewAnalytics30d: `${BREW_ANALYTICS_BASE}/30d.json`,
      brewAnalytics90d: `${BREW_ANALYTICS_BASE}/90d.json`,
      brewAnalytics365d: `${BREW_ANALYTICS_BASE}/365d.json`,
      brewCaskGitSince: gitSince,
      githubGraphql: ghResult.ok,
    },
    byApp,
  };

  const outPath = join(repoRoot, 'results', 'signals.json');
  await mkdir(join(repoRoot, 'results'), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');

  return {
    dataset,
    outPath,
    stats: {
      totalApps: allApps.length,
      withInstalls,
      withReleases,
      withGithub,
      deprecated,
    },
  };
}
