/**
 * Talking to YouTube's embedded player, and remembering where it was.
 *
 * The player is a page from another site inside an iframe. Once this app has
 * told it that it is listening, it reports what it is doing in JSON messages.
 * None of that is needed for playing: a player that never answers still works,
 * the app then just cannot show a title or continue where it stopped.
 *
 * Pure functions; the component in `components/PlayerDock.tsx` does the talking.
 */

import { isVideoId, sanitizePosition, type PlaybackPosition } from "../youtube";

/** Where the player's messages come from, and the only place commands are sent to. */
export const YOUTUBE_ORIGIN = "https://www.youtube.com";

export type PlayerState = "unstarted" | "ended" | "playing" | "paused" | "buffering" | "cued";

const STATES: Readonly<Record<number, PlayerState>> = {
  [-1]: "unstarted",
  0: "ended",
  1: "playing",
  2: "paused",
  3: "buffering",
  5: "cued",
};

/** Why the player could not play a video. */
export type PlayerProblem =
  /** Removed, private, or never existed. */
  | "unavailable"
  /** Its owner does not allow it to be played on other sites. */
  | "not-embeddable"
  /** Anything else, including a browser that cannot play it. */
  | "failed";

const PROBLEMS: Readonly<Record<number, PlayerProblem>> = {
  2: "unavailable",
  100: "unavailable",
  101: "not-embeddable",
  150: "not-embeddable",
};

/** What one message from the player tells: only the parts it mentions are present. */
export interface PlayerUpdate {
  state?: PlayerState;
  /** Seconds into the current video. */
  seconds?: number;
  video?: string;
  title?: string;
  /** The position of the current video in its playlist, counted from 0. */
  index?: number;
  /** How many videos the playlist has. */
  count?: number;
  muted?: boolean;
  problem?: PlayerProblem;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Nothing the player says is anywhere near this long. */
const MAX_MESSAGE_LENGTH = 500_000;
const MAX_TITLE_LENGTH = 200;

function cleanTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const title = value.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH);
  return title === "" ? undefined : title;
}

/**
 * Reads a message from the player. Returns `null` for anything that is not
 * one, or that says nothing this app uses: other scripts post messages too.
 */
export function parsePlayerMessage(data: unknown): PlayerUpdate | null {
  let message: unknown = data;
  if (typeof data === "string") {
    if (data.length > MAX_MESSAGE_LENGTH) return null;
    try {
      message = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!isRecord(message)) return null;

  const { event, info } = message;
  const update: PlayerUpdate = {};

  if (event === "onStateChange" && typeof info === "number") {
    if (STATES[info]) update.state = STATES[info];
  } else if (event === "onError" && typeof info === "number") {
    update.problem = PROBLEMS[info] ?? "failed";
  } else if ((event === "infoDelivery" || event === "initialDelivery") && isRecord(info)) {
    if (typeof info.playerState === "number" && STATES[info.playerState]) update.state = STATES[info.playerState];
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime) && info.currentTime >= 0) {
      update.seconds = info.currentTime;
    }
    if (isRecord(info.videoData)) {
      if (isVideoId(info.videoData.video_id)) update.video = info.videoData.video_id;
      const title = cleanTitle(info.videoData.title);
      if (title) update.title = title;
    }
    if (Array.isArray(info.playlist) && info.playlist.length > 0) update.count = info.playlist.length;
    if (typeof info.playlistIndex === "number" && Number.isInteger(info.playlistIndex) && info.playlistIndex >= 0) {
      update.index = info.playlistIndex;
    }
    if (typeof info.muted === "boolean") update.muted = info.muted;
  }

  return Object.keys(update).length > 0 ? update : null;
}

/** Tells the player that this page wants to hear from it. Sent until it answers. */
export function listeningMessage(id: string): string {
  return JSON.stringify({ event: "listening", id, channel: "widget" });
}

/** Asks the player to report an event (`onStateChange`, `onError`) as it happens. */
export function subscribeMessage(id: string, event: "onStateChange" | "onError"): string {
  return JSON.stringify({ event: "command", func: "addEventListener", args: [event], id, channel: "widget" });
}

/** What the buttons beside the player can ask of it. */
export type PlayerCommand = "playVideo" | "pauseVideo" | "nextVideo" | "previousVideo" | "mute" | "unMute";

export function commandMessage(id: string, command: PlayerCommand): string {
  return JSON.stringify({ event: "command", func: command, args: [], id, channel: "widget" });
}

// ───────────────────────────── what is on, and where ─────────────────────────────

/** Everything known about the player right now, gathered from its messages. */
export interface PlayerStatus {
  state: PlayerState | null;
  video: string | null;
  /** The title of `video`; `null` until the player has named it. */
  title: string | null;
  seconds: number;
  index: number | null;
  count: number | null;
  /** Whether its sound is off; `null` until the player has said. */
  muted: boolean | null;
  problem: PlayerProblem | null;
}

export const NO_STATUS: PlayerStatus = {
  state: null,
  video: null,
  title: null,
  seconds: 0,
  index: null,
  count: null,
  muted: null,
  problem: null,
};

/** Whether the player is playing, as far as it has said (`null`: it has not). Loading counts as playing. */
export function isPlaying(status: PlayerStatus): boolean | null {
  return status.state === null ? null : status.state === "playing" || status.state === "buffering";
}

/**
 * A press on one of the buttons beside the player: what was asked for, and
 * what the player was reporting at that moment (`null`: nothing yet).
 */
export interface Press<T> {
  value: T;
  reportedThen: T | null;
}

/**
 * The press as it stands once the player reports `reported`: over as soon as
 * the player has said something else than it did then. Its word counts again,
 * and the press must not count a second time when the player later returns to
 * what it was doing before.
 */
export function keepPress<T>(press: Press<T> | null, reported: T | null): Press<T> | null {
  return press !== null && press.reportedThen === reported ? press : null;
}

/**
 * What a button shows: what was pressed while that still stands, otherwise
 * what the player reports, and `assumed` for a player that has said nothing.
 */
export function shownValue<T>(press: Press<T> | null, reported: T | null, assumed: T): T {
  const standing = keepPress(press, reported);
  return standing !== null ? standing.value : (reported ?? assumed);
}

/** Takes one message into account. Returns the same object when nothing changed. */
export function applyUpdate(status: PlayerStatus, update: PlayerUpdate): PlayerStatus {
  const next: PlayerStatus = { ...status };

  if (update.video !== undefined && update.video !== status.video) {
    next.video = update.video;
    // The title, the position and any problem belonged to the previous video.
    next.title = null;
    next.seconds = 0;
    next.problem = null;
  }
  if (update.title !== undefined) next.title = update.title;
  if (update.seconds !== undefined) next.seconds = update.seconds;
  if (update.index !== undefined) next.index = update.index;
  if (update.count !== undefined) next.count = update.count;
  if (update.muted !== undefined) next.muted = update.muted;
  if (update.state !== undefined) {
    next.state = update.state;
    if (update.state === "playing") next.problem = null;
  }
  if (update.problem !== undefined) next.problem = update.problem;

  const changed = (Object.keys(next) as (keyof PlayerStatus)[]).some((key) => next[key] !== status[key]);
  return changed ? next : status;
}

/** A position this close to the start is not worth coming back to. */
const WORTH_RESUMING_FROM_SECONDS = 5;

/**
 * Where to continue next time, or `null` to begin at the beginning: when
 * nothing has played yet, and when everything has been played to the end.
 */
export function positionToKeep(status: PlayerStatus): PlaybackPosition | null {
  if (status.video === null) return null;
  const lastOne = status.count === null || status.index === null || status.index >= status.count - 1;
  if (status.state === "ended" && lastOne) return null;
  // A video of a playlist that has ended is followed by the next one in a moment.
  const seconds = status.state === "ended" ? 0 : Math.floor(status.seconds);
  if (seconds < WORTH_RESUMING_FROM_SECONDS && (status.index ?? 0) === 0) return null;
  return { video: status.video, seconds };
}

// ───────────────────────────── remembering it ─────────────────────────────

export const PLAYER_STORAGE_KEY = "study-tracker:player:v1";

/** What is remembered about the playlist or video that was played last. */
export interface PlayerMemory {
  position: PlaybackPosition | null;
  /** The title of the video that was on, for showing before the player has loaded. */
  title: string | null;
}

/** `key` says which playlist or video the memory is of: its `sourceKey`. */
export function encodeMemory(key: string, memory: PlayerMemory): unknown {
  return { source: key, position: memory.position, title: memory.title };
}

/** Reads what was stored. It only counts for the playlist or video it was stored for. */
export function decodeMemory(value: unknown, key: string): PlayerMemory {
  if (!isRecord(value) || value.source !== key) return { position: null, title: null };
  return { position: sanitizePosition(value.position), title: cleanTitle(value.title) ?? null };
}

/** `12:34` or `1:02:03`: a position in a video. */
export function formatPosition(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
