import { expect, openModule, test } from "../fixtures";

test.describe("Student published results", () => {
  test("opens the published results workspace", async ({ page }) => {
    await openModule(page, "results");
    const results = page.getByRole("region", { name: "Student published results", exact: true });
    await expect(results.getByRole("heading", { level: 1, name: "Published results", exact: true })).toBeVisible();
    await expect(results.getByRole("button", { name: "Refresh published results", exact: true })).toBeVisible();
  });
});
