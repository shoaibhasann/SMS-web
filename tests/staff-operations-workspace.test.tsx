import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StaffOperationsWorkspace } from "@/components/operations/staff-operations-workspace";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc, auth: {
  getUser: async () => ({ data: { user: { id: "teacher-a" } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
} }) }));

it("submits teacher leave with an exact retry after an unconfirmed response", async () => {
  let attempts = 0;
  rpc.mockImplementation((name: string) => name === "list_school_staff_leave"
    ? { abortSignal: async () => ({ data: null, error: null }) }
    : Promise.resolve({ error: ++attempts === 1 ? { code: "" } : null }));
  render(<StaffOperationsWorkspace module="leave" role="teacher" userId="teacher-a" />);
  await screen.findByText("No staff leave requests yet.");
  fireEvent.click(screen.getByRole("button", { name: "Request leave" }));
  expect(screen.getByRole("dialog", { name: "Request leave" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Leave type"), { target: { value: "casual" } });
  fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-02" } });
  fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2026-12-03" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Appointment" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Save could not be confirmed");
  expect(screen.getByLabelText("Reason")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await screen.findByText("Leave request submitted.");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const requests = rpc.mock.calls.filter(([name]) => name === "submit_school_staff_leave");
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0][1]).toEqual({ p_id: expect.any(String), p_type: "casual", p_from: "2026-12-02", p_to: "2026-12-03", p_reason: "Appointment" });
});
