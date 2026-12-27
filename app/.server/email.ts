import { env } from "cloudflare:workers";
import { site } from "~/lib/site";
import { escapeHtml } from "./util";

export function emailEnabled() {
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}

async function send(to: string, subject: string, html: string, text: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html, text, reply_to: String(env.SUPPORT_EMAIL || "") || undefined }),
  });
  if (!res.ok) console.error("Resend error", res.status, await res.text());
  return res.ok;
}

/** Sends a buyer their permanent download link(s). */
export async function sendAccessEmail(to: string, items: { title: string; url: string }[]) {
  if (!emailEnabled() || !to || !items.length) return false;
  const rows = items
    .map(
      (i) => `<tr><td style="padding:16px 0;border-top:1px solid #d3d7de">
        <div style="font-size:17px;font-weight:600;color:#1b1f3b;margin-bottom:8px">${escapeHtml(i.title)}</div>
        <a href="${i.url}" style="display:inline-block;background:#1b1f3b;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">Open your download page</a>
      </td></tr>`,
    )
    .join("");
  const html = `<div style="background:#eceef1;padding:32px 16px;font-family:Helvetica,Arial,sans-serif;color:#565c70;font-size:15px;line-height:1.6">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d3d7de;border-radius:12px;padding:28px">
      <div style="font-size:22px;font-weight:700;color:#1b1f3b;margin-bottom:6px">${escapeHtml(site.name)}</div>
      <p style="margin:0 0 16px">Thanks for your purchase. Each link below is permanent and always downloads the newest version, so keep this email.</p>
      <table width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      <p style="font-size:13px;margin:20px 0 0">Keep these links private: anyone with a link can download the skill. Questions? Reply to this email.</p>
    </div></div>`;
  const text = `${site.name}\n\nThanks for your purchase. Your permanent download links:\n\n${items
    .map((i) => `${i.title}\n${i.url}`)
    .join("\n\n")}\n\nKeep these links private.`;
  return send(to, items.length > 1 ? `Your ${site.name} downloads` : `Your download: ${items[0].title}`, html, text);
}

/** One-time code that unlocks downloads on a new browser. */
export async function sendDownloadCode(to: string, code: string, title: string) {
  if (!emailEnabled() || !to) return false;
  const html = `<div style="background:#eceef1;padding:32px 16px;font-family:Helvetica,Arial,sans-serif;color:#565c70;font-size:15px;line-height:1.6">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d3d7de;border-radius:12px;padding:28px">
      <div style="font-size:22px;font-weight:700;color:#1b1f3b;margin-bottom:6px">${escapeHtml(site.name)}</div>
      <p style="margin:0 0 16px">Your code to download ${escapeHtml(title)}:</p>
      <div style="font-size:34px;font-weight:700;letter-spacing:8px;color:#1b1f3b;margin:0 0 16px">${code}</div>
      <p style="margin:0">It works for 15 minutes. If you didn't try to download this skill, someone may have your download link: reply to this email and we'll help.</p>
    </div></div>`;
  const text = `${site.name}\n\nYour code to download ${title}: ${code}\n\nIt works for 15 minutes. If you didn't ask for it, someone may have your download link: reply to this email.`;
  return send(to, `${code} is your ${site.name} download code`, html, text);
}

const shell = (inner: string) => `<div style="background:#eceef1;padding:32px 16px;font-family:Helvetica,Arial,sans-serif;color:#565c70;font-size:15px;line-height:1.6">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d3d7de;border-radius:12px;padding:28px">
      <div style="font-size:22px;font-weight:700;color:#1b1f3b;margin-bottom:6px">${escapeHtml(site.name)}</div>
      ${inner}
    </div></div>`;
const button = (url: string, label: string) =>
  `<a href="${url}" style="display:inline-block;background:#1b1f3b;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">${label}</a>`;

/** Subscriber approved: a one-use link that opens access on the browser it's used in. */
export async function sendAccessOpen(to: string, url: string) {
  if (!emailEnabled() || !to) return false;
  const html = shell(`<p style="margin:0 0 16px">Thanks for subscribing. Your access is open: you can download the free skills and buy the rest at the subscriber price.</p>
      <p style="margin:0 0 16px">${button(url, "Open my access")}</p>
      <p style="font-size:13px;margin:0">The browser you sent your request from is already open. This button opens one more, and it works once. For another device, ask for a new link on the Get access page.</p>`);
  const text = `${site.name}\n\nThanks for subscribing. Your access is open: you can download the free skills and buy the rest at the subscriber price.\n\nOpen my access: ${url}\n\nThe browser you sent your request from is already open. This link opens one more, and it works once.`;
  return send(to, `Your ${site.name} access is open`, html, text);
}

export async function sendAccessDeclined(to: string, reason: string, url: string) {
  if (!emailEnabled() || !to) return false;
  const why = reason || "We couldn't see in your screenshot that you're subscribed.";
  const html = shell(`<p style="margin:0 0 16px">We couldn't open your access yet.</p>
      <p style="margin:0 0 16px;color:#1b1f3b">${escapeHtml(why)}</p>
      <p style="margin:0">${button(url, "Send a new screenshot")}</p>`);
  const text = `${site.name}\n\nWe couldn't open your access yet.\n\n${why}\n\nSend a new screenshot: ${url}`;
  return send(to, `Your ${site.name} request needs a new screenshot`, html, text);
}

/** Wishlist launch email, up to 100 people in one call. Each person gets their own message. */
export async function sendLaunchEmails(people: { to: string; removeUrl: string }[], skill: { title: string; tagline: string; url: string }) {
  if (!emailEnabled() || !people.length) return false;
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(
      people.map(({ to, removeUrl }) => ({
        from: env.EMAIL_FROM,
        to: [to],
        reply_to: String(env.SUPPORT_EMAIL || "") || undefined,
        subject: `${skill.title} is out`,
        html: shell(`<p style="margin:0 0 12px">The skill on your wishlist is ready.</p>
      <div style="font-size:19px;font-weight:700;color:#1b1f3b;margin-bottom:4px">${escapeHtml(skill.title)}</div>
      <p style="margin:0 0 16px">${escapeHtml(skill.tagline)}</p>
      <p style="margin:0 0 20px">${button(skill.url, "Open the skill")}</p>
      <p style="font-size:13px;margin:0">You asked for this one email. <a href="${removeUrl}" style="color:#2a4d8f">Delete my address from the wishlist</a></p>`),
        text: `${site.name}\n\nThe skill on your wishlist is ready: ${skill.title}\n${skill.tagline}\n\n${skill.url}\n\nYou asked for this one email. Delete my address from the wishlist: ${removeUrl}`,
      })),
    ),
  });
  if (!res.ok) console.error("Resend batch error", res.status, await res.text());
  return res.ok;
}

/** Short heads-up to the store owner (NOTIFY_EMAIL). Never throws. */
export async function notifyOwner(subject: string, lines: string[]) {
  const to = String(env.NOTIFY_EMAIL || "");
  if (!emailEnabled() || !to) return;
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#1b1f3b;font-size:15px;line-height:1.6">${lines
    .map((l) => `<p style="margin:0 0 8px">${escapeHtml(l)}</p>`)
    .join("")}</div>`;
  await send(to, `[${site.name}] ${subject}`, html, lines.join("\n")).catch((e) => console.error("notify failed", e));
}
