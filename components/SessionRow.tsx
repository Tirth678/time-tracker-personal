"use client";

import { ChevronRight, CloudOff, Hourglass, Timer, Trash2, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { useId, useMemo, useState, type ReactNode } from "react";

import type { HistoryItem } from "@/lib/client/tracker-store";
import { sessionTimeline } from "@/lib/insights";
import { formatDuration, roughDuration, spokenDuration, timeOfDay, timeRange } from "@/lib/timer/format";

import { useStore } from "./tracker";
import { easeOut } from "./ui";

/** What is known about the pauses and breaks of a session, in a line and (on request) in full. */
function Breaks({ session, initiallyOpen }: { session: HistoryItem; initiallyOpen: boolean }) {
  const listId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const timeline = useMemo(() => sessionTimeline(session), [session]);

  if (timeline.breaks === null) {
    // From before breaks were recorded: only how long they were in total is known.
    if (timeline.restSeconds < 60) return null;
    return (
      <p className="mt-1 text-xs text-white/40" title="This session is from before breaks were recorded. Only their total is known.">
        {roughDuration(timeline.restSeconds)} of breaks
      </p>
    );
  }
  if (timeline.breaks.length === 0) return null;

  const count = timeline.breaks.length;
  return (
    <div className="mt-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        className="-ml-1 inline-flex items-center gap-1 rounded-md py-0.5 pr-1.5 pl-0.5 text-xs text-emerald-200/75 transition-colors hover:text-emerald-100"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          className={`size-3 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
          strokeWidth={2}
          aria-hidden="true"
        />
        {count} {count === 1 ? "break" : "breaks"} · {roughDuration(timeline.restSeconds)}
      </button>
      {open && (
        <ol id={listId} className="mt-1 mb-0.5 space-y-0.5 border-l border-emerald-200/20 pl-3 text-xs tabular-nums">
          {timeline.breaks.map((pause) => (
            <li key={pause.from} className="text-white/55">
              {timeRange(pause.from, pause.to)}
              <span className="text-white/40"> · {roughDuration((pause.to - pause.from) / 1000)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * One session in a list: its name, when it ran, how long was studied, and its
 * breaks. A finished session can be deleted; the one in progress (`live`) cannot.
 */
export function SessionRow({
  session,
  flagPending,
  breaksOpen = false,
  live = false,
  lead,
  onDeleted,
}: {
  session: HistoryItem;
  /** Whether "not synced yet" is worth mentioning (it is not when nothing ever syncs). */
  flagPending: boolean;
  /** Start with the list of breaks unfolded. */
  breaksOpen?: boolean;
  /** The session that is running right now. */
  live?: boolean;
  /** Shown above the row and leaving with it: what separates it from the row before. */
  lead?: ReactNode;
  onDeleted?: (id: string) => void;
}) {
  const store = useStore();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const Icon = session.mode === "pomodoro" ? Hourglass : Timer;

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await store.deleteSession(session.id);
      onDeleted?.(session.id);
    } catch {
      setFailed(true);
      setBusy(false);
      setConfirming(false);
    }
  }

  const started = Date.parse(session.startedAt);
  const ended = Date.parse(session.endedAt);

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0 }}
      transition={{ duration: 0.3, ease: easeOut }}
      className="group overflow-hidden"
    >
      {lead}
      <div className="flex items-start gap-3.5 rounded-2xl px-3 py-3 transition-colors duration-200 hover:bg-white/[0.06]">
        <Icon className="mt-[3px] size-4 shrink-0 text-white/35" strokeWidth={1.6} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] text-white/90">{session.name}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-white/45 tabular-nums">
            <span>{live ? `${timeOfDay(started)} – now` : timeRange(started, ended)}</span>
            {session.pomodorosCompleted > 0 && (
              <span>
                · {session.pomodorosCompleted} {session.pomodorosCompleted === 1 ? "round" : "rounds"}
              </span>
            )}
            {live ? (
              <span className="inline-flex items-center gap-1.5 text-white/70">
                · <span className="size-1.5 animate-breathe rounded-full bg-white" aria-hidden="true" /> In progress
              </span>
            ) : session.rejected ? (
              <span
                className="inline-flex items-center gap-1 text-amber-200/80"
                title="The server did not accept this session. It is kept on this device."
              >
                · <TriangleAlert className="size-3" aria-hidden="true" /> Only on this device
              </span>
            ) : (
              flagPending &&
              session.pending && (
                <span className="inline-flex items-center gap-1" title="Not uploaded to the database yet">
                  · <CloudOff className="size-3" aria-hidden="true" /> Not synced yet
                </span>
              )
            )}
          </p>
          <Breaks session={session} initiallyOpen={breaksOpen} />
          {failed && (
            <p role="alert" className="mt-1 text-xs text-rose-300">
              Couldn’t delete this session. Check your connection and try again.
            </p>
          )}
        </div>

        {confirming ? (
          <div className="flex shrink-0 items-center gap-1 text-xs">
            <button
              type="button"
              className="rounded-full bg-rose-400/90 px-3 py-1.5 font-medium text-ink transition-colors hover:bg-rose-300 disabled:opacity-60"
              disabled={busy}
              onClick={remove}
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              className="rounded-full px-2.5 py-1.5 text-white/60 transition-colors hover:text-white"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Keep
            </button>
          </div>
        ) : (
          <>
            <span
              className="mt-px shrink-0 text-sm text-white/75 tabular-nums"
              aria-label={spokenDuration(session.durationSeconds)}
            >
              {formatDuration(session.durationSeconds)}
            </span>
            {live ? (
              // Keeps the durations of all rows in one column.
              <span className="-mr-1 size-8 shrink-0" aria-hidden="true" />
            ) : (
              <button
                type="button"
                aria-label={`Delete session ${session.name}`}
                title="Delete"
                className="-mt-1.5 -mr-1 grid size-8 shrink-0 place-items-center rounded-full text-white/30 transition-all duration-200 hover:bg-white/10 hover:text-rose-200 focus-visible:text-white sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
                onClick={() => setConfirming(true)}
              >
                <Trash2 className="size-[15px]" strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
          </>
        )}
      </div>
    </motion.li>
  );
}
