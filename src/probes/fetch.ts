import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';

export interface BrewCaskEntry {
  token: string;
  old_tokens?: string[];
  name?: string[];
  homepage?: string;
  url?: string;
  version?: string;
  auto_updates?: boolean;
  deprecated?: boolean;
  deprecation_date?: string | null;
  disabled?: boolean;
  disable_date?: string | null;
  ruby_source_path?: string;
  variations?: Record<string, { url?: string; version?: string }>;
  artifacts?: Array<Record<string, unknown>>;
}

export type BundleRole = 'installer' | 'uninstaller' | 'updater';

export interface CaskArtifactHints {
  token: string;
  names: string[];
  declaredApps: string[];
  declaredPkgs: string[];
  installerOnly: boolean;
  expectedRoles: Set<BundleRole>;
}

export interface AppBundleCandidate {
  absPath: string;
  relPath: string;
  bundleName: string;
  depth: number;
  bundleId: string | null;
  cfBundleName: string | null;
  executableName: string | null;
}

export interface ScoredAppCandidate {
  candidate: AppBundleCandidate;
  score: number;
  matchedDeclaredPath: boolean;
  matchedDeclaredName: boolean;
  detectedRole: BundleRole | null;
}

let cachedIndex: Map<string, BrewCaskEntry> | null = null;
const CASK_CACHE_PATH = '/tmp/brew-casks.json';

const UNINSTALLER_WORDS = new Set(['uninstall', 'uninstaller', 'remover']);
const INSTALLER_WORDS = new Set(['install', 'installer', 'installerbase', 'setup', 'bootstrap', 'bootstrapper', 'minstaller']);
const UPDATER_WORDS = new Set(['updater', 'autoupdate', 'autoupdater', 'softwareupdate']);
const SECONDARY_WORDS = new Set([
  'helper',
  'satellite',
  'shell',
  'admin',
  'crashreporter',
  'daemon',
  'agent',
  'service',
  'migrator',
  'diagnostics',
  'library',
]);

async function runCmd(
  cmd: string[],
  timeoutMs = 180_000,
  stdinText?: string
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, {
    stdin: stdinText !== undefined ? new TextEncoder().encode(stdinText) : undefined,
    stdout: 'pipe',
    stderr: 'pipe',
  });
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

const CASK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export async function loadBrewCaskIndex(): Promise<Map<string, BrewCaskEntry>> {
  if (cachedIndex) return cachedIndex;
  let needFetch = !existsSync(CASK_CACHE_PATH);
  if (!needFetch) {
    const st = await stat(CASK_CACHE_PATH).catch(() => null);
    if (!st || Date.now() - st.mtimeMs > CASK_CACHE_TTL_MS) needFetch = true;
  }
  if (needFetch) {
    const res = await fetch('https://formulae.brew.sh/api/cask.json', {
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`Failed to fetch Homebrew cask index: ${res.status}`);
    await writeFile(CASK_CACHE_PATH, await res.text(), 'utf8');
  }
  const raw = JSON.parse(await readFile(CASK_CACHE_PATH, 'utf8')) as BrewCaskEntry[];
  cachedIndex = new Map(raw.map((c) => [c.token, c]));
  return cachedIndex;
}

export function resolveArm64Url(entry: BrewCaskEntry): string | null {
  const vars = entry.variations ?? {};
  for (const key of ['arm64_tahoe', 'arm64_sequoia', 'arm64_sonoma', 'arm64_ventura', 'arm64_monterey']) {
    if (vars[key]?.url) return vars[key]!.url!;
  }
  return entry.url ?? null;
}

/**
 * Splits identifiers into lowercase tokens across punctuation AND camelCase boundaries
 * so `FormWashCureUpdater` -> `["form", "wash", "cure", "updater"]`.
 */
export function tokenizeIdentifier(raw: string): string[] {
  if (!raw) return [];
  const decamel = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return decamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

function normalizeCompact(raw: string): string {
  return raw.toLowerCase().replace(/\.app$/i, '').replace(/[^a-z0-9]/g, '');
}

function normalizeArtifactPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function detectRolesFromText(texts: string[]): Set<BundleRole> {
  const roles = new Set<BundleRole>();
  for (const txt of texts) {
    const tokens = tokenizeIdentifier(txt);
    for (const t of tokens) {
      if (UNINSTALLER_WORDS.has(t)) roles.add('uninstaller');
      if (INSTALLER_WORDS.has(t)) roles.add('installer');
      if (UPDATER_WORDS.has(t)) roles.add('updater');
    }
  }
  return roles;
}

export function extractCaskArtifactHints(entry: BrewCaskEntry): CaskArtifactHints {
  const declaredApps: string[] = [];
  const declaredPkgs: string[] = [];
  let hasInstallerArtifact = false;

  for (const art of entry.artifacts ?? []) {
    if (Array.isArray(art.app)) {
      for (const item of art.app) {
        if (typeof item === 'string' && item.trim().length > 0) {
          declaredApps.push(normalizeArtifactPath(item.trim()));
        }
      }
    }
    if (Array.isArray(art.pkg)) {
      for (const item of art.pkg) {
        if (typeof item === 'string' && item.trim().length > 0) {
          declaredPkgs.push(normalizeArtifactPath(item.trim()));
        }
      }
    }
    if (art.installer !== undefined) {
      hasInstallerArtifact = true;
    }
  }

  const names = (entry.name ?? []).filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
  const expectedRoles = detectRolesFromText([entry.token, ...names]);

  return {
    token: entry.token,
    names,
    declaredApps,
    declaredPkgs,
    installerOnly: hasInstallerArtifact && declaredApps.length === 0 && declaredPkgs.length === 0,
    expectedRoles,
  };
}

export function detectCandidateRole(candidate: AppBundleCandidate): BundleRole | null {
  const baseName = candidate.bundleName.replace(/\.app$/i, '');
  const roles = detectRolesFromText([
    baseName,
    candidate.cfBundleName ?? '',
    candidate.bundleId ?? '',
    candidate.executableName ?? '',
  ]);
  if (roles.has('uninstaller')) return 'uninstaller';
  if (roles.has('installer')) return 'installer';
  if (roles.has('updater')) return 'updater';
  return null;
}

function extractNestedTail(declaredPath: string): string | null {
  const lower = declaredPath.toLowerCase();
  const idx = lower.indexOf('.app/');
  if (idx === -1) return null;
  return declaredPath.slice(idx + '.app/'.length);
}

/**
 * Pure, deterministic scorer for ranking `.app` candidates discovered inside an archive or `.pkg`.
 * Authoritative Homebrew cask `artifacts.app` declarations dominate, followed by name/token
 * affinity and generic role penalties (uninstaller/installer/updater/secondary) unless the cask
 * itself explicitly represents that role.
 */
export function scoreAppCandidate(candidate: AppBundleCandidate, hints: CaskArtifactHints): ScoredAppCandidate {
  const relLower = candidate.relPath.toLowerCase();
  const baseLower = candidate.bundleName.toLowerCase();
  const candStem = candidate.bundleName.replace(/\.app$/i, '');
  const candCompact = normalizeCompact(candStem);
  const candTokens = new Set(tokenizeIdentifier(candStem));
  const bidTokens = new Set(tokenizeIdentifier(candidate.bundleId ?? ''));

  const targetStrings = [hints.token, ...hints.names];
  const targetCompacts = new Set(targetStrings.map(normalizeCompact).filter((s) => s.length > 0));
  const targetTokens = new Set(targetStrings.flatMap(tokenizeIdentifier));

  let score = 0;
  let matchedDeclaredPath = false;
  let matchedDeclaredName = false;
  let matchedDeclIndex = -1;

  for (let i = 0; i < hints.declaredApps.length; i++) {
    const decl = hints.declaredApps[i]!;
    const declLower = decl.toLowerCase();
    const declBase = basename(decl).toLowerCase();
    const nestedTail = extractNestedTail(decl);

    if (relLower === declLower || relLower.endsWith(`/${declLower}`)) {
      matchedDeclaredPath = true;
      matchedDeclaredName = true;
      matchedDeclIndex = i;
      score += 1000;
      break;
    }
    if (nestedTail && relLower.endsWith(`/${nestedTail.toLowerCase()}`)) {
      matchedDeclaredPath = true;
      matchedDeclaredName = true;
      matchedDeclIndex = i;
      score += 950;
      break;
    }
    if (baseLower === declBase) {
      matchedDeclaredName = true;
      if (matchedDeclIndex === -1) matchedDeclIndex = i;
    }
  }

  if (!matchedDeclaredPath && matchedDeclaredName) {
    score += 700;
  }
  if (matchedDeclIndex >= 0) {
    // Mild declaration-order tie-breaker for suites with peer apps (e.g. Boxy Suite).
    score += Math.max(0, 20 - matchedDeclIndex);
  }

  // Name & token affinity (resolves multi-app casks like p4v vs p4admin, Airfoil vs Airfoil Satellite).
  if (candCompact.length > 0 && targetCompacts.has(candCompact)) {
    score += 300;
  } else if (candTokens.size > 0 && targetTokens.size > 0) {
    let overlap = 0;
    for (const t of candTokens) {
      if (targetTokens.has(t)) overlap++;
    }
    if (overlap > 0) {
      const precision = overlap / candTokens.size;
      const recall = overlap / targetTokens.size;
      const f1 = (2 * precision * recall) / (precision + recall);
      score += Math.round(f1 * 220);
    } else if (candCompact.length >= 3) {
      for (const tc of targetCompacts) {
        if (tc.includes(candCompact) || candCompact.includes(tc)) {
          score += 120;
          break;
        }
      }
    }
  }

  for (const t of targetTokens) {
    if (t.length >= 3 && bidTokens.has(t)) {
      score += 40;
      break;
    }
  }

  // Generic role penalties — automatically waived if the cask itself is that kind of utility.
  const detectedRole = detectCandidateRole(candidate);
  if (detectedRole === 'uninstaller' && !hints.expectedRoles.has('uninstaller')) {
    score -= 900;
  } else if (detectedRole === 'installer' && !hints.expectedRoles.has('installer')) {
    score -= 750;
  } else if (detectedRole === 'updater' && !hints.expectedRoles.has('updater')) {
    score -= 650;
  }

  // Secondary companion penalty (e.g. "Doomsday Shell", "Airfoil Satellite", "p4admin").
  for (const w of SECONDARY_WORDS) {
    if ((candTokens.has(w) || bidTokens.has(w)) && !targetTokens.has(w)) {
      score -= 150;
      break;
    }
  }

  score -= candidate.depth * 10;

  return {
    candidate,
    score,
    matchedDeclaredPath,
    matchedDeclaredName,
    detectedRole,
  };
}

export function selectBestAppBundle(
  candidates: AppBundleCandidate[],
  hints: CaskArtifactHints
): ScoredAppCandidate | null {
  if (candidates.length === 0) return null;
  const scored = candidates.map((c) => scoreAppCandidate(c, hints));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.candidate.relPath.localeCompare(b.candidate.relPath);
  });
  return scored[0]!;
}

/**
 * Guardrail preventing installer/uninstaller shells (e.g. Qt Installer Framework `installerbase`,
 * stub downloaders, or uninstaller bundles) from masquerading as real application bundles.
 */
export function validateSelectedAppCandidate(selected: ScoredAppCandidate, hints: CaskArtifactHints): void {
  const { candidate, matchedDeclaredPath, matchedDeclaredName, detectedRole } = selected;
  const matchedDeclared = matchedDeclaredPath || matchedDeclaredName;

  if (hints.installerOnly && !hints.expectedRoles.has('installer')) {
    throw new Error(
      `Cask '${hints.token}' only distributes an installer shell (${candidate.bundleName}, ${candidate.bundleId ?? 'unknown'}); no standalone .app bundle`
    );
  }

  if (detectedRole && !hints.expectedRoles.has(detectedRole) && !matchedDeclared) {
    throw new Error(
      `Resolved '${candidate.bundleName}' (${candidate.bundleId ?? 'unknown'}) looks like a ${detectedRole} shell rather than the main app for cask '${hints.token}'`
    );
  }
}

async function readAppCandidate(
  rootDir: string,
  absPath: string,
  depth: number
): Promise<AppBundleCandidate | null> {
  const plistPath = join(absPath, 'Contents', 'Info.plist');
  if (!existsSync(plistPath)) return null;

  let bundleId: string | null = null;
  let cfBundleName: string | null = null;
  let executableName: string | null = null;
  const plistRes = await runCmd(['plutil', '-convert', 'json', '-o', '-', plistPath], 8_000);
  if (plistRes.exitCode === 0) {
    try {
      const parsed = JSON.parse(plistRes.stdout) as Record<string, unknown>;
      if (typeof parsed.CFBundleIdentifier === 'string') bundleId = parsed.CFBundleIdentifier;
      if (typeof parsed.CFBundleName === 'string') cfBundleName = parsed.CFBundleName;
      else if (typeof parsed.CFBundleDisplayName === 'string') cfBundleName = parsed.CFBundleDisplayName;
      if (typeof parsed.CFBundleExecutable === 'string') executableName = parsed.CFBundleExecutable;
    } catch {
      // Ignore malformed plist JSON; bundleName still allows ranking.
    }
  }

  const relPath = relative(rootDir, absPath).split(sep).join('/');
  return {
    absPath,
    relPath,
    bundleName: basename(absPath),
    depth,
    bundleId,
    cfBundleName,
    executableName,
  };
}

export async function discoverAppBundlesInDir(
  rootDir: string,
  hints: CaskArtifactHints
): Promise<AppBundleCandidate[]> {
  const foundPaths = new Map<string, number>();
  const recordPath = (absPath: string, depth: number) => {
    const key = resolve(absPath);
    if (!foundPaths.has(key) && existsSync(join(absPath, 'Contents', 'Info.plist'))) {
      foundPaths.set(key, depth);
    }
  };

  // Stage 1: Direct lookup of declared cask artifact paths (handles UF_HIDDEN apps like
  // Parallels Desktop.app and nested payloads like OverSight/Kimi installers).
  const topEntries = await readdir(rootDir, { withFileTypes: true }).catch(() => []);
  const singleTopDir = (() => {
    const visibleDirs = topEntries.filter(
      (e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX' && !e.name.endsWith('.app')
    );
    return visibleDirs.length === 1 ? join(rootDir, visibleDirs[0]!.name) : null;
  })();

  const nestedTails: string[] = [];
  for (const decl of hints.declaredApps) {
    const tail = extractNestedTail(decl);
    if (tail) nestedTails.push(tail);
    const direct = join(rootDir, decl);
    recordPath(direct, decl.split('/').length - 1);
    if (singleTopDir) {
      recordPath(join(singleTopDir, decl), decl.split('/').length);
    }
  }

  // Stage 2: Full deterministic walk collecting ALL top-level `.app` bundles (never short-circuiting
  // on the first readdir hit), plus any declared nested `.app` payloads inside outer bundles.
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 5) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
      if (!e.isDirectory()) continue;
      const fullPath = join(dir, e.name);
      if (e.name.endsWith('.app')) {
        for (const tail of nestedTails) {
          recordPath(join(fullPath, tail), depth + tail.split('/').length);
        }
        recordPath(fullPath, depth);
        // Do not blindly descend into `.app/Contents` to avoid grabbing internal Electron/Sparkle helpers.
        continue;
      }
      await walk(fullPath, depth + 1);
    }
  };
  await walk(rootDir, 0);

  const candidates = await Promise.all(
    [...foundPaths.entries()].map(([absPath, depth]) => readAppCandidate(rootDir, absPath, depth))
  );
  return candidates.filter((c): c is AppBundleCandidate => c !== null);
}

async function findFilesWithExt(rootDir: string, exts: string[], depth = 0): Promise<string[]> {
  if (depth > 3) return [];
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const matches: string[] = [];
  for (const e of entries) {
    if (e.isFile() && !e.name.startsWith('._') && !e.name.startsWith('.')) {
      const lower = e.name.toLowerCase();
      if (exts.some((ext) => lower.endsWith(ext))) matches.push(join(rootDir, e.name));
    }
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX' && !e.name.endsWith('.app')) {
      matches.push(...(await findFilesWithExt(join(rootDir, e.name), exts, depth + 1)));
    }
  }
  return matches.sort();
}

function prioritizePkgFiles(pkgPaths: string[], declaredPkgs: string[]): string[] {
  if (declaredPkgs.length === 0) return pkgPaths;
  const declSet = new Set(declaredPkgs.map((p) => basename(p).toLowerCase()));
  return [...pkgPaths].sort((a, b) => {
    const am = declSet.has(basename(a).toLowerCase()) ? 0 : 1;
    const bm = declSet.has(basename(b).toLowerCase()) ? 0 : 1;
    if (am !== bm) return am - bm;
    return a.localeCompare(b);
  });
}

function normalizeDownloadUrl(rawUrl: string): string {
  // Apache closer.lua returns an HTML mirror selector unless action=download is set.
  if (rawUrl.includes('apache.org/dyn/closer.lua') && !rawUrl.includes('action=download')) {
    return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}action=download`;
  }
  return rawUrl;
}

/**
 * Downloads a macOS Homebrew cask archive, mounts/extracts its `.app` bundle into an isolated
 * temp location, invokes `fn(extractedAppPath)` in-place (zero `ditto` copy overhead),
 * and guarantees full unmount + cleanup in `finally`.
 */
export async function withCaskAppBundle<T>(
  appId: string,
  brewCask: string,
  fn: (appPath: string) => Promise<T>,
  cacheRoot = '/tmp/assay-cache'
): Promise<T> {
  const dlDir = join(cacheRoot, 'dl');
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const workDir = join(cacheRoot, 'work', `${appId}-${nonce}`);

  const index = await loadBrewCaskIndex();
  const entry = index.get(brewCask);
  if (!entry) throw new Error(`Unknown Homebrew cask '${brewCask}'`);
  const hints = extractCaskArtifactHints(entry);
  if (hints.installerOnly && !hints.expectedRoles.has('installer')) {
    throw new Error(`Cask '${brewCask}' only distributes an installer artifact; no standalone .app bundle`);
  }

  const rawUrl = resolveArm64Url(entry);
  if (!rawUrl) throw new Error(`No download URL for cask '${brewCask}'`);
  const url = normalizeDownloadUrl(rawUrl);

  await mkdir(dlDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  const cleanUrl = url.split('?')[0] ?? url;
  const lower = cleanUrl.toLowerCase();
  const ext = lower.endsWith('.dmg')
    ? '.dmg'
    : lower.endsWith('.zip')
      ? '.zip'
      : lower.endsWith('.7z')
        ? '.7z'
        : lower.endsWith('.tar.gz') || lower.endsWith('.tgz')
          ? '.tar.gz'
          : lower.endsWith('.tar.xz')
            ? '.tar.xz'
            : lower.endsWith('.tar.bz2') || lower.endsWith('.tbz2')
              ? '.tar.bz2'
              : lower.endsWith('.pkg')
                ? '.pkg'
                : '.bin';
  const archivePath = join(dlDir, `${appId}-${nonce}${ext}`);

  try {
    const curlDownload = (userAgent: string) =>
      runCmd(
        [
          'curl', '-fsSL',
          '--retry', '2',
          '--retry-all-errors',
          '--retry-delay', '2',
          '--connect-timeout', '15',
          '--speed-limit', '15000',
          '--speed-time', '25',
          '--max-time', '150',
          '-A', userAgent,
          url, '-o', archivePath,
        ],
        165_000
      );

    let dlRes = await curlDownload('Homebrew/4.4.0 (Macintosh; arm64 Mac OS X 15.0)');
    if (dlRes.exitCode !== 0 && dlRes.stderr.includes('403')) {
      dlRes = await curlDownload('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15');
    }
    if (dlRes.exitCode !== 0) {
      throw new Error(`download failed (${dlRes.exitCode}): ${dlRes.stderr.trim().slice(0, 120)}`);
    }

    let selected: ScoredAppCandidate | null = null;
    const mountedPoints: string[] = [];

    try {
      // Honor explicit `.dmg` extension first because compressed UDIF DMGs often report
      // `xz compressed`, `gzip compressed`, or `bzip2 compressed` under `file -b`.
      const fileRes = await runCmd(['file', '-b', archivePath], 10_000);
      const desc = fileRes.stdout.toLowerCase();
      if (desc.includes('html document') || desc.includes('xml ') || desc.includes('ascii text')) {
        throw new Error(`downloaded non-archive (${desc.trim().slice(0, 60)})`);
      }
      let actualExt = ext;
      if (ext === '.dmg') {
        actualExt = '.dmg';
      } else if (desc.includes('zip archive')) {
        actualExt = '.zip';
      } else if (desc.includes('7-zip archive')) {
        actualExt = '.7z';
      } else if (desc.includes('xar archive')) {
        actualExt = '.pkg';
      } else if (desc.includes('tar archive')) {
        actualExt = '.tar.gz';
      } else if (desc.includes('xz compressed')) {
        actualExt = ext === '.tar.xz' ? '.tar.xz' : '.dmg';
      } else if (desc.includes('gzip compressed')) {
        actualExt = ext === '.tar.gz' ? '.tar.gz' : '.dmg';
      } else if (desc.includes('bzip2 compressed')) {
        actualExt = ext === '.tar.bz2' ? '.tar.bz2' : '.dmg';
      } else if (actualExt === '.bin') {
        actualExt = '.dmg';
      }

      const tryExpandPkgCandidates = async (pkgPath: string, suffix = ''): Promise<AppBundleCandidate[]> => {
        const expandDir = join(workDir, `pkg${suffix}`);
        const pkgRes = await runCmd(['pkgutil', '--expand-full', pkgPath, expandDir], 120_000);
        if (pkgRes.exitCode !== 0) {
          throw new Error(`pkg expand failed: ${pkgRes.stderr.trim().slice(0, 120)}`);
        }
        return discoverAppBundlesInDir(expandDir, hints);
      };

      const resolveCandidatesFromDir = async (dir: string, suffix = ''): Promise<AppBundleCandidate[]> => {
        const direct = await discoverAppBundlesInDir(dir, hints);
        const bestDirect = selectBestAppBundle(direct, hints);
        const directIsStrong =
          bestDirect !== null &&
          (bestDirect.matchedDeclaredPath ||
            bestDirect.matchedDeclaredName ||
            (bestDirect.detectedRole === null && hints.declaredPkgs.length === 0));
        if (directIsStrong) return direct;

        // If no strong `.app` was found directly (or only an installer/uninstaller shell sits next
        // to a nested `.dmg`/`.pkg`), also inspect nested containers and rank all candidates together.
        const merged = [...direct];
        const nestedDmgs = await findFilesWithExt(dir, ['.dmg']);
        for (let i = 0; i < nestedDmgs.length; i++) {
          const fromDmg = await tryAttachDmgCandidates(nestedDmgs[i]!, `${suffix}-nested-${i}`).catch(() => []);
          merged.push(...fromDmg);
        }
        const nestedPkgs = prioritizePkgFiles(await findFilesWithExt(dir, ['.pkg']), hints.declaredPkgs);
        for (let i = 0; i < nestedPkgs.length; i++) {
          const fromPkg = await tryExpandPkgCandidates(nestedPkgs[i]!, `${suffix}-pkg-${i}`).catch(() => []);
          merged.push(...fromPkg);
          if (selectBestAppBundle(merged, hints)?.matchedDeclaredName) break;
        }
        return merged;
      };

      const tryAttachDmgCandidates = async (dmgPath: string, suffix = ''): Promise<AppBundleCandidate[]> => {
        const mnt = join(workDir, `mnt${suffix}`);
        await mkdir(mnt, { recursive: true });
        // Pipe "Y\n" so DMGs with EULA prompts accept non-interactively instead of hanging.
        const attach = await runCmd(
          ['hdiutil', 'attach', '-nobrowse', '-readonly', '-noverify', '-mountpoint', mnt, dmgPath],
          90_000,
          'Y\nY\n'
        );
        if (attach.exitCode !== 0) {
          throw new Error(`hdiutil attach failed: ${attach.stderr.trim().slice(0, 120)}`);
        }
        mountedPoints.push(mnt);
        return resolveCandidatesFromDir(mnt, `${suffix}-dmg`);
      };

      let candidates: AppBundleCandidate[] = [];
      if (actualExt === '.dmg') {
        try {
          candidates = await tryAttachDmgCandidates(archivePath);
        } catch (dmgErr) {
          // Some extensionless compressed archives are tarballs rather than UDIF DMGs.
          if (desc.includes('bzip2') || desc.includes('gzip') || desc.includes('xz')) {
            const extractDir = join(workDir, 'ext');
            await mkdir(extractDir, { recursive: true });
            const tarRes = await runCmd(['tar', '-xf', archivePath, '-C', extractDir], 90_000);
            if (tarRes.exitCode === 0) {
              candidates = await resolveCandidatesFromDir(extractDir, '-tar');
            } else {
              throw dmgErr;
            }
          } else {
            throw dmgErr;
          }
        }
      } else if (actualExt === '.zip') {
        const extractDir = join(workDir, 'ext');
        await mkdir(extractDir, { recursive: true });
        let unz = await runCmd(['ditto', '-x', '-k', archivePath, extractDir], 90_000);
        if (unz.exitCode !== 0) {
          unz = await runCmd(['tar', '-xf', archivePath, '-C', extractDir], 90_000);
        }
        if (unz.exitCode !== 0) {
          throw new Error(`zip extract failed: ${unz.stderr.trim().slice(0, 120)}`);
        }
        candidates = await resolveCandidatesFromDir(extractDir, '-zip');
      } else if (actualExt === '.7z' || actualExt === '.tar.gz' || actualExt === '.tar.xz' || actualExt === '.tar.bz2') {
        const extractDir = join(workDir, 'ext');
        await mkdir(extractDir, { recursive: true });
        const tarRes = await runCmd(['tar', '-xf', archivePath, '-C', extractDir], 90_000);
        if (tarRes.exitCode === 0) {
          candidates = await resolveCandidatesFromDir(extractDir, '-arc');
        }
        if (candidates.length === 0 && actualExt !== '.7z') {
          candidates = await tryAttachDmgCandidates(archivePath, '-fallback');
        }
      } else if (actualExt === '.pkg') {
        candidates = await tryExpandPkgCandidates(archivePath);
      }

      selected = selectBestAppBundle(candidates, hints);
      if (!selected) {
        throw new Error(`No .app bundle found inside ${actualExt}`);
      }
      validateSelectedAppCandidate(selected, hints);

      return await fn(selected.candidate.absPath);
    } finally {
      for (const mnt of mountedPoints.reverse()) {
        await runCmd(['hdiutil', 'detach', '-force', mnt], 20_000).catch(() => {});
      }
    }
  } finally {
    await rm(archivePath, { force: true }).catch(() => {});
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Downloads and copies a cask `.app` bundle into `cacheAppsDir/<appId>.app` for VirtioFS VM runs.
 */
export async function fetchAndExtractCaskApp(
  appId: string,
  brewCask: string,
  cacheRoot = '/tmp/assay-cache'
): Promise<string> {
  const appsDir = join(cacheRoot, 'apps');
  const targetApp = join(appsDir, `${appId}.app`);

  if (existsSync(join(targetApp, 'Contents', 'Info.plist'))) {
    return targetApp;
  }

  await mkdir(appsDir, { recursive: true });
  return withCaskAppBundle(
    appId,
    brewCask,
    async (extractedApp) => {
      await rm(targetApp, { recursive: true, force: true });
      const copyRes = await runCmd(['ditto', extractedApp, targetApp], 180_000);
      if (copyRes.exitCode !== 0) {
        throw new Error(`ditto copy failed: ${copyRes.stderr.trim().slice(0, 120)}`);
      }
      // Strip quarantine on the host cache copy so VirtioFS read-only mounts launch cleanly inside VMs.
      await runCmd(['xattr', '-dr', 'com.apple.quarantine', targetApp], 15_000).catch(() => {});
      return targetApp;
    },
    cacheRoot
  );
}
