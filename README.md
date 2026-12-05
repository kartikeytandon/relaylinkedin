# Relay by DevKartikey

LinkedIn outreach as a Chrome Side Panel (`extension/`), plus the original Selenium CLI (`linkedin_outreach.py`) and waitlist.

Preferred path: install **Relay** from the [Chrome Web Store](https://chromewebstore.google.com/detail/phpihhnkcmphncdgeoakcpellibeomdi).

---

## 0) Chrome extension — Relay v1.0.4

All operations live in a Side Panel next to LinkedIn — no remote-debugging Chrome, no Python for the daily loop.

### Default limits (locked)

| Action | Cap |
|--------|-----|
| Connects / day | **15** |
| Messages / day | **20** |
| Follow-up | **Off** for this launch |

Caps cannot be raised unless Admin is unlocked with the local admin flag on that machine.

### Install

1. Open the [Chrome Web Store listing](https://chromewebstore.google.com/detail/phpihhnkcmphncdgeoakcpellibeomdi) → **Add to Chrome**
2. Pin **Relay by DevKartikey**
3. Open [linkedin.com](https://www.linkedin.com) and log in
4. Click the extension icon → Side Panel opens beside the tab

**Developers:** load unpacked from the `extension/` folder via `chrome://extensions` (Developer mode).

### Use

- Default is **Dry-run** (Live off). Run **Check** or **Message** once and watch the log.
- Flip **Live** only when you are ready to send.
- Buttons: **Daily** (check → message → find → connect), Check, Message, Connect, Find, Stop.
- **Daily report**: month calendar of connects / messages / accepts.
- **Settings**: name, optional resume link, message template (+ Export data).
- Keep the **Relay panel open** while a job runs (keeps Chrome’s worker awake during pauses).
- People DB is in `chrome.storage.local`. Does **not** auto-import Python `outreach.db`.

### Admin (hidden — maintainers only)

The Admin section is **not visible** by default. To open it on a machine you control:

1. Click the Relay **logo** 7 times quickly (within ~4s).
2. Enter flag `relay-admin-local` → Unlock.
3. Edit caps / push config as needed. **Lock & hide** closes it again.

Do not share the logo gesture or flag with end users.

Chrome Web Store package: `waitlist/relay-chrome-store.zip` · listing copy: `waitlist/store-listing-copy.txt` · steps: `PUBLISH_CHROME_STORE.md`

---

## 1) Landing page

Simple download page (same theme as the extension). Serves a zip of `extension/`.

```bash
cd "~/Desktop/Old Laptop Dumps/practice_projects/linkedinscript"
python3 -u waitlist/server.py
```

Open: [http://127.0.0.1:8765/](http://127.0.0.1:8765/)  
Download: [http://127.0.0.1:8765/relay-extension.zip](http://127.0.0.1:8765/relay-extension.zip)

---

## 2) Outreach CLI (Selenium) — optional / legacy

### Setup (once)

```bash
cd "~/Desktop/Old Laptop Dumps/practice_projects/linkedinscript"
python3 -m venv .venv
source .venv/bin/activate
pip install selenium
```

Edit CONFIG in `linkedin_outreach.py` (`YOUR_NAME`, message text).

### Every session: start Chrome with debugging

```bash
cd "~/Desktop/Old Laptop Dumps/practice_projects/linkedinscript"
google-chrome --remote-debugging-port=9222 --user-data-dir="$PWD/chrome_profile"
```

Log into LinkedIn in that window. Leave it open.

```bash
source .venv/bin/activate
python linkedin_outreach.py status
python linkedin_outreach.py daily --attach --live
```
