import { expect, openModule, test } from "../fixtures";

test.describe("Teacher notices", () => {
  test("shows published school notices", async ({ page }) => {
    await openModule(page, "notices");
    const notices = page.getByRole("region", { name: "Recent school notices", exact: true });
    await expect(notices.getByRole("heading", { name: "Winter vacation schedule", exact: true })).toBeVisible();
  });
});
