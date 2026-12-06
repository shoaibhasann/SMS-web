import { expect, openModule, test } from "../fixtures";

test.describe("Fees", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "fees"); });

  test("opens on the student fee table and filters by student", async ({ page }) => {
    const panel = page.getByRole("tabpanel", { name: "Student fees", exact: true });
    const table = panel.getByRole("region", { name: "Fee records", exact: true });
    await expect(table.getByRole("columnheader", { name: "Balance", exact: true })).toBeVisible();
    const otherStudent = table.getByRole("cell", { name: "Ananya Verma DEMO-602", exact: true });
    await expect(otherStudent.first()).toBeVisible();
    await panel.getByRole("combobox", { name: "Filter by student", exact: true }).selectOption({ label: "Aarav Sharma" });
    await expect(table.getByRole("cell", { name: "Aarav Sharma DEMO-601", exact: true }).first()).toBeVisible();
    await expect(otherStudent).toHaveCount(0);
  });

  test("each tab opens its section", async ({ page }) => {
    const tabs = page.getByRole("tablist", { name: "Fees", exact: true });
    for (const name of ["Issue demands", "Corrections", "Fee structures", "Student fees"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel").first()).toBeVisible();
    }
  });

  test("Record payment opens a dialog that closes with Escape", async ({ page }) => {
    const trigger = page.getByRole("button", { name: "Record payment", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
