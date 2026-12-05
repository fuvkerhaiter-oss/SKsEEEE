import { Form, Link } from "react-router";
import { AlertTriangle, Search } from "lucide-react";
import type { Route } from "./+types/orders";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";
import { activityForOrders, allowedPerVersion, grantExtraDownloads, ordersByLicenseCodes, setOrderBlocked, shareAlertIps } from "~/.server/download-access";
import { supabase } from "~/.server/supabase";
import { PageHeader } from "~/components/admin";
import { CopyButton } from "~/components/CopyButton";
import { cn, formatDate, formatMoney } from "~/lib/format";
import { LICENSE_RE } from "~/lib/license-mark";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const q = new URL(request.url).searchParams.get("q")?.trim() || undefined;
  // A licence ID search finds the order directly.
  const code = q?.toUpperCase().match(new RegExp(LICENSE_RE.source))?.[0];
  let orders = await db.listOrders(code ? undefined : q);
  if (code) {
    const ids = new Set((await ordersByLicenseCodes([code])).map((o) => o.id));
    orders = orders.filter((o) => ids.has(o.id));
  }
  const skillIds = [...new Set(orders.map((o) => o.skill_id))];
  const current = new Map<string, string | null>();
  if (skillIds.length) {
    const { data } = await supabase().from("skills").select("id, current_version_id").in("id", skillIds);
    for (const s of data ?? []) current.set(String(s.id), s.current_version_id ? String(s.current_version_id) : null);
  }
  const activity = await activityForOrders(orders.map((o) => ({ id: o.id, current_version_id: current.get(o.skill_id) })));
  return {
    q: q ?? "",
    origin: new URL(request.url).origin,
    alertIps: shareAlertIps(),
    orders: orders.map((o) => ({ ...o, activity: activity.get(o.id) ?? null, allowed: allowedPerVersion(o) })),
  };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const intent = form.get("intent");
  if (intent === "more") await grantExtraDownloads(id, 5);
  if (intent === "revoke") await setOrderBlocked(id, true);
  if (intent === "restore") await setOrderBlocked(id, false);
  return null;
}

export default function Orders({ loaderData }: Route.ComponentProps) {
  const { orders, q, origin, alertIps } = loaderData;
  return (
    <>
      <PageHeader title="Orders" subtitle="Every purchase, its licence ID and where it was downloaded from.">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/admin/trace" className="btn btn-ink">Trace a leak</Link>
          <Form method="get" className="w-full max-w-xs" role="search">
            <label htmlFor="oq" className="sr-only">Search orders</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden="true" />
              <input id="oq" name="q" type="search" defaultValue={q} placeholder="Email, skill or licence ID" className="input !pl-10" />
            </div>
          </Form>
        </div>
      </PageHeader>
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[980px] text-[0.95rem]">
          <thead className="text-left text-sm text-graphite">
            <tr className="border-b border-rule">
              <th scope="col" className="px-5 py-3 font-medium">Date</th>
              <th scope="col" className="px-3 py-3 font-medium">Skill</th>
              <th scope="col" className="px-3 py-3 font-medium">Buyer</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Amount</th>
              <th scope="col" className="px-3 py-3 font-medium">Downloads</th>
              <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const a = o.activity;
              const suspicious = Boolean(a && a.ips >= alertIps);
              return (
                <tr key={o.id} className={cn("border-b border-rule align-top last:border-0", suspicious && "bg-[#fbf3e1]")}>
                  <td className="px-5 py-3 text-graphite">{formatDate(o.created_at)}</td>
                  <td className="px-3 py-3">
                    <span className="font-medium">{o.skill_title}</span>
                    {o.license_code && <span className="block font-mono text-xs text-graphite">{o.license_code}</span>}
                  </td>
                  <td className="px-3 py-3 text-graphite">
                    {o.email || "No email"}
                    {o.status !== "paid" && (
                      <span className="ml-2 rounded bg-[#f6dede] px-1.5 py-0.5 text-xs font-semibold text-danger">{o.status === "refunded" ? "Refunded" : "Revoked"}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatMoney(o.amount_cents, o.currency)}</td>
                  <td className="px-3 py-3">
                    {a ? (
                      <>
                        <span className="tabular-nums">{a.downloads} total · {a.current}/{o.allowed} this version</span>
                        <span className={cn("flex items-center gap-1 text-sm", suspicious ? "font-semibold text-warn" : "text-graphite")}>
                          {suspicious && <AlertTriangle className="size-3.5" aria-hidden="true" />}
                          {a.ips} IP{a.ips === 1 ? "" : "s"}{a.countries.length ? ` · ${a.countries.join(", ")}` : ""}
                          {suspicious && <span className="sr-only"> (possibly shared)</span>}
                        </span>
                      </>
                    ) : (
                      <span className="text-graphite">None yet</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm">
                      <CopyButton value={`${origin}/access/${o.access_token}`} label="Copy link" />
                      {o.status === "paid" && (
                        <Form method="post">
                          <input type="hidden" name="id" value={o.id} />
                          <button name="intent" value="more" className="font-semibold text-link underline-offset-4 hover:underline">+5 downloads</button>
                        </Form>
                      )}
                      {o.status !== "refunded" && (
                        <Form
                          method="post"
                          onSubmit={(e) => {
                            if (o.status === "paid" && !confirm(`Switch off downloads for ${o.email || "this order"}? You can turn them back on later.`)) e.preventDefault();
                          }}
                        >
                          <input type="hidden" name="id" value={o.id} />
                          <button name="intent" value={o.status === "paid" ? "revoke" : "restore"} className={cn("font-semibold underline-offset-4 hover:underline", o.status === "paid" ? "text-danger" : "text-ok")}>
                            {o.status === "paid" ? "Revoke" : "Restore"}
                          </button>
                        </Form>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {orders.length === 0 && <p className="px-5 py-16 text-center text-graphite">{q ? "No orders match that search." : "No orders yet."}</p>}
      </div>
    </>
  );
}
