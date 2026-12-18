#!/usr/bin/env python3
"""Frame the raw app screenshots for the App Store and Google Play: a caption on top, the screen in a plain phone frame
below it. Raw shots: iPhone/iPad from scripts/ios-shots.sh (SHOTS_ONLY=store), Android from the emulator (README).

  python3 store/compose.py <raw dir> <out dir> <target>     target: iphone | ipad | duo | play | feature

duo: the App Store's iPhone Duo slot (the inner screen, landscape), its own series from shots.json "duo"; its raw shots
come from the iPhone Duo lane of store-shots.yml. A shot with "duoSlide" in the iPhone series shows the open Duo.

Captions and order: store/shots.json. Renders with headless Chrome; the font is Geist (store/fonts, OFL).
"""
import json, os, subprocess, sys, tempfile, pathlib, html

HERE = pathlib.Path(__file__).resolve().parent
CHROME = os.environ.get("CHROME", "google-chrome")
SIZES = {"iphone": (1320, 2868), "ipad": (2064, 2752), "duo": (2853, 2007), "play": (1080, 1920), "feature": (1024, 500)}

CSS = """
@font-face{font-family:Geist;src:url('%(font)s') format('woff2');font-weight:100 900}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:%(w)dpx;height:%(h)dpx;overflow:hidden}
body{font-family:Geist,sans-serif;background:var(--bg);color:var(--ink);position:relative;-webkit-font-smoothing:antialiased}
.light{--bg:#f3f1ee;--ink:#1c1917;--sub:#78716c;--frame:#1c1917;--edge:#3a3633}
.dark{--bg:#1c1917;--ink:#fafaf9;--sub:#a8a29e;--frame:#0c0a09;--edge:#44403c}
.cap{position:absolute;left:var(--pad);right:var(--pad);top:var(--top)}
h1{font-weight:620;font-size:var(--h);line-height:1.04;letter-spacing:-.032em;text-wrap:balance}
p{margin-top:calc(var(--h)*.36);font-size:var(--s);line-height:1.3;color:var(--sub);font-weight:430;letter-spacing:-.01em;text-wrap:balance}
.dev{position:absolute;left:50%%;transform:translateX(-50%%);top:var(--dtop);width:var(--dw);padding:var(--bz);background:var(--frame);
  border-radius:var(--r);box-shadow:0 0 0 calc(var(--bz)*.12) var(--edge) inset,0 calc(var(--h)*.5) calc(var(--h)*1.2) rgba(28,25,23,.16)}
.dev img{display:block;width:100%%;border-radius:calc(var(--r) - var(--bz))}
"""

def page(target, shot, raw, dark):
    w, h = SIZES[target]
    if target == "duo":
        v = dict(pad=170, top=150, h=118, s=52, dtop=470, dw=1940, bz=28, r=96)  # the whole device: on the Duo the reply box and the buttons sit at the bottom
    elif shot.get("duoSlide"):  # the open Duo, whole, caption and device centred in the portrait iPhone frame
        v = dict(pad=112, top=680, h=112, s=50, dtop=1240, dw=1200, bz=22, r=64)
    elif target == "iphone":
        v = dict(pad=112, top=200, h=112, s=50, dtop=690, dw=1140, bz=26, r=150)
    elif target == "ipad":
        v = dict(pad=190, top=210, h=128, s=56, dtop=720, dw=1760, bz=30, r=96)
    else:  # play, 9:16
        v = dict(pad=84, top=112, h=92, s=38, dtop=500, dw=936, bz=20, r=108)
    style = ";".join(f"--{k}:{x}px" for k, x in v.items())
    css = CSS % {"font": (HERE / "fonts/geist.woff2").as_uri(), "w": w, "h": h}
    sub = f"<p>{html.escape(shot['sub'])}</p>" if shot.get("sub") else ""
    return (f"<!doctype html><meta charset=utf-8><style>{css}</style><body class='{'dark' if dark else 'light'}' style='{style}'>"
            f"<div class=cap><h1>{html.escape(shot['title'])}</h1>{sub}</div>"
            f"<div class=dev><img src='{pathlib.Path(raw).resolve().as_uri()}'></div></body>")

def collapse(path, keep=0.03, hidden=0.085):
    """The iPhone's chat sits at the bottom of the screen: a short chat leaves a tall empty band under the title. Cut
    that band (rows of one plain colour) down to a small gap, so the screenshot shows the conversation, not the gap."""
    from PIL import Image, ImageStat
    im = Image.open(path).convert("RGB")
    w, h = im.size
    g = im.convert("L")
    plain = []
    for y in range(h):
        row = g.crop((int(w * .04), y, int(w * .96), y + 1))
        st = ImageStat.Stat(row)
        plain.append(st.stddev[0] < 0.8)
    best, start = (0, 0), None
    lo, hi = int(h * .10), int(h * .86)
    for y in range(lo, hi + 1):
        if y < hi and plain[y]:
            start = y if start is None else start
        elif start is not None:
            if y - start > best[1] - best[0]: best = (start, y)
            start = None
    a, b = best
    gap = int(h * keep)
    if b - a < h * .08 or a > h * .45:
        return path
    # At most what the frame hides below the canvas (the phone runs off the bottom edge), so the screen keeps its
    # length and the gap moves to where nobody sees it.
    cut = min(b - a - gap, int(h * hidden))
    out = Image.new("RGB", (w, h), im.getpixel((w // 2, a + 1)))
    out.paste(im.crop((0, 0, w, a + 1)), (0, 0))
    out.paste(im.crop((0, a + 1 + cut, w, h)), (0, a + 1))
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False).name
    out.save(tmp)
    return tmp

def render(doc, out, w, h):
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False) as f:
        f.write(doc)
    subprocess.run([CHROME, "--headless=new", "--hide-scrollbars", "--allow-file-access-from-files", "--force-device-scale-factor=1",
                    f"--window-size={w},{h}", f"--screenshot={out}", "file://" + f.name], check=True, capture_output=True)
    os.unlink(f.name)
    # The stores want no alpha channel.
    from PIL import Image
    Image.open(out).convert("RGB").save(out)

FEATURE = """<!doctype html><meta charset=utf-8><style>%(css)s
@font-face{font-family:'Source Serif 4';src:url('%(serif)s') format('woff2');font-weight:400 700}
body{background:radial-gradient(56%% 72%% at 34%% 42%%,rgba(255,194,77,.14) 0%%,rgba(245,110,30,.10) 38%%,rgba(9,11,18,0) 74%%),#090B12;color:#fafaf8}
.brand{position:absolute;left:72px;top:64px;display:flex;align-items:center;gap:14px;font-family:'Source Serif 4',Georgia,serif;font-size:30px;font-weight:600;letter-spacing:-.025em}
.brand img{width:44px;height:44px;border-radius:11px}
.h{position:absolute;left:72px;top:176px;font-size:62px;font-weight:620;line-height:1.04;letter-spacing:-.034em}
.s{position:absolute;left:72px;top:330px;font-size:23px;color:rgba(250,250,248,.72);line-height:1.35;width:430px;letter-spacing:-.01em}
.ph{position:absolute;left:598px;top:58px;width:360px;padding:12px;background:#0c0a09;border-radius:52px;box-shadow:0 0 0 2px rgba(255,255,255,.14) inset}
.ph img{display:block;width:100%%;border-radius:40px}
</style><body>
<div class=brand><img src='%(icon)s'>Dreamshift</div>
<div class=h>Your agents ask.<br>You decide.</div>
<div class=s>Answer, approve and sign in for the AI agents on your own server.</div>
<div class=ph><img src='%(shot)s'></div></body>"""

def feature(raw, out):
    css = CSS % {"font": (HERE / "fonts/geist.woff2").as_uri(), "w": 1024, "h": 500}
    doc = FEATURE % {
        "css": css,
        "serif": (HERE.parent / "web/fonts/source-serif-4.woff2").as_uri(),
        "icon": (HERE.parent / "android/play/icon-512.png").as_uri(),
        "shot": pathlib.Path(raw).resolve().as_uri(),
    }
    render(doc, out, 1024, 500)
    print(out)

def main():
    raw, out, target = sys.argv[1:4]
    if target == "feature":
        return feature(raw, out)
    spec = json.load(open(HERE / "shots.json"))
    os.makedirs(out, exist_ok=True)
    w, h = SIZES[target]
    key = "android" if target == "play" else "ios"
    shots = spec["duo"] if target == "duo" else spec["shots"]
    for i, shot in enumerate(shots, 1):
        if shot.get("duoSlide"):  # only in the iPhone series; the raw shot is from the Duo lane (DUO_RAW=<its dir>)
            if target != "iphone":
                continue
            path = os.path.join(os.environ.get("DUO_RAW", raw), shot["duoSlide"])
        elif target == "ipad" and shot.get("ipad") is False:  # not in the iPad series
            continue
        else:
            src = shot.get("raw") if target == "duo" else (target == "ipad" and shot.get("ipad")) or shot.get(key)
            if not src:
                continue
            path = os.path.join(raw, src)
        title = dict(shot, **shot.get(key + "Text", {}))
        if not os.path.exists(path):
            print("missing", path); continue
        dest = os.path.join(out, f"{i:02d}-{shot['id']}.png")
        if target == "iphone" and shot.get("collapse", True) and not shot.get("duoSlide"):
            path = collapse(path)
        render(page(target, title, path, shot.get("dark", False)), dest, w, h)
        print(dest)

if __name__ == "__main__":
    main()
