import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  detectRuntimeStack,
  detectStaticTelemetrySdks,
  inspectAppBundle,
  parseLipoArchs,
} from '../src/probes/bundle.ts';

describe('bundle static X-ray probe', () => {
  test('detectRuntimeStack accurately classifies Electron, Qt, Tauri, and Native apps', () => {
    expect(
      detectRuntimeStack({
        frameworks: ['Electron Framework.framework'],
        relativePaths: ['Contents/Resources/app.asar'],
        linkedLibs: [],
        binarySample: '',
      }).stack
    ).toBe('electron');

    expect(
      detectRuntimeStack({
        frameworks: ['QtCore.framework', 'QtGui.framework'],
        relativePaths: [],
        linkedLibs: [],
        binarySample: '',
      }).stack
    ).toBe('qt');

    expect(
      detectRuntimeStack({
        frameworks: [],
        relativePaths: [],
        linkedLibs: [
          '/System/Library/Frameworks/AppKit.framework/Versions/C/AppKit',
          '/usr/lib/swift/libswiftCore.dylib',
        ],
        binarySample: 'rust_begin_unwind',
      }).stack
    ).toBe('native-swift-objc');

    expect(
      detectRuntimeStack({
        frameworks: [],
        relativePaths: [],
        linkedLibs: ['/System/Library/Frameworks/AppKit.framework/Versions/C/AppKit'],
        binarySample: 'rust_begin_unwind',
      }).stack
    ).toBe('native-rust');

    expect(
      detectRuntimeStack({
        frameworks: ['Chromium Embedded Framework.framework'],
        relativePaths: ['Contents/jbr/Contents/Home/lib/server/libjvm.dylib'],
        linkedLibs: [],
        binarySample: '',
      }).stack
    ).toBe('jvm');

    expect(
      detectRuntimeStack({
        frameworks: [],
        relativePaths: ['Contents/MacOS/XUL', 'Contents/Resources/omni.ja'],
        linkedLibs: ['/System/Library/Frameworks/AppKit.framework/Versions/C/AppKit'],
        binarySample: '',
      }).stack
    ).toBe('gecko');

    expect(
      detectRuntimeStack({
        frameworks: [],
        relativePaths: [],
        linkedLibs: [],
        binarySample: 'tauri::app::Builder',
      }).stack
    ).toBe('tauri');
  });

  test('detectStaticTelemetrySdks flags real SDKs and stays zero on clean binaries', () => {
    expect(
      detectStaticTelemetrySdks({
        relativePaths: ['Contents/Frameworks/Sentry.framework/Sentry'],
        binarySample: 'https://us.i.posthog.com/capture',
      })
    ).toEqual(['PostHog', 'Sentry']);

    expect(
      detectStaticTelemetrySdks({
        relativePaths: ['Contents/MacOS/CleanApp', 'Contents/Info.plist'],
        binarySample: 'NSWindow AppKit Metal',
      })
    ).toEqual([]);
  });

  test('parseLipoArchs distinguishes arm64, x86_64, and universal', () => {
    expect(parseLipoArchs('arm64\n')).toBe('arm64');
    expect(parseLipoArchs('x86_64 arm64\n')).toBe('universal');
    expect(parseLipoArchs('x86_64\n')).toBe('x86_64');
  });

  test('inspectAppBundle extracts real metrics on system Screenshot.app', async () => {
    const target = '/System/Applications/Utilities/Screenshot.app';
    if (!existsSync(target)) return;
    const audit = await inspectAppBundle(target);
    expect(audit.bundleId).toBe('com.apple.screenshot.launcher');
    expect(audit.logicalBytes).toBeGreaterThan(10_000);
    expect(audit.runtimeStack).toBe('native-swift-objc');
    expect(audit.codeSigned).toBe(true);
    expect(audit.staticTelemetrySdks).toEqual([]);
  });
});
