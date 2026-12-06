import { expect, openModule, test } from "../fixtures";

test.describe("Notices", () => {
  test("lists published notices and offers a write form", async ({ page }) => {
    await openModule(page, "notices");
    await expect(page.getByRole("tab", { name: "All notices" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "School notices" })).toBeVisible();
    await page.getByRole("tab", { name: "Write notice" }).click();
    await expect(page.getByRole("heading", { name: "Publish a notice" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  });
});
