import { env } from "cloudflare:workers";
import { parseYouTubeChannel } from "~/lib/youtube";
import { emailEnabled, sendAccessDeclined, sendAccessOpen } from "./email";
import { maybe, must, supabase } from "./supabase";
import { hmacSha256, newId, now, randomToken, timingSafeEqual } from "./util";

/**
 * Subscriber access. Anyone can buy at the normal price; approved subscribers pay the
 * subscriber price and can download the free skills.
 *  1. A visitor subscribes on YouTube and sends a screenshot from /subscribe.
 *  2. The owner approves or declines it in the studio (/admin/subscribers).
 *  3. The browser that sent the request holds a signed cookie, so it opens the moment the
 *     request is approved. Other browsers open with a one-use link sent by email.
 * The gate is on while YOUTUBE_CHANNEL is set. Purchases made earlier are never locked.
 */

export type RequestStatus = "pending" | "approved" | "rejected";

export interface SubscriberRequest {
  id: string;
  email: string;
  channel_name: string;
  status: RequestStatus;
  note: string;
  screenshot_key: string | null;
  screenshot_hash: string | null;
  open_token: string | null;
  country: string | null;
  created_at: number;
  updated_at: number;
  decided_at: number | null;
}

const table = () => supabase().from("subscriber_requests");
const toRequest = (r: Record<string, unknown>): SubscriberRequest => ({
  ...(r as unknown as SubscriberRequest),
  created_at: Number(r.created_at),
  updated_at: Number(r.updated_at),
  decided_at: r.decided_at == null ? null : Number(r.decided_at),
});

/* ───────────── Channel & gate ───────────── */

export function channel() {
  const ref = parseYouTubeChannel(env.YOUTUBE_CHANNEL);
  if (!ref) return null;
  const path = ref.kind === "id" ? `/channel/${ref.channelId}` : ref.path;
  const url = `https://www.youtube.com${path}`;
  return { url, subscribeUrl: `${url}?sub_confirmation=1`, name: path.startsWith("/@") ? path.slice(1) : "our channel" };
}

export const gateOn = () => channel() !== null;

/* ───────────── The visitor's cookie ───────────── */

const COOKIE = "tk_access";
/** Set by the "Go to the store" button (see components/Access.tsx). */
const BROWSE_COOKIE = "tk_browse";
/** Holds the approval (its time) this browser has already been told about. */
const WELCOME_COOKIE = "tk_welcome";
const COOKIE_DAYS = 400; // the longest browsers allow

function secret() {
  const s = env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET is missing or shorter than 32 characters.");
  return s;
}

export async function accessCookie(id: string) {
  const sig = await hmacSha256(secret(), `subscriber:${id}`);
  return `${COOKIE}=${id}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86_400}`;
}

export const isBrowsing = (request: Request) => new RegExp(`(?:^|;\\s*)${BROWSE_COOKIE}=1`).test(request.headers.get("cookie") ?? "");

/** The approval to announce, or null when there is none or this browser has seen it. */
export function newApproval(request: Request, r: SubscriberRequest | null) {
  if (r?.status !== "approved" || !r.decided_at) return null;
  const seen = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${WELCOME_COOKIE}=(\\d+)`))?.[1];
  return seen === String(r.decided_at) ? null : r.decided_at;
}

/** The request this browser sent, or null. */
export async function currentRequest(request: Request) {
  const m = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z0-9_]+)\\.([^;]+)`));
  if (!m || !timingSafeEqual(m[2], await hmacSha256(secret(), `subscriber:${m[1]}`))) return null;
  const row = maybe(await table().select("*").eq("id", m[1]).maybeSingle());
  return row ? toRequest(row) : null;
}

/** Does this browser get the subscriber price and the free skills? `email` is the approved address, when there is one. */
export async function accessFor(request: Request): Promise<{ open: boolean; email?: string }> {
  if (!gateOn()) return { open: true };
  const r = await currentRequest(request);
  return r?.status === "approved" ? { open: true, email: r.email } : { open: false };
}

/* ───────────── Screenshots ───────────── */

export const MAX_SCREENSHOT = 8 * 1024 * 1024;
const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;

/** Reads the real file type from its first bytes; the name and declared type can't be trusted. */
function imageKind(b: Uint8Array): keyof typeof TYPES | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

export async function readScreenshot(file: unknown): Promise<{ bytes: Uint8Array; kind: keyof typeof TYPES } | { error: string }> {
  if (!(file instanceof File) || !file.size) return { error: "Add a screenshot that shows you're subscribed." };
  if (file.size > MAX_SCREENSHOT) return { error: "That picture is over 8 MB. Send a smaller one." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = imageKind(bytes);
  return kind ? { bytes, kind } : { error: "Use a PNG, JPG or WebP picture." };
}

export async function getScreenshot(id: string) {
  const row = maybe(await table().select("screenshot_key").eq("id", id).maybeSingle<{ screenshot_key: string | null }>());
  if (!row?.screenshot_key) return null;
  const obj = await env.BUCKET.get(row.screenshot_key);
  const ext = row.screenshot_key.split(".").pop() as keyof typeof TYPES;
  return obj ? { body: obj.body, type: TYPES[ext] ?? "application/octet-stream" } : null;
}

/* ───────────── Sending a request ───────────── */

/** Creates a request, or replaces this browser's own request while it isn't approved. */
export async function saveRequest(
  existing: SubscriberRequest | null,
  o: { email: string; channelName: string; shot: { bytes: Uint8Array; kind: keyof typeof TYPES }; country: string | null },
) {
  const id = existing?.id ?? newId("sub");
  const key = `subscribers/${id}/${newId("shot")}.${o.shot.kind}`;
  const digest = await crypto.subtle.digest("SHA-256", o.shot.bytes as BufferSource);
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.BUCKET.put(key, o.shot.bytes, { httpMetadata: { contentType: TYPES[o.shot.kind] } });
  const t = now();
  const fields = { email: o.email, channel_name: o.channelName, status: "pending", note: "", screenshot_key: key, screenshot_hash: hash, country: o.country, updated_at: t, decided_at: null };
  try {
    if (existing) must(await table().update(fields).eq("id", id).neq("status", "approved").select("id"));
    else must(await table().insert({ id, ...fields, created_at: t }).select("id"));
  } catch (err) {
    await env.BUCKET.delete(key);
    throw err;
  }
  if (existing?.screenshot_key) await env.BUCKET.delete(existing.screenshot_key);
  return id;
}

/** Emails a fresh one-use link to an approved address. Returns false when there is nothing to open. */
export async function sendOpenLink(email: string, origin: string) {
  const row = maybe(
    await table().select("id").eq("email", email).eq("status", "approved").order("decided_at", { ascending: false }).limit(1).maybeSingle<{ id: string }>(),
  );
  if (!row) return false;
  const token = randomToken();
  must(await table().update({ open_token: token }).eq("id", row.id).select("id"));
  return sendAccessOpen(email, `${origin}/subscribe/open/${token}`);
}

export async function isApprovedEmail(email: string) {
  return (must(await table().select("id").eq("email", email).eq("status", "approved").limit(1)) as unknown[]).length > 0;
}

/** Uses up a link. Only one browser can win, even if two open it together. */
export async function claimOpenToken(token: string) {
  const rows = must(await table().update({ open_token: null }).eq("open_token", token).eq("status", "approved").select("id")) as { id: string }[];
  return rows[0]?.id ?? null;
}

export async function openTokenValid(token: string) {
  return (must(await table().select("id").eq("open_token", token).eq("status", "approved").limit(1)) as unknown[]).length > 0;
}

/* ───────────── Studio ───────────── */

export async function listRequests(status?: RequestStatus) {
  let q = table().select("*").order("updated_at", { ascending: status !== "pending" ? false : true }).limit(200);
  if (status) q = q.eq("status", status);
  const list = (must(await q) as Record<string, unknown>[]).map(toRequest);
  // The same picture sent by more than one person is the usual sign of a borrowed screenshot.
  const hashes = [...new Set(list.map((r) => r.screenshot_hash).filter((h): h is string => Boolean(h)))];
  const same = hashes.length
    ? (must(await table().select("id, screenshot_hash").in("screenshot_hash", hashes)) as { id: string; screenshot_hash: string }[])
    : [];
  return list.map(({ open_token: _secret, ...r }) => ({
    ...r,
    copies: r.screenshot_hash ? same.filter((s) => s.screenshot_hash === r.screenshot_hash && s.id !== r.id).length : 0,
  }));
}

/** Never throws, so the studio still opens before the migration has been run. */
export async function waitingCount() {
  const { count, error } = await table().select("id", { count: "exact", head: true }).eq("status", "pending");
  return error ? 0 : (count ?? 0);
}

export async function subscribersReady() {
  const { error } = await table().select("id").limit(1);
  return !error;
}

/** Approves or declines, and tells the person. `emailed` is false when no email went out. */
export async function decide(id: string, status: "approved" | "rejected", note: string, origin: string) {
  const token = status === "approved" ? randomToken() : null;
  const t = now();
  const rows = must(
    await table().update({ status, note, open_token: token, decided_at: t, updated_at: t }).eq("id", id).neq("status", status).select("email"),
  ) as { email: string }[];
  if (!rows.length) return { emailed: false };
  if (!emailEnabled()) return { emailed: false };
  const emailed = token
    ? await sendAccessOpen(rows[0].email, `${origin}/subscribe/open/${token}`)
    : await sendAccessDeclined(rows[0].email, note, `${origin}/subscribe`);
  return { emailed };
}

export async function deleteRequest(id: string) {
  const row = maybe(await table().select("screenshot_key").eq("id", id).maybeSingle<{ screenshot_key: string | null }>());
  if (row?.screenshot_key) await env.BUCKET.delete(row.screenshot_key);
  must(await table().delete().eq("id", id).select("id"));
}

/** Daily: screenshots are personal data, so they go 30 days after the decision. */
export async function purgeOldScreenshots() {
  const rows = must(
    await table().select("id, screenshot_key").neq("status", "pending").not("screenshot_key", "is", null).lt("decided_at", now() - 30 * 86_400_000).limit(500),
  ) as { id: string; screenshot_key: string }[];
  if (!rows.length) return;
  await env.BUCKET.delete(rows.map((r) => r.screenshot_key));
  must(await table().update({ screenshot_key: null }).in("id", rows.map((r) => r.id)).select("id"));
}
