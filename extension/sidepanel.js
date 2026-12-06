const logEl = document.getElementById("log");
const liveEl = document.getElementById("live");
const modeStrip = document.querySelector(".mode-strip");
const runningPill = document.getElementById("runningPill");
const adminPanel = document.getElementById("adminPanel");

const PIPE_ORDER = [
  "queued",
  "requested",
  "connected",
  "messaged",
  "followed_up",
  "replied",
  "skipped",
  "failed",
];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth() + 1;
let calReport = null;
let selectedDay = null;
let adminUiVisible = false;

function appendLog(line) {
  const ts = new Date().toLocaleTimeString();
  logEl.textContent += `[${ts}] ${line}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}

function send(type, payload = {}) {
  return chrome.runtime.sendMessage({ type, ...payload });
}

function pct(used, cap) {
  if (!cap) return 0;
  return Math.max(0, Math.min(100, Math.round((used / cap) * 100)));
}

function updateModeUi(live) {
  const eyebrow = document.getElementById("modeEyebrow");
  const title = document.getElementById("modeTitle");
  const hint = document.getElementById("modeHint");
  modeStrip.classList.toggle("is-live", !!live);
  if (live) {
    eyebrow.textContent = "Live";
    title.textContent = "Sending enabled";
    hint.textContent = "Invites and messages will actually be sent.";
  } else {
    eyebrow.textContent = "Dry run";
    title.textContent = "Safe preview";
    hint.textContent = "Opens profiles and drafts messages without sending.";
  }
}

function setMeter(id, used, cap) {
  const el = document.getElementById(id);
  const bar = document.getElementById(`${id}Bar`);
  if (!el || !bar) return;
  el.textContent = `${used} / ${cap}`;
  bar.style.width = `${pct(used, cap)}%`;
}

function renderPipeline(counts) {
  const box = document.getElementById("counts");
  box.innerHTML = "";
  const entries = PIPE_ORDER
    .filter((k) => counts[k])
    .map((k) => [k, counts[k]])
    .concat(Object.entries(counts || {}).filter(([k]) => !PIPE_ORDER.includes(k)));

  if (!entries.length) {
    box.innerHTML = `<div class="pipe empty">No people in the pipeline yet. Run Find to discover leads.</div>`;
    return;
  }

  for (const [k, v] of entries) {
    const el = document.createElement("div");
    el.className = "pipe";
    el.innerHTML = `<span class="k">${k.replaceAll("_", " ")}</span><span class="v">${v}</span>`;
    box.appendChild(el);
  }
}

function applyAdminUi(cfg) {
  const unlocked = !!cfg.adminUnlocked;
  // Never show admin chrome unless secretly revealed this session.
  adminPanel.classList.toggle("hidden", !adminUiVisible);
  if (!adminUiVisible) return;

  document.getElementById("adminLockBox").classList.toggle("hidden", unlocked);
  document.getElementById("adminControls").classList.toggle("hidden", !unlocked);
  document.getElementById("adminStatus").textContent = unlocked
    ? "Unlocked"
    : "Enter flag to unlock";

  const msgInput = document.getElementById("messages");
  msgInput.max = unlocked ? "" : String(cfg.maxMessagesPerDay);
  msgInput.placeholder = `Max ${cfg.maxMessagesPerDay}`;
}

function fillSettings(cfg) {
  document.getElementById("cfgName").value = cfg.yourName || "";
  document.getElementById("cfgResume").value = cfg.resumeLink || "";
  document.getElementById("cfgMsg").value = cfg.messageTemplate || "";

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };
  set("cfgConnects", cfg.maxConnectsPerDay);
  set("cfgMessages", cfg.maxMessagesPerDay);
  set("cfgRecentDays", cfg.messageRecentDays);
  set("cfgMinDelay", cfg.minDelaySec);
  set("cfgMaxDelay", cfg.maxDelaySec);
  set("cfgMinScore", cfg.minScoreToConnect);
  set("cfgFollowups", cfg.maxFollowupsPerDay);
  set("cfgFollowDays", cfg.followupAfterDays);
  set("cfgFu", cfg.followupTemplate || "");
  set("cfgPeopleQ", (cfg.peopleQueries || []).join("\n"));
  const fu = document.getElementById("cfgFollowupEnabled");
  if (fu) fu.checked = !!cfg.followupEnabled;

  applyAdminUi(cfg);
}

function dayKey(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function showDayDetail(key) {
  selectedDay = key;
  const box = document.getElementById("calDetail");
  const stats = (calReport && calReport.days && calReport.days[key]) || {
    connects: 0,
    messages: 0,
    accepts: 0,
  };
  box.innerHTML = `
    <div class="cal-detail-head">${key}</div>
    <div class="cal-detail-stats">
      <div><span>Connects</span><strong>${stats.connects}</strong></div>
      <div><span>Messages</span><strong>${stats.messages}</strong></div>
      <div><span>Accepts</span><strong>${stats.accepts}</strong></div>
    </div>
  `;
  document.querySelectorAll(".cal-day").forEach((el) => {
    el.classList.toggle("is-selected", el.dataset.day === key);
  });
}

function renderCalendar(report) {
  calReport = report;
  document.getElementById("calLabel").textContent =
    `${MONTHS[report.month - 1]} ${report.year}`;

  const grid = document.getElementById("calGrid");
  grid.innerHTML = "";

  for (let i = 0; i < report.startWeekday; i++) {
    const pad = document.createElement("div");
    pad.className = "cal-day is-pad";
    grid.appendChild(pad);
  }

  const today = new Date();
  const todayKey = dayKey(today.getFullYear(), today.getMonth() + 1, today.getDate());

  for (let d = 1; d <= report.dayNums; d++) {
    const key = dayKey(report.year, report.month, d);
    const stats = report.days[key] || { connects: 0, messages: 0, accepts: 0 };
    const total = stats.connects + stats.messages + stats.accepts;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cal-day";
    if (key === todayKey) btn.classList.add("is-today");
    if (total > 0) btn.classList.add("has-activity");
    if (key === selectedDay) btn.classList.add("is-selected");
    btn.dataset.day = key;
    btn.innerHTML = `
      <span class="cal-num">${d}</span>
      <span class="cal-stats">${total ? `C${stats.connects} M${stats.messages}` : ""}</span>
    `;
    btn.addEventListener("click", () => showDayDetail(key));
    grid.appendChild(btn);
  }

  if (selectedDay && selectedDay.startsWith(
    `${report.year}-${String(report.month).padStart(2, "0")}`
  )) {
    showDayDetail(selectedDay);
  }
}

async function loadCalendar() {
  const res = await send("outreach:dailyReport", { year: calYear, month: calMonth });
  if (!res?.ok) return;
  renderCalendar(res.report);
}

let heartbeatTimer = null;

function setBusy(busy) {
  document.querySelectorAll("[data-job], #saveCfg, #saveAdminCfg, #exportBtn").forEach((b) => {
    b.disabled = busy;
  });
  runningPill.classList.toggle("hidden", !busy);

  if (busy && !heartbeatTimer) {
    heartbeatTimer = setInterval(async () => {
      try {
        const res = await send("outreach:heartbeat");
        if (res && res.running === false) {
          setBusy(false);
          appendLog("Job is no longer running (worker restarted or finished).");
          refreshStatus();
        }
      } catch (_) {
        /* ignore */
      }
    }, 12000);
  }
  if (!busy && heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function showProToast(show) {
  const toast = document.getElementById("proToast");
  if (!toast) return;
  toast.classList.toggle("hidden", !show);
}

function applyLicenseUi(license) {
  const active = !!license?.active;
  document.body.classList.toggle("license-locked", !active);
  const meta = document.getElementById("licenseMeta");
  const err = document.getElementById("licenseErr");

  if (active) {
    err?.classList.add("hidden");
    showProToast(false);
    if (meta) {
      meta.textContent = license.valid_until
        ? `Active until ${new Date(license.valid_until).toLocaleDateString()}`
        : "Lifetime license · never expires";
    }
  } else {
    if (liveEl.checked) {
      liveEl.checked = false;
      updateModeUi(false);
      send("outreach:saveConfig", { config: { live: false } }).catch(() => {});
    }
    if (license?.reason && license.reason !== "not_activated") {
      err.textContent = String(license.reason).replaceAll("_", " ");
      err.classList.remove("hidden");
    }
  }
}

async function refreshStatus() {
  const res = await send("outreach:getStatus");
  if (!res?.ok) return;
  const { counts, today, caps, pendingMessages, messageRecentDays, config, running, license } = res;

  applyLicenseUi(license || { active: false });

  setMeter("mConnects", today.requests, caps.connects);
  setMeter("mMessages", today.messages, caps.messages);

  document.getElementById("pendingMsg").textContent =
    `${pendingMessages} in last ${messageRecentDays}d`;

  renderPipeline(counts || {});

  liveEl.checked = !!config.live;
  updateModeUi(!!config.live);

  // Admin must re-reveal each session (hidden from normal users).
  fillSettings(config);
  setBusy(!!running);
  await loadCalendar();
}

/* ---------- secret admin reveal (not shown to normal users) ---------- */
let logoClicks = [];
document.getElementById("brandLogo").addEventListener("click", () => {
  const now = Date.now();
  logoClicks = logoClicks.filter((t) => now - t < 4000);
  logoClicks.push(now);
  if (logoClicks.length >= 7) {
    logoClicks = [];
    adminUiVisible = true;
    adminPanel.classList.remove("hidden");
    adminPanel.open = true;
    appendLog("Admin panel revealed (this session only).");
    refreshStatus();
  }
});

liveEl.addEventListener("change", async () => {
  if (document.body.classList.contains("license-locked") && liveEl.checked) {
    liveEl.checked = false;
    updateModeUi(false);
    showProToast(true);
    document.getElementById("proPanel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    appendLog("Live needs Relay Pro — buy a license or paste your key above.");
    return;
  }
  showProToast(false);
  updateModeUi(liveEl.checked);
  await send("outreach:saveConfig", { config: { live: liveEl.checked } });
  appendLog(`Mode → ${liveEl.checked ? "LIVE (will send)" : "dry run"}`);
});

document.getElementById("proToastDismiss")?.addEventListener("click", () => {
  showProToast(false);
});

document.querySelectorAll("[data-job]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const job = btn.dataset.job;
    const limitVal = document.getElementById("limit").value;
    const messagesVal = document.getElementById("messages").value;
    setBusy(true);
    appendLog(`Starting ${job}…`);
    try {
      const res = await send("outreach:run", {
        job,
        opts: {
          live: liveEl.checked,
          limit: limitVal ? Number(limitVal) : null,
          messages: messagesVal ? Number(messagesVal) : null,
        },
      });
      if (!res?.ok) {
        const msg = res?.error || "failed";
        appendLog(`Error: ${msg}`);
        if (res?.code === "not_activated" || /license|Relay Pro/i.test(msg)) {
          showProToast(true);
          await refreshStatus();
        }
        setBusy(false);
      }
    } catch (e) {
      appendLog(`Error: ${e.message || e}`);
      setBusy(false);
    }
  });
});

document.getElementById("stop").addEventListener("click", async () => {
  appendLog("Stop requested");
  setBusy(false);
  try {
    await send("outreach:stop");
  } catch (_) {
    /* ignore */
  }
});

document.getElementById("clearLog").addEventListener("click", () => {
  logEl.textContent = "";
});

document.getElementById("refreshBtn").addEventListener("click", () => refreshStatus());

document.getElementById("calPrev").addEventListener("click", async () => {
  calMonth -= 1;
  if (calMonth < 1) {
    calMonth = 12;
    calYear -= 1;
  }
  selectedDay = null;
  await loadCalendar();
});

document.getElementById("calNext").addEventListener("click", async () => {
  calMonth += 1;
  if (calMonth > 12) {
    calMonth = 1;
    calYear += 1;
  }
  selectedDay = null;
  await loadCalendar();
});

document.getElementById("exportBtn").addEventListener("click", async () => {
  const res = await send("outreach:export");
  if (!res?.ok) return appendLog("Export failed");
  const blob = new Blob([res.json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `relay_export_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  appendLog("Exported people JSON");
});

document.getElementById("saveCfg").addEventListener("click", async () => {
  const config = {
    yourName: document.getElementById("cfgName").value.trim(),
    resumeLink: document.getElementById("cfgResume").value.trim(),
    messageTemplate: document.getElementById("cfgMsg").value,
    live: liveEl.checked,
  };
  await send("outreach:saveConfig", { config });
  appendLog("Settings saved");
  await refreshStatus();
});

document.getElementById("unlockAdminBtn").addEventListener("click", async () => {
  if (!adminUiVisible) return;
  const code = document.getElementById("adminCode").value;
  const res = await send("outreach:unlockAdmin", { code });
  if (!res?.ok) {
    appendLog(`Unlock failed: ${res?.error || "invalid"}`);
    return;
  }
  document.getElementById("adminCode").value = "";
  appendLog("Admin unlocked");
  await refreshStatus();
});

document.getElementById("lockAdminBtn").addEventListener("click", async () => {
  await send("outreach:lockAdmin");
  adminUiVisible = false;
  adminPanel.classList.add("hidden");
  adminPanel.open = false;
  appendLog("Admin locked and hidden");
  await refreshStatus();
});

document.getElementById("saveAdminCfg").addEventListener("click", async () => {
  if (!adminUiVisible) return;
  const peopleQueries = document
    .getElementById("cfgPeopleQ")
    .value.split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const config = {
    maxConnectsPerDay: Number(document.getElementById("cfgConnects").value) || 15,
    maxMessagesPerDay: Number(document.getElementById("cfgMessages").value) || 20,
    messageRecentDays: Number(document.getElementById("cfgRecentDays").value) || 7,
    minDelaySec: Number(document.getElementById("cfgMinDelay").value) || 25,
    maxDelaySec: Number(document.getElementById("cfgMaxDelay").value) || 70,
    minScoreToConnect: Number(document.getElementById("cfgMinScore").value) || 3,
    followupEnabled: document.getElementById("cfgFollowupEnabled").checked,
    maxFollowupsPerDay: Number(document.getElementById("cfgFollowups").value) || 10,
    followupAfterDays: Number(document.getElementById("cfgFollowDays").value) || 6,
    followupTemplate: document.getElementById("cfgFu").value,
    peopleQueries,
  };
  const res = await send("outreach:saveConfig", { config });
  if (!res?.ok) appendLog(`Admin save failed: ${res?.error || "error"}`);
  else appendLog("Admin config saved");
  await refreshStatus();
});

document.getElementById("pushConfigBtn").addEventListener("click", async () => {
  if (!adminUiVisible) return;
  const json = document.getElementById("pushConfigJson").value.trim();
  if (!json) return appendLog("Paste config JSON first");
  const res = await send("outreach:pushConfig", { json });
  if (!res?.ok) appendLog(`Push failed: ${res?.error || "error"}`);
  else {
    appendLog("Config pushed");
    document.getElementById("pushConfigJson").value = "";
  }
  await refreshStatus();
});

document.getElementById("exportConfigBtn").addEventListener("click", async () => {
  if (!adminUiVisible) return;
  const res = await send("outreach:exportConfig");
  if (!res?.ok) return appendLog("Config export failed");
  const blob = new Blob([res.json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `relay_config_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  appendLog("Exported admin config");
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "log" && msg.line) appendLog(msg.line);
  if (msg?.type === "done" || msg?.type === "error" || msg?.type === "stopped") {
    setBusy(false);
    refreshStatus();
  }
});

async function activateFromInput() {
  const input = document.getElementById("licenseKeyInput");
  const license_key = input.value;
  const err = document.getElementById("licenseErr");
  err.classList.add("hidden");
  if (!license_key.trim()) {
    err.textContent = "Paste the RELAY-… key from your purchase email or success page.";
    err.classList.remove("hidden");
    input.focus();
    return;
  }
  const btn = document.getElementById("activateLicenseBtn");
  btn.disabled = true;
  btn.textContent = "Activating…";
  const res = await send("outreach:licenseActivate", { license_key });
  btn.disabled = false;
  btn.textContent = "Activate";
  if (!res?.ok) {
    err.textContent = (res?.error || "Activation failed").replaceAll("_", " ");
    err.classList.remove("hidden");
    return;
  }
  input.value = "";
  showProToast(false);
  appendLog("Relay Pro activated — Live is unlocked.");
  await refreshStatus();
}

document.getElementById("activateLicenseBtn").addEventListener("click", activateFromInput);
document.getElementById("licenseKeyInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    activateFromInput();
  }
});

document.getElementById("licenseSignOutBtn").addEventListener("click", async () => {
  await send("outreach:licenseClear");
  appendLog("License cleared on this device. Live stays locked until you activate again.");
  await refreshStatus();
});

refreshStatus();
appendLog("Dry run is free. Activate Relay Pro to enable Live.");
