import { expect, test } from "../fixtures";

test.describe("Teacher dashboard", () => {
  test("opens Today, Attendance and Notices", async ({ page }) => {
    await page.goto("/dashboard");
    const main = page.locator("#workspace-main");
    const tabs = main.getByRole("tablist", { name: "Teacher dashboard sections", exact: true });
    await expect(tabs.getByRole("tab", { name: "Today", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(main.getByRole("heading", { name: "Today's Overview", exact: true })).toBeVisible();

    for (const name of ["Attendance", "Notices", "Today"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const panel = main.getByRole("tabpanel");
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAccessibleName(name);
    }
  });
});
