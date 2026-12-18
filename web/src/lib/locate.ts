import { api } from "./api";
import type { GeoResult } from "./types";

/** Display nickname for a geocoder result, "City, ST" like SavedLocation.displayName on mobile. */
export function placeNickname(r: GeoResult): string {
  const region = r.admin1 ?? r.country ?? "";
  return region ? `${r.name}, ${region}` : r.name;
}

/**
 * Browser geolocation → a named result, like "use device location" on mobile: reverse through
 * /api/place for the city/state so the saved place gets a friendly nickname.
 */
export function locateBrowser(): Promise<GeoResult> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser can't share a location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const info = await api.place(lat, lon).catch(() => null);
        resolve({
          name: info?.city?.split(",")[0] || "My location",
          admin1: info?.state ?? null,
          country: null,
          countryCode: null,
          lat,
          lon,
        });
      },
      () => reject(new Error("The location request was declined or timed out.")),
      { timeout: 10_000 },
    );
  });
}
