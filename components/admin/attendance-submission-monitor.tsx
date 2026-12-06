"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { LoadingState } from "@/components/ui/skeleton";

const formatDate = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

type SectionProgress = {
  section_id: string;
  class_name: string;
  section_name: string;
  expected_count: number;
  marked_count: number;
  unmarked_count: number;
  status: "complete" | "partial" | "unmarked";
  is_pending: boolean;
};

type Monitor = {
  day: string;
  as_of: string;
  cutoff_time: string | null;
  cutoff_at: string | null;
  revision: number;
  can_edit: boolean;
  roster_issue_count: number;
  session_state: "active" | "missing" | "ambiguous" | "outside_dates";
  sections: SectionProgress[];
  calendar_day?: { day: string; configured: boolean; is_working: boolean | null; label: string | null };
};

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const statusLabels: Record<SectionProgress["status"], string> = { complete: "Complete", partial: "Partial", unmarked: "Unmarked" };

function validMonitor(data: unknown): data is Monitor {
  const record = data as Monitor | null;
  return Boolean(record && typeof record.day === "string" && typeof record.as_of === "string"
    && (record.cutoff_time === null || typeof record.cutoff_time === "string")
    && (record.cutoff_at === null || typeof record.cutoff_at === "string")
    && count(record.revision) && count(record.roster_issue_count) && typeof record.can_edit === "boolean"
    && ["active", "missing", "ambiguous", "outside_dates"].includes(record.session_state)
    && (record.calendar_day === undefined || record.calendar_day && record.calendar_day.day === record.day
      && typeof record.calendar_day.configured === "boolean"
      && (record.calendar_day.configured ? typeof record.calendar_day.is_working === "boolean" : record.calendar_day.is_working === null)
      && (record.calendar_day.label === null || typeof record.calendar_day.label === "string" && record.calendar_day.label.trim().length > 0 && record.calendar_day.label.length <= 120)
      && (record.calendar_day.is_working !== false || Array.isArray(record.sections) && record.sections.length === 0))
    && Array.isArray(record.sections) && record.sections.every((section) => section
      && typeof section.section_id === "string" && typeof section.class_name === "string"
      && typeof section.section_name === "string" && count(section.expected_count)
      && count(section.marked_count) && count(section.unmarked_count)
      && ["complete", "partial", "unmarked"].includes(section.status) && typeof section.is_pending === "boolean"));
}

export function AttendanceSubmissionMonitor({ schoolId, userId, settings = false, disabled = false,
  refreshVersion = 0, onBusyChange, renderSummary }: {
  schoolId: string;
  userId: string;
  settings?: boolean;
  disabled?: boolean;
  refreshVersion?: number;
  onBusyChange?: (busy: boolean) => void;
  renderSummary?: (progress: { incomplete: number | null; rosterIssues: number; loading: boolean }) => ReactNode;
}) {
  const [client] = useState(createClient);
  const [version, setVersion] = useState(0);
  const [response, setResponse] = useState<{ key: string; schoolId: string; record?: Monitor; error?: string }>();
  const [sessionChanged, setSessionChanged] = useState(false);
  const key = `${schoolId}:${refreshVersion}:${version}`;
  // Keep this school's last progress on screen while a refresh loads.
  const record = response?.schoolId === schoolId ? response.record : undefined;
  const error = response?.key === key ? response.error : undefined;
  const headingId = useId();
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== userId) setSessionChanged(true);
    });
    return () => subscription.unsubscribe();
  }, [client, userId]);

  useEffect(() => {
    if (sessionChanged) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error: requestError } = await client.rpc("get_attendance_submission_monitor", { p_school_id: schoolId })
          .abortSignal(controller.signal).returns<unknown>();
        if (requestError || !validMonitor(data)) throw requestError ?? new Error();
        if (!controller.signal.aborted) setResponse({ key, schoolId, record: data });
      } catch {
        if (!controller.signal.aborted) setResponse((previous) => ({ key, schoolId,
          record: previous?.schoolId === schoolId ? previous.record : undefined,
          error: "Attendance progress could not be loaded. Refresh to try again." }));
      }
    })();
    return () => controller.abort();
  }, [client, key, schoolId, sessionChanged]);

  useEffect(() => {
    if (sessionChanged || disabled) return;
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 60_000);
    function visible() { if (document.visibilityState === "visible") refresh(); }
    document.addEventListener("visibilitychange", visible);
    const cutoffDelay = record?.cutoff_at ? Date.parse(record.cutoff_at) - Date.parse(record.as_of) : 0;
    const cutoff = cutoffDelay > 0 && cutoffDelay <= 60_000 ? window.setTimeout(refresh, cutoffDelay + 100) : undefined;
    return () => {
      window.clearInterval(interval);
      if (cutoff !== undefined) window.clearTimeout(cutoff);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [disabled, record, refresh, sessionChanged]);

  const loading = !sessionChanged && response?.key !== key;
  if (renderSummary) {
    const current = loading || sessionChanged || error ? null : record;
    const incomplete = current?.calendar_day?.is_working === false ? 0
      : current?.session_state === "active" ? current.sections.filter((section) => section.status !== "complete").length : null;
    return renderSummary({ incomplete, rosterIssues: current?.roster_issue_count ?? 0, loading });
  }

  const pending = record?.sections.filter((section) => section.is_pending).length ?? 0;

  return (
    <section className="card" aria-labelledby={headingId} aria-busy={loading}>
      <header className="panel-header border-b border-[var(--border)]">
        <div><h2 id={headingId} className="section-title">Today’s attendance progress</h2>
          <p className="mt-1 text-xs muted">Track each section’s saved marks for today.</p></div>
        <button type="button" className="btn btn-ghost" disabled={disabled || sessionChanged} onClick={refresh}
          aria-label="Refresh attendance progress"><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
      </header>
      {!sessionChanged && record && (!error || (settings && record.can_edit)) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-[var(--border)] px-4 py-2 sm:px-5">
          {!error && <p className="text-sm muted">{formatDate(record.day)} · IST · {record.cutoff_time ? `Daily cutoff ${record.cutoff_time}` : "Cutoff not configured"}</p>}
          {settings && record.can_edit && <CutoffEditor key={schoolId} client={client} schoolId={schoolId} record={record}
            disabled={disabled || Boolean(error)} onSaved={refresh} onBusyChange={onBusyChange} />}
        </div>
      )}
      {sessionChanged ? <p role="alert" className="p-4 text-sm muted">Your sign-in changed. Reopen this page to check attendance progress.</p>
        : error ? <p role="alert" className="p-4 text-sm text-danger">{error}</p>
          : !record ? <LoadingState variant="list" className="p-4 text-sm muted">Loading attendance progress…</LoadingState>
            : <>
              <div className="space-y-2 px-4 py-3 sm:px-5">
                {record.roster_issue_count > 0 && <p role="alert" className="notice notice-warning">
                  {record.roster_issue_count} roster {record.roster_issue_count === 1 ? "record needs" : "records need"} a valid active class and section. Review the student placements to complete the school register.
                </p>}
                {record.calendar_day?.is_working === false && <p role="status" className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold">
                  {record.calendar_day.label ?? "School closed"}. No daily register is required; there are no pending attendance submissions for this date.
                </p>}
                {record.session_state === "active" && record.calendar_day?.is_working !== false && <p role="status" className={`text-sm ${pending ? "font-semibold text-warning" : "muted"}`}>
                  {pending ? `${pending} ${pending === 1 ? "section has" : "sections have"} pending attendance after cutoff.`
                    : "Complete means every pupil in the current register has a saved mark."}
                </p>}
                {record.session_state !== "active" ? <p className="text-sm muted">{record.session_state === "outside_dates"
                  ? "Today is outside the current academic year dates."
                  : "Set exactly one current academic year to monitor today’s registers."}</p>
                  : record.calendar_day?.is_working === false ? null : record.sections.length === 0 ? <p className="empty-state">{record.roster_issue_count > 0
                    ? "Fix the student placements to see their attendance registers."
                    : "No enrolled sections need attendance today."}</p>
                    : <ul className="divide-y divide-[var(--border)]">
                      {record.sections.map((section) => (
                        <li key={section.section_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(6rem,1fr)_minmax(6rem,auto)] sm:gap-x-6">
                          <div className="min-w-0 text-sm">
                            <p className="break-words font-semibold">{section.class_name} · {section.section_name}</p>
                            <p className="muted tabular-nums">{section.marked_count} of {section.expected_count} marked · {section.unmarked_count} unmarked</p>
                          </div>
                          {section.expected_count > 0 && <progress value={section.marked_count} max={section.expected_count}
                            aria-label={`${section.class_name} · ${section.section_name} attendance progress`}
                            className={`col-span-2 row-start-2 h-1.5 w-full appearance-none overflow-hidden rounded-full bg-[var(--surface-2)] [&::-webkit-progress-bar]:bg-[var(--surface-2)] sm:col-span-1 sm:col-start-2 sm:row-start-1 ${section.status === "complete"
                              ? "[&::-moz-progress-bar]:bg-[var(--success)] [&::-webkit-progress-value]:bg-[var(--success)]"
                              : "[&::-moz-progress-bar]:bg-[var(--attention)] [&::-webkit-progress-value]:bg-[var(--attention)]"}`} />}
                          <div className="col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-2 sm:col-start-3">
                            {section.is_pending && <span className="badge text-warning">Pending</span>}
                            <span className={`badge ${section.status === "complete" ? "text-success" : "text-warning"}`}>{statusLabels[section.status]}</span>
                          </div>
                        </li>
                      ))}
                    </ul>}
              </div>
              {!settings && <footer className="border-t border-[var(--border)] px-4 py-2">
                <Link href="/modules/attendance" className="btn btn-ghost">Open Attendance</Link>
              </footer>}
            </>}
    </section>
  );
}

function CutoffEditor({ client, schoolId, record, disabled, onSaved, onBusyChange }: {
  client: ReturnType<typeof createClient>;
  schoolId: string;
  record: Monitor;
  disabled: boolean;
  onSaved: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [expectedRevision, setExpectedRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const reasonHint = useId();
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cutoffInput = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (editing) cutoffInput.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [editing]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || inFlight.current || reason.trim().length < 5) return;
    const controller = new AbortController();
    request.current = controller;
    inFlight.current = true;
    setSaving(true);
    setError("");
    onBusyChange?.(true);
    try {
      const { data, error: saveError } = await client.rpc("update_attendance_submission_cutoff", {
        p_school_id: schoolId, p_cutoff_time: time || null, p_expected_revision: expectedRevision, p_reason: reason.trim(),
      }).abortSignal(controller.signal).returns<unknown>();
      if (controller.signal.aborted) return;
      if (saveError) throw saveError;
      if (!data || typeof data !== "object" || !("revision" in data) || !("cutoff_time" in data)
        || !count(data.revision) || (data.revision as number) < expectedRevision || data.cutoff_time !== (time || null)) throw new Error();
      setEditing(false);
      onSaved();
    } catch (cause) {
      if (!controller.signal.aborted) {
        const code = (cause as { code?: string })?.code;
        setError(code === "40001" || code === "55000" ? "The cutoff changed elsewhere. Cancel, refresh progress and reopen settings before saving."
          : code === "42501" ? "Only this school’s administrator can change the cutoff."
            : "The cutoff could not be saved. Check the time and reason, then try again.");
      }
    } finally {
      inFlight.current = false;
      onBusyChange?.(false);
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <>
      {!editing ? <button ref={trigger} type="button" className="btn btn-ghost" aria-label="Configure attendance cutoff" disabled={disabled} onClick={() => {
        restoreFocus.current = true;
        setTime(record.cutoff_time ?? ""); setExpectedRevision(record.revision); setReason(""); setError(""); setEditing(true);
      }}>Configure cutoff</button>
        : <form onSubmit={save} className="w-full space-y-3 border-t border-[var(--border)] pt-3 pb-2" aria-label="Attendance cutoff settings">
          <h3 className="section-title">Attendance cutoff</h3>
          <p className="text-sm muted">Choose the daily submission time in IST. Sections still incomplete after this time show as Pending here; no reminders are sent. Leave the time empty to turn off the Pending status after cutoff.</p>
          <label className="block max-w-xs space-y-2 text-sm font-semibold">Daily cutoff (IST)
            <input ref={cutoffInput} type="time" className="field" value={time} disabled={disabled || saving} onChange={(event) => setTime(event.target.value)} />
          </label>
          <div className="space-y-1">
            <label className="block space-y-2 text-sm font-semibold">Change reason
              <textarea className="field min-h-20" required minLength={5} maxLength={300} value={reason} aria-describedby={reasonHint}
                disabled={disabled || saving} onChange={(event) => setReason(event.target.value)} />
            </label>
            <p id={reasonHint} className="text-xs muted">At least 5 characters.</p>
          </div>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary" disabled={disabled || saving || reason.trim().length < 5}>{saving ? "Saving cutoff…" : "Save attendance cutoff"}</button>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>}
    </>
  );
}
