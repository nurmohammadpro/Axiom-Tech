import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { tenants } from "@/db/schema";
import { safeEqual } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET — Traefik sync source for verified tenant custom domains.
 * Secured by the same GATE_SECRET the store uses. The sync job on the host
 * turns this into /etc/dokploy/traefik/dynamic/axiom-custom-domains.yml.
 */
export async function GET(req: NextRequest) {
  if (!safeEqual(req.headers.get("x-gate-secret"), process.env.GATE_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const rows = await db
    .select({ domain: tenants.customDomain, slug: tenants.slug, name: tenants.name })
    .from(tenants)
    .where(and(isNotNull(tenants.customDomain), eq(tenants.customDomainStatus, "verified")));
  return NextResponse.json(
    { domains: rows, updatedAt: new Date().toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
