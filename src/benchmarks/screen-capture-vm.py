#!/usr/bin/env python3
"""
Unified macOS Tart VM benchmark runner for Assay's `screen-capture` category.
Runs inside an ephemeral Tart macOS VM in a single SSH session:
  Phase A: Clean VM runtime probes (coldStartMs, idleFootprintBytes, idleCpuPercent, idleWakeupsPerSec, outboundDomains)
  Phase B: Deterministic 3024x1964 Retina static screenshot benchmark (KB, compression ratio, SSIM, latency ms)
  Phase C: Deterministic 10-second 60fps UI screen recording benchmark (10s KB, effective FPS, bitrate kbps, rec CPU%)
Emits machine-readable JSON lines prefixed with `RESULT_RUNTIME:` and `RESULT_BENCH:`.
"""
import ctypes, glob, json, os, shutil, signal, statistics, subprocess, sys, time

os.system('cp "/Volumes/My Shared Files/cache/assay-sc-bench" /tmp/assay-sc-bench && chmod +x /tmp/assay-sc-bench')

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

def run_cmd(cmd, timeout=25):
    t0 = time.monotonic()
    try:
        p = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
        return p.returncode, (time.monotonic() - t0) * 1000.0, p.stdout.strip(), p.stderr.strip()
    except Exception as e:
        return -1, (time.monotonic() - t0) * 1000.0, "", str(e)

def eval_image(cap_path, ref_path="/tmp/assay-ref.png"):
    rc, _, out, _ = run_cmd(["/tmp/assay-sc-bench", "eval-image", cap_path, ref_path], timeout=20)
    if rc == 0 and out:
        try:
            return json.loads(out.splitlines()[-1])
        except Exception:
            pass
    return None

def eval_video(vid_path):
    rc, _, out, _ = run_cmd(["/tmp/assay-sc-bench", "eval-video", vid_path], timeout=30)
    if rc == 0 and out:
        try:
            return json.loads(out.splitlines()[-1])
        except Exception:
            pass
    return None

def find_pids_matching(substr):
    rc, _, out, _ = run_cmd(["ps", "-axo", "pid=,comm="], timeout=5)
    pids = []
    if rc == 0:
        for line in out.splitlines():
            parts = line.strip().split(None, 1)
            if len(parts) == 2 and substr.lower() in parts[1].lower():
                pids.append(int(parts[0]))
    return pids

def kill_matching(substr):
    for sig in (15, 9):
        pids = find_pids_matching(substr)
        if not pids:
            return
        for p in pids:
            try:
                os.kill(p, sig)
            except Exception:
                pass
        time.sleep(0.3)

def emit(prefix, obj):
    print(f"{prefix}:{json.dumps(obj, separators=(',', ':'))}", flush=True)

# Wait for macOS post-boot launchd/Spotlight settle
time.sleep(6)

# ---------------------------------------------------------------------------
# PHASE A: Clean VM Runtime Measurement for apps missing wakeups / clean RAM
# ---------------------------------------------------------------------------
RUNTIME_TARGETS = [
    ("shottr", "/Volumes/My Shared Files/cache/shottr.app", False),
    ("snipaste", "/Volumes/My Shared Files/cache/snipaste.app", False),
    ("xnapper", "/Volumes/My Shared Files/cache/xnapper.app", False),
    ("presentify", "/Volumes/My Shared Files/cache/presentify.app", False),
    ("screenflare", "/Volumes/My Shared Files/hostapps/Screenflare.app", False),
    ("screenflick", "/Volumes/My Shared Files/cache/screenflick.app", False),
    ("licecap", "/Volumes/My Shared Files/cache/licecap.app", False),
    ("snagit", "/Volumes/My Shared Files/cache/snagit.app", True),
    ("screen-studio", "/Volumes/My Shared Files/hostapps/Screen Studio.app", True),
    ("obs", "/Volumes/My Shared Files/hostapps/OBS.app", True),
    ("pixpin", "/Volumes/My Shared Files/cache/pixpin.app", True),
    ("loom", "/Volumes/My Shared Files/cache/loom.app", True),
]

print("=== PHASE A: VM Runtime Probes ===", flush=True)
for app_id, src_path, copy_local in RUNTIME_TARGETS:
    if not os.path.exists(src_path):
        print(f"SKIP runtime {app_id}: missing {src_path}", flush=True)
        continue
    run_path = src_path
    if copy_local:
        run_path = f"/tmp/rt-{app_id}.app"
        shutil.rmtree(run_path, ignore_errors=True)
        rc, _, _, err = run_cmd(["ditto", src_path, run_path], timeout=45)
        if rc != 0:
            print(f"SKIP runtime {app_id}: ditto err {err[:80]}", flush=True)
            continue
    rc, ms, out, err = run_cmd(["python3", "/tmp/assay-probe.py", run_path, "7"], timeout=45)
    if rc == 0 and out:
        try:
            data = json.loads(out.splitlines()[-1])
            emit("RESULT_RUNTIME", {"appId": app_id, "runtime": data})
        except Exception as e:
            print(f"ERR parse {app_id}: {e}", flush=True)
    else:
        print(f"ERR runtime {app_id}: rc={rc} ms={ms:.0f} err={err[:100]}", flush=True)
    if copy_local:
        shutil.rmtree(run_path, ignore_errors=True)
    time.sleep(0.5)

# ---------------------------------------------------------------------------
# PHASE B: Deterministic 3024x1964 Static Screenshot Benchmark
# ---------------------------------------------------------------------------
print("=== PHASE B: Static Screenshot Benchmark ===", flush=True)
# Wrap fixture in a minimal .app bundle so `open` launches it in the Aqua GUI session
fix_app = "/tmp/AssayFixture.app"
os.makedirs(f"{fix_app}/Contents/MacOS", exist_ok=True)
shutil.copy2("/tmp/assay-sc-bench", f"{fix_app}/Contents/MacOS/AssayFixture")
with open(f"{fix_app}/Contents/Info.plist", "w") as f:
    f.write("""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>AssayFixture</string>
<key>CFBundleIdentifier</key><string>com.assay.fixture</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>""")

def start_fixture(mode="static", seconds=120):
    kill_matching("AssayFixture")
    for p in ("/tmp/fix.ready", "/tmp/assay-ref.png"):
        if os.path.exists(p):
            os.remove(p)
    subprocess.Popen(
        ["open", "-n", fix_app, "--args", "fixture", f"--mode={mode}", f"--seconds={seconds}", "--ready-file=/tmp/fix.ready", "--ref-file=/tmp/assay-ref.png"],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )
    for _ in range(40):
        if os.path.exists("/tmp/fix.ready"):
            break
        time.sleep(0.25)
    time.sleep(0.8)
    return os.path.exists("/tmp/fix.ready")

ready = start_fixture("static", 150)
print(f"Static fixture ready={ready}", flush=True)
ref_info = eval_image("/tmp/assay-ref.png", "/tmp/assay-ref.png")
print(f"Ref PNG: {ref_info}", flush=True)

# B1. Apple Screenshot (screencapture -x -t png)
apple_times = []
for _ in range(3):
    rc, ms, _, _ = run_cmd(["/usr/sbin/screencapture", "-x", "-t", "png", "/tmp/cap-apple.png"], timeout=15)
    if rc == 0:
        apple_times.append(ms)
if apple_times and os.path.exists("/tmp/cap-apple.png"):
    ev = eval_image("/tmp/cap-apple.png")
    if ev:
        ev["speedMs"] = round(statistics.median(apple_times), 1)
        emit("RESULT_BENCH", {"appId": "apple-screenshot", "kind": "static", "data": ev})

# B2. Flameshot CLI (flameshot screen -p)
fl_times = []
fl_bin = "/Volumes/My Shared Files/cache/flameshot.app/Contents/MacOS/flameshot"
for _ in range(3):
    if os.path.exists("/tmp/cap-flameshot.png"):
        os.remove("/tmp/cap-flameshot.png")
    rc, ms, _, err = run_cmd([fl_bin, "screen", "-p", "/tmp/cap-flameshot.png"], timeout=15)
    if rc == 0 and os.path.exists("/tmp/cap-flameshot.png"):
        fl_times.append(ms)
if fl_times and os.path.exists("/tmp/cap-flameshot.png"):
    ev = eval_image("/tmp/cap-flameshot.png")
    if ev:
        ev["speedMs"] = round(statistics.median(fl_times), 1)
        emit("RESULT_BENCH", {"appId": "flameshot", "kind": "static", "data": ev})
kill_matching("flameshot")

# B3. Snipaste CLI (Snipaste snip --full --output)
sn_app = "/Volumes/My Shared Files/cache/snipaste.app"
sn_bin = f"{sn_app}/Contents/MacOS/Snipaste"
subprocess.Popen(["open", "-g", sn_app], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3.5)
sn_times = []
for _ in range(3):
    if os.path.exists("/tmp/cap-snipaste.png"):
        os.remove("/tmp/cap-snipaste.png")
    rc, ms, out, err = run_cmd([sn_bin, "snip", "--full", "--output", "/tmp/cap-snipaste.png"], timeout=12)
    # Wait up to 2s for async write
    for _w in range(20):
        if os.path.exists("/tmp/cap-snipaste.png") and os.path.getsize("/tmp/cap-snipaste.png") > 1024:
            break
        time.sleep(0.1)
    if os.path.exists("/tmp/cap-snipaste.png") and os.path.getsize("/tmp/cap-snipaste.png") > 1024:
        sn_times.append(ms)
if sn_times and os.path.exists("/tmp/cap-snipaste.png"):
    ev = eval_image("/tmp/cap-snipaste.png")
    if ev:
        ev["speedMs"] = round(statistics.median(sn_times), 1)
        emit("RESULT_BENCH", {"appId": "snipaste", "kind": "static", "data": ev})
else:
    print(f"Snipaste no file (rc={rc} out={out[:80]} err={err[:80]})", flush=True)
kill_matching("Snipaste")

# B4. Shottr URL scheme (shottr://grab/fullscreen -> pasteboard or ~/Desktop/~/Pictures)
sh_app = "/Volumes/My Shared Files/cache/shottr.app"
# Configure Shottr to auto-copy on fullscreen grab if preference honored, also watch ~/Desktop & ~/Pictures
run_cmd(["defaults", "write", "cc.ffitch.shottr", "afterGrabAction", "copy"], timeout=5)
subprocess.Popen(["open", "-g", sh_app], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3.0)
before_files = set(glob.glob(os.path.expanduser("~/Desktop/*")) + glob.glob(os.path.expanduser("~/Pictures/**/*"), recursive=True))
pb = subprocess.Popen(["/tmp/assay-sc-bench", "pasteboard-watch", "--timeout-ms=5000", "--out=/tmp/cap-shottr"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
pb.stdout.readline()
t0 = time.monotonic()
subprocess.run(["open", "shottr://grab/fullscreen"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
pb_out, _ = pb.communicate(timeout=9)
shottr_ms = (time.monotonic() - t0) * 1000.0
shottr_path = None
try:
    pb_j = json.loads(pb_out.strip().splitlines()[-1])
    if pb_j.get("path") and os.path.exists(pb_j["path"]):
        shottr_path = pb_j["path"]
        shottr_ms = pb_j.get("captureMs") or shottr_ms
except Exception:
    pass
if not shottr_path:
    after_files = set(glob.glob(os.path.expanduser("~/Desktop/*")) + glob.glob(os.path.expanduser("~/Pictures/**/*"), recursive=True))
    new_imgs = [f for f in sorted(after_files - before_files) if f.lower().endswith((".png", ".webp", ".jpg"))]
    if new_imgs:
        shottr_path = new_imgs[-1]
if shottr_path:
    ev = eval_image(shottr_path)
    if ev:
        ev["speedMs"] = round(shottr_ms, 1)
        emit("RESULT_BENCH", {"appId": "shottr", "kind": "static", "data": ev})
else:
    print(f"Shottr no capture (pb={pb_out.strip()[:120]})", flush=True)
kill_matching("Shottr")

# B5. CleanShot X URL scheme (cleanshot://capture-fullscreen)
cs_app = "/Volumes/My Shared Files/cache/cleanshot-x.app"
subprocess.Popen(["open", "-g", cs_app], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3.5)
before_cs = set(glob.glob(os.path.expanduser("~/Desktop/*")))
pb = subprocess.Popen(["/tmp/assay-sc-bench", "pasteboard-watch", "--timeout-ms=5000", "--out=/tmp/cap-cleanshot"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
pb.stdout.readline()
subprocess.run(["open", "cleanshot://capture-fullscreen"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
pb_out, _ = pb.communicate(timeout=9)
cs_path = None
try:
    pb_j = json.loads(pb_out.strip().splitlines()[-1])
    if pb_j.get("path") and os.path.exists(pb_j["path"]):
        cs_path = pb_j["path"]
except Exception:
    pass
if not cs_path:
    new_cs = [f for f in sorted(set(glob.glob(os.path.expanduser("~/Desktop/*"))) - before_cs) if f.lower().endswith((".png", ".jpg"))]
    if new_cs:
        cs_path = new_cs[-1]
if cs_path:
    ev = eval_image(cs_path)
    if ev:
        emit("RESULT_BENCH", {"appId": "cleanshot-x", "kind": "static", "data": ev})
else:
    print(f"CleanShot X no capture (likely license prompt; pb={pb_out.strip()[:120]})", flush=True)
kill_matching("CleanShot")

# B6. Flick --bench-capture (real ScreenCaptureKit + overlay hot path latency)
flk_bin = "/Volumes/My Shared Files/cache/flick.app/Contents/MacOS/Flick"
if os.path.exists(flk_bin):
    rc, ms, out, err = run_cmd([flk_bin, "--bench-capture"], timeout=25)
    print(f"Flick bench-capture rc={rc} out={out[-240:]} err={err[-120:]}", flush=True)

# ---------------------------------------------------------------------------
# PHASE C: Deterministic 10-Second 60fps UI Screen Recording Benchmark
# ---------------------------------------------------------------------------
print("=== PHASE C: 10s Screen Recording Benchmark ===", flush=True)
ready2 = start_fixture("animate", 160)
print(f"Animate fixture ready={ready2}", flush=True)

# C1. Apple Screenshot 10s recording (`screencapture -v -V 10`)
if os.path.exists("/tmp/rec-apple.mov"):
    os.remove("/tmp/rec-apple.mov")
t0 = time.monotonic()
p = subprocess.Popen(["/usr/sbin/screencapture", "-v", "-V", "10", "/tmp/rec-apple.mov"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
time.sleep(1.5)
ru1 = get_rusage(p.pid)
t_c1 = time.monotonic()
time.sleep(6.5)
ru2 = get_rusage(p.pid)
t_c2 = time.monotonic()
p.wait(timeout=15)
rec_cpu = None
if ru1 and ru2:
    rec_cpu = round(max(0.0, ru2["cpu_sec"] - ru1["cpu_sec"]) / max(0.5, t_c2 - t_c1) * 100.0, 1)
if os.path.exists("/tmp/rec-apple.mov"):
    ev = eval_video("/tmp/rec-apple.mov")
    if ev:
        ev["recCpuPct"] = rec_cpu
        emit("RESULT_BENCH", {"appId": "apple-screenshot", "kind": "video", "data": ev})

# C2. Cap CLI 10s recording (`cap-cli record` -> `cap-cli export --format mp4` & `gif`)
cap_cli = "/Volumes/My Shared Files/cache/cap.app/Contents/MacOS/cap-cli"
rc, _, sc_out, sc_err = run_cmd([cap_cli, "record", "screens", "--json"], timeout=15)
print(f"cap screens rc={rc} out={sc_out[:220]} err={sc_err[:120]}", flush=True)
screen_id = None
if rc == 0 and sc_out:
    try:
        sc_j = json.loads(sc_out)
        items = sc_j if isinstance(sc_j, list) else (sc_j.get("screens") or sc_j.get("data") or [])
        if items:
            screen_id = str(items[0].get("id") or items[0].get("screen_id") or "")
    except Exception:
        pass
if screen_id:
    shutil.rmtree("/tmp/bench-cap.cap", ignore_errors=True)
    p = subprocess.Popen(
        [cap_cli, "record", "--screen", screen_id, "--mode", "studio", "--fps", "60", "--duration", "10", "--path", "/tmp/bench-cap.cap"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True
    )
    time.sleep(2.0)
    ru1 = get_rusage(p.pid)
    t_c1 = time.monotonic()
    time.sleep(6.0)
    ru2 = get_rusage(p.pid)
    t_c2 = time.monotonic()
    cap_out, cap_err = p.communicate(timeout=25)
    cap_cpu = round(max(0.0, ru2["cpu_sec"] - ru1["cpu_sec"]) / max(0.5, t_c2 - t_c1) * 100.0, 1) if (ru1 and ru2) else None
    print(f"cap record rc={p.returncode} cpu={cap_cpu} err={cap_err[-160:]}", flush=True)
    if os.path.isdir("/tmp/bench-cap.cap"):
        rc_mp4, ms_mp4, _, err_mp4 = run_cmd([cap_cli, "export", "/tmp/bench-cap.cap", "--format", "mp4", "-o", "/tmp/rec-cap.mp4"], timeout=60)
        if rc_mp4 == 0 and os.path.exists("/tmp/rec-cap.mp4"):
            ev = eval_video("/tmp/rec-cap.mp4")
            if ev:
                ev["recCpuPct"] = cap_cpu
                ev["exportMs"] = round(ms_mp4, 1)
                emit("RESULT_BENCH", {"appId": "cap", "kind": "video", "data": ev})
        else:
            print(f"cap export mp4 err: {err_mp4[-160:]}", flush=True)
        rc_gif, ms_gif, _, err_gif = run_cmd([cap_cli, "export", "/tmp/bench-cap.cap", "--format", "gif", "-o", "/tmp/rec-cap.gif"], timeout=60)
        if rc_gif == 0 and os.path.exists("/tmp/rec-cap.gif"):
            evg = eval_video("/tmp/rec-cap.gif")
            if evg:
                evg["exportMs"] = round(ms_gif, 1)
                emit("RESULT_BENCH", {"appId": "cap", "kind": "gif", "data": evg})

# C3. OBS Studio 10s headless recording (macOS ScreenCaptureKit + default MP4)
obs_src = "/Volumes/My Shared Files/hostapps/OBS.app"
if os.path.exists(obs_src):
    obs_local = "/tmp/bench-obs.app"
    shutil.rmtree(obs_local, ignore_errors=True)
    rc_d, _, _, _ = run_cmd(["ditto", obs_src, obs_local], timeout=45)
    if rc_d == 0:
        obs_cfg = os.path.expanduser("~/Library/Application Support/obs-studio")
        prof_dir = f"{obs_cfg}/basic/profiles/AssayBench"
        scn_dir = f"{obs_cfg}/basic/scenes"
        os.makedirs(prof_dir, exist_ok=True)
        os.makedirs(scn_dir, exist_ok=True)
        os.makedirs("/tmp/obs-rec", exist_ok=True)
        for old in glob.glob("/tmp/obs-rec/*"):
            os.remove(old)
        with open(f"{obs_cfg}/global.ini", "w") as f:
            f.write("[General]\nFirstRun=true\nEnableAutoUpdates=false\nConfirmOnExit=false\n[BasicWindow]\nProfile=AssayBench\nProfileDir=AssayBench\nSceneCollection=AssayBench\nSceneCollectionFile=AssayBench\n")
        with open(f"{prof_dir}/basic.ini", "w") as f:
            f.write("[General]\nName=AssayBench\n[Video]\nBaseCX=1920\nBaseCY=1080\nOutputCX=1920\nOutputCY=1080\nFPSCommon=60\n[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=/tmp/obs-rec\nRecFormat2=mp4\nRecQuality=Small\nRecEncoder=x264\n")
        with open(f"{scn_dir}/AssayBench.json", "w") as f:
            json.dump({
                "current_scene": "Scene",
                "current_program_scene": "Scene",
                "scene_order": [{"name": "Scene"}],
                "name": "AssayBench",
                "sources": [
                    {
                        "id": "scene", "name": "Scene", "settings": {
                            "items": [{"name": "Display", "id": 1, "visible": True, "pos": {"x": 0.0, "y": 0.0}, "scale": {"x": 1.0, "y": 1.0}}]
                        }
                    },
                    {
                        "id": "screen_capture", "name": "Display",
                        "settings": {"type": 0, "show_cursor": True}
                    }
                ]
            }, f)
        obs_bin = f"{obs_local}/Contents/MacOS/OBS"
        p = subprocess.Popen(
            [obs_bin, "--startrecording", "--collection", "AssayBench", "--profile", "AssayBench", "--disable-updater", "--disable-missing-files-check", "--minimize-to-tray"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        time.sleep(4.0)
        ru1 = get_rusage(p.pid)
        t_c1 = time.monotonic()
        time.sleep(8.0)
        ru2 = get_rusage(p.pid)
        t_c2 = time.monotonic()
        obs_cpu = round(max(0.0, ru2["cpu_sec"] - ru1["cpu_sec"]) / max(0.5, t_c2 - t_c1) * 100.0, 1) if (ru1 and ru2) else None
        p.send_signal(signal.SIGINT)
        try:
            p.wait(timeout=12)
        except Exception:
            p.terminate()
            time.sleep(1)
        mp4s = sorted(glob.glob("/tmp/obs-rec/*.mp4") + glob.glob("/tmp/obs-rec/*.mkv"))
        if mp4s:
            ev = eval_video(mp4s[-1])
            if ev:
                ev["recCpuPct"] = obs_cpu
                emit("RESULT_BENCH", {"appId": "obs", "kind": "video", "data": ev})
        else:
            print("OBS no output video file", flush=True)
        shutil.rmtree(obs_local, ignore_errors=True)

kill_matching("AssayFixture")
print("=== ALL PHASES COMPLETE ===", flush=True)
