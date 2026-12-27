/** Public ad settings, sent to the browser by the root loader. */
export type AdPlacement = "feed" | "inline" | "sidebar";

export type AdsConfig = {
  /** Google AdSense publisher id, "ca-pub-…". Empty when AdSense is off. */
  client: string;
  /** AdSense ad-unit ids per placement. A missing id leaves that spot to Auto ads. */
  slots: Partial<Record<AdPlacement, string>>;
  /** Carbon Ads (developer audience): one small ad per page. */
  carbon: { serve: string; placement: string } | null;
  /** Show grey placeholders where ads go (for layout checks before approval). */
  preview: boolean;
};

/** Pages that never show ads: the studio and the buyer's purchase flow. */
export const NO_ADS_PATH = /^\/(admin|access|success|recover|subscribe|wishlist)(\/|$)/;

export const adsOn = (a: AdsConfig | null | undefined): a is AdsConfig =>
  Boolean(a && (a.client || a.carbon || a.preview));
