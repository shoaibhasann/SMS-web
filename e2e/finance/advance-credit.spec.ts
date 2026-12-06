import { expect, openModule, test } from "../fixtures";

test.describe("Advance credit", () => {
  test("selects a student to open their credit account", async ({ page }) => {
    await openModule(page, "advance-credit");
    const context = page.getByRole("region", { name: "Advance credit context", exact: true });
    const prompt = page.getByText("Choose a student to open their credit account.", { exact: true });
    await expect(prompt).toBeVisible();
    await context.getByRole("combobox", { name: "Credit student", exact: true }).selectOption({ label: "DEMO-601 · Aarav Sharma" });
    await expect(prompt).toBeHidden();
  });
});
