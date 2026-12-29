import { existsSync } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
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
  const cwebpCode = await runCmd(['cwebp', '-quiet', '-q', '82', '-m', '5', '-resize', '64', '64', inputPath, '-o', outWebpPath]);
  if (cwebpCode === 0 && existsSync(outWebpPath)) {
    const st = await stat(outWebpPath).catch(() => null);
    if (st && st.size > 120) return true;
  }
  const ffCode = await runCmd([
    'ffmpeg', '-y', '-v', 'error', '-i', inputPath,
    '-vf', 'scale=64:64:flags=lanczos',
    '-c:v', 'libwebp', '-q:v', '82', outWebpPath,
  ]);
  if (ffCode === 0 && existsSync(outWebpPath)) {
    const st = await stat(outWebpPath).catch(() => null);
    if (st && st.size > 120) return true;
  }
  await rm(outWebpPath, { force: true }).catch(() => {});
  return false;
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
