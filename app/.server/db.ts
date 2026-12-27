import { maybe, must, supabase } from "./supabase";
import { gateOn } from "./subscribers";
import { newId, now, randomToken, slugify } from "./util";

/** "coming_soon": shown in the store with a wishlist, but can't be downloaded or bought yet. */
export type SkillStatus = "draft" | "coming_soon" | "published" | "archived";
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
  /** What approved subscribers pay while the entry is on. Null = price_cents. */
  subscriber_price_cents: number | null;
  /** Set by storePrice when price_cents holds a lower subscriber price, so both can be shown. */
  normal_price_cents?: number | null;
  accent: string;
  glyph: string;
  cover_key: string | null;
  cover_position: CoverPosition;
  cover_alt: string;
  preview_video_url: string;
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
  /** "revoked": the owner switched off access (e.g. the skill was leaked). */
  status: "paid" | "refunded" | "revoked";
  payment_intent: string | null;
  license_code?: string | null;
  download_bonus?: number;
}

function toSkill(row: Record<string, unknown>): Skill {
  let tags: string[] = [];
  if (Array.isArray(row.tags)) {
    tags = row.tags.map(String);
  } else {
    try {
      tags = JSON.parse(String(row.tags ?? "[]"));
    } catch {}
  }
  return {
    ...(row as unknown as Skill),
    tags,
    preview_video_url: String(row.preview_video_url ?? ""),
    featured: Boolean(row.featured),
    price_cents: Number(row.price_cents ?? 0),
    subscriber_price_cents: row.subscriber_price_cents == null ? null : Number(row.subscriber_price_cents),
    download_count: Number(row.download_count ?? 0),
    rating_avg: Number(row.rating_avg ?? 0),
    rating_count: Number(row.rating_count ?? 0),
    created_at: Number(row.created_at ?? 0),
    updated_at: Number(row.updated_at ?? 0),
    version: row.version == null ? null : String(row.version),
    size: row.size == null ? null : Number(row.size),
    file_count: row.file_count == null ? null : Number(row.file_count),
    released_at: row.released_at == null ? null : Number(row.released_at),
  };
}

function toVersion(row: Record<string, unknown>): SkillVersion {
  return {
    ...(row as unknown as SkillVersion),
    size: Number(row.size ?? 0),
    file_count: row.file_count == null ? null : Number(row.file_count),
    created_at: Number(row.created_at ?? 0),
  };
}

function toOrder(row: Record<string, unknown>): Order {
  return {
    ...(row as unknown as Order),
    amount_cents: Number(row.amount_cents ?? 0),
    download_count: Number(row.download_count ?? 0),
    created_at: Number(row.created_at ?? 0),
  };
}

async function attachVersion(row: Record<string, unknown>): Promise<Skill> {
  const versionId = row.current_version_id ? String(row.current_version_id) : null;
  if (!versionId) {
    return toSkill({ ...row, version: null, size: null, file_count: null, released_at: null });
  }
  const v = maybe(
    await supabase()
      .from("skill_versions")
      .select("version, size, file_count, created_at")
      .eq("id", versionId)
      .eq("status", "ready")
      .maybeSingle<{ version: string; size: number; file_count: number | null; created_at: number }>(),
  );
  return toSkill({
    ...row,
    version: v?.version ?? null,
    size: v?.size ?? null,
    file_count: v?.file_count ?? null,
    released_at: v?.created_at ?? null,
  });
}

/* ───────────────────────────── Storefront ───────────────────────────── */

/**
 * While the entry is on, only approved subscribers can buy, so their price is the store's
 * price everywhere: cards, skill pages, search results and Stripe. The normal price is
 * kept beside it for display.
 */
const storePrice = (s: Skill): Skill =>
  gateOn() && s.subscriber_price_cents != null && s.subscriber_price_cents < s.price_cents
    ? { ...s, price_cents: s.subscriber_price_cents, normal_price_cents: s.price_cents }
    : s;

/** The skill-list database functions return a fixed set of columns, so these are read separately. */
async function subscriberPrices() {
  const { data } = await supabase().from("skills").select("id, subscriber_price_cents").not("subscriber_price_cents", "is", null);
  return new Map((data ?? []).map((r) => [String(r.id), Number(r.subscriber_price_cents)]));
}

/** An extra on the home and catalog pages, so a failure here never takes those pages down. */
export async function listComingSoon(limit = 12) {
  const { data, error } = await supabase()
    .from("skills")
    .select("*")
    .eq("status", "coming_soon")
    .order("featured", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) console.error("coming-soon list failed", error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => storePrice(toSkill({ ...r, version: null, size: null, file_count: null, released_at: null })));
}

export async function listPublishedSkills(
  opts: { q?: string; category?: string; price?: string; limit?: number } = {},
) {
  const [res, prices] = await Promise.all([
    supabase().rpc("list_published_skills", {
      p_q: opts.q ?? null,
      p_category: opts.category ?? null,
      p_price: opts.price ?? null,
      p_limit: opts.limit ?? 200,
    }),
    gateOn() ? subscriberPrices() : new Map<string, number>(),
  ]);
  const rows = must(res) as Record<string, unknown>[];
  return rows.map((r) => storePrice(toSkill({ ...r, subscriber_price_cents: prices.get(String(r.id)) ?? null })));
}

export async function listCategories() {
  const rows = must(await supabase().rpc("list_categories")) as { category: string; count: number }[];
  return rows.map((r) => ({ category: String(r.category), count: Number(r.count) }));
}

export async function publicStats() {
  const row = must(await supabase().rpc("public_stats")) as { skills: number; free: number; downloads: number } | null;
  return row
    ? { skills: Number(row.skills ?? 0), free: Number(row.free ?? 0), downloads: Number(row.downloads ?? 0) }
    : { skills: 0, free: 0, downloads: 0 };
}

export async function getSkillBySlug(slug: string) {
  const row = maybe(await supabase().from("skills").select("*").eq("slug", slug).maybeSingle());
  return row ? storePrice(await attachVersion(row)) : null;
}

export async function getSkillById(id: string) {
  const row = maybe(await supabase().from("skills").select("*").eq("id", id).maybeSingle());
  return row ? attachVersion(row) : null;
}

export async function listReadyVersions(skillId: string) {
  const rows = must(
    await supabase()
      .from("skill_versions")
      .select("*")
      .eq("skill_id", skillId)
      .eq("status", "ready")
      .order("created_at", { ascending: false }),
  );
  return rows.map(toVersion);
}

/* ───────────────────────────── Admin: skills ───────────────────────────── */

export async function adminListSkills() {
  const [res, prices] = await Promise.all([supabase().rpc("admin_list_skills"), subscriberPrices()]);
  const rows = must(res) as Record<string, unknown>[];
  return rows.map((r) => ({ ...toSkill({ ...r, subscriber_price_cents: prices.get(String(r.id)) ?? null }), sales: Number(r.sales ?? 0), revenue: Number(r.revenue ?? 0) }));
}

export async function uniqueSlug(base: string, exceptId?: string) {
  const root = slugify(base);
  let candidate = root;
  for (let i = 2; i < 500; i++) {
    let q = supabase().from("skills").select("id").eq("slug", candidate);
    if (exceptId) q = q.neq("id", exceptId);
    const hit = maybe(await q.maybeSingle());
    if (!hit) return candidate;
    candidate = `${root}-${i}`;
  }
  return `${root}-${Date.now()}`;
}

export async function createDraftSkill() {
  const id = newId("skl");
  const t = now();
  const slug = await uniqueSlug(`untitled-skill-${id.slice(-5)}`);
  must(
    await supabase()
      .from("skills")
      .insert({ id, slug, title: "Untitled skill", created_at: t, updated_at: t }),
  );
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
  subscriber_price_cents: number | null;
  accent: string;
  glyph: string;
  status: SkillStatus;
  featured: boolean;
  cover_position: CoverPosition;
  cover_alt: string;
  preview_video_url: string;
}

export async function updateSkill(id: string, input: SkillInput) {
  must(
    await supabase()
      .from("skills")
      .update({
        title: input.title,
        slug: input.slug,
        tagline: input.tagline,
        description: input.description,
        category: input.category,
        tags: input.tags,
        price_cents: input.price_cents,
        subscriber_price_cents: input.subscriber_price_cents,
        accent: input.accent,
        glyph: input.glyph,
        status: input.status,
        featured: input.featured,
        cover_position: input.cover_position,
        cover_alt: input.cover_alt,
        preview_video_url: input.preview_video_url,
        updated_at: now(),
      })
      .eq("id", id),
  );
}

export async function setCover(id: string, key: string | null) {
  must(await supabase().from("skills").update({ cover_key: key, updated_at: now() }).eq("id", id));
}

export async function countOrdersForSkill(id: string) {
  const { count, error } = await supabase()
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("skill_id", id);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Deletes the skill row + versions. Returns the R2 keys the caller must remove. */
export async function deleteSkill(id: string) {
  const skill = await getSkillById(id);
  const versions = must(await supabase().from("skill_versions").select("file_key").eq("skill_id", id));
  must(await supabase().from("downloads").delete().eq("skill_id", id));
  must(await supabase().from("skills").delete().eq("id", id));
  return [...versions.map((r) => String(r.file_key)), ...(skill?.cover_key ? [skill.cover_key] : [])];
}

/* ───────────────────────────── Admin: versions ───────────────────────────── */

export async function listVersions(skillId: string) {
  const rows = must(
    await supabase()
      .from("skill_versions")
      .select("*")
      .eq("skill_id", skillId)
      .order("created_at", { ascending: false }),
  );
  return rows.map(toVersion);
}

export async function getVersion(id: string) {
  const row = maybe(await supabase().from("skill_versions").select("*").eq("id", id).maybeSingle());
  return row ? toVersion(row) : null;
}

export async function createVersion(v: Omit<SkillVersion, "status" | "created_at" | "manifest">) {
  must(
    await supabase().from("skill_versions").insert({
      id: v.id,
      skill_id: v.skill_id,
      version: v.version,
      changelog: v.changelog,
      file_key: v.file_key,
      file_name: v.file_name,
      size: v.size,
      file_count: v.file_count,
      upload_id: v.upload_id,
      status: "uploading",
      created_at: now(),
    }),
  );
}

export async function finalizeVersion(v: SkillVersion, size: number, fileCount: number | null, manifest: string | null) {
  must(
    await supabase().rpc("finalize_skill_version", {
      p_version_id: v.id,
      p_skill_id: v.skill_id,
      p_size: size,
      p_file_count: fileCount,
      p_manifest: manifest,
      p_now: now(),
    }),
  );
}

export async function setCurrentVersion(skillId: string, versionId: string) {
  must(
    await supabase().rpc("set_current_skill_version", {
      p_skill_id: skillId,
      p_version_id: versionId,
      p_now: now(),
    }),
  );
}

export async function deleteVersionRow(id: string) {
  must(await supabase().from("skill_versions").delete().eq("id", id));
}

/** Uploads abandoned for more than a day (closed tab, crash). */
export async function staleUploads(olderThanMs = 24 * 3600 * 1000) {
  const rows = must(
    await supabase()
      .from("skill_versions")
      .select("*")
      .eq("status", "uploading")
      .lt("created_at", now() - olderThanMs),
  );
  return rows.map(toVersion);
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
  const res = must(
    await supabase().rpc("insert_order_idempotent", {
      p_id: newId("ord"),
      p_skill_id: o.skill_id,
      p_email: o.email,
      p_amount_cents: o.amount_cents,
      p_currency: o.currency,
      p_stripe_session_id: o.stripe_session_id,
      p_payment_intent: o.payment_intent,
      p_access_token: randomToken(),
      p_now: now(),
    }),
  ) as { order: Record<string, unknown>; created: boolean };
  return { order: toOrder(res.order), created: Boolean(res.created) };
}

export async function getOrderBySession(sessionId: string) {
  const row = maybe(await supabase().from("orders").select("*").eq("stripe_session_id", sessionId).maybeSingle());
  return row ? toOrder(row) : null;
}

export async function getOrderByToken(token: string) {
  const row = maybe(await supabase().from("orders").select("*").eq("access_token", token).maybeSingle());
  return row ? toOrder(row) : null;
}

export async function ordersByEmail(email: string) {
  const rows = must(
    await supabase()
      .from("orders")
      .select("access_token, skills(title)")
      .eq("email", email.toLowerCase())
      .eq("status", "paid")
      .order("created_at", { ascending: false })
      .limit(50),
  ) as { access_token: string; skills: { title: string } | { title: string }[] | null }[];
  return rows.map((r) => ({
    access_token: r.access_token,
    title: Array.isArray(r.skills) ? (r.skills[0]?.title ?? "") : (r.skills?.title ?? ""),
  }));
}

export async function listOrders(q?: string, limit = 200) {
  const rows = must(
    await supabase().rpc("admin_list_orders", {
      p_q: q ?? null,
      p_limit: limit,
    }),
  ) as (Record<string, unknown> & { skill_title: string; skill_slug: string })[];
  return rows.map((r) => ({ ...toOrder(r), skill_title: String(r.skill_title), skill_slug: String(r.skill_slug) }));
}

/* ───────────────────────────── Downloads & stats ───────────────────────────── */

export async function recordDownload(skillId: string, orderId: string | null, country: string | null) {
  must(
    await supabase().rpc("record_download", {
      p_skill_id: skillId,
      p_order_id: orderId,
      p_country: country,
      p_now: now(),
    }),
  );
}

const DAY = 86_400_000;

export async function dashboardStats() {
  const t = now();
  const data = must(
    await supabase().rpc("dashboard_stats", {
      p_now: t,
      p_since: t - 30 * DAY,
      p_day_ms: DAY,
    }),
  ) as {
    totals: Record<string, number>;
    last30: Record<string, number>;
    downloads30: number;
    revenueSeries: { day: number; v: number }[];
    downloadSeries: { day: number; v: number }[];
    top: { id: string; title: string; slug: string; price_cents: number; download_count: number; sales: number; revenue: number }[];
    recent: { id: string; email: string; amount_cents: number; currency: string; created_at: number; skill_title: string }[];
    skills: Record<string, number>;
    storage: Record<string, number>;
  };

  const series = (rows: { day: number; v: number }[]) => {
    const map = new Map(rows.map((r) => [Number(r.day), Number(r.v)]));
    const today = Math.floor(t / DAY);
    return Array.from({ length: 30 }, (_, i) => Number(map.get(today - 29 + i) ?? 0));
  };

  return {
    totals: { orders: Number(data.totals?.orders ?? 0), revenue: Number(data.totals?.revenue ?? 0) },
    last30: { orders: Number(data.last30?.orders ?? 0), revenue: Number(data.last30?.revenue ?? 0) },
    downloads30: Number(data.downloads30 ?? 0),
    revenueSeries: series(data.revenueSeries ?? []),
    downloadSeries: series(data.downloadSeries ?? []),
    top: (data.top ?? []).map((s) => ({
      ...s,
      price_cents: Number(s.price_cents ?? 0),
      download_count: Number(s.download_count ?? 0),
      sales: Number(s.sales ?? 0),
      revenue: Number(s.revenue ?? 0),
    })),
    recent: (data.recent ?? []).map((o) => ({
      ...o,
      amount_cents: Number(o.amount_cents ?? 0),
      created_at: Number(o.created_at ?? 0),
    })),
    skills: { total: Number(data.skills?.total ?? 0), published: Number(data.skills?.published ?? 0) },
    storage: { bytes: Number(data.storage?.bytes ?? 0), files: Number(data.storage?.files ?? 0) },
  };
}

/* ───────────────────────────── Login throttling ───────────────────────────── */

const WINDOW = 15 * 60 * 1000;
const MAX_FAILURES = 8;

export async function loginBlocked(ip: string) {
  const r = maybe(
    await supabase()
      .from("login_attempts")
      .select("failures, window_start")
      .eq("ip", ip)
      .maybeSingle<{ failures: number; window_start: number }>(),
  );
  return Boolean(r && Number(r.window_start) > now() - WINDOW && Number(r.failures) >= MAX_FAILURES);
}

export async function registerLoginFailure(ip: string) {
  must(
    await supabase().rpc("register_login_failure", {
      p_ip: ip,
      p_window_ms: WINDOW,
      p_now: now(),
    }),
  );
}

export async function clearLoginFailures(ip: string) {
  must(await supabase().from("login_attempts").delete().eq("ip", ip));
}

/* ───────────────────────────── Refunds & download limits ───────────────────────────── */

/** Marks the order paid with this PaymentIntent as refunded. Returns the order, if any. */
export async function refundOrderByPaymentIntent(paymentIntent: string) {
  const row = maybe(
    await supabase()
      .from("orders")
      .update({ status: "refunded" })
      .eq("payment_intent", paymentIntent)
      .select("*")
      .maybeSingle(),
  );
  return row ? toOrder(row) : null;
}

export async function downloadsLastDay(orderId: string) {
  const { count, error } = await supabase()
    .from("downloads")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId)
    .gt("created_at", now() - DAY);
  if (error) throw new Error(error.message);
  return count ?? 0;
}
