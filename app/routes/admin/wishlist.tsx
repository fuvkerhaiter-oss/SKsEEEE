import { Link } from "react-router";
import type { Route } from "./+types/wishlist";
import { requireAdmin } from "~/.server/auth";
import { emailEnabled } from "~/.server/email";
import { wishlistBySkill } from "~/.server/wishlist";
import { CopyButton } from "~/components/CopyButton";
import { PageHeader, StatusBadge } from "~/components/admin";
import { formatDate, formatNumber } from "~/lib/format";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const groups = await wishlistBySkill().catch((err) => {
    console.error("wishlist not ready", err);
    return null;
  });
  return { groups, emailReady: emailEnabled() };
}

export default function AdminWishlist({ loaderData }: Route.ComponentProps) {
  const { groups, emailReady } = loaderData;
  return (
    <>
      <PageHeader title="Wishlist" subtitle="People waiting for your coming-soon skills. They're emailed once, when you publish." />
      {!groups && (
        <p className="mb-6 max-w-3xl rounded-lg border border-[#e2c98f] bg-[#fbf3df] px-4 py-3 text-[0.95rem] text-warn">
          The database isn't ready yet. Run supabase/migrations/20261227_subscribers_and_wishlist.sql in the Supabase SQL Editor, then reload this page.
        </p>
      )}
      {groups && !emailReady && (
        <p className="mb-6 max-w-3xl rounded-lg border border-[#e2c98f] bg-[#fbf3df] px-4 py-3 text-[0.95rem] text-warn">
          Emails aren't set up, so launch emails can't go out. Add RESEND_API_KEY and EMAIL_FROM; waiting people are emailed the next day.
        </p>
      )}
      <div className="space-y-4">
        {groups?.map((g) => {
          const waiting = g.people.filter((p) => !p.notified_at);
          return (
            <section key={g.id} className="panel p-5" aria-labelledby={`w-${g.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 id={`w-${g.id}`} className="text-xl font-bold"><Link to={`/admin/skills/${g.id}`} className="hover:underline">{g.title}</Link></h2>
                    <StatusBadge status={g.status} />
                  </div>
                  <p className="mt-1 text-graphite">
                    {formatNumber(waiting.length)} waiting
                    {g.people.length > waiting.length && `, ${formatNumber(g.people.length - waiting.length)} already emailed`}
                  </p>
                </div>
                {waiting.length > 0 && <CopyButton value={waiting.map((p) => p.email).join(", ")} label="Copy waiting emails" />}
              </div>
              {g.people.length > 0 && (
                <details className="mt-3">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center text-[0.95rem] font-semibold text-link">Show people</summary>
                  <ul className="mt-1 max-h-96 divide-y divide-rule overflow-y-auto border-t border-rule text-[0.95rem]">
                    {g.people.map((p) => (
                      <li key={p.email} className="flex flex-wrap justify-between gap-x-4 py-2">
                        <span className="[overflow-wrap:anywhere]">{p.email}</span>
                        <span className="text-graphite">{p.notified_at ? `Emailed ${formatDate(p.notified_at)}` : `Joined ${formatDate(p.created_at)}`}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </div>
      {groups?.length === 0 && (
        <p className="panel px-5 py-16 text-center text-graphite">
          No coming-soon skills yet. Open a skill, set its status to Coming soon and save.
        </p>
      )}
    </>
  );
}
