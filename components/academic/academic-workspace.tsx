"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Save, Send } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import {
  activityTypes,
  getCurrentTeacherAssignments,
  getCurrentTeacherId,
  loadAcademicActivities,
  loadAcademicLogs,
  saveAcademicLog,
  type AcademicActivity,
  type AcademicLogRecord,
  type TeachingAssignment,
} from "@/lib/academic";
import { createClient } from "@/lib/supabase/client";
import { academicAuthoringError, canEditAcademicLog, matchesAcademicScope } from "@/lib/academic-permissions";
import { StudentHomeworkSubmission } from "@/components/academic/homework-submission";
import { useAcademicAssignmentRevalidation } from "@/lib/use-academic-access";
import { resolveUiRole, toUiRole, type UiRole } from "@/lib/auth/roles";
import { LoadingState } from "@/components/ui/skeleton";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { schoolDate } from "@/lib/attendance/types";

type EligibleClass = {
  class_id: string;
  section_id: string | null;
  academic_year_id: string;
  student_id?: string;
  student_name?: string;
};

type AcademicLabels = {
  classes: Record<string, string>;
  sections: Record<string, string>;
  subjects: Record<string, string>;
  teachers: Record<string, string>;
};

const emptyLabels: AcademicLabels = { classes: {}, sections: {}, subjects: {}, teachers: {} };
const logTabs = [
  { id: "work", label: "Saved work" },
  { id: "editor", label: "Log editor" },
  { id: "assignments", label: "Teaching assignments" },
] as const;

function displayDate(value: string) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function LogStatus({ status }: { status: string }) {
  return status === "published"
    ? <span className="inline-flex flex-wrap items-center gap-2"><span className="badge text-success">Published</span><span className="text-xs muted">Visible to students and guardians</span></span>
    : <span className="inline-flex flex-wrap items-center gap-2"><span className="badge text-warning">Draft</span><span className="text-xs muted">Visible only to teacher</span></span>;
}

type WorkspaceAbsence = { student: string; date: string; class_id: string; section_id: string };
type HistoryFilters = { yearId: string; date: string; classId: string; sectionId: string; subjectId: string; teacherId: string; status: string };
const initialHistoryFilters: HistoryFilters = { yearId: "current", date: "", classId: "all", sectionId: "all", subjectId: "all", teacherId: "all", status: "all" };
const moduleActivityTypes: Partial<Record<string, (typeof activityTypes)[number][0]>> = { classwork: "classwork", homework: "homework", assignments: "assignment", projects: "project", "study-material": "study_material" };

async function readAcademicWorkspace(history: HistoryFilters, module: string, role?: UiRole) {
  const supabase = createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!user) throw new Error("Please sign in to view academic work.");

  const { data: roleRows, error: roleError } = await supabase
    .from("user_roles")
    .select("role, school_id")
    .eq("user_id", user.id);
  if (roleError) throw roleError;
  // The route passes its verified (possibly guardian-scoped) role; never silently fall back to another role.
  const viewerRole = role ? (roleRows ?? []).some((row) => toUiRole(row.role) === role) ? role : null : resolveUiRole(roleRows ?? []);
  if (!viewerRole) throw new Error("No recognized role is assigned to this login.");
  const roleRow = roleRows?.find((row) => toUiRole(row.role) === viewerRole);

  let currentTeacherId = "";
  let currentTeacherSchoolId = "";
  let absences: WorkspaceAbsence[] = [];
  let classScope: EligibleClass[] = [];
  let loadedAssignments: TeachingAssignment[] = [];
  let logFilters: Parameters<typeof loadAcademicLogs>[0] = {};
  if (viewerRole === "teacher") {
    const id = await getCurrentTeacherId();
    if (!id) throw new Error("Teacher profile was not found for this login.");
    currentTeacherId = id;
    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .select("school_id")
      .eq("id", id)
      .single();
    if (teacherError) throw teacherError;
    currentTeacherSchoolId = teacher.school_id;
    const ownAssignments = await getCurrentTeacherAssignments({ currentYearOnly: true });
    loadedAssignments = ownAssignments;
    classScope = ownAssignments.map((assignment) => ({
      class_id: assignment.class_id,
      section_id: assignment.section_id,
      academic_year_id: assignment.academic_year_id,
    }));
    logFilters = { teacherId: id };
  } else if (viewerRole === "student") {
    const { data: student, error: studentError } = await supabase
      .from("students")
      .select("id,first_name,middle_name,last_name")
      .eq("profile_id", user.id)
      .maybeSingle();
    if (studentError) throw studentError;
    if (student) {
      const { data: enrollments, error: enrollmentError } = await supabase
        .from("enrollments")
        .select("class_id, section_id, academic_year_id")
        .eq("student_id", student.id)
        .eq("status", "active")
        .order("enrolled_at", { ascending: false });
      if (enrollmentError) throw enrollmentError;
      const studentName = [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" ");
      classScope = (enrollments ?? []).map((enrollment) => ({
        ...enrollment,
        student_id: student.id,
        student_name: studentName,
      })) as EligibleClass[];
    }
  } else if (viewerRole === "parent") {
    const { data: parent, error: parentError } = await supabase
      .from("parents")
      .select("id")
      .eq("profile_id", user.id)
      .maybeSingle();
    if (parentError) throw parentError;
    if (parent) {
      const { data: childLinks, error: linksError } = await supabase
        .from("student_parents")
        .select("student_id")
        .eq("parent_id", parent.id);
      if (linksError) throw linksError;
      const childIds = (childLinks ?? []).map((link) => link.student_id);
      if (childIds.length) {
        const { data: children, error: childrenError } = await supabase
          .from("students")
          .select("id,first_name,middle_name,last_name")
          .in("id", childIds);
        if (childrenError) throw childrenError;
        const childNames = new Map((children ?? []).map((child) => [
          child.id,
          [child.first_name, child.middle_name, child.last_name].filter(Boolean).join(" "),
        ]));
        const { data: enrollments, error: enrollmentError } = await supabase
          .from("enrollments")
          .select("student_id, class_id, section_id, academic_year_id")
          .in("student_id", childIds)
          .eq("status", "active");
        if (enrollmentError) throw enrollmentError;
        classScope = (enrollments ?? []).map((enrollment) => ({
          ...enrollment,
          student_name: childNames.get(enrollment.student_id) ?? "Student",
        })) as EligibleClass[];
      }
    }
  } else {
    logFilters = { schoolId: roleRow?.school_id ?? undefined };
  }

  const familyViewer = viewerRole === "student" || viewerRole === "parent";
  if (classScope.length && viewerRole !== "teacher") {
    logFilters = {
      ...logFilters,
      // Families keep same-year logs from a section the pupil left; RLS limits them to the placement on the log date.
      classIds: familyViewer ? undefined : [...new Set(classScope.map((entry) => entry.class_id))],
      status: familyViewer ? "published" : undefined,
    };
  }
  if ((viewerRole === "student" || viewerRole === "parent") && classScope.length === 0) {
    return { role: viewerRole, teacherId: currentTeacherId, schoolId: currentTeacherSchoolId, userId: user.id, studentId: viewerRole === "student" ? classScope[0]?.student_id ?? "" : "", assignments: loadedAssignments, logs: [], activities: [], labels: emptyLabels, absences: [], years: [] as { id: string; name: string; is_current: boolean }[] };
  }

  let yearQuery = supabase.from("academic_years").select("id,name,is_current").order("start_date", { ascending: false });
  const schoolId = currentTeacherSchoolId || roleRow?.school_id;
  if (schoolId) yearQuery = yearQuery.eq("school_id", schoolId);
  const { data: years, error: yearsError } = await yearQuery;
  if (yearsError) throw yearsError;
  if (history.yearId === "current") logFilters.academicYearIds = (years ?? []).filter((year) => year.is_current).map((year) => year.id);
  else if (history.yearId !== "all") logFilters.academicYearId = history.yearId;
  if (history.date) logFilters.logDate = history.date;
  if (history.classId !== "all") logFilters.classIds = logFilters.classIds && !logFilters.classIds.includes(history.classId) ? [] : [history.classId];
  if (history.sectionId !== "all") logFilters.sectionIds = [history.sectionId];
  if (history.subjectId !== "all") logFilters.subjectId = history.subjectId;
  if (history.teacherId !== "all" && viewerRole !== "teacher") logFilters.teacherId = history.teacherId;
  if ((history.status === "draft" || history.status === "published") && viewerRole !== "student" && viewerRole !== "parent") logFilters.status = history.status;
  const activityType = moduleActivityTypes[module];
  if (activityType) logFilters.activityType = activityType;

  const loadedLogs = await loadAcademicLogs(logFilters);
  const scopedLogs = classScope.length && viewerRole !== "teacher"
    ? loadedLogs.filter((log) => classScope.some((entry) =>
      entry.academic_year_id === log.academic_year_id && (familyViewer || (
        entry.class_id === log.class_id &&
        (!entry.section_id || !log.section_id || entry.section_id === log.section_id))),
    ))
    : loadedLogs;
  const loadedActivities = await loadAcademicActivities(scopedLogs.map((log) => log.id));
  const classIds = [...new Set(scopedLogs.map((log) => log.class_id))];
  const sectionIds = [...new Set(scopedLogs.map((log) => log.section_id).filter(Boolean))] as string[];
  const subjectIds = [...new Set(scopedLogs.map((log) => log.subject_id))];
  const teacherIds = [...new Set(scopedLogs.map((log) => log.teacher_id))];
  const [classesResult, sectionsResult, subjectsResult, teachersResult] = await Promise.all([
    classIds.length ? supabase.from("classes").select("id,name").in("id", classIds) : Promise.resolve({ data: [], error: null }),
    sectionIds.length ? supabase.from("sections").select("id,name").in("id", sectionIds) : Promise.resolve({ data: [], error: null }),
    subjectIds.length ? supabase.from("subjects").select("id,name").in("id", subjectIds) : Promise.resolve({ data: [], error: null }),
    teacherIds.length
      ? supabase.rpc("academic_teacher_labels", { p_teacher_ids: teacherIds })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (classesResult.error) throw classesResult.error;
  if (sectionsResult.error) throw sectionsResult.error;
  if (subjectsResult.error) throw subjectsResult.error;
  if (teachersResult.error) throw teachersResult.error;
  const labels: AcademicLabels = {
    classes: Object.fromEntries((classesResult.data ?? []).map((row: { id: string; name: string }) => [row.id, row.name])),
    sections: Object.fromEntries((sectionsResult.data ?? []).map((row: { id: string; name: string }) => [row.id, row.name])),
    subjects: Object.fromEntries((subjectsResult.data ?? []).map((row: { id: string; name: string }) => [row.id, row.name])),
    teachers: Object.fromEntries((teachersResult.data ?? []).map((row: { id: string; full_name: string | null }) => [
      row.id,
      row.full_name || "Teacher",
    ])),
  };

  if (viewerRole === "teacher" && ownAssignmentsHaveSections(classScope)) {
    const sectionIdsForTeacher = [...new Set(classScope.map((entry) => entry.section_id).filter(Boolean))] as string[];
    const academicYearIds = [...new Set(classScope.map((entry) => entry.academic_year_id))];
    const { data: attendanceRows, error: attendanceError } = await supabase
      .from("attendance")
      .select("student_id, attendance_date, section_id")
      .in("section_id", sectionIdsForTeacher)
      .in("academic_year_id", academicYearIds)
      .eq("status", "absent")
      .order("attendance_date", { ascending: false })
      .limit(100);
    if (attendanceError) throw attendanceError;
    const rows = attendanceRows ?? [];
    const studentIds = [...new Set(rows.map((row) => row.student_id))];
    const { data: students, error: studentsError } = studentIds.length
      ? await supabase.from("students").select("id,first_name,middle_name,last_name").in("id", studentIds)
      : { data: [], error: null };
    if (studentsError) throw studentsError;
    const studentNames = new Map((students ?? []).map((student: { id: string; first_name: string; middle_name: string | null; last_name: string | null }) => [
      student.id,
      [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
    ]));
    absences = rows.map((row) => ({
      student: studentNames.get(row.student_id) ?? "Student",
      date: row.attendance_date,
      class_id: classScope.find((entry) => entry.section_id === row.section_id)?.class_id ?? "",
      section_id: row.section_id,
    }));
  } else if (viewerRole === "student" || viewerRole === "parent") {
    const studentIds = [...new Set(classScope.map((entry) => entry.student_id).filter(Boolean))] as string[];
    const { data: attendanceRows, error: attendanceError } = studentIds.length
      ? await supabase
        .from("attendance")
        .select("student_id, attendance_date, section_id, academic_year_id")
        .in("student_id", studentIds)
        .eq("status", "absent")
        .order("attendance_date", { ascending: false })
        .limit(100)
      : { data: [], error: null };
    if (attendanceError) throw attendanceError;
    absences = (attendanceRows ?? []).flatMap((row) => {
      const enrolled = classScope.find((entry) =>
        entry.student_id === row.student_id &&
        entry.academic_year_id === row.academic_year_id &&
        entry.section_id === row.section_id,
      );
      return enrolled ? [{
        student: enrolled.student_name ?? "Student",
        date: row.attendance_date,
        class_id: enrolled.class_id,
        section_id: row.section_id,
      }] : [];
    });
  }
  return { role: viewerRole, teacherId: currentTeacherId, schoolId: currentTeacherSchoolId, userId: user.id, studentId: viewerRole === "student" ? classScope[0]?.student_id ?? "" : "", assignments: loadedAssignments, logs: scopedLogs, activities: loadedActivities, labels, absences, years: years ?? [] };
}

export function AcademicWorkspace({ module, role }: { module: string; role?: UiRole }) {
  return <AcademicWorkspaceView key={`${module}:${role ?? ""}`} module={module} scopedRole={role} />;
}

function AcademicWorkspaceView({ module, scopedRole }: { module: string; scopedRole?: UiRole }) {
  const loadVersion = useRef(0);
  const appliedEdit = useRef<string | null>(null);
  const historyFilters = useRef<HistoryFilters>(initialHistoryFilters);
  const focusEditor = useRef(false);
  const [activeTab, setActiveTab] = useState<(typeof logTabs)[number]["id"]>("work");
  const [role, setRole] = useState<UiRole | null>(null);
  const [teacherId, setTeacherId] = useState("");
  const [teacherSchoolId, setTeacherSchoolId] = useState("");
  const [userId, setUserId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [assignments, setAssignments] = useState<TeachingAssignment[]>([]);
  const [logs, setLogs] = useState<AcademicLogRecord[]>([]);
  const [activities, setActivities] = useState<AcademicActivity[]>([]);
  const [labels, setLabels] = useState<AcademicLabels>(emptyLabels);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState("");
  const [editingLogId, setEditingLogId] = useState("");
  const [editingSource, setEditingSource] = useState<{ log: AcademicLogRecord; activities: AcademicActivity[] } | null>(null);
  const [years, setYears] = useState<{ id: string; name: string; is_current: boolean }[]>([]);
  const [filterYear, setFilterYear] = useState("current");
  const [date, setDate] = useState(() => schoolDate());
  const [topic, setTopic] = useState("");
  const [summary, setSummary] = useState("");
  const [remark, setRemark] = useState("");
  const [activityValues, setActivityValues] = useState<Record<string, string>>({});
  const [filterClass, setFilterClass] = useState("all");
  const [filterSection, setFilterSection] = useState("all");
  const [filterSubject, setFilterSubject] = useState("all");
  const [filterTeacher, setFilterTeacher] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterDate, setFilterDate] = useState("");
  const [status, setStatus] = useState<"draft" | "published">("draft");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [absences, setAbsences] = useState<WorkspaceAbsence[]>([]);

  const selectedAssignment = useMemo(
    () => assignments.find((assignment) => assignment.id === selectedAssignmentId),
    [assignments, selectedAssignmentId],
  );

  const title = module === "class-logs"
    ? "Daily Academic Log"
    : module === "classwork"
      ? "Classwork"
    : module === "homework"
      ? "Homework"
      : module === "assignments"
        ? "Assignments"
        : module === "projects"
          ? "Projects"
          : module === "study-material"
            ? "Study Material"
            : "What You Missed";

  const loadWorkspace = useCallback(() => {
    const version = ++loadVersion.current;
    return readAcademicWorkspace(historyFilters.current, module, scopedRole).then((loaded) => {
      if (version !== loadVersion.current) return;
      setRole(loaded.role);
      setTeacherId(loaded.teacherId);
      setTeacherSchoolId(loaded.schoolId);
      setUserId(loaded.userId);
      setStudentId(loaded.studentId);
      setAssignments(loaded.assignments);
      setSelectedAssignmentId((selected) => loaded.assignments.some((item) => item.id === selected) ? selected : loaded.assignments[0]?.id || "");
      setLogs(loaded.logs);
      setActivities(loaded.activities);
      setLabels(loaded.labels);
      setAbsences(loaded.absences);
      setYears(loaded.years);
      const requestedLogId = typeof window === "undefined"
        ? null
        : new URLSearchParams(window.location.search).get("edit");
      if (loaded.role === "teacher" && module === "class-logs" && requestedLogId && appliedEdit.current !== requestedLogId) {
        const requestedLog = loaded.logs.find((log) => log.id === requestedLogId);
        if (requestedLog && canEditAcademicLog(loaded.assignments, loaded.teacherId, loaded.schoolId, requestedLog)) {
          appliedEdit.current = requestedLogId;
          focusEditor.current = true;
          setActiveTab("editor");
          setEditingLogId(requestedLog.id);
          setEditingSource({ log: requestedLog, activities: loaded.activities.filter((activity) => activity.class_log_id === requestedLog.id) });
          setDate(requestedLog.log_date);
          setTopic(requestedLog.topic ?? "");
          setSummary(requestedLog.summary ?? "");
          setRemark(requestedLog.teacher_remark ?? "");
          setStatus(requestedLog.status);
          setActivityValues(Object.fromEntries(
            loaded.activities
              .filter((activity) => activity.class_log_id === requestedLog.id)
              .map((activity) => [activity.activity_type, activity.title]),
          ));
          const assignment = loaded.assignments.find((item) =>
            matchesAcademicScope(item, requestedLog),
          );
          if (assignment) setSelectedAssignmentId(assignment.id);
        }
      }

    }).catch((error: unknown) => {
      if (version !== loadVersion.current) return;
      const errorFields = error && typeof error === "object"
        ? error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
        : {};
      console.error("Academic workspace load error:", {
        message: errorFields.message ?? (error instanceof Error ? error.message : String(error)),
        details: errorFields.details,
        hint: errorFields.hint,
        code: errorFields.code,
        error,
      });
      setErrorMessage(
        typeof errorFields.message === "string"
          ? errorFields.message
          : error instanceof Error
            ? error.message
            : "Academic work could not be loaded.",
      );
    }).finally(() => {
      if (version === loadVersion.current) setLoading(false);
    });
  }, [module, scopedRole]);

  useEffect(() => {
    void loadWorkspace();
    return () => { loadVersion.current += 1; };
  }, [loadWorkspace]);

  useEffect(() => {
    if (activeTab !== "editor" || !focusEditor.current) return;
    focusEditor.current = false;
    document.getElementById("academic-work-panel-editor")?.focus();
  }, [activeTab]);

  const visibleActivities = useMemo(() => {
    if (module === "classwork") return activities.filter((activity) => activity.activity_type === "classwork");
    if (module === "homework") return activities.filter((activity) => activity.activity_type === "homework");
    if (module === "assignments") return activities.filter((activity) => activity.activity_type === "assignment");
    if (module === "projects") return activities.filter((activity) => activity.activity_type === "project");
    if (module === "study-material") return activities.filter((activity) => activity.activity_type === "study_material");
    return activities;
  }, [activities, module]);

  const resetForm = () => {
    setEditingLogId("");
    setEditingSource(null);
    setTopic("");
    setSummary("");
    setRemark("");
    setActivityValues({});
    setStatus("draft");
  };

  const beginEdit = (log: AcademicLogRecord) => {
    if (role !== "teacher" || !canEditAcademicLog(assignments, teacherId, teacherSchoolId, log)) return;
    setEditingLogId(log.id);
    setEditingSource({ log, activities: activities.filter((activity) => activity.class_log_id === log.id) });
    setDate(log.log_date);
    setTopic(log.topic ?? "");
    setSummary(log.summary ?? "");
    setRemark(log.teacher_remark ?? "");
    setStatus(log.status);
    const ownActivities = activities.filter((activity) => activity.class_log_id === log.id);
    setActivityValues(Object.fromEntries(ownActivities.map((activity) => [activity.activity_type, activity.title])));
    const assignment = assignments.find((item) =>
      matchesAcademicScope(item, log),
    );
    if (assignment) setSelectedAssignmentId(assignment.id);
    focusEditor.current = true;
    setActiveTab("editor");
  };

  const deleteLog = async (log: AcademicLogRecord) => {
    if (!canEditAcademicLog(assignments, teacherId, teacherSchoolId, log) || saving) return;
    if (!window.confirm("Delete this Daily Academic Log and its related activities?")) return;
    setErrorMessage("");
    setMessage("");
    setSaving(true);
    try {
      const current = await getCurrentTeacherAssignments({ currentYearOnly: true });
      if (!canEditAcademicLog(current, teacherId, teacherSchoolId, log)) throw new Error("Your teaching assignment changed. Refresh before deleting this log.");
      const { data, error } = await createClient().from("class_logs").delete().eq("id", log.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This log was not deleted. Refresh to check your current teaching access.");
      if (editingLogId === log.id) resetForm();
      setMessage("Academic log deleted.");
      await loadWorkspace();
    } catch (error) {
      console.error("Academic log delete error:", error);
      setErrorMessage(academicAuthoringError(error, "Academic log could not be deleted."));
    } finally { setSaving(false); }
  };

  const save = async (publish: boolean) => {
    if (!selectedAssignment || !teacherId || !teacherSchoolId) {
      setErrorMessage("Select one of your assigned classes and subjects first.");
      return;
    }
    if (!date || !topic.trim() || !summary.trim()) {
      setErrorMessage("Date, Topic / Chapter, and What Was Taught are required.");
      return;
    }
    setSaving(true);
    setErrorMessage("");
    setMessage("");
    try {
      const current = await getCurrentTeacherAssignments({ currentYearOnly: true });
      if (!current.some((item) => item.teacher_id === teacherId && matchesAcademicScope(item, selectedAssignment))) {
        throw new Error("Your teaching assignment changed. Refresh before saving academic work.");
      }
      const source = editingLogId && editingSource?.log.id === editingLogId ? editingSource.log : undefined;
      if (editingLogId && (!source || !canEditAcademicLog(current, teacherId, teacherSchoolId, source))) throw new Error("This academic log is no longer editable from your workspace.");
      await saveAcademicLog({
        id: editingLogId || undefined,
        expected_updated_at: source?.updated_at,
        school_id: teacherSchoolId,
        academic_year_id: selectedAssignment.academic_year_id,
        log_date: date,
        class_id: selectedAssignment.class_id,
        section_id: selectedAssignment.section_id,
        subject_id: selectedAssignment.subject_id,
        topic,
        summary,
        teacher_remark: remark,
        activities: activityValues,
        existingActivities: editingSource?.activities ?? [],
        status: publish ? "published" : status,
      });
      if (publish) {
        setStatus("published");
        setMessage("Published. Visible to students and guardians.");
      } else {
        setStatus(status);
        setMessage(status === "published" ? "Published academic log updated." : "Draft saved. Visible only to you.");
      }
      // A page left open past midnight IST must not keep yesterday for the next new log.
      if (!editingLogId) setDate(schoolDate());
      resetForm();
      await loadWorkspace();
    } catch (error) {
      console.error("Academic log save error:", error);
      setErrorMessage(academicAuthoringError(error, "Academic log could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  const titleForLog = (log: AcademicLogRecord) => {
    const assignment = assignments.find((item) =>
      matchesAcademicScope(item, log),
    );
    return `${labels.classes[log.class_id] ?? assignment?.class_name ?? "Class"} · ${labels.sections[log.section_id] ?? assignment?.section_name ?? "Section"} · ${labels.subjects[log.subject_id] ?? assignment?.subject_name ?? "Subject"}`;
  };

  const logForActivity = (activity: AcademicActivity) => logs.find((log) => log.id === activity.class_log_id);
  const absencesWithWork = absences.filter((absence) =>
    logs.some((log) =>
      log.status === "published" &&
      log.log_date === absence.date &&
      log.class_id === absence.class_id &&
      log.section_id === absence.section_id,
    ),
  );
  const isTeacher = role === "teacher";
  const editingActivities = editingSource?.activities ?? [];
  const duplicateActivityTypes = new Set(activityTypes.filter(([type]) => editingActivities.filter((activity) => activity.activity_type === type).length > 1).map(([type]) => type));
  useAcademicAssignmentRevalidation({ enabled: isTeacher && !loading, assignments,
    onChanged: (next) => {
      // A kept draft must never be retargeted: loadWorkspace falls back to the first assignment when the selected one is gone.
      const kept = editingSource ? canEditAcademicLog(next, teacherId, teacherSchoolId, editingSource.log)
        : next.some((assignment) => assignment.id === selectedAssignmentId);
      setAssignments([]); setLogs([]); setActivities([]); setLoading(true);
      if (kept) {
        setErrorMessage(""); setMessage("Your teaching assignments were re-checked. Any unsaved draft is kept.");
      } else {
        resetForm(); setMessage("");
        setErrorMessage("Your teaching assignments changed. The workspace is refreshing its access.");
      }
      void loadWorkspace();
    },
  });
  const filteredLogs = module === "class-logs" ? logs.filter((log) =>
    (filterClass === "all" || log.class_id === filterClass) &&
    (filterSection === "all" || log.section_id === filterSection) &&
    (filterSubject === "all" || log.subject_id === filterSubject) &&
    (filterTeacher === "all" || log.teacher_id === filterTeacher) &&
    (filterStatus === "all" || log.status === filterStatus) &&
    (!filterDate || log.log_date === filterDate)
  ) : [];
  const isMissedView = module === "missed-activities";
  const canOpenEditor = isTeacher && module === "class-logs";
  const tabs = canOpenEditor ? logTabs : logTabs.filter((tab) => tab.id !== "editor");

  const savedWork = isMissedView ? (
    <section className="card p-5">
      <h2 className="section-title mb-4">Work from days you missed</h2>
      {loading ? <LoadingState variant="list" className="text-sm muted">Loading attendance and published work...</LoadingState> : absencesWithWork.length === 0 ? <p className="empty-state">No absences with published academic work were found.</p> : (
        <div className="space-y-4">
          {absencesWithWork.map((absence, index) => {
            const missedLogs = logs.filter((log) => log.status === "published" && log.log_date === absence.date && log.class_id === absence.class_id && log.section_id === absence.section_id);
            return <article key={`${absence.student}-${absence.date}-${absence.section_id}-${index}`} className="rounded-xl border border-[var(--border)] p-4"><div className="font-bold">{absence.student} · {displayDate(absence.date)}</div>{missedLogs.map((log) => <div key={log.id} className="mt-3 border-t border-[var(--border)] pt-3"><div className="text-sm font-semibold">{labels.subjects[log.subject_id] ?? "Subject"} · {log.topic}</div><p className="mt-1 text-sm muted">{log.summary}</p>{activities.filter((activity) => activity.class_log_id === log.id).map((activity) => <p key={activity.id} className="mt-2 text-sm"><b>{activity.activity_type.replaceAll("_", " ")}:</b> {activity.title}</p>)}{log.teacher_remark && <p className="mt-2 text-sm"><b>Teacher Remark:</b> {log.teacher_remark}</p>}</div>)}</article>;
          })}
        </div>
      )}
    </section>
  ) : module === "class-logs" ? (
    <section className="card overflow-hidden">
      <div className="border-b border-[var(--border)] p-5"><h2 className="font-bold">{isTeacher ? "My academic logs" : "Academic history"}</h2></div>
      {!isTeacher && <div className="grid gap-3 border-b border-[var(--border)] p-5 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block text-sm font-semibold">Class<select value={filterClass} onChange={(event) => setFilterClass(event.target.value)} className="field mt-2"><option value="all">All classes</option>{[...new Set(logs.map((log) => log.class_id))].map((id) => <option key={id} value={id}>{labels.classes[id] ?? id}</option>)}</select></label>
        <label className="block text-sm font-semibold">Section<select value={filterSection} onChange={(event) => setFilterSection(event.target.value)} className="field mt-2"><option value="all">All sections</option>{[...new Set(logs.map((log) => log.section_id).filter(Boolean))].map((id) => <option key={id} value={id}>{labels.sections[id] ?? id}</option>)}</select></label>
        <label className="block text-sm font-semibold">Subject<select value={filterSubject} onChange={(event) => setFilterSubject(event.target.value)} className="field mt-2"><option value="all">All subjects</option>{[...new Set(logs.map((log) => log.subject_id))].map((id) => <option key={id} value={id}>{labels.subjects[id] ?? id}</option>)}</select></label>
        <label className="block text-sm font-semibold">Teacher<select value={filterTeacher} onChange={(event) => setFilterTeacher(event.target.value)} className="field mt-2"><option value="all">All teachers</option>{[...new Set(logs.map((log) => log.teacher_id))].map((id) => <option key={id} value={id}>{labels.teachers[id] ?? "Teacher"}</option>)}</select></label>
        <label className="block text-sm font-semibold">Status<select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)} className="field mt-2"><option value="all">All statuses</option><option value="draft">Draft</option><option value="published">Published</option></select></label>
      </div>}
      {loading ? <LoadingState variant="table" className="p-5 text-sm muted">Loading complete academic history for the selected scope...</LoadingState> : filteredLogs.length === 0 ? <p className="empty-state m-4">No academic logs found.</p> : <div className="divide-y divide-[var(--border)]">{filteredLogs.map((log) => <article key={log.id} className="p-4 sm:p-5"><div className="flex min-w-0 flex-wrap items-start justify-between gap-3"><div className="min-w-0 break-words"><div className="text-xs muted">{displayDate(log.log_date)} · {titleForLog(log)}</div><h3 className="mt-1 font-bold">{log.topic}</h3><p className="mt-1 whitespace-pre-wrap text-sm muted">{log.summary}</p></div><div className="flex flex-wrap items-center gap-3"><LogStatus status={log.status} />{isTeacher && canEditAcademicLog(assignments, teacherId, teacherSchoolId, log) && <><button type="button" disabled={saving} onClick={() => beginEdit(log)} className="btn btn-ghost btn-sm">Edit source log</button><button type="button" disabled={saving} onClick={() => void deleteLog(log)} className="btn btn-ghost btn-sm text-danger">Delete</button></>}</div></div>{activities.filter((activity) => activity.class_log_id === log.id).map((activity) => <p key={activity.id} className="mt-2 text-sm"><b>{activity.activity_type.replaceAll("_", " ")}:</b> {activity.title}</p>)}{log.teacher_remark && <p className="mt-2 text-sm"><b>Teacher Remark:</b> {log.teacher_remark}</p>}</article>)}</div>}
    </section>
  ) : (
    <section className="card overflow-hidden">
      <div className="border-b border-[var(--border)] p-5"><h2 className="font-bold">{isTeacher ? `My ${title}` : title}</h2><p className="mt-1 text-sm muted">Activities from the daily academic log.</p></div>
      {loading ? <LoadingState variant="list" className="p-5 text-sm muted">Loading {title.toLowerCase()}...</LoadingState> : visibleActivities.length === 0 ? <p className="empty-state m-4">No {title.toLowerCase()} published yet.</p> : <div className="divide-y divide-[var(--border)]">{visibleActivities.map((activity) => {
        const log = logForActivity(activity);
        if (!log) return null;
        return <article key={activity.id} className="min-w-0 space-y-3 break-words p-4 sm:p-5"><div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="text-xs muted">{displayDate(log.log_date)} · {titleForLog(log)}</div><h3 className="mt-1 font-bold">{log.topic}</h3><p className="mt-2 whitespace-pre-wrap text-sm">{activity.title}</p>{activity.due_date && <p className="mt-1 text-xs muted">Due {displayDate(activity.due_date)}</p>}</div><div className="flex flex-wrap items-center gap-3"><LogStatus status={log.status} />{isTeacher && canEditAcademicLog(assignments, teacherId, teacherSchoolId, log) && <Link href={`/modules/class-logs?edit=${encodeURIComponent(log.id)}`} className="btn btn-ghost btn-sm">Edit source log</Link>}</div></div>{module === "homework" && role === "student" && studentId && userId && log.status === "published" && <StudentHomeworkSubmission key={`${userId}:${studentId}:${activity.id}`} userId={userId} maxMarks={activity.max_marks} scope={{ schoolId: log.school_id, academicYearId: log.academic_year_id, classId: log.class_id, sectionId: log.section_id, subjectId: log.subject_id, activityId: activity.id, studentId }} />}</article>;
      })}</div>}
    </section>
  );

  if (!role) {
    return (
      <main className="min-h-screen bg-[var(--bg)] p-6">
        <div className="mx-auto max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          {loading ? (
            <LoadingState variant="list" className="text-sm muted">Loading your academic workspace...</LoadingState>
          ) : (
            <>
              <h1 className="page-title">Academic workspace could not load</h1>
              <p role="alert" className="mt-2 text-sm text-danger">{errorMessage}</p>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <AppShell role={role}>
      <div className="space-y-6">
        <header className="page-header">
          <div>
            <h1 className="page-title">{title}</h1>
            <p className="page-description">
              {canOpenEditor ? "Record lessons and share class work with students and guardians."
                : isTeacher ? "Review work and edit it from the original academic log."
                  : "Browse lessons and activities shared by your school."}
            </p>
          </div>
          {isTeacher && <div className="flex flex-wrap gap-2">
            <Link href="/modules/teacher-assignments" aria-label="View Teaching Assignments" className="btn btn-secondary">
              View teaching assignments
            </Link>
            <button type="button" disabled={saving || loading} onClick={() => { setLoading(true); setLogs([]); setActivities([]); resetForm(); setMessage(""); setErrorMessage(""); void loadWorkspace(); }} className="btn btn-ghost">Refresh teaching access</button>
            {canOpenEditor && <button type="button" className="btn btn-primary" disabled={saving || activeTab === "editor"} onClick={() => {
              focusEditor.current = true;
              setActiveTab("editor");
            }}>Open log editor</button>}
          </div>}
        </header>

        {message && <div className="notice notice-success text-success">{message}</div>}
        {errorMessage && <div role="alert" className="notice notice-error text-danger">{errorMessage}</div>}

        {isTeacher && <WorkspaceTabs id="academic-work" label="Academic workspace" tabs={tabs} value={activeTab} onChange={setActiveTab} disabled={saving} />}
        <section hidden={isTeacher && activeTab === "assignments"} className="card p-4" aria-label="Academic history scope">
          <div className="flex flex-wrap items-end gap-3">
          <label className="w-full min-w-0 text-sm font-semibold sm:max-w-52">History year<select value={filterYear} onChange={(event) => setFilterYear(event.target.value)} className="field mt-2"><option value="current">Current year</option><option value="all">All available years</option>{years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}</select></label>
          <label className="w-full min-w-0 text-sm font-semibold sm:max-w-52">History date<input type="date" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} className="field mt-2" /></label>
          <button type="button" disabled={saving || loading} onClick={() => {
            historyFilters.current = { yearId: filterYear, date: filterDate, classId: filterClass, sectionId: filterSection, subjectId: filterSubject, teacherId: filterTeacher, status: filterStatus };
            setLoading(true); setLogs([]); setActivities([]); setErrorMessage(""); void loadWorkspace();
          }} className="btn btn-secondary">Apply history filters</button>
          <button type="button" disabled={saving || loading} onClick={() => {
            historyFilters.current = initialHistoryFilters;
            setFilterYear("current"); setFilterDate(""); setFilterClass("all"); setFilterSection("all"); setFilterSubject("all"); setFilterTeacher("all"); setFilterStatus("all");
            setLoading(true); setLogs([]); setActivities([]); setErrorMessage(""); void loadWorkspace();
          }} className="btn btn-ghost">Clear history filters</button>
          </div>
          <p className="mt-3 text-[13px] muted">Apply filters to find matching work.{canOpenEditor && " Your draft stays open."}</p>
        </section>

        {isTeacher && <WorkspaceTabPanel group="academic-work" tab="assignments" activeTab={activeTab}>
          <section className="card space-y-4 p-4 sm:p-5">
            <h2 className="section-title">My teaching assignments</h2>
            {assignments.length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {assignments.map((assignment) => (
                  <button
                    key={assignment.id}
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setSelectedAssignmentId(assignment.id);
                      if (editingLogId) resetForm();
                    }}
                    aria-pressed={selectedAssignmentId === assignment.id}
                    className="min-w-0 break-words rounded-[var(--radius-sm)] border border-[var(--border)] p-4 text-left hover:bg-[var(--surface-2)] aria-pressed:border-[var(--primary)] aria-pressed:bg-[var(--primary-soft)]"
                  >
                    <div className="text-xs muted">{assignment.class_name}, {assignment.section_name}</div>
                    <div className="mt-1 font-bold">{assignment.subject_name}</div>
                    {assignment.is_class_teacher && <div className="badge mt-2 text-success">Class teacher</div>}
                  </button>
                ))}
              </div>
            ) : <p className="empty-state">No teaching assignments found.</p>}
          </section>
        </WorkspaceTabPanel>}

        {canOpenEditor && <WorkspaceTabPanel group="academic-work" tab="editor" activeTab={activeTab}>
          <section className="card p-4 sm:p-5">
            <fieldset disabled={saving} aria-label="Academic log editor">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="section-title">{editingLogId ? "Edit daily academic log" : "Create daily academic log"}</h2>
              {editingLogId && <button type="button" aria-label="New Log / Cancel" onClick={resetForm} className="btn btn-ghost">New log / cancel</button>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label><span className="mb-2 block text-sm font-semibold">Date</span><input type="date" disabled={Boolean(editingLogId) || saving} value={date} onChange={(event) => setDate(event.target.value)} className="field" /></label>
              <label><span className="mb-2 block text-sm font-semibold">Class / Section / Subject</span><select disabled={Boolean(editingLogId) || saving} value={selectedAssignmentId} onChange={(event) => { setSelectedAssignmentId(event.target.value); if (editingLogId) resetForm(); }} className="field">{assignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.class_name}, {assignment.section_name}, {assignment.subject_name}</option>)}</select></label>
            </div>
            {editingLogId && <p className="mt-3 text-sm muted">To use another date, class or subject, start a new log.</p>}
            {selectedAssignment && <p className="mt-3 text-sm muted">{selectedAssignment.class_name} · Section {selectedAssignment.section_name} · {selectedAssignment.subject_name}</p>}
            <label className="mt-5 block"><span className="mb-2 block text-sm font-semibold">Topic / Chapter *</span><input value={topic} onChange={(event) => setTopic(event.target.value)} className="field" placeholder="e.g. The Last Lesson" /></label>
            <label className="mt-4 block"><span className="mb-2 block text-sm font-semibold">What Was Taught *</span><textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} className="field" /></label>
            <div className="mt-6 border-t border-[var(--border)] pt-4"><h3 className="section-title">Academic activities</h3><p className="mt-1 text-[13px] muted">Activities added here also appear on their own pages.</p>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {activityTypes.map(([key, label]) => <label key={key} className="block min-w-0"><span className="mb-2 block text-sm font-semibold">{label}</span><textarea rows={3} disabled={duplicateActivityTypes.has(key) || saving} value={duplicateActivityTypes.has(key) ? "" : activityValues[key] ?? ""} onChange={(event) => setActivityValues((current) => ({ ...current, [key]: event.target.value }))} className="field" placeholder={`Enter ${label.toLowerCase()}...`} />{duplicateActivityTypes.has(key) && <span className="mt-2 block text-xs muted">Multiple {label.toLowerCase()} entries are preserved unchanged here. Homework and classwork entries can be edited on their own pages.</span>}</label>)}
              </div>
            </div>
            <label className="mt-5 block"><span className="mb-2 block text-sm font-semibold">Teacher Remark</span><textarea value={remark} onChange={(event) => setRemark(event.target.value)} rows={3} className="field" /></label>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button type="button" disabled={saving || !selectedAssignment} onClick={() => void save(false)} aria-label={saving ? "Saving..." : editingLogId && status === "published" ? "Save Changes" : "Save Draft"} className={status === "published" ? "btn btn-primary" : "btn btn-secondary"}><Save size={16} aria-hidden="true" />{saving ? "Saving…" : editingLogId && status === "published" ? "Save changes" : "Save draft"}</button>
              {status !== "published" && <button type="button" disabled={saving || !selectedAssignment} onClick={() => void save(true)} aria-label={saving ? "Publishing..." : "Publish for Student/Guardian"} className="btn btn-primary"><Send size={16} aria-hidden="true" />{saving ? "Publishing…" : "Publish for student/guardian"}</button>}
              <LogStatus status={status} />
            </div>
            </fieldset>
          </section>
        </WorkspaceTabPanel>}

        {isTeacher ? <WorkspaceTabPanel group="academic-work" tab="work" activeTab={activeTab}>
          {savedWork}
        </WorkspaceTabPanel> : savedWork}
      </div>
    </AppShell>
  );
}

function ownAssignmentsHaveSections(scope: EligibleClass[]) {
  return scope.some((entry) => Boolean(entry.section_id));
}
