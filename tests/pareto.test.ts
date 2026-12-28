import { describe, expect, test } from 'bun:test';
import { computeParetoFrontier } from '../src/scoring/pareto.ts';
import type { AppSpec, AssayReport, CategorySpec } from '../src/schema/types.ts';
import { emptyRuntimeAudit } from '../src/probes/runtime.ts';

const mockCategory: CategorySpec = {
  id: 'test-cat',
  name: 'Test Category',
  tagline: 'Test',
  capabilities: [
    { id: 'c1', label: 'C1', description: '' },
    { id: 'c2', label: 'C2', description: '' },
  ],
  metrics: [],
};

function makeApp(id: string, c1: boolean, c2: boolean): AppSpec {
  return {
    id,
    category: 'test-cat',
    name: id,
    developer: 'dev',
    website: 'https://example.com',
    pricing: 'free-oss',
    priceNote: 'Free',
    openSource: true,
    install: {},
    capabilities: { c1, c2 },
  };
}

function makeReport(appId: string, mb: number, sdks: string[]): AssayReport {
  return {
    schemaVersion: 1,
    appId,
    category: 'test-cat',
    measuredAt: '2026-12-29T00:00:00.000Z',
    hostArch: 'arm64',
    hostMacOS: '15.0',
    mode: 'local-static',
    bundle: {
      appPath: `/Applications/${appId}.app`,
      bundleId: `com.test.${appId}`,
      version: '1.0',
      shortVersion: '1.0',
      minMacOS: '15.0',
      isAgentDaemon: true,
      logicalBytes: Math.round(mb * 1024 * 1024),
      physicalBytes: Math.round(mb * 1024 * 1024),
      fileCount: 10,
      arch: 'arm64',
      runtimeStack: 'native-swift-objc',
      stackEvidence: [],
      codeSigned: true,
      hardenedRuntime: true,
      sandboxed: false,
      signerAuthority: null,
      staticTelemetrySdks: sdks,
      autoUpdaters: [],
      embeddedFrameworks: [],
    },
    runtime: emptyRuntimeAudit(),
    categoryMetrics: {},
  };
}

describe('Pareto frontier math', () => {
  test('marks smaller, higher-capability, zero-telemetry app as strictly dominating bloated peer', () => {
    const apps = [
      makeApp('lean-full', true, true),
      makeApp('bloated-partial', true, false),
      makeApp('tiny-minimal', true, false),
    ];
    const reports = new Map<string, AssayReport>([
      ['lean-full', makeReport('lean-full', 4, [])],
      ['bloated-partial', makeReport('bloated-partial', 250, ['Sentry'])],
      ['tiny-minimal', makeReport('tiny-minimal', 1, [])],
    ]);

    const res = computeParetoFrontier(mockCategory, apps, reports);
    const byId = new Map(res.map((r) => [r.appId, r]));

    expect(byId.get('lean-full')?.isParetoOptimal).toBe(true);
    expect(byId.get('tiny-minimal')?.isParetoOptimal).toBe(true);
    expect(byId.get('bloated-partial')?.isParetoOptimal).toBe(false);
    expect(byId.get('bloated-partial')?.dominatedBy).toContain('lean-full');
    expect(byId.get('bloated-partial')?.dominatedBy).toContain('tiny-minimal');
  });
});
