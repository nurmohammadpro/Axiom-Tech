"use client";

import { useState } from "react";
import { Globe, Loader2, ShieldCheck, Trash2 } from "lucide-react";

export interface DomainState {
  domain: string | null;
  status: string;
  token: string | null;
}

/**
 * Custom-domain panel: a shop can be served on its own domain
 * (app.onepoint.com) next to its <slug>.<ROOT_DOMAIN> host. Claim -> publish
 * the TXT challenge -> verify -> the host syncs into Traefik automatically.
 */
export function CustomDomainPanel({
  tenantId,
  initial,
  canManage,
}: {
  tenantId: string;
  initial: DomainState;
  canManage: boolean;
}) {
  const [state, setState] = useState(initial);
  const [domain, setDomain] = useState(initial.domain ?? "");
  const [challenge, setChallenge] = useState<{ name: string; value: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "claim" | "verify" | "remove">(null);

  async function call(method: "POST" | "DELETE", path: string, body?: unknown) {
    const res = await fetch(`/api/admin/tenants/${tenantId}/domain${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
    return data;
  }

  async function claim() {
    setBusy("claim"); setError(null); setMsg(null);
    try {
      const data = await call("POST", "", { domain });
      setState({ domain: data.domain, status: "pending", token: data.challengeValue });
      setChallenge({ name: data.challengeName, value: data.challengeValue });
      setMsg("Claimed. Publish the TXT record, point the domain's A record at this server, then verify.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(null); }
  }

  async function verify() {
    setBusy("verify"); setError(null); setMsg(null);
    try {
      const data = await call("POST", "/verify");
      setState((s) => ({ ...s, status: "verified" }));
      setMsg(`Verified — ${data.domain} will go live within a few minutes (Traefik sync).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed");
      setState((s) => ({ ...s, status: "failed" }));
    } finally { setBusy(null); }
  }

  async function remove() {
    setBusy("remove"); setError(null); setMsg(null);
    try {
      await call("DELETE", "");
      setState({ domain: null, status: "none", token: null });
      setChallenge(null);
      setDomain("");
      setMsg("Domain released.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(null); }
  }

  const statusPill =
    state.status === "verified" ? "bg-success-subtle text-success border-success-border"
    : state.status === "pending" ? "bg-warning-subtle text-warning-foreground border-warning-border"
    : state.status === "failed" ? "bg-danger-subtle text-danger-foreground border-danger-border"
    : "border-border text-muted-foreground";

  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-bold"><Globe size={14} /> Custom domain</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Serve this shop on its own domain (e.g. app.onepoint.com) in addition to its axiom subdomain.
      </p>

      {state.domain ? (
        <div className="mt-3 space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <span className="font-medium">{state.domain}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] ${statusPill}`}>{state.status}</span>
          </div>
          {state.status !== "verified" && state.token && (
            <div className="rounded-md border border-border bg-surface p-2 text-xs">
              <div>Publish this TXT record, then verify:</div>
              <div className="mt-1 font-mono break-all">{challenge?.name ?? `_axiom-challenge.${state.domain}`}</div>
              <div className="font-mono break-all text-primary">{challenge?.value ?? state.token}</div>
            </div>
          )}
          {canManage && (
            <div className="flex gap-2">
              {state.status !== "verified" && (
                <button onClick={verify} disabled={busy !== null} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-surface disabled:opacity-50">
                  {busy === "verify" ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />} Verify DNS
                </button>
              )}
              <button onClick={remove} disabled={busy !== null} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-danger-foreground hover:bg-danger-subtle disabled:opacity-50">
                <Trash2 size={12} /> Release
              </button>
            </div>
          )}
        </div>
      ) : canManage ? (
        <div className="mt-3 flex gap-2">
          <input
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="app.yourdomain.com"
            className="h-9 w-64 rounded-md border border-input bg-transparent px-3 text-sm"
          />
          <button onClick={claim} disabled={busy !== null || !domain} className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
            {busy === "claim" ? <Loader2 size={12} className="animate-spin" /> : null} Claim domain
          </button>
        </div>
      ) : (
        <div className="mt-3 text-xs text-muted-foreground">No custom domain.</div>
      )}

      {msg && <div className="mt-2 text-xs text-muted-foreground">{msg}</div>}
      {error && <div className="mt-2 text-xs text-danger-foreground">{error}</div>}
    </div>
  );
}
