import { expect, openModule, test } from "../fixtures";

test.describe("Student timetable", () => {
  test("opens the weekly timetable for the linked student", async ({ page }) => {
    await openModule(page, "timetable");
    const access = page.getByRole("region", { name: "Timetable student access", exact: true });
    await expect(access.getByRole("heading", { name: "Aarav Sharma", exact: true })).toBeVisible();
    const timetable = page.getByRole("region", { name: "Weekly timetable", exact: true });
    await expect(timetable.getByRole("heading", { name: "Weekly timetable", exact: true })).toBeVisible();
    await expect(timetable.getByRole("button", { name: "Refresh timetable", exact: true })).toBeVisible();
  });
});
