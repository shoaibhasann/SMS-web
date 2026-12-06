"use client";

import { useState } from "react";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { SubstituteCoverageWorkspace } from "./substitute-coverage-workspace";
import { TeachingAssignmentManager } from "./teaching-assignment-manager";

const tabsId = "teacher-assignments";
const tabs = [{ id: "assignments", label: "Teaching assignments" }, { id: "coverage", label: "Substitute coverage" }] as const;

export function TeacherAssignmentsWorkspace({ userId, showCoverage }: { userId: string; showCoverage: boolean }) {
  const [assignmentRevision, setAssignmentRevision] = useState(0);
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("assignments");
  const manager = <TeachingAssignmentManager embedded={showCoverage} onChanged={() => setAssignmentRevision((value) => value + 1)} />;
  if (!showCoverage) return manager;

  return <div className="space-y-6">
    <header className="page-header">
      <div><h1 className="page-title">Teaching assignments</h1>
        <p className="page-description">Review class and subject assignments and arrange temporary attendance coverage.</p></div>
    </header>
    <WorkspaceTabs id={tabsId} label="Teaching assignments" tabs={tabs} value={tab} onChange={setTab} />
    <WorkspaceTabPanel group={tabsId} tab="assignments" activeTab={tab}>{manager}</WorkspaceTabPanel>
    <WorkspaceTabPanel group={tabsId} tab="coverage" activeTab={tab}>
      <SubstituteCoverageWorkspace userId={userId} assignmentRevision={assignmentRevision} />
    </WorkspaceTabPanel>
  </div>;
}
