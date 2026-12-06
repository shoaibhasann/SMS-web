import { expect, openModule, test } from "../fixtures";

test.describe("Guardian fee receipts", () => {
  test("shows a paid receipt for the selected child", async ({ page }) => {
    await openModule(page, "invoices");
    await expect(page.getByRole("heading", { level: 1, name: "Fee receipts", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Select child", exact: true }).selectOption({ label: "Aarav Sharma · DEMO-601" });
    const receipts = page.getByRole("list", { name: "Receipt history", exact: true });
    await expect(receipts.getByRole("listitem").getByText("Paid", { exact: true }).first()).toBeVisible();
  });
});
