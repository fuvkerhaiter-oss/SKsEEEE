import { Form, Link } from "react-router";
import { CheckCircle2, Circle, CircleAlert, CircleDashed, Plus } from "lucide-react";
import type { Route } from "./+types/dashboard";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";
import { launchChecklist, type Check } from "~/.server/launch";
import { CopyButton } from "~/components/CopyButton";
import { DayBars, PageHeader } from "~/components/admin";
import { formatBytes, formatDate, formatMoney, formatNumber, formatPrice } from "~/lib/format";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const [stats, checklist] = await Promise.all([db.dashboardStats(), launchChecklist()]);
  return { stats, checklist, webhookUrl: `${new URL(request.url).origin}/api/stripe/webhook` };
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const { stats, checklist, webhookUrl } = loaderData;
  return (
    <>
      <PageHeader title="Overview" subtitle="Sales and downloads over the last 30 days.">
        <Form method="post" action="/admin/skills/new">
          <button className="btn btn-ink"><Plus className="size-4" aria-hidden="true" /> New skill</button>
        </Form>
      </PageHeader>

      <GoLive checklist={checklist} webhookUrl={webhookUrl} />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Stat label="Revenue" value={formatMoney(stats.last30.revenue)} note={`${formatMoney(stats.totals.revenue)} all time`}>
          <DayBars values={stats.revenueSeries} format={(n) => formatMoney(n)} label="Revenue per day, last 30 days" />
        </Stat>
        <Stat label="Sales" value={formatNumber(stats.last30.orders)} note={`${formatNumber(stats.totals.orders)} all time`} />
        <Stat label="Downloads" value={formatNumber(stats.downloads30)} note="Free and paid">
          <DayBars values={stats.downloadSeries} format={(n) => `${n} downloads`} label="Downloads per day, last 30 days" />
        </Stat>
        <Stat label="Published" value={`${stats.skills.published} of ${stats.skills.total}`} note={`${formatBytes(stats.storage.bytes)} stored in ${stats.storage.files} files`} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.25fr_1fr]">
        <section className="panel p-5 md:p-6" aria-labelledby="top">
          <div className="flex items-center justify-between">
            <h2 id="top" className="text-xl font-bold">Best sellers</h2>
            <Link to="/admin/skills" className="text-[0.95rem] font-medium text-link hover:underline">All skills</Link>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[480px] text-[0.95rem]">
              <thead className="text-left text-sm text-graphite">
                <tr className="border-b border-rule">
                  <th scope="col" className="py-2 font-medium">Skill</th>
                  <th scope="col" className="py-2 font-medium">Price</th>
                  <th scope="col" className="py-2 text-right font-medium">Sales</th>
                  <th scope="col" className="py-2 text-right font-medium">Downloads</th>
                  <th scope="col" className="py-2 text-right font-medium">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {stats.top.map((s) => (
                  <tr key={s.id} className="border-b border-rule last:border-0">
                    <td className="py-3"><Link to={`/admin/skills/${s.id}`} className="font-medium hover:underline">{s.title}</Link></td>
                    <td className="py-3 text-graphite">{formatPrice(s.price_cents)}</td>
                    <td className="py-3 text-right tabular-nums">{s.sales}</td>
                    <td className="py-3 text-right tabular-nums">{s.download_count}</td>
                    <td className="py-3 text-right tabular-nums">{formatMoney(s.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {stats.top.length === 0 && <p className="py-8 text-center text-graphite">Create your first skill to see it here.</p>}
          </div>
        </section>

        <section className="panel p-5 md:p-6" aria-labelledby="recent">
          <div className="flex items-center justify-between">
            <h2 id="recent" className="text-xl font-bold">Latest orders</h2>
            <Link to="/admin/orders" className="text-[0.95rem] font-medium text-link hover:underline">All orders</Link>
          </div>
          <ul className="mt-3">
            {stats.recent.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-4 border-b border-rule py-3 last:border-0">
                <div className="min-w-0">
                  <p className="truncate font-medium">{o.skill_title}</p>
                  <p className="truncate text-sm text-graphite">{o.email || "No email"}, {formatDate(o.created_at)}</p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-ok">{formatMoney(o.amount_cents, o.currency)}</span>
              </li>
            ))}
          </ul>
          {stats.recent.length === 0 && <p className="py-8 text-center text-graphite">No sales yet.</p>}
        </section>
      </div>
    </>
  );
}

function Stat({ label, value, note, children }: { label: string; value: string; note: string; children?: React.ReactNode }) {
  return (
    <div className="panel p-5">
      <p className="text-[0.95rem] font-medium text-graphite">{label}</p>
      <p className="mt-1 font-display text-4xl font-bold tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-sm text-graphite">{note}</p>
      {children}
    </div>
  );
}

const stateIcon = {
  done: <CheckCircle2 className="size-5 text-ok" aria-hidden="true" />,
  todo: <Circle className="size-5 text-graphite" aria-hidden="true" />,
  warn: <CircleAlert className="size-5 text-warn" aria-hidden="true" />,
  optional: <CircleDashed className="size-5 text-graphite" aria-hidden="true" />,
};
const stateText = { done: "Done", todo: "To do", warn: "Needs attention", optional: "Optional" };

function GoLive({ checklist, webhookUrl }: { checklist: Check[]; webhookUrl: string }) {
  const required = checklist.filter((c) => c.required);
  const doneCount = required.filter((c) => c.state === "done").length;
  const ready = doneCount === required.length;
  return (
    <details className="panel mb-8 p-5 md:p-6" open={!ready}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-xl font-bold">{ready ? "Ready to sell" : "Before you go live"}</h2>
          <p className="text-[0.95rem] text-graphite">
            {doneCount} of {required.length} required steps done{ready ? ". Click to review." : "."}
          </p>
        </div>
        <span className="h-2.5 w-40 overflow-hidden rounded-full bg-desk" aria-hidden="true">
          <span className="block h-full rounded-full bg-ok" style={{ width: `${(doneCount / required.length) * 100}%` }} />
        </span>
      </summary>
      <ul className="mt-5 divide-y divide-rule border-t border-rule">
        {checklist.map((c) => (
          <li key={c.label} className="flex gap-3 py-3.5">
            <span className="mt-0.5 shrink-0">{stateIcon[c.state]}</span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {c.label}
                <span className="sr-only">: {stateText[c.state]}</span>
                {c.state === "optional" && <span className="text-sm font-normal text-graphite">Optional</span>}
              </p>
              {c.state !== "done" && <p className="mt-0.5 text-[0.95rem] text-graphite">{c.detail}</p>}
              {c.label === "Stripe webhook" && c.state !== "done" && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="rounded-md bg-desk px-2 py-1 text-[0.85rem]">{webhookUrl}</code>
                  <CopyButton value={webhookUrl} label="Copy URL" />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
