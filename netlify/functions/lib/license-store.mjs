import {
  generateLicenseKey,
  normalizeLicenseKey,
  randomToken,
  sha256Hex,
} from "./crypto-util.mjs";
import { kvGet, kvSetJSON } from "./kv.mjs";

function licIdFromKey(normalizedKey) {
  return sha256Hex(`relay-lic:${normalizedKey}`);
}

export async function getLicenseById(id) {
  return kvGet(`lic:${id}`, { type: "json" });
}

export async function getLicenseByKey(rawKey) {
  const key = normalizeLicenseKey(rawKey);
  if (!key.startsWith("RELAY-")) return null;
  const id = await licIdFromKey(key);
  const doc = await kvGet(`lic:${id}`, { type: "json" });
  if (!doc || doc.revoked) return null;
  if (doc.valid_until && new Date(doc.valid_until).getTime() < Date.now()) {
    return { ...doc, expired: true };
  }
  return doc;
}

export async function createPendingOrder({
  orderId,
  email,
  amount,
  currency,
  planId = null,
  planDays = null,
  lifetime = false,
  planLabel = null,
}) {
  const doc = {
    order_id: orderId,
    email: email.toLowerCase(),
    amount,
    currency,
    plan_id: planId,
    plan_days: planDays,
    lifetime: !!lifetime,
    plan_label: planLabel,
    status: "created",
    created_at: new Date().toISOString(),
  };
  await kvSetJSON(`order:${orderId}`, doc);
  return doc;
}

export async function getOrder(orderId) {
  return kvGet(`order:${orderId}`, { type: "json" });
}

export async function markOrderPaid({
  orderId,
  paymentId,
  email,
  amount,
  currency,
  planDays,
  lifetime = false,
  planId = null,
  maxDevices,
}) {
  const existingPayment = await kvGet(`pay:${paymentId}`, { type: "json" });
  if (existingPayment?.license_key) {
    return { duplicate: true, license_key: existingPayment.license_key };
  }

  const license_key = generateLicenseKey();
  const normalized = normalizeLicenseKey(license_key);
  const id = await licIdFromKey(normalized);
  const isLifetime = !!lifetime;
  let valid_until = null;
  if (!isLifetime) {
    const validUntil = new Date();
    validUntil.setDate(validUntil.getDate() + (Number(planDays) > 0 ? Number(planDays) : 30));
    valid_until = validUntil.toISOString();
  }

  const license = {
    id,
    license_key,
    email: (email || "").toLowerCase(),
    status: "active",
    created_at: new Date().toISOString(),
    valid_until,
    lifetime: isLifetime,
    plan_id: planId || null,
    max_devices: maxDevices || 2,
    devices: [],
    payment_ids: [paymentId],
    order_id: orderId,
  };

  await kvSetJSON(`lic:${id}`, license);
  await kvSetJSON(`pay:${paymentId}`, {
    license_key,
    processed_at: new Date().toISOString(),
  });

  const order = (await getOrder(orderId)) || { order_id: orderId };
  order.status = "paid";
  order.license_key = license_key;
  order.payment_id = paymentId;
  order.paid_at = new Date().toISOString();
  order.amount = amount;
  order.currency = currency;
  await kvSetJSON(`order:${orderId}`, order);

  if (license.email) {
    await kvSetJSON(`email:${license.email}`, {
      license_id: id,
      license_key,
      updated_at: new Date().toISOString(),
    });
  }

  return { duplicate: false, license_key, license };
}

/** Dev / comp: issue license without payment gateway */
export async function issueLicenseDirect({
  email,
  planDays,
  lifetime = false,
  planId = null,
  maxDevices,
}) {
  const orderId = `dev_${Date.now()}`;
  const paymentId = `dev_pay_${Date.now()}`;
  await createPendingOrder({
    orderId,
    email,
    amount: 0,
    currency: "INR",
    planId,
    planDays,
    lifetime,
  });
  return markOrderPaid({
    orderId,
    paymentId,
    email,
    amount: 0,
    currency: "INR",
    planDays,
    lifetime,
    planId,
    maxDevices,
  });
}

export async function attachDevice(license, deviceId) {
  if (!deviceId || deviceId.length < 8) {
    throw new Error("Invalid device id");
  }
  let devices = [...(license.devices || [])];
  const found = devices.find((d) => d.device_id === deviceId);
  if (found) {
    const refresh_token = randomToken(32);
    found.refresh_hash = await sha256Hex(`rt:${refresh_token}`);
    found.last_seen_at = new Date().toISOString();
    const next = { ...license, devices };
    await kvSetJSON(`lic:${license.id}`, next);
    return { license: next, refresh_token };
  }

  const max = license.max_devices || 2;
  // Re-install / new Chrome profile gets a new device_id. With a valid license
  // key, replace the oldest slot instead of hard-failing (max still enforced).
  if (devices.length >= max) {
    devices.sort((a, b) => {
      const ta = Date.parse(a.last_seen_at || a.activated_at || 0) || 0;
      const tb = Date.parse(b.last_seen_at || b.activated_at || 0) || 0;
      return ta - tb;
    });
    devices = devices.slice(1); // drop oldest
  }

  const refresh_token = randomToken(32);
  const refresh_hash = await sha256Hex(`rt:${refresh_token}`);
  devices.push({
    device_id: deviceId,
    refresh_hash,
    activated_at: new Date().toISOString(),
    last_seen_at: new Date().toISOString(),
  });
  const next = { ...license, devices };
  await kvSetJSON(`lic:${license.id}`, next);
  return { license: next, refresh_token };
}

export async function rotateRefreshToken(license, deviceId, refreshToken) {
  const hash = await sha256Hex(`rt:${refreshToken}`);
  const devices = license.devices || [];
  const idx = devices.findIndex((d) => d.device_id === deviceId && d.refresh_hash === hash);
  if (idx === -1) {
    const err = new Error("INVALID_REFRESH");
    err.code = "INVALID_REFRESH";
    throw err;
  }
  const newRefresh = randomToken(32);
  devices[idx].refresh_hash = await sha256Hex(`rt:${newRefresh}`);
  devices[idx].last_seen_at = new Date().toISOString();
  await kvSetJSON(`lic:${license.id}`, { ...license, devices });
  return newRefresh;
}