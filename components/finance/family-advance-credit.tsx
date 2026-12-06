"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { loadFamilyStudents, rememberFamilyChild, restoreFamilyChild, type FamilyStudent } from "@/lib/attendance/family";
import { studentName } from "@/lib/attendance/types";
import { getFamilyStudentCredit, type CreditActivityKind, type FamilyCreditAccount } from "@/lib/finance/advance-credit";
import { formatMoney } from "@/lib/finance/money";
import { manualPaymentLabel } from "@/lib/finance/payment-methods";
import { LoadingState } from "@/components/ui/skeleton";

const pageSize = 30;
const dateLabel = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const buttonClass = "btn btn-secondary";
export const creditActivityLabels: Record<CreditActivityKind, string> = {
  receipt: "Advance received", allocation: "Applied to fee", allocation_return: "Returned to advance",
  refund: "Offline refund recorded", receipt_reversal: "Advance entry corrected",
};

export function FamilyAdvanceCredit({ role, userId }: { role: "parent" | "student"; userId: string }) {
  const [client] = useState(createClient);
  const [students, setStudents] = useState<FamilyStudent[]>();
  const [selectedId, setSelectedId] = useState("");
  const [accessError, setAccessError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sessionChanged, setSessionChanged] = useState(false);
  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== userId) setSessionChanged(true);
    });
    return () => subscription.unsubscribe();
  }, [client, userId]);
  useEffect(() => {
    if (sessionChanged) return;
    let active = true;
    loadFamilyStudents(client, role, userId).then((linked) => {
      if (!active) return;
      setStudents(linked);
      setSelectedId(role === "parent" ? restoreFamilyChild(userId, linked) : linked[0]?.id ?? "");
    }, () => { if (active) setAccessError(true); });
    return () => { active = false; };
  }, [attempt, client, role, sessionChanged, userId]);
  const student = students?.find((item) => item.id === selectedId);
  return <div className="space-y-5">
    <header className="page-header">
      <div><h1 className="page-title">Advance credit</h1><p className="page-description">See your available credit and how the school has used it.</p></div></header>
    {sessionChanged ? <p role="alert" className="notice notice-error">Your sign-in changed. Reload to verify advance account access.</p>
      : accessError ? <div className="card space-y-3 p-5"><p role="alert" className="notice notice-error">The students linked to this account could not be verified.</p><button type="button" className={buttonClass} onClick={() => { setAccessError(false); setAttempt((value) => value + 1); }}>Retry access check</button></div>
        : !students ? <LoadingState variant="form" className="text-sm muted">Checking advance account access…</LoadingState>
          : !student ? <p className="empty-state">No student is linked to this account.</p> : <>
            {role === "parent" && <label className="block max-w-sm space-y-2 text-sm font-semibold"><span>Select child</span><select className="field" value={selectedId} onChange={(event) => {
              if (!students.some((item) => item.id === event.target.value)) return;
              setSelectedId(event.target.value); rememberFamilyChild(userId, event.target.value);
            }}>{students.map((item) => <option key={item.id} value={item.id}>{studentName(item)} · {item.admission_no}</option>)}</select></label>}
            <FamilyCreditStatement key={student.id} client={client} student={student} />
          </>}
  </div>;
}

function FamilyCreditStatement({ client, student }: { client: ReturnType<typeof createClient>; student: FamilyStudent }) {
  const [page, setPage] = useState(0), [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ page: number; attempt: number; account: FamilyCreditAccount | null; failed: boolean }>();
  const view = result?.page === page && result.attempt === attempt ? result : undefined;
  useEffect(() => {
    let active = true;
    getFamilyStudentCredit(client, student.id, pageSize, page * pageSize).then((account) => {
      if (active && account.school_id === student.school_id) setResult({ page, attempt, account, failed: false });
      else if (active) setResult({ page, attempt, account: null, failed: true });
    }, () => { if (active) setResult({ page, attempt, account: null, failed: true }); });
    return () => { active = false; };
  }, [attempt, client, page, student]);
  const account = view?.account, summary = account?.summary;
  return <section className="card overflow-hidden" aria-label="Advance credit statement" aria-busy={!view}>
    <header className="panel-header border-b border-[var(--border)]"><div><h2 className="section-title">{studentName(student)}</h2><p className="mt-1 text-xs muted">{student.admission_no} · All academic years</p></div><button type="button" className="btn btn-ghost" onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" /> Refresh advance account</button></header>
    {!view ? <LoadingState variant="list" className="p-5 text-sm muted">Loading the saved advance statement…</LoadingState>
      : view.failed || !account || !summary ? <p role="alert" className="notice notice-error m-4">Advance records could not be loaded. Refresh to try again.</p> : <>
        {summary.invalid && <p role="alert" className="notice notice-warning m-4">The school needs to check this account before balances can be shown.</p>}
        <dl className="grid gap-x-4 gap-y-3 p-4 sm:grid-cols-3 sm:p-5">
          <div className="rounded-[var(--radius-sm)] bg-[var(--primary-soft)] p-4 sm:col-span-3">
            <dt className="text-sm font-semibold">Available advance</dt>
            <dd className="mt-1 break-words text-3xl font-semibold tabular-nums">{summary.available_amount === null ? "Needs review" : formatMoney(summary.available_amount)}</dd>
            <dd className="mt-1 text-xs muted">Available credit stays separate from fees until the school applies it.</dd>
          </div>
          {([
            ["Reserved for approved refund", summary.reserved_amount],
            ["Net applied to fees", summary.allocated_amount], ["Refunds recorded", summary.refunded_amount],
          ] as const).map(([label, amount]) => <div key={label} className="min-w-0"><dt className="text-xs muted">{label}</dt><dd className="mt-1 break-words text-xl font-semibold tabular-nums">{amount === null ? "Needs review" : formatMoney(amount)}</dd></div>)}
        </dl>
        <p className="px-4 pb-4 text-xs muted sm:px-5">A reserved refund is awaiting an offline payout record. “Offline refund recorded” means the school recorded a completed payout. Contact the school for payment details.</p>
        <div className="panel-header border-t border-[var(--border)]"><div><h3 className="section-title">Advance activity</h3><p className="mt-1 text-xs muted">Showing {account.activities.length} of {account.activity_count} saved entries.</p></div></div>
        {!account.activities.length ? <p className="empty-state m-4">No advance activity on this page.</p> : <ul aria-label="Advance activity" className="divide-y divide-[var(--border)]">{account.activities.map((entry) => {
          const incoming = entry.kind === "receipt" || entry.kind === "allocation_return";
          return <li key={entry.id} className="space-y-2 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h4 className="font-semibold">{creditActivityLabels[entry.kind]}</h4><p className="mt-1 text-xs muted">{dateLabel.format(new Date(entry.occurred_at))} IST{entry.payment_method && ` · ${manualPaymentLabel(entry.payment_method)}`}</p></div><p className={`max-w-full break-words text-right font-semibold tabular-nums ${incoming ? "text-success" : ""}`}>{incoming ? "+" : "−"}{formatMoney(entry.amount)}</p></div>
            {entry.fee_name && <p className="break-words text-sm muted">{entry.fee_name}</p>}<p className="break-all font-mono text-xs">{entry.reference}</p>{entry.related_reference && <p className="break-all text-xs muted">Related reference · {entry.related_reference}</p>}
            {entry.kind === "receipt_reversal" && <p className="text-xs muted">A correction to a recorded advance entry. This does not initiate a bank refund.</p>}
          </li>;
        })}</ul>}
        {(page > 0 || account.activity_count > pageSize) && <footer className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] p-5"><button type="button" className={buttonClass} disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous activity</button><button type="button" className={buttonClass} disabled={(page + 1) * pageSize >= account.activity_count} onClick={() => setPage((value) => value + 1)}>Next activity</button></footer>}
      </>}
  </section>;
}
