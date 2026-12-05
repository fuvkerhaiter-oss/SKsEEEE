import { useState } from "react";
import { Form, Link, useNavigation, useSubmit } from "react-router";
import { FileSearch, Loader2 } from "lucide-react";
import type { Route } from "./+types/trace";
import { requireAdmin } from "~/.server/auth";
import { ordersByLicenseCodes } from "~/.server/download-access";
import { PageHeader } from "~/components/admin";
import { formatDate } from "~/lib/format";
import { findLicenseCodes } from "~/lib/license-mark";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const codes = findLicenseCodes(String(form.get("codes") ?? "") + "\n" + String(form.get("text") ?? ""));
  return { codes, orders: await ordersByLicenseCodes(codes) };
}

const TEXT_FILE = /\.(md|markdown|txt|py|sh|bash|zsh|ya?ml|toml|r|ps1|pl|m?js|cjs|ts|tsx|jsx|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|css|scss|less|sql|lua|html?|xml)$/i;

/** Reads every small text file inside a zip, in the browser, and returns it as one string. */
async function zipText(file: File) {
  const buf = new DataView(await file.arrayBuffer());
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--)
    if (buf.getUint32(i, true) === 0x06054b50) (eocd = i), (i = -1);
  if (eocd < 0) throw new Error("Not a zip file");
  const decoder = new TextDecoder();
  let text = decoder.decode(new Uint8Array(buf.buffer, eocd + 22, buf.getUint16(eocd + 20, true))); // zip comment
  let p = buf.getUint32(eocd + 16, true);
  for (let n = 0; n < 5000 && p + 46 <= buf.byteLength && buf.getUint32(p, true) === 0x02014b50; n++) {
    const method = buf.getUint16(p + 10, true);
    const comp = buf.getUint32(p + 20, true);
    const nameLen = buf.getUint16(p + 28, true);
    const next = p + 46 + nameLen + buf.getUint16(p + 30, true) + buf.getUint16(p + 32, true);
    const name = decoder.decode(new Uint8Array(buf.buffer, p + 46, nameLen));
    const off = buf.getUint32(p + 42, true);
    if (TEXT_FILE.test(name) && comp < 5_000_000 && off + 30 < buf.byteLength) {
      const start = off + 30 + buf.getUint16(off + 26, true) + buf.getUint16(off + 28, true);
      const raw = new Blob([new Uint8Array(buf.buffer, start, comp)]);
      try {
        text += "\n" + (method === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : await raw.text());
      } catch {}
    }
    p = next;
  }
  return text;
}

export default function Trace({ actionData }: Route.ComponentProps) {
  const submit = useSubmit();
  const busy = useNavigation().state !== "idle";
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const text = /\.(zip|skill)$/i.test(file.name) ? await zipText(file) : await file.text();
      // Only the IDs found are sent, never the file itself.
      submit({ codes: findLicenseCodes(text).join("\n") }, { method: "post" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that file");
    } finally {
      setReading(false);
      e.target.value = "";
    }
  }

  return (
    <>
      <PageHeader title="Trace a leak" subtitle="Found one of your skills shared somewhere? Find out which order it came from." />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel p-6">
          <h2 className="text-xl font-bold">Check a file</h2>
          <p className="mt-1 text-graphite">A zip, SKILL.md or any file from the skill. It's read in your browser; only the IDs found are sent.</p>
          <label className="btn btn-ink mt-5 cursor-pointer">
            {reading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <FileSearch className="size-4" aria-hidden="true" />} Choose file
            <input type="file" className="sr-only" onChange={onFile} />
          </label>
          {error && <p role="alert" className="mt-3 font-medium text-danger">{error}</p>}
        </section>
        <section className="panel p-6">
          <h2 className="text-xl font-bold">Or paste text</h2>
          <Form method="post" className="mt-3">
            <label htmlFor="text" className="field-label">Text copied from the leaked skill (hidden marks are kept when you copy)</label>
            <textarea id="text" name="text" rows={5} className="input" />
            <button className="btn btn-ink mt-3" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Find buyer
            </button>
          </Form>
        </section>
      </div>

      {actionData && (
        <section className="panel mt-6 p-6" aria-live="polite">
          {actionData.codes.length === 0 ? (
            <p className="text-lg">No licence IDs found. The marks may have been removed, or this copy didn't come from a paid download.</p>
          ) : (
            <>
              <h2 className="text-xl font-bold">Found {actionData.codes.join(", ")}</h2>
              {actionData.orders.length === 0 && <p className="mt-2 text-graphite">No order has this licence ID.</p>}
              <ul className="mt-4 divide-y divide-rule">
                {actionData.orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-semibold">{o.title} · order {o.ref}</p>
                      <p className="text-graphite">{o.email || "No email"} · bought {formatDate(o.created_at)} · {o.status}</p>
                    </div>
                    <Link to={`/admin/orders?q=${encodeURIComponent(o.code)}`} className="btn btn-ink">Open order</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </>
  );
}
