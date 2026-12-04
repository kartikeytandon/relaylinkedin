import {
  ADMIN_ONLY_FIELDS,
  ADMIN_UNLOCK_CODE,
  DEFAULT_CAPS,
  DEFAULT_CONFIG,
  cleanProfileUrl,
  enforceDefaultLimits,
  nowIso,
  todayIso,
} from "./defaults.js";

const PEOPLE_KEY = "people";
const CONFIG_KEY = "config";
const NEXT_ID_KEY = "nextPersonId";

async function readStoredConfig() {
  const { [CONFIG_KEY]: cfg } = await chrome.storage.local.get(CONFIG_KEY);
  return { ...DEFAULT_CONFIG, ...(cfg || {}) };
}

export async function getConfig() {
  return enforceDefaultLimits(await readStoredConfig());
}

export async function saveConfig(partial) {
  const stored = await readStoredConfig();
  const incoming = { ...(partial || {}) };
  const admin = !!stored.adminUnlocked;

  // Without admin unlock, privileged fields (caps, follow-up, queries, delays…) are ignored.
  if (!admin) {
    for (const key of ADMIN_ONLY_FIELDS) delete incoming[key];
  }

  const next = enforceDefaultLimits({ ...stored, ...incoming, adminUnlocked: admin });
  await chrome.storage.local.set({ [CONFIG_KEY]: next });
  return next;
}

/** Unlock advanced config locally with the admin flag/code. */
export async function unlockAdmin(code) {
  if (String(code || "").trim() !== ADMIN_UNLOCK_CODE) {
    return { ok: false, error: "Invalid admin flag" };
  }
  const stored = await readStoredConfig();
  const next = { ...stored, adminUnlocked: true };
  await chrome.storage.local.set({ [CONFIG_KEY]: next });
  return { ok: true, config: enforceDefaultLimits(next) };
}

export async function lockAdmin() {
  const stored = await readStoredConfig();
  const next = enforceDefaultLimits({
    ...stored,
    adminUnlocked: false,
    followupEnabled: false,
    maxConnectsPerDay: DEFAULT_CAPS.maxConnectsPerDay,
    maxMessagesPerDay: DEFAULT_CAPS.maxMessagesPerDay,
  });
  await chrome.storage.local.set({ [CONFIG_KEY]: next });
  return next;
}

/** Push a full admin config JSON locally (admin flag required). */
export async function pushAdminConfig(raw) {
  const stored = await readStoredConfig();
  if (!stored.adminUnlocked) {
    throw new Error("Admin flag required to push config");
  }
  let data = raw;
  if (typeof raw === "string") data = JSON.parse(raw);
  if (!data || typeof data !== "object") throw new Error("Invalid config JSON");
  const next = enforceDefaultLimits({
    ...stored,
    ...data,
    adminUnlocked: true,
  });
  await chrome.storage.local.set({ [CONFIG_KEY]: next });
  return next;
}

export async function getPeople() {
  const { [PEOPLE_KEY]: people } = await chrome.storage.local.get(PEOPLE_KEY);
  return Array.isArray(people) ? people : [];
}

async function setPeople(people) {
  await chrome.storage.local.set({ [PEOPLE_KEY]: people });
}

async function nextId() {
  const { [NEXT_ID_KEY]: n } = await chrome.storage.local.get(NEXT_ID_KEY);
  const id = typeof n === "number" ? n : 1;
  await chrome.storage.local.set({ [NEXT_ID_KEY]: id + 1 });
  return id;
}

export async function queueProfile({
  url,
  name = null,
  source = "",
  company = null,
  score = null,
}) {
  const u = cleanProfileUrl(url);
  if (!u) return 0;
  const people = await getPeople();
  const existing = people.find((p) => p.url.toLowerCase() === u.toLowerCase());
  if (existing) {
    let changed = false;
    if (company != null && !existing.company) {
      existing.company = company;
      changed = true;
    }
    if (score != null && existing.score == null) {
      existing.score = score;
      changed = true;
    }
    if (name && !existing.name) {
      existing.name = name;
      changed = true;
    }
    if (changed) await setPeople(people);
    return 0;
  }
  people.push({
    id: await nextId(),
    url: u,
    name,
    status: "queued",
    source,
    company,
    score,
    added_at: nowIso(),
    requested_at: null,
    accepted_at: null,
    messaged_at: null,
    followed_up_at: null,
    notes: null,
  });
  await setPeople(people);
  return 1;
}

export async function updatePerson(id, fields) {
  const people = await getPeople();
  const row = people.find((p) => p.id === id);
  if (!row) return null;
  Object.assign(row, fields);
  await setPeople(people);
  return row;
}

export async function doneToday(col) {
  const day = todayIso();
  const people = await getPeople();
  return people.filter((p) => p[col] && String(p[col]).slice(0, 10) === day).length;
}

export async function companyConnectCount(company) {
  if (!company) return 0;
  const people = await getPeople();
  const statuses = new Set(["requested", "connected", "messaged", "followed_up"]);
  return people.filter((p) => p.company === company && statuses.has(p.status)).length;
}

export async function statusCounts() {
  const people = await getPeople();
  const counts = {};
  for (const p of people) {
    counts[p.status] = (counts[p.status] || 0) + 1;
  }
  return counts;
}

export async function pendingMessageCount(messageRecentDays) {
  const cutoff = Date.now() - messageRecentDays * 86400000;
  const people = await getPeople();
  return people.filter((p) => {
    if (p.status !== "connected" || p.messaged_at) return false;
    if (!p.accepted_at) return false;
    return new Date(p.accepted_at).getTime() >= cutoff;
  }).length;
}

export async function exportPeopleJson() {
  return JSON.stringify(await getPeople(), null, 2);
}

export async function exportConfigJson() {
  const cfg = await getConfig();
  // Don't export live session flags that confuse imports
  const { live, ...rest } = cfg;
  return JSON.stringify(rest, null, 2);
}

export async function addUrls(urls) {
  let n = 0;
  for (const u of urls) {
    n += await queueProfile({ url: u, source: "manual" });
  }
  return n;
}

/**
 * Calendar report for a month (month is 1–12).
 * Counts connects (requested_at), messages (messaged_at), accepts (accepted_at).
 */
export async function dailyReport(year, month) {
  const people = await getPeople();
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  const days = {};

  const bump = (iso, key) => {
    if (!iso) return;
    const d = String(iso).slice(0, 10);
    if (!d.startsWith(prefix)) return;
    if (!days[d]) days[d] = { connects: 0, messages: 0, accepts: 0 };
    days[d][key] += 1;
  };

  for (const p of people) {
    bump(p.requested_at, "connects");
    bump(p.messaged_at, "messages");
    bump(p.accepted_at, "accepts");
  }

  const dayNums = new Date(year, month, 0).getDate();
  const startWeekday = new Date(year, month - 1, 1).getDay(); // 0=Sun
  return { year, month, dayNums, startWeekday, days };
}

export { DEFAULT_CAPS };
