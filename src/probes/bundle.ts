import { readdir, stat, readFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import type { CpuArch, RuntimeStack, StaticBundleAudit } from '../schema/types.ts';

interface TelemetrySignature {
  name: string;
  pathPatterns: RegExp[];
  binaryNeedles: string[];
}

// High-precision signatures: require framework/library path or unambiguous SDK domain/symbol
// so we never false-positive on generic words.
const TELEMETRY_SIGNATURES: TelemetrySignature[] = [
  {
    name: 'Sentry',
    pathPatterns: [/Sentry\.framework/i, /sentry-cocoa/i, /@sentry\//i],
    binaryNeedles: ['ingest.sentry.io', 'SentrySDK', 'sentry_init', '"@sentry"'],
  },
  {
    name: 'Amplitude',
    pathPatterns: [/Amplitude\.framework/i, /@amplitude\//i],
    binaryNeedles: ['api2.amplitude.com', 'api.amplitude.com', '"@amplitude"'],
  },
  {
    name: 'Mixpanel',
    pathPatterns: [/Mixpanel\.framework/i, /mixpanel/i],
    binaryNeedles: ['api.mixpanel.com', 'api-js.mixpanel.com', '"mixpanel"'],
  },
  {
    name: 'PostHog',
    pathPatterns: [/PostHog\.framework/i, /posthog/i],
    binaryNeedles: ['app.posthog.com', 'us.i.posthog.com', 'eu.i.posthog.com', '"posthog-js"', '"posthog-node"'],
  },
  {
    name: 'Firebase / Google Analytics',
    pathPatterns: [/FirebaseAnalytics\.framework/i, /FirebaseCrashlytics\.framework/i, /GoogleAnalytics/i],
    binaryNeedles: ['app-measurement.com', 'firebaseinstallations.googleapis.com'],
  },
  {
    name: 'Segment',
    pathPatterns: [/Analytics\.framework/i, /@segment\//i],
    binaryNeedles: ['api.segment.io'],
  },
  {
    name: 'Datadog',
    pathPatterns: [/DatadogCore\.framework/i, /dd-sdk/i],
    binaryNeedles: ['browser-intake-datadoghq.com', 'logs.browser-intake-datadoghq.com'],
  },
  {
    name: 'Bugsnag',
    pathPatterns: [/Bugsnag\.framework/i, /@bugsnag\//i],
    binaryNeedles: ['notify.bugsnag.com'],
  },
  {
    name: 'AppCenter / Visual Studio',
    pathPatterns: [/AppCenter\.framework/i, /AppCenterAnalytics/i],
    binaryNeedles: ['in.appcenter.ms'],
  },
  {
    name: 'TelemetryDeck',
    pathPatterns: [/TelemetryClient/i, /TelemetryDeck/i],
    binaryNeedles: ['nom.telemetrydeck.com'],
  },
  {
    name: 'Umeng',
    pathPatterns: [/UMCommon/i, /UMAnalytics/i],
    binaryNeedles: ['ulogs.umeng.com'],
  },
  {
    name: 'SensorsData',
    pathPatterns: [/SensorsAnalyticsSDK/i],
    binaryNeedles: ['sensorsdata.cn'],
  },
  {
    name: 'Aptabase',
    pathPatterns: [/Aptabase/i],
    binaryNeedles: ['us.aptabase.com', 'eu.aptabase.com'],
  },
  {
    name: 'Statsig',
    pathPatterns: [/Statsig\.framework/i],
    binaryNeedles: ['statsigapi.net'],
  },
  {
    name: 'LaunchDarkly',
    pathPatterns: [/LaunchDarkly\.framework/i],
    binaryNeedles: ['events.launchdarkly.com'],
  },
  {
    name: 'Plausible',
    pathPatterns: [],
    binaryNeedles: ['plausible.io/api/event'],
  },
  {
    name: 'Heap',
    pathPatterns: [/Heap\.framework/i],
    binaryNeedles: ['heapanalytics.com'],
  },
  {
    name: 'FullStory',
    pathPatterns: [/FullStory\.framework/i],
    binaryNeedles: ['rs.fullstory.com', 'fullstory.com/s/fs.js'],
  },
  {
    name: 'Intercom',
    pathPatterns: [/Intercom\.framework/i],
    binaryNeedles: ['api-iam.intercom.io'],
  },
  {
    name: 'Pendo',
    pathPatterns: [/Pendo\.framework/i],
    binaryNeedles: ['app.pendo.io'],
  },
  {
    name: 'New Relic',
    pathPatterns: [/NewRelic\.framework/i],
    binaryNeedles: ['mobile-collector.newrelic.com'],
  },
  {
    name: 'AppsFlyer',
    pathPatterns: [/AppsFlyerLib\.framework/i],
    binaryNeedles: ['appsflyer.com'],
  },
  {
    name: 'Rollbar',
    pathPatterns: [/Rollbar\.framework/i],
    binaryNeedles: ['api.rollbar.com'],
  },
  {
    name: 'LogRocket',
    pathPatterns: [],
    binaryNeedles: ['cdn.logrocket.io'],
  },
  {
    name: 'Snowplow',
    pathPatterns: [/SnowplowTracker/i],
    binaryNeedles: ['com.snowplowanalytics'],
  },
  {
    name: 'Microsoft Clarity',
    pathPatterns: [],
    binaryNeedles: ['www.clarity.ms'],
  },
  {
    name: 'ByteDance Rangers',
    pathPatterns: [/RangersAppLog/i],
    binaryNeedles: ['mcs.snssdk.com'],
  },
  {
    name: 'Tencent Bugly',
    pathPatterns: [/Bugly\.framework/i, /BeaconAPI_Base\.framework/i],
    binaryNeedles: ['ios.bugly.qq.com'],
  },
];

const UPDATER_SIGNATURES: TelemetrySignature[] = [
  { name: 'Sparkle', pathPatterns: [/Sparkle\.framework/i], binaryNeedles: [] },
  { name: 'Squirrel', pathPatterns: [/Squirrel\.framework/i], binaryNeedles: [] },
];

async function runCmd(cmd: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

interface WalkStats {
  logicalBytes: number;
  physicalBytes: number;
  fileCount: number;
  frameworks: Set<string>;
  relativePaths: string[];
}

async function walkBundle(root: string): Promise<WalkStats> {
  const stats: WalkStats = {
    logicalBytes: 0,
    physicalBytes: 0,
    fileCount: 0,
    frameworks: new Set<string>(),
    relativePaths: [],
  };

  async function visit(dir: string, relPrefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      stats.relativePaths.push(rel);

      if (entry.name.endsWith('.framework')) {
        stats.frameworks.add(entry.name);
      }

      if (entry.isSymbolicLink()) {
        stats.fileCount += 1;
        continue;
      }

      if (entry.isDirectory()) {
        await visit(full, rel);
      } else if (entry.isFile()) {
        try {
          const st = await stat(full);
          stats.logicalBytes += st.size;
          // POSIX st.blocks is always in 512-byte sectors on macOS.
          stats.physicalBytes += (st.blocks ?? Math.ceil(st.size / 512)) * 512;
          stats.fileCount += 1;
        } catch {
          // Ignore unreadable transient entries
        }
      }
    }
  }

  await visit(root, '');
  return stats;
}

export function detectRuntimeStack(params: {
  frameworks: string[];
  relativePaths: string[];
  linkedLibs: string[];
  binarySample: string;
}): { stack: RuntimeStack; evidence: string[] } {
  const { frameworks, relativePaths, linkedLibs, binarySample } = params;
  const fwLower = frameworks.map((f) => f.toLowerCase());
  const pathBlob = relativePaths.join('\n');
  const libBlob = linkedLibs.join('\n');

  if (fwLower.some((f) => f.includes('electron framework')) || /Contents\/Resources\/app\.asar/i.test(pathBlob)) {
    const ev = frameworks.filter((f) => /electron/i.test(f));
    if (/app\.asar/i.test(pathBlob)) ev.push('app.asar');
    return { stack: 'electron', evidence: ev };
  }

  if (/Contents\/(?:PlugIns|runtime|jbr)\/.*\.jdk/i.test(pathBlob) || /Contents\/jbr\//i.test(pathBlob) || /libjvm\.dylib|libjli\.dylib/i.test(pathBlob)) {
    return { stack: 'jvm', evidence: ['Embedded JVM'] };
  }

  if (/Contents\/MacOS\/XUL\b|libxul\.dylib|libmozglue\.dylib|Contents\/Resources\/omni\.ja/i.test(pathBlob)) {
    return { stack: 'gecko', evidence: ['Mozilla Gecko / XUL'] };
  }

  if (
    fwLower.some((f) =>
      /chromium.*framework|chrome framework|edge framework|vivaldi framework|opera framework|brave browser framework|helium framework|nwjs framework|qqnt\.framework/i.test(f)
    )
  ) {
    const ev = frameworks
      .filter((f) => /chromium|chrome|edge|vivaldi|opera|brave|helium|nwjs|qqnt/i.test(f))
      .slice(0, 2);
    return { stack: 'chromium-cef', evidence: ev };
  }

  if (fwLower.some((f) => f.startsWith('qt')) || /libQt\d/i.test(pathBlob) || /QtCore/i.test(libBlob)) {
    const ev = frameworks.filter((f) => /^qt/i.test(f)).slice(0, 4);
    return { stack: 'qt', evidence: ev.length ? ev : ['QtCore'] };
  }

  if (fwLower.some((f) => f.includes('fluttermacos'))) {
    return { stack: 'flutter', evidence: ['FlutterMacOS.framework'] };
  }

  if (/libcoreclr\.dylib|libmonosgen|Mono\.framework/i.test(pathBlob)) {
    return { stack: 'dotnet', evidence: ['.NET / Mono'] };
  }

  if (binarySample.includes('tauri::') || binarySample.includes('__TAURI__') || binarySample.includes('wry::')) {
    return { stack: 'tauri', evidence: ['Tauri / WRY symbols'] };
  }

  if (/UIKitMacHelper/i.test(libBlob) || /UIKit\.framework/i.test(libBlob)) {
    return { stack: 'catalyst', evidence: ['UIKit / Mac Catalyst'] };
  }

  if (binarySample.includes('rust_begin_unwind') || binarySample.includes('__rustc')) {
    const hasSwift = /SwiftUI\.framework|libswiftCore/i.test(libBlob);
    if (hasSwift) {
      return { stack: 'native-swift-objc', evidence: ['Swift/AppKit + Rust core'] };
    }
    return { stack: 'native-rust', evidence: ['Rust Mach-O binary'] };
  }

  if (/AppKit\.framework|SwiftUI\.framework|Foundation\.framework|Safari\.framework|WebKit\.framework|CoreFoundation\.framework|CoreGraphics\.framework|Cocoa\.framework|Carbon\.framework|libobjc\.A\.dylib|libswiftCore/i.test(libBlob)) {
    const ev: string[] = [];
    if (/SwiftUI\.framework/i.test(libBlob)) ev.push('SwiftUI');
    if (/AppKit\.framework/i.test(libBlob)) ev.push('AppKit');
    if (/Safari\.framework/i.test(libBlob)) ev.push('Safari/WebKit');
    if (/Metal\.framework/i.test(libBlob)) ev.push('Metal');
    return { stack: 'native-swift-objc', evidence: ev.length ? ev : ['Cocoa / CoreFoundation'] };
  }

  // Fallback for stub launchers whose main binary dynamically dlopens bundled Cocoa/Swift frameworks.
  if (fwLower.some((f) => /sparkle|cocoa|swift|appkit/i.test(f))) {
    return { stack: 'native-swift-objc', evidence: ['Native macOS bundle'] };
  }

  return { stack: 'unknown', evidence: [] };
}

export function detectStaticTelemetrySdks(params: {
  relativePaths: string[];
  binarySample: string;
}): string[] {
  const found = new Set<string>();
  for (const sig of TELEMETRY_SIGNATURES) {
    const pathMatch = sig.pathPatterns.some((re) => params.relativePaths.some((p) => re.test(p)));
    const needleMatch = sig.binaryNeedles.some((needle) => params.binarySample.includes(needle));
    if (pathMatch || needleMatch) {
      found.add(sig.name);
    }
  }
  return Array.from(found).sort();
}

export function detectAutoUpdaters(relativePaths: string[]): string[] {
  const found = new Set<string>();
  for (const sig of UPDATER_SIGNATURES) {
    if (sig.pathPatterns.some((re) => relativePaths.some((p) => re.test(p)))) {
      found.add(sig.name);
    }
  }
  return Array.from(found).sort();
}

export function parseLipoArchs(output: string): CpuArch {
  const tokens = output.trim().split(/\s+/).filter(Boolean);
  const hasArm = tokens.some((t) => t.startsWith('arm64'));
  const hasX86 = tokens.includes('x86_64') || tokens.includes('x86_64h');
  if (hasArm && hasX86) return 'universal';
  if (hasArm) return 'arm64';
  if (hasX86) return 'x86_64';
  return 'unknown';
}

async function readBinarySample(execPath: string, asarPath: string | null): Promise<string> {
  const chunks: string[] = [];
  // Read up to 24 MB of the main executable for ASCII needle scanning without choking on huge binaries.
  try {
    const buf = await readFile(execPath);
    const slice = buf.byteLength > 24 * 1024 * 1024 ? buf.subarray(0, 24 * 1024 * 1024) : buf;
    chunks.push(slice.toString('latin1'));
  } catch {
    // ignore
  }
  // For Electron apps, parse the exact ASAR JSON manifest length (uint32le at byte 12)
  // so every bundled npm package path (e.g. @sentry/*, posthog-js) is inspected accurately.
  if (asarPath) {
    try {
      const file = Bun.file(asarPath);
      if (file.size >= 16) {
        const hdr = new DataView(await file.slice(0, 16).arrayBuffer());
        const jsonLen = hdr.getUint32(12, true);
        const readEnd = Math.min(file.size, 16 + Math.min(jsonLen, 8 * 1024 * 1024));
        const ab = await file.slice(16, readEnd).arrayBuffer();
        chunks.push(Buffer.from(ab).toString('utf8'));
      }
    } catch {
      // ignore
    }
  }
  return chunks.join('\n');
}

export async function inspectAppBundle(appPath: string): Promise<StaticBundleAudit> {
  const plistPath = join(appPath, 'Contents', 'Info.plist');
  const plistRes = await runCmd(['plutil', '-convert', 'json', '-o', '-', plistPath]);
  let plist: Record<string, unknown> = {};
  if (plistRes.exitCode === 0) {
    try {
      plist = JSON.parse(plistRes.stdout) as Record<string, unknown>;
    } catch {
      plist = {};
    }
  }

  const bundleId = typeof plist.CFBundleIdentifier === 'string' ? plist.CFBundleIdentifier : null;
  const version = typeof plist.CFBundleVersion === 'string' ? plist.CFBundleVersion : null;
  const shortVersion = typeof plist.CFBundleShortVersionString === 'string' ? plist.CFBundleShortVersionString : null;
  const minMacOS = typeof plist.LSMinimumSystemVersion === 'string' ? plist.LSMinimumSystemVersion : null;
  const isAgentDaemon = plist.LSUIElement === true || plist.LSUIElement === '1' || plist.LSUIElement === 1;
  const execName = typeof plist.CFBundleExecutable === 'string'
    ? plist.CFBundleExecutable
    : basename(appPath, '.app');
  const execPath = join(appPath, 'Contents', 'MacOS', execName);

  const [walk, lipoRes, otoolRes, codesignRes, entRes] = await Promise.all([
    walkBundle(appPath),
    runCmd(['lipo', '-archs', execPath]),
    runCmd(['otool', '-L', execPath]),
    runCmd(['codesign', '-dvv', appPath]),
    runCmd(['codesign', '-d', '--entitlements', ':-', appPath]),
  ]);

  const asarRel = walk.relativePaths.find((p) => p.endsWith('Contents/Resources/app.asar'));
  const binarySample = await readBinarySample(execPath, asarRel ? join(appPath, asarRel) : null);

  const frameworks = Array.from(walk.frameworks).sort();
  const linkedLibs = otoolRes.exitCode === 0 ? otoolRes.stdout.split('\n').slice(1) : [];
  const { stack, evidence } = detectRuntimeStack({
    frameworks,
    relativePaths: walk.relativePaths,
    linkedLibs,
    binarySample,
  });

  const staticTelemetrySdks = detectStaticTelemetrySdks({
    relativePaths: walk.relativePaths,
    binarySample,
  });
  const autoUpdaters = detectAutoUpdaters(walk.relativePaths);

  // `codesign -dvv` writes metadata to stderr.
  const csText = `${codesignRes.stdout}\n${codesignRes.stderr}`;
  const codeSigned = codesignRes.exitCode === 0;
  const hardenedRuntime = /\bflags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/i.test(csText);
  const authMatch = csText.match(/^Authority=(.+)$/m);
  const signerAuthority = authMatch?.[1]?.trim() ?? null;
  const sandboxed = entRes.exitCode === 0 && entRes.stdout.includes('com.apple.security.app-sandbox');

  const loginItems = Array.from(
    new Set(
      walk.relativePaths
        .map((p) => p.match(/^Contents\/Library\/LoginItems\/([^/]+\.app)(?:\/|$)/)?.[1])
        .filter((x): x is string => Boolean(x))
    )
  ).sort();
  const privilegedHelpers = Array.from(
    new Set(
      walk.relativePaths
        .map((p) => p.match(/^Contents\/Library\/LaunchServices\/([^/]+)$/)?.[1])
        .filter((x): x is string => Boolean(x))
    )
  ).sort();

  return {
    appPath,
    bundleId,
    version,
    shortVersion,
    minMacOS,
    isAgentDaemon,
    logicalBytes: walk.logicalBytes,
    physicalBytes: walk.physicalBytes,
    fileCount: walk.fileCount,
    arch: lipoRes.exitCode === 0 ? parseLipoArchs(lipoRes.stdout) : 'unknown',
    runtimeStack: stack,
    stackEvidence: evidence,
    codeSigned,
    hardenedRuntime,
    sandboxed,
    signerAuthority,
    staticTelemetrySdks,
    autoUpdaters,
    embeddedFrameworks: frameworks,
    loginItems,
    privilegedHelpers,
  };
}
