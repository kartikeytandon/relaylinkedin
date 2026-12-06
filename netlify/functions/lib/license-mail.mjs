import { resolvePlan } from "./config.mjs";
import { sendLicenseEmail } from "./email.mjs";

/** Fire-and-forget safe wrapper used by webhooks / grants. */
export async function notifyLicenseIssued({ result, planId }) {
  if (!result || result.duplicate) {
    return { sent: false, reason: "duplicate_or_missing" };
  }
  const license = result.license;
  const licenseKey = result.license_key || license?.license_key;
  const email = license?.email || "";
  const plan = planId ? resolvePlan(planId) : null;
  const planLabel = plan?.label
    ? `Relay Pro — ${plan.label}`
    : "Relay Pro";

  try {
    const out = await sendLicenseEmail({
      email,
      licenseKey,
      license,
      planLabel,
    });
    if (!out.sent) {
      console.error("[email] license mail not sent", out.reason, { email });
    }
    return out;
  } catch (err) {
    console.error("[email] license mail error", err);
    return { sent: false, reason: err?.message || "send_failed" };
  }
}
