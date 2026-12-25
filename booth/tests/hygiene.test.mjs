// The repo is public and the booth is its own app. These tests read the files themselves.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./helpers.mjs";

const REPO = path.resolve(ROOT, "..");
const SKIP_DIRS = new Set(["node_modules", ".wrangler", "test-results", "playwright-report", ".state", "exports"]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const isText = (f) => !/\.(woff2?|png|jpe?g|wav|mp3|ico|webp|lock)$/i.test(f) && !f.endsWith("package-lock.json");
const rel = (f) => path.relative(REPO, f);
const boothFiles = walk(ROOT).filter(isText);
const boothWorkflows = fs.readdirSync(path.join(REPO, ".github", "workflows")).filter((f) => f.startsWith("booth-")).map((f) => path.join(REPO, ".github", "workflows", f));
const everyBoothFile = [...boothFiles, ...boothWorkflows];
const read = (f) => fs.readFileSync(f, "utf8");
const isTestFile = (f) => rel(f).startsWith("booth/tests/");

test("booth files and workflows exist to scan (the scan is never empty)", () => {
  assert.ok(boothFiles.length > 30, `only ${boothFiles.length} files`);
  assert.ok(boothWorkflows.length >= 2, "booth-validate.yml and booth-deploy.yml");
});

test("no client or brand name from the confidential papers appears anywhere in the booth app", () => {
  const banned = [["Mc", "Dowell"].join("")];
  for (const f of everyBoothFile) {
    const t = read(f).toLowerCase();
    for (const b of banned) assert.ok(!t.includes(b.toLowerCase()), `${rel(f)} names a confidential party`);
  }
});

test("no secret literal is in any booth file (keys, webhook secrets, mail keys, private keys)", () => {
  const patterns = [
    [/\b[sr]k_(live|test)_[A-Za-z0-9]{8,}/, "stripe secret key"],
    [/\bpk_(live|test)_[A-Za-z0-9]{8,}/, "stripe publishable key"],
    [/\bwhsec_[A-Za-z0-9]{8,}/, "stripe webhook secret"],
    [/\bre_[A-Za-z0-9]{16,}/, "resend key"],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
    [/\bAKIA[0-9A-Z]{16}\b/, "aws key"],
    [/\bcfut_[A-Za-z0-9]{20,}/, "cloudflare token"],
    [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "github token"],
  ];
  for (const f of everyBoothFile) {
    const t = read(f);
    for (const [re, name] of patterns) assert.ok(!re.test(t), `${rel(f)} holds a ${name}`);
  }
});

test("no real email address is in the repo (only .invalid, .test and example domains)", () => {
  for (const f of everyBoothFile) {
    for (const m of read(f).matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
      const domain = m[1].toLowerCase();
      if (/\.(invalid|test)$/.test(domain) || /^example\.(com|org|net)$/.test(domain) || domain === "users.noreply.github.com" || domain === "anthropic.com" || domain === "noreply.anthropic.com") continue;
      assert.fail(`${rel(f)} holds the address ${m[0].slice(0, 3)}…@${domain}`);
    }
  }
});

test("the booth never names the voting site's project, database or bucket", () => {
  const votingToml = read(path.join(REPO, "wrangler.toml"));
  const ids = [...votingToml.matchAll(/(?:database_id|id)\s*=\s*"([0-9a-f-]{20,})"/g)].map((m) => m[1]);
  const names = [...votingToml.matchAll(/(?:database_name|bucket_name|^name)\s*=\s*"([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(ids.length >= 1 && names.length >= 2, "the voting config was found and read");
  const targets = boothFiles.filter((f) => !isTestFile(f) && !f.includes(`${path.sep}docs${path.sep}`) && !f.endsWith("CLAUDE.md")).concat(boothWorkflows);
  for (const f of targets) {
    const t = read(f);
    for (const id of ids) assert.ok(!t.includes(id), `${rel(f)} holds a voting resource id`);
    for (const n of names) {
      if (n === "topbarz-booth" || n.startsWith("topbarz-booth-")) continue;
      assert.ok(!new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(t), `${rel(f)} names the voting resource ${n}`);
    }
  }
});

test("the booth's own config names only booth resources", () => {
  const toml = read(path.join(ROOT, "wrangler.toml"));
  for (const m of toml.matchAll(/(?:database_name|bucket_name|^name)\s*=\s*"([^"]+)"/gm)) assert.match(m[1], /^topbarz-booth(-|$)/, m[1]);
  assert.match(toml, /BOOTH_MODE\s*=\s*"closed"/, "production is closed until the launch");
});

test("only db modules prepare SQL: no route, script or helper builds a statement of its own", () => {
  const sources = boothFiles.filter((f) => /\.(js|mjs)$/.test(f) && !isTestFile(f) && !rel(f).startsWith("booth/e2e/") && !rel(f).startsWith("booth/public/"));
  const offenders = sources.filter((f) => /\.prepare\(/.test(read(f)) && !/(^|\/)db\.js$/.test(f.split(path.sep).join("/")));
  assert.deepEqual(offenders.map(rel), []);
});

test("nothing in the app updates or deletes audit_log rows", () => {
  for (const f of boothFiles.filter((x) => /\.(js|mjs)$/.test(x) && !isTestFile(x))) {
    const t = read(f);
    assert.ok(!/(UPDATE|DELETE\s+FROM)\s+audit_log/i.test(t), `${rel(f)} changes audit_log`);
  }
  const migrations = boothFiles.filter((f) => f.includes(`${path.sep}migrations${path.sep}`)).map(read).join("\n");
  assert.match(migrations, /CREATE TRIGGER audit_log_no_update/);
  assert.match(migrations, /CREATE TRIGGER audit_log_no_delete/);
});

test("the front end has no inline script, no third-party host and no eval", () => {
  for (const f of boothFiles.filter((x) => rel(x).startsWith("booth/public/") && /\.(html|js|css)$/.test(x))) {
    const t = read(f);
    if (f.endsWith(".html")) for (const m of t.matchAll(/<script\b([^>]*)>/gi)) assert.match(m[1], /\bsrc=/, `${rel(f)} has an inline script`);
    assert.ok(!/\beval\(|new Function\(/.test(t), `${rel(f)} uses eval`);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(t.replace(/<!--[\s\S]*?-->/g, "")), `${rel(f)} reaches out to another host`);
  }
});

test("migrations: numbered, the first one is the full schema, later ones are additive", () => {
  const dir = path.join(ROOT, "migrations");
  const files = fs.readdirSync(dir).sort();
  assert.ok(files.length >= 1);
  for (const f of files) assert.match(f, /^\d{4}_[a-z0-9_]+\.sql$/, f);
  for (const f of files.slice(1)) {
    assert.ok(!/\bDROP\s+(TABLE|COLUMN)|\bDELETE\s+FROM|\bTRUNCATE/i.test(read(path.join(dir, f))), `${f} destroys data`);
  }
  assert.equal(Number(files[0].slice(0, 4)), 1);
  // P0 owns 0001 to 0099 only; P1 0100s, P2 0200s, P3 0300s, P4 0400s, P5 0500s are other PRs' ranges (docs/BOOTH.md).
  const mine = files.filter((f) => Number(f.slice(0, 4)) < 100);
  assert.ok(mine.length >= 1);
});

test("workflows: booth runs only on booth paths; the voting workflows ignore booth paths; production deploys by hand", () => {
  const wf = (n) => read(path.join(REPO, ".github", "workflows", n));
  // Both triggers of the voting Validate skip a booth-only change. The voting Deploy has no push or pull_request trigger (it fires
  // only when Validate completes on main, and GitHub allows no paths filter on workflow_run), so Validate's ignore is what keeps it still.
  const votingValidate = wf("validate.yml");
  for (const trigger of ["pull_request", "push"]) {
    const block = votingValidate.match(new RegExp(`^  ${trigger}:\\n([\\s\\S]*?)(?=^  \\S|^\\S|$(?![\\s\\S]))`, "m"));
    assert.ok(block && /paths-ignore:\s*\n\s*-\s*["']?booth\/\*\*["']?/.test(block[1]), `validate.yml ${trigger} does not ignore booth/**`);
  }
  assert.ok(!/^\s{2}(push|pull_request):/m.test(wf("deploy.yml")), "the voting deploy gained a push or pull_request trigger");
  const validate = wf("booth-validate.yml");
  assert.match(validate, /booth\/\*\*/);
  assert.match(validate, /working-directory:\s*booth|cd booth|booth\//);
  const deploy = wf("booth-deploy.yml");
  assert.match(deploy, /workflow_dispatch/);
  // The production job runs only on a manual dispatch.
  const prod = deploy.slice(deploy.search(/^\s{2}production:/m));
  assert.match(prod, /github\.event_name == 'workflow_dispatch'/);
  // ... and only from main: a dispatch from any other branch or tag skips the job.
  const prodIf = prod.match(/^ {4}if: (.*)$/m)?.[1] || "";
  assert.match(prodIf, /&& github\.ref == 'refs\/heads\/main'$/);
  assert.ok(!prodIf.includes("||"), "no other way into the production job");
  assert.ok(!/topbarz-voting/.test(deploy), "the booth deploy never names the voting project");
});

test("workflows: staging deploys only from main, by a green push run on main or a dispatch run from main", () => {
  const deploy = read(path.join(REPO, ".github", "workflows", "booth-deploy.yml"));
  const start = deploy.search(/^ {2}staging:/m);
  const end = deploy.search(/^ {2}production:/m);
  assert.ok(start > 0 && end > start, "the staging job is found");
  const stagingBlock = deploy.slice(start, end);
  const ifBlock = stagingBlock.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1] || "";
  assert.ok(ifBlock.length > 0, "the staging job has a folded if");
  // Split the condition into its two ways in; each must name main.
  const ways = ifBlock.replace(/\n\s*/g, " ").split("||").map((s) => s.trim());
  assert.equal(ways.length, 2, "exactly two ways into staging");
  const dispatch = ways.find((w) => w.includes("workflow_dispatch"));
  const run = ways.find((w) => w.includes("workflow_run"));
  assert.ok(dispatch && run, "one way is a dispatch, the other a workflow_run");
  assert.match(dispatch, /github\.ref == 'refs\/heads\/main'/, "a manual staging dispatch from another branch or tag deploys");
  assert.match(run, /github\.event\.workflow_run\.head_branch == 'main'/, "a staging run for a non-main validate deploys");
  assert.match(run, /workflow_run\.conclusion == 'success'/, "a red validate run deploys staging");
  assert.match(run, /workflow_run\.event == 'push'/, "a pull request validate run deploys staging");
  // The checkout is of the commit that was validated, never a branch name typed in.
  assert.match(stagingBlock, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}/);
});

test("BOOTH.md tells the team the voting Pages project also builds booth-only branch previews, and how to skip them", () => {
  const doc = read(path.join(REPO, "booth", "docs", "BOOTH.md"));
  assert.match(doc, /Branch previews of the voting project/);
  assert.match(doc, /\[CI Skip\]/);
  assert.match(doc, /\[CF-Pages-Skip\]/);
  assert.match(doc, /harmless/i);
});

test("workflows: no unquoted one-line name, run or if value holds a colon and space (GitHub rejects the whole file as invalid YAML)", () => {
  assert.ok(boothWorkflows.length >= 2, "the scan sees both booth workflows");
  const bad = [];
  for (const file of boothWorkflows) {
    read(file).split("\n").forEach((line, i) => {
      const m = line.match(/^\s*(?:- )?(?:name|run|if):\s+([^"'|>\s].*)$/);
      if (m && /:(\s|$)/.test(m[1])) bad.push(`${path.basename(file)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("deny-list: none of the confidential PDF's distinctive numbers is in the booth app (runs where the private list exists)", (t) => {
  const file = process.env.BOOTH_DENYLIST || path.join(os.homedir(), "Work", "topbarz-booth", "denylist.txt");
  if (!fs.existsSync(file)) { t.skip("no private deny-list on this machine"); return; }
  const list = read(file).split("\n").map((s) => s.trim()).filter(Boolean);
  assert.ok(list.length > 0, "the deny-list is not empty");
  for (const f of everyBoothFile) {
    const squashed = read(f).replace(/\s+/g, "");
    list.forEach((entry, i) => assert.ok(!squashed.includes(entry), `${rel(f)} holds deny-list entry #${i + 1}`));
  }
});

// A page whose import names a file that is not there loads nothing at all, and no server test notices.
test("every import in the pages and the functions names a file that exists", () => {
  const files = [...walk(path.join(ROOT, "public", "js")), ...walk(path.join(ROOT, "functions"))].filter((f) => f.endsWith(".js"));
  const found = files.flatMap((f) => [...read(f).matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+"([./][^"]*)";/gm)].map((m) => [f, m[1]]));
  assert.ok(found.length > 100, `only ${found.length} imports read`);
  for (const [f, spec] of found) {
    const target = spec.startsWith("/") ? path.join(ROOT, "public", spec) : path.resolve(path.dirname(f), spec);
    assert.ok(fs.existsSync(target), `${rel(f)} imports ${spec}, which does not exist`);
  }
});
