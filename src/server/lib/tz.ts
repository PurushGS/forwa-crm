/**
 * Calendar-day maths in an IANA time zone, without a date library. Used by the relative filter ops
 * (`due_today`, `overdue`), so "today" means the user's day, not the server's UTC day.
 */
import { AppError } from "./errors";

/** Indian sales floors are the default audience; callers pass the user's zone when they know it. */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

/** Validated zone, or the default when none is given. Unknown zones are a 422, never a silent UTC. */
export function resolveTimeZone(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TIME_ZONE;
  if (!isValidTimeZone(tz)) throw new AppError("validation_failed", `Unknown time zone '${tz}'`, { fields: { tz: "must be an IANA time zone, e.g. Asia/Kolkata" } });
  return tz;
}

function parts(tz: string, at: Date) {
  const p = Object.fromEntries(formatter(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), s: Number(p.second) };
}

/** Offset of `tz` from UTC at instant `at`, in ms (IST = +19,800,000). */
function offsetMs(tz: string, at: Date): number {
  const p = parts(tz, at);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The local calendar date (YYYY-MM-DD) in `tz` at `now`, shifted by `addDays`. */
export function localDate(tz: string, now: Date, addDays = 0): string {
  const p = parts(tz, now);
  return new Date(Date.UTC(p.y, p.m - 1, p.d + addDays)).toISOString().slice(0, 10);
}

/** The UTC instant of local midnight starting the day `addDays` after today in `tz`. DST-safe. */
export function startOfLocalDay(tz: string, now: Date, addDays = 0): Date {
  const [y, m, d] = localDate(tz, now, addDays).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Two passes settle the offset on days where it changes (DST); one is enough for fixed zones like IST.
  let t = guess - offsetMs(tz, new Date(guess));
  t = guess - offsetMs(tz, new Date(t));
  return new Date(t);
}
