"use client";

import Link from "next/link";
import { guardianContactPath } from "@/lib/auth/redirect";
import { GuardianAttendanceAlerts } from "@/components/family/guardian-attendance-alerts";
import { OfficialAttendanceSummary } from "@/components/family/official-attendance-summary";
import { useEffect, useId, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  loadFamilyAttendance,
  loadFamilyStudents,
  rememberFamilyChild,
  restoreFamilyChild,
  type FamilyStudent,
} from "@/lib/attendance/family";
import { attendanceLabels, studentName } from "@/lib/attendance/types";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { LoadingState } from "@/components/ui/skeleton";

const pageSize = 30;
const dateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const buttonClass = "btn btn-secondary";
const attendanceTabs = [{ id: "records", label: "Attendance records" }, { id: "alerts", label: "Alerts" }] as const;
type FamilyRole = "student" | "parent";
type Client = ReturnType<typeof createClient>;
type History = Awaited<ReturnType<typeof loadFamilyAttendance>>;

export function FamilyAttendanceRegister({ role, userId, initialChildId }: {
  role: FamilyRole;
  userId: string;
  initialChildId?: string;
}) {
  const [client] = useState(createClient);
  const [tab, setTab] = useState<(typeof attendanceTabs)[number]["id"]>("records");
  const tabId = useId();
  const [students, setStudents] = useState<FamilyStudent[]>();
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const student = students?.find((item) => item.id === selectedId);

  useEffect(() => {
    let active = true;
    loadFamilyStudents(client, role, userId).then((linked) => {
      if (!active) return;
      setStudents(linked);
      const requestedChild = linked.find((item) => item.id === initialChildId);
      setSelectedId(role === "parent"
        ? requestedChild?.id ?? restoreFamilyChild(userId, linked)
        : linked[0]?.id ?? "");
    }, (reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Attendance access could not be loaded.");
    });
    return () => { active = false; };
  }, [attempt, client, initialChildId, role, userId]);

  function selectChild(id: string) {
    if (!students?.some((item) => item.id === id)) return;
    setSelectedId(id);
    rememberFamilyChild(userId, id);
  }

  const records = <>
    {error ? (
      <section className="card space-y-3 p-4">
        <p role="alert" className="notice notice-error">{error}</p>
        <button type="button" className={buttonClass} onClick={() => {
          setError("");
          setAttempt((value) => value + 1);
        }}>Retry access check</button>
      </section>
    ) : !students ? <LoadingState variant="form" className="text-sm muted">Checking attendance access…</LoadingState>
      : !student ? (
        <p className="empty-state">{role === "parent"
          ? "No child is linked to this guardian account."
          : "No student profile is linked to this account."}</p>
      ) : (
        <>
          {role === "parent" && (
            <label className="block max-w-sm space-y-1.5 text-sm font-semibold">
              <span>Select child</span>
              <select value={selectedId} className="field" onChange={(event) => selectChild(event.target.value)}>
                {students.map((item) => <option key={item.id} value={item.id}>{studentName(item)} · {item.admission_no}</option>)}
              </select>
            </label>
          )}
          <OfficialAttendanceSummary client={client} userId={userId} student={student} role={role} showHistoryLink={false} />
          <StudentHistory key={`${student.school_id}:${student.id}`} client={client} student={student} />
        </>
      )}
  </>;
  return (
    <div className="min-w-0 space-y-5">
      <header className="page-header">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-description">{role === "parent" ? "Check your child’s attendance by date." : "Check your attendance by date."}</p>
        </div>
        {role === "parent" && <Link href={guardianContactPath} className="btn btn-secondary">Guardian contact settings</Link>}
      </header>
      {role === "parent" ? <>
        <WorkspaceTabs id={tabId} label="Attendance views" tabs={attendanceTabs} value={tab} onChange={setTab} />
        <WorkspaceTabPanel group={tabId} tab="records" activeTab={tab} className="space-y-5">{records}</WorkspaceTabPanel>
        <WorkspaceTabPanel group={tabId} tab="alerts" activeTab={tab}>
          <GuardianAttendanceAlerts key={userId} userId={userId} summary />
        </WorkspaceTabPanel>
      </> : records}
    </div>
  );
}

function StudentHistory({ client, student }: { client: Client; student: FamilyStudent }) {
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ page: number; attempt: number; history: History }>();
  const history = result?.page === page && result.attempt === attempt ? result.history : undefined;
  const offset = page * pageSize;

  useEffect(() => {
    let active = true;
    loadFamilyAttendance(client, student, { offset, limit: pageSize }).then((history) => {
      if (active) setResult({ page, attempt, history });
    }, () => {
      if (active) setResult({ page, attempt, history: { rows: [], count: 0, error: true } });
    });
    return () => { active = false; };
  }, [attempt, client, offset, page, student]);

  return (
    <section className="card overflow-hidden" aria-busy={!history}>
      <header className="panel-header">
        <div>
          <h2 className="section-title">Attendance history</h2>
          <p className="mt-1 text-sm muted">{studentName(student)} · {student.admission_no}</p>
          <p className="mt-1 text-[13px] leading-5 muted">Daily records across all academic years.</p>
        </div>
      </header>
      {!history ? <LoadingState variant="list" className="p-4 text-sm muted">Loading attendance…</LoadingState>
        : history.error ? (
          <div className="space-y-3 p-4">
            <p role="alert" className="notice notice-error">Attendance could not be loaded.</p>
            <button type="button" className={buttonClass} onClick={() => setAttempt((value) => value + 1)}>Retry history</button>
          </div>
        ) : history.rows.length ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Attendance history rows">
            <table aria-label="Attendance history" className="w-full text-left text-sm">
              <thead>
                <tr><th scope="col" className="px-4">Date</th><th scope="col" className="px-4">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {history.rows.map((row) => (
                  <tr key={row.attendance_date}>
                    <td className="px-4"><time dateTime={row.attendance_date}>{dateFormat.format(new Date(`${row.attendance_date}T00:00:00Z`))}</time></td>
                    <td className="px-4">
                      <span className={`badge ${row.status === "present" ? "text-success" : row.status === "absent" ? "text-danger" : row.status === "late" ? "text-warning" : ""}`}>
                        {attendanceLabels[row.status] ?? row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="empty-state m-4">{page ? "No attendance records on this page." : "No attendance records available."}</p>}
      {history && (page > 0 || history.count > pageSize) && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] p-4">
          <p className="text-sm muted">{history.rows.length
            ? `Showing ${offset + 1} to ${offset + history.rows.length} of ${history.count} records`
            : `Page ${page + 1}`}</p>
          <div className="flex gap-2">
            <button type="button" className={buttonClass} disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous</button>
            <button type="button" className={buttonClass} disabled={history.error || offset + pageSize >= history.count}
              onClick={() => setPage((value) => value + 1)}>Next</button>
          </div>
        </footer>
      )}
    </section>
  );
}
