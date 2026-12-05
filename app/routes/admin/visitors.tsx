import { useEffect, useState } from "react";
import { Link, useFetcher, useSearchParams } from "react-router";
import { ChevronDown, Download, Monitor, Search, ShoppingBag, Smartphone, Star, Tablet } from "lucide-react";
import type { Route } from "./+types/visitors";
import { requireAdmin } from "~/.server/auth";
import * as analytics from "~/.server/analytics";
import { PageHeader } from "~/components/admin";
import { cn, formatMoney, formatNumber } from "~/lib/format";

const ranges = [
  ["today", "Today"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["90d", "90 days"],
] as const;
type RangeKey = (typeof ranges)[number][0];

const filters = [
  ["all", "All visits"],
  ["downloaded", "Downloaded"],
  ["bought", "Bought"],
  ["returning", "Viewed 2+ pages"],
] as const;

const PAGE = 40;
const DAY = 86_400_000;

function rangeStart(key: RangeKey) {
  const startOfToday = Math.floor(Date.now() / DAY) * DAY;
  return key === "today" ? startOfToday : startOfToday - (Number(key.replace("d", "")) - 1) * DAY;
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const url = new URL(request.url);
  const range = (ranges.some(([k]) => k === url.searchParams.get("range")) ? url.searchParams.get("range") : "7d") as RangeKey;
  const filter = filters.some(([k]) => k === url.searchParams.get("filter")) ? url.searchParams.get("filter")! : "all";
  const page = Math.max(0, Number(url.searchParams.get("page")) || 0);
  const from = rangeStart(range);
  try {
    const [report, list, live] = await Promise.all([
      analytics.report(from, Date.now() + 60_000),
      analytics.sessions({ from, filter, limit: PAGE, offset: page * PAGE }),
      analytics.liveNow(),
    ]);
    return { ready: true as const, range, filter, page, report, list, live, days: range === "today" ? 1 : Number(range.replace("d", "")) };
  } catch (e) {
    if (e instanceof analytics.AnalyticsNotSetUp) return { ready: false as const };
    throw e;
  }
}

export default function Visitors({ loaderData }: Route.ComponentProps) {
  const [params] = useSearchParams();
  if (!loaderData.ready) return <SetupNeeded />;
  const { range, filter, page, report, list, live, days } = loaderData;
  const t = report.totals;
  const href = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) v === null ? p.delete(k) : p.set(k, v);
    return `?${p}`;
  };
  const conversion = t.visitors ? (report.funnel.purchases / t.visitors) * 100 : 0;

  return (
    <>
      <PageHeader title="Visitors" subtitle="Who visits your store, from where, on what device, how long they stay and what they do.">
        <nav aria-label="Time range" className="flex flex-wrap gap-1 rounded-xl border border-rule-strong bg-paper p-1">
          {ranges.map(([k, label]) => (
            <Link
              key={k}
              to={href({ range: k, page: null })}
              preventScrollReset
              aria-current={range === k ? "page" : undefined}
              className={cn(
                "inline-flex min-h-10 items-center rounded-lg px-3.5 text-[0.92rem] font-semibold",
                range === k ? "bg-ink text-white" : "text-graphite hover:text-ink",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </PageHeader>

      <LivePanel live={live} />

      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Visitors" value={formatNumber(t.visitors)} note={`${formatNumber(t.sessions)} visits`} />
        <Stat label="Page views" value={formatNumber(t.pageviews)} note={t.sessions ? `${(t.pageviews / t.sessions).toFixed(1)} per visit` : "No visits yet"} />
        <Stat label="Average time on site" value={duration(t.avg_ms)} note={t.sessions ? `${Math.round((t.bounces / t.sessions) * 100)}% left after one page` : "Counted while the tab is visible"} />
        <Stat
          label="Sales from visits"
          value={formatNumber(report.funnel.purchases)}
          note={`${formatNumber(report.funnel.checkouts)} checkouts started, ${conversion.toFixed(1)}% of visitors bought`}
        />
        <Stat label="Downloads" value={formatNumber(t.downloads)} note="Free and paid" />
        <Stat label="Revenue from tracked visits" value={formatMoney(report.funnel.revenue)} note="Purchases linked to a visit" />
      </div>

      <section className="panel mt-6 p-5 md:p-6" aria-labelledby="per-day">
        <h2 id="per-day" className="text-xl font-bold">Visitors per day</h2>
        <DailyBars daily={report.daily} days={days} />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <Breakdown title="Pages" rows={report.pages} unit="views" extra={(r) => (r.avg_ms ? `${duration(r.avg_ms)} avg` : "")} />
        <Breakdown title="Where they came from" rows={report.sources} unit="visits" empty="No visits yet." />
        <Breakdown title="Countries" rows={report.countries.map((r) => ({ ...r, name: countryName(r.name) }))} unit="visits" />
        <Breakdown title="Cities" rows={report.cities.map((r) => ({ ...r, name: cityLabel(r.name) }))} unit="visits" />
        <Breakdown title="Devices" rows={report.devices.map((r) => ({ ...r, name: deviceLabel(r.name) }))} unit="visits" />
        <Breakdown title="Browsers" rows={report.browsers} unit="visits" />
        <Breakdown title="Operating systems" rows={report.systems} unit="visits" />
        <Breakdown title="Downloads by skill" rows={report.downloads} unit="downloads" empty="No downloads in this period." />
        <Breakdown title="What people searched" rows={report.searches} unit="searches" empty="No searches in this period." />
        {report.campaigns.length > 0 && <Breakdown title="Campaigns (utm_campaign)" rows={report.campaigns} unit="visits" />}
      </div>

      <section className="mt-10" aria-labelledby="visits">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="visits" className="text-2xl font-bold">Every visit</h2>
            <p className="text-graphite">{formatNumber(list.total)} visits. Open one to see each page, how long they stayed on it, and what they did.</p>
          </div>
          <nav aria-label="Filter visits" className="flex flex-wrap gap-2">
            {filters.map(([k, label]) => (
              <Link
                key={k}
                to={href({ filter: k === "all" ? null : k, page: null })}
                preventScrollReset
                aria-current={filter === k ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border px-3.5 text-[0.9rem] font-semibold",
                  filter === k ? "border-ink bg-ink text-white" : "border-rule-strong bg-paper hover:border-ink",
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="panel mt-4 overflow-hidden">
          <div className="hidden grid-cols-[9rem_1.4fr_1.1fr_1fr_5rem_6rem_1.2fr] gap-3 border-b border-rule px-5 py-3 text-sm font-medium text-graphite lg:grid">
            <span>When</span>
            <span>Where</span>
            <span>Device</span>
            <span>Came from</span>
            <span className="text-right">Pages</span>
            <span className="text-right">Time</span>
            <span>Did</span>
          </div>
          <ul>
            {list.rows.map((s) => (
              <VisitRow key={s.id} s={s} />
            ))}
          </ul>
          {list.rows.length === 0 && <p className="px-5 py-14 text-center text-graphite">No visits match this filter yet.</p>}
        </div>

        {(page > 0 || (page + 1) * PAGE < list.total) && (
          <div className="mt-4 flex items-center justify-between">
            {page > 0 ? <Link to={href({ page: String(page - 1) })} className="btn btn-line btn-sm">Newer visits</Link> : <span />}
            {(page + 1) * PAGE < list.total && <Link to={href({ page: String(page + 1) })} className="btn btn-line btn-sm">Older visits</Link>}
          </div>
        )}
      </section>

      <p className="mt-10 max-w-3xl text-sm text-graphite">
        Private by design: no cookies and no IP addresses are stored, so no cookie banner is needed. A visitor is recognised by a
        one-way code made from their connection and browser, which changes every month. Location is city-level. Your own visits
        while signed in here, bots, and people who ask browsers not to be tracked are not counted. Data older than 13 months is deleted
        automatically.
      </p>
    </>
  );
}

/* ───────────── Pieces ───────────── */

function LivePanel({ live }: { live: Awaited<ReturnType<typeof analytics.liveNow>> }) {
  return (
    <section className="panel p-5 md:p-6" aria-labelledby="live">
      <div className="flex items-center gap-3">
        <span className="relative flex size-3" aria-hidden="true">
          {live.length > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60" />}
          <span className={cn("relative inline-flex size-3 rounded-full", live.length ? "bg-ok" : "bg-rule-strong")} />
        </span>
        <h2 id="live" className="text-xl font-bold">
          {live.length === 0 ? "Nobody on the site right now" : `${live.length} ${live.length === 1 ? "person" : "people"} on the site right now`}
        </h2>
        <span className="text-sm text-graphite">active in the last 5 minutes</span>
      </div>
      {live.length > 0 && (
        <ul className="mt-4 divide-y divide-rule">
          {live.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-[0.95rem]">
              <span className="font-semibold">{place(l.city, l.country)}</span>
              <span className="text-graphite">reading</span>
              <code className="rounded bg-desk px-1.5 py-0.5 text-[0.88rem]">{l.exit_path}</code>
              <span className="text-graphite">{deviceLabel(l.device)}, {l.browser}</span>
              <span className="text-graphite">from {l.source}</span>
              <span className="ml-auto text-sm text-graphite"><Ago ms={l.last_seen} /></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="panel p-5">
      <p className="text-[0.95rem] font-medium text-graphite">{label}</p>
      <p className="mt-1 font-display text-4xl font-bold tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-sm text-graphite">{note}</p>
    </div>
  );
}

function DailyBars({ daily, days }: { daily: { day: string; visitors: number; pageviews: number }[]; days: number }) {
  const today = Math.floor(Date.now() / DAY);
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const series = Array.from({ length: days }, (_, i) => {
    const key = new Date((today - days + 1 + i) * DAY).toISOString().slice(0, 10);
    return { key, visitors: byDay.get(key)?.visitors ?? 0, pageviews: byDay.get(key)?.pageviews ?? 0 };
  });
  const max = Math.max(1, ...series.map((s) => s.visitors));
  return (
    <div className="mt-5">
      <div className="flex h-40 items-end gap-[3px]" role="img" aria-label={`Visitors per day for the last ${days} days`}>
        {series.map((s) => (
          <div key={s.key} className="group relative flex h-full flex-1 items-end">
            <div
              className={cn("w-full rounded-t-[3px] transition-colors", s.visitors ? "bg-ink group-hover:bg-link" : "bg-rule")}
              style={{ height: `${s.visitors ? Math.max(4, (s.visitors / max) * 100) : 1.5}%` }}
            />
            <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs text-white group-hover:block">
              {shortDate(s.key)}: {s.visitors} visitors, {s.pageviews} page views
            </span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-graphite">
        <span>{shortDate(series[0].key)}</span>
        <span>{shortDate(series[series.length - 1].key)}</span>
      </div>
    </div>
  );
}

function Breakdown({
  title,
  rows,
  unit,
  extra,
  empty = "Nothing yet.",
}: {
  title: string;
  rows: analytics.Bucket[];
  unit: string;
  extra?: (r: analytics.Bucket) => string;
  empty?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <section className="panel p-5">
      <h2 className="text-lg font-bold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-graphite">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {rows.map((r) => (
            <li key={r.name} className="relative overflow-hidden rounded-md">
              <span className="absolute inset-y-0 left-0 rounded-md bg-[#e3e7ef]" style={{ width: `${(r.n / max) * 100}%` }} aria-hidden="true" />
              <span className="relative flex min-h-9 items-center justify-between gap-3 px-2.5 text-[0.93rem]">
                <span className="truncate" title={r.name}>{r.name || "Unknown"}</span>
                <span className="shrink-0 tabular-nums">
                  {extra && extra(r) && <span className="mr-2 text-sm text-graphite">{extra(r)}</span>}
                  <span className="font-semibold">{formatNumber(r.n)}</span>
                  <span className="sr-only"> {unit}</span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function VisitRow({ s }: { s: analytics.VisitSession }) {
  const fetcher = useFetcher<{ steps: analytics.JourneyStep[] }>();
  const [open, setOpen] = useState(false);
  const DeviceIcon = s.device === "mobile" ? Smartphone : s.device === "tablet" ? Tablet : Monitor;
  return (
    <li className="border-b border-rule last:border-0">
      <details
        onToggle={(e) => {
          const isOpen = (e.currentTarget as HTMLDetailsElement).open;
          setOpen(isOpen);
          if (isOpen && !fetcher.data && fetcher.state === "idle") fetcher.load(`/admin/visitors/${s.id}`);
        }}
      >
        <summary className="grid cursor-pointer list-none gap-x-3 gap-y-1 px-5 py-3.5 hover:bg-[#f7f8fa] lg:grid-cols-[9rem_1.4fr_1.1fr_1fr_5rem_6rem_1.2fr] lg:items-center [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2 text-[0.93rem]">
            <ChevronDown className={cn("size-4 shrink-0 text-graphite transition-transform", open && "rotate-180")} aria-hidden="true" />
            <LocalTime ms={s.started_at} />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-semibold">{place(s.city, s.country, s.region)}</span>
            {s.network && <span className="block truncate text-sm text-graphite">{s.network}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-[0.93rem]">
            <DeviceIcon className="size-4 shrink-0 text-graphite" aria-hidden="true" />
            <span className="truncate">{deviceLabel(s.device)}, {s.browser || "Other"} on {s.os || "Other"}</span>
          </span>
          <span className="truncate text-[0.93rem]">{s.source}{s.utm_campaign ? ` (${s.utm_campaign})` : ""}</span>
          <span className="text-[0.93rem] tabular-nums lg:text-right">{s.pageviews}<span className="lg:hidden"> pages</span></span>
          <span className="text-[0.93rem] tabular-nums lg:text-right">{duration(s.engaged_ms)}</span>
          <span className="flex flex-wrap gap-1.5">
            {s.email && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#e3f1e8] px-2 py-0.5 text-sm font-semibold text-ok">
                <ShoppingBag className="size-3.5" aria-hidden="true" /> Bought, {s.email}
              </span>
            )}
            {s.downloads > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#e1e9f6] px-2 py-0.5 text-sm font-semibold text-link">
                <Download className="size-3.5" aria-hidden="true" /> {s.downloads} {s.downloads === 1 ? "download" : "downloads"}
              </span>
            )}
            {!s.email && !s.downloads && <span className="text-sm text-graphite">Browsed</span>}
          </span>
        </summary>
        <div className="border-t border-rule bg-[#f9fafb] px-5 py-4">
          <dl className="mb-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Info label="Landed on" value={s.entry_path} />
            <Info label="Left from" value={s.exit_path} />
            <Info label="Referring site" value={s.referrer || "None (typed the address or a bookmark)"} />
            <Info label="Language, screen" value={[s.language, s.screen].filter(Boolean).join(", ") || "Unknown"} />
          </dl>
          {fetcher.state !== "idle" && !fetcher.data && <p className="text-graphite">Loading the visit…</p>}
          {fetcher.data && <Journey steps={fetcher.data.steps} />}
        </div>
      </details>
    </li>
  );
}

function Journey({ steps }: { steps: analytics.JourneyStep[] }) {
  if (!steps.length) return <p className="text-graphite">No page details recorded for this visit.</p>;
  return (
    <ol className="relative space-y-3 border-l-2 border-rule pl-5">
      {steps.map((st, i) => (
        <li key={i} className="relative">
          <span aria-hidden="true" className={cn("absolute -left-[27px] top-1.5 size-3 rounded-full border-2 border-[#f9fafb]", st.kind === "page" ? "bg-rule-strong" : "bg-ink")} />
          {st.kind === "page" ? (
            <p className="text-[0.95rem]">
              <span className="text-graphite"><LocalTime ms={st.at} timeOnly /></span>{" "}
              Viewed <code className="rounded bg-paper px-1.5 py-0.5 text-[0.88rem]">{st.path}</code>
              {st.title && <span className="text-graphite"> {st.title}</span>}
              <span className="text-graphite">, stayed {duration(st.engaged_ms)}</span>
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-[0.95rem] font-semibold">
              <span className="font-normal text-graphite"><LocalTime ms={st.at} timeOnly /></span>
              <EventIcon type={st.type} />
              {eventText(st.type, st.label, st.value)}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function EventIcon({ type }: { type: analytics.EventType }) {
  const cls = "size-4 shrink-0";
  if (type === "download" || type === "free_download") return <Download className={cn(cls, "text-link")} aria-hidden="true" />;
  if (type === "purchase" || type === "checkout") return <ShoppingBag className={cn(cls, "text-ok")} aria-hidden="true" />;
  if (type === "search") return <Search className={cn(cls, "text-graphite")} aria-hidden="true" />;
  return <Star className={cn(cls, "text-[#c9a23a]")} aria-hidden="true" />;
}

function eventText(type: analytics.EventType, label: string, value: number) {
  switch (type) {
    case "download":
      return `Downloaded ${label} (paid)`;
    case "free_download":
      return `Downloaded ${label} (free)`;
    case "checkout":
      return `Started checkout for ${label} (${formatMoney(value)})`;
    case "purchase":
      return `Bought ${label} for ${formatMoney(value)}`;
    case "search":
      return `Searched for “${label}” (${value} ${value === 1 ? "result" : "results"})`;
    case "review":
      return `Left a ${value}-star review${label && label !== "Buyer review" ? ` of ${label}` : ""}`;
  }
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-graphite">{label}</dt>
      <dd className="truncate font-medium" title={value}>{value}</dd>
    </div>
  );
}

function SetupNeeded() {
  return (
    <>
      <PageHeader title="Visitors" subtitle="Who visits your store, from where, on what device, how long they stay and what they do." />
      <section className="panel max-w-3xl p-6">
        <h2 className="text-xl font-bold">One step to turn this on</h2>
        <p className="mt-2 text-graphite">The visitor tables don't exist in your Supabase database yet.</p>
        <ol className="mt-4 list-decimal space-y-2 pl-5">
          <li>In Supabase, open your project, then <b>SQL Editor</b>, then <b>New query</b>.</li>
          <li>
            Paste the whole file <code className="rounded bg-desk px-1.5 py-0.5">supabase/migrations/20261205_visitor_analytics.sql</code> from the
            project and click <b>Run</b>.
          </li>
          <li>Reload this page. Visits are recorded from that moment on.</li>
        </ol>
      </section>
    </>
  );
}

/* ───────────── Formatting ───────────── */

function duration(ms: number) {
  const s = Math.round((ms || 0) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

const regionNames = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
function countryName(code: string) {
  if (!code || code === "XX") return "Unknown";
  if (code === "T1") return "Tor network";
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}
function cityLabel(v: string) {
  const [city, code] = v.split(", ");
  return code ? `${city}, ${countryName(code)}` : city;
}
function place(city: string, country: string, region?: string) {
  const c = countryName(country);
  if (!city) return c;
  return region && region !== city ? `${city}, ${region}, ${c}` : `${city}, ${c}`;
}
function deviceLabel(d: string) {
  return d === "mobile" ? "Phone" : d === "tablet" ? "Tablet" : "Computer";
}
function shortDate(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Shows times in the viewer's own time zone (UTC during server rendering). */
function LocalTime({ ms, timeOnly = false }: { ms: number; timeOnly?: boolean }) {
  const fmt = (tz?: string) =>
    new Date(ms).toLocaleString("en-US", timeOnly ? { hour: "2-digit", minute: "2-digit", timeZone: tz } : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: tz });
  const [text, setText] = useState(() => fmt("UTC"));
  useEffect(() => setText(fmt()), [ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return <time dateTime={new Date(ms).toISOString()}>{text}</time>;
}

function Ago({ ms }: { ms: number }) {
  const [now, setNow] = useState(ms);
  useEffect(() => setNow(Date.now()), []);
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  return <>{min === 0 ? "just now" : `${min} min ago`}</>;
}
