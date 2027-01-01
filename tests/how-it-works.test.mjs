// Scooter's "How it works" block (31 Dec 2026): on the beats page, his four steps and icons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const steps = [
  'Put your name on the list to jump in the booth',
  'three attempts to record a 60 second track',
  'they will mix and master your track',
  'upload album artwork and share it',
];

// Scooter, 1 Jan 2027: How it works comes off the sign-up page; it stays on the beats page.
test('public/join.html no longer shows How it works', () => {
  const html = readFileSync('public/join.html', 'utf8');
  assert.doesNotMatch(html, /how-title|how-steps|\/img\/how-\d/);
  for (const s of steps) assert.ok(!html.includes(s), `still there: ${s}`);
});

for (const page of ['public/select.html']) {
  test(`${page} shows How it works with all four steps and icons`, () => {
    const html = readFileSync(page, 'utf8');
    assert.match(html, /class="how-title">How it works</);
    for (const s of steps) assert.ok(html.includes(s), `missing step: ${s}`);
    for (let i = 1; i <= 4; i++) {
      assert.ok(html.includes(`/img/how-${i}.png`));
      assert.ok(existsSync(`public/img/how-${i}.png`));
    }
  });
}
