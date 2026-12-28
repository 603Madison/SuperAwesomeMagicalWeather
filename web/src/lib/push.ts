// Web Push wiring per docs/server-api.md ("Notifications — the one stored exception").
// The server keeps the subscription; the browser keeps its read token.
//
// SECURITY NOTE (the brief's): the push-read token is the ONLY secret this app stores client-
// side — the server hands it out once at subscribe time and nothing else identifies this
// browser. Treat it like a password: it lives in localStorage for the page and in IndexedDB for
// the push worker (workers have no localStorage — lib/workerstore.ts), it is never logged, and
// unsubscribing deletes both copies before touching the server.

import { useSettings, type Place } from "./state";
import { WORKER_KEYS, workerDelete, workerGet, workerPut, type WorkerPlace } from "./workerstore";

export interface NotifyPrefs {
  warning: boolean;
  watch: boolean;
  advisory: boolean;
  statement: boolean;
  rainSoon: boolean;
  tonight: boolean;
}

/** The contract's /api/notify/subscribe example defaults: warnings and watches on, the rest off. */
export const DEFAULT_PREFS: NotifyPrefs = {
  warning: true, watch: true, advisory: false, statement: false, rainSoon: true, tonight: false,
};

const TOKEN_KEY = "samw-web.push.token";
const SUB_KEY = "samw-web.push.sub"; // { endpoint, nickname } — which place this browser watches
const PREFS_KEY = "samw-web.push.prefs"; // Record<nickname, NotifyPrefs>

interface SubRecord { endpoint: string; nickname: string }

/** The one-subscription-per-browser model the brief sets: enabling a second place moves it. */
/**
 * Write what the worker reads at poke time: the token, the unit choice and the watched place.
 * Called after subscribe/sync and on every page load while subscribed (main.tsx), which also
 * carries tokens saved by older versions (localStorage only) over to the worker.
 */
export async function syncWorkerStore(place?: Pick<Place, "lat" | "lon" | "nickname"> | null): Promise<void> {
  let token: string | null = null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
  } catch {
    // storage off: nothing to hand over
  }
  if (!token) return;
  await workerPut(WORKER_KEYS.token, token);
  await workerPut(WORKER_KEYS.units, useSettings.getState().units);
  if (place) {
    await workerPut(WORKER_KEYS.place, { lat: place.lat, lon: place.lon, name: place.nickname } satisfies WorkerPlace);
  }
}

/** Settings › Units changed: the worker's next notification should speak the new units. */
export async function syncWorkerUnits(units: "us" | "metric"): Promise<void> {
  if (currentSubscription()) await workerPut(WORKER_KEYS.units, units);
}

export function currentSubscription(): SubRecord | null {
  try {
    const raw = localStorage.getItem(SUB_KEY);
    return raw ? (JSON.parse(raw) as SubRecord) : null;
  } catch {
    return null;
  }
}

export function getPrefs(nickname: string): NotifyPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, Partial<NotifyPrefs>>) : {};
    return { ...DEFAULT_PREFS, ...(map[nickname] ?? {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(nickname: string, prefs: NotifyPrefs): void {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, NotifyPrefs>) : {};
    map[nickname] = prefs;
    localStorage.setItem(PREFS_KEY, JSON.stringify(map));
  } catch {
    // Private mode with storage off: the flow below already fails honestly.
  }
}

/**
 * Push needs a service worker over HTTPS (or localhost — a browser rule, not ours), plus the
 * Notification + PushManager APIs. False means Settings shows the plain explanation, no buttons.
 */
export function pushSupported(): boolean {
  if (typeof window === "undefined") return false;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  return (location.protocol === "https:" || local)
    && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function permissionState(): NotificationPermission | "unsupported" {
  if (!pushSupported()) return "unsupported";
  return Notification.permission;
}

/** Register /sw.js (served from web/public → site root). Idempotent; null when unsupported. */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js");
  } catch {
    return null; // blocked (incognito, CSP, offline) — Settings degrades to the explanation
  }
}

/** base64url → Uint8Array (the VAPID public key wire format). */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const b64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function apiPost(path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
}

export interface SubscribeResult { ok: boolean; error?: string }

/**
 * The full enable flow: permission (the browser's ask) → service worker → PushManager
 * subscription with the server's VAPID key → POST /api/notify/subscribe → store the token.
 * Subscribing a second place re-POSTs the same endpoint (server upserts), and the record's
 * nickname moves along — that is the documented one-subscription model.
 */
export async function subscribePlace(place: Place, prefs: NotifyPrefs): Promise<SubscribeResult> {
  if (!pushSupported()) return { ok: false, error: "This browser needs HTTPS (or localhost) and service workers for notifications." };
  if (Notification.permission === "denied") return { ok: false, error: "Notifications are blocked in the browser settings for this site." };
  try {
    const registration = await registerServiceWorker();
    if (!registration) return { ok: false, error: "Couldn't start the background notification worker." };
    if (Notification.permission !== "granted") {
      const asked = await Notification.requestPermission();
      if (asked !== "granted") return { ok: false, error: asked === "denied" ? "Permission was declined." : "No answer to the permission prompt." };
    }
    const vapid = await fetch("/api/notify/vapid", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!vapid?.publicKey) return { ok: false, error: "The server has no push key (it generates one on first start — retry soon)." };
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
    });
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return { ok: false, error: "The browser returned an incomplete subscription." };
    const res = await apiPost("/api/notify/subscribe", {
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      name: place.nickname,
      place: { lat: place.lat, lon: place.lon, name: place.nickname },
      prefs,
    });
    if (!res.ok && res.status !== 201) return { ok: false, error: `The server refused the subscription (${res.status}).` };
    const data = await res.json().catch(() => null);
    if (data?.token) localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(SUB_KEY, JSON.stringify({ endpoint: json.endpoint, nickname: place.nickname } satisfies SubRecord));
    savePrefs(place.nickname, prefs);
    await syncWorkerStore(place);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Notification setup failed." };
  }
}

/**
 * Re-POST the subscription after preference changes (the server upserts by endpoint and hands
 * the token back). Same place only; a nickname switch goes through subscribePlace instead.
 */
export async function syncPrefs(place: Place, prefs: NotifyPrefs): Promise<void> {
  savePrefs(place.nickname, prefs);
  const record = currentSubscription();
  if (!record || record.nickname !== place.nickname) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    const json = subscription.toJSON();
    const res = await apiPost("/api/notify/subscribe", {
      endpoint: json.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      name: place.nickname,
      place: { lat: place.lat, lon: place.lon, name: place.nickname },
      prefs,
    });
    const data = await res.json().catch(() => null);
    if (data?.token) localStorage.setItem(TOKEN_KEY, data.token);
    await syncWorkerStore(place);
  } catch {
    // The prefs stay saved locally; the next enable (or a re-subscribe) syncs them again.
  }
}

/**
 * Disable. DELETE the local secrets FIRST (token + record + the browser's push subscription),
 * then tell the server — a server that never hears back has nothing to read, and the push 404/410
 * path prunes it on the next send (docs). Never block the UI on the server leg.
 */
export async function unsubscribe(): Promise<void> {
  const record = currentSubscription();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(SUB_KEY);
  await workerDelete(WORKER_KEYS.token);
  await workerDelete(WORKER_KEYS.place);
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.pushManager.getSubscription().then((s) => s?.unsubscribe());
  } catch {
    // Local state is already gone; that's the part the user can verify.
  }
  if (record) void apiPost("/api/notify/unsubscribe", { endpoint: record.endpoint }).catch(() => null);
}

/** What Settings › Test notification did, for the line under the button. */
export type TestResult =
  | { mode: "server" } // queued by the server; arrives through the real push → worker path
  | { mode: "local" } // the server has no test endpoint: drawn locally instead
  | { mode: "error"; message: string };

/**
 * Settings › Test notification, through the REAL path when the server offers it: POST
 * /api/notify/test with this browser's read token asks the server to queue a test item for this
 * subscription and poke it, so the worker must read its token from IndexedDB, fetch
 * /api/notify/pending and show the item — exactly what a live warning does. Servers without
 * the endpoint (404/405) fall back to a locally drawn banner, which proves only the permission.
 */
export async function sendTestNotification(place: Place): Promise<TestResult> {
  let token: string | null = null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
  } catch {
    // fall through to the worker's copy
  }
  token ??= await workerGet<string>(WORKER_KEYS.token);
  if (!token) return { mode: "error", message: "This browser has no push token — turn notifications off and on again." };
  await syncWorkerStore(place); // make sure the worker can read what the server will poke it for
  let res: Response;
  try {
    res = await fetch("/api/notify/test", {
      method: "POST",
      headers: { "X-SAMW-Push-Token": token },
      credentials: "same-origin",
    });
  } catch {
    return { mode: "error", message: "Couldn't reach the server to send the test." };
  }
  if (res.ok) return { mode: "server" };
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return (await showLocalTest(place)) ? { mode: "local" } : { mode: "error", message: "The browser wouldn't show a notification." };
  }
  if (res.status === 401) return { mode: "error", message: "The server doesn't know this browser's subscription — turn notifications off and on again." };
  if (res.status === 429) return { mode: "error", message: "A test was just sent — give it a minute." };
  return { mode: "error", message: `The server couldn't send the test (${res.status}).` };
}

/**
 * The local fallback: registration.showNotification proves permission, the worker registration
 * and the system banner, but not the server → push → worker leg (see sendTestNotification).
 */
export async function showLocalTest(place: Place): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker.getRegistration() ?? await registerServiceWorker();
    if (!registration) return false;
    await registration.showNotification(`SuperAwesomeMagicalWeather: it works${place.nickname ? ` — ${place.nickname}` : ""}`, {
      body: "If you can see this, warnings and rain alerts will reach you here, even with the tab closed.",
      icon: "/icon.png",
      tag: "samw-test",
      data: { url: `/today?lat=${place.lat.toFixed(4)}&lon=${place.lon.toFixed(4)}&name=${encodeURIComponent(place.nickname)}` },
    });
    return true;
  } catch {
    return false;
  }
}
