/**
 * Finds every next/link <Link ...> element in src/ and reports its href (as written) and whether
 * it sets prefetch. Used by tests/prefetch-control.test.ts.
 */
import fs from "node:fs";
import path from "node:path";

export interface LinkUse {
  file: string;
  line: number;
  href: string;
  prefetch: string | null;
}

/** Read a JSX attribute value starting at s[i] ('"' or '{'). Returns [raw, endIndex]. */
function readAttrValue(s: string, i: number): [string, number] {
  if (s[i] === '"' || s[i] === "'") {
    const q = s[i];
    const end = s.indexOf(q, i + 1);
    return [s.slice(i + 1, end), end + 1];
  }
  if (s[i] === "{") {
    let depth = 0;
    let j = i;
    let inStr: string | null = null;
    for (; j < s.length; j++) {
      const ch = s[j];
      if (inStr) {
        if (ch === "\\") j++;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    return [s.slice(i + 1, j).trim(), j + 1];
  }
  return ["", i];
}

export function scanLinks(srcDir: string): LinkUse[] {
  const out: LinkUse[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".tsx")) {
        const s = fs.readFileSync(p, "utf8");
        if (!/from "next\/link"/.test(s)) continue;
        const re = /<Link\b/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) {
          // attributes run until the tag's closing '>' at depth 0
          let i = m.index + 5;
          let href = "";
          let prefetch: string | null = null;
          while (i < s.length) {
            while (/\s/.test(s[i])) i++;
            if (s[i] === ">" || (s[i] === "/" && s[i + 1] === ">")) break;
            if (s[i] === "{") {
              // spread {...props}
              const [, end] = readAttrValue(s, i);
              i = end;
              continue;
            }
            const nm = /^[A-Za-z_:\-]+/.exec(s.slice(i));
            if (!nm) {
              i++;
              continue;
            }
            const name = nm[0];
            i += name.length;
            if (s[i] === "=") {
              const [val, end] = readAttrValue(s, i + 1);
              if (name === "href") href = val;
              if (name === "prefetch") prefetch = val;
              i = end;
            } else if (name === "prefetch") prefetch = "true";
          }
          out.push({ file: path.relative(srcDir, p), line: s.slice(0, m.index).split("\n").length, href, prefetch });
        }
      }
    }
  };
  walk(srcDir);
  return out;
}

/** The leading literal of an href expression: "/x", `/x/${y}`, "/x" + y, cond ? ... (null if unknown). */
export function hrefLiteral(href: string): string | null {
  const h = href.trim();
  if (h.startsWith("/")) return h; // plain "..." attribute
  const m = /^["'`](\/[^"'`]*)/.exec(h);
  return m ? m[1] : null;
}
