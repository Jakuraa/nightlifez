/** Opens in Excel. A cell that starts like a formula is made harmless. */
export function saveCsv(name: string, rows: (string | number)[][]): void {
  const cell = (x: string | number) => { const s = String(x), t = typeof x === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return `"${t.replace(/"/g, '""')}"`; };
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `nightlifez-${name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
