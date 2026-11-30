"use client";

import { X } from "lucide-react";
import { useId, useMemo, useState, type KeyboardEvent } from "react";

import {
  buckets,
  chartPlan,
  nameKey,
  nameTotals,
  niceCeiling,
  periodStart,
  type Bucket,
  type BucketUnit,
  type Period,
  type SessionEntry,
} from "@/lib/insights";
import { dayLabel, monthName, roughDuration, shortDate, spokenDuration } from "@/lib/timer/format";

import { cx } from "./ui";

const PERIODS: readonly { value: Period; label: string; spoken: string }[] = [
  { value: "7d", label: "7 days", spoken: "the last 7 days" },
  { value: "30d", label: "30 days", spoken: "the last 30 days" },
  { value: "12m", label: "12 months", spoken: "the last 12 months" },
  { value: "all", label: "All time", spoken: "all time" },
];

/** How many names are listed before "Show all". */
const NAMES_SHOWN = 6;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** A row of choices, of which one is on. Like `Segmented`, without the frosted glass: it sits inside a panel. */
function PeriodPicker({ value, onChange }: { value: Period; onChange: (value: Period) => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = PERIODS.findIndex((period) => period.value === value);
    const next = PERIODS[(index + step + PERIODS.length) % PERIODS.length];
    onChange(next.value);
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Period"
      // On a phone the choices share the whole row; there is no room to spare.
      className="flex w-full rounded-full border border-white/10 bg-white/[0.04] p-0.5 sm:inline-flex sm:w-auto"
      onKeyDown={onKeyDown}
    >
      {PERIODS.map((period) => {
        const selected = period.value === value;
        return (
          <button
            key={period.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-value={period.value}
            className={cx(
              "flex-auto rounded-full px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-200 sm:px-3",
              selected ? "bg-white text-ink" : "text-white/60 hover:text-white",
            )}
            onClick={() => onChange(period.value)}
          >
            {period.label}
          </button>
        );
      })}
    </div>
  );
}

/** What a bar stands for, in words: `Thu, 12 Nov`, `November 2026`, `2026`. */
function bucketName(bucket: Bucket, unit: BucketUnit, now: number): string {
  if (unit === "day") return dayLabel(bucket.start, now);
  if (unit === "month") return monthName(bucket.start, "full");
  return String(new Date(bucket.start).getFullYear());
}

/** The labels under the bars: all of them when there is room, otherwise every few. */
function axisLabels(series: readonly Bucket[], unit: BucketUnit, now: number): (string | null)[] {
  const every = Math.ceil(series.length / (unit === "day" ? 7 : 12));
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });

  return series.map((bucket, index) => {
    // Counted from the newest bar, so that it always has a label.
    if ((series.length - 1 - index) % every !== 0) return null;
    if (unit === "year") return String(new Date(bucket.start).getFullYear());
    if (unit === "month") {
      const date = new Date(bucket.start);
      // The year where it begins, so that two Novembers can be told apart.
      return date.getMonth() === 0 || index < every
        ? `${monthName(bucket.start)} ’${String(date.getFullYear()).slice(-2)}`
        : monthName(bucket.start);
    }
    return series.length <= 7 ? weekday.format(new Date(bucket.start)) : shortDate(bucket.start, now);
  });
}

/** Study time over a period, as one bar per day, month or year. */
function TimeChart({
  series,
  unit,
  now,
  subject,
  onPickDay,
}: {
  series: readonly Bucket[];
  unit: BucketUnit;
  now: number;
  /** What the bars count, for the description: `all sessions` or a session name. */
  subject: string;
  onPickDay: (day: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const top = niceCeiling(Math.max(...series.map((bucket) => bucket.seconds)));
  const labels = useMemo(() => axisLabels(series, unit, now), [series, unit, now]);
  const total = series.reduce((sum, bucket) => sum + bucket.seconds, 0);
  const best = series.reduce((most, bucket) => (bucket.seconds > most.seconds ? bucket : most), series[0]);
  // A bar that was pointed at can be gone when the period changes.
  const pointed = hovered !== null ? series.find((bucket) => bucket.start === hovered) : undefined;

  const description =
    total > 0
      ? `Study time per ${unit} for ${subject}: ${spokenDuration(total)} in total, the most on ${bucketName(best, unit, now)} with ${spokenDuration(best.seconds)}.`
      : `Study time per ${unit} for ${subject}: nothing in this period.`;

  return (
    <figure>
      <figcaption className="h-4 truncate text-xs text-white/50 tabular-nums" aria-hidden="true">
        {pointed
          ? `${bucketName(pointed, unit, now)} · ${pointed.seconds > 0 ? `${roughDuration(pointed.seconds)} · ${plural(pointed.sessions, "session")}` : "nothing studied"}`
          : unit === "day" && total > 0
            ? "Choose a bar to see that day"
            : "\u00a0"}
      </figcaption>

      <div className="mt-2 flex gap-2" role="img" aria-label={description}>
        <div className="flex h-36 w-9 shrink-0 flex-col justify-between text-right text-[10px] leading-none text-white/40 tabular-nums">
          <span>{roughDuration(top)}</span>
          <span>{roughDuration(top / 2)}</span>
          <span>0</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative h-36" onPointerLeave={() => setHovered(null)}>
            {[0, 50, 100].map((line) => (
              <span key={line} className="absolute inset-x-0 h-px bg-white/[0.08]" style={{ bottom: `${line}%` }} />
            ))}
            <div className="absolute inset-0 flex items-end gap-[max(1px,0.6%)]">
              {series.map((bucket) => {
                const style = { height: `${(bucket.seconds / top) * 100}%` };
                const bar = cx(
                  "w-full max-w-10 rounded-t-[3px] transition-[height,background-color] duration-300 ease-out-quart",
                  bucket.seconds > 0 && "min-h-[2px]",
                  hovered === bucket.start ? "bg-white" : "bg-white/70",
                );
                return unit === "day" ? (
                  // Not a Tab stop: the day view has its own way to every day.
                  <button
                    key={bucket.start}
                    type="button"
                    tabIndex={-1}
                    className="flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center"
                    onPointerEnter={() => setHovered(bucket.start)}
                    onClick={() => onPickDay(bucket.start)}
                  >
                    <span className={bar} style={style} />
                  </button>
                ) : (
                  <span
                    key={bucket.start}
                    className="flex h-full min-w-0 flex-1 items-end justify-center"
                    onPointerEnter={() => setHovered(bucket.start)}
                  >
                    <span className={bar} style={style} />
                  </span>
                );
              })}
            </div>
          </div>

          <div className="mt-1.5 flex gap-[max(1px,0.6%)] text-[10px] leading-none text-white/40 tabular-nums" aria-hidden="true">
            {labels.map((label, index) => (
              <span
                key={series[index].start}
                // The outermost labels stay inside the chart; the others are centred under their bar.
                className={cx(
                  "flex h-3 min-w-0 flex-1",
                  index === 0 ? "justify-start" : index === labels.length - 1 ? "justify-end" : "justify-center",
                )}
              >
                <span className="whitespace-nowrap">{label}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

/**
 * Study time per session name over a period, with a chart of the period.
 * Choosing a name narrows the chart down to it.
 */
export function NameBreakdown({
  entries,
  now,
  today,
  onPickDay,
}: {
  entries: readonly SessionEntry[];
  now: number;
  today: number;
  onPickDay: (day: number) => void;
}) {
  const [period, setPeriod] = useState<Period>("30d");
  const [chosen, setChosen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const listId = useId();

  const firstAt = useMemo(
    () => entries.reduce<number | null>((first, entry) => (first === null || entry.startedAt < first ? entry.startedAt : first), null),
    [entries],
  );
  const inPeriod = useMemo(() => {
    const from = periodStart(period, today);
    return entries.filter((entry) => entry.startedAt >= from);
  }, [entries, period, today]);
  const names = useMemo(() => nameTotals(inPeriod), [inPeriod]);

  // A name that has no session in the period cannot be what the chart shows.
  const selected = names.find((name) => name.key === chosen) ?? null;
  const plan = useMemo(() => chartPlan(period, firstAt, now), [period, firstAt, now]);
  const series = useMemo(
    () =>
      buckets(
        selected ? inPeriod.filter((entry) => nameKey(entry.name) === selected.key) : inPeriod,
        plan.unit,
        now,
        plan.count,
      ),
    [inPeriod, selected, plan, now],
  );

  const totalSeconds = names.reduce((sum, name) => sum + name.seconds, 0);
  const sessionCount = names.reduce((sum, name) => sum + name.sessions, 0);
  const most = names[0]?.seconds ?? 0;
  const listed = showAll ? names : names.slice(0, NAMES_SHOWN);
  const spokenPeriod = PERIODS.find((candidate) => candidate.value === period)?.spoken ?? "";

  return (
    <div>
      <PeriodPicker value={period} onChange={setPeriod} />

      <p className="mt-4 text-sm text-white/60" role="status">
        <span className="font-serif text-[1.45rem] leading-none text-white italic" aria-label={spokenDuration(totalSeconds)}>
          {roughDuration(totalSeconds)}
        </span>{" "}
        <span className="whitespace-nowrap">
          in {plural(sessionCount, "session")}
          {names.length > 1 && ` · ${plural(names.length, "name")}`}
        </span>
        <span className="sr-only"> in {spokenPeriod}</span>
      </p>

      <div className="mt-4">
        <div className="mb-1 flex h-7 items-center">
          {selected ? (
            <button
              type="button"
              className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/10 py-1 pr-2 pl-3 text-xs text-white/90 transition-colors hover:bg-white/15"
              onClick={() => setChosen(null)}
            >
              <span className="truncate">{selected.name}</span>
              <X className="size-3.5 shrink-0 text-white/60" aria-hidden="true" />
              <span className="sr-only">Show all names again</span>
            </button>
          ) : (
            <span className="text-[11px] font-medium tracking-[0.16em] text-white/45 uppercase">All sessions</span>
          )}
        </div>
        <TimeChart
          series={series}
          unit={plan.unit}
          now={now}
          subject={selected ? `“${selected.name}”` : "all sessions"}
          onPickDay={onPickDay}
        />
      </div>

      {names.length === 0 ? (
        <p className="mt-6 text-sm leading-relaxed text-white/45">No sessions in this period.</p>
      ) : (
        <>
          <ul id={listId} className="-mx-3 mt-5" aria-label={`Study time per session name, ${spokenPeriod}`}>
            {listed.map((name) => {
              const on = selected?.key === name.key;
              return (
                <li key={name.key}>
                  <button
                    type="button"
                    aria-pressed={on}
                    title={on ? "Show all names in the chart" : "Show only this name in the chart"}
                    className={cx(
                      "block w-full rounded-2xl px-3 py-2.5 text-left transition-[background-color,opacity] duration-200 hover:bg-white/[0.06]",
                      on && "bg-white/[0.08]",
                      selected && !on && "opacity-55 hover:opacity-100",
                    )}
                    onClick={() => setChosen(on ? null : name.key)}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-[15px] text-white/90">{name.name}</span>
                      <span className="shrink-0 text-sm text-white/85 tabular-nums" aria-label={spokenDuration(name.seconds)}>
                        {roughDuration(name.seconds)}
                      </span>
                    </span>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
                      <span
                        className="block h-full min-w-[3px] rounded-full bg-white/80 transition-[width] duration-500 ease-out-quart"
                        style={{ width: `${most > 0 ? (name.seconds / most) * 100 : 0}%` }}
                      />
                    </span>
                    <span className="mt-1.5 flex justify-between gap-3 text-xs text-white/45 tabular-nums">
                      <span>{plural(name.sessions, "session")}</span>
                      <span>{totalSeconds > 0 ? `${Math.round((name.seconds / totalSeconds) * 100)}%` : ""}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {names.length > NAMES_SHOWN && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls={listId}
              className="mt-2 rounded-full border border-white/12 px-4 py-1.5 text-[13px] text-white/75 transition-colors hover:bg-white/8 hover:text-white"
              onClick={() => setShowAll(!showAll)}
            >
              {showAll ? "Show fewer" : `Show all ${names.length} names`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
