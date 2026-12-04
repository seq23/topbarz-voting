// The counters' cleanup never deletes a window that is still running.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS } from "../functions/_lib/config.js";
import { ipBucket, ipHash, sha256Hex } from "../functions/_lib/http.js";
import { LONGEST_WINDOW_S, maybePrune, pruneCutoff } from "../functions/_lib/ratelimit.js";
import { makeEnv } from "./helpers.mjs";

const DAY = LIMITS.boothUploadsPerDay.window;

test("the prune cutoff is the longest window in LIMITS (the day counter), never a shorter fixed number", () => {
  assert.equal(LONGEST_WINDOW_S, DAY);
  assert.equal(DAY, 86400);
  const now = Date.UTC(2026, 9, 9, 22, 20, 0);
  assert.equal(pruneCutoff(now), Math.floor(now / 1000) - DAY);
});

test("a forced prune at 22:20 UTC keeps today's live day row and removes a window that has ended", async () => {
  const fresh = await makeEnv();
  try {
    const now = Date.UTC(2026, 9, 9, 22, 20, 0);
    const dayStart = Math.floor(now / 1000 / DAY) * DAY; // 00:00 UTC today, 22 h 20 m ago
    const deadHour = Math.floor(now / 1000 / 3600) * 3600 - 2 * DAY; // an hour window from two days ago
    await fresh.env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES ('booth-uploads-day', ?1, 299), ('ip:dead', ?2, 7)").bind(dayStart, deadHour).run();
    const pending = [];
    maybePrune({ env: fresh.env, waitUntil: (p) => pending.push(p) }, now, 0);
    assert.equal(pending.length, 1, "a roll of 0 forces the prune");
    await Promise.all(pending);
    const rows = (await fresh.env.DB.prepare("SELECT key, count FROM rate_limits ORDER BY key").all()).results;
    assert.deepEqual(rows, [{ key: "booth-uploads-day", count: 299 }], "the live day row survives; the dead hour row is gone");
    const skipped = [];
    maybePrune({ env: fresh.env, waitUntil: (p) => skipped.push(p) }, now, 0.5);
    assert.equal(skipped.length, 0, "a roll above 0.02 does nothing");
  } finally { await fresh.dispose(); }
});

test("a connection is counted as its IPv4 address, or its IPv6 /64; an IPv4 hash is exactly what it was before 4 Dec 2026", async () => {
  for (const [ip, bucket] of [
    ["203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
    ["2001:0db8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"],
    ["2001:DB8:1:2::9", "2001:db8:1:2::/64"],
    ["[2001:db8:1:2::9]", "2001:db8:1:2::/64"],
    ["fe80::1%en0", "fe80:0:0:0::/64"],
    ["2001:db8:1:3::1", "2001:db8:1:3::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:198.51.100.7", "198.51.100.7"],
    ["64:ff9b:1:2::c000:201", "64:ff9b:1:2::/64"],
    ["1:2:3:4:5:6:7:8", "1:2:3:4::/64"],
    ["1::2:3:4:5:6:7:8", "1::2:3:4:5:6:7:8"],
    ["2001:db8::1::2", "2001:db8::1::2"],
    ["unknown", "unknown"],
  ]) assert.equal(ipBucket(ip), bucket, ip);
  const env = { VOTER_TOKEN_SECRET: "s" };
  const at = (ip) => ipHash(new Request("https://voting.test/", { headers: { "cf-connecting-ip": ip } }), env);
  assert.equal(await at("198.51.100.7"), (await sha256Hex("s|198.51.100.7")).slice(0, 24), "IPv4: the same hash as before, so no count or stored hash moves");
  assert.equal(await at("2001:db8:1:2::1"), await at("2001:db8:1:2:dead:beef:0:1"), "one /64, one hash");
  assert.notEqual(await at("2001:db8:1:2::1"), await at("2001:db8:1:3::1"));
  assert.notEqual(await at("198.51.100.7"), await at("198.51.100.8"));
});
