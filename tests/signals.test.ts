import { describe, expect, test } from 'bun:test';
import {
  classifyMaker,
  computeContinuousFirstYear,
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
    expect(matchBrewVersionBumpCommit('zed: add minimum macOS', aliases)).toBeNull();
    expect(matchBrewVersionBumpCommit('parallels*: update conflicts_with', aliases)).toBeNull();
    expect(matchBrewVersionBumpCommit('obsidian deprecate 2026-01-01', aliases)).toBeNull();
  });

  test('computeContinuousFirstYear drops ancient deleted-cask collisions separated by > 4 years', () => {
    const ts = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    // Old deleted cask from 2013 + modern app starting in 2020
    expect(
      computeContinuousFirstYear([
        ts('2026-12-01'),
        ts('2024-06-01'),
        ts('2022-03-01'),
        ts('2020-05-01'),
        ts('2013-10-31'),
      ])
    ).toBe(2020);
    // Continuous history back to 2014
    expect(
      computeContinuousFirstYear([
        ts('2026-01-01'),
        ts('2023-01-01'),
        ts('2020-01-01'),
        ts('2017-01-01'),
        ts('2014-06-01'),
      ])
    ).toBe(2014);
  });

  test('classifyMaker distinguishes Apple, corporate Developer IDs, GitHub orgs, and verified indie developers', () => {
    expect(classifyMaker({ signerAuthority: 'Software Signing' }).makerType).toBe('team');
    expect(
      classifyMaker({ signerAuthority: 'Developer ID Application: Dynalist Inc. (6JSW4SJWN9)' })
    ).toMatchObject({ makerType: 'team', makerEntity: 'Dynalist Inc.', makerSource: 'codesign-org' });
    expect(
      classifyMaker({ signerAuthority: 'Developer ID Application: Lukasz Oslizlo (2H5GFH3774)' })
    ).toMatchObject({ makerType: 'indie', makerEntity: 'Lukasz Oslizlo', makerSource: 'codesign-indie' });
    expect(
      classifyMaker({
        signerAuthority: 'Developer ID Application: Koen Schmeets (ABCDE12345)',
        githubStats: { ownerType: 'Organization', ownerLogin: 'solvespace', recentAuthors: 12 },
      })
    ).toMatchObject({ makerType: 'team', makerSource: 'github-owner' });
    expect(
      classifyMaker({
        githubStats: { ownerType: 'User', ownerLogin: 'solo-dev', recentAuthors: 1 },
      })
    ).toMatchObject({ makerType: 'indie', makerSource: 'github-owner' });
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

  test('deriveAppSignals keeps version:latest honest, sums old_tokens analytics, and prioritizes earliest exact birth year', () => {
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
      app: { name: 'NewName', website: 'https://newname.app', developer: 'NewName Inc.', pricing: 'free-oss' },
      signerAuthority: 'Developer ID Application: NewName Inc. (1234567890)',
      cask: { token: 'new-name', old_tokens: ['old-name'], version: '2.0.0' },
      analytics30d: new Map([['new-name', { count: 500, rank: 200 }]]),
      analytics90d: new Map(),
      analytics365d: new Map([
        ['new-name', { count: 2000, rank: 150 }],
        ['old-name', { count: 8000, rank: 90 }],
      ]),
      caskReleases: new Map([['new-name', { releases1y: 12, releases2y: 24, lastTs: now - 5 * 86400, firstContinuousYear: 2021 }]]),
      githubRepo: 'org/new-name',
      githubStats: {
        repo: 'org/new-name',
        stars: 4200,
        forks: 310,
        archived: false,
        createdYear: 2019,
        licenseSpdx: 'MIT',
        ownerType: 'Organization',
        ownerLogin: 'org',
        recentAuthors: 8,
        releases1y: 10,
        releases2y: 20,
        lastReleaseTs: now - 6 * 86400,
      },
      wikidata: {
        ok: true,
        byUrl: new Map(),
        byHost: new Map([['newname.app', 2016]]),
        byRepo: new Map(),
        byLabel: new Map(),
      },
      nowSec: now,
    });
    expect(renamedSig.brewInstalls365d).toBe(10000);
    expect(renamedSig.brewRank365d).toBe(90);
    expect(renamedSig.githubStars).toBe(4200);
    expect(renamedSig.licenseSpdx).toBe('MIT');
    expect(renamedSig.bornYear).toBe(2016);
    expect(renamedSig.bornSource).toBe('wikidata');
    expect(renamedSig.makerType).toBe('team');
    expect(renamedSig.releases1y).toBe(12);
    expect(renamedSig.cadenceDays).toBe(30);
    expect(renamedSig.status).toBe('active');
  });
});
