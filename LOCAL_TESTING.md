# Test billing + licenses locally

## One-time setup

```bash
npm install
# Project-root .env (see .env.local.example)
# - RELAY_LICENSE_JWT_SECRET (32+ chars)
# - DODO_PAYMENTS_API_KEY (dodo_test_…)
# - DODO_PRODUCT_TRIAL7 / DODO_PRODUCT_PRO30 / DODO_PRODUCT_LIFETIME
```

Point the extension at your local API — in `extension/lib/defaults.js`:

```js
export const LICENSE_API_BASE = "http://127.0.0.1:8888/api";
```

**Before Chrome Web Store upload**, set it back to `""`.

## Terminal 1

```bash
npm run dev
# http://127.0.0.1:8888
```

- http://127.0.0.1:8888/dev.html — grant a test license  
- http://127.0.0.1:8888/checkout.html — Dodo test checkout  

## Path A — no payment

```bash
curl -s -X POST http://127.0.0.1:8888/api/billing/dev-grant \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","plan":"pro30"}'
```

## Path B — Dodo test checkout

1. Create 3 one-time products in Dodo **test** mode  
2. Set `DODO_PRODUCT_*` + `DODO_PAYMENTS_API_KEY` + `DODO_PAYMENTS_ENVIRONMENT=test_mode`  
3. `RELAY_SITE_URL=http://127.0.0.1:8888`  
4. Restart `npm run dev` → checkout → pay with Dodo test methods  
5. Return to success.html (local auto-completes license via `dev-complete-order`)  

## Production

- `RELAY_DEV_MODE` unset on Netlify  
- `DODO_PAYMENTS_ENVIRONMENT=live_mode` + live keys/products  
- Webhook: `https://relay.devkartikey.com/api/billing/webhook`  
- `LICENSE_API_BASE = ""` in extension before Store upload  
