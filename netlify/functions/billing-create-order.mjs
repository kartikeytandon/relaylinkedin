import { initBlobs, json, noContent, clientIp } from "./lib/http.mjs";
import { createPendingOrder } from "./lib/license-store.mjs";
import {
  resolvePlan,
  listPlans,
  planCurrency,
  paymentProvider,
  razorpayKeyId,
  razorpayKeySecret,
  dodoApiKey,
  dodoApiBase,
  dodoEnvironment,
  digigiftsPayOrigin,
  siteUrl,
} from "./lib/config.mjs";
import { randomToken } from "./lib/crypto-util.mjs";
import { kvIncr } from "./lib/kv.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function rateLimit(ip) {
  const hour = new Date().toISOString().slice(0, 13);
  const k = `rl:order:${hour}:${ip}`;
  const n = await kvIncr(k);
  return n <= 40;
}

function plansPayload() {
  return listPlans().map((p) => ({
    id: p.id,
    label: p.label,
    blurb: p.blurb,
    amount_paise: p.amount_paise,
    amount_rupees: p.amount_paise / 100,
    days: p.days,
    lifetime: p.lifetime,
    popular: !!p.popular,
    configured:
      paymentProvider() === "razorpay"
        ? !!(razorpayKeyId() && razorpayKeySecret())
        : !!p.product_id,
  }));
}

async function createRazorpayOrder({ plan, email, name }) {
  const keyId = razorpayKeyId();
  const keySecret = razorpayKeySecret();
  if (!keyId || !keySecret) return { error: json(503, { error: "billing_not_configured" }) };

  const amountPaise = plan.amount_paise;
  const currency = planCurrency();
  const orderIdLocal = `relay_${Date.now().toString(36)}_${randomToken(4)}`.slice(0, 40);
  const planLabel = `Relay Pro — ${plan.label}`;
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  let res;
  try {
    res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency,
        receipt: orderIdLocal,
        notes: {
          email,
          name: name || "",
          plan: plan.id,
          product: "relay-pro",
          relay_order_id: orderIdLocal,
        },
      }),
    });
  } catch (e) {
    console.error("[billing-create-order] razorpay fetch", e);
    return {
      error: json(502, {
        error: "razorpay_unreachable",
        detail: e?.message || "network_error",
      }),
    };
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("[billing-create-order]", res.status, data);
    return {
      error: json(502, {
        error: "razorpay_order_failed",
        detail: data.error?.description || JSON.stringify(data),
      }),
    };
  }

  // Use Razorpay order id as our KV key so webhook payment.order_id matches.
  await createPendingOrder({
    orderId: data.id,
    email,
    amount: amountPaise,
    currency,
    planId: plan.id,
    planDays: plan.days,
    lifetime: plan.lifetime,
    planLabel,
  });

  return {
    ok: {
      order_id: data.id,
      relay_order_id: orderIdLocal,
      amount: amountPaise,
      currency,
      key_id: keyId,
      email,
      name: name || "",
      provider: "razorpay",
      plan_id: plan.id,
      plan_label: planLabel,
      plan_days: plan.days,
      lifetime: plan.lifetime,
    },
  };
}

async function createDodoCheckout({ plan, email, name }) {
  if (!plan.product_id) {
    return {
      error: json(503, {
        error: "plan_product_not_configured",
        detail: `Set DODO_PRODUCT_${plan.id.toUpperCase()} to a Dodo product id (pdt_...)`,
      }),
    };
  }
  const apiKey = dodoApiKey();
  if (!apiKey) return { error: json(503, { error: "billing_not_configured" }) };

  const amountPaise = plan.amount_paise;
  const currency = planCurrency();
  const orderId = `relay_${Date.now().toString(36)}_${randomToken(4)}`.slice(0, 45);
  const planLabel = `Relay Pro — ${plan.label}`;
  const returnUrl = `${siteUrl()}/success.html?order_id=${encodeURIComponent(orderId)}`;

  await createPendingOrder({
    orderId,
    email,
    amount: amountPaise,
    currency,
    planId: plan.id,
    planDays: plan.days,
    lifetime: plan.lifetime,
    planLabel,
  });

  let res;
  try {
    res = await fetch(`${dodoApiBase()}/checkouts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        product_cart: [{ product_id: plan.product_id, quantity: 1 }],
        customer: { email, name: name || email.split("@")[0] },
        return_url: returnUrl,
        billing_currency: currency,
        metadata: {
          order_id: orderId,
          plan: plan.id,
          email,
          product: "relay-pro",
        },
      }),
    });
  } catch (e) {
    return {
      error: json(502, {
        error: "dodo_unreachable",
        detail: e?.message || "network_error",
      }),
    };
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.checkout_url) {
    return {
      error: json(502, {
        error: "dodo_checkout_failed",
        detail: data.message || data.code || "missing_checkout_url",
      }),
    };
  }

  return {
    ok: {
      order_id: orderId,
      checkout_url: data.checkout_url,
      amount: amountPaise,
      currency,
      email,
      mode: dodoEnvironment(),
      provider: "dodo",
      plan_id: plan.id,
      plan_label: planLabel,
      plan_days: plan.days,
      lifetime: plan.lifetime,
    },
  };
}

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod === "GET") {
    return json(200, {
      currency: planCurrency(),
      provider: paymentProvider(),
      pay_origin: digigiftsPayOrigin(),
      plans: plansPayload(),
    });
  }
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const ip = clientIp(event);
  if (!(await rateLimit(ip))) return json(429, { error: "rate_limited" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const email = String(body.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return json(400, { error: "invalid_email" });

  const name = String(body.name || email.split("@")[0] || "Relay customer")
    .trim()
    .slice(0, 100);
  const plan = resolvePlan(body.plan || body.plan_id);

  const result =
    paymentProvider() === "dodo"
      ? await createDodoCheckout({ plan, email, name })
      : await createRazorpayOrder({ plan, email, name });

  if (result.error) return result.error;
  return json(200, result.ok);
}
