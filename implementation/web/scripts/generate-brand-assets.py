#!/usr/bin/env python3
"""
Generate all nightlifez brand icons, favicons, PWA icons, Android install icon,
and Open Graph image from the supplied 1254x1254 Gradient Grid Globe Logo.
Preserves the interior black grid gaps while making only the exterior black
background transparent for transparent logo marks.
"""

from pathlib import Path
import math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "nightlifez-globe-master.png"
PUBLIC = ROOT / "public"
BRAND_DIR = PUBLIC / "brand"
ICONS_DIR = PUBLIC / "icons"

BRAND_DIR.mkdir(parents=True, exist_ok=True)
ICONS_DIR.mkdir(parents=True, exist_ok=True)


def extract_globe_rgba() -> Image.Image:
    im = Image.open(SRC).convert("RGBA")
    w, h = im.size
    px = im.load()

    # Locate tight bounding box of colored globe pixels
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            if r > 18 or g > 18 or b > 18:
                xs.append(x)
                ys.append(y)

    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    rx = (maxx - minx) / 2.0 + 3.0
    ry = (maxy - miny) / 2.0 + 3.0

    # Keep interior black grid gaps 100% opaque; feather only outside the globe ellipse
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out_px = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            norm_d = math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
            if norm_d <= 0.992:
                out_px[x, y] = (r, g, b, 255)
            elif norm_d <= 1.008:
                alpha = int(255 * max(0.0, min(1.0, (1.008 - norm_d) / 0.016)))
                out_px[x, y] = (r, g, b, alpha)
            else:
                out_px[x, y] = (0, 0, 0, 0)

    # Crop tightly into a square around the globe with tiny padding
    half = int(max(rx, ry)) + 16
    left = max(0, int(cx - half))
    top = max(0, int(cy - half))
    right = min(w, int(cx + half))
    bottom = min(h, int(cy + half))
    cropped = out.crop((left, top, right, bottom))
    return cropped


def make_badge(globe: Image.Image, size: int, padding_ratio: float = 0.14, rounded: bool = False) -> Image.Image:
    # Dark obsidian badge so black grid gaps integrate naturally and gradient pops
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0) if rounded else (11, 13, 20, 255))
    if rounded:
        mask = Image.new("L", (size, size), 0)
        draw = ImageDraw.Draw(mask)
        radius = int(size * 0.22)
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
        bg = Image.new("RGBA", (size, size), (11, 13, 20, 255))
        canvas.paste(bg, (0, 0), mask)

    inner = int(size * (1.0 - 2 * padding_ratio))
    resized = globe.resize((inner, inner), Image.Resampling.LANCZOS)
    offset = ((size - inner) // 2, (size - inner) // 2)
    canvas.alpha_composite(resized, offset)
    return canvas


def load_font(size: int, bold: bool = True):
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def generate_og_image(globe: Image.Image) -> Image.Image:
    w, h = 1200, 630
    img = Image.new("RGBA", (w, h), (247, 246, 252, 255))

    # Subtle ambient glow inspired by logo cyan/violet/magenta/orange
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((680, -80, 1260, 500), fill=(91, 61, 245, 38))
    gd.ellipse((780, 180, 1280, 680), fill=(236, 72, 153, 30))
    gd.ellipse((-120, 260, 420, 740), fill=(6, 182, 212, 24))
    glow = glow.filter(ImageFilter.GaussianBlur(70))
    img = Image.alpha_composite(img, glow)

    # Dark rounded emblem badge on right
    badge = make_badge(globe, 340, padding_ratio=0.14, rounded=True)
    img.alpha_composite(badge, (770, 145))

    draw = ImageDraw.Draw(img)
    font_brand = load_font(94, bold=True)
    font_sub = load_font(32, bold=False)
    font_pill = load_font(22, bold=True)

    # Lowercase brand wordmark strictly enforced
    draw.text((92, 190), "nightlifez", fill=(17, 19, 25, 255), font=font_brand)
    draw.text((96, 310), "discover events, rsvps, exclusive access\n& creator drops across india", fill=(82, 88, 104, 255), font=font_sub, spacing=10)

    # Pill tags
    pills = ["events & rsvp", "exclusive access", "partner & creators"]
    px = 96
    for label in pills:
        bbox = draw.textbbox((0, 0), label, font=font_pill)
        tw = bbox[2] - bbox[0]
        pw = tw + 34
        draw.rounded_rectangle((px, 445, px + pw, 492), radius=24, fill=(239, 234, 254, 255), outline=(91, 61, 245, 90), width=2)
        draw.text((px + 17, 456), label, fill=(91, 61, 245, 255), font=font_pill)
        px += pw + 14

    return img.convert("RGB")


def main():
    globe = extract_globe_rgba()

    # Master transparent marks
    globe_512 = globe.resize((512, 512), Image.Resampling.LANCZOS)
    globe_512.save(BRAND_DIR / "nightlifez-globe.png")
    globe.resize((128, 128), Image.Resampling.LANCZOS).save(BRAND_DIR / "nightlifez-header.png")

    # Small favicons (transparent exterior + preserved inner grid)
    for sz in (16, 32, 48):
        badge = make_badge(globe, sz, padding_ratio=0.10, rounded=True)
        badge.save(ICONS_DIR / f"icon-{sz}x{sz}.png")

    # Multi-resolution favicon.ico
    ico_48 = make_badge(globe, 48, padding_ratio=0.10, rounded=True)
    ico_48.save(PUBLIC / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)])

    # Apple touch icon (180x180 opaque)
    apple = make_badge(globe, 180, padding_ratio=0.14, rounded=False).convert("RGB")
    apple.save(PUBLIC / "apple-touch-icon.png")

    # PWA icons (192x192, 512x512)
    make_badge(globe, 192, padding_ratio=0.14, rounded=True).save(ICONS_DIR / "icon-192x192.png")
    make_badge(globe, 512, padding_ratio=0.14, rounded=True).save(ICONS_DIR / "icon-512x512.png")
    make_badge(globe, 512, padding_ratio=0.18, rounded=False).convert("RGB").save(ICONS_DIR / "android-install-512.png")

    # OG preview image
    og = generate_og_image(globe)
    og.save(PUBLIC / "og-nightlifez.png", quality=92)
    print("Generated all nightlifez brand assets successfully.")


if __name__ == "__main__":
    main()
