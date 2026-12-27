import { Link, useFetcher } from "react-router";
import { Check, ExternalLink, ImageOff, Loader2, Trash2, TriangleAlert, X } from "lucide-react";
import type { Route } from "./+types/subscribers";
import { requireAdmin } from "~/.server/auth";
import { emailEnabled } from "~/.server/email";
import * as subs from "~/.server/subscribers";
import { PageHeader, StatusBadge } from "~/components/admin";
import { cn, formatDate } from "~/lib/format";

const tabs = [
  ["pending", "Waiting for you"],
  ["approved", "Approved"],
  ["rejected", "Declined"],
  ["all", "All"],
] as const;

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const base = { channel: subs.channel(), emailReady: emailEnabled() };
  if (!(await subs.subscribersReady())) return { ...base, ready: false, list: [], status: "pending" as const, waiting: 0 };
  const waiting = await subs.waitingCount();
  const param = new URL(request.url).searchParams.get("status");
  const status = (tabs.some(([k]) => k === param) ? param : "pending") as (typeof tabs)[number][0];
  return { ...base, ready: true, list: await subs.listRequests(status === "all" ? undefined : status), status, waiting };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const id = String(form.get("id"));
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  const origin = new URL(request.url).origin;
  switch (form.get("intent")) {
    case "approve":
      await subs.decide(id, "approved", "", origin);
      break;
    case "decline":
      await subs.decide(id, "rejected", note, origin);
      break;
    case "delete":
      await subs.deleteRequest(id);
      break;
  }
  return { ok: true };
}

export default function AdminSubscribers({ loaderData }: Route.ComponentProps) {
  const { list, status, waiting, channel, emailReady, ready } = loaderData;
  return (
    <>
      <PageHeader title="Subscribers" subtitle="People you approve pay your subscriber price and can download free skills. Everyone else pays the normal price." />

      {!channel && (
        <Notice>The entry is off, so everyone pays the normal price and can download free skills. Set YOUTUBE_CHANNEL in wrangler.jsonc to turn it on.</Notice>
      )}
      {!ready && (
        <Notice>
          The database isn't ready yet. Run supabase/migrations/20261227_subscribers_and_wishlist.sql in the Supabase SQL Editor, then reload this page.
        </Notice>
      )}
      {ready && !emailReady && (
        <Notice>
          Emails aren't set up, so people aren't told about your decision and can only use the browser they sent the request from. Add
          RESEND_API_KEY and EMAIL_FROM to fix that.
        </Notice>
      )}

      <nav aria-label="Request status" className="mb-6 flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            to={`?status=${key}`}
            aria-current={status === key ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[0.92rem] font-semibold",
              status === key ? "border-ink bg-ink text-white" : "border-rule-strong bg-paper hover:border-ink",
            )}
          >
            {label}
            {key === "pending" && waiting > 0 && (
              <span className={cn("rounded-full px-1.5 text-xs", status === key ? "bg-white text-ink" : "bg-ink text-white")}>{waiting}</span>
            )}
          </Link>
        ))}
      </nav>

      <ul className="space-y-4">
        {list.map((r) => (
          <RequestCard key={r.id} r={r} channelName={channel?.name ?? "your channel"} />
        ))}
      </ul>
      {list.length === 0 && (
        <p className="panel px-5 py-16 text-center text-graphite">
          {status === "pending" ? "Nobody is waiting. New requests appear here, and you get an email for each one." : "Nobody here yet."}
        </p>
      )}
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mb-6 max-w-3xl rounded-lg border border-[#e2c98f] bg-[#fbf3df] px-4 py-3 text-[0.95rem] text-warn">{children}</p>;
}

function RequestCard({ r, channelName }: { r: Route.ComponentProps["loaderData"]["list"][number]; channelName: string }) {
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const intent = fetcher.formData?.get("intent");
  const shot = `/api/admin/subscribers/${r.id}/screenshot`;
  return (
    <li className={cn("panel grid gap-5 p-4 transition-opacity sm:grid-cols-[15rem_1fr] md:p-5", busy && "opacity-60")}>
      {r.screenshot_key ? (
        <a href={shot} target="_blank" rel="noopener" className="group relative block overflow-hidden rounded-lg border border-rule bg-desk">
          <img src={`${shot}?v=${r.updated_at}`} alt={`Screenshot from ${r.channel_name}`} loading="lazy" className="h-60 w-full object-contain" />
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-ink/90 py-2 text-sm font-semibold text-white">
            Open full size <ExternalLink className="size-3.5" aria-hidden="true" />
          </span>
        </a>
      ) : (
        <div className="grid h-60 place-content-center justify-items-center gap-2 rounded-lg border border-rule bg-desk px-4 text-center text-sm text-graphite">
          <ImageOff className="size-6" aria-hidden="true" /> Deleted 30 days after your decision
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-xl font-bold [overflow-wrap:anywhere]">{r.channel_name}</h2>
          <StatusBadge status={r.status} />
        </div>
        <p className="mt-1 text-[0.95rem] text-graphite [overflow-wrap:anywhere]">
          {r.email}
          <br />
          Sent {formatDate(r.updated_at)}{r.country ? ` from ${r.country}` : ""}
          {r.decided_at ? `, decided ${formatDate(r.decided_at)}` : ""}
        </p>
        {r.copies > 0 && (
          <p className="mt-3 flex items-start gap-2 font-medium text-warn">
            <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
            {r.copies === 1 ? "Another request" : `${r.copies} other requests`} used exactly this picture.
          </p>
        )}
        {r.status === "pending" && (
          <p className="mt-3 max-w-prose text-[0.95rem] text-graphite">
            Check that the picture shows {channelName} with the Subscribed button. YouTube Studio also lists recent subscribers who keep theirs public.
          </p>
        )}
        {r.note && <p className="mt-3 max-w-prose text-[0.95rem]"><span className="text-graphite">You told them:</span> {r.note}</p>}

        <div className="mt-auto flex flex-wrap items-start gap-2 pt-5">
          {r.status !== "approved" && (
            <fetcher.Form method="post">
              <input type="hidden" name="id" value={r.id} />
              <button name="intent" value="approve" className="btn btn-ink" disabled={busy}>
                {intent === "approve" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />} Approve
              </button>
            </fetcher.Form>
          )}
          {r.status !== "rejected" && (
            <details className="group open:basis-full">
              <summary className="btn btn-line list-none [&::-webkit-details-marker]:hidden">
                <X className="size-4" aria-hidden="true" /> {r.status === "approved" ? "Close access" : "Decline"}
              </summary>
              <fetcher.Form method="post" className="mt-3 max-w-lg">
                <input type="hidden" name="id" value={r.id} />
                <label htmlFor={`note-${r.id}`} className="field-label">Reason they'll see (optional)</label>
                <textarea id={`note-${r.id}`} name="note" rows={2} maxLength={500} placeholder="The picture doesn't show the Subscribed button." className="input" />
                <button name="intent" value="decline" className="btn btn-danger btn-sm mt-2" disabled={busy}>
                  {intent === "decline" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {r.status === "approved" ? "Close their access" : "Decline request"}
                </button>
              </fetcher.Form>
            </details>
          )}
          <fetcher.Form
            method="post"
            className="ml-auto"
            onSubmit={(e) => {
              if (!confirm(`Delete ${r.channel_name}'s request and screenshot? They lose access and can ask again.`)) e.preventDefault();
            }}
          >
            <input type="hidden" name="id" value={r.id} />
            <button name="intent" value="delete" disabled={busy} className="grid size-11 place-items-center rounded-lg text-graphite hover:bg-[#f8e6e2] hover:text-danger" aria-label={`Delete ${r.channel_name}'s request`}>
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </fetcher.Form>
        </div>
      </div>
    </li>
  );
}
