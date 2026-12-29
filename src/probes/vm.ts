import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { RuntimeAudit } from '../schema/types.ts';
import { VM_RUNTIME_PROBE_PYTHON } from './runtime.ts';

export interface VmSessionOptions {
  baseVm?: string;
  settleSeconds?: number;
  cacheAppsDir?: string;
  slotId?: string;
  slotIndex?: number;
}

const SSH_KEY = join(homedir(), '.ssh', 'testvm_ed25519');
const HOST_PROBE_SCRIPT = '/tmp/assay-probe.py';

function padMac(raw: string): string {
  return raw
    .split(':')
    .map((part) => part.padStart(2, '0').toLowerCase())
    .join(':');
}

/**
 * macOS vmnet's `/var/db/dhcpd_leases` only holds 253 leases (`192.168.64.2–.254`).
 * When full, freshly cloned Tart VMs with new random MACs fail to obtain an IP.
 * Reusing existing `ManagedlMachine` MACs from the lease table lets ephemeral VMs
 * reuse already-allocated IPs deterministically without touching system files or sudo.
 */
async function pickReusableLeasedMac(slotIndex: number, excludeMacs: Set<string>): Promise<string | null> {
  const leasePath = '/var/db/dhcpd_leases';
  if (!existsSync(leasePath)) return null;
  try {
    const text = await readFile(leasePath, 'utf8');
    const blocks = text.split('{').slice(1);
    const managedMacs: string[] = [];
    for (const blk of blocks) {
      const nameMatch = blk.match(/name=([^\n\r]+)/);
      const hwMatch = blk.match(/hw_address=1,([0-9a-fA-F:]+)/);
      if (!hwMatch) continue;
      const mac = padMac(hwMatch[1]!);
      if (excludeMacs.has(mac)) continue;
      if (nameMatch?.[1]?.trim() === 'ManagedlMachine') {
        managedMacs.push(mac);
      }
    }
    if (managedMacs.length > slotIndex) {
      return managedMacs[slotIndex]!;
    }
  } catch {
    return null;
  }
  return null;
}

async function runCmd(
  cmd: string[],
  timeoutMs = 120_000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) {
      return { stdout, stderr: `${stderr}\nTimed out after ${timeoutMs}ms`.trim(), exitCode: 124 };
    }
    return { stdout, stderr, exitCode };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ephemeral APFS-cloned Tart macOS VM session using Apple VirtioFS shared mounts
 * (`--dir=hostapps:/Applications:ro` + `--dir=cache:/tmp/assay-cache/apps:ro`)
 * so apps are never re-downloaded or rsynced over SSH.
 */
export class EphemeralMacVmSession {
  readonly baseVm: string;
  readonly ephemVm: string;
  readonly settleSeconds: number;
  readonly cacheAppsDir: string;
  readonly slotIndex: number;
  private vmProc: ReturnType<typeof Bun.spawn> | null = null;
  private ip = '';
  vmMacOS = 'unknown';
  vmArch = 'arm64';

  constructor(opts: VmSessionOptions = {}) {
    this.baseVm = opts.baseVm ?? 'mac-test';
    const suffix = opts.slotId ? `${opts.slotId}-${Date.now()}` : `${Date.now()}`;
    this.ephemVm = `assay-ephem-${suffix}`;
    this.settleSeconds = opts.settleSeconds ?? 8;
    this.cacheAppsDir = opts.cacheAppsDir ?? '/tmp/assay-cache/apps';
    this.slotIndex = opts.slotIndex ?? 0;
  }

  private sshOpts(): string[] {
    return [
      '-i', SSH_KEY,
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=/dev/null',
      '-o', 'LogLevel=ERROR',
      '-o', 'ConnectTimeout=20',
      '-o', 'BatchMode=yes',
      '-o', 'ControlMaster=auto',
      '-o', `ControlPath=/tmp/assay-ssh-${this.ephemVm}.sock`,
      '-o', 'ControlPersist=300',
    ];
  }

  async ssh(command: string, timeoutMs = 120_000) {
    return runCmd(['ssh', ...this.sshOpts(), `admin@${this.ip}`, command], timeoutMs);
  }

  async start(): Promise<void> {
    await mkdir(this.cacheAppsDir, { recursive: true });
    await writeFile(HOST_PROBE_SCRIPT, VM_RUNTIME_PROBE_PYTHON, 'utf8');

    const cloneRes = await runCmd(['tart', 'clone', this.baseVm, this.ephemVm], 60_000);
    if (cloneRes.exitCode !== 0) {
      throw new Error(`tart clone '${this.baseVm}' failed: ${cloneRes.stderr.trim()}`);
    }

    // Reuse an existing ManagedlMachine MAC from `/var/db/dhcpd_leases` so we never
    // exhaust macOS vmnet's 253-lease DHCP pool across repeated ephemeral runs.
    const baseCfgPath = join(homedir(), '.tart', 'vms', this.baseVm, 'config.json');
    const ephemCfgPath = join(homedir(), '.tart', 'vms', this.ephemVm, 'config.json');
    const excludeMacs = new Set<string>();
    try {
      const baseCfg = JSON.parse(await readFile(baseCfgPath, 'utf8')) as { macAddress?: string };
      if (baseCfg.macAddress) excludeMacs.add(padMac(baseCfg.macAddress));
    } catch {
      // ignore
    }
    const reusedMac = await pickReusableLeasedMac(this.slotIndex, excludeMacs);
    if (reusedMac && existsSync(ephemCfgPath)) {
      const cfg = JSON.parse(await readFile(ephemCfgPath, 'utf8')) as Record<string, unknown>;
      cfg.macAddress = reusedMac;
      await writeFile(ephemCfgPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
    }

    this.vmProc = Bun.spawn(
      [
        'tart', 'run',
        '--no-graphics',
        '--no-audio',
        `--dir=hostapps:/Applications:ro`,
        `--dir=cache:${this.cacheAppsDir}:ro`,
        this.ephemVm,
      ],
      { stdout: 'ignore', stderr: 'ignore' }
    );

    const ipRes = await runCmd(['tart', 'ip', this.ephemVm, '--wait', '90'], 95_000);
    if (ipRes.exitCode !== 0 || !ipRes.stdout.trim()) {
      throw new Error(`Failed to obtain IP for ${this.ephemVm}: ${ipRes.stderr.trim()}`);
    }
    this.ip = ipRes.stdout.trim();

    let ready = false;
    for (let i = 0; i < 90; i++) {
      const ping = await this.ssh('sw_vers -productVersion && uname -m', 8_000);
      if (ping.exitCode === 0) {
        const lines = ping.stdout.trim().split('\n');
        this.vmMacOS = lines[0]?.trim() || 'unknown';
        this.vmArch = lines[1]?.trim() || 'arm64';
        ready = true;
        break;
      }
      await Bun.sleep(2000);
    }
    if (!ready) {
      throw new Error(`SSH did not become ready on ${this.ip}`);
    }

    const scpRes = await runCmd(
      ['scp', ...this.sshOpts(), HOST_PROBE_SCRIPT, `admin@${this.ip}:/tmp/assay-probe.py`],
      20_000
    );
    if (scpRes.exitCode !== 0) {
      throw new Error(`Failed to upload probe script to VM: ${scpRes.stderr.trim()}`);
    }
  }

  /**
   * Maps a host `.app` path to its corresponding path inside the VM (system path,
   * `/Applications` VirtioFS share, or `/tmp/assay-cache/apps` VirtioFS share).
   */
  resolveVmPath(hostAppPath: string): string | null {
    if (hostAppPath.startsWith('/System/') || hostAppPath === '/Applications/Safari.app') return hostAppPath;
    if (hostAppPath.startsWith('/Applications/')) {
      return `/Volumes/My Shared Files/hostapps/${basename(hostAppPath)}`;
    }
    if (hostAppPath.startsWith(`${this.cacheAppsDir}/`)) {
      return `/Volumes/My Shared Files/cache/${basename(hostAppPath)}`;
    }
    return null;
  }

  async measureRuntime(hostAppPath: string): Promise<RuntimeAudit> {
    const vmPath = this.resolveVmPath(hostAppPath);
    if (!vmPath) {
      throw new Error(`App path '${hostAppPath}' is outside VM shared mounts`);
    }
    const probeRes = await this.ssh(
      `python3 /tmp/assay-probe.py ${JSON.stringify(vmPath)} ${this.settleSeconds}`,
      (this.settleSeconds + 45) * 1000
    );
    if (probeRes.exitCode !== 0) {
      throw new Error(`VM probe failed: ${probeRes.stderr.trim() || probeRes.stdout.trim()}`);
    }
    const lastLine = probeRes.stdout.trim().split('\n').pop() ?? '';
    const parsed = JSON.parse(lastLine) as Omit<RuntimeAudit, 'measuredInVm' | 'vmImage'> & { error?: string };
    if (parsed.error) {
      throw new Error(parsed.error);
    }
    return {
      measuredInVm: true,
      vmImage: this.baseVm,
      coldStartMs: parsed.coldStartMs,
      idleFootprintBytes: parsed.idleFootprintBytes,
      idleRssBytes: parsed.idleRssBytes,
      idleCpuPercent: parsed.idleCpuPercent,
      idleWakeupsPerSec: parsed.idleWakeupsPerSec,
      outboundDomains: parsed.outboundDomains,
      sampleDurationSec: parsed.sampleDurationSec,
    };
  }

  async close(): Promise<void> {
    if (this.ip) {
      await runCmd(['ssh', ...this.sshOpts(), '-O', 'exit', `admin@${this.ip}`], 5_000).catch(() => {});
    }
    await runCmd(['tart', 'stop', this.ephemVm], 20_000).catch(() => {});
    this.vmProc?.kill();
    await runCmd(['tart', 'delete', this.ephemVm], 30_000).catch(() => {});
  }
}
