import { env } from "cloudflare:workers";
import { legalIsPlaceholder } from "~/lib/site";
import { emailEnabled } from "./email";
import { turnstileSiteKey } from "./guard";
import { stripeMode } from "./stripe";
import { gateOn, subscribersReady } from "./subscribers";
import { analyticsReady } from "./analytics";
import { supabase, supabaseEnabled } from "./supabase";

export type CheckState = "done" | "todo" | "warn" | "optional";
export interface Check {
  label: string;
  state: CheckState;
  detail: string;
  required: boolean;
}

/** Everything the store needs before taking real money, computed from live config. */
export async function launchChecklist(): Promise<Check[]> {
  const mode = stripeMode();
  const support = String(env.SUPPORT_EMAIL || "");
  let publishedCount = 0;
  if (supabaseEnabled()) {
    const { count } = await supabase()
      .from("skills")
      .select("id", { count: "exact", head: true })
      .eq("status", "published");
    publishedCount = count ?? 0;
  }
  return [
    {
      label: "Supabase database",
      state: supabaseEnabled() ? "done" : "todo",
      detail: "Set SUPABASE_URL in wrangler.jsonc and SUPABASE_SERVICE_ROLE_KEY as a Worker secret.",
      required: true,
    },
    {
      label: "Strong studio password",
      state: (env.ADMIN_PASSWORD?.length ?? 0) >= 12 ? "done" : "warn",
      detail: "Use 12 or more characters for the ADMIN_PASSWORD secret.",
      required: true,
    },
    {
      label: "Stripe live key",
      state: mode === "live" ? "done" : mode === "test" ? "warn" : "todo",
      detail:
        mode === "test"
          ? "You're using a test key: no real money moves. Replace STRIPE_SECRET_KEY with your sk_live_ key to start selling."
          : "Add your Stripe secret key as the STRIPE_SECRET_KEY secret.",
      required: true,
    },
    {
      label: "Stripe webhook",
      state: env.STRIPE_WEBHOOK_SECRET ? "done" : "todo",
      detail:
        "In Stripe, add a webhook endpoint for the URL below with the events checkout.session.completed, checkout.session.async_payment_succeeded and charge.refunded. Put its signing secret in STRIPE_WEBHOOK_SECRET.",
      required: true,
    },
    {
      label: "Purchase emails",
      state: emailEnabled() ? "done" : "todo",
      detail: "Set RESEND_API_KEY and EMAIL_FROM (on a domain verified in Resend) so buyers get their link and can recover it.",
      required: true,
    },
    {
      label: "Support email",
      state: support && !support.endsWith("@example.com") ? "done" : "todo",
      detail: "Set SUPPORT_EMAIL in wrangler.jsonc to an inbox you read.",
      required: true,
    },
    {
      label: "Seller details on legal pages",
      state: legalIsPlaceholder() ? "todo" : "done",
      detail: "Fill in site.legal (seller name, address, country) in app/lib/site.ts, then read the Terms, Privacy and Refund pages.",
      required: true,
    },
    {
      label: "At least one published skill",
      state: publishedCount > 0 ? "done" : "todo",
      detail: "Upload a skill file and set its status to Published.",
      required: true,
    },
    {
      label: "Subscriber approvals",
      state: !gateOn() ? "optional" : (await subscribersReady()) ? "done" : "todo",
      detail: gateOn()
        ? "Run supabase/migrations/20261227_subscribers_and_wishlist.sql in the Supabase SQL Editor. Until then nobody can ask for access or join a wishlist."
        : "Set YOUTUBE_CHANNEL in wrangler.jsonc to make visitors subscribe and wait for your approval before they download or buy.",
      required: gateOn(),
    },
    {
      label: "Visitor statistics",
      state: (await analyticsReady()) ? "done" : "optional",
      detail: "Run supabase/migrations/20261205_visitor_analytics.sql in the Supabase SQL Editor to see who visits on the Visitors page.",
      required: false,
    },
    {
      label: "Spam protection for reviews",
      state: turnstileSiteKey() ? "done" : "optional",
      detail: "Create a free Cloudflare Turnstile widget and set TURNSTILE_SITE_KEY and the TURNSTILE_SECRET_KEY secret.",
      required: false,
    },
    {
      label: "Sale and review alerts",
      state: env.NOTIFY_EMAIL ? "done" : "optional",
      detail: "Set NOTIFY_EMAIL to get an email for every sale and every review waiting for approval.",
      required: false,
    },
    {
      label: "Sales tax / VAT",
      state: String(env.STRIPE_AUTOMATIC_TAX) === "true" ? "done" : "optional",
      detail: "If you must charge VAT or sales tax, set up Stripe Tax, then set STRIPE_AUTOMATIC_TAX to \"true\".",
      required: false,
    },
  ];
}
