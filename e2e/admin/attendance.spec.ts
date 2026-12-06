import { expect, openModule, test } from "../fixtures";

test.describe("Attendance", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "attendance"); });

  test("opens on today's progress for every section", async ({ page }) => {
    await expect(page.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: /Today.s attendance progress/ })).toBeVisible();
    await expect(page.getByText(/\d+ of \d+ marked/).first()).toBeVisible();
  });

  test("Register tab offers the class and section register", async ({ page }) => {
    await page.getByRole("tab", { name: "Register" }).click();
    await expect(page.getByRole("combobox", { name: "Class" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Section" })).toBeVisible();
  });

  test("Corrections and Gate tabs open", async ({ page }) => {
    for (const name of ["Corrections", "Gate"]) {
      const tab = page.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
  });
});
