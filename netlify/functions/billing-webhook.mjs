import { initBlobs, json } from "./lib/http.mjs";
import { markOrderPaid, getOrder } from "./lib/license-store.mjs";
import {
  maxDevices,
  resolvePlan,
  paymentProvider,
  razorpayWebhookSecret,
  dodoWebhookKey,
} from "./lib/config.mjs";
import { verifyRazorpayWebhook, verifyDodoWebhook } from "./lib/crypto-util.mjs";
import { notifyLicenseIssued } from "./lib/license-mail.mjs";

function headersLower(event) {
  const out = {};
  for (const [k, v] of Object.entries(event.headers || {})) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

async function handleRazorpay(rawBody, headers) {
  const secret = razorpayWebhookSecret();
  if (!secret) return json(503, { error: "webhook_not_configured" });

  const sig = headers["x-razorpay-signature"];
  if (!(await verifyRazorpayWebhook(rawBody, sig, secret))) {
    return json(400, { error: "invalid_signature" });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const eventName = payload.event;
  const payment = payload.payload?.payment?.entity;
  if (!payment?.id) return json(200, { ok: true, ignored: true });

  if (eventName !== "payment.captured" && payment.status !== "captured") {
    return json(200, { ok: true, ignored: eventName });
  }

  const orderId = payment.order_id;
  const existing = await getOrder(orderId);
  const email =
    payment.email ||
    payment.notes?.email ||
    existing?.email ||
    "";

  const planId = existing?.plan_id || payment.notes?.plan || null;
  const plan = planId ? resolvePlan(planId) : null;
  const lifetime = existing?.lifetime ?? plan?.lifetime ?? false;
  const planDays = existing?.plan_days ?? plan?.days ?? (lifetime ? null : 30);

  const result = await markOrderPaid({
    orderId,
    paymentId: payment.id,
    email,
    amount: payment.amount || existing?.amount || 0,
    currency: String(payment.currency || existing?.currency || "INR").toUpperCase(),
    planDays,
    lifetime,
    planId: planId || plan?.id || null,
    maxDevices: maxDevices(),
  });

  const mail = await notifyLicenseIssued({
    result,
    planId: planId || plan?.id || null,
  });

  console.log("[billing-webhook:razorpay]", {
    paymentId: payment.id,
    orderId,
    planId,
    duplicate: result.duplicate,
    email_sent: mail.sent,
  });

  return json(200, {
    ok: true,
    license_issued: !result.duplicate,
    email_sent: mail.sent,
  });
}

async function handleDodo(rawBody, headers) {
  const secret = dodoWebhookKey();
  if (!secret) return json(503, { error: "webhook_not_configured" });
  if (!verifyDodoWebhook(rawBody, headers, secret)) {
    return json(400, { error: "invalid_signature" });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_json" });
  }

  if (String(payload.type || "") !== "payment.succeeded") {
    return json(200, { ok: true, ignored: payload.type || "non_success" });
  }

  const data = payload.data || {};
  const meta = data.metadata || {};
  const paymentId = String(data.payment_id || "").trim();
  const orderId = String(meta.order_id || "").trim();
  if (!paymentId || !orderId) {
    return json(200, { ok: true, ignored: "missing_ids" });
  }

  const existing = await getOrder(orderId);
  const email = data.customer?.email || meta.email || existing?.email || "";
  const planId = existing?.plan_id || meta.plan || null;
  const plan = planId ? resolvePlan(planId) : null;
  const lifetime = existing?.lifetime ?? plan?.lifetime ?? false;
  const planDays = existing?.plan_days ?? plan?.days ?? (lifetime ? null : 30);

  const result = await markOrderPaid({
    orderId,
    paymentId: `dodo_${paymentId}`,
    email,
    amount: existing?.amount || Number(data.total_amount ?? data.amount ?? 0) || 0,
    currency: String(data.currency || existing?.currency || "INR").toUpperCase(),
    planDays,
    lifetime,
    planId: planId || plan?.id || null,
    maxDevices: maxDevices(),
  });

  const mail = await notifyLicenseIssued({
    result,
    planId: planId || plan?.id || null,
  });

  return json(200, {
    ok: true,
    license_issued: !result.duplicate,
    email_sent: mail.sent,
  });
}

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body || "";
  const headers = headersLower(event);

  // Auto-detect by signature header so digigifts Razorpay + optional Dodo both work.
  if (headers["x-razorpay-signature"]) {
    return handleRazorpay(rawBody, headers);
  }
  if (headers["webhook-signature"] || paymentProvider() === "dodo") {
    return handleDodo(rawBody, headers);
  }
  if (paymentProvider() === "razorpay") {
    return handleRazorpay(rawBody, headers);
  }
  return json(400, { error: "unknown_webhook" });
}
