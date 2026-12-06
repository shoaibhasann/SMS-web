"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AttendanceEditor } from "@/components/academic/attendance-editor";
import { AttendanceClassBadge, AttendanceClassPicker } from "@/components/academic/attendance-class-choice";
import { AttendanceCorrectionQueue } from "@/components/academic/attendance-correction-queue";
import { createClient } from "@/lib/supabase/client";
import { loadEffectiveAttendanceAssignments, type EffectiveAttendanceAssignment } from "@/lib/assignments/attendance-coverage";
import { hasAttendanceScope, useAttendanceAccessRevalidation } from "@/lib/assignments/use-attendance-access";
import type { AttendanceContext } from "@/lib/attendance/types";
import { plainRosterText } from "@/lib/students/roster";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { LoadingState } from "@/components/ui/skeleton";

const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatDate = (value: string) => dateFormat.format(new Date(`${value}T00:00:00Z`));
const registerTabs = [{ id: "register", label: "Register" }, { id: "student", label: "Student registration" }] as const;

type Register = {
  context: AttendanceContext;
  userId: string;
  teacherName: string;
  className: string;
  sectionName: string;
  assignment: EffectiveAttendanceAssignment;
};

export function TeacherAttendanceRegister() {
  const [client] = useState(createClient);
  const [register, setRegister] = useState<Register | null>(null);
  const [choices, setChoices] = useState<EffectiveAttendanceAssignment[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [accessRevision, setAccessRevision] = useState(0);
  const [accessLoaded, setAccessLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  // null = the editor has not reported yet: controls stay disabled, but a failed access check fails closed.
  const [editorLock, setAttendanceLocked] = useState<boolean | null>(null);
  const attendanceLocked = editorLock !== false;
  const [rosterVersion, setRosterVersion] = useState(0);
  const [showRequests, setShowRequests] = useState(false);
  const [requestRevision, setRequestRevision] = useState(0);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [registerTab, setRegisterTab] = useState<(typeof registerTabs)[number]["id"]>("register");
  const registerTabsId = useId();
  const [studentName, setStudentName] = useState("");
  const [registering, setRegistering] = useState(false);
  const [registrationMessage, setRegistrationMessage] = useState<{ text: string; error?: boolean }>();
  const registrationInFlight = useRef(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error("Please sign in to open your attendance register.");
      const { data: teacher, error: teacherError } = await client.from("teachers")
        .select("id,school_id,full_name").eq("profile_id", user.id).maybeSingle();
      if (teacherError) throw teacherError;
      if (!teacher) throw new Error("A teacher profile is not linked to this account.");
      const { data: year, error: yearError } = await client.from("academic_years")
        .select("id").eq("school_id", teacher.school_id).eq("is_current", true).maybeSingle();
      if (yearError) throw yearError;
      if (!year) throw new Error("No current academic year is configured. Ask the school administrator.");
      const available = (await loadEffectiveAttendanceAssignments(client)).filter((item) => item.academic_year_id === year.id);
      if (!active) return;
      setChoices(available);
      setAccessLoaded(true);
      const assignment = available.find((item) => item.id === selectedId) ?? available[0];
      if (!assignment) throw new Error("An assigned class teacher section is required. Ask the school administrator.");
      if (active) setRegister({
        userId: user.id,
        teacherName: teacher.full_name || user.email || "Teacher",
        context: { schoolId: teacher.school_id, academicYearId: year.id, classId: assignment.class_id, sectionId: assignment.section_id },
        className: assignment.class_name,
        sectionName: assignment.section_name,
        assignment,
      });
    }
    load().catch((error: unknown) => {
      if (active) setLoadError(error instanceof Error ? error.message : "Attendance register could not be loaded.");
    });
    return () => { active = false; };
  }, [client, selectedId, accessRevision]);

  function refreshAccess() {
    setLoadError(""); setRegister(null); setRegistrationOpen(false); setAttendanceLocked(null);
    setAccessLoaded(false); setAccessRevision((value) => value + 1);
  }

  function openRegister(id: string) {
    setSelectedId(id); setRegister(null); setLoadError(""); setAttendanceLocked(null);
    setRegistrationOpen(false); setStudentName(""); setRegistrationMessage(undefined);
  }

  const accessUnverified = useAttendanceAccessRevalidation({ client, enabled: accessLoaded, assignments: choices,
    onChanged: (current) => {
      // Keep the open register (and its draft) when only other scopes changed.
      const year = register?.context.academicYearId;
      if (register && hasAttendanceScope(current, register.assignment)) setChoices(current.filter((item) => item.academic_year_id === year));
      else refreshAccess();
    },
  });

  const mayRegister = Boolean(register && !register.assignment.coverage_id && choices.filter((item) => !item.coverage_id).length === 1);

  async function registerStudent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = plainRosterText(studentName);
    if (!register || !mayRegister || !name || registrationInFlight.current || attendanceLocked) return;
    registrationInFlight.current = true;
    setRegistering(true);
    setRegistrationMessage(undefined);
    try {
      const { error } = await client.rpc("register_student_for_class_teacher", { p_full_name: name });
      if (error) throw error;
      setRosterVersion((value) => value + 1);
      setRegistrationOpen(false);
      setStudentName("");
      setRegistrationMessage({ text: `${name} registered. Reloading the class register.` });
    } catch (error: unknown) {
      setRegistrationMessage({ text: error instanceof Error ? error.message : "Student could not be registered. Check the register before retrying.", error: true });
    } finally {
      registrationInFlight.current = false;
      setRegistering(false);
    }
  }

  if (loadError) return <div className="space-y-3"><p role="alert" className="notice notice-error">{loadError}</p>
    <button type="button" className="btn btn-secondary" onClick={refreshAccess}>Refresh attendance access</button></div>;
  if (!register) return <LoadingState variant="table" className="text-sm muted">Loading your attendance register…</LoadingState>;

  const showRegistration = registrationOpen && mayRegister;
  const feedback = registrationMessage && <p role="status" className={`notice ${registrationMessage.error ? "notice-error" : "notice-success"}`}>{registrationMessage.text}</p>;
  return (
    <div className="min-w-0 space-y-5">
      <header className="page-header">
        <div>
          <h1 className="page-title">Attendance register</h1>
          <p className="page-description">{register.teacherName}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={attendanceLocked || registering} className="btn btn-secondary" onClick={refreshAccess}>Refresh attendance access</button>
          {mayRegister && <button type="button" aria-expanded={showRegistration}
            aria-controls={showRegistration ? `${registerTabsId}-panel-student` : undefined} onClick={() => {
            setRegistrationOpen(!registrationOpen);
            setRegisterTab(registrationOpen ? "register" : "student");
          }} disabled={attendanceLocked || registering} className={`btn ${registrationOpen ? "btn-secondary" : "btn-primary"}`}>{registrationOpen ? "Cancel registration" : "Register Student"}</button>}
        </div>
      </header>
      <div className="space-y-2">
        <AttendanceClassBadge label={`${register.className} / ${register.sectionName}`} coverage={Boolean(register.assignment.coverage_id)} />
        {register.assignment.coverage_id && <p className="text-[13px] font-semibold text-[var(--primary)]">Temporary attendance coverage · {register.assignment.starts_on && formatDate(register.assignment.starts_on)} through {register.assignment.ends_on && formatDate(register.assignment.ends_on)} IST</p>}
      </div>
      {accessUnverified && <p role="status" className="notice notice-warning">Attendance access could not be re-checked. Your register is kept and we will try again shortly.</p>}
      {choices.length > 1 && <section className="space-y-2" aria-label="Your registers">
        <p className="text-sm font-semibold">You can mark attendance for {choices.length} classes</p>
        <AttendanceClassPicker value={register.assignment.id} disabled={attendanceLocked || registering} onChange={openRegister}
          options={choices.map((item) => ({ id: item.id, label: `${item.class_name} / ${item.section_name}`, coverage: Boolean(item.coverage_id) }))} />
      </section>}
      {showRegistration && <WorkspaceTabs id={registerTabsId} label="Attendance workspace" tabs={registerTabs} value={registerTab} onChange={setRegisterTab} />}
      {showRegistration && (
        <WorkspaceTabPanel group={registerTabsId} tab="student" activeTab={registerTab} className="space-y-3">
          <form onSubmit={registerStudent} className="card space-y-4 p-4 sm:p-5">
            <label className="block max-w-lg space-y-1.5 text-sm font-semibold">Student name
              <input required value={studentName} onChange={(event) => setStudentName(event.target.value)} disabled={registering || attendanceLocked} className="field" />
            </label>
            <p className="text-[13px] muted">Save or discard attendance edits before registering a student.</p>
            <div className="flex justify-end"><button disabled={registering || attendanceLocked || !studentName.trim()} className="btn btn-primary">{registering ? "Registering…" : "Register Student"}</button></div>
          </form>
          {registering && <p role="status" className="text-[13px] muted">Registering student…</p>}
          {feedback}
        </WorkspaceTabPanel>
      )}
      {!showRegistration && feedback}
      <div role={showRegistration ? "tabpanel" : undefined} id={`${registerTabsId}-panel-register`}
        aria-labelledby={showRegistration ? `${registerTabsId}-tab-register` : undefined} tabIndex={showRegistration ? 0 : undefined}
        hidden={showRegistration && registerTab !== "register"} className="space-y-4">
        <div className="card p-3 sm:p-5">
          <fieldset disabled={registering}>
            <AttendanceEditor context={register.context} userId={register.userId} rosterVersion={rosterVersion}
              onLockChange={setAttendanceLocked}
              reviewOnlyHistory={Boolean(register.assignment.coverage_id)}
              dateLimits={register.assignment.coverage_id && register.assignment.starts_on && register.assignment.ends_on
                ? { start: register.assignment.starts_on, end: register.assignment.ends_on } : undefined} onCorrectionRequested={() => {
                setRequestRevision((value) => value + 1);
                setShowRequests(true);
              }} />
          </fieldset>
        </div>
        {!register.assignment.coverage_id && <button type="button" aria-expanded={showRequests} onClick={() => setShowRequests((value) => !value)} className="btn btn-secondary">
          {showRequests ? "Hide my correction requests" : "Show my correction requests"}
        </button>}
        {showRequests && !register.assignment.coverage_id && <AttendanceCorrectionQueue client={client} schoolId={register.context.schoolId}
          userId={register.userId} own revision={requestRevision} />}
      </div>
    </div>
  );
}
