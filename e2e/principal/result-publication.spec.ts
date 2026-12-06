import { expect, openModule, test } from "../fixtures";

test.describe("Result publication", () => {
  test("opens the review list and filters publication requests", async ({ page }) => {
    await openModule(page, "published-results");
    const review = page.getByRole("region", { name: "Result publication review", exact: true });
    const status = review.getByRole("combobox", { name: "Request status", exact: true });
    const next = review.getByRole("button", { name: "Next results", exact: true });
    await expect(review.getByRole("heading", { name: "Result publication requests", exact: true })).toBeVisible();
    await expect(status.getByRole("option", { name: "Pending review", exact: true, selected: true })).toHaveCount(1);
    await expect(next).toBeVisible();
    await status.selectOption({ label: "Published" });
    await expect(status.getByRole("option", { name: "Published", exact: true, selected: true })).toHaveCount(1);
    await expect(next).toBeVisible();
  });
});
