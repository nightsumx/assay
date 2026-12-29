import type { RuntimeAudit } from '../schema/types.ts';

export function emptyRuntimeAudit(): RuntimeAudit {
  return {
    measuredInVm: false,
    vmImage: null,
    coldStartMs: null,
    idleFootprintBytes: null,
    idleRssBytes: null,
    idleCpuPercent: null,
    idleWakeupsPerSec: null,
    outboundDomains: null,
    sampleDurationSec: null,
  };
}

/**
 * Standalone Python runtime probe script uploaded once to `/tmp/assay-probe.py`
 * inside an ephemeral Tart macOS VM.
 * Usage inside VM: `python3 /tmp/assay-probe.py <app_path> <settle_seconds>`
 */
export const VM_RUNTIME_PROBE_PYTHON = `#!/usr/bin/env python3
import concurrent.futures, json, os, plistlib, re, socket, subprocess, sys, time

if len(sys.argv) < 2:
    print(json.dumps({"error": "missing app path"}))
    sys.exit(1)

RUN_PATH = sys.argv[1]
SETTLE_SEC = max(5, int(sys.argv[2])) if len(sys.argv) >= 3 else 8

def run(cmd, timeout=15):
    try:
        p = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except Exception as e:
        return 1, "", str(e)

plist_path = os.path.join(RUN_PATH, "Contents", "Info.plist")
plist = {}
if os.path.exists(plist_path):
    with open(plist_path, "rb") as f:
        plist = plistlib.load(f)
exec_name = plist.get("CFBundleExecutable") or os.path.basename(RUN_PATH).removesuffix(".app")
exec_path = os.path.join(RUN_PATH, "Contents", "MacOS", exec_name)
real_prefix = os.path.realpath(RUN_PATH) + "/"
raw_prefix = RUN_PATH + "/"

def find_app_pids():
    rc, out, _ = run(["ps", "-axo", "pid=,ppid=,comm="], timeout=6)
    if rc != 0:
        return []
    exec_base = os.path.basename(exec_path)
    matched = set()
    children = {}
    for line in out.splitlines():
        parts = line.strip().split(None, 2)
        if len(parts) < 3:
            continue
        pid, ppid, comm = int(parts[0]), int(parts[1]), parts[2]
        children.setdefault(ppid, []).append(pid)
        if comm.startswith(real_prefix) or comm.startswith(raw_prefix) or comm == exec_path or os.path.basename(comm) == exec_base:
            matched.add(pid)
    queue = list(matched)
    while queue:
        cur = queue.pop()
        for ch in children.get(cur, []):
            if ch not in matched:
                matched.add(ch)
                queue.append(ch)
    return sorted(matched)

def measure_footprint_bytes(pid):
    rc, out, _ = run(["footprint", "-p", str(pid)], timeout=4)
    if rc != 0:
        return None
    m = re.search(r"phys_footprint:\\s*([0-9.]+)\\s*([KMG]?B)", out, re.I)
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2).upper()
    mult = {"B": 1, "KB": 1024, "MB": 1024**2, "GB": 1024**3}.get(unit, 1)
    return int(val * mult)

# Launch directly from the VirtioFS read-only mount (or /System/) with zero copy overhead.
# Quarantine xattrs are stripped on the host cache before the VM boots.
pre_pids = set(find_app_pids())
t0 = time.monotonic()
run(["open", "-g", "-n", RUN_PATH], timeout=10)
pids = []
for _ in range(100):
    cur = [p for p in find_app_pids() if p not in pre_pids]
    if cur:
        pids = cur
        break
    time.sleep(0.05)
cold_ms = int((time.monotonic() - t0) * 1000) if pids else None

if not pids:
    print(json.dumps({
        "coldStartMs": None,
        "idleFootprintBytes": None,
        "idleRssBytes": None,
        "idleCpuPercent": None,
        "idleWakeupsPerSec": None,
        "outboundDomains": [],
        "sampleDurationSec": SETTLE_SEC,
    }))
    sys.exit(0)

seen_remotes = set()
deadline = time.monotonic() + SETTLE_SEC
while time.monotonic() < deadline:
    live = [p for p in find_app_pids() if p not in pre_pids] or pids
    pid_csv = ",".join(str(p) for p in live)
    rc, out, _ = run(["lsof", "-nP", "-iTCP", "-iUDP", "-a", "-p", pid_csv], timeout=4)
    if rc == 0:
        for line in out.splitlines()[1:]:
            if "->" in line:
                rhs = line.split("->", 1)[1].split()[0]
                host = rhs.rsplit(":", 1)[0].strip("[]")
                if host and host not in ("127.0.0.1", "::1", "*"):
                    seen_remotes.add(host)
    time.sleep(1.5)

final_pids = [p for p in find_app_pids() if p not in pre_pids]
pid_stats = []
for p in final_pids:
    rc, out, _ = run(["ps", "-o", "rss=,%cpu=", "-p", str(p)], timeout=3)
    if rc == 0 and out.strip():
        parts = out.strip().split()
        if len(parts) >= 2:
            pid_stats.append((p, int(parts[0]), float(parts[1])))

total_rss_kb = sum(r for _, r, _ in pid_stats)
total_cpu = sum(c for _, _, c in pid_stats)
MIN_VALID_RAM_BYTES = 2 * 1024 * 1024  # Ignore <2 MB exited/crash-reporter stubs

# Measure phys_footprint across spawned processes (skip SIP /System binaries where footprint needs root).
total_fp = 0
fp_ok = not RUN_PATH.startswith("/System/") and len(pid_stats) > 0
if fp_ok:
    top_pids = [p for p, _, _ in sorted(pid_stats, key=lambda x: x[1], reverse=True)[:12]]
    for p in top_pids:
        fp = measure_footprint_bytes(p)
        if fp is None:
            fp_ok = False
            break
        total_fp += fp

# Bounded parallel reverse-DNS so slow PTR lookups never stall the probe.
def resolve_one(ip):
    try:
        return socket.gethostbyaddr(ip)[0]
    except Exception:
        return ip

resolved = []
if seen_remotes:
    ips = sorted(seen_remotes)[:20]
    ex = concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(ips)))
    futs = {ex.submit(resolve_one, ip): ip for ip in ips}
    done, not_done = concurrent.futures.wait(futs.keys(), timeout=3.0)
    for f in done:
        try:
            resolved.append(f.result())
        except Exception:
            resolved.append(futs[f])
    for f in not_done:
        resolved.append(futs[f])
    ex.shutdown(wait=False, cancel_futures=True)

for p in final_pids:
    try:
        os.kill(p, 15)
    except Exception:
        pass
time.sleep(0.3)
for p in final_pids:
    try:
        os.kill(p, 9)
    except Exception:
        pass

rss_bytes = total_rss_kb * 1024 if total_rss_kb * 1024 >= MIN_VALID_RAM_BYTES else None
fp_bytes = total_fp if (fp_ok and total_fp >= MIN_VALID_RAM_BYTES) else None
alive_after_settle = (fp_bytes is not None) or (rss_bytes is not None)

print(json.dumps({
    "coldStartMs": cold_ms if alive_after_settle else None,
    "idleFootprintBytes": fp_bytes,
    "idleRssBytes": rss_bytes,
    "idleCpuPercent": round(total_cpu, 2) if alive_after_settle else None,
    "idleWakeupsPerSec": None,
    "outboundDomains": sorted(set(resolved)),
    "sampleDurationSec": SETTLE_SEC,
}))
`;
