"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, Clock3, Plus, RefreshCw, Send, X } from "lucide-react";
import { loadFamilyStudents, rememberFamilyChild, restoreFamilyChild, type FamilyStudent } from "@/lib/attendance/family";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { schoolDate, studentName } from "@/lib/attendance/types";
import { createClient } from "@/lib/supabase/client";
import {
  getFamilyNotificationLeave, listFamilyStudentLeave, listStudentLeaveReview, reviewStudentLeave, studentLeavePageSize,
  StudentLeaveError, submitStudentLeave, validateStudentLeave,
  type StudentLeaveDecision, type StudentLeaveRequest, type StudentLeaveStatus,
} from "@/lib/student-leave";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { LoadingState } from "@/components/ui/skeleton";

type Client = ReturnType<typeof createClient>;
type Role = "parent" | "student" | "admin" | "principal";
type Mode = "family" | "review";
type Load<T> = { data: T; error?: never } | { data?: never; error: string };
type Notice = { error: boolean; text: string };
type Access = Awaited<ReturnType<typeof loadSchoolManagementAccess>>;
type BusyProps = { onBusyChange: (busy: boolean) => void };

const button = "btn btn-secondary";
const primary = "btn btn-primary";
const leaveTabs = [{ id: "history", label: "Leave history" }, { id: "request", label: "Request leave" }] as const;
const label = "block space-y-2 text-sm font-semibold";
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const statusLabels: Record<StudentLeaveStatus, string> = { pending: "Pending review", approved: "Approved", rejected: "Rejected" };

function errorText(error: unknown, fallback: string) {
  return error instanceof StudentLeaveError ? error.message : fallback;
}

function useMounted() {
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return alive;
}

type LeaveLink = { initialChildId?: string; initialRequestId?: string };
export function StudentLeaveWorkspace({ role, userId, mode, ...link }: { role: Role; userId: string; mode?: Mode } & LeaveLink) {
  const resolvedMode = mode ?? (role === "parent" || role === "student" ? "family" : "review");
  return <LeaveSession key={`${userId}:${role}:${resolvedMode}:${link.initialChildId ?? ""}:${link.initialRequestId ?? ""}`} role={role} userId={userId} mode={resolvedMode} {...link} />;
}

function LeaveSession({ role, userId, mode, ...link }: { role: Role; userId: string; mode: Mode } & LeaveLink) {
  const [client] = useState(createClient);
  const [sessionChanged, setSessionChanged] = useState(false);
  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== userId) setSessionChanged(true);
    });
    return () => subscription.unsubscribe();
  }, [client, userId]);
  const family = role === "parent" || role === "student";
  return <div className="min-w-0 space-y-6">
    <header className="page-header"><div>
      <h1 className="page-title">Leave requests</h1>
      <p className="page-description max-w-2xl">{mode === "family"
        ? "Request time away from school and check the school’s decision."
        : "Review student leave and record the reason for each decision."}</p>
    </div></header>
    {sessionChanged ? <p role="alert" className="card p-5 text-sm muted">Your sign-in changed. Reload this page to verify leave access.</p>
      : family !== (mode === "family") ? <p role="alert" className="card p-5 text-sm">This account cannot open this leave view.</p>
        : family ? <FamilyLeaveAccess client={client} role={role} userId={userId} {...link} />
          : <ReviewLeaveAccess client={client} userId={userId} />}
  </div>;
}

function FamilyLeaveAccess({ client, role, userId, initialChildId, initialRequestId }: { client: Client; role: "parent" | "student"; userId: string } & LeaveLink) {
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<{ attempt: number; result: Load<FamilyStudent[]> }>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const result = access?.attempt === attempt ? access.result : undefined;
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data: { user }, error } = await client.auth.getUser();
        if (error || user?.id !== userId) throw new Error("Account changed");
        const students = await loadFamilyStudents(client, role, userId);
        if (!active) return;
        setAccess({ attempt, result: { data: students } });
        setSelected((previous) => students.some((student) => student.id === previous) ? previous
          : initialChildId !== undefined ? students.find((student) => student.id === initialChildId)?.id ?? "" : role === "parent" ? restoreFamilyChild(userId, students) : students[0]?.id ?? "");
      } catch {
        if (active) setAccess({ attempt, result: { error: "The students linked to this account could not be verified. Refresh linked students to try again." } });
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt, client, role, userId, initialChildId]);
  const students = result?.data ?? [];
  const student = students.find((item) => item.id === selected);
  function confirmDiscard() {
    if (hasDraft && !window.confirm("Discard the unsaved leave request? Its dates and reason will be cleared.")) return false;
    setHasDraft(false);
    return true;
  }
  return <>
    <section className="flex flex-wrap items-end justify-between gap-3" aria-label="Leave student access">
      {role === "parent" && result?.data?.length ? <div className={`${label} min-w-0 sm:max-w-xl sm:flex-1`}>
        <label htmlFor="student-leave-child">Select child</label><select id="student-leave-child" className="field" value={selected} disabled={busy} onChange={(event) => {
          if (event.target.value === selected || !students.some((item) => item.id === event.target.value) || !confirmDiscard()) return;
          setSelected(event.target.value); rememberFamilyChild(userId, event.target.value);
        }}>{!student && <option value="">Choose linked child</option>}{students.map((item) => <option key={item.id} value={item.id}>{studentName(item)} · {item.admission_no}</option>)}</select>
      </div> : <div><h2 className="font-bold">{student ? studentName(student) : "Linked student access"}</h2>{student && <p className="mt-1 text-sm muted">{student.admission_no}</p>}</div>}
      <button type="button" className={button} disabled={busy || !result} onClick={() => { if (confirmDiscard()) setAttempt((value) => value + 1); }}><RefreshCw size={15} aria-hidden="true" /> Refresh linked students</button>
    </section>
    {!result ? <LoadingState variant="form" className="text-sm muted">Checking linked student access…</LoadingState>
      : result.error ? <p role="alert" className="card p-5 text-sm text-danger">{result.error}</p>
        : !student ? <p className="card p-5 text-sm muted">{initialChildId !== undefined ? "The student in this link is no longer available to this account. Choose a linked child to continue." : "No student is currently linked to this account."}</p>
          : <FamilyStudentLeave key={student.id} client={client} student={student} role={role} requestId={student.id === initialChildId ? initialRequestId : undefined} onBusyChange={setBusy} onDraftChange={setHasDraft} />}
  </>;
}

function FamilyStudentLeave({ client, student, role, requestId, onBusyChange, onDraftChange }: { client: Client; student: FamilyStudent; role: "parent" | "student"; requestId?: string; onDraftChange: (dirty: boolean) => void } & BusyProps) {
  const [leaveTab, setLeaveTab] = useState<(typeof leaveTabs)[number]["id"]>("history");
  const leaveTabsId = useId();
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [startDate, setStartDate] = useState(schoolDate);
  const [endDate, setEndDate] = useState(schoolDate);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [result, setResult] = useState<{ key: string; value: Load<StudentLeaveRequest[]> }>();
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const alive = useMounted();
  const queryKey = `${student.id}:${requestId ?? ""}:${page}:${refresh}`;
  const history = result?.key === queryKey ? result.value : undefined;
  useEffect(() => {
    let active = true;
    const request = requestId !== undefined
      ? getFamilyNotificationLeave(client, role, student.id, student.school_id, requestId).then((row) => row ? [row] : [])
      : listFamilyStudentLeave(client, student.id, student.school_id, page * studentLeavePageSize);
    request.then(
      (rows) => { if (active) setResult({ key: queryKey, value: { data: rows } }); },
      (error: unknown) => { if (active) setResult({ key: queryKey, value: { error: errorText(error, "Leave history could not be loaded. Refresh to try again.") } }); },
    );
    return () => { active = false; };
  }, [client, page, queryKey, student.id, student.school_id, role, requestId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || student.status !== "active") return;
    const invalid = validateStudentLeave(startDate, endDate, reason);
    if (invalid) { setNotice({ error: true, text: invalid }); return; }
    const form = event.currentTarget;
    const payload = JSON.stringify([student.id, startDate, endDate, reason.trim()]);
    inFlight.current = true;
    setSaving(true); onBusyChange(true); setNotice(undefined);
    try {
      const retried = attempt.current?.payload === payload;
      if (!retried || !attempt.current) attempt.current = { payload, key: crypto.randomUUID() };
      const savedId = await submitStudentLeave(client, { studentId: student.id, startDate, endDate, reason, idempotencyKey: attempt.current.key });
      // A replayed key returns the existing request, which the office may have decided meanwhile (null = still pending).
      const decided = retried ? await getFamilyNotificationLeave(client, role, student.id, student.school_id, savedId).catch(() => undefined) : null;
      if (!alive.current) return;
      attempt.current = null;
      onDraftChange(false);
      setReason(""); setPage(0); setRefresh((value) => value + 1); setLeaveTab("history");
      form.ownerDocument.getElementById(`${leaveTabsId}-tab-history`)?.focus();
      // The notification view shows only the linked decision, so point replays to All leave history there.
      const see = (what: string) => requestId !== undefined ? `Open All leave history to see its ${what}.` : `See its ${what} in the leave history.`;
      setNotice({ error: false, text: decided ? `This leave request was already ${decided.status} by the school. ${see("decision")}`
        : decided === undefined ? `Leave request saved. ${see("current status")}`
        : requestId !== undefined ? "Leave request saved. Open All leave history to follow the new request; this page shows the decision from your notification." : "Leave request saved. The school will review it; refresh history to follow its decision." });
    } catch (error) {
      if (alive.current) setNotice({ error: true, text: errorText(error, "The submission could not be confirmed. Your dates and reason are kept. Retry the same request or refresh its saved history.") });
    } finally {
      inFlight.current = false;
      if (alive.current) { setSaving(false); onBusyChange(false); }
    }
  }

  const historyPanel = <section className="card overflow-hidden" aria-label="Student leave history" aria-busy={!history}>
      <HistoryHeader title={requestId !== undefined ? "Leave decision from notification" : "Saved leave history"} busy={saving} onRefresh={() => setRefresh((value) => value + 1)} />
      {requestId !== undefined && <div className="px-5 pb-4"><Link className={button} href={`/modules/student-leave?${new URLSearchParams({ ...(role === "parent" ? { view: "guardian" } : {}), child: student.id })}`}>All leave history</Link></div>}
      {!history ? <LoadingState variant="table" className="p-5 text-sm muted">Loading saved leave history…</LoadingState>
        : history.error ? <p role="alert" className="p-5 text-sm text-danger">{history.error}</p>
          : <>{requestId !== undefined && !history.data?.length ? <p className="p-5 text-sm muted">This leave decision is no longer available. Open all leave history to see the current records.</p> : <RequestList rows={history.data ?? []} />}{requestId === undefined && <HistoryPagination rows={history.data ?? []} page={page} busy={saving} onPage={setPage} />}</>}
    </section>;
  if (student.status !== "active") return <div className="space-y-4">
    <p className="notice notice-warning">New requests are available only for an active student.</p>
    {historyPanel}
  </div>;

  return <div className="min-w-0 space-y-4">
    {leaveTab === "history" && <div className="flex justify-end">
      <button type="button" className={primary} disabled={saving} onClick={(event) => {
        setLeaveTab("request");
        event.currentTarget.ownerDocument.getElementById(`${leaveTabsId}-tab-request`)?.focus();
      }}><Plus size={16} aria-hidden="true" />New leave request</button>
    </div>}
    <WorkspaceTabs id={leaveTabsId} label="Student leave views" tabs={leaveTabs} value={leaveTab} onChange={setLeaveTab} />
    {notice && <Message notice={notice} />}
    <WorkspaceTabPanel group={leaveTabsId} tab="request" activeTab={leaveTab}>
      <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="leave-request-heading">
        <div><h2 id="leave-request-heading" className="section-title">Request student leave</h2><p className="mt-1 text-sm leading-relaxed muted">Use dates within the student’s current academic year. Pending and approved requests cannot overlap.</p></div>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={label}><label htmlFor="student-leave-start">Start date</label><input id="student-leave-start" className="field" type="date" required value={startDate} disabled={saving} onChange={(event) => { setStartDate(event.target.value); onDraftChange(true); }} /></div>
            <div className={label}><label htmlFor="student-leave-end">End date</label><input id="student-leave-end" className="field" type="date" required min={startDate || undefined} value={endDate} disabled={saving} onChange={(event) => { setEndDate(event.target.value); onDraftChange(true); }} /></div>
          </div>
          <div className={label}><label htmlFor="student-leave-reason">Leave reason</label><textarea id="student-leave-reason" className="field min-h-28 resize-y" rows={4} required minLength={3} maxLength={1000} value={reason} disabled={saving} onChange={(event) => { setReason(event.target.value); onDraftChange(true); }} aria-describedby="leave-reason-help" /></div>
          <p id="leave-reason-help" className="text-[13px] muted">3 to 1,000 characters. Share only what the school needs to review this request.</p>
          <div className="flex justify-end"><button type="submit" className={primary} disabled={saving}><Send size={16} aria-hidden="true" />{saving ? "Saving request…" : "Submit leave request"}</button></div>
        </form>
        <p className="border-t border-[var(--border)] pt-4 text-xs leading-relaxed muted">A leave decision does not change the attendance register. Contact the school if an attendance record needs correction.</p>
      </section>
    </WorkspaceTabPanel>
    <WorkspaceTabPanel group={leaveTabsId} tab="history" activeTab={leaveTab}>
      {historyPanel}
    </WorkspaceTabPanel>
  </div>;
}

function ReviewLeaveAccess({ client, userId }: { client: Client; userId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<{ attempt: number; result: Load<Access> }>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const result = access?.attempt === attempt ? access.result : undefined;
  useEffect(() => {
    let active = true;
    loadSchoolManagementAccess(client, "student leave", ["school_admin", "principal"]).then(
      (data) => {
        if (active) setAccess({ attempt, result: data.userId === userId ? { data } : { error: "Your sign-in changed. Reload this page to verify school access." } });
      },
      () => { if (active) setAccess({ attempt, result: { error: "School review access could not be verified. Retry school access to continue." } }); },
    );
    return () => { active = false; };
  }, [attempt, client, userId]);
  const schools = result?.data?.schools ?? [];
  const schoolId = schools.find((school) => school.id === selected)?.id ?? (schools.length === 1 ? schools[0].id : "");
  return <>
    {!result ? <LoadingState variant="form" className="text-sm muted">Checking school review access…</LoadingState>
      : result.error ? <div className="card space-y-3 p-5"><p role="alert" className="text-sm text-danger">{result.error}</p><button type="button" className={button} onClick={() => setAttempt((value) => value + 1)}>Retry school access</button></div>
        : <>
          <section className="card flex flex-col gap-4 p-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between" aria-label="Leave review school access">
            {schools.length !== 1 && <div className={`${label} min-w-0 sm:max-w-xl sm:flex-1`}><label htmlFor="student-leave-school">School</label><select id="student-leave-school" className="field" value={schoolId} disabled={busy} onChange={(event) => setSelected(event.target.value)}><option value="">Choose school</option>{schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}</select></div>}
            <button type="button" className={button} disabled={busy} onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" /> Refresh school access</button>
          </section>
          {schoolId ? <StudentLeaveReview key={schoolId} client={client} schoolId={schoolId} userId={userId} onBusyChange={setBusy} />
            : <p className="text-sm muted">Select an authorized school to review student leave.</p>}
        </>}
  </>;
}

function StudentLeaveReview({ client, schoolId, userId, onBusyChange }: { client: Client; schoolId: string; userId: string } & BusyProps) {
  const [status, setStatus] = useState<StudentLeaveStatus | "">("pending");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; value: Load<StudentLeaveRequest[]> }>();
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const inFlight = useRef(false);
  const alive = useMounted();
  const key = `${schoolId}:${status}:${page}:${refresh}`;
  const history = result?.key === key ? result.value : undefined;
  useEffect(() => {
    let active = true;
    listStudentLeaveReview(client, schoolId, status || null, page * studentLeavePageSize).then(
      (rows) => { if (active) setResult({ key, value: { data: rows } }); },
      (error: unknown) => { if (active) setResult({ key, value: { error: errorText(error, "Student leave requests could not be loaded. Refresh to try again.") } }); },
    );
    return () => { active = false; };
  }, [client, key, page, schoolId, status]);

  async function decide(event: FormEvent<HTMLFormElement>, request: StudentLeaveRequest) {
    event.preventDefault();
    const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (inFlight.current || request.status !== "pending" || request.requester_id === userId || request.is_family_reviewer || !["approved", "rejected"].includes(decision ?? "")) return;
    if (reason.trim().length < 3 || reason.trim().length > 1000) { setNotice({ error: true, text: "Enter a review reason between 3 and 1,000 characters." }); return; }
    inFlight.current = true;
    setSaving(true); onBusyChange(true); setNotice(undefined);
    try {
      await reviewStudentLeave(client, request.id, decision as StudentLeaveDecision, reason);
      if (!alive.current) return;
      setSelected(""); setReason(""); setRefresh((value) => value + 1);
      setNotice({ error: false, text: decision === "approved" ? "Leave approved. The decision is saved; attendance has not been changed." : "Leave rejected. The decision and reason are saved." });
    } catch (error) {
      if (alive.current) setNotice({ error: true, text: errorText(error, "The review could not be confirmed. Your reason is kept. Retry the same decision or refresh the saved status.") });
    } finally {
      inFlight.current = false;
      if (alive.current) { setSaving(false); onBusyChange(false); }
    }
  }

  return <section className="card overflow-hidden" aria-label="Student leave review" aria-busy={!history}>
    <HistoryHeader title="Student leave review" busy={saving} onRefresh={() => setRefresh((value) => value + 1)} />
    <div className="space-y-4 border-b border-[var(--border)] p-5">
      <div className={`${label} max-w-xs`}><label htmlFor="student-leave-status">Request status</label><select id="student-leave-status" className="field" value={status} disabled={saving} onChange={(event) => { setStatus(event.target.value as StudentLeaveStatus | ""); setPage(0); }}><option value="pending">Pending review</option><option value="">All requests</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
      <p className="text-[13px] muted">Each request has one final decision. The attendance register is managed separately.</p>
      {notice && <Message notice={notice} />}
    </div>
    {!history ? <LoadingState variant="table" className="p-5 text-sm muted">Loading student leave requests…</LoadingState>
      : history.error ? <p role="alert" className="p-5 text-sm text-danger">{history.error}</p>
        : <><RequestList rows={history.data ?? []} review={(request) => request.status !== "pending" ? null
          : request.requester_id === userId ? <p className="text-sm muted">Another administrator or principal must review your own request.</p>
          : request.is_family_reviewer ? <p className="text-sm muted">You are this pupil or their guardian; another reviewer must decide.</p>
            : selected !== request.id ? <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => { setSelected(request.id); setReason(""); setNotice(undefined); }}>Review request</button>
              : <form className="space-y-3 rounded-xl bg-[var(--surface-2)] p-4" onSubmit={(event) => void decide(event, request)}>
                <div className={label}><label htmlFor="student-leave-review-reason">Review reason</label><textarea id="student-leave-review-reason" className="field" required rows={3} minLength={3} maxLength={1000} value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} /></div>
                <div className="flex flex-wrap gap-2"><button type="submit" value="approved" className={primary} disabled={saving}><Check size={16} aria-hidden="true" />Approve leave</button><button type="submit" value="rejected" className="btn btn-danger" disabled={saving}><X size={16} aria-hidden="true" />Reject leave</button><button type="button" className={button} disabled={saving} onClick={() => { setSelected(""); setReason(""); setNotice(undefined); }}>Cancel review</button></div>
              </form>} /><HistoryPagination rows={history.data ?? []} page={page} busy={saving} onPage={setPage} /></>}
  </section>;
}

function HistoryHeader({ title, busy, onRefresh }: { title: string; busy: boolean; onRefresh: () => void }) {
  return <header className="panel-header border-b border-[var(--border)]"><div><h2 className="section-title">{title}</h2><p className="mt-1 text-xs muted">Saved requests and recorded school decisions.</p></div><button type="button" className={button} disabled={busy} onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" />Refresh leave history</button></header>;
}

function Message({ notice }: { notice: Notice }) {
  return <p role={notice.error ? "alert" : "status"} className={`notice ${notice.error ? "notice-error" : "notice-success"}`}>{notice.text}</p>;
}

function RequestList({ rows, review }: { rows: StudentLeaveRequest[]; review?: (request: StudentLeaveRequest) => React.ReactNode }) {
  if (!rows.length) return <p className="empty-state m-4">No leave requests on this page.</p>;
  return <ul className="divide-y divide-[var(--border)]" aria-label="Saved leave requests">{rows.map((request) => <li key={request.id} className="space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{request.student_name}</h3><p className="mt-1 text-xs muted">{request.admission_no} · {[request.academic_year_name, request.class_name, request.section_name].filter(Boolean).join(" / ")}</p></div><span className={`badge ${request.status === "pending" ? "text-warning" : request.status === "approved" ? "text-success" : "text-danger"}`}>{request.status === "approved" ? <Check size={13} aria-hidden="true" /> : request.status === "rejected" ? <X size={13} aria-hidden="true" /> : <Clock3 size={13} aria-hidden="true" />}{statusLabels[request.status]}</span></div>
    <p className="text-sm font-semibold"><time dateTime={request.start_date}>{dateFormat.format(new Date(`${request.start_date}T00:00:00Z`))}</time>{request.end_date !== request.start_date && <> to <time dateTime={request.end_date}>{dateFormat.format(new Date(`${request.end_date}T00:00:00Z`))}</time></>}</p>
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{request.reason}</p>
    <p className="text-[13px] muted">Requested{request.requester_name && ` by ${request.requester_name}`} · {timeFormat.format(new Date(request.created_at))} IST</p>
    {request.reviewed_at && <div className="rounded-xl bg-[var(--surface-2)] p-4"><p className="text-xs font-semibold">{statusLabels[request.status]}{request.reviewer_name && ` by ${request.reviewer_name}`} · {timeFormat.format(new Date(request.reviewed_at))} IST</p><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{request.review_note}</p></div>}
    {review?.(request)}
  </li>)}</ul>;
}

function HistoryPagination({ rows, page, busy, onPage }: { rows: StudentLeaveRequest[]; page: number; busy: boolean; onPage: (page: number) => void }) {
  const total = rows[0]?.total_count ?? 0;
  return <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] p-5"><p className="text-[13px] muted">{rows.length ? `${page * studentLeavePageSize + 1} to ${page * studentLeavePageSize + rows.length} of ${total} requests` : `Page ${page + 1}`}</p><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || page === 0} onClick={() => onPage(page - 1)}>Previous requests</button><button type="button" className={button} disabled={busy || (page + 1) * studentLeavePageSize >= total} onClick={() => onPage(page + 1)}>Next requests</button></div></footer>;
}
