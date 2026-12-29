import { describe, expect, test } from 'bun:test';
import {
  computeMaintenanceStatus,
  deriveAppSignals,
  extractGithubRepoFromUrl,
  matchBrewVersionBumpCommit,
} from '../src/probes/signals.ts';

describe('universal ecosystem signals probe', () => {
  test('extractGithubRepoFromUrl parses clean owner/repo and rejects reserved paths', () => {
    expect(extractGithubRepoFromUrl('https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/Obsidian.dmg')).toBe(
      'obsidianmd/obsidian-releases'
    );
    expect(extractGithubRepoFromUrl('https://github.com/zed-industries/zed.git')).toBe('zed-industries/zed');
    expect(extractGithubRepoFromUrl('https://github.com/orgs/homebrew/repositories')).toBeNull();
    expect(extractGithubRepoFromUrl('https://github.com/Homebrew/homebrew-cask')).toBeNull();
    expect(extractGithubRepoFromUrl('https://typora.io')).toBeNull();
  });

  test('matchBrewVersionBumpCommit distinguishes real releases from housekeeping and honors old_tokens', () => {
    const aliases = new Map([
      ['obsidian', 'obsidian'],
      ['zed', 'zed'],
      ['parallels', 'parallels'],
      ['cursor', 'grok-build-app'],
      ['grok-build-app', 'grok-build-app'],
    ]);
    expect(matchBrewVersionBumpCommit('obsidian 1.16.2', aliases)).toBe('obsidian');
    expect(matchBrewVersionBumpCommit('parallels 27.1.0-58756', aliases)).toBe('parallels');
    expect(matchBrewVersionBumpCommit('cursor 3.32.10', aliases)).toBe('grok-build-app');
    expect(matchBrewVersionBumpCommit('update zed to 1.33.0', aliases)).toBe('zed');
    // Housekeeping commits must be excluded
    expect(matchBrewVersionBumpCommit('zed: add minimum macOS', aliases)).toBeNull();
    expect(matchBrewVersionBumpCommit('parallels*: update conflicts_with', aliases)).toBeNull();
    expect(matchBrewVersionBumpCommit('obsidian deprecate 2026-01-01', aliases)).toBeNull();
  });

  test('computeMaintenanceStatus classifies active, regular, slow, dormant, deprecated, disabled deterministically', () => {
    const now = 1_800_000_000;
    expect(
      computeMaintenanceStatus({ deprecated: false, disabled: true, githubArchived: false, releases1y: 10, releases2y: 20, lastReleaseTs: now - 86400, nowSec: now })
    ).toBe('disabled');
    expect(
      computeMaintenanceStatus({ deprecated: true, disabled: false, githubArchived: false, releases1y: 10, releases2y: 20, lastReleaseTs: now - 86400, nowSec: now })
    ).toBe('deprecated');
    expect(
      computeMaintenanceStatus({ deprecated: false, disabled: false, githubArchived: false, releases1y: 14, releases2y: 28, lastReleaseTs: now - 10 * 86400, nowSec: now })
    ).toBe('active');
    expect(
      computeMaintenanceStatus({ deprecated: false, disabled: false, githubArchived: false, releases1y: 3, releases2y: 6, lastReleaseTs: now - 90 * 86400, nowSec: now })
    ).toBe('regular');
    expect(
      computeMaintenanceStatus({ deprecated: false, disabled: false, githubArchived: false, releases1y: 0, releases2y: 1, lastReleaseTs: now - 400 * 86400, nowSec: now })
    ).toBe('slow');
    expect(
      computeMaintenanceStatus({ deprecated: false, disabled: false, githubArchived: false, releases1y: 0, releases2y: 0, lastReleaseTs: null, nowSec: now })
    ).toBe('dormant');
  });

  test('deriveAppSignals keeps version:latest honest and sums old_tokens analytics', () => {
    const now = 1_800_000_000;
    const latestSig = deriveAppSignals({
      cask: { token: 'demo-latest', version: 'latest', auto_updates: true },
      analytics30d: new Map([['demo-latest', { count: 1200, rank: 80 }]]),
      analytics90d: new Map(),
      analytics365d: new Map([['demo-latest', { count: 15000, rank: 70 }]]),
      caskReleases: new Map(),
      githubRepo: null,
      githubStats: null,
      nowSec: now,
    });
    expect(latestSig.brewInstalls365d).toBe(15000);
    expect(latestSig.releases1y).toBeNull();
    expect(latestSig.releaseSource).toBeNull();
    expect(latestSig.status).toBeNull();

    const renamedSig = deriveAppSignals({
      cask: { token: 'new-name', old_tokens: ['old-name'], version: '2.0.0' },
      analytics30d: new Map([['new-name', { count: 500, rank: 200 }]]),
      analytics90d: new Map(),
      analytics365d: new Map([
        ['new-name', { count: 2000, rank: 150 }],
        ['old-name', { count: 8000, rank: 90 }],
      ]),
      caskReleases: new Map([['new-name', { releases1y: 12, releases2y: 24, lastTs: now - 5 * 86400 }]]),
      githubRepo: 'org/new-name',
      githubStats: { repo: 'org/new-name', stars: 4200, forks: 310, archived: false, releases1y: 10, releases2y: 20, lastReleaseTs: now - 6 * 86400 },
      nowSec: now,
    });
    expect(renamedSig.brewInstalls365d).toBe(10000);
    expect(renamedSig.brewRank365d).toBe(90);
    expect(renamedSig.githubStars).toBe(4200);
    expect(renamedSig.releases1y).toBe(12);
    expect(renamedSig.cadenceDays).toBe(30);
    expect(renamedSig.status).toBe('active');
  });
});
