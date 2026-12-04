import { env } from "cloudflare:workers";

/**
 * Streams an R2 object to the client without ever buffering it in the Worker.
 * Supports HTTP Range requests, so browsers and download managers can resume
 * interrupted downloads of very large skills.
 */
export async function streamObject(
  request: Request,
  key: string,
  fileName: string,
  onFullDownload?: () => void,
): Promise<Response> {
  const hasRange = request.headers.has("range");
  const obj = await env.BUCKET.get(key, hasRange ? { range: request.headers } : undefined);
  if (!obj) return new Response("File not found", { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, no-store");
  headers.set("x-robots-tag", "noindex");
  const ascii = fileName.replace(/[^\x20-\x7e]|"/g, "_");
  headers.set("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  if (!headers.has("content-type")) headers.set("content-type", "application/octet-stream");

  let status = 200;
  let start = 0;
  let end = obj.size - 1;
  if (hasRange && obj.range) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number };
    if (r.suffix !== undefined) {
      start = Math.max(0, obj.size - r.suffix);
    } else {
      start = r.offset ?? 0;
      if (r.length !== undefined) end = start + r.length - 1;
    }
    status = 206;
    headers.set("content-range", `bytes ${start}-${end}/${obj.size}`);
  }
  headers.set("content-length", String(end - start + 1));
  if (start === 0) onFullDownload?.();

  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(obj.body, { status, headers });
}

export async function deleteObjects(keys: string[]) {
  for (let i = 0; i < keys.length; i += 1000) await env.BUCKET.delete(keys.slice(i, i + 1000));
}
