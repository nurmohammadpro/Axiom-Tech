import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gt, ilike, or } from "drizzle-orm";
import { db, txDb } from "@/db";
import { getScope, requireStaff } from "@/lib/authz";
import {
  auditLog,
  manualReceivablePayments,
  manualReceivables,
  sales,
  salePayments,
} from "@/db/schema";
import { PAYMENT_METHODS } from "@/lib/payment-methods";

export const dynamic = "force-dynamic";

/**
 * Outstanding dues — completed sales where part of the total is still unpaid,
 * joined with manual (pre-app) receivables under one list.
 */
export async function GET(request: NextRequest) {
  const scope = await getScope(request.headers);
  const denied = requireStaff(scope);
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: denied.status });
  }

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const scoped = Boolean(scope.isScoped && scope.storeLocation);

  const conditions = [
    eq(sales.status, "completed"),
    gt(sales.dueAmount, 0),
    // Warehouse-scoped staff only see dues on sales from their own location.
    scoped ? eq(sales.storeId, scope.storeLocation as string) : undefined,
  ];
  const pattern = `%${q}%`;
  if (q) {
    conditions.push(
      or(
        ilike(sales.invoiceNumber, pattern),
        ilike(sales.saleNumber, pattern),
        ilike(sales.customerName, pattern),
        ilike(sales.customerPhone, pattern),
      )!,
    );
  }

  const rows = await db
    .select({
      id: sales.id,
      saleNumber: sales.saleNumber,
      invoiceNumber: sales.invoiceNumber,
      customerName: sales.customerName,
      customerPhone: sales.customerPhone,
      storeId: sales.storeId,
      channel: sales.channel,
      totalAmount: sales.totalAmount,
      paidAmount: sales.paidAmount,
      dueAmount: sales.dueAmount,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .where(and(...conditions))
    .orderBy(desc(sales.createdAt))
    .limit(500);

  // Manual (pre-app) dues join the same list, flagged so the UI can badge them.
  const manual = await db
    .select({
      id: manualReceivables.id,
      customerName: manualReceivables.customerName,
      customerPhone: manualReceivables.customerPhone,
      note: manualReceivables.note,
      amount: manualReceivables.amount,
      paidAmount: manualReceivables.paidAmount,
      incurredAt: manualReceivables.incurredAt,
    })
    .from(manualReceivables)
    .where(
      and(
        gt(manualReceivables.amount, manualReceivables.paidAmount),
        q
          ? or(
              ilike(manualReceivables.customerName, pattern),
              ilike(manualReceivables.customerPhone, pattern),
              ilike(manualReceivables.note, pattern),
            )
          : undefined,
      ),
    )
    .orderBy(desc(manualReceivables.incurredAt))
    .limit(500);

  const receivables = [
    ...rows.map((r) => ({
      ...r,
      createdAt: (r.createdAt ?? new Date()).toISOString(),
      note: null as string | null,
      source: "sale" as const,
    })),
    ...manual.map((m) => ({
      id: m.id,
      saleNumber: "",
      invoiceNumber: "",
      customerName: m.customerName,
      customerPhone: m.customerPhone ?? "",
      storeId: null as string | null,
      channel: "manual",
      totalAmount: m.amount,
      paidAmount: m.paidAmount,
      dueAmount: m.amount - m.paidAmount,
      createdAt: (m.incurredAt ?? new Date()).toISOString(),
      note: m.note,
      source: "manual" as const,
    })),
  ].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());

  const summary = {
    count: receivables.length,
    totalDue: receivables.reduce((s, r) => s + r.dueAmount, 0),
    totalBilled: receivables.reduce((s, r) => s + r.totalAmount, 0),
    totalCollected: receivables.reduce((s, r) => s + r.paidAmount, 0),
  };

  return NextResponse.json({ receivables, summary });
}

interface CollectBody {
  saleId?: string;
  /** Manual (pre-app) receivable — takes precedence when present. */
  receivableId?: string;
  method?: string;
  amount: number;
  reference?: string;
}

const METHODS = new Set<string>(PAYMENT_METHODS.map((m) => m.id));

/** POST — record a due collection: a payment row + paidAmount bump on the sale. */
export async function POST(request: NextRequest) {
  const scope = await getScope(request.headers);
  const denied = requireStaff(scope);
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: denied.status });
  }

  const body = (await request.json()) as CollectBody;
  const amount = Math.round(Number(body.amount) || 0);
  if ((!body.saleId && !body.receivableId) || amount <= 0) {
    return NextResponse.json(
      { error: "saleId or receivableId and a positive amount are required" },
      { status: 400 },
    );
  }
  const method = body.method && METHODS.has(body.method) ? body.method : "cash";
  const scoped = Boolean(scope.isScoped && scope.storeLocation);

  // Manual (pre-app) receivable collection — payment row + paidAmount bump.
  if (body.receivableId) {
    try {
      const updated = await txDb.transaction(async (tx) => {
        const [found] = await tx
          .select()
          .from(manualReceivables)
          .where(eq(manualReceivables.id, body.receivableId!))
          .limit(1);
        if (!found) throw new Error("Receivable not found");

        const due = found.amount - found.paidAmount;
        if (due <= 0) throw new Error("This receivable has no outstanding due");
        if (amount > due) throw new Error(`Collection exceeds the outstanding due (${due})`);

        const now = new Date();
        await tx.insert(manualReceivablePayments).values({
          receivableId: found.id,
          method,
          amount,
          reference: body.reference?.trim() || null,
          receivedAt: now,
        });

        const paidAmount = found.paidAmount + amount;
        const [row] = await tx
          .update(manualReceivables)
          .set({ paidAmount, updatedAt: now })
          .where(eq(manualReceivables.id, found.id))
          .returning();

        await tx.insert(auditLog).values({
          userId: scope.userId ?? null,
          action: "receivable.manual.collect",
          entityType: "manual_receivable",
          entityId: found.id,
          metadata: {
            customerName: found.customerName,
            method,
            amount,
            dueBefore: due,
            dueAfter: found.amount - paidAmount,
          },
        });

        return row;
      });

      return NextResponse.json({ success: true, receivable: updated });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unknown error";
      return NextResponse.json({ error: message }, { status: 400 });
    }
  }

  try {
    const sale = await txDb.transaction(async (tx) => {
      const [found] = await tx.select().from(sales).where(eq(sales.id, body.saleId!)).limit(1);
      if (!found) throw new Error("Sale not found");

      // Warehouse wall: scoped staff may not collect on another location's sale.
      if (scoped && found.storeId !== scope.storeLocation) {
        throw new Error("This sale belongs to another location");
      }

      const due =
        found.dueAmount > 0 ? found.dueAmount : Math.max(0, found.totalAmount - found.paidAmount);
      if (due <= 0) throw new Error("This sale has no outstanding due");
      if (amount > due) throw new Error(`Collection exceeds the outstanding due (${due})`);

      const now = new Date();
      await tx.insert(salePayments).values({
        saleId: found.id,
        method,
        amount,
        providerReference: body.reference?.trim() || null,
        status: "confirmed",
        receivedAt: now,
        confirmedAt: now,
      });

      const paidAmount = found.paidAmount + amount;
      const [updated] = await tx
        .update(sales)
        .set({ paidAmount, dueAmount: Math.max(0, found.totalAmount - paidAmount) })
        .where(eq(sales.id, found.id))
        .returning();

      await tx.insert(auditLog).values({
        userId: scope.userId ?? null,
        action: "receivable.collect",
        entityType: "sale",
        entityId: found.id,
        metadata: {
          saleNumber: found.saleNumber,
          invoiceNumber: found.invoiceNumber,
          customerName: found.customerName,
          method,
          amount,
          dueBefore: found.dueAmount,
          dueAfter: updated.dueAmount,
        },
      });

      return updated;
    });

    return NextResponse.json({ success: true, sale }, { status: 200 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
