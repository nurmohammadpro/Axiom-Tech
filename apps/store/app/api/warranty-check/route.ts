/**
 * Public warranty check — no login. Visitor supplies an IMEI, serial, unit
 * code, or unit barcode; we answer with what a customer is allowed to know:
 * the product, when it was sold, and the warranty window/status. Costs,
 * suppliers, internal ids and full customer identity are never exposed.
 *
 * Tenancy is implicit: `db` routes to the shop that owns the request Host.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";

const MAX_PER_MINUTE = 20;
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>(); // ip -> request timestamps (oldest last)

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_MINUTE) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  // Keep the map bounded; entries self-expire on next touch.
  if (hits.size > 5_000) {
    for (const [key, times] of hits) {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(key);
    }
  }
  return false;
}

interface LookupRow {
  product_name: string | null;
  variant_name: string | null;
  sold_at: string | null;
  sale_number: string | null;
  warranty_status: string | null;
  starts_at: string | null;
  expires_at: string | null;
  policy_name: string | null;
  snapshot: Record<string, unknown> | null;
}

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json(
      { found: false, error: "too_many_requests" },
      { status: 429, headers: { "cache-control": "no-store" } },
    );
  }

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!q) {
    return NextResponse.json(
      { found: false, error: "missing_query" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  if (q.length > 64) {
    return NextResponse.json(
      { found: false, error: "invalid_query" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  // Tolerate spaces/dashes/case the customer may have copied off the box.
  const exact = q.replace(/[\s-]/g, "");

  try {
    const result = await db.execute(sql`
      SELECT
        sl.product_name_snapshot                        AS product_name,
        v.name                                          AS variant_name,
        s.finalized_at                                  AS sold_at,
        s.sale_number                                   AS sale_number,
        w.status                                        AS warranty_status,
        COALESCE(w.starts_at, sl.warranty_starts_at)    AS starts_at,
        COALESCE(w.expires_at, sl.warranty_expires_at)  AS expires_at,
        p.name                                          AS policy_name,
        sl.warranty_snapshot                            AS snapshot
      FROM inventory_units u
      JOIN sale_lines sl ON sl.inventory_unit_id = u.id
      JOIN sales s ON s.id = sl.sale_id AND s.status = 'completed'
      LEFT JOIN warranties w
        ON (w.sale_line_id = sl.id OR w.unit_id = u.id)
      LEFT JOIN warranty_policies p ON p.id = COALESCE(w.policy_id, sl.warranty_policy_id)
      LEFT JOIN product_variants v ON v.id = u.variant_id
      WHERE
        u.imei_1 = ${exact} OR u.imei_2 = ${exact}
        OR u.serial_number = ${exact}
        OR u.unit_code = ${exact}
        OR u.barcode = ${exact}
      ORDER BY s.created_at DESC
      LIMIT 1
    `);

    const rows = (result as unknown as { rows: LookupRow[] }).rows ?? [];
    if (!rows.length) {
      return NextResponse.json(
        { found: false },
        { status: 200, headers: { "cache-control": "no-store" } },
      );
    }
    const r = rows[0];

    const startsAt = r.starts_at ? new Date(r.starts_at) : null;
    const expiresAt = r.expires_at ? new Date(r.expires_at) : null;
    const now = Date.now();
    let status: "active" | "expired" | "unknown" = "unknown";
    if (startsAt && expiresAt) {
      status = now > expiresAt.getTime() ? "expired" : "active";
    } else if (r.warranty_status === "active") {
      status = "active";
    }

    // warranty_snapshot { name, startsAt, expiresAt } can backfill missing dates.
    const snap = (r.snapshot ?? {}) as { name?: string; startsAt?: string; expiresAt?: string };
    const finalStartsAt = startsAt ?? (snap.startsAt ? new Date(snap.startsAt) : null);
    const finalExpiresAt = expiresAt ?? (snap.expiresAt ? new Date(snap.expiresAt) : null);
    if (status === "unknown" && finalStartsAt && finalExpiresAt) {
      status = now > finalExpiresAt.getTime() ? "expired" : "active";
    }

    return NextResponse.json(
      {
        found: true,
        product: [r.product_name, r.variant_name].filter(Boolean).join(" · "),
        soldAt: r.sold_at ? new Date(r.sold_at).toISOString() : null,
        policyName: r.policy_name ?? snap.name ?? null,
        startsAt: finalStartsAt ? finalStartsAt.toISOString() : null,
        expiresAt: finalExpiresAt ? finalExpiresAt.toISOString() : null,
        status,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    console.error("warranty-check failed:", err);
    return NextResponse.json(
      { found: false, error: "lookup_failed" },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
