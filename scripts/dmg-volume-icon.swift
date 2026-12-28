// The disk image's volume icon (scripts/mac-sign.mjs, makeDmg): macOS's own drive icon with the Dreamshift icon on it
// as a sticker, so the mounted image on the desktop and in Finder reads as a disk to eject, not as the app itself.
// Made on the Mac that builds the image (the drive icon is Apple's, so it is never committed):
//
//   swiftc -O scripts/dmg-volume-icon.swift -o /tmp/volicon && /tmp/volicon <drive.icns> <sticker.icns> <out.icns>
//
// The sticker's visible square is a third of the icon's width, centred, a little below the middle, with a soft shadow.
// Every size of the .icns is drawn on its own (16 to 1024 px), then iconutil joins them.
import AppKit
import Foundation

let args = CommandLine.arguments
guard args.count == 4 else {
  FileHandle.standardError.write("usage: dmg-volume-icon <drive.icns> <sticker.icns> <out.icns>\n".data(using: .utf8)!)
  exit(2)
}
guard let drive = NSImage(contentsOfFile: args[1]), drive.isValid else { fputs("cannot read \(args[1])\n", stderr); exit(1) }
guard let sticker = NSImage(contentsOfFile: args[2]), sticker.isValid else { fputs("cannot read \(args[2])\n", stderr); exit(1) }

// assets/Dreamshift.icns has Apple's icon grid: the visible square is 824 of 1024 px.
let stickerContent: CGFloat = 824.0 / 1024.0
let stickerWidth: CGFloat = 1.0 / 3.0 // of the icon's width (the visible square)
let stickerCentreY: CGFloat = 0.44 // from the bottom (AppKit's origin): a little below the middle

func render(_ px: Int) -> Data? {
  guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                                   hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
  rep.size = NSSize(width: px, height: px)
  NSGraphicsContext.saveGraphicsState()
  defer { NSGraphicsContext.restoreGraphicsState() }
  guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
  NSGraphicsContext.current = ctx
  ctx.imageInterpolation = .high
  let s = CGFloat(px)
  drive.draw(in: NSRect(x: 0, y: 0, width: s, height: s), from: .zero, operation: .sourceOver, fraction: 1)
  let shadow = NSShadow()
  shadow.shadowBlurRadius = max(1, s * 0.03)
  shadow.shadowOffset = NSSize(width: 0, height: -s * 0.012)
  shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
  shadow.set()
  let d = s * stickerWidth / stickerContent
  sticker.draw(in: NSRect(x: (s - d) / 2, y: s * stickerCentreY - d / 2, width: d, height: d), from: .zero, operation: .sourceOver, fraction: 1)
  ctx.flushGraphics()
  return rep.representation(using: .png, properties: [:])
}

let fm = FileManager.default
let set = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("dmg-volume-\(getpid()).iconset")
try? fm.removeItem(at: set)
try fm.createDirectory(at: set, withIntermediateDirectories: true)
defer { try? fm.removeItem(at: set) }
for base in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let name = scale == 1 ? "icon_\(base)x\(base).png" : "icon_\(base)x\(base)@2x.png"
    guard let png = render(base * scale) else { fputs("cannot draw \(name)\n", stderr); exit(1) }
    try png.write(to: set.appendingPathComponent(name))
  }
}
let p = Process()
p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
p.arguments = ["-c", "icns", set.path, "-o", args[3]]
try p.run()
p.waitUntilExit()
exit(p.terminationStatus)
