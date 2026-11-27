"use client";

import { useState } from "react";
import { ShieldCheck, Search, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/dashboard/dashboard-shell";

interface WarrantyResult {
  found: boolean;
  product?: string;
  soldAt?: string | null;
  policyName?: string | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  status?: "active" | "expired" | "unknown";
}

const fmt = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

export function WarrantyLookup({ shopName }: { shopName: string }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [result, setResult] = useState<WarrantyResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setPending(true);
    setError("");
    setResult(null);
    setSubmitted(q);
    try {
      const res = await fetch(`/api/warranty-check?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as WarrantyResult & { error?: string };
      if (!res.ok) {
        setError(
          res.status === 429
            ? "Too many checks — please wait a minute and try again."
            : "Could not check right now. Please try again later.",
        );
      } else {
        setResult(data);
      }
    } catch {
      setError("Could not check right now. Please try again later.");
    }
    setPending(false);
  };

  return (
    <div className="min-h-dvh bg-surface px-4 py-12">
      <div className="mx-auto w-full max-w-lg">
        <div className="mb-8 text-center">
          <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {shopName} — Check your warranty
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            আপনার ডিভাইসের ওয়ারেন্টি স্ট্যাটাস দেখতে IMEI, সিরিয়াল নম্বর বা বারকোড দিন।
            <br />
            Enter your IMEI, serial number, or barcode to check your warranty status.
          </p>
        </div>

        <form onSubmit={submit} className="card-orbit p-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">
              IMEI / Serial / Barcode
            </span>
            <div className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 focus-within:border-primary">
              <Search size={14} className="shrink-0 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. 353901112233011"
                maxLength={64}
                autoFocus
                className="h-8 min-w-0 flex-1 border-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
              />
            </div>
          </label>
          <Button type="submit" disabled={pending || !query.trim()} className="mt-3 w-full">
            {pending ? "Checking…" : "Check status"}
          </Button>
        </form>

        {error && (
          <div className="card-orbit mt-4 flex items-start gap-3 p-4">
            <AlertTriangle className="mt-0.5 h-5 w-5 text-[var(--color-danger-foreground)]" />
            <p className="text-sm">{error}</p>
          </div>
        )}

        {result && !result.found && submitted && (
          <div className="card-orbit mt-4 flex items-start gap-3 p-4">
            <XCircle className="mt-0.5 h-5 w-5 text-muted-foreground" />
            <div>
              <p className="text-sm font-medium">No warranty found</p>
              <p className="mt-1 text-sm text-muted-foreground">
                &ldquo;{submitted}&rdquo; পাওয়া যায়নি। We couldn&apos;t find a warranty for this
                identifier. Please double-check the number or contact the shop.
              </p>
            </div>
          </div>
        )}

        {result?.found && (
          <div className="card-orbit mt-4 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">{result.product || "Sold device"}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Sold on {fmt(result.soldAt)}
                </p>
              </div>
              {result.status === "active" && (
                <Pill tone="success">
                  <CheckCircle2 className="inline h-3 w-3" /> Active
                </Pill>
              )}
              {result.status === "expired" && (
                <Pill tone="danger">
                  <XCircle className="inline h-3 w-3" /> Expired
                </Pill>
              )}
              {result.status === "unknown" && (
                <Pill tone="warn">
                  <AlertTriangle className="inline h-3 w-3" /> Unknown
                </Pill>
              )}
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                  Warranty starts
                </dt>
                <dd className="mt-0.5 font-medium">{fmt(result.startsAt)}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                  Warranty ends
                </dt>
                <dd className="mt-0.5 font-medium">{fmt(result.expiresAt)}</dd>
              </div>
              {result.policyName && (
                <div className="col-span-2">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Policy</dt>
                  <dd className="mt-0.5 font-medium">{result.policyName}</dd>
                </div>
              )}
            </dl>

            {result.status === "expired" && (
              <p className="mt-4 rounded-md bg-[var(--color-danger-subtle)] p-3 text-xs text-[var(--color-danger-foreground)]">
                ওয়ারেন্টির মেয়াদ শেষ হয়ে গেছে। This warranty has expired — contact the shop for
                service options.
              </p>
            )}
          </div>
        )}

        <p className="mt-8 text-center text-xs text-muted-foreground">
          Warranty records are provided by {shopName}. Need help? Contact the shop directly.
        </p>
      </div>
    </div>
  );
}
