import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { RoleDashboard } from "@/components/dashboard/role-dashboard";
import { DashboardDateTitle } from "@/components/dashboard/dashboard-primitives";
import { AppShell } from "@/components/layout/app-shell";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { resolveUiRole, toUiRole } from "@/lib/auth/roles";
import { readActiveSchoolAccess } from "@/lib/auth/access";
import { schoolDate } from "@/lib/attendance/types";
import { dashboardStepUpPath, mfaPath, StaffMfaRequiredError } from "@/lib/auth/staff-mfa";

const overviewMetrics = [
  ["students", "Total students"],
  ["teachers", "Total teachers"],
  ["classes", "Classes"],
  ["sections", "Sections"],
  ["attendance_today", "Attendance recorded today"],
  ["absent_today", "Absent today"],
] as const;

export default async function DashboardPage() {
  const supabase = await createClient();
  let access;
  try {
    access = await readActiveSchoolAccess(supabase);
  } catch (error) {
    if (error instanceof StaffMfaRequiredError) {
      const { dashboard_allowed, user_id, profile_school_id } = error.status;
      if (dashboard_allowed && profile_school_id) {
        const { data, error: summaryError } = await supabase.rpc("get_my_school_admin_dashboard_summary");
        if (!summaryError && data && overviewMetrics.every(([key]) => Number.isSafeInteger(data[key]) && data[key] >= 0)) {
          return (
            <AppShell key={user_id} role="admin" userId={user_id} overviewSchoolId={profile_school_id}>
              <div className="sms-dashboard">
                <header className="page-header">
                  <div>
                    <DashboardDateTitle date={schoolDate()} />
                    <p className="page-description">Your school overview. Verify your authenticator to open records and manage the school.</p>
                  </div>
                  <Link href={dashboardStepUpPath} className="btn btn-primary">Unlock full workspace</Link>
                </header>
                <section aria-label="School overview" className="card w-full max-w-lg p-4">
                  <h2 className="section-title mb-3">Today</h2>
                  <dl className="dashboard-admin-figures">
                    {overviewMetrics.map(([key, label]) => (
                      <div key={key}>
                        <dt>{label}</dt>
                        <dd className={key === "absent_today" && data[key] > 0 ? "dashboard-value-attention" : undefined}>{data[key]}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </div>
            </AppShell>
          );
        }
        redirect(dashboardStepUpPath);
      }
      redirect(mfaPath("/dashboard"));
    }
    return (
      <main className="grid min-h-screen place-items-center bg-[var(--bg)] p-4 sm:p-6">
        <div className="card w-full max-w-lg space-y-5 p-5 sm:p-7">
          <header>
            <h1 className="page-title">Dashboard could not load</h1>
            <p className="page-description">We couldn’t verify your school access.</p>
          </header>
          <p className="text-sm muted">Sign in again or ask the school office to check that your account and role are active.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/login" className="btn btn-primary">Return to sign in</Link>
            <SignOutButton className="btn btn-ghost" />
          </div>
        </div>
      </main>
    );
  }

  if (!access) redirect("/login");
  const { roles, userId } = access;

  if (!roles?.length) redirect("/activate");

  const role = resolveUiRole(roles);
  if (!role) redirect("/activate");
  const roleRow = role === "admin"
    ? roles.find((row) => row.role === "school_admin" && row.school_id)
      ?? roles.find((row) => toUiRole(row.role) === role)
    : roles.find((row) => toUiRole(row.role) === role);

  return <RoleDashboard role={role} schoolId={roleRow?.school_id ?? null} userId={userId}
    hasGuardianRole={roles.some((row) => row.role === "parent" && row.school_id === access.profileSchoolId)}
    schoolRoles={roles.filter((row) => row.school_id === access.profileSchoolId).map((row) => toUiRole(row.role))} />;
}
