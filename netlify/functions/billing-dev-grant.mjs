import { initBlobs, json, noContent } from "./lib/http.mjs";
import { issueLicenseDirect } from "./lib/license-store.mjs";
import { maxDevices, resolvePlan, defaultPlanId } from "./lib/config.mjs";
import { notifyLicenseIssued } from "./lib/license-mail.mjs";

function devEnabled() {
  return process.env.RELAY_DEV_MODE === "true";
}

export async function handler(event) {
  initBlobs(event);
  if (!devEnabled()) return json(404, { error: "not_found" });
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const email = String(body.email || "test@local.dev").trim().toLowerCase();
  const plan = resolvePlan(body.plan || body.plan_id || defaultPlanId());
  const result = await issueLicenseDirect({
    email,
    planDays: plan.days,
    lifetime: plan.lifetime,
    planId: plan.id,
    maxDevices: maxDevices(),
  });

  const mail = await notifyLicenseIssued({ result, planId: plan.id });

  return json(200, {
    ok: true,
    license_key: result.license_key,
    email,
    plan_id: plan.id,
    lifetime: plan.lifetime,
    valid_until: result.license.valid_until,
    email_sent: mail.sent,
    dev: true,
  });
}
