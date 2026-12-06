import { expect, openModule, test } from "../fixtures";

test.describe("Guardian student leave", () => {
  test("shows leave history and opens the request tab", async ({ page }) => {
    await openModule(page, "student-leave");
    await expect(page.getByRole("heading", { level: 1, name: "Leave requests", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Select child", exact: true })).toBeVisible();
    const tabs = page.getByRole("tablist", { name: "Student leave views", exact: true });
    const history = tabs.getByRole("tab", { name: "Leave history", exact: true });
    await expect(history).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "Saved leave history", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "New leave request", exact: true }).click();
    await expect(tabs.getByRole("tab", { name: "Request leave", exact: true })).toHaveAttribute("aria-selected", "true");
    await history.click();
    await expect(page.getByRole("tabpanel", { name: "Leave history", exact: true })).toBeVisible();
  });
});
