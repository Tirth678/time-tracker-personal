"use client";

import { Timer } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useMemo, useState } from "react";

import { selectHasOlder, selectHistory, type HistoryItem } from "@/lib/client/tracker-store";
import { dayLabel, formatDuration, startOfDay } from "@/lib/timer/format";

import { SessionRow } from "./SessionRow";
import { Sheet } from "./Sheet";
import { useNow, useStore, useTracker } from "./tracker";

interface Day {
  start: number;
  seconds: number;
  sessions: HistoryItem[];
}

function groupByDay(sessions: HistoryItem[]): Day[] {
  const days: Day[] = [];
  for (const session of sessions) {
    const start = startOfDay(Date.parse(session.startedAt));
    const last = days.at(-1);
    if (last && last.start === start) {
      last.sessions.push(session);
      last.seconds += session.durationSeconds;
    } else {
      days.push({ start, seconds: session.durationSeconds, sessions: [session] });
    }
  }
  return days;
}

export function HistorySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useStore();
  const local = useTracker((state) => state.local);
  const remote = useTracker((state) => state.remote);
  const older = useTracker((state) => state.older);
  const usesDatabase = useTracker((state) => state.sync.status !== "local" && state.sync.status !== "idle");
  const now = useNow(false);

  const days = useMemo(() => groupByDay(selectHistory({ local, remote, older })), [local, remote, older]);
  const hasOlder = selectHasOlder({ remote, older });

  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  async function loadOlder() {
    setLoading(true);
    setLoadFailed(false);
    try {
      await store.loadOlder();
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="History">
      {days.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-16 text-center">
          <Timer className="size-7 text-white/25" strokeWidth={1.4} aria-hidden="true" />
          <p className="mt-4 font-serif text-xl text-white/80 italic">Nothing here yet</p>
          <p className="mt-1.5 max-w-60 text-sm leading-relaxed text-white/45">
            Finished sessions appear here. Name one, press Start, and End it when you are done.
          </p>
        </div>
      ) : (
        <div className="-mx-3 space-y-6">
          {days.map((day) => (
            <section key={day.start} aria-label={dayLabel(day.start, now)}>
              <div className="flex items-baseline justify-between px-3 pb-1.5">
                <h3 className="text-[11px] font-medium tracking-[0.18em] text-white/50 uppercase">
                  {dayLabel(day.start, now)}
                </h3>
                <span className="text-xs text-white/45 tabular-nums">{formatDuration(day.seconds)}</span>
              </div>
              <ul>
                <AnimatePresence initial={false}>
                  {day.sessions.map((session) => (
                    <SessionRow key={session.id} session={session} flagPending={usesDatabase} />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          ))}

          {hasOlder && (
            <div className="flex flex-col items-center gap-2 px-3 pt-1">
              <button
                type="button"
                className="rounded-full border border-white/12 px-5 py-2 text-[13px] text-white/75 transition-colors hover:bg-white/8 hover:text-white disabled:opacity-50"
                disabled={loading}
                onClick={loadOlder}
              >
                {loading ? "Loading…" : "Show older sessions"}
              </button>
              {loadFailed && (
                <p role="alert" className="text-xs text-rose-300">
                  Couldn’t load older sessions. Try again in a moment.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
