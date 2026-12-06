import { expect, test } from "../fixtures";

test.describe("Reception dashboard", () => {
  test("opens the school office and links to notices", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "School office", level: 1, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "School notices", exact: true }).click();
    await expect(page).toHaveURL("/modules/notices");
    await expect(page.getByRole("heading", { name: "Notices", level: 1, exact: true })).toBeVisible();
  });
});
