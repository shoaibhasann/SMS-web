import { expect, openModule, test } from "../fixtures";

test.describe("Teacher attendance register", () => {
  test.beforeEach(async ({ page }) => { await openModule(page, "attendance"); });

  test("lists students with each attendance status and the bulk marking control", async ({ page }) => {
    const editor = page.getByRole("region", { name: "Attendance editor", exact: true });
    const roster = editor.getByRole("region", { name: "Students in attendance register", exact: true });
    await expect(roster.getByText("Aarav Sharma", { exact: true })).toBeVisible();
    await expect(roster.getByText("Ananya Verma", { exact: true })).toBeVisible();
    await expect(roster.getByText("Unmarked", { exact: true }).first()).toBeVisible();
    const choices = roster.getByRole("radiogroup", { name: "Attendance for Aarav Sharma", exact: true });
    for (const name of ["Present", "Absent", "Late", "Half Day", "Leave"]) {
      await expect(choices.getByRole("radio", { name, exact: true })).toBeVisible();
    }
    await expect(editor.getByRole("button", { name: "Mark unmarked present", exact: true })).toBeVisible();
  });

  test("marks an attendance change locally and discards it on reload", async ({ page }) => {
    const editor = page.getByRole("region", { name: "Attendance editor", exact: true });
    const choices = editor.getByRole("radiogroup", { name: "Attendance for Aarav Sharma", exact: true });
    const present = choices.getByRole("radio", { name: "Present", exact: true });
    const save = editor.getByRole("button", { name: "Save Attendance", exact: true });
    const unmarked = editor.getByText("Unmarked", { exact: true });
    await expect(unmarked.first()).toBeVisible();
    const unmarkedCount = await unmarked.count();
    await expect(save).toBeDisabled();
    await expect(present).toBeEnabled();
    await expect(present).not.toBeChecked();
    await present.press("Space");
    await expect(present).toBeChecked();
    await expect(save).toBeEnabled();
    await expect(unmarked).toHaveCount(unmarkedCount - 1);

    page.once("dialog", (dialog) => dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
    await page.reload();
    await expect(unmarked).toHaveCount(unmarkedCount);
    await expect(present).not.toBeChecked();
    await expect(save).toBeDisabled();
  });
});
