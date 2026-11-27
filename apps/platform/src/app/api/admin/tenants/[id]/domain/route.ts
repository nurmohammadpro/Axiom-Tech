import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { tenantEvents, tenants } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { DomainError, domainChallengeName, newDomainToken, normalizeCustomDomain } from "@/lib/domain";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function loadTenant(id: string) {
  const [t] = await db.select().from(tenants).where(eq(tenants.id, id));
  return t ?? null;
}

/** POST { domain } — claim a custom domain (pending until DNS TXT verified). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const actor = await requirePermission("tenant:domains");
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  let domain: string;
  try {
    domain = normalizeCustomDomain(String(body.domain ?? ""));
  } catch (e) {
    return NextResponse.json({ error: e instanceof DomainError ? e.message : "Invalid domain" }, { status: 400 });
  }
  const t = await loadTenant(id);
  if (!t) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  if (t.status === "cancelled") return NextResponse.json({ error: "Cancelled shops cannot claim domains" }, { status: 400 });

  // A domain can serve exactly one shop.
  const [taken] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.customDomain, domain), ne(tenants.id, id)));
  if (taken) return NextResponse.json({ error: "That domain is already claimed by another shop" }, { status: 409 });

  const token = newDomainToken();
  await db
    .update(tenants)
    .set({ customDomain: domain, customDomainStatus: "pending", customDomainToken: token, customDomainVerifiedAt: null, updatedAt: new Date() })
    .where(eq(tenants.id, id));
  await db.insert(tenantEvents).values({ tenantId: id, type: "domain_claimed", actorId: actor.id, data: { domain } });
  return NextResponse.json({
    domain,
    status: "pending",
    challengeName: domainChallengeName(domain),
    challengeValue: token,
    instructions: `Create a TXT record "${domainChallengeName(domain)}" with the value "${token}", then verify. Also point an A record for "${domain}" at this server so traffic arrives.`,
  });
}

/** POST verify handled by the /verify subroute; DELETE releases the claim. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const actor = await requirePermission("tenant:domains");
  const { id } = await ctx.params;
  const t = await loadTenant(id);
  if (!t) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  await db
    .update(tenants)
    .set({ customDomain: null, customDomainStatus: "none", customDomainToken: null, customDomainVerifiedAt: null, updatedAt: new Date() })
    .where(eq(tenants.id, id));
  await db.insert(tenantEvents).values({ tenantId: id, type: "domain_removed", actorId: actor.id, data: { domain: t.customDomain } });
  return NextResponse.json({ ok: true });
}
