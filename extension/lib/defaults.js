/** Default CONFIG — mirrors linkedin_outreach.py */

/**
 * License API base. Empty = production.
 * Local testing with `netlify dev`: set to "http://127.0.0.1:8888/api"
 * Revert to "" before publishing the Chrome Web Store build.
 */
export const LICENSE_API_BASE = "http://127.0.0.1:8888/api";

/** Default daily ceilings unless admin unlock flag is set locally. */
export const DEFAULT_CAPS = {
  maxConnectsPerDay: 15,
  maxMessagesPerDay: 20,
};

/**
 * Local-only admin unlock. Enter this in Settings → Admin to raise caps /
 * edit advanced config. Do not ship this code to end users in docs.
 */
export const ADMIN_UNLOCK_CODE = "relay-admin-local";

/** Fields only writable when adminUnlocked === true */
export const ADMIN_ONLY_FIELDS = [
  "adminUnlocked",
  "followupEnabled",
  "maxConnectsPerDay",
  "maxMessagesPerDay",
  "maxFollowupsPerDay",
  "followupAfterDays",
  "messageRecentDays",
  "recentConnectionsScan",
  "minDelaySec",
  "maxDelaySec",
  "minScoreToConnect",
  "maxConnectsPerCompany",
  "maxCompaniesFromPosts",
  "peopleQueries",
  "searchQueries",
  "companyRoleQueries",
  "targetTitleKeywords",
  "skipTitleKeywords",
  "followupTemplate",
];

export const DEFAULT_CONFIG = {
  yourName: "",
  resumeLink: "",
  messageTemplate: `Hi {first_name},

I hope you're doing well. I'm reaching out to explore opportunities and would value a brief conversation if the timing works.

If there are any relevant openings on your team — or someone you could point me to — I'd really appreciate it.

Thank you for your time.
{your_name}`,
  followupTemplate: `Hi {first_name}, just a quick follow-up on my earlier note. No worries if the timing isn't right — thanks either way.

{your_name}`,
  peopleQueries: [
    "Talent Acquisition software engineer",
    "Technical Recruiter SDE",
    "University Recruiter software",
    "Campus Recruiter engineer",
    "Engineering Manager hiring",
    "Tech Lead software engineer",
    "Hiring Manager software engineer",
    "HR Recruiter fresher software",
    "People Partner engineering",
  ],
  searchQueries: [
    "hiring SDE intern",
    "hiring software engineer intern",
    "hiring SWE fresher",
    "hiring junior software engineer",
  ],
  companyRoleQueries: [
    "Talent Acquisition",
    "Technical Recruiter",
    "Engineering Manager",
    "Tech Lead",
    "Hiring Manager",
  ],
  targetTitleKeywords: [
    "talent acquisition",
    "technical recruiter",
    "recruiter",
    "university recruiter",
    "campus recruiter",
    "sourcer",
    "talent partner",
    "people partner",
    "hr business partner",
    "human resources",
    "hiring manager",
    "engineering manager",
    "eng manager",
    "engineering lead",
    "tech lead",
    "technical lead",
    "team lead",
    "software engineering manager",
    "director of engineering",
    "head of engineering",
    "vp engineering",
    "cto",
    "founder",
    "co-founder",
    "staff engineer",
    "principal engineer",
    "senior software",
    "senior sde",
    "sde 2",
    "sde-2",
    "sde ii",
  ],
  skipTitleKeywords: [
    "job alert",
    "jobs update",
    "vacancy alert",
    "daily jobs",
    "job opening bot",
    "open to work",
    "actively looking",
    "seeking opportunities",
    "content creator",
    "linkedin top voice",
  ],
  minScoreToConnect: 3,
  maxConnectsPerCompany: 4,
  maxCompaniesFromPosts: 8,
  maxConnectsPerDay: DEFAULT_CAPS.maxConnectsPerDay,
  maxMessagesPerDay: DEFAULT_CAPS.maxMessagesPerDay,
  maxFollowupsPerDay: 10,
  followupAfterDays: 6,
  messageRecentDays: 7,
  recentConnectionsScan: 60,
  minDelaySec: 25,
  maxDelaySec: 70,
  // Follow-up off by default; admin can re-enable after unlock.
  followupEnabled: false,
  adminUnlocked: false,
  live: false,
};

/** Apply default ceilings when admin flag is off. */
export function enforceDefaultLimits(cfg) {
  const next = { ...cfg };
  if (!next.adminUnlocked) {
    next.maxConnectsPerDay = Math.min(
      Number(next.maxConnectsPerDay) || DEFAULT_CAPS.maxConnectsPerDay,
      DEFAULT_CAPS.maxConnectsPerDay
    );
    next.maxMessagesPerDay = Math.min(
      Number(next.maxMessagesPerDay) || DEFAULT_CAPS.maxMessagesPerDay,
      DEFAULT_CAPS.maxMessagesPerDay
    );
    next.followupEnabled = false;
  }
  return next;
}

export const CONNECTIONS_URL =
  "https://www.linkedin.com/mynetwork/invite-connect/connections/?sortType=RECENTLY_ADDED";

export function nowIso() {
  return new Date().toISOString().slice(0, 19);
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function cleanProfileUrl(u) {
  const m = String(u || "").match(/linkedin\.com\/in\/([^/?#]+)/i);
  return m ? `https://www.linkedin.com/in/${m[1]}/` : null;
}

export function firstName(full) {
  const titles = new Set(["dr", "mr", "ms", "mrs", "prof"]);
  const parts = String(full || "")
    .split(/\s+/)
    .map((p) => p.replace(/[^\w'-]/g, ""))
    .filter((p) => p && !titles.has(p.toLowerCase()));
  if (!parts.length) return "";
  const p = parts[0];
  return p === p.toUpperCase() || p === p.toLowerCase()
    ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()
    : p;
}

export function scoreHeadline(text, cfg) {
  const t = String(text || "").toLowerCase();
  let score = 0;
  for (const kw of cfg.targetTitleKeywords || []) {
    if (t.includes(kw)) score += 3;
  }
  for (const kw of cfg.skipTitleKeywords || []) {
    if (t.includes(kw)) score -= 5;
  }
  if (/\bat\s+[a-za-z]/.test(t) || t.includes(" @ ")) score += 1;
  if (["hiring", "we're hiring", "open role", "openings"].some((x) => t.includes(x))) {
    score += 1;
  }
  return score;
}

export function extractCompany(text) {
  if (!text) return null;
  const chunks = String(text).split(/[|\n·•]/);
  const blob = chunks.slice(0, 6).join(" ");
  let m = blob.match(
    /\b(?:at|@)\s+([A-Z][A-Za-z0-9&.'\-\s]{1,50}?)(?=\s*[|\n·•]|$)/
  );
  if (!m) {
    m = String(text)
      .slice(0, 400)
      .match(/\bat\s+([A-Z][A-Za-z0-9&.'\-\s]{1,50}?)(?=\s*[|\n·•]|$)/);
  }
  if (!m) return null;
  const company = m[1].replace(/\s+/g, " ").replace(/[ .,|\-]+$/g, "").trim();
  if (company.length < 2 || ["linkedin", "the", "a"].includes(company.toLowerCase())) {
    return null;
  }
  return company.slice(0, 80);
}

export function peopleSearchUrl(keywords) {
  return (
    "https://www.linkedin.com/search/results/people/?keywords=" +
    encodeURIComponent(keywords) +
    "&origin=GLOBAL_SEARCH_HEADER"
  );
}

export function customInviteUrl(vanity) {
  return `https://www.linkedin.com/preload/custom-invite/?vanityName=${encodeURIComponent(vanity)}`;
}

export function profileVanity(url) {
  const c = cleanProfileUrl(url) || url;
  return c.replace(/\/+$/, "").split("/").pop();
}

export function formatMessage(tpl, vars) {
  return String(tpl || "")
    .replaceAll("{first_name}", vars.first_name || "")
    .replaceAll("{your_name}", vars.your_name || "")
    .replaceAll("{resume_link}", vars.resume_link || "");
}
