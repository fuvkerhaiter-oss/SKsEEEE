import { Form, Link, NavLink, Outlet } from "react-router";
import { Activity, BellRing, ExternalLink, FolderOpen, LayoutGrid, LogOut, MessageSquareText, Receipt, UserCheck } from "lucide-react";
import type { Route } from "./+types/layout";
import { requireAdmin } from "~/.server/auth";
import { pendingCount } from "~/.server/reviews";
import { stripeMode } from "~/.server/stripe";
import { waitingCount } from "~/.server/subscribers";
import { Logo } from "~/components/Logo";
import { NavProgress } from "~/components/NavProgress";
import { cn } from "~/lib/format";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Studio · ${site.name}` }, { name: "robots", content: "noindex" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const [reviews, subscribers] = await Promise.all([pendingCount(), waitingCount()]);
  return { waiting: { "/admin/reviews": reviews, "/admin/subscribers": subscribers } as Record<string, number>, stripe: stripeMode() };
}

const nav = [
  { to: "/admin", label: "Overview", icon: LayoutGrid, end: true },
  { to: "/admin/visitors", label: "Visitors", icon: Activity, end: false },
  { to: "/admin/subscribers", label: "Subscribers", icon: UserCheck, end: false },
  { to: "/admin/skills", label: "Skills", icon: FolderOpen, end: false },
  { to: "/admin/wishlist", label: "Wishlist", icon: BellRing, end: false },
  { to: "/admin/orders", label: "Orders", icon: Receipt, end: false },
  { to: "/admin/reviews", label: "Reviews", icon: MessageSquareText, end: false },
];

export default function AdminLayout({ loaderData }: Route.ComponentProps) {
  const { waiting, stripe } = loaderData;
  const item = "flex min-h-11 items-center gap-3 rounded-lg px-3 text-[0.95rem] font-medium transition-colors";
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
      <NavProgress />
      <aside className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-rule bg-paper px-4 py-2 lg:h-dvh lg:flex-col lg:items-stretch lg:justify-start lg:border-b-0 lg:border-r lg:px-3 lg:py-5">
        <div className="lg:px-2">
          <Logo to="/admin" />
          <p className="hidden pl-[2.6rem] text-sm text-graphite lg:block">
            Studio{stripe === "test" && <span className="ml-2 rounded bg-[#f6ead2] px-1.5 py-0.5 text-xs font-semibold text-warn">Test payments</span>}
          </p>
        </div>
        <nav aria-label="Studio" className="relative flex min-w-0 gap-1 overflow-x-auto lg:mt-8 lg:flex-col lg:overflow-visible">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => cn(item, isActive ? "bg-ink text-white" : "text-graphite hover:bg-desk hover:text-ink")}>
              <Icon className="size-[18px]" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{label}</span>
              {waiting[to] > 0 && (
                <span className="ml-auto rounded-full bg-[#e0b23c] px-1.5 text-xs font-bold text-ink" aria-label={`${waiting[to]} waiting`}>{waiting[to]}</span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="flex gap-1 lg:mt-auto lg:flex-col">
          <Link to="/" target="_blank" className={cn(item, "text-graphite hover:bg-desk hover:text-ink")}>
            <ExternalLink className="size-[18px]" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">Open store</span>
          </Link>
          <Form method="post" action="/admin/logout">
            <button className={cn(item, "w-full text-graphite hover:bg-desk hover:text-ink")}>
              <LogOut className="size-[18px]" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">Sign out</span>
            </button>
          </Form>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-8 md:px-10 md:py-10">
        <div className="mx-auto max-w-[1160px]">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
