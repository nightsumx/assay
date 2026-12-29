import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface BrewCaskEntry {
  token: string;
  name?: string[];
  homepage?: string;
  url?: string;
  version?: string;
  variations?: Record<string, { url?: string; version?: string }>;
  artifacts?: Array<Record<string, unknown>>;
}

let cachedIndex: Map<string, BrewCaskEntry> | null = null;
const CASK_CACHE_PATH = '/tmp/brew-casks.json';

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

async function findFirstFileWithExt(rootDir: string, exts: string[], depth = 0): Promise<string | null> {
  if (depth > 3) return null;
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (e.isFile() && !e.name.startsWith('._')) {
      const lower = e.name.toLowerCase();
      if (exts.some((ext) => lower.endsWith(ext))) return join(rootDir, e.name);
    }
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX' && !e.name.endsWith('.app')) {
      const nested = await findFirstFileWithExt(join(rootDir, e.name), exts, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function normalizeDownloadUrl(rawUrl: string): string {
  // Apache closer.lua returns an HTML mirror selector unless action=download is set.
  if (rawUrl.includes('apache.org/dyn/closer.lua') && !rawUrl.includes('action=download')) {
    return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}action=download`;
  }
  return rawUrl;
}
async function findFirstAppBundle(rootDir: string, depth = 0): Promise<string | null> {
  if (depth > 4) return null;
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (e.isDirectory() && e.name.endsWith('.app')) {
      return join(rootDir, e.name);
    }
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX') {
      const nested = await findFirstAppBundle(join(rootDir, e.name), depth + 1);
      if (nested) return nested;
    }
  }
  return null;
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

    let extractedApp: string | null = null;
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

      const tryAttachDmg = async (dmgPath: string, suffix = ''): Promise<string | null> => {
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
        const app = await findFirstAppBundle(mnt);
        if (app) return app;
        const innerPkg = await findFirstFileWithExt(mnt, ['.pkg']);
        if (innerPkg) return tryExpandPkg(innerPkg, `${suffix}-pkg`);
        return null;
      };

      const tryExpandPkg = async (pkgPath: string, suffix = ''): Promise<string | null> => {
        const expandDir = join(workDir, `pkg${suffix}`);
        const pkgRes = await runCmd(['pkgutil', '--expand-full', pkgPath, expandDir], 120_000);
        if (pkgRes.exitCode !== 0) {
          throw new Error(`pkg expand failed: ${pkgRes.stderr.trim().slice(0, 120)}`);
        }
        return findFirstAppBundle(expandDir);
      };

      const resolveAppFromDir = async (dir: string): Promise<string | null> => {
        const direct = await findFirstAppBundle(dir);
        if (direct) return direct;
        // Many macOS casks wrap a `.dmg` or `.pkg` installer inside a `.zip` / `.tar.*` archive.
        const nestedDmg = await findFirstFileWithExt(dir, ['.dmg']);
        if (nestedDmg) {
          const fromDmg = await tryAttachDmg(nestedDmg, '-nested').catch(() => null);
          if (fromDmg) return fromDmg;
        }
        const nestedPkg = await findFirstFileWithExt(dir, ['.pkg']);
        if (nestedPkg) {
          const fromPkg = await tryExpandPkg(nestedPkg, '-nested').catch(() => null);
          if (fromPkg) return fromPkg;
        }
        return null;
      };

      if (actualExt === '.dmg') {
        try {
          extractedApp = await tryAttachDmg(archivePath);
        } catch (dmgErr) {
          // Some extensionless compressed archives are tarballs rather than UDIF DMGs.
          if (desc.includes('bzip2') || desc.includes('gzip') || desc.includes('xz')) {
            const extractDir = join(workDir, 'ext');
            await mkdir(extractDir, { recursive: true });
            const tarRes = await runCmd(['tar', '-xf', archivePath, '-C', extractDir], 90_000);
            if (tarRes.exitCode === 0) {
              extractedApp = await resolveAppFromDir(extractDir);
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
        extractedApp = await resolveAppFromDir(extractDir);
      } else if (actualExt === '.7z' || actualExt === '.tar.gz' || actualExt === '.tar.xz' || actualExt === '.tar.bz2') {
        const extractDir = join(workDir, 'ext');
        await mkdir(extractDir, { recursive: true });
        const tarRes = await runCmd(['tar', '-xf', archivePath, '-C', extractDir], 90_000);
        if (tarRes.exitCode === 0) {
          extractedApp = await resolveAppFromDir(extractDir);
        }
        if (!extractedApp && actualExt !== '.7z') {
          extractedApp = await tryAttachDmg(archivePath);
        }
      } else if (actualExt === '.pkg') {
        extractedApp = await tryExpandPkg(archivePath);
      }

      if (!extractedApp) {
        throw new Error(`No .app bundle found inside ${actualExt}`);
      }

      return await fn(extractedApp);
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
