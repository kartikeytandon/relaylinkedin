import {
  addUrls,
  dailyReport,
  doneToday,
  exportConfigJson,
  exportPeopleJson,
  getConfig,
  lockAdmin,
  pendingMessageCount,
  pushAdminConfig,
  saveConfig,
  statusCounts,
  unlockAdmin,
} from "./lib/db.js";
import {
  isRunning,
  onKeepaliveAlarm,
  requestStop,
  runJob,
} from "./lib/jobs.js";
import { DEFAULT_CAPS } from "./lib/defaults.js";
import {
  activateLicenseKey,
  ensureLicensed,
  getLicenseSummary,
  clearLicenseSession,
} from "./lib/license.js";

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ relayRunning: false, relayAbort: false }).catch(() => {});
});

function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "relay-keepalive") onKeepaliveAlarm();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === "outreach:heartbeat") {
    sendResponse({ ok: true, running: isRunning() });
    return;
  }

  if (msg.type === "outreach:getStatus") {
    (async () => {
      const cfg = await getConfig();
      const counts = await statusCounts();
      const runningNow = isRunning();
      if (!runningNow) {
        await chrome.storage.local.set({ relayRunning: false });
      }
      sendResponse({
        ok: true,
        running: runningNow,
        counts,
        today: {
          requests: await doneToday("requested_at"),
          messages: await doneToday("messaged_at"),
          followups: await doneToday("followed_up_at"),
        },
        caps: {
          connects: cfg.maxConnectsPerDay,
          messages: cfg.maxMessagesPerDay,
          followups: cfg.followupEnabled ? cfg.maxFollowupsPerDay : 0,
        },
        defaultCaps: DEFAULT_CAPS,
        pendingMessages: await pendingMessageCount(cfg.messageRecentDays),
        messageRecentDays: cfg.messageRecentDays,
        config: cfg,
        license: await getLicenseSummary(),
      });
    })();
    return true;
  }

  if (msg.type === "outreach:licenseActivate") {
    activateLicenseKey(msg.license_key || "")
      .then(async (data) => {
        sendResponse({ ok: true, valid_until: data.valid_until });
      })
      .catch((e) =>
        sendResponse({
          ok: false,
          error: e.code || e.message || "activation_failed",
          detail: e.detail,
        })
      );
    return true;
  }

  if (msg.type === "outreach:licenseStatus") {
    getLicenseSummary()
      .then((license) => sendResponse({ ok: true, license }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:licenseClear") {
    clearLicenseSession()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:saveConfig") {
    saveConfig(msg.config || {})
      .then((config) => sendResponse({ ok: true, config }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:unlockAdmin") {
    unlockAdmin(msg.code || "")
      .then((res) => sendResponse(res))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:lockAdmin") {
    lockAdmin()
      .then((config) => sendResponse({ ok: true, config }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:pushConfig") {
    pushAdminConfig(msg.json || msg.config)
      .then((config) => sendResponse({ ok: true, config }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }));
    return true;
  }

  if (msg.type === "outreach:exportConfig") {
    exportConfigJson()
      .then((json) => sendResponse({ ok: true, json }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:dailyReport") {
    const now = new Date();
    const year = Number(msg.year) || now.getFullYear();
    const month = Number(msg.month) || now.getMonth() + 1;
    dailyReport(year, month)
      .then((report) => sendResponse({ ok: true, report }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:addUrls") {
    addUrls(msg.urls || [])
      .then((n) => sendResponse({ ok: true, added: n }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:export") {
    exportPeopleJson()
      .then((json) => sendResponse({ ok: true, json }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:stop") {
    requestStop()
      .then(() => {
        broadcast({ type: "log", line: "Stop requested…" });
        broadcast({ type: "stopped" });
        sendResponse({ ok: true });
      })
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  if (msg.type === "outreach:run") {
    if (isRunning()) {
      sendResponse({ ok: false, error: "A job is already running. Stop it first." });
      return;
    }
    (async () => {
      const job = msg.job;
      const opts = msg.opts || {};
      const wantsLive = !!opts.live;
      if (wantsLive) {
        const lic = await ensureLicensed();
        if (!lic.ok) {
          sendResponse({
            ok: false,
            error: "Relay Pro required for Live. Buy or activate a license at relay.devkartikey.com/checkout.html",
            code: lic.reason || "not_activated",
          });
          return;
        }
      }
      sendResponse({ ok: true, started: true });
      runJob(job, opts, (ev) => broadcast(ev)).catch(() => {});
    })();
    return true;
  }
});
