import { expect, test } from "../fixtures";

test.describe("Student dashboard", () => {
  test("shows the student profile and school-day quick actions", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Student Dashboard", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "My Profile & Class", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Aarav Sharma", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "School day", exact: true })).toHaveAttribute("aria-selected", "true");
    const actions = page.getByRole("navigation", { name: "Student quick actions", exact: true });
    for (const name of ["My homework", "Class timetable", "Published results", "Fee receipts"]) {
      await expect(actions.getByRole("link", { name, exact: true })).toBeVisible();
    }
  });
});
