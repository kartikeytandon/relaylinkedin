import { initBlobs, json, noContent } from "./lib/http.mjs";
import { getOrder, markOrderPaid } from "./lib/license-store.mjs";
import { maxDevices, resolvePlan } from "./lib/config.mjs";
import { notifyLicenseIssued } from "./lib/license-mail.mjs";

function devEnabled() {
  return process.env.RELAY_DEV_MODE === "true";
}

/** Local only: fake payment success after Cashfree checkout (no webhook tunnel). */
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

  const orderId = String(body.order_id || "").trim();
  if (!orderId) return json(400, { error: "missing_order_id" });

  const order = await getOrder(orderId);
  if (!order) return json(404, { error: "order_not_found" });
  if (order.status === "paid" && order.license_key) {
    return json(200, { ok: true, license_key: order.license_key, duplicate: true });
  }

  const plan = order.plan_id ? resolvePlan(order.plan_id) : null;
  const lifetime = order.lifetime ?? plan?.lifetime ?? false;
  const planDays = order.plan_days ?? plan?.days ?? (lifetime ? null : 30);

  const paymentId = `dev_sim_${Date.now()}`;
  const result = await markOrderPaid({
    orderId,
    paymentId,
    email: order.email,
    amount: order.amount,
    currency: order.currency,
    planDays,
    lifetime,
    planId: order.plan_id || plan?.id || null,
    maxDevices: maxDevices(),
  });

  const mail = await notifyLicenseIssued({
    result,
    planId: order.plan_id || plan?.id || null,
  });

  return json(200, {
    ok: true,
    license_key: result.license_key,
    plan_id: order.plan_id || null,
    lifetime,
    valid_until: result.license.valid_until,
    email_sent: mail.sent,
    dev: true,
  });
}
