import { expect, openModule, test } from "../fixtures";

test.describe("Teacher timetable", () => {
  test("shows the weekly timetable", async ({ page }) => {
    await openModule(page, "timetable");
    const timetable = page.getByRole("region", { name: "Weekly timetable", exact: true });
    await expect(timetable.getByRole("heading", { name: "Weekly timetable", exact: true })).toBeVisible();
    await expect(timetable.getByRole("button", { name: "Refresh timetable", exact: true })).toBeEnabled();
  });
});
