import {
  CONNECTIONS_URL,
  cleanProfileUrl,
  customInviteUrl,
  extractCompany,
  firstName,
  formatMessage,
  nowIso,
  peopleSearchUrl,
  profileVanity,
  scoreHeadline,
} from "./defaults.js";
import {
  companyConnectCount,
  doneToday,
  getConfig,
  getPeople,
  queueProfile,
  updatePerson,
} from "./db.js";
import { ensureLicensed } from "./license.js";

let stopFlag = false;
let running = false;
let activeEmit = null;

export function isRunning() {
  return running;
}

async function setAbort(flag) {
  stopFlag = !!flag;
  await chrome.storage.local.set({ relayAbort: !!flag, relayRunning: running && !flag });
}

async function wasAborted() {
  if (stopFlag) return true;
  const { relayAbort } = await chrome.storage.local.get("relayAbort");
  if (relayAbort) {
    stopFlag = true;
    return true;
  }
  return false;
}

/** Soft stop: flag + tell LinkedIn tabs to abort mid-type. UI clears via "stopped" event. */
export async function requestStop() {
  await setAbort(true);
  try {
    const tabs = await chrome.tabs.query({ url: ["*://*.linkedin.com/*"] });
    await Promise.all(
      tabs.map((t) =>
        chrome.tabs.sendMessage(t.id, { type: "outreach:abort" }).catch(() => {})
      )
    );
  } catch (_) {
    /* ignore */
  }
  if (activeEmit) {
    activeEmit({ type: "log", line: "Stop requested — aborting after current step…" });
    activeEmit({ type: "stopped" });
  }
}

function armKeepalive() {
  // One-shot <1min alarms keep the MV3 service worker from sleeping mid-job.
  chrome.alarms.create("relay-keepalive", { when: Date.now() + 20000 });
}

function clearKeepalive() {
  chrome.alarms.clear("relay-keepalive");
}

export function onKeepaliveAlarm() {
  if (running) armKeepalive();
}

function log(emit, line) {
  const msg = String(line);
  console.log("[outreach]", msg);
  if (emit) emit({ type: "log", line: msg });
}

async function assertNotStopped() {
  if (await wasAborted()) throw new Error("STOPPED by user");
}

async function delayBetween(cfg, emit, lo, hi) {
  await assertNotStopped();
  const a = lo ?? cfg.minDelaySec;
  const b = hi ?? cfg.maxDelaySec;
  const t = a + Math.random() * (b - a);
  log(emit, `    ... waiting ${t.toFixed(0)}s (keep panel open)`);
  const end = Date.now() + t * 1000;
  while (Date.now() < end) {
    await assertNotStopped();
    // Touch storage so SW activity + abort checks stay hot
    await chrome.storage.local.set({ relayHeartbeat: Date.now() });
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function ensureLinkedInTab() {
  const tabs = await chrome.tabs.query({ url: ["*://*.linkedin.com/*"] });
  if (tabs.length) {
    const active = tabs.find((t) => t.active) || tabs[0];
    await chrome.tabs.update(active.id, { active: true });
    return active.id;
  }
  const tab = await chrome.tabs.create({
    url: "https://www.linkedin.com/feed/",
    active: true,
  });
  await waitTabComplete(tab.id);
  return tab.id;
}

function waitTabComplete(tabId, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = async () => {
      try {
        const t = await chrome.tabs.get(tabId);
        if (t.status === "complete") return resolve(t);
      } catch (e) {
        return reject(e);
      }
      if (Date.now() - start > timeout) return reject(new Error("tab load timeout"));
      setTimeout(check, 300);
    };
    check();
  });
}

async function injectRunner(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "outreach:cmd", cmd: "ping" });
    return;
  } catch (_) {
    /* inject */
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/runner.js"],
  });
  await new Promise((r) => setTimeout(r, 200));
}

async function cmd(tabId, name, payload = {}) {
  await assertNotStopped();
  await injectRunner(tabId);
  const res = await chrome.tabs.sendMessage(tabId, {
    type: "outreach:cmd",
    cmd: name,
    payload,
  });
  if (!res || res.ok === false) {
    throw new Error(res?.error || `content cmd failed: ${name}`);
  }
  return res.result;
}

/** Navigate via chrome.tabs so the content script isn't unloaded mid-reply. */
async function go(tabId, url) {
  await assertNotStopped();
  const tab = await chrome.tabs.get(tabId);
  const cur = (tab.url || "").split("#")[0];
  const next = String(url).split("#")[0];
  if (cur !== next) {
    await chrome.tabs.update(tabId, { url });
    await waitTabComplete(tabId);
    await new Promise((r) => setTimeout(r, 900));
  } else {
    await new Promise((r) => setTimeout(r, 400));
  }
  await injectRunner(tabId);
  return { ok: true, url };
}

async function openCompose(tabId) {
  const prep = await cmd(tabId, "prepareMessageOpen");
  if (prep.mode === "navigate" && prep.url) {
    await go(tabId, prep.url);
    const wait = await cmd(tabId, "waitForMessageBox");
    return { ok: !!wait.ok, senders: wait.senders || [] };
  }
  if (prep.mode === "ready") {
    return { ok: true, senders: [] };
  }
  return { ok: false, note: prep.note || "no message box found" };
}

export async function runJob(job, opts, emit) {
  if (running) throw new Error("A job is already running. Stop it first.");
  running = true;
  stopFlag = false;
  activeEmit = emit || null;
  await chrome.storage.local.set({ relayAbort: false, relayRunning: true });
  armKeepalive();
  try {
    const cfg = await getConfig();
    const live = opts.live != null ? !!opts.live : !!cfg.live;
    if (live) {
      const lic = await ensureLicensed();
      if (!lic.ok) {
        throw new Error(
          "Relay Pro required for Live. Buy or activate at relay.devkartikey.com/checkout.html"
        );
      }
    }
    const limit = opts.limit != null && opts.limit !== "" ? Number(opts.limit) : null;
    // Clamp message override to configured daily max.
    let messagesCap =
      opts.messages != null && opts.messages !== ""
        ? Number(opts.messages)
        : cfg.maxMessagesPerDay;
    messagesCap = Math.min(messagesCap, cfg.maxMessagesPerDay);

    log(emit, `MODE: ${live ? "LIVE" : "DRY RUN"}`);
    log(
      emit,
      `Caps: ${cfg.maxConnectsPerDay} connects / ${cfg.maxMessagesPerDay} messages` +
        (cfg.adminUnlocked ? " (admin)" : "") +
        (cfg.followupEnabled ? "" : " · follow-up OFF")
    );
    const tabId = await ensureLinkedInTab();
    await injectRunner(tabId);

    if (job === "check") await runCheck(tabId, cfg, emit);
    else if (job === "message") await runMessage(tabId, cfg, live, limit, messagesCap, emit);
    else if (job === "connect") await runConnect(tabId, cfg, live, limit, emit);
    else if (job === "followup") {
      // Follow-up commented out for launch — admin can re-enable via followupEnabled.
      if (!cfg.followupEnabled) {
        log(emit, "[followup] disabled for this launch. (Admin can re-enable.)");
      } else {
        await runFollowup(tabId, cfg, live, limit, emit);
      }
    } else if (job === "find") await runFind(tabId, cfg, live, limit, emit);
    else if (job === "daily") {
      await runCheck(tabId, cfg, emit);
      await delayBetween(cfg, emit, 8, 20);
      await runMessage(tabId, cfg, live, limit, messagesCap, emit);
      // Follow-up skipped while followupEnabled is false.
      if (cfg.followupEnabled) {
        await runFollowup(tabId, cfg, live, null, emit);
      } else {
        log(emit, "[daily] skipping follow-up (disabled)");
      }
      const people = await getPeople();
      const queued = people.filter((p) => p.status === "queued").length;
      if (queued < cfg.maxConnectsPerDay) {
        await runFind(tabId, cfg, live, null, emit);
      }
      await runConnect(tabId, cfg, live, null, emit);
    } else {
      throw new Error(`Unknown job: ${job}`);
    }
    log(emit, `[${job}] done.`);
    emit?.({ type: "done", job });
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    log(emit, `STOPPED: ${msg}`);
    if (/STOPPED by user/i.test(msg)) emit?.({ type: "stopped" });
    else emit?.({ type: "error", error: msg });
    throw e;
  } finally {
    running = false;
    stopFlag = false;
    activeEmit = null;
    clearKeepalive();
    await chrome.storage.local.set({ relayRunning: false, relayAbort: false });
  }
}

async function runCheck(tabId, cfg, emit) {
  const people = await getPeople();
  const byUrl = new Map(people.map((p) => [p.url.toLowerCase(), p]));
  const pendingN = people.filter((p) => p.status === "requested").length;
  log(emit, `[check] reading Connections (Recently added); ${pendingN} script invites pending`);
  await go(tabId, CONNECTIONS_URL);
  const { links, order } = await cmd(tabId, "collectLinks", { scrolls: 10 });
  const recent = order.slice(0, cfg.recentConnectionsScan);
  let hits = 0;
  let imported = 0;

  for (const u of recent) {
    await assertNotStopped();
    const name = links[u] || null;
    const key = u.toLowerCase();
    const row = byUrl.get(key);
    if (row) {
      if (
        row.messaged_at ||
        ["messaged", "followed_up", "replied"].includes(row.status)
      ) {
        continue;
      }
      if (row.status === "requested") {
        await updatePerson(row.id, {
          status: "connected",
          accepted_at: nowIso(),
          name: name || row.name,
        });
        hits += 1;
        log(emit, `    accepted (script invite): ${name || u}`);
      } else if (["queued", "skipped", "failed"].includes(row.status)) {
        await updatePerson(row.id, {
          status: "connected",
          accepted_at: nowIso(),
          name: name || row.name,
          notes: `${row.notes || ""} | manual/recent connection`.replace(/^\s*\|\s*/, ""),
        });
        imported += 1;
        log(emit, `    connected (was ${row.status}): ${name || u}`);
      }
      continue;
    }
    await queueProfile({
      url: u,
      name,
      source: "linkedin-manual",
    });
    // queueProfile creates queued — bump to connected with accepted_at
    const refreshed = await getPeople();
    const created = refreshed.find((p) => p.url.toLowerCase() === key);
    if (created) {
      await updatePerson(created.id, {
        status: "connected",
        accepted_at: nowIso(),
        added_at: created.added_at || nowIso(),
      });
    }
    imported += 1;
    log(emit, `    imported recent connection: ${name || u}`);
  }
  log(
    emit,
    `[check] ${hits} script acceptances, ${imported} new/manual connections queued for messaging (scanned top ${recent.length}).`
  );
}

async function runMessage(tabId, cfg, live, limit, messagesCap, emit) {
  const left = messagesCap - (await doneToday("messaged_at"));
  const n = limit ? Math.min(left, limit) : left;
  if (n <= 0) {
    log(
      emit,
      `[message] daily cap reached (${messagesCap}/day). Raise maxMessagesPerDay in Settings or pass a higher Messages cap.`
    );
    return;
  }
  const cutoff = Date.now() - cfg.messageRecentDays * 86400000;
  const people = (await getPeople())
    .filter(
      (p) =>
        p.status === "connected" &&
        !p.messaged_at &&
        p.accepted_at &&
        new Date(p.accepted_at).getTime() >= cutoff
    )
    .sort((a, b) => String(a.accepted_at).localeCompare(String(b.accepted_at)))
    .slice(0, n);

  log(
    emit,
    `[message] ${people.length} people to message (cap ${messagesCap}/day, ${left} left today, last ${cfg.messageRecentDays}d only)`
  );
  if (!people.length) {
    log(emit, "[message] nobody eligible — run Check first, or no recent acceptances.");
    return;
  }

  for (let i = 0; i < people.length; i++) {
    await assertNotStopped();
    const row = people[i];
    log(emit, `[message] ${row.url}`);
    await go(tabId, row.url);
    const meta = await cmd(tabId, "profileMeta");
    const name = meta.name || row.name || "";
    const fn = firstName(name);
    if (!fn) {
      log(emit, "    -> skipped, couldn't read their name");
      continue;
    }
    const text = formatMessage(cfg.messageTemplate, {
      first_name: fn,
      your_name: cfg.yourName,
      resume_link: cfg.resumeLink,
    });
    const opened = await openCompose(tabId);
    if (!opened.ok) {
      log(emit, `    -> failed (${opened.note || "no message box found"})`);
      if (live) {
        await updatePerson(row.id, {
          name,
          status: "failed",
          notes: opened.note || "no message box found",
        });
      }
      continue;
    }
    const res = await cmd(tabId, "sendMessage", { text, live });
    log(emit, `    -> ${res.note || (res.ok ? "ok" : "FAILED")}`);
    if (live) {
      await updatePerson(row.id, {
        name,
        status: res.ok ? "messaged" : "failed",
        messaged_at: nowIso(),
        notes: res.ok ? null : res.note || "send failed",
      });
    }
    if (i < people.length - 1) await delayBetween(cfg, emit);
  }
}

async function runConnect(tabId, cfg, live, limit, emit) {
  const left = cfg.maxConnectsPerDay - (await doneToday("requested_at"));
  const n = limit ? Math.min(left, limit) : left;
  if (n <= 0) {
    log(emit, "[connect] daily cap reached.");
    return;
  }
  const rows = (await getPeople())
    .filter((p) => p.status === "queued")
    .sort((a, b) => (b.score || 0) - (a.score || 0) || a.id - b.id)
    .slice(0, n * 3);

  let sent = 0;
  for (let i = 0; i < rows.length && sent < n; i++) {
    await assertNotStopped();
    const row = rows[i];
    log(emit, `[connect] ${row.url}`);
    await go(tabId, row.url);
    const meta = await cmd(tabId, "profileMeta");
    const name = meta.name || row.name || "";
    const score = scoreHeadline(meta.top, cfg);
    const company = extractCompany(meta.top) || row.company || null;

    let status = null;
    let note = "";

    if (meta.firstDegree) {
      status = "connected";
      note = "already connected";
    } else if (meta.pending) {
      status = "requested";
      note = "already pending";
    } else if (score < cfg.minScoreToConnect) {
      status = "skipped";
      note = `low-signal profile (score=${score})`;
    } else if (
      company &&
      (await companyConnectCount(company)) >= cfg.maxConnectsPerCompany
    ) {
      status = "skipped";
      note = `company cap (${company})`;
    } else {
      const vanity = profileVanity(row.url);
      await go(tabId, customInviteUrl(vanity));
      const res = await cmd(tabId, "connectInvite", { live });
      status = res.status;
      note = res.note || "";
      if (!live && status == null) {
        log(emit, `    -> dry-run ${note}`);
        if (i < rows.length - 1 && sent < n) await delayBetween(cfg, emit);
        continue;
      }
    }

    log(emit, `    -> ${status || "dry-run"} ${note ? `(${note})` : ""}`);
    if (status) {
      await updatePerson(row.id, {
        status,
        name,
        notes: note,
        company,
        score,
        requested_at: status === "requested" ? nowIso() : row.requested_at,
        accepted_at: status === "connected" ? nowIso() : row.accepted_at,
      });
      if (status === "requested") {
        sent += 1;
        if (company && (await companyConnectCount(company)) < cfg.maxConnectsPerCompany) {
          await amplifyCompany(tabId, cfg, company, emit);
        }
      }
    }
    if (i < rows.length - 1 && sent < n) await delayBetween(cfg, emit);
  }
}

async function amplifyCompany(tabId, cfg, company, emit) {
  log(emit, `[amplify] more targets at ${company}`);
  for (const role of (cfg.companyRoleQueries || []).slice(0, 3)) {
    await assertNotStopped();
    await go(tabId, peopleSearchUrl(`${role} "${company}"`));
    const { links, order } = await cmd(tabId, "collectLinks", { scrolls: 2 });
    let added = 0;
    for (const u of order.slice(0, cfg.maxConnectsPerCompany)) {
      added += await queueProfile({
        url: u,
        name: links[u],
        source: `amplify: ${company}`,
        company,
      });
    }
    log(emit, `    queued ${added} from ${role}`);
    await delayBetween(cfg, emit, 5, 12);
  }
}

async function runFollowup(tabId, cfg, live, limit, emit) {
  const left = cfg.maxFollowupsPerDay - (await doneToday("followed_up_at"));
  const n = limit ? Math.min(left, limit) : left;
  if (n <= 0) {
    log(emit, "[followup] daily cap reached.");
    return;
  }
  const cutoff = Date.now() - cfg.followupAfterDays * 86400000;
  const rows = (await getPeople())
    .filter(
      (p) =>
        p.status === "messaged" &&
        !p.followed_up_at &&
        p.messaged_at &&
        new Date(p.messaged_at).getTime() <= cutoff
    )
    .sort((a, b) => String(a.messaged_at).localeCompare(String(b.messaged_at)))
    .slice(0, n);

  log(emit, `[followup] ${rows.length} eligible`);
  for (let i = 0; i < rows.length; i++) {
    await assertNotStopped();
    const row = rows[i];
    log(emit, `[followup] ${row.url}`);
    await go(tabId, row.url);
    const meta = await cmd(tabId, "profileMeta");
    const fn = firstName(meta.name || row.name || "");
    if (!fn) {
      log(emit, "    -> skipped, couldn't open thread");
      continue;
    }
    const opened = await openCompose(tabId);
    if (!opened.ok) {
      log(emit, "    -> skipped, couldn't open thread");
      continue;
    }
    const senders = opened.senders || [];
    log(emit, `    senders seen in thread: ${senders.join(", ") || "none"}`);
    if (!senders.length) {
      log(emit, "    -> skipped, couldn't read the thread (fail-safe: NOT sending)");
      continue;
    }
    if (senders.length >= 2) {
      log(emit, "    -> they replied, no follow-up");
      if (live) await updatePerson(row.id, { status: "replied" });
      continue;
    }
    const text = formatMessage(cfg.followupTemplate, {
      first_name: fn,
      your_name: cfg.yourName,
      resume_link: cfg.resumeLink,
    });
    const res = await cmd(tabId, "sendMessage", { text, live });
    log(emit, `    -> ${res.note || (res.ok ? "ok" : "FAILED")}`);
    if (live) {
      await updatePerson(row.id, {
        status: res.ok ? "followed_up" : "failed",
        followed_up_at: nowIso(),
      });
    }
    if (i < rows.length - 1) await delayBetween(cfg, emit);
  }
}

async function runFind(tabId, cfg, live, limit, emit) {
  const perQuery = limit || 12;
  let added = 0;
  for (const q of cfg.peopleQueries || []) {
    await assertNotStopped();
    log(emit, `[find:people] ${q}`);
    await go(tabId, peopleSearchUrl(q));
    const { links, order } = await cmd(tabId, "collectLinks", { scrolls: 4 });
    for (const u of order.slice(0, perQuery)) {
      added += await queueProfile({
        url: u,
        name: links[u],
        source: `people: ${q}`,
      });
    }
    await delayBetween(cfg, emit, 8, 18);
  }

  const companies = [];
  for (const q of (cfg.searchQueries || []).slice(0, 4)) {
    await assertNotStopped();
    if (companies.length >= cfg.maxCompaniesFromPosts) break;
    const url =
      "https://www.linkedin.com/search/results/content/?keywords=" +
      encodeURIComponent(q) +
      "&datePosted=%22past-24h%22&sortBy=%22date_posted%22";
    log(emit, `[find:posts] ${q}`);
    await go(tabId, url);
    const { text } = await cmd(tabId, "readMainText");
    const re =
      /(?:at|@|join(?:ing)?)\s+([A-Z][A-Za-z0-9&.'\-]{1,40}(?:\s+[A-Z][A-Za-z0-9&.'\-]{0,20}){0,3})/g;
    let m;
    while ((m = re.exec(text || "")) && companies.length < cfg.maxCompaniesFromPosts) {
      const company = m[1].replace(/\s+/g, " ").replace(/[ .,|\-]+$/g, "").trim();
      const low = company.toLowerCase();
      if (
        companies.some((c) => c.toLowerCase() === low) ||
        company.length < 3 ||
        ["linkedin", "the", "our", "hiring", "software", "engineer"].includes(low)
      ) {
        continue;
      }
      companies.push(company);
    }
    const { links, order } = await cmd(tabId, "collectLinks", { scrolls: 3 });
    for (const u of order.slice(0, 5)) {
      added += await queueProfile({
        url: u,
        name: links[u],
        source: `post-author: ${q}`,
        score: 0,
      });
    }
    await delayBetween(cfg, emit, 6, 14);
  }

  log(emit, `[find] hiring companies spotted: ${companies.join(", ") || "none"}`);
  for (const company of companies) {
    for (const role of cfg.companyRoleQueries || []) {
      await assertNotStopped();
      const q = `${role} "${company}"`;
      log(emit, `[find:company] ${q}`);
      await go(tabId, peopleSearchUrl(q));
      const { links, order } = await cmd(tabId, "collectLinks", { scrolls: 3 });
      for (const u of order.slice(0, Math.max(3, cfg.maxConnectsPerCompany))) {
        added += await queueProfile({
          url: u,
          name: links[u],
          source: `company: ${company} / ${role}`,
          company,
        });
      }
      await delayBetween(cfg, emit, 7, 16);
    }
  }
  log(emit, `[find] queued ${added} new profiles.`);
}

void cleanProfileUrl;
