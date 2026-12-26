#!/usr/bin/env python3
"""v2: AI pixel-art scenes + Ken Burns + subtitles. 1080x1920, 24fps, 33s."""
import math, os, wave, struct
from PIL import Image, ImageDraw, ImageFont, ImageEnhance

BASE = os.path.expanduser("~/workspace/nobodyclimb-docs/pixel-explainer-prototype")
ASSETS = os.path.join(BASE, "v2-assets")
OUT = os.path.join(BASE, "v2frames")
os.makedirs(OUT, exist_ok=True)
W, H, FPS = 1080, 1920, 24
FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
if not os.path.exists(FONT):
    FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"

imgs = {
    "hand": Image.open(os.path.join(ASSETS, "media-generation-detailed-pixel-art-illustratio-0-db9e6c15-5345-4bf0-aac0-37478bcd3cc2.webp")).convert("RGB"),
    "elbow": Image.open(os.path.join(ASSETS, "media-generation-detailed-pixel-art-anatomical-0-6039d448-5f60-4033-8cca-92f0e7a40fb1.webp")).convert("RGB"),
    "shoulder": Image.open(os.path.join(ASSETS, "media-generation-detailed-pixel-art-anatomical-0-c94da598-9e61-4a8a-a343-488c29edbdb0.webp")).convert("RGB"),
    "gym": Image.open(os.path.join(ASSETS, "media-generation-detailed-pixel-art-illustratio-0-5c83284f-bfe6-41ee-91de-2f93dc65ad05.webp")).convert("RGB"),
}

def kenburns(img, t, z0, z1, cx0, cy0, cx1, cy1):
    """t 0..1; zoom factor relative to full-frame fit; center fractions."""
    z = z0 + (z1 - z0) * t
    cx = cx0 + (cx1 - cx0) * t
    cy = cy0 + (cy1 - cy0) * t
    iw, ih = img.size
    # crop box with 9:16 aspect
    cw = iw / z
    ch = cw * 16 / 9
    if ch > ih / z * (16/9) / (16/9):
        pass
    ch = min(ch, ih)
    cw = ch * 9 / 16
    x0 = max(0, min(iw - cw, cx * iw - cw / 2))
    y0 = max(0, min(ih - ch, cy * ih - ch / 2))
    crop = img.crop((int(x0), int(y0), int(x0 + cw), int(y0 + ch)))
    return crop.resize((W, H), Image.NEAREST)

def font(sz): return ImageFont.truetype(FONT, sz)

def pixel_text(text, size, color):
    """Render text small then nearest-upscale for pixel look."""
    f = font(size // 4)
    tmp = Image.new("RGBA", (len(text) * size // 4 + 20, size // 4 + 20), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    d.text((10, 8), text, font=f, fill=color + (255,))
    return tmp.resize((tmp.width * 4, tmp.height * 4), Image.NEAREST)

def subtitle(im, text):
    d = ImageDraw.Draw(im, "RGBA")
    f = font(46)
    # wrap by width
    lines, cur = [], ""
    for ch in text:
        if d.textlength(cur + ch, font=f) > W - 140:
            lines.append(cur); cur = ch
        else:
            cur += ch
    lines.append(cur)
    lh = 62
    bh = lh * len(lines) + 36
    y0 = H - bh - 90
    d.rounded_rectangle([40, y0, W - 40, y0 + bh], 24, fill=(8, 8, 24, 185))
    for i, ln in enumerate(lines):
        tw = d.textlength(ln, font=f)
        d.text(((W - tw) / 2, y0 + 18 + i * lh), ln, font=f, fill=(255, 255, 255, 255),
               stroke_width=2, stroke_fill=(0, 0, 0, 255))

def label(im, text, x, y, color=(255, 209, 102)):
    pt = pixel_text(text, 64, color)
    # shadow
    sh = Image.new("RGBA", pt.size, (0, 0, 0, 0))
    sh.paste((0, 0, 0, 200), (0, 0), pt.split()[3])
    im.paste(sh, (x + 4, y + 4), sh)
    im.paste(pt, (x, y), pt)

scenes = [
    # dur, img, z0,z1, cx0,cy0,cx1,cy1, subtitle, overlay fn name
    (5, "gym", 1.0, 1.25, .5, .45, .48, .38, "攀岩當下沒事，隔天肩膀後側、手肘內側卻開始痛？", "title"),
    (5, "hand", 1.0, 1.3, .5, .5, .5, .45, "攀岩幾乎全是「拉」：拉的肌群越來越強，推和外旋被留在後面。", "pull"),
    (6, "elbow", 1.0, 1.9, .5, .5, .5, .42, "手肘內側，是屈腕和旋前肌群共同的附著點。每次抓握，都在拉同一個錨點。", "elbow"),
    (5, "shoulder", 1.0, 1.45, .5, .45, .55, .42, "肩膀後側靠外旋肌群穩定。攀岩者外旋相對內旋偏弱，研究量到 0.79 比 1.03。", "shoulder"),
    (6, "gym", 1.35, 1.0, .48, .35, .5, .5, "肌腱修復比肌肉慢。疼痛常隔天達高峰，一週爬兩次，負荷就一層層疊上去。", "load"),
    (6, "hand", 1.3, 1.05, .5, .45, .5, .5, "這是機制示意，不是診斷。麻、無力、夜痛或受傷後腫脹，請就醫評估。", "end"),
]

def overlay(im, name, t):
    d = ImageDraw.Draw(im, "RGBA")
    if name == "title":
        label(im, "為什麼隔天才痛？", 90, 150, (255, 209, 102))
        label(im, "肩後 × 肘內側", 90, 270, (120, 230, 220))
    elif name == "pull":
        label(im, "拉 >>> 推", 90, 150, (255, 140, 120))
    elif name == "elbow":
        label(im, "同一個錨點", 90, 150, (255, 180, 100))
        # pulsing ring near center-upper (glow point approx)
        r = 60 + 18 * math.sin(t * math.pi * 4)
        cx, cy = W // 2, int(H * 0.40)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 190, 80, 220), width=6)
    elif name == "shoulder":
        label(im, "外旋 0.79", 90, 150, (120, 230, 220))
        label(im, "非攀岩者 1.03", 90, 250, (200, 200, 220))
        # bars
        for i, (frac, col) in enumerate([(0.79, (80, 220, 200, 230)), (1.03, (170, 170, 200, 230))]):
            y = 380 + i * 70
            d.rounded_rectangle([90, y, 90 + int(560 * frac * min(1, t * 2)), y + 40], 10, fill=col)
    elif name == "load":
        label(im, "一週兩次，負荷疊加", 90, 150, (255, 209, 102))
        days = ["一", "二", "三", "四", "五", "六", "日"]
        for i, day in enumerate(days):
            x = 90 + i * 128
            climb = i in (1, 4)
            d.rounded_rectangle([x, 300, x + 104, 404], 14,
                                fill=(255, 120, 90, 235) if climb else (30, 30, 60, 200))
            f = font(44)
            tw = d.textlength(day, font=f)
            d.text((x + (104 - tw) / 2, 326), day, font=f, fill=(255, 255, 255, 255))
    elif name == "end":
        # dim + evidence cards
        dim = Image.new("RGBA", (W, H), (6, 6, 20, 150))
        im.paste(Image.alpha_composite(im.convert("RGBA"), dim).convert("RGB"), (0, 0))
        d = ImageDraw.Draw(im, "RGBA")
        label(im, "證據強度提醒", 90, 140, (255, 209, 102))
        cards = [
            "疼痛 ≤3/10：保守共識，非 RCT 門檻",
            "等長收縮止痛：未被複製，不可宣稱可靠",
            "肘內側離心訓練：證據仍薄弱",
            "圖形為模式化示意，非實測影像",
        ]
        f = font(42)
        for i, c in enumerate(cards):
            y = 300 + i * 150
            d.rounded_rectangle([70, y, W - 70, y + 120], 20, fill=(14, 14, 38, 220))
            # wrap
            lines, cur = [], ""
            for ch in c:
                if d.textlength(cur + ch, font=f) > W - 220:
                    lines.append(cur); cur = ch
                else:
                    cur += ch
            lines.append(cur)
            for j, ln in enumerate(lines[:2]):
                d.text((110, y + 18 + j * 52), ln, font=f, fill=(255, 255, 255, 255))
        label(im, "nobodyclimb", 90, 980, (120, 230, 220))

frame = 0
prev_last = None
for si, (dur, key, z0, z1, cx0, cy0, cx1, cy1, sub, ov) in enumerate(scenes):
    n = dur * FPS
    for i in range(n):
        t = i / max(1, n - 1)
        # ease
        te = t * t * (3 - 2 * t)
        im = kenburns(imgs[key], te, z0, z1, cx0, cy0, cx1, cy1)
        overlay(im, ov, t)
        subtitle(im, sub)
        # fade in first 8 frames from prev scene last frame
        if prev_last is not None and i < 8:
            im = Image.blend(prev_last, im, (i + 1) / 8)
        im.save(os.path.join(OUT, f"f{frame:04d}.jpg"), quality=92)
        if i == n - 1:
            prev_last = im.copy()
        frame += 1
print("frames", frame)

# chiptune music 33s
sr = 44100
dur_total = sum(s[0] for s in scenes)
notes = [523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880.0, 739.99]
with wave.open("/tmp/v2music.wav", "wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr)
    for n in range(sr * dur_total):
        tt = n / sr
        f = notes[int(tt * 2) % len(notes)]
        bass = f / 2
        v = 0.10 * (1 if math.sin(2 * math.pi * f * tt) > 0 else -1) * math.exp(-(tt % 0.5) * 3)
        v += 0.06 * math.sin(2 * math.pi * bass * tt)
        fade = min(1, tt / 0.5, (dur_total - tt) / 1.0)
        wf.writeframes(struct.pack("<h", int(max(-1, min(1, v * fade)) * 32767)))
print("music done")
