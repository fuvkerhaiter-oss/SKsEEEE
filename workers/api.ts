import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { isAdmin } from "../app/.server/auth";
import * as db from "../app/.server/db";
import { deleteObjects, streamObject } from "../app/.server/files";
import { handleStripeEvent, verifyWebhook } from "../app/.server/stripe";
import { newId, sanitizeFileName } from "../app/.server/util";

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

/* ───────────── Public: downloads ───────────── */

api.on(["GET", "HEAD"], "/download/free/:slug", async (c) => {
  const skill = await db.getSkillBySlug(c.req.param("slug"));
  if (!skill || skill.status !== "published" || skill.price_cents > 0 || !skill.current_version_id)
    return c.json({ error: "Not found" }, 404);
  const v = await db.getVersion(skill.current_version_id);
  if (!v || v.status !== "ready") return c.json({ error: "Not found" }, 404);
  return streamObject(c.req.raw, v.file_key, downloadName(skill.slug, v.version, v.file_name), () =>
    c.executionCtx.waitUntil(db.recordDownload(skill.id, null, country(c.req.raw))),
  );
});

api.on(["GET", "HEAD"], "/download/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return c.json({ error: "Not found" }, 404);
  const order = await db.getOrderByToken(token);
  if (!order) return c.json({ error: "Not found" }, 404);
  if (order.status !== "paid") return c.json({ error: "This purchase was refunded, so the download is no longer available." }, 403);
  const perDay = Number(env.MAX_DOWNLOADS_PER_DAY || 20);
  if (!c.req.header("range") && (await db.downloadsLastDay(order.id)) >= perDay)
    return c.json({ error: `Download limit reached (${perDay} per day). Try again tomorrow or contact support.` }, 429);
  const skill = await db.getSkillById(order.skill_id);
  if (!skill?.current_version_id) return c.json({ error: "No file available yet" }, 404);
  const v = await db.getVersion(skill.current_version_id);
  if (!v || v.status !== "ready") return c.json({ error: "No file available yet" }, 404);
  // Buyers always receive the latest version → lifetime updates.
  return streamObject(c.req.raw, v.file_key, downloadName(skill.slug, v.version, v.file_name), () =>
    c.executionCtx.waitUntil(db.recordDownload(skill.id, order.id, country(c.req.raw))),
  );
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
