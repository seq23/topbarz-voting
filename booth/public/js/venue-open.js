// Opening hours: when the booth may sell. The bar types them on its own clock.
import { h, post } from "/js/common.js";

const DAYS = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]];

export function startOpenHours(root, { refresh, say }) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const now = h("p", { "data-open-now": true });
  const time = (day, which, word) => h("input", { type: "time", name: `${which}${day}`, "aria-label": `${word} ${which === "open" ? "opening" : "closing"} time` });
  const form = h("form", { class: "v-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const hours = DAYS.map(([weekday]) => ({ weekday, open: f.get(`open${weekday}`), close: f.get(`close${weekday}`) }));
    say(msg, "Saving.");
    const r = await post("/api/venue/hours", { hours });
    say(msg, r.ok ? (r.open_days ? "Saved. The booth stops selling when you close." : "Saved. No hours are set, so the booth sells at any time.") : r.message || "That did not save. Check the internet and try again.", !r.ok);
    if (r.ok) refresh();
  } }, ...DAYS.map(([day, word]) => h("fieldset", { class: "v-day" }, h("legend", {}, word), time(day, "open", word), h("span", {}, "to"), time(day, "close", word))),
    h("button", { class: "btn btn-ghost", type: "submit" }, "Save hours"));
  root.append(h("div", { class: "card" }, h("p", { class: "v-small" }, "The booth sells only while you are open, and stops when the line would run past closing. Leave a day empty if you are closed that day. Leave every day empty to sell at any time. A closing time after midnight is fine."), now, form, msg));
  let drawn = "";
  return {
    update(r) {
      const key = JSON.stringify(r.open_hours);
      if (key === drawn) return;
      drawn = key;
      for (const [day] of DAYS) {
        const row = r.open_hours.find((x) => x.weekday === day);
        form.elements[`open${day}`].value = row ? row.open_time : "";
        form.elements[`close${day}`].value = row ? row.close_time : "";
      }
      now.textContent = r.open_hours.length ? "" : "No hours are set yet.";
    },
  };
}
