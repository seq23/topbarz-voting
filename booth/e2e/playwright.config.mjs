// Browser journeys for the booth app. They run on GitHub CI against `wrangler pages dev` on a migrated and seeded LOCAL database
// (npm run migrate:local, then node scripts/seed.mjs --target local). The gate password is the non-secret local value from the dev script.
import { defineConfig, devices } from "@playwright/test";

const PORT = 8789;
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs/,
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "off" },
  projects: [
    { name: "ipad", use: { ...devices["iPad Pro 11"], browserName: "chromium", viewport: { width: 1024, height: 1366 }, isMobile: false } },
    { name: "iphone", use: { ...devices["iPhone 13"], browserName: "webkit" } },
    { name: "small-320", use: { browserName: "chromium", viewport: { width: 320, height: 640 }, colorScheme: "dark" } },
  ],
  webServer: {
    command: "npm run dev -- --ip 127.0.0.1",
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
