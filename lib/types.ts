/**
 * Types shared by the browser app and the Express API.
 * Keep this file free of runtime dependencies so both sides can import it.
 */

export const TIMER_MODES = ["stopwatch", "pomodoro"] as const;
export type TimerMode = (typeof TIMER_MODES)[number];

export const SESSION_NAME_MAX_LENGTH = 120;
export const DEFAULT_SESSION_NAME = "Untitled session";

/** No session can have started before this: a guard against broken clocks and damaged data. */
export const EARLIEST_SESSION_START_MS = Date.UTC(2000, 0, 1);
/** Most focus rounds a single session can claim. */
export const MAX_POMODOROS_COMPLETED = 100_000;
/** Most pauses and breaks recorded for a single session. */
export const MAX_SESSION_BREAKS = 500;

/**
 * A pause or a Pomodoro break inside a session: `[from, to]`, in whole seconds
 * after the session's `startedAt`.
 */
export type SessionBreak = [from: number, to: number];

/** A finished study session — the record that is stored in the database. */
export interface StudySession {
  /** UUID generated in the browser, which makes saving idempotent. */
  id: string;
  name: string;
  mode: TimerMode;
  /** ISO 8601 instant at which the session was started. */
  startedAt: string;
  /** ISO 8601 instant at which studying stopped: the end of the last stretch of focus. */
  endedAt: string;
  /** Time actually studied: pauses and Pomodoro breaks are excluded. */
  durationSeconds: number;
  /** Full focus rounds finished (always 0 for stopwatch sessions). */
  pomodorosCompleted: number;
  /**
   * The pauses and breaks between `startedAt` and `endedAt`, in order and
   * without overlaps. Missing for sessions recorded before breaks were tracked:
   * for those only the total (`endedAt - startedAt - durationSeconds`) is known.
   */
  breaks?: SessionBreak[];
}

/** GET /api/stats */
export interface StudyStats {
  totalSeconds: number;
  sessionCount: number;
  /** Seconds studied in sessions that started at or after `todayStart`. */
  todaySeconds: number;
}

/** GET /api/sessions */
export interface SessionPage {
  sessions: StudySession[];
  /** Pass back as `cursor` to fetch the next (older) page; null on the last page. */
  nextCursor: string | null;
}

/** Most sessions one answer of GET /api/activity carries. */
export const MAX_ACTIVITY_ENTRIES = 20_000;

/**
 * One session, reduced to what the charts are drawn from:
 * `[startedAt in milliseconds since the epoch, seconds studied, position of its name in names]`.
 */
export type ActivityEntry = [startedAtMs: number, durationSeconds: number, nameIndex: number];

/** GET /api/activity — the whole history in compact form, newest session first. */
export interface ActivityLog {
  /** The distinct session names. Entries refer to them by position. */
  names: string[];
  entries: ActivityEntry[];
  /** True when there are more than `MAX_ACTIVITY_ENTRIES` sessions: the oldest are left out. */
  truncated: boolean;
}

/** POST /api/sessions */
export interface SaveSessionsResult {
  /** Sessions stored by this request. */
  saved: number;
  /** Valid sessions that had already been stored by an earlier request. */
  duplicates: number;
  /** Sessions that failed validation and were not stored. */
  rejected: RejectedSession[];
}

export interface RejectedSession {
  /** Position of the session in the request's `sessions` array. */
  index: number;
  id: string | null;
  issues: { path: string; message: string }[];
}

/** GET /api/health */
export interface HealthStatus {
  ok: boolean;
  database: "connected" | "not_configured" | "unreachable";
  cause?: string;
}

export interface MusicPlaylist {
  playlistId: string;
}

/** Shape of every other non-2xx JSON response from the API. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
