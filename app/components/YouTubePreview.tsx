import { cn } from "~/lib/format";
import { parseYouTubeUrl } from "~/lib/youtube";

/**
 * Privacy-enhanced YouTube embed for skill preview videos.
 * Renders vertical 9:16 for Shorts links and 16:9 for standard videos.
 */
export function YouTubePreview({
  url,
  title,
  className,
}: {
  url: string | null | undefined;
  title: string;
  className?: string;
}) {
  const video = parseYouTubeUrl(url);
  if (!video) return null;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-[14px] border border-rule bg-ink",
        video.isShort ? "mx-auto aspect-[9/16] w-full max-w-[340px]" : "aspect-video w-full",
        className,
      )}
    >
      <iframe
        src={video.embedUrl}
        title={`${title || "Skill"} preview video`}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        className="size-full border-0"
      />
    </div>
  );
}
