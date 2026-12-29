import type { AppSpec, LockInRiskLevel } from '../schema/types.ts';

export interface LockInAssessment {
  level: LockInRiskLevel;
  /** Deterministic risk points (0 = zero lock-in, higher = steeper lock-in / future price-hike exposure). */
  points: number;
  factors: string[];
}

const STORAGE_POINTS: Record<string, { pts: number; label: string }> = {
  'plain-files': { pts: 0, label: 'Plain local files' },
  'local-db-open': { pts: 1, label: 'Open local DB' },
  'local-db-proprietary': { pts: 2, label: 'Proprietary local store' },
  'cloud-first': { pts: 3, label: 'Cloud-first storage' },
};

const EXPORT_POINTS: Record<string, { pts: number; label: string }> = {
  'lossless-standard': { pts: 0, label: 'Lossless standard export' },
  'partial-export': { pts: 1, label: 'Partial export fidelity' },
  locked: { pts: 3, label: 'Vendor-locked format' },
};

const FUNDING_POINTS: Record<string, { pts: number; label: string }> = {
  'oss-community': { pts: 0, label: 'OSS / community' },
  'indie-bootstrapped': { pts: 0, label: 'Indie bootstrapped' },
  'public-corp': { pts: 1, label: 'Public / platform corp' },
  'vc-backed': { pts: 2, label: 'VC-backed monetization pressure' },
};

/**
 * Computes objective lock-in & future paywall risk solely from verifiable structural facts
 * (storage format, export portability, account wall, funding model, pricing, and OSS status).
 * Never fabricates subjective percentages.
 */
export function assessLockInRisk(app: AppSpec): LockInAssessment | null {
  const lockIn = app.expert?.lockIn;
  if (!lockIn) return null;

  let points = 0;
  const factors: string[] = [];

  const storage = STORAGE_POINTS[lockIn.storageFormat];
  if (storage) {
    points += storage.pts;
    factors.push(storage.label);
  }

  const exp = EXPORT_POINTS[lockIn.exportPortability];
  if (exp) {
    points += exp.pts;
    if (exp.pts > 0) factors.push(exp.label);
  }

  if (lockIn.accountRequired) {
    points += 2;
    factors.push('Account required');
  } else {
    factors.push('No account required');
  }

  const fund = FUNDING_POINTS[lockIn.fundingModel];
  if (fund) {
    points += fund.pts;
    if (fund.pts > 0) factors.push(fund.label);
  }

  if (app.pricing === 'subscription') {
    points += 2;
    factors.push('Subscription-only');
  } else if (app.pricing === 'freemium') {
    points += 1;
  }

  // Open-source projects can always be forked if commercial terms shift.
  if (app.openSource) {
    points = Math.max(0, points - 1);
    factors.push('Open source');
  }

  const level: LockInRiskLevel = points <= 2 ? 'low' : points <= 5 ? 'medium' : 'high';
  return { level, points, factors };
}
