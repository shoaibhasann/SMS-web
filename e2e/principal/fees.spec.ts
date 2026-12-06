import { expect, openModule, test } from "../fixtures";

test.describe("Principal fees", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "fees"); });

  test("reviews student fees by payment status", async ({ page }) => {
    const table = page.getByRole("region", { name: "Fee records", exact: true });
    await expect(table.getByRole("cell", { name: "pending", exact: true }).first()).toBeVisible();
    await page.getByRole("combobox", { name: "Filter by status", exact: true }).selectOption({ label: "paid" });
    await expect(table.getByRole("cell", { name: "paid", exact: true }).first()).toBeVisible();
    await expect(table.getByRole("cell", { name: "pending", exact: true })).toHaveCount(0);
  });

  test("opens each fee view", async ({ page }) => {
    const tabs = page.getByRole("tablist", { name: "Fees", exact: true });
    for (const name of ["Issue demands", "Corrections", "Fee structures", "Student fees"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
    await expect(page.getByRole("heading", { name: "Student fee records", exact: true })).toBeVisible();
  });
});
