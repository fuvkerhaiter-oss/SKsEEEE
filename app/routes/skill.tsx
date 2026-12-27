import { data, Form, Link, redirect, useNavigation } from "react-router";
import { marked } from "marked";
import { ChevronRight, Download, Loader2, Lock } from "lucide-react";
import type { Route } from "./+types/skill";
import * as db from "~/.server/db";
import { isAdmin } from "~/.server/auth";
import { createCheckoutSession, stripeEnabled } from "~/.server/stripe";
import { accessFor } from "~/.server/subscribers";
import { joinWishlist } from "~/.server/wishlist";
import { allow, isHoneypotFilled, turnstileSiteKey, verifyHuman } from "~/.server/guard";
import { notifyOwner } from "~/.server/email";
import { publishedReviews, ratingDistribution, readReviewForm, savePublicReview } from "~/.server/reviews";
import { clientIp } from "~/.server/util";
import { trackEvent } from "~/.server/analytics";
import { waitUntil } from "cloudflare:workers";
import { RatingSummary, ReviewForm, ReviewList, Stars } from "~/components/Reviews";
import { LockedPanel, SubscriberOffer, useGate } from "~/components/Access";
import { AdSlot, CarbonAd } from "~/components/Ads";
import { FileTree } from "~/components/FileTree";
import { PanelPrice, priceText } from "~/components/Price";
import { coverUrl, FolderBackground } from "~/components/SkillFolder";
import { WishlistForm } from "~/components/Wishlist";
import { YouTubePreview } from "~/components/YouTubePreview";
import { folderStyle } from "~/lib/accents";
import { cn, formatBytes, formatDate, formatPrice } from "~/lib/format";
import { site } from "~/lib/site";
import { parseYouTubeUrl } from "~/lib/youtube";

export async function loader({ params, request }: Route.LoaderArgs) {
  const skill = await db.getSkillBySlug(params.slug);
  const visible = skill?.status === "published" || skill?.status === "coming_soon";
  const preview = skill && !visible && (await isAdmin(request));
  if (!skill || (!visible && !preview)) throw data("Not found", { status: 404 });
  // Files of a coming-soon skill stay private until it's published, even when already uploaded.
  const versions = skill.status === "coming_soon" ? [] : await db.listReadyVersions(skill.id);
  const current = versions.find((v) => v.id === skill.current_version_id);
  let manifest: [string, number][] = [];
  try {
    manifest = current?.manifest ? JSON.parse(current.manifest) : [];
  } catch {}
  const [html, reviews, dist] = await Promise.all([
    marked.parse(skill.description || "", { gfm: true }),
    publishedReviews(skill.id),
    ratingDistribution(skill.id),
  ]);
  return {
    origin: new URL(request.url).origin,
    reviews,
    dist,
    turnstileKey: turnstileSiteKey(),
    skill,
    preview: Boolean(preview),
    manifest,
    versions: versions.map((v) => ({ id: v.id, version: v.version, changelog: v.changelog, created_at: v.created_at, size: v.size })),
    html: html.replace(/<script[\s\S]*?<\/script>/gi, ""),
    checkoutReady: stripeEnabled(),
    canceled: new URL(request.url).searchParams.has("canceled"),
  };
}

export async function action({ params, request }: Route.ActionArgs) {
  const skill = await db.getSkillBySlug(params.slug);
  if (!skill) throw data("Not found", { status: 404 });
  const form = await request.formData();
  const ip = clientIp(request);

  if (form.get("intent") === "wishlist") {
    const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { wishError: "Enter your email, like name@example.com." };
    if (skill.status === "published") return { wishError: "This skill is already out. Reload the page to get it." };
    if (skill.status !== "coming_soon") throw data("Not found", { status: 404 });
    if (isHoneypotFilled(form)) return { wished: email };
    if (!(await verifyHuman(form, request))) return { wishError: "Please complete the check below, then try again." };
    if (!(await allow(`wish:${ip}`, 20, 3_600_000))) return { wishError: "Too many tries from your connection. Try again in an hour." };
    await joinWishlist(skill.id, email);
    return { wished: email };
  }

  if (skill.status !== "published" || !skill.current_version_id) throw data("Not found", { status: 404 });

  if (form.get("intent") === "review") {
    // Paid skills are reviewed by verified buyers from their download page only.
    if (skill.price_cents > 0) return { reviewErrors: { form: "Reviews for paid skills come from buyers, on their download page." } };
    const { rating, name, body, errors } = readReviewForm(form);
    const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter your email, like name@example.com.";
    if (Object.keys(errors).length) return { reviewErrors: errors };
    if (isHoneypotFilled(form)) return { reviewSaved: "pending" as const };
    if (!(await verifyHuman(form, request))) return { reviewErrors: { form: "Please complete the check above, then post again." } };
    if (!(await allow(`review:${ip}`, 5, 3_600_000))) return { reviewErrors: { form: "You've posted several reviews in a short time. Try again in an hour." } };
    await savePublicReview({ skillId: skill.id, email, name, rating, body });
    waitUntil(trackEvent(request, "review", { label: skill.title, ref: skill.slug, value: rating }));
    await notifyOwner(`Review waiting for approval: ${skill.title}`, [`${name} rated ${skill.title} ${rating}/5.`, body || "(no text)", `Approve it in the studio: ${new URL(request.url).origin}/admin/reviews`]);
    return { reviewSaved: "pending" as const };
  }

  if (skill.price_cents === 0) return redirect(`/api/download/free/${skill.slug}`);
  // Anyone may buy. Only the server decides who gets the subscriber price.
  const access = await accessFor(request);
  const price = db.priceFor(skill, access.open);
  if (Number(form.get("shown")) !== price)
    return { error: `Your price for this skill is now ${formatPrice(price)}. Check it, then press Buy again.` };
  if (!stripeEnabled()) return { error: "Payments aren't set up yet, so this skill can't be bought right now." };
  if (form.get("consent") !== "on") return { error: "Tick the box to confirm you want the download right away." };
  if (!(await allow(`checkout:${ip}`, 20, 3_600_000))) return { error: "Too many checkout attempts. Try again in an hour." };
  // Approved subscribers pay with the address that was approved.
  const email = access.email ?? String(form.get("email") ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right. Check it, or leave it empty." };
  try {
    const checkoutUrl = await createCheckoutSession({ ...skill, price_cents: price }, new URL(request.url).origin, email || undefined);
    waitUntil(trackEvent(request, "checkout", { label: skill.title, ref: skill.slug, value: price }));
    return redirect(checkoutUrl);
  } catch (e) {
    console.error(e);
    return { error: "Checkout couldn't start. Try again in a minute." };
  }
}

export const meta: Route.MetaFunction = ({ loaderData }) => {
  if (!loaderData) return [{ title: `Not found · ${site.name}` }];
  const s = loaderData.skill;
  const video = parseYouTubeUrl(s.preview_video_url);
  const ogImage = s.cover_key ? `${loaderData.origin}${coverUrl(s.cover_key)}` : video?.thumbnailUrl;
  return [
    { title: `${s.title} · ${site.name}` },
    { name: "description", content: s.tagline },
    { property: "og:title", content: s.title },
    { property: "og:description", content: s.tagline },
    { property: "og:type", content: "product" },
    { property: "og:url", content: `${loaderData.origin}/skills/${s.slug}` },
    ...(ogImage ? [{ property: "og:image", content: ogImage }] : []),
    ...(video ? [{ property: "og:video", content: video.embedUrl }] : []),
    { name: "twitter:card", content: ogImage ? "summary_large_image" : "summary" },
    { tagName: "link", rel: "canonical", href: `${loaderData.origin}/skills/${s.slug}` },
    {
      "script:ld+json": {
        "@context": "https://schema.org",
        "@type": "Product",
        name: s.title,
        description: s.tagline,
        category: s.category,
        ...(ogImage ? { image: ogImage } : {}),
        brand: { "@type": "Brand", name: site.name },
        ...(s.status === "coming_soon"
          ? {}
          : {
              offers: {
                "@type": "Offer",
                price: (s.price_cents / 100).toFixed(2),
                priceCurrency: site.currency.toUpperCase(),
                availability: "https://schema.org/InStock",
                url: `${loaderData.origin}/skills/${s.slug}`,
              },
            }),
        ...(s.rating_count > 0
          ? { aggregateRating: { "@type": "AggregateRating", ratingValue: s.rating_avg.toFixed(1), reviewCount: s.rating_count } }
          : {}),
      },
    },
  ];
};

export default function SkillPage({ loaderData, actionData }: Route.ComponentProps) {
  const { skill, versions, html, checkoutReady, canceled, preview, manifest, reviews, dist, turnstileKey } = loaderData;
  const free = skill.price_cents === 0;
  const comingSoon = skill.status === "coming_soon";
  const gate = useGate();
  const subscriber = gate?.status === "approved";
  // Free skills are the subscribers' extra; paid ones are open to everyone at the normal price.
  const locked = gate !== null && !subscriber && free;
  const price = subscriber ? (skill.subscriber_price_cents ?? skill.price_cents) : skill.price_cents;
  const available = Boolean(skill.current_version_id && skill.version);
  const previewVideo = parseYouTubeUrl(skill.preview_video_url);
  const nav = useNavigation();
  const busy = nav.state !== "idle" && nav.formMethod === "POST";
  const error = actionData && "error" in actionData ? (actionData.error as string) : null;

  return (
    <main className="wrap pt-8">
      {preview && (
        <p className="mb-6 rounded-lg border border-[#e2c98f] bg-[#fbf3df] px-4 py-3 text-[0.95rem] text-warn">
          Preview: this skill is a {skill.status} and only you can see it.
        </p>
      )}
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[0.95rem] text-graphite">
        <Link to="/skills" viewTransition className="inline-flex min-h-11 items-center hover:text-ink hover:underline">Catalog</Link>
        <ChevronRight className="size-4" aria-hidden="true" />
        <Link to={`/skills?category=${encodeURIComponent(skill.category)}`} viewTransition className="inline-flex min-h-11 items-center hover:text-ink hover:underline">
          {skill.category}
        </Link>
      </nav>

      {/* The folder, opened: tab with the title, face with the pitch */}
      <div className="folder mt-4" style={{ ...folderStyle(skill.accent), viewTransitionName: "skill-folder" }}>
        <div className="folder-sheet hidden !left-[55%] !right-[4%] !top-3 md:block" aria-hidden="true">
          <b>SKILL.md</b>
          <i style={{ width: "70%" }} />
          <i style={{ width: "86%" }} />
        </div>
        <div className="folder-tab !h-10 !px-5 !text-base">
          <span>{skill.category}</span>
        </div>
        <div
          className={cn(
            "folder-face p-6 pt-8 md:p-10 md:pt-12",
            skill.cover_key && "flex min-h-[24rem] flex-col justify-end text-white md:min-h-[30rem]",
          )}
        >
          <FolderBackground skill={skill} eager />
          <div className="relative">
            <h1 className="text-[clamp(2.5rem,5.5vw,4.5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">{skill.title}</h1>
            {skill.tagline && <p className="mt-5 max-w-[40rem] text-[1.2rem] leading-relaxed">{skill.tagline}</p>}
            {skill.rating_count > 0 && (
              <a href="#reviews" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md font-semibold underline-offset-4 hover:underline">
                <Stars value={skill.rating_avg} className="size-5" />
                {skill.rating_avg.toFixed(1)} from {skill.rating_count} {skill.rating_count === 1 ? "review" : "reviews"}
              </a>
            )}
            {skill.tags.length > 0 && (
              <ul className="mt-6 flex flex-wrap gap-2" aria-label="Tags">
                {skill.tags.map((t) => (
                  <li key={t} className="rounded-md border border-current/40 px-2.5 py-1 text-sm font-medium">{t}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="mt-12 grid gap-12 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0">
          {previewVideo && (
            <section className="mb-12" aria-labelledby="preview-video">
              <h2 id="preview-video" className="mb-4 text-3xl font-bold">Preview</h2>
              <YouTubePreview url={skill.preview_video_url} title={skill.title} />
            </section>
          )}
          {html ? (
            <article className="prose-skill" dangerouslySetInnerHTML={{ __html: html }} />
          ) : !previewVideo ? (
            <p className="text-graphite">The creator hasn't written a description yet.</p>
          ) : null}

          {manifest.length > 0 && (
            <section className="mt-16" aria-labelledby="inside">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="inside" className="text-3xl font-bold">What's inside</h2>
                <p className="text-graphite">
                  {manifest.length} {manifest.length === 1 ? "file" : "files"}, {formatBytes(skill.size)} zipped
                </p>
              </div>
              <div className="panel mt-5 p-3 sm:p-4">
                <FileTree entries={manifest} />
              </div>
            </section>
          )}

          {!comingSoon && (
          <section className="mt-16" aria-labelledby="install">
            <h2 id="install" className="text-3xl font-bold">Install</h2>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="panel p-5">
                <h3 className="text-lg font-semibold">Claude.ai and Claude Desktop</h3>
                <p className="mt-2 text-[0.97rem] leading-relaxed text-graphite">
                  Open Settings, then Capabilities. Under Skills, choose Upload skill and pick the zip you downloaded.
                </p>
              </div>
              <div className="panel p-5">
                <h3 className="text-lg font-semibold">Claude Code</h3>
                <p className="mt-2 text-[0.97rem] text-graphite">Unzip it into your skills folder:</p>
                <pre className="mt-2 whitespace-pre-wrap break-all rounded-lg bg-ink px-3 py-2.5 text-[0.85rem] text-[#e8eaf3]">
                  <code>unzip {skill.slug}.zip -d ~/.claude/skills/</code>
                </pre>
              </div>
            </div>
          </section>
          )}

          <AdSlot placement="inline" className="mt-16" />

          {versions.length > 0 && (
            <section className="mt-16" aria-labelledby="history">
              <h2 id="history" className="text-3xl font-bold">Version history</h2>
              <ol className="mt-6 border-l-2 border-rule">
                {versions.map((v, i) => (
                  <li key={v.id} className="relative pb-7 pl-6 last:pb-0">
                    <span aria-hidden="true" className={`absolute -left-[7px] top-2 size-3 rounded-full border-2 border-desk ${i === 0 ? "bg-ink" : "bg-rule-strong"}`} />
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <span className="text-lg font-semibold">Version {v.version}</span>
                      {i === 0 && <span className="text-sm font-semibold text-ok">Current</span>}
                      <span className="text-[0.92rem] text-graphite">{formatDate(v.created_at)}, {formatBytes(v.size)}</span>
                    </p>
                    {v.changelog && <p className="mt-1 whitespace-pre-line text-[0.97rem] text-graphite">{v.changelog}</p>}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {!comingSoon && (
          <section id="reviews" className="mt-16 scroll-mt-24" aria-labelledby="reviews-title">
            <h2 id="reviews-title" className="text-3xl font-bold">Ratings and reviews</h2>
            <div className="mt-6">
              <RatingSummary avg={skill.rating_avg} count={skill.rating_count} dist={dist} />
            </div>
            {reviews.length > 0 ? (
              <div className="mt-8">
                <ReviewList reviews={reviews} creatorName={site.name} />
              </div>
            ) : (
              <p className="mt-6 text-graphite">No reviews yet.</p>
            )}
            <div className="mt-10 max-w-2xl">
              {free ? (
                <>
                  <h3 className="mb-4 text-xl font-semibold">Used this skill? Rate it</h3>
                  <ReviewForm mode="public" turnstileKey={turnstileKey} />
                </>
              ) : (
                <p className="text-[0.97rem] text-graphite">
                  Reviews for paid skills come only from people who bought them. Bought it? Leave yours from your download page.
                </p>
              )}
            </div>
          </section>
          )}
        </div>

        {/* Purchase slip */}
        <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Get this skill">
          <div className="panel p-6">
            {comingSoon ? <p className="font-display text-4xl font-extrabold tracking-[-0.03em]">Coming soon</p> : <PanelPrice skill={skill} />}
            <p className="mt-1 text-graphite">
              {comingSoon
                ? free
                  ? "Not out yet. Get an email the day it is."
                  : `Planned price: ${priceText(skill)}. Get an email the day it's out.`
                : free
                  ? "Free to download"
                  : "One payment, updates included"}
            </p>

            {canceled && <p className="mt-5 rounded-lg bg-desk px-3.5 py-3 text-[0.95rem]">Checkout was canceled. You haven't been charged.</p>}

            {comingSoon ? (
              <WishlistForm slug={skill.slug} turnstileKey={turnstileKey} />
            ) : !available ? (
              <p className="mt-6 rounded-lg bg-desk px-3.5 py-3 text-[0.95rem]">The file for this skill isn't uploaded yet.</p>
            ) : locked ? (
              <LockedPanel gate={gate} />
            ) : free ? (
              <a href={`/api/download/free/${skill.slug}`} className="btn btn-ink btn-lg mt-6 w-full">
                <Download className="size-5" aria-hidden="true" /> Download free
              </a>
            ) : (
              <Form method="post" reloadDocument className="mt-6">
                <input type="hidden" name="shown" value={price} />
                {subscriber ? (
                  <p className="text-[0.95rem] leading-snug text-graphite">Your receipt and download link go to the email we approved.</p>
                ) : (
                  <>
                    <label htmlFor="email" className="field-label">Email for your receipt</label>
                    <input id="email" type="email" name="email" autoComplete="email" aria-describedby="email-hint" aria-invalid={Boolean(error)} className="input" />
                    <p id="email-hint" className="field-hint mt-1.5">Optional. You can also enter it at checkout.</p>
                  </>
                )}
                <label className="mt-4 flex cursor-pointer gap-3 text-[0.9rem] leading-snug">
                  <input type="checkbox" name="consent" required className="mt-0.5 size-5 shrink-0 accent-[#1b1f3b]" />
                  <span>
                    I want the download right away and understand that, once it starts, the{" "}
                    <Link to="/refunds" className="text-link underline underline-offset-2">refund policy</Link> applies instead of a withdrawal period.
                  </span>
                </label>
                {error && <p role="alert" className="mt-3 text-[0.95rem] font-medium text-danger">{error}</p>}
                <button className="btn btn-ink btn-lg mt-4 w-full" disabled={busy || !checkoutReady}>
                  {busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Lock className="size-5" aria-hidden="true" />}
                  {checkoutReady ? `Buy for ${formatPrice(price)}` : "Payments not set up"}
                </button>
                <p className="mt-3 text-center text-sm text-graphite">
                  Secure checkout by Stripe. See the <Link to="/terms" className="underline underline-offset-2">terms</Link>.
                </p>
                {gate && !subscriber && skill.subscriber_price_cents !== null && <SubscriberOffer gate={gate} price={formatPrice(skill.subscriber_price_cents)} />}
              </Form>
            )}

            {available && !comingSoon && (
              <dl className="mt-6 grid grid-cols-2 gap-y-3 border-t border-rule pt-5 text-[0.95rem]">
                <dt className="text-graphite">Version</dt>
                <dd className="text-right font-medium">{skill.version}</dd>
                <dt className="text-graphite">Download size</dt>
                <dd className="text-right font-medium">{formatBytes(skill.size)}</dd>
                {skill.file_count ? (
                  <>
                    <dt className="text-graphite">Files</dt>
                    <dd className="text-right font-medium">{skill.file_count}</dd>
                  </>
                ) : null}
                <dt className="text-graphite">Updated</dt>
                <dd className="text-right font-medium">{formatDate(skill.released_at)}</dd>
              </dl>
            )}
          </div>
          <p className="mt-4 px-1 text-sm leading-relaxed text-graphite">
            Works in Claude.ai, Claude Desktop and Claude Code. {free || comingSoon ? "" : "Your download link never expires and always serves the newest version."}
          </p>
          <CarbonAd className="mt-6" />
          {/* Display ads only beside free skills, so they never compete with a purchase */}
          {free && <AdSlot placement="sidebar" className="mt-6" />}
        </aside>
      </div>
    </main>
  );
}
