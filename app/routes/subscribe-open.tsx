import { Form, Link, redirect } from "react-router";
import type { Route } from "./+types/subscribe-open";
import { allow } from "~/.server/guard";
import { accessCookie, claimOpenToken, openTokenValid } from "~/.server/subscribers";
import { clientIp } from "~/.server/util";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Open your access · ${site.name}` }, { name: "robots", content: "noindex" }];

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** Opening the link only shows a button: mail scanners follow links and would use it up. */
export async function loader({ params, request }: Route.LoaderArgs) {
  const valid = TOKEN.test(params.token) && (await allow(`open-view:${clientIp(request)}`, 60, 3_600_000)) && (await openTokenValid(params.token));
  return { valid };
}

export async function action({ params, request }: Route.ActionArgs) {
  const id = TOKEN.test(params.token) && (await allow(`open-use:${clientIp(request)}`, 20, 3_600_000)) ? await claimOpenToken(params.token) : null;
  return id ? redirect("/subscribe", { headers: { "Set-Cookie": await accessCookie(id) } }) : null;
}

export default function OpenAccess({ loaderData }: Route.ComponentProps) {
  return (
    <main className="wrap max-w-3xl pb-10 pt-16 md:pt-24">
      <h1 className="text-[clamp(2.6rem,6vw,4.5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">
        {loaderData.valid ? "Open your access here?" : "This link was already used."}
      </h1>
      <p className="mt-6 max-w-[38rem] text-[1.12rem] leading-relaxed text-graphite">
        {loaderData.valid
          ? "This opens the store in the browser you're using now. The link works once, so use it on the device you'll download with."
          : "Each link opens one browser. Ask for a new one on the Get access page, with the email we approved."}
      </p>
      {loaderData.valid ? (
        <Form method="post" className="mt-8">
          <button className="btn btn-ink btn-lg">Open in this browser</button>
        </Form>
      ) : (
        <Link to="/subscribe" className="btn btn-ink btn-lg mt-8">Get a new link</Link>
      )}
    </main>
  );
}
