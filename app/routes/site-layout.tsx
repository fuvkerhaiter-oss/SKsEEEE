import { Outlet } from "react-router";
import { NavProgress } from "~/components/NavProgress";
import { SiteFooter, SiteHeader } from "~/components/SiteChrome";

export default function SiteLayout() {
  return (
    <>
      <a href="#content" className="sr-only z-50 rounded-lg bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <NavProgress />
      <SiteHeader />
      <div id="content">
        <Outlet />
      </div>
      <SiteFooter />
    </>
  );
}
