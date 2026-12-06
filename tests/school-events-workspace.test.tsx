import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SchoolEventsWorkspace } from "@/components/admin/school-events-workspace";

const { rpc, loadAccess } = vi.hoisted(() => ({ rpc: vi.fn(), loadAccess: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/lib/attendance/repository", () => ({ loadSchoolManagementAccess: loadAccess }));

const record = {
  id: "event-a", school_id: "school-a", title: "School sports day", description: null,
  event_type: "sports_day", status: "scheduled", all_day: true, start_at: "2026-11-26T18:30:00.000Z",
  end_at: "2026-11-27T18:30:00.000Z", location: null, revision: 3,
};

beforeEach(() => {
  rpc.mockReset();
  loadAccess.mockReset().mockResolvedValue({ userId: "staff-a", schools: [{ id: "school-a", name: "QA School" }] });
});

describe("School events", () => {
  it("uses IST boundaries for all-day events and retries an unconfirmed create with the same ID and details", async () => {
    let attempts = 0;
    rpc.mockImplementation((name: string) => name === "list_school_events"
      ? { abortSignal: async () => ({ data: { events: attempts > 1 ? [record] : [], has_more: false } }) }
      : Promise.resolve(++attempts === 1 ? { error: { code: "" } } : { data: record }));
    render(<SchoolEventsWorkspace userId="staff-a" />);
    await screen.findByText("No events on this page.");
    fireEvent.click(screen.getByRole("button", { name: "New event" }));
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "School sports day" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-11-27" } });
    fireEvent.change(screen.getByLabelText("Last day (optional)"), { target: { value: "2026-11-27" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Event title")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry change" }));
    await screen.findByRole("heading", { name: "School sports day" });
    const creates = rpc.mock.calls.filter(([name]) => name === "create_school_event");
    expect(creates).toHaveLength(2);
    expect(creates[0][1]).toEqual(creates[1][1]);
    expect(creates[0][1]).toMatchObject({
      p_school_id: "school-a", p_event_id: expect.any(String),
      p_start_at: "2026-11-26T18:30:00.000Z", p_end_at: "2026-11-27T18:30:00.000Z", p_all_day: true,
    });
  });

  it("uses the loaded revision to cancel and leaves conflicting changes to be reloaded", async () => {
    rpc.mockImplementation((name: string) => name === "list_school_events"
      ? { abortSignal: async () => ({ data: { events: [record], has_more: false } }) }
      : Promise.resolve({ error: { code: "PT409" } }));
    render(<SchoolEventsWorkspace userId="staff-a" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel School sports day" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The event changed");
    expect(rpc).toHaveBeenLastCalledWith("cancel_school_event", { p_school_id: "school-a", p_event_id: "event-a", p_expected_revision: 3 });
    expect(screen.getByRole("button", { name: "Confirm cancellation" })).toBeDisabled();
  });
});
