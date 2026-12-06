import { expect, test } from "../fixtures";

test.describe("Finance dashboard", () => {
  test("opens on fees with the daily collection summary", async ({ page }) => {
    await page.goto("/dashboard");
    const main = page.locator("#workspace-main");
    await expect(main.getByRole("heading", { name: "Fees", level: 1, exact: true })).toBeVisible();
    for (const label of ["Collected today", "Collected this month", "Pending", "Overdue"]) {
      await expect(main.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(main.getByRole("tab", { name: "Student fees", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(main.getByRole("button", { name: "Record payment", exact: true })).toBeVisible();
  });
});
