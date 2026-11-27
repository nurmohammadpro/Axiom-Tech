import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { txDb } from "@/db";
import { getScope, requireStaff } from "@/lib/authz";
import { auditLog, customers, manualReceivables } from "@/db/schema";

export const dynamic = "force-dynamic";

interface ManualBody {
  customerName: string;
  customerPhone?: string;
  amount: number;
  note?: string;
  /** YYYY-MM-DD — receivables that predate the app are usually backdated. */
  incurredAt?: string;
}

/**
 * POST — add a manual (legacy) receivable: a customer due that predates the
 * app, not tied to any sale. Shows up in the receivables list, the collect
 * flow and the customer ledger like any other due.
 */
export async function POST(request: NextRequest) {
  const scope = await getScope(request.headers);
  const denied = requireStaff(scope);
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: denied.status });
  }

  const body = (await request.json()) as ManualBody;
  const name = body.customerName?.trim() ?? "";
  const phone = body.customerPhone?.trim() ?? "";
  const amount = Math.round(Number(body.amount) || 0);
  if (!name) {
    return NextResponse.json({ error: "Customer name is required" }, { status: 400 });
  }
  if (amount <= 0) {
    return NextResponse.json({ error: "Amount must be positive" }, { status: 400 });
  }

  const incurredAt = body.incurredAt ? new Date(`${body.incurredAt}T00:00:00`) : new Date();
  if (Number.isNaN(incurredAt.getTime())) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  try {
    const created = await txDb.transaction(async (tx) => {
      // Link to the customer record when the phone matches one.
      let customerId: string | null = null;
      if (phone) {
        const [c] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.phone, phone))
          .limit(1);
        customerId = c?.id ?? null;
      }

      const [row] = await tx
        .insert(manualReceivables)
        .values({
          customerId,
          customerName: name,
          customerPhone: phone || null,
          amount,
          note: body.note?.trim() || null,
          incurredAt,
          createdBy: scope.userId ?? null,
        })
        .returning();

      await tx.insert(auditLog).values({
        userId: scope.userId ?? null,
        action: "receivable.manual.create",
        entityType: "manual_receivable",
        entityId: row.id,
        metadata: {
          customerName: name,
          customerPhone: phone || null,
          amount,
          incurredAt: incurredAt.toISOString(),
          note: row.note,
        },
      });

      return row;
    });

    return NextResponse.json({ success: true, receivable: created }, { status: 201 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
