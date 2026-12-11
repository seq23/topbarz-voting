// no-petty-tests: a size or count of our own text warns, never fails (tests/soft-limit.mjs).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { softMax, softMin, wordCount } from "./soft-limit.mjs";

let seen = [];
const realWarn = console.warn;
beforeEach(() => { seen = []; console.warn = (m) => seen.push(String(m)); });
afterEach(() => { console.warn = realWarn; });

test("softMax is quiet under 90% of the limit, warns inside the last 10% and past it, and never throws", () => {
  assert.equal(softMax(89, 100, "t"), false);
  assert.equal(seen.length, 0);
  assert.equal(softMax(90, 100, "t"), true);
  assert.equal(softMax(100, 100, "t"), true);
  assert.doesNotThrow(() => softMax(10_000, 100, "t"));
  assert.equal(softMax(10_000, 100, "t"), true);
  assert.ok(seen.every((m) => /^SOFT LIMIT t:/.test(m)), "every warning is marked SOFT LIMIT");
});

test("softMin is quiet above 110% of the floor, warns inside the first 10% and below it, and never throws", () => {
  assert.equal(softMin(111, 100, "t"), false);
  assert.equal(seen.length, 0);
  assert.equal(softMin(110, 100, "t"), true);
  assert.equal(softMin(0, 100, "t"), true);
  assert.doesNotThrow(() => softMin(-1, 100, "t"));
});

test("a value that could not be measured warns rather than passing quietly", () => {
  assert.equal(softMax(Number.NaN, 100, "t"), true);
  assert.equal(softMin(undefined, 100, "t"), true);
  assert.equal(seen.length, 2);
});

test("counts words on whitespace", () => {
  assert.equal(wordCount("  one two\nthree  "), 3);
  assert.equal(wordCount(""), 0);
});
