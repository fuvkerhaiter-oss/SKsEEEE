import { env } from "cloudflare:workers";
import { Form, useNavigation } from "react-router";
import { Loader2 } from "lucide-react";
import type { Route } from "./+types/recover";
import * as db from "~/.server/db";
import { emailEnabled, sendAccessEmail } from "~/.server/email";
import { allow, isHoneypotFilled, turnstileSiteKey, verifyHuman } from "~/.server/guard";
import { clientIp } from "~/.server/util";
import { Turnstile } from "~/components/Reviews";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `My purchases · ${site.name}` }];

export async function loader() {
  return { emailReady: emailEnabled(), support: env.SUPPORT_EMAIL, turnstileKey: turnstileSiteKey() };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter the full email address, like name@example.com." };
  if (isHoneypotFilled(form)) return { sent: email };
  if (!(await verifyHuman(form, request))) return { error: "Please complete the check, then try again." };
  // Stops this form being used to flood someone's inbox.
  if (!(await allow(`recover-ip:${clientIp(request)}`, 5, 3_600_000)) || !(await allow(`recover-email:${email}`, 3, 86_400_000)))
    return { sent: email };
  if (emailEnabled()) {
    const orders = await db.ordersByEmail(email);
    const origin = new URL(request.url).origin;
    if (orders.length) await sendAccessEmail(email, orders.map((o) => ({ title: o.title, url: `${origin}/access/${o.access_token}` })));
  }
  // Same answer whether or not the email exists (no account enumeration).
  return { sent: email };
}

export default function Recover({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  const error = actionData && "error" in actionData ? actionData.error : null;
  return (
    <main className="wrap max-w-2xl pt-12 md:pt-16">
      <h1 className="text-5xl font-extrabold md:text-6xl">My purchases</h1>
      <p className="mt-4 text-lg text-graphite">
        Lost a download link? Enter the email you used at checkout and we'll send every link again.
      </p>

      <div className="panel mt-10 p-6 md:p-8">
        {actionData && "sent" in actionData ? (
          <div role="status">
            <p className="text-xl font-semibold">Check your inbox</p>
            <p className="mt-2 text-graphite">
              If {actionData.sent} has purchases, the links are on their way. It can take a minute; check spam too.
            </p>
          </div>
        ) : loaderData.emailReady ? (
          <Form method="post" noValidate className="relative">
            <label htmlFor="email" className="field-label">Email address</label>
            <input id="email" name="email" type="email" required autoComplete="email" aria-invalid={Boolean(error)} aria-describedby={error ? "email-error" : undefined} className="input" />
            {error && <p id="email-error" className="mt-2 text-[0.95rem] font-medium text-danger">{error}</p>}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 overflow-hidden">
              <input name="website" tabIndex={-1} autoComplete="off" />
            </div>
            {loaderData.turnstileKey && <div className="mt-4"><Turnstile siteKey={loaderData.turnstileKey} /></div>}
            <button className="btn btn-ink mt-5" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Email my links
            </button>
          </Form>
        ) : (
          <p className="text-[1.05rem]">
            Email <a className="font-semibold text-link underline underline-offset-4" href={`mailto:${loaderData.support}`}>{loaderData.support}</a> with
            your Stripe receipt and we'll resend your links.
          </p>
        )}
      </div>
    </main>
  );
}
