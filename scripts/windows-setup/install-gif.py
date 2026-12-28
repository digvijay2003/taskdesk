#!/usr/bin/env python3
"""Draws assets/windows-install.gif: the window Squirrel's setup shows while it installs Dreamshift on Windows
(electron-winstaller's loadingGif, scripts/build-desktop.mjs). The look is in install-frame.html (Paper background,
the app icon with a breathing corona glow, the Source Serif 4 wordmark, a sunrise bar); this script lets headless
Chrome draw each frame of the 2.4 s loop at 2x and joins them into the GIF with Pillow.
Run it after a change of the look: python3 scripts/windows-setup/install-gif.py [path/to/chrome]  (Pillow, Chrome)."""
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'windows-install.gif')
W, H = 420, 260
FPS = 20
LOOP = 2.4  # seconds
FRAMES = int(FPS * LOOP)


def chrome_path():
    if len(sys.argv) > 1:
        return sys.argv[1]
    for c in ('google-chrome', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if shutil.which(c) or os.path.exists(c):
            return c
    raise SystemExit('No Chrome found: pass its path.')


def main():
    chrome = chrome_path()
    page = os.path.join(HERE, 'install-frame.html')
    tmp = tempfile.mkdtemp(prefix='td-install-gif-')
    try:
        frames = []
        for i in range(FRAMES):
            png = os.path.join(tmp, f'f{i:03d}.png')
            subprocess.run(
                [chrome, '--headless=new', '--no-sandbox', '--hide-scrollbars', '--disable-gpu', '--allow-file-access-from-files',
                 '--force-device-scale-factor=2', f'--window-size={W},{H}', '--virtual-time-budget=3000',
                 f'--screenshot={png}', f'file://{page}?i={i}&n={FRAMES}'],
                check=True, capture_output=True,
            )
            frames.append(Image.open(png).convert('RGB').resize((W, H), Image.LANCZOS))
        # one shared palette: no flicker between frames; dithering keeps the glow smooth
        pal = frames[FRAMES // 2].quantize(colors=200, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        out = [f.quantize(palette=pal, dither=Image.Dither.FLOYDSTEINBERG) for f in frames]
        out[0].save(OUT, save_all=True, append_images=out[1:], duration=round(1000 / FPS), loop=0, optimize=True, disposal=1)
        print(f'{OUT}: {os.path.getsize(OUT)} bytes, {FRAMES} frames')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
