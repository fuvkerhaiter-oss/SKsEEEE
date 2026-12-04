import { env } from "cloudflare:workers";
import { newId, now, randomToken, slugify } from "./util";

export type SkillStatus = "draft" | "published" | "archived";
export type CoverPosition = "top" | "center" | "bottom";

export interface Skill {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  description: string;
  category: string;
  tags: string[];
  price_cents: number;
  accent: string;
  glyph: string;
  cover_key: string | null;
  cover_position: CoverPosition;
  cover_alt: string;
  status: SkillStatus;
  featured: boolean;
  current_version_id: string | null;
  download_count: number;
  rating_avg: number;
  rating_count: number;
  created_at: number;
  updated_at: number;
  // joined from the current (ready) version
  version: string | null;
  size: number | null;
  file_count: number | null;
  released_at: number | null;
}

export interface SkillVersion {
  id: string;
  skill_id: string;
  version: string;
  changelog: string;
  file_key: string;
  file_name: string;
  size: number;
  file_count: number | null;
  upload_id: string | null;
  status: "uploading" | "ready";
  created_at: number;
  manifest?: string | null;
}

export interface Order {
  id: string;
  skill_id: string;
  email: string;
  amount_cents: number;
  currency: string;
  stripe_session_id: string | null;
  access_token: string;
  download_count: number;
  created_at: number;
  status: "paid" | "refunded";
  payment_intent: string | null;
}

const db = () => env.DB;

const SKILL_SELECT = `
  SELECT s.*, v.version AS version, v.size AS size, v.file_count AS file_count, v.created_at AS released_at
  FROM skills s
  LEFT JOIN skill_versions v ON v.id = s.current_version_id AND v.status = 'ready'`;

function toSkill(row: Record<string, unknown>): Skill {
  let tags: string[] = [];
  try {
    tags = JSON.parse(String(row.tags ?? "[]"));
  } catch {}
  return { ...(row as unknown as Skill), tags, featured: Boolean(row.featured) };
}

const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

/* ───────────────────────────── Storefront ───────────────────────────── */

export async function listPublishedSkills(
  opts: { q?: string; category?: string; price?: string; limit?: number } = {},
) {
  const where = ["s.status = 'published'"];
  const binds: unknown[] = [];
  if (opts.q) {
    where.push(
      "(s.title LIKE ? ESCAPE '\\' OR s.tagline LIKE ? ESCAPE '\\' OR s.tags LIKE ? ESCAPE '\\' OR s.category LIKE ? ESCAPE '\\')",
    );
    const l = like(opts.q);
    binds.push(l, l, l, l);
  }
  if (opts.category) {
    where.push("s.category = ?");
    binds.push(opts.category);
  }
  if (opts.price === "free") where.push("s.price_cents = 0");
  if (opts.price === "paid") where.push("s.price_cents > 0");
  binds.push(opts.limit ?? 200);
  const { results } = await db()
    .prepare(
      `${SKILL_SELECT} WHERE ${where.join(" AND ")} ORDER BY s.featured DESC, s.created_at DESC LIMIT ?`,
    )
    .bind(...binds)
    .all();
  return results.map(toSkill);
}

export async function listCategories() {
  const { results } = await db()
    .prepare(
      `SELECT category, COUNT(*) AS count FROM skills WHERE status = 'published' GROUP BY category ORDER BY count DESC, category`,
    )
    .all<{ category: string; count: number }>();
  return results;
}

export async function publicStats() {
  const row = await db()
    .prepare(
      `SELECT COUNT(*) AS skills,
              COALESCE(SUM(CASE WHEN price_cents = 0 THEN 1 ELSE 0 END), 0) AS free,
              COALESCE(SUM(download_count), 0) AS downloads
       FROM skills WHERE status = 'published'`,
    )
    .first<{ skills: number; free: number; downloads: number }>();
  return row ?? { skills: 0, free: 0, downloads: 0 };
}

export async function getSkillBySlug(slug: string) {
  const row = await db().prepare(`${SKILL_SELECT} WHERE s.slug = ?`).bind(slug).first();
  return row ? toSkill(row) : null;
}

export async function getSkillById(id: string) {
  const row = await db().prepare(`${SKILL_SELECT} WHERE s.id = ?`).bind(id).first();
  return row ? toSkill(row) : null;
}

export async function listReadyVersions(skillId: string) {
  const { results } = await db()
    .prepare(
      `SELECT * FROM skill_versions WHERE skill_id = ? AND status = 'ready' ORDER BY created_at DESC`,
    )
    .bind(skillId)
    .all<SkillVersion>();
  return results;
}

/* ───────────────────────────── Admin: skills ───────────────────────────── */

export async function adminListSkills() {
  const { results } = await db()
    .prepare(
      `${SKILL_SELECT.replace(
        "SELECT s.*,",
        `SELECT s.*,
          (SELECT COUNT(*) FROM orders o WHERE o.skill_id = s.id) AS sales,
          (SELECT COALESCE(SUM(amount_cents), 0) FROM orders o WHERE o.skill_id = s.id) AS revenue,`,
      )} ORDER BY s.updated_at DESC`,
    )
    .all();
  return results.map((r) => ({ ...toSkill(r), sales: Number(r.sales), revenue: Number(r.revenue) }));
}

export async function uniqueSlug(base: string, exceptId?: string) {
  const root = slugify(base);
  let candidate = root;
  for (let i = 2; i < 500; i++) {
    const hit = await db()
      .prepare(`SELECT id FROM skills WHERE slug = ? AND id != ?`)
      .bind(candidate, exceptId ?? "")
      .first();
    if (!hit) return candidate;
    candidate = `${root}-${i}`;
  }
  return `${root}-${Date.now()}`;
}

export async function createDraftSkill() {
  const id = newId("skl");
  const t = now();
  const slug = await uniqueSlug(`untitled-skill-${id.slice(-5)}`);
  await db()
    .prepare(
      `INSERT INTO skills (id, slug, title, created_at, updated_at) VALUES (?, ?, 'Untitled skill', ?, ?)`,
    )
    .bind(id, slug, t, t)
    .run();
  return id;
}

export interface SkillInput {
  title: string;
  slug: string;
  tagline: string;
  description: string;
  category: string;
  tags: string[];
  price_cents: number;
  accent: string;
  glyph: string;
  status: SkillStatus;
  featured: boolean;
  cover_position: CoverPosition;
  cover_alt: string;
}

export async function updateSkill(id: string, input: SkillInput) {
  await db()
    .prepare(
      `UPDATE skills SET title = ?, slug = ?, tagline = ?, description = ?, category = ?, tags = ?,
         price_cents = ?, accent = ?, glyph = ?, status = ?, featured = ?, cover_position = ?, cover_alt = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(
      input.title,
      input.slug,
      input.tagline,
      input.description,
      input.category,
      JSON.stringify(input.tags),
      input.price_cents,
      input.accent,
      input.glyph,
      input.status,
      input.featured ? 1 : 0,
      input.cover_position,
      input.cover_alt,
      now(),
      id,
    )
    .run();
}

export async function setCover(id: string, key: string | null) {
  await db().prepare(`UPDATE skills SET cover_key = ?, updated_at = ? WHERE id = ?`).bind(key, now(), id).run();
}

export async function countOrdersForSkill(id: string) {
  const r = await db().prepare(`SELECT COUNT(*) AS n FROM orders WHERE skill_id = ?`).bind(id).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Deletes the skill row + versions. Returns the R2 keys the caller must remove. */
export async function deleteSkill(id: string) {
  const skill = await getSkillById(id);
  const { results } = await db()
    .prepare(`SELECT file_key FROM skill_versions WHERE skill_id = ?`)
    .bind(id)
    .all<{ file_key: string }>();
  await db().batch([
    db().prepare(`DELETE FROM skill_versions WHERE skill_id = ?`).bind(id),
    db().prepare(`DELETE FROM downloads WHERE skill_id = ?`).bind(id),
    db().prepare(`DELETE FROM reviews WHERE skill_id = ?`).bind(id),
    db().prepare(`DELETE FROM skills WHERE id = ?`).bind(id),
  ]);
  return [...results.map((r) => r.file_key), ...(skill?.cover_key ? [skill.cover_key] : [])];
}

/* ───────────────────────────── Admin: versions ───────────────────────────── */

export async function listVersions(skillId: string) {
  const { results } = await db()
    .prepare(`SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY created_at DESC`)
    .bind(skillId)
    .all<SkillVersion>();
  return results;
}

export async function getVersion(id: string) {
  return db().prepare(`SELECT * FROM skill_versions WHERE id = ?`).bind(id).first<SkillVersion>();
}

export async function createVersion(v: Omit<SkillVersion, "status" | "created_at" | "manifest">) {
  await db()
    .prepare(
      `INSERT INTO skill_versions (id, skill_id, version, changelog, file_key, file_name, size, file_count, upload_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?)`,
    )
    .bind(v.id, v.skill_id, v.version, v.changelog, v.file_key, v.file_name, v.size, v.file_count, v.upload_id, now())
    .run();
}

export async function finalizeVersion(v: SkillVersion, size: number, fileCount: number | null, manifest: string | null) {
  const t = now();
  await db().batch([
    db()
      .prepare(
        `UPDATE skill_versions SET status = 'ready', size = ?, file_count = COALESCE(?, file_count), manifest = ?, upload_id = NULL, created_at = ? WHERE id = ?`,
      )
      .bind(size, fileCount, manifest, t, v.id),
    db().prepare(`UPDATE skills SET current_version_id = ?, updated_at = ? WHERE id = ?`).bind(v.id, t, v.skill_id),
  ]);
}

export async function setCurrentVersion(skillId: string, versionId: string) {
  await db()
    .prepare(
      `UPDATE skills SET current_version_id = ?, updated_at = ? WHERE id = ?
         AND EXISTS (SELECT 1 FROM skill_versions WHERE id = ? AND skill_id = ? AND status = 'ready')`,
    )
    .bind(versionId, now(), skillId, versionId, skillId)
    .run();
}

export async function deleteVersionRow(id: string) {
  await db().prepare(`DELETE FROM skill_versions WHERE id = ?`).bind(id).run();
}

/** Uploads abandoned for more than a day (closed tab, crash). */
export async function staleUploads(olderThanMs = 24 * 3600 * 1000) {
  const { results } = await db()
    .prepare(`SELECT * FROM skill_versions WHERE status = 'uploading' AND created_at < ?`)
    .bind(now() - olderThanMs)
    .all<SkillVersion>();
  return results;
}

/* ───────────────────────────── Orders ───────────────────────────── */

export async function insertOrder(o: {
  skill_id: string;
  email: string;
  amount_cents: number;
  currency: string;
  stripe_session_id: string;
  payment_intent: string | null;
}) {
  const res = await db()
    .prepare(
      `INSERT OR IGNORE INTO orders (id, skill_id, email, amount_cents, currency, stripe_session_id, payment_intent, access_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(newId("ord"), o.skill_id, o.email.toLowerCase(), o.amount_cents, o.currency, o.stripe_session_id, o.payment_intent, randomToken(), now())
    .run();
  const order = await getOrderBySession(o.stripe_session_id);
  return { order: order!, created: (res.meta.changes ?? 0) > 0 };
}

export async function getOrderBySession(sessionId: string) {
  return db().prepare(`SELECT * FROM orders WHERE stripe_session_id = ?`).bind(sessionId).first<Order>();
}

export async function getOrderByToken(token: string) {
  return db().prepare(`SELECT * FROM orders WHERE access_token = ?`).bind(token).first<Order>();
}

export async function ordersByEmail(email: string) {
  const { results } = await db()
    .prepare(
      `SELECT o.access_token, s.title FROM orders o JOIN skills s ON s.id = o.skill_id WHERE o.email = ? AND o.status = 'paid' ORDER BY o.created_at DESC LIMIT 50`,
    )
    .bind(email.toLowerCase())
    .all<{ access_token: string; title: string }>();
  return results;
}

export async function listOrders(q?: string, limit = 200) {
  const where = q ? `WHERE o.email LIKE ? ESCAPE '\\' OR s.title LIKE ? ESCAPE '\\'` : "";
  const stmt = db().prepare(
    `SELECT o.*, s.title AS skill_title, s.slug AS skill_slug FROM orders o
     JOIN skills s ON s.id = o.skill_id ${where} ORDER BY o.created_at DESC LIMIT ?`,
  );
  const { results } = await (q ? stmt.bind(like(q), like(q), limit) : stmt.bind(limit)).all<
    Order & { skill_title: string; skill_slug: string }
  >();
  return results;
}

/* ───────────────────────────── Downloads & stats ───────────────────────────── */

export async function recordDownload(skillId: string, orderId: string | null, country: string | null) {
  const stmts = [
    db()
      .prepare(`INSERT INTO downloads (skill_id, order_id, country, created_at) VALUES (?, ?, ?, ?)`)
      .bind(skillId, orderId, country, now()),
    db().prepare(`UPDATE skills SET download_count = download_count + 1 WHERE id = ?`).bind(skillId),
  ];
  if (orderId)
    stmts.push(db().prepare(`UPDATE orders SET download_count = download_count + 1 WHERE id = ?`).bind(orderId));
  await db().batch(stmts);
}

const DAY = 86_400_000;

export async function dashboardStats() {
  const since = now() - 30 * DAY;
  const [totals, last30, dl30, revenueSeries, downloadSeries, top, recent, skillCounts, storage] = await db().batch([
    db().prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS revenue FROM orders`),
    db().prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS revenue FROM orders WHERE created_at >= ?`).bind(since),
    db().prepare(`SELECT COUNT(*) AS n FROM downloads WHERE created_at >= ?`).bind(since),
    db()
      .prepare(`SELECT CAST(created_at / ${DAY} AS INTEGER) AS day, SUM(amount_cents) AS v FROM orders WHERE created_at >= ? GROUP BY day`)
      .bind(since),
    db()
      .prepare(`SELECT CAST(created_at / ${DAY} AS INTEGER) AS day, COUNT(*) AS v FROM downloads WHERE created_at >= ? GROUP BY day`)
      .bind(since),
    db().prepare(
      `SELECT s.id, s.title, s.slug, s.price_cents, s.download_count,
              COUNT(o.id) AS sales, COALESCE(SUM(o.amount_cents), 0) AS revenue
       FROM skills s LEFT JOIN orders o ON o.skill_id = s.id
       GROUP BY s.id ORDER BY revenue DESC, s.download_count DESC LIMIT 5`,
    ),
    db().prepare(
      `SELECT o.id, o.email, o.amount_cents, o.currency, o.created_at, s.title AS skill_title
       FROM orders o JOIN skills s ON s.id = o.skill_id ORDER BY o.created_at DESC LIMIT 6`,
    ),
    db().prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published FROM skills`,
    ),
    db().prepare(`SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files FROM skill_versions WHERE status = 'ready'`),
  ]);

  const series = (rows: { day: number; v: number }[]) => {
    const map = new Map(rows.map((r) => [r.day, r.v]));
    const today = Math.floor(now() / DAY);
    return Array.from({ length: 30 }, (_, i) => Number(map.get(today - 29 + i) ?? 0));
  };

  type N = Record<string, number>;
  return {
    totals: totals.results[0] as N,
    last30: last30.results[0] as N,
    downloads30: (dl30.results[0] as N).n,
    revenueSeries: series(revenueSeries.results as { day: number; v: number }[]),
    downloadSeries: series(downloadSeries.results as { day: number; v: number }[]),
    top: top.results as { id: string; title: string; slug: string; price_cents: number; download_count: number; sales: number; revenue: number }[],
    recent: recent.results as { id: string; email: string; amount_cents: number; currency: string; created_at: number; skill_title: string }[],
    skills: skillCounts.results[0] as N,
    storage: storage.results[0] as N,
  };
}

/* ───────────────────────────── Login throttling ───────────────────────────── */

const WINDOW = 15 * 60 * 1000;
const MAX_FAILURES = 8;

export async function loginBlocked(ip: string) {
  const r = await db().prepare(`SELECT failures, window_start FROM login_attempts WHERE ip = ?`).bind(ip).first<{
    failures: number;
    window_start: number;
  }>();
  return Boolean(r && r.window_start > now() - WINDOW && r.failures >= MAX_FAILURES);
}

export async function registerLoginFailure(ip: string) {
  const t = now();
  await db()
    .prepare(
      `INSERT INTO login_attempts (ip, failures, window_start) VALUES (?, 1, ?)
       ON CONFLICT(ip) DO UPDATE SET
         failures = CASE WHEN window_start < ? THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start < ? THEN ? ELSE window_start END`,
    )
    .bind(ip, t, t - WINDOW, t - WINDOW, t)
    .run();
}

export async function clearLoginFailures(ip: string) {
  await db().prepare(`DELETE FROM login_attempts WHERE ip = ?`).bind(ip).run();
}


/* ───────────────────────────── Refunds & download limits ───────────────────────────── */

/** Marks the order paid with this PaymentIntent as refunded. Returns the order, if any. */
export async function refundOrderByPaymentIntent(paymentIntent: string) {
  await db().prepare(`UPDATE orders SET status = 'refunded' WHERE payment_intent = ?`).bind(paymentIntent).run();
  return db().prepare(`SELECT * FROM orders WHERE payment_intent = ?`).bind(paymentIntent).first<Order>();
}

export async function downloadsLastDay(orderId: string) {
  const r = await db()
    .prepare(`SELECT COUNT(*) AS n FROM downloads WHERE order_id = ? AND created_at > ?`)
    .bind(orderId, now() - DAY)
    .first<{ n: number }>();
  return r?.n ?? 0;
}
