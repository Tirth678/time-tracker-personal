"use client";

import { CalendarCheck, Flame, Hourglass, Trophy, type LucideIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { selectEntries, selectHasOlder, selectLiveSession } from "@/lib/client/tracker-store";
import { dailyTotals, streaks } from "@/lib/insights";
import { isRunning } from "@/lib/timer/engine";
import { roughDuration, spokenDuration, startOfDay } from "@/lib/timer/format";
import { MAX_ACTIVITY_ENTRIES } from "@/lib/types";

import { DayView } from "./DayView";
import { Heatmap } from "./Heatmap";
import { NameBreakdown } from "./NameBreakdown";
import { Sheet } from "./Sheet";
import { useNow, useTracker } from "./tracker";

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="text-[11px] font-medium tracking-[0.18em] text-white/50 uppercase">{children}</h3>;
}

function Tile({
  icon: Icon,
  label,
  value,
  unit,
  spoken,
  lit = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit?: string;
  spoken?: string;
  /** Draws the icon in colour: the streak is alive. */
  lit?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-2xl bg-white/[0.05] px-4 py-3.5">
      <dt className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.14em] whitespace-nowrap text-white/45 uppercase">
        <Icon className={`size-3.5 shrink-0 ${lit ? "text-amber-300" : "text-white/40"}`} strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="mt-2 truncate text-[1.7rem] leading-none font-light text-white tabular-nums" aria-label={spoken}>
        {value}
        {unit && <span className="ml-1.5 text-[13px] font-normal text-white/50">{unit}</span>}
      </dd>
    </div>
  );
}

const days = (count: number) => (count === 1 ? "day" : "days");

function ProgressContent() {
  const local = useTracker((state) => state.local);
  const remote = useTracker((state) => state.remote);
  const older = useTracker((state) => state.older);
  const activity = useTracker((state) => state.activity);
  const timer = useTracker((state) => state.timer);
  const settings = useTracker((state) => state.settings);
  const syncing = useTracker((state) => state.sync.status === "syncing");
  // Minutes are fine enough here; the row of the running session keeps its own time.
  const now = useNow(false);
  const today = startOfDay(now);

  // Only a session that has just begun cannot be seen at the minute yet: look closer until it can.
  const justBegun = timer !== null && isRunning(timer) && selectLiveSession({ timer, settings }, now) === null;
  const closer = useNow(justBegun);
  const running = useMemo(() => (timer ? selectLiveSession({ timer, settings }, closer) : null), [timer, settings, closer]);
  const runningSince = running ? Date.parse(running.startedAt) : null;
  const runningSeconds = running?.durationSeconds ?? 0;
  const runningName = running?.name ?? "";

  // The day view follows the calendar until a day has been chosen.
  const [picked, setPicked] = useState<number | null>(null);
  const day = Math.min(picked ?? today, today);

  const entries = useMemo(() => {
    const finished = selectEntries({ local, remote, older, activity });
    // The session in progress counts already, as it does on the dashboard.
    return runningSince === null
      ? finished
      : [...finished, { startedAt: runningSince, seconds: runningSeconds, name: runningName }];
  }, [local, remote, older, activity, runningSince, runningSeconds, runningName]);

  const totals = useMemo(() => dailyTotals(entries), [entries]);
  const streak = useMemo(() => streaks(totals, today), [totals, today]);
  const studied = useMemo(() => entries.reduce((sum, entry) => sum + entry.seconds, 0), [entries]);
  const average = streak.activeDays > 0 ? studied / streak.activeDays : 0;

  // Until the server has sent the whole history, only the loaded pages are known.
  const partial = activity === null && selectHasOlder({ remote, older });

  let encouragement: string | null = null;
  if (streak.current > 0 && !streak.studiedToday) {
    encouragement = `Study today to keep your ${streak.current}-day streak going.`;
  } else if (streak.current === 0 && streak.longest > 0) {
    encouragement = "A new streak starts with today’s first session.";
  } else if (streak.current > 1 && streak.current === streak.longest) {
    encouragement = "This is your longest streak so far.";
  }

  return (
    <div className="space-y-9 pt-1">
      <section aria-labelledby="progress-streak">
        <Heading>
          <span id="progress-streak">Streak</span>
        </Heading>
        <dl className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Tile
            icon={Flame}
            label="Current streak"
            value={streak.current.toLocaleString("en-US")}
            unit={days(streak.current)}
            lit={streak.current > 0}
          />
          <Tile icon={Trophy} label="Longest streak" value={streak.longest.toLocaleString("en-US")} unit={days(streak.longest)} />
          <Tile
            icon={CalendarCheck}
            label="Days studied"
            value={streak.activeDays.toLocaleString("en-US")}
            unit={days(streak.activeDays)}
          />
          <Tile
            icon={Hourglass}
            label="Average per day"
            value={streak.activeDays > 0 ? roughDuration(average) : "–"}
            spoken={streak.activeDays > 0 ? `${spokenDuration(average)} on the days you studied` : "nothing yet"}
          />
        </dl>
        {encouragement && (
          <p className="mt-3 text-sm text-white/60" role="status">
            {encouragement}
          </p>
        )}

        <div className="mt-6">
          <Heatmap days={totals} today={today} now={now} selected={day} onSelect={setPicked} />
        </div>

        {(partial || activity?.truncated) && (
          <p className="mt-3 text-xs leading-relaxed text-white/45" role="status">
            {partial
              ? syncing
                ? "Loading the rest of your history…"
                : "Only the most recent sessions are counted here. The rest will follow once the database can be reached."
              : `Only the most recent ${MAX_ACTIVITY_ENTRIES.toLocaleString("en-US")} sessions are counted here.`}
          </p>
        )}
      </section>

      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
        <section aria-labelledby="progress-day" className="min-w-0">
          <Heading>
            <span id="progress-day">Day</span>
          </Heading>
          <div className="mt-3">
            <DayView day={day} today={today} now={now} known={totals.get(day)} running={running} onChange={setPicked} />
          </div>
        </section>

        <section aria-labelledby="progress-names" className="min-w-0">
          <Heading>
            <span id="progress-names">Time by session name</span>
          </Heading>
          <div className="mt-3">
            <NameBreakdown entries={entries} now={now} today={today} onPickDay={setPicked} />
          </div>
        </section>
      </div>
    </div>
  );
}

/** Streak, calendar, the sessions of a day and the time per session name. */
export function ProgressSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Progress" size="wide">
      <ProgressContent />
    </Sheet>
  );
}
