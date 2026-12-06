import { expect, test } from "../fixtures";

test.describe("Principal dashboard", () => {
  test("shows school priorities, today’s figures and recent activity", async ({ page }) => {
    await page.goto("/dashboard");
    for (const name of ["Needs attention preview", "Today preview", "Recent results preview", "School updates preview", "Learning activity preview"]) {
      await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "Mark attendance", exact: true })).toHaveAttribute("href", "/modules/attendance");
    await expect(page.getByRole("link", { name: "Finance reports", exact: true })).toHaveAttribute("href", "/modules/finance-reports");
  });
});
