import { useEffect, useRef, useState } from "react";
import { data, Form, Link, redirect, useFetcher, useNavigation, useRevalidator } from "react-router";
import { env, waitUntil } from "cloudflare:workers";
import { ArrowLeft, Check, Download, ExternalLink, ImagePlus, Loader2, Play, Trash2, X } from "lucide-react";
import type { Route } from "./+types/skill-edit";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";
import { deleteObjects } from "~/.server/files";
import { announceLaunch } from "~/.server/wishlist";
import { StatusBadge } from "~/components/admin";
import { coverUrl, SkillFolder } from "~/components/SkillFolder";
import { YouTubePreview } from "~/components/YouTubePreview";
import { prepareImage } from "~/lib/image";
import { Uploader, type SkillMeta } from "~/components/Uploader";
import { accentKeys, accents } from "~/lib/accents";
import { cn, formatBytes, formatDate } from "~/lib/format";
import { site } from "~/lib/site";
import { parseYouTubeUrl } from "~/lib/youtube";

export async function loader({ params, request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const skill = await db.getSkillById(params.id);
  if (!skill) throw data("Not found", { status: 404 });
  const [versions, categories, orders] = await Promise.all([
    db.listVersions(skill.id),
    db.listCategories(),
    db.countOrdersForSkill(skill.id),
  ]);
  return {
    skill,
    versions: versions.map(({ manifest: _m, ...v }) => v),
    categories: categories.map((c) => c.category),
    orders,
    maxGb: env.MAX_UPLOAD_GB,
    youtubeChannel: env.YOUTUBE_CHANNEL || "",
  };
}

type FieldError = { error: string; field?: string };

export async function action({ params, request }: Route.ActionArgs) {
  await requireAdmin(request);
  const skill = await db.getSkillById(params.id);
  if (!skill) throw data("Not found", { status: 404 });
  const form = await request.formData();
  const intent = String(form.get("intent"));

  if (intent === "save") {
    const str = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);
    const title = str("title", 120) || "Untitled skill";
    const status = (["draft", "coming_soon", "published", "archived"].includes(str("status", 20)) ? str("status", 20) : "draft") as db.SkillStatus;
    const price = Math.round(Number(str("price", 12).replace(",", ".") || "0") * 100);
    if (!Number.isFinite(price) || price < 0)
      return { error: "Enter a price like 29 or 29.50, or 0 to make it free.", field: "price" } satisfies FieldError;
    if (price > 0 && price < 50)
      return { error: "Stripe can't charge less than 0.50. Use 0 for a free skill.", field: "price" } satisfies FieldError;
    const subPriceRaw = str("subscriber_price", 12).replace(",", ".");
    const subPrice = subPriceRaw === "" || price === 0 ? null : Math.round(Number(subPriceRaw) * 100);
    if (subPrice !== null && (!Number.isFinite(subPrice) || subPrice < 50))
      return { error: "Enter 0.50 or more (Stripe's minimum), or leave it empty to use the normal price.", field: "subscriber_price" } satisfies FieldError;
    if (subPrice !== null && subPrice > price)
      return { error: "The subscriber price can't be higher than the normal price.", field: "subscriber_price" } satisfies FieldError;
    if (status === "published" && !skill.current_version_id)
      return { error: "Upload the skill file before publishing.", field: "status" } satisfies FieldError;
    const rawVideo = str("preview_video_url", 300);
    const parsedVideo = rawVideo ? parseYouTubeUrl(rawVideo) : null;
    if (rawVideo && !parsedVideo)
      return { error: "Enter a valid YouTube video link (like https://youtube.com/watch?v=...) or leave it empty.", field: "preview_video_url" } satisfies FieldError;
    const slug = await db.uniqueSlug(str("slug", 80) || title, skill.id);
    await db.updateSkill(skill.id, {
      title,
      slug,
      tagline: str("tagline", 240),
      description: str("description", 50_000),
      category: str("category", 40) || "General",
      tags: str("tags", 300).split(",").map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12),
      price_cents: price,
      subscriber_price_cents: subPrice,
      accent: accentKeys.includes(str("accent", 20) as never) ? str("accent", 20) : "gold",
      glyph: skill.glyph,
      status,
      featured: form.get("featured") === "on",
      cover_position: (["top", "center", "bottom"].includes(str("cover_position", 10)) ? str("cover_position", 10) : skill.cover_position) as db.CoverPosition,
      cover_alt: form.has("cover_alt") ? str("cover_alt", 200) : skill.cover_alt,
      preview_video_url: parsedVideo ? parsedVideo.url : "",
    });
    const savedSkill = (await db.getSkillById(skill.id))!;
    // Going live: tell everyone on this skill's wishlist. Each person is emailed once.
    if (status === "published" && skill.status !== "published")
      waitUntil(announceLaunch(savedSkill, new URL(request.url).origin).catch((err) => console.error("wishlist emails failed", err)));
    return { ok: true, savedAt: Date.now(), savedSkill };
  }

  if (intent === "set-current") {
    await db.setCurrentVersion(skill.id, String(form.get("versionId")));
    return { ok: true };
  }

  if (intent === "delete-version") {
    const v = await db.getVersion(String(form.get("versionId")));
    if (!v || v.skill_id !== skill.id) return { error: "That version no longer exists." };
    if (v.id === skill.current_version_id) return { error: "Make another version live before deleting this one." };
    if (v.upload_id) await env.BUCKET.resumeMultipartUpload(v.file_key, v.upload_id).abort().catch(() => {});
    else await deleteObjects([v.file_key]);
    await db.deleteVersionRow(v.id);
    return { ok: true };
  }

  if (intent === "delete") {
    if ((await db.countOrdersForSkill(skill.id)) > 0)
      return { error: "This skill has buyers. Archive it instead so their links keep working." };
    await deleteObjects(await db.deleteSkill(skill.id));
    return redirect("/admin/skills");
  }
  return { error: "Unknown action." };
}

const bump = (v?: string) => {
  if (!v) return "1.0.0";
  const m = v.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? `${m[1]}.${Number(m[2]) + 1}.0` : v;
};

export default function SkillEdit({ loaderData, actionData }: Route.ComponentProps) {
  const { skill, versions, categories, orders, maxGb, youtubeChannel } = loaderData;
  const nav = useNavigation();
  const revalidator = useRevalidator();
  const saving = nav.state === "submitting" && nav.formData?.get("intent") === "save";

  const [f, setF] = useState(() => toForm(skill));
  // Re-sync only when switching skills or after a save. Background revalidation
  // (an upload finishing) never overwrites unsaved edits.
  useEffect(() => setF(toForm(skill)), [skill.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedSkill = actionData && "savedSkill" in actionData ? actionData.savedSkill : null;
  useEffect(() => {
    if (savedSkill) setF(toForm(savedSkill));
  }, [savedSkill]);
  const set = (k: keyof ReturnType<typeof toForm>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));

  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (actionData && "savedAt" in actionData) {
      setSaved(true);
      const t = setTimeout(() => setSaved(false), 2500);
      return () => clearTimeout(t);
    }
  }, [actionData]);

  const err = actionData && "error" in actionData ? (actionData as FieldError) : null;
  const fieldErr = (name: string) => (err?.field === name ? err.error : null);

  const onDetected = (meta: SkillMeta) => {
    setF((s) => ({
      ...s,
      title: s.title === "Untitled skill" && meta.name ? titleCase(meta.name) : s.title,
      slug: s.slug.startsWith("untitled-skill") && meta.name ? meta.name : s.slug,
      tagline: !s.tagline && meta.description ? meta.description.slice(0, 240) : s.tagline,
    }));
  };

  const cents = (v: string) => Math.round((Number(v.replace(",", ".")) || 0) * 100);
  const subscriberCents = youtubeChannel && f.subscriber_price.trim() ? cents(f.subscriber_price) : null;
  const twoPrices = subscriberCents !== null && subscriberCents > 0 && subscriberCents < cents(f.price);
  const preview = {
    slug: f.slug,
    title: f.title || "Untitled skill",
    tagline: f.tagline || "Your one-line description appears here.",
    category: f.category || "General",
    price_cents: twoPrices ? subscriberCents : cents(f.price),
    normal_price_cents: twoPrices ? cents(f.price) : null,
    accent: f.accent,
    cover_key: skill.cover_key,
    cover_position: f.cover_position,
    cover_alt: f.cover_alt,
    preview_video_url: f.preview_video_url,
    status: f.status,
    version: skill.version,
    size: skill.size,
  };
  const latest = versions.find((v) => v.status === "ready");
  const formRef = useRef<HTMLFormElement>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link to="/admin/skills" className="inline-flex min-h-11 items-center gap-2 text-[0.95rem] font-medium text-graphite hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" /> All skills
        </Link>
        <div className="flex items-center gap-3">
          <StatusBadge status={skill.status} />
          <Link to={`/skills/${skill.slug}`} target="_blank" className="btn btn-line btn-sm">
            <ExternalLink className="size-4" aria-hidden="true" /> {skill.status === "published" || skill.status === "coming_soon" ? "View in store" : "Preview"}
          </Link>
        </div>
      </div>
      <h1 className="mb-8 text-4xl font-bold">{f.title || "Untitled skill"}</h1>

      <div className="grid gap-8 xl:grid-cols-[1fr_380px]">
        <Form method="post" id="skill-form" ref={formRef} className="space-y-6" noValidate>
          <input type="hidden" name="intent" value="save" />

          <Section title="Skill file" description={`Drop the skill folder or a zip, up to ${maxGb} GB. Each upload becomes a new version and goes live when it finishes.`}>
            <Uploader skillId={skill.id} suggestedVersion={bump(latest?.version)} onDetected={onDetected} onComplete={() => revalidator.revalidate()} />
          </Section>

          <Section title="Listing" description="What buyers see in the catalog and on the skill page.">
            <div className="grid gap-5 md:grid-cols-2">
              <Field id="title" label="Name" className="md:col-span-2">
                <input id="title" name="title" value={f.title} onChange={set("title")} required className="input !text-lg font-semibold" />
              </Field>
              <Field id="tagline" label="One-line description" hint={`${f.tagline.length} of 240 characters`} className="md:col-span-2">
                <input id="tagline" name="tagline" value={f.tagline} onChange={set("tagline")} maxLength={240} className="input" />
              </Field>
              <Field id="category" label="Category" hint="Shown on the folder tab">
                <input id="category" name="category" value={f.category} onChange={set("category")} list="categories" className="input" />
                <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field id="price" label={`Price in ${site.currency.toUpperCase()}`} hint="0 makes it a free download" error={fieldErr("price")}>
                <input id="price" name="price" value={f.price} onChange={set("price")} inputMode="decimal" className="input tabular-nums" />
              </Field>
              <Field id="subscriber_price" label={`Subscriber price in ${site.currency.toUpperCase()}`} hint={youtubeChannel ? "Shown next to the normal price as “for subscribers only”. Empty = one price" : "Used once YOUTUBE_CHANNEL is set"} error={fieldErr("subscriber_price")}>
                <input id="subscriber_price" name="subscriber_price" value={f.subscriber_price} onChange={set("subscriber_price")} inputMode="decimal" className="input tabular-nums" />
              </Field>
              <Field id="slug" label="Web address" hint={`/skills/${f.slug || "…"}`}>
                <input id="slug" name="slug" value={f.slug} onChange={set("slug")} className="input" />
              </Field>
              <Field id="tags" label="Tags" hint="Separate with commas; used by search">
                <input id="tags" name="tags" value={f.tags} onChange={set("tags")} className="input" />
              </Field>
            </div>
          </Section>

          <Section title="Description" description="Markdown works: headings, lists, links, code blocks, tables and images.">
            <label htmlFor="description" className="sr-only">Description</label>
            <textarea id="description" name="description" value={f.description} onChange={set("description")} rows={14} className="input font-mono !text-[0.9rem]" />
          </Section>

          <PreviewVideoPanel
            value={f.preview_video_url}
            title={f.title || "Untitled skill"}
            defaultChannel={youtubeChannel}
            error={fieldErr("preview_video_url")}
            onChange={(v) => setF((s) => ({ ...s, preview_video_url: v }))}
          />

          <Section title="Folder color" description="The color of this skill's folder in the store.">
            <fieldset>
              <legend className="sr-only">Folder color</legend>
              <div className="flex flex-wrap gap-3">
                {accentKeys.map((k) => (
                  <label key={k} className="cursor-pointer">
                    <input type="radio" name="accent" value={k} checked={f.accent === k} onChange={set("accent")} className="peer sr-only" />
                    <span className="flex min-h-11 items-center gap-2 rounded-lg border border-rule-strong bg-paper px-3 text-[0.92rem] font-medium transition-colors peer-checked:border-ink peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:outline-2 peer-focus-visible:outline-link">
                      <span className="size-5 rounded-[4px] border border-black/10" style={{ background: accents[k].face }} aria-hidden="true" />
                      {accents[k].label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section title="Visibility">
            <fieldset>
              <legend className="field-label">Status</legend>
              <div className="grid max-w-xl grid-cols-2 gap-1 rounded-xl border border-rule-strong bg-desk p-1 sm:grid-cols-4">
                {([["draft", "Draft"], ["coming_soon", "Coming soon"], ["published", "Published"], ["archived", "Archived"]] as const).map(([s, label]) => (
                  <label key={s} className="cursor-pointer">
                    <input type="radio" name="status" value={s} checked={f.status === s} onChange={set("status")} className="peer sr-only" />
                    <span className="flex min-h-10 items-center justify-center rounded-lg text-[0.92rem] font-semibold text-graphite transition-colors peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-link">
                      {label}
                    </span>
                  </label>
                ))}
              </div>
              <p className="field-hint mt-2">Drafts are hidden. Coming soon shows the page with a wishlist, and publishing it later emails everyone on that list. Archived skills are hidden but buyers can still download them.</p>
              {fieldErr("status") && <p className="mt-2 text-[0.95rem] font-medium text-danger">{fieldErr("status")}</p>}
            </fieldset>
            <label className="mt-5 flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" name="featured" checked={f.featured} onChange={set("featured")} className="size-5 accent-[#1b1f3b]" />
              <span className="text-[0.97rem]">Put it first in the home page drawer</span>
            </label>
          </Section>

          <div className="sticky bottom-3 z-10 flex items-center justify-between gap-4 rounded-xl border border-rule-strong bg-paper px-4 py-2.5 shadow-[0_6px_20px_rgba(27,31,59,0.12)]">
            <p className="text-[0.95rem]" role="status" aria-live="polite">
              {err && !err.field ? (
                <span className="font-medium text-danger">{err.error}</span>
              ) : err ? (
                <span className="font-medium text-danger">Fix the highlighted field, then save.</span>
              ) : saved ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-ok"><Check className="size-4" aria-hidden="true" /> Changes saved</span>
              ) : (
                <span className="text-graphite">Changes go live when you save.</span>
              )}
            </p>
            <button className="btn btn-ink" disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Save changes
            </button>
          </div>
        </Form>

        <div className="space-y-6">
          <div>
            <p className="mb-3 font-semibold">How it looks in the store</p>
            <SkillFolder skill={preview} linked={false} previewSrc={previewSrc} />
          </div>

          <BackgroundPanel
            skill={skill}
            position={f.cover_position}
            alt={f.cover_alt}
            onPosition={(v) => setF((s) => ({ ...s, cover_position: v }))}
            onAlt={(v) => setF((s) => ({ ...s, cover_alt: v }))}
            onPreview={setPreviewSrc}
            onDone={() => revalidator.revalidate()}
          />

          {versions.length > 0 && (
            <Section title="Versions" description="Buyers always get the live version.">
              <ul className="-mx-1">
                {versions.map((v) => (
                  <VersionRow key={v.id} v={v} live={v.id === skill.current_version_id} />
                ))}
              </ul>
            </Section>
          )}

          <Section title="Delete skill">
            {orders > 0 ? (
              <p className="text-[0.95rem] text-graphite">
                {orders} {orders === 1 ? "person has" : "people have"} bought this skill, so it can't be deleted. Set it to archived to hide it;
                their links keep working.
              </p>
            ) : (
              <Form method="post" onSubmit={(e) => { if (!confirm("Delete this skill and all of its files? This can't be undone.")) e.preventDefault(); }}>
                <input type="hidden" name="intent" value="delete" />
                <p className="mb-4 text-[0.95rem] text-graphite">Removes the listing and every uploaded version. This can't be undone.</p>
                <button className="btn btn-danger btn-sm"><Trash2 className="size-4" aria-hidden="true" /> Delete skill and files</button>
              </Form>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}

function VersionRow({ v, live }: { v: Route.ComponentProps["loaderData"]["versions"][number]; live: boolean }) {
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  return (
    <li className={cn("flex items-center gap-2 border-b border-rule px-1 py-3 last:border-0", busy && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Version {v.version}</span>
          {live ? <span className="text-sm font-semibold text-ok">Live</span> : v.status !== "ready" && <StatusBadge status={v.status} />}
        </p>
        <p className="truncate text-sm text-graphite">
          {formatBytes(v.size)}{v.file_count ? `, ${v.file_count} files` : ""}, {formatDate(v.created_at)}
        </p>
        {fetcher.data && "error" in fetcher.data && <p className="text-sm font-medium text-danger">{fetcher.data.error}</p>}
      </div>
      {v.status === "ready" && (
        <a href={`/api/admin/versions/${v.id}/download`} className="grid size-11 place-items-center rounded-lg text-graphite hover:bg-desk hover:text-ink" aria-label={`Download version ${v.version}`}>
          <Download className="size-4" aria-hidden="true" />
        </a>
      )}
      {!live && v.status === "ready" && (
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="set-current" />
          <input type="hidden" name="versionId" value={v.id} />
          <button className="btn btn-line btn-sm">Make live</button>
        </fetcher.Form>
      )}
      {!live && (
        <fetcher.Form method="post" onSubmit={(e) => { if (!confirm(`Delete version ${v.version}? This can't be undone.`)) e.preventDefault(); }}>
          <input type="hidden" name="intent" value="delete-version" />
          <input type="hidden" name="versionId" value={v.id} />
          <button className="grid size-11 place-items-center rounded-lg text-graphite hover:bg-[#f8e6e2] hover:text-danger" aria-label={`Delete version ${v.version}`}>
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </fetcher.Form>
      )}
    </li>
  );
}

function BackgroundPanel({
  skill,
  position,
  alt,
  onPosition,
  onAlt,
  onPreview,
  onDone,
}: {
  skill: { id: string; cover_key: string | null; accent: string };
  position: string;
  alt: string;
  onPosition: (v: string) => void;
  onAlt: (v: string) => void;
  onPreview: (url: string | null) => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = local ?? (skill.cover_key ? coverUrl(skill.cover_key) : null);

  const upload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setErr("Choose an image file: JPG, PNG, WebP, AVIF or GIF.");
    setErr(null);
    setBusy(true);
    const url = URL.createObjectURL(file);
    setLocal(url);
    onPreview(url);
    try {
      const blob = await prepareImage(file);
      const res = await fetch(`/api/admin/skills/${skill.id}/cover`, { method: "PUT", body: blob, headers: { "content-type": blob.type || file.type } });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The image didn't upload. Try again.");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setLocal(null);
      onPreview(null);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = async () => {
    setBusy(true);
    await fetch(`/api/admin/skills/${skill.id}/cover`, { method: "DELETE" });
    setLocal(null);
    onPreview(null);
    setBusy(false);
    onDone();
  };

  return (
    <Section title="Background image" description="Shows buyers at a glance what the skill makes. It sits behind the folder in the catalog and across the top of the skill page.">
      {shown ? (
        <div className="relative overflow-hidden rounded-lg border border-rule">
          <img src={shown} alt="" className="aspect-[16/10] w-full object-cover" style={{ objectPosition: positions.find((p) => p[0] === position)?.[2] }} />
          {busy && (
            <div className="absolute inset-0 grid place-items-center bg-ink/55 text-white">
              <span className="inline-flex items-center gap-2 font-medium"><Loader2 className="size-5 animate-spin" aria-hidden="true" /> Uploading</span>
            </div>
          )}
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(e.dataTransfer.files[0]);
          }}
          className={cn("grid aspect-[16/10] place-items-center rounded-lg border-2 border-dashed px-4 text-center", drag ? "border-link bg-[#e8eef9]" : "border-rule-strong bg-desk")}
        >
          <div>
            <ImagePlus className="mx-auto size-7 text-graphite" aria-hidden="true" />
            <p className="mt-2 font-semibold">Drop an image here</p>
            <p className="text-sm text-graphite">A screenshot of the result works best</p>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => input.current?.click()} className="btn btn-line btn-sm" disabled={busy}>
          <ImagePlus className="size-4" aria-hidden="true" /> {shown ? "Replace image" : "Choose image"}
        </button>
        {skill.cover_key && !busy && (
          <button type="button" onClick={remove} className="btn btn-line btn-sm">Remove image</button>
        )}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" hidden onChange={(e) => upload(e.target.files?.[0])} />
      <p className="field-hint mt-2">Any photo size works; it's resized to 2400px wide before upload. Uploading saves it right away.</p>
      {err && <p role="alert" className="mt-2 text-[0.95rem] font-medium text-danger">{err}</p>}

      {shown && (
        <div className="mt-5 space-y-5 border-t border-rule pt-5">
          <fieldset>
            <legend className="field-label">Keep in view when cropped</legend>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-rule-strong bg-desk p-1">
              {positions.map(([value, label]) => (
                <label key={value} className="cursor-pointer">
                  <input type="radio" form="skill-form" name="cover_position" value={value} checked={position === value} onChange={() => onPosition(value)} className="peer sr-only" />
                  <span className="flex min-h-10 items-center justify-center rounded-lg text-[0.92rem] font-semibold text-graphite transition-colors peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-link">
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="cover_alt" className="field-label">Describe the image</label>
            <input id="cover_alt" form="skill-form" name="cover_alt" value={alt} onChange={(e) => onAlt(e.target.value)} maxLength={200} className="input" />
            <p className="field-hint mt-1.5">Read aloud to people using screen readers, e.g. “Storyboard frames from a product launch video”.</p>
          </div>
          <p className="text-sm text-graphite">Position and description are saved with Save changes.</p>
        </div>
      )}
    </Section>
  );
}

const positions = [
  ["top", "Top", "50% 15%"],
  ["center", "Middle", "50% 50%"],
  ["bottom", "Bottom", "50% 85%"],
] as const;

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="panel p-5 md:p-6">
      <h2 className="text-xl font-bold">{title}</h2>
      {description && <p className="mt-1 text-[0.95rem] text-graphite">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Field({ id, label, hint, error, className, children }: { id: string; label: string; hint?: string; error?: string | null; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">{label}</label>
      <div className={error ? "[&_.input]:border-danger" : undefined}>{children}</div>
      {error ? <p className="mt-1.5 text-[0.9rem] font-medium text-danger">{error}</p> : hint ? <p className="field-hint mt-1.5">{hint}</p> : null}
    </div>
  );
}

function PreviewVideoPanel({
  value,
  title,
  defaultChannel,
  error,
  onChange,
}: {
  value: string;
  title: string;
  defaultChannel: string;
  error: string | null;
  onChange: (v: string) => void;
}) {
  const parsed = parseYouTubeUrl(value);
  const [channelQuery, setChannelQuery] = useState(defaultChannel);
  const [loadingChannel, setLoadingChannel] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [channelInfo, setChannelInfo] = useState<{
    channelTitle: string;
    videos: { id: string; title: string; url: string; thumbnailUrl: string; published: string }[];
  } | null>(null);

  useEffect(() => {
    if (defaultChannel) return;
    try {
      const saved = localStorage.getItem("sv_youtube_channel");
      if (saved) setChannelQuery(saved);
    } catch {}
  }, [defaultChannel]);

  const loadChannel = async () => {
    const q = channelQuery.trim();
    if (!q) {
      setChannelError("Enter your YouTube channel link, @handle, or UC... channel ID.");
      return;
    }
    setChannelError(null);
    setLoadingChannel(true);
    try {
      const res = await fetch(`/api/admin/youtube/channel?q=${encodeURIComponent(q)}`);
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        channelTitle?: string;
        videos?: { id: string; title: string; url: string; thumbnailUrl: string; published: string }[];
      };
      if (!res.ok) throw new Error(body.error || "Could not load channel videos.");
      setChannelInfo({ channelTitle: body.channelTitle || "YouTube channel", videos: body.videos || [] });
      try {
        localStorage.setItem("sv_youtube_channel", q);
      } catch {}
    } catch (e) {
      setChannelError((e as Error).message);
    } finally {
      setLoadingChannel(false);
    }
  };

  return (
    <Section
      title="Preview video"
      description="Add a video from your YouTube channel. It shows automatically on the skill page for customers."
    >
      <Field
        id="preview_video_url"
        label="YouTube video link"
        hint="Paste a watch, Shorts, or share link (or a video ID). Leave empty to remove."
        error={error}
      >
        <div className="flex gap-2">
          <input
            id="preview_video_url"
            name="preview_video_url"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=..."
            className="input"
          />
          {value.trim() && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="btn btn-line shrink-0 px-3"
              aria-label="Clear preview video"
            >
              <X className="size-4" aria-hidden="true" /> Clear
            </button>
          )}
        </div>
      </Field>

      {parsed ? (
        <div className="mt-5 space-y-2">
          <p className="text-sm font-medium text-graphite">Customer preview</p>
          <YouTubePreview url={value} title={title} />
        </div>
      ) : value.trim() ? (
        <p className="mt-3 text-sm font-medium text-warn">
          That link isn&apos;t recognized as a YouTube video yet. Check the URL before saving.
        </p>
      ) : null}

      <details className="mt-5 rounded-xl border border-rule bg-desk/50 p-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold text-ink [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <Play className="size-4 text-graphite" aria-hidden="true" />
            Pick from your YouTube channel
          </span>
          <span className="text-sm font-normal text-graphite">Latest uploads</span>
        </summary>
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="yt_channel_query" className="field-label">Channel link, @handle, or ID</label>
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <input
                id="yt_channel_query"
                type="text"
                value={channelQuery}
                onChange={(e) => setChannelQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    loadChannel();
                  }
                }}
                placeholder="@yourchannel or https://www.youtube.com/@yourchannel"
                className="input"
              />
              <button type="button" onClick={loadChannel} disabled={loadingChannel} className="btn btn-line shrink-0">
                {loadingChannel && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {loadingChannel ? "Loading" : "Load videos"}
              </button>
            </div>
            <p className="field-hint mt-1.5">Your channel handle is remembered in this browser for next time.</p>
            {channelError && <p role="alert" className="mt-2 text-sm font-medium text-danger">{channelError}</p>}
          </div>

          {channelInfo && (
            <div>
              <p className="mb-2.5 text-sm font-semibold text-graphite">
                {channelInfo.channelTitle} ({channelInfo.videos.length} recent {channelInfo.videos.length === 1 ? "video" : "videos"})
              </p>
              {channelInfo.videos.length === 0 ? (
                <p className="text-sm text-graphite">No public videos found on this channel yet.</p>
              ) : (
                <div className="grid max-h-80 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {channelInfo.videos.map((v) => {
                    const selected = parsed?.id === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => onChange(v.url)}
                        className={cn(
                          "flex min-h-11 items-center gap-3 rounded-lg border bg-paper p-2 text-left transition-colors hover:border-ink",
                          selected ? "border-ink ring-2 ring-ink" : "border-rule",
                        )}
                      >
                        <img
                          src={v.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          className="aspect-video w-24 shrink-0 rounded-[5px] bg-ink object-cover"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 block text-sm font-semibold leading-snug text-ink">{v.title}</span>
                          {v.published && (
                            <span className="mt-1 block text-xs text-graphite">
                              {formatDate(new Date(v.published).getTime())}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </details>
    </Section>
  );
}

function toForm(s: Route.ComponentProps["loaderData"]["skill"]) {
  return {
    title: s.title,
    slug: s.slug,
    tagline: s.tagline,
    description: s.description,
    category: s.category,
    tags: s.tags.join(", "),
    price: (s.price_cents / 100).toString(),
    subscriber_price: s.subscriber_price_cents == null ? "" : (s.subscriber_price_cents / 100).toString(),
    accent: s.accent,
    cover_position: s.cover_position as string,
    cover_alt: s.cover_alt,
    preview_video_url: s.preview_video_url ?? "",
    status: s.status as string,
    featured: s.featured,
  };
}

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
