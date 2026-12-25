// The customer walk has to run on every PR and has to check what its taps did (engineering check on #62).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const steps = (file, id) => JSON.parse(read(file)).journeys.find((j) => j.id === id).steps;
const after = (list, match) => list.slice(list.findIndex(match) + 1);
const tapsTopVoted = (s) => s.tap === "button=Top Voted";

test("the walk runs on every pull request: no paths filter", () => {
  const on = read(".github/workflows/journeys.yml").split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.match(on, /^  pull_request:\s*$/m);
  assert.doesNotMatch(on, /paths(-ignore)?:/);
});

test("the local walk proves the search hides songs and Top Voted reorders them", () => {
  const walk = steps("journeys-local.json", "fan-finds-a-song-and-sorts");
  const searched = after(walk, (s) => s.fill?.["Find a song by artist"] === "Ben").map((s) => s.see ?? "");
  // The one matching card sits between the order line and the prize: no other card is left on the page.
  assert.ok(searched.some((t) => /fresh shuffle\. Ben Walker .* The prize$/.test(t)), "nothing checks that the other songs are gone");
  const sorted = after(walk, tapsTopVoted).map((s) => s.see ?? "");
  assert.ok(sorted.some((t) => /most-voted songs first\. Dee Walker .* Cy Walker$/.test(t)), "nothing checks the new order");
  // The order is only fixed because the throwaway data gives Dee the most likes, then Cy.
  assert.match(read("scripts/walk-server.mjs"), /WALK_LIKES = \{ "walk-dee": 3, "walk-cy": 2, "walk-ben": 1 \}/);
});

test("the live walk checks what tapping Top Voted did", () => {
  const next = after(steps("journeys.json", "live-fan-opens-the-vote-page"), tapsTopVoted)[0];
  assert.equal(next.see, "Showing the most-voted songs first.");
});
