import { expect, openModule, test } from "../fixtures";

test.describe("Students", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "students"); });

  test("shows the first class roster without extra clicks", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Current class roster" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Edit details for / }).first()).toBeVisible();
    await expect(page.getByRole("combobox", { name: "School" })).toHaveCount(0);
  });

  test("Edit details opens and closes without saving", async ({ page }) => {
    const edit = page.getByRole("button", { name: /^Edit details for / }).first();
    await edit.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("switching section reloads the roster", async ({ page }) => {
    const klass = page.getByLabel("Class").first();
    const current = await klass.evaluate((element) => (element as HTMLSelectElement).selectedOptions[0]?.text ?? "");
    const options = await klass.locator("option").allTextContents();
    const other = options.find((text) => text.trim() && text !== current && !/select/i.test(text));
    test.skip(!other, "Only one class in the demo school");
    await klass.selectOption({ label: other! });
    await expect(page.getByRole("heading", { name: "Current class roster" })).toBeVisible();
  });
});
