// /join on the NYE night (Scooter, 1 Jan 2027): a photo grid with its credit, then "Make a diss track
// to 2026", then the beats, then the line's form; and the beats show before anyone signs up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { NYE_COPY } from '../public/js/join-copy.js';

const html = readFileSync('public/join.html', 'utf8');
const js = readFileSync('public/js/join.js', 'utf8');

test('the order is photos, headline, beats, then the sign-up form', () => {
  const at = ['id="tbz-join-night"', 'class="booth-grid"', 'id="tbz-join-credit"', 'id="tbz-join-night-headline"', 'id="tbz-join-beat-panel"', 'id="tbz-join-intro"', 'id="tbz-join-form"']
    .map((id) => { const i = html.indexOf(id); assert.ok(i >= 0, `missing ${id}`); return i; });
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test('six photos, each on disk with words for a screen reader, and their credit', () => {
  const imgs = [...html.matchAll(/<img src="(\/img\/booth\/[^"]+)"[^>]*alt="([^"]*)"/g)];
  assert.equal(imgs.length, 6);
  for (const [, src, alt] of imgs) { assert.ok(existsSync(`public${src}`), src); assert.ok(alt.length > 10); }
  assert.equal(NYE_COPY.photoCredit, 'Photos: Olufemi Yessoufou');
  assert.equal(NYE_COPY.pageHeadline, 'Make a diss track to 2026');
  assert.match(readFileSync('public/css/site.css', 'utf8'), /\.booth-grid \{[^}]*repeat\(2,/);
});

test('the beats start on the first visit, not only after signing up', () => {
  assert.match(js, /which === "form" \|\| which === "done"/);
  assert.match(js, /if \(withBeats\) beats\.start\(\)/);
});
