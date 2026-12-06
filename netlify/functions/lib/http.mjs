import { connectLambda } from "@netlify/blobs";

export function initBlobs(event) {
  if (event?.blobs) connectLambda(event);
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export function json(status, body, extra = {}) {
  return {
    statusCode: status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra },
    body: JSON.stringify(body),
  };
}

export function noContent() {
  return { statusCode: 204, headers: { ...CORS } };
}

export function clientIp(event) {
  const h = event?.headers || {};
  const forwarded = h["x-forwarded-for"] || h["X-Forwarded-For"];
  return (
    forwarded?.split(",")[0]?.trim() ||
    h["client-ip"] ||
    h["Client-IP"] ||
    "unknown"
  );
}