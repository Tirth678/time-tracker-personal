/**
 * The pauses and breaks inside a session. Shared by the browser, which records
 * them, and the API, which stores them. No runtime dependencies.
 */

import { MAX_SESSION_BREAKS, type SessionBreak, type StudySession } from "./types";

/** Whether `value` is a pair of finite numbers, whatever they mean. */
function isPair(value: unknown): value is readonly [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

/**
 * Turns any list of `[from, to]` pairs into valid breaks for a session that
 * lasted `spanSeconds`: whole seconds, inside the session, in order, without
 * overlaps and without empty entries. Returns `undefined` when `value` is not
 * a list of pairs at all, which means "the breaks are not known".
 */
export function normalizeBreaks(value: unknown, spanSeconds: number): SessionBreak[] | undefined {
  if (!Array.isArray(value) || !value.every(isPair)) return undefined;

  const span = Math.max(0, Math.floor(spanSeconds));
  const clamp = (seconds: number) => Math.min(span, Math.max(0, Math.round(seconds)));

  const sorted = (value as (readonly [number, number])[])
    .map(([from, to]): SessionBreak => [clamp(from), clamp(to)])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: SessionBreak[] = [];
  for (const [from, to] of sorted) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }

  if (merged.length <= MAX_SESSION_BREAKS) return merged;
  // Far more pauses than anyone makes: keep the longest ones.
  return [...merged]
    .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
    .slice(0, MAX_SESSION_BREAKS)
    .sort((a, b) => a[0] - b[0]);
}

/** The wall-clock length of a session in whole seconds, from start to end. */
export function spanSeconds(session: Pick<StudySession, "startedAt" | "endedAt">): number {
  return Math.max(0, Math.round((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 1000));
}

/**
 * Seconds of a session that were not studied. Exact when the breaks were
 * recorded; otherwise the difference between its length and the time studied.
 */
export function restSeconds(session: StudySession): number {
  if (session.breaks) return session.breaks.reduce((sum, [from, to]) => sum + (to - from), 0);
  return Math.max(0, spanSeconds(session) - session.durationSeconds);
}
