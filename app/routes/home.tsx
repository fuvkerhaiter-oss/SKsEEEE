import { Link } from "react-router";
import { Download, Folder, RefreshCw, ShieldCheck } from "lucide-react";
import type { Route } from "./+types/home";
import * as db from "~/.server/db";
import { FileTree } from "~/components/FileTree";
import { ComingSoon, FolderBackground, SkillFolder } from "~/components/SkillFolder";
import { folderStyle } from "~/lib/accents";
import { FolderPrice, priceText } from "~/components/Price";
import { cn } from "~/lib/format";
import { site } from "~/lib/site";
import { useGate } from "~/components/Access";
import { AdSlot } from "~/components/Ads";

export async function loader() {
  const [skills, stats, soon] = await Promise.all([db.listPublishedSkills({ limit: 9 }), db.publicStats(), db.listComingSoon(6)]);
  return { skills, stats, soon };
}

type HomeSkill = Route.ComponentProps["loaderData"]["skills"][number];

export default function Home({ loaderData }: Route.ComponentProps) {
  const { skills, stats, soon } = loaderData;
  return (
    <main>
      <Hero skills={skills} stats={stats} />
      <Catalog skills={skills} />
      <ComingSoon skills={soon} className="wrap pt-20" />
      <AdSlot placement="inline" className="wrap py-10" />
      <Anatomy />
      <How />
      <Questions />
    </main>
  );
}

/* ───────────── Hero: an open filing drawer ───────────── */

const placeholders = [
  { title: "Design", accent: "aurora" },
  { title: "Engineering", accent: "ember" },
  { title: "Video", accent: "venom" },
  { title: "Writing", accent: "gold" },
];

function Hero({ skills, stats }: { skills: HomeSkill[]; stats: { skills: number; free: number } }) {
  const drawer: { title: string; accent: string; skill?: HomeSkill }[] = skills.length
    ? skills.slice(0, 4).map((s) => ({ title: s.title, accent: s.accent, skill: s }))
    : placeholders;
  return (
    <section className="wrap grid items-center gap-14 pb-20 pt-14 md:pt-20 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
      <div>
        <h1 className="text-[clamp(2.7rem,6.2vw,5.25rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">
          Claude skills, filed and ready to drop in.
        </h1>
        <p className="mt-6 max-w-[34rem] text-[1.15rem] leading-relaxed text-graphite">
          Each skill is a folder of instructions, scripts and files that teaches Claude one job well.{" "}
          {stats.free > 0 ? "Take the free ones, buy the rest once" : "Buy it once"}, and every future update is yours.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Link to="/skills" viewTransition className="btn btn-ink btn-lg">Browse the catalog</Link>
          {stats.free > 0 ? (
            <Link to="/skills?price=free" viewTransition className="btn btn-line btn-lg">See free skills</Link>
          ) : (
            <a href="#how" className="btn btn-line btn-lg">How buying works</a>
          )}
        </div>
        {stats.skills > 0 && (
          <p className="mt-8 text-[0.95rem] text-graphite">
            {stats.skills} {stats.skills === 1 ? "skill" : "skills"} in the catalog{stats.free > 0 ? `, ${stats.free} of them free` : ""}.
          </p>
        )}
      </div>

      {/* Folders standing in a drawer; tabs staggered like a real filing system */}
      <div className="relative">
        <div className="relative h-[27rem] sm:h-[26rem]" aria-label="Featured skills">
          {drawer.map(({ title, accent, skill: s }, i, arr) => {
            const isFront = i === arr.length - 1;
            const offsets = ["0%", "26%", "52%", "12%"];
            const content = (
              <>
                <div className="folder-tab">
                  <span>{title}</span>
                </div>
                <div className={cn("folder-face flex-1 p-6 pb-20 pt-7", isFront && s?.cover_key && "text-white")}>
                  {isFront && s && <FolderBackground skill={s} scrim="full" eager />}
                  {isFront && s && (
                    <div className="relative flex h-full flex-col">
                      <p className="text-[0.95rem] font-semibold">{s.category}</p>
                      <p className="mt-2 line-clamp-2 max-w-md text-[1.05rem] leading-snug sm:line-clamp-3">{s.tagline}</p>
                      <div className="mt-auto flex items-center justify-between">
                        <FolderPrice skill={s} className="text-3xl" />
                        <span className="text-[0.95rem] font-semibold underline underline-offset-4">Open folder</span>
                      </div>
                    </div>
                  )}
                </div>
              </>
            );
            const style = { ...folderStyle(accent, offsets[i % offsets.length]), top: `${i * 2.9}rem`, animationDelay: `${i * 90}ms`, zIndex: i };
            return s ? (
              <Link key={s.slug} to={`/skills/${s.slug}`} className="folder settle absolute inset-x-0 bottom-0 flex flex-col items-start [&>.folder-face]:w-full" style={style} aria-label={`${s.title}, ${priceText(s)}`}>
                {content}
              </Link>
            ) : (
              <div key={title} className="folder settle absolute inset-x-0 bottom-0 flex flex-col items-start [&>.folder-face]:w-full" style={style} aria-hidden="true">
                {content}
              </div>
            );
          })}
        </div>
        {/* drawer front */}
        <div className="relative z-10 -mt-14 h-16 rounded-b-xl rounded-t-sm border border-[#b9bec8] bg-[#d9dde3] shadow-[inset_0_2px_0_rgba(255,255,255,.7)]">
          {/* label holder + pull handle, like a real filing drawer */}
          <div className="mx-auto mt-2.5 flex w-40 flex-col items-center gap-1.5">
            <span className="grid h-5 w-24 place-items-center rounded-[3px] border-2 border-[#a6acb8] bg-paper font-display text-[0.7rem] font-bold leading-none text-ink">
              Skills A–Z
            </span>
            <span className="h-3 w-28 rounded-full border border-[#a6acb8] bg-[#c8cdd5] shadow-[inset_0_2px_3px_rgba(0,0,0,.15)]" />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────────── Catalog preview ───────────── */

function Catalog({ skills }: { skills: HomeSkill[] }) {
  return (
    <section className="border-t border-rule bg-paper py-20">
      <div className="wrap">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="text-4xl font-bold md:text-5xl">Latest in the catalog</h2>
          <Link to="/skills" className="btn btn-line">View all skills</Link>
        </div>
        {skills.length === 0 ? (
          <p className="mt-10 max-w-lg text-lg text-graphite">
            The first skills are being prepared. Check back soon, or bookmark this page.
          </p>
        ) : (
          <div className="mt-12 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {skills.slice(0, 6).map((s) => (
              <SkillFolder key={s.id} skill={s} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ───────────── What you actually get ───────────── */

const example: [string, number][] = [
  ["motion-studio/SKILL.md", 6_200],
  ["motion-studio/reference/easing.md", 14_800],
  ["motion-studio/reference/typography.md", 9_100],
  ["motion-studio/scripts/render.py", 22_400],
  ["motion-studio/scripts/encode.sh", 3_100],
  ["motion-studio/templates/title-card.aep", 48_200_000],
  ["motion-studio/templates/lower-third.aep", 31_500_000],
  ["motion-studio/assets/luts/film-warm.cube", 1_100_000],
  ["motion-studio/assets/sfx/whoosh-01.wav", 2_400_000],
];

function Anatomy() {
  return (
    <section className="wrap grid gap-12 py-24 lg:grid-cols-[1fr_1.1fr] lg:items-start">
      <div className="lg:sticky lg:top-24">
        <h2 className="text-4xl font-bold md:text-5xl">You can see inside every folder before you buy.</h2>
        <p className="mt-5 max-w-[36rem] text-lg leading-relaxed text-graphite">
          A skill page lists every file in the package and its size. <strong className="font-semibold text-ink">SKILL.md</strong> tells
          Claude when to use the skill and how. The rest are the scripts, references and templates it reaches for.
        </p>
        <ul className="mt-8 space-y-4 text-[1.02rem]">
          <Point icon={<Download />}>Large packages download in one piece and resume if your connection drops.</Point>
          <Point icon={<RefreshCw />}>Your download link always serves the newest version.</Point>
          <Point icon={<ShieldCheck />}>Paid files are private. Each purchase gets its own link.</Point>
        </ul>
      </div>
      <div className="panel p-3 sm:p-5">
        <div className="flex items-center gap-2 border-b border-rule px-1 pb-3">
          <Folder className="size-5 fill-[#e7c97e] text-[#9b7b2c]" aria-hidden="true" />
          <p className="font-semibold">motion-studio</p>
          <p className="ml-auto text-sm text-graphite">Example package</p>
        </div>
        <div className="pt-2">
          <FileTree entries={example} />
        </div>
      </div>
    </section>
  );
}

function Point({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 shrink-0 text-link [&_svg]:size-5" aria-hidden="true">{icon}</span>
      <span>{children}</span>
    </li>
  );
}

/* ───────────── How buying works (a real sequence) ───────────── */

function How() {
  const gate = useGate();
  const steps = [
    ...(gate
      ? [["Subscribe and pay less", `Subscribe to ${gate.channel.name} on YouTube and send a screenshot. Once we've approved it, you pay the subscriber price. Or skip this and buy at the normal price.`]]
      : []),
    ["Pick a skill", "Read what it does and check the files it contains."],
    ["Pay or download", gate ? "Paid skills go through Stripe checkout; no account needed. Free ones open for approved subscribers." : "Free skills download straight away. Paid ones go through Stripe checkout; no account needed."],
    ["Add it to Claude", "In Claude.ai, open Settings, then Capabilities, and upload the zip under Skills. For Claude Code, unzip it into ~/.claude/skills/."],
  ];
  return (
    <section id="how" className="scroll-mt-20 bg-ink py-24 text-white">
      <div className="wrap">
        <h2 className="text-4xl font-bold md:text-5xl">How buying works</h2>
        <ol className={cn("mt-12 grid gap-10", gate ? "sm:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3")}>
          {steps.map(([title, body], i) => (
            <li key={title} className="border-t-2 border-white/80 pt-5">
              <p className="font-display text-5xl font-bold text-[#e7c97e]">{i + 1}</p>
              <p className="mt-3 text-xl font-semibold">{title}</p>
              <p className="mt-2 leading-relaxed text-[#cfd3e3]">{body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ───────────── Questions ───────────── */

function Questions() {
  const gate = useGate();
  const items = [
    ...(gate
      ? [
          ["Do I have to subscribe?", `No. Anyone can buy a paid skill at the normal price. Subscribers of ${gate.channel.name} on YouTube pay the lower subscriber price and can download the free skills. Subscribing is free, and you send a screenshot only once.`],
          ["How long does approval take?", "A person looks at every screenshot, so it isn't instant. You'll get an email either way."],
        ]
      : []),
    ["What is a Claude skill?", "A folder with a SKILL.md file and any scripts, references or templates it needs. Claude loads it when a task matches, so it follows a tested workflow instead of improvising."],
    ["Do I need an account?", "No. Checkout runs on Stripe. When it finishes you land on a private download page you can bookmark."],
    ["Are updates included?", "Yes. Your link always downloads the latest version of the skill you bought."],
    ["The file is large. Will the download fail?", "Downloads come straight from Cloudflare's network and can resume where they stopped, so large packages arrive intact."],
    ["I lost my download link.", "Go to My purchases and enter the email you paid with. We'll send your links again."],
  ];
  return (
    <section id="questions" className="wrap scroll-mt-20 py-24">
      <div className="grid gap-10 lg:grid-cols-[1fr_1.7fr]">
        <h2 className="text-4xl font-bold md:text-5xl">Questions</h2>
        <div className="border-t border-rule">
          {items.map(([q, a]) => (
            <details key={q} className="group border-b border-rule">
              <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-6 py-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {q}
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full border border-rule-strong text-xl leading-none transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="max-w-2xl pb-6 leading-relaxed text-graphite">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
