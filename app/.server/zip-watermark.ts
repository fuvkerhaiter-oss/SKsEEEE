import { env } from "cloudflare:workers";
import { canMark, markPriority, markText, type MarkInfo } from "~/lib/license-mark";

/**
 * Per-buyer zip, built on the fly without holding the package in memory.
 *
 * Only a handful of small text files are rewritten (SKILL.md first). Everything
 * else is copied byte-for-byte from R2 in a few large ranges. The result is
 * described as a list of segments (R2 byte ranges + small generated buffers),
 * which makes the output size exact and lets Range requests resume a download.
 * The output is deterministic for one order + version, so resumes line up.
 *
 * Rewritten files are stored uncompressed (they're small), so nothing is ever
 * re-compressed. Zip64 archives are supported in and out.
 */

export type Segment = { r2: [number, number] } | { data: Uint8Array };
export interface ZipPlan {
  segments: Segment[];
  size: number;
  marked: number;
}

const MAX32 = 0xffffffff;
/** Caps keep CPU time and R2 calls per request low (Workers free plan: 50 subrequests). */
const MAX_MARKED_FILES = 12;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_CD_BYTES = 8 * 1024 * 1024;

interface Entry {
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  compSize: number;
  size: number;
  nameBytes: Uint8Array;
  name: string;
  extra: Uint8Array; // extra fields other than Zip64
  comment: Uint8Array;
  intAttr: number;
  extAttr: number;
  offset: number;
  z64: { size: boolean; comp: boolean; off: boolean }; // original used Zip64 for these
}

async function r2Bytes(key: string, offset: number, length: number) {
  const obj = await env.BUCKET.get(key, { range: { offset, length } });
  if (!obj) throw new Error("Package not found in storage");
  return new Uint8Array(await obj.arrayBuffer());
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
}

/* ───────────── Reading ───────────── */

async function readDirectory(key: string, total: number) {
  const tailStart = Math.max(0, total - (65_557 + 20 + 56));
  const tail = await r2Bytes(key, tailStart, total - tailStart);
  const tv = new DataView(tail.buffer);

  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) (eocd = i), (i = -1);
  if (eocd < 0) throw new Error("Not a zip file");

  let count = tv.getUint16(eocd + 10, true);
  let cdSize = tv.getUint32(eocd + 12, true);
  let cdOffset = tv.getUint32(eocd + 16, true);
  if (cdOffset === MAX32 || cdSize === MAX32 || count === 0xffff) {
    const loc = eocd - 20;
    if (loc < 0 || tv.getUint32(loc, true) !== 0x07064b50) throw new Error("Bad Zip64 locator");
    const z64Off = Number(tv.getBigUint64(loc + 8, true));
    const z64 = new DataView((z64Off >= tailStart ? tail.slice(z64Off - tailStart, z64Off - tailStart + 56) : await r2Bytes(key, z64Off, 56)).buffer);
    if (z64.getUint32(0, true) !== 0x06064b50) throw new Error("Bad Zip64 record");
    count = Number(z64.getBigUint64(32, true));
    cdSize = Number(z64.getBigUint64(40, true));
    cdOffset = Number(z64.getBigUint64(48, true));
  }
  if (cdSize > MAX_CD_BYTES || cdOffset + cdSize > total) throw new Error("Central directory too large or corrupt");
  const cd = cdOffset >= tailStart ? tail.slice(cdOffset - tailStart, cdOffset - tailStart + cdSize) : await r2Bytes(key, cdOffset, cdSize);

  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const utf8 = new TextDecoder();
  const entries: Entry[] = [];
  for (let p = 0; p + 46 <= cd.length && v.getUint32(p, true) === 0x02014b50; ) {
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const raw = { comp: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), off: v.getUint32(p + 42, true) };
    const e: Entry = {
      versionMadeBy: v.getUint16(p + 4, true),
      versionNeeded: v.getUint16(p + 6, true),
      flags: v.getUint16(p + 8, true),
      method: v.getUint16(p + 10, true),
      time: v.getUint16(p + 12, true),
      date: v.getUint16(p + 14, true),
      crc: v.getUint32(p + 16, true),
      compSize: raw.comp,
      size: raw.size,
      nameBytes: cd.slice(p + 46, p + 46 + nameLen),
      name: "",
      extra: new Uint8Array(),
      comment: cd.slice(p + 46 + nameLen + extraLen, p + 46 + nameLen + extraLen + commentLen),
      intAttr: v.getUint16(p + 36, true),
      extAttr: v.getUint32(p + 38, true),
      offset: raw.off,
      z64: { size: raw.size === MAX32, comp: raw.comp === MAX32, off: raw.off === MAX32 },
    };
    e.name = utf8.decode(e.nameBytes).replace(/\\/g, "/");
    const keep: Uint8Array[] = [];
    for (let q = p + 46 + nameLen, end = q + extraLen; q + 4 <= end; ) {
      const id = v.getUint16(q, true);
      const len = v.getUint16(q + 2, true);
      if (id === 0x0001) {
        let r = q + 4;
        if (e.z64.size) (e.size = Number(v.getBigUint64(r, true))), (r += 8);
        if (e.z64.comp) (e.compSize = Number(v.getBigUint64(r, true))), (r += 8);
        if (e.z64.off) e.offset = Number(v.getBigUint64(r, true));
      } else keep.push(cd.slice(q, q + 4 + len));
      q += 4 + len;
    }
    e.extra = concat(keep);
    entries.push(e);
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (entries.length !== count) throw new Error("Central directory entry count mismatch");
  return { entries, cdOffset };
}

/* ───────────── Writing ───────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function localHeader(e: Entry) {
  const b = new Uint8Array(30 + e.nameBytes.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true);
  v.setUint16(6, e.flags, true);
  v.setUint16(8, 0, true); // stored
  v.setUint16(10, e.time, true);
  v.setUint16(12, e.date, true);
  v.setUint32(14, e.crc, true);
  v.setUint32(18, e.size, true);
  v.setUint32(22, e.size, true);
  v.setUint16(26, e.nameBytes.length, true);
  v.setUint16(28, 0, true);
  b.set(e.nameBytes, 30);
  return b;
}

function centralRecord(e: Entry, offset: number) {
  const zSize = e.z64.size || e.size >= MAX32;
  const zComp = e.z64.comp || e.compSize >= MAX32;
  const zOff = e.z64.off || offset >= MAX32;
  const z64Vals = [zSize && e.size, zComp && e.compSize, zOff && offset].filter((x): x is number => x !== false);
  const z64 = new Uint8Array(z64Vals.length ? 4 + z64Vals.length * 8 : 0);
  if (z64Vals.length) {
    const zv = new DataView(z64.buffer);
    zv.setUint16(0, 0x0001, true);
    zv.setUint16(2, z64Vals.length * 8, true);
    z64Vals.forEach((n, i) => zv.setBigUint64(4 + i * 8, BigInt(n), true));
  }
  const extra = concat([z64, e.extra]);
  const b = new Uint8Array(46 + e.nameBytes.length + extra.length + e.comment.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x02014b50, true);
  v.setUint16(4, e.versionMadeBy, true);
  v.setUint16(6, z64Vals.length ? Math.max(45, e.versionNeeded) : e.versionNeeded, true);
  v.setUint16(8, e.flags, true);
  v.setUint16(10, e.method, true);
  v.setUint16(12, e.time, true);
  v.setUint16(14, e.date, true);
  v.setUint32(16, e.crc, true);
  v.setUint32(20, zComp ? MAX32 : e.compSize, true);
  v.setUint32(24, zSize ? MAX32 : e.size, true);
  v.setUint16(28, e.nameBytes.length, true);
  v.setUint16(30, extra.length, true);
  v.setUint16(32, e.comment.length, true);
  v.setUint16(34, 0, true);
  v.setUint16(36, e.intAttr, true);
  v.setUint32(38, e.extAttr, true);
  v.setUint32(42, zOff ? MAX32 : offset, true);
  b.set(e.nameBytes, 46);
  b.set(extra, 46 + e.nameBytes.length);
  b.set(e.comment, 46 + e.nameBytes.length + extra.length);
  return b;
}

function endRecords(count: number, cdOffset: number, cdSize: number, comment: Uint8Array) {
  const parts: Uint8Array[] = [];
  const zip64 = count >= 0xffff || cdOffset >= MAX32 || cdSize >= MAX32;
  if (zip64) {
    const r = new DataView(new ArrayBuffer(56 + 20));
    r.setUint32(0, 0x06064b50, true);
    r.setBigUint64(4, 44n, true);
    r.setUint16(12, 45, true);
    r.setUint16(14, 45, true);
    r.setBigUint64(24, BigInt(count), true);
    r.setBigUint64(32, BigInt(count), true);
    r.setBigUint64(40, BigInt(cdSize), true);
    r.setBigUint64(48, BigInt(cdOffset), true);
    r.setUint32(56, 0x07064b50, true);
    r.setBigUint64(64, BigInt(cdOffset + cdSize), true);
    r.setUint32(72, 1, true);
    parts.push(new Uint8Array(r.buffer));
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, zip64 ? 0xffff : count, true);
  e.setUint16(10, zip64 ? 0xffff : count, true);
  e.setUint32(12, zip64 ? MAX32 : cdSize, true);
  e.setUint32(16, zip64 ? MAX32 : cdOffset, true);
  e.setUint16(20, comment.length, true);
  parts.push(new Uint8Array(e.buffer), comment);
  return concat(parts);
}

function dosDateTime(ms: number) {
  const d = new Date(ms);
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((Math.max(1980, d.getUTCFullYear()) - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

async function inflate(data: Uint8Array, method: number) {
  if (method === 0) return data;
  const out = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/* ───────────── Plan ───────────── */

export async function planWatermarkedZip(
  key: string,
  size: number,
  info: MarkInfo,
  extras: { license: (root: string) => { name: string; text: string }; comment: string; issuedAt: number },
): Promise<ZipPlan> {
  const { entries, cdOffset } = await readDirectory(key, size);
  const offsets = [...new Set(entries.map((e) => e.offset))].sort((a, b) => a - b);
  const nextOffset = (o: number) => offsets[offsets.indexOf(o) + 1] ?? cdOffset;
  const shared = new Set(entries.filter((e, i) => entries.findIndex((x) => x.offset === e.offset) !== i).map((e) => e.offset));

  // Pick the files to mark
  const candidates = entries
    .filter((e) => !e.name.endsWith("/") && (e.method === 0 || e.method === 8) && !(e.flags & 0x0041))
    .filter((e) => e.size > 0 && e.size <= MAX_FILE_BYTES && e.compSize <= MAX_FILE_BYTES && !shared.has(e.offset))
    .filter((e) => canMark(e.name))
    .sort((a, b) => markPriority(b.name) - markPriority(a.name))
    .slice(0, MAX_MARKED_FILES);

  const encoder = new TextEncoder();
  const replaced = new Map<Entry, Uint8Array>(); // entry → new local record
  await Promise.all(
    candidates.map(async (e) => {
      try {
        const span = await r2Bytes(key, e.offset, Math.min(nextOffset(e.offset) - e.offset, 30 + 65_535 * 2 + e.compSize));
        const lv = new DataView(span.buffer);
        if (lv.getUint32(0, true) !== 0x04034b50) return;
        const start = 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
        const raw = await inflate(span.subarray(start, start + e.compSize), e.method);
        if (raw.length !== e.size || crc32(raw) !== e.crc) return;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
        const data = encoder.encode(markText(e.name, text, info));
        const flags = e.flags & 0x0800;
        const marked: Entry = { ...e, flags, method: 0, crc: crc32(data), size: data.length, compSize: data.length, versionNeeded: 20, z64: { ...e.z64, size: false, comp: false } };
        Object.assign(e, marked);
        replaced.set(e, concat([localHeader(e), data]));
      } catch {
        // Not UTF-8 text, or unreadable: leave the file as it was.
      }
    }),
  );

  // Copy unchanged runs from R2, splice in the rewritten records.
  const segments: Segment[] = [];
  const newOffset = new Map<number, number>();
  let cursor = 0;
  let out = 0;
  const marked = [...replaced.keys()].sort((a, b) => a.offset - b.offset);
  let shift = 0;
  let mi = 0;
  for (const o of offsets) {
    while (mi < marked.length && marked[mi].offset < o) mi++;
    // shift for o = sum of growth of every marked record that starts before it
    newOffset.set(o, o + shift);
    if (mi < marked.length && marked[mi].offset === o) {
      const rec = replaced.get(marked[mi])!;
      shift += rec.length - (nextOffset(o) - o);
    }
  }
  for (const e of marked) {
    if (e.offset > cursor) segments.push({ r2: [cursor, e.offset] }), (out += e.offset - cursor);
    const rec = replaced.get(e)!;
    segments.push({ data: rec });
    out += rec.length;
    cursor = nextOffset(e.offset);
  }
  if (cdOffset > cursor) segments.push({ r2: [cursor, cdOffset] }), (out += cdOffset - cursor);

  // Licence file next to SKILL.md
  const skillMd = entries.filter((e) => /(^|\/)skill\.md$/i.test(e.name)).sort((a, b) => a.name.length - b.name.length)[0];
  // Always "/" for the added file: unzip tools only convert "\" for entries made on Windows.
  const root = skillMd ? skillMd.name.slice(0, skillMd.name.length - "SKILL.md".length) : "";
  const lic = extras.license(root);
  const names = new Set(entries.map((e) => e.name.toLowerCase()));
  const licName = names.has(lic.name.toLowerCase()) ? `${root}BUYER-LICENSE.txt` : lic.name;
  const licData = encoder.encode(lic.text);
  const { time, date } = dosDateTime(extras.issuedAt);
  const licEntry: Entry = {
    versionMadeBy: 0x0314, versionNeeded: 20, flags: 0x0800, method: 0, time, date,
    crc: crc32(licData), compSize: licData.length, size: licData.length,
    nameBytes: encoder.encode(licName), name: licName, extra: new Uint8Array(), comment: new Uint8Array(),
    intAttr: 1, extAttr: 0o100644 * 0x10000, offset: 0, z64: { size: false, comp: false, off: false },
  };
  const licRecord = concat([localHeader(licEntry), licData]);
  const licOffset = out;
  segments.push({ data: licRecord });
  out += licRecord.length;

  // New central directory + end records
  const cd = concat([...entries.map((e) => centralRecord(e, newOffset.get(e.offset)!)), centralRecord(licEntry, licOffset)]);
  const end = endRecords(entries.length + 1, out, cd.length, encoder.encode(extras.comment).slice(0, 65_535));
  segments.push({ data: concat([cd, end]) });
  out += cd.length + end.length;

  return { segments, size: out, marked: replaced.size };
}

/** The whole object as one segment: used when a package isn't a zip. */
export function plainPlan(size: number): ZipPlan {
  return { segments: [{ r2: [0, size] }], size, marked: 0 };
}

/* ───────────── Serving ───────────── */

/** Parses a single "bytes=" range. Returns null for "whole file", "invalid" for 416. */
export function parseRange(header: string | null, size: number): [number, number] | null | "invalid" {
  if (!header) return null;
  const m = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start > end || start >= size) return "invalid";
  return [start, end];
}

/** Streams bytes [start, end] of a plan without buffering the R2 parts. */
export function streamPlan(key: string, plan: ZipPlan, start: number, end: number, waitUntil: (p: Promise<unknown>) => void) {
  const { readable, writable } = new FixedLengthStream(end - start + 1);
  const pump = async () => {
    let pos = 0;
    for (const seg of plan.segments) {
      const len = "data" in seg ? seg.data.length : seg.r2[1] - seg.r2[0];
      const segStart = pos;
      pos += len;
      if (pos <= start || segStart > end) continue;
      const from = Math.max(start, segStart) - segStart;
      const to = Math.min(end + 1, pos) - segStart;
      if ("data" in seg) {
        const w = writable.getWriter();
        await w.write(seg.data.subarray(from, to));
        w.releaseLock();
      } else {
        const obj = await env.BUCKET.get(key, { range: { offset: seg.r2[0] + from, length: to - from } });
        if (!obj) throw new Error("Package disappeared from storage");
        await obj.body.pipeTo(writable, { preventClose: true });
      }
    }
    await writable.close();
  };
  waitUntil(pump().catch((err) => writable.abort(err).catch(() => {})));
  return readable;
}
