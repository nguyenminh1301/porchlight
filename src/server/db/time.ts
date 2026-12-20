const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: Weekday;
}

/** The wall-clock parts of an instant in a time zone. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    weekday: get("weekday").toLowerCase().slice(0, 3) as Weekday,
  };
}

/** Converts a local calendar date and HH:MM in a time zone to a UTC instant. */
export function zonedToUtc(year: number, month: number, day: number, time: string, timeZone: string): Date {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i += 1) {
    const seen = localParts(new Date(guess), timeZone);
    const seenAsUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    guess += wanted - seenAsUtc;
  }
  return new Date(guess);
}

/** Calendar date (year, month, day) of `instant` in the zone, moved by `offsetDays`. */
export function localDate(instant: Date, timeZone: string, offsetDays = 0): { year: number; month: number; day: number } {
  const parts = localParts(instant, timeZone);
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** The demo's Day 0: the most recent Thursday on or before `now` in the club's zone. */
export function demoDayZero(now: Date, timeZone: string): { year: number; month: number; day: number } {
  const weekday = localParts(now, timeZone).weekday;
  const back = (WEEKDAYS.indexOf(weekday) - WEEKDAYS.indexOf("thu") + 7) % 7;
  return localDate(now, timeZone, -back);
}

export function weekdayOf(date: { year: number; month: number; day: number }): Weekday {
  return WEEKDAYS[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()]!;
}

export function addDays(date: { year: number; month: number; day: number }, days: number) {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** "7:30 PM" for an instant in the zone; drops ":00" when `short` is set ("8 PM"). */
export function clockLabel(instant: Date | string, timeZone: string, short = false): string {
  const parts = localParts(typeof instant === "string" ? new Date(instant) : instant, timeZone);
  return hhmmLabel(`${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`, short);
}

/** "22:00" -> "10:00 PM", or "10 PM" when `short` is set. */
export function hhmmLabel(time: string, short = false): string {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const mm = short && minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  return `${((hour + 11) % 12) + 1}${mm} ${hour < 12 ? "AM" : "PM"}`;
}

/** Start and end (UTC instants) of the local day that contains `instant`. */
export function localDayBounds(instant: Date, timeZone: string, offsetDays = 0): { start: Date; end: Date } {
  const day = localDate(instant, timeZone, offsetDays);
  const next = addDays(day, 1);
  return {
    start: zonedToUtc(day.year, day.month, day.day, "00:00", timeZone),
    end: zonedToUtc(next.year, next.month, next.day, "00:00", timeZone),
  };
}
