import { env } from "cloudflare:workers";
import { clientIp } from "./util";

/**
 * Fixed-window rate limit stored in D1. Returns true when the action is allowed.
 * Example: allow(`review:${ip}`, 5, 3600_000) → 5 reviews per hour per IP.
 */
export async function allow(key: string, limit: number, windowMs: number) {
  const t = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start < ? THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start < ? THEN ? ELSE window_start END
     RETURNING count`,
  )
    .bind(key, t, t - windowMs, t - windowMs, t)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

/* ───────────── Cloudflare Turnstile (optional bot protection) ───────────── */

export function turnstileSiteKey() {
  return env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? env.TURNSTILE_SITE_KEY : null;
}

/** Passes automatically when Turnstile isn't configured. */
export async function verifyHuman(form: FormData, request: Request) {
  if (!turnstileSiteKey()) return true;
  const token = String(form.get("cf-turnstile-response") ?? "");
  if (!token) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: clientIp(request) }),
  });
  const data = (await res.json().catch(() => ({}))) as { success?: boolean };
  return Boolean(data.success);
}

/** Bots fill every field; people never see this one. */
export function isHoneypotFilled(form: FormData) {
  return String(form.get("website") ?? "").length > 0;
}
