# Relay billing (digigifts Razorpay iframe + license keys)

Default provider: **Razorpay on digigifts.pro** (iframe), with optional **Dodo** fallback via `PAYMENT_PROVIDER=dodo`.

## User flow

1. `relay.devkartikey.com/checkout.html` — pick plan + email  
2. Overlay iframe → `digigifts.pro/relay/pay.html`  
3. Razorpay Checkout inside iframe  
4. `postMessage` success → Relay `success.html`  
5. Webhook `payment.captured` → issue `RELAY-…` key  
6. Activate in Chrome extension  

See **DIGIGIFTS_PAY.md** for dual-domain Netlify setup.

## Plans

| Id | Label | Default |
|----|--------|---------|
| `trial7` | 7-day trial | ₹79 |
| `pro30` | 30 days | ₹149 |
| `lifetime` | Lifetime | ₹1999 |

## Env (Razorpay / digigifts)

| Variable | Purpose |
|----------|---------|
| `PAYMENT_PROVIDER` | `razorpay` (default) or `dodo` |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Digigifts merchant keys |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook verify |
| `DIGIGIFTS_PAY_ORIGIN` | e.g. `https://digigifts.pro` |
| `RELAY_SITE_URL` | e.g. `https://relay.devkartikey.com` |
| `RELAY_LICENSE_JWT_SECRET` | JWT signing (32+ chars) |

## API

| Path | Role |
|------|------|
| `GET/POST /api/billing/create-order` | Plans list / create Razorpay (or Dodo) order |
| `GET /api/billing/order-status` | Poll license key |
| `POST /api/billing/webhook` | Razorpay or Dodo → license |
| `POST /api/license/activate` | Extension activate |

Webhook auto-detects Razorpay (`x-razorpay-signature`) vs Dodo (`webhook-signature`).

## License email

After the webhook issues a key, Resend emails the buyer with:

- License key (`RELAY-…`)
- Plan name
- Valid until (or Lifetime)

Needs `RESEND_API_KEY` and a verified `RELAY_SMTP_FROM` domain (same as waitlist mail).
