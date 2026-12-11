/**
 * US equity market hours (NYSE / Nasdaq regular session, 9:30–16:00 America/New_York) and when an EDGAR filing
 * became public. Pure: no fetch, no clock (callers pass the time).
 *
 * The calendar is NYSE's own (https://www.nyse.com/markets/hours-calendars, read 2026-12-11): full closures and the
 * 1:00 p.m. early closes for 2026 and 2027. A date outside those years is not judged (`inCalendar` false) rather than
 * guessed. Time-zone and daylight-saving conversion is done by Intl with America/New_York.
 */

export const NYSE_CALENDAR_SOURCE = "https://www.nyse.com/markets/hours-calendars";
export const CALENDAR_YEARS = [2026, 2027] as const;

/** Full closures (NYSE). */
export const NYSE_HOLIDAYS: Record<string, string> = {
  "2026-01-01": "New Year's Day",
  "2026-01-19": "Martin Luther King, Jr. Day",
  "2026-02-16": "Washington's Birthday",
  "2026-04-03": "Good Friday",
  "2026-05-25": "Memorial Day",
  "2026-06-19": "Juneteenth National Independence Day",
  "2026-07-03": "Independence Day (observed)",
  "2026-09-07": "Labor Day",
  "2026-11-26": "Thanksgiving Day",
  "2026-12-25": "Christmas Day",
  "2027-01-01": "New Year's Day",
  "2027-01-18": "Martin Luther King, Jr. Day",
  "2027-02-15": "Washington's Birthday",
  "2027-03-26": "Good Friday",
  "2027-05-31": "Memorial Day",
  "2027-06-18": "Juneteenth National Independence Day (observed)",
  "2027-07-05": "Independence Day (observed)",
  "2027-09-06": "Labor Day",
  "2027-11-25": "Thanksgiving Day",
  "2027-12-24": "Christmas Day (observed)",
};

/** Early closes at 1:00 p.m. ET (NYSE). */
export const NYSE_EARLY_CLOSES: Record<string, string> = {
  "2026-11-27": "Day after Thanksgiving",
  "2026-12-24": "Christmas Eve",
  "2027-11-26": "Day after Thanksgiving",
};

export const TZ = "America/New_York";

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
  timeZoneName: "shortOffset",
});

export interface EtParts {
  date: string; // YYYY-MM-DD in New York
  minutes: number; // minutes since local midnight
  weekday: number; // 0 = Sunday
  offset: string; // e.g. -05:00
}

/** A UTC instant → its New York calendar date, clock and UTC offset. Pure. */
export function etParts(d: Date): EtParts {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const off = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(p.timeZoneName ?? "");
  const offset = off ? `${off[1]}${off[2].padStart(2, "0")}:${off[3] ?? "00"}` : "+00:00";
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
    offset,
  };
}

/** A New York wall-clock time (date + HH:MM[:SS]) → the UTC instant, across daylight-saving changes. Pure. */
export function fromEt(date: string, time: string): Date {
  const [h, m, s = "0"] = time.split(":");
  const guess = Date.parse(`${date}T${h.padStart(2, "0")}:${m.padStart(2, "0")}:${s.padStart(2, "0")}Z`);
  // New York is UTC-4 or UTC-5: try both and keep the one that reads back as the same wall clock.
  for (const hours of [4, 5]) {
    const d = new Date(guess + hours * 3600_000);
    const p = etParts(d);
    if (p.date === date && p.minutes === Number(h) * 60 + Number(m)) return d;
  }
  return new Date(guess + 5 * 3600_000);
}

/** ISO 8601 with New York's offset, e.g. 2026-12-08T21:31:34-05:00. Pure. */
export function etIso(d: Date): string {
  const p = etParts(d);
  const sec = new Intl.DateTimeFormat("en-US", { timeZone: TZ, second: "2-digit" }).format(d).padStart(2, "0");
  const hh = String(Math.floor(p.minutes / 60)).padStart(2, "0");
  const mm = String(p.minutes % 60).padStart(2, "0");
  return `${p.date}T${hh}:${mm}:${sec}${p.offset}`;
}

export const inCalendar = (date: string) => CALENDAR_YEARS.includes(Number(date.slice(0, 4)) as 2026 | 2027);

const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Whether the market trades on a New York date (not a weekend, not an NYSE holiday). Pure. */
export function isTradingDay(date: string): boolean {
  const w = weekdayOf(date);
  return w !== 0 && w !== 6 && !NYSE_HOLIDAYS[date];
}

/** The regular session of a trading day in minutes since midnight (9:30 → 16:00, or 13:00 on an early close). Pure. */
export function sessionOf(date: string): { open: number; close: number } | null {
  if (!isTradingDay(date)) return null;
  return { open: 9 * 60 + 30, close: NYSE_EARLY_CLOSES[date] ? 13 * 60 : 16 * 60 };
}

export type MarketState = "open" | "pre_market" | "after_close" | "closed_day";

/** Whether an instant falls in a regular session, and which closed period it is in otherwise. Pure. */
export function marketState(d: Date): { state: MarketState; et_date: string; reason: string } {
  const p = etParts(d);
  const s = sessionOf(p.date);
  if (!s) {
    const why = NYSE_HOLIDAYS[p.date] ? `NYSE holiday (${NYSE_HOLIDAYS[p.date]})` : "weekend";
    return { state: "closed_day", et_date: p.date, reason: why };
  }
  if (p.minutes < s.open) return { state: "pre_market", et_date: p.date, reason: "before the 9:30 open" };
  if (p.minutes >= s.close) {
    return { state: "after_close", et_date: p.date, reason: NYSE_EARLY_CLOSES[p.date] ? `after the 13:00 early close (${NYSE_EARLY_CLOSES[p.date]})` : "after the 16:00 close" };
  }
  return { state: "open", et_date: p.date, reason: "regular session" };
}

/** The next regular-session open strictly after an instant (null if beyond the calendar). Pure. */
export function nextOpen(d: Date): Date | null {
  const p = etParts(d);
  let date = p.date;
  for (let i = 0; i < 15; i++) {
    if (!inCalendar(date)) return null;
    const s = sessionOf(date);
    if (s && (date !== p.date || p.minutes < s.open)) return fromEt(date, "09:30");
    date = addDays(date, 1);
  }
  return null;
}

/** The next EDGAR business day after a date (weekdays that are not federal holidays; NYSE's list stands in). Pure. */
export function nextBusinessDay(date: string): string {
  let d = addDays(date, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

/**
 * When a filing became public on EDGAR. EDGAR accepts filings 6:00–22:00 ET on business days. A filing accepted
 * after 17:30 (other than Forms 3, 4, 5, 144 and Schedules 13D / 13G, which keep the day they were filed) gets the
 * next business day as its filing date and is disseminated at the start of that day, 6:00 ET. So: a filing whose
 * filing date is later than the New York date it was accepted on was made public at 6:00 ET on its filing date;
 * otherwise at its acceptance time. `basis` says which. Pure.
 */
export function publishedAt(acceptedUtc: Date, filingDate: string): { at: Date; basis: "acceptance_time" | "filing_date_0600_et" } {
  const p = etParts(acceptedUtc);
  if (filingDate > p.date) return { at: fromEt(filingDate, "06:00"), basis: "filing_date_0600_et" };
  return { at: acceptedUtc, basis: "acceptance_time" };
}

/** EDGAR's header acceptance time (YYYYMMDDHHMMSS, New York time) → UTC. Pure. */
export function acceptanceFromHeader(s: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return fromEt(`${m[1]}-${m[2]}-${m[3]}`, `${m[4]}:${m[5]}:${m[6]}`);
}
