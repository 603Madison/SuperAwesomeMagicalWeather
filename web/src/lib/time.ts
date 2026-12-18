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
