"use client";

import { CalendarDays, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LoadingState } from "@/components/ui/skeleton";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { schoolDate } from "@/lib/attendance/types";
import { createClient } from "@/lib/supabase/client";

const eventTypes = {
  school_event: "School event", ptm: "Parent–teacher meeting", exam: "Exam",
  annual_function: "Annual function", sports_day: "Sports day", holiday: "Holiday", other: "Other",
};
const statuses = { draft: "Draft", scheduled: "Scheduled", cancelled: "Cancelled", completed: "Completed" };
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const dateOnly = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const istOffset = 330 * 60_000;

export type SchoolEvent = {
  id: string; school_id: string; title: string; description: string | null;
  event_type: keyof typeof eventTypes; status: keyof typeof statuses; start_at: string;
  end_at: string | null; all_day: boolean; location: string | null; revision: number;
  published_to_families: boolean; audience: string; class_id: string | null; section_id: string | null;
};
type EventsPage = { events: SchoolEvent[]; has_more: boolean };
type Cursor = Pick<SchoolEvent, "id" | "start_at">;
type Client = ReturnType<typeof createClient>;
type Editor = { kind: "create"; id: string } | { kind: "edit" | "cancel" | "share"; event: SchoolEvent };
type Draft = {
  title: string; description: string; eventType: keyof typeof eventTypes;
  start: string; end: string; allDay: boolean; location: string;
};

function inputTime(timestamp: string, allDay: boolean, end = false) {
  const instant = Date.parse(timestamp) + istOffset - (allDay && end ? 1 : 0);
  return new Date(instant).toISOString().slice(0, allDay ? 10 : 19);
}

function timestamp(input: string, allDay: boolean, end = false) {
  const date = new Date(`${input}${allDay ? "T00:00" : ""}+05:30`);
  if (allDay && end) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

export function displayTime(event: SchoolEvent) {
  if (!hasDisplayableDates(event)) return "Date unavailable";
  const format = event.all_day ? dateOnly : dateTime;
  const start = format.format(new Date(event.start_at));
  if (!event.end_at) return event.all_day ? `${start} · All day` : start;
  const end = format.format(new Date(Date.parse(event.end_at) - (event.all_day ? 1 : 0)));
  return event.all_day ? `${start === end ? start : `${start} – ${end}`} · All day` : `${start} – ${end}`;
}

function hasDisplayableDates(event: SchoolEvent) {
  return Number.isFinite(Date.parse(event.start_at)) && (!event.end_at || Number.isFinite(Date.parse(event.end_at)));
}

export function SchoolEventsWorkspace({ userId }: { userId: string }) {
  const [client] = useState(createClient);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof loadSchoolManagementAccess>>>();
  const [schoolId, setSchoolId] = useState("");
  const [accessError, setAccessError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void loadSchoolManagementAccess(client, "school events", ["school_admin", "principal"], { allowGlobalAdmin: false }).then((result) => {
      if (!active) return;
      if (result.userId !== userId) { setAccessError("Your sign-in changed. Reopen Events & Calendar."); return; }
      setAccess(result);
    }, () => { if (active) setAccessError("School access could not be loaded. Retry or sign in again."); });
    return () => { active = false; };
  }, [client, retry, userId]);

  const selected = access?.schools.find((school) => school.id === schoolId) ?? (access?.schools.length === 1 ? access.schools[0] : undefined);
  return <div className="space-y-5">
    <header className="flex items-start gap-3">
      <CalendarDays size={26} className="mt-1 shrink-0 text-[var(--primary)]" aria-hidden="true" />
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Events &amp; Calendar</h1>
        <p className="mt-2 text-sm muted">Plan and manage your school’s events. Dates and times use IST.</p>
      </div>
    </header>
    {accessError ? <section className="card space-y-3 p-5">
      <p role="alert">{accessError}</p>
      <button type="button" className="btn btn-secondary" onClick={() => { setAccessError(""); setRetry((value) => value + 1); }}>Retry school access</button>
    </section> : !access ? <LoadingState variant="form">Checking school access…</LoadingState> : <>
      <label className="card block space-y-2 p-4 text-sm font-semibold">School
        <select className="field" value={selected?.id ?? ""} disabled={access.schools.length === 1} onChange={(event) => setSchoolId(event.target.value)}>
          <option value="">Choose a school</option>
          {access.schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
        </select>
      </label>
      {selected ? <SchoolEvents key={selected.id} client={client} schoolId={selected.id} /> : <p className="muted">Choose a school to view its calendar.</p>}
    </>}
  </div>;
}

function SchoolEvents({ client, schoolId }: { client: Client; schoolId: string }) {
  const [cursors, setCursors] = useState<(Cursor | null)[]>([null]);
  const [page, setPage] = useState<EventsPage>();
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const cursor = cursors.at(-1);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await client.rpc("list_school_events", {
          p_school_id: schoolId, p_after_start_at: cursor?.start_at ?? null, p_after_id: cursor?.id ?? null,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data || !Array.isArray(data.events) || typeof data.has_more !== "boolean"
          || data.events.some((row: SchoolEvent) => row.school_id !== schoolId)) throw error ?? new Error("Invalid calendar response");
        setPage(data as EventsPage);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadError((error as { code?: string } | null)?.code === "42501"
          ? "Calendar access requires an active school role and a verified authenticator."
          : "Events could not be loaded.");
      }
    })();
    return () => controller.abort();
  }, [client, cursor, reload, schoolId]);

  function refresh() {
    setPage(undefined);
    setLoadError("");
    setReload((value) => value + 1);
  }

  return <>
    <section className="card space-y-3 p-4 sm:p-5" aria-label="School events">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">School events</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary" onClick={refresh}><RefreshCw size={16} aria-hidden="true" />Refresh</button>
          <button type="button" className="btn btn-primary" aria-haspopup="dialog" disabled={!page} onClick={() => setEditor({ kind: "create", id: crypto.randomUUID() })}><Plus size={16} aria-hidden="true" />New event</button>
        </div>
      </div>
      {notice && <p role="status" className="text-sm font-medium">{notice}</p>}
      {loadError ? <p role="alert" className="text-sm text-[var(--danger)]">{loadError}</p>
        : !page ? <LoadingState variant="list">Loading school events…</LoadingState>
          : page.events.length === 0 ? <p className="py-3 text-sm muted">No events on this page.</p>
            : <ul className="divide-y divide-[var(--border)]">
              {page.events.map((event) => <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={event.id}>
                <div className="min-w-0 break-words">
                  <p className="text-xs font-semibold muted">{eventTypes[event.event_type]} · {statuses[event.status]}{event.status === "scheduled" && event.published_to_families && " · Shared with families"}</p>
                  <h3 className="mt-1 font-semibold">{event.title}</h3>
                  <p className="mt-1 text-sm muted">{displayTime(event)}{event.location && ` · ${event.location}`}</p>
                  {event.description && <p className="mt-2 whitespace-pre-wrap text-sm">{event.description}</p>}
                </div>
                {(event.status === "draft" || event.status === "scheduled") && <div className="flex flex-wrap gap-2">
                  {hasDisplayableDates(event) && <button type="button" className="btn btn-secondary" aria-label={`Edit ${event.title}`} onClick={() => setEditor({ kind: "edit", event })}>Edit</button>}
                  <button type="button" className="btn btn-danger" aria-label={`Cancel ${event.title}`} onClick={() => setEditor({ kind: "cancel", event })}>Cancel event</button>
                  {event.status === "scheduled" && event.class_id === null && event.section_id === null && ["staff", "everyone"].includes(event.audience) &&
                    <button type="button" className="btn btn-secondary" onClick={() => setEditor({ kind: "share", event })}>
                      {event.published_to_families ? "Stop sharing" : "Share with families"}
                    </button>}
                </div>}
              </li>)}
            </ul>}
      {(cursors.length > 1 || page?.has_more) && <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm muted">Page {cursors.length}</span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-secondary" disabled={cursors.length === 1} onClick={() => { setPage(undefined); setLoadError(""); setCursors(cursors.slice(0, -1)); }}>Previous</button>
          <button type="button" className="btn btn-secondary" disabled={!page?.has_more} onClick={() => {
            const last = page?.events.at(-1);
            if (last) { setPage(undefined); setLoadError(""); setCursors([...cursors, { id: last.id, start_at: last.start_at }]); }
          }}>Next</button>
        </div>
      </div>}
    </section>
    {editor && <EventDialog client={client} schoolId={schoolId} editor={editor} close={() => setEditor(null)} saved={(message) => {
      setEditor(null); setNotice(message); setCursors([null]); refresh();
    }} />}
  </>;
}

function EventDialog({ client, schoolId, editor, close, saved }: {
  client: Client; schoolId: string; editor: Editor; close(): void; saved(message: string): void;
}) {
  const existing = editor.kind === "create" ? undefined : editor.event;
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => ({
    title: existing?.title ?? "", description: existing?.description ?? "", eventType: existing?.event_type ?? "school_event",
    start: editor.kind === "edit" ? inputTime(editor.event.start_at, editor.event.all_day) : schoolDate(),
    end: editor.kind === "edit" && editor.event.end_at ? inputTime(editor.event.end_at, editor.event.all_day, true) : "",
    allDay: existing?.all_day ?? true, location: existing?.location ?? "",
  }));
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || stale) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const ids = { p_school_id: schoolId, p_event_id: editor.kind === "create" ? editor.id : editor.event.id };
      if (editor.kind === "share") {
        const result = await client.rpc("set_school_event_family_visibility", { ...ids, p_revision: editor.event.revision, p_shared: !editor.event.published_to_families });
        if (result.error) throw result.error;
      } else if (editor.kind === "cancel") {
        const result = await client.rpc("cancel_school_event", { ...ids, p_expected_revision: editor.event.revision });
        if (result.error) throw result.error;
      } else {
        const start = existing && draft.allDay === existing.all_day && draft.start === inputTime(existing.start_at, existing.all_day)
          ? existing.start_at : timestamp(draft.start, draft.allDay);
        const end = !draft.end ? null
          : existing?.end_at && draft.allDay === existing.all_day && draft.end === inputTime(existing.end_at, existing.all_day, true)
            ? existing.end_at : timestamp(draft.end, draft.allDay, true);
        if (!draft.title.trim() || (end && Date.parse(end) <= Date.parse(start))) {
          setError("Enter a title and an end after the start.");
          return;
        }
        const values = { ...ids, p_title: draft.title.trim(), p_description: draft.description.trim() || null, p_event_type: draft.eventType,
          p_start_at: start, p_end_at: end, p_all_day: draft.allDay, p_location: draft.location.trim() || null };
        const result = editor.kind === "edit"
          ? await client.rpc("update_school_event", { ...values, p_expected_revision: editor.event.revision })
          : await client.rpc("create_school_event", values);
        if (result.error) throw result.error;
      }
      dialog.current?.close();
      saved(editor.kind === "create" ? "Event created." : editor.kind === "edit" ? "Event updated." : editor.kind === "cancel" ? "Event cancelled."
        : editor.event.published_to_families ? "Family access removed." : "Shared with families.");
    } catch (failure) {
      const code = (failure as { code?: string } | null)?.code;
      setStale(code === "PT409" || code === "42501");
      setUnconfirmed(code !== "PT409" && code !== "42501" && code !== "22023" && !(failure instanceof RangeError));
      setError(code === "PT409" ? "The event changed or was already saved. Close this dialog and refresh the calendar."
        : code === "42501" ? "Your calendar access changed. Sign in again with your authenticator."
          : code === "22023" || failure instanceof RangeError ? "Check the event details and date range."
            : "The calendar could not confirm this change. Retry the same details.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function dismiss() {
    if (submitting.current) return;
    dialog.current?.close();
    close();
  }

  const heading = editor.kind === "share" ? (editor.event.published_to_families ? "Stop sharing event" : "Share event with families")
    : editor.kind === "cancel" ? "Cancel event" : editor.kind === "edit" ? "Edit event" : "New event";
  return <dialog ref={dialog} aria-labelledby="school-event-dialog-title" onCancel={(event) => { event.preventDefault(); dismiss(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[min(92vw,36rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] shadow-2xl backdrop:bg-slate-950/60 sm:p-6">
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <h2 id="school-event-dialog-title" className="text-xl font-bold">{heading}</h2>
      {editor.kind === "share" ? <p className="text-sm">{editor.event.published_to_families ? "Remove this event from the family calendar?" : "Show this event to all linked families at this school?"} <strong>{editor.event.title}</strong></p>
        : editor.kind === "cancel" ? <p className="text-sm">Cancel <strong>{editor.event.title}</strong>? It will stay in the calendar with a Cancelled status.</p> : <fieldset disabled={busy || stale || unconfirmed} className="space-y-4">
        <label className="block text-sm font-semibold">Event title<input className="field" required maxLength={120} value={draft.title} onChange={(event) => setField("title", event.target.value)} /></label>
        <label className="block text-sm font-semibold">Event type<select className="field" value={draft.eventType} onChange={(event) => setField("eventType", event.target.value as Draft["eventType"])}>
          {Object.entries(eventTypes).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select></label>
        {draft.eventType === "holiday" && <p className="text-sm muted">To change attendance for a holiday, use School settings → Calendar &amp; daily attendance rules.</p>}
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={draft.allDay} onChange={(event) => {
          const allDay = event.target.checked;
          const convert = (value: string) => !value ? "" : allDay ? value.slice(0, 10) : `${value}T09:00`;
          setDraft((previous) => ({ ...previous, allDay, start: convert(previous.start), end: convert(previous.end) }));
        }} />All day</label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block min-w-0 text-sm font-semibold">{draft.allDay ? "Start date" : "Starts (IST)"}
            <input className="field min-w-0" type={draft.allDay ? "date" : "datetime-local"} step={draft.allDay ? undefined : 1} required value={draft.start} onChange={(event) => setField("start", event.target.value)} />
          </label>
          <label className="block min-w-0 text-sm font-semibold">{draft.allDay ? "Last day (optional)" : "Ends (IST, optional)"}
            <input className="field min-w-0" type={draft.allDay ? "date" : "datetime-local"} step={draft.allDay ? undefined : 1} value={draft.end} onChange={(event) => setField("end", event.target.value)} />
          </label>
        </div>
        <label className="block text-sm font-semibold">Venue (optional)<input className="field" maxLength={160} value={draft.location} onChange={(event) => setField("location", event.target.value)} /></label>
        <label className="block text-sm font-semibold">Description (optional)<textarea className="field" rows={3} maxLength={2000} value={draft.description} onChange={(event) => setField("description", event.target.value)} /></label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={dismiss}>Close</button>
        <button type="submit" className={`btn ${editor.kind === "cancel" ? "btn-danger-solid" : "btn-primary"}`} disabled={busy || stale}>
          {busy ? "Saving…" : unconfirmed ? "Retry change" : editor.kind === "cancel" ? "Confirm cancellation" : editor.kind === "share" ? "Confirm" : "Save event"}
        </button>
      </div>
    </form>
  </dialog>;
}
