import { createContext, useContext, useEffect, useRef } from "react";
import { useLocation, useRouteLoaderData } from "react-router";
import { type AdPlacement, type AdsConfig, adsOn, NO_ADS_PATH } from "~/lib/ads";
import { cn } from "~/lib/format";
import { NonceContext } from "~/lib/nonce";

type AdsWindow = Window & { adsbygoogle?: unknown[] };

const Paused = createContext(false);
/** True while something covers the page: ads must never load where nobody can see them. */
export const AdsPaused = Paused.Provider;

/** Ad settings for the current page, or null where ads are off. */
export function useAds(): AdsConfig | null {
  const data = useRouteLoaderData("root") as { ads?: AdsConfig } | undefined;
  const { pathname } = useLocation();
  const paused = useContext(Paused);
  return !paused && adsOn(data?.ads) && !NO_ADS_PATH.test(pathname) ? data!.ads! : null;
}

/** AdSense loader in <head>. Also enables Auto ads when they're switched on in AdSense. */
export function AdSenseHead() {
  const ads = useAds();
  const nonce = useContext(NonceContext);
  if (!ads?.client) return null;
  return (
    <>
      <meta name="google-adsense-account" content={ads.client} />
      <script
        async
        nonce={nonce}
        crossOrigin="anonymous"
        src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ads.client}`}
      />
    </>
  );
}

const sizes: Record<AdPlacement, string> = {
  feed: "min-h-[120px]",
  inline: "min-h-[120px]",
  sidebar: "min-h-[250px]",
};

/** One AdSense unit. Renders nothing when its slot id isn't set. */
export function AdSlot({ placement, className }: { placement: AdPlacement; className?: string }) {
  const ads = useAds();
  const { pathname } = useLocation();
  const ref = useRef<HTMLModElement>(null);
  const slot = ads?.slots[placement];

  useEffect(() => {
    const el = ref.current;
    if (!slot || !el || el.dataset.adsbygoogleStatus) return;
    try {
      const w = window as AdsWindow;
      (w.adsbygoogle = w.adsbygoogle || []).push({});
    } catch {
      /* blocked by an ad blocker */
    }
  }, [slot, pathname]);

  if (!ads || (!slot && !ads.preview)) return null;
  return (
    <aside aria-label="Advertisement" className={cn("ad-slot", className)}>
      <p className="ad-label">Advertisement</p>
      {slot ? (
        <ins
          key={pathname}
          ref={ref}
          className={cn("adsbygoogle", sizes[placement])}
          style={{ display: "block" }}
          data-ad-client={ads.client}
          data-ad-slot={slot}
          data-ad-format={placement === "sidebar" ? "rectangle" : "auto"}
          data-full-width-responsive="true"
        />
      ) : (
        <div className={cn("ad-placeholder", sizes[placement])}>{placement} ad</div>
      )}
    </aside>
  );
}

/** Carbon Ads: one small text-and-image ad, popular with developer audiences. */
export function CarbonAd({ className }: { className?: string }) {
  const ads = useAds();
  const { pathname } = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const serve = ads?.carbon?.serve;
  const placement = ads?.carbon?.placement;

  useEffect(() => {
    const el = box.current;
    if (!serve || !placement || !el) return;
    const s = document.createElement("script");
    s.async = true;
    s.id = "_carbonads_js";
    s.src = `https://cdn.carbonads.com/carbon.js?serve=${encodeURIComponent(serve)}&placement=${encodeURIComponent(placement)}`;
    el.replaceChildren(s);
    return () => el.replaceChildren();
  }, [serve, placement, pathname]);

  if (!serve) return null;
  return <div ref={box} className={cn("carbon-slot", className)} />;
}
