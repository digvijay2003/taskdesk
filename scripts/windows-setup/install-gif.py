#!/usr/bin/env python3
"""Draws assets/windows-install.gif: the window Squirrel's setup shows while it installs Dreamshift on Windows
(electron-winstaller's loadingGif, scripts/build-desktop.mjs). The same pulsing dot as the app's start page
(electron/connect.cjs: .orb, three rings every 0.8 s, 2.4 s each) on the app's background, with the app's font Geist. Colors are the light tokens of design/tokens.json
(bg, ink, ink-muted, line); the dot is ink while it installs, never a brand color (docs/design-system.md, rule 6).
Run it after a change of the look: python3 scripts/windows-setup/install-gif.py (Pillow)."""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FONTS = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'font')
OUT = os.path.join(ROOT, 'assets', 'windows-install.gif')

W, H = 420, 260
S = 4  # drawn 4x, scaled down: smooth edges
BG = (255, 255, 255)  # bg #ffffff
INK = (9, 9, 11)  # ink #09090b
MUTED = (82, 82, 91)  # ink-muted #52525b
LINE = (228, 228, 231)  # line #e4e4e7
ACCENT = INK  # the dot: ink while it works
FPS = 25
LOOP = 2.4  # seconds, as the start page's rings
FRAMES = int(FPS * LOOP)


def ease(t):
    # cubic-bezier(.2,.6,.3,1) of the start page, close enough: fast out, slow in
    return 1 - (1 - t) ** 3


def mix(a, b, k):
    return tuple(round(a[i] + (b[i] - a[i]) * k) for i in range(3))


def frame(i, title_font, sub_font):
    img = Image.new('RGB', (W * S, H * S), BG)
    d = ImageDraw.Draw(img)
    # a hairline frame: the window has no border of its own
    d.rectangle([0, 0, W * S - 1, H * S - 1], outline=LINE, width=S)
    cx, cy = W * S // 2, 96 * S
    dot = 12 * S  # radius of the dot (the start page: 24 px wide)
    big = 42 * S  # radius a ring grows to (the start page: 84 px)
    t0 = i / FRAMES
    for k in range(3):
        t = (t0 - k / 3) % 1
        r = dot + (big - dot) * ease(t)
        a = 0.55 * (1 - t)
        col = mix(BG, ACCENT, a)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=2 * S)
    d.ellipse([cx - dot, cy - dot, cx + dot, cy + dot], fill=ACCENT)
    title = 'Installing Dreamshift'
    d.text((cx, 172 * S), title, font=title_font, fill=INK, anchor='mm')
    d.text((cx, 200 * S), 'It opens by itself in a moment.', font=sub_font, fill=MUTED, anchor='mm')
    return img.resize((W, H), Image.LANCZOS)


def main():
    title_font = ImageFont.truetype(os.path.join(FONTS, 'geist_semibold.ttf'), 19 * S)
    sub_font = ImageFont.truetype(os.path.join(FONTS, 'geist_regular.ttf'), 13 * S)
    frames = [frame(i, title_font, sub_font).quantize(colors=64, method=Image.Quantize.MEDIANCUT) for i in range(FRAMES)]
    frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=round(1000 / FPS), loop=0, optimize=True, disposal=1)
    print(f'{OUT}: {os.path.getsize(OUT)} bytes, {FRAMES} frames')


if __name__ == '__main__':
    sys.exit(main())
