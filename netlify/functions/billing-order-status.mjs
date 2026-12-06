import { initBlobs, json, noContent } from "./lib/http.mjs";
import { getOrder } from "./lib/license-store.mjs";

export async function handler(event) {
  initBlobs(event);
  if (event.httpMethod === "OPTIONS") return noContent();
  if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });

  const orderId = event.queryStringParameters?.order_id;
  if (!orderId) return json(400, { error: "missing_order_id" });

  const order = await getOrder(orderId);
  if (!order) return json(404, { error: "order_not_found" });

  return json(200, {
    status: order.status,
    license_key: order.status === "paid" ? order.license_key : null,
    email: order.email,
  });
}