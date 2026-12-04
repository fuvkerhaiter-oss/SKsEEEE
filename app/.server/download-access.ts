import { env } from "cloudflare:workers";
import { licenseCodeFromBytes } from "~/lib/license-mark";
import type { Order } from "./db";
import { emailEnabled } from "./email";
import { maybe, must, supabase } from "./supabase";
import { hmacSha256, now, timingSafeEqual } from "./util";

/**
 * Who may download a paid skill, and how often.
 *  - The download link alone is not enough: the browser must first enter a code
 *    sent to the buyer's email. That unlocks this browser for 30 days.
 *  - Each version can be downloaded MAX_DOWNLOADS_PER_VERSION times (plus any
 *    extra the owner grants), on top of the existing daily limit.
 *  - Every download is logged with IP + country; many different IPs on one order
 *    is the usual sign of a shared link, so the owner is told.
 */

const CODE_TTL = 15 * 60 * 1000;
const CODE_TRIES = 5;
const DEVICE_DAYS = 30;

function secret() {
  const s = env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET is missing or shorter than 32 characters.");
  return s;
}

export const perVersionLimit = () => Math.max(1, Number(env.MAX_DOWNLOADS_PER_VERSION || 5));
export const shareAlertIps = () => Math.max(2, Number(env.SHARE_ALERT_IPS || 4));
export const orderRef = (order: Pick<Order, "id">) => order.id.slice(-8).toUpperCase();

/** The email step only applies when emails can actually be sent to this buyer. */
export const needsEmailCode = (order: Order) => emailEnabled() && Boolean(order.email);

/* ───────────── Licence ID ───────────── */

/** Stable per order. Derived from the order id, then stored so it can be looked up. */
export async function licenseCode(order: Order) {
  if (order.license_code) return order.license_code;
  const sig = await hmacSha256(secret(), `license:${order.id}`, "hex");
  const code = licenseCodeFromBytes(Uint8Array.from(sig.match(/../g)!.map((h) => parseInt(h, 16))));
  must(await supabase().from("orders").update({ license_code: code }).eq("id", order.id).is("license_code", null));
  order.license_code = code;
  return code;
}

export async function ordersByLicenseCodes(codes: string[]) {
  if (!codes.length) return [];
  const rows = must(
    await supabase()
      .from("orders")
      .select("id, email, license_code, status, created_at, access_token, skills(title)")
      .in("license_code", codes.slice(0, 50)),
  ) as { id: string; email: string; license_code: string; status: string; created_at: number; access_token: string; skills: { title: string } | { title: string }[] | null }[];
  return rows.map((r) => ({
    id: r.id,
    ref: orderRef(r),
    email: r.email,
    code: r.license_code,
    status: r.status,
    created_at: Number(r.created_at),
    access_token: r.access_token,
    title: Array.isArray(r.skills) ? (r.skills[0]?.title ?? "") : (r.skills?.title ?? ""),
  }));
}

/* ───────────── Browser unlock (cookie) ───────────── */

const cookieName = (order: Pick<Order, "id">) => `sv_dl_${order.id.replace(/[^A-Za-z0-9_]/g, "")}`;

export async function deviceCookie(order: Order) {
  const exp = now() + DEVICE_DAYS * 86_400_000;
  const sig = await hmacSha256(secret(), `device:${order.id}:${exp}`);
  return `${cookieName(order)}=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DEVICE_DAYS * 86_400}`;
}

export async function browserUnlocked(request: Request, order: Order) {
  if (!needsEmailCode(order)) return true;
  const m = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${cookieName(order)}=(\\d+)\\.([^;]+)`));
  if (!m || Number(m[1]) < now()) return false;
  return timingSafeEqual(m[2], await hmacSha256(secret(), `device:${order.id}:${m[1]}`));
}

/* ───────────── Email code ───────────── */

const codeHash = (order: Order, code: string) => hmacSha256(secret(), `dlcode:${order.id}:${code}`);

export async function createEmailCode(order: Order) {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const code = String(n).padStart(6, "0");
  must(
    await supabase()
      .from("download_codes")
      .upsert({ order_id: order.id, code_hash: await codeHash(order, code), expires_at: now() + CODE_TTL, attempts: 0 }),
  );
  return code;
}

export async function checkEmailCode(order: Order, input: string): Promise<"ok" | "wrong" | "expired" | "locked"> {
  const row = maybe(
    await supabase().from("download_codes").select("*").eq("order_id", order.id).maybeSingle<{ code_hash: string; expires_at: number; attempts: number }>(),
  );
  if (!row || Number(row.expires_at) < now()) return "expired";
  if (row.attempts >= CODE_TRIES) return "locked";
  must(await supabase().from("download_codes").update({ attempts: row.attempts + 1 }).eq("order_id", order.id));
  if (!timingSafeEqual(row.code_hash, await codeHash(order, input.replace(/\D/g, "")))) return row.attempts + 1 >= CODE_TRIES ? "locked" : "wrong";
  must(await supabase().from("download_codes").delete().eq("order_id", order.id));
  return "ok";
}

export function maskEmail(email: string) {
  const [user, domain] = email.split("@");
  if (!domain) return email;
  return `${user.slice(0, Math.min(2, user.length - 1))}${"•".repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

/* ───────────── Download log & limits ───────────── */

export async function versionDownloads(orderId: string, versionId: string) {
  const { count, error } = await supabase()
    .from("download_log")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId)
    .eq("version_id", versionId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export const allowedPerVersion = (order: Order) => perVersionLimit() + Math.max(0, Number(order.download_bonus ?? 0));

/** Logs a started download. Returns how many different IPs this order has now used. */
export async function logDownload(order: Order, versionId: string, ip: string, country: string | null) {
  must(await supabase().from("download_log").insert({ order_id: order.id, version_id: versionId, ip, country, created_at: now() }));
  const rows = must(await supabase().from("download_log").select("ip").eq("order_id", order.id).limit(1000)) as { ip: string | null }[];
  const ips = new Set(rows.map((r) => r.ip).filter(Boolean));
  return { distinctIps: ips.size, newIp: rows.filter((r) => r.ip === ip).length === 1 };
}

export interface OrderActivity {
  downloads: number;
  ips: number;
  countries: string[];
  current: number; // downloads of the current version
}

export async function activityForOrders(orders: { id: string; current_version_id?: string | null }[]) {
  const out = new Map<string, OrderActivity>();
  if (!orders.length) return out;
  const rows = must(
    await supabase().from("download_log").select("order_id, version_id, ip, country").in("order_id", orders.map((o) => o.id)).limit(10_000),
  ) as { order_id: string; version_id: string; ip: string | null; country: string | null }[];
  const current = new Map(orders.map((o) => [o.id, o.current_version_id ?? null]));
  const acc = new Map<string, { n: number; ips: Set<string>; countries: Set<string>; cur: number }>();
  for (const r of rows) {
    const a = acc.get(r.order_id) ?? { n: 0, ips: new Set(), countries: new Set(), cur: 0 };
    a.n++;
    if (r.ip) a.ips.add(r.ip);
    if (r.country) a.countries.add(r.country);
    if (r.version_id === current.get(r.order_id)) a.cur++;
    acc.set(r.order_id, a);
  }
  for (const [id, a] of acc) out.set(id, { downloads: a.n, ips: a.ips.size, countries: [...a.countries].sort(), current: a.cur });
  return out;
}

export async function grantExtraDownloads(orderId: string, n: number) {
  const row = maybe(await supabase().from("orders").select("download_bonus").eq("id", orderId).maybeSingle<{ download_bonus: number }>());
  if (!row) return;
  must(await supabase().from("orders").update({ download_bonus: Number(row.download_bonus ?? 0) + n }).eq("id", orderId));
}

export async function setOrderBlocked(orderId: string, blocked: boolean) {
  must(await supabase().from("orders").update({ status: blocked ? "revoked" : "paid" }).eq("id", orderId).in("status", blocked ? ["paid"] : ["revoked"]));
}
