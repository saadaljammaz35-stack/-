"""Derive ZILL logo variants from the supplied original logo artwork.

The logo is NOT redrawn: every variant is a crop / background removal / recolouring of
the original raster supplied by the project owner (public/brand/zill-logo-original.png).

Usage: python3 scripts/brand/derive-logo-variants.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "public/brand/zill-logo-original.png"
OUT = ROOT / "public/brand"

BG = (251, 246, 241)  # cream background of the supplied artwork
CREAM = (244, 240, 230)  # brand Warm Cream #F4F0E6


def remove_background(im: Image.Image) -> Image.Image:
    """Cream background -> transparent, with a soft ramp to keep anti-aliased edges."""
    im = im.convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            d = abs(r - BG[0]) + abs(g - BG[1]) + abs(b - BG[2])
            if d < 18:
                px[x, y] = (r, g, b, 0)
            elif d < 90:
                a = max(1, int(255 * (d - 18) / 72))
                # un-premultiply against the cream background so edges do not halo
                t = a / 255
                nr = int(max(0, min(255, (r - BG[0] * (1 - t)) / t)))
                ng = int(max(0, min(255, (g - BG[1] * (1 - t)) / t)))
                nb = int(max(0, min(255, (b - BG[2] * (1 - t)) / t)))
                px[x, y] = (nr, ng, nb, a)
    return im


def reverse_for_dark(im: Image.Image) -> Image.Image:
    """Green ink -> warm cream (keeps the gold sun), for use on dark surfaces."""
    im = im.copy()
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            is_gold = r > g and r > b + 30
            if not is_gold:
                # keep relative lightness so the two canopy tones stay distinguishable
                lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
                k = 0.78 + 0.22 * min(1.0, lum * 1.6)
                px[x, y] = (int(CREAM[0] * k), int(CREAM[1] * k), int(CREAM[2] * k), a)
    return im


def trim(im: Image.Image, pad: int = 8) -> Image.Image:
    bbox = im.getchannel("A").getbbox()
    if not bbox:
        return im
    l, t, r, b = bbox
    return im.crop((max(0, l - pad), max(0, t - pad), min(im.width, r + pad), min(im.height, b + pad)))


def main() -> None:
    src = Image.open(SRC).convert("RGB")
    full = trim(remove_background(src.crop((600, 30, 1570, 680))))
    lockup = trim(remove_background(src.crop((600, 30, 1570, 560))))
    emblem = trim(remove_background(src.crop((1088, 40, 1545, 560))))

    full.save(OUT / "zill-logo-full.png", optimize=True)
    lockup.save(OUT / "zill-logo.png", optimize=True)
    emblem.save(OUT / "zill-emblem.png", optimize=True)
    reverse_for_dark(lockup).save(OUT / "zill-logo-dark.png", optimize=True)
    reverse_for_dark(emblem).save(OUT / "zill-emblem-dark.png", optimize=True)

    # App icons: reversed emblem centred on Primary Green, as in the supplied brand board.
    green = (16, 72, 60, 255)  # #10483C
    rev = reverse_for_dark(emblem)
    for size, name in [(192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png"), (48, "favicon-48.png")]:
        canvas = Image.new("RGBA", (size, size), green)
        inner = int(size * 0.66)
        e = rev.copy()
        e.thumbnail((inner, inner), Image.LANCZOS)
        canvas.alpha_composite(e, ((size - e.width) // 2, (size - e.height) // 2))
        canvas.save(OUT / name, optimize=True)
    print("variants written to", OUT)


if __name__ == "__main__":
    main()
