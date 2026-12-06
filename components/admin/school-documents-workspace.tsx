"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LoadingState } from "@/components/ui/skeleton";
import { WorkspaceDialog } from "@/components/ui/workspace-dialog";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { createClient } from "@/lib/supabase/client";

export type SchoolDocument = {
  id: string; school_id: string; title: string; description: string | null;
  file_name: string | null; file_path: string | null; status: "active" | "archived";
  published_to_families: boolean; revision: number;
};
type Action = "share" | "unshare" | "archive";
type Client = ReturnType<typeof createClient>;
type Page = { documents: SchoolDocument[]; has_more: boolean };

type DownloadableDocument = Pick<SchoolDocument, "id" | "school_id" | "file_name" | "file_path">;
export async function downloadSchoolDocument(client: Client, document: DownloadableDocument, schoolId: string, signal: AbortSignal) {
  if (document.school_id !== schoolId || document.file_path !== `${schoolId}/documents/${document.id}.pdf`) {
    throw new Error("This document has no available school file.");
  }
  const { data, error, response } = await client.functions.invoke<Blob>("private-academic-file", {
    body: { kind: "school-document", id: document.id }, signal,
  });
  const noStore = response?.headers.get("cache-control")?.split(",").some((part) => part.trim().toLowerCase() === "no-store");
  if (signal.aborted || error || !(data instanceof Blob) || data.size < 1 || data.size > 5 * 1024 * 1024
    || data.type !== "application/octet-stream" || !noStore || response?.redirected) throw new Error("The file could not be downloaded.");
  const url = URL.createObjectURL(data);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = document.file_name ?? "school-document.pdf";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function SchoolDocumentsWorkspace({ userId }: { userId: string }) {
  const [client] = useState(createClient);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSchoolManagementAccess(client, "school documents", ["school_admin", "principal"], { allowGlobalAdmin: false }).then((result) => {
      if (!active) return;
      if (result.userId !== userId) { setError("Your sign-in changed. Reopen Documents."); return; }
      setSchools(result.schools);
    }, () => { if (active) setError("School access could not be loaded. Sign in with your authenticator."); });
    return () => { active = false; };
  }, [client, refresh, userId]);

  const schoolId = schools?.find(({ id }) => id === selected)?.id ?? (schools?.length === 1 ? schools[0].id : "");
  const heading = <div><h1 className="page-title">School Documents</h1>
    <p className="page-description">Upload school PDFs and choose which ones families can access.</p></div>;
  const schoolPicker = schools && schools.length !== 1 && <label className="block max-w-sm text-sm font-semibold">School
      <select className="field" disabled={locked} value={schoolId} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Choose a school</option>
        {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
      </select>
    </label>;

  return <div className="space-y-5">
    {(!schoolId || error) && <header className="page-header">{heading}</header>}
    {error ? <div className="card space-y-3 p-5"><p role="alert">{error}</p>
      <button type="button" className="btn btn-secondary" onClick={() => { setError(""); setRefresh((value) => value + 1); }}>Retry</button></div>
      : !schools ? <LoadingState variant="form">Checking school access…</LoadingState> : <>
        {!schoolId && schoolPicker}
        {schoolId && <DocumentList key={schoolId} client={client} heading={heading} schoolPicker={schoolPicker} schoolId={schoolId} onLock={setLocked} />}
      </>}
  </div>;
}

function DocumentList({ client, schoolId, heading, schoolPicker, onLock }: { client: Client; schoolId: string; heading: ReactNode; schoolPicker: ReactNode; onLock(value: boolean): void }) {
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [upload, setUpload] = useState(false);
  const [action, setAction] = useState<{ document: SchoolDocument; key: Action }>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const uploadId = useRef("");
  const uploaded = useRef(false);
  const [retryUpload, setRetryUpload] = useState(false);
  const [intent, setIntent] = useState<{ file: File; title: string; description: string }>();
  const [loadError, setLoadError] = useState("");
  const downloadController = useRef<AbortController | null>(null);
  useEffect(() => () => downloadController.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void client.rpc("list_school_documents", { p_school_id: schoolId, p_offset: offset }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data?.documents) || data.documents.some((row: SchoolDocument) => row.school_id !== schoolId)) {
        setLoadError("Documents could not be loaded. Check your school access and retry.");
      } else setPage(data);
    }, () => {
      if (!controller.signal.aborted) setLoadError("Documents could not be loaded. Try again.");
    });
    return () => controller.abort();
  }, [client, offset, refresh, schoolId]);
  useEffect(() => { onLock(upload || Boolean(action) || busy); return () => onLock(false); }, [action, busy, onLock, upload]);

  function load(next = offset) {
    setPage(undefined); setLoadError(""); setOffset(next); setRefresh((value) => value + 1);
  }

  function closeUpload() {
    setUpload(false); setRetryUpload(false); setIntent(undefined); setError("");
    uploadId.current = ""; uploaded.current = false;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const file = intent?.file ?? form.get("pdf");
    const title = intent?.title ?? String(form.get("title") ?? "").trim();
    const description = intent?.description ?? String(form.get("description") ?? "").trim();
    if (!(file instanceof File) || file.type !== "application/pdf" || file.size < 5 || file.size > 5_242_880 || !title) {
      setError("Choose a PDF up to 5 MB and enter a title."); return;
    }
    pending.current = true; setBusy(true); setError(""); setStatus("");
    setIntent({ file, title, description });
    const id = uploadId.current ||= crypto.randomUUID();
    try {
      if (!uploaded.current) {
        const header = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
        if (header !== "%PDF-") {
          setIntent(undefined); setRetryUpload(false); setError("The selected file is not a PDF."); return;
        }
        const result = await client.storage.from("school-assets").upload(schoolId + "/documents/" + id + ".pdf", file, {
          contentType: "application/pdf", cacheControl: "0", upsert: false,
        });
        if (result.error && result.error.statusCode !== "409") throw result.error;
        uploaded.current = true;
      }
      const { error } = await client.rpc("create_school_document", { p_school_id: schoolId, p_document_id: id,
        p_title: title, p_description: description || null, p_file_name: file.name });
      if (error) throw error;
      closeUpload(); setStatus("PDF saved for staff."); load(0);
    } catch {
      setRetryUpload(true); setError("The save could not be confirmed. Retry this upload or close it and refresh Documents.");
    } finally { pending.current = false; setBusy(false); }
  }

  async function changeStatus() {
    if (!action || pending.current) return;
    pending.current = true; setBusy(true); setError(""); setStatus("");
    try {
      const { error } = await client.rpc("set_school_document_status", { p_school_id: schoolId, p_document_id: action.document.id,
        p_revision: action.document.revision, p_action: action.key });
      if (error) throw error;
      setAction(undefined); setStatus(action.key === "share" ? "Shared with families." : action.key === "archive" ? "Document archived." : "Family access removed."); load();
    } catch {
      setAction(undefined); setError("This change could not be confirmed. Refresh to check the latest status.");
    } finally { pending.current = false; setBusy(false); }
  }

  return <>
    <header className="page-header">
      {heading}
      <div className="flex flex-wrap items-end gap-2">
        {schoolPicker}
        <button type="button" className="btn btn-ghost" disabled={busy || upload || Boolean(action)} onClick={() => load()}>Refresh</button>
        <button type="button" className="btn btn-primary" aria-haspopup="dialog" disabled={!page || busy || upload || Boolean(action)} onClick={() => setUpload(true)}>Upload PDF</button>
      </div>
    </header>
    <section className="card space-y-4 p-4 sm:p-5" aria-label="School documents">
      <h2 className="section-title">Documents</h2>
      {status && <p className="notice notice-success" role="status">{status}</p>}
      {!upload && error && <p className="notice notice-error" role="alert">{error}</p>}
      <WorkspaceDialog open={upload} title="Upload school PDF" locked={busy} onClose={closeUpload}>
        {upload && <form className="space-y-4" onSubmit={(event) => void save(event)}>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          <fieldset disabled={busy || retryUpload} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="block min-w-0 text-sm font-medium">Title<input name="title" className="field" maxLength={160} required data-dialog-autofocus /></label>
            <label className="block min-w-0 text-sm font-medium">PDF file (5 MB max)<input name="pdf" type="file" accept="application/pdf,.pdf" className="field" required /></label>
            <label className="block text-sm font-medium sm:col-span-2">Description (optional)<textarea name="description" className="field" maxLength={2000} rows={3} /></label>
          </fieldset>
          <div className="flex justify-end"><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : retryUpload ? "Retry save" : "Save for staff"}</button></div>
        </form>}
      </WorkspaceDialog>
      <WorkspaceDialog open={Boolean(action)} title="Change document access" locked={busy} onClose={() => setAction(undefined)}>
        {action && <div className="space-y-4">
          <p className="text-sm">{action.key === "share" ? "Share this PDF with all linked families at this school?" : action.key === "unshare" ? "Remove family access to this PDF?" : "Archive this PDF and remove family access?"} <strong>{action.document.title}</strong></p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setAction(undefined)}>Keep current status</button>
            <button type="button" className={`btn ${action.key === "share" ? "btn-primary" : "btn-danger-solid"}`} disabled={busy} onClick={() => void changeStatus()}>Confirm</button>
          </div>
        </div>}
      </WorkspaceDialog>
      {loadError ? <p role="alert">{loadError}</p> : !page ? <LoadingState variant="list">Loading school documents…</LoadingState>
        : page.documents.length === 0 ? <p className="empty-state">No school documents on this page.</p>
        : <ul className="divide-y divide-[var(--border)]">{page.documents.map((document) => <li className="flex flex-wrap items-start justify-between gap-4 py-4" key={document.id}>
          <div className="min-w-0 break-words">
            <h3 className="font-semibold">{document.title}</h3>
            <p className={`badge mt-1 ${document.published_to_families && document.status === "active" ? "text-success" : ""}`}>{document.status === "archived" ? "Archived" : document.published_to_families ? "Shared with families" : "Staff only"}</p>
            {document.description && <p className="mt-1 whitespace-pre-wrap text-sm muted">{document.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {document.status === "active" && document.file_path === `${schoolId}/documents/${document.id}.pdf` && <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
              downloadController.current?.abort();
              const controller = new AbortController();
              downloadController.current = controller;
              setError("");
              void downloadSchoolDocument(client, document, schoolId, controller.signal).catch(() => {
                if (!controller.signal.aborted) setError("This school file could not be downloaded.");
              });
            }}>Download</button>}
            {document.status === "active" && <>
              {(document.published_to_families || document.file_path === schoolId + "/documents/" + document.id + ".pdf") &&
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy || upload || Boolean(action)} onClick={() => setAction({
                  document, key: document.published_to_families ? "unshare" : "share",
                })}>{document.published_to_families ? "Stop sharing" : "Share with families"}</button>}
              <button type="button" className="btn btn-danger btn-sm" disabled={busy || upload || Boolean(action)} onClick={() => setAction({ document, key: "archive" })}>Archive</button>
            </>}
          </div>
        </li>)}</ul>}
      {(offset > 0 || page?.has_more) && <div className="flex gap-2">
        <button type="button" className="btn btn-secondary" disabled={offset === 0 || upload || Boolean(action) || busy} onClick={() => load(offset - 25)}>Previous</button>
        <button type="button" className="btn btn-secondary" disabled={!page?.has_more || upload || Boolean(action) || busy} onClick={() => load(offset + 25)}>Next</button>
      </div>}
    </section>
  </>;
}
