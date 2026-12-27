import type { Route } from "./+types/sitemap";
import * as db from "~/.server/db";

export async function loader({ request }: Route.LoaderArgs) {
  const origin = new URL(request.url).origin;
  const [published, soon] = await Promise.all([db.listPublishedSkills({ limit: 1000 }), db.listComingSoon(100)]);
  const skills = [...published, ...soon];
  const urls = [`${origin}/`, `${origin}/skills`, ...skills.map((s) => `${origin}/skills/${s.slug}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}
</urlset>`;
  return new Response(xml, { headers: { "content-type": "application/xml", "cache-control": "public, max-age=3600" } });
}
