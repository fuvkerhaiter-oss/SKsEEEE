import { env } from "cloudflare:workers";
import type { AdsConfig } from "~/lib/ads";

const v = (k: string) => String((env as unknown as Record<string, unknown>)[k] ?? "").trim();
const id = (k: string) => (/^\d{6,20}$/.test(v(k)) ? v(k) : undefined);
const token = (k: string) => (/^[\w-]{2,64}$/.test(v(k)) ? v(k) : "");

/** Ad settings from Worker vars. Everything is off until ADSENSE_CLIENT or CARBON_SERVE is set. */
export function adsConfig(): AdsConfig {
  const client = /^ca-pub-\d{10,20}$/.test(v("ADSENSE_CLIENT")) ? v("ADSENSE_CLIENT") : "";
  const serve = token("CARBON_SERVE");
  const placement = token("CARBON_PLACEMENT");
  return {
    client,
    slots: client ? { feed: id("ADSENSE_SLOT_FEED"), inline: id("ADSENSE_SLOT_INLINE"), sidebar: id("ADSENSE_SLOT_SIDEBAR") } : {},
    carbon: serve && placement ? { serve, placement } : null,
    preview: v("ADS_PREVIEW") === "true",
  };
}

/** True when a real ad network is configured (drives CSP and the privacy page). */
export const adNetworksOn = () => {
  const a = adsConfig();
  return { adsense: Boolean(a.client), carbon: Boolean(a.carbon) };
};
