// Time helpers. The contract sends local wall time without an offset for place-bound times
// ("2026-12-18T21:00") and full ISO-8601 with offset for absolute instants — displayed times
// are the place's wall clock, so we read hours/days from the strings (like TimeFormat on mobile).

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "2026-12-18T21:00" → minutes since local midnight at that place. */
export function wallMinutes(iso: string): number {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** A wall-clock string rendered as "9:00 PM" (or "21:00" when the browser clock is 24-hour). */
export function clock(iso: string): string {
  const h = Math.floor(wallMinutes(iso) / 60);
  const min = wallMinutes(iso) % 60;
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return use24Hour() ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : `${hour12}:${String(min).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function hourLabel(iso: string): string {
  const h = Math.floor(wallMinutes(iso) / 60);
  const min = wallMinutes(iso) % 60;
  if (min !== 0) return clock(iso);
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return use24Hour() ? `${String(h).padStart(2, "0")}:00` : `${hour12} ${h < 12 ? "AM" : "PM"}`;
}

export function use24Hour(): boolean {
  const parts = Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();
  return parts.hour12 === false;
}

/** "2026-12-18" → "Today", "Tomorrow", "Fri" (TimeFormat on mobile does the same). */
export function dayName(date: string, today: string): string {
  if (date === today) return "Today";
  const d = parseDate(date);
  const t = parseDate(today);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === 1) return "Tomorrow";
  return DAYS[d.getDay()];
}

function parseDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Minutes since local midnight *in the place's zone*, for comparing against wall times now. */
export function nowMinutesInZone(timeZone: string | null | undefined): number {
  const now = new Date();
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
      }).formatToParts(now);
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
      return get("hour") * 60 + get("minute");
    } catch {
      // Unknown zone id: fall through to the browser's clock.
    }
  }
  return now.getHours() * 60 + now.getMinutes();
}

/** An absolute instant (ISO with offset) rendered in the place's zone, e.g. alert times. */
export function instant(iso: string, timeZone: string | null | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone ?? undefined, weekday: "short", hour: "numeric", minute: "2-digit",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(date);
  }
}

/** "just now" / "5 min ago" / "2 h ago", like TimeFormat.ago on mobile. */
export function ago(epochMs: number): string {
  const min = Math.max(0, Math.round((Date.now() - epochMs) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/**
 * "2026-12-18T21:00" → epoch ms as if that wall time were browser-local. Paired with
 * nowWallMs() below, all the ports (headline, drying, best windows) compare and add
 * hours to place-bound times without any time-zone math; a DST transition inside the
 * 36-hour forecast window is off by an hour in the exact transition hour, which the
 * mobile Kotlin avoids by running everything in the place's zone.
 */
export function wallMs(isoWall: string): number {
  return Date.parse(isoWall.length === 16 ? `${isoWall}:00` : isoWall);
}

/** The current place-local wall time as the same browser-local-parsed ms, so wallMs(x) > nowWallMs(zone) works. */
export function nowWallMs(timeZone: string | null | undefined): number {
  return Date.parse(wallStamp(timeZone));
}

/** "YYYY-MM-DDTHH:MM:SS" for right now in the place's zone. */
export function wallStamp(timeZone: string | null | undefined): string {
  const now = new Date();
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
      }).formatToParts(now);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
      let hour = get("hour");
      if (hour === "24") hour = "00"; // en-CA occasionally yields 24:00 for midnight
      return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}:${get("second")}`;
    } catch {
      // Unknown zone id: the browser's clock is the best we have.
    }
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/** Today's date ("YYYY-MM-DD") in the place's zone. */
export const todayDateInZone = (timeZone: string | null | undefined): string => wallStamp(timeZone).slice(0, 10);

/** TimeFormat.smart on mobile: "Today 3:25 PM" / "Tomorrow 9:02 AM" / "Fri 3:25 PM" for an absolute instant. */
export function smart(iso: string, timeZone: string | null | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const stamp = intlStamp(date, timeZone);
  const today = todayDateInZone(timeZone);
  const tomorrow = addDays(today, 1);
  const yesterday = addDays(today, -1);
  const time = clock(`${stamp.slice(0, 10)}T${stamp.slice(11, 16)}`);
  if (stamp.slice(0, 10) === today) return `Today ${time}`;
  if (stamp.slice(0, 10) === tomorrow) return `Tomorrow ${time}`;
  if (stamp.slice(0, 10) === yesterday) return `Yesterday ${time}`;
  return `${DAYS[new Date(`${stamp.slice(0, 10)}T12:00`).getDay()]} ${time}`;
}

/** "YYYY-MM-DDTHH:MM" for an absolute instant rendered in the place's zone (public for headline/drying). */
export function wallOfInstant(date: Date, timeZone: string | null | undefined): string {
  return intlStamp(date, timeZone);
}

/**
 * A place's wall-clock string ("2026-12-18T21:00") to absolute epoch ms in that zone. Needed
 * whenever a port compares wall times against absolute ones: the UTC Kp blocks (lib/aurora) and
 * alert onsets (lib/hazards). Resolves the zone offset with two passes (a DST transition inside
 * the window can leave the first guess an hour off); a null zone or unknown id uses the browser.
 */
export function wallToEpoch(wall: string, timeZone: string | null | undefined): number {
  const naive = Date.parse(wall.length === 16 ? `${wall}:00` : wall);
  if (Number.isNaN(naive)) return NaN;
  if (!timeZone) return new Date(wall).getTime(); // browser-local wall time
  try {
    let epoch = naive;
    for (let i = 0; i < 2; i++) {
      // Offset = (what the wall clock reads at epoch in the zone) − (the UTC reading of epoch).
      const stamp = intlStamp(new Date(epoch), timeZone);
      const asUtc = Date.parse(`${stamp.slice(0, 19)}Z`);
      epoch = naive + (epoch - asUtc);
    }
    return epoch;
  } catch {
    return new Date(wall).getTime();
  }
}

/** "YYYY-MM-DDTHH:MM" for an absolute instant, rendered in the place's zone. */
function intlStamp(date: Date, timeZone: string | null | undefined): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone ?? undefined, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
    const hour = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
}

export function addDays(date: string, days: number): string {
  const d = parseDate(date);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "1 h 24 min" / "9 min", for the next tide/high-water countdown. */
export function countdown(ms: number): string {
  const min = Math.round(Math.abs(ms) / 60_000);
  if (min < 60) return `${Math.max(min, 1)} min`;
  const h = Math.floor(min / 60);
  const rem = min % 60;
  return rem === 0 ? `${h} h` : `${h} h ${rem} min`;
}

/** "Oct 18", for the foliage peak date. */
export function monthDay(date: string): string {
  const d = parseDate(date);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "Mon" for a "YYYY-MM-DD" date (TimeFormat.weekday on mobile). */
export function weekday(date: string): string {
  return DAYS[parseDate(date).getDay()];
}
