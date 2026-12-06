import { LICENSE_API_BASE as LICENSE_API_OVERRIDE } from "./defaults.js";

const LICENSE_API_PROD = "https://relay.devkartikey.com/api";

export function resolveLicenseApiBase() {
  return (LICENSE_API_OVERRIDE || "").replace(/\/$/, "") || LICENSE_API_PROD;
}

const STORAGE_KEYS = {
  deviceId: "relayDeviceId",
  licenseId: "relayLicenseId",
  accessToken: "relayAccessToken",
  refreshToken: "relayRefreshToken",
  accessExp: "relayAccessExp",
  validUntil: "relayValidUntil",
};

export async function getDeviceId() {
  const { [STORAGE_KEYS.deviceId]: existing } = await chrome.storage.local.get(
    STORAGE_KEYS.deviceId
  );
  if (existing) return existing;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [STORAGE_KEYS.deviceId]: id });
  return id;
}

async function saveSession({
  access_token,
  refresh_token,
  expires_in,
  valid_until,
  license_id,
}) {
  const exp = Date.now() + (expires_in || 3600) * 1000 - 60_000;
  await chrome.storage.local.set({
    [STORAGE_KEYS.accessToken]: access_token,
    [STORAGE_KEYS.refreshToken]: refresh_token,
    [STORAGE_KEYS.accessExp]: exp,
    [STORAGE_KEYS.validUntil]: valid_until || "",
    ...(license_id ? { [STORAGE_KEYS.licenseId]: license_id } : {}),
  });
}

export async function clearLicenseSession() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.accessToken,
    STORAGE_KEYS.refreshToken,
    STORAGE_KEYS.accessExp,
    STORAGE_KEYS.validUntil,
    STORAGE_KEYS.licenseId,
  ]);
}

function decodeJwtSub(token) {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return json.sub || null;
  } catch {
    return null;
  }
}

export async function activateLicenseKey(licenseKey) {
  const device_id = await getDeviceId();
  const res = await fetch(`${resolveLicenseApiBase()}/license/activate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ license_key: licenseKey.trim(), device_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "activation_failed");
    err.code = data.error;
    err.detail = data;
    throw err;
  }
  const license_id = decodeJwtSub(data.access_token);
  await saveSession({ ...data, license_id });
  return data;
}

async function refreshAccessToken() {
  const store = await chrome.storage.local.get([
    STORAGE_KEYS.refreshToken,
    STORAGE_KEYS.licenseId,
    STORAGE_KEYS.deviceId,
  ]);
  const refresh_token = store[STORAGE_KEYS.refreshToken];
  const license_id = store[STORAGE_KEYS.licenseId];
  const device_id = store[STORAGE_KEYS.deviceId];
  if (!refresh_token || !license_id || !device_id) {
    throw new Error("not_activated");
  }
  const res = await fetch(`${resolveLicenseApiBase()}/license/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token, license_id, device_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === "invalid_refresh" || data.error === "license_expired") {
      await clearLicenseSession();
    }
    const err = new Error(data.error || "refresh_failed");
    err.code = data.error;
    throw err;
  }
  await saveSession({ ...data, license_id });
  return data;
}

async function verifyAccessToken(token) {
  const res = await fetch(`${resolveLicenseApiBase()}/license/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return false;
  const data = await res.json().catch(() => ({}));
  return !!data.active;
}

/** Returns true if user may run outreach (paid + valid session). */
export async function ensureLicensed() {
  const store = await chrome.storage.local.get([
    STORAGE_KEYS.accessToken,
    STORAGE_KEYS.accessExp,
    STORAGE_KEYS.validUntil,
  ]);
  const validUntil = store[STORAGE_KEYS.validUntil];
  if (validUntil && new Date(validUntil).getTime() < Date.now()) {
    await clearLicenseSession();
    return { ok: false, reason: "license_expired" };
  }

  let token = store[STORAGE_KEYS.accessToken];
  const exp = store[STORAGE_KEYS.accessExp] || 0;

  if (token && Date.now() < exp) {
    return { ok: true };
  }

  if (token && Date.now() < exp + 5 * 60_000) {
    const live = await verifyAccessToken(token);
    if (live) return { ok: true };
  }

  try {
    await refreshAccessToken();
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.code || e.message || "not_activated" };
  }
}

export async function getLicenseSummary() {
  const store = await chrome.storage.local.get([
    STORAGE_KEYS.validUntil,
    STORAGE_KEYS.accessToken,
  ]);
  if (!store[STORAGE_KEYS.accessToken]) return { active: false };
  const lic = await ensureLicensed();
  return {
    active: lic.ok,
    valid_until: store[STORAGE_KEYS.validUntil] || null,
    reason: lic.reason,
  };
}