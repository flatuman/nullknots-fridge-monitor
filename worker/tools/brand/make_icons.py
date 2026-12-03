"""Generate the default PWA icons from web/public/brand/logo-main.svg.

Usage: python3 tools/brand/make_icons.py   (needs `pip install cairosvg pillow`)
White NullKnots logo centred on the near-black default theme colour.
"""
import io
import pathlib

import cairosvg
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
LOGO = ROOT / "web/public/brand/logo-main.svg"
OUT = ROOT / "web/public/icons"
BG = (0x0A, 0x0A, 0x0A)


def render(width: int) -> Image.Image:
    png = cairosvg.svg2png(url=str(LOGO), output_width=width)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def icon(size: int, scale: float, name: str) -> None:
    bg = Image.new("RGBA", (size, size), BG + (255,))
    logo = render(int(size * scale))
    bg.alpha_composite(logo, ((size - logo.width) // 2, (size - logo.height) // 2))
    bg.convert("RGB").save(OUT / name, optimize=True)


icon(192, 0.8, "icon-192.png")
icon(512, 0.8, "icon-512.png")
icon(512, 0.62, "icon-maskable-512.png")  # keep inside the 80 % safe zone
icon(180, 0.8, "apple-touch-icon.png")
icon(48, 0.86, "favicon-48.png")
icon(32, 0.86, "favicon-32.png")
badge = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
logo = render(88)
badge.alpha_composite(logo, ((96 - logo.width) // 2, (96 - logo.height) // 2))
badge.save(OUT / "badge-96.png", optimize=True)
print("ok")
