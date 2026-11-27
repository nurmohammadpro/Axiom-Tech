import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { getScope, requireStaff } from "@/lib/authz";
import {
  manualReceivablePayments,
  manualReceivables,
  sales,
  salePayments,
} from "@/db/schema";
import { METHOD_LABELS } from "@/lib/payment-methods";

export const dynamic = "force-dynamic";

/**
 * Customer receivables ledger — every invoice raised to one customer (debit)
 * against every payment received on those invoices (credit), with a running
 * balance. `customer` is the phone number, or `name:<exact name>` for
 * walk-ins with no phone.
 */
export async function GET(request: NextRequest) {
  const scope = await getScope(request.headers);
  const denied = requireStaff(scope);
  if (denied) {
    return NextResponse.json({ error: denied.error }, { status: denied.status });
  }

  const key = request.nextUrl.searchParams.get("customer")?.trim() ?? "";
  if (!key) {
    return NextResponse.json({ error: "customer is required" }, { status: 400 });
  }
  const isName = key.startsWith("name:");
  const customerFilter = isName
    ? eq(sales.customerName, key.slice(5))
    : eq(sales.customerPhone, key);
  const scoped = Boolean(scope.isScoped && scope.storeLocation);

  const saleRows = await db
    .select({
      id: sales.id,
      invoiceNumber: sales.invoiceNumber,
      customerName: sales.customerName,
      customerPhone: sales.customerPhone,
      totalAmount: sales.totalAmount,
      paidAmount: sales.paidAmount,
      dueAmount: sales.dueAmount,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .where(
      and(
        customerFilter,
        // Warehouse-scoped staff only see their own location's invoices.
        scoped ? eq(sales.storeId, scope.storeLocation as string) : undefined,
      ),
    )
    .orderBy(asc(sales.createdAt));

  // Manual (pre-app) receivables + their payments for the same customer key.
  const manualFilter = isName
    ? eq(manualReceivables.customerName, key.slice(5))
    : eq(manualReceivables.customerPhone, key);
  const manualRows = await db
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
    .where(manualFilter)
    .orderBy(asc(manualReceivables.incurredAt));

  const manualPaymentRows = manualRows.length
    ? await db
        .select({
          receivableId: manualReceivablePayments.receivableId,
          method: manualReceivablePayments.method,
          amount: manualReceivablePayments.amount,
          reference: manualReceivablePayments.reference,
          receivedAt: manualReceivablePayments.receivedAt,
        })
        .from(manualReceivablePayments)
        .where(
          inArray(
            manualReceivablePayments.receivableId,
            manualRows.map((r) => r.id),
          ),
        )
        .orderBy(asc(manualReceivablePayments.receivedAt))
    : [];

  if (saleRows.length === 0 && manualRows.length === 0) {
    return NextResponse.json({ error: "No receivables found for this customer" }, { status: 404 });
  }

  const paymentRows = saleRows.length
    ? await db
        .select({
          saleId: salePayments.saleId,
          method: salePayments.method,
          amount: salePayments.amount,
          reference: salePayments.providerReference,
          receivedAt: salePayments.receivedAt,
        })
        .from(salePayments)
        .where(
          inArray(
            salePayments.saleId,
            saleRows.map((s) => s.id),
          ),
        )
        .orderBy(asc(salePayments.receivedAt))
    : [];

  const invoiceBySale = new Map(saleRows.map((s) => [s.id, s]));

  const merged = [
    ...saleRows.map((s) => ({
      date: (s.createdAt ?? new Date()).toISOString(),
      invoiceNumber: s.invoiceNumber,
      description: `Invoice — ${s.invoiceNumber}`,
      debit: s.totalAmount,
      credit: 0,
      tie: 0, // invoices sort before same-instant payments
    })),
    ...paymentRows.map((p) => {
      const sale = invoiceBySale.get(p.saleId);
      return {
        date: (p.receivedAt ?? new Date()).toISOString(),
        invoiceNumber: sale?.invoiceNumber ?? "—",
        description: `Payment — ${METHOD_LABELS[p.method] ?? p.method}${
          p.reference ? ` · ${p.reference}` : ""
        }`,
        debit: 0,
        credit: p.amount,
        tie: 1,
      };
    }),
    ...manualRows.map((m) => ({
      date: (m.incurredAt ?? new Date()).toISOString(),
      invoiceNumber: "—",
      description: `Manual receivable${m.note ? ` — ${m.note}` : " (pre-app due)"}`,
      debit: m.amount,
      credit: 0,
      tie: 0,
    })),
    ...manualPaymentRows.map((p) => ({
      date: (p.receivedAt ?? new Date()).toISOString(),
      invoiceNumber: "—",
      description: `Payment — ${METHOD_LABELS[p.method] ?? p.method}${
        p.reference ? ` · ${p.reference}` : ""
      }`,
      debit: 0,
      credit: p.amount,
      tie: 1,
    })),
  ];
  merged.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.tie - b.tie);

  let running = 0;
  const entries = merged.map(({ tie: _tie, ...e }) => {
    running += e.debit - e.credit;
    return { ...e, balance: running };
  });

  const latest = saleRows[saleRows.length - 1] ?? manualRows[manualRows.length - 1];

  // Outstanding dues for this customer — lets the ledger page offer an inline
  // "Record payment" action (oldest first: the convention is pay oldest due).
  const dues = [
    ...saleRows
      .filter((s) => s.dueAmount > 0)
      .map((s) => ({
        source: "sale" as const,
        id: s.id,
        label: s.invoiceNumber || "Invoice",
        dueAmount: s.dueAmount,
        date: (s.createdAt ?? new Date()).toISOString(),
      })),
    ...manualRows
      .filter((m) => m.amount - (m.paidAmount ?? 0) > 0)
      .map((m) => ({
        source: "manual" as const,
        id: m.id,
        label: `Manual${m.note ? ` — ${m.note}` : ""}`,
        dueAmount: m.amount - (m.paidAmount ?? 0),
        date: (m.incurredAt ?? new Date()).toISOString(),
      })),
  ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  return NextResponse.json({
    customer: { name: latest.customerName, phone: latest.customerPhone },
    entries,
    summary: {
      billed: entries.reduce((s, e) => s + e.debit, 0),
      paid: entries.reduce((s, e) => s + e.credit, 0),
      outstanding: running,
      salesCount: saleRows.length,
    },
    dues,
  });
}
