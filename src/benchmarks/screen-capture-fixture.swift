import AppKit
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// Deterministic mixed-content UI benchmark scene + pixel/video evaluator for Assay screen-capture benchmarks.
// Compiles standalone on macOS 14+ with: swiftc -O screen-capture-fixture.swift -o /tmp/assay-sc-bench

let OCR_GROUND_TRUTH = "Assay Ground-Truth Benchmark 2026 | PNG/WebP/MP4/GIF Compression & Offline OCR 99.4% | 截图录屏实测基准"

func drawBenchmarkScene(in ctx: CGContext, width: Int, height: Int, frameIndex: Int) {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let halfW = w * 0.5
    let halfH = h * 0.5

    // Quadrant 1 (top-left in flipped view / bottom-left in CG): Dark code editor with high-frequency monospace text
    ctx.setFillColor(CGColor(srgbRed: 0.095, green: 0.10, blue: 0.115, alpha: 1))
    ctx.fill(CGRect(x: 0, y: halfH, width: halfW, height: halfH))

    let codeLines = [
        "import ScreenCaptureKit // Assay 60fps deterministic benchmark",
        "func encodeFrame(_ surface: IOSurface, pts: CMTime) -> Data {",
        "  let rdo = RateDistortionPlanner(targetSSIM: 0.992, maxKB: 512)",
        "  let quant = ImageQuant.optimize(surface, colors: 256, dither: 0.5)",
        "  guard let out = try? VideoToolbox.compressH264(quant, fps: 60) else {",
        "    return Data()",
        "  }",
        "  return out.withCRC32(checksum: 0xDEADBEEF ^ UInt32(pts.value))",
        "}",
        "// Metrics: hotkey-ms, png-kb, compression-ratio-x, ssim, 10s-mp4-kb",
    ]
    let scrollOffset = CGFloat((frameIndex * 3) % 40)
    let monoFont = NSFont.monospacedSystemFont(ofSize: max(12, h * 0.015), weight: .regular)
    let codeColors: [NSColor] = [
        NSColor(srgbRed: 0.55, green: 0.78, blue: 0.98, alpha: 1),
        NSColor(srgbRed: 0.92, green: 0.93, blue: 0.95, alpha: 1),
        NSColor(srgbRed: 0.62, green: 0.87, blue: 0.66, alpha: 1),
        NSColor(srgbRed: 0.95, green: 0.76, blue: 0.45, alpha: 1),
    ]

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    for row in 0..<18 {
        let line = String(format: "%02d  %@", row + 1, codeLines[(row + frameIndex / 6) % codeLines.count])
        let y = h - 38 - CGFloat(row) * (h * 0.024) + scrollOffset * 0.4
        if y < halfH + 12 || y > h - 18 { continue }
        let attrs: [NSAttributedString.Key: Any] = [
            .font: monoFont,
            .foregroundColor: codeColors[row % codeColors.count],
        ]
        (line as NSString).draw(at: NSPoint(x: 24, y: y), withAttributes: attrs)
    }

    // Quadrant 2 (top-right): Light dense macOS table UI with 1px hairlines & badges
    ctx.setFillColor(CGColor(srgbRed: 0.975, green: 0.978, blue: 0.985, alpha: 1))
    ctx.fill(CGRect(x: halfW, y: halfH, width: halfW, height: halfH))
    ctx.setStrokeColor(CGColor(srgbRed: 0.84, green: 0.86, blue: 0.89, alpha: 1))
    ctx.setLineWidth(1.0)
    let uiFont = NSFont.systemFont(ofSize: max(12, h * 0.014), weight: .medium)
    let uiMono = NSFont.monospacedDigitSystemFont(ofSize: max(12, h * 0.014), weight: .regular)
    let rowsData = [
        ("Apple Screenshot", "0.43 MB", "Native", "0 SDKs"),
        ("Flick", "3.86 MB", "Native", "0 SDKs"),
        ("Shottr", "6.93 MB", "Native", "0 SDKs"),
        ("CleanShot X", "66.6 MB", "Native", "0 SDKs"),
        ("Snipaste", "92.6 MB", "Qt/C++", "0 SDKs"),
        ("OBS Studio", "481 MB", "Native", "0 SDKs"),
        ("Cap", "230 MB", "Tauri", "0 SDKs"),
        ("Screen Studio", "398 MB", "Electron", "1 SDK"),
    ]
    for i in 0..<12 {
        let item = rowsData[i % rowsData.count]
        let ry = h - 48 - CGFloat(i) * (h * 0.036)
        if ry < halfH + 14 { break }
        if i % 2 == 1 {
            ctx.setFillColor(CGColor(srgbRed: 0.945, green: 0.952, blue: 0.965, alpha: 1))
            ctx.fill(CGRect(x: halfW + 16, y: ry - 4, width: halfW - 32, height: h * 0.032))
        }
        ctx.move(to: CGPoint(x: halfW + 16, y: ry - 4))
        ctx.addLine(to: CGPoint(x: w - 16, y: ry - 4))
        ctx.strokePath()
        (item.0 as NSString).draw(at: NSPoint(x: halfW + 24, y: ry + 2), withAttributes: [
            .font: uiFont, .foregroundColor: NSColor(srgbRed: 0.11, green: 0.13, blue: 0.17, alpha: 1),
        ])
        (item.1 as NSString).draw(at: NSPoint(x: halfW + halfW * 0.45, y: ry + 2), withAttributes: [
            .font: uiMono, .foregroundColor: NSColor(srgbRed: 0.28, green: 0.32, blue: 0.40, alpha: 1),
        ])
        // Animated pill bar
        let barW = (halfW * 0.18) * (0.35 + 0.65 * abs(sin(Double(frameIndex) * 0.08 + Double(i) * 0.7)))
        ctx.setFillColor(CGColor(srgbRed: 0.16, green: 0.56, blue: 0.88, alpha: 0.85))
        ctx.fill(CGRect(x: halfW + halfW * 0.68, y: ry + 4, width: barW, height: 10))
    }

    // Quadrant 3 (bottom-left): Continuous truecolor photographic gradient + deterministic geometric detail
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    let phase = CGFloat(frameIndex % 120) / 120.0
    let gradColors = [
        CGColor(srgbRed: 0.12 + 0.25 * phase, green: 0.24, blue: 0.58, alpha: 1),
        CGColor(srgbRed: 0.86, green: 0.36, blue: 0.28, alpha: 1),
        CGColor(srgbRed: 0.94, green: 0.78, blue: 0.32, alpha: 1),
        CGColor(srgbRed: 0.14, green: 0.62, blue: 0.52, alpha: 1),
    ] as CFArray
    if let grad = CGGradient(colorsSpace: cs, colors: gradColors, locations: [0.0, 0.35, 0.68, 1.0]) {
        ctx.saveGState()
        ctx.clip(to: CGRect(x: 0, y: 0, width: halfW, height: halfH))
        ctx.drawLinearGradient(
            grad,
            start: CGPoint(x: 0, y: 0),
            end: CGPoint(x: halfW, y: halfH),
            options: []
        )
        // Deterministic overlapping translucent rings + fine hatch lines (challenges PNG & H.264/GIF)
        for k in 0..<24 {
            let t = Double(k) * 0.42 + Double(frameIndex) * 0.06
            let cx = halfW * (0.15 + 0.7 * (0.5 + 0.45 * sin(t)))
            let cy = halfH * (0.15 + 0.7 * (0.5 + 0.45 * cos(t * 1.3)))
            let r = min(halfW, halfH) * CGFloat(0.06 + 0.025 * Double(k % 5))
            ctx.setFillColor(CGColor(
                srgbRed: CGFloat((k * 37) % 255) / 255.0,
                green: CGFloat((k * 89 + 40) % 255) / 255.0,
                blue: CGFloat((k * 131 + 80) % 255) / 255.0,
                alpha: 0.28
            ))
            ctx.fillEllipse(in: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
        }
        ctx.restoreGState()
    }

    // Quadrant 4 (bottom-right): High-contrast OCR test block + live frame ticker for video FPS verification
    ctx.setFillColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 1))
    ctx.fill(CGRect(x: halfW, y: 0, width: halfW, height: halfH))
    let titleFont = NSFont.systemFont(ofSize: max(18, h * 0.022), weight: .semibold)
    let bodyFont = NSFont.systemFont(ofSize: max(14, h * 0.017), weight: .regular)
    let tickerFont = NSFont.monospacedDigitSystemFont(ofSize: max(22, h * 0.03), weight: .bold)

    (OCR_GROUND_TRUTH as NSString).draw(
        in: CGRect(x: halfW + 28, y: halfH * 0.46, width: halfW - 56, height: halfH * 0.42),
        withAttributes: [.font: titleFont, .foregroundColor: NSColor.black]
    )
    let subText = "macOS 15.7.7 arm64 · ScreenCaptureKit + VideoToolbox · 100% Empirical Ground Truth"
    (subText as NSString).draw(
        in: CGRect(x: halfW + 28, y: halfH * 0.24, width: halfW - 56, height: halfH * 0.18),
        withAttributes: [.font: bodyFont, .foregroundColor: NSColor(srgbRed: 0.2, green: 0.22, blue: 0.26, alpha: 1)]
    )
    let frameStr = String(format: "FRAME %04d  ·  %.2fs", frameIndex, Double(frameIndex) / 60.0)
    (frameStr as NSString).draw(
        at: NSPoint(x: halfW + 28, y: halfH * 0.08),
        withAttributes: [.font: tickerFont, .foregroundColor: NSColor(srgbRed: 0.08, green: 0.35, blue: 0.78, alpha: 1)]
    )
    // Moving cursor puck for motion continuity
    let puckX = halfW + 28 + (halfW - 80) * CGFloat((frameIndex % 180)) / 180.0
    ctx.setFillColor(CGColor(srgbRed: 0.90, green: 0.26, blue: 0.24, alpha: 1))
    ctx.fillEllipse(in: CGRect(x: puckX, y: halfH * 0.04, width: 14, height: 14))

    NSGraphicsContext.restoreGraphicsState()
}

final class BenchView: NSView {
    var frameIndex: Int = 0
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        drawBenchmarkScene(in: ctx, width: Int(bounds.width), height: Int(bounds.height), frameIndex: frameIndex)
    }
}

func saveRefPng(width: Int, height: Int, path: String) -> Bool {
    guard let cs = CGColorSpace(name: CGColorSpace.sRGB),
          let ctx = CGContext(
              data: nil, width: width, height: height,
              bitsPerComponent: 8, bytesPerRow: width * 4,
              space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ) else { return false }
    // Scale 2x so coordinates match logical points at Retina 2x
    ctx.scaleBy(x: 2.0, y: 2.0)
    drawBenchmarkScene(in: ctx, width: width / 2, height: height / 2, frameIndex: 0)
    guard let img = ctx.makeImage(),
          let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { return false }
    CGImageDestinationAddImage(dest, img, nil)
    return CGImageDestinationFinalize(dest)
}

func loadRGBA(_ path: String, targetW: Int? = nil, targetH: Int? = nil) -> (w: Int, h: Int, data: [UInt8])? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    let w = targetW ?? img.width
    let h = targetH ?? img.height
    var buf = [UInt8](repeating: 0, count: w * h * 4)
    guard let cs = CGColorSpace(name: CGColorSpace.sRGB),
          let ctx = CGContext(
              data: &buf, width: w, height: h,
              bitsPerComponent: 8, bytesPerRow: w * 4,
              space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ) else { return nil }
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (w, h, buf)
}

func computeSSIM(a: [UInt8], b: [UInt8], w: Int, h: Int) -> Double {
    // 8x8 non-overlapping block luminance SSIM (fast, exact Wang et al. 2004 constants)
    let c1 = (0.01 * 255.0) * (0.01 * 255.0)
    let c2 = (0.03 * 255.0) * (0.03 * 255.0)
    let bw = w / 8
    let bh = h / 8
    if bw == 0 || bh == 0 { return 0.0 }
    var sumSSIM = 0.0
    var blocks = 0
    for by in 0..<bh {
        for bx in 0..<bw {
            var sumX = 0.0, sumY = 0.0
            var sumX2 = 0.0, sumY2 = 0.0, sumXY = 0.0
            for dy in 0..<8 {
                let rowOff = ((by * 8 + dy) * w + bx * 8) * 4
                for dx in 0..<8 {
                    let i = rowOff + dx * 4
                    let lx = 0.2126 * Double(a[i]) + 0.7152 * Double(a[i + 1]) + 0.0722 * Double(a[i + 2])
                    let ly = 0.2126 * Double(b[i]) + 0.7152 * Double(b[i + 1]) + 0.0722 * Double(b[i + 2])
                    sumX += lx; sumY += ly
                    sumX2 += lx * lx; sumY2 += ly * ly; sumXY += lx * ly
                }
            }
            let n = 64.0
            let muX = sumX / n
            let muY = sumY / n
            let varX = max(0.0, sumX2 / n - muX * muX)
            let varY = max(0.0, sumY2 / n - muY * muY)
            let covXY = sumXY / n - muX * muY
            let num = (2.0 * muX * muY + c1) * (2.0 * covXY + c2)
            let den = (muX * muX + muY * muY + c1) * (varX + varY + c2)
            sumSSIM += num / den
            blocks += 1
        }
    }
    return blocks > 0 ? sumSSIM / Double(blocks) : 0.0
}

func emitJSON(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
}

func cmdEvalImage(_ args: [String]) {
    guard args.count >= 2 else {
        emitJSON(["error": "usage: eval-image <captured> <ref>"])
        exit(1)
    }
    let capPath = args[0], refPath = args[1]
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: capPath),
          let fileBytes = attrs[.size] as? Int, fileBytes > 0,
          let cap = loadRGBA(capPath) else {
        emitJSON(["error": "cannot read captured image"])
        exit(1)
    }
    let rawBytes = cap.w * cap.h * 4
    let ratioX = Double(rawBytes) / Double(fileBytes)
    var ssimVal: Double? = nil
    if FileManager.default.fileExists(atPath: refPath),
       let ref = loadRGBA(refPath, targetW: cap.w, targetH: cap.h) {
        ssimVal = (computeSSIM(a: cap.data, b: ref.data, w: cap.w, h: cap.h) * 10000).rounded() / 10000
    }
    var out: [String: Any] = [
        "width": cap.w,
        "height": cap.h,
        "fileBytes": fileBytes,
        "kb": (Double(fileBytes) / 1024.0 * 10).rounded() / 10,
        "rawBytes": rawBytes,
        "ratioX": (ratioX * 10).rounded() / 10,
    ]
    if let s = ssimVal { out["ssim"] = s }
    emitJSON(out)
}

func cmdEvalVideo(_ args: [String]) {
    guard let path = args.first else {
        emitJSON(["error": "usage: eval-video <path>"])
        exit(1)
    }
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
          let fileBytes = attrs[.size] as? Int, fileBytes > 0 else {
        emitJSON(["error": "missing or empty video"])
        exit(1)
    }
    let low = path.lowercased()
    if low.hasSuffix(".gif") {
        guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else {
            emitJSON(["error": "invalid gif"])
            exit(1)
        }
        let count = CGImageSourceGetCount(src)
        var dur = 0.0
        var w = 0, h = 0
        for i in 0..<count {
            if let props = CGImageSourceCopyPropertiesAtIndex(src, i, nil) as? [CFString: Any] {
                if i == 0 {
                    w = (props[kCGImagePropertyPixelWidth] as? Int) ?? 0
                    h = (props[kCGImagePropertyPixelHeight] as? Int) ?? 0
                }
                if let gif = props[kCGImagePropertyGIFDictionary] as? [CFString: Any] {
                    let d = (gif[kCGImagePropertyGIFUnclampedDelayTime] as? Double)
                        ?? (gif[kCGImagePropertyGIFDelayTime] as? Double) ?? 0.1
                    dur += max(0.01, d)
                } else {
                    dur += 0.1
                }
            }
        }
        let fps = dur > 0 ? Double(count) / dur : 0
        let kbPer10s = dur > 0 ? (Double(fileBytes) / 1024.0) * (10.0 / dur) : Double(fileBytes) / 1024.0
        emitJSON([
            "format": "gif",
            "width": w,
            "height": h,
            "fileBytes": fileBytes,
            "kb": (Double(fileBytes) / 1024.0 * 10).rounded() / 10,
            "kbPer10s": (kbPer10s * 10).rounded() / 10,
            "durationSec": (dur * 100).rounded() / 100,
            "frameCount": count,
            "effectiveFps": (fps * 10).rounded() / 10,
            "bitrateKbps": dur > 0 ? (Double(fileBytes) * 8.0 / dur / 1000.0).rounded() : 0,
        ])
        return
    }

    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let dur = CMTimeGetSeconds(asset.duration)
    let tracks = asset.tracks(withMediaType: .video)
    guard let vtrack = tracks.first, dur > 0.1 else {
        emitJSON(["error": "no video track or zero duration"])
        exit(1)
    }
    let size = vtrack.naturalSize
    // Count real decoded frames using AVAssetReader for true achieved FPS
    var frameCount = 0
    if let reader = try? AVAssetReader(asset: asset) {
        let out = AVAssetReaderTrackOutput(track: vtrack, outputSettings: nil)
        if reader.canAdd(out) {
            reader.add(out)
            reader.startReading()
            while out.copyNextSampleBuffer() != nil {
                frameCount += 1
            }
        }
    }
    let effFps = frameCount > 0 ? Double(frameCount) / dur : Double(vtrack.nominalFrameRate)
    let kbPer10s = (Double(fileBytes) / 1024.0) * (10.0 / dur)
    // Verify the middle frame actually captured visual content (rejects black-screen TCC failures)
    var midLumaMean = -1.0
    var midLumaStd = -1.0
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 320, height: 240)
    if let cg = try? gen.copyCGImage(at: CMTime(seconds: dur * 0.5, preferredTimescale: 600), actualTime: nil) {
        let rw = cg.width, rh = cg.height
        if rw > 0 && rh > 0 {
            var rgba = [UInt8](repeating: 0, count: rw * rh * 4)
            let cs = CGColorSpaceCreateDeviceRGB()
            if let ctx = CGContext(data: &rgba, width: rw, height: rh, bitsPerComponent: 8, bytesPerRow: rw * 4, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
                ctx.draw(cg, in: CGRect(x: 0, y: 0, width: rw, height: rh))
                let n = rw * rh
                var sum = 0.0
                var sumSq = 0.0
                for i in stride(from: 0, to: rgba.count, by: 4) {
                    let y: Double = 0.299 * Double(rgba[i]) + 0.587 * Double(rgba[i + 1]) + 0.114 * Double(rgba[i + 2])
                    sum += y
                    sumSq += y * y
                }
                midLumaMean = sum / Double(n)
                midLumaStd = sqrt(max(0.0, sumSq / Double(n) - midLumaMean * midLumaMean))
            }
        }
    }
    emitJSON([
        "format": URL(fileURLWithPath: path).pathExtension.lowercased(),
        "width": Int(abs(size.width)),
        "height": Int(abs(size.height)),
        "fileBytes": fileBytes,
        "kb": (Double(fileBytes) / 1024.0 * 10).rounded() / 10,
        "kbPer10s": (kbPer10s * 10).rounded() / 10,
        "durationSec": (dur * 100).rounded() / 100,
        "frameCount": frameCount,
        "effectiveFps": (effFps * 10).rounded() / 10,
        "nominalFps": (Double(vtrack.nominalFrameRate) * 10).rounded() / 10,
        "bitrateKbps": (Double(fileBytes) * 8.0 / dur / 1000.0).rounded(),
        "midLumaMean": (midLumaMean * 10).rounded() / 10,
        "midLumaStd": (midLumaStd * 10).rounded() / 10,
    ])
}

func cmdWatchOverlay(_ args: [String]) {
    var targetPid: Int32 = 0
    var timeoutMs = 4000
    for a in args {
        if a.hasPrefix("--pid="), let v = Int32(a.dropFirst(6)) { targetPid = v }
        else if a.hasPrefix("--timeout-ms="), let v = Int(a.dropFirst(13)) { timeoutMs = v }
        else if !a.hasPrefix("-"), targetPid == 0, let v = Int32(a) { targetPid = v }
    }
    func windowIds() -> Set<Int> {
        let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
        var ids = Set<Int>()
        for w in list {
            let pid = (w[kCGWindowOwnerPID as String] as? Int32) ?? -1
            if targetPid == 0 || pid == targetPid {
                let b = w[kCGWindowBounds as String] as? [String: Any]
                let bw = (b?["Width"] as? Double) ?? 0
                let bh = (b?["Height"] as? Double) ?? 0
                // Ignore tiny menubar status items and 1x1 helper windows
                if bw >= 200 && bh >= 200, let num = w[kCGWindowNumber as String] as? Int {
                    ids.insert(num)
                }
            }
        }
        return ids
    }
    let baseline = windowIds()
    // Print READY so caller knows baseline is captured and can fire the trigger immediately
    print("READY")
    fflush(stdout)
    let t0 = DispatchTime.now().uptimeNanoseconds
    let deadline = t0 + UInt64(timeoutMs) * 1_000_000
    while DispatchTime.now().uptimeNanoseconds < deadline {
        let cur = windowIds()
        if !cur.subtracting(baseline).isEmpty {
            let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000.0
            emitJSON(["overlayMs": (ms * 10).rounded() / 10])
            return
        }
        usleep(1000)
    }
    emitJSON(["overlayMs": NSNull(), "timeout": true])
}

func cmdOcrVision(_ args: [String]) {
    guard let path = args.first,
          let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        emitJSON(["error": "usage: ocr-vision <image>"])
        exit(1)
    }
    let t0 = DispatchTime.now().uptimeNanoseconds
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["en-US", "zh-Hans"]
    req.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: img, options: [:])
    try? handler.perform([req])
    let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000.0
    let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    let fullText = lines.joined(separator: " ")
    let keyTokens = ["Assay", "Ground-Truth", "Benchmark", "2026", "Compression", "Offline", "OCR", "99.4%", "截图录屏实测基准"]
    let hits = keyTokens.filter { fullText.contains($0) }.count
    emitJSON([
        "ocrMs": (ms * 10).rounded() / 10,
        "tokenRecallPct": (Double(hits) / Double(keyTokens.count) * 1000).rounded() / 10,
        "lineCount": lines.count,
    ])
}

func cmdFixture(_ args: [String]) {
    var mode = "static"
    var seconds = 15.0
    var readyFile = "/tmp/assay-fixture-ready"
    var refFile = "/tmp/assay-ref.png"
    for a in args {
        if a.hasPrefix("--mode=") { mode = String(a.dropFirst(7)) }
        if a.hasPrefix("--seconds="), let v = Double(a.dropFirst(10)) { seconds = v }
        if a.hasPrefix("--ready-file=") { readyFile = String(a.dropFirst(13)) }
        if a.hasPrefix("--ref-file=") { refFile = String(a.dropFirst(11)) }
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    app.presentationOptions = [.hideDock, .hideMenuBar]
    let screenFrame = NSScreen.main?.frame ?? NSRect(x: 0, y: 0, width: 1512, height: 982)
    let win = NSWindow(
        contentRect: screenFrame,
        styleMask: [.borderless],
        backing: .buffered,
        defer: false
    )
    win.level = .normal
    win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
    win.isOpaque = true
    let view = BenchView(frame: NSRect(origin: .zero, size: screenFrame.size))
    win.contentView = view
    win.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)

    let scale = Int(NSScreen.main?.backingScaleFactor ?? 2.0)
    _ = saveRefPng(width: Int(screenFrame.width) * scale, height: Int(screenFrame.height) * scale, path: refFile)
    try? "READY \(Int(screenFrame.width))x\(Int(screenFrame.height))@\(scale)x\n".write(toFile: readyFile, atomically: true, encoding: .utf8)

    if mode == "animate" {
        Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { _ in
            view.frameIndex += 1
            view.needsDisplay = true
        }
    }
    Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { _ in
        app.terminate(nil)
    }
    app.run()
}

func cmdGenRef(_ args: [String]) {
    let outPath = args.first ?? "/tmp/assay-ref.png"
    let w = args.count >= 2 ? (Int(args[1]) ?? 3024) : 3024
    let h = args.count >= 3 ? (Int(args[2]) ?? 1964) : 1964
    let ok = saveRefPng(width: w, height: h, path: outPath)
    emitJSON(["ok": ok, "path": outPath, "width": w, "height": h])
}

func cmdPasteboardWatch(_ args: [String]) {
    var outPath = "/tmp/assay-pb-out"
    var timeoutMs = 8000
    for a in args {
        if a.hasPrefix("--out=") { outPath = String(a.dropFirst(6)) }
        if a.hasPrefix("--timeout-ms="), let v = Int(a.dropFirst(13)) { timeoutMs = v }
    }
    let pb = NSPasteboard.general
    let baseCount = pb.changeCount
    print("READY")
    fflush(stdout)
    let t0 = DispatchTime.now().uptimeNanoseconds
    let deadline = t0 + UInt64(timeoutMs) * 1_000_000
    while DispatchTime.now().uptimeNanoseconds < deadline {
        if pb.changeCount != baseCount {
            let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000.0
            let types: [(NSPasteboard.PasteboardType, String)] = [
                (NSPasteboard.PasteboardType("org.webmproject.webp"), "webp"),
                (.png, "png"),
                (NSPasteboard.PasteboardType("public.jpeg"), "jpg"),
                (.tiff, "tiff"),
            ]
            for (tp, ext) in types {
                if let data = pb.data(forType: tp), !data.isEmpty {
                    let finalPath = outPath + "." + ext
                    try? data.write(to: URL(fileURLWithPath: finalPath))
                    emitJSON([
                        "captureMs": (ms * 10).rounded() / 10,
                        "format": ext,
                        "bytes": data.count,
                        "path": finalPath,
                    ])
                    return
                }
            }
            if let urls = pb.readObjects(forClasses: [NSURL.self], options: nil) as? [URL],
               let first = urls.first, first.isFileURL,
               let attrs = try? FileManager.default.attributesOfItem(atPath: first.path),
               let sz = attrs[.size] as? Int, sz > 0 {
                emitJSON([
                    "captureMs": (ms * 10).rounded() / 10,
                    "format": first.pathExtension.lowercased(),
                    "bytes": sz,
                    "path": first.path,
                ])
                return
            }
            // App called clearContents() before writing image data (or lazy promise); keep waiting until deadline.
        }
        usleep(2000)
    }
    emitJSON(["captureMs": NSNull(), "timeout": true])
}

func cmdSendKey(_ args: [String]) {
    // usage: send-key <keyCode> [cmd,shift,ctrl,opt]
    guard let codeStr = args.first, let code = UInt16(codeStr) else { exit(1) }
    var flags: CGEventFlags = []
    if args.count >= 2 {
        for tok in args[1].lowercased().split(separator: ",") {
            if tok == "cmd" { flags.insert(.maskCommand) }
            if tok == "shift" { flags.insert(.maskShift) }
            if tok == "ctrl" { flags.insert(.maskControl) }
            if tok == "opt" || tok == "alt" { flags.insert(.maskAlternate) }
        }
    }
    let src = CGEventSource(stateID: .hidSystemState)
    if let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true),
       let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) {
        down.flags = flags
        up.flags = flags
        down.post(tap: .cghidEventTap)
        usleep(40_000)
        up.post(tap: .cghidEventTap)
    }
}

func cmdDragRect(_ args: [String]) {
    // usage: drag-rect x1 y1 x2 y2
    guard args.count >= 4,
          let x1 = Double(args[0]), let y1 = Double(args[1]),
          let x2 = Double(args[2]), let y2 = Double(args[3]) else { exit(1) }
    let src = CGEventSource(stateID: .hidSystemState)
    let p1 = CGPoint(x: x1, y: y1)
    let p2 = CGPoint(x: x2, y: y2)
    CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(50_000)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
    let steps = 16
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let pt = CGPoint(x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t)
        CGEvent(mouseEventSource: src, mouseType: .leftMouseDragged, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(12_000)
    }
    usleep(40_000)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: p2, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func cmdClick(_ args: [String]) {
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { exit(1) }
    let src = CGEventSource(stateID: .hidSystemState)
    let pt = CGPoint(x: x, y: y)
    CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(30_000)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(30_000)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func cmdDblClick(_ args: [String]) {
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { exit(1) }
    let src = CGEventSource(stateID: .hidSystemState)
    let pt = CGPoint(x: x, y: y)
    for clickState in [1, 2] {
        let d = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)
        let u = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)
        d?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        u?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        d?.post(tap: .cghidEventTap); usleep(25_000); u?.post(tap: .cghidEventTap); usleep(35_000)
    }
}

func cmdListWindows(_ args: [String]) {
    let targetPid: Int32 = args.first.flatMap { Int32($0) } ?? 0
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    var out: [[String: Any]] = []
    for w in list {
        let pid = (w[kCGWindowOwnerPID as String] as? Int32) ?? -1
        if targetPid != 0 && pid != targetPid { continue }
        let b = (w[kCGWindowBounds as String] as? [String: Any]) ?? [:]
        out.append([
            "pid": pid,
            "owner": (w[kCGWindowOwnerName as String] as? String) ?? "",
            "name": (w[kCGWindowName as String] as? String) ?? "",
            "layer": (w[kCGWindowLayer as String] as? Int) ?? 0,
            "x": (b["X"] as? Double) ?? 0,
            "y": (b["Y"] as? Double) ?? 0,
            "w": (b["Width"] as? Double) ?? 0,
            "h": (b["Height"] as? Double) ?? 0,
        ])
    }
    if let data = try? JSONSerialization.data(withJSONObject: out, options: []),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
}

let argv = Array(CommandLine.arguments.dropFirst())
guard let cmd = argv.first else {
    print("usage: assay-sc-bench <fixture|gen-ref|eval-image|eval-video|watch-overlay|pasteboard-watch|ocr-vision|send-key|drag-rect|dbl-click> [args]")
    exit(1)
}
let rest = Array(argv.dropFirst())
switch cmd {
case "fixture": cmdFixture(rest)
case "gen-ref": cmdGenRef(rest)
case "eval-image": cmdEvalImage(rest)
case "eval-video": cmdEvalVideo(rest)
case "watch-overlay": cmdWatchOverlay(rest)
case "pasteboard-watch": cmdPasteboardWatch(rest)
case "ocr-vision": cmdOcrVision(rest)
case "send-key": cmdSendKey(rest)
case "drag-rect": cmdDragRect(rest)
case "click": cmdClick(rest)
case "dbl-click": cmdDblClick(rest)
case "list-windows": cmdListWindows(rest)
default:
    print("unknown command: \(cmd)")
    exit(1)
}
