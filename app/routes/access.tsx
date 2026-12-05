import { data, Form, Link, useNavigation } from "react-router";
import { Download, Loader2, LockKeyhole } from "lucide-react";
import type { Route } from "./+types/access";
import * as db from "~/.server/db";
import {
  allowedPerVersion,
  browserUnlocked,
  checkEmailCode,
  createEmailCode,
  deviceCookie,
  licenseCode,
  maskEmail,
  needsEmailCode,
  versionDownloads,
} from "~/.server/download-access";
import { sendDownloadCode } from "~/.server/email";
import { allow } from "~/.server/guard";
import { clientIp } from "~/.server/util";
import { readReviewForm, reviewForOrder, saveBuyerReview } from "~/.server/reviews";
import { trackEvent } from "~/.server/analytics";
import { waitUntil } from "cloudflare:workers";
import { ReviewForm } from "~/components/Reviews";
import { FolderBackground } from "~/components/SkillFolder";
import { folderStyle } from "~/lib/accents";
import { cn, formatBytes, formatDate, formatPrice } from "~/lib/format";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Your download · ${site.name}` }, { name: "robots", content: "noindex" }];

export async function loader({ params, request }: Route.LoaderArgs) {
  const order = /^[A-Za-z0-9_-]{32,64}$/.test(params.token) ? await db.getOrderByToken(params.token) : null;
  if (!order) throw data("Not found", { status: 404 });
  const skill = await db.getSkillById(order.skill_id);
  if (!skill) throw data("Not found", { status: 404 });
  const review = await reviewForOrder(order.id);
  const unlocked = await browserUnlocked(request, order);
  const allowed = allowedPerVersion(order);
  const used = unlocked && skill.current_version_id ? await versionDownloads(order.id, skill.current_version_id) : 0;
  return {
    order: { id: order.id, status: order.status, email: order.email, amount_cents: order.amount_cents, currency: order.currency, created_at: order.created_at, access_token: order.access_token },
    skill,
    unlocked,
    maskedEmail: maskEmail(order.email),
    downloadsLeft: Math.max(0, allowed - used),
    allowed,
    licenseCode: unlocked && order.status === "paid" ? await licenseCode(order) : null,
    review: review ? { rating: review.rating, name: review.name, body: review.body, hidden: review.status === "hidden" } : null,
  };
}

export async function action({ params, request }: Route.ActionArgs) {
  const order = /^[A-Za-z0-9_-]{32,64}$/.test(params.token) ? await db.getOrderByToken(params.token) : null;
  if (!order || order.status !== "paid") throw data("Not found", { status: 404 });
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "send-code") {
    if (!needsEmailCode(order)) return null;
    if (!(await allow(`dl-code:${order.id}`, 5, 3_600_000)) || !(await allow(`dl-code-ip:${clientIp(request)}`, 10, 3_600_000)))
      return { codeError: "Too many codes requested. Wait an hour, or contact support." };
    const skill = await db.getSkillById(order.skill_id);
    const sent = await sendDownloadCode(order.email, await createEmailCode(order), skill?.title ?? "your skill");
    return sent ? { codeSent: true } : { codeError: "We couldn't send the email. Try again in a minute, or contact support." };
  }

  if (intent === "verify-code") {
    if (!(await allow(`dl-verify-ip:${clientIp(request)}`, 30, 3_600_000))) return { codeSent: true, codeError: "Too many attempts. Wait an hour." };
    const result = await checkEmailCode(order, String(form.get("code") ?? ""));
    if (result === "ok") return data({ unlockedNow: true }, { headers: { "Set-Cookie": await deviceCookie(order) } });
    const errors = {
      wrong: "That code isn't right. Check the latest email and try again.",
      expired: "That code has expired. Send a new one.",
      locked: "Too many wrong tries. Send a new code.",
    };
    return { codeSent: result === "wrong", codeError: errors[result] };
  }

  if (intent !== "review") return null;
  const { rating, name, body, errors } = readReviewForm(form);
  if (Object.keys(errors).length) return { reviewErrors: errors };
  if (!(await allow(`order-review:${order.id}`, 10, 3_600_000)))
    return { reviewErrors: { form: "You've updated this review many times. Try again in an hour." } };
  await saveBuyerReview({ orderId: order.id, skillId: order.skill_id, email: order.email, name, rating, body });
  waitUntil(trackEvent(request, "review", { label: "Buyer review", ref: order.skill_id, value: rating, email: order.email }));
  return { reviewSaved: "published" as const };
}

export default function Access({ loaderData }: Route.ComponentProps) {
  const { order, skill, review } = loaderData;
  if (order.status === "refunded")
    return (
      <main className="wrap max-w-3xl pt-12 md:pt-16">
        <h1 className="text-5xl font-extrabold">This purchase was refunded</h1>
        <p className="mt-4 text-lg text-graphite">
          The refund for {skill.title} went through, so this download link no longer works. If you think this is a mistake,{" "}
          <Link to="/recover" className="text-link underline underline-offset-4">contact us</Link>.
        </p>
      </main>
    );
  const ready = Boolean(skill.version);
  return (
    <main className="wrap max-w-4xl pt-12 md:pt-16">
      <p className="text-lg font-semibold text-ok">Payment received. Thank you.</p>
      <h1 className="mt-2 text-5xl font-extrabold md:text-6xl">Your download</h1>
      <p className="mt-4 max-w-2xl text-lg text-graphite">
        Bookmark this page. The link is permanent and always gives you the newest version of the skill.
      </p>

      <div className="folder mt-10" style={folderStyle(skill.accent)}>
        <div className="folder-tab"><span>{skill.category}</span></div>
        <div className={cn("folder-face flex flex-col gap-6 p-6 pt-8 md:flex-row md:items-end md:justify-between md:p-8 md:pt-10", skill.cover_key && "min-h-[18rem] justify-end text-white")}>
          <FolderBackground skill={skill} eager />
          <div className="relative">
            <h2 className="text-4xl font-bold">{skill.title}</h2>
            {skill.tagline && <p className="mt-2 max-w-xl text-[1.05rem]">{skill.tagline}</p>}
          </div>
          {ready ? (
            <a href={`/api/download/${order.access_token}`} className="btn btn-lg relative shrink-0 bg-paper text-ink hover:bg-desk">
              <Download className="size-5" aria-hidden="true" /> Download version {skill.version}
            </a>
          ) : (
            <p className="relative font-semibold">The file is being prepared. Check back shortly.</p>
          )}
        </div>
      </div>

      <dl className="panel mt-8 grid grid-cols-2 gap-6 p-6 text-[0.97rem] md:grid-cols-4">
        <Item label="Paid" value={formatPrice(order.amount_cents, order.currency)} />
        <Item label="Date" value={formatDate(order.created_at)} />
        <Item label="Size" value={formatBytes(skill.size)} />
        <Item label="Order" value={order.id.slice(-8).toUpperCase()} />
      </dl>

      <section className="mt-12 grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="text-2xl font-bold">Install it</h2>
          <p className="mt-2 leading-relaxed text-graphite">
            Claude.ai: open Settings, then Capabilities, and upload the zip under Skills. Claude Code: unzip it into
            <code className="mx-1 rounded bg-paper px-1.5 py-0.5 text-[0.9em] text-ink">~/.claude/skills/</code>
          </p>
        </div>
        <div>
          <h2 className="text-2xl font-bold">Keep this link private</h2>
          <p className="mt-2 leading-relaxed text-graphite">
            Anyone with it can download the skill.{order.email ? ` A copy was sent to ${order.email}.` : ""} If you lose it,{" "}
            <Link to="/recover" className="text-link underline underline-offset-4">request it again</Link>.
          </p>
        </div>
      </section>

      <section className="mt-16 max-w-2xl" aria-labelledby="rate">
        <h2 id="rate" className="text-3xl font-bold">{review ? "Your review" : "How is it working for you?"}</h2>
        <p className="mt-2 text-graphite">
          {review?.hidden
            ? "Your review is hidden from the store. You can still edit it."
            : "Your rating appears on the skill page with a Verified buyer label. Your email is never shown."}
        </p>
        <div className="mt-6">
          <ReviewForm mode="buyer" defaults={review ?? undefined} />
        </div>
      </section>
    </main>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-graphite">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">{value}</dd>
    </div>
  );
}
