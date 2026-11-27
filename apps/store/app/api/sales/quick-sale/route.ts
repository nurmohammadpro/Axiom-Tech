import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getScope, requireStaff } from "@/lib/authz";
import { txDb } from "@/db";
import { auditLog, saleDocuments, saleLines, salePayments, sales } from "@/db/schema";
import { getStoreInfo } from "@/lib/store-settings";
import { computeSaleTotals } from "@/lib/sale-pricing";
import {
  generateBarcodeNumber,
  generateVerificationToken,
  nextInvoiceNumber,
  nextSaleNumber,
} from "@/lib/identifiers";

export const dynamic = "force-dynamic";

/**
 * Quick sale — typed-in name+price lines from the POS till (misc items that are
 * not in the catalog). A thin variant of /api/sales/commit: same transactional
 * shape (idempotency, sale + lines + payments + invoice document + audit) but
 * NO stock, warranty, IMEI or variant linkage. Due (baki) is not allowed — a
 * quick sale must be paid in full.
 */

interface QuickSaleLine {
  productName: string;
  quantity: number;
  unitPrice: number;
  discountAmount?: number;
  costPrice?: number;
}

interface QuickSaleBody {
  idempotencyKey?: string;
  channel?: string;
  cashierId?: string;
  registerSessionId?: number;
  storeId?: string;
  locationId?: string;
  customer?: { name?: string; phone?: string; email?: string };
  lines: QuickSaleLine[];
  payments?: { method: string; amount: number; reference?: string }[];
}

type Tx = Parameters<Parameters<typeof txDb.transaction>[0]>[0];

type CommitResult =
  | { replay: true; saleId: string; saleNumber: string }
  | { replay: false; sale: typeof sales.$inferSelect; verificationCode: string };

export async function POST(request: NextRequest) {
  const body = (await request.json()) as QuickSaleBody;
  const scope = await getScope(request.headers);
  const staffDenied = requireStaff(scope);
  if (staffDenied) {
    return NextResponse.json({ error: staffDenied.error }, { status: staffDenied.status });
  }
  const cashierId = scope.userId ?? body.cashierId;

  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    return NextResponse.json({ error: "Sale must have at least one line" }, { status: 400 });
  }
  if (body.lines.some((l) => !l.productName?.trim())) {
    return NextResponse.json({ error: "Each quick-sale line needs a name" }, { status: 400 });
  }
  if (body.lines.some((l) => !l.quantity || l.quantity < 1 || !Number.isInteger(l.quantity))) {
    return NextResponse.json({ error: "Each line needs a positive whole quantity" }, { status: 400 });
  }
  if (body.lines.some((l) => !l.unitPrice || l.unitPrice <= 0)) {
    return NextResponse.json({ error: "Each line needs a positive unit price" }, { status: 400 });
  }
  if (
    body.lines.some(
      (l) => (l.discountAmount ?? 0) < 0 || l.unitPrice * l.quantity < (l.discountAmount ?? 0),
    )
  ) {
    return NextResponse.json({ error: "Invalid line discount" }, { status: 400 });
  }

  const store = await getStoreInfo();
  const idempotencyKey = body.idempotencyKey ?? crypto.randomUUID();
  const saleLocation = body.locationId?.trim() || null;

  try {
    const sellTime = new Date();

    const result: CommitResult = await txDb.transaction(async (tx): Promise<CommitResult> => {
      // Idempotency: a previous commit with this key short-circuits.
      const [existing] = await tx
        .select()
        .from(sales)
        .where(eq(sales.idempotencyKey, idempotencyKey))
        .limit(1);
      if (existing) {
        return { replay: true, saleId: existing.id, saleNumber: existing.saleNumber };
      }

      const saleNumber = nextSaleNumber(sellTime);
      const invoiceNumber = nextInvoiceNumber(sellTime);
      const barcodeValue = generateBarcodeNumber(sellTime);
      const { raw: verificationCode, hash: verificationTokenHash } = generateVerificationToken();

      const now = new Date();
      const customerName = body.customer?.name?.trim() || "Walk-in";
      const customerPhone = body.customer?.phone?.trim() || "";

      interface LinePlan {
        productName: string;
        sku: string;
        quantity: number;
        unitPrice: number;
        costPrice: number;
        discountAmount: number;
      }

      const plans: LinePlan[] = body.lines.map((line) => ({
        productName: line.productName.trim(),
        // Unlisted items get a synthetic SKU so line-level reports stay joinable.
        sku: `QS-${line.productName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10)}-${Date.now().toString(36).toUpperCase()}`,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        costPrice: line.costPrice ?? 0,
        discountAmount: line.discountAmount ?? 0,
      }));

      const totals = computeSaleTotals(
        plans.map((p) => ({
          unitPrice: p.unitPrice,
          quantity: p.quantity,
          discountAmount: p.discountAmount,
        })),
        store,
      );

      const payments = body.payments ?? [];
      const paidAmount = payments.reduce((s, p) => s + p.amount, 0);
      // Due (baki) is not available on quick sales — the unlisted-item endpoint
      // must never create receivables for a walk-in with no customer record.
      if (paidAmount < totals.totalAmount) {
        throw new Error(
          `Payment ${paidAmount} is less than total ${totals.totalAmount} (quick sales must be paid in full)`,
        );
      }
      const changeAmount = Math.max(0, paidAmount - totals.totalAmount);

      const effectiveStoreId = saleLocation ?? body.storeId ?? "default";

      const [sale] = await tx
        .insert(sales)
        .values({
          saleNumber,
          invoiceNumber,
          barcodeValue,
          channel: body.channel ?? "POS",
          customerName,
          customerPhone,
          customerEmail: body.customer?.email?.trim() || null,
          storeId: effectiveStoreId,
          registerSessionId: body.registerSessionId ?? null,
          cashierId: cashierId || null,
          status: "completed",
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          paidAmount,
          dueAmount: 0,
          changeAmount,
          currency: store.currency,
          verificationTokenHash,
          idempotencyKey,
          createdAt: sellTime,
          finalizedAt: sellTime,
        })
        .returning();
      const saleId = sale.id;

      for (const p of plans) {
        await tx.insert(saleLines).values({
          saleId,
          variantId: null, // unlisted item — no catalog link, no stock movement
          inventoryUnitId: null,
          sku: p.sku,
          productNameSnapshot: p.productName,
          attributesSnapshot: null,
          imeiSnapshot: [],
          serialSnapshot: null,
          warrantySnapshot: null,
          warrantyPolicyId: null,
          warrantyStartsAt: null,
          warrantyExpiresAt: null,
          quantity: p.quantity,
          unitPrice: p.unitPrice,
          costPrice: p.costPrice,
          discountAmount: p.discountAmount,
          lineTotal: (p.unitPrice - p.discountAmount) * p.quantity,
        });
      }

      for (const p of payments) {
        await tx.insert(salePayments).values({
          saleId,
          method: p.method,
          amount: p.amount,
          providerReference: p.reference?.trim() || null,
          status: "confirmed",
          confirmedAt: sellTime,
        });
      }

      await tx.insert(saleDocuments).values({
        saleId,
        documentType: "invoice",
        version: 1,
        verificationCode,
        printedAt: now,
      });

      await tx.insert(auditLog).values({
        userId: cashierId || null,
        action: "sale.commit.quick",
        entityType: "sale",
        entityId: saleId,
        metadata: {
          saleNumber,
          invoiceNumber,
          totalAmount: totals.totalAmount,
          lineCount: plans.length,
        },
      });

      return { replay: false, sale, verificationCode };
    });

    if (result.replay) {
      return NextResponse.json({
        sale: { id: result.saleId, saleNumber: result.saleNumber, replay: true },
      });
    }

    return NextResponse.json(
      {
        sale: {
          id: result.sale.id,
          saleNumber: result.sale.saleNumber,
          invoiceNumber: result.sale.invoiceNumber,
          barcodeValue: result.sale.barcodeValue,
          subtotal: result.sale.subtotal,
          discountAmount: result.sale.discountAmount,
          taxAmount: result.sale.taxAmount,
          totalAmount: result.sale.totalAmount,
          paidAmount: result.sale.paidAmount,
          changeAmount: result.sale.changeAmount,
          dueAmount: 0,
          currency: result.sale.currency,
          createdAt: result.sale.createdAt,
        },
        verificationCode: result.verificationCode,
        warranties: [],
      },
      { status: 201 },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
