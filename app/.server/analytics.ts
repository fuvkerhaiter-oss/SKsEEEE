import { env } from "cloudflare:workers";
import { isbot } from "isbot";
import { isAdmin } from "./auth";
import { supabase } from "./supabase";
import { clientIp, hmacSha256, now, timingSafeEqual } from "./util";

/**
 * First-party, cookieless visitor analytics.
 *
 * - No cookies or browser storage, and no IP addresses are saved.
 * - A visitor is identified by a hash of (secret + IP + browser + month), so a
 *   returning visitor is recognised within the same month only.
 * - Location (country / region / city / network) comes from Cloudflare.
 * - Your own visits while signed in to the studio, and bots, are not counted.
 *
 * Every function here swallows its own errors: analytics must never break the store.
 */

export type EventType = "download" | "free_download" | "checkout" | "purchase" | "search" | "review";

type Cf = { country?: string; region?: string; city?: string; asOrganization?: string };

/* ───────────── Visitor & request context ───────────── */

async function visitorId(request: Request) {
  const ua = request.headers.get("user-agent") ?? "";
  const month = new Date().toISOString().slice(0, 7);
  return (await hmacSha256(env.SESSION_SECRET || "analytics", `v1|${clientIp(request)}|${ua}|${month}`, "hex")).slice(0, 32);
}

export function parseUserAgent(ua: string) {
  const device = /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(ua)
    ? "tablet"
    : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)
      ? "mobile"
      : "desktop";
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /CriOS|Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Other";
  const os = /Windows NT/.test(ua)
    ? "Windows"
    : /iPhone|iPad|iPod/.test(ua)
      ? "iOS"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Android/.test(ua)
          ? "Android"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Other";
  return { device, browser, os };
}

const knownSources: [RegExp, string][] = [
  [/(^|\.)google\./, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/, "ChatGPT"],
  [/(^|\.)claude\.ai$/, "Claude"],
  [/(^|\.)perplexity\.ai$/, "Perplexity"],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, "X (Twitter)"],
  [/(^|\.)(facebook\.com|fb\.com|m\.facebook\.com|l\.facebook\.com)$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, "LinkedIn"],
  [/(^|\.)reddit\.com$/, "Reddit"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
];

function sourceFrom(referrer: string, utmSource: string, ownHost: string) {
  if (utmSource) return { source: utmSource.slice(0, 60), referrer: "" };
  let host = "";
  try {
    host = new URL(referrer).hostname.replace(/^www\./, "");
  } catch {}
  if (!host || host === ownHost) return { source: "Direct", referrer: "" };
  const known = knownSources.find(([re]) => re.test(host));
  return { source: known ? known[1] : host, referrer: host };
}

function requestContext(request: Request, extra: { referrer?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string; screen?: string; language?: string; path?: string } = {}) {
  const cf = ((request as Request & { cf?: Cf }).cf ?? {}) as Cf;
  const ua = request.headers.get("user-agent") ?? "";
  const url = new URL(request.url);
  const { source, referrer } = sourceFrom(extra.referrer ?? "", (extra.utm_source ?? "").trim(), url.hostname);
  const language = (extra.language || request.headers.get("accept-language")?.split(",")[0] || "").slice(0, 20);
  return {
    ...parseUserAgent(ua),
    source,
    referrer,
    utm_medium: (extra.utm_medium ?? "").slice(0, 60),
    utm_campaign: (extra.utm_campaign ?? "").slice(0, 80),
    country: cf.country ?? "",
    region: cf.region ?? "",
    city: cf.city ?? "",
    network: (cf.asOrganization ?? "").slice(0, 80),
    language,
    screen: /^\d{2,5}x\d{2,5}$/.test(extra.screen ?? "") ? extra.screen : "",
    path: (extra.path ?? url.pathname.replace(/\.data$/, "")).slice(0, 300) || "/",
  };
}

async function shouldTrack(request: Request) {
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua || isbot(ua)) return false;
  if (await isAdmin(request)) return false; // don't count the owner
  return true;
}

/* ───────────── Recording ───────────── */

/** Signs the pageview id so nobody can add time to someone else's page view. */
async function signPv(id: number) {
  return `${id}.${(await hmacSha256(env.SESSION_SECRET || "analytics", `pv:${id}`)).slice(0, 16)}`;
}
async function readPv(token: string) {
  const [id, sig] = String(token).split(".");
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || !sig) return null;
  return timingSafeEqual(sig, (await hmacSha256(env.SESSION_SECRET || "analytics", `pv:${n}`)).slice(0, 16)) ? n : null;
}

export async function trackPageview(
  request: Request,
  body: { path: string; title?: string; referrer?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string; screen?: string; language?: string },
) {
  try {
    if (!(await shouldTrack(request))) return null;
    const ctx = requestContext(request, { ...body, path: body.path });
    const { data, error } = await supabase().rpc("track_pageview", {
      p_visitor: await visitorId(request),
      p_now: now(),
      p_path: ctx.path,
      p_title: String(body.title ?? "").slice(0, 200),
      p_ctx: ctx,
    });
    if (error) throw new Error(error.message);
    return signPv(Number(data));
  } catch (e) {
    console.error("analytics pageview", e);
    return null;
  }
}

export async function trackEngagement(token: string, ms: number) {
  try {
    const id = await readPv(token);
    if (!id || !Number.isFinite(ms)) return;
    const { error } = await supabase().rpc("track_engagement", { p_pageview: id, p_ms: Math.round(ms), p_now: now() });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("analytics engagement", e);
  }
}

export async function trackEvent(
  request: Request,
  type: EventType,
  o: { label?: string; ref?: string; value?: number; email?: string } = {},
) {
  try {
    if (!(await shouldTrack(request))) return;
    const ctx = requestContext(request, { referrer: request.headers.get("referer") ?? "" });
    const { error } = await supabase().rpc("track_event", {
      p_visitor: await visitorId(request),
      p_now: now(),
      p_type: type,
      p_label: o.label ?? "",
      p_ref: o.ref ?? "",
      p_value: o.value ?? 0,
      p_email: o.email ?? "",
      p_ctx: ctx,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("analytics event", e);
  }
}

/* ───────────── Reading (studio) ───────────── */

export type Bucket = { name: string; n: number; avg_ms?: number };
export interface Report {
  totals: { visitors: number; sessions: number; pageviews: number; avg_ms: number; bounces: number; downloads: number; buyers: number };
  daily: { day: string; visitors: number; sessions: number; pageviews: number }[];
  pages: Bucket[];
  sources: Bucket[];
  campaigns: Bucket[];
  countries: Bucket[];
  cities: Bucket[];
  devices: Bucket[];
  browsers: Bucket[];
  systems: Bucket[];
  downloads: Bucket[];
  searches: Bucket[];
  funnel: { checkouts: number; purchases: number; revenue: number };
}

export interface VisitSession {
  id: string;
  visitor_id: string;
  started_at: number;
  last_seen: number;
  entry_path: string;
  exit_path: string;
  referrer: string;
  source: string;
  utm_campaign: string;
  country: string;
  region: string;
  city: string;
  network: string;
  device: string;
  browser: string;
  os: string;
  language: string;
  screen: string;
  pageviews: number;
  engaged_ms: number;
  downloads: number;
  order_id: string | null;
  email: string;
}

/** Thrown when the analytics SQL hasn't been run in Supabase yet. */
export class AnalyticsNotSetUp extends Error {}

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    if (/does not exist|Could not find the (function|table)|schema cache/i.test(res.error.message)) throw new AnalyticsNotSetUp(res.error.message);
    throw new Error(res.error.message);
  }
  return res.data;
}

export async function report(from: number, to: number) {
  return check(await supabase().rpc("analytics_report", { p_from: from, p_to: to, p_tz_offset_ms: 0 })) as Report;
}

export async function sessions(o: { from: number; filter?: string; limit: number; offset: number }) {
  let q = supabase().from("analytics_sessions").select("*", { count: "exact" }).gte("started_at", o.from);
  if (o.filter === "downloaded") q = q.gt("downloads", 0);
  if (o.filter === "bought") q = q.not("order_id", "is", null);
  if (o.filter === "returning") q = q.gt("pageviews", 1);
  const res = await q.order("started_at", { ascending: false }).range(o.offset, o.offset + o.limit - 1);
  return { rows: check(res) as VisitSession[], total: res.count ?? 0 };
}

export async function liveNow() {
  const res = await supabase()
    .from("analytics_sessions")
    .select("id, exit_path, city, country, device, browser, source, last_seen")
    .gt("last_seen", now() - 5 * 60_000)
    .order("last_seen", { ascending: false })
    .limit(25);
  return check(res) as Pick<VisitSession, "id" | "exit_path" | "city" | "country" | "device" | "browser" | "source" | "last_seen">[];
}

export type JourneyStep =
  | { kind: "page"; at: number; path: string; title: string; engaged_ms: number }
  | { kind: "event"; at: number; type: EventType; label: string; value: number };

export async function journey(sessionId: string) {
  const [pv, ev] = await Promise.all([
    supabase().from("analytics_pageviews").select("path, title, engaged_ms, created_at").eq("session_id", sessionId).order("created_at").limit(300),
    supabase().from("analytics_events").select("type, label, value, created_at").eq("session_id", sessionId).order("created_at").limit(300),
  ]);
  const pages = (check(pv) as { path: string; title: string; engaged_ms: number; created_at: number }[]).map(
    (p): JourneyStep => ({ kind: "page", at: p.created_at, path: p.path, title: p.title, engaged_ms: p.engaged_ms }),
  );
  const events = (check(ev) as { type: EventType; label: string; value: number; created_at: number }[]).map(
    (e): JourneyStep => ({ kind: "event", at: e.created_at, type: e.type, label: e.label, value: e.value }),
  );
  return [...pages, ...events].sort((a, b) => a.at - b.at);
}

export async function analyticsReady() {
  try {
    check(await supabase().from("analytics_sessions").select("id").limit(1));
    return true;
  } catch {
    return false;
  }
}

/** Keeps 13 months of analytics. Called by the daily cron. */
export async function purgeOldAnalytics() {
  try {
    const { error } = await supabase().rpc("analytics_purge", { p_before: now() - 395 * 86_400_000 });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("analytics purge", e);
  }
}
