"use client";

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { addDays, buildHeatmap, type DayTotal, type HeatCell, type HeatLevel } from "@/lib/insights";
import { dayLabel, monthName, roughDuration, spokenDuration } from "@/lib/timer/format";

import { cx } from "./ui";

/** A year, in whole weeks. */
const WEEKS = 53;
/** Below this width per week the calendar scrolls sideways instead of shrinking further. */
const MIN_WEEK_WIDTH_PX = 13;

/** The weekday a week starts on where the user lives (0 = Sunday). Monday when the browser cannot tell. */
function firstDayOfWeek(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay?: number };
      weekInfo?: { firstDay?: number };
    };
    const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
    // Days are numbered 1 (Monday) to 7 (Sunday) there.
    return typeof firstDay === "number" && firstDay >= 1 && firstDay <= 7 ? firstDay % 7 : 1;
  } catch {
    return 1;
  }
}

const LEVEL_COLOURS: Record<HeatLevel, string> = {
  0: "bg-white/[0.07]",
  1: "bg-white/25",
  2: "bg-white/45",
  3: "bg-white/70",
  4: "bg-white/95",
};

function describe(cell: DayTotal & { day: number }, now: number): string {
  if (cell.seconds <= 0) return `${dayLabel(cell.day, now)} · nothing studied`;
  return `${dayLabel(cell.day, now)} · ${roughDuration(cell.seconds)} · ${cell.sessions} ${cell.sessions === 1 ? "session" : "sessions"}`;
}

/**
 * A calendar of the last year, one square per day: the more was studied, the
 * brighter the square. Choosing a day shows it in the day view.
 *
 * To the keyboard it is one stop: the arrow keys move from day to day.
 */
export function Heatmap({
  days,
  today,
  now,
  selected,
  onSelect,
}: {
  days: ReadonlyMap<number, DayTotal>;
  /** The start of today. */
  today: number;
  now: number;
  /** The start of the day that is shown in the day view. */
  selected: number;
  onSelect: (day: number) => void;
}) {
  const [weekStartsOn] = useState(firstDayOfWeek);
  const heatmap = useMemo(() => buildHeatmap(days, today, WEEKS, weekStartsOn), [days, today, weekStartsOn]);
  const [hovered, setHovered] = useState<HeatCell | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  // The newest weeks are on the right: start there when the calendar is wider than the screen.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, []);

  const first = heatmap.weeks[0][0].day;
  // The one square the Tab key stops at: the chosen day, or today when that is further back than the calendar goes.
  const tabStop = selected >= first && selected <= today ? selected : today;
  const shown = hovered ?? { day: selected, ...(days.get(selected) ?? { seconds: 0, sessions: 0 }) };

  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(undefined, { weekday: "short" });
    return heatmap.weeks[0].map((cell) => format.format(new Date(cell.day)));
  }, [heatmap]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = Math.min(today, Math.max(first, addDays(tabStop, step)));
    onSelect(next);
    const cell = grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`);
    cell?.focus({ preventScroll: true });
    cell?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const columns = { gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` };

  return (
    <div>
      <div className="flex gap-2">
        {/* Every other weekday is named; the rows are too low for all seven. */}
        <div
          className="grid shrink-0 grid-rows-7 gap-[3px] pt-[calc(1.25rem+3px)] pb-[3px] text-[10px] leading-none text-white/40"
          aria-hidden="true"
        >
          {weekdays.map((weekday, row) => (
            <span key={weekday} className="flex items-center">
              {row % 2 === 1 ? weekday : ""}
            </span>
          ))}
        </div>

        <div ref={scroller} className="scroll-none min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
          {/* The padding leaves room for the ring around the chosen day. */}
          <div className="p-[3px]" style={{ minWidth: WEEKS * MIN_WEEK_WIDTH_PX }}>
            <div className="grid h-5 gap-x-[3px] text-[10px] leading-none text-white/40" style={columns} aria-hidden="true">
              {heatmap.months.map((month) => (
                <span key={month.day} className="whitespace-nowrap" style={{ gridColumnStart: month.week + 1 }}>
                  {monthName(month.day)}
                </span>
              ))}
            </div>

            <div
              ref={grid}
              role="group"
              aria-label="Study time per day over the last year. Use the arrow keys to move between days."
              className="grid grid-flow-col grid-rows-7 gap-[3px]"
              style={columns}
              onKeyDown={onKeyDown}
              onPointerLeave={() => setHovered(null)}
            >
              {heatmap.weeks.flat().map((cell) =>
                cell.future ? (
                  <span key={cell.day} className="aspect-square" />
                ) : (
                  <button
                    key={cell.day}
                    type="button"
                    data-day={cell.day}
                    tabIndex={cell.day === tabStop ? 0 : -1}
                    aria-pressed={cell.day === selected}
                    aria-label={
                      cell.seconds > 0
                        ? `${dayLabel(cell.day, now)}: ${spokenDuration(cell.seconds)} in ${cell.sessions} ${cell.sessions === 1 ? "session" : "sessions"}`
                        : `${dayLabel(cell.day, now)}: nothing studied`
                    }
                    className={cx(
                      "aspect-square rounded-[3px] transition-[box-shadow,filter] duration-150 hover:brightness-125 focus-visible:outline-offset-2",
                      LEVEL_COLOURS[cell.level],
                      cell.day === selected
                        ? "shadow-[0_0_0_1.5px_#0b0e17,0_0_0_3px_rgb(255_255_255/0.95)]"
                        : cell.day === today && "shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.6)]",
                    )}
                    onClick={() => onSelect(cell.day)}
                    onPointerEnter={() => setHovered(cell)}
                    onFocus={() => setHovered(cell)}
                    onBlur={() => setHovered(null)}
                  />
                ),
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-white/50">
        <p className="tabular-nums" aria-hidden="true">
          {describe(shown, now)}
        </p>
        <p className="flex items-center gap-1.5 text-[11px] text-white/40" aria-hidden="true">
          Less
          {([0, 1, 2, 3, 4] as const).map((level) => (
            <span key={level} className={cx("size-2.5 rounded-[3px]", LEVEL_COLOURS[level])} />
          ))}
          More
        </p>
      </div>
    </div>
  );
}
