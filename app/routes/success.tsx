import { redirect } from "react-router";
import { Loader2 } from "lucide-react";
import type { Route } from "./+types/success";
import { fulfillCheckout, stripeEnabled } from "~/.server/stripe";
import { trackEvent } from "~/.server/analytics";
import { getSkillById } from "~/.server/db";
import { waitUntil } from "cloudflare:workers";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Confirming payment · ${site.name}` }, { name: "robots", content: "noindex" }];

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  if (!sessionId || !stripeEnabled()) throw redirect("/");
  const order = await fulfillCheckout(sessionId, url.origin);
  if (order) {
    // Links this visit to the purchase, so the Visitors page shows who bought (recorded once per order).
    waitUntil(
      getSkillById(order.skill_id).then((skill) =>
        trackEvent(request, "purchase", { label: skill?.title ?? "Skill", ref: order.id, value: order.amount_cents, email: order.email }),
      ),
    );
    throw redirect(`/access/${order.access_token}`);
  }
  return { pending: true };
}

export default function Success() {
  return (
    <main className="wrap grid min-h-[60vh] content-center py-20" aria-live="polite">
      <meta httpEquiv="refresh" content="4" />
      <Loader2 className="size-8 animate-spin text-ink" aria-hidden="true" />
      <h1 className="mt-6 text-5xl font-extrabold">Confirming your payment</h1>
      <p className="mt-4 max-w-lg text-lg text-graphite">
        Your bank hasn't confirmed it yet. This page checks again every few seconds and opens your download as soon as
        it clears.
      </p>
    </main>
  );
}
