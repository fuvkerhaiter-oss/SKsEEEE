import { useEffect, useId, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { BadgeCheck, Loader2, Star } from "lucide-react";
import { cn, formatDate } from "~/lib/format";

/* ───────────── Display ───────────── */

export function Stars({ value, className = "size-4" }: { value: number; className?: string }) {
  const rounded = Math.round(value * 2) / 2;
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`Rated ${rounded} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = rounded >= i ? 1 : rounded >= i - 0.5 ? 0.5 : 0;
        return (
          <span key={i} className="relative inline-block" aria-hidden="true">
            <Star className={cn(className, "text-[#c9a23a]")} strokeWidth={1.75} />
            {fill > 0 && (
              <span className="absolute inset-0 overflow-hidden" style={{ width: fill === 1 ? "100%" : "50%" }}>
                <Star className={cn(className, "fill-[#e0b23c] text-[#c9a23a]")} strokeWidth={1.75} />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Compact "★ 4.8 (12)" for folder cards. */
export function RatingBadge({ avg, count }: { avg: number; count: number }) {
  if (!count) return null;
  return (
    <span className="inline-flex items-center gap-1 text-sm font-semibold" aria-label={`Rated ${avg.toFixed(1)} out of 5 from ${count} ${count === 1 ? "review" : "reviews"}`}>
      <Star className="size-4 fill-current" aria-hidden="true" />
      {avg.toFixed(1)} <span className="font-normal">({count})</span>
    </span>
  );
}

export function RatingSummary({ avg, count, dist }: { avg: number; count: number; dist: number[] }) {
  return (
    <div className="flex flex-wrap items-center gap-8">
      <div>
        <p className="font-display text-6xl font-extrabold tracking-[-0.03em]">{count ? avg.toFixed(1) : "–"}</p>
        <Stars value={avg} className="size-5" />
        <p className="mt-1 text-graphite">
          {count} {count === 1 ? "review" : "reviews"}
        </p>
      </div>
      <dl className="min-w-[14rem] flex-1 space-y-1.5">
        {[5, 4, 3, 2, 1].map((star) => {
          const n = dist[star - 1] ?? 0;
          return (
            <div key={star} className="flex items-center gap-3 text-[0.92rem]">
              <dt className="w-14 shrink-0 text-graphite">{star} {star === 1 ? "star" : "stars"}</dt>
              <dd className="flex flex-1 items-center gap-3">
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-[#dfe2e8]" aria-hidden="true">
                  <span className="block h-full rounded-full bg-[#e0b23c]" style={{ width: `${count ? (n / count) * 100 : 0}%` }} />
                </span>
                <span className="w-6 text-right tabular-nums">{n}</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

type ReviewItem = {
  id: string;
  name: string;
  rating: number;
  body: string;
  reply: string | null;
  replied_at: number | null;
  created_at: number;
  verified: boolean;
};

export function ReviewList({ reviews, creatorName }: { reviews: ReviewItem[]; creatorName: string }) {
  return (
    <ol className="divide-y divide-rule border-y border-rule">
      {reviews.map((r) => (
        <li key={r.id} className="py-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Stars value={r.rating} />
            <p className="font-semibold">{r.name}</p>
            {r.verified && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-ok">
                <BadgeCheck className="size-4" aria-hidden="true" /> Verified buyer
              </span>
            )}
            <p className="text-sm text-graphite">{formatDate(r.created_at)}</p>
          </div>
          {r.body && <p className="mt-2 max-w-[68ch] whitespace-pre-line leading-relaxed">{r.body}</p>}
          {r.reply && (
            <div className="mt-4 max-w-[64ch] rounded-lg border-l-4 border-ink bg-paper px-4 py-3">
              <p className="text-sm font-semibold">Reply from {creatorName}</p>
              <p className="mt-1 whitespace-pre-line text-[0.97rem] leading-relaxed text-graphite">{r.reply}</p>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/* ───────────── Input ───────────── */

const ratingWords = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

export function StarInput({ defaultValue = 0, error }: { defaultValue?: number; error?: string }) {
  const [value, setValue] = useState(defaultValue);
  const [hover, setHover] = useState(0);
  const id = useId();
  const shown = hover || value;
  return (
    <fieldset aria-describedby={error ? `${id}-err` : undefined}>
      <legend className="field-label">Your rating</legend>
      <div className="flex items-center gap-3" onMouseLeave={() => setHover(0)}>
        <div className="flex">
          {[1, 2, 3, 4, 5].map((i) => (
            <label key={i} className="cursor-pointer p-1" onMouseEnter={() => setHover(i)}>
              <input type="radio" name="rating" value={i} checked={value === i} onChange={() => setValue(i)} className="peer sr-only" />
              <Star
                className={cn(
                  "size-8 rounded transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link",
                  i <= shown ? "fill-[#e0b23c] text-[#c9a23a]" : "text-rule-strong",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="sr-only">
                {i} {i === 1 ? "star" : "stars"}, {ratingWords[i]}
              </span>
            </label>
          ))}
        </div>
        <span className="text-[0.95rem] font-medium text-graphite" aria-hidden="true">{ratingWords[shown]}</span>
      </div>
      {error && <p id={`${id}-err`} className="mt-1 text-[0.92rem] font-medium text-danger">{error}</p>}
    </fieldset>
  );
}

/** Loads Cloudflare Turnstile explicitly so it also works after client-side navigation. */
export function Turnstile({ siteKey }: { siteKey: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    type TS = { render: (el: HTMLElement, o: { sitekey: string; theme: string }) => string; remove: (id: string) => void };
    const w = window as unknown as { turnstile?: TS };
    let widget: string | undefined;
    const mount = () => {
      if (ref.current && w.turnstile && !widget) widget = w.turnstile.render(ref.current, { sitekey: siteKey, theme: "light" });
    };
    if (w.turnstile) mount();
    else {
      let s = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
      if (!s) {
        s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        s.dataset.turnstile = "1";
        document.head.appendChild(s);
      }
      s.addEventListener("load", mount);
    }
    return () => {
      if (widget && w.turnstile) w.turnstile.remove(widget);
    };
  }, [siteKey]);
  return <div ref={ref} className="min-h-[65px]" />;
}

type ReviewActionData = { reviewErrors?: Record<string, string>; reviewSaved?: "published" | "pending" } | undefined;

/**
 * Review form. `mode="buyer"` is used on the download page (verified, published at once);
 * `mode="public"` on free skill pages (needs an email, held for approval).
 */
export function ReviewForm({
  mode,
  defaults,
  turnstileKey,
}: {
  mode: "buyer" | "public";
  defaults?: { rating?: number; name?: string; body?: string };
  turnstileKey?: string | null;
}) {
  const fetcher = useFetcher<ReviewActionData>();
  const busy = fetcher.state !== "idle";
  const data = fetcher.data;
  const errors = data?.reviewErrors ?? {};
  const id = useId();

  if (data?.reviewSaved === "pending")
    return (
      <div role="status" className="panel p-6">
        <p className="text-lg font-semibold">Thanks, your review was sent.</p>
        <p className="mt-1 text-graphite">It will appear here once it's approved, usually within a day.</p>
      </div>
    );

  return (
    <fetcher.Form method="post" className="panel relative space-y-5 p-6" noValidate>
      <input type="hidden" name="intent" value="review" />
      {data?.reviewSaved === "published" && (
        <p role="status" className="rounded-lg bg-[#e3f1e8] px-3.5 py-2.5 font-medium text-ok">Your review is published. You can edit it any time from this page.</p>
      )}
      <StarInput defaultValue={defaults?.rating} error={errors.rating} />
      <div>
        <label htmlFor={`${id}-name`} className="field-label">Name to show</label>
        <input id={`${id}-name`} name="name" defaultValue={defaults?.name} maxLength={60} autoComplete="name" aria-invalid={Boolean(errors.name)} className="input max-w-sm" />
        {errors.name && <p className="mt-1 text-[0.92rem] font-medium text-danger">{errors.name}</p>}
      </div>
      {mode === "public" && (
        <div>
          <label htmlFor={`${id}-email`} className="field-label">Email</label>
          <input id={`${id}-email`} name="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} className="input max-w-sm" />
          {errors.email ? (
            <p className="mt-1 text-[0.92rem] font-medium text-danger">{errors.email}</p>
          ) : (
            <p className="field-hint mt-1.5">Never shown. Only used if we need to ask about your review.</p>
          )}
        </div>
      )}
      <div>
        <label htmlFor={`${id}-body`} className="field-label">Your review</label>
        <textarea id={`${id}-body`} name="body" defaultValue={defaults?.body} rows={5} maxLength={2000} aria-invalid={Boolean(errors.body)} className="input" />
        {errors.body ? (
          <p className="mt-1 text-[0.92rem] font-medium text-danger">{errors.body}</p>
        ) : (
          <p className="field-hint mt-1.5">Optional. What did you use it for, and how well did it work?</p>
        )}
      </div>
      {/* Honeypot: hidden from people, filled by bots */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 overflow-hidden">
        <label>
          Website <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {turnstileKey && <Turnstile siteKey={turnstileKey} />}
      {errors.form && <p role="alert" className="font-medium text-danger">{errors.form}</p>}
      <button className="btn btn-ink" disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {mode === "buyer" && defaults?.rating ? "Update review" : "Post review"}
      </button>
    </fetcher.Form>
  );
}
