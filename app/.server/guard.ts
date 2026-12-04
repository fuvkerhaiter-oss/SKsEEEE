import { env } from "cloudflare:workers";
import { must, supabase } from "./supabase";
import { clientIp, now } from "./util";

/**
 * Fixed-window rate limit stored in Supabase. Returns true when the action is allowed.
 * Example: allow(`review:${ip}`, 5, 3600_000) → 5 reviews per hour per IP.
 */
export async function allow(key: string, limit: number, windowMs: number) {
  const count = must(
    await supabase().rpc("allow_rate_limit", {
      p_key: key,
      p_window_ms: windowMs,
      p_now: now(),
    }),
  );
  return Number(count ?? 1) <= limit;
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
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY ?? "", response: token, remoteip: clientIp(request) }),
  });
  const data = (await res.json().catch(() => ({}))) as { success?: boolean };
  return Boolean(data.success);
}

/** Bots fill every field; people never see this one. */
export function isHoneypotFilled(form: FormData) {
  return String(form.get("website") ?? "").length > 0;
}
