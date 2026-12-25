// Who is next at one booth, and the one button for when they are not there. The bar and Headquarters share it.
import { h } from "/js/common.js";

export function lineCard(line, booth, send) {
  if (!line || (!line.waiting && !line.undo)) return null;
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const press = (button, body) => async () => {
    button.disabled = true;
    error.hidden = true;
    const r = await send({ booth, ...body });
    if (r.ok) return;
    error.textContent = r.message || (r.error === "line_moved" ? "The line moved. Look again." : "That did not reach us. Try again.");
    error.hidden = false;
    button.disabled = false;
  };
  const button = (label, body, mark) => {
    const b = h("button", { class: "btn", type: "button", [mark]: "" }, label);
    b.addEventListener("click", press(b, body));
    return b;
  };
  const { next, undo, waiting } = line;
  const who = (p) => `${p.name || "A guest"}, code ending ${p.ending}`;
  return h("div", { class: "line-card", "data-line": "" },
    next ? h("p", { class: "line-next", "data-line-next": "" }, `Next in line: ${who(next)}`) : h("p", { class: "line-next" }, waiting ? `${waiting} waiting` : "Nobody is waiting"),
    next ? button("Not here, next guest", { code_id: next.id }, "data-not-here") : null,
    next && waiting > 1 ? h("p", { class: "muted" }, `${waiting - 1} more waiting`) : null,
    undo ? h("div", { class: "line-undo" }, h("p", { class: "muted" }, `Passed over: ${undo.name || "a guest"}. Their code still works.`), button("Undo", { code_id: undo.id, undo: true }, "data-undo")) : null,
    error);
}
