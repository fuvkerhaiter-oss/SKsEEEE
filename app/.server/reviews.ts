import { maybe, must, supabase } from "./supabase";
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

function toReview(row: Record<string, unknown>): Review {
  return {
    ...(row as unknown as Review),
    rating: Number(row.rating ?? 0),
    replied_at: row.replied_at == null ? null : Number(row.replied_at),
    created_at: Number(row.created_at ?? 0),
    updated_at: Number(row.updated_at ?? 0),
  };
}

export async function recalcRating(skillId: string) {
  must(await supabase().rpc("recalc_skill_rating", { p_skill_id: skillId }));
}

export async function publishedReviews(skillId: string, limit = 50): Promise<PublicReview[]> {
  const rows = must(
    await supabase()
      .from("reviews")
      .select("id, name, rating, body, reply, replied_at, created_at, order_id")
      .eq("skill_id", skillId)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(limit),
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    rating: Number(r.rating),
    body: String(r.body),
    reply: r.reply == null ? null : String(r.reply),
    replied_at: r.replied_at == null ? null : Number(r.replied_at),
    created_at: Number(r.created_at),
    verified: r.order_id !== null,
  }));
}

/** Count of published reviews per star (index 0 = 1 star). */
export async function ratingDistribution(skillId: string) {
  const rows = must(
    await supabase().from("reviews").select("rating").eq("skill_id", skillId).eq("status", "published"),
  );
  const dist = [0, 0, 0, 0, 0];
  for (const r of rows) {
    const rating = Number(r.rating);
    if (rating >= 1 && rating <= 5) dist[rating - 1]++;
  }
  return dist;
}

export async function reviewForOrder(orderId: string) {
  const row = maybe(await supabase().from("reviews").select("*").eq("order_id", orderId).maybeSingle());
  return row ? toReview(row) : null;
}

/** Verified buyers: one review per purchase, published right away, editable. */
export async function saveBuyerReview(o: { orderId: string; skillId: string; email: string; name: string; rating: number; body: string }) {
  must(
    await supabase().rpc("upsert_buyer_review", {
      p_id: newId("rev"),
      p_skill_id: o.skillId,
      p_order_id: o.orderId,
      p_name: o.name,
      p_email: o.email,
      p_rating: o.rating,
      p_body: o.body,
      p_now: now(),
    }),
  );
}

/** Visitors (free skills): held for approval before anyone sees them. */
export async function savePublicReview(o: { skillId: string; email: string; name: string; rating: number; body: string }) {
  const t = now();
  must(
    await supabase().from("reviews").insert({
      id: newId("rev"),
      skill_id: o.skillId,
      order_id: null,
      name: o.name,
      email: o.email,
      rating: o.rating,
      body: o.body,
      status: "pending",
      created_at: t,
      updated_at: t,
    }),
  );
}

/* ───────────── Moderation ───────────── */

export async function adminReviews(status?: ReviewStatus) {
  let q = supabase()
    .from("reviews")
    .select("*, skills(title, slug)")
    .order("created_at", { ascending: false })
    .limit(300);
  if (status) q = q.eq("status", status);
  const rows = must(await q) as (Record<string, unknown> & {
    skills: { title: string; slug: string } | { title: string; slug: string }[] | null;
  })[];
  const mapped = rows.map((r) => {
    const { skills, ...rest } = r;
    const s = Array.isArray(skills) ? skills[0] : skills;
    return {
      ...toReview(rest),
      skill_title: String(s?.title ?? ""),
      skill_slug: String(s?.slug ?? ""),
    };
  });
  mapped.sort((a, b) => {
    const pa = a.status === "pending" ? 0 : 1;
    const pb = b.status === "pending" ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return b.created_at - a.created_at;
  });
  return mapped;
}

export async function pendingCount() {
  const { count, error } = await supabase()
    .from("reviews")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function setReviewStatus(id: string, status: ReviewStatus) {
  const r = maybe(
    await supabase()
      .from("reviews")
      .update({ status, updated_at: now() })
      .eq("id", id)
      .select("skill_id")
      .maybeSingle<{ skill_id: string }>(),
  );
  if (r?.skill_id) await recalcRating(String(r.skill_id));
}

export async function replyToReview(id: string, reply: string) {
  must(
    await supabase()
      .from("reviews")
      .update({ reply: reply || null, replied_at: reply ? now() : null, updated_at: now() })
      .eq("id", id),
  );
}

export async function deleteReview(id: string) {
  const r = maybe(
    await supabase().from("reviews").delete().eq("id", id).select("skill_id").maybeSingle<{ skill_id: string }>(),
  );
  if (r?.skill_id) await recalcRating(String(r.skill_id));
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
