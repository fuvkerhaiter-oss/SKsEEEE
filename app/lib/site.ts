/** Brand and business settings. Edit before going live. */
export const site = {
  name: "Skillvault",
  tagline: "Claude skills, ready to use",
  description:
    "Skills that teach Claude a specific job. Download the free ones, buy the rest once and get every update.",
  /** Store currency for every price (ISO 4217, lowercase). */
  currency: "usd",
  /**
   * Shown on the Terms, Privacy and Refund pages. Payment providers and consumer
   * law require a real seller name and address. Replace every "Your …" value.
   */
  legal: {
    sellerName: "Your Name or Company Ltd",
    address: "Your street, postcode, city",
    country: "Your country",
    /** Date the legal texts were last changed (YYYY-MM-DD). */
    updated: "2026-12-05",
  },
} as const;

export const legalIsPlaceholder = () => Object.values(site.legal).some((v) => v.startsWith("Your"));
