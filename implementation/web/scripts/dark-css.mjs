// Makes src/components/theme-dark.css: for every colour that the admin and organiser pages use, its partner on a dark page.
// Run it again after new colours are used: node scripts/dark-css.mjs   (tests/theme.test.ts tells when it is needed)
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../src/components"), DIRS = ["admin", "organiser", "intel", "bell", "ui", "report", "market"], EXTRA = ["Theme.tsx"];
const files = [...DIRS.flatMap((d) => { try { return readdirSync(path.join(root, d)).filter((f) => f.endsWith(".tsx")).map((f) => path.join(root, d, f)); } catch { return []; } }), ...EXTRA.map((f) => path.join(root, f))].filter((f) => statSync(f).isFile() && !/Landing\.tsx|MarketEvent\.tsx/.test(f)), text = files.map((f) => readFileSync(f, "utf8")).join("\n");
const hsl = (h) => { const n = h.length === 4 ? h.slice(1).split("").map((c) => c + c).join("") : h.slice(1), [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)), x = M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return [x * 60, s, l]; };
const out = (h, s, l, a) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%${a ? ` / ${a}` : ""})`;
/** kind: bg, text, line. A tinted light ground becomes a deep one of the same hue; dark words become light ones. */
export function dark(hex, kind, a = "") {
  const [h, s, l] = hsl(hex), grey = s < 0.45 || l > 0.985 || (l > 0.93 && s < 0.6);
  if (kind === "bg") { if (l < 0.6) return hex.toLowerCase() === "#111319" ? out(226, 0.3, 0.32, a) : null; if (l > 0.985) return out(228, 0.12, 0.115, a); if (l > 0.9) return grey ? out(228, 0.12, l > 0.955 ? 0.075 : 0.17, a) : out(h, Math.min(s, 0.42), 0.17, a); return grey ? out(228, 0.1, 0.27, a) : out(h, Math.min(s, 0.45), 0.24, a); }
  if (kind === "text") { if (l > 0.62) return null; return grey || s < 0.2 ? out(225, 0.14, l < 0.2 ? 0.93 : 0.7, a) : out(h, Math.min(0.9, s), 0.74, a); }
  if (l > 0.75) return grey ? out(228, 0.12, 0.2, a) : out(h, Math.min(s, 0.4), 0.28, a); return l < 0.2 ? out(225, 0.12, 0.5, a) : null;
}
const KIND = { bg: ["bg", "background-color"], text: ["text", "color"], border: ["line", "border-color"], divide: ["line", "border-color"], from: ["bg", "--tw-gradient-from"], to: ["bg", "--tw-gradient-to"] }, VAR = { hover: (s) => `${s}:hover`, "aria-pressed": (s) => `${s}[aria-pressed="true"]`, first: (s) => `${s}:first-child`, disabled: (s) => `${s}:disabled`, focus: (s) => `${s}:focus` }, WIDE = { sm: "40rem", md: "48rem", lg: "64rem" };
const esc = (c) => c.replace(/[^a-zA-Z0-9_-]/g, (x) => `\\${x}`), found = new Set(text.match(/(?:[a-z-]+:)*(?:bg|text|border|divide|from|to)-(?:\[#[0-9a-fA-F]{3,6}\]|white|black)(?:\/\d+)?/g) ?? []), plain = [], states = [], wide = [];
for (const c of [...found].sort()) {
  const m = /^((?:[a-z-]+:)*)(bg|text|border|divide|from|to)-(?:\[(#[0-9a-fA-F]{3,6})\]|(white|black))(?:\/(\d+))?$/.exec(c); if (!m) continue; const [, v, k, hex, word, alpha] = m; if (word === "black" || (word === "white" && k !== "bg")) continue; if (word === "white" && alpha && Number(alpha) < 60) continue;
  const [kind, prop] = KIND[k], val = dark(hex ?? "#ffffff", kind, alpha ? Number(alpha) / 100 : ""); if (!val) continue; const parts = v.split(":").filter(Boolean); if (parts.some((p) => !VAR[p] && !WIDE[p])) continue;
  let sel = `.${esc(c)}`; for (const p of parts) if (VAR[p]) sel = VAR[p](sel); if (k === "divide") sel += " > :not(:last-child)"; const rule = `html[data-nlz="dark"] ${sel}{${prop}:${val}${prop.startsWith("--") ? "" : ""}}`, w = parts.find((p) => WIDE[p]); (w ? wide : parts.length ? states : plain).push(w ? `@media (min-width:${WIDE[w]}){${rule}}` : rule);
}
const attrs = new Set((text.match(/(?:fill|stroke)="#[0-9a-fA-F]{3,6}"/g) ?? []).concat((text.match(/#[0-9a-fA-F]{6}/g) ?? []).flatMap((h) => [`fill="${h}"`, `stroke="${h}"`]))), svg = [...attrs].sort().flatMap((a) => { const [, p, h] = /(fill|stroke)="(#[0-9a-fA-F]+)"/.exec(a), [, , l] = hsl(h), v = l < 0.45 ? dark(h, "text") : l > 0.8 ? dark(h, l > 0.985 ? "bg" : "line") : null; return v ? [`html[data-nlz="dark"] svg [${p}="${h}"]{${p}:${v}}`] : []; });
const head = `/* Made by scripts/dark-css.mjs. Do not write here by hand. */
html[data-nlz="dark"]{color-scheme:dark;background:hsl(228 12% 7.5%)}
html[data-nlz="dark"] body{background-color:hsl(228 12% 7.5%);color:hsl(225 14% 93%)}
html[data-nlz="dark"] :is(input,select,textarea):not([type="range"]):not([type="checkbox"]):not([type="radio"]){background-color:hsl(228 12% 15%);color:hsl(225 14% 93%);border-color:hsl(228 12% 28%)}
html[data-nlz="dark"] ::placeholder{color:hsl(225 10% 55%)}
html[data-nlz="dark"] .nlz-rgb{border-color:transparent}
html[data-nlz="dark"] .shadow-sm{box-shadow:none}
`;
const css = `${[head.trim(), ...plain, ...states, ...wide, ...svg].join("\n")}\n`; if (process.argv.includes("--check")) { if (readFileSync(path.join(root, "theme-dark.css"), "utf8") !== css) { console.error("theme-dark.css is old: node scripts/dark-css.mjs"); process.exit(1); } } else { writeFileSync(path.join(root, "theme-dark.css"), css); console.log(plain.length, states.length, wide.length, svg.length, css.length); }
