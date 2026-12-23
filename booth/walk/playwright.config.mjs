// The customer walk (booth/walk/walk.spec.mjs): WebKit at the three sizes a booth meets, on GitHub CI against `wrangler pages dev`
// on a migrated and seeded LOCAL database (npm run e2e:prepare). Kept apart from e2e/ so the browser journeys there stay as they are.
import { defineConfig, devices } from "@playwright/test";

const PORT = 8789;
const ipad = (width, height) => ({ ...devices["iPad Pro 11"], browserName: "webkit", viewport: { width, height } });
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs/,
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "off" },
  projects: [
    { name: "ipad-1024x1366", use: ipad(1024, 1366) },
    { name: "ipad-820x1180", use: ipad(820, 1180) },
    { name: "phone-390x844", use: { ...devices["iPhone 13"], browserName: "webkit", viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npm run dev -- --ip 127.0.0.1",
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
