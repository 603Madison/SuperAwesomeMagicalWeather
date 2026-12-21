/* SuperAwesomeMagicalWeather push worker (docs/server-api.md › Notifications).
 *
 * The server pokes with an EMPTY body; everything happens here: fetch /api/notify/pending with
 * the stored read token, then show at most 3 notifications per poke. `alert` items carry the NWS
 * text and show directly; `rain`/`tonight` carry only the trigger, so we compose their wording
 * from live data (the same compact sentences the page derives — text never disagrees with it).
 *
 * NO CACHING, on purpose: any offline replay would serve stale weather, which is the one thing
 * this app refuses to do. Keep this file tiny for the same reason.
 *
 * The token lives in localStorage under the same key the page uses (lib/push.ts). WHY localStorage:
 * it is the one secret, and modern browsers expose it to service workers on the same origin; if a
 * browser hides it (older Safari), pushes silently no-op and Settings re-syncs on the next visit.
 */

const TOKEN_KEY = "samw-web.push.token";
const SETTINGS_KEY = "samw-web.settings";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil(deliver());
});

async function deliver() {
  const token = self.localStorage && localStorage.getItem(TOKEN_KEY);
  if (!token) return; // unsubscribed locally already — nothing to read
  let items = [];
  try {
    const res = await fetch("/api/notify/pending", { headers: { "X-SAMW-Push-Token": token } });
    if (!res.ok) return;
    items = (await res.json()).items ?? [];
  } catch {
    return; // server unreachable: the next poke (≤5 min) re-delivers, the queue is ≤12 h
  }
  let shown = 0;
  for (const item of items) {
    if (shown >= 3) break; // a storm dump reads as three lines, not twelve
    let title = item.title;
    let body = item.body;
    if (item.kind !== "alert") {
      const composed = await compose(item.kind, item.url);
      if (!composed) continue; // no fresh numbers → no half-true notification
      title = composed.title;
      body = composed.body;
    }
    if (!title) continue;
    await self.registration.showNotification(title, {
      body: body ?? "",
      tag: item.threadId || item.kind,
      icon: "/icon.png",
      data: { url: item.url || "/today" },
    });
    shown++;
  }
}

/** Fresh nowcast/forecast wording for the `rain` and `tonight` triggers. */
async function compose(kind, deepLink) {
  const params = new URL(deepLink || "/today", self.location.origin).searchParams;
  const lat = params.get("lat");
  const lon = params.get("lon");
  if (lat == null || lon == null) return null;
  const us = isUsUnits();
  try {
    if (kind === "rain") {
      const nc = await fetchJson(`/api/nowcast?lat=${lat}&lon=${lon}`);
      return rainLine(nc, us);
    }
    const fc = await fetchJson(`/api/forecast?lat=${lat}&lon=${lon}`);
    return tonightLine(fc, us, deepLink);
  } catch {
    return null;
  }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function isUsUnits() {
  try {
    const raw = self.localStorage && localStorage.getItem(SETTINGS_KEY);
    return !!(raw && JSON.parse(raw).state && JSON.parse(raw).state.units === "us");
  } catch {
    return false;
  }
}

const temp = (c, us) => (c == null ? null : `${Math.round(us ? c * 1.8 + 32 : c)}°`);
const gust = (kph, us) => (kph == null ? null : `${Math.round(us ? kph / 1.609344 : kph)} ${us ? "mph" : "km/h"}`);
const hour = (iso, tz) => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: tz || undefined }).format(new Date(iso));
  } catch {
    return null;
  }
};

/** Headline.kt nearTerm, compact: minutes to rain start, or when it ends / continues. */
function rainLine(nc, us) {
  if (!nc || !Array.isArray(nc.time)) return null;
  const now = Date.now() / 1000;
  const steps = nc.time
    .map((t, i) => ({ t, mm: nc.precipMm[i] ?? 0 }))
    .filter((s) => s.t + 900 > now && s.t <= now + 7200)
    .sort((a, b) => a.t - b.t);
  if (steps.length < 2) return null;
  const wet = steps.filter((s) => s.mm >= 0.1);
  if (wet.length === 0) return { title: "Rain likely soon", body: "The 15-minute forecast turned wet within the next two hours." };
  if (steps[0].mm < 0.1) {
    const minutes = Math.max(5, Math.round((wet[0].t - now) / 60));
    return { title: "Rain starting soon", body: `Rain in about ${Math.min(minutes, 120)} minutes.` };
  }
  const dry = steps.find((s) => s.mm < 0.1);
  return dry
    ? { title: "Rain now", body: `Rain on you now, easing around ${hour(wet[wet.length - 1].t * 1000)} at the latest.` }
    : { title: "Rain now", body: "Rain continuing through the next two hours." };
}

/** The Tonight.kt shape in one line: low, the precip word, wind if blustery. */
function tonightLine(fc, us, deepLink) {
  const day = fc && fc.daily && fc.daily[0];
  const tz = (fc && fc.timeZone) || null;
  if (!day) return null;
  const night = day.night;
  const parts = [];
  if (day.lowC != null) parts.push(`low ${temp(day.lowC, us)}`);
  const text = night && night.text ? night.text : null;
  if (text) parts.push(text.toLowerCase());
  if (day.pop != null && day.pop >= 30) parts.push(`${day.pop}% chance`);
  if (night && night.windGustKph != null && night.windGustKph >= 40) parts.push(`gusts ${gust(night.windGustKph, us)}`);
  if ((day.snowCm ?? 0) >= 2) parts.push(`snow about ${us ? (day.snowCm / 2.54).toFixed(1) + " in" : day.snowCm.toFixed(0) + " cm"}`);
  if ((day.iceMm ?? 0) >= 0.25) parts.push("ice likely");
  if (parts.length < 2) return null;
  const placeName = new URLSearchParams((deepLink || "").split("?")[1] ?? "").get("name");
  return { title: placeName ? `Tonight in ${placeName}` : "Tonight at a glance", body: parts.join(" · ") + "." };
}

/* Tap: focus an open tab (navigating it to the deep link) or open one. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/today";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          return client.navigate(url).then(() => client.focus()).catch(() => client.focus());
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
