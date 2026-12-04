#!/usr/bin/env python3
"""Generate Chrome Web Store screenshots and promo tiles for Relay."""
from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
PROJECT = ROOT.parent.parent
ICON = PROJECT / "extension" / "icons" / "icon128.png"
OUT = ROOT / "output"
OUT.mkdir(exist_ok=True)

INK = "#14201c"
INK_SOFT = "#3d4f47"
MUTED = "#6b7c73"
PAPER = "#f3efe6"
PAPER2 = "#e8e2d4"
TEAL = "#0f6b5c"
TEAL_DEEP = "#0a4f44"
LINKEDIN_BG = "#f3f2ef"
LINKEDIN_NAV = "#ffffff"
LINKEDIN_BLUE = "#0a66c2"


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def draw_rounded_rect(d: ImageDraw.ImageDraw, box, r: int, fill):
    d.rounded_rectangle(box, radius=r, fill=fill)


def paste_icon(base: Image.Image, xy: tuple[int, int], size: int = 48):
    icon = Image.open(ICON).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    base.paste(icon, xy, icon)


def draw_linkedin_chrome(img: Image.Image, panel_width: int = 400):
    """Left area: simplified LinkedIn feed (no trademark logo abuse — generic 'Professional network')."""
    d = ImageDraw.Draw(img)
    w, h = img.size
    feed_w = w - panel_width
    d.rectangle([0, 0, feed_w, h], fill=hex_rgb(LINKEDIN_BG))
    draw_rounded_rect(d, [0, 0, feed_w, 52], 0, hex_rgb(LINKEDIN_NAV))
    d.line([(0, 52), (feed_w, 52)], fill=(0, 0, 0, 40), width=1)
    d.text((20, 16), "Professional network", fill=hex_rgb(INK), font=load_font(15, True))
    d.rounded_rectangle([18, 70, feed_w - 18, 130], radius=8, fill=hex_rgb(LINKEDIN_NAV))
    d.text((34, 88), "People search · Hiring · SDE roles", fill=hex_rgb(MUTED), font=load_font(13))
    for i, y in enumerate([150, 250, 350, 450]):
        draw_rounded_rect(d, [18, y, feed_w - 18, y + 85], 10, hex_rgb(LINKEDIN_NAV))
        d.ellipse([34, y + 18, 74, y + 58], fill=hex_rgb(PAPER2))
        d.text((88, y + 20), f"Recruiter / TA lead #{i + 1}", fill=hex_rgb(INK), font=load_font(14, True))
        d.text((88, y + 44), "Software engineering · Open to hiring", fill=hex_rgb(MUTED), font=load_font(12))
    d.text((18, h - 28), "Illustration for store listing", fill=hex_rgb(MUTED), font=load_font(11))


def draw_panel_frame(img: Image.Image, panel_width: int = 400) -> tuple[int, int, int, int]:
    w, h = img.size
    x0 = w - panel_width
    d = ImageDraw.Draw(img)
    d.rectangle([x0, 0, w, h], fill=hex_rgb(PAPER))
    d.line([(x0, 0), (x0, h)], fill=(20, 32, 28, 30), width=1)
    return x0, 8, w - 12, h - 8


def screenshot_daily(path: Path):
    img = Image.new("RGB", (1280, 800), hex_rgb(PAPER))
    draw_linkedin_chrome(img, 400)
    x0, y0, x1, y1 = draw_panel_frame(img, 400)
    d = ImageDraw.Draw(img)
    paste_icon(img, (x0 + 12, 20), 44)
    d.text((x0 + 64, 22), "Relay", fill=hex_rgb(INK), font=load_font(20, True))
    d.text((x0 + 64, 46), "by DevKartikey", fill=hex_rgb(TEAL), font=load_font(11, True))
    d.text((x0 + 12, 78), "Outreach beside your tab", fill=hex_rgb(MUTED), font=load_font(12))
    draw_rounded_rect(d, [x0 + 12, 100, x1 - 12, 168], 12, hex_rgb("#f7f3ea"))
    d.text((x0 + 24, 112), "DRY RUN · Safe preview", fill=hex_rgb(TEAL), font=load_font(11, True))
    d.text((x0 + 24, 132), "Opens profiles without sending", fill=hex_rgb(INK), font=load_font(14, True))
    d.text((x0 + 24, 152), "Toggle Live when you are ready", fill=hex_rgb(MUTED), font=load_font(11))
    d.text((x0 + 12, 188), "Daily workflow", fill=hex_rgb(INK), font=load_font(13, True))
    for i, label in enumerate(["Daily", "Check", "Message", "Connect", "Find"]):
        bx = x0 + 12 + (i % 3) * 118
        by = 210 + (i // 3) * 44
        if i == 0:
            draw_rounded_rect(d, [bx, by, bx + 108, by + 34], 10, hex_rgb(TEAL))
            d.text((bx + 28, by + 8), label, fill=(255, 255, 255), font=load_font(13, True))
        else:
            draw_rounded_rect(d, [bx, by, bx + 108, by + 34], 10, hex_rgb(PAPER2))
            d.text((bx + 28, by + 8), label, fill=hex_rgb(INK), font=load_font(13))
    d.text((x0 + 12, 310), "Log", fill=hex_rgb(INK), font=load_font(13, True))
    draw_rounded_rect(d, [x0 + 12, 330, x1 - 12, 520], 12, hex_rgb("#1a2520"))
    logs = [
        "[check] 4 new accepts today",
        "[message] Sent 3 / 20 (cap)",
        "[find] 12 TA / EM leads queued",
        "[connect] Sent 7 / 15 (cap)",
    ]
    for i, line in enumerate(logs):
        d.text((x0 + 22, 348 + i * 38), line, fill=(120, 200, 160), font=load_font(13))
    d.text((x0 + 12, 548), "Caps: 15 connects · 20 messages / day", fill=hex_rgb(MUTED), font=load_font(11))
    img.save(path, "PNG", optimize=True)


def screenshot_calendar(path: Path):
    img = Image.new("RGB", (1280, 800), hex_rgb(PAPER))
    draw_linkedin_chrome(img, 400)
    x0, _, x1, _ = draw_panel_frame(img, 400)
    d = ImageDraw.Draw(img)
    paste_icon(img, (x0 + 12, 20), 44)
    d.text((x0 + 64, 28), "Daily report", fill=hex_rgb(INK), font=load_font(20, True))
    d.text((x0 + 12, 82), "December 2026", fill=hex_rgb(TEAL), font=load_font(14, True))
    cal_top, cal_left = 110, x0 + 12
    cell = 46
    for j, day in enumerate(["M", "T", "W", "T", "F", "S", "S"]):
        d.text((cal_left + j * cell + 16, cal_top), day, fill=hex_rgb(MUTED), font=load_font(11, True))
    for row in range(5):
        for col in range(7):
            n = row * 7 + col + 1
            if n > 31:
                continue
            cx, cy = cal_left + col * cell, cal_top + 24 + row * cell
            draw_rounded_rect(d, [cx, cy, cx + cell - 4, cy + cell - 4], 8, hex_rgb(LINKEDIN_NAV) if n % 7 else hex_rgb("#e6f3ef"))
            d.text((cx + 8, cy + 6), str(n), fill=hex_rgb(INK), font=load_font(12))
            if n in (3, 7, 12, 18, 22):
                d.ellipse([cx + 28, cy + 26, cx + 36, cy + 34], fill=hex_rgb(TEAL))
    d.text((x0 + 12, 400), "This month", fill=hex_rgb(INK), font=load_font(14, True))
    stats = [("Connects", "42"), ("Messages", "38"), ("Accepts", "14")]
    for i, (k, v) in enumerate(stats):
        bx = x0 + 12 + i * 120
        draw_rounded_rect(d, [bx, 428, bx + 108, 500], 12, hex_rgb(PAPER2))
        d.text((bx + 12, 442), k, fill=hex_rgb(MUTED), font=load_font(11))
        d.text((bx + 12, 462), v, fill=hex_rgb(INK), font=load_font(22, True))
    img.save(path, "PNG", optimize=True)


def screenshot_settings(path: Path):
    img = Image.new("RGB", (1280, 800), hex_rgb(PAPER))
    draw_linkedin_chrome(img, 400)
    x0, _, x1, _ = draw_panel_frame(img, 400)
    d = ImageDraw.Draw(img)
    paste_icon(img, (x0 + 12, 20), 44)
    d.text((x0 + 64, 28), "Settings", fill=hex_rgb(INK), font=load_font(20, True))
    fields = [
        ("Your name", "Alex Kumar"),
        ("Resume link", "https://… (optional)"),
    ]
    y = 90
    for label, val in fields:
        d.text((x0 + 12, y), label, fill=hex_rgb(MUTED), font=load_font(12))
        draw_rounded_rect(d, [x0 + 12, y + 18, x1 - 12, y + 52], 10, hex_rgb(LINKEDIN_NAV))
        d.text((x0 + 22, y + 30), val, fill=hex_rgb(INK), font=load_font(13))
        y += 72
    d.text((x0 + 12, y), "Message template", fill=hex_rgb(MUTED), font=load_font(12))
    draw_rounded_rect(d, [x0 + 12, y + 18, x1 - 12, y + 200], 10, hex_rgb(LINKEDIN_NAV))
    template = (
        "Hi {first_name},\n\n"
        "I'm exploring SDE roles and would value\n"
        "a brief conversation if timing works.\n\n"
        "Thank you,\n{your_name}"
    )
    ty = y + 30
    for line in template.split("\n"):
        d.text((x0 + 22, ty), line, fill=hex_rgb(INK_SOFT), font=load_font(12))
        ty += 22
    draw_rounded_rect(d, [x0 + 12, 520, x1 - 12, 560], 10, hex_rgb(TEAL))
    d.text((x0 + 120, 532), "Save settings", fill=(255, 255, 255), font=load_font(14, True))
    d.text((x0 + 12, 580), "Data stays on your device · Export available", fill=hex_rgb(MUTED), font=load_font(11))
    img.save(path, "PNG", optimize=True)


def screenshot_live(path: Path):
    img = Image.new("RGB", (1280, 800), hex_rgb(PAPER))
    draw_linkedin_chrome(img, 400)
    x0, _, x1, _ = draw_panel_frame(img, 400)
    d = ImageDraw.Draw(img)
    paste_icon(img, (x0 + 12, 20), 44)
    d.text((x0 + 64, 22), "Relay", fill=hex_rgb(INK), font=load_font(20, True))
    draw_rounded_rect(d, [x0 + 12, 76, x1 - 12, 144], 12, hex_rgb("#f8e4e1"))
    d.ellipse([x0 + 24, 96, x0 + 36, 108], fill=(180, 35, 24))
    d.text((x0 + 44, 92), "LIVE · Sends for real", fill=(180, 35, 24), font=load_font(11, True))
    d.text((x0 + 24, 112), "User-started · caps enforced", fill=hex_rgb(INK), font=load_font(14, True))
    d.text((x0 + 12, 168), "Message queue", fill=hex_rgb(INK), font=load_font(13, True))
    for i, name in enumerate(["Priya N. · TA", "James L. · Recruiter", "Sam T. · EM"]):
        by = 192 + i * 72
        draw_rounded_rect(d, [x0 + 12, by, x1 - 12, by + 58], 12, hex_rgb(LINKEDIN_NAV))
        d.text((x0 + 22, by + 12), name, fill=hex_rgb(INK), font=load_font(13, True))
        d.text((x0 + 22, by + 32), "Personalized intro · ready", fill=hex_rgb(MUTED), font=load_font(11))
        draw_rounded_rect(d, [x1 - 100, by + 14, x1 - 22, by + 44], 8, hex_rgb(TEAL))
        d.text((x1 - 88, by + 22), "Send", fill=(255, 255, 255), font=load_font(12, True))
    img.save(path, "PNG", optimize=True)


def screenshot_find(path: Path):
    img = Image.new("RGB", (1280, 800), hex_rgb(PAPER))
    draw_linkedin_chrome(img, 400)
    x0, _, x1, _ = draw_panel_frame(img, 400)
    d = ImageDraw.Draw(img)
    paste_icon(img, (x0 + 12, 20), 44)
    d.text((x0 + 64, 28), "Find · Connect", fill=hex_rgb(INK), font=load_font(20, True))
    d.text((x0 + 12, 82), "Hiring leads for SDE / intern roles", fill=hex_rgb(MUTED), font=load_font(12))
    queries = [
        "Talent Acquisition software engineer",
        "Technical Recruiter SDE",
        "Engineering Manager hiring",
    ]
    y = 110
    for q in queries:
        draw_rounded_rect(d, [x0 + 12, y, x1 - 12, y + 36], 8, hex_rgb("#e6f3ef"))
        d.text((x0 + 20, y + 10), q, fill=hex_rgb(TEAL_DEEP), font=load_font(11))
        y += 44
    d.text((x0 + 12, 260), "Queued to connect", fill=hex_rgb(INK), font=load_font(13, True))
    for i in range(4):
        by = 284 + i * 52
        draw_rounded_rect(d, [x0 + 12, by, x1 - 12, by + 40], 10, hex_rgb(LINKEDIN_NAV))
        d.text((x0 + 22, by + 12), f"Lead #{i + 1} · queued", fill=hex_rgb(INK_SOFT), font=load_font(12))
    d.text((x0 + 12, 520), "7 / 15 connects used today", fill=hex_rgb(TEAL), font=load_font(13, True))
    img.save(path, "PNG", optimize=True)


def promo_tile(size: tuple[int, int], path: Path, headline: str, sub: str, wide: bool = False):
    w, h = size
    img = Image.new("RGB", size, hex_rgb(PAPER))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, h], fill=hex_rgb(PAPER))
    d.rectangle([0, h - 6, w, h], fill=hex_rgb(TEAL))
    d.ellipse([-w * 0.15, -h * 0.3, w * 0.55, h * 0.9], fill=hex_rgb("#dceee9"))
    icon_size = 96 if wide else 72
    paste_icon(img, (40 if wide else 24, (h - icon_size) // 2 - 10), icon_size)
    tx = 160 if wide else 110
    ty = (h // 2) - (36 if wide else 28)
    d.text((tx, ty), headline, fill=hex_rgb(INK), font=load_font(28 if wide else 22, True))
    d.text((tx, ty + (38 if wide else 30)), sub, fill=hex_rgb(TEAL), font=load_font(16 if wide else 13))
    if wide:
        d.text((tx, ty + 78), "Side panel · dry-run · local data · daily caps", fill=hex_rgb(MUTED), font=load_font(14))
        d.text((40, h - 36), "Software engineering job search on LinkedIn", fill=hex_rgb(INK_SOFT), font=load_font(13))
    img.save(path, "PNG", optimize=True)


def main():
    screenshot_daily(OUT / "screenshot-01-daily-workflow.png")
    screenshot_calendar(OUT / "screenshot-02-daily-report.png")
    screenshot_settings(OUT / "screenshot-03-settings.png")
    screenshot_live(OUT / "screenshot-04-live-mode.png")
    screenshot_find(OUT / "screenshot-05-find-connect.png")
    promo_tile((440, 280), OUT / "promo-small-440x280.png", "Relay", "SDE job outreach", wide=False)
    promo_tile((1400, 560), OUT / "promo-marquee-1400x560.png", "Relay by DevKartikey", "LinkedIn side panel for software engineers", wide=True)
    print("Wrote assets to", OUT)
    for p in sorted(OUT.glob("*.png")):
        im = Image.open(p)
        print(f"  {p.name}\t{im.size[0]}x{im.size[1]}")


if __name__ == "__main__":
    main()