#!/usr/bin/env python3
"""
Assay Real-World Archiver UX Torture Suite (runs inside Tart macOS VM).
4 deterministic, verifiable ground-truth UX tests:
  1. gbk-cjk-ok:   Windows non-UTF-8 GBK ZIP -> intact UTF-8 Chinese filenames (zero mojibake)
  2. tarbomb-safe: 15 loose root files auto-wrapped AND single-root folder not double-nested
  3. clean-pack:   Default ZIP compress strips .DS_Store and __MACOSX/ resource-fork junk
  4. split-vol-ok: 3-part multi-volume .7z.001/.002/.003 joined & SHA-256 verified
"""
import hashlib, json, os, shutil, struct, subprocess, time, unicodedata, zipfile, zlib

APPS_DIR = "/Volumes/My Shared Files/archivers"
UX_ROOT = "/tmp/assay-ux"
FIX_DIR = "/tmp/assay-ux/fixtures"
WORK_ROOT = "/tmp/assay-ux/work"
DIAG_DIR = "/tmp/arch-ux-diag"

for d in (UX_ROOT, FIX_DIR, WORK_ROOT, DIAG_DIR):
    if os.path.exists(d): shutil.rmtree(d)
    os.makedirs(d, exist_ok=True)

os.system('killall Filo "QuickTime Player" Safari TextEdit 2>/dev/null || true')
if os.path.exists("/Volumes/My Shared Files/cache/assay-sc-bench"):
    os.system('cp "/Volumes/My Shared Files/cache/assay-sc-bench" /tmp/assay-sc-bench && chmod +x /tmp/assay-sc-bench')

def run_cmd(cmd, timeout=45, cwd=None):
    try:
        p = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, cwd=cwd)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "TIMEOUT"
    except Exception as e:
        return -1, "", str(e)

def snap(name):
    subprocess.run(["/usr/sbin/screencapture", "-x", f"{DIAG_DIR}/{name}.png"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)

def click(x, y):
    subprocess.run(["/tmp/assay-sc-bench", "click", str(int(round(x))), str(int(round(y)))], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def send_key(keycode, mods=""):
    cmd = ["/tmp/assay-sc-bench", "send-key", str(keycode)] + ([mods] if mods else [])
    subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def list_windows(pid=0):
    rc, out, _ = run_cmd(["/tmp/assay-sc-bench", "list-windows", str(pid)], timeout=10)
    try: return json.loads(out) if rc == 0 and out else []
    except Exception: return []

def approve_tcc_prompts(wait_sec=10.0):
    clicked = 0
    deadline = time.monotonic() + wait_sec
    while time.monotonic() < deadline:
        wins = list_windows(0)
        tcc = [w for w in wins if w.get("owner") == "UserNotificationCenter" and 200 <= w.get("w", 0) <= 520 and w.get("h", 0) >= 150]
        if tcc:
            tw = tcc[0]
            click(tw["x"] + tw["w"] * 0.72, tw["y"] + tw["h"] - 32)
            clicked += 1; time.sleep(1.2)
            deadline = min(deadline, time.monotonic() + 2.5)
        else:
            if clicked > 0: break
            time.sleep(0.35)
    return clicked

def write_gbk_zip(out_path, entries):
    """Build a 100% spec-compliant Windows-style ZIP with raw GBK filename bytes and flag_bits=0 (non-UTF-8)."""
    local_parts = []
    cd_parts = []
    offset = 0
    for name_str, data in entries:
        raw_name = name_str.encode("gbk")
        crc = zlib.crc32(data) & 0xffffffff
        comp = zlib.compress(data)[2:-4] # raw deflate
        # Local file header (flag=0 -> non-UTF-8 legacy encoding, method=8 -> Deflate)
        lfh = struct.pack("<IHHHHHIIIHH", 0x04034b50, 20, 0, 8, 0, 0x5421, crc, len(comp), len(data), len(raw_name), 0)
        local_parts.append(lfh + raw_name + comp)
        # Central directory header
        cdh = struct.pack("<IHHHHHHIIIHHHHHII", 0x02014b50, 20, 20, 0, 8, 0, 0x5421, crc, len(comp), len(data), len(raw_name), 0, 0, 0, 0, 0, offset)
        cd_parts.append(cdh + raw_name)
        offset += len(lfh) + len(raw_name) + len(comp)
    cd_blob = b"".join(cd_parts)
    eocd = struct.pack("<IHHHHIIH", 0x06054b50, 0, 0, len(entries), len(entries), len(cd_blob), offset, 0)
    with open(out_path, "wb") as fp:
        fp.write(b"".join(local_parts) + cd_blob + eocd)

def build_fixtures():
    # 1. Windows GBK Chinese ZIP
    gbk_zip = os.path.join(FIX_DIR, "gbk-cjk.zip")
    write_gbk_zip(gbk_zip, [
        ("项目报告_2026/预算表.txt", "2026年度预算明细：通过校验\n".encode("utf-8")),
        ("设计稿/首页规范.md", "# 首页设计规范\nAssay GBK CJK Test\n".encode("utf-8")),
    ])

    # 2a. Tarbomb ZIP (15 loose root files, no top-level directory)
    bomb_zip = os.path.join(FIX_DIR, "tarbomb.zip")
    with zipfile.ZipFile(bomb_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for i in range(15):
            zf.writestr(f"loose_{i:02d}.txt", f"loose root file {i}\n" * 20)

    # 2b. Single-root ZIP (1 top-level folder MyProject/)
    single_zip = os.path.join(FIX_DIR, "singleroot.zip")
    with zipfile.ZipFile(single_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("MyProject/readme.txt", "Single root project readme\n" * 10)
        zf.writestr("MyProject/src/app.ts", "export const ok = true;\n")
        zf.writestr("MyProject/src/util.ts", "export const v = 1;\n")

    # 3. Dirty macOS folder (.DS_Store + ._appledouble + xattr)
    dirty_dir = os.path.join(FIX_DIR, "dirty-mac-folder")
    os.makedirs(os.path.join(dirty_dir, "sub"), exist_ok=True)
    rep_f = os.path.join(dirty_dir, "report.txt")
    with open(rep_f, "wb") as fp: fp.write(b"Clean Windows ZIP test payload\n" * 50)
    run_cmd(["xattr", "-w", "com.apple.TextEncoding", "utf-8;134217984", rep_f])
    run_cmd(["xattr", "-w", "com.assay.custom", "macos-resource-metadata", rep_f])
    with open(os.path.join(dirty_dir, "notes.md"), "wb") as fp: fp.write(b"# Notes\nHello\n")
    with open(os.path.join(dirty_dir, ".DS_Store"), "wb") as fp: fp.write(b"\x00\x00\x00\x01Bud1" + b"\x00" * 512)
    with open(os.path.join(dirty_dir, "sub", ".DS_Store"), "wb") as fp: fp.write(b"\x00\x00\x00\x01Bud1" + b"\x00" * 256)
    with open(os.path.join(dirty_dir, "sub", "data.json"), "wb") as fp: fp.write(b'{"ok":true}\n')

    # 4. 3-part Multi-volume .7z.001 / .002 / .003
    split_src = os.path.join(FIX_DIR, "split-src")
    os.makedirs(split_src, exist_ok=True)
    expected_hashes = {}
    for i in range(3):
        buf = bytearray()
        st = hashlib.sha512(f"split-part-{i}".encode()).digest()
        for k in range(14000): # ~896 KB incompressible per file -> ~2.68 MB total -> 3 volumes @ 950k
            st = hashlib.sha512(st + k.to_bytes(4, "little")).digest()
            buf.extend(st)
        fn = f"chunk_{i}.bin"
        fp = os.path.join(split_src, fn)
        with open(fp, "wb") as f: f.write(buf)
        expected_hashes[fn] = hashlib.sha256(buf).hexdigest()
    split_dir = os.path.join(FIX_DIR, "split-vol")
    os.makedirs(split_dir, exist_ok=True)
    p7 = f"{APPS_DIR}/peazip.app/Contents/MacOS/bin/7z/7z"
    rc, out, err = run_cmd([p7, "a", "-t7z", "-mx=1", "-v950k", os.path.join(split_dir, "multi.7z"), "split-src"], cwd=FIX_DIR)
    vols = sorted(os.listdir(split_dir))
    print(f"Fixtures ready | GBK={os.path.getsize(gbk_zip)}B | Split vols ({rc}): {vols}", flush=True)
    return gbk_zip, bomb_zip, single_zip, dirty_dir, split_dir, expected_hashes

def fresh_work(name):
    d = os.path.join(WORK_ROOT, name)
    if os.path.exists(d): shutil.rmtree(d)
    os.makedirs(d, exist_ok=True)
    return d

def list_extracted_files(root_dir, skip_names):
    """Return list of (relpath_nfc, fullpath) for all non-skipped files under root_dir."""
    res = []
    for dp, dns, fns in os.walk(root_dir):
        for fn in fns:
            fp = os.path.join(dp, fn)
            rel = os.path.relpath(fp, root_dir)
            top = rel.split(os.sep)[0]
            if top in skip_names: continue
            if top == "__MACOSX" or fn == ".DS_Store": continue
            res.append((unicodedata.normalize("NFC", rel), fp))
    return res

def wait_for_any_files(work_dir, skip_names, min_count, timeout=14.0):
    t0 = time.monotonic()
    last_n = 0; stable = 0
    while time.monotonic() - t0 < timeout:
        time.sleep(0.15)
        files = list_extracted_files(work_dir, skip_names)
        if len(files) >= min_count:
            if len(files) == last_n:
                stable += 1
                if stable >= 3: return files
            else:
                last_n = len(files); stable = 0
    return list_extracted_files(work_dir, skip_names)

def eval_gbk(files):
    if len(files) < 2: return None, f"extracted={len(files)}"
    rels = [r for r, _ in files]
    has_1 = any(r.endswith("项目报告_2026/预算表.txt") for r in rels)
    has_2 = any(r.endswith("设计稿/首页规范.md") for r in rels)
    if has_1 and has_2: return 1, f"OK ({rels[:2]})"
    return 0, f"MOJIBAKE ({rels[:2]})"

def eval_tarbomb(bomb_dir, bomb_skip, single_dir, single_skip):
    b_files = list_extracted_files(bomb_dir, bomb_skip)
    s_files = list_extracted_files(single_dir, single_skip)
    if len(b_files) < 15: return None, f"bomb_incomplete={len(b_files)}"
    # Top-level entries created by extracting tarbomb.zip
    b_tops = [e for e in os.listdir(bomb_dir) if e not in bomb_skip and e not in (".DS_Store", "__MACOSX")]
    loose_at_root = [e for e in b_tops if e.startswith("loose_")]
    bomb_wrapped = (len(loose_at_root) == 0 and len(b_tops) == 1 and os.path.isdir(os.path.join(bomb_dir, b_tops[0])))
    if not bomb_wrapped:
        return 0, f"EXPLODED(tops={len(b_tops)}, loose={len(loose_at_root)})"
    if len(s_files) < 3:
        return 0.5, f"bomb_safe_only(single_n={len(s_files)})"
    # Check if MyProject is at top level (no double-nesting)
    single_clean = os.path.isfile(os.path.join(single_dir, "MyProject", "readme.txt"))
    if single_clean:
        return 1, "SMART(wrap_bomb+no_nest)"
    return 0.5, f"WRAP_ALL(single_tops={[e for e in os.listdir(single_dir) if e not in single_skip]})"

def eval_split(files, expected_hashes):
    if len(files) < 3: return 0, f"count={len(files)}"
    matched = 0
    for rel, fp in files:
        bn = os.path.basename(rel)
        if bn in expected_hashes:
            with open(fp, "rb") as f:
                h = hashlib.sha256(f.read()).hexdigest()
            if h == expected_hashes[bn]: matched += 1
    if matched == 3: return 1, "OK(3/3 sha256)"
    return 0, f"FAIL(matched={matched}/3)"

def eval_clean_zip(zip_path):
    if not zip_path or not os.path.exists(zip_path): return None, "no_zip"
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            names = zf.namelist()
    except Exception as e:
        return None, f"bad_zip:{e}"
    has_real = any(n.endswith("report.txt") for n in names)
    if not has_real: return None, f"missing_payload({names[:4]})"
    junk = [n for n in names if n.endswith(".DS_Store") or "/.DS_Store" in n or "__MACOSX/" in n or os.path.basename(n).startswith("._")]
    if not junk: return 1, f"CLEAN({len(names)} entries)"
    return 0, f"JUNK({junk[:4]})"

def emit(app_id, metrics):
    print("RESULT_UX:" + json.dumps({"appId": app_id, "metrics": metrics}, separators=(",", ":")), flush=True)

def main():
    os.system('security unlock-keychain -p admin ~/Library/Keychains/login.keychain-db 2>/dev/null || true')
    gbk_zip, bomb_zip, single_zip, dirty_dir, split_dir, expected_hashes = build_fixtures()

    for src_id, app_name in [
        ("keka", "Keka.app"), ("betterzip", "BetterZip.app"),
        ("dropdmg", "DropDMG.app"), ("pacifist", "Pacifist.app"), ("archiver-app", "Archiver.app"),
    ]:
        os.system(f'rm -rf "/Applications/{app_name}" && ditto "{APPS_DIR}/{src_id}.app" "/Applications/{app_name}"')

    # ============================================================
    # Helper: GUI open extractor (with optional click/return callback)
    # ============================================================
    def run_gui_extract(app_path, owner_sub, kill_names, arc_src, extra_files_dir, tag, click_fn=None, press_return=False, min_files=2):
        w = fresh_work(tag)
        skip = set()
        if extra_files_dir:
            for fn in os.listdir(extra_files_dir):
                shutil.copy2(os.path.join(extra_files_dir, fn), os.path.join(w, fn))
                skip.add(fn)
            target = os.path.join(w, os.path.basename(arc_src))
        else:
            target = os.path.join(w, os.path.basename(arc_src))
            shutil.copy2(arc_src, target)
            skip.add(os.path.basename(arc_src))
        subprocess.Popen(["open", "-a", app_path, target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if click_fn:
            win = None
            for _ in range(50):
                wins = [x for x in list_windows(0) if owner_sub.lower() in x.get("owner", "").lower() and x.get("w", 0) >= 400 and x.get("h", 0) >= 200]
                if wins: win = wins[0]; break
                time.sleep(0.1)
            if win:
                time.sleep(0.8)
                click_fn(win)
                if press_return:
                    time.sleep(0.9); send_key(36)
        elif press_return:
            time.sleep(2.5); send_key(36)
        files = wait_for_any_files(w, skip, min_files, timeout=14.0)
        for kn in kill_names: os.system(f'killall "{kn}" 2>/dev/null || true')
        time.sleep(0.3)
        return w, skip, files

    # ============================================================
    # 1. APPLE ARCHIVE UTILITY (macOS built-in!)
    # ============================================================
    m = {}
    au = "/System/Library/CoreServices/Applications/Archive Utility.app"
    w, sk, fs = run_gui_extract(au, "Archive Utility", ["Archive Utility"], gbk_zip, None, "au-gbk", min_files=2)
    v, msg = eval_gbk(fs); print(f"apple-archive-utility gbk: {v} {msg}", flush=True)
    if v is not None: m["gbk-cjk-ok"] = v
    shutil.rmtree(w, ignore_errors=True)

    wb, skb, _ = run_gui_extract(au, "Archive Utility", ["Archive Utility"], bomb_zip, None, "au-bomb", min_files=15)
    ws, sks, _ = run_gui_extract(au, "Archive Utility", ["Archive Utility"], single_zip, None, "au-single", min_files=3)
    v, msg = eval_tarbomb(wb, skb, ws, sks); print(f"apple-archive-utility tarbomb: {v} {msg}", flush=True)
    if v is not None: m["tarbomb-safe"] = v
    shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)

    # Finder / Archive Utility ZIP compress uses ditto -c -k --sequesterRsrc --keepParent
    wc = fresh_work("au-clean"); src_c = os.path.join(wc, "dirty-mac-folder"); shutil.copytree(dirty_dir, src_c)
    out_z = os.path.join(wc, "dirty-mac-folder.zip")
    run_cmd(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", src_c, out_z])
    v, msg = eval_clean_zip(out_z); print(f"apple-archive-utility clean-pack: {v} {msg}", flush=True)
    if v is not None: m["clean-pack"] = v
    shutil.rmtree(wc, ignore_errors=True)
    if m: emit("apple-archive-utility", m)

    # ============================================================
    # 2. THE UNARCHIVER (dismiss Privacy Policy once!)
    # ============================================================
    run_cmd(["defaults", "write", "cx.c3.theunarchiver", "extractionDestination", "-int", "1"])
    run_cmd(["defaults", "delete", "cx.c3.theunarchiver", "createFolder"]) # keep true factory default (Smart folder)
    run_cmd(["defaults", "write", "cx.c3.theunarchiver", "openExtractedFolder", "-bool", "false"])
    subprocess.Popen(["open", "-a", f"{APPS_DIR}/the-unarchiver.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.5)
    tu_wins = [w for w in list_windows(0) if "Unarchiver" in w.get("owner", "") and 300 <= w["w"] <= 550]
    if tu_wins:
        tw = tu_wins[0]; click(tw["x"] + tw["w"] * 0.64, tw["y"] + tw["h"] - 34); time.sleep(1.0)
    os.system('killall "The Unarchiver" 2>/dev/null || true'); time.sleep(0.4)

    m = {}; tu_app = f"{APPS_DIR}/the-unarchiver.app"
    w, sk, fs = run_gui_extract(tu_app, "The Unarchiver", ["The Unarchiver"], gbk_zip, None, "tu-gbk", min_files=2)
    v, msg = eval_gbk(fs); print(f"the-unarchiver gbk: {v} {msg}", flush=True)
    if v is not None: m["gbk-cjk-ok"] = v
    shutil.rmtree(w, ignore_errors=True)

    wb, skb, _ = run_gui_extract(tu_app, "The Unarchiver", ["The Unarchiver"], bomb_zip, None, "tu-bomb", min_files=15)
    ws, sks, _ = run_gui_extract(tu_app, "The Unarchiver", ["The Unarchiver"], single_zip, None, "tu-single", min_files=3)
    v, msg = eval_tarbomb(wb, skb, ws, sks); print(f"the-unarchiver tarbomb: {v} {msg}", flush=True)
    if v is not None: m["tarbomb-safe"] = v
    shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)

    wsp, sksp, fsp = run_gui_extract(tu_app, "The Unarchiver", ["The Unarchiver"], os.path.join(split_dir, "multi.7z.001"), split_dir, "tu-split", min_files=3)
    v, msg = eval_split(fsp, expected_hashes); print(f"the-unarchiver split: {v} {msg}", flush=True)
    m["split-vol-ok"] = v
    shutil.rmtree(wsp, ignore_errors=True)
    if m: emit("the-unarchiver", m)

    # ============================================================
    # 3. KEKA (GUI open + Return on NSOpenPanel)
    # ============================================================
    run_cmd(["defaults", "write", "com.aone.keka", "AutoQuit", "-bool", "true"])
    run_cmd(["defaults", "write", "com.aone.keka", "CompressionDestination", "-int", "0"])
    run_cmd(["defaults", "write", "com.aone.keka", "ExtractionDestination", "-int", "0"])
    run_cmd(["defaults", "write", "com.aone.keka", "DeleteAfterCompression", "-bool", "false"])
    run_cmd(["defaults", "write", "com.aone.keka", "DeleteAfterExtraction", "-bool", "false"])
    run_cmd(["defaults", "write", "com.aone.keka", "OpenExtractedFolder", "-bool", "false"])
    run_cmd(["defaults", "write", "com.aone.keka", "DefaultFormat", "ZIP"])
    run_cmd(["defaults", "write", "com.aone.keka", "SelectedTab", "ZIP"])
    # Warm up Keka once
    subprocess.Popen(["open", "-a", "/Applications/Keka.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.5); os.system("killall Keka 2>/dev/null || true"); time.sleep(0.4)

    m = {}
    w, sk, fs = run_gui_extract("/Applications/Keka.app", "Keka", ["Keka", "keka7zz", "kekaunar"], gbk_zip, None, "keka-gbk", press_return=True, min_files=2)
    v, msg = eval_gbk(fs); print(f"keka gbk: {v} {msg}", flush=True)
    if v is not None: m["gbk-cjk-ok"] = v
    shutil.rmtree(w, ignore_errors=True)

    wb, skb, _ = run_gui_extract("/Applications/Keka.app", "Keka", ["Keka", "keka7zz", "kekaunar"], bomb_zip, None, "keka-bomb", press_return=True, min_files=15)
    ws, sks, _ = run_gui_extract("/Applications/Keka.app", "Keka", ["Keka", "keka7zz", "kekaunar"], single_zip, None, "keka-single", press_return=True, min_files=3)
    v, msg = eval_tarbomb(wb, skb, ws, sks); print(f"keka tarbomb: {v} {msg}", flush=True)
    if v is not None: m["tarbomb-safe"] = v
    shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)

    wsp, sksp, fsp = run_gui_extract("/Applications/Keka.app", "Keka", ["Keka", "keka7zz", "kekaunar"], os.path.join(split_dir, "multi.7z.001"), split_dir, "keka-split", press_return=True, min_files=3)
    v, msg = eval_split(fsp, expected_hashes); print(f"keka split: {v} {msg}", flush=True)
    m["split-vol-ok"] = v
    shutil.rmtree(wsp, ignore_errors=True)

    # Keka clean-pack (default ZIP compress on dirty-mac-folder!)
    wc = fresh_work("keka-clean"); src_c = os.path.join(wc, "dirty-mac-folder"); shutil.copytree(dirty_dir, src_c)
    subprocess.Popen(["open", "-a", "/Applications/Keka.app", src_c], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.8); send_key(36)
    kz_out = None
    for _ in range(40):
        time.sleep(0.25)
        zs = [os.path.join(wc, f) for f in os.listdir(wc) if f.endswith(".zip") and os.path.getsize(os.path.join(wc, f)) > 200]
        if zs: kz_out = zs[0]; time.sleep(0.5); break
    os.system("killall Keka keka7zz 2>/dev/null || true")
    v, msg = eval_clean_zip(kz_out); print(f"keka clean-pack: {v} {msg}", flush=True)
    if v is not None: m["clean-pack"] = v
    shutil.rmtree(wc, ignore_errors=True)
    if m: emit("keka", m)

    # ============================================================
    # 4. BETTERZIP (Launch app -> AppleScript queued archive/unarchive)
    # ============================================================
    subprocess.Popen(["open", "-a", "/Applications/BetterZip.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(3.5)
    for w in list_windows(0):
        if w.get("owner") == "BetterZip" and w.get("w", 0) >= 400:
            click(w["x"] + 16, w["y"] + 16); time.sleep(0.4)
    bz = "/Applications/BetterZip.app/Contents/Resources/betterzip"
    w_warm = fresh_work("bz-warm")
    p_w = subprocess.Popen([bz, "extract", "--destination", w_warm, single_zip], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    approve_tcc_prompts(8.0)
    try: p_w.communicate(timeout=12)
    except Exception: p_w.kill()
    time.sleep(1.5); shutil.rmtree(w_warm, ignore_errors=True)

    m = {}
    w = fresh_work("bz-gbk"); run_cmd([bz, "extract", "--destination", w, gbk_zip])
    fs = wait_for_any_files(w, set(), 2, timeout=12.0)
    v, msg = eval_gbk(fs); print(f"betterzip gbk: {v} {msg}", flush=True)
    if v is not None: m["gbk-cjk-ok"] = v
    shutil.rmtree(w, ignore_errors=True)

    wb = fresh_work("bz-bomb"); run_cmd([bz, "extract", "--destination", wb, bomb_zip])
    wait_for_any_files(wb, set(), 15, timeout=12.0)
    ws = fresh_work("bz-single"); run_cmd([bz, "extract", "--destination", ws, single_zip])
    wait_for_any_files(ws, set(), 3, timeout=12.0)
    v, msg = eval_tarbomb(wb, set(), ws, set()); print(f"betterzip tarbomb: {v} {msg}", flush=True)
    if v is not None: m["tarbomb-safe"] = v
    shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)

    wsp = fresh_work("bz-split"); run_cmd([bz, "extract", "--destination", wsp, os.path.join(split_dir, "multi.7z.001")])
    fsp = wait_for_any_files(wsp, set(), 3, timeout=14.0)
    v, msg = eval_split(fsp, expected_hashes); print(f"betterzip split: {v} {msg}", flush=True)
    m["split-vol-ok"] = v
    shutil.rmtree(wsp, ignore_errors=True)

    wc = fresh_work("bz-clean"); src_c = os.path.join(wc, "dirty-mac-folder"); shutil.copytree(dirty_dir, src_c)
    wd_out = fresh_work("bz-clean-out")
    run_cmd(["osascript", "-e", f'tell application "BetterZip" to queued archive {{POSIX file "{src_c}"}} with options {{format:zip, compression level:normal, destination:POSIX file "{wd_out}"}}'])
    bz_out = None
    for _ in range(40):
        time.sleep(0.25)
        zs = [os.path.join(wd_out, f) for f in os.listdir(wd_out) if f.endswith(".zip") and os.path.getsize(os.path.join(wd_out, f)) > 200]
        if zs: bz_out = zs[0]; time.sleep(0.5); break
    v, msg = eval_clean_zip(bz_out); print(f"betterzip clean-pack: {v} {msg}", flush=True)
    if v is not None: m["clean-pack"] = v
    os.system("killall BetterZip 2>/dev/null || true")
    os.system('osascript -e \'tell application "Finder" to close every window\' 2>/dev/null || true')
    shutil.rmtree(wc, ignore_errors=True); shutil.rmtree(wd_out, ignore_errors=True)
    if m: emit("betterzip", m)

    # ============================================================
    # 5. PEAZIP (bundled 7z 26.06) & ARCHIVER (bundled 7zz 24.08)
    # ============================================================
    for app_id, bin_p in [
        ("peazip", f"{APPS_DIR}/peazip.app/Contents/MacOS/bin/7z/7z"),
        ("archiver-app", "/Applications/Archiver.app/Contents/Resources/binaries/7zz"),
    ]:
        m = {}
        w = fresh_work(f"{app_id}-gbk"); run_cmd([bin_p, "x", "-y", f"-o{w}", gbk_zip])
        fs = list_extracted_files(w, set())
        v, msg = eval_gbk(fs); print(f"{app_id} gbk: {v} {msg}", flush=True)
        if v is not None: m["gbk-cjk-ok"] = v
        shutil.rmtree(w, ignore_errors=True)

        wsp = fresh_work(f"{app_id}-split"); run_cmd([bin_p, "x", "-y", f"-o{wsp}", os.path.join(split_dir, "multi.7z.001")])
        fsp = list_extracted_files(wsp, set())
        v, msg = eval_split(fsp, expected_hashes); print(f"{app_id} split: {v} {msg}", flush=True)
        m["split-vol-ok"] = v
        shutil.rmtree(wsp, ignore_errors=True)

        wc = fresh_work(f"{app_id}-clean"); out_z = os.path.join(wc, "out.zip")
        run_cmd([bin_p, "a", "-tzip", out_z, dirty_dir])
        v, msg = eval_clean_zip(out_z); print(f"{app_id} clean-pack: {v} {msg}", flush=True)
        if v is not None: m["clean-pack"] = v
        shutil.rmtree(wc, ignore_errors=True)
        if m: emit(app_id, m)

    # ============================================================
    # 6. DROPDMG (clean-pack on dirty-mac-folder!)
    # ============================================================
    subprocess.Popen(["open", "-a", "/Applications/DropDMG.app"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(3.0)
    for w in list_windows(0):
        if w.get("owner") == "DropDMG" and "Purchase" in (w.get("name") or ""):
            click(w["x"] + 16, w["y"] + 16); time.sleep(0.4)
    wc = fresh_work("dd-clean"); src_c = os.path.join(wc, "dirty-mac-folder"); shutil.copytree(dirty_dir, src_c)
    p_dd = subprocess.Popen(["osascript", "-e", f'tell application "DropDMG" to create from POSIX file "{src_c}" format zip archive'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    approve_tcc_prompts(10.0)
    try: p_dd.communicate(timeout=25)
    except Exception: p_dd.kill()
    zips = [os.path.join(wc, f) for f in os.listdir(wc) if f.endswith(".zip")]
    v, msg = eval_clean_zip(zips[0] if zips else None); print(f"dropdmg clean-pack: {v} {msg}", flush=True)
    if v is not None: emit("dropdmg", {"clean-pack": v})
    os.system("killall DropDMG 2>/dev/null || true"); shutil.rmtree(wc, ignore_errors=True)

    # ============================================================
    # 7. PACIFIST (CLI extract on GBK + Tarbomb)
    # ============================================================
    pac = "/Applications/Pacifist.app/Contents/Resources/usr/bin/pacifist"
    m = {}
    w = fresh_work("pac-gbk"); run_cmd([pac, "extract", gbk_zip, "-o", w, "--no-progress", "--skip-sla"])
    v, msg = eval_gbk(list_extracted_files(w, set())); print(f"pacifist gbk: {v} {msg}", flush=True)
    if v is not None: m["gbk-cjk-ok"] = v
    shutil.rmtree(w, ignore_errors=True)
    wb = fresh_work("pac-bomb"); run_cmd([pac, "extract", bomb_zip, "-o", wb, "--no-progress", "--skip-sla"])
    ws = fresh_work("pac-single"); run_cmd([pac, "extract", single_zip, "-o", ws, "--no-progress", "--skip-sla"])
    v, msg = eval_tarbomb(wb, set(), ws, set()); print(f"pacifist tarbomb: {v} {msg}", flush=True)
    if v is not None: m["tarbomb-safe"] = v
    shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)
    if m: emit("pacifist", m)

    # ============================================================
    # 8. GUI EXTRACTORS (MacZip, Oka Unarchiver, The Archive Browser, ShichiZip, ShichiZip ZS)
    # ============================================================
    def oka_click(w):
        wins = [x for x in list_windows(0) if "oka" in x.get("owner", "").lower() and x.get("w", 0) >= 400]
        if len(wins) >= 2:
            vip = wins[0]; click(vip["x"] + 16, vip["y"] + 16); time.sleep(0.6); main_w = wins[-1]
        else: main_w = w
        click(main_w["x"] + main_w["w"] * 0.62, main_w["y"] + main_w["h"] - 36)

    def shichi_click(w):
        click(w["x"] + 140, w["y"] + 140); time.sleep(0.25)
        send_key(0, "cmd"); time.sleep(0.25)
        click(w["x"] + 72, w["y"] + 48)

    tab_checked = [False]
    def tab_click(w):
        if not tab_checked[0]:
            click(w["x"] + 30, w["y"] + w["h"] - 22); time.sleep(0.3)
            tab_checked[0] = True
        click(w["x"] + 86, w["y"] + w["h"] - 44)

    gui_specs = [
        ("maczip", "MacZip", ["MacZip"], lambda w: click(w["x"] + 178, w["y"] + 48), True),
        ("oka-unarchiver", "Oka", ["Oka Unarchiver 2 Website"], oka_click, True),
        ("the-archive-browser", "Archive Browser", ["The Archive Browser"], tab_click, False),
        ("shichizip", "ShichiZip", ["ShichiZip"], shichi_click, True),
        ("shichizip-zs", "ShichiZip ZS", ["ShichiZip ZS"], shichi_click, True),
    ]
    for app_id, owner, kills, cfn, pr in gui_specs:
        app_p = f"{APPS_DIR}/{app_id}.app"
        m = {}
        w, sk, fs = run_gui_extract(app_p, owner, kills, gbk_zip, None, f"{app_id}-gbk", click_fn=cfn, press_return=pr, min_files=2)
        v, msg = eval_gbk(fs); print(f"{app_id} gbk: {v} {msg}", flush=True)
        if v is not None: m["gbk-cjk-ok"] = v
        shutil.rmtree(w, ignore_errors=True)

        wb, skb, _ = run_gui_extract(app_p, owner, kills, bomb_zip, None, f"{app_id}-bomb", click_fn=cfn, press_return=pr, min_files=15)
        ws, sks, _ = run_gui_extract(app_p, owner, kills, single_zip, None, f"{app_id}-single", click_fn=cfn, press_return=pr, min_files=3)
        v, msg = eval_tarbomb(wb, skb, ws, sks); print(f"{app_id} tarbomb: {v} {msg}", flush=True)
        if v is not None: m["tarbomb-safe"] = v
        shutil.rmtree(wb, ignore_errors=True); shutil.rmtree(ws, ignore_errors=True)

        wsp, sksp, fsp = run_gui_extract(app_p, owner, kills, os.path.join(split_dir, "multi.7z.001"), split_dir, f"{app_id}-split", click_fn=cfn, press_return=pr, min_files=3)
        v, msg = eval_split(fsp, expected_hashes); print(f"{app_id} split: {v} {msg}", flush=True)
        m["split-vol-ok"] = v
        shutil.rmtree(wsp, ignore_errors=True)
        if m: emit(app_id, m)

    print("=== ARCHIVERS UX TORTURE SUITE DONE ===", flush=True)

if __name__ == "__main__":
    main()
