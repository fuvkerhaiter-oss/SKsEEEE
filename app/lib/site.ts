/** Brand and business settings. Edit before going live. */
export const site = {
  name: "Taskitser",
  tagline: "Claude skills, ready to use",
  /** Public address, used in emails sent by the daily job. */
  url: "https://taskitser.com",
  description:
    "Skills that teach Claude a specific job. Download the free ones, buy the rest once and get every update.",
  /** Store currency for every price (ISO 4217, lowercase). */
  currency: "usd",
  /**
   * Shown on the Terms, Privacy and Refund pages. Payment providers and consumer
   * law require a real seller name and address. Replace every "Your …" value.
   */
  legal: {
    sellerName: "Hamed Dhieb",
    address: "Via Pollari 82, Palermo",
    country: "Italy",
    /** Date the legal texts were last changed (YYYY-MM-DD). */
    updated: "2026-12-27",
  },
} as const;

export const legalIsPlaceholder = () => Object.values(site.legal).some((v) => v.startsWith("Your"));
