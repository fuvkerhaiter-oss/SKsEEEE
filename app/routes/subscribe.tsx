import { useEffect } from "react";
import { data, Form, Link, redirect, useNavigation, useRevalidator } from "react-router";
import { Loader2 } from "lucide-react";
import type { Route } from "./+types/subscribe";
import { emailEnabled, notifyOwner } from "~/.server/email";
import { allow, isHoneypotFilled, verifyHuman } from "~/.server/guard";
import { accessCookie, currentRequest, gateOn, isApprovedEmail, MAX_SCREENSHOT, readScreenshot, saveRequest, sendOpenLink } from "~/.server/subscribers";
import { clientIp } from "~/.server/util";
import { AccessFolder, AccessPitch, useGate } from "~/components/Access";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [
  { title: `Get access · ${site.name}` },
  { name: "description", content: `Subscribe on YouTube to get the subscriber price and the free skills on ${site.name}.` },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function loader() {
  if (!gateOn()) throw redirect("/skills");
  return { emailReady: emailEnabled() };
}

export async function action({ request }: Route.ActionArgs) {
  if (!gateOn()) throw redirect("/skills");
  // Refuse oversized bodies before reading them into memory.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_SCREENSHOT + 100_000)
    return data({ errors: { screenshot: "That picture is over 8 MB. Send a smaller one." } }, { status: 413 });
  const form = await request.formData();
  const ip = clientIp(request);
  const origin = new URL(request.url).origin;
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);

  if (form.get("intent") === "link") {
    if (!EMAIL.test(email)) return { linkError: "Enter the full email address, like name@example.com." };
    if (!isHoneypotFilled(form) && (await allow(`open-ip:${ip}`, 5, 3_600_000)) && (await allow(`open-email:${email}`, 3, 86_400_000)))
      await sendOpenLink(email, origin);
    // Same answer whether or not the address is approved.
    return { linkSent: email };
  }

  const errors: Partial<Record<"screenshot" | "channel" | "email" | "form", string>> = {};
  const channelName = String(form.get("channel") ?? "").trim().slice(0, 80);
  if (!channelName) errors.channel = "Enter the name shown on your YouTube account.";
  if (!EMAIL.test(email)) errors.email = "Enter your email, like name@example.com.";
  const shot = await readScreenshot(form.get("screenshot"));
  if ("error" in shot) errors.screenshot = shot.error;
  if ("error" in shot || Object.keys(errors).length) return { errors };
  if (isHoneypotFilled(form)) return redirect("/subscribe");
  if (!(await verifyHuman(form, request))) return { errors: { form: "Please complete the check above, then send again." } };
  if (!(await allow(`access:${ip}`, 6, 3_600_000))) return { errors: { form: "Too many requests from your connection. Try again in an hour." } };

  const existing = await currentRequest(request);
  if (existing?.status === "approved") return redirect("/subscribe");
  if (await isApprovedEmail(email)) {
    if (!emailEnabled()) return { errors: { email: "This email already has access. Open the store in the browser you first used." } };
    if (await allow(`open-email:${email}`, 3, 86_400_000)) await sendOpenLink(email, origin);
    return { errors: { email: "This email already has access. We've sent it a link that opens this browser." } };
  }

  const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? null;
  const id = await saveRequest(existing, { email, channelName, shot, country });
  await notifyOwner(`New subscriber to check: ${channelName}`, [
    `${channelName} (${email}) sent a screenshot and asks for access.`,
    `Approve or decline it: ${origin}/admin/subscribers`,
  ]);
  return redirect("/subscribe", { headers: { "Set-Cookie": await accessCookie(id) } });
}

export default function Subscribe({ loaderData, actionData }: Route.ComponentProps) {
  const gate = useGate();
  const status = gate?.status ?? "none";
  const { revalidate } = useRevalidator();

  // While waiting, look for the decision every 20 seconds (only when the tab is visible).
  useEffect(() => {
    if (status !== "pending") return;
    const t = setInterval(() => document.visibilityState === "visible" && revalidate(), 20_000);
    return () => clearInterval(t);
  }, [status, revalidate]);

  if (!gate) return null;

  if (status === "approved")
    return (
      <Message title="Your access is open.">
        <p>Thanks for subscribing. You can download the free skills and buy the rest at the subscriber price, straight from each skill's page.</p>
        <Link to="/skills" viewTransition className="btn btn-ink btn-lg mt-8">Browse the catalog</Link>
      </Message>
    );

  if (status === "pending")
    return (
      <Message title="We're checking your request.">
        <p>
          Your screenshot arrived. A person looks at every one, and {loaderData.emailReady ? "we'll email you when we've decided." : "this page changes when we've decided, so keep it open or come back in this browser."}
        </p>
        <Link to="/skills" viewTransition className="btn btn-line btn-lg mt-8">Look around the catalog</Link>
      </Message>
    );

  return (
    <main className="wrap pt-12 md:pt-16">
      <div className="grid items-start gap-10 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
        <div className="lg:sticky lg:top-24">
          {status === "rejected" ? (
            <>
              <h1 className="text-[clamp(2.4rem,5vw,4rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">We need a new screenshot.</h1>
              <p className="mt-6 max-w-[34rem] text-[1.12rem] leading-relaxed text-graphite">
                {gate.note || `We couldn't see in your last picture that you're subscribed to ${gate.channel.name}.`}
              </p>
            </>
          ) : (
            <>
              <h1 className="text-[clamp(2.4rem,5vw,4rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">Subscribe and the prices drop.</h1>
              <AccessPitch gate={gate} />
            </>
          )}
          {loaderData.emailReady && <OpenLinkForm actionData={actionData} />}
        </div>
        <AccessFolder gate={gate} />
      </div>
    </main>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="wrap max-w-3xl pb-10 pt-16 md:pt-24" role="status">
      <h1 className="text-[clamp(2.6rem,6vw,4.5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">{title}</h1>
      <div className="mt-6 max-w-[38rem] text-[1.12rem] leading-relaxed text-graphite">{children}</div>
    </main>
  );
}

/** For people who are approved but on another phone, computer or browser. */
function OpenLinkForm({ actionData }: { actionData: Route.ComponentProps["actionData"] }) {
  const nav = useNavigation();
  const busy = nav.state !== "idle" && nav.formData?.get("intent") === "link";
  const sent = actionData && "linkSent" in actionData ? actionData.linkSent : null;
  const error = actionData && "linkError" in actionData ? actionData.linkError : null;
  return (
    <details className="group mt-8 max-w-[34rem] border-y border-rule" open={Boolean(sent || error) || undefined}>
      <summary className="flex min-h-14 cursor-pointer items-center font-semibold">Already approved on another device?</summary>
      <div className="pb-6">
        {sent ? (
          <p role="status">If {sent} is approved, a link is on its way. It opens the browser you use it in, once.</p>
        ) : (
          <Form method="post" noValidate preventScrollReset>
            <input type="hidden" name="intent" value="link" />
            <label htmlFor="open-email" className="field-label">The email we approved</label>
            <div className="flex flex-wrap gap-3">
              <input id="open-email" name="email" type="email" autoComplete="email" aria-invalid={Boolean(error)} aria-describedby="open-error" className="input min-w-0 flex-1 basis-56" />
              <button className="btn btn-line" disabled={busy}>
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Email me a link
              </button>
            </div>
            <p id="open-error" aria-live="polite" className="mt-1.5 text-[0.92rem] font-medium text-danger">{error}</p>
          </Form>
        )}
      </div>
    </details>
  );
}
