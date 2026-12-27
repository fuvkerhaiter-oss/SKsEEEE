import { site } from "~/lib/site";
import { emailEnabled, sendLaunchEmails } from "./email";
import { maybe, must, supabase } from "./supabase";
import { newId, now, randomToken } from "./util";

/**
 * Wishlist for coming-soon skills: an email address per skill, used for exactly one email
 * when the skill is published. Open to everyone; no subscriber approval needed.
 */

const table = () => supabase().from("wishlist");

export async function joinWishlist(skillId: string, email: string) {
  const { error } = await table().insert({ id: newId("wsh"), skill_id: skillId, email, token: randomToken(), created_at: now() });
  if (!error) return;
  if (error.code !== "23505") throw new Error(error.message);
  // Already on the list: make sure they hear about the next launch too.
  must(await table().update({ notified_at: null }).eq("skill_id", skillId).eq("email", email).select("id"));
}

export async function wishlistEntry(token: string) {
  const row = maybe(await table().select("id, skills(title)").eq("token", token).maybeSingle()) as {
    skills: { title: string } | { title: string }[] | null;
  } | null;
  if (!row) return null;
  const skill = Array.isArray(row.skills) ? row.skills[0] : row.skills;
  return { title: skill?.title ?? "this skill" };
}

export async function leaveWishlist(token: string) {
  must(await table().delete().eq("token", token).select("id"));
}

/**
 * Emails everyone still waiting for a skill, 100 at a time. Rows are claimed before sending, so
 * the publish button and the daily job can't email the same person twice; a failed batch is
 * released and the daily job tries it again. Returns how many emails went out.
 */
export async function announceLaunch(skill: { id: string; title: string; slug: string; tagline: string }, origin: string) {
  if (!emailEnabled()) return 0;
  let sent = 0;
  for (;;) {
    const waiting = must(await table().select("id").eq("skill_id", skill.id).is("notified_at", null).limit(100)) as { id: string }[];
    if (!waiting.length) return sent;
    const claimed = must(
      await table().update({ notified_at: now() }).in("id", waiting.map((w) => w.id)).is("notified_at", null).select("id, email, token"),
    ) as { id: string; email: string; token: string }[];
    if (!claimed.length) return sent;
    const ok = await sendLaunchEmails(
      claimed.map((c) => ({ to: c.email, removeUrl: `${origin}/wishlist/remove/${c.token}` })),
      { title: skill.title, tagline: skill.tagline, url: `${origin}/skills/${skill.slug}` },
    ).catch(() => false);
    if (!ok) {
      must(await table().update({ notified_at: null }).in("id", claimed.map((c) => c.id)).select("id"));
      return sent;
    }
    sent += claimed.length;
  }
}

/** Daily catch-up for launch emails that failed or were interrupted. */
export async function announcePending() {
  const rows = must(await supabase().from("skills").select("id, title, slug, tagline, wishlist!inner(id)").eq("status", "published").is("wishlist.notified_at", null).limit(50)) as {
    id: string;
    title: string;
    slug: string;
    tagline: string;
  }[];
  for (const s of rows) await announceLaunch(s, site.url);
}

export interface WishlistGroup {
  id: string;
  title: string;
  slug: string;
  status: string;
  people: { email: string; created_at: number; notified_at: number | null }[];
}

export async function wishlistBySkill(): Promise<WishlistGroup[]> {
  const skills = must(
    await supabase().from("skills").select("id, title, slug, status, wishlist(email, created_at, notified_at)").order("updated_at", { ascending: false }),
  ) as (Omit<WishlistGroup, "people"> & { wishlist: WishlistGroup["people"] })[];
  return skills
    .map(({ wishlist, ...s }) => ({
      ...s,
      people: wishlist
        .map((p) => ({ email: p.email, created_at: Number(p.created_at), notified_at: p.notified_at == null ? null : Number(p.notified_at) }))
        .sort((a, b) => b.created_at - a.created_at),
    }))
    .filter((s) => s.people.length > 0 || s.status === "coming_soon");
}
