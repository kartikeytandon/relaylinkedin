import { initBlobs, json, noContent } from "./lib/http.mjs";
import { getLicenseById } from "./lib/license-store.mjs";
import { accessTtlSec, licenseJwtSecret } from "./lib/config.mjs";
import { verifyJwt } from "./lib/crypto-util.mjs";

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });

  const auth = event.headers.authorization || event.headers.Authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return json(401, { error: "missing_token" });

  const payload = await verifyJwt(token, licenseJwtSecret());
  if (!payload?.sub) return json(401, { error: "invalid_token" });

  const license = await getLicenseById(payload.sub);
  if (!license || license.revoked) return json(403, { error: "license_revoked" });
  if (license.valid_until && new Date(license.valid_until).getTime() < Date.now()) {
    return json(403, { error: "license_expired", valid_until: license.valid_until });
  }

  const deviceOk = (license.devices || []).some((d) => d.device_id === payload.device);
  if (!deviceOk) return json(403, { error: "device_not_registered" });

  return json(200, {
    ok: true,
    active: true,
    valid_until: license.valid_until,
    email: license.email,
    expires_in: accessTtlSec(),
  });
}