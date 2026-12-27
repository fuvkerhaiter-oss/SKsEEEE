import { Form, Link } from "react-router";
import { Plus } from "lucide-react";
import type { Route } from "./+types/skills";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";
import { PageHeader, StatusBadge } from "~/components/admin";
import { FolderChip } from "~/components/SkillFolder";
import { formatBytes, formatDate, formatPrice } from "~/lib/format";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  return { skills: await db.adminListSkills() };
}

export default function AdminSkills({ loaderData }: Route.ComponentProps) {
  const { skills } = loaderData;
  return (
    <>
      <PageHeader title="Skills" subtitle={`${skills.length} in the catalog, including drafts.`}>
        <Form method="post" action="/admin/skills/new">
          <button className="btn btn-ink"><Plus className="size-4" aria-hidden="true" /> New skill</button>
        </Form>
      </PageHeader>
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[820px] text-[0.95rem]">
          <thead className="text-left text-sm text-graphite">
            <tr className="border-b border-rule">
              <th scope="col" className="px-5 py-3 font-medium">Skill</th>
              <th scope="col" className="px-3 py-3 font-medium">Status</th>
              <th scope="col" className="px-3 py-3 font-medium">Price</th>
              <th scope="col" className="px-3 py-3 font-medium">Live file</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Sales</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Downloads</th>
              <th scope="col" className="px-5 py-3 text-right font-medium">Edited</th>
            </tr>
          </thead>
          <tbody>
            {skills.map((s) => (
              <tr key={s.id} className="border-b border-rule last:border-0 hover:bg-[#f7f8fa]">
                <td className="px-5 py-2.5">
                  <Link to={`/admin/skills/${s.id}`} className="flex min-h-11 items-center gap-3">
                    <FolderChip accent={s.accent} coverKey={s.cover_key} />
                    <span>
                      <span className="block font-semibold hover:underline">{s.title}</span>
                      <span className="block text-sm text-graphite">/skills/{s.slug}</span>
                    </span>
                  </Link>
                </td>
                <td className="px-3 py-2.5"><StatusBadge status={s.status} /></td>
                <td className="px-3 py-2.5">
                  {formatPrice(s.price_cents)}
                  {s.price_cents > 0 && s.subscriber_price_cents != null && <span className="block text-sm text-graphite">{formatPrice(s.subscriber_price_cents)} for subscribers</span>}
                </td>
                <td className="px-3 py-2.5 text-graphite">{s.version ? `Version ${s.version}, ${formatBytes(s.size)}` : <span className="font-medium text-warn">No file yet</span>}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s.sales}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s.download_count}</td>
                <td className="px-5 py-2.5 text-right text-graphite">{formatDate(s.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {skills.length === 0 && (
          <p className="px-5 py-16 text-center text-graphite">No skills yet. Choose New skill, then drop your skill folder in.</p>
        )}
      </div>
    </>
  );
}
