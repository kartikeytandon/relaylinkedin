import { initBlobs, json, noContent, clientIp } from "./lib/http.mjs";
import { attachDevice, getLicenseByKey } from "./lib/license-store.mjs";
import { accessTtlSec, licenseJwtSecret } from "./lib/config.mjs";
import { signJwt } from "./lib/crypto-util.mjs";

import { kvIncr } from "./lib/kv.mjs";

async function rateLimit(ip) {
  const hour = new Date().toISOString().slice(0, 13);
  const k = `rl:act:${hour}:${ip}`;
  const n = await kvIncr(k);
  return n <= 120;
}

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  if (!(await rateLimit(clientIp(event)))) return json(429, { error: "rate_limited" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const licenseKey = body.license_key || body.licenseKey;
  const deviceId = String(body.device_id || body.deviceId || "").trim();

  const license = await getLicenseByKey(licenseKey);
  if (!license) return json(403, { error: "invalid_license" });
  if (license.expired) return json(403, { error: "license_expired", valid_until: license.valid_until });

  let refresh_token;
  try {
    const out = await attachDevice(license, deviceId);
    refresh_token = out.refresh_token;
    license.devices = out.license.devices;
  } catch (e) {
    if (e.code === "DEVICE_LIMIT") {
      return json(403, { error: "device_limit", max_devices: license.max_devices });
    }
    throw e;
  }

  let secret;
  try {
    secret = licenseJwtSecret();
  } catch {
    return json(503, { error: "license_service_not_configured" });
  }
  const access_token = await signJwt(
    { sub: license.id, device: deviceId, plan: "pro" },
    secret,
    accessTtlSec()
  );

  return json(200, {
    ok: true,
    access_token,
    refresh_token,
    expires_in: accessTtlSec(),
    valid_until: license.valid_until,
    lifetime: !!license.lifetime,
    plan_id: license.plan_id || null,
    email: license.email,
  });
}