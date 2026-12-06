import { expect, openModule, test } from "../fixtures";

test.describe("Guardian published results", () => {
  test("opens the results workspace and offers both linked children", async ({ page }) => {
    await openModule(page, "results");
    const results = page.getByRole("region", { name: "Student published results", exact: true });
    await expect(results.getByRole("heading", { level: 1, name: "Published results", exact: true })).toBeVisible();
    const picker = results.getByRole("combobox", { name: "Select child", exact: true });
    await expect(picker.getByRole("option", { name: "Aarav Sharma · DEMO-601", exact: true })).toHaveCount(1);
    await picker.selectOption({ label: "Advik Sharma · DEMO-701" });
    await expect(picker.getByRole("option", { name: "Advik Sharma · DEMO-701", exact: true, selected: true })).toHaveCount(1);
    await expect(results.getByRole("button", { name: "Refresh published results", exact: true })).toBeVisible();
  });
});
