import { api, showTestLabel } from "/js/common.js";

showTestLabel();
const list = document.querySelector("[data-booths]");
const res = await api("/api/state");
list.textContent = "";
const booths = res.ok && Array.isArray(res.booths) ? res.booths : [];
if (!booths.length) {
  const li = document.createElement("li");
  li.textContent = res.ok ? "No booths yet." : "Could not load the booths.";
  list.append(li);
}
for (const b of booths) {
  const li = document.createElement("li");
  const a = document.createElement("a");
  a.className = "btn btn-small";
  a.href = `/booth/${encodeURIComponent(b.slug)}`;
  a.textContent = b.name;
  li.append(a);
  list.append(li);
}
