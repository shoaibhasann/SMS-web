import { expect, test } from "../fixtures";

test.describe("School Admin dashboard", () => {
  test("leads with today's priorities and key figures", async ({ page }) => {
    await page.goto("/dashboard");
    const attention = page.locator("section, article").filter({ has: page.getByRole("heading", { name: "Needs attention" }) }).first();
    await expect(attention).toBeVisible();
    // Either at least one priority row or the calm empty line.
    await expect(attention.getByRole("link").first().or(attention.getByText("All clear for today."))).toBeVisible();

    for (const label of ["Student records", "Marked present", "Marked absent", "Collected today", "Collected this month"]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByText("Some dashboard data could not be loaded")).toHaveCount(0);
  });

  test("primary actions open attendance and fees", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Mark attendance" }).click();
    await expect(page).toHaveURL(/\/modules\/attendance/);
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Record payment" }).click();
    await expect(page).toHaveURL(/\/modules\/fees/);
  });

  test("shows recent results and school updates", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Recent results" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "School updates" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Learning activity" })).toBeVisible();
  });
});
