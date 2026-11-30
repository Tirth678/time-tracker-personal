/**
 * The numbers behind the Progress panel: study time per day and per name,
 * streaks, and what happened within one day.
 *
 * Pure functions. A "day" is a day in the device's time zone, and a session
 * belongs to the day it started on, as everywhere else in the app.
 */

import { restSeconds } from "./breaks";
import { startOfDay } from "./timer/format";
import {
  EARLIEST_SESSION_START_MS,
  MAX_ACTIVITY_ENTRIES,
  type ActivityEntry,
  type ActivityLog,
  type StudySession,
} from "./types";

/** What the statistics need to know about one session. */
export interface SessionEntry {
  /** When it started, in milliseconds since the epoch. */
  startedAt: number;
  /** Seconds studied. */
  seconds: number;
  name: string;
}

export function toEntry(session: Pick<StudySession, "startedAt" | "durationSeconds" | "name">): SessionEntry {
  return { startedAt: Date.parse(session.startedAt), seconds: session.durationSeconds, name: session.name };
}

/** Identifies a session without its id: no two sessions start in the same millisecond and last equally long. */
export function entryKey(entry: Pick<SessionEntry, "startedAt" | "seconds">): string {
  return `${entry.startedAt}:${entry.seconds}`;
}

// ───────────────────────────── the wire format ─────────────────────────────

/** Packs entries for GET /api/activity (and for the browser's cache of it). */
export function encodeActivity(entries: readonly SessionEntry[], truncated = false): ActivityLog {
  const positions = new Map<string, number>();
  const packed = entries.map((entry): ActivityEntry => {
    let position = positions.get(entry.name);
    if (position === undefined) {
      position = positions.size;
      positions.set(entry.name, position);
    }
    return [entry.startedAt, entry.seconds, position];
  });
  return { names: [...positions.keys()], entries: packed, truncated };
}

/** A century, in seconds: longer than any session. */
const MAX_SECONDS = 100 * 366 * 24 * 60 * 60;

/**
 * Unpacks an activity log. The input comes from the network or from storage,
 * so nothing about it is taken for granted: entries that make no sense are
 * skipped, and `null` is returned when it is not an activity log at all.
 */
export function decodeActivity(value: unknown): { entries: SessionEntry[]; truncated: boolean } | null {
  if (typeof value !== "object" || value === null) return null;
  const { names, entries, truncated } = value as Partial<Record<keyof ActivityLog, unknown>>;
  if (!Array.isArray(names) || !Array.isArray(entries)) return null;

  const decoded: SessionEntry[] = [];
  for (const entry of entries.slice(0, MAX_ACTIVITY_ENTRIES)) {
    if (!Array.isArray(entry)) continue;
    const [startedAt, seconds, position] = entry as unknown[];
    const name = typeof position === "number" ? names[position] : undefined;
    if (
      typeof startedAt === "number" &&
      Number.isFinite(startedAt) &&
      startedAt >= EARLIEST_SESSION_START_MS &&
      startedAt <= 8.64e15 &&
      typeof seconds === "number" &&
      seconds >= 0 &&
      seconds <= MAX_SECONDS &&
      typeof name === "string"
    ) {
      decoded.push({ startedAt: Math.round(startedAt), seconds: Math.floor(seconds), name });
    }
  }
  return { entries: decoded, truncated: truncated === true || entries.length > MAX_ACTIVITY_ENTRIES };
}

// ───────────────────────────── days ─────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The start of the day `days` after (or, when negative, before) the day that
 * starts at `dayStart`. Counts calendar days, so a day that is 23 or 25 hours
 * long because the clocks change is still one day.
 */
export function addDays(dayStart: number, days: number): number {
  const date = new Date(dayStart);
  date.setDate(date.getDate() + days);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Calendar days from the day starting at `from` to the one starting at `to`. */
export function daysBetween(from: number, to: number): number {
  return Math.round((to - from) / DAY_MS);
}

export interface DayTotal {
  seconds: number;
  sessions: number;
}

/** Study time per day, keyed by the start of the day. */
export function dailyTotals(entries: readonly SessionEntry[]): Map<number, DayTotal> {
  const days = new Map<number, DayTotal>();
  for (const entry of entries) {
    const day = startOfDay(entry.startedAt);
    const total = days.get(day);
    if (total) {
      total.seconds += entry.seconds;
      total.sessions += 1;
    } else {
      days.set(day, { seconds: entry.seconds, sessions: 1 });
    }
  }
  return days;
}

export interface Streaks {
  /**
   * Days in a row with study time, ending today — or ending yesterday while
   * nothing has been studied today yet, because the day is not over.
   */
  current: number;
  longest: number;
  studiedToday: boolean;
  /** Days with any study time at all. */
  activeDays: number;
}

export function streaks(days: ReadonlyMap<number, DayTotal>, today: number): Streaks {
  const active = [...days].filter(([, total]) => total.seconds > 0).map(([day]) => day);
  active.sort((a, b) => a - b);
  const studied = new Set(active);

  let longest = 0;
  let run = 0;
  let previous: number | null = null;
  for (const day of active) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  const studiedToday = studied.has(today);
  let current = 0;
  for (let day = studiedToday ? today : addDays(today, -1); studied.has(day); day = addDays(day, -1)) current += 1;

  return { current, longest, studiedToday, activeDays: active.length };
}

// ───────────────────────────── the heatmap ─────────────────────────────

/** 0 is a day without study time; 1 – 4 go from a little to a lot. */
export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell extends DayTotal {
  /** The start of the day. */
  day: number;
  level: HeatLevel;
  /** After today: shown as a blank. */
  future: boolean;
}

export interface Heatmap {
  /** One column per week, the oldest first. Each holds seven days, the first day of the week first. */
  weeks: HeatCell[][];
  /** The columns in which a month is labelled, with the start of a day in that month. */
  months: { week: number; day: number }[];
  /** A day with at least this many seconds gets the strongest colour. */
  fullAt: number;
}

/** Up to here a day counts as "a lot" for nobody: the scale never gets finer than this. */
const SMALLEST_FULL_SCALE_SECONDS = 60 * 60;

/**
 * The amount of study time that earns the strongest colour: what the user
 * manages on a very good day (the 90th percentile of the days with any study
 * time), so that one marathon does not make every other day look pale.
 */
export function heatScale(days: ReadonlyMap<number, DayTotal>): number {
  const amounts = [...days.values()].map((total) => total.seconds).filter((seconds) => seconds > 0);
  if (amounts.length === 0) return SMALLEST_FULL_SCALE_SECONDS;
  amounts.sort((a, b) => a - b);
  const veryGoodDay = amounts[Math.ceil(amounts.length * 0.9) - 1];
  return Math.max(veryGoodDay, SMALLEST_FULL_SCALE_SECONDS);
}

export function heatLevel(seconds: number, fullAt: number): HeatLevel {
  if (!(seconds > 0)) return 0;
  return Math.min(4, Math.max(1, Math.ceil((seconds / fullAt) * 4))) as HeatLevel;
}

/**
 * A calendar of the last `weekCount` weeks, the last one being the week that
 * contains `today`. `weekStartsOn` is the weekday of the top row (0 = Sunday).
 */
export function buildHeatmap(
  days: ReadonlyMap<number, DayTotal>,
  today: number,
  weekCount: number,
  weekStartsOn = 1,
): Heatmap {
  const fullAt = heatScale(days);
  const intoWeek = (new Date(today).getDay() - weekStartsOn + 7) % 7;
  const first = addDays(today, -intoWeek - 7 * (Math.max(1, weekCount) - 1));

  const weeks: HeatCell[][] = [];
  const monthStarts: { week: number; day: number }[] = [];
  const cursor = new Date(first);

  for (let week = 0; week < Math.max(1, weekCount); week += 1) {
    const column: HeatCell[] = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      cursor.setHours(0, 0, 0, 0);
      const day = cursor.getTime();
      const total = days.get(day);
      const future = day > today;
      const seconds = future ? 0 : (total?.seconds ?? 0);
      column.push({ day, seconds, sessions: future ? 0 : (total?.sessions ?? 0), level: heatLevel(seconds, fullAt), future });
      if (cursor.getDate() === 1 && !future) monthStarts.push({ week, day });
      // Noon is a safe place to step from: no clock change can move it to another date.
      cursor.setHours(12);
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(column);
  }

  // The first column gets a label too, unless the next month's label would sit on top of it.
  const months = monthStarts.length === 0 || monthStarts[0].week >= 3 ? [{ week: 0, day: first }, ...monthStarts] : monthStarts;
  return { weeks, months, fullAt };
}

// ───────────────────────────── names ─────────────────────────────

/**
 * What makes two session names the same subject: capital letters and the
 * amount of white space do not ("LOCK IN", "Lock in" and "lock  in" are one).
 */
export function nameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export interface NameTotal extends DayTotal {
  key: string;
  /** The name as it was written most recently. */
  name: string;
  firstAt: number;
  lastAt: number;
  /** The longest single session, in seconds. */
  longestSeconds: number;
}

/** Study time per session name, the most studied first. */
export function nameTotals(entries: readonly SessionEntry[]): NameTotal[] {
  const totals = new Map<string, NameTotal>();
  for (const entry of entries) {
    const key = nameKey(entry.name);
    const total = totals.get(key);
    if (!total) {
      totals.set(key, {
        key,
        name: entry.name,
        seconds: entry.seconds,
        sessions: 1,
        firstAt: entry.startedAt,
        lastAt: entry.startedAt,
        longestSeconds: entry.seconds,
      });
      continue;
    }
    total.seconds += entry.seconds;
    total.sessions += 1;
    total.longestSeconds = Math.max(total.longestSeconds, entry.seconds);
    total.firstAt = Math.min(total.firstAt, entry.startedAt);
    if (entry.startedAt >= total.lastAt) {
      total.lastAt = entry.startedAt;
      total.name = entry.name;
    }
  }
  return [...totals.values()].sort((a, b) => b.seconds - a.seconds || b.lastAt - a.lastAt || (a.key < b.key ? -1 : 1));
}

// ───────────────────────────── charts over time ─────────────────────────────

export type BucketUnit = "day" | "month" | "year";

export interface Bucket extends DayTotal {
  /** The start of the day, month or year. */
  start: number;
}

function bucketStart(ms: number, unit: BucketUnit): number {
  const date = new Date(ms);
  if (unit === "day") return startOfDay(ms);
  return new Date(date.getFullYear(), unit === "month" ? date.getMonth() : 0, 1).getTime();
}

function previousBucket(start: number, unit: BucketUnit): number {
  if (unit === "day") return addDays(start, -1);
  const date = new Date(start);
  return unit === "month"
    ? new Date(date.getFullYear(), date.getMonth() - 1, 1).getTime()
    : new Date(date.getFullYear() - 1, 0, 1).getTime();
}

/**
 * Study time in each of the last `count` days, months or years, the oldest
 * first and the one containing `now` last. Empty ones are included.
 */
export function buckets(entries: readonly SessionEntry[], unit: BucketUnit, now: number, count: number): Bucket[] {
  const result: Bucket[] = [];
  let start = bucketStart(now, unit);
  for (let index = 0; index < Math.max(1, count); index += 1) {
    result.unshift({ start, seconds: 0, sessions: 0 });
    start = previousBucket(start, unit);
  }

  const position = new Map(result.map((bucket, index) => [bucket.start, index]));
  for (const entry of entries) {
    const bucket = result[position.get(bucketStart(entry.startedAt, unit)) ?? -1];
    if (bucket) {
      bucket.seconds += entry.seconds;
      bucket.sessions += 1;
    }
  }
  return result;
}

/** The stretch of time a chart covers. */
export type Period = "7d" | "30d" | "12m" | "all";

/** The first instant of a period that ends today (`-Infinity` for all time). */
export function periodStart(period: Period, today: number): number {
  if (period === "7d") return addDays(today, -6);
  if (period === "30d") return addDays(today, -29);
  if (period === "12m") {
    const date = new Date(today);
    return new Date(date.getFullYear(), date.getMonth() - 11, 1).getTime();
  }
  return Number.NEGATIVE_INFINITY;
}

/**
 * How a period is cut into bars: by day for the short ones and by month for a
 * year. All time depends on how far back it goes (`firstAt`, the start of the
 * earliest session): days for the first month, then months, and years once
 * there are more than two of them.
 */
export function chartPlan(period: Period, firstAt: number | null, now: number): { unit: BucketUnit; count: number } {
  if (period === "7d") return { unit: "day", count: 7 };
  if (period === "30d") return { unit: "day", count: 30 };
  if (period === "12m") return { unit: "month", count: 12 };

  const today = startOfDay(now);
  const first = Math.min(firstAt ?? now, now);
  const days = daysBetween(startOfDay(first), today) + 1;
  if (days <= 31) return { unit: "day", count: Math.max(7, days) };
  const months = spanIn("month", first, now);
  if (months <= 24) return { unit: "month", count: Math.max(6, months) };
  return { unit: "year", count: spanIn("year", first, now) };
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
/** Where the scale of a chart may end: amounts that read well, and whose half does too. */
const SCALE_STEPS = [10, 20, 30, 60, 120, 180, 240, 360, 480, 600, 720, 960, 1200, 1440].map((minutes) => minutes * MINUTE);

/** The top of the scale for a chart whose tallest bar is `seconds`. */
export function niceCeiling(seconds: number): number {
  const step = SCALE_STEPS.find((candidate) => candidate >= seconds);
  if (step !== undefined) return step;

  const hours = seconds / HOUR;
  const magnitude = 10 ** Math.floor(Math.log10(hours));
  const factor = [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((candidate) => candidate * magnitude >= hours) ?? 10;
  return Math.round(factor * magnitude) * HOUR;
}

/** How many months (or years) there are from the one containing `from` to the one containing `to`, both included. */
export function spanIn(unit: "month" | "year", from: number, to: number): number {
  const a = new Date(from);
  const b = new Date(to);
  const years = b.getFullYear() - a.getFullYear();
  return Math.max(1, (unit === "year" ? years : years * 12 + b.getMonth() - a.getMonth()) + 1);
}

// ───────────────────────────── one day ─────────────────────────────

export interface Stretch {
  /** Both in milliseconds since the epoch. */
  from: number;
  to: number;
}

export interface SessionTimeline {
  start: number;
  end: number;
  /** The stretches of study, in order. One stretch covering everything when the breaks were not recorded. */
  focus: Stretch[];
  /** The pauses and breaks in between, or `null` when they were not recorded. */
  breaks: Stretch[] | null;
  /** Seconds between start and end that were not studied. */
  restSeconds: number;
}

/** Lays a session out in time: when was studied, and when not. */
export function sessionTimeline(session: StudySession): SessionTimeline {
  const start = Date.parse(session.startedAt);
  const end = Math.max(start, Date.parse(session.endedAt));
  const rest = restSeconds(session);
  if (!session.breaks) return { start, end, focus: [{ from: start, to: end }], breaks: null, restSeconds: rest };

  const breaks = session.breaks
    .map(([from, to]): Stretch => ({ from: Math.min(end, start + from * 1000), to: Math.min(end, start + to * 1000) }))
    .filter((stretch) => stretch.to > stretch.from);

  const focus: Stretch[] = [];
  let from = start;
  for (const pause of breaks) {
    if (pause.from > from) focus.push({ from, to: pause.from });
    from = Math.max(from, pause.to);
  }
  if (end > from || focus.length === 0) focus.push({ from, to: end });

  return { start, end, focus, breaks, restSeconds: rest };
}

export interface DaySummary {
  /** Seconds studied. */
  focusSeconds: number;
  /** Seconds of pauses and breaks inside the sessions. */
  restSeconds: number;
  /** Seconds between the end of one session and the start of the next. */
  betweenSeconds: number;
  /** When the first session started and the last one ended; `null` on a day without sessions. */
  from: number | null;
  to: number | null;
}

/** Sums a day up. `sessions` must be in the order they started. */
export function summarizeDay(sessions: readonly StudySession[]): DaySummary {
  const summary: DaySummary = { focusSeconds: 0, restSeconds: 0, betweenSeconds: 0, from: null, to: null };
  for (const session of sessions) {
    const start = Date.parse(session.startedAt);
    const end = Math.max(start, Date.parse(session.endedAt));
    summary.focusSeconds += session.durationSeconds;
    summary.restSeconds += restSeconds(session);
    if (summary.to !== null && start > summary.to) summary.betweenSeconds += Math.round((start - summary.to) / 1000);
    summary.from = summary.from === null ? start : Math.min(summary.from, start);
    summary.to = summary.to === null ? end : Math.max(summary.to, end);
  }
  return summary;
}
