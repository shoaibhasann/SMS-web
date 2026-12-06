"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { LoadingState } from "@/components/ui/skeleton";
import { boundMfaSession, mfaPath } from "@/lib/auth/staff-mfa";
import { createClient } from "@/lib/supabase/client";

const active = [
  { key: "queued", label: "Queued", detail: "Waiting for a delivery attempt" },
  { key: "leased", label: "In progress", detail: "Reserved for a delivery attempt" },
] as const;
const recent = [
  { key: "accepted", label: "Accepted by Firebase", detail: "Phone receipt is verified separately" },
  { key: "failed", label: "Failed", detail: "Delivery attempt ended in error" },
  { key: "cancelled", label: "Cancelled", detail: "Removed from the delivery queue" },
] as const;
type Counts = Record<(typeof active | typeof recent)[number]["key"], number>;
type Summary = { counts: Counts; configured: boolean | null } | { error: string; setup?: boolean };
const button = "btn btn-secondary";
const loadError = { error: "Mobile push delivery could not be loaded. Refresh to try again." };
const format = new Intl.NumberFormat("en-IN");

export function AdminNotificationDelivery({ userId, schoolId }: { userId: string; schoolId: string }) {
  const [client] = useState(createClient);
  const [summary, setSummary] = useState<Summary>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const show = (result: Summary) => { if (!signal.aborted) setSummary(result); };
    void (async () => {
      try {
        const session = await boundMfaSession(client, userId, signal);
        if (!session) { show({ error: "Sign in again to view mobile push delivery." }); return; }
        const { data, error } = await client.rpc("get_school_push_delivery_summary", { p_school_id: schoolId })
          .setHeader("Authorization", `Bearer ${session.access_token}`).abortSignal(signal);
        if (signal.aborted) return;
        if (error?.code === "42501") {
          const setup = error.message === "Verify your authenticator to view mobile push delivery.";
          show({ error: setup ? error.message : "Your current school assignment does not allow access to mobile push delivery.", setup });
          return;
        }
        const counts = data?.counts as Counts | undefined;
        if (error || !counts || ![...active, ...recent].every(({ key }) => Number.isSafeInteger(counts[key]) && counts[key] >= 0)) {
          show(loadError);
          return;
        }
        let configured: boolean | null = null;
        try {
          const response = await fetch("/api/push/status", { cache: "no-store", signal });
          if (response.ok) {
            const status = await response.json();
            if (status?.nativeAppRequired === true && typeof status.configured === "boolean") configured = status.configured;
          }
        } catch { /* The school totals are available even if readiness could not be checked. */ }
        show({ counts, configured });
      } catch { show(loadError); }
    })();
    return () => controller.abort();
  }, [client, revision, schoolId, userId]);

  return <div className="space-y-5">
    <header className="page-header">
      <div>
        <h1 className="page-title">Notifications</h1>
        <p className="page-description">Review mobile push activity for your school.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost" disabled={!summary} onClick={() => { setSummary(undefined); setRevision((value) => value + 1); }}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
        <Link href="/modules/notices" className={button}>Notices &amp; Circulars</Link>
      </div>
    </header>

    {!summary ? <LoadingState variant="cards">Loading mobile push delivery…</LoadingState>
      : "error" in summary ? <section className="card space-y-3 p-5">
        <p role="alert" className="text-sm text-danger">{summary.error}</p>
        {summary.setup && <Link href={`${mfaPath("/modules/notifications")}&setup=1`} className={button}>Set up authenticator</Link>}
      </section> : <section className="card space-y-5 p-5" aria-labelledby="push-delivery-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="push-delivery-heading" className="section-title">Mobile push delivery</h2>
            <p className="mt-1 text-xs muted">Counts are per device.</p>
          </div>
          <span role="status" className={`badge ${summary.configured === null ? "" : summary.configured ? "text-success" : "text-warning"}`}>
            {summary.configured === null ? "Sender status unavailable" : summary.configured ? "Sender configured" : "Sender setup pending"}
          </span>
        </div>
        {summary.configured === false && <p className="notice notice-warning">The mobile sender needs setup before queued alerts can be sent. Families can still read alerts in their notification inbox.</p>}
        {[{ label: "Current queue", items: active }, { label: "Outcomes in the last 7 days", items: recent }].map(({ label, items }) => <div key={label}>
          <h3 className="mb-2 text-sm font-semibold">{label}</h3>
          <dl className={`grid gap-3 ${items === active ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
            {items.map(({ key, label: name, detail }) => <div key={key} className="rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-4">
              <dt className="text-sm font-semibold">{name}</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums">{format.format(summary.counts[key])}</dd>
              <dd className="mt-1 text-xs leading-5 muted">{detail}</dd>
            </div>)}
          </dl>
        </div>)}
        {Object.values(summary.counts).every((count) => count === 0) && <p role="status" className="empty-state">There are no current jobs or recent delivery outcomes for this school.</p>}
      </section>}
  </div>;
}
