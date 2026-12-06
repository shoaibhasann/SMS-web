import { expect, openModule, test } from "../fixtures";

test.describe("Student attendance", () => {
  test("shows official attendance filters and saved daily records", async ({ page }) => {
    await openModule(page, "attendance");
    const summary = page.getByRole("region", { name: "Official attendance", exact: true });
    for (const name of ["Academic year", "Reporting month"]) {
      await expect(summary.getByRole("combobox", { name, exact: true })).toBeVisible();
    }
    await expect(summary.getByRole("button", { name: "Download PDF", exact: true })).toBeVisible();

    const history = page.getByRole("table", { name: "Attendance history", exact: true });
    await expect(history.getByRole("columnheader", { name: "Date", exact: true })).toBeVisible();
    await expect(history.getByRole("columnheader", { name: "Status", exact: true })).toBeVisible();
    await expect(history.getByRole("cell", { name: "Present", exact: true }).first()).toBeVisible();
  });
});
