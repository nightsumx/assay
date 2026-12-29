#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AssayReport } from '../src/schema/types.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');
const SHARDS_ROOT = process.argv[2] ?? '/tmp/gh-shards';
const RESULTS_ROOT = join(REPO_ROOT, 'results');

let imported = 0;
let preservedVm = 0;
let upgradedBundleOnVm = 0;

const shardDirs = (await readdir(SHARDS_ROOT, { withFileTypes: true }))
  .filter((d) => d.isDirectory() && d.name.startsWith('xray-shard-'))
  .map((d) => join(SHARDS_ROOT, d.name));

for (const shardDir of shardDirs) {
  const catDirs = (await readdir(shardDir, { withFileTypes: true })).filter((d) => d.isDirectory());
  for (const catEntry of catDirs) {
    const srcCat = join(shardDir, catEntry.name);
    const dstCat = join(RESULTS_ROOT, catEntry.name);
    await mkdir(dstCat, { recursive: true });
    const files = (await readdir(srcCat)).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const shardRep = JSON.parse(await readFile(join(srcCat, file), 'utf8')) as AssayReport;
      const dstPath = join(dstCat, file);
      if (existsSync(dstPath)) {
        const localRep = JSON.parse(await readFile(dstPath, 'utf8')) as AssayReport;
        if (localRep.runtime?.measuredInVm) {
          // Always preserve real local Tart VM runtime measurements!
          const needsBundleUpgrade = localRep.bundle.loginItems === undefined;
          if (needsBundleUpgrade) {
            const merged: AssayReport = {
              ...localRep,
              bundle: shardRep.bundle,
            };
            await writeFile(dstPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
            upgradedBundleOnVm++;
          } else {
            preservedVm++;
          }
          continue;
        }
      }
      await writeFile(dstPath, `${JSON.stringify(shardRep, null, 2)}\n`, 'utf8');
      imported++;
    }
  }
}

console.log(`Merged ${shardDirs.length} shards: ${imported} written, ${preservedVm} local VM reports preserved, ${upgradedBundleOnVm} VM reports upgraded with latest bundle audit.`);
