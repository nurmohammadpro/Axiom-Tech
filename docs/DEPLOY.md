# Deploying the platform admin (Dokploy + Neon)

## 1. Control-plane database (Neon)
- Use a dedicated Neon database for the platform only. Never reuse any shop or other project's database.
- Run migrations and seed from any machine that can reach Neon (use the DIRECT, non-pooler URL for migrations):

```bash
cd apps/platform
bun install
DATABASE_URL='postgresql://USER:PASS@HOST/DB?sslmode=require' bun run db:migrate
DATABASE_URL='...' ADMIN_EMAIL='you@appbrainer.tech' ADMIN_PASSWORD='long-unique-password' bun run db:seed
```
`db:seed` upserts the three plans and creates the first super admin only if none with that email exists.

## 2. Dokploy application (platform)
- Source: this repo, build path `.` (repo root), Dockerfile `apps/platform/Dockerfile`, port 3100, domain `admin.axiompos.app` for the test deployment. The image already contains the store migrations (`STORE_MIGRATIONS_DIR` is preset).
- Environment (never commit): `DATABASE_URL` (pooled URL is fine at runtime), `PLATFORM_AUTH_SECRET` (long random), `ROOT_DOMAIN=axiompos.app`, `GATE_SECRET`, `CRON_SECRET`, `SECRETS_KEY` (`openssl rand -base64 32`; losing it makes stored shop DB URLs unreadable, so back it up), `NEON_API_KEY`, `NEON_PROJECT_ID` (from the Neon console: account API keys; the project that will hold shop databases).
- Run migrations/seed from the container once: `docker exec <container> bun run db:migrate` (and `db:seed` with ADMIN_EMAIL/ADMIN_PASSWORD).
- Public self-signup lives at `/signup` on the platform; point the product domain or marketing site at `https://admin.<PRODUCT_DOMAIN>/signup`. Optional env `SIGNUP_DAILY_CAP` (default 20 sign-ups per 24 h). Behind Cloudflare the client IP comes from `cf-connecting-ip`.
- Scheduled job (daily, e.g. 02:00 Asia/Dhaka): `curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://admin.<PRODUCT_DOMAIN>/api/cron/expire`

## 2b. Dokploy application (store, one app serving every shop)
- Build path `.`, Dockerfile `apps/store/Dockerfile`, port 3000 (healthcheck `/api/health`). Domain: `app.axiompos.app` for the test tenant app, plus wildcard `*.axiompos.app` when shop subdomains are enabled; platform stays on `admin.axiompos.app`.
- Environment: `TENANCY_MODE=multi`, `PLATFORM_URL` (e.g. `https://admin.<PRODUCT_DOMAIN>`), `GATE_SECRET` (same as platform), `SECRETS_KEY` (same as platform; decrypts each shop's DB URL), `AUTH_SECRET` (long random; per-shop session keys are derived from it, rotating it signs everyone out), optional `GATE_CACHE_TTL_MS` (default 30000), `DB_POOL_MAX` (default 5 per shop). `DATABASE_URL` is not used in multi mode.
- Behavior: unknown shop 404; suspended/expired/cancelled 402; platform unreachable and nothing cached 503. A shop that was allowed keeps running up to 15 min if the platform is down. Block/unblock takes effect within 10-30 s. `/api/health` is liveness only.
- Traefik must pass the original `Host` header (default).

## 3. DNS and TLS
- `A` records for `admin.axiom` and wildcard `*.axiom` to the VPS IP (Cloudflare, DNS only or proxied).
- Wildcard certificate needs a DNS-01 challenge: set a Cloudflare API token in Traefik's certificate resolver.

## 4. Neon notes
- Free plan: 1 GB storage and 100 CU-hours per project, shared by every shop database. Upgrade before onboarding paying shops.
- Do not enable the Neon Data API (PostgREST / neon-js) for any of these databases: the apps connect over normal Postgres and the Data API would add a second, HTTP entry point.
- Use a separate Neon project (or at least a separate database) for the platform and for shops; never the PlayStore project.

## 5. Secrets hygiene
- Credentials pasted into chat or tickets must be rotated (Neon: Roles, reset password).

## 6. Tenant custom domains (app.<their-domain>)

A shop can additionally be served on its own domain. Flow:

1. Admin → tenant detail → **Custom domain** → claim `app.xyztech.com`. The API returns a TXT challenge.
2. The shop publishes:
   - `TXT _axiom-challenge.app.xyztech.com` = the challenge value (proves control)
   - `A app.xyztech.com` → the VPS IP (routes traffic to us)
3. Click **Verify DNS** (server does a DoH TXT lookup). Verified domains are stored on the tenant row.
4. TLS + routing are automatic: a cron script on the VPS (`/etc/dokploy/axiom-sync-custom-domains.sh`, every 5 min) pulls
   `GET /api/admin/custom-domains/routers` (x-gate-secret) and writes
   `/etc/dokploy/traefik/dynamic/axiom-custom-domains.yml` — one router per verified domain, using the
   `letsencrypt-http` resolver (HTTP-01, works for any domain). Traefik hot-reloads the file and issues the cert.

Resolver layout in `/etc/dokploy/traefik/traefik.yml` (three resolvers):
- `letsencrypt` — Dokploy default, **HTTP-01**, used by every other app on this server (do NOT change its challenge type)
- `axiom-wildcard` — **DNS-01** (appbrainer.tech CF token), serves `*.axiom.appbrainer.tech` (referenced by the store's dynamic config)
- `letsencrypt-http` — **HTTP-01**, used by the custom-domains sync file

Store-side, custom domains work because: the gate matches `tenants.custom_domain` (verified only) in addition to slug hosts;
session cookies are host-only; per-shop session keys are tenant-derived (domain-independent); and the store proxy answers CORS
preflights for origins that resolve through the gate to the same tenant (a storefront on `onepoint.com` may call APIs on
`app.onepoint.com` with credentials; all other origins get no CORS headers).
