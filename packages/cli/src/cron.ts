// The cron line of a schedule, read and matched in local time, and worded for the page. Pure: no
// file, process or clock.

/** A parsed cron line: the values each field matches, and whether each day field is restricted. */
export interface Cron {
  minute: boolean[];
  hour: boolean[];
  dayOfMonth: boolean[];
  month: boolean[];
  /** Indexed 0 to 6 from Sunday. A 7 in the line sets 0. */
  dayOfWeek: boolean[];
  /** False only when the field is exactly `*`. */
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

/** The five fields in order: the name a problem gives, the range, and its words. */
const FIELDS = [
  { name: "minute", low: 0, high: 59, range: "minutes go from 0 to 59" },
  { name: "hour", low: 0, high: 23, range: "hours go from 0 to 23" },
  { name: "day of month", low: 1, high: 31, range: "days of the month go from 1 to 31" },
  { name: "month", low: 1, high: 12, range: "months go from 1 to 12" },
  { name: "day of week", low: 0, high: 7, range: "days of the week go from 0 to 7" },
] as const;

type Field = (typeof FIELDS)[number];

const NUMBER = /^\d+$/;

/** The days of the week from Sunday, for said. */
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** How far `next` looks ahead. */
const YEARS = 5;

/**
 * Reads a cron line of five fields: minute, hour, day of month, month and day of week, where 0
 * and 7 are Sunday. A part is `*`, a number, `a-b`, `*\/s` or `a-b/s`. A bad line gives the
 * problem, without the "on.schedule: " that the caller puts before it.
 */
export function parseCron(text: string): { cron: Cron } | { problem: string } {
  const fields = text.trim().split(/\s+/).filter(Boolean);
  if (fields[0]?.startsWith("@")) return { problem: `the line has ${fields[0]}, and the fields take numbers.` };
  if (fields.length !== 5) {
    return { problem: `the line has ${fields.length} fields. A cron line has five: minute, hour, day of month, month and day of week.` };
  }
  const sets: boolean[][] = [];
  for (const [index, field] of FIELDS.entries()) {
    const read = parseField(fields[index], field);
    if (typeof read === "string") return { problem: read };
    sets.push(read);
  }
  const [minute, hour, dayOfMonth, month, week] = sets;
  const dayOfWeek = week.slice(0, 7);
  if (week[7]) dayOfWeek[0] = true;
  return {
    cron: {
      minute,
      hour,
      dayOfMonth,
      month,
      dayOfWeek,
      dayOfMonthRestricted: fields[2] !== "*",
      dayOfWeekRestricted: fields[4] !== "*",
    },
  };
}

/** The values one field matches, indexed by value, or its problem. */
function parseField(text: string, field: Field): boolean[] | string {
  const values = Array<boolean>(field.high + 1).fill(false);
  for (const part of text.split(",")) {
    if (!part) return `the ${field.name} field has an empty part.`;
    const [base, step, ...rest] = part.split("/");
    const word = `the ${field.name} field has ${part}, and the fields take numbers.`;
    if (rest.length) return word;
    let low: number = field.low;
    let high: number = field.high;
    if (base !== "*") {
      const ends = base.split("-");
      if (ends.length > 2 || !ends.every((end) => NUMBER.test(end))) return word;
      for (const end of ends) {
        if (Number(end) < field.low || Number(end) > field.high) return `the ${field.name} field has ${end}, and ${field.range}.`;
      }
      low = Number(ends[0]);
      high = Number(ends.at(-1));
      if (low > high) return `the ${field.name} field has the range ${base}, which runs backward.`;
      if (step !== undefined && ends.length === 1) return `the ${field.name} field has ${part}, and a step goes after * or a range.`;
    }
    let by = 1;
    if (step !== undefined) {
      if (!NUMBER.test(step)) return word;
      by = Number(step);
      if (by === 0) return `the ${field.name} field has the step ${step}, and a step is 1 or more.`;
    }
    for (let value = low; value <= high; value += by) values[value] = true;
  }
  return values;
}

/** Whether the day of `at` matches: either day field when both are restricted, else the one that is. */
function dayMatches(cron: Cron, at: Date): boolean {
  const onDate = cron.dayOfMonth[at.getDate()];
  const onWeekday = cron.dayOfWeek[at.getDay()];
  if (cron.dayOfMonthRestricted && cron.dayOfWeekRestricted) return onDate || onWeekday;
  return onDate && onWeekday;
}

/**
 * The first minute that matches, strictly after `from` and at most five years after it, read in
 * local time, or undefined. It walks real minutes, so a minute in the hour that daylight saving
 * skips never comes and one in the hour it repeats comes twice. It jumps over a month, a day or an
 * hour that cannot match, to the start of the next one in local time.
 */
export function next(cron: Cron, from: Date): Date | undefined {
  const end = new Date(from.getTime());
  end.setFullYear(end.getFullYear() + YEARS);
  // The minute after `from`, counted in real time. Rounding by local fields would pick the first
  // pass of a repeated hour, an hour before `from`.
  let at = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000);
  while (at <= end) {
    const year = at.getFullYear();
    const month = at.getMonth();
    const date = at.getDate();
    let jump: Date | undefined;
    if (!cron.month[month + 1]) jump = new Date(year, month + 1, 1);
    else if (!dayMatches(cron, at)) jump = new Date(year, month, date + 1);
    else if (!cron.hour[at.getHours()]) jump = new Date(year, month, date, at.getHours() + 1);
    else if (cron.minute[at.getMinutes()]) return at;
    // A local start that daylight saving makes ambiguous could fall before `at`, so a jump that
    // does not move forward becomes one real minute.
    at = jump && jump > at ? jump : new Date(at.getTime() + 60_000);
  }
  return undefined;
}

/**
 * The last minute that matches, strictly after `after` and at or before `upTo`, read in local
 * time, or undefined. A minute counts from its first second, so an `upTo` partway through a minute
 * takes it in. Like `next`, it walks real minutes, here backward, so a minute in the hour that
 * daylight saving skips never comes and one in the hour it repeats comes twice. It jumps over a
 * month, a day or an hour that cannot match, to the minute before its start in local time.
 */
export function latest(cron: Cron, after: Date, upTo: Date): Date | undefined {
  // The minute that holds `upTo`, counted in real time. Rounding by local fields would pick the
  // first pass of a repeated hour, an hour before `upTo`.
  let at = new Date(Math.floor(upTo.getTime() / 60_000) * 60_000);
  while (at > after) {
    const year = at.getFullYear();
    const month = at.getMonth();
    const date = at.getDate();
    let start: Date | undefined;
    if (!cron.month[month + 1]) start = new Date(year, month, 1);
    else if (!dayMatches(cron, at)) start = new Date(year, month, date);
    else if (!cron.hour[at.getHours()]) start = new Date(year, month, date, at.getHours());
    else if (cron.minute[at.getMinutes()]) return at;
    // A local start that daylight saving makes ambiguous could fall after `at`, so a jump that
    // does not move back becomes one real minute.
    const jump = start && new Date(start.getTime() - 60_000);
    at = jump && jump < at ? jump : new Date(at.getTime() - 60_000);
  }
  return undefined;
}

/**
 * The words of a cron line in its common forms, or undefined for any other line and for one that
 * does not parse. The forms: "every minute", "every 15 minutes" for a step that divides the hour,
 * "every hour at minute 5", "every day at 09:00", "every weekday at 17:30" for days 1-5, "every
 * Monday at 09:00", where day 0 and day 7 are both Sunday, and "on day 15 of each month at 09:00".
 * Every field a form leaves out is `*`.
 */
export function said(line: string): string | undefined {
  if ("problem" in parseCron(line)) return undefined;
  const [minute, hour, day, month, week] = line.trim().split(/\s+/) as [string, string, string, string, string];
  if (month !== "*") return undefined;
  const number = (field: string) => (NUMBER.test(field) ? Number(field) : undefined);
  const everyDay = day === "*" && week === "*";
  if (everyDay && hour === "*") {
    if (minute === "*") return "every minute";
    const step = /^\*\/(\d+)$/.exec(minute);
    const by = step ? Number(step[1]) : undefined;
    if (by !== undefined) return by < 60 && 60 % by === 0 ? (by === 1 ? "every minute" : `every ${by} minutes`) : undefined;
    return number(minute) === undefined ? undefined : `every hour at minute ${number(minute)}`;
  }
  const [m, h] = [number(minute), number(hour)];
  if (m === undefined || h === undefined) return undefined;
  const at = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  if (everyDay) return `every day at ${at}`;
  if (day === "*" && week === "1-5") return `every weekday at ${at}`;
  const weekday = number(week);
  if (day === "*" && weekday !== undefined) return `every ${DAYS[weekday % 7]} at ${at}`;
  const date = number(day);
  if (week === "*" && date !== undefined) return `on day ${date} of each month at ${at}`;
  return undefined;
}
