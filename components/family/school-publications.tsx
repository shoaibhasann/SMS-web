"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { LoadingState } from "@/components/ui/skeleton";
import { downloadSchoolDocument, type SchoolDocument } from "@/components/admin/school-documents-workspace";
import { displayTime, type SchoolEvent } from "@/components/admin/school-events-workspace";
import { loadFamilyStudents, rememberFamilyChild, restoreFamilyChild, type FamilyStudent } from "@/lib/attendance/family";
import { createClient } from "@/lib/supabase/client";

type Mode = "documents" | "events";
type Role = "student" | "parent";
type Client = ReturnType<typeof createClient>;
type FamilyDocument = Pick<SchoolDocument, "id" | "school_id" | "title" | "description" | "file_name" | "file_path">;
type Page = { mode: "documents"; rows: FamilyDocument[]; more: boolean } | { mode: "events"; rows: SchoolEvent[]; more: boolean };

export function SchoolPublications({ userId, role, mode }: { userId: string; role: Role; mode: Mode }) {
  const [client] = useState(createClient);
  const [students, setStudents] = useState<FamilyStudent[]>();
  const [selected, setSelected] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void loadFamilyStudents(client, role, userId).then((rows) => {
      if (!active) return;
      setStudents(rows); setSelected(restoreFamilyChild(userId, rows));
    }, () => { if (active) setError("Student access could not be loaded."); });
    return () => { active = false; };
  }, [client, refresh, role, userId]);

  const student = students?.find((item) => item.id === selected);
  const label = mode === "events" ? "Events and calendar" : "School documents";
  return <div className="space-y-5">
    <header className="page-header"><div><h1 className="page-title">{label}</h1>
      <p className="page-description">{mode === "events" ? "See upcoming dates and events shared by the school." : "Find and download the PDFs your school has shared."}</p></div></header>
    {error ? <div className="card space-y-3 p-4"><p role="alert" className="notice notice-error">{error}</p>
      <button type="button" className="btn btn-secondary" onClick={() => { setError(""); setRefresh((value) => value + 1); }}>Retry</button></div>
      : !students ? <LoadingState variant="list">Checking student access…</LoadingState>
        : !student ? <p className="empty-state">No linked student is available.</p> : <>
          {students.length > 1 && <label className="block max-w-sm space-y-2 text-sm font-semibold">Student
            <select className="field" value={selected} onChange={(event) => {
              rememberFamilyChild(userId, event.target.value); setSelected(event.target.value);
            }}>{students.map((item) => <option key={item.id} value={item.id}>
              {[item.first_name, item.middle_name, item.last_name].filter(Boolean).join(" ")} · {item.admission_no}
            </option>)}</select></label>}
          <PublicationsList key={student.id} mode={mode} client={client} role={role} student={student} />
        </>}
  </div>;
}

function PublicationsList({ mode, client, role, student }: { mode: Mode; client: Client; role: Role; student: FamilyStudent }) {
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [downloading, setDownloading] = useState("");
  const downloadController = useRef<AbortController | null>(null);
  useEffect(() => () => downloadController.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    const fn = mode === "documents" ? "list_family_school_documents" : "list_family_school_events";
    const params = { p_role: role, p_student_id: student.id, p_offset: offset };
    void (async () => {
      try {
        const { data, error } = await client.rpc(fn, params).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        const rows = data?.[mode];
        if (error || !Array.isArray(rows) || rows.some((row) => row.school_id !== student.school_id)) throw error ?? new Error();
        setPage({ mode, rows, more: data.has_more === true });
      } catch {
        if (!controller.signal.aborted) setError("School updates could not be loaded. Refresh to check your access.");
      }
    })();
    return () => controller.abort();
  }, [client, mode, offset, refresh, role, student.id, student.school_id]);

  function load(next = offset) {
    setPage(undefined); setError(""); setActionError(""); setOffset(next); setRefresh((value) => value + 1);
  }

  async function download(document: FamilyDocument) {
    downloadController.current?.abort();
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloading(document.id); setActionError("");
    try { await downloadSchoolDocument(client, document, student.school_id, controller.signal); }
    catch { if (!controller.signal.aborted) setActionError("This PDF could not be downloaded. Refresh to check whether it is still shared."); }
    finally { if (!controller.signal.aborted) setDownloading(""); }
  }

  return <section className="card min-w-0 overflow-hidden">
    <header className="panel-header">
      <h2 className="section-title">{mode === "events" ? "Upcoming events" : "Published documents"}</h2>
      <button type="button" className="btn btn-ghost" onClick={() => load()}><RefreshCw size={16} aria-hidden="true" />Refresh</button>
    </header>
    {actionError && <p role="alert" className="notice notice-error m-4">{actionError}</p>}
    {error ? <p role="alert" className="notice notice-error m-4">{error}</p> : !page ? <LoadingState variant="list" className="p-4">Loading school updates…</LoadingState>
      : page.rows.length === 0 ? <p className="empty-state m-4">{mode === "events" ? "No upcoming events have been shared." : "No school PDFs have been shared."}</p>
      : <ul className="divide-y divide-[var(--border)]">
        {page.mode === "events" ? page.rows.map((event) => <li key={event.id} className="space-y-1 p-4 sm:p-5">
          <h3 className="break-words font-semibold">{event.title}</h3>
          <p className="break-words text-xs muted">{displayTime(event)}{event.location && " · " + event.location}</p>
          {event.description && <p className="whitespace-pre-wrap break-words text-sm">{event.description}</p>}
        </li>) : page.rows.map((document) => <li key={document.id} className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0 break-words"><h3 className="font-semibold">{document.title}</h3>
            {document.description && <p className="whitespace-pre-wrap text-sm muted">{document.description}</p>}</div>
          <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(downloading)} onClick={() => void download(document)}><Download size={15} aria-hidden="true" />{downloading === document.id ? "Downloading…" : "Download PDF"}</button>
        </li>)}
      </ul>}
    {(offset > 0 || page?.more) && <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] p-4">
      <button type="button" className="btn btn-secondary" disabled={!offset} onClick={() => load(offset - 25)}>Previous</button>
      <button type="button" className="btn btn-secondary" disabled={!page?.more} onClick={() => load(offset + 25)}>Next</button>
    </div>}
  </section>;
}
