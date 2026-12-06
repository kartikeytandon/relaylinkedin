const SITE_URL = () =>
  (process.env.RELAY_SITE_URL || "https://relay.devkartikey.com").replace(/\/$/, "");
const CHROME_STORE_URL = () =>
  process.env.RELAY_CHROME_STORE_URL ||
  "https://chromewebstore.google.com/detail/phpihhnkcmphncdgeoakcpellibeomdi";
const FROM = () =>
  process.env.RELAY_SMTP_FROM || "RELAY <sayhello@relay.devkartikey.com>";
const REPLY_TO = () =>
  process.env.RELAY_SMTP_REPLY_TO || "sayhello@relay.devkartikey.com";

export async function sendResend({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log("[email] skipped — set RESEND_API_KEY");
    return { sent: false, reason: "no_api_key" };
  }

  const from = FROM();
  const payload = {
    from,
    to: [to],
    subject,
    html,
    text,
    headers: {
      "List-Unsubscribe": `<mailto:${REPLY_TO()}?subject=unsubscribe>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-Entity-Ref-ID": `${to}-${Date.now()}`,
    },
  };
  if (!from.includes("resend.dev")) {
    payload.reply_to = REPLY_TO();
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data.message || data.error || JSON.stringify(data) || "resend_error";
    console.error("[email] resend failed", res.status, data);
    return { sent: false, reason };
  }
  console.log("[email] sent", { to, id: data.id, subject });
  return { sent: true, id: data.id };
}

export function formatLicenseExpiry(license) {
  if (license?.lifetime || !license?.valid_until) {
    return "Never expires (Lifetime)";
  }
  try {
    return new Date(license.valid_until).toLocaleDateString("en-IN", {
      weekday: "short",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return String(license.valid_until);
  }
}

function licenseHtml({ email, licenseKey, planLabel, expiryLabel, siteUrl, storeUrl }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Your Relay Pro license</title>
</head>
<body style="margin:0;padding:0;background:#f3efe6;font-family:Manrope,Arial,Helvetica,sans-serif;color:#14201c;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3efe6;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 18px 40px rgba(20,32,28,.1);">
          <tr>
            <td style="padding:28px 28px 8px;font-family:Georgia,serif;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#0f6b5c;font-weight:700;">
              Relay Pro
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 12px;font-family:Georgia,serif;font-size:28px;line-height:1.2;font-weight:700;color:#14201c;">
              Your license is ready
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 20px;font-size:15px;line-height:1.55;color:#3d4f47;">
              Thanks for purchasing Relay Pro${email ? ` for <strong>${email}</strong>` : ""}.
              Paste this key in the extension to unlock Live outreach.
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7c73;">
              License key
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 18px;">
              <div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:18px;font-weight:700;letter-spacing:.06em;background:#e6f3ef;color:#0f6b5c;padding:16px;border-radius:12px;word-break:break-all;">
                ${licenseKey}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 6px;font-size:14px;color:#3d4f47;">
              <strong>Plan:</strong> ${planLabel}
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 24px;font-size:14px;color:#3d4f47;">
              <strong>Valid until:</strong> ${expiryLabel}
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 10px;font-size:14px;line-height:1.5;color:#3d4f47;">
              1. Install Relay from the Chrome Web Store<br />
              2. Open the side panel → paste your key → Activate
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 28px 28px;">
              <a href="${storeUrl}" style="display:inline-block;background:#0f6b5c;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:12px;">
                Open Chrome Web Store
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px;font-size:12px;line-height:1.5;color:#6b7c73;">
              Keep this email — you’ll need the key if you switch devices (max 2).<br />
              Questions? Reply to this email or write sayhello@relay.devkartikey.com<br />
              <a href="${siteUrl}/" style="color:#0f6b5c;">relay.devkartikey.com</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function licenseText({ email, licenseKey, planLabel, expiryLabel, siteUrl, storeUrl }) {
  return `Relay Pro — your license is ready

Thanks for purchasing Relay Pro${email ? ` for ${email}` : ""}.

License key:
${licenseKey}

Plan: ${planLabel}
Valid until: ${expiryLabel}

How to activate
1. Install Relay: ${storeUrl}
2. Open the side panel → paste your key → Activate

Keep this email. Device limit is 2.

${siteUrl}/
— Relay by DevKartikey
sayhello@relay.devkartikey.com
`;
}

/**
 * Email license key + expiry after successful payment / grant.
 * Safe to call with missing email (no-op).
 */
export async function sendLicenseEmail({
  email,
  licenseKey,
  license,
  planLabel = "Relay Pro",
}) {
  const to = String(email || license?.email || "")
    .trim()
    .toLowerCase();
  if (!to || !licenseKey) {
    return { sent: false, reason: "missing_email_or_key" };
  }

  const expiryLabel = formatLicenseExpiry(license || {});
  const siteUrl = SITE_URL();
  const storeUrl = CHROME_STORE_URL();
  const vars = {
    email: to,
    licenseKey,
    planLabel: planLabel || "Relay Pro",
    expiryLabel,
    siteUrl,
    storeUrl,
  };

  return sendResend({
    to,
    subject: `Your Relay Pro license · valid until ${expiryLabel}`,
    html: licenseHtml(vars),
    text: licenseText(vars),
  });
}
