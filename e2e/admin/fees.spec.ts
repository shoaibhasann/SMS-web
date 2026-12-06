import { expect, openModule, test } from "../fixtures";

test.describe("Fees", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "fees"); });

  test("shows the summary and the student fee table first", async ({ page }) => {
    const summary = page.getByLabel("Fee summary");
    for (const label of ["Collected today", "Collected this month", "Pending", "Overdue"]) {
      await expect(summary.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("tab", { name: "Student fees" })).toHaveAttribute("aria-selected", "true");
    const table = page.getByRole("region", { name: "Fee records" });
    await expect(table.getByRole("row").nth(1)).toBeVisible();
  });

  test("search narrows the fee records", async ({ page }) => {
    const table = page.getByRole("region", { name: "Fee records" });
    await expect(table.getByRole("row").nth(1)).toBeVisible();
    const before = await table.getByRole("row").count();
    await page.getByLabel("Search student or fee").fill("Aarav");
    await expect.poll(() => table.getByRole("row").count()).toBeLessThan(before);
    await expect(table.getByText("Aarav Sharma").first()).toBeVisible();
  });

  test("each tab opens its section", async ({ page }) => {
    for (const name of ["Issue demands", "Corrections", "Fee structures", "Student fees"]) {
      const tab = page.getByRole("tab", { name });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(`#${await tab.getAttribute("aria-controls") ?? ""}`).or(page.getByRole("tabpanel").first())).toBeVisible();
    }
  });

  test("Record payment opens a dialog that closes with Escape", async ({ page }) => {
    const trigger = page.getByRole("button", { name: "Record payment" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Record payment" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
