"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, BusFront, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { loadSchoolManagementAccess, readPages } from "@/lib/attendance/repository";
import { loadFamilyStudents, rememberFamilyChild, restoreFamilyChild, type FamilyStudent } from "@/lib/attendance/family";
import { schoolDate, studentName } from "@/lib/attendance/types";
import type { FamilyLibraryPage, FamilyTransport, LibraryBook, LibraryIssue, LibraryPage, TransportAssignment, TransportPage, TransportRoute, TransportVehicle } from "@/lib/school-operations";
import { LoadingState } from "@/components/ui/skeleton";

type Client = ReturnType<typeof createClient>;
type Kind = "library" | "transport";
type Role = "admin" | "principal" | "student" | "parent";
type Props = { kind: Kind; role: Role; userId: string; initialChildId?: string };
type School = { id: string; name: string };
type Request = { name: string; args: Record<string, unknown> };
type Editor = { kind: "book"; book?: LibraryBook } | { kind: "issue"; book: LibraryBook }
  | { kind: "vehicle"; vehicle?: TransportVehicle } | { kind: "route"; route?: TransportRoute }
  | { kind: "assignment"; route: TransportRoute };
const writes = ["save_school_library_book", "issue_school_library_book", "return_school_library_book", "save_school_transport_vehicle", "save_school_transport_route", "assign_school_transport", "end_school_transport_assignment"];
const pageSize = 25;
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const title = { library: "Library", transport: "Transport" };
const errorText = (error: unknown) => error instanceof Error ? error.message : "Records could not be loaded. Refresh to try again.";
function date(value: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : "Not recorded";
}

export function SchoolOperationsWorkspace({ kind, role, userId, initialChildId }: Props) {
  const [client] = useState(createClient), [attempt, setAttempt] = useState(0);
  const [context, setContext] = useState<{ attempt: number; schools?: School[]; students?: FamilyStudent[]; error?: string }>();
  const [school, setSchool] = useState(""), [child, setChild] = useState(initialChildId ?? "");
  const [changed, setChanged] = useState(false), [locked, setLocked] = useState(false);
  const family = role === "student" || role === "parent";
  const current = context?.attempt === attempt ? context : undefined;
  const selectedChild = current?.students?.find(row => row.id === child) ?? current?.students?.[0];
  const selectedSchool = current?.schools?.find(row => row.id === school) ?? (current?.schools?.length === 1 ? current.schools[0] : undefined);

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION" && session?.user.id !== userId) { active = false; setChanged(true); setContext(undefined); }
    });
    void (async () => {
      try {
        const { data: { user }, error } = await client.auth.getUser();
        if (error || user?.id !== userId) throw new Error("Your sign-in changed. Reopen this page.");
        if (family) {
          const students = await loadFamilyStudents(client, role, userId);
          if (!active) return;
          setChild(previous => students.some(row => row.id === previous) ? previous : restoreFamilyChild(userId, students));
          setContext({ attempt, students });
        } else {
          const access = await loadSchoolManagementAccess(client, title[kind], ["school_admin", "principal"], { allowGlobalAdmin: false });
          if (!active) return;
          if (access.userId !== userId) throw new Error("Your sign-in changed. Reopen this page.");
          setContext({ attempt, schools: access.schools });
        }
      } catch (error) { if (active) setContext({ attempt, error: errorText(error) }); }
    })();
    return () => { active = false; subscription.unsubscribe(); };
  }, [attempt, client, family, kind, role, userId]);

  const Icon = kind === "library" ? BookOpen : BusFront;
  return <div className="min-w-0 space-y-5 break-words">
    <header className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><Icon size={26} className="mt-1 shrink-0 text-[var(--primary)]" aria-hidden="true" /><div><h1 className="text-2xl font-bold sm:text-3xl">{title[kind]}</h1><p className="mt-2 text-sm muted">{family ? kind === "library" ? "Your school library loans and return history." : "Your current school transport assignment." : kind === "library" ? "Manage the school catalogue, book issues and returns." : "Manage vehicles, routes and pupil assignments."}</p></div></div>
      {!changed && <button type="button" className="btn btn-secondary" disabled={locked || !current} onClick={() => setAttempt(value => value + 1)}><RefreshCw size={16} aria-hidden="true" />Refresh {title[kind].toLowerCase()}</button>}</header>
    {changed ? <p role="alert" className="card p-5">Your sign-in changed. Reopen this page to verify access.</p>
      : current?.error ? <p role="alert" className="card p-5 text-danger">{current.error}</p>
        : !current ? <LoadingState variant="form">Checking school access…</LoadingState>
          : family ? <>
            {current.students && current.students.length > 1 && <Field label="Child"><select className="field" value={selectedChild?.id ?? ""} onChange={event => { setChild(event.target.value); rememberFamilyChild(userId, event.target.value); }}>{current.students.map(row => <option key={row.id} value={row.id}>{studentName(row)} · {row.admission_no}</option>)}</select></Field>}
            {selectedChild ? <FamilyRecords key={`${kind}:${selectedChild.id}:${attempt}`} client={client} kind={kind} role={role} userId={userId} student={selectedChild} /> : <p className="card p-5 text-sm muted">No linked pupil is available for this account.</p>}
          </> : <>
            <Field label="School"><select className="field" value={selectedSchool?.id ?? ""} disabled={locked || current.schools?.length === 1} onChange={event => setSchool(event.target.value)}><option value="">Choose a school</option>{current.schools?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
            {selectedSchool ? <OfficeRecords key={`${kind}:${selectedSchool.id}:${attempt}`} client={client} kind={kind} userId={userId} schoolId={selectedSchool.id} onLockChange={setLocked} /> : <p className="muted">Choose an authorized school to continue.</p>}
          </>}
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-2 text-sm font-semibold"><span>{label}</span>{children}</label>;
}

function useOperation(client: Client, schoolId: string, userId: string, onSaved: () => void) {
  const storageKey = `sms:operations:${userId}:${schoolId}`;
  const [pending, setPending] = useState<Request | null>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      return saved && writes.includes(saved.name) && saved.args?.p_school_id === schoolId ? saved : null;
    } catch { return null; }
  });
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const active = useRef(true), sending = useRef(false);
  useEffect(() => {
    active.current = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION" && session?.user.id !== userId) active.current = false;
    });
    return () => { active.current = false; subscription.unsubscribe(); };
  }, [client, userId]);
  async function send(request: Request) {
    if (!active.current || sending.current) return;
    sending.current = true; setBusy(true); setMessage(""); setConfirmed(false);
    try {
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (!active.current) return;
      if (authError || user?.id !== userId) throw new Error("Your sign-in changed. Reopen this page.");
      sessionStorage.setItem(storageKey, JSON.stringify(request));
      setPending(request);
      const { data, error } = await client.rpc(request.name, request.args);
      if (!active.current) return;
      if (error) {
        if (["PT409", "22023", "23505", "42501"].includes(error.code)) {
          sessionStorage.removeItem(storageKey); setPending(null);
          setMessage(error.code === "42501" ? "Access was denied. Reopen this page and verify your authenticator."
            : error.code === "PT409" ? "The records changed or this operation is no longer allowed. Refresh and review before trying again."
              : error.code === "23505" ? "This record already exists. Refresh and review it."
                : "Check the entered details and try again.");
          return;
        }
        throw error;
      }
      if (!data || typeof data !== "object" || typeof data.id !== "string") throw new Error("Unconfirmed response");
      sessionStorage.removeItem(storageKey); setPending(null); setMessage("Change saved."); onSaved();
    } catch {
      if (active.current) setMessage("The change was not confirmed. Retry the same change, or review the current records before clearing it.");
    } finally { sending.current = false; if (active.current) setBusy(false); }
  }
  return {
    busy,
    hasPending: Boolean(pending),
    locked: busy || Boolean(pending),
    save: (request: Request) => { if (!pending) void send(request); },
    feedback: <div className="space-y-3" aria-live="polite">{message && <p role={message === "Change saved." ? "status" : "alert"} className="text-sm">{message}</p>}{pending && <div className="card space-y-3 p-4"><p className="text-sm">An unconfirmed change is retained for this school. Review its records or retry before making another change.</p><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void send(pending)}>Retry same change</button><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />I checked the current records.</label><button type="button" className="btn btn-secondary" disabled={busy || !confirmed} onClick={() => { sessionStorage.removeItem(storageKey); setPending(null); setMessage(""); setConfirmed(false); }}>Clear reviewed retry</button></div>}</div>,
  };
}

function OfficeRecords({ client, kind, userId, schoolId, onLockChange }: { client: Client; kind: Kind; userId: string; schoolId: string; onLockChange: (locked: boolean) => void }) {
  const [offset, setOffset] = useState(0), [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{ offset: number; revision: number; data?: LibraryPage | TransportPage; error?: string }>();
  const [students, setStudents] = useState<FamilyStudent[]>(), [studentError, setStudentError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const result = page?.offset === offset && page.revision === revision ? page : undefined;
  const operation = useOperation(client, schoolId, userId, () => { setEditor(null); setRevision(value => value + 1); });
  useEffect(() => { onLockChange(operation.locked || Boolean(editor)); return () => onLockChange(false); }, [editor, onLockChange, operation.locked]);
  useEffect(() => {
    let active = true;
    void readPages<FamilyStudent>((from, to) => client.from("students").select("id,school_id,admission_no,first_name,middle_name,last_name,status", { count: "exact" }).eq("school_id", schoolId).eq("status", "active").order("admission_no").order("id").range(from, to), "School students")
      .then(rows => { if (active) setStudents(rows); }, () => { if (active) setStudentError("Student selection could not be loaded. Refresh this workspace to retry."); });
    return () => { active = false; };
  }, [client, schoolId]);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await client.rpc(kind === "library" ? "get_school_library" : "get_school_transport", { p_school_id: schoolId, p_offset: offset, p_limit: pageSize }).abortSignal(controller.signal);
        if (error || !data || (kind === "library" ? !Array.isArray(data.books) || !Array.isArray(data.issues) : !Array.isArray(data.routes) || !Array.isArray(data.vehicles) || !Array.isArray(data.assignments))) throw new Error("Records could not be loaded. Refresh or verify your school access.");
        if (!controller.signal.aborted) setPage({ offset, revision, data });
      } catch (error) { if (!controller.signal.aborted) setPage({ offset, revision, error: errorText(error) }); }
    })();
    return () => controller.abort();
  }, [client, kind, offset, revision, schoolId]);
  const data = result?.data;
  const hasMore = data && ("books" in data ? data.books_has_more || data.issues_has_more : data.routes_has_more || data.vehicles_has_more || data.assignments_has_more);
  function save(name: string, args: Record<string, unknown>) { operation.save({ name, args: { p_school_id: schoolId, ...args } }); }
  return <div className="min-w-0 space-y-5 break-words">
    {operation.feedback}
    <div className="flex flex-wrap gap-2">{kind === "library" ? <button type="button" className="btn btn-primary" disabled={operation.locked || Boolean(editor) || !data} onClick={() => setEditor({ kind: "book" })}>Add book</button> : <><button type="button" className="btn btn-primary" disabled={operation.locked || Boolean(editor) || !data} onClick={() => setEditor({ kind: "vehicle" })}>Add vehicle</button><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor) || !data} onClick={() => setEditor({ kind: "route" })}>Add route</button></>}<button type="button" className="btn btn-secondary" disabled={operation.busy || (Boolean(editor) && !operation.hasPending)} onClick={() => setRevision(value => value + 1)}>Refresh records</button></div>
    {studentError && <p role="alert" className="text-sm text-danger">{studentError}</p>}
    {editor && data && <OperationEditor key={`${editor.kind}:${"book" in editor ? editor.book?.id : "vehicle" in editor ? editor.vehicle?.id : "route" in editor ? editor.route?.id : "new"}`} editor={editor} data={data} students={students ?? []} locked={operation.locked} onSave={save} onClose={() => setEditor(null)} />}
    {result?.error ? <div className="card space-y-3 p-5"><p role="alert">{result.error}</p><button type="button" className="btn btn-secondary" disabled={operation.locked} onClick={() => setRevision(value => value + 1)}>Retry records</button></div> : !data ? <LoadingState variant="table">Loading {title[kind].toLowerCase()} records…</LoadingState>
      : "books" in data ? <><section className="card space-y-4 p-4 sm:p-5" aria-label="Book catalogue"><h2 className="text-lg font-semibold">Book catalogue</h2>{data.books.length ? <div className="grid gap-3 lg:grid-cols-2">{data.books.map(book => <article key={book.id} className="min-w-0 space-y-3 break-words rounded-xl border border-[var(--border)] p-4"><h3 className="break-words font-semibold">{book.title}</h3><p className="text-sm muted">{book.author ?? "Author not recorded"}{book.isbn ? ` · ISBN ${book.isbn}` : ""}</p><p className="text-sm">{book.available_copies} available / {book.total_copies} copies{book.category ? ` · ${book.category}` : ""}</p><div className="flex flex-wrap gap-2"><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor)} aria-label={`Edit ${book.title}`} onClick={() => setEditor({ kind: "book", book })}>Edit book</button><button type="button" className="btn btn-primary" disabled={operation.locked || Boolean(editor) || book.available_copies < 1 || !students?.length} aria-label={`Issue ${book.title}`} onClick={() => setEditor({ kind: "issue", book })}>Issue book</button></div></article>)}</div> : <p className="text-sm muted">No books on this page.</p>}</section>
        <section className="card space-y-4 p-4 sm:p-5" aria-label="Library issue register"><h2 className="text-lg font-semibold">Issue and return register</h2>{data.issues.length ? data.issues.map(issue => <Loan key={issue.id} issue={issue}><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor)} aria-label={`Return ${issue.title}`} onClick={() => save("return_school_library_book", { p_issue_id: issue.id })}>Return book</button></Loan>) : <p className="text-sm muted">No issues on this page.</p>}</section></>
        : <><section className="card space-y-4 p-4 sm:p-5" aria-label="Transport vehicles"><h2 className="text-lg font-semibold">Vehicles</h2>{data.vehicles.length ? <div className="grid gap-3 lg:grid-cols-2">{data.vehicles.map(vehicle => <article key={vehicle.id} className="min-w-0 space-y-3 break-words rounded-xl border border-[var(--border)] p-4"><h3 className="break-words font-semibold">{vehicle.vehicle_number}</h3><p className="text-sm muted">{vehicle.vehicle_type ?? "Vehicle"} · {vehicle.capacity ?? "Unrecorded"} seats · {vehicle.status}</p><p className="text-sm muted">Driver: {vehicle.driver_name ?? "Not recorded"}</p><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor)} onClick={() => setEditor({ kind: "vehicle", vehicle })}>Edit {vehicle.vehicle_number}</button></article>)}</div> : <p className="text-sm muted">No vehicles on this page.</p>}</section>
          <section className="card space-y-4 p-4 sm:p-5" aria-label="Transport routes"><h2 className="text-lg font-semibold">Routes</h2>{data.routes.length ? data.routes.map(route => <article key={route.id} className="min-w-0 space-y-3 break-words rounded-xl border border-[var(--border)] p-4"><h3 className="break-words font-semibold">{route.name}</h3><p className="text-sm muted">Vehicle: {route.vehicle_number ?? "Not assigned"}</p><p className="break-words text-sm">{route.stops.length ? route.stops.join(" → ") : "No stops recorded"}</p><div className="flex flex-wrap gap-2"><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor)} aria-label={`Edit ${route.name}`} onClick={() => setEditor({ kind: "route", route })}>Edit route</button><button type="button" className="btn btn-primary" disabled={operation.locked || Boolean(editor) || !route.vehicle_id || !students?.length} aria-label={`Assign pupil to ${route.name}`} onClick={() => setEditor({ kind: "assignment", route })}>Assign pupil</button></div></article>) : <p className="text-sm muted">No routes on this page.</p>}</section>
          <section className="card space-y-4 p-4 sm:p-5" aria-label="Transport assignments"><h2 className="text-lg font-semibold">Pupil assignments</h2>{data.assignments.length ? data.assignments.map(assignment => <Assignment key={`${assignment.source}:${assignment.id}`} assignment={assignment}><button type="button" className="btn btn-secondary" disabled={operation.locked || Boolean(editor)} aria-label={`End assignment for ${assignment.student_name}`} onClick={() => save("end_school_transport_assignment", { p_assignment_id: assignment.id, p_source: assignment.source })}>End assignment</button></Assignment>) : <p className="text-sm muted">No assignments on this page.</p>}</section></>}
    {(offset > 0 || hasMore) && <nav className="flex flex-wrap items-center justify-between gap-3" aria-label={`${title[kind]} pages`}><p className="text-sm muted">Page {offset / pageSize + 1}</p><div className="flex gap-2"><button type="button" className="btn btn-secondary" disabled={offset === 0 || operation.locked || Boolean(editor) || !data} onClick={() => setOffset(value => value - pageSize)}>Previous</button><button type="button" className="btn btn-secondary" disabled={!hasMore || operation.locked || Boolean(editor) || !data} onClick={() => setOffset(value => value + pageSize)}>Next</button></div></nav>}
  </div>;
}

function Loan({ issue, children }: { issue: LibraryIssue; children?: ReactNode }) {
  return <article className="min-w-0 space-y-2 rounded-xl border border-[var(--border)] p-4"><h3 className="break-words font-semibold">{issue.title}</h3>{issue.student_name && <p className="text-sm">{issue.student_name}</p>}<p className="text-sm muted">Issued {date(issue.issued_at)} · Due {date(issue.due_date)} · {issue.status}</p>{issue.returned_at && <p className="text-sm muted">Returned {date(issue.returned_at)}</p>}{Number(issue.fine) > 0 && <p className="text-sm">Recorded fine: {money.format(Number(issue.fine))}</p>}{!issue.returned_at && children}</article>;
}

function Assignment({ assignment, children }: { assignment: TransportAssignment; children?: ReactNode }) {
  return <article className="min-w-0 space-y-2 rounded-xl border border-[var(--border)] p-4"><h3 className="break-words font-semibold">{assignment.student_name}</h3><p className="break-words text-sm">{assignment.route_name ?? "Route not recorded"} · {assignment.vehicle_number ?? "Vehicle not recorded"}</p><p className="break-words text-sm muted">Pickup: {assignment.pickup_stop ?? "Not recorded"} · Drop: {assignment.drop_stop ?? "Not recorded"}</p><p className="text-sm muted">From {date(assignment.start_date)}{assignment.end_date ? ` · Ended ${date(assignment.end_date)}` : ""} · {assignment.status}</p>{assignment.status !== "ended" && children}</article>;
}

function OperationEditor({ editor, data, students, locked, onSave, onClose }: { editor: Editor; data: LibraryPage | TransportPage; students: FamilyStudent[]; locked: boolean; onSave: (name: string, args: Record<string, unknown>) => void; onClose: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  const [studentFilter, setStudentFilter] = useState("");
  const filteredStudents = students.filter(row => `${studentName(row)} ${row.admission_no}`.toLowerCase().includes(studentFilter.trim().toLowerCase()));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const optional = (name: string) => text(name) || null;
    if (editor.kind === "book") onSave("save_school_library_book", { p_book_id: editor.book?.id ?? id, p_title: text("title"), p_author: optional("author"), p_isbn: optional("isbn"), p_category: optional("category"), p_total_copies: Number(text("copies")), p_expected_revision: editor.book?.revision ?? null });
    else if (editor.kind === "issue") onSave("issue_school_library_book", { p_issue_id: id, p_book_id: editor.book.id, p_student_id: text("student"), p_due_date: optional("due") });
    else if (editor.kind === "vehicle") onSave("save_school_transport_vehicle", { p_vehicle_id: editor.vehicle?.id ?? id, p_vehicle_number: text("number"), p_vehicle_type: optional("type"), p_capacity: Number(text("capacity")), p_driver_name: optional("driver"), p_status: text("status"), p_expected_revision: editor.vehicle?.revision ?? null });
    else if (editor.kind === "route") onSave("save_school_transport_route", { p_route_id: editor.route?.id ?? id, p_name: text("name"), p_vehicle_id: optional("vehicle"), p_stops: text("stops").split(/\r?\n/).map(stop => stop.trim()).filter(Boolean), p_expected_revision: editor.route?.revision ?? null });
    else onSave("assign_school_transport", { p_assignment_id: id, p_student_id: text("student"), p_route_id: editor.route.id, p_pickup_stop: optional("pickup"), p_drop_stop: optional("drop") });
  }
  const heading = editor.kind === "book" ? editor.book ? "Edit book" : "Add book" : editor.kind === "issue" ? `Issue ${editor.book.title}` : editor.kind === "vehicle" ? editor.vehicle ? "Edit vehicle" : "Add vehicle" : editor.kind === "route" ? editor.route ? "Edit route" : "Add route" : `Assign pupil to ${editor.route.name}`;
  return <section className="card space-y-4 p-4 sm:p-5" aria-label={heading}><h2 className="text-lg font-semibold">{heading}</h2><form onSubmit={submit}><fieldset disabled={locked} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2">
    {editor.kind === "book" && <><Field label="Book title"><input className="field" name="title" required maxLength={180} defaultValue={editor.book?.title} /></Field><Field label="Author"><input className="field" name="author" maxLength={120} defaultValue={editor.book?.author ?? ""} /></Field><Field label="ISBN"><input className="field" name="isbn" maxLength={32} defaultValue={editor.book?.isbn ?? ""} /></Field><Field label="Category"><input className="field" name="category" maxLength={100} defaultValue={editor.book?.category ?? ""} /></Field><Field label="Total copies"><input className="field" name="copies" type="number" min={0} max={100000} step={1} required defaultValue={editor.book?.total_copies ?? 1} /></Field></>}
    {(editor.kind === "issue" || editor.kind === "assignment") && <><Field label="Find pupil"><input type="search" className="field" value={studentFilter} onChange={event => setStudentFilter(event.target.value)} placeholder="Name or admission number" /></Field><Field label="Pupil"><select className="field" name="student" required defaultValue=""><option value="">Choose pupil</option>{filteredStudents.map(student => <option key={student.id} value={student.id}>{student.admission_no} · {studentName(student)}</option>)}</select></Field></>}
    {editor.kind === "issue" && <Field label="Due date"><input className="field" name="due" type="date" min={schoolDate()} required /></Field>}
    {editor.kind === "vehicle" && <><Field label="Vehicle number"><input className="field" name="number" required maxLength={32} defaultValue={editor.vehicle?.vehicle_number} /></Field><Field label="Vehicle type"><input className="field" name="type" maxLength={60} defaultValue={editor.vehicle?.vehicle_type ?? ""} /></Field><Field label="Seat capacity"><input className="field" name="capacity" required type="number" min={1} max={200} step={1} defaultValue={editor.vehicle?.capacity ?? ""} /></Field><Field label="Driver name"><input className="field" name="driver" maxLength={120} defaultValue={editor.vehicle?.driver_name ?? ""} /></Field><Field label="Vehicle status"><select className="field" name="status" defaultValue={editor.vehicle?.status ?? "active"}><option value="active">Active</option><option value="maintenance">Maintenance</option><option value="inactive">Inactive</option></select></Field></>}
    {editor.kind === "route" && "vehicles" in data && <><Field label="Route name"><input className="field" name="name" required maxLength={120} defaultValue={editor.route?.name} /></Field><Field label="Route vehicle"><select className="field" name="vehicle" defaultValue={editor.route?.vehicle_id ?? ""}><option value="">Choose vehicle</option>{editor.route?.vehicle_id && !data.vehicles.some(vehicle => vehicle.id === editor.route?.vehicle_id) && <option value={editor.route.vehicle_id}>{editor.route.vehicle_number ?? "Current vehicle"}</option>}{data.vehicles.map(vehicle => <option key={vehicle.id} value={vehicle.id}>{vehicle.vehicle_number} · {vehicle.status} · {vehicle.capacity ?? "Unknown"} seats</option>)}</select></Field><Field label="Stops (one per line)"><textarea className="field" name="stops" rows={5} maxLength={10000} defaultValue={editor.route?.stops.join("\n")} /></Field></>}
    {editor.kind === "assignment" && <><Field label="Pickup stop">{editor.route.stops.length ? <select className="field" name="pickup" required defaultValue=""><option value="">Choose pickup stop</option>{editor.route.stops.map(stop => <option key={stop} value={stop}>{stop}</option>)}</select> : <input className="field" name="pickup" required maxLength={120} />}</Field><Field label="Drop stop">{editor.route.stops.length ? <select className="field" name="drop" required defaultValue=""><option value="">Choose drop stop</option>{editor.route.stops.map(stop => <option key={stop} value={stop}>{stop}</option>)}</select> : <input className="field" name="drop" required maxLength={120} />}</Field><p className="text-sm muted sm:col-span-2">Assignments begin today (IST). Available vehicle capacity is checked when saving.</p></>}
    </div><div className="flex flex-wrap gap-2"><button type="submit" className="btn btn-primary">{editor.kind === "issue" ? "Confirm book issue" : editor.kind === "assignment" ? "Confirm assignment" : "Save record"}</button><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button></div></fieldset></form></section>;
}

function FamilyRecords({ client, kind, role, userId, student }: { client: Client; kind: Kind; role: "student" | "parent"; userId: string; student: FamilyStudent }) {
  const [offset, setOffset] = useState(0);
  const [response, setResponse] = useState<{ offset: number; data?: FamilyLibraryPage | FamilyTransport; error?: string }>();
  const current = response?.offset === offset ? response : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await client.rpc(kind === "library" ? "get_family_library" : "get_family_transport", { p_role: role, p_student_id: student.id, ...(kind === "library" ? { p_limit: pageSize, p_offset: offset } : {}) }).abortSignal(controller.signal);
        if (error || !data || data.user_id !== userId || data.school_id !== student.school_id || data.student_id !== student.id || (kind === "library" ? !Array.isArray(data.loans) : !Array.isArray(data.assignments))) throw new Error("These records could not be verified for this pupil. Refresh to check current access.");
        if (!controller.signal.aborted) setResponse({ offset, data });
      } catch (error) { if (!controller.signal.aborted) setResponse({ offset, error: errorText(error) }); }
    })();
    return () => controller.abort();
  }, [client, kind, offset, role, student, userId]);
  const data = current?.data;
  return <section className="card space-y-4 p-4 sm:p-5" aria-label={`${studentName(student)} ${kind} records`}><header><h2 className="text-lg font-semibold">{studentName(student)}</h2><p className="mt-1 text-sm muted">{student.admission_no}</p></header>
    {current?.error ? <p role="alert" className="text-sm text-danger">{current.error}</p> : !data ? <LoadingState variant="list">Loading pupil records…</LoadingState> : "loans" in data ? <>{data.loans.length ? data.loans.map(issue => <Loan key={issue.id} issue={issue} />) : <p className="text-sm muted">No library loans on this page.</p>}{(offset > 0 || data.has_more) && <nav className="flex flex-wrap gap-2" aria-label="Pupil loan pages"><button type="button" className="btn btn-secondary" disabled={offset === 0} onClick={() => setOffset(value => value - pageSize)}>Previous loans</button><button type="button" className="btn btn-secondary" disabled={!data.has_more} onClick={() => setOffset(value => value + pageSize)}>Next loans</button></nav>}</> : data.assignments.length ? data.assignments.map(assignment => <Assignment key={assignment.id} assignment={{ ...assignment, source: "assignment", student_id: student.id, student_name: studentName(student), end_date: null, status: "active" }} />) : <p className="text-sm muted">No active transport assignment.</p>}
  </section>;
}
