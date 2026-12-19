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
          name: cleanCityName(info?.city) || "My location",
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

/**
 * NWS relativeLocation city is a legal description, not what a person calls home:
 * "Athens-Clarke County unified government (balance)" → "Athens". The platform Geocoder gives
 * the mobile app tidy names, so this is where the web earns the difference.
 */
export function cleanCityName(city: string | null | undefined): string {
  if (!city) return "";
  let name = city.replace(/\s*\((?:balance|part|balance part)\)/i, "").split(",")[0].trim();
  // "X unified government", "city of X", "town of X", county suffixes.
  name = name.replace(/\s+(unified government|metropolitan government|municipality)\s*$/i, "");
  name = name.replace(/^(?:city|town|village|county)\s+of\s+/i, "");
  name = name.replace(/\s+county(\s+(no\.?\s*\d+))?$/i, "");
  // "Athens-Clarke" is really just Athens to its residents: drop the hyphenated second half
  // only when it reads as a combined-city form (both parts capitalized, no spaces).
  const hy = name.match(/^([A-Z][a-z]+)-([A-Z][A-Z][a-z]+)/);
  if (hy) name = hy[1];
  return name.trim();
}
