import { expect, openModule, test } from "../fixtures";

test.describe("Teacher result publication", () => {
  test("shows the assessment preview and publication requests", async ({ page }) => {
    await openModule(page, "published-results");
    const preview = page.getByRole("region", { name: "Assessment publication preview", exact: true });
    await expect(preview.getByRole("combobox", { name: "Assessment", exact: true })).toBeVisible();
    await expect(preview.getByRole("heading", { name: "Unit Test 1", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "My publication requests", exact: true })).toBeVisible();
  });
});
