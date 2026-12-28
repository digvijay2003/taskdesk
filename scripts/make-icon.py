# Draws the app icon: an ink square with the working ring, a paper ring that is about to close, and the green light in its gap.
#   python3 scripts/make-icon.py assets/Taskdesk.icns | .ico | .png    Mac grid (the square with Apple's margin), for the desktop apps
#   python3 scripts/make-icon.py out.png --tile [--size 512]           the rounded square filling the image (website, Android launcher)
#   python3 scripts/make-icon.py out.png --full [--size 1024]          a full square without corners or alpha (iOS, Play Store, Slack: they round it)
#   python3 scripts/make-icon.py out.svg [--tile|--mark]               the same as SVG; --mark only the ring and the light, on ink
# The mark is drawn in a 48 box (as Linedesk's key) and fills 77 % of the square.
import math, os, subprocess, sys
from PIL import Image, ImageDraw

INK, PAPER, LIT = (28, 25, 23), (250, 250, 248), (74, 222, 128)
# The ring: centre 24/24, radius 14, stroke 5. It starts 22 degrees left of 12 o'clock and runs clockwise to about 8 o'clock
# (249.4 degrees); the light sits on the ring 22 degrees left of 10:30, nearer the start than the end, so the gap below stays larger.
R, W, START, SWEEP, DOT_A, DOT_R = 14, 5, -112, 249.4, 203, 4.5
DOT = (24 + R * math.cos(math.radians(DOT_A)), 24 + R * math.sin(math.radians(DOT_A)))


def mark(d, x0, y0, size):
    """The ring and the light in the square at x0/y0 of this size."""
    k = size * 0.77 / 48
    ox, oy = x0 + size * 0.115, y0 + size * 0.115
    P = lambda x, y: (ox + x * k, oy + y * k)
    cx, cy = P(24, 24)
    r, w = R * k, W * k
    d.arc([cx - r - w / 2, cy - r - w / 2, cx + r + w / 2, cy + r + w / 2], START, START + SWEEP, fill=PAPER, width=round(w))
    for a in (START, START + SWEEP):  # round caps
        ex, ey = cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))
        d.ellipse([ex - w / 2, ey - w / 2, ex + w / 2, ey + w / 2], fill=PAPER)
    lx, ly = P(*DOT)
    lr = DOT_R * k
    d.ellipse([lx - lr, ly - lr, lx + lr, ly + lr], fill=LIT)


def draw(kind, size):
    S = size * 4  # drawn 4x and scaled down for smooth edges
    if kind == 'full':
        img = Image.new('RGB', (S, S), INK)
        mark(ImageDraw.Draw(img), 0, 0, S)
    elif kind == 'tile':
        img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=round(S * 0.22), fill=INK + (255,))
        mark(d, 0, 0, S)
    else:  # the Mac grid: an 824 square with 100 around it in 1024
        img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        m, t = S * 100 / 1024, S * 824 / 1024
        d.rounded_rectangle([m, m, m + t, m + t], radius=round(S * 185 / 1024), fill=INK + (255,))
        mark(d, m, m, t)
    return img.resize((size, size), Image.LANCZOS)


def svg(kind):
    arc = 2 * math.pi * R * SWEEP / 360
    ring = (f'<circle cx="24" cy="24" r="{R}" fill="none" stroke="#FAFAF8" stroke-width="{W}" stroke-linecap="round" '
            f'stroke-dasharray="{arc:.2f} {2 * math.pi * R - arc:.2f}" transform="rotate({START} 24 24)"/>'
            f'<circle cx="{DOT[0]:.2f}" cy="{DOT[1]:.2f}" r="{DOT_R}" fill="#4ADE80"/>')
    if kind == 'mark':
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48"><title>Dreamshift</title>{ring}</svg>\n'
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><title>Dreamshift</title>'
            '<rect width="512" height="512" rx="112.64" fill="#1C1917"/>'
            f'<g transform="translate(58.88 58.88) scale(8.2133)">{ring}</g></svg>\n')


out, args = sys.argv[1], sys.argv[2:]
kind = 'full' if '--full' in args else 'tile' if '--tile' in args else 'mark' if '--mark' in args else 'mac'
size = int(args[args.index('--size') + 1]) if '--size' in args else None
if out.endswith('.svg'):
    open(out, 'w').write(svg(kind))
    sys.exit(0)
# Windows and Linux: an .ico (the window and taskbar icon on Windows) or a .png, without macOS' iconutil.
if out.endswith('.ico'):
    draw(kind, 256).save(out, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    sys.exit(0)
if out.endswith('.png'):
    draw(kind, size or (1024 if kind == 'full' else 512)).save(out)
    sys.exit(0)
if sys.platform != 'darwin':  # Pillow writes the .icns itself where there is no iconutil
    draw(kind, 1024).save(out, append_images=[draw(kind, s) for s in (16, 32, 64, 128, 256, 512)])
    sys.exit(0)
iconset = out + '.iconset'
os.makedirs(iconset, exist_ok=True)
for s in [16, 32, 128, 256, 512]:
    draw(kind, s).save(f'{iconset}/icon_{s}x{s}.png')
    draw(kind, s * 2).save(f'{iconset}/icon_{s}x{s}@2x.png')
subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', out], check=True)
