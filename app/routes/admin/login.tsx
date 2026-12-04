import { Form, redirect, useNavigation } from "react-router";
import { Loader2 } from "lucide-react";
import type { Route } from "./+types/login";
import { adminConfigured, createSessionCookie, isAdmin, verifyPassword } from "~/.server/auth";
import * as db from "~/.server/db";
import { clientIp } from "~/.server/util";
import { LogoMark } from "~/components/Logo";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Sign in · ${site.name}` }, { name: "robots", content: "noindex" }];

const safeNext = (n: string | null) => (n && n.startsWith("/admin") && !n.startsWith("//") ? n : "/admin");

export async function loader({ request }: Route.LoaderArgs) {
  if (await isAdmin(request)) throw redirect(safeNext(new URL(request.url).searchParams.get("next")));
  return { configured: adminConfigured() };
}

export async function action({ request }: Route.ActionArgs) {
  if (!adminConfigured()) return { error: "Sign-in isn't set up. Add the ADMIN_PASSWORD and SESSION_SECRET secrets." };
  const ip = clientIp(request);
  if (await db.loginBlocked(ip)) return { error: "Too many wrong passwords. Wait 15 minutes, then try again." };
  const form = await request.formData();
  if (!(await verifyPassword(String(form.get("password") ?? "")))) {
    await db.registerLoginFailure(ip);
    await new Promise((r) => setTimeout(r, 600));
    return { error: "That password is wrong." };
  }
  await db.clearLoginFailures(ip);
  throw redirect(safeNext(new URL(request.url).searchParams.get("next")), {
    headers: { "Set-Cookie": await createSessionCookie() },
  });
}

export default function Login({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  return (
    <main className="grid min-h-dvh place-items-center px-5">
      <div className="w-full max-w-sm">
        <LogoMark className="size-11" />
        <h1 className="mt-6 text-4xl font-bold">Sign in to the studio</h1>
        <p className="mt-2 text-graphite">Manage the skills and orders of {site.name}.</p>
        {loaderData.configured ? (
          <Form method="post" className="mt-8">
            <label htmlFor="pw" className="field-label">Password</label>
            <input id="pw" name="password" type="password" required autoFocus autoComplete="current-password" aria-invalid={Boolean(actionData?.error)} aria-describedby={actionData?.error ? "pw-error" : undefined} className="input" />
            {actionData?.error && <p id="pw-error" className="mt-2 text-[0.95rem] font-medium text-danger">{actionData.error}</p>}
            <button className="btn btn-ink mt-5 w-full" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Sign in
            </button>
          </Form>
        ) : (
          <p className="mt-8 rounded-lg border border-[#e2c98f] bg-[#fbf3df] p-4 text-[0.95rem] text-warn">
            Sign-in isn't set up yet. Add the <code>ADMIN_PASSWORD</code> and <code>SESSION_SECRET</code> secrets (see README).
          </p>
        )}
      </div>
    </main>
  );
}
