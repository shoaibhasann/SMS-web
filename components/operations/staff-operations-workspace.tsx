"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LoadingState } from "@/components/ui/skeleton";
import { WorkspaceDialog } from "@/components/ui/workspace-dialog";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { schoolDate } from "@/lib/attendance/types";
import { createClient } from "@/lib/supabase/client";

type Client = ReturnType<typeof createClient>;
type Schools = Awaited<ReturnType<typeof loadSchoolManagementAccess>>["schools"];
type Props = { module: "hr-payroll" | "leave"; role: "school_admin" | "principal" | "teacher"; userId: string };
type Scope = { client: Client; schoolId: string | null; userId: string };
type Employee = { id: string; employee_id: string; full_name: string; department: string | null; designation: string | null; salary: number; status: "active" | "inactive" | "on_leave"; updated_at: string };
type Payroll = { id: string; employee_id: string; full_name: string; gross_salary: number; deductions: number; net_salary: number; status: "draft" | "processed" | "paid"; updated_at: string };
type Leave = { id: string; full_name: string; requested_by: string | null; leave_type: string; from_date: string; to_date: string; reason: string | null; status: string; review_note: string | null };
type Editor = { kind: "employee"; employee?: Employee } | { kind: "payroll"; employee?: Employee; payroll?: Payroll; month: string }
  | { kind: "payroll-status"; payroll: Payroll; status: "processed" | "paid" }
  | { kind: "leave" } | { kind: "decision"; leave: Leave; status: "approved" | "rejected" | "cancelled" };
type Request = { name: string; args: Record<string, unknown> };

const pageSize = 25;
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const label = (value: string) => value.replaceAll("_", " ");
const hrTabs = [{ id: "staff", label: "Staff records" }, { id: "payroll", label: "Monthly payroll" }] as const;

export function StaffOperationsWorkspace({ module, role, userId }: Props) {
  const [client] = useState(createClient);
  const [access, setAccess] = useState<{ schools?: Schools; error?: string }>();
  const [selected, setSelected] = useState("");
  const [locked, setLocked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [identityChanged, setIdentityChanged] = useState(false);
  const teacher = role === "teacher";
  const title = module === "hr-payroll" ? "HR and payroll" : teacher ? "My staff leave" : "Staff leave management";

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION" && session?.user.id !== userId) { active = false; setIdentityChanged(true); }
    });
    void (async () => {
      try {
        if (teacher) {
          const { data, error } = await client.auth.getUser();
          if (error || data.user?.id !== userId) throw new Error("Sign in again to open staff leave.");
          if (active) setAccess({});
        } else {
          const result = await loadSchoolManagementAccess(client, title, ["school_admin", "principal"], { allowGlobalAdmin: false });
          if (result.userId !== userId) throw new Error("Your sign-in changed. Reopen this page.");
          if (active) setAccess({ schools: result.schools });
        }
      } catch (error) {
        if (active) setAccess({ error: error instanceof Error ? error.message : "School access could not be loaded." });
      }
    })();
    return () => { active = false; subscription.unsubscribe(); };
  }, [attempt, client, teacher, title, userId]);

  const schoolId = access?.schools?.find(school => school.id === selected)?.id
    ?? (access?.schools?.length === 1 ? access.schools[0].id : null);
  return <div className="space-y-5">
    <header className="page-header">
      <div><h1 className="page-title">{title}</h1>
        <p className="page-description">{module === "hr-payroll" ? "Manage staff records and monthly payroll." : teacher ? "Request time off and track decisions." : "Review staff time-off requests for your school."}</p></div>
    </header>
    {identityChanged ? <p role="alert" className="card p-5">Your sign-in changed. Reopen this page to verify access.</p>
      : access?.error ? <div className="card space-y-3 p-5"><p role="alert">{access.error}</p>
        <button type="button" className="btn btn-secondary" onClick={() => { setAccess(undefined); setAttempt(value => value + 1); }}>Retry</button></div>
      : !access ? <LoadingState variant="form">Checking school access…</LoadingState> : <>
        {!teacher && access.schools?.length !== 1 && <div className="max-w-sm"><Field title="School"><select className="field" value={schoolId ?? ""} disabled={locked} onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a school</option>
          {access.schools?.map(school => <option key={school.id} value={school.id}>{school.name}</option>)}
        </select></Field></div>}
        {(teacher || schoolId) && <StaffRecords key={`${module}:${schoolId ?? "mine"}`} client={client} schoolId={schoolId} userId={userId} mode={module} onLock={setLocked} />}
      </>}
  </div>;
}

function StaffRecords({ client, schoolId, userId, mode, onLock }: Scope & { mode: Props["module"]; onLock(value: boolean): void }) {
  const [editor, setEditor] = useState<Editor>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState(() => schoolDate().slice(0, 7));
  const [payrollMonth, setPayrollMonth] = useState(month);
  const [tab, setTab] = useState<(typeof hrTabs)[number]["id"]>("staff");
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => { onLock(Boolean(editor)); return () => onLock(false); }, [editor, onLock]);

  return <>
    <p role="status" className={notice ? "notice notice-success" : "sr-only"}>{notice}</p>
    {mode === "hr-payroll" ? <>
      <WorkspaceTabs id="hr-records" label="HR and payroll" tabs={hrTabs} value={tab} onChange={setTab} />
      <WorkspaceTabPanel group="hr-records" tab="staff" activeTab={tab}>
      <section className="card space-y-4 p-5" aria-labelledby="hr-staff-title">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="hr-staff-title" className="text-lg font-bold">Staff records</h2>
          <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => setEditor({ kind: "employee" })}>Add employee</button></div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setQuery(String(new FormData(event.currentTarget).get("query") ?? "").trim()); }}>
          <Field title="Employee name or code"><input className="field" name="query" maxLength={120} type="search" /></Field>
          <button type="submit" className="btn btn-secondary">Search</button>
        </form>
        <Rows<Employee> key={`employees:${query}:${revision}`} client={client} rpc="list_school_hr_employees" schoolId={schoolId}
          filter={{ p_query: query }} empty="No matching employee records." render={employee => <>
            <div><h3 className="font-semibold">{employee.full_name}</h3><p className="mt-1 text-sm muted">{[employee.employee_id, employee.designation, employee.department].filter(Boolean).join(" · ")}</p></div>
            <div className="flex flex-wrap items-center gap-2"><span className={`badge capitalize ${employee.status === "active" ? "text-success" : ""}`}>{label(employee.status)}</span>
              <span className="text-right text-sm tabular-nums">{money.format(employee.salary)}</span>
              <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "employee", employee })}>Edit employee</button>
              {employee.status === "active" && <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "payroll", employee, month: payrollMonth })}>New payroll draft</button>}</div>
          </>} />
      </section>
      </WorkspaceTabPanel>
      <WorkspaceTabPanel group="hr-records" tab="payroll" activeTab={tab}>
      <section className="card space-y-4 p-5" aria-labelledby="hr-payroll-title">
        <h2 id="hr-payroll-title" className="text-lg font-bold">Monthly payroll</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setPayrollMonth(month); }}>
          <Field title="Payroll month"><input type="month" className="field" required min="1900-01" max="9999-12" value={month} onChange={event => setMonth(event.target.value)} /></Field>
          <button type="submit" className="btn btn-secondary">View month</button>
        </form>
        <Rows<Payroll> key={`payroll:${payrollMonth}:${revision}`} client={client} rpc="list_school_hr_payroll" schoolId={schoolId}
          filter={{ p_month: payrollMonth + "-01" }} empty="No payroll records for this month." render={payroll => <>
            <div><h3 className="font-semibold">{payroll.full_name}</h3>
              <p className="mt-1 text-sm muted">Gross {money.format(payroll.gross_salary)} · Deductions {money.format(payroll.deductions)}</p></div>
            <div className="flex flex-wrap items-center gap-2"><span className={`badge capitalize ${payroll.status === "paid" ? "text-success" : ""}`}>{payroll.status}</span>
              <span className="text-right text-sm tabular-nums">{money.format(payroll.net_salary)}</span>
              {payroll.status === "draft" && <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "payroll", payroll, month: payrollMonth })}>Edit draft</button>}
              {payroll.status !== "paid" && <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "payroll-status", payroll, status: payroll.status === "draft" ? "processed" : "paid" })}>{payroll.status === "draft" ? "Mark processed" : "Record payment"}</button>}</div>
          </>} />
      </section>
      </WorkspaceTabPanel>
    </> : <section className="card space-y-4 p-5" aria-labelledby="leave-title">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="leave-title" className="text-lg font-bold">{schoolId ? "Staff requests" : "My requests"}</h2>
        {schoolId === null && <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => setEditor({ kind: "leave" })}>Request leave</button>}</div>
      <Rows<Leave> key={revision} client={client} rpc="list_school_staff_leave" schoolId={schoolId} empty="No staff leave requests yet." render={leave => <>
        <div className="min-w-0"><h3 className="font-semibold capitalize">{schoolId && `${leave.full_name} · `}{label(leave.leave_type)}</h3>
          <p className="mt-1 text-sm muted">{date.format(new Date(leave.from_date))} to {date.format(new Date(leave.to_date))}</p>
          {leave.reason && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{leave.reason}</p>}
          {leave.review_note && <p className="mt-2 whitespace-pre-wrap break-words text-sm muted">{leave.review_note}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2"><span className={`badge capitalize ${leave.status === "approved" ? "text-success" : leave.status === "pending" ? "text-warning" : ""}`}>{leave.status}</span>
          {leave.status === "pending" && (schoolId === null
            ? <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "decision", leave, status: "cancelled" })}>Cancel request</button>
            : leave.requested_by !== userId && <>
              <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "decision", leave, status: "rejected" })}>Reject</button>
              <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setEditor({ kind: "decision", leave, status: "approved" })}>Approve</button>
            </>)}</div>
      </>} />
    </section>}
    {editor && <StaffDialog editor={editor} client={client} schoolId={schoolId} userId={userId} onClose={() => setEditor(undefined)}
      onRefresh={refresh} onSaved={message => { setNotice(message); setEditor(undefined); refresh(); }} />}
  </>;
}

function Rows<T extends { id: string }>({ client, rpc, schoolId, filter, empty, render }: {
  client: Client; rpc: string; schoolId: string | null; filter?: Record<string, string>; empty: string; render(row: T): ReactNode;
}) {
  const [criteria] = useState(filter);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState<T[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await client.rpc(rpc, { p_school_id: schoolId, p_offset: offset, ...criteria }).abortSignal(controller.signal);
        if (result.error || (result.data !== null && !Array.isArray(result.data))) throw result.error;
        if (!controller.signal.aborted) setRows(result.data ?? []);
      } catch {
        if (!controller.signal.aborted) setError("Records could not be loaded. Check your school access and retry.");
      }
    })();
    return () => controller.abort();
  }, [attempt, client, criteria, offset, rpc, schoolId]);

  function load(next: number) { setError(""); setRows(undefined); setOffset(next); setAttempt(previous => previous + 1); }

  return error ? <div className="space-y-2"><p role="alert">{error}</p><button type="button" className="btn btn-secondary" onClick={() => load(offset)}>Retry</button></div>
    : !rows ? <LoadingState variant="list">Loading records…</LoadingState> : <>
      {rows.length ? <ul className="divide-y divide-[var(--border)]">{rows.slice(0, pageSize).map(row => <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3">{render(row)}</li>)}</ul>
        : <p className="empty-state">{empty}</p>}
      {(offset > 0 || rows.length > pageSize) && <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => load(Math.max(0, offset - pageSize))} disabled={!offset}>Previous</button>
        <button type="button" className="btn btn-secondary" onClick={() => load(offset + pageSize)} disabled={rows.length <= pageSize}>Next</button>
      </div>}
    </>;
}

function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1 text-sm font-semibold"><span>{title}</span>{children}</label>;
}

function StaffDialog({ editor, client, schoolId, userId, onSaved, onClose, onRefresh }: Scope & {
  editor: Editor; onSaved(message: string): void; onClose(): void; onRefresh(): void;
}) {
  const busy = useRef(false);
  const active = useRef(true);
  const requestId = useRef<string>(null);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Request>();
  const [error, setError] = useState("");
  const title = editor.kind === "employee" ? editor.employee ? "Edit employee" : "Add employee"
    : editor.kind === "payroll" ? editor.payroll ? "Edit payroll draft" : "New payroll draft"
      : editor.kind === "payroll-status" ? editor.status === "paid" ? "Record payment" : "Mark payroll processed"
        : editor.kind === "leave" ? "Request leave" : editor.status === "approved" ? "Approve request" : editor.status === "rejected" ? "Reject request" : "Cancel request";

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function dismiss() {
    if (busy.current) return;
    if (pending || error) onRefresh();
    onClose();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const body = new FormData(event.currentTarget);
    requestId.current ??= crypto.randomUUID();
    const request = pending ?? buildRequest(editor, schoolId, requestId.current, body);
    busy.current = true; setSaving(true); setError("");
    try {
      const { data, error: authError } = await client.auth.getUser();
      if (!active.current) return;
      if (authError || data.user?.id !== userId) { setError("Your sign-in changed. Reopen this page."); return; }
      setPending(request);
      const { error: responseError } = await client.rpc(request.name, request.args);
      if (!active.current) return;
      if (responseError) {
        if (responseError.code === "42501" || responseError.code === "PT409" || responseError.code === "22023") {
          setPending(undefined);
          setError(responseError.code === "42501" ? "Verify your school access and sign in again." : responseError.message);
          return;
        }
        throw responseError;
      }
      onSaved(editor.kind === "leave" ? "Leave request submitted." : editor.kind === "decision" ? `Request ${editor.status}.`
        : editor.kind === "payroll-status" ? `Payroll marked ${editor.status}.` : editor.kind === "employee" ? "Employee saved." : "Payroll draft saved.");
    } catch {
      if (active.current) setError("Save could not be confirmed. Retry the same action or close and reload the records.");
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  }

  return <WorkspaceDialog open title={title} locked={saving} onClose={dismiss}>
    <form className="space-y-4" onSubmit={save}>
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2 [&>p]:col-span-full" disabled={saving || Boolean(pending)}><EditorFields editor={editor} /></fieldset>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button type="submit" className={editor.kind === "decision" && editor.status !== "approved" ? "btn btn-danger-solid" : "btn btn-primary"} disabled={saving}>{saving ? "Saving…" : pending ? "Retry save" : editor.kind === "leave" ? "Submit request" : "Confirm and save"}</button>
    </form>
  </WorkspaceDialog>;
}

function EditorFields({ editor }: { editor: Editor }) {
  switch (editor.kind) {
    case "employee": return <>
      <Field title="Full name"><input name="name" className="field" maxLength={120} required defaultValue={editor.employee?.full_name} /></Field>
      <Field title="Employee code"><input name="code" className="field" maxLength={40} required defaultValue={editor.employee?.employee_id} /></Field>
      <Field title="Department"><input name="department" className="field" maxLength={100} defaultValue={editor.employee?.department ?? ""} /></Field>
      <Field title="Designation"><input name="designation" className="field" maxLength={100} defaultValue={editor.employee?.designation ?? ""} /></Field>
      <Field title="Monthly salary (₹)"><Amount name="salary" value={editor.employee?.salary} /></Field>
      <Field title="Status"><select name="status" className="field" defaultValue={editor.employee?.status ?? "active"}>
        <option value="active">Active</option><option value="on_leave">On leave</option><option value="inactive">Inactive</option></select></Field>
    </>;
    case "payroll": return <>
      <p className="text-sm muted">{editor.employee?.full_name ?? editor.payroll?.full_name} · {editor.month}</p>
      <Field title="Gross amount (₹)"><Amount name="gross" value={editor.payroll?.gross_salary ?? editor.employee?.salary} /></Field>
      <Field title="Deductions (₹)"><Amount name="deductions" value={editor.payroll?.deductions} /></Field>
    </>;
    case "payroll-status": return <p className="text-sm">{editor.payroll.full_name} · {money.format(editor.payroll.net_salary)}. {editor.status === "paid" ? "Confirm that this amount was already paid." : "Confirm the amounts are final for this payroll record."}</p>;
    case "leave": return <>
      <Field title="Leave type"><select name="type" className="field" required><option value="">Choose leave type</option><option value="casual">Casual</option><option value="sick">Sick</option><option value="other">Other</option></select></Field>
      <Field title="First day"><input name="from" className="field" type="date" required /></Field>
      <Field title="Last day"><input name="to" className="field" type="date" required /></Field>
      <Field title="Reason"><textarea name="reason" className="field" maxLength={1000} rows={3} required /></Field>
    </>;
    case "decision": return <>
      <p className="text-sm">{editor.leave.full_name} · {date.format(new Date(editor.leave.from_date))} to {date.format(new Date(editor.leave.to_date))}</p>
      {editor.status !== "cancelled" && <Field title={editor.status === "rejected" ? "Reason for rejection" : "Approval note (optional)"}><textarea name="note" className="field" maxLength={1000} rows={3} required={editor.status === "rejected"} /></Field>}
    </>;
  }
}

function Amount({ name, value = 0 }: { name: string; value?: number }) {
  return <input name={name} className="field" type="number" inputMode="decimal" min="0" max="9999999999.99" step="0.01" required defaultValue={value} />;
}

function buildRequest(editor: Editor, schoolId: string | null, requestId: string, body: FormData): Request {
  const field = (name: string) => String(body.get(name) ?? "").trim();
  const scope = { p_school_id: schoolId };
  switch (editor.kind) {
    case "employee": return { name: "save_school_hr_employee", args: { ...scope, p_id: editor.employee?.id ?? requestId, p_employee_id: field("code"), p_full_name: field("name"), p_department: field("department") || null, p_designation: field("designation") || null, p_salary: field("salary"), p_status: field("status"), p_expected_updated_at: editor.employee?.updated_at ?? null } };
    case "payroll": return { name: "save_school_hr_payroll", args: { ...scope, p_id: editor.payroll?.id ?? requestId, p_employee_id: editor.employee?.id ?? editor.payroll?.employee_id, p_month: editor.month + "-01", p_gross: field("gross"), p_deductions: field("deductions"), p_expected_updated_at: editor.payroll?.updated_at ?? null } };
    case "payroll-status": return { name: "transition_school_hr_payroll", args: { ...scope, p_id: editor.payroll.id, p_status: editor.status, p_expected_updated_at: editor.payroll.updated_at } };
    case "leave": return { name: "submit_school_staff_leave", args: { p_id: requestId, p_type: field("type"), p_from: field("from"), p_to: field("to"), p_reason: field("reason") } };
    case "decision": return { name: "decide_school_staff_leave", args: { ...scope, p_id: editor.leave.id, p_status: editor.status, p_note: field("note") || null } };
  }
}
