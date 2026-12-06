import { expect, openModule, test } from "../fixtures";

test.describe("Principal attendance", () => {
  test("shows class progress and opens the attendance workspaces", async ({ page }) => {
    await openModule(page, "attendance");
    const tabs = page.getByRole("tablist", { name: "Attendance workspace", exact: true });
    await expect(tabs.getByRole("tab", { name: "Today", exact: true })).toHaveAttribute("aria-selected", "true");
    const progress = page.getByRole("region", { name: "Today’s attendance progress", exact: true });
    await expect(progress.getByRole("progressbar", { name: "Class 6 · A attendance progress", exact: true })).toBeVisible();
    await expect(progress.getByRole("progressbar", { name: "Class 7 · A attendance progress", exact: true })).toBeVisible();

    for (const name of ["Register", "Corrections", "Gate"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
  });
});
