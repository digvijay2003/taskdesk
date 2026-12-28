#!/usr/bin/env swift
// Compares matching PNG screenshots in <stack-dir> and <lazy-dir> outside the top status bar (y >= statusBarPx)
// and writes diff-<name>.png into <out-dir> plus a Markdown summary table to stdout.
// Usage: swift scripts/ios-shot-diff.swift <stack-dir> <lazy-dir> <out-dir>

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 4 else {
    fputs("Usage: swift ios-shot-diff.swift <stack-dir> <lazy-dir> <out-dir>\n", stderr)
    exit(2)
}

let stackDir = URL(fileURLWithPath: args[1], isDirectory: true)
let lazyDir = URL(fileURLWithPath: args[2], isDirectory: true)
let outDir = URL(fileURLWithPath: args[3], isDirectory: true)
let fm = FileManager.default
try? fm.createDirectory(at: outDir, withIntermediateDirectories: true)

func loadRGBA(_ url: URL) -> (width: Int, height: Int, bytes: [UInt8])? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    let w = img.width
    let h = img.height
    var bytes = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: &bytes,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (w, h, bytes)
}

func savePNG(_ bytes: [UInt8], width: Int, height: Int, to url: URL) {
    var buf = bytes
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: &buf,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let img = ctx.makeImage(),
       let dst = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { return }
    CGImageDestinationAddImage(dst, img, nil)
    CGImageDestinationFinalize(dst)
}

let stackFiles = (try? fm.contentsOfDirectory(atPath: stackDir.path))?
    .filter { $0.hasSuffix(".png") }
    .sorted() ?? []

print("| screenshot | size | diff pixels | diff % | note |")
print("| --- | --- | --- | --- | --- |")

for name in stackFiles {
    let aURL = stackDir.appendingPathComponent(name)
    let bURL = lazyDir.appendingPathComponent(name)
    guard let a = loadRGBA(aURL), let b = loadRGBA(bURL) else {
        print("| `\(name)` | - | - | - | missing pair |")
        continue
    }
    guard a.width == b.width, a.height == b.height else {
        print("| `\(name)` | \(a.width)x\(a.height) vs \(b.width)x\(b.height) | - | - | size mismatch |")
        continue
    }
    // Skip top ~6% (status bar clock / battery) so time drift never creates noise.
    let topSkip = Int(Double(a.height) * 0.06)
    var diffBytes = [UInt8](repeating: 0, count: a.bytes.count)
    var diffCount = 0
    var total = 0
    let threshold = 6

    for y in 0 ..< a.height {
        for x in 0 ..< a.width {
            let i = (y * a.width + x) * 4
            let br = Int(b.bytes[i])
            let bg = Int(b.bytes[i + 1])
            let bb = Int(b.bytes[i + 2])
            if y < topSkip {
                diffBytes[i] = UInt8(br / 2)
                diffBytes[i + 1] = UInt8(bg / 2)
                diffBytes[i + 2] = UInt8(bb / 2)
                diffBytes[i + 3] = 255
                continue
            }
            total += 1
            let dr = abs(Int(a.bytes[i]) - br)
            let dg = abs(Int(a.bytes[i + 1]) - bg)
            let db = abs(Int(a.bytes[i + 2]) - bb)
            if dr > threshold || dg > threshold || db > threshold {
                diffCount += 1
                diffBytes[i] = 235
                diffBytes[i + 1] = 45
                diffBytes[i + 2] = 45
                diffBytes[i + 3] = 255
            } else {
                diffBytes[i] = UInt8(br / 2)
                diffBytes[i + 1] = UInt8(bg / 2)
                diffBytes[i + 2] = UInt8(bb / 2)
                diffBytes[i + 3] = 255
            }
        }
    }

    let pct = total > 0 ? (Double(diffCount) * 100.0 / Double(total)) : 0
    if diffCount > 0 {
        savePNG(diffBytes, width: a.width, height: a.height, to: outDir.appendingPathComponent("diff-\(name)"))
    }
    let note = pct > 0.5 ? "inspect diff-\(name)" : "ok"
    print(String(format: "| `%@` | %dx%d | %d | %.2f%% | %@ |", name, a.width, a.height, diffCount, pct, note))
}
