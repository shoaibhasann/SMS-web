import { expect, openModule, test } from "../fixtures";

test.describe("Teacher marks entry", () => {
  test("lists submitted assessments and expands an assessment", async ({ page }) => {
    await openModule(page, "exams");
    const main = page.locator("#workspace-main");
    await expect(main.getByRole("heading", { name: "Submitted Exams / Tests", exact: true })).toBeVisible();
    const assessments = main.getByRole("article");
    const open = assessments.getByRole("button", { name: "Unit Test 1 Class 6 A · Mathematics · 20 Nov 2026 · Maximum 50 Open", exact: true });
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await open.click();
    await expect(assessments.getByRole("button", { expanded: true })).toBeVisible();
  });
});
