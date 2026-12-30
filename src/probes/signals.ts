import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AppSignals,
  AppSpec,
  AssayReport,
  BornSource,
  MaintenanceStatus,
  MakerSource,
  MakerType,
  SignalsDataset,
} from '../schema/types.ts';
import { loadAppsForCategory, loadCategories, loadReportsForCategory } from '../registry/loader.ts';
import { loadBrewCaskIndex, type BrewCaskEntry } from './fetch.ts';

const BREW_ANALYTICS_BASE = 'https://formulae.brew.sh/api/analytics/cask-install';
const BREW_CASK_GIT_URL = 'https://github.com/Homebrew/homebrew-cask.git';
const BREW_CASK_COMMITS_DIR = '/tmp/assay-cache/homebrew-cask-commits';
const GIT_REFRESH_TTL_MS = 6 * 60 * 60 * 1000;
const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';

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

const GENERIC_HOSTS = new Set([
  'github.com',
  'gitlab.com',
  'sourceforge.net',
  'apple.com',
  'microsoft.com',
  'google.com',
  'adobe.com',
  'jetbrains.com',
  'apache.org',
  'gnu.org',
  'kde.org',
  'gnome.org',
  'mozilla.org',
  'itch.io',
  'steampowered.com',
  'apps.apple.com',
  'bitbucket.org',
  'codeberg.org',
  'wordpress.org',
  'eclipse.org',
]);

const NON_RELEASE_VERB_RE =
  /^(add|remove|fix|update|deprecate|disable|use|set|migrate|rename|move|switch|change|drop|bump|audit|style|livecheck|revert|cleanup|clean|refactor|simplify|correct|allow|require|prefer|replace|mark|unmark)\b/i;

const CORP_ORG_RE =
  /\b(inc\.?|llc\.?|ltd\.?|limited|gmbh|corp\.?|corporation|co\.|s\.a\.|s\.r\.l\.?|s\.l\.?|s\.l\.u\.?|s\.a\.s\.?|s\.a\.s\.u\.?|s\.p\.a\.?|s\.r\.o\.?|b\.v\.?|n\.v\.?|a\.s\.?|aps|ab|ag|kg|oy|k\.k\.?|g\.k\.?|oü|ou|pty|pte|pvt|sarl|s\.a\.r\.l\.?|sp\.?\s*z|d\.o\.o\.?|kft|ehf|ug|e\.v\.?|stichting|kabushiki|sdn\s+bhd|reszvenytarsasag|associates|foundation|project|institute|university|laboratory|laboratories|labs?|studios?|software|technologies|technology|systems?|solutions?|group|team|company|digital|interactive|networks?|security|cloud|media|games|apps?|enterprise|holdings?|partners?|ventures?|collective|org|association|consortium|committee|community|works|engineering|design|development|research|computing|tools?|products?|services?|global|international|publishing|industries|productions?|electronics|communications|corp|open\s+source|developers?|contributors?|gnu|apache|mozilla|kde|gnome|eclipse|videolan|qemu|freebsd|openbsd|blender|postgresql|mariadb|wikimedia)\b/i;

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
  firstContinuousYear: number | null;
}

export interface GithubRepoStats {
  repo: string;
  stars: number;
  forks: number;
  archived: boolean;
  createdYear: number | null;
  licenseSpdx: string | null;
  ownerType: 'Organization' | 'User' | null;
  ownerLogin: string | null;
  recentAuthors: number;
  releases1y: number;
  releases2y: number;
  lastReleaseTs: number | null;
}

export interface WikidataBirthIndex {
  ok: boolean;
  byUrl: Map<string, number>;
  byHost: Map<string, number>;
  byRepo: Map<string, number>;
  byLabel: Map<string, number>;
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
 * Parses a single `git log --no-merges --format=%ct|%s` subject from homebrew-cask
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

  if (!first.endsWith(':')) {
    const canonical = aliasToCanonical.get(first.toLowerCase());
    if (canonical && /\d/.test(rest) && !NON_RELEASE_VERB_RE.test(rest)) {
      return canonical;
    }
  }

  const m = trimmed.match(/^(?:update|bump)\s+([a-z0-9@._-]+)\s+(?:to\s+)?v?\d/i);
  if (m) {
    const canonical = aliasToCanonical.get(m[1]!.toLowerCase());
    if (canonical) return canonical;
  }

  return null;
}

/**
 * Matches any Homebrew Cask lifecycle commit mentioning a token (add/create/update/bump)
 * so we can trace the continuous active history of a cask back to its introduction.
 */
export function matchBrewAnyTokenCommit(
  subject: string,
  aliasToCanonical: Map<string, string>
): string | null {
  const m = subject
    .trim()
    .match(/^(?:(?:add|added|update|updated|bump|create|created|new\s+cask:?)\s+)?([a-z0-9@._-]+)(?:\s|:|$)/i);
  if (!m) return null;
  return aliasToCanonical.get(m[1]!.toLowerCase().replace(/\.rb$/, '')) ?? null;
}

/**
 * Computes the earliest year of the *continuous* active epoch for a cask's commit timestamps
 * (sorted descending or arbitrary order). Drops ancient deleted-cask collisions separated by > 4 years.
 */
export function computeContinuousFirstYear(timestampsSec: number[], maxGapYears = 4): number | null {
  if (timestampsSec.length === 0) return null;
  const desc = [...timestampsSec].sort((a, b) => b - a);
  const maxGapSec = maxGapYears * 365.25 * 86400;
  let earliest = desc[0]!;
  for (let i = 1; i < desc.length; i++) {
    if (earliest - desc[i]! > maxGapSec) break;
    earliest = desc[i]!;
  }
  const y = new Date(earliest * 1000).getUTCFullYear();
  return y >= 2012 && y <= 2030 ? y : null;
}

export function extractDevIdEntity(signerAuthority?: string | null): string | null {
  if (!signerAuthority) return null;
  if (!signerAuthority.startsWith('Developer ID Application:')) return null;
  const entity = signerAuthority
    .replace(/^Developer ID Application:\s*/, '')
    .replace(/\s*\([A-Z0-9]{8,12}\)\s*$/, '')
    .trim();
  return entity || null;
}

export function isCorporateEntityName(name: string): boolean {
  const clean = name.trim();
  if (!clean) return false;
  if (CORP_ORG_RE.test(clean)) return true;
  // Domain-like org names (e.g. "foo.io", "bar.dev")
  if (/\.[a-z]{2,4}$/i.test(clean) && !/\b[A-Z]\.$/.test(clean)) return true;
  return false;
}

export function classifyMaker(input: {
  app?: Pick<AppSpec, 'developer' | 'pricing' | 'expert'>;
  signerAuthority?: string | null;
  githubStats?: Pick<GithubRepoStats, 'ownerType' | 'ownerLogin' | 'recentAuthors'> | null;
}): { makerType: MakerType | null; makerEntity: string | null; makerSource: MakerSource | null } {
  const { app, signerAuthority, githubStats } = input;

  if (app?.pricing === 'built-in' || signerAuthority === 'Software Signing' || signerAuthority?.includes('Apple Inc.')) {
    return { makerType: 'team', makerEntity: 'Apple Inc.', makerSource: 'apple-signing' };
  }

  const devIdEntity = extractDevIdEntity(signerAuthority);
  const funding = app?.expert?.lockIn.fundingModel;
  if (funding === 'public-corp' || funding === 'vc-backed') {
    const corpEntity = devIdEntity && isCorporateEntityName(devIdEntity) ? devIdEntity : null;
    return {
      makerType: 'team',
      makerEntity: corpEntity ?? app?.developer ?? devIdEntity ?? null,
      makerSource: 'expert-profile',
    };
  }

  if (devIdEntity && isCorporateEntityName(devIdEntity)) {
    return { makerType: 'team', makerEntity: devIdEntity, makerSource: 'codesign-org' };
  }

  if (app?.developer && isCorporateEntityName(app.developer)) {
    return { makerType: 'team', makerEntity: app.developer, makerSource: 'developer-name' };
  }

  if (githubStats?.ownerType === 'Organization') {
    return {
      makerType: 'team',
      makerEntity: githubStats.ownerLogin ?? app?.developer ?? devIdEntity ?? null,
      makerSource: 'github-owner',
    };
  }

  if (githubStats?.ownerType === 'User') {
    return {
      makerType: 'indie',
      makerEntity: devIdEntity ?? githubStats.ownerLogin ?? app?.developer ?? null,
      makerSource: 'github-owner',
    };
  }

  if (devIdEntity) {
    return { makerType: 'indie', makerEntity: devIdEntity, makerSource: 'codesign-indie' };
  }

  return { makerType: null, makerEntity: app?.developer ?? null, makerSource: null };
}

function normalizeUrlForLookup(u: string): string {
  return u
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

export function lookupWikidataBirthYear(
  app: Pick<AppSpec, 'name' | 'website'>,
  githubRepo: string | null,
  wiki?: WikidataBirthIndex | null
): number | null {
  if (!wiki || !wiki.ok) return null;
  if (app.website) {
    const exact = wiki.byUrl.get(normalizeUrlForLookup(app.website));
    if (exact != null) return exact;
    try {
      const host = new URL(app.website).hostname.replace(/^www\./, '').toLowerCase();
      if (!GENERIC_HOSTS.has(host)) {
        const byH = wiki.byHost.get(host);
        if (byH != null) return byH;
      }
    } catch {
      // ignore invalid url
    }
  }
  if (githubRepo) {
    const byR = wiki.byRepo.get(githubRepo.toLowerCase());
    if (byR != null) return byR;
  }
  const cleanName = app.name.trim().toLowerCase();
  if (cleanName.length >= 4) {
    const byL = wiki.byLabel.get(cleanName);
    if (byL != null) return byL;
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
  app?: Pick<AppSpec, 'name' | 'website' | 'developer' | 'pricing' | 'expert'>;
  signerAuthority?: string | null;
  cask?: BrewCaskEntry;
  analytics30d: Map<string, { count: number; rank: number }>;
  analytics90d: Map<string, { count: number; rank: number }>;
  analytics365d: Map<string, { count: number; rank: number }>;
  caskReleases: Map<string, CaskReleaseStats>;
  githubRepo: string | null;
  githubStats: GithubRepoStats | null;
  wikidata?: WikidataBirthIndex | null;
  nowSec: number;
}): AppSignals {
  const {
    app,
    signerAuthority,
    cask,
    analytics30d,
    analytics90d,
    analytics365d,
    caskReleases,
    githubRepo,
    githubStats,
    wikidata,
    nowSec,
  } = params;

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
  const rawCaskRel = cask ? caskReleases.get(cask.token) ?? null : null;
  const caskRel = cask && isVersionedCask
    ? rawCaskRel ?? { releases1y: 0, releases2y: 0, lastTs: null, firstContinuousYear: null }
    : null;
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

  // Birth year waterfall: Wikidata (exact) -> GitHub repo createdAt (exact) -> Homebrew Cask continuous first-seen
  const wikiYear = app ? lookupWikidataBirthYear(app, githubStats?.repo ?? githubRepo, wikidata) : null;
  const ghYear = githubStats?.createdYear ?? null;
  const caskFirstYear = rawCaskRel?.firstContinuousYear ?? null;

  let bornYear: number | null = null;
  let bornSource: BornSource | null = null;
  if (wikiYear != null && ghYear != null) {
    if (wikiYear <= ghYear) {
      bornYear = wikiYear;
      bornSource = 'wikidata';
    } else {
      bornYear = ghYear;
      bornSource = 'github';
    }
  } else if (wikiYear != null) {
    bornYear = wikiYear;
    bornSource = 'wikidata';
  } else if (ghYear != null) {
    bornYear = ghYear;
    bornSource = 'github';
  } else if (caskFirstYear != null) {
    bornYear = caskFirstYear;
    bornSource = 'brew-cask';
  }

  const maker = classifyMaker({ app, signerAuthority, githubStats });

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
    licenseSpdx: githubStats?.licenseSpdx ?? null,
    bornYear,
    bornSource,
    makerType: maker.makerType,
    makerEntity: maker.makerEntity,
    makerSource: maker.makerSource,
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

async function ensureBrewCaskCommitRepo(forceRefresh: boolean): Promise<string> {
  await mkdir('/tmp/assay-cache', { recursive: true });
  const headFile = join(BREW_CASK_COMMITS_DIR, 'FETCH_HEAD');
  const exists = existsSync(join(BREW_CASK_COMMITS_DIR, 'HEAD'));
  if (!exists) {
    const res = await runCmd(
      ['git', 'clone', '--bare', '--filter=tree:0', BREW_CASK_GIT_URL, BREW_CASK_COMMITS_DIR],
      240_000
    );
    if (res.exitCode !== 0) {
      throw new Error(`Failed to clone homebrew-cask commit history: ${res.stderr.slice(0, 200)}`);
    }
    return '2012-01-01';
  }

  let needFetch = forceRefresh;
  if (!needFetch) {
    const st = await stat(existsSync(headFile) ? headFile : join(BREW_CASK_COMMITS_DIR, 'HEAD')).catch(() => null);
    if (!st || Date.now() - st.mtimeMs > GIT_REFRESH_TTL_MS) needFetch = true;
  }
  if (needFetch) {
    await runCmd(['git', '-C', BREW_CASK_COMMITS_DIR, 'fetch', '--quiet', 'origin', 'HEAD:HEAD'], 120_000);
  }
  return '2012-01-01';
}

async function parseBrewCaskReleaseHistory(
  aliasToCanonical: Map<string, string>,
  nowSec: number
): Promise<Map<string, CaskReleaseStats>> {
  const res = await runCmd(
    ['git', '-C', BREW_CASK_COMMITS_DIR, 'log', '--no-merges', '--format=%ct|%s'],
    90_000
  );
  if (res.exitCode !== 0) {
    throw new Error(`Failed to read homebrew-cask git log: ${res.stderr.slice(0, 200)}`);
  }
  const yearAgo = nowSec - 365 * 86400;
  const twoYearsAgo = nowSec - 730 * 86400;
  const bumpStats = new Map<string, { releases1y: number; releases2y: number; lastTs: number | null }>();
  const allTimestamps = new Map<string, number[]>();

  for (const line of res.stdout.split('\n')) {
    const sep = line.indexOf('|');
    if (sep <= 0) continue;
    const ts = Number(line.slice(0, sep));
    if (!Number.isFinite(ts) || ts < 1_300_000_000) continue;
    const subj = line.slice(sep + 1);

    const anyTok = matchBrewAnyTokenCommit(subj, aliasToCanonical);
    if (anyTok) {
      let arr = allTimestamps.get(anyTok);
      if (!arr) {
        arr = [];
        allTimestamps.set(anyTok, arr);
      }
      arr.push(ts);
    }

    if (ts >= twoYearsAgo) {
      const bumpTok = matchBrewVersionBumpCommit(subj, aliasToCanonical);
      if (bumpTok) {
        let entry = bumpStats.get(bumpTok);
        if (!entry) {
          entry = { releases1y: 0, releases2y: 0, lastTs: null };
          bumpStats.set(bumpTok, entry);
        }
        entry.releases2y++;
        if (ts >= yearAgo) entry.releases1y++;
        if (entry.lastTs == null || ts > entry.lastTs) entry.lastTs = ts;
      }
    }
  }

  const out = new Map<string, CaskReleaseStats>();
  const allTokens = new Set<string>([...bumpStats.keys(), ...allTimestamps.keys()]);
  for (const tok of allTokens) {
    const b = bumpStats.get(tok);
    const tsList = allTimestamps.get(tok) ?? [];
    out.set(tok, {
      releases1y: b?.releases1y ?? 0,
      releases2y: b?.releases2y ?? 0,
      lastTs: b?.lastTs ?? null,
      firstContinuousYear: computeContinuousFirstYear(tsList),
    });
  }
  return out;
}

async function fetchWikidataBirthIndex(): Promise<WikidataBirthIndex> {
  const byUrl = new Map<string, number>();
  const byHost = new Map<string, number>();
  const byRepo = new Map<string, number>();
  const byLabel = new Map<string, number>();
  const putMin = (m: Map<string, number>, k: string, y: number) => {
    if (!k || y < 1970 || y > 2027) return;
    const prev = m.get(k);
    if (prev == null || y < prev) m.set(k, y);
  };

  const queries = [
    `SELECT ?website ?repo ?inception ?pubDate ?itemLabel WHERE {
      ?item wdt:P306 wd:Q14116 .
      { ?item wdt:P571 ?inception . } UNION { ?item wdt:P577 ?pubDate . }
      OPTIONAL { ?item wdt:P856 ?website . }
      OPTIONAL { ?item wdt:P1324 ?repo . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`,
    `SELECT ?website ?repo ?inception ?pubDate ?itemLabel WHERE {
      ?item wdt:P306 wd:Q174666 .
      { ?item wdt:P571 ?inception . } UNION { ?item wdt:P577 ?pubDate . }
      OPTIONAL { ?item wdt:P856 ?website . }
      OPTIONAL { ?item wdt:P1324 ?repo . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`,
    `SELECT ?website ?repo ?inception ?pubDate ?itemLabel WHERE {
      VALUES ?cls { wd:Q7397 wd:Q166142 wd:Q341 wd:Q218616 wd:Q13741 wd:Q6368 wd:Q131212 wd:Q192724 wd:Q1130645 wd:Q210337 wd:Q770480 wd:Q58199 wd:Q828812 wd:Q1150958 }
      ?item wdt:P31 ?cls .
      ?item wdt:P856 ?website .
      { ?item wdt:P571 ?inception . } UNION { ?item wdt:P577 ?pubDate . }
      OPTIONAL { ?item wdt:P1324 ?repo . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`,
  ];

  let anyOk = false;
  await Promise.all(
    queries.map(async (q) => {
      try {
        const res = await fetch(`${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(q)}`, {
          headers: { 'User-Agent': 'assay-macos-benchmark/1.0 (https://assay.flowsrun.com)' },
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) return;
        anyOk = true;
        const j = (await res.json()) as {
          results?: {
            bindings?: Array<{
              website?: { value?: string };
              repo?: { value?: string };
              inception?: { value?: string };
              pubDate?: { value?: string };
              itemLabel?: { value?: string };
            }>;
          };
        };
        for (const b of j.results?.bindings ?? []) {
          const years = [b.inception?.value, b.pubDate?.value]
            .map((v) => (v ? Number(v.slice(0, 4)) : NaN))
            .filter((y) => Number.isFinite(y) && y >= 1970 && y <= 2027);
          if (years.length === 0) continue;
          const y = Math.min(...years);
          if (b.website?.value) {
            putMin(byUrl, normalizeUrlForLookup(b.website.value), y);
            try {
              const h = new URL(b.website.value).hostname.replace(/^www\./, '').toLowerCase();
              if (!GENERIC_HOSTS.has(h)) putMin(byHost, h, y);
            } catch {
              // ignore
            }
          }
          if (b.repo?.value) {
            const gh = extractGithubRepoFromUrl(b.repo.value);
            if (gh) putMin(byRepo, gh.toLowerCase(), y);
          }
          const lbl = b.itemLabel?.value?.trim();
          if (lbl && lbl.length >= 4 && !/^Q\d+$/.test(lbl)) {
            putMin(byLabel, lbl.toLowerCase(), y);
          }
        }
      } catch {
        // Non-fatal: Wikidata timeout degrades gracefully to GitHub + Brew Cask
      }
    })
  );

  return { ok: anyOk, byUrl, byHost, byRepo, byLabel };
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
  const CHUNK_SIZE = 35;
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
          return `r${j}: repository(owner: "${owner}", name: "${name}") { nameWithOwner createdAt stargazerCount forkCount isArchived licenseInfo { spdxId } owner { __typename login } releases(first: 100, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { publishedAt isDraft isPrerelease } } }`;
        })
        .join('\n');
      const query = `query {\n${fields}\n}`;
      const res = await runCmd(['gh', 'api', 'graphql', '-f', `query=${query}`], 60_000);
      if (!res.stdout.trim()) continue;
      try {
        const parsed = JSON.parse(res.stdout) as {
          data?: Record<
            string,
            {
              nameWithOwner?: string;
              createdAt?: string | null;
              stargazerCount?: number;
              forkCount?: number;
              isArchived?: boolean;
              licenseInfo?: { spdxId?: string | null } | null;
              owner?: { __typename?: string; login?: string } | null;
              defaultBranchRef?: {
                target?: {
                  history?: {
                    nodes?: Array<{ author?: { email?: string | null; user?: { login?: string | null } | null } | null }>;
                  };
                };
              } | null;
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
          const authorSet = new Set<string>();
          for (const c of node.defaultBranchRef?.target?.history?.nodes ?? []) {
            const id = (c.author?.user?.login ?? c.author?.email ?? '').toLowerCase().trim();
            if (id && !id.includes('bot') && !id.includes('dependabot') && !id.includes('github-actions')) {
              authorSet.add(id);
            }
          }
          const rawSpdx = node.licenseInfo?.spdxId ?? null;
          const licenseSpdx = rawSpdx && rawSpdx !== 'NOASSERTION' ? rawSpdx : null;
          const createdYear = node.createdAt ? Number(node.createdAt.slice(0, 4)) : null;
          const ownerType =
            node.owner?.__typename === 'Organization'
              ? 'Organization'
              : node.owner?.__typename === 'User'
                ? 'User'
                : null;

          map.set(key, {
            repo: node.nameWithOwner ?? batch[j]!,
            stars: Number(node.stargazerCount ?? 0),
            forks: Number(node.forkCount ?? 0),
            archived: Boolean(node.isArchived),
            createdYear: createdYear != null && Number.isFinite(createdYear) ? createdYear : null,
            licenseSpdx,
            ownerType,
            ownerLogin: node.owner?.login ?? null,
            recentAuthors: 0,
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
  opts?: { forceGitRefresh?: boolean; skipGithub?: boolean; skipWikidata?: boolean }
): Promise<{
  dataset: SignalsDataset;
  outPath: string;
  stats: {
    totalApps: number;
    withInstalls: number;
    withReleases: number;
    withGithub: number;
    withBornYear: number;
    withMaker: number;
    deprecated: number;
  };
}> {
  const nowSec = Math.floor(Date.now() / 1000);
  const [categories, caskIndex, a30, a90, a365, gitSince, wikidata] = await Promise.all([
    loadCategories(repoRoot),
    loadBrewCaskIndex(),
    fetchBrewAnalyticsMap('30d'),
    fetchBrewAnalyticsMap('90d'),
    fetchBrewAnalyticsMap('365d'),
    ensureBrewCaskCommitRepo(Boolean(opts?.forceGitRefresh)),
    opts?.skipWikidata
      ? Promise.resolve<WikidataBirthIndex>({ ok: false, byUrl: new Map(), byHost: new Map(), byRepo: new Map(), byLabel: new Map() })
      : fetchWikidataBirthIndex(),
  ]);

  const allApps: Array<{
    catId: string;
    app: AppSpec;
    report?: AssayReport;
    cask?: BrewCaskEntry;
    ghRepo: string | null;
  }> = [];
  const aliasToCanonical = new Map<string, string>();
  const uniqueGhRepos = new Map<string, string>();

  for (const cat of categories) {
    const [apps, reports] = await Promise.all([
      loadAppsForCategory(repoRoot, cat.id),
      loadReportsForCategory(repoRoot, cat.id),
    ]);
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
      allApps.push({ catId: cat.id, app, report: reports.get(app.id), cask, ghRepo });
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
  let withBornYear = 0;
  let withMaker = 0;
  let deprecated = 0;

  for (const item of allApps) {
    const ghStats = item.ghRepo ? ghResult.map.get(item.ghRepo.toLowerCase()) ?? null : null;
    const sig = deriveAppSignals({
      app: item.app,
      signerAuthority: item.report?.bundle.signerAuthority ?? null,
      cask: item.cask,
      analytics30d: a30,
      analytics90d: a90,
      analytics365d: a365,
      caskReleases,
      githubRepo: item.ghRepo,
      githubStats: ghStats,
      wikidata,
      nowSec,
    });
    const key = `${item.catId}/${item.app.id}`;
    byApp[key] = sig;
    if (sig.brewInstalls365d != null) withInstalls++;
    if (sig.releases1y != null) withReleases++;
    if (sig.githubStars != null) withGithub++;
    if (sig.bornYear != null) withBornYear++;
    if (sig.makerType != null) withMaker++;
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
      wikidata: wikidata.ok,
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
      withBornYear,
      withMaker,
      deprecated,
    },
  };
}
