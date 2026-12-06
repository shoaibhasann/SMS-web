"use client";

import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { StudentHomeworkSubmission } from "@/components/academic/homework-submission";
import { LoadingState } from "@/components/ui/skeleton";
import { familyNotificationsHref, loadFamilyHomework, type FamilyNotificationRole } from "@/lib/notifications/family";
import { createClient } from "@/lib/supabase/client";

type Props = { activityId: string; role: FamilyNotificationRole; userId: string };
type Homework = NonNullable<Awaited<ReturnType<typeof loadFamilyHomework>>>;
type Result = { homework: Homework | null } | { error: string };

const activityIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unavailable = "This homework is no longer available.";
const dateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata",
});

export function FamilyHomeworkDetail({ activityId, role, userId }: Props) {
  const id = activityId.toLowerCase();
  return <HomeworkDetail key={`${role}:${userId}:${id}`} activityId={id} role={role} userId={userId} />;
}

function HomeworkDetail({ activityId, role, userId }: Props) {
  const [client] = useState(createClient);
  const [response, setResponse] = useState<{ attempt: number; result: Result }>();
  const [attempt, setAttempt] = useState(0);
  const [sessionChanged, setSessionChanged] = useState(false);
  const validId = activityIdPattern.test(activityId);
  const result = response?.result;
  const refreshing = response?.attempt !== attempt;

  useEffect(() => {
    if (!validId || sessionChanged) return;
    const controller = new AbortController();
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      // Every Refresh re-subscribes, and auth-js replays INITIAL_SESSION (null while an expired token renews) to it.
      if (event === "INITIAL_SESSION") return;
      if (!controller.signal.aborted && session?.user.id !== userId) {
        controller.abort();
        setSessionChanged(true);
      }
    });

    async function load() {
      try {
        const homework = await loadFamilyHomework(client, { id: activityId, userId, role }, controller.signal);
        if (!controller.signal.aborted) {
          setResponse({ attempt, result: { homework: homework?.id === activityId ? homework : null } });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResponse({ attempt, result: { error: "Homework could not be loaded. Refresh to try again." } });
        }
      }
    }
    if (!controller.signal.aborted) void load();
    return () => {
      controller.abort();
      subscription.unsubscribe();
    };
  }, [activityId, attempt, client, role, sessionChanged, userId, validId]);

  return (
    <div className="space-y-6">
      <header className="page-header">
        <div>
          <h1 className="page-title">Homework</h1>
          <p className="page-description">{role === "parent" ? "Review your child’s homework and due date." : "Review your homework and submit your work."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={familyNotificationsHref(role)} className="btn btn-secondary">
            <ArrowLeft size={16} aria-hidden="true" /> Back to notifications
          </Link>
          {validId && !sessionChanged && (
            <button type="button" aria-label="Refresh homework" disabled={refreshing}
              onClick={() => setAttempt((value) => value + 1)} className="btn btn-ghost">
              <RefreshCw size={15} aria-hidden="true" className={refreshing ? "motion-safe:animate-spin" : undefined} />
              {refreshing && result ? "Refreshing…" : "Refresh"}
            </button>
          )}
        </div>
      </header>
      <section className="card min-w-0 overflow-hidden" aria-label="Requested homework" aria-busy={validId && !sessionChanged && refreshing}>
        {sessionChanged ? <p role="alert" className="notice notice-error m-4">Your sign-in changed. Reopen this homework from Notifications.</p>
          : !validId ? <p className="empty-state m-4">{unavailable}</p>
            : !result ? <LoadingState variant="form" label="Loading homework…" className="p-5" />
              : "error" in result ? <div className="space-y-3 p-5"><p role="alert" className="text-sm text-danger">{result.error}</p>
                <button type="button" className="btn btn-secondary" disabled={refreshing} onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>
                : result.homework ? <HomeworkArticle homework={result.homework} role={role} userId={userId} />
                  : <p className="empty-state m-4">{unavailable}</p>}
      </section>
    </div>
  );
}

function HomeworkArticle({ homework, role, userId }: { homework: Homework; role: FamilyNotificationRole; userId: string }) {
  const { academic_year_id, class_id, school_id, section_id, student_id, subject_id } = homework;
  return (
    <article className="min-w-0 space-y-5 break-words p-4 sm:p-6">
      <h2 className="text-xl font-semibold">{homework.title}</h2>
      <dl className="flex flex-wrap items-start gap-x-6 gap-y-3 rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-4">
        {homework.due_date && <div><dt className="text-[13px] font-semibold muted">Due</dt><dd className="font-semibold tabular-nums">
          <time dateTime={homework.due_date}>{dateFormat.format(new Date(`${homework.due_date}T00:00:00Z`))}</time>
        </dd></div>}
        <div><dt className="text-[13px] font-semibold muted">Added</dt><dd className="tabular-nums">
          <time dateTime={homework.created_at}>{dateFormat.format(new Date(homework.created_at))}</time>
        </dd></div>
      </dl>
      {homework.description && <p className="whitespace-pre-wrap text-[15px] leading-6">{homework.description}</p>}
      {role === "student" && (
        school_id && academic_year_id && class_id && section_id && subject_id && student_id
          ? <StudentHomeworkSubmission key={`${userId}:${student_id}:${homework.id}`} userId={userId}
              maxMarks={homework.max_marks} scope={{
                schoolId: school_id, academicYearId: academic_year_id, classId: class_id,
                sectionId: section_id, subjectId: subject_id, activityId: homework.id, studentId: student_id,
              }} />
          : <p className="text-sm muted">Submissions are unavailable for this homework.</p>
      )}
    </article>
  );
}
