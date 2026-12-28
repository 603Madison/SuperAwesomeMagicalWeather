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
 * The token, the unit choice and the watched place live in IndexedDB (database WORKER_DB, store
 * WORKER_STORE), written by the page (src/lib/workerstore.ts, from lib/push.ts and main.tsx).
 * WHY IndexedDB: service workers have no localStorage; IndexedDB is the storage both scopes
 * share. If it is unavailable or empty, pushes no-op and Settings re-syncs on the next visit.
 */

// Keep in sync with src/lib/workerstore.ts (test/push-store.test.mjs round-trips both).
const WORKER_DB = "samw-web-worker";
const WORKER_STORE = "kv";
const TOKEN_KEY = "push.token";
const UNITS_KEY = "units";
const PLACE_KEY = "push.place";

/** One value from the page's hand-off store; null when absent or IndexedDB is unavailable. */
function idbGet(key) {
  return new Promise((resolve) => {
    try {
      const factory = self.indexedDB;
      if (!factory) return resolve(null);
      const req = factory.open(WORKER_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(WORKER_STORE)) req.result.createObjectStore(WORKER_STORE);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const get = db.transaction(WORKER_STORE, "readonly").objectStore(WORKER_STORE).get(key);
          get.onsuccess = () => { db.close(); resolve(get.result ?? null); };
          get.onerror = () => { db.close(); resolve(null); };
        } catch {
          db.close();
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil(deliver());
});

async function deliver() {
  const token = await idbGet(TOKEN_KEY);
  if (!token) return; // unsubscribed locally already — nothing to read
  let items = [];
  try {
    const res = await fetch("/api/notify/pending", { headers: { "X-SAMW-Push-Token": token } });
    if (!res.ok) return;
    items = (await res.json()).items ?? [];
  } catch {
    return; // server unreachable: the next poke (≤5 min) re-delivers, the queue is ≤12 h
  }
  const us = (await idbGet(UNITS_KEY)) === "us";
  const place = await idbGet(PLACE_KEY);
  let shown = 0;
  for (const item of items) {
    if (shown >= 3) break; // a storm dump reads as three lines, not twelve
    let title = item.title;
    let body = item.body;
    const url = deepLinkFor(item.url, place);
    // rain/tonight carry only the trigger; every other kind (alert, test) carries its own text.
    if (item.kind === "rain" || item.kind === "tonight") {
      const composed = await compose(item.kind, url, us);
      if (!composed) continue; // no fresh numbers → no half-true notification
      title = composed.title;
      body = composed.body;
    }
    if (!title) continue;
    await self.registration.showNotification(title, {
      body: body ?? "",
      tag: item.threadId || item.kind,
      icon: "/icon.png",
      data: { url },
    });
    shown++;
  }
}

/**
 * Fresh wording for the `rain` and `tonight` triggers.
 *
 * TONIGHT mirrors src/lib/tonight.ts — the port of the phone's core Tonight.kt ("everything worth
 * doing before bed; nothing worth saying, no notification"). A worker cannot import app modules in
 * this plain-script setup, so the sentence templates + a compact facts computation are duplicated
 * HERE on purpose; test/tonight.test.mjs runs both implementations over the same fixtures and
 * fails CI on any wording drift. Known worker gaps vs the page-side tonightFacts (documented in
 * tonight.ts too): pipe risk skips the wind/outage bumps, black ice skips the melt-refreeze rule.
 */
async function compose(kind, deepLink, us) {
  const params = new URL(deepLink, self.location.origin).searchParams;
  const lat = params.get("lat");
  const lon = params.get("lon");
  if (lat == null || lon == null) return null;
  try {
    if (kind === "rain") {
      const nc = await fetchJson(`/api/nowcast?lat=${lat}&lon=${lon}`);
      return rainLine(nc, us);
    }
    return await composeTonight(lat, lon, us, deepLink);
  } catch {
    return null;
  }
}

async function composeTonight(lat, lon, us, deepLink) {
  const [fc, au] = await Promise.all([
    fetchJson(`/api/forecast?lat=${lat}&lon=${lon}`),
    fetchJson("/api/aurora").catch(() => ({ bands: [] })),
  ]);
  const zone = (fc && fc.timeZone) || null;
  const facts = tonightFacts(fc, (au && au.bands) || [], Number(lat), Number(lon), Date.now(), zone);
  const hour = (ms) => {
    try {
      return new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: zone || undefined }).format(new Date(ms));
    } catch {
      return null;
    }
  };
  const lines = tonightSentences(facts, us, hour);
  if (lines.length === 0) return null; // nothing to do before bed — no notification at all
  const placeName = new URLSearchParams((deepLink || "").split("?")[1] ?? "").get("name");
  return {
    title: placeName ? `Tonight in ${placeName}` : "Tonight at a glance",
    body: lines.join(" "),
  };
}

// ---------- tonight.ts mirror (facts + sentence templates) — keep in sync, CI-enforced ----------

/** lib/time.wallToEpoch, compact: two Intl passes resolve the zone offset (DST-safe). */
function wallToEpochCompact(iso, tz) {
  const naive = Date.parse(`${iso.length === 16 ? `${iso}:00` : iso}`);
  if (!tz || Number.isNaN(naive)) return naive;
  try {
    let epoch = naive;
    for (let i = 0; i < 2; i++) {
      const stamp = wallStampCompact(new Date(epoch), tz);
      epoch = naive + (epoch - Date.parse(`${stamp.slice(0, 19)}Z`));
    }
    return epoch;
  } catch {
    return new Date(iso).getTime();
  }
}
function wallStampCompact(date, tz) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = (t) => (parts.find((p) => p.type === t) ?? { value: "00" }).value;
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}
const addDay = (date, days) => {
  const d = new Date(`${date}T12:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * tonightFacts from tonight.ts, compact. Known gaps vs the page-side version (documented in
 * tonight.ts, asserted equal by test/tonight.test.mjs on the shared rule set): the pipe model
 * skips the wind/outage bumps, black ice skips the melt-refreeze rule, aurora reads the same
 * sunset→sunrise window as lib/aurora.ts instead of the phone's solar elevation.
 */
function tonightFacts(fc, bands, lat, lon, nowMs, zone) {
  const empty = { storm: null, frostLowC: null, pipeLevel: null, blackIce: null, aurora: null };
  const today = fc && fc.daily && fc.daily[0] && fc.daily[0].date;
  if (!today) return empty;
  const morning = wallToEpochCompact(`${addDay(today, 1)}T09:00`, zone);
  const hours = fc.hourly || [];
  const night = hours.filter((h) => wallToEpochCompact(h.start, zone) > nowMs && wallToEpochCompact(h.start, zone) < morning && h.temperatureC != null);
  if (night.length === 0) return empty;

  const fullStorm = tonightStorm(hours, zone, nowMs);
  // Tonight.kt's gate: the line only when the storm starts before tomorrow morning.
  const storm = fullStorm && fullStorm.startMs < morning ? fullStorm : null;
  const low = Math.min(...night.map((h) => h.temperatureC));

  // PipeFreeze.rung, compact: tonight's low sets it; "stays below −6.7 °C all day" floors HIGH.
  let pipeLevel = null;
  const day = fc.daily[0];
  if (day.lowC != null && day.lowC <= -6.7) {
    if (day.lowC <= -17.8) pipeLevel = "VERY_HIGH";
    else if (day.lowC <= -12.2) pipeLevel = "HIGH";
    else if (day.highC != null && day.highC <= -6.7) pipeLevel = "HIGH"; // no thaw
  }

  // MorningIceEstimator's two dominant rules: glaze on the road, or wet roads that freeze over
  // the 18:00→09:00 cooling window (the estimator's own night window).
  let blackIce = null;
  let frostLikely = false;
  const tomorrow = (fc.daily || []).find((d) => d.date === addDay(today, 1));
  if (tomorrow) {
    const wetTo = `${addDay(today, 1)}T08:00`;
    const wet = hours.filter((h) => h.start >= `${today}T06:00` && h.start < wetTo);
    const iceMm = wet.reduce((s, h) => s + (h.iceMm ?? 0), 0);
    const rain = wet.filter((h) => (h.temperatureC ?? 0) > 0.5 && (h.snowCm ?? 0) < 0.1)
      .reduce((s, h) => s + (h.precipMm ?? 0), 0);
    const cool = hours.filter((h) => h.start >= `${today}T18:00` && h.start < `${addDay(today, 1)}T09:00` && h.temperatureC != null);
    const morningLow = cool.length ? Math.min(...cool.map((h) => h.temperatureC)) : tomorrow.lowC;
    if (morningLow != null && morningLow <= 0.5) {
      if (iceMm >= 0.25) blackIce = "likely";
      else if (rain >= 1.0 && morningLow <= 0.0) blackIce = rain >= 2.5 && morningLow <= -2.0 ? "likely" : "possible";
    }
    // Frost (the estimator's dominant LIKELY rung, compact): a real freeze under a clear, calm,
    // damp early morning. skyCover/humidity here are the contract's 0..1 fractions.
    if (morningLow != null && morningLow <= 0.0) {
      const early = cool.filter((h) => h.start < `${addDay(today, 1)}T07:00`);
      const sky = early.map((h) => h.skyCover).filter((c) => c != null);
      const wind = early.map((h) => h.windSpeedKph).filter((w) => w != null);
      const damp = early.map((h) => h.humidity).filter((p) => p != null);
      const clear = sky.length ? sky.reduce((s, c) => s + c, 0) / sky.length <= 0.40 : true;
      const calm = wind.length ? Math.max(...wind) <= 11 : true;
      const moist = damp.length ? Math.max(...damp) >= 0.7 : true;
      frostLikely = clear && calm && moist;
    }
  }

  // Aurora: the same dusk(sunset+30)→dawn(next sunrise−30) window lib/aurora.ts uses; CAMERA+ and
  // under 85% cloud (Tonight.kt's gating).
  let aurora = null;
  if (bands.length > 0 && isFinite(lat) && isFinite(lon)) {
    const sunset = fc.daily[0].sunset;
    const nextDay = (fc.daily || []).find((d) => d.date === addDay(today, 1));
    if (sunset && nextDay?.sunrise) {
      const duskWall = shiftWall(sunset, 30);
      const dawnWall = shiftWall(nextDay.sunrise, -30);
      const dusk = wallToEpochCompact(duskWall, zone);
      const dawn = wallToEpochCompact(dawnWall, zone);
      if (dawn > nowMs) {
        let peak = null;
        let peakAt = null;
        for (const b of bands) {
          // aurora.ts bandEpoch: tags carry UTC ("…T21:00Z"); bare ones read as UTC, never browser-local.
          let tag = (b.timeTag || "").trim().replace(" ", "T");
          if (!/Z|[+-]\d{2}:?\d{2}$/.test(tag)) tag = tag.slice(0, 16) + ":00Z";
          const t = Date.parse(tag);
          if (!isFinite(t)) continue;
          if (t < dawn && t + 3 * 3_600_000 > Math.max(dusk, nowMs) && (peak == null || b.kp > peak)) {
            peak = b.kp;
            peakAt = Math.max(t, Math.max(dusk, nowMs));
          }
        }
        const view = peak == null ? "NONE" : auroraView(peak, magLat(lat, lon));
        if (view !== "NONE") {
          const dark = hours.filter((h) => h.start >= duskWall.slice(0, 16) && h.start < dawnWall.slice(0, 16));
          const clouds = dark.map((h) => h.skyCover).filter((c) => c != null);
          const cloudPercent = clouds.length ? Math.round((clouds.reduce((s, c) => s + c, 0) / clouds.length) * 100) : 0;
          if (cloudPercent < 85) aurora = { peakAtMs: peakAt, view };
        }
      }
    }
  }

  return { storm, frostLowC: (frostLikely || low <= -2.0) ? low : null, pipeLevel, blackIce, aurora };
}

/** tonightStorm from tonight.ts — verbatim algorithm (wet regroup, thresholds, titleFor). */
function tonightStorm(hours, zone, nowMs) {
  const future = hours
    .map((h) => Object.assign({}, h, { ms: wallToEpochCompact(h.start, zone) }))
    .filter((h) => h.ms + 3_600_000 > nowMs)
    .sort((a, b) => a.ms - b.ms);
  if (future.length === 0) return null;
  const wet = (h) => (h.precipMm ?? 0) > 0.05 || (h.snowCm ?? 0) * 10 > 0.5 || (h.iceMm ?? 0) > 0.05;
  let i = 0;
  while (i < future.length) {
    if (!wet(future[i])) { i++; continue; }
    let last = i;
    for (let j = i + 1; j < future.length && (future[j].ms - future[last].ms) / 3_600_000 <= 6; j++) {
      if (wet(future[j])) last = j;
    }
    const event = future.slice(i, last + 1);
    const snow = event.reduce((s, h) => s + (h.snowCm ?? 0) * 10, 0);
    const ice = event.reduce((s, h) => s + (h.iceMm ?? 0), 0);
    const rain = event.filter((h) => (h.snowCm ?? 0) < 0.05 && (h.iceMm ?? 0) < 0.05)
      .reduce((s, h) => s + (h.precipMm ?? 0), 0);
    if (snow >= 50 || ice >= 2.5 || rain >= 25) {
      const mix = (ice >= 2.5 && snow < 50) || (snow > 0 && (rain >= 5 || ice > 0));
      const kind = mix ? "MIX" : snow >= 25 ? "SNOW" : "RAIN";
      const title =
        ice >= 6.35 ? "Ice storm"
          : kind === "MIX" ? "Winter storm"
            : kind === "SNOW" && snow >= 150 ? "Major snowstorm"
              : kind === "SNOW" ? "Snowstorm"
                : rain >= 50 ? "Heavy rain storm"
                  : "Soaking rain";
      return { title, startMs: event[0].ms };
    }
    i = last + 1;
  }
  return null;
}

/** aurora.ts dipole math (geomagneticLatitude / ovalEdge / view), compact. */
const magLat = (latitude, longitude) => {
  const rad = Math.PI / 180;
  const pole = 80.8 * rad;
  const dLon = (longitude - -72.8) * rad;
  return Math.asin(Math.sin(latitude * rad) * Math.sin(pole) + Math.cos(latitude * rad) * Math.cos(pole) * Math.cos(dLon)) / rad;
};
function auroraView(kp, mag) {
  const edge = 66.5 - 2.045 * kp;
  const lat = Math.abs(mag);
  if (lat >= edge) return "OVERHEAD";
  if (lat >= edge - 3) return "HORIZON";
  if (lat >= edge - 5) return "CAMERA";
  return "NONE";
}

/** Shift an ISO wall string ("2026-12-18T17:27") by minutes, keeping the wall format. */
function shiftWall(iso, minutes) {
  const [datePart, timePart] = iso.split("T");
  const base = Date.parse(`${datePart}T${(timePart ?? "00:00").slice(0, 5)}:00Z`) + minutes * 60_000;
  const d = new Date(base);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** tonightSentences + labels — the Tonight.kt templates, verbatim (test/tonight.test.mjs diffs them). */
const OUTAGE_LABELS = { LOW: "Low", ELEVATED: "Elevated", HIGH: "High", VERY_HIGH: "Very high" };
const VIEW_LABELS = { NONE: "Not visible", CAMERA: "Phone camera only", HORIZON: "Low on the northern horizon", OVERHEAD: "Possibly overhead" };

function tonightSentences(facts, us, hour) {
  const lines = [];
  if (facts.storm) lines.push(`${facts.storm.title} starts around ${hour(facts.storm.startMs)}.`);
  if (facts.frostLowC != null) lines.push(`Frost tonight, low ${temp(facts.frostLowC, us)}.`);
  if (facts.pipeLevel) lines.push(`Frozen pipe risk is ${OUTAGE_LABELS[facts.pipeLevel].toLowerCase()}: drip faucets and open sink cabinets.`);
  if (facts.blackIce) lines.push(`Black ice ${facts.blackIce} by morning.`);
  if (facts.aurora) lines.push(`Northern lights possible${facts.aurora.peakAtMs != null ? ` around ${hour(facts.aurora.peakAtMs)}` : ""} (${VIEW_LABELS[facts.aurora.view].toLowerCase()}).`);
  return lines;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/**
 * The item's deep link when it names a place; otherwise the watched place the page stored
 * (the server's queue may send a bare "/"), so compose() still knows where to look.
 */
function deepLinkFor(url, place) {
  const link = url || "/today";
  const params = new URL(link, self.location.origin).searchParams;
  if (params.get("lat") != null && params.get("lon") != null) return link;
  if (!place || typeof place.lat !== "number" || typeof place.lon !== "number") return link;
  const name = place.name ? `&name=${encodeURIComponent(place.name)}` : "";
  return `/today?lat=${place.lat.toFixed(4)}&lon=${place.lon.toFixed(4)}${name}`;
}

const temp = (c, us) => (c == null ? null : `${Math.round(us ? c * 1.8 + 32 : c)}°`);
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
