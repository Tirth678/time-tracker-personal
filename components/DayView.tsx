"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { selectLiveSession, selectRange, type HistoryItem } from "@/lib/client/tracker-store";
import { addDays, daysBetween, sessionTimeline, summarizeDay, type DayTotal } from "@/lib/insights";
import { isRunning } from "@/lib/timer/engine";
import {
  dayLabel,
  fromDateInput,
  fullDate,
  hourOfDay,
  roughDuration,
  spokenDuration,
  timeOfDay,
  timeRange,
  toDateInput,
} from "@/lib/timer/format";
import type { StudySession } from "@/lib/types";

import { SessionRow } from "./SessionRow";
import { useNow, useStore, useTracker } from "./tracker";
import { IconButton } from "./ui";

const HOUR_MS = 60 * 60 * 1000;

/** How long ago a day was, for days that have no name of their own: `3 days ago`, `2 weeks ago`. */
function howLongAgo(day: number, today: number): string {
  const days = daysBetween(day, today);
  if (days < 14) return `${days} days ago`;
  if (days < 70) return `${Math.floor(days / 7)} weeks ago`;
  const months = Math.max(2, Math.round(days / 30.44));
  if (months < 24) return `${months} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
}

/** The session in progress, kept up to date second by second. */
function LiveRow({ gap }: { gap: number }) {
  const timer = useTracker((state) => state.timer);
  const settings = useTracker((state) => state.settings);
  const now = useNow(timer !== null && isRunning(timer));
  const session = timer ? selectLiveSession({ timer, settings }, now) : null;
  if (!session) return null;

  return (
    <SessionRow
      session={{ ...session, pending: false, rejected: false }}
      flagPending={false}
      breaksOpen
      live
      lead={<Gap seconds={gap} />}
    />
  );
}

/** The time between two sessions, when it is long enough to mention. */
function Gap({ seconds }: { seconds: number }) {
  if (seconds < 60) return null;
  return (
    <p className="flex items-center gap-3 px-3 py-1 text-[11px] text-white/35">
      <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
      {roughDuration(seconds)} between sessions
      <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
    </p>
  );
}

/** How far apart the hour marks are, for a stretch of this many hours. */
function tickEvery(hours: number): number {
  if (hours <= 6) return 1;
  if (hours <= 12) return 2;
  if (hours <= 24) return 4;
  return Math.ceil(hours / 6);
}

/**
 * The day drawn along a line: studying in white, pauses and breaks in green,
 * and nothing where no session was running.
 */
function Timeline({ sessions }: { sessions: readonly StudySession[] }) {
  const lines = useMemo(() => sessions.map(sessionTimeline), [sessions]);
  if (lines.length === 0) return null;

  // From the full hour before the first session to the one after the last.
  const from = Math.floor(Math.min(...lines.map((line) => line.start)) / HOUR_MS) * HOUR_MS;
  const until = Math.max(from + HOUR_MS, Math.ceil(Math.max(...lines.map((line) => line.end)) / HOUR_MS) * HOUR_MS);
  const hours = Math.round((until - from) / HOUR_MS);
  const step = tickEvery(hours);
  const ticks = Array.from({ length: Math.floor(hours / step) + 1 }, (_, index) => from + index * step * HOUR_MS);
  const place = (start: number, end: number) => ({
    left: `${((start - from) / (until - from)) * 100}%`,
    width: `${((end - start) / (until - from)) * 100}%`,
  });

  return (
    <div aria-hidden="true">
      <div className="relative h-7 overflow-hidden rounded-lg bg-white/[0.06]">
        {ticks.slice(1, -1).map((tick) => (
          <span key={tick} className="absolute inset-y-0 w-px bg-white/[0.08]" style={{ left: place(from, tick).width }} />
        ))}
        {lines.map((line, index) => (
          <span key={`${line.start}:${index}`}>
            {line.focus.map((stretch) => (
              <span
                key={stretch.from}
                // Without a record of its breaks, a session is one stretch that includes them.
                className={`absolute inset-y-0 min-w-[2px] ${line.breaks ? "bg-white/85" : "bg-white/55"}`}
                style={place(stretch.from, stretch.to)}
              />
            ))}
            {line.breaks?.map((pause) => (
              <span
                key={pause.from}
                className="absolute inset-y-0 min-w-px bg-emerald-300/45"
                style={place(pause.from, pause.to)}
              />
            ))}
          </span>
        ))}
      </div>
      <div className="relative mt-1.5 h-3 text-[10px] leading-none text-white/40 tabular-nums">
        {ticks.map((tick, index) => (
          <span
            key={tick}
            className={`absolute whitespace-nowrap ${
              index === 0 ? "" : index === ticks.length - 1 && tick === until ? "-translate-x-full" : "-translate-x-1/2"
            }`}
            style={{ left: place(from, tick).width }}
          >
            {hourOfDay(tick)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Figure({ label, value, spoken }: { label: string; value: string; spoken?: string }) {
  return (
    <div>
      <dt className="text-[10px] font-medium tracking-[0.16em] whitespace-nowrap text-white/45 uppercase">{label}</dt>
      <dd className="mt-1 text-[15px] whitespace-nowrap text-white/90 tabular-nums" aria-label={spoken}>
        {value}
      </dd>
    </div>
  );
}

/**
 * One day in full: when each session started and ended, the pauses and breaks
 * inside it, and the time between sessions.
 */
export function DayView({
  day,
  today,
  now,
  known,
  running,
  onChange,
}: {
  /** The start of the day that is shown. */
  day: number;
  today: number;
  now: number;
  /** What the statistics know about the day, shown while its sessions are on their way. */
  known: DayTotal | undefined;
  /** The session in progress, as it stands. */
  running: StudySession | null;
  onChange: (day: number) => void;
}) {
  const store = useStore();
  const local = useTracker((state) => state.local);
  const remote = useTracker((state) => state.remote);
  const older = useTracker((state) => state.older);
  const usesDatabase = useTracker((state) => state.sync.status !== "local" && state.sync.status !== "idle");
  const dateId = useId();
  const dateInput = useRef<HTMLInputElement>(null);

  const next = addDays(day, 1);
  const loaded = useMemo(() => selectRange({ local, remote, older }, day, next), [local, remote, older, day, next]);

  // The history is loaded a page at a time. A day further back than the pages reach is asked for on its own.
  const [fetched, setFetched] = useState<ReadonlyMap<number, StudySession[]>>(() => new Map());
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ day: number; attempt: number } | null>(null);
  const missing = !loaded.complete && !fetched.has(day);
  const failed = missing && failure !== null && failure.day === day && failure.attempt === attempt;

  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    store.loadRange(day, addDays(day, 1)).then(
      (sessions) => {
        if (!cancelled) setFetched((days) => new Map(days).set(day, sessions));
      },
      () => {
        if (!cancelled) setFailure({ day, attempt });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [store, day, missing, attempt]);

  // In the order they happened. What this device holds comes first: it knows what is not uploaded yet.
  const sessions = useMemo(() => {
    const byId = new Map<string, HistoryItem>(loaded.sessions.map((session) => [session.id, session]));
    if (!loaded.complete) {
      for (const session of fetched.get(day) ?? []) {
        if (!byId.has(session.id)) byId.set(session.id, { ...session, pending: false, rejected: false });
      }
    }
    return [...byId.values()].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || (a.id < b.id ? -1 : 1));
  }, [loaded, fetched, day]);

  // The session in progress belongs to the day it started on, like the finished ones.
  const startedAt = running ? Date.parse(running.startedAt) : null;
  const live = running !== null && startedAt !== null && startedAt >= day && startedAt < next ? running : null;

  // Another device may have finished a session that began after the one in progress here.
  const all = useMemo(
    () => (live ? [...sessions, live].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)) : sessions),
    [sessions, live],
  );
  const summary = useMemo(() => summarizeDay(all), [all]);
  const lastEnd = sessions.length > 0 ? Math.max(...sessions.map((session) => Date.parse(session.endedAt))) : null;

  const forget = (id: string) =>
    setFetched((days) => {
      const kept = days.get(day)?.filter((session) => session.id !== id);
      return kept ? new Map(days).set(day, kept) : days;
    });

  const openPicker = () => {
    try {
      dateInput.current?.showPicker();
    } catch {
      // Older browsers open it on their own, or let the date be typed.
    }
  };

  const label = dayLabel(day, now);
  const named = label === "Today" || label === "Yesterday";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-serif text-[1.45rem] leading-tight text-white italic" aria-live="polite">
            {named ? label : fullDate(day)}
          </p>
          <p className="mt-0.5 text-xs text-white/45">{named ? fullDate(day) : howLongAgo(day, today)}</p>
        </div>

        <div className="-ml-2 flex shrink-0 items-center gap-0.5">
          <IconButton label="Previous day" className="size-9" onClick={() => onChange(addDays(day, -1))}>
            <ChevronLeft className="size-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
          {/* The browser's own date picker, opened from a button that looks like the others. */}
          <div className="relative">
            <label htmlFor={dateId} className="sr-only">
              Choose a day
            </label>
            <input
              ref={dateInput}
              id={dateId}
              type="date"
              className="peer absolute inset-0 size-full cursor-pointer opacity-0"
              value={toDateInput(day)}
              max={toDateInput(today)}
              onChange={(event) => {
                const chosen = fromDateInput(event.target.value);
                if (chosen !== null) onChange(Math.min(chosen, today));
              }}
              onClick={openPicker}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                openPicker();
              }}
            />
            <span
              className="pointer-events-none grid size-9 place-items-center rounded-full text-white/75 transition-colors duration-200 peer-hover:bg-white/10 peer-hover:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-white/90"
              aria-hidden="true"
            >
              <CalendarDays className="size-[17px]" strokeWidth={1.7} />
            </span>
          </div>
          <IconButton label="Next day" className="size-9" disabled={day >= today} onClick={() => onChange(next)}>
            <ChevronRight className="size-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
          <button
            type="button"
            className="ml-1.5 rounded-full border border-white/12 px-3 py-1.5 text-xs whitespace-nowrap text-white/70 transition-colors hover:bg-white/8 hover:text-white disabled:pointer-events-none disabled:opacity-35"
            disabled={day === today}
            onClick={() => onChange(today)}
          >
            Today
          </button>
        </div>
      </div>

      {all.length > 0 && (
        <div className="mt-5 rounded-2xl bg-white/[0.05] p-4">
          <dl className="flex flex-wrap gap-x-8 gap-y-3">
            <Figure label="Studied" value={roughDuration(summary.focusSeconds)} spoken={spokenDuration(summary.focusSeconds)} />
            <Figure
              label="Breaks"
              value={summary.restSeconds > 0 ? roughDuration(summary.restSeconds) : "None"}
              spoken={summary.restSeconds > 0 ? `${spokenDuration(summary.restSeconds)} of pauses and breaks` : "No pauses or breaks"}
            />
            <Figure
              label="From – to"
              value={
                summary.from === null || summary.to === null
                  ? "–"
                  : live
                    ? `${timeOfDay(summary.from)} – now`
                    : timeRange(summary.from, summary.to)
              }
            />
          </dl>
          <div className="mt-4">
            <Timeline sessions={all} />
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/40" aria-hidden="true">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[2px] bg-white/85" /> Studying
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[2px] bg-emerald-300/45" /> Pause or break
            </span>
            {/* Sessions from before breaks were recorded: one stretch, breaks included. */}
            {all.some((session) => !session.breaks) && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-[2px] bg-white/55" /> Breaks not recorded
              </span>
            )}
          </p>
        </div>
      )}

      {all.length > 0 && (
        // A list of its own for every day: the rows of another day do not linger while they leave.
        <ol key={day} className="-mx-3 mt-3" aria-label={`Sessions on ${fullDate(day)}`}>
          <AnimatePresence initial={false}>
            {sessions.map((session, index) => (
              <SessionRow
                key={session.id}
                session={session}
                flagPending={usesDatabase}
                breaksOpen
                lead={
                  index > 0 ? (
                    <Gap
                      seconds={Math.round(
                        (Date.parse(session.startedAt) -
                          Math.max(...sessions.slice(0, index).map((earlier) => Date.parse(earlier.endedAt)))) /
                          1000,
                      )}
                    />
                  ) : undefined
                }
                onDeleted={forget}
              />
            ))}
            {live && <LiveRow key={live.id} gap={lastEnd === null ? 0 : Math.round((Date.parse(live.startedAt) - lastEnd) / 1000)} />}
          </AnimatePresence>
        </ol>
      )}

      {missing && !failed && (
        <p className="mt-5 text-sm text-white/50" role="status">
          Loading the sessions of this day…
        </p>
      )}
      {failed && (
        <div className="mt-5 text-sm leading-relaxed text-white/60" role="alert">
          <p>
            {known && known.seconds > 0
              ? `${roughDuration(known.seconds)} in ${known.sessions} ${known.sessions === 1 ? "session" : "sessions"} on this day, but the details couldn’t be loaded.`
              : "The sessions of this day couldn’t be loaded."}{" "}
            Check your connection.
          </p>
          <button
            type="button"
            className="mt-2 rounded-full border border-white/12 px-4 py-1.5 text-[13px] text-white/80 transition-colors hover:bg-white/8 hover:text-white"
            onClick={() => setAttempt((count) => count + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {!missing && all.length === 0 && (
        <p className="mt-6 text-sm leading-relaxed text-white/45">
          {day === today ? "Nothing studied yet today. Start a session and it will show up here." : "Nothing was studied on this day."}
        </p>
      )}
    </div>
  );
}
