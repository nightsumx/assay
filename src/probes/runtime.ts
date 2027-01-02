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
import concurrent.futures, ctypes, json, os, plistlib, re, socket, subprocess, sys, time

if len(sys.argv) < 2:
    print(json.dumps({"error": "missing app path"}))
    sys.exit(1)

RUN_PATH = sys.argv[1]
SETTLE_SEC = max(5, int(sys.argv[2])) if len(sys.argv) >= 3 else 8

_lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")

class _MachTimebase(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]

class _RUsageInfoV4(ctypes.Structure):
    _fields_ = [
        ("ri_uuid", ctypes.c_uint8 * 16),
        ("ri_user_time", ctypes.c_uint64),
        ("ri_system_time", ctypes.c_uint64),
        ("ri_pkg_idle_wkups", ctypes.c_uint64),
        ("ri_interrupt_wkups", ctypes.c_uint64),
        ("ri_pageins", ctypes.c_uint64),
        ("ri_wired_size", ctypes.c_uint64),
        ("ri_resident_size", ctypes.c_uint64),
        ("ri_phys_footprint", ctypes.c_uint64),
        ("_pad", ctypes.c_uint8 * 256),
    ]

_tb = _MachTimebase()
_lib.mach_timebase_info(ctypes.byref(_tb))
_TICK_TO_SEC = (_tb.numer / _tb.denom) / 1e9 if _tb.denom else 1e-9

def get_rusage(pid):
    ru = _RUsageInfoV4()
    if _lib.proc_pid_rusage(int(pid), 4, ctypes.byref(ru)) != 0:
        return None
    return {
        "cpu_sec": (ru.ri_user_time + ru.ri_system_time) * _TICK_TO_SEC,
        "wakeups": int(ru.ri_interrupt_wkups),
        "rss": int(ru.ri_resident_size),
        "fp": int(ru.ri_phys_footprint),
    }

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

def kill_spawned(pre_set):
    for sig in (15, 9):
        cur = [p for p in find_app_pids() if p not in pre_set]
        if not cur:
            break
        for p in cur:
            try:
                os.kill(p, sig)
            except Exception:
                pass
        time.sleep(0.3)

# Launch directly from the VirtioFS read-only mount (or /System/) with zero copy overhead.
# Quarantine xattrs are stripped on the host cache before the VM boots.
pre_pids = set(find_app_pids())
try:
    t0 = time.monotonic()
    subprocess.Popen(["open", "-g", "-n", RUN_PATH], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
    lsof_samples = 0
    while time.monotonic() < deadline:
        if lsof_samples < 3:
            live = [p for p in find_app_pids() if p not in pre_pids] or pids
            pid_csv = ",".join(str(p) for p in live[:16])
            rc, out, _ = run(["lsof", "-nP", "-iTCP", "-iUDP", "-a", "-p", pid_csv], timeout=2.5)
            lsof_samples += 1
            if rc == 0:
                for line in out.splitlines()[1:]:
                    if "->" in line:
                        rhs = line.split("->", 1)[1].split()[0]
                        host = rhs.rsplit(":", 1)[0].strip("[]")
                        if host and host not in ("127.0.0.1", "::1", "*"):
                            seen_remotes.add(host)
        rem = deadline - time.monotonic()
        if rem > 0:
            time.sleep(min(1.5, rem))

    # Steady-state window after settle: exact kernel delta via proc_pid_rusage (CPU%, wakeups/s, phys_footprint).
    IDLE_WIN_SEC = 4.0
    pre_idle_pids = [p for p in find_app_pids() if p not in pre_pids]
    ru_before = {p: r for p in pre_idle_pids if (r := get_rusage(p)) is not None}
    t_win0 = time.monotonic()
    time.sleep(IDLE_WIN_SEC)
    t_win1 = time.monotonic()
    win_dt = max(0.5, t_win1 - t_win0)

    final_pids = [p for p in find_app_pids() if p not in pre_pids]
    final_set = set(final_pids)
    ru_after = {p: r for p in final_pids if (r := get_rusage(p)) is not None}

    pid_stats = []
    rc, ps_out, _ = run(["ps", "-axo", "pid=,rss=,%cpu="], timeout=4)
    if rc == 0:
        for line in ps_out.splitlines():
            parts = line.strip().split()
            if len(parts) >= 3:
                p = int(parts[0])
                if p in final_set:
                    pid_stats.append((p, int(parts[1]), float(parts[2])))

    total_rss_kb = sum(r for _, r, _ in pid_stats)
    ps_total_cpu = sum(c for _, _, c in pid_stats)
    MIN_VALID_RAM_BYTES = 2 * 1024 * 1024  # Ignore <2 MB exited/crash-reporter stubs

    common_pids = [p for p in final_pids if p in ru_before and p in ru_after]
    if common_pids:
        delta_cpu_sec = sum(max(0.0, ru_after[p]["cpu_sec"] - ru_before[p]["cpu_sec"]) for p in common_pids)
        delta_wk = sum(max(0, ru_after[p]["wakeups"] - ru_before[p]["wakeups"]) for p in common_pids)
        total_cpu = (delta_cpu_sec / win_dt) * 100.0
        wakeups_per_sec = round(delta_wk / win_dt, 1)
    else:
        total_cpu = ps_total_cpu
        wakeups_per_sec = None

    # Prefer proc_pid_rusage phys_footprint across all live PIDs; fall back to footprint CLI if needed.
    total_fp = 0
    fp_ok = False
    if ru_after:
        total_fp = sum(r["fp"] for r in ru_after.values())
        fp_ok = total_fp >= MIN_VALID_RAM_BYTES
    if not fp_ok and not RUN_PATH.startswith("/System/") and len(pid_stats) > 0:
        fp_ok = True
        total_fp = 0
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

    rss_bytes = total_rss_kb * 1024 if total_rss_kb * 1024 >= MIN_VALID_RAM_BYTES else None
    fp_bytes = total_fp if (fp_ok and total_fp >= MIN_VALID_RAM_BYTES) else None
    alive_after_settle = (fp_bytes is not None) or (rss_bytes is not None)

    print(json.dumps({
        "coldStartMs": cold_ms if alive_after_settle else None,
        "idleFootprintBytes": fp_bytes,
        "idleRssBytes": rss_bytes,
        "idleCpuPercent": round(total_cpu, 2) if alive_after_settle else None,
        "idleWakeupsPerSec": wakeups_per_sec if alive_after_settle else None,
        "outboundDomains": sorted(set(resolved)),
        "sampleDurationSec": SETTLE_SEC + int(IDLE_WIN_SEC),
    }))
finally:
    kill_spawned(pre_pids)
`;
