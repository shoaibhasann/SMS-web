import { defineConfig, devices } from "@playwright/test";
import { roleProjects } from "./e2e/roles";

// Local secrets for E2E runs live in the gitignored .env.e2e.local (see e2e/README.md).
try { process.loadEnvFile(".env.e2e.local"); } catch { /* use the shell environment */ }

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    ...roleProjects.map(({ name, role }) => ({
      name,
      testMatch: `**/${name}/*.spec.ts`,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, storageState: `e2e/.auth/${role}.json` },
    })),
  ],
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: "npm run dev",
    url: baseURL,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
