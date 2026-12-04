# Publish Relay on the Chrome Web Store

Normal users **cannot** install from a zip reliably. Chrome requires the **Chrome Web Store** for one-click **Add to Chrome**.

## 1) One-time developer account

1. Open [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
2. Pay the one-time **$5** registration fee
3. Accept the developer agreement

## 2) Upload package

Use this zip (manifest at the root — already prepared):

```text
waitlist/relay-chrome-store.zip
```

Rebuild anytime:

```bash
cd "/home/kartikey-tandon/Desktop/Old Laptop Dumps/practice_projects/linkedinscript"
python3 - <<'PY'
import zipfile
from pathlib import Path
ext, out = Path('extension'), Path('waitlist/relay-chrome-store.zip')
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:
    for p in sorted(ext.rglob('*')):
        if p.is_file() and p.name != '.DS_Store':
            zf.write(p, p.relative_to(ext).as_posix())
print('wrote', out)
PY
```

Dashboard → **New item** → upload `relay-chrome-store.zip`.

## 3) Store listing (required)

| Field | Suggested |
|--------|-----------|
| Name | Relay by DevKartikey |
| Summary | LinkedIn outreach side panel for software engineering job search |
| Category | Productivity |
| Language | English |
| Privacy policy URL | `https://relay.devkartikey.com/privacy.html` |
| Detailed description | Copy from `waitlist/store-listing-copy.txt` (includes LinkedIn disclaimer) |
| Single purpose | See `store-listing-copy.txt` |

**Screenshots** (at least 1; ideally 1280×800):
- Side panel on LinkedIn (Daily / Message)
- Daily report calendar
- Settings

**Icon:** already in the package (`icons/icon128.png`).

## 4) Privacy practices tab (required before submit)

Google blocks publish until each permission has a **justification**, **single purpose** is filled, data usage is certified, and the **publisher contact email** is verified.

Copy-paste text for every field:

```text
waitlist/chrome-store-privacy-practices.txt
```

Then check **certify data usage complies with Developer Program Policies** on that tab.

**Settings (account):** add `sayhello@relay.devkartikey.com` (or your real inbox) → verify via Google’s email link.

Be honest in the questionnaire:

- Data is stored **locally** in `chrome.storage.local`
- No remote Relay server collects outreach data
- Host permission is for `linkedin.com` only, to run features the user starts
- Not selling data

## 5) Visibility

- **Unlisted** — good for soft launch (only people with the link can install)
- **Public** — searchable on the Store

Submit for review (often a few days).

## 6) After approval

You get a URL like:

```text
https://chromewebstore.google.com/detail/relay-by-devkartikey/XXXXXXXX
```

1. In `waitlist/index.html`, set `CHROME_STORE_URL` at the top of the `<script>` block to that URL
2. Redeploy the site (Add to Chrome buttons wire automatically when the URL is non-empty)

Users then click **Add to Chrome** — no zip, no Developer mode.

## 7) Upload file for dashboard

Upload **`waitlist/relay-chrome-store.zip`** or **`dist/relay-chrome-store.zip`** (rebuilt at v1.0.4). Manifest must be at zip root — not inside an `extension/` folder.

**Website deploy:** publish the `dist/` folder (same build as Netlify `publish = "dist"`).
