export function licenseJwtSecret() {
  const s = (process.env.RELAY_LICENSE_JWT_SECRET || "").trim();
  if (!s || s.length < 32) {
    throw new Error("RELAY_LICENSE_JWT_SECRET not configured (min 32 chars)");
  }
  return s;
}

/** razorpay | dodo — digigifts iframe flow uses razorpay */
export function paymentProvider() {
  const v = (process.env.PAYMENT_PROVIDER || "razorpay").trim().toLowerCase();
  return v === "dodo" ? "dodo" : "razorpay";
}

export function razorpayKeyId() {
  return (process.env.RAZORPAY_KEY_ID || "").trim();
}

export function razorpayKeySecret() {
  return (process.env.RAZORPAY_KEY_SECRET || "").trim();
}

export function razorpayWebhookSecret() {
  return (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
}

export function dodoApiKey() {
  return (process.env.DODO_PAYMENTS_API_KEY || "").trim();
}

export function dodoWebhookKey() {
  return (process.env.DODO_PAYMENTS_WEBHOOK_KEY || "").trim();
}

export function dodoEnvironment() {
  const v = (process.env.DODO_PAYMENTS_ENVIRONMENT || "test_mode").trim().toLowerCase();
  if (v === "live" || v === "live_mode" || v === "production" || v === "prod") {
    return "live_mode";
  }
  return "test_mode";
}

export function dodoApiBase() {
  return dodoEnvironment() === "live_mode"
    ? "https://live.dodopayments.com"
    : "https://test.dodopayments.com";
}

/** Public Relay site (success / marketing) */
export function siteUrl() {
  const fromEnv = (process.env.RELAY_SITE_URL || "").trim().replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  if (process.env.RELAY_DEV_MODE === "true") return "http://127.0.0.1:8888";
  return "https://relay.devkartikey.com";
}

/**
 * Origin that hosts the Razorpay iframe pay page (verified digigifts merchant).
 * Empty / same as siteUrl → use this site's /relay/pay.html (local + dual-domain).
 */
export function digigiftsPayOrigin() {
  const fromEnv = (process.env.DIGIGIFTS_PAY_ORIGIN || "").trim().replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  if (process.env.RELAY_DEV_MODE === "true") return "http://127.0.0.1:8888";
  return "https://digigifts.pro";
}

export const PLANS = {
  trial7: {
    id: "trial7",
    label: "7-day trial",
    blurb: "Try Live for a week",
    amount_paise: 7900,
    days: 7,
    lifetime: false,
  },
  pro30: {
    id: "pro30",
    label: "30 days",
    blurb: "Full month of Live outreach",
    amount_paise: 14900,
    days: 30,
    lifetime: false,
    popular: true,
  },
  lifetime: {
    id: "lifetime",
    label: "Lifetime",
    blurb: "Pay once · never expires",
    amount_paise: 199900,
    days: null,
    lifetime: true,
  },
};

export function defaultPlanId() {
  return (process.env.RELAY_DEFAULT_PLAN || "pro30").trim();
}

export function resolvePlan(planId) {
  const id = String(planId || defaultPlanId()).trim().toLowerCase();
  const base = PLANS[id] || PLANS[defaultPlanId()] || PLANS.pro30;
  const envKey = `RELAY_PLAN_${base.id.toUpperCase()}_PAISE`;
  const override = Number(process.env[envKey] || "");
  const amount_paise =
    Number.isFinite(override) && override > 0 ? override : base.amount_paise;
  const productId = (process.env[`DODO_PRODUCT_${base.id.toUpperCase()}`] || "").trim();
  return { ...base, amount_paise, product_id: productId };
}

export function listPlans() {
  return Object.keys(PLANS).map((id) => resolvePlan(id));
}

export function planCurrency() {
  return (process.env.RELAY_PLAN_CURRENCY || "INR").toUpperCase();
}

export function planDays() {
  return resolvePlan(defaultPlanId()).days ?? 30;
}

export function maxDevices() {
  return Number(process.env.RELAY_MAX_DEVICES_PER_LICENSE || "2");
}

export function accessTtlSec() {
  return Number(process.env.RELAY_ACCESS_TTL_SEC || "3600");
}
