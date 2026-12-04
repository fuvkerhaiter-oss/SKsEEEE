import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import { hmacSha256, timingSafeEqual } from "./util";

const COOKIE = "sv_admin";
const MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function secret() {
  const s = env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET is missing or shorter than 32 characters.");
  return s;
}

export function adminConfigured() {
  return Boolean(env.ADMIN_PASSWORD && env.SESSION_SECRET && env.SESSION_SECRET.length >= 32);
}

export async function verifyPassword(input: string) {
  if (!env.ADMIN_PASSWORD) return false;
  // Compare HMACs so the comparison is constant-time regardless of length.
  const [a, b] = await Promise.all([
    hmacSha256(secret(), `pw:${input}`),
    hmacSha256(secret(), `pw:${env.ADMIN_PASSWORD}`),
  ]);
  return timingSafeEqual(a, b);
}

export async function createSessionCookie() {
  const exp = Date.now() + MAX_AGE * 1000;
  const sig = await hmacSha256(secret(), `admin:${exp}`);
  return `${COOKIE}=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function isAdmin(request: Request) {
  if (!adminConfigured()) return false;
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return false;
  const [expStr, sig] = match[1].split(".");
  const exp = Number(expStr);
  if (!exp || !sig || exp < Date.now()) return false;
  return timingSafeEqual(sig, await hmacSha256(secret(), `admin:${exp}`));
}

export async function requireAdmin(request: Request) {
  if (!(await isAdmin(request))) {
    const url = new URL(request.url);
    throw redirect(`/admin/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
}
