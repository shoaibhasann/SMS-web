"use client";

import { AcademicSetupCsvImport } from "@/components/admin/academic-setup-csv-import";
import { AcademicYearActivation } from "@/components/admin/academic-year-activation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { addAcademicSetupRecord, loadAcademicSetup, type AcademicSetup, type AcademicSetupDraft } from "@/lib/admin/academic-setup";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { createClient } from "@/lib/supabase/client";
import { LoadingState } from "@/components/ui/skeleton";
import { WorkspaceDialog } from "@/components/ui/workspace-dialog";
import { SlidingIndicator } from "@/components/ui/sliding-indicator";

const tabs = [
  { key: "years", label: "Academic years", name: "academic year" },
  { key: "classes", label: "Classes", name: "class" },
  { key: "sections", label: "Sections", name: "section" },
  { key: "subjects", label: "Subjects", name: "subject" },
] as const;

type Client = ReturnType<typeof createClient>;
type SchoolAccess = Awaited<ReturnType<typeof loadSchoolManagementAccess>>;

export function AdminAcademicSetupWorkspace({ userId }: { userId: string }) {
  const [client] = useState(createClient);
  const [access, setAccess] = useState<SchoolAccess>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [chosenSchool, setChosenSchool] = useState("");
  const [saving, setSaving] = useState(false);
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
    loadSchoolManagementAccess(client, "academic setup", ["school_admin", "principal"]).then((result) => {
      if (!active) return;
      if (result.userId !== userId) setError("Your sign-in changed. Refresh to check access.");
      else setAccess(result);
    }, () => { if (active) setError("Could not load your schools. Sign in again or retry."); });
    return () => { active = false; };
  }, [attempt, client, sessionChanged, userId]);

  const school = access?.schools.find((item) => item.id === chosenSchool)
    ?? (access?.schools.length === 1 ? access.schools[0] : undefined);

  return (
    <div className="space-y-6">
      <header className="page-header">
        <div><h1 className="page-title">Academics &amp; Subjects</h1>
        <p className="page-description">Manage the years, classes, sections and subjects used for enrollment and attendance.</p></div>
      </header>
      {sessionChanged ? <p role="alert" className="text-sm text-danger">Your sign-in changed. Refresh to check access.</p> : error ? (
        <section className="card space-y-3 p-4">
          <p role="alert" className="text-sm text-danger">{error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => {
            setError("");
            setAttempt((count) => count + 1);
          }}>Retry school access</button>
        </section>
      ) : !access ? <LoadingState variant="form" className="text-sm muted">Checking school access…</LoadingState>
        : (
          <>
            {access.schools.length !== 1 && <label className="block max-w-sm space-y-1.5 text-sm font-semibold">
              <span>School</span>
              <select className="field" value={school?.id ?? ""} disabled={saving}
                onChange={(event) => setChosenSchool(event.target.value)}>
                <option value="">Select school</option>
                {access.schools.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>}
            {school && (
              <SchoolAcademicSetup key={school.id} client={client} schoolId={school.id} userId={userId}
                saving={saving} setSaving={setSaving} />
            )}
          </>
        )}
    </div>
  );
}

function SchoolAcademicSetup({ client, schoolId, userId, saving, setSaving }: {
  client: Client;
  schoolId: string;
  userId: string;
  saving: boolean;
  setSaving: (value: boolean) => void;
}) {
  const [selectedTab, setSelectedTab] = useState<(typeof tabs)[number]>(tabs[1]);
  const [createOpen, setCreateOpen] = useState(false);
  const [setup, setSetup] = useState<AcademicSetup>();
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    loadAcademicSetup(client, schoolId).then((data) => {
      if (active) setSetup(data);
    }, () => { if (active) setNotice({ text: "Could not load school records. Refresh to try again.", error: true }); });
    return () => { active = false; };
  }, [attempt, client, schoolId]);

  const activeClasses = setup?.classes.filter((item) => item.is_active) ?? [];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!setup || saving || inFlight.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (key: string) => String(fields.get(key) ?? "");
    const name = value("name");
    const kind = selectedTab.key;
    let draft: AcademicSetupDraft;
    switch (kind) {
      case "years":
        draft = { kind, name, startDate: value("startDate"), endDate: value("endDate"), firstYear: setup.years.length === 0 };
        break;
      case "classes":
        draft = { kind, name, sortOrder: Number(value("sortOrder")) };
        break;
      case "sections":
        if (!activeClasses.some((item) => item.id === value("classId"))) {
          setNotice({ text: "Choose an active class for this section.", error: true });
          return;
        }
        draft = { kind, name, classId: value("classId") };
        break;
      case "subjects":
        draft = { kind, name, code: value("code") };
        break;
    }
    inFlight.current = true;
    setSaving(true);
    setNotice(undefined);
    try {
      const { data, error } = await client.auth.getUser();
      if (error || data.user?.id !== userId) throw new Error("Your sign-in changed. Refresh to check access.");
      await addAcademicSetupRecord(client, schoolId, draft);
      form.reset();
      setCreateOpen(false);
      setNotice({ text: "Saved to the school." });
      setSetup(undefined);
      setAttempt((count) => count + 1);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Could not save the record.", error: true });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const rows = setup?.[selectedTab.key] ?? [];
  const current = setup?.years.find((year) => year.is_current);
  const canCreate = selectedTab.key !== "sections" || activeClasses.length > 0;
  return (
    <section className="min-w-0 space-y-4" aria-label="School academic setup">
      <div className="page-tabs flex gap-4 overflow-x-auto border-b border-[var(--border)] px-1" aria-label="Record type"><SlidingIndicator className="" />
        {tabs.map((tab) => (
          <button key={tab.key} type="button" aria-pressed={selectedTab.key === tab.key} disabled={saving}
            className="shrink-0 whitespace-nowrap font-semibold focus-visible:-outline-offset-2 disabled:opacity-60"
            onClick={() => { setSelectedTab(tab); if (setup) setNotice(undefined); }}>{tab.label}</button>
        ))}
      </div>
      {!createOpen && notice && <p role={notice.error ? "alert" : "status"} className={`notice ${notice.error ? "notice-error" : "notice-success"}`}>{notice.text}</p>}
      <section className="card overflow-hidden">
        <div className="panel-header border-b border-[var(--border)]">
          <h2 className="section-title">{selectedTab.label}</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saving} onClick={() => {
              setNotice(undefined);
              setSetup(undefined);
              setAttempt((count) => count + 1);
            }} className="btn btn-secondary">Refresh records</button>
            <button type="button" disabled={!setup || !canCreate || saving} aria-haspopup="dialog" className="btn btn-primary"
              onClick={() => { setNotice(undefined); setCreateOpen(true); }}>Add {selectedTab.name}</button>
          </div>
        </div>
        {!setup ? (!notice?.error && <LoadingState variant="table" className="p-5 text-sm muted">Loading school records…</LoadingState>) : rows.length ? (
            <ul className="divide-y divide-[var(--border)]">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <strong className="break-words">{row.name}</strong>
                    <p className="text-[13px] muted">
                      {"start_date" in row && `${row.start_date} to ${row.end_date}`}
                      {"sort_order" in row && `Order ${row.sort_order}`}
                      {"class_id" in row && (setup.classes.find((item) => item.id === row.class_id)?.name ?? "Class unavailable")}
                      {"code" in row && row.code}
                    </p>
                  </div>
                  {"is_current" in row && row.is_current && <span className="badge text-success">Current</span>}
                  {"is_active" in row && !row.is_active && <span className="badge">Inactive</span>}
                </li>
              ))}
            </ul>
        ) : <p className="empty-state m-4">{canCreate ? "No records yet." : "Add a class first to create a section."}</p>}
      </section>
      {selectedTab.key !== "years" && (
        <AcademicSetupCsvImport key={selectedTab.key} client={client} schoolId={schoolId} kind={selectedTab.key}
          setup={setup} disabled={saving} refreshVersion={attempt} onBusyChange={setSaving} onImported={() => {
            setNotice(undefined);
            setAttempt((count) => count + 1);
          }} />
      )}
      {selectedTab.key === "years" && setup && current && (
        <AcademicYearActivation key={current.id} client={client} schoolId={schoolId} current={current}
          years={setup.years} saving={saving} setSaving={setSaving} onActivated={() => {
            setNotice({ text: "The next academic year is now active." });
            setSetup(undefined);
            setAttempt((count) => count + 1);
          }} />
      )}
      <WorkspaceDialog open={createOpen} title={`Add ${selectedTab.name}`} wide locked={saving} onClose={() => setCreateOpen(false)}>
        {notice?.error && <p role="alert" className="notice notice-error mb-4">{notice.text}</p>}
        {setup && canCreate && (
          <form key={selectedTab.key} onSubmit={save}>
            <fieldset disabled={saving} className="grid items-end gap-3 sm:grid-cols-2">
              <legend className="sr-only">Add {selectedTab.name}</legend>
              <label className="block space-y-1 text-sm font-semibold">
                <span>Name</span><input data-dialog-autofocus required maxLength={100} name="name" className="field" />
              </label>
              {selectedTab.key === "years" && (
                <>
                  <label className="block space-y-1 text-sm font-semibold"><span>Start date</span><input required type="date" name="startDate" className="field" /></label>
                  <label className="block space-y-1 text-sm font-semibold"><span>End date</span><input required type="date" name="endDate" className="field" /></label>
                  <p className="text-[13px] muted">{setup.years.length ? "This year will be saved without changing the current year." : "This first academic year will be set as current."}</p>
                </>
              )}
              {selectedTab.key === "classes" && (
                <label className="block space-y-1 text-sm font-semibold"><span>Display order</span><input required type="number" name="sortOrder" defaultValue={0} min={0} max={999} className="field" /></label>
              )}
              {selectedTab.key === "sections" && (
                <label className="block space-y-1 text-sm font-semibold"><span>Class</span><select required name="classId" defaultValue="" className="field">
                  <option value="">Select class</option>
                  {activeClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
              )}
              {selectedTab.key === "subjects" && (
                <label className="block space-y-1 text-sm font-semibold"><span>Subject code (optional)</span><input name="code" maxLength={30} className="field" /></label>
              )}
              <div className="flex justify-end sm:col-span-2">
                <button type="submit" className="btn btn-primary">
                  {saving ? "Saving…" : `Add ${selectedTab.name}`}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </WorkspaceDialog>
    </section>
  );
}
