import { NextRequest, NextResponse } from "next/server";
import { and, eq, or, isNotNull } from "drizzle-orm";
import { getScope, requireStaff } from "@/lib/authz";
import { db } from "@/db";
import { users } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Loyalty balance lookup for the POS: resolve a `users` loyalty member by
 * phone so the till can show available points before a redemption.
 */
export async function GET(request: NextRequest) {
  const scope = await getScope(request.headers);
  const denied = requireStaff(scope);
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: denied.status });
  }

  const phone = new URL(request.url).searchParams.get("phone")?.trim() ?? "";
  if (!phone) {
    return NextResponse.json({ error: "phone query parameter is required" }, { status: 400 });
  }

  // Normalized match too (spaces/dashes in the till input should still find the member).
  const digits = phone.replace(/[^0-9]/g, "");

  const [member] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      phone: users.phone,
      loyaltyPoints: users.loyaltyPoints,
    })
    .from(users)
    .where(
      and(
        isNotNull(users.phone),
        digits ? or(eq(users.phone, phone), eq(users.phone, digits)) : eq(users.phone, phone),
      ),
    )
    .limit(1);

  if (!member) {
    return NextResponse.json({ found: false, points: 0 });
  }

  return NextResponse.json({
    found: true,
    name: `${member.firstName} ${member.lastName}`.trim(),
    phone: member.phone,
    points: member.loyaltyPoints ?? 0,
  });
}
