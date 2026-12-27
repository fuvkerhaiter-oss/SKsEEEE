import { Form, Link, useNavigation, useSearchParams } from "react-router";
import { Search } from "lucide-react";
import type { Route } from "./+types/skills";
import * as db from "~/.server/db";
import { trackEvent } from "~/.server/analytics";
import { waitUntil } from "cloudflare:workers";
import { ComingSoon, SkillFolder } from "~/components/SkillFolder";
import { AdSlot, CarbonAd } from "~/components/Ads";
import { Fragment } from "react";
import { cn } from "~/lib/format";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [
  { title: `Catalog · ${site.name}` },
  { name: "description", content: `Every Claude skill in the ${site.name} catalog.` },
];

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim().slice(0, 80) || undefined;
  const category = url.searchParams.get("category") || undefined;
  const price = url.searchParams.get("price") || undefined;
  const filtered = Boolean(q || category || price);
  const [skills, categories, soon] = await Promise.all([db.listPublishedSkills({ q, category, price }), db.listCategories(), filtered ? [] : db.listComingSoon()]);
  if (q) waitUntil(trackEvent(request, "search", { label: q, value: skills.length }));
  return { skills, categories, soon };
}

export default function Skills({ loaderData }: Route.ComponentProps) {
  const { skills, categories, soon } = loaderData;
  const [params] = useSearchParams();
  const loading = useNavigation().state === "loading";
  const q = params.get("q") ?? "";
  const category = params.get("category");
  const price = params.get("price");

  const href = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) v ? p.set(k, v) : p.delete(k);
    const s = p.toString();
    return s ? `?${s}` : ".";
  };

  const heading = price === "free" ? "Free skills" : price === "paid" ? "Paid skills" : "Catalog";

  return (
    <main className="wrap pt-12 md:pt-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="text-5xl font-extrabold md:text-6xl">{heading}</h1>
          <p className="mt-2 text-graphite">
            {skills.length} {skills.length === 1 ? "skill" : "skills"}
            {category ? ` in ${category}` : ""}
            {q ? ` matching “${q}”` : ""}
          </p>
        </div>
        <Form method="get" className="w-full max-w-sm" role="search">
          {category && <input type="hidden" name="category" value={category} />}
          {price && <input type="hidden" name="price" value={price} />}
          <label htmlFor="q" className="field-label">Search skills</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden="true" />
            <input id="q" name="q" type="search" defaultValue={q} key={q} placeholder="Name, topic or tag" className="input !pl-10" />
          </div>
        </Form>
      </div>

      {/* Price filter */}
      <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label="Price">
        {([["All prices", null], ["Free", "free"], ["Paid", "paid"]] as const).map(([label, v]) => (
          <Link
            key={label}
            to={href({ price: v })}
            preventScrollReset viewTransition
            aria-current={price === v ? "true" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-[0.92rem] font-semibold transition-colors",
              price === v ? "border-ink bg-ink text-white" : "border-rule-strong bg-paper text-ink hover:border-ink",
            )}
          >
            {label}
          </Link>
        ))}
      </div>

      {/* Category index dividers */}
      {categories.length > 0 && (
        <nav aria-label="Categories" className="mt-8 flex gap-1.5 overflow-x-auto border-b border-ink pb-0">
          <Link to={href({ category: null })} preventScrollReset viewTransition aria-current={!category ? "true" : undefined} className="divider-tab">
            Everything
          </Link>
          {categories.map((c) => (
            <Link
              key={c.category}
              to={href({ category: c.category })}
              preventScrollReset viewTransition
              aria-current={category === c.category ? "true" : undefined}
              className="divider-tab"
            >
              {c.category}
              <span className="text-graphite">{c.count}</span>
            </Link>
          ))}
        </nav>
      )}

      <div aria-busy={loading} className={cn("mt-12 grid gap-x-6 gap-y-10 transition-opacity sm:grid-cols-2 lg:grid-cols-3", loading && "opacity-60")}>
        {skills.map((s, i) => (
          <Fragment key={s.id}>
            <SkillFolder skill={s} />
            {/* In-feed ad after the 6th skill, then every 12 */}
            {(i === 5 || (i > 5 && (i - 5) % 12 === 0)) && i < skills.length - 1 && <AdSlot placement="feed" className="col-span-full" />}
          </Fragment>
        ))}
      </div>
      <ComingSoon skills={soon} className="mt-20" />
      <CarbonAd className="mt-14 max-w-md" />
      {skills.length === 0 && (
        <div className="panel mt-4 px-6 py-16 text-center">
          <p className="text-xl font-semibold">No skills match these filters.</p>
          <Link to="/skills" className="btn btn-line mt-6">Clear filters</Link>
        </div>
      )}
    </main>
  );
}
