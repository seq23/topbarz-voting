// The ONE health rule. The door, the bar's dashboard and the master admin all read it, so no two screens can disagree. Pure: no SQL.
// Nothing here is ever "good" without a check-in that proves it, and a thing we cannot measure never turns green.
export const SIMS = {
  offline: "Booth offline", slow_internet: "Slow internet", mic_quiet: "Quiet mic", payment_failed: "Payment failed",
  upload_stuck: "Upload stuck", song_not_delivered: "Song not delivered",
};
// What clears each simulated fault: the same action that would fix the real one.
export const SIM_FIX = { offline: "reload", slow_internet: "reload", mic_quiet: "mic_test", payment_failed: "resume_sales", upload_stuck: "retry_uploads", song_not_delivered: "resend" };

// A page says goodbye when it is reloaded or left for another address too, so a goodbye means "gone" only once it has stayed gone.
export const GOODBYE_SECONDS = 120;
// Silence this long is said out loud and holds guests' code clocks, but does not stop sales: an iPad that dozed, or a booth tab left
// in the background, goes quiet like this and is back at a touch. Sales stop at the health_down_after_seconds setting.
export const QUIET_SECONDS = 300;

// Can this booth serve anyone? `last` is its newest check-in ({ kind, created_at }) or null.
export function reachability({ last, sims = [], limitSeconds, now }) {
  if (sims.includes("offline")) return { state: "down", why: "offline", reason: "SIMULATED: the booth is offline." };
  if (sims.includes("payment_failed")) return { state: "down", why: "payments", reason: "SIMULATED: payments are failing." };
  if (!last) return { state: "unknown", why: "never", reason: "This booth has not checked in yet." };
  const seconds = (now.getTime() - Date.parse(last.created_at)) / 1000;
  if (last.kind === "closing") return seconds >= Math.min(GOODBYE_SECONDS, limitSeconds) ? { state: "down", why: "closed", reason: "Booth page was closed." } : { state: "up", why: null, reason: null };
  if (seconds >= limitSeconds) return { state: "down", why: "silent", reason: "The booth stopped checking in." };
  return { state: "up", why: seconds >= QUIET_SECONDS ? "quiet" : null, reason: null };
}

export function ago(iso, now) {
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  const n = (v, w) => `${v} ${w}${v === 1 ? "" : "s"} ago`;
  if (s < 60) return n(s, "second");
  if (s < 3600) return n(Math.floor(s / 60), "minute");
  if (s < 86400) return n(Math.floor(s / 3600), "hour");
  return n(Math.floor(s / 86400), "day");
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Everything wrong with one booth, worst first: what is wrong, what customers feel, what to try, and the button that does it.
export function assess({ booth, last, details, sims = [], stuckUploads = 0, undelivered = 0, limits, now }) {
  const d = details && typeof details === "object" ? details : {};
  const problems = [];
  const add = (kind, level, what, customers, first, fix, simulated = false) => problems.push({ kind, level, what: simulated ? `SIMULATED: ${what}` : what, customers, first, fix, simulated });
  const goodbye = () => Object.assign(problems.at(-1), { closedByHand: true, lastAt: last.created_at });
  const reach = reachability({ last, sims, limitSeconds: limits.down_after_seconds, now });
  const fresh = reach.state === "up";
  const call = "If that fails, call the manager and ask them to check the iPad's power and Wi-Fi.";

  if (sims.includes("offline")) add("offline", "down", "the booth is offline.", "Customers can't start a session.", `Try Reload first. ${call}`, "reload", true);
  else if (reach.why === "closed") { add("offline", "down", `The booth page was closed ${ago(last.created_at, now)}.`, "Customers can't start a session.", `Open the booth page on the iPad again. ${call}`, "reload"); goodbye(); }
  else if (reach.why === "silent") add("offline", "down", `The iPad stopped checking in ${ago(last.created_at, now)}.`, "Customers can't start a session.", `Try Reload first. ${call}`, "reload");
  else if (reach.why === "quiet") add("offline", "watch", `The iPad last checked in ${ago(last.created_at, now)}.`, "Customers can still pay. A waiting guest's code clock is on hold until the iPad is back.", "Wake the iPad and leave the booth page on screen."); // no button: a sleeping iPad hears nothing
  if (sims.includes("payment_failed")) add("payments", "down", "payments are failing.", "Customers can't pay, so sales are stopped.", "Restart sales once payments work.", "resume_sales", true);
  if (fresh && d.mic === "denied") add("mic", "down", "The iPad is not allowed to use its microphone.", "Customers can't record.", "On the iPad: Settings, Safari, Microphone, Allow. Then test the mic.", "mic_test");
  if (sims.includes("mic_quiet")) add("mic", "watch", "the microphone is very quiet.", "Songs may come out too quiet to hear.", "Test the mic. If it stays quiet, ask the bar to check the plug.", "mic_test", true);
  else if (fresh && num(d.mic_level) !== null && d.mic_level < 0.01) add("mic", "watch", "The last mic test heard almost nothing.", "Songs may come out silent.", "Test the mic again. If it stays quiet, ask the bar to check the plug.", "mic_test");
  if (sims.includes("slow_internet")) add("internet", "watch", "the internet is slow.", "Songs take longer to save.", "Try Reload. If it stays slow, ask who runs the Wi-Fi.", "reload", true);
  else if (fresh && num(d.kbps) !== null && d.kbps < limits.slow_kbps) add("internet", "watch", `The internet is slow (${(d.kbps / 1000).toFixed(1)} Mbps).`, "Songs take longer to save.", "Try Reload. If it stays slow, ask who runs the Wi-Fi.", "reload");
  if (fresh && d.beats && num(d.beats.bad) > 0) add("beats", "watch", `${d.beats.bad} of ${d.beats.total} beats will not play.`, "Some beats are silent.", "Reload the iPad app.", "reload");
  if (sims.includes("upload_stuck")) add("uploads", "watch", "songs are not uploading.", "Their song is safe on the iPad but has not been sent.", "Retry the uploads. Keep the iPad page open.", "retry_uploads", true);
  else if (stuckUploads > 0) add("uploads", "watch", `${stuckUploads} song${stuckUploads === 1 ? " is" : "s are"} waiting to upload.`, "Their song is safe on the iPad but has not been sent.", "Retry the uploads. Keep the iPad page open.", "retry_uploads");
  if (undelivered > 0) add("delivery", "watch", `${undelivered} song${undelivered === 1 ? " was" : "s were"} never delivered.`, "The customer is waiting for an email that did not go out.", "Open Songs and resend it.", "songs", sims.includes("song_not_delivered"));
  else if (sims.includes("song_not_delivered")) add("delivery", "watch", "the next song email will fail.", "The customer will wait for an email that does not come.", "Resend the song after it fails.", "songs", true);

  problems.sort((a, b) => (a.level === b.level ? 0 : a.level === "down" ? -1 : 1));
  const top = problems[0];
  let state;
  let reason;
  if (booth.sales_paused) { state = "off"; reason = top && top.level === "down" ? `Sales are paused. ${top.what}` : "Sales are paused."; }
  else if (top) { state = top.level; reason = top.what; }
  else if (reach.state === "unknown") { state = "off"; reason = reach.reason; }
  else { state = "good"; reason = d.mic === "granted" ? "Checking in, no problems found." : "Checking in, no problems found. The mic has not been tested yet."; }
  return { state, word: { good: "Good", watch: "Watch", down: "Down", off: "Off" }[state], reason, online: fresh && state !== "down" && !booth.sales_paused, problems };
}

// One row per part of the booth. status: ok | problem | unknown | simulated | unavailable. Only `ok` is ever drawn green, and `ok` needs
// a measurement from a booth that is checking in right now.
export function diagnostics({ last, details, sims = [], limits, stuckUploads = 0, webhookAt, emailLast, payments, now }) {
  const d = details && typeof details === "object" ? details : {};
  const reach = reachability({ last, sims: sims.filter((s) => s !== "payment_failed"), limitSeconds: limits.down_after_seconds, now });
  const quiet = reach.why === "quiet";
  const fresh = reach.state === "up" && !quiet;
  const at = last ? last.created_at : null;
  const live = (name, known, ok, good, bad, sim) => {
    if (sim && sims.includes(sim)) return { name, status: "problem", text: `SIMULATED: ${bad}`, at };
    if (!fresh) return { name, status: "unknown", text: "Not checked: the iPad is not checking in.", at };
    if (!known) return { name, status: "unknown", text: "Not checked yet.", at };
    return { name, status: ok ? "ok" : "problem", text: ok ? good : bad, at };
  };
  const rows = [
    { name: "iPad app open and checking in", status: fresh ? "ok" : quiet ? "unknown" : last || sims.includes("offline") ? "problem" : "unknown", text: fresh ? `Checked in ${ago(at, now)}.` : quiet ? `Quiet: last checked in ${ago(at, now)}.` : reach.reason, at },
    live("App version", Boolean(last?.app_version), true, `Version ${last?.app_version}.`, ""),
    live("Internet speed", num(d.kbps) !== null, d.kbps >= limits.slow_kbps, `${((d.kbps || 0) / 1000).toFixed(1)} Mbps.`, "Slow internet.", "slow_internet"),
    live("Microphone allowed", d.mic === "granted" || d.mic === "denied", d.mic === "granted", "The iPad may use the mic.", "The mic is blocked in Safari's settings."),
    live("Microphone picking up sound", num(d.mic_level) !== null, d.mic_level >= 0.01, "The last test heard sound.", "The last test heard almost nothing.", "mic_quiet"),
    live("Beats loaded and playable", d.beats && num(d.beats.total) > 0, d.beats?.bad === 0, `${d.beats?.total} beat file${d.beats?.total === 1 ? "" : "s"} loaded.`, `${d.beats?.bad} of ${d.beats?.total} will not play.`),
    live("Songs waiting to upload", num(d.waiting) !== null, d.waiting === 0 && stuckUploads === 0, "None waiting.", `${Math.max(d.waiting || 0, stuckUploads)} waiting.`, "upload_stuck"),
    live("Storage space", num(d.free_mb) !== null, d.free_mb > 200, `${d.free_mb} MB free.`, `Only ${d.free_mb} MB free.`),
  ];
  rows.push(sims.includes("payment_failed") ? { name: "Payments", status: "problem", text: "SIMULATED: payments are failing.", at: null }
    : payments === "simulated" ? { name: "Payments", status: "simulated", text: "SIMULATED: Stripe is not connected yet.", at: webhookAt || null }
      : webhookAt ? { name: "Payments", status: "ok", text: `Last Stripe update ${ago(webhookAt, now)}.`, at: webhookAt } : { name: "Payments", status: "unknown", text: "No Stripe update has arrived yet.", at: null });
  rows.push(!emailLast ? { name: "Email delivery", status: "unknown", text: "No email has been tried yet.", at: null }
    : emailLast.status === "accepted" ? { name: "Email delivery", status: "ok", text: `Last email accepted ${ago(emailLast.created_at, now)}.`, at: emailLast.created_at }
      : emailLast.status === "team_only" ? { name: "Email delivery", status: "unknown", text: "Test mode: email goes to the team only, so the last one was not sent.", at: emailLast.created_at }
        : { name: "Email delivery", status: "problem", text: emailLast.status === "cap" ? "Today's email limit is used up." : "The last email was not accepted.", at: emailLast.created_at });
  for (const name of ["Door lock", "Door sensor", "Lights", "Raspberry Pi"]) rows.push({ name, status: "simulated", text: "SIMULATED: this test has no real one.", at: null });
  rows.push({ name: "iPad battery and charging", status: "unavailable", text: "Not available: a web page cannot read this.", at: null });
  return rows;
}
