// Web Push wiring per docs/server-api.md ("Notifications — the one stored exception").
// The server keeps the subscription; the browser keeps its read token.
//
// SECURITY NOTE (the brief's): the push-read token is the ONLY secret this app stores client-
// side — the server hands it out once at subscribe time and nothing else identifies this
// browser. Treat it like a password: it lives in localStorage (same reach as any session
// secret), it is never logged, and unsubscribing deletes it locally before touching the server.

import type { Place } from "./state";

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
  return location.protocol === "https:" || local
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
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.pushManager.getSubscription().then((s) => s?.unsubscribe());
  } catch {
    // Local state is already gone; that's the part the user can verify.
  }
  if (record) void apiPost("/api/notify/unsubscribe", { endpoint: record.endpoint }).catch(() => null);
}

/**
 * Settings › Test notification. Mobile has a real test-notification path (it walks the same
 * channel as a live alert); the web test stays LOCAL (registration.showNotification) so it
 * doesn't inject a fake event into the server queue — it proves permission, the worker and the
 * system banner, which is what people are actually checking.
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
