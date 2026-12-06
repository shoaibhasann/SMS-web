import { expect, openModule, test } from "../fixtures";

test.describe("Guardian homework", () => {
  test("opens the homework history and applies a year filter", async ({ page }) => {
    await openModule(page, "homework");
    await expect(page.getByRole("heading", { level: 2, name: "Homework", exact: true })).toBeVisible();
    const history = page.getByRole("region", { name: "Academic history scope", exact: true });
    const year = history.getByRole("combobox", { name: "History year", exact: true });
    await year.selectOption({ label: "All available years" });
    await expect(year.getByRole("option", { name: "All available years", exact: true, selected: true })).toHaveCount(1);
    const apply = history.getByRole("button", { name: "Apply history filters", exact: true });
    await apply.click();
    await expect(apply).toBeEnabled();
  });
});
