#!/usr/bin/env python3
"""Frame the raw app screenshots for the App Store and Google Play in the Dreamshift Panorama look:
a continuous glowing Obsidian Corona horizon runs across the whole gallery, led by an open-source hero card
and sleek hardware frames.

  python3 store/compose.py <raw dir> <out dir> <target>     target: iphone | ipad | duo | play | feature

Raw shots: iPhone/iPad from scripts/ios-shots.sh (SHOTS_ONLY=store), Android from the emulator (android/play/README.md).
duo: the App Store's iPhone Duo slot (the inner screen, landscape), its own series from shots.json "duo"; its raw shots
come from the iPhone Duo lane of store-shots.yml. A shot with "duoSlide" in the iPhone series shows the open Duo.

Captions and order: store/shots.json. Renders with headless Chrome; titles in Source Serif 4 (web/fonts), the rest in Geist (store/fonts, OFL).
"""
import html, json, os, pathlib, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
CHROME = os.environ.get("CHROME", "google-chrome")
SERIF = HERE.parent / "web/fonts/source-serif-4.woff2"
ICON = HERE.parent / "web/public/brand/dreamshift-icon-square.png"
SIZES = {"iphone": (1320, 2868), "ipad": (2064, 2752), "duo": (2853, 2007), "play": (1080, 1920), "feature": (1024, 500)}


def horizon_bg(w, h, idx, total):
    """Continuous Obsidian Corona horizon arc spanning `total` slides of width `w`."""
    total_w = max(total, 1) * w
    cx = total_w * 0.44 - idx * w
    rx = total_w * 0.72
    ry = h * 0.78
    peak_rise = h * 0.36
    cy = h + ry - peak_rise
    rim = max(3, round(h * 0.0022))
    g1_rx, g1_ry = rx * 1.016, ry + h * 0.036
    g2_rx, g2_ry = rx * 1.11, ry + h * 0.23
    g3_rx, g3_ry = rx * 1.24, ry + h * 0.40
    return (
        f"radial-gradient({rx:.1f}px {ry:.1f}px at {cx:.1f}px {cy:.1f}px, #090b12 calc(100% - {rim}px), transparent 100%),"
        f"radial-gradient({rx + rim:.1f}px {ry + rim:.1f}px at {cx:.1f}px {cy:.1f}px, #ffe89e calc(100% - {rim * 1.3:.1f}px), transparent 100%),"
        f"radial-gradient({g1_rx:.1f}px {g1_ry:.1f}px at {cx:.1f}px {cy:.1f}px, rgba(255,164,54,.58) 91%, rgba(255,164,54,0) 100%),"
        f"radial-gradient({g2_rx:.1f}px {g2_ry:.1f}px at {cx:.1f}px {cy:.1f}px, rgba(245,110,30,.33) 78%, rgba(245,110,30,0) 100%),"
        f"radial-gradient({g3_rx:.1f}px {g3_ry:.1f}px at {cx:.1f}px {cy:.1f}px, rgba(186,52,16,.14) 68%, rgba(186,52,16,0) 100%),"
        f"radial-gradient(85% 28% at 50% 0%, rgba(255,194,77,.07), transparent 72%),"
        f"#090b12"
    )


BASE_CSS = """
@font-face{font-family:Geist;src:url('%(font)s') format('woff2');font-weight:100 900}
@font-face{font-family:'Source Serif 4';src:url('%(serif)s') format('woff2');font-weight:400 700}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:%(w)dpx;height:%(h)dpx;overflow:hidden}
body{font-family:Geist,-apple-system,sans-serif;background:%(bg)s;color:#fafaf8;position:relative;-webkit-font-smoothing:antialiased}
.cap{position:absolute;left:var(--pad);right:var(--pad);top:var(--top)}
.cap h1{font-family:'Source Serif 4',Georgia,serif;font-weight:600;font-size:var(--h);line-height:1.04;letter-spacing:-.026em}
.cap h1 em{font-style:normal;color:#f56e1e;display:block}
.cap p{margin-top:calc(var(--h)*.34);font-size:var(--s);line-height:1.34;color:rgba(250,250,248,.68);font-weight:430;letter-spacing:-.01em;max-width:92%%}
/* Sleek titanium hardware frame with side buttons */
.phone-wrap{position:absolute;left:50%%;transform:translateX(-50%%);top:var(--dtop);width:var(--dw)}
.phone{position:relative;width:100%%;padding:var(--rim);border-radius:var(--r);
  background:linear-gradient(148deg,#5b5e68 0%%,#2a2c34 22%%,#14161c 50%%,#2b2d36 78%%,#4d5059 100%%);
  box-shadow:
    0 0 0 1px rgba(255,255,255,.16) inset,
    0 calc(var(--h)*-.16) calc(var(--h)*1.3) rgba(245,110,30,.22),
    0 calc(var(--h)*.45) calc(var(--h)*1.4) rgba(0,0,0,.72)}
.bezel{position:relative;width:100%%;padding:var(--bz);background:#050608;border-radius:calc(var(--r) - var(--rim));
  box-shadow:0 0 0 1px rgba(255,255,255,.06) inset}
.screen{position:relative;width:100%%;overflow:hidden;border-radius:calc(var(--r) - var(--rim) - var(--bz));background:#000}
.screen img{display:block;width:100%%;height:auto}
.island{position:absolute;left:50%%;transform:translateX(-50%%);top:var(--itop);width:var(--iw);height:var(--ih);
  border-radius:999px;background:#000;box-shadow:0 0 0 1px rgba(255,255,255,.05) inset;z-index:2}
/* Hardware side buttons */
.btn{position:absolute;width:var(--bw);border-radius:var(--bw);
  background:linear-gradient(180deg,#52555f,#25272f 50%%,#464952)}
.btn.act{left:calc(var(--bw) * -.85);top:15.5%%;height:4.2%%}
.btn.vu{left:calc(var(--bw) * -.85);top:22.2%%;height:8.4%%}
.btn.vd{left:calc(var(--bw) * -.85);top:32.2%%;height:8.4%%}
.btn.pwr{right:calc(var(--bw) * -.85);top:24.5%%;height:12.5%%}
/* Hero title slide */
.hero{display:flex;flex-direction:column;align-items:center;text-align:center;padding:var(--htop) var(--pad) 0}
.badge{display:inline-flex;align-items:center;gap:calc(var(--hs)*.34);padding:calc(var(--hs)*.24) calc(var(--hs)*.58);
  border-radius:999px;background:rgba(255,255,255,.055);border:1px solid rgba(255,194,77,.24);
  font-size:var(--hb);font-weight:500;color:rgba(250,250,248,.88);letter-spacing:.01em}
.badge .dot{width:calc(var(--hs)*.24);height:calc(var(--hs)*.24);border-radius:50%%;background:#f56e1e;
  box-shadow:0 0 12px rgba(245,110,30,.9)}
.brand-mark{margin-top:var(--hgap1);display:flex;flex-direction:column;align-items:center;gap:var(--hgap2)}
.brand-icon{width:var(--ico);height:var(--ico);border-radius:calc(var(--ico)*.225);overflow:hidden;
  box-shadow:0 24px 70px rgba(0,0,0,.62),0 0 64px rgba(245,110,30,.32),0 0 0 1px rgba(255,255,255,.14)}
.brand-icon img{width:100%%;height:100%%;display:block}
.wm{font-family:'Source Serif 4',Georgia,serif;font-weight:600;font-size:var(--wm);line-height:1;letter-spacing:-.025em;color:#fafaf8}
.hero h1{margin-top:var(--hgap3);font-family:'Source Serif 4',Georgia,serif;font-weight:600;font-size:var(--hh);
  line-height:1.04;letter-spacing:-.026em;color:#fafaf8}
.hero h1 em{font-style:normal;color:#f56e1e;display:block}
.hero .sub{margin-top:var(--hgap4);font-size:var(--hs);font-weight:500;line-height:1.32;color:rgba(250,250,248,.88);letter-spacing:-.01em}
.hero .note{margin-top:calc(var(--hs)*.36);font-size:var(--hn);line-height:1.38;color:rgba(250,250,248,.68);max-width:86%%}
"""


def hero_page(target, hero, idx, total):
    w, h = SIZES[target]
    if target == "iphone":
        v = dict(pad=110, htop=360, hb=36, hgap1=130, hgap2=48, ico=280, wm=136, hgap3=170, hh=128, hgap4=52, hs=50, hn=38)
    elif target == "ipad":
        v = dict(pad=190, htop=340, hb=40, hgap1=120, hgap2=48, ico=280, wm=148, hgap3=150, hh=142, hgap4=52, hs=54, hn=40)
    elif target == "duo":
        v = dict(pad=240, htop=200, hb=36, hgap1=92, hgap2=36, ico=220, wm=122, hgap3=104, hh=126, hgap4=40, hs=48, hn=36)
    else:  # play 1080x1920
        v = dict(pad=84, htop=220, hb=28, hgap1=92, hgap2=34, ico=204, wm=100, hgap3=116, hh=96, hgap4=38, hs=38, hn=30)
    style = ";".join(f"--{k}:{x}px" for k, x in v.items())
    css = BASE_CSS % {
        "font": (HERE / "fonts/geist.woff2").as_uri(),
        "serif": SERIF.as_uri(),
        "w": w,
        "h": h,
        "bg": horizon_bg(w, h, idx, total),
    }
    accent = f"<em>{html.escape(hero['accent'])}</em>" if hero.get("accent") else ""
    note = f"<div class=note>{html.escape(hero['note'])}</div>" if hero.get("note") else ""
    return (
        f"<!doctype html><meta charset=utf-8><style>{css}</style>"
        f"<body class=hero style='{style}'>"
        f"<div class=badge><span class=dot></span>{html.escape(hero['badge'])}</div>"
        f"<div class=brand-mark><div class=brand-icon><img src='{ICON.as_uri()}'></div>"
        f"<div class=wm>Dreamshift</div></div>"
        f"<h1>{html.escape(hero['title'])}{accent}</h1>"
        f"<div class=sub>{html.escape(hero['sub'])}</div>"
        f"{note}</body>"
    )


def shot_page(target, shot, raw, idx, total):
    w, h = SIZES[target]
    show_island = False
    show_buttons = True
    if target == "duo":
        v = dict(pad=170, top=140, h=116, s=48, dtop=520, dw=1900, rim=7, bz=24, r=86, bw=8, itop=0, iw=0, ih=0)
        show_buttons = False
    elif shot.get("duoSlide"):
        v = dict(pad=104, top=460, h=110, s=48, dtop=1080, dw=1160, rim=6, bz=18, r=62, bw=6, itop=0, iw=0, ih=0)
        show_buttons = False
    elif target == "iphone":
        # Authentic iPhone 16/17 Pro Max proportions: slim titanium bezel, concentric 15% corners, Dynamic Island, full silhouette
        v = dict(pad=104, top=156, h=114, s=48, dtop=680, dw=968, rim=7, bz=22, r=148, bw=7, itop=26, iw=258, ih=74)
        show_island = True
    elif target == "ipad":
        v = dict(pad=180, top=164, h=124, s=52, dtop=650, dw=1640, rim=7, bz=24, r=80, bw=7, itop=0, iw=0, ih=0)
        show_buttons = False
    else:  # play, 1080x1920: full floating phone with clean bottom margin over the horizon
        v = dict(pad=84, top=96, h=88, s=35, dtop=444, dw=784, rim=6, bz=16, r=94, bw=6, itop=0, iw=0, ih=0)
    style = ";".join(f"--{k}:{x}px" for k, x in v.items())
    css = BASE_CSS % {
        "font": (HERE / "fonts/geist.woff2").as_uri(),
        "serif": SERIF.as_uri(),
        "w": w,
        "h": h,
        "bg": horizon_bg(w, h, idx, total),
    }
    accent = f"<em>{html.escape(shot['accent'])}</em>" if shot.get("accent") else ""
    sub = f"<p>{html.escape(shot['sub'])}</p>" if shot.get("sub") else ""
    island = "<div class=island></div>" if show_island else ""
    buttons = (
        "<div class='btn act'></div><div class='btn vu'></div><div class='btn vd'></div><div class='btn pwr'></div>"
        if show_buttons
        else ""
    )
    return (
        f"<!doctype html><meta charset=utf-8><style>{css}</style>"
        f"<body style='{style}'>"
        f"<div class=cap><h1>{html.escape(shot['title'])}{accent}</h1>{sub}</div>"
        f"<div class=phone-wrap><div class=phone>{buttons}"
        f"<div class=bezel><div class=screen>{island}<img src='{pathlib.Path(raw).resolve().as_uri()}'></div></div>"
        f"</div></div></body>"
    )


def collapse(path, keep=0.03, hidden=0.085):
    """The iPhone's chat sits at the bottom of the screen: a short chat leaves a tall empty band under the title. Cut
    that band (rows of one plain colour) down to a small gap, so the screenshot shows the conversation, not the gap."""
    from PIL import Image, ImageStat

    im = Image.open(path).convert("RGB")
    w, h = im.size
    g = im.convert("L")
    plain = []
    for y in range(h):
        row = g.crop((int(w * 0.04), y, int(w * 0.96), y + 1))
        st = ImageStat.Stat(row)
        plain.append(st.stddev[0] < 0.8)
    best, start = (0, 0), None
    lo, hi = int(h * 0.10), int(h * 0.86)
    for y in range(lo, hi + 1):
        if y < hi and plain[y]:
            start = y if start is None else start
        elif start is not None:
            if y - start > best[1] - best[0]:
                best = (start, y)
            start = None
    a, b = best
    gap = int(h * keep)
    if b - a < h * 0.08 or a > h * 0.45:
        return path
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
    subprocess.run(
        [
            CHROME,
            "--headless=new",
            "--hide-scrollbars",
            "--allow-file-access-from-files",
            "--force-device-scale-factor=1",
            f"--window-size={w},{h}",
            f"--screenshot={out}",
            "file://" + f.name,
        ],
        check=True,
        capture_output=True,
    )
    os.unlink(f.name)
    from PIL import Image

    Image.open(out).convert("RGB").save(out)


FEATURE = """<!doctype html><meta charset=utf-8><style>%(css)s
.pill{position:absolute;left:64px;top:44px;display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;
  background:rgba(255,255,255,.06);border:1px solid rgba(255,194,77,.24);font-size:13.5px;font-weight:500;color:rgba(250,250,248,.88)}
.pill .dot{width:7px;height:7px;border-radius:50%%;background:#f56e1e;box-shadow:0 0 10px rgba(245,110,30,.9)}
.brand{position:absolute;left:64px;top:98px;display:flex;align-items:center;gap:14px;font-family:'Source Serif 4',Georgia,serif;
  font-size:34px;font-weight:600;letter-spacing:-.025em}
.brand img{width:46px;height:46px;border-radius:11px;box-shadow:0 8px 24px rgba(0,0,0,.5),0 0 24px rgba(245,110,30,.28)}
.h{position:absolute;left:64px;top:174px;font-family:'Source Serif 4',Georgia,serif;font-size:58px;font-weight:600;line-height:1.04;letter-spacing:-.025em}
.h em{font-style:normal;color:#f56e1e;display:block}
.s{position:absolute;left:64px;top:314px;font-size:21px;color:rgba(250,250,248,.74);line-height:1.35;width:460px;letter-spacing:-.01em}
.ph-wrap{position:absolute;right:68px;top:48px;width:332px}
.ph{position:relative;width:100%%;padding:3px;border-radius:48px;
  background:linear-gradient(148deg,#5b5e68 0%%,#2a2c34 25%%,#14161c 55%%,#4d5059 100%%);
  box-shadow:0 0 0 1px rgba(255,255,255,.16) inset,0 -8px 46px rgba(245,110,30,.24),0 24px 60px rgba(0,0,0,.72)}
.ph-in{padding:9px;background:#050608;border-radius:45px}
.ph-in img{display:block;width:100%%;border-radius:36px}
</style><body>
<div class=pill><span class=dot></span>Open Source · Self-Hosted</div>
<div class=brand><img src='%(icon)s'>Dreamshift</div>
<div class=h>Your agents ask.<em>You decide.</em></div>
<div class=s>The open-source AI workspace on your own server.</div>
<div class=ph-wrap><div class=ph><div class=ph-in><img src='%(shot)s'></div></div></div></body>"""


def feature(raw, out):
    bg = (
        "radial-gradient(960px 420px at 56% calc(100% + 420px - 108px), #090b12 calc(100% - 2px), transparent 100%),"
        "radial-gradient(962px 422px at 56% calc(100% + 420px - 108px), #ffe89e calc(100% - 2.5px), transparent 100%),"
        "radial-gradient(980px 448px at 56% calc(100% + 420px - 108px), rgba(255,164,54,.55) 90%, rgba(255,164,54,0) 100%),"
        "radial-gradient(1100px 590px at 56% calc(100% + 420px - 108px), rgba(245,110,30,.32) 76%, rgba(245,110,30,0) 100%),"
        "radial-gradient(60% 50% at 24% 0%, rgba(255,194,77,.08), transparent 70%),"
        "#090b12"
    )
    css = BASE_CSS % {"font": (HERE / "fonts/geist.woff2").as_uri(), "serif": SERIF.as_uri(), "w": 1024, "h": 500, "bg": bg}
    doc = FEATURE % {"css": css, "icon": ICON.as_uri(), "shot": pathlib.Path(raw).resolve().as_uri()}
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

    items = []
    if spec.get("hero"):
        items.append(("hero", spec["hero"], None))
    for shot in shots:
        if shot.get("duoSlide"):
            duo_raw = os.environ.get("DUO_RAW")
            if target != "iphone" or not duo_raw:
                continue
            path = os.path.join(duo_raw, shot["duoSlide"])
        elif target == "ipad" and shot.get("ipad") is False:
            continue
        else:
            src = shot.get("raw") if target == "duo" else (target == "ipad" and shot.get("ipad")) or shot.get(key)
            if not src:
                continue
            path = os.path.join(raw, src)
        if not os.path.exists(path):
            print("missing", path)
            continue
        title = dict(shot, **shot.get(key + "Text", {}))
        items.append(("shot", title, path))

    total = len(items)
    for idx, (kind, item, path) in enumerate(items):
        dest = os.path.join(out, f"{idx + 1:02d}-{item['id']}.png")
        if kind == "hero":
            render(hero_page(target, item, idx, total), dest, w, h)
        else:
            src_path = path
            if target == "iphone" and item.get("collapse", True) and not item.get("duoSlide"):
                src_path = collapse(path)
            render(shot_page(target, item, src_path, idx, total), dest, w, h)
        print(dest)


if __name__ == "__main__":
    main()
