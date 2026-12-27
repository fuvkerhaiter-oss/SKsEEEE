import { type RouteConfig, index, layout, prefix, route } from "@react-router/dev/routes";

export default [
  layout("routes/site-layout.tsx", [
    index("routes/home.tsx"),
    route("skills", "routes/skills.tsx"),
    route("skills/:slug", "routes/skill.tsx"),
    route("access/:token", "routes/access.tsx"),
    route("success", "routes/success.tsx"),
    route("recover", "routes/recover.tsx"),
    route("subscribe", "routes/subscribe.tsx"),
    route("subscribe/open/:token", "routes/subscribe-open.tsx"),
    route("wishlist/remove/:token", "routes/wishlist-remove.tsx"),
    route("terms", "routes/legal.tsx", { id: "legal-terms" }),
    route("privacy", "routes/legal.tsx", { id: "legal-privacy" }),
    route("refunds", "routes/legal.tsx", { id: "legal-refunds" }),
  ]),
  route("sitemap.xml", "routes/sitemap.ts"),
  route("robots.txt", "routes/robots.ts"),
  route("ads.txt", "routes/ads-txt.ts"),
  route("admin/login", "routes/admin/login.tsx"),
  route("admin/logout", "routes/admin/logout.ts"),
  ...prefix("admin", [
    layout("routes/admin/layout.tsx", [
      index("routes/admin/dashboard.tsx"),
      route("skills", "routes/admin/skills.tsx"),
      route("skills/new", "routes/admin/skill-new.ts"),
      route("skills/:id", "routes/admin/skill-edit.tsx"),
      route("subscribers", "routes/admin/subscribers.tsx"),
      route("wishlist", "routes/admin/wishlist.tsx"),
      route("orders", "routes/admin/orders.tsx"),
      route("trace", "routes/admin/trace.tsx"),
      route("reviews", "routes/admin/reviews.tsx"),
      route("visitors", "routes/admin/visitors.tsx"),
      route("visitors/:id", "routes/admin/visitor-journey.ts"),
    ]),
  ]),
] satisfies RouteConfig;
