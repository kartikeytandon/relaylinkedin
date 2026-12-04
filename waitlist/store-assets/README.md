# Chrome Web Store images

Generated assets live in **`output/`**.

Regenerate:

```bash
python3 waitlist/store-assets/generate_store_images.py
```

## Upload mapping

| Dashboard field | File |
|-----------------|------|
| **Screenshots** (upload all 5, or at least #01) | `output/screenshot-01-daily-workflow.png` … `screenshot-05-find-connect.png` |
| **Small promo tile** (440×280) | `output/promo-small-440x280.png` |
| **Marquee promo tile** (optional, 1400×560) | `output/promo-marquee-1400x560.png` |

Format: 24-bit PNG, no transparency (Chrome requirement).

Screenshots are **marketing mockups** (LinkedIn-like feed + Relay panel). For stronger review trust, you can replace any shot later with real captures from your machine (`1280×800`).