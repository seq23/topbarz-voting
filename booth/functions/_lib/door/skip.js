// "Not here, next guest": the bar or headquarters passes over the first code in line when its guest has left. The code is not
// used up, refunded or expired: it stops holding a place and a clock, and when the guest comes back (their page, or the keypad) it
// joins the end of the line. One press takes one named code, and can be taken back for a minute.
import { settleBooth } from "./line.js";
import { backInLine, codeWithName, doorBooth, lastSkipped, markSkipped, pauseWaitingClocks, unmarkSkipped } from "./db.js";

export const UNDO_SECONDS = 60;

const undoSince = (now) => new Date(now.getTime() - UNDO_SECONDS * 1000).toISOString();
// The bar calls a guest by first name and the end of their code. The whole code opens the door, so it is never sent here.
const who = (c) => ({ id: c.id, name: String(c.name || "").trim().split(/\s+/)[0] || "Guest", ending: c.code.slice(-2) });

// What a dashboard shows. `names` false (a look-only account) says how many are waiting and nothing about who.
export async function lineView(env, slug, { now = new Date(), names = true } = {}) {
  const booth = await doorBooth(env, slug);
  if (!booth) return null;
  const { waiting } = await settleBooth(env, booth, now);
  if (!names) return { waiting: waiting.length, next: null, undo: null };
  const next = waiting[0] ? await codeWithName(env, waiting[0].id) : null;
  const undo = await lastSkipped(env, booth.id, undoSince(now));
  return { waiting: waiting.length, next: next && who(next), undo: undo && who(undo) };
}

// Only the code that is first right now: a screen that is out of date, or a second press, moves nobody else.
export async function skipNext(env, slug, { code_id, by, now = new Date() }) {
  const booth = await doorBooth(env, slug);
  if (!booth) return false;
  const { waiting } = await settleBooth(env, booth, now);
  if (waiting[0]?.id !== code_id) return false;
  const done = await markSkipped(env, { id: code_id, booth_id: booth.id, by, now: now.toISOString() });
  if (done) await settleBooth(env, booth, now);
  return done;
}

// Back to the front, inside a minute. Whoever was moved up gets a fresh clock later: theirs stops here, not while they wait.
export async function undoSkip(env, slug, { code_id, now = new Date() }) {
  const booth = await doorBooth(env, slug);
  if (!booth) return false;
  const iso = now.toISOString();
  if (!(await unmarkSkipped(env, { id: code_id, booth_id: booth.id, since: undoSince(now), now: iso }))) return false;
  await pauseWaitingClocks(env, booth.id, iso);
  await settleBooth(env, booth, now);
  return true;
}

// The guest is back: the end of the line, with the same code.
export const rejoin = (env, booth_id, code_id, now) => backInLine(env, { id: code_id, booth_id, now });
