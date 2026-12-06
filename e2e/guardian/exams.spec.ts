import { expect, openModule, test } from "../fixtures";

test.describe("Guardian exam schedule", () => {
  test("shows the upcoming exams view", async ({ page }) => {
    await openModule(page, "exams");
    await expect(page.getByRole("heading", { level: 1, name: "Exam schedule", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh exam schedule", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Upcoming exams", exact: true })).toHaveAttribute("aria-busy", "false");
  });
});
