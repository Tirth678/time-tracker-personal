import { describe, expect, it } from "vitest";

import { normalizeBreaks, restSeconds, spanSeconds } from "../../lib/breaks";
import { MAX_SESSION_BREAKS, type SessionBreak } from "../../lib/types";
import { makeSession } from "../helpers/sessions";

describe("normalizeBreaks", () => {
  it("leaves a tidy list as it is", () => {
    const breaks: SessionBreak[] = [
      [600, 900],
      [1500, 1560],
    ];
    expect(normalizeBreaks(breaks, 3600)).toEqual(breaks);
    expect(normalizeBreaks([], 3600)).toEqual([]);
  });

  it("puts breaks in order and merges the ones that overlap or touch", () => {
    expect(
      normalizeBreaks(
        [
          [1500, 1560],
          [600, 900],
          [800, 1000],
          [1000, 1100],
          [620, 640],
        ],
        3600,
      ),
    ).toEqual([
      [600, 1100],
      [1500, 1560],
    ]);
  });

  it("keeps breaks inside the session and drops what is left empty", () => {
    expect(
      normalizeBreaks(
        [
          [-50, 30],
          [100, 100],
          [200, 150],
          [3500, 9000],
          [4000, 5000],
        ],
        3600,
      ),
    ).toEqual([
      [0, 30],
      [3500, 3600],
    ]);
    expect(normalizeBreaks([[10, 20]], 0)).toEqual([]);
  });

  it("rounds to whole seconds", () => {
    expect(
      normalizeBreaks(
        [
          [10.4, 20.5],
          [30.2, 30.4],
        ],
        60.9,
      ),
    ).toEqual([[10, 21]]);
  });

  it("answers undefined, meaning not recorded, for anything that is not a list of pairs", () => {
    for (const value of [undefined, null, "[[1,2]]", 7, {}, [[1]], [[1, 2, 3]], [[1, "2"]], [[1, Number.NaN]], [null]]) {
      expect(normalizeBreaks(value, 3600)).toBeUndefined();
    }
  });

  it("keeps the longest breaks when there are too many", () => {
    // Break n starts at 10n and lasts 1 – 5 seconds.
    const many = Array.from({ length: MAX_SESSION_BREAKS + 100 }, (_, n): SessionBreak => [n * 10, n * 10 + 1 + (n % 5)]);
    const kept = normalizeBreaks(many, 100_000)!;

    expect(kept).toHaveLength(MAX_SESSION_BREAKS);
    expect(kept.filter(([from, to]) => to - from === 1)).toHaveLength(20);
    expect(kept.every(([from], index) => index === 0 || from > kept[index - 1][1])).toBe(true);
  });
});

describe("restSeconds", () => {
  it("adds the recorded breaks up", () => {
    const session = makeSession({ minutes: 60, durationSeconds: 50 * 60, breaks: [[600, 900], [1500, 1800]] });
    expect(spanSeconds(session)).toBe(3600);
    expect(restSeconds(session)).toBe(600);
    expect(restSeconds({ ...session, breaks: [] })).toBe(0);
  });

  it("falls back on the time that was not studied when the breaks were not recorded", () => {
    expect(restSeconds(makeSession({ minutes: 60, durationSeconds: 45 * 60 }))).toBe(15 * 60);
    // A second of rounding must never turn into a negative amount.
    expect(restSeconds(makeSession({ minutes: 60, durationSeconds: 3601 }))).toBe(0);
  });
});
