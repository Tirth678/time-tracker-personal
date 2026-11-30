import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addDays,
  buckets,
  buildHeatmap,
  chartPlan,
  dailyTotals,
  daysBetween,
  decodeActivity,
  encodeActivity,
  entryKey,
  heatLevel,
  heatScale,
  nameKey,
  nameTotals,
  niceCeiling,
  periodStart,
  sessionTimeline,
  spanIn,
  streaks,
  summarizeDay,
  toEntry,
  type SessionEntry,
} from "../../lib/insights";
import { startOfDay } from "../../lib/timer/format";
import { MAX_ACTIVITY_ENTRIES, type StudySession } from "../../lib/types";

const HOUR = 3600;
const ID = "3f2b8c1e-5d4a-4f6b-9a7c-0e1d2c3b4a59";

/** A local date and time, as milliseconds. Months count from 1 here. */
const at = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).getTime();

const entry = (startedAt: number, seconds: number, name = "Maths"): SessionEntry => ({ startedAt, seconds, name });

function session(startedAt: number, minutes: number, extra: Partial<StudySession> = {}): StudySession {
  return {
    id: ID,
    name: "Maths",
    mode: "stopwatch",
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(startedAt + minutes * 60_000).toISOString(),
    durationSeconds: minutes * 60,
    pomodorosCompleted: 0,
    ...extra,
  };
}

/*
 * Days are days in the device's time zone, so everything is checked in
 * several: without clock changes, with a half-hour offset (India), and with
 * clock changes in March and November (New York) or at midnight itself (in
 * Santiago the day of the change starts at 01:00).
 */
describe.each(["UTC", "Asia/Kolkata", "America/New_York", "America/Santiago", "Pacific/Auckland"])(
  "in %s",
  (timeZone) => {
    // Set before each group below prepares its dates (the outer hook runs first).
    const original = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = timeZone;
    });
    afterAll(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    describe("days", () => {
      it("counts calendar days, whatever their length", () => {
        // In 2026 the clocks change on 8 March and 1 November in New York, 5 April and 6 September in Santiago.
        for (const [month, day] of [[3, 7], [10, 31], [4, 4], [9, 5], [9, 26], [6, 15]]) {
          const start = at(2026, month, day);
          expect(addDays(start, 1)).toBe(startOfDay(at(2026, month, day + 1, 12)));
          expect(addDays(start, 3)).toBe(startOfDay(at(2026, month, day + 3, 12)));
          expect(addDays(addDays(start, 3), -3)).toBe(start);
          expect(daysBetween(start, addDays(start, 3))).toBe(3);
          expect(daysBetween(addDays(start, 3), start)).toBe(-3);
        }
        expect(addDays(at(2026, 12, 31), 1)).toBe(at(2027, 1, 1));
        expect(addDays(at(2028, 2, 28), 1)).toBe(at(2028, 2, 29));
        expect(daysBetween(at(2026, 1, 1), at(2027, 1, 1))).toBe(365);
      });

      it("adds a session to the day it started on", () => {
        const days = dailyTotals([
          entry(at(2026, 11, 14, 23, 30), 2 * HOUR), // runs past midnight
          entry(at(2026, 11, 15, 0, 15), 600),
          entry(at(2026, 11, 15, 22), 1200),
          entry(at(2026, 11, 17, 9), 60),
        ]);

        expect([...days]).toEqual([
          [at(2026, 11, 14), { seconds: 2 * HOUR, sessions: 1 }],
          [at(2026, 11, 15), { seconds: 1800, sessions: 2 }],
          [at(2026, 11, 17), { seconds: 60, sessions: 1 }],
        ]);
        expect(dailyTotals([]).size).toBe(0);
      });
    });

    describe("streaks", () => {
      let today: number;
      beforeAll(() => {
        today = at(2026, 11, 15);
      });
      const studiedOn = (...days: number[]) => dailyTotals(days.map((day) => entry(day + 10 * HOUR * 1000, 1500)));
      const ago = (days: number) => addDays(today, -days);

      it("is zero without sessions", () => {
        expect(streaks(new Map(), today)).toEqual({ current: 0, longest: 0, studiedToday: false, activeDays: 0 });
      });

      it("counts the days in a row up to today", () => {
        expect(streaks(studiedOn(ago(0), ago(1), ago(2), ago(4)), today)).toEqual({
          current: 3,
          longest: 3,
          studiedToday: true,
          activeDays: 4,
        });
      });

      it("is still alive when today has not been studied yet, and over a day later", () => {
        expect(streaks(studiedOn(ago(1), ago(2)), today)).toMatchObject({ current: 2, studiedToday: false });
        expect(streaks(studiedOn(ago(2), ago(3)), today)).toMatchObject({ current: 0, longest: 2 });
      });

      it("remembers the longest run", () => {
        const days = studiedOn(ago(0), ago(10), ago(11), ago(12), ago(13), ago(14), ago(30));
        expect(streaks(days, today)).toEqual({ current: 1, longest: 5, studiedToday: true, activeDays: 7 });
      });

      it("does not break where the clocks change or the year ends", () => {
        for (const end of [at(2026, 3, 10), at(2026, 11, 3), at(2026, 4, 7), at(2026, 9, 8), at(2027, 1, 2)]) {
          const run = Array.from({ length: 6 }, (_, back) => addDays(end, -back));
          expect(streaks(studiedOn(...run), end)).toMatchObject({ current: 6, longest: 6 });
        }
      });

      it("ignores days on which nothing was studied", () => {
        const days = new Map([
          [ago(0), { seconds: 0, sessions: 1 }],
          [ago(1), { seconds: 60, sessions: 1 }],
        ]);
        expect(streaks(days, today)).toEqual({ current: 1, longest: 1, studiedToday: false, activeDays: 1 });
      });

      it("counts one day for several sessions", () => {
        const days = dailyTotals([entry(at(2026, 11, 15, 8), 60), entry(at(2026, 11, 15, 20), 60)]);
        expect(streaks(days, today)).toMatchObject({ current: 1, longest: 1, activeDays: 1 });
      });
    });

    describe("the heatmap", () => {
      let today: number;
      let days: ReturnType<typeof dailyTotals>;
      beforeAll(() => {
        // Sunday 15 November 2026.
        today = at(2026, 11, 15);
        days = dailyTotals([
          entry(at(2026, 11, 15, 9), 2 * HOUR),
          entry(at(2026, 11, 13, 9), HOUR / 2),
          entry(at(2026, 3, 8, 9), HOUR),
        ]);
      });

      it("ends with the week that contains today, a column per week", () => {
        const { weeks } = buildHeatmap(days, today, 53, 1);
        expect(weeks).toHaveLength(53);
        expect(weeks.every((week) => week.length === 7)).toBe(true);

        // Weeks from Monday: today, a Sunday, is the last cell.
        const last = weeks.at(-1)!;
        expect(last[6]).toMatchObject({ day: today, seconds: 2 * HOUR, sessions: 1, future: false });
        expect(last[4]).toMatchObject({ day: at(2026, 11, 13), seconds: HOUR / 2 });
        expect(last[0].day).toBe(at(2026, 11, 9));
        expect(new Date(weeks[0][0].day).getDay()).toBe(1);
      });

      it("leaves the rest of the week blank when weeks start on Sunday", () => {
        const { weeks } = buildHeatmap(days, today, 4, 0);
        const last = weeks.at(-1)!;
        expect(last[0]).toMatchObject({ day: today, future: false, level: 4 });
        expect(last.slice(1).every((cell) => cell.future && cell.level === 0 && cell.seconds === 0)).toBe(true);
        expect(last[6].day).toBe(at(2026, 11, 21));
      });

      it("has every day exactly once, also where the clocks change", () => {
        const cells = buildHeatmap(days, today, 53, 1).weeks.flat();
        expect(cells).toHaveLength(371);
        cells.forEach((cell, index) => {
          expect(cell.day).toBe(startOfDay(cell.day));
          if (index > 0) expect(cell.day).toBe(addDays(cells[index - 1].day, 1));
        });
        expect(cells.find((cell) => cell.day === at(2026, 3, 8))).toMatchObject({ seconds: HOUR, sessions: 1 });
        expect(cells.filter((cell) => cell.seconds > 0)).toHaveLength(3);
      });

      it("labels each month where it begins", () => {
        const { months, weeks } = buildHeatmap(days, today, 10, 1);
        // Ten weeks back from 9 November is Monday 7 September: the first column is labelled as well.
        expect(weeks[0][0].day).toBe(at(2026, 9, 7));
        expect(months.map(({ week, day }) => [week, new Date(day).getMonth() + 1])).toEqual([
          [0, 9],
          [3, 10],
          [7, 11],
        ]);

        // When the next month begins right away, the first column goes without a label.
        const tight = buildHeatmap(days, at(2026, 11, 8), 2, 1);
        expect(tight.weeks[0][0].day).toBe(at(2026, 10, 26));
        expect(tight.months.map(({ week }) => week)).toEqual([0]);
        expect(new Date(tight.months[0].day).getMonth() + 1).toBe(11);
      });

      it("colours a day by how it compares with a very good day", () => {
        expect(heatScale(new Map())).toBe(HOUR);
        // Nine ordinary days and a marathon: the marathon does not set the scale.
        const amounts = [2, 2, 2, 2, 2, 2, 2, 2, 3, 14].map((hours, index) => [
          addDays(today, -index),
          { seconds: hours * HOUR, sessions: 1 },
        ]) as [number, { seconds: number; sessions: number }][];
        expect(heatScale(new Map(amounts))).toBe(3 * HOUR);
        // Short days never count as "a lot".
        expect(heatScale(new Map([[today, { seconds: 300, sessions: 1 }]]))).toBe(HOUR);

        expect(heatLevel(0, HOUR)).toBe(0);
        expect(heatLevel(1, HOUR)).toBe(1);
        expect(heatLevel(HOUR / 4, HOUR)).toBe(1);
        expect(heatLevel(HOUR / 4 + 1, HOUR)).toBe(2);
        expect(heatLevel(HOUR / 2, HOUR)).toBe(2);
        expect(heatLevel((3 * HOUR) / 4, HOUR)).toBe(3);
        expect(heatLevel(HOUR, HOUR)).toBe(4);
        expect(heatLevel(9 * HOUR, HOUR)).toBe(4);
      });
    });

    describe("charts over time", () => {
      let now: number;
      let entries: SessionEntry[];
      beforeAll(() => {
        now = at(2026, 11, 15, 16, 30);
        entries = [
          entry(at(2026, 11, 15, 9), 3600),
          entry(at(2026, 11, 15, 14), 1800, "Physics"),
          entry(at(2026, 11, 13, 23, 59), 600),
          entry(at(2026, 11, 9, 0, 0), 60),
          entry(at(2026, 11, 8, 23, 59), 7),
          entry(at(2026, 10, 31, 12), 120),
          entry(at(2025, 12, 31, 23), 30),
          entry(at(2025, 11, 30, 23), 11),
        ];
      });

      it("sums up the last days, empty ones included", () => {
        const week = buckets(entries, "day", now, 7);
        expect(week.map((bucket) => bucket.start)).toEqual([9, 10, 11, 12, 13, 14, 15].map((day) => at(2026, 11, day)));
        expect(week.map((bucket) => bucket.seconds)).toEqual([60, 0, 0, 0, 600, 0, 5400]);
        expect(week.map((bucket) => bucket.sessions)).toEqual([1, 0, 0, 0, 1, 0, 2]);
      });

      it("sums up months and years", () => {
        const months = buckets(entries, "month", now, 12);
        expect(months).toHaveLength(12);
        expect(months[0]).toEqual({ start: at(2025, 12, 1), seconds: 30, sessions: 1 });
        expect(months.at(-2)).toEqual({ start: at(2026, 10, 1), seconds: 120, sessions: 1 });
        expect(months.at(-1)).toEqual({ start: at(2026, 11, 1), seconds: 6067, sessions: 5 });

        expect(buckets(entries, "year", now, 2)).toEqual([
          { start: at(2025, 1, 1), seconds: 41, sessions: 2 },
          { start: at(2026, 1, 1), seconds: 6187, sessions: 6 },
        ]);
      });

      it("starts a period so that it ends today", () => {
        const today = at(2026, 11, 15);
        expect(periodStart("7d", today)).toBe(at(2026, 11, 9));
        expect(periodStart("30d", today)).toBe(at(2026, 10, 17));
        expect(periodStart("12m", today)).toBe(at(2025, 12, 1));
        expect(periodStart("all", today)).toBe(Number.NEGATIVE_INFINITY);
        // The bars of each period begin exactly where the period does.
        expect(buckets([], "day", now, 7)[0].start).toBe(periodStart("7d", today));
        expect(buckets([], "day", now, 30)[0].start).toBe(periodStart("30d", today));
        expect(buckets([], "month", now, 12)[0].start).toBe(periodStart("12m", today));
        // Also across the end of February in a leap year, and across a change of the clocks.
        expect(periodStart("30d", at(2028, 3, 15))).toBe(at(2028, 2, 15));
        expect(periodStart("7d", at(2026, 3, 10))).toBe(at(2026, 3, 4));
        expect(periodStart("12m", at(2026, 1, 31))).toBe(at(2025, 2, 1));
      });

      it("cuts a period into bars that suit its length", () => {
        expect(chartPlan("7d", null, now)).toEqual({ unit: "day", count: 7 });
        expect(chartPlan("30d", at(2020, 1, 1), now)).toEqual({ unit: "day", count: 30 });
        expect(chartPlan("12m", null, now)).toEqual({ unit: "month", count: 12 });

        // All time: by day at first …
        expect(chartPlan("all", null, now)).toEqual({ unit: "day", count: 7 });
        expect(chartPlan("all", at(2026, 11, 15, 8), now)).toEqual({ unit: "day", count: 7 });
        expect(chartPlan("all", at(2026, 11, 1, 8), now)).toEqual({ unit: "day", count: 15 });
        expect(chartPlan("all", at(2026, 10, 16, 23), now)).toEqual({ unit: "day", count: 31 });
        // … then by month …
        expect(chartPlan("all", at(2026, 10, 15, 23), now)).toEqual({ unit: "month", count: 6 });
        expect(chartPlan("all", at(2026, 2, 3), now)).toEqual({ unit: "month", count: 10 });
        expect(chartPlan("all", at(2024, 12, 31), now)).toEqual({ unit: "month", count: 24 });
        // … and by year once there are more than two years of it.
        expect(chartPlan("all", at(2024, 11, 30), now)).toEqual({ unit: "year", count: 3 });
        expect(chartPlan("all", at(2019, 5, 1), now)).toEqual({ unit: "year", count: 8 });
        // A session dated after now (a clock that was wrong) does not confuse it.
        expect(chartPlan("all", at(2027, 5, 1), now)).toEqual({ unit: "day", count: 7 });

        // The bars reach back to the first session.
        for (const first of [at(2026, 11, 1, 8), at(2026, 2, 3), at(2019, 5, 1)]) {
          const { unit, count } = chartPlan("all", first, now);
          expect(buckets([entry(first, 60)], unit, now, count)[0].seconds).toBe(60);
        }
      });

      it("knows how many months or years a history spans", () => {
        expect(spanIn("month", at(2026, 11, 1), at(2026, 11, 30))).toBe(1);
        expect(spanIn("month", at(2025, 12, 31, 23), now)).toBe(12);
        expect(spanIn("month", at(2024, 1, 1), now)).toBe(35);
        expect(spanIn("year", at(2024, 1, 1), now)).toBe(3);
        expect(spanIn("year", at(2027, 1, 1), now)).toBe(1);
      });
    });
  },
);

describe("the scale of a chart", () => {
  it("ends on an amount that reads well, at or above the tallest bar", () => {
    const minutes = (value: number) => niceCeiling(value * 60) / 60;
    expect(minutes(0)).toBe(10);
    expect(minutes(7)).toBe(10);
    expect(minutes(10)).toBe(10);
    expect(minutes(10.1)).toBe(20);
    expect(minutes(25)).toBe(30);
    expect(minutes(31)).toBe(60);
    expect(minutes(61)).toBe(120);
    expect(minutes(200)).toBe(240);
    expect(minutes(5 * 60)).toBe(6 * 60);
    expect(minutes(11 * 60)).toBe(12 * 60);
    expect(minutes(23 * 60)).toBe(24 * 60);

    const hours = (value: number) => niceCeiling(value * 3600) / 3600;
    expect(hours(24)).toBe(24);
    expect(hours(24.5)).toBe(30);
    expect(hours(27)).toBe(30);
    expect(hours(41)).toBe(50);
    expect(hours(95)).toBe(100);
    expect(hours(101)).toBe(120);
    expect(hours(130)).toBe(160);
    expect(hours(480)).toBe(500);
    expect(hours(999)).toBe(1000);
    expect(hours(2400)).toBe(3000);
  });

  it("is never below the tallest bar, and at most a little over twice it", () => {
    for (let seconds = 1; seconds < 4_000 * 3600; seconds = Math.ceil(seconds * 1.37)) {
      const top = niceCeiling(seconds);
      expect(top).toBeGreaterThanOrEqual(seconds);
      if (seconds >= 600) expect(top).toBeLessThanOrEqual(seconds * 2.01);
    }
  });
});

describe("names", () => {
  it("treats capitals and extra spaces as the same name", () => {
    expect(nameKey("LOCK IN")).toBe("lock in");
    expect(nameKey("  Lock   in\t")).toBe("lock in");
    expect(nameKey("ＬＯＣＫ　ＩＮ")).toBe("lock in"); // full-width letters
    expect(nameKey("Lock-in")).not.toBe(nameKey("Lock in"));
    expect(nameKey("Straße")).toBe("straße");
  });

  it("adds up the time per name, the most studied first", () => {
    const totals = nameTotals([
      entry(at(2026, 11, 15, 9), 3600, "LOCK IN"),
      entry(at(2026, 11, 14, 9), 1800, "Maths"),
      entry(at(2026, 11, 13, 9), 5400, "lock in"),
      entry(at(2026, 11, 12, 9), 600, "Lock  In"),
      entry(at(2026, 11, 11, 9), 9000, "Maths"),
      entry(at(2026, 11, 10, 9), 60, "Reading"),
    ]);

    expect(totals).toEqual([
      {
        key: "maths",
        name: "Maths",
        seconds: 10_800,
        sessions: 2,
        firstAt: at(2026, 11, 11, 9),
        lastAt: at(2026, 11, 14, 9),
        longestSeconds: 9000,
      },
      {
        key: "lock in",
        name: "LOCK IN", // the way it was written last
        seconds: 9600,
        sessions: 3,
        firstAt: at(2026, 11, 12, 9),
        lastAt: at(2026, 11, 15, 9),
        longestSeconds: 5400,
      },
      {
        key: "reading",
        name: "Reading",
        seconds: 60,
        sessions: 1,
        firstAt: at(2026, 11, 10, 9),
        lastAt: at(2026, 11, 10, 9),
        longestSeconds: 60,
      },
    ]);
    expect(nameTotals([])).toEqual([]);
  });

  it("shows the latest spelling, in whatever order the sessions come", () => {
    const older = entry(at(2026, 11, 1), 60, "lock in");
    const newer = entry(at(2026, 11, 2), 60, "LOCK IN");
    expect(nameTotals([older, newer])[0].name).toBe("LOCK IN");
    expect(nameTotals([newer, older])[0].name).toBe("LOCK IN");
  });

  it("puts the more recent name first when two are level", () => {
    const totals = nameTotals([entry(at(2026, 11, 1), 60, "Old"), entry(at(2026, 11, 2), 60, "New")]);
    expect(totals.map((total) => total.name)).toEqual(["New", "Old"]);
  });
});

describe("the activity log", () => {
  const entries = [
    entry(Date.UTC(2026, 10, 15, 9, 0, 0, 123), 3600, "LOCK IN"),
    entry(Date.UTC(2026, 10, 14, 9), 1800, "Maths"),
    entry(Date.UTC(2026, 10, 13, 9), 60, "LOCK IN"),
  ];

  it("lists every name once", () => {
    expect(encodeActivity(entries)).toEqual({
      names: ["LOCK IN", "Maths"],
      entries: [
        [Date.UTC(2026, 10, 15, 9, 0, 0, 123), 3600, 0],
        [Date.UTC(2026, 10, 14, 9), 1800, 1],
        [Date.UTC(2026, 10, 13, 9), 60, 0],
      ],
      truncated: false,
    });
    expect(encodeActivity([])).toEqual({ names: [], entries: [], truncated: false });
  });

  it("comes back unchanged, also through JSON", () => {
    expect(decodeActivity(encodeActivity(entries))).toEqual({ entries, truncated: false });
    expect(decodeActivity(JSON.parse(JSON.stringify(encodeActivity(entries, true))))).toEqual({ entries, truncated: true });
  });

  it("skips entries that make no sense", () => {
    const decoded = decodeActivity({
      names: ["Maths", 7],
      entries: [
        [Date.UTC(2026, 10, 15), 60, 0],
        [Date.UTC(2026, 10, 15), 60, 1], // its name is not a string
        [Date.UTC(2026, 10, 15), 60, 2], // no such name
        [Date.UTC(1990, 0, 1), 60, 0], // before the app existed
        [Date.UTC(2026, 10, 15), -5, 0],
        [Date.UTC(2026, 10, 15), Number.POSITIVE_INFINITY, 0],
        ["2026-11-15", 60, 0],
        [Date.UTC(2026, 10, 15), 60],
        "nonsense",
        null,
        [Date.UTC(2026, 10, 16) + 0.4, 90.9, 0],
      ],
    });
    expect(decoded).toEqual({
      entries: [entry(Date.UTC(2026, 10, 15), 60), entry(Date.UTC(2026, 10, 16), 90)],
      truncated: false,
    });
  });

  it("answers null for anything else", () => {
    for (const value of [null, undefined, "text", 5, [], { names: [] }, { entries: [] }, { names: {}, entries: [] }]) {
      expect(decodeActivity(value)).toBeNull();
    }
  });

  it("never takes in more entries than the server sends", () => {
    const tooMany = Array.from({ length: MAX_ACTIVITY_ENTRIES + 5 }, (_, n) => [Date.UTC(2026, 0, 1) + n, 1, 0]);
    const decoded = decodeActivity({ names: ["x"], entries: tooMany, truncated: false })!;
    expect(decoded.entries).toHaveLength(MAX_ACTIVITY_ENTRIES);
    expect(decoded.truncated).toBe(true);
  });

  it("recognises a session by its start and length", () => {
    const stored = session(Date.UTC(2026, 10, 15, 9, 0, 0, 123), 60, { name: "LOCK IN" });
    expect(toEntry(stored)).toEqual(entries[0]);
    expect(entryKey(toEntry(stored))).toBe(entryKey(entries[0]));
    expect(entryKey(entries[0])).not.toBe(entryKey({ ...entries[0], seconds: 3601 }));
    expect(entryKey(entries[0])).not.toBe(entryKey({ ...entries[0], startedAt: entries[0].startedAt + 1 }));
  });
});

describe("one day", () => {
  const nine = at(2026, 11, 15, 9);
  const MIN = 60_000;

  it("lays out the stretches of study between the breaks", () => {
    const timeline = sessionTimeline(
      session(nine, 60, { durationSeconds: 45 * 60, breaks: [[600, 900], [1800, 2400]] }),
    );
    expect(timeline).toEqual({
      start: nine,
      end: nine + 60 * MIN,
      focus: [
        { from: nine, to: nine + 10 * MIN },
        { from: nine + 15 * MIN, to: nine + 30 * MIN },
        { from: nine + 40 * MIN, to: nine + 60 * MIN },
      ],
      breaks: [
        { from: nine + 10 * MIN, to: nine + 15 * MIN },
        { from: nine + 30 * MIN, to: nine + 40 * MIN },
      ],
      restSeconds: 900,
    });
  });

  it("is one stretch for a session without breaks", () => {
    expect(sessionTimeline(session(nine, 25, { breaks: [] }))).toEqual({
      start: nine,
      end: nine + 25 * MIN,
      focus: [{ from: nine, to: nine + 25 * MIN }],
      breaks: [],
      restSeconds: 0,
    });
  });

  it("only knows the total when the breaks were not recorded", () => {
    expect(sessionTimeline(session(nine, 60, { durationSeconds: 40 * 60 }))).toEqual({
      start: nine,
      end: nine + 60 * MIN,
      focus: [{ from: nine, to: nine + 60 * MIN }],
      breaks: null,
      restSeconds: 20 * 60,
    });
  });

  it("copes with a break at the very start", () => {
    const timeline = sessionTimeline(session(nine, 10, { durationSeconds: 300, breaks: [[0, 300]] }));
    expect(timeline.focus).toEqual([{ from: nine + 5 * MIN, to: nine + 10 * MIN }]);
  });

  it("sums a day up, with the time between the sessions", () => {
    const sessions = [
      session(nine, 60, { durationSeconds: 45 * 60, breaks: [[600, 1500]] }),
      session(nine + 90 * MIN, 30),
      // Started on another device before the previous one was over: no gap, and none is counted.
      session(nine + 100 * MIN, 50, { durationSeconds: 40 * 60 }),
      session(nine + 4 * 60 * MIN, 25, { breaks: [] }),
    ];
    expect(summarizeDay(sessions)).toEqual({
      focusSeconds: (45 + 30 + 40 + 25) * 60,
      restSeconds: (15 + 10) * 60,
      betweenSeconds: (30 + 90) * 60,
      from: nine,
      to: nine + 265 * MIN,
    });
    expect(summarizeDay([])).toEqual({ focusSeconds: 0, restSeconds: 0, betweenSeconds: 0, from: null, to: null });
  });
});
