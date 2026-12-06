# Digigifts ↔ Relay iframe payments (Razorpay)

Relay marketing stays on **relay.devkartikey.com**. Razorpay checkout runs on **digigifts.pro** (verified merchant) inside an iframe so the user never fully leaves Relay.

## Architecture

```
relay.devkartikey.com/checkout.html
  → overlay iframe → digigifts.pro/relay/pay.html
       → POST /api/billing/create-order (Razorpay order)
       → Razorpay Checkout modal
       → postMessage({ type: "pay_success", order_id })
  → relay success.html?order_id=…
  → webhook payment.captured → RELAY-… license key
```

**Recommended hosting:** one Netlify site with **two domains**:

- `relay.devkartikey.com`
- `digigifts.pro`

Same functions + Blobs. Only `/relay/pay.html` is frameable by Relay.

## Netlify setup

1. Site domains: add `digigifts.pro` (+ `www` if needed) to the **same** Relay Netlify site.  
2. Env vars (site-wide):

```bash
PAYMENT_PROVIDER=razorpay
RAZORPAY_KEY_ID=rzp_live_...          # digigifts merchant keys
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
RELAY_SITE_URL=https://relay.devkartikey.com
DIGIGIFTS_PAY_ORIGIN=https://digigifts.pro
RELAY_LICENSE_JWT_SECRET=...          # 32+ chars
```

3. Razorpay Dashboard (digigifts account):  
   - Webhook URL: `https://digigifts.pro/api/billing/webhook`  
     (or `https://relay.devkartikey.com/api/billing/webhook` — same site)  
   - Event: `payment.captured`

4. Deploy this repo as usual.

## Local

```bash
PAYMENT_PROVIDER=razorpay
DIGIGIFTS_PAY_ORIGIN=http://127.0.0.1:8888
RELAY_SITE_URL=http://127.0.0.1:8888
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
```

`npm run dev` → checkout opens iframe to local `/relay/pay.html`. After test pay, `dev-complete-order` issues the key.

## Compliance

Only use digigifts Razorpay credentials if **Relay is an allowed product** under that merchant account (same business / disclosed digital goods). Misrepresenting the product can get the account suspended.
