import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantEvents, tenants } from "@/db/schema";
import { requirePermission } from "@/lib/session";
import { DomainError, domainChallengeName } from "@/lib/domain";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function txtRecords(name: string): Promise<string[]> {
  // Resolve public DNS over DoH so verification works from any network.
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`;
  const r = await fetch(url, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`DNS lookup failed (${r.status})`);
  const data = await r.json();
  return (data?.Answer ?? [])
    .filter((a: { type?: number }) => a.type === 16)
    .map((a: { data: string }) => String(a.data).replace(/^\"|\"$/g, ""));
}

/** POST — check the TXT challenge and mark the domain verified. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const actor = await requirePermission("tenant:domains");
  const { id } = await ctx.params;
  const [t] = await db.select().from(tenants).where(eq(tenants.id, id));
  if (!t) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  if (!t.customDomain || !t.customDomainToken || t.customDomainStatus === "none") {
    return NextResponse.json({ error: "No domain claimed for this shop" }, { status: 400 });
  }
  let records: string[];
  try {
    records = await txtRecords(domainChallengeName(t.customDomain));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "DNS lookup failed" }, { status: 502 });
  }
  const expected = t.customDomainToken;
  const match = records.some((v) => v.trim().replace(/^\"|\"$/g, "") === expected);
  if (!match) {
    await db.update(tenants).set({ customDomainStatus: "failed", updatedAt: new Date() }).where(eq(tenants.id, id));
    return NextResponse.json(
      { verified: false, error: `No TXT record with value "${expected}" found at ${domainChallengeName(t.customDomain)} yet. DNS can take a few minutes to propagate.` },
      { status: 400 },
    );
  }
  await db
    .update(tenants)
    .set({ customDomainStatus: "verified", customDomainVerifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(tenants.id, id));
  await db.insert(tenantEvents).values({ tenantId: id, type: "domain_verified", actorId: actor.id, data: { domain: t.customDomain } });
  return NextResponse.json({ verified: true, domain: t.customDomain });
}
void DomainError;
