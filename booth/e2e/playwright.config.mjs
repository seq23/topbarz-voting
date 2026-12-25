// Browser journeys for the booth app. They run on GitHub CI against `wrangler pages dev` on a migrated and seeded LOCAL database
// (npm run e2e:prepare). The gate password is the non-secret local value from the dev script.
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

import { MAIL_BINDINGS } from "./mail-stub.mjs";

const PORT = 8789;
const VOICE = path.join(import.meta.dirname, "fixtures", "out", "voice.wav"); // what the fake microphone hears (e2e/prepare.mjs makes it)
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs/,
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "off" },
  projects: [
    { name: "ipad", testIgnore: /zzz-pictures/, use: { ...devices["iPad Pro 11"], browserName: "chromium", viewport: { width: 1024, height: 1366 }, isMobile: false, launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${VOICE}`, "--autoplay-policy=no-user-gesture-required"] } } },
    { name: "iphone", testIgnore: /zzz-pictures/, use: { ...devices["iPhone 13"], browserName: "webkit" } },
    { name: "small-320", testIgnore: /zzz-pictures/, use: { browserName: "chromium", viewport: { width: 320, height: 640 }, colorScheme: "dark" } },
    { name: "pictures", testMatch: /zzz-pictures/, use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
  webServer: {
    command: `npm run dev -- --ip 127.0.0.1 ${MAIL_BINDINGS.map((b) => `--binding ${b}`).join(" ")}`,
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
