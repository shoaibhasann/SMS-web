import { expect, test } from "../fixtures";

test.describe("Guardian dashboard", () => {
  test.beforeEach(async ({ page }) => { await page.goto("/dashboard"); });

  test("lists both linked children and updates the child details", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1, name: "Guardian Dashboard", exact: true })).toBeVisible();
    const picker = page.getByRole("region", { name: "Select Child", exact: true }).getByRole("combobox", { name: "Select child", exact: true });
    await expect(picker.getByRole("option", { disabled: false })).toHaveCount(2);
    await expect(picker.getByRole("option", { name: "Aarav Sharma · DEMO-601", exact: true, selected: true })).toHaveCount(1);
    const childName = page.locator("#workspace-main").getByRole("heading", { level: 3 }).first();
    await expect(childName).toBeVisible();
    await expect(childName).toHaveText("Aarav Sharma");

    await picker.selectOption({ label: "Advik Sharma · DEMO-701" });
    await expect(picker.getByRole("option", { name: "Advik Sharma · DEMO-701", exact: true, selected: true })).toHaveCount(1);
    await expect(childName).toHaveText("Advik Sharma");
  });

  test("opens the School day, Attendance and Fees tabs", async ({ page }) => {
    const tabs = page.getByRole("tablist", { name: "Dashboard sections", exact: true });
    await expect(tabs.getByRole("tab", { name: "School day", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name: "School day", exact: true })).toBeVisible();

    for (const name of ["Attendance", "Fees", "School day"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("#workspace-main").getByRole("tabpanel")).toBeVisible();
    }
  });
});
