import { useContext, useEffect } from "react";
import { isRouteErrorResponse, Link, Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { NonceContext } from "./lib/nonce";
import type { Route } from "./+types/root";
import { site } from "./lib/site";
import { adsConfig } from "./.server/ads";
import { AdSenseHead } from "./components/Ads";
import "./app.css";

export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Funnel+Display:wght@500..800&family=Funnel+Sans:ital,wght@0,400..700;1,400&display=swap",
  },
];

export function loader() {
  return { ads: adsConfig() };
}

/** Ad settings only change on deploy, so skip refetching them on every navigation. */
export const shouldRevalidate = () => false;

export const meta: Route.MetaFunction = () => [
  { title: `${site.name} · ${site.tagline}` },
  { name: "description", content: site.description },
  { name: "theme-color", content: "#eceef1" },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const nonce = useContext(NonceContext);
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
        <AdSenseHead />
      </head>
      <body>
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  useEffect(() => {
    (window as { __svHydrated?: boolean }).__svHydrated = true;
  }, []);
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let details = "The page failed to load. Try again, or go back to the catalog.";
  let stack: string | undefined;
  if (isRouteErrorResponse(error)) {
    title = error.status === 404 ? "This page doesn't exist" : `Error ${error.status}`;
    details = error.status === 404 ? "The link may be old, or the skill was removed." : error.statusText || details;
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }
  return (
    <main className="wrap grid min-h-dvh content-center py-20">
      <h1 className="max-w-2xl text-5xl font-bold md:text-6xl">{title}</h1>
      <p className="mt-4 max-w-xl text-lg text-graphite">{details}</p>
      <div className="mt-8">
        <Link to="/skills" className="btn btn-ink">Go to the catalog</Link>
      </div>
      {stack && <pre className="mt-10 max-w-4xl overflow-x-auto text-xs text-graphite">{stack}</pre>}
    </main>
  );
}
