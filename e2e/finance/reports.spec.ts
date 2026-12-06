import { expect, openModule, test } from "../fixtures";

test.describe("Finance reports", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "finance-reports"); });

  test("opens on the cashier day close report", async ({ page }) => {
    const dayClose = page.getByRole("tabpanel", { name: "Day close", exact: true });
    await expect(dayClose.getByRole("heading", { name: "Cashier day close", exact: true })).toBeVisible();
    await expect(dayClose.getByRole("button", { name: "Refresh day", exact: true })).toBeVisible();
    await expect(dayClose.getByText("Net day collections", { exact: true })).toBeVisible();
    await expect(dayClose.getByText("Net recorded cash", { exact: true })).toBeVisible();
  });

  test("opens the ledger and collections tabs and returns to day close", async ({ page }) => {
    const tabs = page.getByRole("tablist", { name: "Finance report sections", exact: true });
    for (const name of ["Fee ledger", "Collections", "Day close"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel").first()).toBeVisible();
    }
  });
});
