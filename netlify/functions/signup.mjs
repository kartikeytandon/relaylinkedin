import { WELCOME_HTML, WELCOME_TEXT } from "./templates.mjs";
import { addSignup, initStore } from "./store.mjs";
import { sendResend } from "./lib/email.mjs";

const SITE_URL = process.env.RELAY_SITE_URL || "https://relay.devkartikey.com";
const CHROME_STORE_URL =
  process.env.RELAY_CHROME_STORE_URL ||
  "https://chromewebstore.google.com/detail/phpihhnkcmphncdgeoakcpellibeomdi";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function render(raw, email) {
  let out = raw.replace(/\{\{#email\}\}(.*?)\{\{\/email\}\}/gs, email ? "$1" : "");
  return out
    .replaceAll("{{email}}", email)
    .replaceAll("{{site_url}}", SITE_URL.replace(/\/$/, "") + "/")
    .replaceAll("{{chrome_store_url}}", CHROME_STORE_URL);
}

function json(status, body) {
  return {
    statusCode: status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
    body: JSON.stringify(body),
  };
}

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
      body: "",
    };
  }

  if (event.httpMethod !== "POST") {
    return json(405, { ok: false, error: "method_not_allowed" });
  }

  let email = "";
  try {
    const payload = JSON.parse(event.body || "{}");
    email = String(payload.email || "").trim().toLowerCase();
  } catch {
    return json(400, { ok: false, error: "bad_request" });
  }

  if (!EMAIL_RE.test(email)) {
    return json(400, { ok: false, error: "invalid_email" });
  }

  let duplicate = false;
  try {
    initStore(event);
    const saved = await addSignup({
      email,
      user_agent: event.headers["user-agent"] || "",
    });
    duplicate = saved.duplicate;
  } catch (err) {
    console.error("[store] signup save failed", err);
  }

  if (duplicate) {
    return json(200, { ok: true, duplicate: true });
  }

  const html = render(WELCOME_HTML, email);
  const text = render(WELCOME_TEXT, email);

  const welcome = await sendResend({
    to: email,
    subject: "You're on the RELAY waitlist",
    html,
    text,
  });

  const notifyTo = (process.env.RELAY_NOTIFY_TO || "").trim().toLowerCase();
  if (notifyTo && notifyTo !== email) {
    await sendResend({
      to: notifyTo,
      subject: `[RELAY waitlist] ${email}${welcome.sent ? "" : " (welcome mail failed)"}`,
      html: `<p>New waitlist signup: <strong>${email}</strong></p><p>Welcome email: ${welcome.sent ? "sent" : `failed — ${welcome.reason}`}</p>`,
      text: `New waitlist signup: ${email}\nWelcome email: ${welcome.sent ? "sent" : `failed — ${welcome.reason}`}`,
    }).catch((e) => console.error("[email] notify failed", e));
  }

  return json(200, {
    ok: true,
    duplicate: false,
    email_sent: welcome.sent,
    email_error: welcome.sent ? undefined : welcome.reason,
  });
}
