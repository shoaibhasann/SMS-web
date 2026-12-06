import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ModulePage from "../app/(dashboard)/modules/[module]/page";
import { GuardianInvitationsWorkspace } from "../components/admin/guardian-invitations-workspace";
import type { GuardianInvitation } from "../lib/guardian-invitations/admin";

type Row = Record<string, string | boolean | null>;
type AuthListener = (event: string, session: { user: { id: string } } | null) => void;

const { getUser, from, rpc, onAuthStateChange, client } = vi.hoisted(() => {
  const getUser = vi.fn();
  const from = vi.fn();
  const rpc = vi.fn();
  const onAuthStateChange = vi.fn();
  return { getUser, from, rpc, onAuthStateChange, client: { from, rpc, auth: { getUser, onAuthStateChange } } };
});

vi.mock("next/navigation", () => ({
  useParams: () => ({ module: "guardian-invitations" }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => guardianRouter,
}));
const guardianRouter = { replace: vi.fn() };
vi.mock("@/lib/auth/staff-mfa", async (original) => ({
  ...await original<typeof import("@/lib/auth/staff-mfa")>(),
  readStaffMfaStatus: vi.fn(async () => ({ user_id: "school-principal", allowed: true })),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => client }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ role, children }: { role: string; children: ReactNode }) => <main aria-label={role}>{children}</main>,
}));

const actorId = "school-principal";
const token = "a".repeat(64);
const guardianEmail = "family@example.test";
const guardianPhone = "+919876540001";
const invite = { id: "invite-one", token, expires_at: "2099-11-07T12:00:00Z" };
let invitations: GuardianInvitation[];
let rows: Record<string, Row[]>;
let changeAuth: AuthListener;

beforeEach(() => {
  vi.clearAllMocks();
  invitations = [];
  rows = {
    profiles: [{ id: actorId, school_id: "north", is_active: true }],
    user_roles: [
      { id: "role-1", user_id: actorId, school_id: "north", role: "principal" },
      { id: "role-2", user_id: actorId, school_id: "south", role: "teacher" },
    ],
    schools: [{ id: "north", name: "North School" }, { id: "south", name: "South School" }],
    academic_years: [
      { id: "north-year", school_id: "north", name: "2026–27", is_current: true },
      { id: "south-year", school_id: "south", name: "2026–27", is_current: true },
    ],
    classes: [
      { id: "north-six", school_id: "north", name: "Class 6" },
      { id: "south-six", school_id: "south", name: "Class 6" },
    ],
    sections: [
      { id: "north-six-a", school_id: "north", class_id: "north-six", name: "6A" },
      { id: "south-six-a", school_id: "south", class_id: "south-six", name: "6A" },
    ],
    enrollments: [
      { id: "enrollment-1", student_id: "one", academic_year_id: "north-year", class_id: "north-six", section_id: "north-six-a", status: "active" },
      { id: "enrollment-2", student_id: "two", academic_year_id: "north-year", class_id: "north-six", section_id: "north-six-a", status: "withdrawn" },
      { id: "enrollment-3", student_id: "three", academic_year_id: "south-year", class_id: "south-six", section_id: "south-six-a", status: "active" },
      { id: "enrollment-4", student_id: "four", academic_year_id: "north-year", class_id: "north-six", section_id: "north-six-a", status: "active" },
    ],
    students: [
      { id: "one", school_id: "north", first_name: "Pupil One", admission_no: "QA-001", status: "active" },
      { id: "two", school_id: "north", first_name: "Pupil Two", admission_no: "QA-002", status: "active" },
      { id: "three", school_id: "south", first_name: "Pupil Three", admission_no: "QA-003", status: "active" },
      { id: "four", school_id: "north", first_name: "Pupil Four", admission_no: "QA-004", status: "inactive" },
    ],
  };
  getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  onAuthStateChange.mockImplementation((listener: AuthListener) => {
    changeAuth = listener;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  from.mockImplementation((table: string) => {
    if (!rows[table]) throw new Error(`Unexpected read from ${table}`);
    const predicates: ((row: Row) => boolean)[] = [];
    return {
      select() { return this; },
      order() { return this; },
      eq(column: string, value: Row[string]) {
        predicates.push((row) => row[column] === value);
        return this;
      },
      in(column: string, values: Row[string][]) {
        predicates.push((row) => values.includes(row[column]));
        return this;
      },
      async maybeSingle() {
        return { data: rows[table].find((row) => predicates.every((predicate) => predicate(row))) ?? null, error: null };
      },
      async range(start: number, end: number) {
        const matches = rows[table].filter((row) => predicates.every((predicate) => predicate(row)));
        return { data: matches.slice(start, end + 1), count: matches.length, error: null };
      },
      then(resolve: (result: { data: Row[]; error: null }) => void) {
        resolve({ data: rows[table].filter((row) => predicates.every((predicate) => predicate(row))), error: null });
      },
    };
  });
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "list_guardian_invitations") return { data: invitations, error: null };
    if (fn === "issue_guardian_invitation") {
      invitations = [{ id: invite.id, email: guardianEmail, expires_at: invite.expires_at, created_at: "2099-11-04T12:00:00Z", accepted_at: null, revoked_at: null }];
      return { data: invite, error: null };
    }
    if (fn === "issue_guardian_phone_invitation") {
      invitations = [{ id: invite.id, email: null, phone: guardianPhone, expires_at: invite.expires_at, created_at: "2099-11-04T12:00:00Z", accepted_at: null, revoked_at: null }];
      return { data: invite, error: null };
    }
    if (fn === "revoke_guardian_invitation") {
      invitations = invitations.map((item) => ({ ...item, revoked_at: "2099-11-04T14:00:00Z" }));
      return { data: true, error: null };
    }
    throw new Error(`Unexpected RPC ${fn}`);
  });
});

describe("guardian invitation administration", () => {
  it("issues a phone-only invitation and revokes it from the same scoped history", async () => {
    const user = userEvent.setup();
    render(<GuardianInvitationsWorkspace userId={actorId} />);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Student" }), "one");
    await user.click(screen.getByRole("button", { name: "Invite guardian" }));
    expect(screen.getByRole("dialog", { name: /Invite a guardian for/ })).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Mobile OTP" }));
    expect(screen.queryByRole("textbox", { name: "Guardian email" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Guardian mobile" }), "98765 40001");
    await user.click(screen.getByRole("button", { name: "Create invitation" }));
    expect(rpc).toHaveBeenCalledWith("issue_guardian_phone_invitation", {
      p_school_id: "north", p_student_id: "one", p_phone: guardianPhone,
    });
    expect(rpc).not.toHaveBeenCalledWith("issue_guardian_invitation", expect.anything());
    expect(await screen.findByRole("textbox", { name: "Invitation link" })).toHaveValue(
      `${window.location.origin}/guardian-mobile-invite#token=${token}`,
    );
    await user.click(await screen.findByRole("button", { name: `Revoke invitation for ${guardianPhone}` }));
    expect(screen.getByRole("button", { name: "Keep invitation" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Confirm revoke" })).toHaveClass("btn-danger-solid");
    await user.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(await screen.findByText(/Revoked · Expires/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Invitation link" })).not.toBeInTheDocument();
  });

  it("re-invites a phone-only guardian without requiring an email or inventing one", async () => {
    const user = userEvent.setup();
    rows.user_roles[0].role = "school_admin";
    let issued = false;
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "lookup_guardian_access") return { data: {
        student_id: "one", student_name: "Pupil One", admission_no: "QA-001", guardians: [], events: [],
        reinvitable_guardians: [{ revocation_id: "removed-phone", parent_id: "parent-phone", name: "Mobile Guardian", email: null,
          phone: guardianPhone, relationship: "guardian", pending_invitation_id: issued ? invite.id : null,
          pending_expires_at: issued ? invite.expires_at : null }],
      }, error: null };
      if (fn === "reinvite_guardian_access") {
        issued = true;
        return { data: { ...invite, email: null, phone: guardianPhone }, error: null };
      }
      throw new Error(`Unexpected RPC ${fn}`);
    });
    render(<GuardianInvitationsWorkspace userId={actorId} />);
    await user.click(await screen.findByRole("button", { name: "Linked guardians" }));
    await user.type(await screen.findByRole("textbox", { name: "Admission number" }), "QA-001");
    await user.click(screen.getByRole("button", { name: "Find student" }));
    const region = within(await screen.findByRole("region", { name: "Removed guardian access" }));
    await user.click(region.getByRole("button", { name: "Re-invite guardian" }));
    expect(region.getByText(`Create a link for Mobile Guardian to accept with ${guardianPhone}?`)).toBeVisible();
    await user.click(region.getByRole("button", { name: "Create re-invite link" }));
    expect(await region.findByRole("textbox", { name: "Re-invitation link" })).toHaveValue(
      `${window.location.origin}/guardian-mobile-invite#token=${token}`,
    );
    expect(region.getByText(`For ${guardianPhone}.`, { exact: false })).toBeVisible();
  });

  it("issues and revokes a single-use link from the principal's scoped roster", async () => {
    const user = userEvent.setup();
    render(<ModulePage />);
    expect(await screen.findByRole("main", { name: "principal" })).toBeInTheDocument();
    const student = await screen.findByRole("combobox", { name: "Student" });
    expect(screen.queryByRole("combobox", { name: "School" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Manage linked guardians" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "South School" })).not.toBeInTheDocument();
    expect(within(student).getAllByRole("option").map((item) => item.textContent)).toEqual([
      "Select student",
      "Pupil One · QA-001",
    ]);

    await user.selectOptions(student, "one");
    await user.click(screen.getByRole("button", { name: "Invite guardian" }));
    expect(screen.getByRole("dialog", { name: /Invite a guardian for/ })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Guardian email" }), "Family@Example.Test");
    await user.click(screen.getByRole("button", { name: "Create invitation" }));
    expect(rpc).toHaveBeenCalledWith("issue_guardian_invitation", {
      p_school_id: "north", p_student_id: "one", p_email: guardianEmail,
    });

    const link = await screen.findByRole("textbox", { name: "Invitation link" });
    const expectedUrl = `${window.location.origin}/guardian-invite#token=${token}`;
    expect(link).toHaveValue(expectedUrl);
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(expectedUrl);

    await user.click(await screen.findByRole("button", { name: `Revoke invitation for ${guardianEmail}` }));
    expect(rpc).not.toHaveBeenCalledWith("revoke_guardian_invitation", expect.anything());
    await user.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(rpc).toHaveBeenCalledWith("revoke_guardian_invitation", { p_invitation_id: "invite-one" });
    expect(await screen.findByText(/Revoked · Expires/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Invitation link" })).not.toBeInTheDocument();
  });

  it("shows linked access only for the selected school admin membership and requires a confirmed reason", async () => {
    const user = userEvent.setup();
    rows.user_roles[1].role = "school_admin";
    let removed = false;
    const reason = "School received updated consent.";
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "lookup_guardian_access") {
        return { data: {
          student_id: "three", student_name: "Former Pupil", admission_no: "QA-003",
          guardians: removed ? [] : [{
            parent_id: "parent-one", name: "QA Guardian", email: guardianEmail, relationship: "guardian", has_account: true,
          }],
          events: removed ? [{
            id: "event-one", action: "revoked", reason, occurred_at: "2026-11-04T12:00:00Z",
            actor_name: "QA Admin", guardian_name: "QA Guardian",
          }] : [],
        }, error: null };
      }
      if (fn === "revoke_guardian_access") {
        removed = true;
        return { data: true, error: null };
      }
      throw new Error(`Unexpected RPC ${fn}`);
    });

    render(<ModulePage />);
    const school = await screen.findByRole("combobox", { name: "School" });
    await user.selectOptions(school, "north");
    expect(screen.queryByRole("heading", { name: "Manage linked guardians" })).not.toBeInTheDocument();
    await user.selectOptions(school, "south");
    await user.click(screen.getByRole("button", { name: "Linked guardians" }));
    await user.type(screen.getByRole("textbox", { name: "Admission number" }), "  QA-003  ");
    await user.click(screen.getByRole("button", { name: "Find student" }));
    expect(rpc).toHaveBeenCalledWith("lookup_guardian_access", { p_school_id: "south", p_admission_no: "QA-003" });
    expect(await screen.findByRole("heading", { name: "Former Pupil" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: `Remove access for ${guardianEmail}` }));
    const confirmation = screen.getByRole("button", { name: "Confirm removal" });
    expect(confirmation).toBeDisabled();
    expect(confirmation).toHaveClass("btn-danger-solid");
    expect(screen.getByRole("textbox", { name: "Reason for removal" })).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "Reason for removal" })).toHaveAccessibleDescription("At least 5 characters.");
    await user.type(screen.getByRole("textbox", { name: "Reason for removal" }), reason);
    await user.click(confirmation);
    expect(rpc).toHaveBeenCalledWith("revoke_guardian_access", {
      p_school_id: "south", p_student_id: "three", p_parent_id: "parent-one", p_reason: reason,
    });
    expect(rpc).not.toHaveBeenCalledWith("revoke_guardian_invitation", expect.anything());
    expect(await screen.findByText("Guardian access removed.")).toBeInTheDocument();
    expect(await screen.findByText("This student has no linked guardians.")).toBeInTheDocument();
    await user.click(screen.getByText("Recent access history"));
    expect(screen.getByText("Access removed · QA Guardian")).toBeVisible();
    expect(screen.getByText("Access removed · QA Guardian").nextElementSibling).toHaveTextContent(/ IST/);
    expect(screen.getByText(reason)).toBeVisible();

    await user.selectOptions(school, "north");
    expect(screen.queryByText("Former Pupil")).not.toBeInTheDocument();
  });

  it("creates and replaces a re-invitation for the same removed link, with no editable email", async () => {
    const user = userEvent.setup();
    rows.user_roles[0].role = "school_admin";
    const newerEmail = "verified@example.test";
    const replacement = { id: "replacement", token: "b".repeat(64), expires_at: "2099-11-07T13:00:00Z", email: newerEmail };
    let issued: (typeof invite & { email: string }) | undefined;
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "lookup_guardian_access") {
        return { data: {
          student_id: "one", student_name: "Pupil One", admission_no: "QA-001", guardians: [], events: [],
          reinvitable_guardians: [{
            revocation_id: "removal-one", parent_id: "parent-one", name: "QA Guardian", relationship: "mother",
            email: issued?.email ?? guardianEmail, pending_invitation_id: issued?.id ?? null,
            pending_expires_at: issued?.expires_at ?? null,
          }],
        }, error: null };
      }
      if (fn === "reinvite_guardian_access") {
        issued = issued ? replacement : { ...invite, email: guardianEmail };
        return { data: issued, error: null };
      }
      throw new Error(`Unexpected RPC ${fn}`);
    });
    render(<GuardianInvitationsWorkspace userId={actorId} />);
    await user.click(await screen.findByRole("button", { name: "Linked guardians" }));
    await user.type(await screen.findByRole("textbox", { name: "Admission number" }), "QA-001");
    await user.click(screen.getByRole("button", { name: "Find student" }));
    const removedAccess = within(await screen.findByRole("region", { name: "Removed guardian access" }));
    await user.click(removedAccess.getByRole("button", { name: "Re-invite guardian" }));
    expect(removedAccess.queryByRole("textbox")).not.toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith("reinvite_guardian_access", expect.anything());

    await user.click(removedAccess.getByRole("button", { name: "Create re-invite link" }));
    expect(rpc).toHaveBeenCalledWith("reinvite_guardian_access", {
      p_school_id: "north", p_student_id: "one", p_revocation_id: "removal-one",
    });
    const firstUrl = `${window.location.origin}/guardian-invite#token=${token}`;
    expect(await removedAccess.findByRole("textbox", { name: "Re-invitation link" })).toHaveValue(firstUrl);
    await user.click(removedAccess.getByRole("button", { name: "Copy re-invite link" }));
    expect(await navigator.clipboard.readText()).toBe(firstUrl);
    expect(screen.getByText("This student has no linked guardians.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Find student" }));
    const pendingAccess = within(await screen.findByRole("region", { name: "Removed guardian access" }));
    expect(pendingAccess.queryByRole("textbox", { name: "Re-invitation link" })).not.toBeInTheDocument();
    await user.click(pendingAccess.getByRole("button", { name: "Replace invite link" }));
    expect(pendingAccess.getByText("Creating a replacement invalidates the previous pending link.")).toBeVisible();
    await user.click(pendingAccess.getByRole("button", { name: "Create re-invite link" }));
    expect(await pendingAccess.findByRole("textbox", { name: "Re-invitation link" })).toHaveValue(
      `${window.location.origin}/guardian-invite#token=${replacement.token}`,
    );
    expect(pendingAccess.getByText(`For ${newerEmail}.`, { exact: false })).toBeVisible();
    expect(rpc).not.toHaveBeenCalledWith("issue_guardian_invitation", expect.anything());
  });

  it("suppresses a second submission and clears the scoped view on sign-out", async () => {
    const user = userEvent.setup();
    let finishIssue!: (value: { data: typeof invite; error: null }) => void;
    const issuance = new Promise<{ data: typeof invite; error: null }>((resolve) => { finishIssue = resolve; });
    rpc.mockImplementation((fn: string) => {
      if (fn === "list_guardian_invitations") return Promise.resolve({ data: [], error: null });
      if (fn === "issue_guardian_invitation") return issuance;
      throw new Error(`Unexpected RPC ${fn}`);
    });
    render(<GuardianInvitationsWorkspace userId={actorId} />);
    const student = await screen.findByRole("combobox", { name: "Student" });
    await user.selectOptions(student, "one");
    await user.click(screen.getByRole("button", { name: "Invite guardian" }));
    expect(screen.getByRole("dialog", { name: /Invite a guardian for/ })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Guardian email" }), guardianEmail);
    const form = screen.getByRole("button", { name: "Create invitation" }).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(rpc.mock.calls.filter(([name]) => name === "issue_guardian_invitation")).toHaveLength(1);
    expect(student).toBeDisabled();

    act(() => changeAuth("SIGNED_OUT", null));
    await act(async () => finishIssue({ data: invite, error: null }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your account changed");
    expect(screen.queryByRole("combobox", { name: "Student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Invitation link" })).not.toBeInTheDocument();
  });

  it("blocks direct access for non-management roles", async () => {
    rows.user_roles = [{ id: "role-1", user_id: actorId, school_id: "north", role: "parent" }];
    render(<ModulePage />);
    await waitFor(() => expect(guardianRouter.replace).toHaveBeenCalledWith("/dashboard"));
    expect(screen.queryByRole("main", { name: "parent" })).not.toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
});
