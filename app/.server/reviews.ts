import { env } from "cloudflare:workers";
import { newId, now } from "./util";

export type ReviewStatus = "pending" | "published" | "hidden";

export interface Review {
  id: string;
  skill_id: string;
  order_id: string | null;
  name: string;
  email: string;
  rating: number;
  body: string;
  status: ReviewStatus;
  reply: string | null;
  replied_at: number | null;
  created_at: number;
  updated_at: number;
}

/** What the public sees: no email, no internal ids. */
export type PublicReview = Pick<Review, "id" | "name" | "rating" | "body" | "reply" | "replied_at" | "created_at"> & {
  verified: boolean;
};

const db = () => env.DB;

export async function recalcRating(skillId: string) {
  await db()
    .prepare(
      `UPDATE skills SET
         rating_avg = COALESCE((SELECT AVG(rating) FROM reviews WHERE skill_id = ?1 AND status = 'published'), 0),
         rating_count = (SELECT COUNT(*) FROM reviews WHERE skill_id = ?1 AND status = 'published')
       WHERE id = ?1`,
    )
    .bind(skillId)
    .run();
}

export async function publishedReviews(skillId: string, limit = 50): Promise<PublicReview[]> {
  const { results } = await db()
    .prepare(
      `SELECT id, name, rating, body, reply, replied_at, created_at, order_id IS NOT NULL AS verified
       FROM reviews WHERE skill_id = ? AND status = 'published'
       ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(skillId, limit)
    .all<Omit<PublicReview, "verified"> & { verified: number }>();
  return results.map((r) => ({ ...r, verified: Boolean(r.verified) }));
}

/** Count of published reviews per star (index 0 = 1 star). */
export async function ratingDistribution(skillId: string) {
  const { results } = await db()
    .prepare(`SELECT rating, COUNT(*) AS n FROM reviews WHERE skill_id = ? AND status = 'published' GROUP BY rating`)
    .bind(skillId)
    .all<{ rating: number; n: number }>();
  const dist = [0, 0, 0, 0, 0];
  for (const r of results) dist[r.rating - 1] = r.n;
  return dist;
}

export async function reviewForOrder(orderId: string) {
  return db().prepare(`SELECT * FROM reviews WHERE order_id = ?`).bind(orderId).first<Review>();
}

/** Verified buyers: one review per purchase, published right away, editable. */
export async function saveBuyerReview(o: { orderId: string; skillId: string; email: string; name: string; rating: number; body: string }) {
  const t = now();
  await db()
    .prepare(
      `INSERT INTO reviews (id, skill_id, order_id, name, email, rating, body, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)
       ON CONFLICT(order_id) DO UPDATE SET name = excluded.name, rating = excluded.rating, body = excluded.body,
         status = CASE WHEN reviews.status = 'hidden' THEN 'hidden' ELSE 'published' END, updated_at = excluded.updated_at`,
    )
    .bind(newId("rev"), o.skillId, o.orderId, o.name, o.email, o.rating, o.body, t, t)
    .run();
  await recalcRating(o.skillId);
}

/** Visitors (free skills): held for approval before anyone sees them. */
export async function savePublicReview(o: { skillId: string; email: string; name: string; rating: number; body: string }) {
  const t = now();
  await db()
    .prepare(
      `INSERT INTO reviews (id, skill_id, order_id, name, email, rating, body, status, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(newId("rev"), o.skillId, o.name, o.email, o.rating, o.body, t, t)
    .run();
}

/* ───────────── Moderation ───────────── */

export async function adminReviews(status?: ReviewStatus) {
  const where = status ? `WHERE r.status = ?` : "";
  const stmt = db().prepare(
    `SELECT r.*, s.title AS skill_title, s.slug AS skill_slug FROM reviews r JOIN skills s ON s.id = r.skill_id
     ${where} ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 300`,
  );
  const { results } = await (status ? stmt.bind(status) : stmt).all<Review & { skill_title: string; skill_slug: string }>();
  return results;
}

export async function pendingCount() {
  const r = await db().prepare(`SELECT COUNT(*) AS n FROM reviews WHERE status = 'pending'`).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function setReviewStatus(id: string, status: ReviewStatus) {
  const r = await db().prepare(`UPDATE reviews SET status = ?, updated_at = ? WHERE id = ? RETURNING skill_id`).bind(status, now(), id).first<{ skill_id: string }>();
  if (r) await recalcRating(r.skill_id);
}

export async function replyToReview(id: string, reply: string) {
  await db()
    .prepare(`UPDATE reviews SET reply = ?, replied_at = ?, updated_at = ? WHERE id = ?`)
    .bind(reply || null, reply ? now() : null, now(), id)
    .run();
}

export async function deleteReview(id: string) {
  const r = await db().prepare(`DELETE FROM reviews WHERE id = ? RETURNING skill_id`).bind(id).first<{ skill_id: string }>();
  if (r) await recalcRating(r.skill_id);
}

/* ───────────── Validation shared by both forms ───────────── */

export function readReviewForm(form: FormData) {
  const rating = Number(form.get("rating"));
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  const body = String(form.get("body") ?? "").trim().slice(0, 2000);
  const errors: Record<string, string> = {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.rating = "Choose a rating from 1 to 5 stars.";
  if (!name) errors.name = "Enter the name to show with your review.";
  if (body.length > 0 && body.length < 10) errors.body = "Write at least 10 characters, or leave it empty.";
  if (/https?:\/\/|www\./i.test(body)) errors.body = "Links aren't allowed in reviews.";
  return { rating, name, body, errors };
}
