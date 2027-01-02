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

export type StorageFormat =
  | 'plain-files'
  | 'local-db-open'
  | 'local-db-proprietary'
  | 'cloud-first';

export type ExportPortability =
  | 'lossless-standard'
  | 'partial-export'
  | 'locked';

export type FundingModel =
  | 'oss-community'
  | 'indie-bootstrapped'
  | 'public-corp'
  | 'vc-backed';

export type LockInRiskLevel = 'low' | 'medium' | 'high';

export interface LockInProfile {
  storageFormat: StorageFormat;
  exportPortability: ExportPortability;
  accountRequired: boolean;
  fundingModel: FundingModel;
  note?: string;
}

export interface ExpertDimensionOption {
  value: string;
  label: string;
  shortLabel?: string;
  labelZh?: string;
  shortLabelZh?: string;
  score: number; // 0..3 monotonic ordinal for constraint ranking
}

export interface ExpertDimensionDef {
  id: string;
  label: string;
  shortLabel?: string;
  labelZh?: string;
  description: string;
  descriptionZh?: string;
  options: ExpertDimensionOption[];
}

export interface ExpertProfile {
  summary: string;
  summaryZh?: string;
  lockIn: LockInProfile;
  rubric: Record<string, string>;
}

export interface CapabilityDef {
  id: string;
  label: string;
  description: string;
}

export interface CategoryMetricDef {
  id: string;
  label: string;
  shortLabel?: string;
  labelZh?: string;
  shortLabelZh?: string;
  unit: string;
  direction: 'lower-is-better' | 'higher-is-better';
  description: string;
  descriptionZh?: string;
  /** Show directly as a column in the main horizontal table when at least one app has a measured value. */
  primary?: boolean;
  /** Optional fixed fractional digits when formatting numeric values. */
  decimals?: number;
  /** Optional category capability ID required for this metric; apps lacking it render as N/A instead of unmeasured. */
  requiresCap?: string;
}

export interface CategorySpec {
  id: string;
  name: string;
  domain?: string;
  tagline: string;
  deepBenchmarked?: boolean;
  capabilities: CapabilityDef[];
  metrics: CategoryMetricDef[];
  expertDimensions?: ExpertDimensionDef[];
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
  expert?: ExpertProfile;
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

export type BenchmarkGateReason = 'license' | 'login' | 'builtin' | 'hw-gpu' | 'mic-tcc' | 'gif-only' | 'not-supported';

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
  benchmarkBlocked?: Record<string, BenchmarkGateReason>;
}

export type MaintenanceStatus =
  | 'active'
  | 'regular'
  | 'slow'
  | 'dormant'
  | 'deprecated'
  | 'disabled';

export type MakerType = 'team' | 'indie';
export type BornSource = 'wikidata' | 'github' | 'brew-cask';
export type MakerSource = 'apple-signing' | 'expert-profile' | 'codesign-org' | 'codesign-indie' | 'github-owner' | 'developer-name';

export interface AppSignals {
  brewInstalls30d: number | null;
  brewInstalls90d: number | null;
  brewInstalls365d: number | null;
  brewRank365d: number | null;
  githubRepo: string | null;
  githubStars: number | null;
  githubForks: number | null;
  githubArchived: boolean | null;
  licenseSpdx: string | null;
  bornYear: number | null;
  bornSource: BornSource | null;
  makerType: MakerType | null;
  makerEntity: string | null;
  makerSource: MakerSource | null;
  releases1y: number | null;
  releases2y: number | null;
  cadenceDays: number | null;
  lastReleaseAt: string | null;
  releaseSource: 'brew-cask' | 'github-releases' | null;
  deprecated: boolean;
  disabled: boolean;
  autoUpdates: boolean | null;
  status: MaintenanceStatus | null;
}

export interface SignalsDataset {
  schemaVersion: 1;
  measuredAt: string;
  sources: {
    brewAnalytics30d: string;
    brewAnalytics90d: string;
    brewAnalytics365d: string;
    brewCaskGitSince: string;
    githubGraphql: boolean;
    wikidata?: boolean;
  };
  /** Keyed by `<category>/<appId>` */
  byApp: Record<string, AppSignals>;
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
