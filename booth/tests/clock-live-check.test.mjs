// The deploy's live check of the clock route, run as the shell script it is, against a stand-in route. No network, no real token.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const workflow = readFileSync(path.resolve(import.meta.dirname, "../../.github/workflows/booth-deploy.yml"), "utf8");
const step = workflow.split("- name: Live check (the clock route")[1].split("\n  production:")[0];
const script = step.split("run: |\n")[1].replace(/^ {10}/gm, "");

// `answers` is what the route says to each call with no token, in turn (the last one repeats).
async function run(answers) {
  let bare = 0;
  const server = http.createServer((req, res) => {
    const [status, body] = req.headers.authorization ? [200, '{"ok":true}'] : answers[Math.min(bare++, answers.length - 1)];
    res.writeHead(status);
    res.end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const local = script.replace(/url=https:\S+/, `url=http://127.0.0.1:${server.address().port}/api/clock/tick`);
  const child = spawn("bash", ["-e", "-c", `sleep() { :; }\n${local}`], { env: { ...process.env, CLOCK_TOKEN: "test-token-not-real" } });
  const status = await new Promise((r) => child.on("close", r));
  server.close();
  return { status, bare };
}
const OLD = [404, "not found"], REFUSED = [403, '{"stop":"BOOTH_CLOCK_REFUSED"}'], OPEN = [200, '{"ok":true}'];

test("a new version that is not up yet is waited for", async () => {
  assert.deepEqual(await run([OLD, OLD, REFUSED]), { status: 0, bare: 3 });
});

test("a route that answers 200 with no token fails at once", async () => {
  assert.deepEqual(await run([OPEN, REFUSED]), { status: 1, bare: 1 });
});

test("a route that never refuses fails after six tries", async () => {
  assert.deepEqual(await run([OLD]), { status: 1, bare: 6 });
});
