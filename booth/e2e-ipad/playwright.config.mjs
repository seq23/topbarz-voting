// The booth on an iPad, in WebKit (Safari's engine), with Playwright's own iPad descriptions, upright and on its side.
// Runs on GitHub CI (.github/workflows/booth-ipad.yml) against `wrangler pages dev` on a migrated, seeded LOCAL database.
// The older e2e/ journeys keep their Chromium "ipad" project for the fake microphone; these are the real-engine layout checks.
// Device list: https://playwright.dev/docs/emulation#devices
import { defineConfig, devices } from "@playwright/test";

const PORT = 8789;
const device = (name) => {
  const d = devices[name];
  if (!d) throw new Error(`IPAD_DEVICE_MISSING: Playwright has no device named "${name}"`);
  if (d.defaultBrowserType !== "webkit") throw new Error(`IPAD_DEVICE_NOT_WEBKIT: "${name}"`);
  return d;
};

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs/,
  timeout: 90_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "ipad-gen7-portrait", use: { ...device("iPad (gen 7)") } },
    { name: "ipad-gen7-landscape", use: { ...device("iPad (gen 7) landscape") } },
    { name: "ipad-pro11-portrait", use: { ...device("iPad Pro 11") } },
    { name: "ipad-pro11-landscape", use: { ...device("iPad Pro 11 landscape") } },
  ],
  webServer: {
    command: "npm run dev -- --ip 127.0.0.1",
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
