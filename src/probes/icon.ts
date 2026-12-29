import { existsSync } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export function appIconKey(app: { id: string; install?: { brewCask?: string } }): string {
  return (app.install?.brewCask ?? app.id).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

const SWIFT_ICON_EXTRACTOR = `import AppKit
import Foundation

guard CommandLine.arguments.count >= 3 else {
  fputs("usage: assay-icon-extract <app-path> <out-png> [size]\\n", stderr)
  exit(2)
}

let appPath = CommandLine.arguments[1]
let outPath = CommandLine.arguments[2]
let px = CommandLine.arguments.count >= 4 ? (Int(CommandLine.arguments[3]) ?? 64) : 64

func renderPng(_ image: NSImage, size: Int) -> Data? {
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else { return nil }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSGraphicsContext.current?.imageInterpolation = .high
  image.draw(
    in: NSRect(x: 0, y: 0, width: size, height: size),
    from: .zero,
    operation: .copy,
    fraction: 1.0
  )
  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])
}

let fm = FileManager.default
let resourcesDir = (appPath as NSString).appendingPathComponent("Contents/Resources")
let plistPath = (appPath as NSString).appendingPathComponent("Contents/Info.plist")

var candidates: [String] = []
var plistIconName: String? = nil
if let data = fm.contents(atPath: plistPath),
   let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] {
  if let iconFile = plist["CFBundleIconFile"] as? String, !iconFile.isEmpty {
    candidates.append(iconFile)
    if !iconFile.lowercased().hasSuffix(".icns") {
      candidates.append(iconFile + ".icns")
    }
  }
  if let iconName = plist["CFBundleIconName"] as? String, !iconName.isEmpty {
    plistIconName = iconName
    candidates.append(iconName)
    if !iconName.lowercased().hasSuffix(".icns") {
      candidates.append(iconName + ".icns")
    }
  }
}

var chosen: NSImage? = nil

// 1. Direct .icns read (100% deterministic on headless CI & read-only mounted DMGs).
for name in candidates {
  let full = (resourcesDir as NSString).appendingPathComponent(name)
  if fm.fileExists(atPath: full), let img = NSImage(contentsOfFile: full), img.isValid {
    chosen = img
    break
  }
}

// 2. Fallback to Bundle resource lookup (handles compiled Assets.car icons like Safari/Notes/Passwords).
if chosen == nil, let bundle = Bundle(path: appPath) {
  if let iconName = plistIconName, let img = bundle.image(forResource: iconName), img.isValid {
    chosen = img
  }
}

// 3. Fallback to any .icns in Contents/Resources if Info.plist omitted CFBundleIconFile.
if chosen == nil, let items = try? fm.contentsOfDirectory(atPath: resourcesDir) {
  let icnsFiles = items.filter { $0.lowercased().hasSuffix(".icns") }.sorted { a, b in
    let al = a.lowercased(), bl = b.lowercased()
    let aPref = (al.contains("app") || al.contains("icon")) ? 0 : 1
    let bPref = (bl.contains("app") || bl.contains("icon")) ? 0 : 1
    if aPref != bPref { return aPref < bPref }
    return a.count < b.count
  }
  for f in icnsFiles {
    let full = (resourcesDir as NSString).appendingPathComponent(f)
    if let img = NSImage(contentsOfFile: full), img.isValid {
      chosen = img
      break
    }
  }
}

// 4. Final fallback: NSWorkspace icon, rejecting generic macOS application bundle placeholder.
var pngData: Data? = chosen.flatMap { renderPng($0, size: px) }
if pngData == nil {
  let wsIcon = NSWorkspace.shared.icon(forFile: appPath)
  let genericIcon = NSWorkspace.shared.icon(for: .applicationBundle)
  if let wsPng = renderPng(wsIcon, size: px) {
    let genPng = renderPng(genericIcon, size: px)
    if genPng == nil || wsPng != genPng {
      pngData = wsPng
    }
  }
}

guard let finalPng = pngData else {
  exit(1)
}
try finalPng.write(to: URL(fileURLWithPath: outPath))
`;

const HELPER_BIN = '/tmp/assay-icon-extract-v1';
const HELPER_SRC = '/tmp/assay-icon-extract-v1.swift';
let compilePromise: Promise<string> | null = null;

async function ensureHelperBinary(): Promise<string> {
  if (existsSync(HELPER_BIN)) return HELPER_BIN;
  if (!compilePromise) {
    compilePromise = (async () => {
      await writeFile(HELPER_SRC, SWIFT_ICON_EXTRACTOR, 'utf8');
      const proc = Bun.spawn(['swiftc', '-O', HELPER_SRC, '-o', HELPER_BIN], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      if (code !== 0) {
        compilePromise = null;
        throw new Error(`swiftc failed (${code}): ${stderr.trim().slice(0, 160)}`);
      }
      return HELPER_BIN;
    })();
  }
  return compilePromise;
}

async function runCmd(cmd: string[], timeoutMs = 15_000): Promise<number> {
  const proc = Bun.spawn(cmd, { stdout: 'ignore', stderr: 'ignore' });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  try {
    return await proc.exited;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Encodes a PNG/image file into a crisp 64×64 WebP icon using `cwebp` (or `ffmpeg` fallback).
 */
export async function encodeIconWebp(inputPath: string, outWebpPath: string): Promise<boolean> {
  await mkdir(dirname(outWebpPath), { recursive: true });
  // Write to a sibling temp file and atomically rename so a failed upgrade never deletes an existing icon.
  const tmpOut = `${outWebpPath}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  try {
    const cwebpCode = await runCmd(['cwebp', '-quiet', '-q', '82', '-m', '5', '-resize', '64', '64', inputPath, '-o', tmpOut]);
    if (cwebpCode === 0 && existsSync(tmpOut)) {
      const st = await stat(tmpOut).catch(() => null);
      if (st && st.size > 120) {
        await rename(tmpOut, outWebpPath);
        return true;
      }
    }
    const ffCode = await runCmd([
      'ffmpeg', '-y', '-v', 'error', '-i', inputPath,
      '-vf', 'scale=64:64:flags=lanczos',
      '-c:v', 'libwebp', '-q:v', '82', tmpOut,
    ]);
    if (ffCode === 0 && existsSync(tmpOut)) {
      const st = await stat(tmpOut).catch(() => null);
      if (st && st.size > 120) {
        await rename(tmpOut, outWebpPath);
        return true;
      }
    }
    return false;
  } finally {
    await rm(tmpOut, { force: true }).catch(() => {});
  }
}

/**
 * Extracts a real 64×64 Retina WebP icon directly from a macOS `.app` bundle
 * (supports both `.icns` and compiled `Assets.car`, rejecting generic placeholders).
 */
export async function extractAppIconWebp(appPath: string, outWebpPath: string): Promise<boolean> {
  if (!existsSync(appPath)) return false;
  const helper = await ensureHelperBinary();
  const tmpPng = join('/tmp', `assay-ico-${basename(outWebpPath)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
  try {
    const code = await runCmd([helper, appPath, tmpPng, '64'], 15_000);
    if (code !== 0 || !existsSync(tmpPng)) return false;
    return await encodeIconWebp(tmpPng, outWebpPath);
  } finally {
    await rm(tmpPng, { force: true }).catch(() => {});
  }
}

async function fetchSiteImageBytes(url: string): Promise<{ bytes: Uint8Array; ext: string } | null> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15' },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('svg')) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength < 250) return null;
    const ext = ct.includes('png')
      ? '.png'
      : ct.includes('webp')
        ? '.webp'
        : ct.includes('jpeg') || ct.includes('jpg')
          ? '.jpg'
          : ct.includes('icon') || url.toLowerCase().endsWith('.ico')
            ? '.ico'
            : '.png';
    return { bytes: buf, ext };
  } catch {
    return null;
  }
}

async function discoverSiteIconUrls(website: string): Promise<string[]> {
  const urls: string[] = [];
  let parsed: URL;
  try {
    parsed = new URL(website);
  } catch {
    return urls;
  }
  const host = parsed.hostname;

  if (host === 'github.com' || host === 'www.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0]) urls.push(`https://github.com/${parts[0]}.png?size=128`);
  }

  try {
    const res = await fetch(website, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15' },
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 60_000);
      const linkMatches = html.matchAll(/<link\b[^>]*rel=["']([^"']*icon[^"']*)["'][^>]*>/gi);
      const found: Array<{ prio: number; href: string }> = [];
      for (const m of linkMatches) {
        const tag = m[0];
        const rel = (m[1] ?? '').toLowerCase();
        const hrefM = tag.match(/href=["']([^"']+)["']/i);
        if (!hrefM?.[1]) continue;
        const href = hrefM[1];
        if (href.toLowerCase().endsWith('.svg') || href.startsWith('data:')) continue;
        const prio = rel.includes('apple-touch-icon') ? 0 : href.toLowerCase().endsWith('.png') ? 1 : 2;
        try {
          found.push({ prio, href: new URL(href, res.url).toString() });
        } catch {}
      }
      found.sort((a, b) => a.prio - b.prio);
      for (const f of found.slice(0, 3)) urls.push(f.href);
    }
  } catch {}

  urls.push(`${parsed.origin}/apple-touch-icon.png`);
  urls.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  return [...new Set(urls)];
}

/**
 * Tier-2 fallback: harvests official app icon from GitHub org avatar / `apple-touch-icon` /
 * high-res site favicon and encodes as 64×64 WebP.
 */
export async function extractSiteIconWebp(website: string, outWebpPath: string): Promise<boolean> {
  const urls = await discoverSiteIconUrls(website);
  for (const url of urls) {
    const img = await fetchSiteImageBytes(url);
    if (!img) continue;
    const tmp = join('/tmp', `assay-site-ico-${basename(outWebpPath)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${img.ext}`);
    try {
      await writeFile(tmp, img.bytes);
      let inputForWebp = tmp;
      if (img.ext === '.ico') {
        const pngTmp = `${tmp}.png`;
        const code = await runCmd(['sips', '-s', 'format', 'png', tmp, '--out', pngTmp], 10_000);
        if (code === 0 && existsSync(pngTmp)) inputForWebp = pngTmp;
      }
      const ok = await encodeIconWebp(inputForWebp, outWebpPath);
      await rm(`${tmp}.png`, { force: true }).catch(() => {});
      if (ok) return true;
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }
  return false;
}

export type IconSource = 'cached' | 'native' | 'site' | 'none';

/**
 * First-class Assay engine icon probe:
 * Tier 1: real macOS `.app` bundle icon (`.icns` / `Assets.car` / non-generic NSWorkspace)
 * Tier 2: official website / GitHub avatar fallback (when `allowSiteFallback` is enabled)
 */
export async function ensureAppIcon(opts: {
  appPath?: string | null;
  website?: string;
  outWebpPath: string;
  force?: boolean;
  allowSiteFallback?: boolean;
}): Promise<IconSource> {
  if (!opts.force && existsSync(opts.outWebpPath)) return 'cached';
  if (opts.appPath && existsSync(opts.appPath)) {
    if (await extractAppIconWebp(opts.appPath, opts.outWebpPath)) return 'native';
  }
  if (opts.allowSiteFallback !== false && opts.website) {
    if (await extractSiteIconWebp(opts.website, opts.outWebpPath)) return 'site';
  }
  return 'none';
}
