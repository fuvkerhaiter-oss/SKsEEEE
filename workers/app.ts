import { Hono } from "hono";
import { createRequestHandler } from "react-router";
import { purgeOldAnalytics } from "../app/.server/analytics";
import { purgeOldScreenshots } from "../app/.server/subscribers";
import { announcePending } from "../app/.server/wishlist";
import { api, cleanupStaleUploads } from "./api";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

const app = new Hono<{ Bindings: Env }>();

/** Security headers on every response (CSP for pages is set in app/entry.server.tsx). */
app.use("*", async (c, next) => {
  await next();
  if (!import.meta.env.PROD) return;
  c.res = new Response(c.res.body, c.res); // make headers mutable (fetch/R2 responses are immutable)
  const h = c.res.headers;
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("X-Frame-Options", "DENY");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
});

app.get("/favicon.ico", (c) => c.redirect("/favicon.svg", 301));

// JSON / streaming endpoints (uploads, downloads, webhooks)
app.route("/api", api);

// Everything else is rendered by React Router (SSR)
app.all("*", (c) => requestHandler(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(cleanupStaleUploads());
    ctx.waitUntil(purgeOldAnalytics());
    ctx.waitUntil(purgeOldScreenshots());
    ctx.waitUntil(announcePending());
  },
} satisfies ExportedHandler<Env>;
