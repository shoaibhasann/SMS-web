import { expect, openModule, test } from "../fixtures";

test.describe("Notices", () => {
  test("lists the latest school notice for reception", async ({ page }) => {
    await openModule(page, "notices");
    const notices = page.getByRole("region", { name: "Recent school notices", exact: true });
    await expect(notices.getByRole("heading", { name: "Winter vacation schedule", exact: true })).toBeVisible();
  });
});
