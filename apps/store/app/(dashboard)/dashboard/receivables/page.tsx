"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookText, HandCoins, Plus, X } from "lucide-react";
import { Card, Pill, SortableTable, Stat } from "@/components/dashboard/dashboard-shell";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bdt } from "@/lib/utils";
import { PAYMENT_METHODS, type PaymentMethodId } from "@/lib/payment-methods";
import { useReceivables } from "@/lib/hooks";
import {
  addManualReceivable,
  collectReceivable,
  type Receivable,
} from "@/lib/api";

export default function ReceivablesPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [collecting, setCollecting] = useState<Receivable | null>(null);
  const [method, setMethod] = useState<PaymentMethodId>("cash");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  // Add-manual-receivable modal — legacy dues from before the app.
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newNote, setNewNote] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  const { data, isLoading } = useReceivables();

  const rows = data?.receivables ?? [];
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      [r.customerName, r.customerPhone, r.invoiceNumber, r.saleNumber]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(needle)),
    );
  }, [rows, q]);

  const summary = data?.summary ?? { count: 0, totalDue: 0, totalBilled: 0, totalCollected: 0 };

  function openCollect(r: Receivable) {
    setCollecting(r);
    setMethod("cash");
    setAmount(String(r.dueAmount));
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
      toast.success(`Payment recorded — ${collecting.invoiceNumber || "manual receivable"}`);
      setCollecting(null);
      void qc.invalidateQueries({ queryKey: ["receivables"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Collection failed");
    } finally {
      setSaving(false);
    }
  }

  async function submitAdd() {
    const amt = Math.round(parseFloat(newAmount || "0")) || 0;
    if (!newName.trim()) {
      toast.error("Customer name is required");
      return;
    }
    if (amt <= 0) {
      toast.error("Enter the receivable amount");
      return;
    }
    setSavingNew(true);
    try {
      await addManualReceivable({
        customerName: newName.trim(),
        customerPhone: newPhone.trim() || undefined,
        amount: amt,
        note: newNote.trim() || undefined,
        incurredAt: newDate || undefined,
      });
      toast.success(`Manual receivable added — ${newName.trim()}`);
      setAdding(false);
      setNewName("");
      setNewPhone("");
      setNewAmount("");
      setNewNote("");
      setNewDate(new Date().toISOString().slice(0, 10));
      void qc.invalidateQueries({ queryKey: ["receivables"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add receivable");
    } finally {
      setSavingNew(false);
    }
  }

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Total Due"
          value={bdt(summary.totalDue)}
          hint={`${summary.count} invoice${summary.count === 1 ? "" : "s"} outstanding`}
        />
        <Stat label="Due Invoices" value={String(summary.count)} />
        <Stat
          label="Collected So Far"
          value={bdt(summary.totalCollected)}
          hint="Part payments on due invoices"
        />
        <Stat label="Billed" value={bdt(summary.totalBilled)} hint="Total value of due invoices" />
      </div>

      <Card className="mt-4">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Outstanding Dues</h2>
          <div className="flex items-center gap-2">
            <Button onClick={() => setAdding(true)}>
              <Plus size={14} /> Add receivable
            </Button>
            <div className="w-64">
              <SearchInput
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Customer, phone, invoice…"
              />
            </div>
          </div>
        </div>

        <SortableTable
          data={filtered}
          rowKey={(r: Receivable) => r.id}
          defaultSortColumn="createdAt"
          defaultSortDirection="desc"
          pageSize={25}
          emptyMessage={isLoading ? "Loading receivables…" : "No outstanding dues — all settled."}
          columns={[
            {
              key: "invoiceNumber",
              header: "Invoice",
              sortable: true,
              render: (_v: unknown, r: Receivable) =>
                r.source === "manual" ? (
                  <div>
                    <div className="text-xs font-medium">Manual</div>
                    {r.note && (
                      <div
                        className="max-w-[180px] truncate text-[10px] text-muted-foreground"
                        title={r.note}
                      >
                        {r.note}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <div className="font-mono text-xs font-medium">{r.invoiceNumber}</div>
                    <div className="text-[10px] text-muted-foreground">{r.saleNumber}</div>
                  </div>
                ),
            },
            {
              key: "customerName",
              header: "Customer",
              sortable: true,
              render: (_v: unknown, r: Receivable) => (
                <div>
                  <div className="font-medium">{r.customerName}</div>
                  {r.customerPhone && (
                    <div className="text-xs text-muted-foreground">{r.customerPhone}</div>
                  )}
                </div>
              ),
            },
            {
              key: "channel",
              header: "Channel",
              sortable: true,
              render: (v: string) =>
                v === "manual" ? <Pill tone="warn">manual</Pill> : <Pill tone="info">{v}</Pill>,
            },
            {
              key: "totalAmount",
              header: "Total",
              sortable: true,
              className: "text-right",
              render: (v: number) => bdt(v),
            },
            {
              key: "paidAmount",
              header: "Paid",
              sortable: true,
              className: "text-right",
              render: (v: number) => bdt(v),
            },
            {
              key: "dueAmount",
              header: "Due",
              sortable: true,
              className: "text-right",
              render: (v: number) => <span className="font-semibold text-red-600">{bdt(v)}</span>,
            },
            {
              key: "createdAt",
              header: "Date",
              sortable: true,
              render: (v: string) => (v ? new Date(v).toLocaleString() : "—"),
            },
            {
              key: "actions",
              header: "",
              render: (_v: unknown, r: Receivable) => (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openCollect(r)}
                    className="border border-border p-1.5 text-muted-foreground hover:bg-surface hover:text-foreground"
                    title="Record payment"
                    aria-label="Record payment"
                  >
                    <HandCoins size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `/dashboard/receivables/${encodeURIComponent(
                          r.customerPhone || `name:${r.customerName}`,
                        )}`,
                      )
                    }
                    className="border border-border p-1.5 text-muted-foreground hover:bg-surface hover:text-foreground"
                    title="View ledger"
                    aria-label="View ledger"
                  >
                    <BookText size={13} />
                  </button>
                </div>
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
                  {collecting.invoiceNumber ? `${collecting.invoiceNumber} · ` : ""}
                  {collecting.customerName}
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
              <div className="flex justify-between rounded border border-dashed border-border px-3 py-2 text-sm">
                <span className="text-muted-foreground">Outstanding due</span>
                <span className="font-semibold text-red-600">{bdt(collecting.dueAmount)}</span>
              </div>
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

      {adding && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAdding(false)}
        >
          <div
            className="w-full max-w-sm border border-border bg-background shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <div>
                <div className="text-sm font-semibold">Add manual receivable</div>
                <div className="text-xs text-muted-foreground">
                  Legacy due from before the app — not tied to any sale
                </div>
              </div>
              <button
                onClick={() => setAdding(false)}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <div className="space-y-3 px-4 py-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Customer name</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Rahim Uddin"
                  autoFocus
                  className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-sm outline-none focus:border-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Phone (optional)
                </label>
                <input
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  inputMode="tel"
                  placeholder="01XXXXXXXXX"
                  className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-sm outline-none focus:border-foreground"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Amount</label>
                  <input
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="0"
                    className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-right text-sm outline-none focus:border-foreground"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Date</label>
                  <input
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-sm outline-none focus:border-foreground"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Note (optional)</label>
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="e.g. Old due from previous shop"
                  className="mt-1 w-full border border-border bg-surface/50 px-3 py-1.5 text-sm outline-none focus:border-foreground"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
              <Button variant="surface" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button onClick={() => void submitAdd()} disabled={savingNew}>
                {savingNew ? "Saving…" : "Add receivable"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
