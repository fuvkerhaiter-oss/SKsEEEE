const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
]);

export interface ParsedYouTubeVideo {
  id: string;
  isShort: boolean;
  /** Canonical watch or shorts URL stored in the database. */
  url: string;
  /** Privacy-enhanced embed URL used in the customer player. */
  embedUrl: string;
  /** Public thumbnail URL from YouTube's image CDN. */
  thumbnailUrl: string;
}

/**
 * Extracts a YouTube video ID and normalized URLs from a YouTube link or 11-char ID.
 * Returns null if the string is empty or not a recognized YouTube video reference.
 */
export function parseYouTubeUrl(raw: string | null | undefined): ParsedYouTubeVideo | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;

  if (VIDEO_ID_RE.test(trimmed)) {
    return buildParsed(trimmed, false);
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  let isShort = false;

  if (host === "youtu.be") {
    id = segments[0] ?? null;
  } else if (segments[0] === "watch") {
    id = parsed.searchParams.get("v");
  } else if (segments[0] === "shorts" && segments[1]) {
    id = segments[1];
    isShort = true;
  } else if ((segments[0] === "embed" || segments[0] === "live" || segments[0] === "v") && segments[1]) {
    id = segments[1];
  } else {
    id = parsed.searchParams.get("v");
  }

  if (!id || !VIDEO_ID_RE.test(id)) return null;
  return buildParsed(id, isShort);
}

function buildParsed(id: string, isShort: boolean): ParsedYouTubeVideo {
  return {
    id,
    isShort,
    url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0`,
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

export function extractYouTubeId(raw: string | null | undefined): string | null {
  return parseYouTubeUrl(raw)?.id ?? null;
}

export type YouTubeChannelRef =
  | { kind: "id"; channelId: string }
  | { kind: "path"; path: string };

/**
 * Validates and normalizes a YouTube channel ID, @handle, or channel URL so the
 * server only ever requests safe paths on https://www.youtube.com.
 */
export function parseYouTubeChannel(raw: string | null | undefined): YouTubeChannelRef | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;

  if (CHANNEL_ID_RE.test(trimmed)) {
    return { kind: "id", channelId: trimmed };
  }
  if (/^@[A-Za-z0-9._-]{2,60}$/.test(trimmed)) {
    return { kind: "path", path: `/${trimmed}` };
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "youtube.com" && host !== "www.youtube.com" && host !== "m.youtube.com") return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  if (segments[0] === "channel" && segments[1] && CHANNEL_ID_RE.test(segments[1])) {
    return { kind: "id", channelId: segments[1] };
  }
  if (segments[0].startsWith("@") && /^@[A-Za-z0-9._-]{2,60}$/.test(segments[0])) {
    return { kind: "path", path: `/${segments[0]}` };
  }
  if ((segments[0] === "c" || segments[0] === "user") && segments[1] && /^[A-Za-z0-9._-]{2,60}$/.test(segments[1])) {
    return { kind: "path", path: `/${segments[0]}/${segments[1]}` };
  }

  return null;
}
