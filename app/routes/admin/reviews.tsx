import { Link, useFetcher, useSearchParams } from "react-router";
import { BadgeCheck, Eye, EyeOff, Loader2, Trash2 } from "lucide-react";
import type { Route } from "./+types/reviews";
import { requireAdmin } from "~/.server/auth";
import * as reviews from "~/.server/reviews";
import { PageHeader, StatusBadge } from "~/components/admin";
import { Stars } from "~/components/Reviews";
import { cn, formatDate } from "~/lib/format";

const tabs = [
  ["pending", "Waiting for approval"],
  ["published", "Published"],
  ["hidden", "Hidden"],
  ["all", "All"],
] as const;

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const pending = await reviews.pendingCount();
  const param = new URL(request.url).searchParams.get("status");
  const status = (tabs.some(([k]) => k === param) ? param : pending ? "pending" : "all") as (typeof tabs)[number][0];
  const list = await reviews.adminReviews(status === "all" ? undefined : status);
  return { list, status, pending };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const id = String(form.get("id"));
  switch (form.get("intent")) {
    case "publish":
      await reviews.setReviewStatus(id, "published");
      break;
    case "hide":
      await reviews.setReviewStatus(id, "hidden");
      break;
    case "delete":
      await reviews.deleteReview(id);
      break;
    case "reply":
      await reviews.replyToReview(id, String(form.get("reply") ?? "").trim().slice(0, 2000));
      return { replied: id };
  }
  return { ok: true };
}

export default function AdminReviews({ loaderData }: Route.ComponentProps) {
  const { list, status, pending } = loaderData;
  const [params] = useSearchParams();
  return (
    <>
      <PageHeader
        title="Reviews"
        subtitle="Buyer reviews publish right away. Reviews of free skills wait here for your approval."
      />
      <nav aria-label="Review status" className="mb-6 flex flex-wrap gap-2">
        {tabs.map(([key, label]) => {
          const p = new URLSearchParams(params);
          p.set("status", key);
          return (
            <Link
              key={key}
              to={`?${p}`}
              aria-current={status === key ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[0.92rem] font-semibold",
                status === key ? "border-ink bg-ink text-white" : "border-rule-strong bg-paper hover:border-ink",
              )}
            >
              {label}
              {key === "pending" && pending > 0 && (
                <span className={cn("rounded-full px-1.5 text-xs", status === key ? "bg-white text-ink" : "bg-ink text-white")}>{pending}</span>
              )}
            </Link>
          );
        })}
      </nav>
      <ul className="space-y-4">
        {list.map((r) => (
          <ReviewCard key={r.id} r={r} />
        ))}
      </ul>
      {list.length === 0 && (
        <p className="panel px-5 py-16 text-center text-graphite">
          {status === "pending" ? "Nothing waiting for approval." : "No reviews here yet."}
        </p>
      )}
    </>
  );
}

function ReviewCard({ r }: { r: Route.ComponentProps["loaderData"]["list"][number] }) {
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const intent = fetcher.formData?.get("intent");
  const replied = fetcher.data && "replied" in fetcher.data;
  return (
    <li className={cn("panel p-5 md:p-6", busy && intent !== "reply" && "opacity-60")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Stars value={r.rating} />
            <span className="font-semibold">{r.name}</span>
            {r.order_id && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-ok">
                <BadgeCheck className="size-4" aria-hidden="true" /> Verified buyer
              </span>
            )}
            <StatusBadge status={r.status} />
          </div>
          <p className="mt-1 text-sm text-graphite">
            <Link to={`/skills/${r.skill_slug}#reviews`} target="_blank" className="font-medium text-link hover:underline">{r.skill_title}</Link>
            {", "}
            {formatDate(r.created_at)}
            {r.email ? `, ${r.email}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {r.status !== "published" && (
            <fetcher.Form method="post">
              <input type="hidden" name="id" value={r.id} />
              <button name="intent" value="publish" className="btn btn-ink btn-sm"><Eye className="size-4" aria-hidden="true" /> Publish</button>
            </fetcher.Form>
          )}
          {r.status !== "hidden" && (
            <fetcher.Form method="post">
              <input type="hidden" name="id" value={r.id} />
              <button name="intent" value="hide" className="btn btn-line btn-sm"><EyeOff className="size-4" aria-hidden="true" /> Hide</button>
            </fetcher.Form>
          )}
          <fetcher.Form method="post" onSubmit={(e) => { if (!confirm("Delete this review permanently?")) e.preventDefault(); }}>
            <input type="hidden" name="id" value={r.id} />
            <button name="intent" value="delete" className="grid size-10 place-items-center rounded-lg text-graphite hover:bg-[#f8e6e2] hover:text-danger" aria-label={`Delete review by ${r.name}`}>
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </fetcher.Form>
        </div>
      </div>
      {r.body ? <p className="mt-3 max-w-[70ch] whitespace-pre-line leading-relaxed">{r.body}</p> : <p className="mt-3 text-graphite">Rating only, no text.</p>}

      <details className="mt-4" open={Boolean(r.reply)}>
        <summary className="inline-flex min-h-10 cursor-pointer items-center text-[0.95rem] font-semibold text-link">
          {r.reply ? "Your public reply" : "Reply publicly"}
        </summary>
        <fetcher.Form method="post" className="mt-2 max-w-2xl">
          <input type="hidden" name="id" value={r.id} />
          <label htmlFor={`reply-${r.id}`} className="sr-only">Reply to {r.name}</label>
          <textarea id={`reply-${r.id}`} name="reply" defaultValue={r.reply ?? ""} rows={3} maxLength={2000} className="input" />
          <div className="mt-2 flex items-center gap-3">
            <button name="intent" value="reply" className="btn btn-line btn-sm" disabled={busy}>
              {busy && intent === "reply" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Save reply
            </button>
            {replied && !busy && <span role="status" className="text-sm font-medium text-ok">Reply saved</span>}
            <span className="text-sm text-graphite">Leave it empty and save to remove the reply.</span>
          </div>
        </fetcher.Form>
      </details>
    </li>
  );
}
