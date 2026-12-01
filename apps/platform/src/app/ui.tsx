import * as React from "react";
import type { ReactNode } from "react";

/** Status → token classes; same palette roles the store dashboard uses for alerts. */
const TONE: Record<string, string> = {
  trial: "bg-primary/10 text-primary",
  provisioning: "bg-primary/10 text-primary",
  active: "bg-emerald-50 text-emerald-700",
  ready: "bg-emerald-50 text-emerald-700",
  paid: "bg-emerald-50 text-emerald-700",
  suspended: "bg-amber-50 text-amber-700",
  due: "bg-amber-50 text-amber-700",
  cancelled: "bg-surface text-muted-foreground",
  pending: "bg-surface text-muted-foreground",
  void: "bg-surface text-muted-foreground",
  failed: "bg-red-50 text-red-700",
  overdue: "bg-red-50 text-red-700",
};

const controlBase =
  "border border-border bg-card text-sm outline-none transition-colors focus:border-foreground/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50";

export const controlStyles = {
  input: `${controlBase} w-full rounded-md px-3 py-2`,
  select: `${controlBase} w-full rounded-md px-3 py-2`,
  button: "inline-flex items-center justify-center rounded-md border border-border bg-card px-3 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
  primaryButton: "inline-flex items-center justify-center rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className = "", ...props }, ref) => <input ref={ref} className={`${controlStyles.input} ${className}`} {...props} />,
);
Input.displayName = "PlatformInput";

export const Select = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className = "", ...props }, ref) => <select ref={ref} className={`${controlStyles.select} ${className}`} {...props} />,
);
Select.displayName = "PlatformSelect";

export const Button = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }>(
  ({ primary = false, className = "", ...props }, ref) => (
    <button ref={ref} className={`${primary ? controlStyles.primaryButton : controlStyles.button} ${className}`} {...props} />
  ),
);
Button.displayName = "PlatformButton";

export function Card({ className = "", ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={`rounded-lg border border-border bg-card ${className}`} {...props} />;
}

export function Muted({ className = "", ...props }: React.HTMLAttributes<HTMLElement>) {
  return <span className={`text-muted-foreground ${className}`} {...props} />;
}

export function Badge({ value }: { value: string }) {
  const tone = TONE[value] ?? TONE.pending;
  return <span className={`rounded-sm px-2 py-0.5 text-xs font-medium capitalize ${tone}`}>{value}</span>;
}

export function Notice({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return (
    <p
      role={error ? "alert" : "status"}
      className={
        "mb-4 rounded-sm border px-3 py-2 text-sm font-medium " +
        (error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700")
      }
    >
      {error ?? ok}
    </p>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-semibold text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export const th = "px-3 py-2 text-left text-xs font-semibold";
export const td = "px-3 py-2 text-sm";
