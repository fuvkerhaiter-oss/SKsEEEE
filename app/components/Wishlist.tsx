import { useEffect, useId, useState } from "react";
import { useFetcher } from "react-router";
import { BellRing, Check, Loader2 } from "lucide-react";
import { FieldError } from "./Access";
import { Turnstile } from "./Reviews";

type WishResult = { wishError?: string; wished?: string } | undefined;

const KEY = "tk_wishlist";
const remembered = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Email form on a coming-soon skill page. Posts to the skill page's own action. */
export function WishlistForm({ slug, turnstileKey }: { slug: string; turnstileKey: string | null }) {
  const fetcher = useFetcher<WishResult>({ key: `wish-${slug}` });
  const id = useId();
  const [before, setBefore] = useState(false);
  const wished = fetcher.data?.wished;
  const error = fetcher.data?.wishError;

  useEffect(() => setBefore(remembered().includes(slug)), [slug]);
  useEffect(() => {
    if (!wished) return;
    try {
      localStorage.setItem(KEY, JSON.stringify([...new Set([...remembered(), slug])].slice(-100)));
    } catch {
      /* private mode: the confirmation still shows */
    }
  }, [wished, slug]);

  if (wished || before)
    return (
      <div role="status" className="mt-6 rounded-lg bg-[#e3f1e8] p-4">
        <p className="flex items-center gap-2 font-semibold text-ok"><Check className="size-5" aria-hidden="true" /> On your wishlist</p>
        <p className="mt-1 text-[0.95rem] leading-snug">
          {wished ? <>We'll email <strong className="font-semibold">{wished}</strong> once, on the day it's out.</> : "We'll email you once, on the day it's out."}
        </p>
        {!wished && (
          <button type="button" onClick={() => setBefore(false)} className="mt-2 min-h-11 text-[0.95rem] font-medium text-link underline underline-offset-4">
            Use a different email
          </button>
        )}
      </div>
    );

  return (
    <fetcher.Form method="post" noValidate className="relative mt-6">
      <input type="hidden" name="intent" value="wishlist" />
      <label htmlFor={id} className="field-label">Email</label>
      <input id={id} name="email" type="email" maxLength={200} autoComplete="email" aria-invalid={Boolean(error)} aria-describedby={`${id}-error`} className="input" />
      <FieldError id={`${id}-error`}>{error}</FieldError>
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 overflow-hidden">
        <input name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {turnstileKey && <div className="mt-4"><Turnstile siteKey={turnstileKey} /></div>}
      <button className="btn btn-ink btn-lg mt-4 w-full" disabled={fetcher.state !== "idle"}>
        {fetcher.state !== "idle" ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <BellRing className="size-5" aria-hidden="true" />}
        Add to my wishlist
      </button>
      <p className="mt-3 text-sm leading-snug text-graphite">One email when it's out, nothing else.</p>
    </fetcher.Form>
  );
}
