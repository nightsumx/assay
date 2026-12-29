export type RuntimeStack =
  | 'native-swift-objc'
  | 'native-rust'
  | 'electron'
  | 'chromium-cef'
  | 'gecko'
  | 'tauri'
  | 'qt'
  | 'flutter'
  | 'jvm'
  | 'dotnet'
  | 'catalyst'
  | 'unknown';

export type CpuArch = 'arm64' | 'universal' | 'x86_64' | 'unknown';

export type PricingModel =
  | 'free-oss'
  | 'free-closed'
  | 'freemium'
  | 'one-time-buyout'
  | 'subscription'
  | 'built-in';

export interface CapabilityDef {
  id: string;
  label: string;
  description: string;
}

export interface CategoryMetricDef {
  id: string;
  label: string;
  unit: string;
  direction: 'lower-is-better' | 'higher-is-better';
  description: string;
}

export interface CategorySpec {
  id: string;
  name: string;
  domain?: string;
  tagline: string;
  capabilities: CapabilityDef[];
  metrics: CategoryMetricDef[];
}

export interface AppInstallSpec {
  brewCask?: string;
  localPaths?: string[];
  downloadUrl?: string;
}

export interface AppSpec {
  id: string;
  category: string;
  name: string;
  developer: string;
  website: string;
  pricing: PricingModel;
  priceNote: string;
  openSource: boolean;
  install: AppInstallSpec;
  capabilities: Record<string, boolean>;
}

export interface StaticBundleAudit {
  appPath: string;
  bundleId: string | null;
  version: string | null;
  shortVersion: string | null;
  minMacOS: string | null;
  isAgentDaemon: boolean; // LSUIElement = true
  logicalBytes: number;
  physicalBytes: number;
  fileCount: number;
  arch: CpuArch;
  runtimeStack: RuntimeStack;
  stackEvidence: string[];
  codeSigned: boolean;
  hardenedRuntime: boolean;
  sandboxed: boolean;
  signerAuthority: string | null;
  staticTelemetrySdks: string[];
  autoUpdaters: string[];
  embeddedFrameworks: string[];
  loginItems?: string[];
  privilegedHelpers?: string[];
}

export interface RuntimeAudit {
  measuredInVm: boolean;
  vmImage: string | null;
  coldStartMs: number | null;
  idleFootprintBytes: number | null;
  idleRssBytes: number | null;
  idleCpuPercent: number | null;
  idleWakeupsPerSec: number | null;
  outboundDomains: string[] | null;
  sampleDurationSec: number | null;
}

export interface AssayReport {
  schemaVersion: 1;
  appId: string;
  category: string;
  measuredAt: string;
  hostArch: string;
  hostMacOS: string;
  mode: 'local-static' | 'vm-full';
  bundle: StaticBundleAudit;
  runtime: RuntimeAudit;
  categoryMetrics: Record<string, number | null>;
}

export interface ParetoEntry {
  appId: string;
  name: string;
  capabilityScore: number; // 0..1 fraction of category capabilities supported
  capabilityCount: number;
  capabilityTotal: number;
  sizeMB: number;
  idleMemoryMB: number | null;
  telemetryCount: number;
  isParetoOptimal: boolean;
  dominatedBy: string[];
}
