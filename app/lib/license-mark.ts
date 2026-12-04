/**
 * Buyer marks written into every paid download, and the code that finds them
 * again in a leaked copy. Runs on the server (marking) and in the browser
 * (the admin "Trace a leak" tool), so nothing here may import server code.
 *
 * Each order has a licence ID like LIC-7K2QD-9XM4T. It is written:
 *  - visibly: LICENSE.txt, the zip comment and a comment line in text files;
 *  - invisibly: as zero-width characters in Markdown prose and in those comments.
 */

/** Crockford base32: no I, L, O or U, so IDs are easy to read aloud. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ZERO = "​"; // zero-width space   → bit 0
const ONE = "‌"; // zero-width non-joiner → bit 1
const EDGE = "⁠"; // word joiner marks the start and end of a hidden ID
const CODE_CHARS = 10;

export const LICENSE_RE = /LIC-([0-9A-HJKMNP-TV-Z]{5})-([0-9A-HJKMNP-TV-Z]{5})/g;
const HIDDEN_RE = new RegExp(`${EDGE}([${ZERO}${ONE}]{${CODE_CHARS * 5}})${EDGE}`, "g");

/** Turns 10 random bytes into a licence ID. */
export function licenseCodeFromBytes(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < CODE_CHARS; i++) s += ALPHABET[bytes[i] % 32];
  return `LIC-${s.slice(0, 5)}-${s.slice(5)}`;
}

export function hiddenMark(code: string) {
  let bits = "";
  for (const ch of code.replace(/^LIC-|-/g, "")) {
    const n = ALPHABET.indexOf(ch);
    bits += n.toString(2).padStart(5, "0");
  }
  return EDGE + bits.replace(/0/g, ZERO).replace(/1/g, ONE) + EDGE;
}

/** Every licence ID found in a piece of text, visible or hidden. */
export function findLicenseCodes(text: string) {
  const found = new Set<string>();
  for (const m of text.matchAll(LICENSE_RE)) found.add(`LIC-${m[1]}-${m[2]}`);
  for (const m of text.matchAll(HIDDEN_RE)) {
    const bits = m[1].replace(new RegExp(ZERO, "g"), "0").replace(new RegExp(ONE, "g"), "1");
    let s = "";
    for (let i = 0; i < CODE_CHARS; i++) s += ALPHABET[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
    found.add(`LIC-${s.slice(0, 5)}-${s.slice(5)}`);
  }
  return [...found];
}

export interface MarkInfo {
  code: string;
  email: string;
  orderRef: string;
}

const COMMENTS: [RegExp, (s: string) => string][] = [
  [/\.(md|markdown|html?|xml)$/i, (s) => `<!-- ${s} -->`],
  [/\.(py|sh|bash|zsh|ya?ml|toml|r|ps1|pl)$/i, (s) => `# ${s}`],
  [/\.(m?js|cjs|ts|tsx|jsx|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs)$/i, (s) => `// ${s}`],
  [/\.(css|scss|less)$/i, (s) => `/* ${s} */`],
  [/\.(sql|lua)$/i, (s) => `-- ${s}`],
];

/** Files that may be copied verbatim into the buyer's own output are left alone. */
const SKIP_PATH = /(^|\/)(assets?|templates?|examples?|fixtures?|node_modules|__MACOSX|\.[^/]+)(\/|$)|template|\.min\./i;

export function canMark(path: string) {
  return !SKIP_PATH.test(path) && COMMENTS.some(([re]) => re.test(path));
}

/** Higher first: SKILL.md, then other Markdown (shallow first), then scripts. */
export function markPriority(path: string) {
  const depth = path.split("/").length;
  if (/(^|\/)skill\.md$/i.test(path)) return 1000 - depth;
  if (/\.(md|markdown)$/i.test(path)) return 500 - depth;
  return 100 - depth;
}

/**
 * Returns the marked text. Comments go at the very end of code files (never
 * before a shebang or encoding line) and right after the frontmatter of SKILL.md.
 */
export function markText(path: string, text: string, info: MarkInfo) {
  const comment = COMMENTS.find(([re]) => re.test(path))?.[1];
  if (!comment) return text;
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const line = comment(`Licensed to ${info.email || "the buyer"} · ${info.code} · order ${info.orderRef} · single-user licence, do not share${hiddenMark(info.code)}`);

  if (!/\.(md|markdown)$/i.test(path)) return text + (text.endsWith("\n") || !text ? "" : nl) + line + nl;

  const lines = text.split(/\r?\n/);
  // Hidden copies at the end of a few prose lines (never in code blocks or tables).
  let fence = false;
  const prose: number[] = [];
  let bodyStart = 0;
  if (/^﻿?---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l));
    bodyStart = end > 0 ? end + 1 : 0;
  }
  for (let i = bodyStart; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    else if (!fence && /\S/.test(l) && !/^( {4}|\t)|^\s*[|<]|\s{2}$/.test(l)) prose.push(i);
  }
  for (const f of [0.25, 0.5, 0.75]) {
    const i = prose[Math.floor(prose.length * f)];
    if (i !== undefined && !lines[i].endsWith(EDGE)) lines[i] += hiddenMark(info.code);
  }
  if (/(^|\/)skill\.md$/i.test(path) && bodyStart > 0) lines.splice(bodyStart, 0, line);
  else lines.push(line);
  return lines.join(nl);
}

export function licenseFile(info: MarkInfo & { title: string; issued: string; termsUrl: string }) {
  return [
    `${info.title}: single-user licence`,
    "",
    `Licensed to: ${info.email || "the buyer of this order"}`,
    `Order:       ${info.orderRef}`,
    `Licence ID:  ${info.code}`,
    `Issued:      ${info.issued}`,
    "",
    "This copy is for the person named above only. You may use it and change it for your",
    "own work, including commercial work. You may not share, resell, upload or give this",
    "skill, or any part of it, to anyone else, in original or changed form.",
    "",
    "Every copy carries its buyer's licence ID, including in places you can't see. Copies",
    "found elsewhere are traced back to the order, and that order's access is revoked.",
    "",
    `Full terms: ${info.termsUrl}`,
    "",
  ].join("\r\n");
}
