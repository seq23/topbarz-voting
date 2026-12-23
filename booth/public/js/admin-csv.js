// A spreadsheet must read a name as a name: a cell that could start a formula gets a quote in front.
export function csv(rows) {
  const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
