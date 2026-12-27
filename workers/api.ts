import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { trackEngagement, trackEvent, trackPageview } from "../app/.server/analytics";
import { isAdmin } from "../app/.server/auth";
import * as db from "../app/.server/db";
import {
  allowedPerVersion,
  browserUnlocked,
  licenseCode,
  logDownload,
  orderRef,
  shareAlertIps,
  versionDownloads,
} from "../app/.server/download-access";
import { notifyOwner } from "../app/.server/email";
import { deleteObjects, streamObject } from "../app/.server/files";
import { handleStripeEvent, verifyWebhook } from "../app/.server/stripe";
import { accessFor, getScreenshot } from "../app/.server/subscribers";
import { clientIp, newId, sanitizeFileName } from "../app/.server/util";
import { parseRange, planWatermarkedZip, plainPlan, streamPlan, type ZipPlan } from "../app/.server/zip-watermark";
import { licenseFile } from "../app/lib/license-mark";
import { parseYouTubeChannel } from "../app/lib/youtube";

/**
 * Large-file strategy
 * ───────────────────
 * Skill packages can be hundreds of MB (or several GB). They are NEVER sent in
 * one request and never held in memory: the browser splits the package into
 * 16 MB parts and uploads them (4 in parallel, each retried on failure) into an
 * R2 multipart upload. Each part request is far below Cloudflare's 100 MB body
 * limit and is streamed straight into R2. Downloads are streamed from R2 with
 * Range support, so they can be resumed.
 */
export const PART_SIZE = 16 * 1024 * 1024;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const maxUploadBytes = () => Number(env.MAX_UPLOAD_GB || 5) * 1024 ** 3;

type Ctx = { Bindings: Env };
export const api = new Hono<Ctx>();

const country = (req: Request) => (req as Request & { cf?: { country?: string } }).cf?.country ?? null;
const downloadName = (slug: string, version: string, fileName: string) => {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")) : ".zip";
  return `${slug}-v${version}${ext}`;
};
const attachment = (fileName: string) =>
  `attachment; filename="${fileName.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;

/* ───────────── Visitor analytics (cookieless, see app/.server/analytics.ts) ───────────── */

api.post("/t/pv", async (c) => {
  const text = await c.req.text();
  if (text.length > 4000) return c.body(null, 204);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return c.body(null, 204);
  }
  if (typeof body.path !== "string" || !body.path.startsWith("/")) return c.body(null, 204);
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).slice(0, 500) : "");
  const pv = await trackPageview(c.req.raw, {
    path: body.path,
    title: str("title"),
    referrer: str("referrer"),
    utm_source: str("utm_source"),
    utm_medium: str("utm_medium"),
    utm_campaign: str("utm_campaign"),
    screen: str("screen"),
    language: str("language"),
  });
  return pv ? c.json({ pv }) : c.body(null, 204);
});

api.post("/t/eng", async (c) => {
  const text = await c.req.text();
  try {
    const { pv, ms } = JSON.parse(text.slice(0, 500)) as { pv?: string; ms?: number };
    if (pv) c.executionCtx.waitUntil(trackEngagement(pv, Number(ms)));
  } catch {}
  return c.body(null, 204);
});

/* ───────────── Public: downloads ───────────── */

api.on(["GET", "HEAD"], "/download/free/:slug", async (c) => {
  const skill = await db.getSkillBySlug(c.req.param("slug"));
  if (!skill || skill.status !== "published" || skill.price_cents > 0 || !skill.current_version_id)
    return c.json({ error: "Not found" }, 404);
  const v = await db.getVersion(skill.current_version_id);
  if (!v || v.status !== "ready") return c.json({ error: "Not found" }, 404);
  if (!(await accessFor(c.req.raw)).open) return c.redirect("/subscribe", 302);
  return streamObject(c.req.raw, v.file_key, downloadName(skill.slug, v.version, v.file_name), () => {
    c.executionCtx.waitUntil(db.recordDownload(skill.id, null, country(c.req.raw)));
    c.executionCtx.waitUntil(trackEvent(c.req.raw, "free_download", { label: skill.title, ref: skill.slug }));
  });
});

/**
 * Paid downloads. Every buyer gets their own copy, marked with their licence ID
 * (see zip-watermark.ts), and only from a browser unlocked with an email code.
 */
api.on(["GET", "HEAD"], "/download/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return c.json({ error: "Not found" }, 404);
  const order = await db.getOrderByToken(token);
  if (!order) return c.json({ error: "Not found" }, 404);
  if (order.status === "refunded") return c.json({ error: "This purchase was refunded, so the download is no longer available." }, 403);
  if (order.status !== "paid") return c.json({ error: "Access to this purchase has been switched off. Contact support if you think this is a mistake." }, 403);
  if (!(await browserUnlocked(c.req.raw, order))) return c.redirect(`/access/${token}`, 302);

  const skill = await db.getSkillById(order.skill_id);
  if (!skill?.current_version_id) return c.json({ error: "No file available yet" }, 404);
  const v = await db.getVersion(skill.current_version_id);
  if (!v || v.status !== "ready") return c.json({ error: "No file available yet" }, 404);

  // Limits are checked before any work. A download starts at byte 0; later ranges are resumes.
  const isGet = c.req.method === "GET";
  const rangeHeader = c.req.header("range") ?? null;
  const starts = !rangeHeader || /^bytes=0-/.test(rangeHeader);
  if (isGet) {
    const used = await versionDownloads(order.id, v.id);
    if (starts) {
      const perDay = Number(env.MAX_DOWNLOADS_PER_DAY || 20);
      if ((await db.downloadsLastDay(order.id)) >= perDay)
        return c.json({ error: `Download limit reached (${perDay} per day). Try again tomorrow or contact support.` }, 429);
      if (used >= allowedPerVersion(order))
        return c.json({ error: "You've used every download for this version. Contact support if you need another." }, 429);
    } else if (used === 0) {
      return c.json({ error: "Start the download from your download page." }, 403);
    }
  }

  // Buyers always receive the latest version → lifetime updates.
  const code = await licenseCode(order);
  const info = { code, email: order.email, orderRef: orderRef(order) };
  const origin = new URL(c.req.url).origin;
  const size = v.size || (await env.BUCKET.head(v.file_key))?.size || 0;
  let plan: ZipPlan;
  try {
    plan = await planWatermarkedZip(v.file_key, size, info, {
      license: (root) => ({
        name: `${root}LICENSE.txt`,
        text: licenseFile({ ...info, title: skill.title, issued: new Date(order.created_at).toISOString().slice(0, 10), termsUrl: `${origin}/terms` }),
      }),
      comment: `${skill.title} · licensed to ${order.email || "the buyer"} · ${code} · single-user licence, do not share`,
      issuedAt: order.created_at,
    });
  } catch (err) {
    // Not a zip (or unreadable): serve it as uploaded rather than lock the buyer out.
    console.error(`Watermark skipped for version ${v.id}:`, err);
    plan = plainPlan(size);
  }

  const etag = `"${v.id}.${code}.${plan.size}"`;
  const ifRange = c.req.header("if-range");
  const range = ifRange && ifRange !== etag ? null : parseRange(rangeHeader, plan.size);
  if (range === "invalid") return new Response(null, { status: 416, headers: { "content-range": `bytes */${plan.size}` } });
  const [start, end] = range ?? [0, plan.size - 1];

  const headers = new Headers({
    "content-type": plan.marked || plan.segments.length > 1 ? "application/zip" : "application/octet-stream",
    "content-disposition": attachment(downloadName(skill.slug, v.version, v.file_name)),
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    etag,
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex",
  });
  if (range) headers.set("content-range", `bytes ${start}-${end}/${plan.size}`);
  if (!isGet) return new Response(null, { status: range ? 206 : 200, headers });

  if (start === 0) {
    const req = c.req.raw;
    c.executionCtx.waitUntil(
      (async () => {
        await db.recordDownload(skill.id, order.id, country(req));
        await trackEvent(req, "download", { label: skill.title, ref: skill.slug, email: order.email });
        const { distinctIps, newIp } = await logDownload(order, v.id, clientIp(req), country(req));
        if (newIp && distinctIps === shareAlertIps())
          await notifyOwner(`Possible shared link: ${skill.title}`, [
            `Order ${orderRef(order)} (${order.email || "no email"}, licence ${code}) has now been downloaded from ${distinctIps} different IP addresses.`,
            `Check it under Orders in the studio: ${origin}/admin/orders?q=${encodeURIComponent(code)}`,
          ]);
      })().catch((err) => console.error("download log failed", err)),
    );
  }
  const body = streamPlan(v.file_key, plan, start, end, (p) => c.executionCtx.waitUntil(p));
  return new Response(body, { status: range ? 206 : 200, headers });
});

api.get("/media/covers/:skillId/:file", async (c) => {
  const key = `covers/${c.req.param("skillId")}/${c.req.param("file")}`;
  const obj = await env.BUCKET.get(key);
  if (!obj) return c.body(null, 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(obj.body, { headers });
});

/* ───────────── Stripe webhook ───────────── */

api.post("/stripe/webhook", async (c) => {
  const payload = await c.req.text();
  if (!(await verifyWebhook(payload, c.req.header("stripe-signature") ?? null)))
    return c.json({ error: "Invalid signature" }, 400);
  // Errors propagate as 500 so Stripe retries the event (with backoff, for up to 3 days).
  await handleStripeEvent(JSON.parse(payload), new URL(c.req.url).origin);
  return c.json({ received: true });
});

/* ───────────── Admin (session cookie + same-origin) ───────────── */

api.use("/admin/*", async (c, next) => {
  if (!(await isAdmin(c.req.raw))) return c.json({ error: "Unauthorized" }, 401);
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Bad origin" }, 403);
  }
  await next();
});

api.post("/admin/uploads/start", async (c) => {
  const body = await c.req.json<{
    skillId: string;
    fileName: string;
    size?: number;
    version?: string;
    changelog?: string;
    fileCount?: number;
  }>();
  const skill = await db.getSkillById(body.skillId);
  if (!skill) return c.json({ error: "Skill not found" }, 404);
  if (body.size && body.size > maxUploadBytes())
    return c.json({ error: `File exceeds the ${env.MAX_UPLOAD_GB} GB limit` }, 413);

  const versionId = newId("ver");
  const fileName = sanitizeFileName(body.fileName || `${skill.slug}.zip`);
  const key = `skills/${skill.id}/${versionId}/${fileName}`;
  const upload = await env.BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType: /\.(zip|skill)$/i.test(fileName) ? "application/zip" : "application/octet-stream" },
    customMetadata: { skillId: skill.id, versionId },
  });
  await db.createVersion({
    id: versionId,
    skill_id: skill.id,
    version: (body.version || "1.0.0").trim().slice(0, 32),
    changelog: (body.changelog || "").slice(0, 5000),
    file_key: key,
    file_name: fileName,
    size: Math.max(0, Math.floor(body.size ?? 0)),
    file_count: body.fileCount ?? null,
    upload_id: upload.uploadId,
  });
  return c.json({ versionId, partSize: PART_SIZE });
});

async function uploadingVersion(id: string) {
  const v = await db.getVersion(id);
  return v && v.status === "uploading" && v.upload_id ? v : null;
}

api.put("/admin/uploads/:versionId/parts/:n", async (c) => {
  const n = Number(c.req.param("n"));
  if (!Number.isInteger(n) || n < 1 || n > 10000) return c.json({ error: "Bad part number" }, 400);
  if ((n - 1) * PART_SIZE >= maxUploadBytes()) return c.json({ error: "Upload too large" }, 413);
  const length = Number(c.req.header("content-length"));
  if (!length || length > MAX_PART_BYTES) return c.json({ error: "Bad part size" }, 400);
  const v = await uploadingVersion(c.req.param("versionId"));
  if (!v || !c.req.raw.body) return c.json({ error: "Upload not found" }, 404);

  const upload = env.BUCKET.resumeMultipartUpload(v.file_key, v.upload_id!);
  const part = await upload.uploadPart(n, c.req.raw.body);
  return c.json({ partNumber: part.partNumber, etag: part.etag });
});

api.post("/admin/uploads/:versionId/complete", async (c) => {
  const { parts, fileCount, manifest } = await c.req.json<{
    parts: R2UploadedPart[];
    fileCount?: number;
    manifest?: [string, number][];
  }>();
  const v = await uploadingVersion(c.req.param("versionId"));
  if (!v) return c.json({ error: "Upload not found" }, 404);
  if (!Array.isArray(parts) || !parts.length) return c.json({ error: "No parts" }, 400);

  const sorted = parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, b) => a.partNumber - b.partNumber);
  const obj = await env.BUCKET.resumeMultipartUpload(v.file_key, v.upload_id!).complete(sorted);
  const cleanManifest = Array.isArray(manifest)
    ? JSON.stringify(
        manifest
          .slice(0, 3000)
          .filter((e) => Array.isArray(e) && typeof e[0] === "string")
          .map(([p, s]) => [String(p).slice(0, 300), Math.max(0, Number(s) || 0)]),
      )
    : null;
  await db.finalizeVersion(v, obj.size, fileCount ?? (Array.isArray(manifest) ? manifest.length : null), cleanManifest);
  return c.json({ ok: true, size: obj.size, versionId: v.id });
});

api.delete("/admin/uploads/:versionId", async (c) => {
  const v = await uploadingVersion(c.req.param("versionId"));
  if (!v) return c.json({ ok: true });
  await env.BUCKET.resumeMultipartUpload(v.file_key, v.upload_id!).abort().catch(() => {});
  await db.deleteVersionRow(v.id);
  return c.json({ ok: true });
});

api.get("/admin/versions/:id/download", async (c) => {
  const v = await db.getVersion(c.req.param("id"));
  if (!v || v.status !== "ready") return c.json({ error: "Not found" }, 404);
  return streamObject(c.req.raw, v.file_key, v.file_name);
});

api.put("/admin/skills/:id/cover", async (c) => {
  const skill = await db.getSkillById(c.req.param("id"));
  if (!skill) return c.json({ error: "Skill not found" }, 404);
  const type = c.req.header("content-type") ?? "";
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif", "image/gif": "gif" }[type];
  if (!ext) return c.json({ error: "Use PNG, JPG, WEBP, AVIF or GIF" }, 415);
  const length = Number(c.req.header("content-length"));
  if (!length || length > 10 * 1024 * 1024) return c.json({ error: "Cover must be under 10 MB" }, 413);
  const key = `covers/${skill.id}/${Date.now()}.${ext}`;
  await env.BUCKET.put(key, c.req.raw.body, { httpMetadata: { contentType: type } });
  if (skill.cover_key) await env.BUCKET.delete(skill.cover_key);
  await db.setCover(skill.id, key);
  return c.json({ ok: true, key });
});

api.delete("/admin/skills/:id/cover", async (c) => {
  const skill = await db.getSkillById(c.req.param("id"));
  if (skill?.cover_key) {
    await env.BUCKET.delete(skill.cover_key);
    await db.setCover(skill.id, null);
  }
  return c.json({ ok: true });
});

/** The picture a visitor sent as proof of subscribing. Private: studio only, never cached. */
api.get("/admin/subscribers/:id/screenshot", async (c) => {
  const shot = await getScreenshot(c.req.param("id"));
  if (!shot) return c.json({ error: "Not found" }, 404);
  return new Response(shot.body, {
    headers: {
      "content-type": shot.type,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
});

api.get("/admin/youtube/channel", async (c) => {
  const raw = c.req.query("q") || env.YOUTUBE_CHANNEL || "";
  const ref = parseYouTubeChannel(raw);
  if (!ref) {
    return c.json({ error: "Enter a YouTube channel link, @handle, or UC... channel ID." }, 400);
  }

  let channelId = ref.kind === "id" ? ref.channelId : null;
  if (!channelId && ref.kind === "path") {
    const res = await fetch(`https://www.youtube.com${ref.path}`, {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; Taskitser/1.0)",
        "accept-language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return c.json({ error: "Could not find that YouTube channel. Check the handle or link." }, 404);
    }
    const html = await res.text();
    const match =
      html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/) ??
      html.match(/"channelId":"(UC[A-Za-z0-9_-]{22})"/) ??
      html.match(/https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/);
    channelId = match?.[1] ?? null;
  }

  if (!channelId) {
    return c.json({ error: "Could not resolve that channel ID. Try pasting the channel ID (starts with UC) or paste the video link directly." }, 404);
  }

  const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
    signal: AbortSignal.timeout(6000),
  });
  if (!feedRes.ok) {
    return c.json({ error: "Could not load videos from that YouTube channel." }, 502);
  }

  const xml = await feedRes.text();
  const channelTitle = decodeXml(xml.match(/<author>\s*<name>([^<]+)<\/name>/)?.[1] ?? "");
  const videos = Array.from(xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g))
    .slice(0, 15)
    .map((m) => {
      const entry = m[1];
      const id = entry.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/)?.[1];
      const title = decodeXml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
      const published = entry.match(/<published>([^<]+)<\/published>/)?.[1] ?? "";
      if (!id) return null;
      return {
        id,
        title: title || "Untitled video",
        url: `https://www.youtube.com/watch?v=${id}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        published,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return c.json({ channelId, channelTitle, videos });
});

function decodeXml(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .trim();
}

api.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message || "Server error" }, 500);
});

/** Daily cleanup of uploads that were abandoned mid-way (closed tab, crash…). */
export async function cleanupStaleUploads() {
  for (const v of await db.staleUploads()) {
    if (v.upload_id) await env.BUCKET.resumeMultipartUpload(v.file_key, v.upload_id).abort().catch(() => {});
    await db.deleteVersionRow(v.id);
  }
}

export { deleteObjects };
