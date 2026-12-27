import { useEffect, useRef, useState } from "react";
import { Link, useViewTransitionState } from "react-router";
import { Play } from "lucide-react";
import { folderStyle } from "~/lib/accents";
import { cn, formatBytes } from "~/lib/format";
import { extractYouTubeId } from "~/lib/youtube";
import { FolderPrice } from "./Price";
import { RatingBadge } from "./Reviews";

export type FolderSkill = {
  slug: string;
  title: string;
  tagline: string;
  category: string;
  price_cents: number;
  subscriber_price_cents?: number | null;
  accent: string;
  cover_key: string | null;
  cover_position?: string;
  cover_alt?: string;
  preview_video_url?: string;
  version: string | null;
  size: number | null;
  rating_avg?: number;
  rating_count?: number;
  status?: string;
};

export const coverUrl = (key: string) => `/api/media/${key}`;

/**
 * Image that fades in once loaded. Images already present in the server-rendered
 * HTML show immediately; ones mounted during client navigation fade in.
 */
export function FadeImg({ className, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) {
  const ref = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(() => typeof window === "undefined" || !(window as { __svHydrated?: boolean }).__svHydrated);
  useEffect(() => {
    if (ref.current?.complete) setLoaded(true);
  }, []);
  return (
    <img
      ref={ref}
      {...props}
      onLoad={() => setLoaded(true)}
      className={cn(className, "transition-opacity duration-500 ease-out", loaded ? "opacity-100" : "opacity-0")}
    />
  );
}

const objectPosition = { top: "50% 15%", center: "50% 50%", bottom: "50% 85%" } as Record<string, string>;

/**
 * The skill's background image, filling its parent (which must be `relative`),
 * with a scrim strong enough to keep white text above 4.5:1 contrast.
 * `src` overrides the stored image (used for live previews before upload).
 */
export function FolderBackground({
  skill,
  src,
  eager = false,
  scrim = "bottom",
}: {
  skill: Pick<FolderSkill, "cover_key" | "cover_position" | "cover_alt">;
  src?: string | null;
  eager?: boolean;
  scrim?: "bottom" | "left" | "full";
}) {
  const url = src ?? (skill.cover_key ? coverUrl(skill.cover_key) : null);
  if (!url) return null;
  return (
    <>
      <FadeImg
        src={url}
        alt={skill.cover_alt || ""}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className="absolute inset-0 size-full rounded-[inherit] object-cover"
        style={{ objectPosition: objectPosition[skill.cover_position ?? "center"] ?? "50% 50%" }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-[inherit]"
        style={{
          background:
            scrim === "full"
              ? "linear-gradient(0deg, rgba(14,16,34,.9) 0%, rgba(14,16,34,.72) 100%)"
              : scrim === "left"
              ? "linear-gradient(90deg, rgba(14,16,34,.88) 0%, rgba(14,16,34,.72) 45%, rgba(14,16,34,.2) 100%)"
              : "linear-gradient(0deg, rgba(14,16,34,.92) 0%, rgba(14,16,34,.74) 42%, rgba(14,16,34,.18) 100%)",
        }}
      />
    </>
  );
}

/** A skill shown as a file folder: category on the tab, the skill on the face. */
export function SkillFolder({
  skill,
  linked = true,
  previewSrc,
  className,
}: {
  skill: FolderSkill;
  linked?: boolean;
  previewSrc?: string | null;
  className?: string;
}) {
  const hasImage = Boolean(previewSrc ?? skill.cover_key);
  const hasVideo = Boolean(extractYouTubeId(skill.preview_video_url));
  const href = `/skills/${skill.slug}`;
  // Only the folder being opened gets the shared name, so it can grow into the skill page header.
  const opening = useViewTransitionState(href);
  const body = (
    <>
      <div className="folder-sheet" aria-hidden="true">
        <b>SKILL.md</b>
        <i style={{ width: "82%" }} />
        <i style={{ width: "64%" }} />
        <i style={{ width: "74%" }} />
      </div>
      <div className="folder-tab">
        <span>{skill.category}</span>
      </div>
      <div className={cn("folder-face flex flex-col p-5 pt-6", hasImage ? "min-h-[18.5rem] text-white" : "min-h-[15.5rem]")}>
        <FolderBackground skill={skill} src={previewSrc} />
        <div className="relative mt-auto flex flex-1 flex-col">
          <h3 className={cn("text-[1.6rem] font-bold leading-[1.08]", hasImage && "mt-auto")}>{skill.title}</h3>
          {skill.tagline && <p className="mt-2 line-clamp-3 text-[0.97rem] leading-snug">{skill.tagline}</p>}
          <div className={cn("flex items-end justify-between gap-4 pt-6", !hasImage && "mt-auto")}>
            <span>
              {skill.status === "coming_soon" ? <span className="block font-display text-2xl font-bold">Coming soon</span> : <FolderPrice skill={skill} />}
              <RatingBadge avg={skill.rating_avg ?? 0} count={skill.rating_count ?? 0} />
            </span>
            {skill.status === "coming_soon" && !hasVideo && <span className="text-[0.95rem] font-semibold underline underline-offset-4">Add to wishlist</span>}
            {(hasVideo || skill.version) && (
              <span className="text-right text-sm leading-tight">
                {hasVideo && (
                  <span className="mb-1 inline-flex items-center gap-1 rounded-md border border-current/35 px-2 py-0.5 text-xs font-semibold">
                    <Play className="size-3 fill-current" aria-hidden="true" /> Video
                  </span>
                )}
                {skill.version && (
                  <span className="block">
                    Version {skill.version}
                    <br />
                    {formatBytes(skill.size)}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      </div>
    </>
  );
  if (!linked)
    return (
      <div className={cn("folder", className)} style={folderStyle(skill.accent)}>
        {body}
      </div>
    );
  return (
    <Link
      to={href}
      prefetch="intent"
      viewTransition
      className={cn("folder", className)}
      style={{ ...folderStyle(skill.accent), viewTransitionName: opening ? "skill-folder" : undefined }}
    >
      {body}
    </Link>
  );
}

/** Skills announced before they're ready. Renders nothing when there are none. */
export function ComingSoon({ skills, className }: { skills: (FolderSkill & { id: string })[]; className?: string }) {
  if (!skills.length) return null;
  return (
    <section id="coming-soon" aria-labelledby="coming-soon-title" className={cn("scroll-mt-24", className)}>
      <h2 id="coming-soon-title" className="text-4xl font-bold md:text-5xl">Coming soon</h2>
      <p className="mt-3 max-w-xl text-lg text-graphite">Put one on your wishlist and we'll email you the day it's out.</p>
      <div className="mt-10 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
        {skills.map((s) => (
          <SkillFolder key={s.id} skill={s} />
        ))}
      </div>
    </section>
  );
}

/** Small folder swatch for tables; shows the background image when there is one. */
export function FolderChip({ accent, coverKey, className }: { accent: string; coverKey?: string | null; className?: string }) {
  if (coverKey)
    return (
      <img src={coverUrl(coverKey)} alt="" loading="lazy" className={cn("h-8 w-12 shrink-0 rounded-[5px] object-cover", className)} />
    );
  return (
    <svg viewBox="0 0 40 30" className={cn("h-7 w-9 shrink-0", className)} aria-hidden="true" style={folderStyle(accent)}>
      <path d="M2 5a3 3 0 0 1 3-3h10l3 4h17a3 3 0 0 1 3 3v16a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill="var(--folder)" />
    </svg>
  );
}
