"use client";

import { demoStats } from "@/lib/dashboard-data";
import "./dashboard.css";

type DashboardRole = keyof typeof demoStats;

const headings: Record<DashboardRole, string> = {
  admin: "School Admin Dashboard",
  teacher: "Teacher Dashboard",
  student: "Student Dashboard",
  parent: "Guardian Dashboard",
  finance: "Finance Dashboard",
};

export function Dashboard({ role }: { role: DashboardRole }) {
  return (
    <div className="sms-dashboard">
      <header className="dashboard-greeting">
        <h1 className="page-title">{headings[role]}</h1>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {demoStats[role].map(([label, value, context]) => (
          <article key={label} className="dashboard-metric">
            <p className="dashboard-metric-label">{label}</p>
            <p className="dashboard-metric-value">{value}</p>
            <p className="dashboard-metric-context">{context}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
