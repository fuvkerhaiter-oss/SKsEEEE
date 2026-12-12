import { env } from "cloudflare:workers";
import { adsConfig } from "~/.server/ads";

/** /ads.txt: tells ad buyers who may sell ads on this site. Required by AdSense. */
export function loader() {
  const { client } = adsConfig();
  const lines = [
    client && `google.com, ${client.replace("ca-", "")}, DIRECT, f08c47fec0942fa0`,
    ...String(env.ADS_TXT_EXTRA || "").split("|").map((l) => l.trim()),
  ].filter(Boolean);
  if (!lines.length) return new Response("Not found", { status: 404 });
  return new Response(lines.join("\n") + "\n", {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
