import { Form } from "react-router";
import { Search } from "lucide-react";
import type { Route } from "./+types/orders";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";
import { PageHeader } from "~/components/admin";
import { CopyButton } from "~/components/CopyButton";
import { formatDate, formatMoney } from "~/lib/format";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const q = new URL(request.url).searchParams.get("q")?.trim() || undefined;
  return { orders: await db.listOrders(q), q: q ?? "", origin: new URL(request.url).origin };
}

export default function Orders({ loaderData }: Route.ComponentProps) {
  const { orders, q, origin } = loaderData;
  return (
    <>
      <PageHeader title="Orders" subtitle="Every purchase, with the buyer's private download link.">
        <Form method="get" className="w-full max-w-xs" role="search">
          <label htmlFor="oq" className="sr-only">Search orders</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden="true" />
            <input id="oq" name="q" type="search" defaultValue={q} placeholder="Email or skill name" className="input !pl-10" />
          </div>
        </Form>
      </PageHeader>
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[760px] text-[0.95rem]">
          <thead className="text-left text-sm text-graphite">
            <tr className="border-b border-rule">
              <th scope="col" className="px-5 py-3 font-medium">Date</th>
              <th scope="col" className="px-3 py-3 font-medium">Skill</th>
              <th scope="col" className="px-3 py-3 font-medium">Buyer</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Amount</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Downloads</th>
              <th scope="col" className="px-5 py-3 text-right font-medium">Download link</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className="border-b border-rule last:border-0">
                <td className="px-5 py-2.5 text-graphite">{formatDate(o.created_at)}</td>
                <td className="px-3 py-2.5 font-medium">{o.skill_title}</td>
                <td className="px-3 py-2.5 text-graphite">{o.email || "No email"}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(o.amount_cents, o.currency)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{o.download_count}</td>
                <td className="px-5 py-2.5 text-right"><CopyButton value={`${origin}/access/${o.access_token}`} label="Copy link" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {orders.length === 0 && <p className="px-5 py-16 text-center text-graphite">{q ? "No orders match that search." : "No orders yet."}</p>}
      </div>
    </>
  );
}
