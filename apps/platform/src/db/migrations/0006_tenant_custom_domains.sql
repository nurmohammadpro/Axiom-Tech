-- Custom tenant domains: a shop can live on its own domain (e.g. app.onepoint.com)
-- instead of only <slug>.<ROOT_DOMAIN>. The gate resolves hosts against custom_domain
-- as well as the slug subdomain. Verification is a DNS TXT challenge.
ALTER TABLE "tenants" ADD COLUMN "custom_domain" text UNIQUE;
ALTER TABLE "tenants" ADD COLUMN "custom_domain_status" text NOT NULL DEFAULT 'none';
ALTER TABLE "tenants" ADD COLUMN "custom_domain_token" text;
ALTER TABLE "tenants" ADD COLUMN "custom_domain_verified_at" timestamp with time zone;
