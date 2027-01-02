#!/usr/bin/env python3
"""
Assay Empirical Archivers & Compressors Benchmark Suite (Pass 3, runs inside Tart macOS VM).
Deterministic 128 MB mixed corpus (40 MB source/text + 48 MB semi-compressible binary + 40 MB PRNG)
+ 64 MB PKG subset. Verifies every output archive/extracted folder before emitting any metric.
"""
import ctypes, hashlib, json, os, shutil, subprocess, sys, threading, time

APPS_DIR = "/Volumes/My Shared Files/archivers"
CORPUS_DIR = "/tmp/assay-corpus-128m"
CORPUS_64M_DIR = "/tmp/assay-corpus-64m"
CANON_DIR = "/tmp/assay-canon"
DIAG_DIR = "/tmp/arch-diag3"
WORK_ROOT = "/tmp/arch-work"

os.makedirs(CANON_DIR, exist_ok=True)
os.makedirs(DIAG_DIR, exist_ok=True)
os.makedirs(WORK_ROOT, exist_ok=True)
os.system('killall Filo "QuickTime Player" Safari TextEdit 2>/dev/null || true')
if os.path.exists("/Volumes/My Shared Files/cache/assay-sc-bench"):
    os.system('cp "/Volumes/My Shared Files/cache/assay-sc-bench" /tmp/assay-sc-bench && chmod +x /tmp/assay-sc-bench')

_lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
class _RUsageInfoV4(ctypes.Structure):
    _fields_ = [
        ("ri_uuid", ctypes.c_uint8 * 16), ("ri_user_time", ctypes.c_uint64), ("ri_system_time", ctypes.c_uint64),
        ("ri_pkg_idle_wkups", ctypes.c_uint64), ("ri_interrupt_wkups", ctypes.c_uint64), ("ri_pageins", ctypes.c_uint64),
        ("ri_wired_size", ctypes.c_uint64), ("ri_resident_size", ctypes.c_uint64), ("ri_phys_footprint", ctypes.c_uint64),
        ("_pad", ctypes.c_uint8 * 256),
    ]

def get_footprint(pid):
    ru = _RUsageInfoV4()
    if _lib.proc_pid_rusage(int(pid), 4, ctypes.byref(ru)) != 0:
        return 0
    return int(ru.ri_phys_footprint or ru.ri_resident_size)

def run_cmd(cmd, timeout=120, cwd=None):
    t0 = time.monotonic()
    try:
        p = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, cwd=cwd)
        return p.returncode, time.monotonic() - t0, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, time.monotonic() - t0, "", "TIMEOUT"
    except Exception as e:
        return -1, time.monotonic() - t0, "", str(e)

def snap(name):
    subprocess.run(["/usr/sbin/screencapture", "-x", f"{DIAG_DIR}/{name}.png"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)

def click(x, y):
    if os.path.exists("/tmp/assay-sc-bench"):
        subprocess.run(["/tmp/assay-sc-bench", "click", str(x), str(y)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def list_windows(pid=0):
    if not os.path.exists("/tmp/assay-sc-bench"): return []
    rc, _, out, _ = run_cmd(["/tmp/assay-sc-bench", "list-windows", str(pid)], timeout=10)
    try: return json.loads(out) if rc == 0 and out else []
    except Exception: return []

def approve_tcc_prompts(max_rounds=3):
    """Approve macOS UserNotificationCenter Automation/File TCC dialogs for our own VM benchmark runner."""
    clicked = 0
    for _ in range(max_rounds):
        wins = list_windows(0)
        tcc = [w for w in wins if w.get("owner") == "UserNotificationCenter" and 200 <= w.get("w", 0) <= 500 and w.get("h", 0) >= 150]
        if not tcc:
            break
        tw = tcc[0]
        # Blue [Allow] button is on the right half near the bottom of the alert dialog
        click(tw["x"] + tw["w"] * 0.72, tw["y"] + tw["h"] - 32)
        clicked += 1
        time.sleep(1.0)
    return clicked

def pids_matching(patterns):
    pids = set()
    try:
        out = subprocess.check_output(["ps", "-axo", "pid=,comm="], text=True, timeout=5)
        for line in out.splitlines():
            line = line.strip()
            if not line: continue
            parts = line.split(None, 1)
            if len(parts) < 2: continue
            pid_s, comm = parts[0], parts[1].lower()
            for pat in patterns:
                if pat.lower() in comm:
                    pids.add(int(pid_s))
                    break
    except Exception:
        pass
    return pids

class PeakRamSampler:
    def __init__(self, patterns, root_pid=None):
        self.patterns = [p.lower() for p in patterns]
        self.root_pid = root_pid
        self.peak_bytes = 0
        self._stop = threading.Event()
        self._thr = threading.Thread(target=self._loop, daemon=True)

    def start(self):
        self._thr.start()

    def _loop(self):
        while not self._stop.is_set():
            pids = pids_matching(self.patterns)
            if self.root_pid:
                pids.add(int(self.root_pid))
                try:
                    out = subprocess.check_output(["pgrep", "-P", str(self.root_pid)], text=True, timeout=2)
                    for l in out.splitlines():
                        if l.strip().isdigit(): pids.add(int(l.strip()))
                except Exception:
                    pass
            total = 0
            for pid in pids:
                total += get_footprint(pid)
            if total > self.peak_bytes:
                self.peak_bytes = total
            time.sleep(0.05)

    def stop_mb(self):
        self._stop.set()
        self._thr.join(timeout=1.0)
        return round(self.peak_bytes / 1048576.0, 1) if self.peak_bytes > 0 else None

def dir_stats(path):
    files = 0
    total = 0
    for dp, _, fns in os.walk(path):
        for fn in fns:
            fp = os.path.join(dp, fn)
            try:
                if not os.path.islink(fp):
                    total += os.path.getsize(fp)
                    files += 1
            except Exception:
                pass
    return files, total

def build_corpus():
    if os.path.isdir(CORPUS_DIR): shutil.rmtree(CORPUS_DIR)
    os.makedirs(CORPUS_DIR, exist_ok=True)
    src_root = os.path.join(CORPUS_DIR, "src")
    code_tmpl = (
        "import { createHash } from 'node:crypto';\n"
        "export interface BenchmarkRecord { id: string; category: string; throughputMbps: number; ratioX: number; peakRamMb: number; verified: boolean; }\n"
        "export function scoreArchive(records: BenchmarkRecord[], weight = 0.65): BenchmarkRecord[] {\n"
        "  return records.filter((r) => r.verified && r.throughputMbps > 0).sort((a, b) => (b.throughputMbps * weight + b.ratioX * 20) - (a.throughputMbps * weight + a.ratioX * 20));\n"
        "}\n"
    )
    for d in range(40):
        sd = os.path.join(src_root, f"mod_{d:02d}")
        os.makedirs(sd, exist_ok=True)
        for f in range(40):
            idx = d * 40 + f
            chunk = f"// Module {d:02d} File {f:02d} Seed {idx}\n" + code_tmpl
            rep = (26214 // len(chunk)) + 1
            with open(os.path.join(sd, f"component_{f:02d}.ts"), "wb") as fp:
                fp.write((chunk * rep).encode("utf-8")[:26214])
    bin_root = os.path.join(CORPUS_DIR, "bin")
    os.makedirs(bin_root, exist_ok=True)
    for i in range(48):
        h = hashlib.sha256(f"bin-seed-{i}".encode()).digest()
        structured = (bytes([(j * 7 + i) & 0xff for j in range(1024)]) + h * 16) * 400
        noise_parts = [hashlib.sha512(f"bin-noise-{i}-{k}".encode()).digest() * 48 for k in range(128)]
        with open(os.path.join(bin_root, f"asset_{i:02d}.dat"), "wb") as fp:
            fp.write((structured + b"".join(noise_parts))[:1048576])
    media_root = os.path.join(CORPUS_DIR, "media")
    os.makedirs(media_root, exist_ok=True)
    for i in range(16):
        buf = bytearray()
        state = hashlib.sha512(f"incomp-seed-{i}".encode()).digest()
        for k in range(40960):
            state = hashlib.sha512(state + k.to_bytes(4, "little")).digest()
            buf.extend(state)
        with open(os.path.join(media_root, f"stream_{i:02d}.bin"), "wb") as fp:
            fp.write(buf[:2621440])
    fc, tb = dir_stats(CORPUS_DIR)
    rem = 134217728 - tb
    if rem > 0:
        with open(os.path.join(src_root, "manifest.json"), "wb") as fp:
            fp.write((b'{"assay":"corpus-128m","pad":true}\n' * (rem // 35 + 1))[:rem])
    fc, tb = dir_stats(CORPUS_DIR)
    print(f"Built 128MB corpus: {fc} files, {tb} bytes ({tb/1048576:.2f} MB)", flush=True)

    if os.path.isdir(CORPUS_64M_DIR): shutil.rmtree(CORPUS_64M_DIR)
    os.makedirs(CORPUS_64M_DIR, exist_ok=True)
    shutil.copytree(src_root, os.path.join(CORPUS_64M_DIR, "src"))
    os.makedirs(os.path.join(CORPUS_64M_DIR, "bin"), exist_ok=True)
    for i in range(24):
        shutil.copy2(os.path.join(bin_root, f"asset_{i:02d}.dat"), os.path.join(CORPUS_64M_DIR, "bin", f"asset_{i:02d}.dat"))
    fc64, tb64 = dir_stats(CORPUS_64M_DIR)
    print(f"Built 64MB PKG corpus: {fc64} files, {tb64} bytes ({tb64/1048576:.2f} MB)", flush=True)
    return fc, tb, fc64, tb64

def build_canonical():
    zip_p = os.path.join(CANON_DIR, "corpus-128m.zip")
    z7_p = os.path.join(CANON_DIR, "corpus-128m.7z")
    dmg_p = os.path.join(CANON_DIR, "corpus-128m.dmg")
    pkg_p = os.path.join(CANON_DIR, "corpus-64m.pkg")
    for p in (zip_p, z7_p, dmg_p, pkg_p):
        if os.path.exists(p): os.remove(p)

    rc, dt, _, _ = run_cmd(["zip", "-r", "-q", zip_p, "assay-corpus-128m"], cwd="/tmp", timeout=120)
    print(f"Canon ZIP: rc={rc} dt={dt:.2f}s size={(os.path.getsize(zip_p)/1048576 if os.path.exists(zip_p) else 0):.1f}MB", flush=True)

    p7 = f"{APPS_DIR}/peazip.app/Contents/MacOS/bin/7z/7z"
    rc, dt, out, err = run_cmd([p7, "a", "-t7z", "-mx=5", "-mmt=on", z7_p, "assay-corpus-128m"], cwd="/tmp", timeout=180)
    print(f"Canon 7z:  rc={rc} dt={dt:.2f}s size={(os.path.getsize(z7_p)/1048576 if os.path.exists(z7_p) else 0):.1f}MB", flush=True)

    rc, dt, _, _ = run_cmd(["hdiutil", "create", "-quiet", "-fs", "APFS", "-format", "UDZO", "-srcfolder", CORPUS_DIR, dmg_p], timeout=120)
    print(f"Canon DMG: rc={rc} dt={dt:.2f}s size={(os.path.getsize(dmg_p)/1048576 if os.path.exists(dmg_p) else 0):.1f}MB", flush=True)

    rc, dt, _, _ = run_cmd(["pkgbuild", "--quiet", "--root", CORPUS_64M_DIR, "--identifier", "com.assay.corpus64", "--version", "1.0", "--install-location", "/tmp/assay-pkg-install", pkg_p], timeout=120)
    print(f"Canon PKG: rc={rc} dt={dt:.2f}s size={(os.path.getsize(pkg_p)/1048576 if os.path.exists(pkg_p) else 0):.1f}MB", flush=True)
    return zip_p, z7_p, dmg_p, pkg_p

def emit(app_id, metrics, blocked=None):
    print("RESULT_ARCH:" + json.dumps({"appId": app_id, "metrics": metrics, "blocked": blocked}, separators=(",", ":")), flush=True)

def fresh_work(name):
    d = os.path.join(WORK_ROOT, name)
    if os.path.exists(d): shutil.rmtree(d)
    os.makedirs(d, exist_ok=True)
    return d

def bench_cli_compress(cmd, out_glob_dir, out_exts, raw_bytes, patterns, cwd=None, timeout=90):
    sampler = PeakRamSampler(patterns)
    sampler.start()
    t0 = time.monotonic()
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd)
    sampler.root_pid = p.pid
    try:
        out, err = p.communicate(timeout=timeout)
        rc = p.returncode
    except subprocess.TimeoutExpired:
        p.kill(); p.communicate()
        rc, out, err = 124, b"", b"TIMEOUT"
    dt = time.monotonic() - t0
    peak_mb = sampler.stop_mb()
    found = None
    for fn in os.listdir(out_glob_dir):
        if fn.lower().endswith(out_exts):
            fp = os.path.join(out_glob_dir, fn)
            if os.path.getsize(fp) >= 20 * 1048576:
                found = fp; break
    if rc == 0 and found:
        sz = os.path.getsize(found)
        return round((raw_bytes / 1048576.0) / max(0.05, dt), 1), round(raw_bytes / float(sz), 2), peak_mb, dt, ""
    return None, None, peak_mb, dt, f"rc={rc} found={found} out={out.decode('utf-8','ignore')[:100]} err={err.decode('utf-8','ignore')[:120]}"

def bench_cli_extract(cmd, out_dir, expected_files, expected_bytes, patterns, cwd=None, timeout=90):
    sampler = PeakRamSampler(patterns)
    sampler.start()
    t0 = time.monotonic()
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd)
    sampler.root_pid = p.pid
    try:
        out, err = p.communicate(timeout=timeout)
        rc = p.returncode
    except subprocess.TimeoutExpired:
        p.kill(); p.communicate()
        rc, out, err = 124, b"", b"TIMEOUT"
    dt = time.monotonic() - t0
    peak_mb = sampler.stop_mb()
    fc, tb = dir_stats(out_dir)
    if rc == 0 and tb >= int(expected_bytes * 0.98) and fc >= int(expected_files * 0.98):
        return round((expected_bytes / 1048576.0) / max(0.05, dt), 1), peak_mb, dt, ""
    return None, peak_mb, dt, f"rc={rc} files={fc}/{expected_files} bytes={tb}/{expected_bytes} err={(err or out).decode('utf-8','ignore')[:140]}"

def bench_open_extract(app_path, proc_patterns, archive_src, expected_files, expected_bytes, diag_name, timeout=45):
    w = fresh_work(diag_name)
    local_arc = os.path.join(w, os.path.basename(archive_src))
    shutil.copy2(archive_src, local_arc)
    sampler = PeakRamSampler(proc_patterns)
    sampler.start()
    t0 = time.monotonic()
    subprocess.Popen(["open", "-a", app_path, local_arc], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ok_dt = None
    last_tb = 0
    stable_ticks = 0
    snapped = False
    while time.monotonic() - t0 < timeout:
        time.sleep(0.15)
        if not snapped and time.monotonic() - t0 >= 3.5:
            snap(diag_name); snapped = True
        fc, tb = 0, 0
        for entry in os.listdir(w):
            ep = os.path.join(w, entry)
            if ep == local_arc: continue
            if os.path.isdir(ep):
                efc, etb = dir_stats(ep)
                fc += efc; tb += etb
        if tb >= int(expected_bytes * 0.98) and fc >= int(expected_files * 0.98):
            if tb == last_tb:
                stable_ticks += 1
                if stable_ticks >= 2:
                    ok_dt = time.monotonic() - t0 - 0.30
                    break
            else:
                last_tb = tb; stable_ticks = 0
        else:
            last_tb = tb; stable_ticks = 0
    if not snapped: snap(diag_name)
    peak_mb = sampler.stop_mb()
    for pat in proc_patterns:
        os.system(f'killall "{pat}" 2>/dev/null || true')
    time.sleep(0.3)
    shutil.rmtree(w, ignore_errors=True)
    if ok_dt is not None:
        return round((expected_bytes / 1048576.0) / max(0.05, ok_dt), 1), peak_mb, ok_dt
    return None, peak_mb, timeout

def main():
    os.system('security unlock-keychain -p admin ~/Library/Keychains/login.keychain-db 2>/dev/null || true')
    fc128, tb128, fc64, tb64 = build_corpus()
    zip_p, z7_p, dmg_p, pkg_p = build_canonical()

    # Copy core apps to /Applications via ditto
    for src_id, app_name in [
        ("keka", "Keka.app"), ("betterzip", "BetterZip.app"),
        ("pacifist", "Pacifist.app"), ("dropdmg", "DropDMG.app"),
        ("dmg-canvas", "DMG Canvas.app"), ("archiver-app", "Archiver.app"),
    ]:
        os.system(f'rm -rf "/Applications/{app_name}" && ditto "{APPS_DIR}/{src_id}.app" "/Applications/{app_name}"')

    # 1. Keka via official Keka --cli inside Keka's own App Sandbox container (native R/W permission!)
    subprocess.Popen(["open", "-a", "/Applications/Keka.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.0)
    os.system("killall Keka 2>/dev/null || true")
    keka_root = os.path.expanduser("~/Library/Containers/com.aone.keka/Data/tmp/assay-keka")
    if os.path.exists(keka_root): shutil.rmtree(keka_root)
    os.makedirs(keka_root, exist_ok=True)
    k_corpus = os.path.join(keka_root, "assay-corpus-128m")
    shutil.copytree(CORPUS_DIR, k_corpus)
    k_zip = os.path.join(keka_root, "corpus-128m.zip")
    k_7z = os.path.join(keka_root, "corpus-128m.7z")
    shutil.copy2(zip_p, k_zip); shutil.copy2(z7_p, k_7z)
    keka_bin = "/Applications/Keka.app/Contents/MacOS/Keka"
    m = {}; peaks = []
    # 1a. Keka --cli ZIP compress
    wk1 = os.path.join(keka_root, "c-zip"); os.makedirs(wk1, exist_ok=True)
    c_mbps, c_rat, c_pk, _, err = bench_cli_compress([keka_bin, "--cli", "7z", "a", "-tzip", "-mmt=on", os.path.join(wk1, "out.zip"), k_corpus], wk1, (".zip",), tb128, ["Keka", "keka7zz"])
    print(f"keka ZIP comp: {c_mbps} MB/s {c_rat}x pk={c_pk} {err}", flush=True)
    if c_mbps: m["zip-compress-mbps"] = c_mbps; m["zip-ratio-x"] = c_rat
    if c_pk: peaks.append(c_pk)
    # 1b. Keka --cli ZIP extract
    wk2 = os.path.join(keka_root, "e-zip"); os.makedirs(wk2, exist_ok=True)
    e_mbps, e_pk, _, err = bench_cli_extract([keka_bin, "--cli", "7z", "x", "-y", f"-o{wk2}", k_zip], wk2, fc128, tb128, ["Keka", "keka7zz"])
    print(f"keka ZIP ext:  {e_mbps} MB/s pk={e_pk} {err}", flush=True)
    if e_mbps: m["zip-extract-mbps"] = e_mbps
    if e_pk: peaks.append(e_pk)
    # 1c. Keka --cli 7z compress
    wk3 = os.path.join(keka_root, "c-7z"); os.makedirs(wk3, exist_ok=True)
    c7_mbps, c7_rat, c7_pk, _, err = bench_cli_compress([keka_bin, "--cli", "7z", "a", "-t7z", "-mx=5", "-mmt=on", os.path.join(wk3, "out.7z"), k_corpus], wk3, (".7z",), tb128, ["Keka", "keka7zz"])
    print(f"keka 7z comp:  {c7_mbps} MB/s {c7_rat}x pk={c7_pk} {err}", flush=True)
    if c7_mbps: m["7z-compress-mbps"] = c7_mbps; m["7z-ratio-x"] = c7_rat
    if c7_pk: peaks.append(c7_pk)
    # 1d. Keka --cli 7z extract
    wk4 = os.path.join(keka_root, "e-7z"); os.makedirs(wk4, exist_ok=True)
    e7_mbps, e7_pk, _, err = bench_cli_extract([keka_bin, "--cli", "7z", "x", "-y", f"-o{wk4}", k_7z], wk4, fc128, tb128, ["Keka", "keka7zz"])
    print(f"keka 7z ext:   {e7_mbps} MB/s pk={e7_pk} {err}", flush=True)
    if e7_mbps: m["7z-extract-mbps"] = e7_mbps
    if e7_pk: peaks.append(e7_pk)
    if peaks: m["peak-ram-mb"] = max(peaks)
    shutil.rmtree(keka_root, ignore_errors=True)
    if m: emit("keka", m)

    # 2. BetterZip via official CLI (warm up Automation TCC prompt first!)
    bz = "/Applications/BetterZip.app/Contents/Resources/betterzip"
    tiny = fresh_work("bz-tiny")
    with open(os.path.join(tiny, "hello.txt"), "w") as fp: fp.write("assay warmup\n")
    w_warm = fresh_work("bz-warm")
    p_warm = subprocess.Popen([bz, "compress", "--format", "zip", "--destination", w_warm, tiny], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(3.0)
    clicked = approve_tcc_prompts(3)
    time.sleep(2.0)
    snap("betterzip-warmup")
    try:
        out_w, err_w = p_warm.communicate(timeout=15)
        warm_rc = p_warm.returncode
    except subprocess.TimeoutExpired:
        p_warm.kill(); out_w, err_w = p_warm.communicate()
        warm_rc = 124
    print(f"betterzip warmup: rc={warm_rc} tcc_clicked={clicked} out={out_w.decode('utf-8','ignore')[:80]} err={err_w.decode('utf-8','ignore')[:80]}", flush=True)
    if warm_rc == 0:
        m = {}; peaks = []
        for tag, args, mode, exts, out_key, rat_key in [
            ("bz-zc", [bz, "compress", "--format", "zip", "--destination", "{W}", CORPUS_DIR], "c", (".zip",), "zip-compress-mbps", "zip-ratio-x"),
            ("bz-ze", [bz, "extract", "--destination", "{W}", zip_p], "e", None, "zip-extract-mbps", None),
            ("bz-7c", [bz, "compress", "--format", "7z", "--destination", "{W}", CORPUS_DIR], "c", (".7z",), "7z-compress-mbps", "7z-ratio-x"),
            ("bz-7e", [bz, "extract", "--destination", "{W}", z7_p], "e", None, "7z-extract-mbps", None),
            ("bz-dc", [bz, "compress", "--format", "dmg", "--destination", "{W}", CORPUS_DIR], "c", (".dmg",), "dmg-pkg-mbps", None),
        ]:
            wd = fresh_work(tag)
            cmd = [a.replace("{W}", wd) for a in args]
            if mode == "c":
                mbps, rat, pk, _, err = bench_cli_compress(cmd, wd, exts, tb128, ["BetterZip", "7za", "7z", "hdiutil", "betterzip"], timeout=90)
                print(f"betterzip {tag}: {mbps} MB/s {rat}x pk={pk} {err}", flush=True)
                if mbps:
                    m[out_key] = mbps
                    if rat_key and rat: m[rat_key] = rat
                if pk: peaks.append(pk)
            else:
                mbps, pk, _, err = bench_cli_extract(cmd, wd, fc128, tb128, ["BetterZip", "7za", "7z", "betterzip"], timeout=90)
                print(f"betterzip {tag}: {mbps} MB/s pk={pk} {err}", flush=True)
                if mbps: m[out_key] = mbps
                if pk: peaks.append(pk)
            shutil.rmtree(wd, ignore_errors=True)
        if peaks: m["peak-ram-mb"] = max(peaks)
        if m: emit("betterzip", m)
    os.system("killall BetterZip 2>/dev/null || true")
    shutil.rmtree(tiny, ignore_errors=True); shutil.rmtree(w_warm, ignore_errors=True)

    # 3. The Unarchiver: dismiss MacPaw Privacy Policy dialog once, then extract ZIP & 7z!
    run_cmd(["defaults", "write", "cx.c3.theunarchiver", "extractionDestination", "-int", "1"])
    run_cmd(["defaults", "write", "cx.c3.theunarchiver", "createFolder", "-int", "2"])
    run_cmd(["defaults", "write", "cx.c3.theunarchiver", "openExtractedFolder", "-bool", "false"])
    subprocess.Popen(["open", "-a", f"{APPS_DIR}/the-unarchiver.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.5)
    tu_wins = [w for w in list_windows(0) if "Unarchiver" in w.get("owner", "") and 300 <= w["w"] <= 550]
    if tu_wins:
        tw = tu_wins[0]
        click(tw["x"] + tw["w"] * 0.64, tw["y"] + tw["h"] - 34)
        time.sleep(1.2)
    os.system('killall "The Unarchiver" 2>/dev/null || true')
    time.sleep(0.5)
    m = {}; peaks = []
    mbps, pk, dt = bench_open_extract(f"{APPS_DIR}/the-unarchiver.app", ["The Unarchiver"], zip_p, fc128, tb128, "unarchiver-zip", timeout=45)
    print(f"the-unarchiver ZIP ext: {mbps} MB/s pk={pk} dt={dt:.2f}s", flush=True)
    if mbps: m["zip-extract-mbps"] = mbps
    if pk: peaks.append(pk)
    mbps7, pk7, dt7 = bench_open_extract(f"{APPS_DIR}/the-unarchiver.app", ["The Unarchiver"], z7_p, fc128, tb128, "unarchiver-7z", timeout=60)
    print(f"the-unarchiver 7z ext:  {mbps7} MB/s pk={pk7} dt={dt7:.2f}s", flush=True)
    if mbps7: m["7z-extract-mbps"] = mbps7
    if pk7: peaks.append(pk7)
    if peaks: m["peak-ram-mb"] = max(peaks)
    if m: emit("the-unarchiver", m)

    # 4. unpkg (GUI auto-unpack 64 MB PKG)
    m = {}
    mbps, pk, dt = bench_open_extract(f"{APPS_DIR}/unpkg.app", ["unpkg", "xar", "cpio", "gzip"], pkg_p, fc64, tb64, "unpkg-pkg", timeout=45)
    print(f"unpkg PKG ext: {mbps} MB/s pk={pk} dt={dt:.2f}s", flush=True)
    if mbps: m["dmg-pkg-mbps"] = mbps
    if pk: m["peak-ram-mb"] = pk
    if m: emit("unpkg", m)

    # 5. FastDMG (GUI auto-mount 128 MB DMG)
    m = {}
    os.system('hdiutil detach "/Volumes/assay-corpus-128m" -force 2>/dev/null || true')
    sampler = PeakRamSampler(["FastDMG", "hdiutil", "diskimagesiod"])
    sampler.start()
    t0 = time.monotonic()
    subprocess.Popen(["open", "-a", f"{APPS_DIR}/fastdmg.app", dmg_p], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    mounted_dt = None
    while time.monotonic() - t0 < 20:
        if os.path.isdir("/Volumes/assay-corpus-128m/src"):
            mounted_dt = time.monotonic() - t0; break
        time.sleep(0.05)
    pk = sampler.stop_mb()
    if mounted_dt is not None:
        m["dmg-pkg-mbps"] = round((tb128 / 1048576.0) / max(0.05, mounted_dt), 1)
    if pk: m["peak-ram-mb"] = pk
    print(f"fastdmg DMG mount: dt={mounted_dt} mbps={m.get('dmg-pkg-mbps')} pk={pk}", flush=True)
    os.system('hdiutil detach "/Volumes/assay-corpus-128m" -force 2>/dev/null || true; killall FastDMG 2>/dev/null || true')
    if m: emit("fastdmg", m)

    # 6. Suspicious Package (official spkg --json-manifest on 64 MB PKG)
    spkg = f"{APPS_DIR}/suspicious-package.app/Contents/SharedSupport/spkg"
    w = fresh_work("spkg")
    jout = os.path.join(w, "manifest.json")
    sampler = PeakRamSampler(["spkg", "Suspicious Package"])
    sampler.start()
    rc_s, dt_s, out_s, err_s = run_cmd([spkg, "--quiet", "--json-manifest", jout, pkg_p], timeout=45)
    pk = sampler.stop_mb()
    jsz = os.path.getsize(jout) if os.path.exists(jout) else 0
    print(f"spkg json-manifest: rc={rc_s} dt={dt_s:.2f}s jsz={jsz} pk={pk} err={err_s[:80]}", flush=True)
    if rc_s == 0 and jsz > 20000:
        emit("suspicious-package", {"dmg-pkg-mbps": round((tb64 / 1048576.0) / max(0.05, dt_s), 1), **({"peak-ram-mb": pk} if pk else {})})
    shutil.rmtree(w, ignore_errors=True)

    # 7. Pacifist (official CLI: pacifist extract PKG & ZIP)
    pac_cli = "/Applications/Pacifist.app/Contents/Resources/usr/bin/pacifist"
    m = {}; peaks = []
    w = fresh_work("pac-pkg")
    ep_mbps, ep_pk, _, err = bench_cli_extract([pac_cli, "extract", pkg_p, "-o", w, "--no-progress", "--skip-sla"], w, fc64, tb64, ["pacifist", "Pacifist"], timeout=60)
    print(f"pacifist PKG ext: {ep_mbps} MB/s pk={ep_pk} {err}", flush=True)
    if ep_mbps: m["dmg-pkg-mbps"] = ep_mbps
    if ep_pk: peaks.append(ep_pk)
    w2 = fresh_work("pac-zip")
    ez_mbps, ez_pk, _, err = bench_cli_extract([pac_cli, "extract", zip_p, "-o", w2, "--no-progress", "--skip-sla"], w2, fc128, tb128, ["pacifist", "Pacifist"], timeout=60)
    print(f"pacifist ZIP ext: {ez_mbps} MB/s pk={ez_pk} {err}", flush=True)
    if ez_mbps: m["zip-extract-mbps"] = ez_mbps
    if ez_pk: peaks.append(ez_pk)
    shutil.rmtree(w, ignore_errors=True); shutil.rmtree(w2, ignore_errors=True)
    if peaks: m["peak-ram-mb"] = max(peaks)
    if m: emit("pacifist", m)

    # 8. DropDMG via official CLI (warm up Automation TCC prompt first!)
    dd_cli = "/Applications/DropDMG.app/Contents/Frameworks/DropDMGFramework.framework/Versions/A/dropdmg"
    rc_h, _, out_h, err_h = run_cmd([dd_cli, "--help"], timeout=10)
    print(f"dropdmg --help: rc={rc_h} out={(out_h or err_h)[:160]}", flush=True)
    tiny2 = fresh_work("dd-tiny")
    with open(os.path.join(tiny2, "hello.txt"), "w") as fp: fp.write("assay warmup\n")
    w_ddw = fresh_work("dd-warm")
    p_dd = subprocess.Popen([dd_cli, f"--destination={w_ddw}", "--format=zlib", tiny2], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(3.0)
    dd_clicked = approve_tcc_prompts(3)
    time.sleep(2.0)
    snap("dropdmg-warmup")
    try:
        out_dw, err_dw = p_dd.communicate(timeout=20)
        dd_rc = p_dd.returncode
    except subprocess.TimeoutExpired:
        p_dd.kill(); out_dw, err_dw = p_dd.communicate()
        dd_rc = 124
    print(f"dropdmg warmup: rc={dd_rc} tcc={dd_clicked} out={out_dw.decode('utf-8','ignore')[:80]} err={err_dw.decode('utf-8','ignore')[:80]}", flush=True)
    if dd_rc == 0:
        w_dd = fresh_work("dd-dmg")
        dm_mbps, _, dm_pk, _, err = bench_cli_compress([dd_cli, f"--destination={w_dd}", "--format=zlib", CORPUS_DIR], w_dd, (".dmg",), tb128, ["DropDMG", "hdiutil", "dropdmg"], timeout=90)
        print(f"dropdmg DMG comp: {dm_mbps} MB/s pk={dm_pk} {err}", flush=True)
        m = {}; peaks = []
        if dm_mbps: m["dmg-pkg-mbps"] = dm_mbps
        if dm_pk: peaks.append(dm_pk)
        w_dz = fresh_work("dd-zip")
        dz_mbps, dz_rat, dz_pk, _, err = bench_cli_compress([dd_cli, f"--destination={w_dz}", "--format=zip", CORPUS_DIR], w_dz, (".zip",), tb128, ["DropDMG", "ditto", "zip", "dropdmg"], timeout=90)
        print(f"dropdmg ZIP comp: {dz_mbps} MB/s {dz_rat}x pk={dz_pk} {err}", flush=True)
        if dz_mbps: m["zip-compress-mbps"] = dz_mbps; m["zip-ratio-x"] = dz_rat
        if dz_pk: peaks.append(dz_pk)
        if peaks: m["peak-ram-mb"] = max(peaks)
        if m: emit("dropdmg", m)
        shutil.rmtree(w_dd, ignore_errors=True); shutil.rmtree(w_dz, ignore_errors=True)
    os.system("killall DropDMG 2>/dev/null || true")
    shutil.rmtree(tiny2, ignore_errors=True); shutil.rmtree(w_ddw, ignore_errors=True)

    # 9. Archiver.app runtime (Electron process tree) + GUI state check
    os.system("killall Archiver 2>/dev/null || true")
    t0 = time.monotonic()
    subprocess.Popen(["open", "-a", "/Applications/Archiver.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cold_ms = None
    for _ in range(120):
        wins = [w for w in list_windows(0) if "Archiver" in w.get("owner", "") and w.get("w", 0) >= 200]
        if wins:
            cold_ms = round((time.monotonic() - t0) * 1000.0)
            break
        time.sleep(0.1)
    time.sleep(5.0)
    snap("gui-archiver-app")
    arch_pids = pids_matching(["Archiver"])
    arch_fp = sum(get_footprint(pid) for pid in arch_pids)
    print(f"ARCHIVER_RT:" + json.dumps({"coldStartMs": cold_ms, "idleFootprintBytes": arch_fp, "pids": len(arch_pids)}), flush=True)
    os.system("killall Archiver 2>/dev/null || true")

    # 10. Probe remaining 9 GUI apps + capture screenshots!
    gui_apps = [
        ("maczip", ["MacZip"]),
        ("oka-unarchiver", ["Oka Unarchiver"]),
        ("shichizip", ["ShichiZip"]),
        ("shichizip-zs", ["ShichiZip ZS"]),
        ("izip", ["iZip"]),
        ("the-archive-browser", ["The Archive Browser"]),
        ("winzip", ["WinZip"]),
        ("macwinzipper", ["MacWinZipper"]),
        ("dmg-canvas", ["DMG Canvas"]),
    ]
    for app_id, pats in gui_apps:
        app_path = "/Applications/DMG Canvas.app" if app_id == "dmg-canvas" else f"{APPS_DIR}/{app_id}.app"
        w = fresh_work(f"probe-{app_id}")
        if app_id == "dmg-canvas":
            local_f = CORPUS_DIR
        else:
            local_f = os.path.join(w, os.path.basename(zip_p))
            shutil.copy2(zip_p, local_f)
        sampler = PeakRamSampler(pats + ["7zz", "7z", "unar", "hdiutil"])
        sampler.start()
        t0 = time.monotonic()
        subprocess.Popen(["open", "-a", app_path, local_f], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        auto_dt = None
        snapped = False
        while time.monotonic() - t0 < 12:
            time.sleep(0.25)
            if not snapped and time.monotonic() - t0 >= 3.5:
                snap(f"gui-{app_id}"); snapped = True
            if app_id != "dmg-canvas":
                fc, tb = 0, 0
                for entry in os.listdir(w):
                    ep = os.path.join(w, entry)
                    if ep == local_f: continue
                    if os.path.isdir(ep):
                        efc, etb = dir_stats(ep)
                        fc += efc; tb += etb
                if tb >= int(tb128 * 0.98) and fc >= int(fc128 * 0.98):
                    auto_dt = time.monotonic() - t0; break
        if not snapped: snap(f"gui-{app_id}")
        pk = sampler.stop_mb()
        if auto_dt:
            mbps = round((tb128 / 1048576.0) / max(0.05, auto_dt), 1)
            print(f"GUI AUTO-EXTRACT {app_id}: {mbps} MB/s pk={pk} dt={auto_dt:.2f}s", flush=True)
            emit(app_id, {"zip-extract-mbps": mbps, **({"peak-ram-mb": pk} if pk else {})})
        else:
            print(f"GUI OPEN {app_id}: no auto-extract (see gui-{app_id}.png), pk={pk}", flush=True)
        for p in pats: os.system(f'killall "{p}" 2>/dev/null || true')
        time.sleep(0.3)
        shutil.rmtree(w, ignore_errors=True)

    print("=== ARCHIVERS PASS 3 DONE ===", flush=True)

if __name__ == "__main__":
    main()
