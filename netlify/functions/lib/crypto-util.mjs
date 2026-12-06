import { createHmac, timingSafeEqual as nodeTimingSafeEqual } from "node:crypto";

const te = new TextEncoder();

export function normalizeLicenseKey(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function sha256Hex(input) {
  return crypto.subtle.digest("SHA-256", te.encode(input)).then((buf) => {
    const arr = new Uint8Array(buf);
    return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
  });
}

export async function sha256HexSync(input) {
  return sha256Hex(input);
}

export function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function generateLicenseKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = (n) => {
    const arr = new Uint8Array(n);
    crypto.getRandomValues(arr);
    let s = "";
    for (let i = 0; i < n; i++) s += chars[arr[i] % chars.length];
    return s;
  };
  return `RELAY-${pick(4)}-${pick(4)}-${pick(4)}-${pick(4)}`;
}

function b64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64url(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    te.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signJwt(payload, secret, ttlSec = 3600) {
  const header = b64url(te.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  };
  const payloadPart = b64url(te.encode(JSON.stringify(body)));
  const data = `${header}.${payloadPart}`;
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, te.encode(data));
  return `${data}.${b64url(new Uint8Array(sig))}`;
}

export async function verifyJwt(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [header, payloadPart, sigPart] = parts;
  const data = `${header}.${payloadPart}`;
  const key = await hmacKey(secret);
  const sig = fromB64url(sigPart);
  const ok = await crypto.subtle.verify("HMAC", key, sig, te.encode(data));
  if (!ok) return null;
  const payload = JSON.parse(new TextDecoder().decode(fromB64url(payloadPart)));
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

/** Razorpay: hex HMAC-SHA256(rawBody, webhook_secret) */
export async function verifyRazorpayWebhook(body, signature, secret) {
  if (!signature || !secret) return false;
  const key = await hmacKey(secret);
  const expected = await crypto.subtle.sign("HMAC", key, te.encode(body));
  const expectedHex = [...new Uint8Array(expected)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const a = expectedHex.toLowerCase();
  const b = String(signature).toLowerCase();
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/**
 * Dodo Payments uses Standard Webhooks:
 * HMAC-SHA256 over `${webhook-id}.${webhook-timestamp}.${rawBody}`
 * Secret is typically `whsec_` + base64 key material.
 */
export function verifyDodoWebhook(rawBody, headers, secret) {
  const id = headers?.["webhook-id"] || headers?.["Webhook-Id"];
  const timestamp = headers?.["webhook-timestamp"] || headers?.["Webhook-Timestamp"];
  const signatureHeader =
    headers?.["webhook-signature"] || headers?.["Webhook-Signature"] || "";
  if (!id || !timestamp || !signatureHeader || !secret) return false;

  let key;
  try {
    const raw = String(secret).startsWith("whsec_")
      ? String(secret).slice("whsec_".length)
      : String(secret);
    key = Buffer.from(raw, "base64");
  } catch {
    return false;
  }
  if (!key.length) return false;

  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest("base64");

  for (const part of String(signatureHeader).split(" ")) {
    const [, sig] = part.split(",");
    if (!sig) continue;
    const a = Buffer.from(expected);
    const b = Buffer.from(sig);
    if (a.length === b.length && nodeTimingSafeEqual(a, b)) return true;
  }
  return false;
}