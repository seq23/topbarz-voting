// The customer walk (booth/walk/walk.spec.mjs): a real browser, Chromium AND WebKit, at the sizes a booth meets, on GitHub CI against
// `wrangler pages dev` on a migrated and seeded LOCAL database (npm run e2e:prepare). Kept apart from e2e/ so the journeys there stay as they are.
// Standard: ~/Work/tasks/walk-scroll-standard.md: phone 390x844 (touch), tablet 820x1180 (touch), desktop 1440x900, plus the booth's own
// iPad at 1024x1366, and the first screen at 320x640. Every project also records a video next to its filmstrip.
import { defineConfig } from "@playwright/test";
import path from "node:path";

const PORT = 8789;
const OUT = path.join(import.meta.dirname, "..", "walk-out");
const SIZES = {
  "phone-390": { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  "tablet-820": { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 },
  "ipad-1024": { viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 },
  "desktop-1440": { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 },
};
const walkProjects = [];
for (const browserName of ["webkit", "chromium"]) {
  for (const [size, use] of Object.entries(SIZES)) {
    const name = `${size}-${browserName}`;
    walkProjects.push({ name, testMatch: /walk\.spec\.mjs/, outputDir: path.join(OUT, "_video", name), use: { browserName, ...use, video: { mode: "on", size: use.viewport } } });
  }
  const name = `first-320-${browserName}`;
  walkProjects.push({ name, testMatch: /first-screen\.spec\.mjs/, outputDir: path.join(OUT, "_video", name), use: { browserName, viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, video: { mode: "on", size: { width: 320, height: 640 } } } });
}

export default defineConfig({
  testDir: ".",
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "off" },
  projects: walkProjects,
  webServer: {
    command: "npm run dev -- --ip 127.0.0.1",
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
