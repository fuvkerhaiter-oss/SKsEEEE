import { useState } from "react";
import { Outlet, useLocation, useRouteLoaderData } from "react-router";
import type { Route } from "./+types/site-layout";
import { turnstileSiteKey } from "~/.server/guard";
import { channel, currentRequest, isBrowsing, newApproval } from "~/.server/subscribers";
import { ApprovedNotice, EntryGate, type Gate } from "~/components/Access";
import { AdsPaused } from "~/components/Ads";
import { Analytics } from "~/components/Analytics";
import { NavProgress } from "~/components/NavProgress";
import { SiteFooter, SiteHeader } from "~/components/SiteChrome";

export async function loader({ request }: Route.LoaderArgs): Promise<{ gate: Gate | null }> {
  const ch = channel();
  if (!ch) return { gate: null };
  const r = await currentRequest(request);
  return {
    gate: {
      channel: ch,
      status: r?.status ?? "none",
      note: r?.note ?? "",
      browsing: isBrowsing(request),
      newApproval: newApproval(request, r),
      turnstileKey: turnstileSiteKey(),
    },
  };
}

/** The entry covers the shop only; legal pages, purchases and /subscribe itself stay reachable. */
const SHOP = /^\/(skills(\/[^/]+)?\/?)?$/;

export default function SiteLayout({ loaderData }: Route.ComponentProps) {
  const { gate } = loaderData;
  const { pathname } = useLocation();
  const [browsing, setBrowsing] = useState(false);
  const page = useRouteLoaderData("routes/skill") as { skill?: { status: string } } | undefined;
  // Anyone may join the wishlist of a coming-soon skill, so that page has no entry in front of it.
  const comingSoon = page?.skill?.status === "coming_soon";
  const entry = gate && gate.status === "none" && !gate.browsing && !browsing && SHOP.test(pathname) && !comingSoon;
  return (
    <>
      <a href="#content" className="sr-only z-50 rounded-lg bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <Analytics />
      <NavProgress />
      {entry && <EntryGate gate={gate} onBrowse={() => setBrowsing(true)} />}
      <AdsPaused value={Boolean(entry)}>
        <div inert={entry ? true : undefined}>
          <SiteHeader />
          {gate && <ApprovedNotice gate={gate} />}
          <div id="content">
            <Outlet />
          </div>
          <SiteFooter />
        </div>
      </AdsPaused>
    </>
  );
}
