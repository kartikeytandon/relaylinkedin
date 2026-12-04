#!/usr/bin/env python3
"""
LinkedIn outreach pipeline (Selenium): find -> connect -> check -> message -> follow up.

READ THIS FIRST
- Everything is a DRY RUN unless you pass --live. A dry run does all the
  clicking up to (but not including) the final Send, so you can verify it.
- LinkedIn changes its HTML constantly. This was NOT tested against the live
  site, so expect some selectors to break. Always dry-run first.

SETUP (recommended: real Chrome + --attach; Google sign-in works)
    # Newer Chrome refuses debugging on the default profile, so use a dedicated dir:
    pkill -f '/opt/google/chrome/chrome' || true
    google-chrome --remote-debugging-port=9222 --user-data-dir="$PWD/chrome_profile"
    # In that window: open LinkedIn, log in once (Google OK). Keep it open.
    # Other terminal:
    python linkedin_outreach.py daily --attach          # dry run
    python linkedin_outreach.py daily --attach --live

    # Alternate: Selenium launches its own Chrome (Google sign-in usually blocked)
    python linkedin_outreach.py login
    python linkedin_outreach.py daily

COMMANDS
    login      open dedicated Chrome so you can log in (saved in ./chrome_profile)
    find       search recent hiring posts, queue the authors
    add URL..  queue profile URLs by hand (e.g. from "Meet the hiring team")
    connect    send connection requests to queued people (daily cap)
    check      detect acceptances + import recent/manual connections (last week)
    message    message recent connections not yet messaged (see --messages)
    followup   ONE follow-up to people who haven't replied after N days
    daily      check -> message -> followup -> find (if queue low) -> connect
    status     counts + today's usage
    export     dump everything to outreach_export.csv (import into Google Sheets)

Options: --live, --limit N, --messages N (daily message cap for this run),
         --attach [HOST:PORT] (default 127.0.0.1:9222)
"""
import argparse
import csv
import os
import random
import re
import sqlite3
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urlsplit, urlunsplit

from selenium import webdriver
from selenium.common.exceptions import (NoSuchElementException,
                                        TimeoutException, WebDriverException)
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

# ============================== CONFIG ======================================
YOUR_NAME = ""

# Post search — used to discover companies that are hiring (not the final targets).
SEARCH_QUERIES = [
    "hiring SDE intern",
    "hiring software engineer intern",
    "hiring SWE fresher",
    "hiring junior software engineer",
    "hiring backend engineer fresher",
    "we are hiring SDE",
]

# People search — PRIMARY targets (TA / EM / leads who can refer).
PEOPLE_QUERIES = [
    "Talent Acquisition software engineer",
    "Technical Recruiter SDE",
    "University Recruiter software",
    "Campus Recruiter engineer",
    "Engineering Manager hiring",
    "Tech Lead software engineer",
    "Hiring Manager software engineer",
    "HR Recruiter fresher software",
    "People Partner engineering",
]

# When we learn a company is hiring, search these roles there.
COMPANY_ROLE_QUERIES = [
    "Talent Acquisition",
    "Technical Recruiter",
    "Engineering Manager",
    "Tech Lead",
    "Hiring Manager",
]

# Headline must match at least one (case-insensitive) to be worth connecting.
TARGET_TITLE_KEYWORDS = [
    "talent acquisition", "technical recruiter", "recruiter", "university recruiter",
    "campus recruiter", "sourcer", "talent partner", "people partner",
    "hr business partner", "human resources", "hiring manager",
    "engineering manager", "eng manager", "engineering lead", "tech lead",
    "technical lead", "team lead", "software engineering manager",
    "director of engineering", "head of engineering", "vp engineering",
    "cto", "founder", "co-founder", "staff engineer", "principal engineer",
    "senior software", "senior sde", "sde 2", "sde-2", "sde ii",
]

# Demote / skip content-farm / non-decision-makers.
SKIP_TITLE_KEYWORDS = [
    "job alert", "jobs update", "vacancy alert", "daily jobs", "job opening bot",
    "open to work", "actively looking", "seeking opportunities",
    "content creator", "linkedin top voice",
]

MIN_SCORE_TO_CONNECT = 3
MAX_CONNECTS_PER_COMPANY = 4
MAX_COMPANIES_FROM_POSTS = 8

# No emoji in templates: chromedriver can't type non-BMP characters.
RESUME_LINK = ""

MESSAGE_TEMPLATE = """Hi {first_name},

I hope you're doing well. I'm reaching out to explore opportunities and would value a brief conversation if the timing works.

If there are any relevant openings on your team — or someone you could point me to — I'd really appreciate it.

Thank you for your time.
{your_name}"""

FOLLOWUP_TEMPLATE = """Hi {first_name}, just a quick follow-up on my earlier note. No worries if the timing isn't right — thanks either way.

{your_name}"""

MAX_CONNECTS_PER_DAY = 15
# Change this (or pass --messages N) to control how many people get messaged per day.
MAX_MESSAGES_PER_DAY = 20
MAX_FOLLOWUPS_PER_DAY = 10
FOLLOWUP_AFTER_DAYS = 6          # one follow-up only, never more
# Only message people whose connection was accepted within this many days
# (covers script invites + manual LinkedIn connects that show up as recent).
MESSAGE_RECENT_DAYS = 7
# How many top rows of "Recently added" to treat as last-week candidates for import.
RECENT_CONNECTIONS_SCAN = 60
MIN_DELAY, MAX_DELAY = 25, 70    # seconds between profile actions
# ============================================================================

BASE = Path(__file__).resolve().parent
DB_PATH = BASE / "outreach.db"
PROFILE_DIR = BASE / "chrome_profile"
CONNECTIONS_URL = (
    "https://www.linkedin.com/mynetwork/invite-connect/connections/"
    "?sortType=RECENTLY_ADDED"
)
DEFAULT_ATTACH = "127.0.0.1:9222"

SCHEMA = """
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  source TEXT,
  company TEXT,
  score INTEGER,
  added_at TEXT,
  requested_at TEXT,
  accepted_at TEXT,
  messaged_at TEXT,
  followed_up_at TEXT,
  notes TEXT
);
"""
# status: queued, requested, connected, messaged, followed_up, replied, failed, skipped

# --- XPaths (the fragile part: fix here when LinkedIn changes things) -------
LINK_XP = "//a[contains(@href,'/in/') and not(ancestor::header) and not(ancestor::nav)]"
# "..." overflow menu on profiles where Follow is primary and Connect is nested
MORE_XPATHS = [
    "//main//button[@aria-label='More actions']",
    "//main//button[contains(@aria-label,'More actions')]",
    "//main//button[contains(@aria-label,'More')]",
    "//main//button[normalize-space()='More']",
    "//main//*[@role='button'][normalize-space()='More']",
    "//main//button[contains(@class,'artdeco-dropdown__trigger')]",
    "//main//button[.//li-icon[@type='overflow-web-ios-small'] or .//*[@data-test-icon='overflow-web-ios-small']]",
]
# Connect inside the opened "..." dropdown (not only role=menu)
MENU_CONNECT_XPATHS = [
    "//div[contains(@class,'artdeco-dropdown__content')]//span[normalize-space()='Connect']/ancestor::*[self::div or self::li or @role='menuitem' or @role='button'][1]",
    "//div[contains(@class,'artdeco-dropdown__content')]//*[normalize-space()='Connect']",
    "//*[@role='menu']//*[@role='menuitem'][normalize-space()='Connect' or contains(@aria-label,'to connect')]",
    "//*[@role='menu']//*[normalize-space()='Connect']",
    "//div[contains(@class,'artdeco-dropdown__content')]//*[contains(@aria-label,'Invite') and contains(@aria-label,'connect')]",
    "//div[contains(@class,'artdeco-dropdown__content')]//a[contains(@href,'custom-invite')]",
]
TOP_CONNECT_XPATHS = [
    "//main//button[normalize-space()='Connect']",
    "//main//button[contains(@aria-label,'to connect')]",
    "//main//button[contains(@aria-label,'Invite') and contains(@aria-label,'connect')]",
    "//main//a[contains(@href,'custom-invite')]",
]
SEND_INVITE_XPATHS = [
    "//button[@aria-label='Send without a note']",
    "//button[normalize-space()='Send without a note']",
    "//*[@role='button'][normalize-space()='Send without a note']",
    "//a[@aria-label='Send without a note' or normalize-space()='Send without a note']",
    "//button[@aria-label='Send invitation']",
    "//*[self::button or self::a or @role='button'][normalize-space()='Send invitation']",
    "//*[@role='dialog']//*[self::button or self::a or @role='button']"
    "[normalize-space()='Send' or normalize-space()='Send now' or contains(@aria-label,'Send')]",
]
PENDING_XPATHS = [
    "//main//*[self::button or self::a or @role='button'][contains(@aria-label,'Pending')]",
    "//main//*[self::button or self::a or @role='button'][normalize-space()='Pending']",
]
MESSAGE_XPATHS = [
    "//main//a[contains(@href,'messaging/compose') and normalize-space()='Message']",
    "//main//a[contains(@href,'messaging/compose')]",
    "//main//button[normalize-space()='Message']",
    "//main//a[normalize-space()='Message']",
    "//main//*[self::button or self::a][contains(@aria-label,'Message')]",
]
TEXTBOX_XP = "//div[@role='textbox' and @contenteditable='true']"
SEND_MSG_XPATHS = [
    "//button[contains(@class,'msg-form__send-button')]",
    "//button[contains(@aria-label,'Send') and not(contains(@aria-label,'without'))]",
    "//button[normalize-space()='Send']",
]
SENDER_NAME_XP = "//*[contains(@class,'msg-s-message-group__name')]"
# ----------------------------------------------------------------------------

SELECT_ALL = Keys.COMMAND if sys.platform == "darwin" else Keys.CONTROL
TITLES = {"dr", "mr", "ms", "mrs", "prof"}


class Stop(Exception):
    """Raised when LinkedIn shows a checkpoint/limit page. Abort everything."""


# ----------------------------- small helpers --------------------------------
def now():
    return datetime.now().isoformat(timespec="seconds")


def today():
    return date.today().isoformat()


def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    cols = {r[1] for r in con.execute("PRAGMA table_info(people)")}
    if "company" not in cols:
        con.execute("ALTER TABLE people ADD COLUMN company TEXT")
    if "score" not in cols:
        con.execute("ALTER TABLE people ADD COLUMN score INTEGER")
    con.commit()
    return con


def score_headline(text: str) -> int:
    """Higher = better referral target. < MIN_SCORE_TO_CONNECT → skip."""
    t = (text or "").lower()
    score = 0
    for kw in TARGET_TITLE_KEYWORDS:
        if kw in t:
            score += 3
    for kw in SKIP_TITLE_KEYWORDS:
        if kw in t:
            score -= 5
    # Soft signal: works at a named company
    if re.search(r"\bat\s+[A-Za-z]", t) or " @ " in t:
        score += 1
    if any(x in t for x in ("hiring", "we're hiring", "open role", "openings")):
        score += 1
    return score


def extract_company(text: str) -> str | None:
    """Best-effort company from headline / top card ('Role at Company')."""
    if not text:
        return None
    line = text.split("\n")[0] if "\n" in text else text
    # Prefer the headline chunk after name
    chunks = re.split(r"[|\n·•]", text)
    blob = " ".join(chunks[:6])
    m = re.search(
        r"\b(?:at|@)\s+([A-Z][A-Za-z0-9&.''\-\s]{1,50}?)(?=\s*[|\n·•]|$)",
        blob,
    )
    if not m:
        m = re.search(
            r"\bat\s+([A-Z][A-Za-z0-9&.''\-\s]{1,50}?)(?=\s*[|\n·•]|$)",
            text[:400],
        )
    if not m:
        return None
    company = re.sub(r"\s+", " ", m.group(1)).strip(" .,|-")
    if len(company) < 2 or company.lower() in {"linkedin", "the", "a"}:
        return None
    return company[:80]


def company_connect_count(con, company: str) -> int:
    if not company:
        return 0
    return con.execute(
        "SELECT COUNT(*) FROM people WHERE company=? AND status IN "
        "('requested','connected','messaged','followed_up')",
        (company,),
    ).fetchone()[0]


def queue_profile(con, url, name=None, source="", company=None, score=None):
    u = clean_url(url)
    if not u:
        return 0
    cur = con.execute(
        "INSERT OR IGNORE INTO people (url, name, source, company, score, added_at) "
        "VALUES (?,?,?,?,?,?)",
        (u, name, source, company, score, now()),
    )
    if not cur.rowcount and (company is not None or score is not None or name):
        con.execute(
            "UPDATE people SET "
            "company=COALESCE(?, company), score=COALESCE(?, score), "
            "name=COALESCE(?, name) WHERE url=? AND status='queued'",
            (company, score, name, u),
        )
    return cur.rowcount


_amplified_companies: set[str] = set()


def update(con, pid, **fields):
    fields = {k: v for k, v in fields.items() if v is not None}
    if fields:
        sets = ", ".join(f"{k}=?" for k in fields)
        con.execute(f"UPDATE people SET {sets} WHERE id=?", (*fields.values(), pid))
        con.commit()


def done_today(con, col):
    return con.execute(
        f"SELECT COUNT(*) FROM people WHERE date({col}) = ?", (today(),)
    ).fetchone()[0]


def clean_url(u):
    m = re.search(r"linkedin\.com/in/([^/?#]+)", u or "")
    return f"https://www.linkedin.com/in/{m.group(1)}/" if m else None


def first_name(full):
    parts = [re.sub(r"[^\w'-]", "", p) for p in full.split()]
    parts = [p for p in parts if p and p.lower() not in TITLES]
    if not parts:
        return ""
    p = parts[0]
    return p.title() if p.isupper() or p.islower() else p


def tiny():
    time.sleep(random.uniform(0.8, 2.0))


def pause(lo=MIN_DELAY, hi=MAX_DELAY):
    t = random.uniform(lo, hi)
    print(f"    ... waiting {t:.0f}s")
    time.sleep(t)


# ------------------------------ browser layer -------------------------------
def clear_profile_locks():
    """Remove stale Singleton* files so a previous crash doesn't spawn extra windows."""
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    for name in ("SingletonLock", "SingletonCookie", "SingletonSocket", "DevToolsActivePort"):
        p = PROFILE_DIR / name
        try:
            p.unlink(missing_ok=True)
        except OSError as e:
            print(f"WARNING: could not remove {p}: {e}")


def make_driver(attach=None):
    """If attach is set (e.g. 127.0.0.1:9222), control an already-running Chrome."""
    opts = webdriver.ChromeOptions()
    if attach:
        opts.add_experimental_option("debuggerAddress", attach)
        print(f"Attaching to existing Chrome at {attach}")
        try:
            return webdriver.Chrome(options=opts)
        except WebDriverException as e:
            raise SystemExit(
                f"Could not attach to Chrome at {attach}.\n\n"
                "Do this:\n"
                "  1) Quit Chrome:  pkill -f '/opt/google/chrome/chrome' || true\n"
                "  2) Start with a NON-default profile (required by Chrome):\n"
                '       google-chrome --remote-debugging-port=9222 '
                '--user-data-dir="$PWD/chrome_profile"\n'
                "  3) Log into LinkedIn in that window, then re-run with --attach\n"
                f"\nOriginal error: {e}"
            ) from None

    if hasattr(os, "geteuid") and os.geteuid() == 0:
        print("WARNING: running as root makes Chrome unstable (black windows / freezes).")
        print("         Prefer: exit root, then  sudo chown -R $USER:$USER chrome_profile outreach.db")
    clear_profile_locks()
    opts.add_argument(f"--user-data-dir={PROFILE_DIR}")
    opts.add_argument("--profile-directory=Default")
    opts.add_argument("--window-size=1280,900")
    opts.add_argument("--lang=en-US")
    opts.add_argument("--no-first-run")
    opts.add_argument("--no-default-browser-check")
    opts.add_argument("--disable-session-crashed-bubble")
    opts.add_argument("--disable-restore-session-state")
    opts.add_argument("--remote-debugging-port=0")  # avoid port clashes between runs
    # Wayland + Selenium often paints a black window and hangs the compositor.
    opts.add_argument("--ozone-platform=x11")
    opts.add_argument("--disable-gpu")
    opts.add_argument("--disable-dev-shm-usage")
    opts.add_experimental_option("excludeSwitches", ["enable-automation", "enable-logging"])
    # Chrome refuses to start as root without --no-sandbox.
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        opts.add_argument("--no-sandbox")
    return webdriver.Chrome(options=opts)  # Selenium 4.6+ fetches the driver itself


def guard(driver):
    """Abort immediately if LinkedIn is challenging us or we hit a limit."""
    url = driver.current_url.lower()
    try:
        text = driver.find_element(By.TAG_NAME, "body").text[:3000].lower()
    except WebDriverException:
        text = ""
    bad_url = any(k in url for k in ("checkpoint", "challenge", "authwall", "/login", "/uas/"))
    bad_text = any(k in text for k in (
        "unusual activity", "temporarily restricted", "security verification",
        "weekly invitation limit", "verify you're a human"))
    if bad_url or bad_text:
        raise Stop(f"LinkedIn is showing a checkpoint/limit/login page ({driver.current_url}). "
                   "Do NOT retry today. Wait a few days before running again.")


def go(driver, url):
    driver.get(url)
    try:
        WebDriverWait(driver, 20).until(EC.presence_of_element_located((By.TAG_NAME, "main")))
    except TimeoutException:
        pass
    tiny()
    guard(driver)


def first_visible(driver, xpaths, timeout=4):
    end = time.time() + timeout
    while time.time() < end:
        for xp in xpaths:
            for el in driver.find_elements(By.XPATH, xp):
                try:
                    if el.is_displayed() and el.is_enabled():
                        return el
                except WebDriverException:
                    pass
        time.sleep(0.3)
    return None


def click(driver, el):
    driver.execute_script("arguments[0].scrollIntoView({block:'center'});", el)
    tiny()
    el.click()


def esc(driver):
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()


def get_name(driver):
    # New LinkedIn often has no <h1>; name is the first segment of the top card.
    for xp in ("//main//h1", "//h1", "//*[@data-anonymize='person-name']"):
        try:
            t = driver.find_element(By.XPATH, xp).text.strip()
            if t:
                return t.split("\n")[0].strip()
        except NoSuchElementException:
            pass
    try:
        top = driver.find_element(By.TAG_NAME, "main").text.strip()
        if top:
            # e.g. "vaibhav sable | He/Him | · 1st | AI Engineer | ..."
            candidate = top.split("|", 1)[0].split("\n", 1)[0].strip()
            if candidate:
                return candidate
    except NoSuchElementException:
        pass
    # Document title: "(1) vaibhav sable | LinkedIn"
    title = (driver.title or "").strip()
    title = re.sub(r"^\(\d+\)\s*", "", title)
    title = re.sub(r"\s*\|\s*LinkedIn\s*$", "", title, flags=re.I).strip()
    return title.split("\n", 1)[0].strip()


def top_card_text(driver):
    try:
        return driver.find_element(By.TAG_NAME, "main").text[:900]
    except NoSuchElementException:
        return ""


def collect_links(driver, scrolls=4):
    links = {}
    for _ in range(scrolls):
        els = driver.find_elements(By.XPATH, LINK_XP)
        for el in els:
            try:
                u = clean_url(el.get_attribute("href"))
                if u and (u not in links or not links[u]):
                    links[u] = el.text.strip().split("\n")[0]
            except WebDriverException:
                continue
        if els:
            try:
                driver.execute_script("arguments[0].scrollIntoView({block:'end'});", els[-1])
            except WebDriverException:
                pass
        time.sleep(random.uniform(1.5, 3.0))
    return links


# ------------------------------- messaging ----------------------------------
def compose_url_from_href(href):
    """Open full Messaging compose (overlay often has no usable textbox)."""
    if not href:
        return None
    parts = urlsplit(href)
    q = {k: v[0] for k, v in parse_qs(parts.query).items()}
    q.pop("interop", None)  # drop msgOverlay
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(q), ""))


def open_thread(driver):
    btn = first_visible(driver, MESSAGE_XPATHS, 5)
    if not btn:
        return None
    href = btn.get_attribute("href") or ""
    compose = compose_url_from_href(href) if "messaging/compose" in href else None
    if compose:
        go(driver, compose)
    else:
        try:
            click(driver, btn)
        except WebDriverException:
            driver.execute_script("arguments[0].click();", btn)
        tiny()
    return first_visible(driver, [
        TEXTBOX_XP,
        "//div[@role='textbox' and @contenteditable='true' and contains(@aria-label,'message')]",
        "//div[contains(@class,'msg-form__contenteditable')]",
    ], 10)


def type_into(driver, box, text):
    box.click()
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if line:
            box.send_keys(line)
        if i < len(lines) - 1:  # plain Enter would send, Shift+Enter is a newline
            ActionChains(driver).key_down(Keys.SHIFT).send_keys(Keys.ENTER).key_up(Keys.SHIFT).perform()


def send_in_thread(driver, box, text, live):
    """Type the message; send only if live. Returns True if it looks sent/OK."""
    type_into(driver, box, text)
    tiny()
    if not live:
        time.sleep(2)
        box.send_keys(SELECT_ALL, "a")
        box.send_keys(Keys.DELETE)
        return True
    send = first_visible(driver, SEND_MSG_XPATHS, 4)
    if not send:
        return False
    click(driver, send)
    time.sleep(2.5)
    guard(driver)
    box2 = first_visible(driver, [TEXTBOX_XP], 3)
    still_there = bool(box2 and text[:15] in box2.text)
    return not still_there


def thread_senders(driver, wait=6):
    end = time.time() + wait
    while time.time() < end:
        names = {e.text.strip() for e in driver.find_elements(By.XPATH, SENDER_NAME_XP) if e.text.strip()}
        if names:
            return names
        time.sleep(0.5)
    return set()


# --------------------------------- steps ------------------------------------
def people_search_url(keywords: str) -> str:
    return ("https://www.linkedin.com/search/results/people/?keywords="
            + quote(keywords) + "&origin=GLOBAL_SEARCH_HEADER")


def run_find(driver, con, live, limit):
    """Queue high-signal people: TA / EM / leads, then amplify at hiring companies."""
    per_query = limit or 12
    added = 0

    # 1) Direct people search for referral targets
    for q in PEOPLE_QUERIES:
        print(f"[find:people] {q}")
        go(driver, people_search_url(q))
        links = collect_links(driver, 4)
        for u, name in list(links.items())[:per_query]:
            added += queue_profile(con, u, name=name, source=f"people: {q}")
        con.commit()
        pause(8, 18)

    # 2) Discover hiring companies from posts → search people AT those companies
    companies = []
    for q in SEARCH_QUERIES:
        url = ("https://www.linkedin.com/search/results/content/?keywords=" + quote(q) +
               "&datePosted=%22past-24h%22&sortBy=%22date_posted%22")
        print(f"[find:posts] {q}")
        go(driver, url)
        try:
            body = driver.find_element(By.TAG_NAME, "main").text
        except NoSuchElementException:
            body = ""
        for m in re.finditer(
            r"(?:at|@|join(?:ing)?)\s+([A-Z][A-Za-z0-9&.''\-]{1,40}(?:\s+[A-Z][A-Za-z0-9&.''\-]{0,20}){0,3})",
            body,
        ):
            company = re.sub(r"\s+", " ", m.group(1)).strip(" .,|-")
            low = company.lower()
            if (low in {c.lower() for c in companies} or len(company) < 3
                    or low in {"linkedin", "the", "our", "hiring", "software", "engineer"}):
                continue
            companies.append(company)
            if len(companies) >= MAX_COMPANIES_FROM_POSTS:
                break
        # Queue a few post authors only as low-priority; scored/skipped on connect
        for u, name in list(collect_links(driver, 3).items())[:5]:
            added += queue_profile(con, u, name=name, source=f"post-author: {q}", score=0)
        con.commit()
        pause(6, 14)
        if len(companies) >= MAX_COMPANIES_FROM_POSTS:
            break

    print(f"[find] hiring companies spotted: {companies or 'none'}")
    for company in companies:
        for role in COMPANY_ROLE_QUERIES:
            q = f'{role} "{company}"'
            print(f"[find:company] {q}")
            go(driver, people_search_url(q))
            links = collect_links(driver, 3)
            for u, name in list(links.items())[: max(3, MAX_CONNECTS_PER_COMPANY)]:
                added += queue_profile(
                    con, u, name=name, source=f"company: {company} / {role}", company=company
                )
            con.commit()
            pause(7, 16)

    print(f"[find] queued {added} new profiles (targets: TA/EM/leads + hiring companies).")
    print(f"       Review: python {Path(__file__).name} export")


def run_connect(driver, con, live, limit):
    left = MAX_CONNECTS_PER_DAY - done_today(con, "requested_at")
    n = min(left, limit) if limit else left
    if n <= 0:
        print("[connect] daily cap reached.")
        return
    # Prefer higher score / company-sourced rows first
    rows = con.execute(
        "SELECT * FROM people WHERE status='queued' "
        "ORDER BY COALESCE(score, 0) DESC, id LIMIT ?",
        (n * 3,),  # oversample; skips won't burn the whole day
    ).fetchall()
    sent = 0
    for i, row in enumerate(rows):
        if sent >= n:
            break
        print(f"[connect] {row['url']}")
        status, name, note, company, score = connect_one(driver, row, live, con)
        print(f"    -> {status or 'dry-run'} {('(' + note + ')') if note else ''}")
        if status:
            update(
                con,
                row["id"],
                status=status,
                name=name or row["name"],
                notes=note,
                company=company or row["company"],
                score=score if score is not None else row["score"],
                requested_at=now() if status == "requested" else None,
                accepted_at=now() if status == "connected" else None,
            )
            if status == "requested":
                sent += 1
                # Amplify: pull more people from this company if it's a hit
                if company and company_connect_count(con, company) < MAX_CONNECTS_PER_COMPANY:
                    amplify_company(driver, con, company)
        if i < len(rows) - 1 and sent < n:
            pause()


def amplify_company(driver, con, company: str):
    """When a good company is found, queue more TA/EM/leads there (once per run)."""
    key = company.lower()
    if key in _amplified_companies:
        return
    _amplified_companies.add(key)
    print(f"[amplify] more targets at {company}")
    for role in COMPANY_ROLE_QUERIES[:3]:
        go(driver, people_search_url(f'{role} "{company}"'))
        for u, name in list(collect_links(driver, 2).items())[:MAX_CONNECTS_PER_COMPANY]:
            queue_profile(con, u, name=name, source=f"amplify: {company}", company=company)
        con.commit()
        pause(5, 12)


def invite_sent_toast(driver):
    for el in driver.find_elements(By.XPATH, "//*[@role='alert' or @role='status' or contains(@class,'toast')]"):
        try:
            if el.is_displayed() and "invitation sent" in (el.text or "").lower():
                return True
        except WebDriverException:
            pass
    return False


def profile_vanity(url):
    return (clean_url(url) or url).rstrip("/").split("/")[-1]


def custom_invite_url(vanity):
    return f"https://www.linkedin.com/preload/custom-invite/?vanityName={vanity}"


def open_more_menu(driver):
    """Open the profile '...' menu. Returns True if a dropdown appears."""
    more = first_visible(driver, MORE_XPATHS, 3)
    if not more:
        return False
    click(driver, more)
    tiny()
    time.sleep(0.6)
    return bool(first_visible(driver, [
        "//div[contains(@class,'artdeco-dropdown__content')]",
        "//*[@role='menu']",
        "//div[contains(@class,'artdeco-dropdown__content-inner')]",
    ], 2))


def profile_has_connect(driver, vanity):
    """True if Connect is on the top card OR inside the '...' menu (Follow-first layouts)."""
    if first_visible(driver, TOP_CONNECT_XPATHS, 2):
        return True
    if first_visible(driver, [
        f"//main//a[contains(@href,'custom-invite') and contains(@href,'vanityName={vanity}')]",
    ], 1):
        return True
    if not open_more_menu(driver):
        return False
    found = first_visible(driver, MENU_CONNECT_XPATHS + [
        f"//div[contains(@class,'artdeco-dropdown__content')]"
        f"//a[contains(@href,'custom-invite') and contains(@href,'vanityName={vanity}')]",
        f"//*[@role='menu']//a[contains(@href,'custom-invite') and contains(@href,'vanityName={vanity}')]",
    ], 3)
    esc(driver)
    tiny()
    return bool(found)


def connect_one(driver, row, live, con=None):
    go(driver, row["url"])
    name, top = get_name(driver), top_card_text(driver)
    vanity = profile_vanity(row["url"])
    score = score_headline(top)
    company = extract_company(top) or (row["company"] if row["company"] else None)

    if re.search(r"\b1st\b", top):
        return "connected", name, "already connected", company, score
    if first_visible(driver, PENDING_XPATHS, 2) or re.search(r"\bPending\b", top):
        return "requested", name, "already pending", company, score

    # Quality gate — skip job-spam posters / non-decision-makers
    if score < MIN_SCORE_TO_CONNECT:
        return "skipped", name, f"low-signal profile (score={score})", company, score

    if company and con is not None and company_connect_count(con, company) >= MAX_CONNECTS_PER_COMPANY:
        return "skipped", name, f"company cap ({company})", company, score

    can_connect = profile_has_connect(driver, vanity)
    # Even if UI looks Follow-only, custom-invite URL often still works when
    # Connect is buried under "...". Try it either way.
    go(driver, custom_invite_url(vanity))
    time.sleep(1.5)

    if driver.find_elements(By.XPATH, "//input[@type='email']"):
        esc(driver)
        return "failed", name, "asks for their email to connect", company, score

    if first_visible(driver, PENDING_XPATHS, 2) or invite_sent_toast(driver):
        note = "sent immediately (no confirm dialog)"
        if not live:
            note = "WARNING: invite already sent — UI has no dry-run confirm step"
        return "requested", name, note, company, score

    send = first_visible(driver, SEND_INVITE_XPATHS, 6)
    if not send:
        esc(driver)
        if not can_connect:
            return "failed", name, "no Connect option (Follow-only profile?)", company, score
        return "failed", name, "invite dialog not recognised (update SEND_INVITE_XPATHS)", company, score

    click(driver, send)
    tiny()
    time.sleep(1.5)
    guard(driver)
    return "requested", name, "clicked Send without a note", company, score


def run_check(driver, con, live, limit):
    """Mark script invites accepted + import recent connections (incl. manual invites)."""
    rows = con.execute("SELECT * FROM people").fetchall()
    by_url = {r["url"].lower(): r for r in rows}
    pending_n = sum(1 for r in rows if r["status"] == "requested")
    print(f"[check] reading Connections (Recently added); {pending_n} script invites pending")
    go(driver, CONNECTIONS_URL)
    links = collect_links(driver, 10)
    # Preserve scroll order: first items = most recently added
    recent = list(links.items())[:RECENT_CONNECTIONS_SCAN]
    hits = 0
    imported = 0
    for u, name in recent:
        key = u.lower()
        row = by_url.get(key)
        if row:
            if row["messaged_at"] or row["status"] in ("messaged", "followed_up", "replied"):
                continue  # already messaged — never re-queue
            if row["status"] == "requested":
                update(con, row["id"], status="connected", accepted_at=now(),
                       name=name or row["name"])
                hits += 1
                print(f"    accepted (script invite): {name or u}")
            elif row["status"] in ("queued", "skipped", "failed"):
                # In DB, but invite was likely sent manually on LinkedIn
                update(con, row["id"], status="connected", accepted_at=now(),
                       name=name or row["name"],
                       notes=((row["notes"] or "") + " | manual/recent connection").strip(" |"))
                imported += 1
                print(f"    connected (was {row['status']}): {name or u}")
            # already connected with messaged_at NULL → leave; message step will pick up if recent
            continue
        # Not in DB: recent connection (often a manual invite they accepted)
        con.execute(
            "INSERT INTO people (url, name, status, source, added_at, accepted_at) "
            "VALUES (?,?,?,?,?,?)",
            (u, name or None, "connected", "linkedin-manual", now(), now()),
        )
        imported += 1
        print(f"    imported recent connection: {name or u}")
    con.commit()
    print(f"[check] {hits} script acceptances, {imported} new/manual connections queued for messaging "
          f"(scanned top {len(recent)} of Recently added).")


def run_message(driver, con, live, limit, messages_cap=None):
    """Message recent connections who haven't been messaged yet.

    Includes people accepted via this script AND manual LinkedIn invites
    (imported by check from Recently added), as long as accepted_at is within
    MESSAGE_RECENT_DAYS and messaged_at is empty.
    """
    cap = messages_cap if messages_cap is not None else MAX_MESSAGES_PER_DAY
    left = cap - done_today(con, "messaged_at")
    n = min(left, limit) if limit else left
    if n <= 0:
        print(f"[message] daily cap reached ({cap}/day). "
              f"Raise MAX_MESSAGES_PER_DAY in CONFIG or pass --messages N.")
        return

    cutoff = (datetime.now() - timedelta(days=MESSAGE_RECENT_DAYS)).isoformat()
    rows = con.execute(
        "SELECT * FROM people WHERE status='connected' AND messaged_at IS NULL "
        "AND accepted_at IS NOT NULL AND accepted_at >= ? "
        "ORDER BY accepted_at LIMIT ?",
        (cutoff, n),
    ).fetchall()
    print(f"[message] {len(rows)} people to message "
          f"(cap {cap}/day, {left} left today, last {MESSAGE_RECENT_DAYS}d only)")
    if not rows:
        print("[message] nobody eligible — run check first, or no recent acceptances.")
        return

    for i, row in enumerate(rows):
        print(f"[message] {row['url']}")
        go(driver, row["url"])
        name = get_name(driver) or (row["name"] or "")
        fn = first_name(name)
        if not fn:
            print("    -> skipped, couldn't read their name")
            continue
        box = open_thread(driver)
        if not box:
            print("    -> failed (no message box found)")
            update(con, row["id"], status="failed", notes="no message box found")
            continue
        text = MESSAGE_TEMPLATE.format(
            first_name=fn, your_name=YOUR_NAME, resume_link=RESUME_LINK
        )
        ok = send_in_thread(driver, box, text, live)
        print(f"    -> {'sent' if live and ok else 'dry-run OK' if ok else 'FAILED'}")
        if live:
            update(con, row["id"], name=name, status="messaged" if ok else "failed",
                   messaged_at=now(), notes=None if ok else "send failed, check manually")
        if i < len(rows) - 1:
            pause()


def run_followup(driver, con, live, limit):
    left = MAX_FOLLOWUPS_PER_DAY - done_today(con, "followed_up_at")
    n = min(left, limit) if limit else left
    if n <= 0:
        print("[followup] daily cap reached.")
        return
    cutoff = (datetime.now() - timedelta(days=FOLLOWUP_AFTER_DAYS)).isoformat()
    rows = con.execute("SELECT * FROM people WHERE status='messaged' AND followed_up_at IS NULL "
                       "AND messaged_at <= ? ORDER BY messaged_at LIMIT ?", (cutoff, n)).fetchall()
    for i, row in enumerate(rows):
        print(f"[followup] {row['url']}")
        go(driver, row["url"])
        fn = first_name(get_name(driver) or (row["name"] or ""))
        box = open_thread(driver) if fn else None
        if not box:
            print("    -> skipped, couldn't open thread")
            continue
        senders = thread_senders(driver)
        print(f"    senders seen in thread: {senders or 'none'}")
        if not senders:
            print("    -> skipped, couldn't read the thread (fail-safe: NOT sending)")
            continue
        if len(senders) >= 2:  # heuristic: a second sender means they replied
            print("    -> they replied, no follow-up")
            if live:
                update(con, row["id"], status="replied")
            continue
        text = FOLLOWUP_TEMPLATE.format(first_name=fn, your_name=YOUR_NAME)
        ok = send_in_thread(driver, box, text, live)
        print(f"    -> {'sent' if live and ok else 'dry-run OK' if ok else 'FAILED'}")
        if live:
            update(con, row["id"], status="followed_up" if ok else "failed", followed_up_at=now())
        if i < len(rows) - 1:
            pause()


def run_daily(driver, con, live, limit, messages_cap=None):
    run_check(driver, con, live, None)
    pause(8, 20)
    run_message(driver, con, live, limit, messages_cap=messages_cap)
    run_followup(driver, con, live, None)
    queued = con.execute("SELECT COUNT(*) FROM people WHERE status='queued'").fetchone()[0]
    if queued < MAX_CONNECTS_PER_DAY:
        run_find(driver, con, live, None)
    run_connect(driver, con, live, None)


def run_login(driver, con, live, limit):
    # Google blocks sign-in inside Selenium Chrome ("browser may not be secure").
    # Prefer email/password here, or use --attach with your normal Chrome instead.
    driver.get("https://www.linkedin.com/login")
    print("Use email/password on this page (Google sign-in is blocked in automated Chrome).")
    print("Or Ctrl+C and use:  google-chrome --remote-debugging-port=9222")
    print("then:               python linkedin_outreach.py daily --attach")
    input("When LinkedIn feed is visible, press Enter here... ")
    print("Session saved in ./chrome_profile")


# ------------------------------ no-browser cmds ------------------------------
def add_urls(con, urls):
    n = 0
    for u in urls:
        c = clean_url(u)
        if c:
            n += con.execute("INSERT OR IGNORE INTO people (url, source, added_at) VALUES (?,?,?)",
                             (c, "manual", now())).rowcount
    con.commit()
    print(f"Added {n} profile(s).")


def show_status(con):
    for r in con.execute("SELECT status, COUNT(*) c FROM people GROUP BY status ORDER BY c DESC"):
        print(f"  {r['status']:<12} {r['c']}")
    cutoff = (datetime.now() - timedelta(days=MESSAGE_RECENT_DAYS)).isoformat()
    pending_msg = con.execute(
        "SELECT COUNT(*) FROM people WHERE status='connected' AND messaged_at IS NULL "
        "AND accepted_at IS NOT NULL AND accepted_at >= ?",
        (cutoff,),
    ).fetchone()[0]
    print(f"Today: {done_today(con, 'requested_at')}/{MAX_CONNECTS_PER_DAY} requests, "
          f"{done_today(con, 'messaged_at')}/{MAX_MESSAGES_PER_DAY} messages, "
          f"{done_today(con, 'followed_up_at')}/{MAX_FOLLOWUPS_PER_DAY} follow-ups")
    print(f"Awaiting first message (accepted last {MESSAGE_RECENT_DAYS}d): {pending_msg}")
    print(f"(Change daily message volume via MAX_MESSAGES_PER_DAY in CONFIG or --messages N)")


def export_csv(con):
    out = BASE / "outreach_export.csv"
    rows = con.execute("SELECT * FROM people ORDER BY id").fetchall()
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(rows[0].keys() if rows else ["id", "url", "name", "status"])
        w.writerows([tuple(r) for r in rows])
    print(f"Wrote {out} ({len(rows)} rows)")


def check_templates(live):
    blob = YOUR_NAME + MESSAGE_TEMPLATE + FOLLOWUP_TEMPLATE
    if "<<" in blob:
        if live:
            sys.exit("Fill in every <<placeholder>> in CONFIG before using --live.")
        print("WARNING: <<placeholders>> still present in CONFIG (fine for a dry run, fatal for --live).")


# ----------------------------------- main -----------------------------------
def main():
    p = argparse.ArgumentParser(description="LinkedIn outreach pipeline (dry run unless --live)")
    p.add_argument("command", choices=["login", "find", "add", "connect", "check", "message",
                                       "followup", "daily", "status", "export"])
    p.add_argument("urls", nargs="*")
    p.add_argument("--live", action="store_true", help="actually send; default is dry run")
    p.add_argument("--limit", type=int, default=None,
                   help="max actions this run (connect/message/followup)")
    p.add_argument("--messages", type=int, default=None, metavar="N",
                   help=f"daily message cap for this run (default {MAX_MESSAGES_PER_DAY} from CONFIG)")
    p.add_argument("--attach", nargs="?", const=DEFAULT_ATTACH, default=None,
                   metavar="HOST:PORT",
                   help=f"reuse already-running Chrome (default {DEFAULT_ATTACH})")
    args = p.parse_args()

    con = db()
    if args.command == "status":
        return show_status(con)
    if args.command == "export":
        return export_csv(con)
    if args.command == "add":
        return add_urls(con, args.urls)

    if args.command != "login":
        check_templates(args.live)
        print("MODE:", "LIVE" if args.live else "DRY RUN (nothing is sent; add --live to send)")
        if args.messages is not None:
            print(f"Message cap this run: {args.messages}/day")

    runners = {"login": run_login, "find": run_find, "connect": run_connect, "check": run_check,
               "message": run_message, "followup": run_followup, "daily": run_daily}
    driver = make_driver(attach=args.attach)
    try:
        if args.command in ("message", "daily"):
            runners[args.command](driver, con, args.live, args.limit, args.messages)
        else:
            runners[args.command](driver, con, args.live, args.limit)
    except Stop as e:
        print(f"\nSTOPPED: {e}")
        sys.exit(2)
    except KeyboardInterrupt:
        print("\nInterrupted.")
    finally:
        # Never quit() an attached Chrome — that would close the user's real browser.
        if args.attach:
            print("Leaving your Chrome open (attached mode).")
        else:
            driver.quit()


if __name__ == "__main__":
    main()