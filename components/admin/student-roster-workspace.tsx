"use client";

import Link from "next/link";
import { Upload, UserPlus } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { StudentPlacementDialog, StudentPlacementHistory } from "@/components/admin/student-roster-placements";
import { StudentDetailsDialog } from "@/components/admin/student-roster-details";
import { SectionPromotionDialog } from "@/components/admin/student-roster-promotion";
import { StudentRosterImport } from "@/components/admin/student-roster-import";
import { StudentWithdrawalDialog, StudentWithdrawalHistory } from "@/components/admin/student-roster-withdrawals";
import { loadAdminAttendanceSetup, loadEnrolledStudents, loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { studentName, type AttendanceContext, type AttendanceStudent } from "@/lib/attendance/types";
import { admitRosterStudent, RosterWriteError } from "@/lib/students/roster";
import { createClient } from "@/lib/supabase/client";
import { LoadingState } from "@/components/ui/skeleton";
import { WorkspaceDialog } from "@/components/ui/workspace-dialog";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";

type Client = ReturnType<typeof createClient>;
type Access = Awaited<ReturnType<typeof loadSchoolManagementAccess>>;
type Setup = Awaited<ReturnType<typeof loadAdminAttendanceSetup>>;
type RosterStudent = Awaited<ReturnType<typeof loadEnrolledStudents>>[number];
type Load<T> = { data: T; error?: never } | { data?: never; error: string };
type SaveState = { message: string; error?: boolean };

const label = "block space-y-2 text-sm font-semibold";
const button = "btn btn-secondary";
const tabs = [
  { id: "roster", label: "Class roster" },
  { id: "placements", label: "Placements" },
  { id: "withdrawals", label: "Withdrawals" },
] as const;
const reconcileNote = "Reload the roster before another admission. The previous request may already have saved; keep the same admission number while checking.";

function ReadFailure({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <section className="card space-y-3 p-4">
      <p role="alert" className="text-sm text-danger">{error}</p>
      <button type="button" className="btn btn-secondary" onClick={onRetry}>Try again</button>
    </section>
  );
}

function readError(error: unknown) {
  return { error: error instanceof Error ? error.message : "The roster could not be loaded. Try again." };
}

export function StudentRosterWorkspace({ userId, view = "students" }: { userId: string; view?: "students" | "admissions" }) {
  return <RosterWorkspace key={`${userId}:${view}`} userId={userId} view={view} />;
}

function RosterWorkspace({ userId, view }: { userId: string; view: "students" | "admissions" }) {
  const [client] = useState(createClient);
  const [access, setAccess] = useState<Load<Access>>();
  const [attempt, setAttempt] = useState(0);
  const [selectedSchool, setSelectedSchool] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== userId) setSessionChanged(true);
    });
    return () => subscription.unsubscribe();
  }, [client, userId]);

  useEffect(() => {
    if (sessionChanged) return;
    let active = true;
    loadSchoolManagementAccess(client, "student enrollment", ["school_admin", "principal"]).then(
      (data) => {
        if (!active) return;
        if (data.userId === userId) setAccess({ data });
        else setSessionChanged(true);
      },
      (error: unknown) => { if (active) setAccess(readError(error)); },
    );
    return () => { active = false; };
  }, [client, userId, sessionChanged, attempt]);

  const schools = access?.data?.schools ?? [];
  const schoolId = selectedSchool || (schools.length === 1 ? schools[0].id : "");

  return (
    <div className="space-y-6">
      <header className="page-header">
        <div>
          <h1 className="page-title">{view === "admissions" ? "Admissions" : "Students"}</h1>
          <p className="page-description">{view === "admissions" ? "Admit a student or import a reviewed CSV into the current academic year, then verify the saved class register." : "Manage student enrollment by class and section."}</p>
        </div>
        <div ref={setHeaderActions} />
      </header>
      {sessionChanged ? <p role="alert" className="card p-4 text-sm text-danger">Your account changed. Reload this page to check access again.</p>
        : !access ? <LoadingState variant="form" className="text-sm muted">Checking school access…</LoadingState>
        : !access.data ? <ReadFailure error={access.error} onRetry={() => { setAccess(undefined); setAttempt((count) => count + 1); }} />
        : <>
            {schools.length !== 1 && <label className={`card p-4 ${label}`}>
              <span>School</span>
              <select className="field" value={schoolId} disabled={busy}
                onChange={(event) => setSelectedSchool(event.target.value)}>
                <option value="">Select school</option>
                {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
              </select>
            </label>}
            {schoolId
              ? <SchoolRoster key={schoolId} client={client} userId={userId} schoolId={schoolId} view={view} busy={busy} onBusyChange={setBusy} headerActions={headerActions} />
              : <p className="card p-4 text-sm muted">Select a school to open its roster.</p>}
          </>}
    </div>
  );
}

function SchoolRoster({ client, userId, schoolId, view, busy, onBusyChange, headerActions }: {
  client: Client;
  userId: string;
  schoolId: string;
  view: "students" | "admissions";
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  headerActions: HTMLDivElement | null;
}) {
  const [setup, setSetup] = useState<Load<Setup>>();
  const [attempt, setAttempt] = useState(0);
  const [selectedClass, setSelectedClass] = useState<string>();
  const [selectedSection, setSelectedSection] = useState<string>();

  useEffect(() => {
    let active = true;
    loadAdminAttendanceSetup(client, schoolId, { activeClassesOnly: true, includePastYears: true }).then(
      (data) => { if (active) setSetup({ data }); },
      (error: unknown) => { if (active) setSetup(readError(error)); },
    );
    return () => { active = false; };
  }, [client, schoolId, attempt]);

  if (!setup) return <LoadingState variant="form" className="text-sm muted">Loading the academic year and classes…</LoadingState>;
  if (!setup.data) return <ReadFailure error={setup.error} onRetry={() => { setSetup(undefined); setAttempt((count) => count + 1); }} />;

  const { year, classes } = setup.data;
  const defaultClass = view === "students" || classes.length === 1 ? classes[0]?.id ?? "" : "";
  const classId = view === "students" ? selectedClass ?? defaultClass : selectedClass || defaultClass;
  const sections = setup.data.sections.filter((section) => section.class_id === classId);
  const defaultSection = view === "students" || sections.length === 1 ? sections[0]?.id ?? "" : "";
  const sectionId = view === "students" ? selectedSection ?? defaultSection : selectedSection || defaultSection;

  return (
    <>
      <div className="card flex flex-wrap items-end gap-x-4 gap-y-3 px-4 py-3">
        <label className={`${label} min-w-32 flex-1 sm:max-w-56`}>
          <span>Class</span>
          <select className="field" value={classId} disabled={busy || !classes.length} onChange={(event) => {
            setSelectedClass(event.target.value);
            setSelectedSection(undefined);
          }}>
            <option value="">Select class</option>
            {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className={`${label} min-w-32 flex-1 sm:max-w-56`}>
          <span>Section</span>
          <select className="field" value={sectionId} disabled={busy || !sections.length}
            onChange={(event) => setSelectedSection(event.target.value)}>
            <option value="">Select section</option>
            {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
          </select>
        </label>
        <div className="basis-full text-sm sm:ml-auto sm:basis-auto sm:self-center sm:text-right">
          <p className="text-xs muted">Academic year</p>
          <p className="font-semibold">{year.name}</p>
        </div>
      </div>
      {classId && sectionId
        ? <SectionRoster key={`${year.id}:${sectionId}`} client={client} userId={userId} schoolId={schoolId} academicYearId={year.id}
            classId={classId} sectionId={sectionId} view={view} setup={setup.data} busy={busy} onBusyChange={onBusyChange} headerActions={headerActions} />
        : <section className="card space-y-1.5 p-5" aria-labelledby="roster-empty-title">
            <h2 id="roster-empty-title" className="font-semibold">Choose an active class and section to continue.</h2>
            <p className="text-sm muted">{classes.length && (!classId || sections.length)
              ? "Use the filters above to open a class roster."
              : <>Set up an active class and section in <Link href="/modules/academics" prefetch={false} className="font-semibold text-[var(--primary)] underline underline-offset-2">Classes &amp; subjects</Link>.</>}</p>
          </section>}
    </>
  );
}

function SectionRoster({ client, userId, schoolId, academicYearId, classId, sectionId, view, setup, busy, onBusyChange, headerActions }: AttendanceContext & {
  client: Client;
  userId: string;
  view: "students" | "admissions";
  setup: Setup;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  headerActions: HTMLDivElement | null;
}) {
  const [roster, setRoster] = useState<Load<RosterStudent[]>>();
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("roster");
  const [refresh, setRefresh] = useState(0);
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [registeredMobile, setRegisteredMobile] = useState("");
  const [detailsStudent, setDetailsStudent] = useState<RosterStudent>();
  const [status, setStatus] = useState<SaveState>();
  const [withdrawalStudent, setWithdrawalStudent] = useState<AttendanceStudent>();
  const [rosterNotice, setRosterNotice] = useState("");
  const [placementStudent, setPlacementStudent] = useState<RosterStudent>();
  const [promoting, setPromoting] = useState(false);
  const [mustReconcile, setMustReconcile] = useState(false);
  const [admitOpen, setAdmitOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  // Stable: the import re-subscribes (and aborts its save) whenever this callback changes.
  const importBusyChange = useCallback((value: boolean) => { setImportBusy(value); onBusyChange(value); }, [onBusyChange]);
  const saveInFlight = useRef(false);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => () => { operation.current?.abort(); }, []);

  useEffect(() => {
    let active = true;
    loadEnrolledStudents(client, { schoolId, academicYearId, classId, sectionId }, { activeStudentsOnly: true, enrollmentRollOnly: true }).then(
      (data) => { if (active) { setRoster({ data }); setMustReconcile(false); } },
      (error: unknown) => { if (active) setRoster(readError(error)); },
    );
    return () => { active = false; };
  }, [client, schoolId, academicYearId, classId, sectionId, refresh]);

  function reloadRoster() {
    setRoster(undefined);
    setRefresh((count) => count + 1);
  }

  async function admitStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || saveInFlight.current || mustReconcile || !roster?.data) return;

    const controller = new AbortController(); operation.current = controller;
    saveInFlight.current = true;
    onBusyChange(true);
    setStatus(undefined);
    try {
      await admitRosterStudent(client, { schoolId, academicYearId, classId, sectionId }, {
        admissionNumber, firstName, lastName,
        ...(dateOfBirth ? { dateOfBirth } : {}), ...(registeredMobile.trim() ? { registeredMobile } : {}),
      }, { userId, signal: controller.signal });
      if (controller.signal.aborted) return;
      setAdmissionNumber("");
      setFirstName("");
      setLastName("");
      setDateOfBirth("");
      setRegisteredMobile("");
      setRosterNotice("Student admitted and enrolled.");
      setAdmitOpen(false);
      reloadRoster();
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      setMustReconcile(!(error instanceof RosterWriteError) || error.code === "unconfirmed");
      setStatus({ message: readError(error).error, error: true });
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) { saveInFlight.current = false; onBusyChange(false); }
    }
  }

  const classRoster = (
    <section className="card space-y-4 p-4" aria-label="Current class roster">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Current class roster</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy || !roster} onClick={reloadRoster}>Reload roster</button>
          <button type="button" className={button} aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setImportOpen(true); }}>
            <Upload size={17} aria-hidden="true" /> Import students from CSV
          </button>
        </div>
      </div>
      {mustReconcile && !admitOpen && <p className="text-sm leading-6 muted">{reconcileNote}</p>}
      {!roster ? <LoadingState variant="table" className="text-sm muted">Loading roster…</LoadingState>
        : !roster.data ? <p role="alert" className="text-sm text-danger">{roster.error}</p>
        : !roster.data.length ? <p className="empty-state">No active students are enrolled in this section.</p>
        : <ul className="divide-y divide-[var(--border)]">
            {roster.data.map((student) => <li key={student.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 break-words py-3 text-sm">
              <div>
                <p className="font-semibold">{studentName(student)}</p>
                <p className="muted">{student.admission_no}</p>
              </div>
              {view === "students" && <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} aria-label={`Edit details for ${studentName(student)}`}
                  aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setDetailsStudent(student); }}
                  className="btn btn-ghost btn-sm">Edit details</button>
                <button type="button" disabled={busy} aria-label={`Change placement for ${studentName(student)}`}
                  aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setPlacementStudent(student); }}
                  className="btn btn-ghost btn-sm">Change placement</button>
                <button type="button" disabled={busy} aria-label={`Withdraw ${studentName(student)}`}
                  aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setWithdrawalStudent(student); }}
                  className="btn btn-ghost btn-sm text-[var(--danger)]">Withdraw</button>
              </div>}
            </li>)}
          </ul>}
      <Link href="/modules/guardian-invitations" className="btn btn-ghost btn-sm">
        Open guardian invitations
      </Link>
    </section>
  );

  return (
    <>
      {headerActions && createPortal(
        <button type="button" className="btn btn-primary" aria-haspopup="dialog" disabled={busy || mustReconcile}
          onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setAdmitOpen(true); }}>
          <UserPlus size={17} aria-hidden="true" /> {view === "students" ? "Add student" : "Admit a student"}
        </button>, headerActions,
      )}
      {view === "students" && <WorkspaceTabs id="class-roster" label="Student roster" tabs={tabs} value={tab} onChange={setTab} disabled={busy} />}
      {rosterNotice && <p role="status" className="notice notice-success">{rosterNotice}</p>}
      {view === "students" ? <WorkspaceTabPanel group="class-roster" tab="roster" activeTab={tab}>
        {classRoster}
      </WorkspaceTabPanel> : classRoster}

      <WorkspaceDialog open={admitOpen} title="Admit a student" locked={busy} onClose={() => setAdmitOpen(false)}>
        <form className="space-y-4" onSubmit={(event) => void admitStudent(event)}>
          <fieldset className="grid gap-4 sm:grid-cols-2" disabled={busy || mustReconcile || !roster?.data}>
            <label className={label}>
              <span>Admission number</span>
              <input className="field" data-dialog-autofocus value={admissionNumber} maxLength={64} required
                onChange={(event) => setAdmissionNumber(event.target.value)} />
            </label>
            <label className={label}>
              <span>First name</span>
              <input className="field" value={firstName} maxLength={100} required
                onChange={(event) => setFirstName(event.target.value)} />
            </label>
            <label className={label}>
              <span>Last name (optional)</span>
              <input className="field" value={lastName} maxLength={100}
                onChange={(event) => setLastName(event.target.value)} />
            </label>
            <label className={label}>
              <span>Date of birth (optional)</span>
              <input className="field" type="date" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} />
            </label>
            <label className={label}>
              <span>Registered mobile (optional)</span>
              <input className="field" type="tel" inputMode="tel" value={registeredMobile} maxLength={20} placeholder="10 digit mobile number"
                onChange={(event) => setRegisteredMobile(event.target.value)} />
            </label>
          </fieldset>
          <p className="text-sm muted">The pupil needs a date of birth and registered mobile to activate a Student account. You can add them later with Edit details.</p>
          <button type="submit" className="btn btn-primary"
            disabled={busy || mustReconcile || !roster?.data || !admissionNumber.trim() || !firstName.trim()}>
            {busy ? "Saving…" : "Admit student"}
          </button>
          {status && <p role={status.error ? "alert" : "status"}
            className={status.error ? "text-sm text-danger" : "text-sm"}>
            {status.message}
          </p>}
          {mustReconcile && <p className="text-sm leading-6 muted">{reconcileNote}</p>}
        </form>
      </WorkspaceDialog>

      <WorkspaceDialog open={importOpen} title="Import students from CSV" locked={importBusy} wide onClose={() => setImportOpen(false)}>
        <StudentRosterImport client={client} ownerUserId={userId} context={{ schoolId, academicYearId, classId, sectionId }}
          disabled={busy || mustReconcile || !roster?.data} onBusyChange={importBusyChange} onImported={reloadRoster} />
      </WorkspaceDialog>

      {view === "students" && <>
        <WorkspaceTabPanel group="class-roster" tab="placements" activeTab={tab} className="space-y-4">
          {setup.years.some((year) => !year.is_current && year.start_date > setup.year.end_date) &&
            <button type="button" className={button} aria-haspopup="dialog" disabled={busy || !roster?.data?.length}
              onClick={(event) => { event.currentTarget.focus(); setRosterNotice(""); setPromoting(true); }}>Promote this section</button>}
          <StudentPlacementHistory client={client} context={{ schoolId, academicYearId, classId, sectionId }}
            years={setup.years.filter((year) => year.start_date <= setup.year.start_date)} revision={refresh} />
        </WorkspaceTabPanel>
        <WorkspaceTabPanel group="class-roster" tab="withdrawals" activeTab={tab}>
          <StudentWithdrawalHistory client={client} context={{ schoolId, academicYearId, classId, sectionId }}
            currentAcademicYearId={setup.year.id} revision={refresh}
            busy={busy} onBusyChange={onBusyChange}
            onReinstated={(record) => { setRosterNotice(`${record.student_name} was reinstated.`); reloadRoster(); }} />
        </WorkspaceTabPanel>
      </>}
      {placementStudent && (
        <StudentPlacementDialog client={client} source={{ schoolId, academicYearId, classId, sectionId }}
          currentYear={setup.year} years={setup.years} classes={setup.classes} sections={setup.sections} student={placementStudent}
          onClose={() => setPlacementStudent(undefined)} onBusyChange={onBusyChange}
          onPlaced={(kind) => {
            const name = studentName(placementStudent);
            setRosterNotice(kind === "move"
              ? `${name} moved to the destination roster.`
              : `Promotion prepared for ${name}. Use Change placement to revise it before the destination year is activated.`);
            reloadRoster();
          }} />
      )}
      {promoting && roster?.data && (
        <SectionPromotionDialog client={client} source={{ schoolId, academicYearId, classId, sectionId }}
          currentYear={setup.year} years={setup.years} classes={setup.classes} sections={setup.sections} students={roster.data}
          onClose={() => setPromoting(false)} onBusyChange={onBusyChange}
          onStaged={({ staged, alreadyStaged }) => {
            setRosterNotice(`Promotion prepared for ${staged} student${staged === 1 ? "" : "s"}.${alreadyStaged
              ? ` ${alreadyStaged} already had a staged placement and kept it.` : ""} Use Change placement to revise one student before the destination year is activated.`);
            reloadRoster();
          }} />
      )}
      {detailsStudent && (
        <StudentDetailsDialog client={client} userId={userId} schoolId={schoolId} student={detailsStudent}
          onClose={() => setDetailsStudent(undefined)} onBusyChange={onBusyChange}
          onSaved={() => { setRosterNotice(`Details saved for ${studentName(detailsStudent)}.`); reloadRoster(); }} />
      )}
      {withdrawalStudent && (
        <StudentWithdrawalDialog client={client} context={{ schoolId, academicYearId, classId, sectionId }} student={withdrawalStudent}
          onClose={() => setWithdrawalStudent(undefined)} onBusyChange={onBusyChange}
          onWithdrawn={() => { setRosterNotice(`${studentName(withdrawalStudent)} was withdrawn.`); reloadRoster(); }} />
      )}
    </>
  );
}
