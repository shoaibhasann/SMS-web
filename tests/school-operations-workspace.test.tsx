import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SchoolOperationsWorkspace } from "@/components/operations/school-operations-workspace";

const { rpc, getUser, loadAccess, loadStudents, readPages, listeners } = vi.hoisted(() => ({
  rpc: vi.fn(), getUser: vi.fn(), loadAccess: vi.fn(), loadStudents: vi.fn(), readPages: vi.fn(),
  listeners: [] as ((event: string, session: { user: { id: string } } | null) => void)[],
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc, auth: { getUser, onAuthStateChange: (callback: typeof listeners[number]) => { listeners.push(callback); return { data: { subscription: { unsubscribe: vi.fn() } } }; } } }) }));
vi.mock("@/lib/attendance/repository", () => ({ loadSchoolManagementAccess: loadAccess, readPages }));
vi.mock("@/lib/attendance/family", async original => ({ ...await original<typeof import("@/lib/attendance/family")>(), loadFamilyStudents: loadStudents }));

const student = { id: "pupil-a", school_id: "school-a", admission_no: "A-01", first_name: "Asha", last_name: "Ali", status: "active" };
const sibling = { ...student, id: "pupil-b", admission_no: "A-02", first_name: "Zoya" };
const book = { id: "book-a", title: "Science", author: "Author A", isbn: null, category: "Science", total_copies: 2, available_copies: 1, revision: 4 };
const loan = { id: "loan-a", book_id: book.id, student_id: student.id, student_name: "Asha Ali", title: book.title, author: book.author, issued_at: "2026-11-19T08:00:00Z", due_date: "2026-11-26", returned_at: null, fine: 0, status: "issued" };
const library = { books: [book], issues: [loan], books_has_more: false, issues_has_more: false };
const vehicle = { id: "vehicle-a", vehicle_number: "DL 01 AB 1234", vehicle_type: "Bus", capacity: 25, driver_name: "Driver A", status: "active", revision: 2 };
const route = { id: "route-a", name: "North route", vehicle_id: vehicle.id, vehicle_number: vehicle.vehicle_number, stops: ["School", "Central stop"], revision: 3 };
const assignment = { id: "assignment-a", source: "allocation", student_id: student.id, student_name: "Asha Ali", route_id: route.id, route_name: route.name, vehicle_number: vehicle.vehicle_number, pickup_stop: "Central stop", drop_stop: "Central stop", start_date: "2026-11-19", end_date: null, status: "active" };
const transport = { vehicles: [vehicle], routes: [route], assignments: [assignment], vehicles_has_more: false, routes_has_more: false, assignments_has_more: false };
function result(data: unknown, error?: unknown) { const response = { data, error }; return Object.assign(Promise.resolve(response), { abortSignal: () => Promise.resolve(response) }); }

beforeEach(() => {
  sessionStorage.clear(); listeners.length = 0; rpc.mockReset(); getUser.mockReset(); loadAccess.mockReset(); loadStudents.mockReset(); readPages.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: "actor" } } });
  loadAccess.mockResolvedValue({ userId: "actor", schools: [{ id: "school-a", name: "School A" }] });
  loadStudents.mockResolvedValue([student, sibling]); readPages.mockResolvedValue([student, sibling]);
});

describe("real school Library and Transport workspaces", () => {
  it("waits for the selected authorized school and retries an uncertain book edit with unchanged identity and revision", async () => {
    loadAccess.mockResolvedValue({ userId: "actor", schools: [{ id: "school-a", name: "School A" }, { id: "school-b", name: "School B" }] });
    let saves = 0;
    rpc.mockImplementation((name: string) => name === "get_school_library" ? result(library) : ++saves === 1 ? result(null, { code: "" }) : result(book));
    render(<SchoolOperationsWorkspace kind="library" role="admin" userId="actor" />);
    const school = await screen.findByLabelText("School");
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.change(school, { target: { value: "school-b" } });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Science" }));
    expect(screen.getByLabelText("Book title")).toHaveAttribute("maxlength", "180");
    expect(screen.getByLabelText("Author")).toHaveAttribute("maxlength", "120");
    expect(screen.getByLabelText("ISBN")).toHaveAttribute("maxlength", "32");
    fireEvent.change(screen.getByLabelText("Total copies"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save record" }));
    await screen.findByText(/change was not confirmed/);
    expect(screen.getByLabelText("Total copies")).toBeDisabled();
    expect(school).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry same change" }));
    await screen.findByText("Change saved.");
    const requests = rpc.mock.calls.filter(([name]) => name === "save_school_library_book");
    expect(requests).toHaveLength(2);
    expect(requests[0][1]).toEqual(requests[1][1]);
    expect(requests[0][1]).toMatchObject({ p_school_id: "school-b", p_book_id: book.id, p_expected_revision: 4, p_total_copies: 3 });
    expect(sessionStorage.getItem("sms:operations:actor:school-b")).toBeNull();
  });

  it("issues a book for the selected pupil with an explicit due date and client request ID", async () => {
    rpc.mockImplementation((name: string) => result(name === "get_school_library" ? library : loan));
    render(<SchoolOperationsWorkspace kind="library" role="principal" userId="actor" />);
    fireEvent.click(await screen.findByRole("button", { name: "Issue Science" }));
    expect(screen.getByLabelText("Due date")).toBeRequired();
    fireEvent.change(screen.getByLabelText("Pupil"), { target: { value: student.id } });
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm book issue" }));
    await screen.findByText("Change saved.");
    expect(rpc).toHaveBeenCalledWith("issue_school_library_book", expect.objectContaining({ p_school_id: "school-a", p_book_id: book.id, p_student_id: student.id, p_due_date: "2026-12-20", p_issue_id: expect.any(String) }));
    fireEvent.click(screen.getByRole("tab", { name: "Issues and returns" }));
    fireEvent.click(await screen.findByRole("button", { name: "Return Science" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("return_school_library_book", { p_school_id: "school-a", p_issue_id: loan.id }));
  });

  it("preserves a restored unconfirmed retry across refresh and does not permit a second operation", async () => {
    const request = { name: "return_school_library_book", args: { p_school_id: "school-a", p_issue_id: loan.id } };
    sessionStorage.setItem("sms:operations:actor:school-a", JSON.stringify(request));
    rpc.mockImplementation((name: string) => result(name === "get_school_library" ? library : loan));
    render(<SchoolOperationsWorkspace kind="library" role="admin" userId="actor" />);
    await screen.findByText(/unconfirmed change is saved for retry/);
    expect(screen.getByRole("button", { name: "Add book" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry same change" }));
    await screen.findByText("Change saved.");
    expect(rpc).toHaveBeenCalledWith(request.name, request.args);
  });

  it("saves route revisions and retains the source of an ended legacy assignment", async () => {
    rpc.mockImplementation((name: string) => result(name === "get_school_transport" ? transport : name === "save_school_transport_route" ? route : assignment));
    render(<SchoolOperationsWorkspace kind="transport" role="principal" userId="actor" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit North route" }));
    fireEvent.change(screen.getByLabelText("Stops (one per line)"), { target: { value: "School\n  Central stop  \nNew stop\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Save record" }));
    await screen.findByText("Change saved.");
    expect(rpc).toHaveBeenCalledWith("save_school_transport_route", expect.objectContaining({ p_route_id: route.id, p_expected_revision: 3, p_vehicle_id: vehicle.id, p_stops: ["School", "Central stop", "New stop"] }));
    fireEvent.click(screen.getByRole("tab", { name: "Pupil assignments" }));
    fireEvent.click(await screen.findByRole("button", { name: "End assignment for Asha Ali" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("end_school_transport_assignment", { p_school_id: "school-a", p_assignment_id: assignment.id, p_source: "allocation" }));
  });

  it("scopes family reads to the selected child and withholds a mismatched response", async () => {
    rpc.mockImplementation(() => result({ user_id: "actor", school_id: "school-a", student_id: student.id, loans: [loan], has_more: false }));
    render(<SchoolOperationsWorkspace kind="library" role="parent" userId="actor" />);
    await screen.findByRole("heading", { name: "Science" });
    expect(screen.queryByRole("button", { name: "Return Science" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Child"), { target: { value: sibling.id } });
    await screen.findByText(/could not be verified for this pupil/);
    expect(screen.queryByRole("heading", { name: "Science" })).not.toBeInTheDocument();
    expect(rpc).toHaveBeenLastCalledWith("get_family_library", { p_role: "parent", p_student_id: sibling.id, p_limit: 25, p_offset: 0 });
  });

  it("saves vehicle capacity and assigns the chosen pupil and required route stops", async () => {
    rpc.mockImplementation((name: string) => result(name === "get_school_transport" ? transport : name === "save_school_transport_vehicle" ? vehicle : assignment));
    render(<SchoolOperationsWorkspace kind="transport" role="admin" userId="actor" />);
    const addVehicle = await screen.findByRole("button", { name: "Add vehicle" });
    await waitFor(() => expect(addVehicle).toBeEnabled());
    fireEvent.click(addVehicle);
    expect(screen.getByLabelText("Vehicle number")).toHaveAttribute("maxlength", "32");
    expect(screen.getByLabelText("Seat capacity")).toHaveAttribute("max", "200");
    expect(screen.getByLabelText("Driver name")).toHaveAttribute("maxlength", "120");
    fireEvent.change(screen.getByLabelText("Vehicle number"), { target: { value: "DL 02 CD 5678" } });
    fireEvent.change(screen.getByLabelText("Seat capacity"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save record" }));
    await screen.findByText("Change saved.");
    expect(rpc).toHaveBeenCalledWith("save_school_transport_vehicle", expect.objectContaining({ p_vehicle_id: expect.any(String), p_vehicle_number: "DL 02 CD 5678", p_capacity: 20, p_expected_revision: null }));
    const assignPupil = await screen.findByRole("button", { name: "Assign pupil to North route" });
    await waitFor(() => expect(assignPupil).toBeEnabled());
    fireEvent.click(assignPupil);
    expect(screen.getByLabelText("Pickup stop")).toBeRequired();
    expect(screen.getByLabelText("Drop stop")).toBeRequired();
    fireEvent.change(screen.getByLabelText("Pupil"), { target: { value: sibling.id } });
    fireEvent.change(screen.getByLabelText("Pickup stop"), { target: { value: "Central stop" } });
    fireEvent.change(screen.getByLabelText("Drop stop"), { target: { value: "School" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm assignment" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("assign_school_transport", expect.objectContaining({ p_assignment_id: expect.any(String), p_school_id: "school-a", p_student_id: sibling.id, p_route_id: route.id, p_pickup_stop: "Central stop", p_drop_stop: "School" })));
  });

  it("shows only current family transport and clears it on account change", async () => {
    rpc.mockImplementation(() => result({ user_id: "actor", school_id: "school-a", student_id: student.id, assignments: [assignment] }));
    render(<SchoolOperationsWorkspace kind="transport" role="student" userId="actor" />);
    await screen.findByText(/North route · DL 01/);
    expect(screen.queryByRole("button", { name: "Add vehicle" })).not.toBeInTheDocument();
    act(() => listeners.forEach(callback => callback("SIGNED_IN", { user: { id: "different-account" } })));
    await screen.findByRole("alert");
    expect(screen.queryByText(/North route · DL 01/)).not.toBeInTheDocument();
  });
});
