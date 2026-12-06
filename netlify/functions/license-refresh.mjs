import { initBlobs, json, noContent, clientIp } from "./lib/http.mjs";
import { getLicenseById, rotateRefreshToken } from "./lib/license-store.mjs";
import { accessTtlSec, licenseJwtSecret } from "./lib/config.mjs";
import { signJwt } from "./lib/crypto-util.mjs";

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const licenseId = String(body.license_id || "").trim();
  const deviceId = String(body.device_id || "").trim();
  const refreshToken = String(body.refresh_token || "").trim();
  if (!licenseId || !deviceId || !refreshToken) {
    return json(400, { error: "missing_fields" });
  }

  const license = await getLicenseById(licenseId);
  if (!license || license.revoked) return json(403, { error: "invalid_license" });
  if (license.valid_until && new Date(license.valid_until).getTime() < Date.now()) {
    return json(403, { error: "license_expired" });
  }

  let newRefresh;
  try {
    newRefresh = await rotateRefreshToken(license, deviceId, refreshToken);
  } catch (e) {
    if (e.code === "INVALID_REFRESH") return json(403, { error: "invalid_refresh" });
    throw e;
  }

  const access_token = await signJwt(
    { sub: license.id, device: deviceId, plan: "pro" },
    licenseJwtSecret(),
    accessTtlSec()
  );

  console.log("[license-refresh]", { licenseId, deviceId, ip: clientIp(event) });

  return json(200, {
    ok: true,
    access_token,
    refresh_token: newRefresh,
    expires_in: accessTtlSec(),
    valid_until: license.valid_until,
  });
}