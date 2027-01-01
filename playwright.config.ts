import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";

const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const useSystemChrome =
  !process.env.CI &&
  process.platform === "win32" &&
  fs.existsSync("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: "list",
  timeout: 45_000,

  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
  },

  projects: [
    {
      name: "dashboard",
      use: {
        ...devices["Desktop Chrome"],
        ...(useSystemChrome ? { channel: "chrome" as const } : {}),
      },
      testMatch: "**/*.spec.ts",
      testIgnore: "**/extension.spec.ts",
    },
    {
      name: "extension",
      use: {
        ...devices["Desktop Chrome"],
      },
      testMatch: "**/extension.spec.ts",
    },
  ],

  webServer: {
    command: `${pnpmCmd} run dev:web`,
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
