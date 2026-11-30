/** Formatting helpers. Pure: anything time-zone dependent takes the dates it needs. */

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * A clock face such as `24:13` or `1:02:45`.
 * Stopwatches round down (the second has to be complete to count); countdowns
 * round up, so they start on the full duration and never linger on `00:00`.
 */
export function formatClock(ms: number, rounding: "down" | "up" = "down"): string {
  const safe = Math.max(0, ms);
  const total = rounding === "up" ? Math.ceil(safe / 1000) : Math.floor(safe / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export interface DurationPart {
  value: string;
  unit: "h" | "m" | "s";
}

/**
 * A duration as its two most significant units: `12h 05m`, `24m 13s`, `42s`.
 * Seconds are only shown below one hour, where they still matter.
 */
export function durationParts(totalSeconds: number): DurationPart[] {
  const total = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (hours > 0) {
    return [
      { value: hours.toLocaleString("en-US"), unit: "h" },
      { value: pad(minutes), unit: "m" },
    ];
  }
  if (minutes > 0) {
    return [
      { value: String(minutes), unit: "m" },
      { value: pad(seconds), unit: "s" },
    ];
  }
  return [{ value: String(seconds), unit: "s" }];
}

export function formatDuration(totalSeconds: number): string {
  return durationParts(totalSeconds)
    .map((part) => part.value + part.unit)
    .join(" ");
}

/** A duration read aloud by screen readers: `1 hour 5 minutes`. */
export function spokenDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const units: [number, string][] = [
    [Math.floor(total / 3600), "hour"],
    [Math.floor((total % 3600) / 60), "minute"],
    [total % 60, "second"],
  ];
  const spoken = units
    .filter(([value]) => value > 0)
    .slice(0, 2)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`);
  return spoken.length > 0 ? spoken.join(" ") : "0 seconds";
}

/** Midnight (local time) of the day that contains `ms`. */
export function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** `Today`, `Yesterday`, or a date such as `Mon, 3 Nov` (with the year when it differs). */
export function dayLabel(dayStart: number, now: number): string {
  const today = startOfDay(now);
  if (dayStart === today) return "Today";
  if (dayStart === startOfDay(today - 1)) return "Yesterday";

  const date = new Date(dayStart);
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

export function timeOfDay(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(ms));
}

/** `9:00 AM – 10:30 AM`. */
export function timeRange(from: number, to: number): string {
  return `${timeOfDay(from)} – ${timeOfDay(to)}`;
}

/**
 * A duration where the seconds would be noise: `45s`, `5m`, `1h 05m`, `3h`.
 * From a minute on it is rounded to whole minutes.
 */
export function roughDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.round(totalSeconds));
  if (total < 60) return `${total}s`;

  const minutes = Math.round(total / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  return minutes % 60 === 0 ? `${hours.toLocaleString("en-US")}h` : `${hours.toLocaleString("en-US")}h ${pad(minutes % 60)}m`;
}

/** `Sunday, 15 November 2026`. */
export function fullDate(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(
    new Date(ms),
  );
}

/** `15 Nov`, with the year when it is not the current one. */
export function shortDate(ms: number, now: number): string {
  const date = new Date(ms);
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

/** `Nov`, or `November 2026` in full. */
export function monthName(ms: number, form: "short" | "full" = "short"): string {
  return new Intl.DateTimeFormat(undefined, form === "short" ? { month: "short" } : { month: "long", year: "numeric" }).format(
    new Date(ms),
  );
}

/** `9 AM`, or `09` where the day has 24 hours. */
export function hourOfDay(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(ms));
}

/** The date as `<input type="date">` writes it: `2026-11-15`, in local time. */
export function toDateInput(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The start of the day that an `<input type="date">` holds, or `null` when it holds none. */
export function fromDateInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  // `new Date` rolls impossible dates over (31 February becomes 3 March): those are not what was typed.
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date.getTime() : null;
}
