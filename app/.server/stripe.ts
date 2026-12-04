import { env } from "cloudflare:workers";
import { formatMoney } from "~/lib/format";
import { site } from "~/lib/site";
import * as db from "./db";
import { notifyOwner, sendAccessEmail } from "./email";
import { hmacSha256, timingSafeEqual } from "./util";

/**
 * Stripe Checkout, called with plain fetch (no SDK, nothing Node-specific).
 * Production flow:
 *   1. Buyer clicks Buy → we create a Checkout Session and redirect to Stripe.
 *   2. Stripe redirects back to /success AND sends `checkout.session.completed`
 *      to /api/stripe/webhook. Whichever arrives first creates the order;
 *      fulfilment is idempotent (unique stripe_session_id).
 *   3. `charge.refunded` (full refund) revokes the download link.
 */

const API = "https://api.stripe.com/v1";

export function stripeEnabled() {
  return Boolean(env.STRIPE_SECRET_KEY);
}

export function stripeMode(): "live" | "test" | "missing" {
  const k = env.STRIPE_SECRET_KEY || "";
  if (!k) return "missing";
  return k.startsWith("sk_live_") || k.startsWith("rk_live_") ? "live" : "test";
}

async function stripe<T>(path: string, body?: URLSearchParams, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body,
  });
  const json = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok) throw new Error(json.error?.message ?? `Stripe error ${res.status}`);
  return json;
}

interface CheckoutSession {
  id: string;
  url: string | null;
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  currency: string | null;
  customer_email: string | null;
  customer_details: { email: string | null } | null;
  payment_intent: string | null;
  metadata: Record<string, string> | null;
}

export async function createCheckoutSession(skill: db.Skill, origin: string, email?: string) {
  const p = new URLSearchParams({
    mode: "payment",
    success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/skills/${skill.slug}?canceled=1`,
    allow_promotion_codes: "true",
    billing_address_collection: "auto",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": site.currency,
    "line_items[0][price_data][unit_amount]": String(skill.price_cents),
    "line_items[0][price_data][product_data][name]": skill.title,
    "line_items[0][price_data][product_data][metadata][skill_id]": skill.id,
    "metadata[skill_id]": skill.id,
    "payment_intent_data[metadata][skill_id]": skill.id,
    "payment_intent_data[description]": `${site.name}: ${skill.title}`,
    // Shown under the Pay button: the buyer agrees to instant delivery of digital content.
    "custom_text[submit][message]": `You'll get the download right after paying. By paying you agree to the terms at ${origin}/terms and to immediate delivery of digital content.`,
  });
  if (skill.tagline) p.set("line_items[0][price_data][product_data][description]", skill.tagline.slice(0, 300));
  if (email) p.set("customer_email", email);
  if (String(env.STRIPE_AUTOMATIC_TAX) === "true") {
    // Uses the default product tax code from your Stripe Tax settings (set it to a digital-goods code).
    p.set("automatic_tax[enabled]", "true");
  }
  const session = await stripe<CheckoutSession>("/checkout/sessions", p);
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return session.url;
}

/**
 * Idempotent: safe to call from both the success redirect and the webhook.
 * Returns the order once Stripe reports the session as paid, otherwise null.
 */
export async function fulfillCheckout(sessionId: string, origin: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return null;
  const existing = await db.getOrderBySession(sessionId);
  if (existing) return existing;

  const session = await stripe<CheckoutSession>(`/checkout/sessions/${sessionId}`);
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return null;
  const skillId = session.metadata?.skill_id;
  if (!skillId) return null;
  const skill = await db.getSkillById(skillId);
  if (!skill) return null;

  const email = session.customer_details?.email ?? session.customer_email ?? "";
  const amount = session.amount_total ?? skill.price_cents;
  const { order, created } = await db.insertOrder({
    skill_id: skill.id,
    email,
    amount_cents: amount,
    currency: session.currency ?? site.currency,
    stripe_session_id: session.id,
    payment_intent: session.payment_intent,
  });
  if (created) {
    const url = `${origin}/access/${order.access_token}`;
    await Promise.all([
      email ? sendAccessEmail(email, [{ title: skill.title, url }]).catch((e) => console.error("email failed", e)) : null,
      notifyOwner(`New sale: ${skill.title}`, [
        `${skill.title} sold for ${formatMoney(amount, order.currency)}.`,
        `Buyer: ${email || "no email"}`,
        `Download page: ${url}`,
      ]),
    ]);
  }
  return order;
}

type StripeEvent =
  | { type: "checkout.session.completed" | "checkout.session.async_payment_succeeded"; data: { object: { id: string } } }
  | { type: "charge.refunded"; data: { object: { payment_intent: string | null; refunded: boolean; amount: number; amount_refunded: number } } }
  | { type: string; data: { object: Record<string, unknown> } };

export async function handleStripeEvent(event: StripeEvent, origin: string) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await fulfillCheckout((event.data.object as { id: string }).id, origin);
      break;
    case "charge.refunded": {
      const charge = event.data.object as { payment_intent: string | null; refunded: boolean };
      // Only a full refund revokes access; partial refunds (goodwill discounts) keep it.
      if (charge.refunded && charge.payment_intent) {
        const order = await db.refundOrderByPaymentIntent(charge.payment_intent);
        if (order) await notifyOwner("Refund processed", [`Order ${order.id} was refunded; its download link is now disabled.`]);
      }
      break;
    }
  }
}

/** Verifies the `Stripe-Signature` header (v1 scheme, 5 min tolerance). */
export async function verifyWebhook(payload: string, header: string | null) {
  if (!env.STRIPE_WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = await hmacSha256(env.STRIPE_WEBHOOK_SECRET, `${t}.${payload}`, "hex");
  return header
    .split(",")
    .filter((kv) => kv.startsWith("v1="))
    .some((kv) => timingSafeEqual(kv.slice(3), expected));
}
