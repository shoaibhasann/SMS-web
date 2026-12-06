import { expect, openModule, test } from "../fixtures";

test.describe("Student homework", () => {
  test("shows the homework history filters", async ({ page }) => {
    await openModule(page, "homework");
    await expect(page.getByRole("heading", { level: 2, name: "Homework", exact: true })).toBeVisible();
    const history = page.getByRole("region", { name: "Academic history scope", exact: true });
    await expect(history.getByRole("combobox", { name: "History year", exact: true })).toBeVisible();
    await expect(history.getByRole("button", { name: "Apply history filters", exact: true })).toBeEnabled();
  });
});
