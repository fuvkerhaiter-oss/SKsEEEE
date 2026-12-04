/**
 * Reads a zip's central directory in the browser (no upload, no full read) to list
 * its files and pull out SKILL.md. Handles Zip64 for multi-GB archives.
 */
export type SkillMeta = { name?: string; description?: string };

const IGNORED = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\.git|__MACOSX)(\/|$)/i;
const MAX_ENTRIES = 3000;

async function bytes(file: Blob, start: number, end: number) {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

export async function inspectZip(file: File): Promise<{ manifest: [string, number][]; skillMd?: SkillMeta }> {
  const tailLen = Math.min(file.size, 65_557);
  const tail = await bytes(file, file.size - tailLen, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a zip file");

  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new Error("Bad Zip64");
    const z64Off = Number(tail.getBigUint64(loc + 8, true));
    const z64 = await bytes(file, z64Off, z64Off + 56);
    cdSize = Number(z64.getBigUint64(40, true));
    cdOffset = Number(z64.getBigUint64(48, true));
  }

  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const decoder = new TextDecoder();
  const manifest: [string, number][] = [];
  let skillEntry: { offset: number; compSize: number; method: number } | null = null;

  for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; ) {
    const method = cd.getUint16(p + 10, true);
    let compSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    // Windows "Compress-Archive" writes backslashes; normalise to "/"
    const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen)).replace(/\\/g, "/");

    // Zip64 extra field carries the real values for any field set to 0xFFFFFFFF
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) (size = Number(cd.getBigUint64(q, true))), (q += 8);
        if (compSize === 0xffffffff) (compSize = Number(cd.getBigUint64(q, true))), (q += 8);
        if (offset === 0xffffffff) offset = Number(cd.getBigUint64(q, true));
      }
      e += 4 + len;
    }

    if (!name.endsWith("/") && !IGNORED.test(name)) {
      if (manifest.length < MAX_ENTRIES) manifest.push([name, size]);
      if (/^([^/]+\/)?skill\.md$/i.test(name) && (!skillEntry || !name.includes("/"))) skillEntry = { offset, compSize, method };
    }
    p += 46 + nameLen + extraLen + commentLen;
  }

  let skillMd: SkillMeta | undefined;
  if (skillEntry && skillEntry.compSize < 2_000_000) {
    try {
      const head = await bytes(file, skillEntry.offset, skillEntry.offset + 30);
      const start = skillEntry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const raw = file.slice(start, start + skillEntry.compSize);
      let text: string;
      if (skillEntry.method === 0) text = await raw.text();
      else if (skillEntry.method === 8) text = await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      else text = "";
      skillMd = parseFrontmatter(text);
    } catch {
      skillMd = {};
    }
  }
  return { manifest, skillMd };
}

/** Pulls `name` and `description` out of SKILL.md YAML frontmatter. */
export function parseFrontmatter(text: string): SkillMeta {
  const m = text.match(/^﻿?---\s*\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out: SkillMeta = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^(name|description):\s*(.*)$/);
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^[>|][-+]?$/.test(value)) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(" ");
    }
    out[kv[1] as keyof SkillMeta] = value.replace(/^["']|["']$/g, "");
  }
  return out;
}
