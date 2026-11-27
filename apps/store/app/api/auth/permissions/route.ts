import { NextRequest, NextResponse } from "next/server";
import { getScope } from "@/lib/authz";
import { getFeatureVisibility, type FeatureKey } from "@/lib/feature-permissions";
import { currentEntitlements } from "@/lib/tenancy/entitlements";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const scope = await getScope(request.headers);
    if (!scope.role) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = scope.role as "owner" | "manager" | "salesman" | "customer";
    const visibility = await getFeatureVisibility(role);

    // Plan features for client-side gating (e.g. due/baki sales in the POS).
    // `null` means everything is enabled (single-tenant / unrestricted shop).
    let features: string[] | null = null;
    try {
      const ent = await currentEntitlements();
      features = ent.features ? [...ent.features].sort() : null;
    } catch {
      features = null;
    }

    return NextResponse.json({ role, permissions: visibility, features });
  } catch (error) {
    console.error("Error fetching permissions:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
