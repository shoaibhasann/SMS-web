import { expect, openModule, test } from "../fixtures";

test.describe("Teacher homework", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "homework"); });

  test("opens Work history and Editor", async ({ page }) => {
    const main = page.locator("#workspace-main");
    const history = main.getByRole("tab", { name: "Work history", exact: true });
    const editor = main.getByRole("tab", { name: "Editor", exact: true });
    await expect(history).toHaveAttribute("aria-selected", "true");
    await expect(main.getByRole("tabpanel", { name: "Work history", exact: true })).toBeVisible();
    await editor.click();
    await expect(editor).toHaveAttribute("aria-selected", "true");
    await expect(main.getByRole("tabpanel")).toHaveAccessibleName("Editor");
    await history.click();
    await expect(main.getByRole("heading", { name: "Submitted homework", exact: true })).toBeVisible();
  });

  test("applies class and subject filters to Work history", async ({ page }) => {
    const history = page.getByRole("tabpanel", { name: "Work history", exact: true });
    await expect(history.getByRole("combobox", { name: "History year", exact: true })).toBeVisible();
    const section = history.getByRole("combobox", { name: "Section", exact: true });
    await expect(section).toBeDisabled();
    const grade = history.getByRole("combobox", { name: "Class", exact: true });
    await grade.selectOption({ label: "Class 6" });
    await expect(section).toBeEnabled();
    const subject = history.getByRole("combobox", { name: "Subject", exact: true });
    await subject.selectOption({ label: "Mathematics" });

    const apply = history.getByRole("button", { name: "Apply history filters", exact: true });
    await apply.click();
    await expect(apply).toBeEnabled();
    await expect(grade.getByRole("option", { name: "Class 6", exact: true, selected: true })).toHaveCount(1);
    await expect(subject.getByRole("option", { name: "Mathematics", exact: true, selected: true })).toHaveCount(1);
    await expect(history.getByRole("heading", { name: "Submitted homework", exact: true })).toBeVisible();
  });
});
