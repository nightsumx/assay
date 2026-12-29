import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AppBundleCandidate,
  discoverAppBundlesInDir,
  extractCaskArtifactHints,
  selectBestAppBundle,
  tokenizeIdentifier,
  validateSelectedAppCandidate,
} from '../src/probes/fetch.ts';

function mkCand(partial: Partial<AppBundleCandidate> & { relPath: string; bundleName: string }): AppBundleCandidate {
  return {
    absPath: `/tmp/mock/${partial.relPath}`,
    depth: partial.relPath.split('/').length - 1,
    bundleId: null,
    cfBundleName: null,
    executableName: null,
    ...partial,
  };
}

async function createFakeApp(appDir: string, bundleId: string, name: string): Promise<void> {
  await mkdir(join(appDir, 'Contents'), { recursive: true });
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleName</key><string>${name}</string>
</dict></plist>`;
  await writeFile(join(appDir, 'Contents', 'Info.plist'), plist, 'utf8');
}

describe('generic cask .app bundle resolution', () => {
  test('tokenizeIdentifier splits punctuation and camelCase cleanly', () => {
    expect(tokenizeIdentifier('com.formlabs.FormWashCureUpdater')).toEqual([
      'com',
      'formlabs',
      'form',
      'wash',
      'cure',
      'updater',
    ]);
    expect(tokenizeIdentifier('net.ivpn.client.uninstaller')).toEqual([
      'net',
      'ivpn',
      'client',
      'uninstaller',
    ]);
  });

  test('picks real app over installer/uninstaller/updater regardless of listing order', () => {
    // Parallels Desktop: Install.app listed before Parallels Desktop.app
    const parallelsHints = extractCaskArtifactHints({
      token: 'parallels',
      name: ['Parallels Desktop'],
      artifacts: [{ app: ['Parallels Desktop.app'] }],
    });
    const parallelsPick = selectBestAppBundle(
      [
        mkCand({ relPath: 'Install.app', bundleName: 'Install.app', bundleId: 'com.parallels.desktop.installer' }),
        mkCand({
          relPath: 'Parallels Desktop.app',
          bundleName: 'Parallels Desktop.app',
          bundleId: 'com.parallels.desktop.console',
        }),
      ],
      parallelsHints
    );
    expect(parallelsPick?.candidate.bundleName).toBe('Parallels Desktop.app');
    expect(() => validateSelectedAppCandidate(parallelsPick!, parallelsHints)).not.toThrow();

    // IVPN: Uninstall IVPN.app vs IVPN.app
    const ivpnHints = extractCaskArtifactHints({
      token: 'ivpn',
      name: ['IVPN'],
      artifacts: [{ app: ['IVPN.app'] }],
    });
    const ivpnPick = selectBestAppBundle(
      [
        mkCand({ relPath: 'Uninstall IVPN.app', bundleName: 'Uninstall IVPN.app', bundleId: 'net.ivpn.client.uninstaller' }),
        mkCand({ relPath: 'IVPN.app', bundleName: 'IVPN.app', bundleId: 'net.ivpn.client' }),
      ],
      ivpnHints
    );
    expect(ivpnPick?.candidate.bundleName).toBe('IVPN.app');

    // PreForm: camelCase FormWashCureUpdater vs PreForm.app
    const preformHints = extractCaskArtifactHints({
      token: 'preform',
      name: ['PreForm'],
      artifacts: [{ app: ['PreForm.app'] }],
    });
    const preformPick = selectBestAppBundle(
      [
        mkCand({
          relPath: 'FormWashCureUpdater.app',
          bundleName: 'FormWashCureUpdater.app',
          bundleId: 'com.formlabs.FormWashCureUpdater',
        }),
        mkCand({ relPath: 'PreForm.app', bundleName: 'PreForm.app', bundleId: 'com.formlabs.PreForm' }),
      ],
      preformHints
    );
    expect(preformPick?.candidate.bundleName).toBe('PreForm.app');
  });

  test('picks primary app in multi-app casks via token/name affinity', () => {
    // p4v: p4admin vs p4merge vs p4v
    const p4vHints = extractCaskArtifactHints({
      token: 'p4v',
      name: ['Perforce Helix Visual Client', 'P4Merge', 'P4V'],
      artifacts: [{ app: ['p4v.app'] }, { app: ['p4merge.app'] }, { app: ['p4admin.app'] }],
    });
    const p4vPick = selectBestAppBundle(
      [
        mkCand({ relPath: 'p4admin.app', bundleName: 'p4admin.app', bundleId: 'com.perforce.p4admin' }),
        mkCand({ relPath: 'p4merge.app', bundleName: 'p4merge.app', bundleId: 'com.perforce.p4merge' }),
        mkCand({ relPath: 'p4v.app', bundleName: 'p4v.app', bundleId: 'com.perforce.p4v' }),
      ],
      p4vHints
    );
    expect(p4vPick?.candidate.bundleName).toBe('p4v.app');

    // Airfoil: Airfoil Satellite.app declared first, but Airfoil.app matches token/name
    const airfoilHints = extractCaskArtifactHints({
      token: 'airfoil',
      name: ['Airfoil'],
      artifacts: [{ app: ['Airfoil/Airfoil Satellite.app'] }, { app: ['Airfoil/Airfoil.app'] }],
    });
    const airfoilPick = selectBestAppBundle(
      [
        mkCand({
          relPath: 'Airfoil/Airfoil Satellite.app',
          bundleName: 'Airfoil Satellite.app',
          bundleId: 'com.rogueamoeba.AirfoilSatellite',
        }),
        mkCand({ relPath: 'Airfoil/Airfoil.app', bundleName: 'Airfoil.app', bundleId: 'com.rogueamoeba.Airfoil' }),
      ],
      airfoilHints
    );
    expect(airfoilPick?.candidate.bundleName).toBe('Airfoil.app');

    // Doomsday Engine: Doomsday.app over Doomsday Shell.app
    const doomsdayHints = extractCaskArtifactHints({
      token: 'doomsday-engine',
      name: ['Doomsday Engine'],
      artifacts: [{ app: ['Doomsday.app'] }, { app: ['Doomsday Shell.app'] }],
    });
    const doomsdayPick = selectBestAppBundle(
      [
        mkCand({ relPath: 'Doomsday Shell.app', bundleName: 'Doomsday Shell.app', bundleId: 'net.dengine.shell' }),
        mkCand({ relPath: 'Doomsday.app', bundleName: 'Doomsday.app', bundleId: 'net.dengine.doomsday' }),
      ],
      doomsdayHints
    );
    expect(doomsdayPick?.candidate.bundleName).toBe('Doomsday.app');
  });

  test('rejects installer-only shells while exempting legitimate installer/updater tools', () => {
    const gpt4allHints = extractCaskArtifactHints({
      token: 'gpt4all',
      name: ['GPT4All'],
      artifacts: [{ installer: [{ manual: 'gpt4all-installer-darwin.app' }] }],
    });
    expect(gpt4allHints.installerOnly).toBe(true);
    const gptPick = selectBestAppBundle(
      [
        mkCand({
          relPath: 'gpt4all-installer-darwin.app',
          bundleName: 'gpt4all-installer-darwin.app',
          bundleId: 'com.yourcompany.installerbase',
        }),
      ],
      gpt4allHints
    )!;
    expect(() => validateSelectedAppCandidate(gptPick, gpt4allHints)).toThrow(/installer shell/i);

    // Legitimate updater tool should NOT be rejected
    const updaterHints = extractCaskArtifactHints({
      token: '8bitdo-firmware-updater',
      name: ['8BitDo Firmware Updater'],
      artifacts: [{ app: ['8BitDo Firmware Updater.app'] }],
    });
    const updaterPick = selectBestAppBundle(
      [
        mkCand({
          relPath: '8BitDo Firmware Updater.app',
          bundleName: '8BitDo Firmware Updater.app',
          bundleId: 'com.8bitdo.firmwareupdater',
        }),
      ],
      updaterHints
    )!;
    expect(() => validateSelectedAppCandidate(updaterPick, updaterHints)).not.toThrow();

    // Legitimate install4j-packaged runtime app (Burp Suite) passes
    const burpHints = extractCaskArtifactHints({
      token: 'burp-suite',
      name: ['Burp Suite Community Edition'],
      artifacts: [{ app: ['Burp Suite.app'] }],
    });
    const burpPick = selectBestAppBundle(
      [
        mkCand({
          relPath: 'Burp Suite.app',
          bundleName: 'Burp Suite.app',
          bundleId: 'com.install4j.6592-1155-2163-3973.70',
        }),
      ],
      burpHints
    )!;
    expect(() => validateSelectedAppCandidate(burpPick, burpHints)).not.toThrow();
  });

  test('discoverAppBundlesInDir penetrates declared nested .app payloads inside installer wrappers', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'assay-fetch-test-'));
    try {
      await createFakeApp(join(tmp, 'Kimi Installer.app'), 'com.moonshot.kimichat.installer', 'Kimi Installer');
      await createFakeApp(
        join(tmp, 'Kimi Installer.app', 'Contents', 'Helpers', 'Kimi.app'),
        'com.moonshot.kimichat',
        'Kimi'
      );
      // Unrelated embedded helper that must NOT be selected
      await createFakeApp(
        join(tmp, 'Kimi Installer.app', 'Contents', 'Frameworks', 'Helper.app'),
        'com.moonshot.helper',
        'Helper'
      );

      const hints = extractCaskArtifactHints({
        token: 'kimi',
        name: ['kimi'],
        artifacts: [{ app: ['Kimi Installer.app/Contents/Helpers/Kimi.app'] }],
      });
      const cands = await discoverAppBundlesInDir(tmp, hints);
      const best = selectBestAppBundle(cands, hints);
      expect(best?.candidate.bundleName).toBe('Kimi.app');
      expect(best?.candidate.bundleId).toBe('com.moonshot.kimichat');
      expect(best?.matchedDeclaredPath).toBe(true);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
