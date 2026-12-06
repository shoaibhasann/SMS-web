"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";
import { formatFeeMoney, getOfficeFeeLedger, type FeeLedger } from "@/lib/finance/fee-batches";
import { LoadingState } from "@/components/ui/skeleton";
import { formatSchoolDay, statusTone } from "@/lib/finance/fee-print";

type Props = { client: SupabaseClient; schoolId: string; academicYearId: string };
const pageSize = 25;
const action = "btn btn-secondary";
const money = (value: string | null) => value === null ? "Needs review" : formatFeeMoney(value);

export function FeeLedgerWorkspace({ client, schoolId, academicYearId }: Props) {
  const [scope, setScope] = useState<"current" | "all">(academicYearId ? "current" : "all");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [viewer, setViewer] = useState<string | null>(null);
  const [authError, setAuthError] = useState("");
  const [result, setResult] = useState<{ key: string; ledger?: FeeLedger; error?: string }>();
  const viewerRef = useRef<string | null>(null);
  const year = scope === "current" ? academicYearId : null;
  const key = JSON.stringify([schoolId, year, viewer, page, refresh]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    let active = true;
    let authGeneration = 0;
    const applyViewer = (id: string) => {
      if (!active) return;
      viewerRef.current = id;
      setViewer(id);
      setAuthError(id ? "" : "Sign in with a school finance account to read the ledger.");
    };
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      authGeneration += 1;
      applyViewer(session?.user?.id ?? "");
    });
    const generation = authGeneration;
    void client.auth.getUser().then(({ data, error }) => {
      if (active && generation === authGeneration) applyViewer(error ? "" : data.user?.id ?? "");
    }, () => { if (active && generation === authGeneration) applyViewer(""); });
    return () => { active = false; subscription.unsubscribe(); };
  }, [client]);

  useEffect(() => {
    if (!viewer || !schoolId || (scope === "current" && !academicYearId)) return;
    let active = true;
    const requestedBy = viewer;
    void getOfficeFeeLedger(client, schoolId, year, null, pageSize, page * pageSize).then(
      (ledger) => {
        if (active && viewerRef.current === requestedBy) setResult({ key, ledger });
      },
      () => {
        if (active && viewerRef.current === requestedBy) setResult({ key, error: "The fee ledger could not be loaded. Refresh to check your access and try again." });
      },
    );
    return () => { active = false; };
  }, [client, schoolId, academicYearId, scope, year, viewer, page, key]);

  const ledger = viewer ? current?.ledger : undefined;
  const summary = ledger?.summary;
  const invalid = Boolean(summary?.invalid_count);
  const total = summary?.demand_count ?? 0;

  return <section aria-labelledby="fee-ledger-title" className="card overflow-hidden">
    <header className="panel-header border-b border-[var(--border)]">
      <div>
        <h2 id="fee-ledger-title" className="section-title">Demand and balance ledger</h2>
        <p className="page-description">Review charges, applied payments and outstanding balances by academic year.</p>
      </div>
      <button type="button" className="btn btn-ghost" onClick={() => setRefresh((value) => value + 1)} disabled={!viewer}><RefreshCw size={15} aria-hidden="true" /> Refresh ledger</button>
    </header>
    <div className="space-y-4 p-4 sm:p-5">
      <label className="block max-w-sm space-y-2 text-sm font-semibold"><span>Reporting session</span>
        <select className="field" value={scope} onChange={(event) => { setPage(0); setScope(event.target.value as "current" | "all"); }}>
          <option value="current" disabled={!academicYearId}>Current academic session</option>
          <option value="all">All saved academic years</option>
        </select>
      </label>
      {authError ? <p role="alert" className="notice notice-error">{authError}</p>
        : current?.error ? <p role="alert" className="notice notice-error">{current.error}</p>
          : !ledger ? <LoadingState variant="table" className="text-sm muted">Loading the fee ledger…</LoadingState> : <>
            {invalid && <p role="alert" className="notice notice-warning">{summary!.invalid_count} record{summary!.invalid_count === 1 ? " needs" : "s need"} review because the academic year is missing or the amounts do not match. Reconciliation totals are withheld until the office resolves these records.</p>}
            {!invalid && summary && <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {[["Net demands", summary.net_amount], ["Payments applied", summary.paid_amount], ["Outstanding", summary.balance], ["Opening debt included", summary.opening_amount]].map(([label, value]) => <div key={label} className="min-w-0 rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-3">
                <dt className="text-xs font-medium muted">{label}</dt><dd className="mt-2 break-words text-lg font-bold tabular-nums">{money(value)}</dd>
              </div>)}
            </dl>}
            <p className="text-xs muted">Totals cover all {total} demand{total === 1 ? "" : "s"} in this reporting scope. {ledger.rows.length > 0 ? `Showing ${page * pageSize + 1} to ${page * pageSize + ledger.rows.length}.` : "No demands on this page."}</p>
            {ledger.rows.length > 0 ? (
              <div className="table-scroll rounded-[var(--radius-sm)] border border-[var(--border)]" tabIndex={0}>
                <table aria-label="Fee demand ledger" className="w-full min-w-[46rem] text-left text-sm [&_td]:px-3 [&_th]:px-3">
                  <thead><tr><th scope="col">Student</th><th scope="col">Fee</th><th scope="col">Status</th><th scope="col" className="numeric">Net demand</th><th scope="col" className="numeric">Applied</th><th scope="col" className="numeric">Balance</th></tr></thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {ledger.rows.map((row) => <tr key={row.demand_id} className="align-top">
                      <td className="min-w-32"><h3 className="break-words font-semibold">{row.student_name}</h3><p className="text-xs muted">{row.admission_no}</p></td>
                      <td className="max-w-64">
                        <p className="break-words font-semibold">{row.fee_name}{row.kind === "opening" ? " · Brought forward" : row.billing_period ? ` · ${row.billing_period}` : ""}</p>
                        <p className="text-xs muted">{row.academic_year_name || "No academic year assigned"}{row.due_date ? ` · Due ${formatSchoolDay(row.due_date)}` : ""}</p>
                        {row.kind === "opening" && row.source_reference && <p className="mt-1 break-words text-xs muted">Source · {row.source_reference}{row.as_of_date ? ` · As of ${row.as_of_date}` : ""}</p>}
                        {row.adjustment_amount && row.adjustment_amount !== "0.00" && row.base_net_amount && <p className="mt-1 break-words text-xs muted">Original net {formatFeeMoney(row.base_net_amount)} · Approved adjustments {formatFeeMoney(row.adjustment_amount)}</p>}
                        {row.reversed_amount && row.reversed_amount !== "0.00" && <p className="mt-1 break-words text-xs muted">Reversed payments {formatFeeMoney(row.reversed_amount)}</p>}
                        {row.advance_applied_amount && row.advance_applied_amount !== "0.00" && <p className="mt-1 break-words text-xs muted">Applied advance credit · {formatFeeMoney(row.advance_applied_amount)} · No new cash collection</p>}
                      </td>
                      <td><span className={statusTone(row.status)}>{row.status.replaceAll("_", " ")}</span></td>
                      {[row.net_amount, row.paid_amount, row.balance].map((value, index) => (
                        <td key={index} className="numeric whitespace-nowrap font-semibold">{value === null ? "Not recorded" : formatFeeMoney(value)}</td>
                      ))}
                    </tr>)}
                  </tbody>
                </table>
              </div>
            ) : <p className="empty-state">No fee demands found in this reporting scope.</p>}
            {(page > 0 || total > pageSize) && <div className="flex flex-wrap gap-2">
              <button type="button" className={action} disabled={page === 0} onClick={() => setPage((value) => value - 1)}><ArrowLeft size={15} aria-hidden="true" /> Previous</button>
              <button type="button" className={action} disabled={(page + 1) * pageSize >= total} onClick={() => setPage((value) => value + 1)}>Next <ArrowRight size={15} aria-hidden="true" /></button>
            </div>}
            <p className="text-xs muted">Balances include approved adjustments. Applied payments count across collection dates and exclude reversals. Opening balances carry debt forward without creating a new receipt.</p>
          </>}
    </div>
  </section>;
}
