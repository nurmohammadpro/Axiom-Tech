"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download, HandCoins, X } from "lucide-react";
import { Card, SortableTable, Stat } from "@/components/dashboard/dashboard-shell";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bdt } from "@/lib/utils";
import { generatePDF, downloadCSV, bdtPDF, type StoreInfo } from "@/lib/pdf-utils";
import { useCustomerLedger, useSettings } from "@/lib/hooks";
import { PAYMENT_METHODS, type PaymentMethodId } from "@/lib/payment-methods";
import { collectReceivable, type LedgerDue, type LedgerEntry } from "@/lib/api";

export default function CustomerLedgerPage() {
  const { customer: rawCustomer } = useParams<{ customer: string }>();
  // Next 16 hands dynamic params over still URL-encoded — normalize before use.
  let customer = rawCustomer ?? "";
  try {
    customer = decodeURIComponent(customer);
  } catch {
    // keep as-is (malformed escape)
  }
  const qc = useQueryClient();
  const { data: settings } = useSettings();

  // Record-payment action — inline on the ledger, targeting an outstanding due.
  const [collecting, setCollecting] = useState<LedgerDue | null>(null);
  const [method, setMethod] = useState<PaymentMethodId>("cash");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isLoading } = useCustomerLedger(customer || null);

  const dues = data?.dues ?? [];

  function openCollect(d: LedgerDue) {
    setCollecting(d);
    setMethod("cash");
    setAmount(String(d.dueAmount));
    setReference("");
  }

  async function submitCollect() {
    if (!collecting) return;
    const amt = Math.round(parseFloat(amount || "0")) || 0;
    if (amt <= 0) {
      toast.error("Enter the collected amount");
      return;
    }
    if (amt > collecting.dueAmount) {
      toast.error(`Collection cannot exceed the due (${bdt(collecting.dueAmount)})`);
      return;
    }
    setSaving(true);
    try {
      await collectReceivable(
        collecting.source === "manual"
          ? { receivableId: collecting.id, method, amount: amt, reference }
          : { saleId: collecting.id, method, amount: amt, reference },
      );
      toast.success(`Payment recorded — ${collecting.label}`);
      setCollecting(null);
      void qc.invalidateQueries({ queryKey: ["receivables"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Collection failed");
    } finally {
      setSaving(false);
    }
  }

  const storeInfo: StoreInfo = {
    name: settings?.store_info?.name || "Your Shop",
    address: settings?.store_info?.address || "Dhaka, Bangladesh",
    phone: settings?.store_info?.phone || "",
    email: settings?.store_info?.email || "",
  };

  const name = data?.customer.name || "Customer";
  function handlePdf() {
    if (!data) return;
    generatePDF({
      title: `Customer Ledger — ${name}`,
      storeInfo,
      details: {
        left: {
          title: "Customer Info",
          rows: [
            { label: "Name", value: name },
            { label: "Phone", value: data.customer.phone || "—" },
          ],
        },
        right: {
          title: "Account Summary",
          rows: [
            { label: "Outstanding", value: bdtPDF(data.summary.outstanding) },
            { label: "Billed", value: bdtPDF(data.summary.billed) },
            { label: "Paid", value: bdtPDF(data.summary.paid) },
            { label: "Invoices", value: String(data.summary.salesCount) },
          ],
        },
      },
      columns: [
        { header: "Date", key: "date", width: 24 },
        { header: "Invoice", key: "invoiceNumber", width: 30 },
        { header: "Description", key: "description" },
        { header: "Debit", key: "debit", width: 22, align: "right" },
        { header: "Credit", key: "credit", width: 22, align: "right" },
        { header: "Balance", key: "balance", width: 24, align: "right" },
      ],
      rows: data.entries.map((e) => ({
        date: new Date(e.date).toLocaleDateString("en-BD"),
        invoiceNumber: e.invoiceNumber,
        description: e.description,
        debit: e.debit ? bdtPDF(e.debit) : "—",
        credit: e.credit ? bdtPDF(e.credit) : "—",
        balance: bdtPDF(e.balance),
      })),
      grandTotal: { label: "Outstanding", value: bdtPDF(data.summary.outstanding) },
    });
    toast.success("Ledger PDF exported");
  }

  function handleCsv() {
    if (!data) return;
    downloadCSV(
      ["Date", "Invoice", "Description", "Debit", "Credit", "Balance"],
      data.entries.map((e) => [
        new Date(e.date).toLocaleDateString("en-BD"),
        e.invoiceNumber,
        e.description,
        e.debit || "",
        e.credit || "",
        e.balance,
      ]),
      `customer-ledger-${(data.customer.phone || name).replace(/\s+/g, "-")}-${new Date()
        .toISOString()
        .split("T")[0]}.csv`,
    );
    toast.success("Ledger CSV exported");
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/dashboard/receivables" className="hover:underline">
              Receivables
            </Link>
            <span>/</span>
            <span className="text-foreground">{name}</span>
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">{name}</h1>
          <p className="text-sm text-muted-foreground">
            {data?.customer.phone ? `${data.customer.phone} · ` : ""}
            {data?.summary.salesCount ?? 0} invoices billed
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => dues.length && openCollect(dues[0])}
            disabled={!dues.length}
            title={dues.length ? undefined : "No outstanding due for this customer"}
          >
            <HandCoins size={13} /> Record payment
          </Button>
          <button
            onClick={handlePdf}
            className="flex items-center gap-1 border border-border bg-background px-2.5 py-1 text-xs hover:bg-surface"
          >
            <Download size={12} /> PDF
          </button>
          <button
            onClick={handleCsv}
            className="flex items-center gap-1 border border-border bg-background px-2.5 py-1 text-xs hover:bg-surface"
          >
            <Download size={12} /> CSV
          </button>
          <Link href="/dashboard/receivables">
            <Button variant="surface">
              <ArrowLeft size={13} /> Back
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Billed" value={bdt(data?.summary.billed ?? 0)} hint="All invoices raised" />
        <Stat label="Paid" value={bdt(data?.summary.paid ?? 0)} hint="All payments received" />
        <Stat label="Outstanding" value={bdt(data?.summary.outstanding ?? 0)} hint="Billed − paid" />
        <Stat label="Invoices" value={String(data?.summary.salesCount ?? 0)} />
      </div>

      <Card className="mt-4">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Ledger</h2>
        </div>
        <SortableTable
          data={data?.entries ?? []}
          rowKey={(e: LedgerEntry) => `${e.date}-${e.invoiceNumber}-${e.description}`}
          defaultSortColumn="date"
          defaultSortDirection="asc"
          pageSize={25}
          emptyMessage={isLoading ? "Loading ledger…" : "No ledger entries."}
          columns={[
            {
              key: "date",
              header: "Date",
              sortable: true,
              render: (v: string) => new Date(v).toLocaleString(),
            },
            {
              key: "invoiceNumber",
              header: "Invoice",
              sortable: true,
              render: (v: string) => <span className="font-mono text-xs font-medium">{v}</span>,
            },
            {
              key: "description",
              header: "Description",
            },
            {
              key: "debit",
              header: "Debit",
              sortable: true,
              className: "text-right",
              render: (v: number) => (v ? bdt(v) : "—"),
            },
            {
              key: "credit",
              header: "Credit",
              sortable: true,
              className: "text-right",
              render: (v: number) => (v ? bdt(v) : "—"),
            },
            {
              key: "balance",
              header: "Balance",
              sortable: true,
              className: "text-right",
              render: (v: number) => (
                <span
                  className={v > 0 ? "font-semibold text-red-600" : "font-medium text-green-700"}
                >
                  {bdt(v)}
                </span>
              ),
            },
          ]}
        />
      </Card>

      {collecting && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setCollecting(null)}
        >
          <div
            className="w-full max-w-sm border border-border bg-background shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <div>
                <div className="text-sm font-semibold">Record payment</div>
                <div className="text-xs text-muted-foreground">
                  {name}
                  {collecting.dueAmount > 0 ? ` · due ${bdt(collecting.dueAmount)}` : ""}
                </div>
              </div>
              <button
                onClick={() => setCollecting(null)}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <div className="space-y-3 px-4 py-3">
              {dues.length > 1 && (
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Due</label>
                  <div className="mt-1">
                    <Select
                      value={collecting.id}
                      onValueChange={(v) => {
                        const d = dues.find((x) => x.id === v);
                        if (d) openCollect(d);
                        else setCollecting(null);
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {dues.map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.label} — {bdt(d.dueAmount)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-muted-foreground">Method</label>
                <div className="mt-1">
                  <Select value={method} onValueChange={(v: PaymentMethodId) => setMethod(v)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAYMENT_METHODS.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Amount</label>
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  placeholder="0"
                  autoFocus
                  className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-right text-sm outline-none focus:border-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Reference (optional)
                </label>
                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Txn ID, note…"
                  className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-sm outline-none focus:border-foreground"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
              <Button variant="surface" onClick={() => setCollecting(null)}>
                Cancel
              </Button>
              <Button onClick={() => void submitCollect()} disabled={saving}>
                {saving ? "Saving…" : "Collect"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
