/**
 * YouTube links: what a pasted link points to, how the choice is stored, and
 * the address of the player for it. Pure functions; nothing here talks to
 * YouTube. Shared by the browser and the API, which checks what it stores.
 */

/** A playlist (optionally entered at one of its videos), or a single video. */
export type YouTubeSource =
  | { kind: "playlist"; list: string; video?: string; start?: number }
  | { kind: "video"; video: string; start?: number };

export type YouTubeLinkProblem =
  /** Not a YouTube address at all. */
  | "not-youtube"
  /** A YouTube page that is neither a playlist nor a video (a channel, a search, …). */
  | "nothing-to-play"
  /** A list that only exists for the signed-in user, such as Watch later. */
  | "private-list";

export type YouTubeLink = { ok: true; source: YouTubeSource } | { ok: false; problem: YouTubeLinkProblem };

const VIDEO_ID_SHAPE = /^[A-Za-z0-9_-]{11}$/;
/** YouTube's word, in the place of a video id, for "whatever the playlist starts with". It has the shape of an id. */
const WHOLE_PLAYLIST = "videoseries";
export const isVideoId = (value: unknown): value is string =>
  typeof value === "string" && VIDEO_ID_SHAPE.test(value) && value !== WHOLE_PLAYLIST;
const LIST_ID = /^[A-Za-z0-9_-]{12,100}$/;
/** Watch later, Liked videos, Liked music: they belong to an account and cannot be played anywhere else. */
const PRIVATE_LISTS = new Set(["WL", "LL", "LM"]);
/** A playlist id on its own, as some people copy it out of the address. */
const BARE_LIST_ID = /^(?:PL|UU|FL|OLAK5uy_)[A-Za-z0-9_-]{10,98}$/;

const HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);
/** Addresses of the form /<kind>/<video id>. */
const VIDEO_PATHS = new Set(["embed", "shorts", "live", "v"]);

const MAX_START_SECONDS = 24 * 60 * 60;

/** Reads a start time as YouTube writes it: `90`, `90s`, `1m30s`, `1h2m3s`. */
function startSeconds(text: string | null): number | undefined {
  const match = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(text?.trim() ?? "");
  if (!match || match[0] === "") return undefined;
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return seconds > 0 && seconds <= MAX_START_SECONDS ? seconds : undefined;
}

/** Works out what a pasted link (or playlist id) points to. */
export function parseYouTubeLink(text: string): YouTubeLink {
  const input = text.trim();
  if (BARE_LIST_ID.test(input)) return { ok: true, source: { kind: "playlist", list: input } };

  let url: URL;
  try {
    // Links are often copied without the "https://".
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
  } catch {
    return { ok: false, problem: "not-youtube" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, problem: "not-youtube" };

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  let video: string | null = null;

  if (SHORT_HOSTS.has(host)) {
    video = segments[0] ?? null;
  } else if (HOSTS.has(host)) {
    if (segments[0] === "watch") video = url.searchParams.get("v");
    else if (VIDEO_PATHS.has(segments[0])) video = segments[1] ?? null;
  } else {
    return { ok: false, problem: "not-youtube" };
  }

  const list = url.searchParams.get("list");
  const start = startSeconds(url.searchParams.get("t")) ?? startSeconds(url.searchParams.get("start"));
  const validVideo = isVideoId(video) ? video : null;

  if (list !== null && PRIVATE_LISTS.has(list)) return { ok: false, problem: "private-list" };
  if (list !== null && LIST_ID.test(list)) {
    return {
      ok: true,
      source: { kind: "playlist", list, ...(validVideo ? { video: validVideo, ...(start ? { start } : {}) } : {}) },
    };
  }
  if (validVideo) return { ok: true, source: { kind: "video", video: validVideo, ...(start ? { start } : {}) } };
  return { ok: false, problem: "nothing-to-play" };
}

/**
 * Checks a source that was read from storage. Its parts end up in the address
 * of an embedded page, so only exactly the expected shapes are let through.
 */
export function sanitizeYouTubeSource(value: unknown): YouTubeSource | null {
  if (typeof value !== "object" || value === null) return null;
  const { kind, list, video, start } = value as Record<string, unknown>;

  const validVideo = isVideoId(video) ? video : null;
  const validStart =
    typeof start === "number" && Number.isInteger(start) && start > 0 && start <= MAX_START_SECONDS ? start : null;
  const from = validStart ? { start: validStart } : {};

  if (kind === "playlist" && typeof list === "string" && LIST_ID.test(list) && !PRIVATE_LISTS.has(list)) {
    return { kind: "playlist", list, ...(validVideo ? { video: validVideo, ...from } : {}) };
  }
  if (kind === "video" && validVideo) return { kind: "video", video: validVideo, ...from };
  return null;
}

/** Tells one playlist or video from another, wherever in it playback starts. */
export function sourceKey(source: YouTubeSource): string {
  return source.kind === "playlist" ? `playlist:${source.list}` : `video:${source.video}`;
}

// ───────────────────────────── as kept in the database ─────────────────────────────

/** A single video is stored as this prefix and its id; a playlist as its id alone. */
const VIDEO_REFERENCE_PREFIX = "video:";

/** What is stored for a source. Only what identifies it: not where in it playback starts. */
export function toReference(source: YouTubeSource): string {
  return source.kind === "playlist" ? source.list : `${VIDEO_REFERENCE_PREFIX}${source.video}`;
}

/** Reads what was stored. `null` for anything that is not a playlist or a video. */
export function fromReference(value: unknown): YouTubeSource | null {
  if (typeof value !== "string") return null;
  if (value.startsWith(VIDEO_REFERENCE_PREFIX)) {
    const video = value.slice(VIDEO_REFERENCE_PREFIX.length);
    return isVideoId(video) ? { kind: "video", video } : null;
  }
  if (LIST_ID.test(value)) return { kind: "playlist", list: value };
  // The first version of the player stored a video id that was pasted on its own as if it were a playlist.
  return isVideoId(value) ? { kind: "video", video: value } : null;
}

/** A link that leads to a source: what is sent to the API to have it stored. */
export function canonicalLink(source: YouTubeSource): string {
  return source.kind === "playlist"
    ? `https://www.youtube.com/playlist?list=${source.list}`
    : `https://www.youtube.com/watch?v=${source.video}`;
}

/**
 * What is stored for a pasted link or playlist id, or `null` when it is
 * nothing that can be played. The API checks its input with this.
 */
export function parseYouTubePlaylistId(input: string): string | null {
  const link = parseYouTubeLink(input);
  return link.ok ? toReference(link.source) : null;
}

// ───────────────────────────── the player ─────────────────────────────

/** Where playback was when the player was last seen. */
export interface PlaybackPosition {
  video: string;
  seconds: number;
}

export function sanitizePosition(value: unknown): PlaybackPosition | null {
  if (typeof value !== "object" || value === null) return null;
  const { video, seconds } = value as Record<string, unknown>;
  if (!isVideoId(video)) return null;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  return { video, seconds: Math.min(Math.floor(seconds), MAX_START_SECONDS) };
}

/**
 * The address of YouTube's embedded player for a source.
 *
 * `origin` is the address of this app: YouTube asks for it before it lets the
 * page follow what the player is doing. `resume` continues where playback was
 * left, in place of where the link itself starts.
 */
export function embedUrl(
  source: YouTubeSource,
  options: { origin: string; autoplay?: boolean; resume?: PlaybackPosition | null },
): string {
  // A single video can only be resumed as itself.
  const resume = options.resume && (source.kind === "playlist" || options.resume.video === source.video) ? options.resume : null;
  const video = resume?.video ?? source.video;
  const start = resume ? resume.seconds : source.start;

  const params = new URLSearchParams();
  if (source.kind === "playlist") params.set("list", source.list);
  if (start && start > 0) params.set("start", String(Math.floor(start)));
  params.set("enablejsapi", "1");
  params.set("origin", options.origin);
  params.set("playsinline", "1");
  params.set("rel", "0");
  if (options.autoplay) params.set("autoplay", "1");

  return `https://www.youtube.com/embed/${video ?? WHOLE_PLAYLIST}?${params}`;
}
