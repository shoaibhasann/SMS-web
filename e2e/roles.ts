export const roleProjects = [
  { name: "admin", role: "admin", dashboardHeading: "Needs attention" },
  { name: "teacher", role: "teacher", dashboardHeading: "Today's Overview" },
  { name: "principal", role: "principal", dashboardHeading: "Needs attention" },
  { name: "finance", role: "accountant", dashboardHeading: "Fees" },
  { name: "reception", role: "reception", dashboardHeading: "School office" },
  { name: "guardian", role: "parent", dashboardHeading: "Guardian Dashboard" },
  { name: "student", role: "student", dashboardHeading: "Student Dashboard" },
] as const;

export function roleEmailVariable(role: (typeof roleProjects)[number]["role"]) {
  return `E2E_${role.toUpperCase()}_EMAIL`;
}
