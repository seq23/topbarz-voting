// One booth, up close: Overview, Diagnostics, Fix it, Activity, Songs, Location.
import { h } from "/js/common.js";
import { SHORT } from "/js/admin-team.js";
import { act, ago, ask, clockLine, dollars, load, pill, toast, when } from "/js/admin-ui.js";
import { refundAsk, refundEvents } from "/js/refund-page.js";
import { locationCard, songRow, waitsCard } from "/js/admin-lists.js";
import { lineCard } from "/js/line-card.js";

const TABS = [["overview", "Overview"], ["diagnostics", "Diagnostics"], ["fix", "Fix it"], ["activity", "Activity"], ["songs", "Songs"], ["location", "Location"]];
const COMMANDS = [["mic_test", "Test the mic"], ["play_test_sound", "Play a test sound"], ["reload", "Reload the iPad app"], ["retry_uploads", "Retry stuck uploads"], ["reset_session", "Reset the current session"], ["open_door", "Open the door"]];
const SENT = { pending: "waiting to send", sending: "sending now", accepted: "sent", team_only: "would have emailed (test mode)", failed: "did not send", cap: "daily email limit reached", unconfigured: "email is not set up" };
const STATE = { queued: "Sent", received: "Received by the iPad", finished: "Finished", failed: "Failed" };
const STATUS = { ok: ["good", "OK"], problem: ["down", "Problem"], unknown: ["off", "Not checked"], simulated: ["off", "Simulated"], unavailable: ["off", "Not available"] };
const EVENTS = {
  sale: (d) => `${d.name || "Someone"} paid ${dollars(d.price_cents || 0)}`, door_opened: (d) => `Door opened for ${d.name || "a customer"}`, door_opened_by_team: () => "Door opened by the team (simulated)", code_refused: () => "A wrong or used code was typed", code_blocked: () => "Too many wrong codes",
  code_while_occupied: () => "A code was typed while the booth was in use", code_rejoined: () => "A guest who was passed over is back in line", code_expired: () => "A code expired", door_timeout: () => "The door opened but nobody started", left_before_start: () => "They left before starting", session_started: () => "Session started", take_started: (d) => `Recording ${d.attempt_no || ""} started`, take_uploaded: (d) => `Recording ${d.attempt_no || ""} uploaded`,
  song_finished: () => "Song finished", song_sent: () => "Song emailed", song_not_sent: (d) => `Song not emailed (${String(d.status || "").replace(/_/g, " ")})`, session_finished: () => "Session finished", session_left: () => "They left the session", session_timeout: () => "The session ran out of time", session_reset_by_team: () => "Session reset by the team", song_played: () => "A song was played by the team",
  problem_found: (d) => `Problem: ${d.text || d.problem}`, problem_fixed: (d) => `Fixed: ${d.problem}`, command_finished: (d) => `iPad: ${d.note || d.command}`, command_failed: (d) => `iPad could not: ${d.note || d.command}`, price_change: (d) => `Price set to ${dollars(d.price_cents || 0)}`, new_code_given: () => "New code given",
  ...refundEvents,
};
const words = (a) => (EVENTS[a.type] ? EVENTS[a.type](a.detail || {}) : `${a.type.startsWith("admin:") ? `${a.by_name || "Team"}: ` : ""}${a.type.replace("admin:", "").replace(/_/g, " ")}${a.detail?.command ? ` (${a.detail.command.replace(/_/g, " ")})` : ""}`) + (a.reason ? `. Why: ${a.reason}` : "");

export async function boothPage(box, { slug, tab, query }) {
  let d = null, order = null;
  const body = h("div", { class: "a-stack" }), head = h("div"), send = (type) => act("/api/admin/command", { booth: slug, type }).then(refresh);
  const checks = (list) => h("ul", { class: "a-checks" }, list.map((c) => h("li", { "data-check": c.name }, h("b", {}, c.name), pill(...STATUS[c.status]), h("p", {}, c.text), h("small", {}, c.at ? `Last heard ${ago(c.at)}` : ""))));
  const problems = () => d.health.problems.map((p) => h("article", { class: "a-problem" }, h("h3", {}, p.what), h("p", {}, p.customers), h("p", {}, p.first), h("p", {}, h("a", { href: `#/booth/${slug}/location` }, "Who to call"))));
  const kept = () => d.kept.length > 0 && h("section", { "data-kept": "" }, h("h3", {}, "Recordings kept on the iPad"),
    h("p", { class: "a-soft" }, "Not sent after a day of trying. Each is still on the booth's iPad. Keep its page open, then retry."),
    h("ul", { class: "a-list" }, d.kept.map((k) => h("li", { "data-take": k.take }, `Recording ${k.attempt_no}, ${when(k.started_at)}`))),
    h("button", { class: "link-btn", type: "button", onclick: () => send("retry_uploads") }, "Retry stuck uploads"));
  const alerts = () => d.alerts.length > 0 && h("section", { "data-alerts": "" }, h("h3", {}, "Down and back alerts"), h("ul", { class: "a-list" }, d.alerts.map((a) => h("li", { "data-alert": a.status }, `${a.kind === "down" ? "Down alert" : "All-clear"} to ${a.name || SHORT[a.role]}: ${SENT[a.status]}${a.retry ? ", will try again" : ""}.`, h("small", {}, ` ${when(a.at)}`)))));
  const views = {
    overview: () => [lineCard(d.line, slug, (body) => act("/api/admin/line", body).then(async (r) => { await refresh(); return r; })), h("dl", { class: "a-nums" }, [["Revenue", dollars(d.revenue_cents)], ["Sessions", String(d.sessions)], ["Price now", d.price_cents === null ? "Sample" : dollars(d.price_cents)], ["Live now", d.live_now || "Nothing"]].map(([k, v]) => h("div", { class: "a-num" }, h("dt", {}, k), h("dd", {}, h("b", {}, v))))),
      h("p", {}, d.hours.some(Boolean) ? `Busiest hour in the last 30 days: ${new Date(2000, 0, 1, d.hours.indexOf(Math.max(...d.hours))).toLocaleTimeString("en-US", { hour: "numeric" })} (${d.booth.timezone.replace(/_/g, " ")})` : "No sessions in the last 30 days."), ...problems(), kept(), alerts(), clockLine(d.clock)],
    diagnostics: () => [checks(d.checks), !d.checks.length && h("p", {}, "This is a sample booth. There is nothing to check.")],
    fix: () => [...problems(), h("button", { class: "btn", type: "button", onclick: () => act("/api/admin/check", { booth: slug }).then(refresh) }, "Run full check"),
      d.last_run && h("section", { "data-run": "" }, h("h3", {}, `Last full check, ${ago(d.last_run.at)}`), checks(d.last_run.results)),
      h("div", { class: "a-row" }, COMMANDS.map(([t, label]) => h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => send(t) }, label)), h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => send(d.booth.paused ? "resume_sales" : "pause_sales") }, d.booth.paused ? "Restart sales" : "Pause sales")),
      h("p", { class: "a-soft" }, "Nothing here can keep a person in the booth."), h("h3", {}, "What was sent"), d.commands.length ? h("ul", { class: "a-list", "data-commands": "" }, d.commands.map((c) => h("li", { "data-command": c.type }, h("b", {}, c.type.replace(/_/g, " ")), ` ${STATE[c.state]}. ${c.result || ""}`, h("small", {}, ` ${c.by_name || ""} ${ago(c.created_at)}`)))) : h("p", {}, "Nothing yet."),
      h("h3", {}, "Help a customer"), visits()],
    activity: () => [order && h("p", {}, "One visit only. ", h("button", { class: "link-btn", type: "button", onclick: () => { order = null; draw(); } }, "Close this visit")),
      h("ol", { class: "a-list" }, timeline().map((a) => h("li", {}, h("time", {}, when(a.at)), ` ${words(a)} `, a.detail?.order_id && !order && h("button", { class: "link-btn", type: "button", onclick: () => follow(a.detail.order_id) }, "Follow this visit"))))],
    songs: () => [h("div", { "data-songs": "" })], location: () => [h("div", { "data-location": "" })],
  };
  // One visit from payment to delivery: its own lines, and the lines of the recording session between its start and its end.
  const timeline = () => (order ? d.visit || [] : d.activity);
  async function follow(id) {
    order = id;
    await refresh();
  }
  function visits() {
    if (!d.visits.length) return h("p", {}, "No visits yet.");
    const canHelp = !d.booth.made_up && query().get("view") !== "sample" && d.me.role !== "hq_viewer"; // the server refuses these for a made-up visit and for a viewer
    const help = async (v, action) => {
      const body = { order: v.order_id, action };
      if (action === "refund") {
        const asked = await refundAsk(v, ask);
        if (!asked) return;
        if (asked.error) return toast(asked.error, true);
        Object.assign(body, asked);
        body.request_key = crypto.randomUUID(); // one per refund meant: pressing Yes again sends this same one
      }
      const reason = await ask({ title: action === "refund" ? "Refund this visit" : "Give a new code", input: "Why", yes: "Continue" });
      if (reason) act("/api/admin/order", { ...body, reason }).then(refresh);
    };
    const moneyBack = (v) => [
      v.status === "refunded" || v.refunded_cents > 0 ? `, ${v.status === "refunded" ? "refunded" : `${dollars(v.refunded_cents)} refunded`}${v.payment_kind === "stripe_test" ? "" : " (SIMULATED)"}` : "",
      ["requested", "unknown", "pending"].includes(v.refund_state) ? ", refund on its way, not confirmed" : "",
      v.refund_state === "failed" ? ", last refund did not go through" : "",
    ].join("");
    return h("ul", { class: "a-list", "data-visits": "" }, d.visits.map((v) => h("li", {}, h("b", {}, v.name || "Customer"), ` ${when(v.created_at)}, ${dollars(v.price_cents)}${moneyBack(v)}. ${v.code ? `Code ${v.code}, ` : "Code "}${String(v.code_state || "none").replace(/_/g, " ")}. ${v.takes} recording${v.takes === 1 ? "" : "s"}. ${v.email || ""}`,
      canHelp && h("div", { class: "a-row" }, h("button", { class: "link-btn", type: "button", onclick: () => help(v, "new_code") }, "New code"), v.take && h("button", { class: "link-btn", type: "button", onclick: () => act("/api/admin/song", { take: v.take, action: "resend" }).then(refresh) }, "Resend song"), d.me.role === "hq_owner" && v.status === "paid" && h("button", { class: "link-btn", type: "button", onclick: () => help(v, "refund") }, "Refund"), h("button", { class: "link-btn", type: "button", onclick: () => follow(v.order_id) }, "What happened")))));
  }
  function draw() {
    head.replaceChildren(h("p", {}, h("a", { href: "#/" }, "All booths")), h("h2", {}, d.booth.name), h("p", { class: "a-soft" }, `${d.booth.venue}, ${d.booth.city}`), h("p", { class: "a-health", "data-health": d.health.state }, pill(d.health.state, d.health.word), " ", d.health.reason),
      h("nav", { class: "a-tabs", "aria-label": "This booth" }, TABS.map(([k, t]) => h("a", { href: `#/booth/${slug}/${k}`, "aria-current": k === tab ? "page" : null }, t))));
    body.replaceChildren(...((order && views.activity) || views[tab] || views.overview)().flat().filter(Boolean));
  }
  async function lists() {
    const q = query();
    if (tab === "songs") { q.set("booth", slug); const r = await load(`/api/admin/songs?${new URLSearchParams({ view: q.get("view"), booth: slug })}`); body.replaceChildren(r?.songs.length ? h("ul", { class: "a-songs" }, r.songs.map((s) => songRow(s, lists))) : h("p", {}, "No songs here yet.")); }
    if (tab === "location") { const r = await load(`/api/admin/locations?view=${q.get("view") === "sample" || d.booth.made_up ? "sample" : "live"}`); const v = r?.locations.find((x) => x.slug === slug); if (v) body.replaceChildren(locationCard(v, r.me.role, lists, true), ...(v.made_up ? [] : [waitsCard(d.waits, slug, r.me.role)])); }
  }
  async function refresh() {
    const r = await load(`/api/admin/booth?slug=${encodeURIComponent(slug)}&${query()}${order ? `&visit=${encodeURIComponent(order)}` : ""}`);
    if (!r) return;
    d = r;
    if (body.contains(document.activeElement) && document.activeElement !== document.body && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const listTab = tab === "songs" || tab === "location";
    if (listTab && body.childElementCount && head.childElementCount) return; // these two load once; their own buttons reload them
    const focus = body.contains(document.activeElement) ? [...body.querySelectorAll("button,a")].indexOf(document.activeElement) : -1;
    draw();
    if (focus >= 0) body.querySelectorAll("button,a")[focus]?.focus({ preventScroll: true });
    if (listTab) await lists();
  }
  box.replaceChildren(h("div", { class: "a-stack" }, head, body));
  await refresh();
  return refresh;
}
