import type { PollenDay, PollenResponse } from "../../lib/types";
import { weekday } from "../../lib/time";
import { pollenCategory, pollenColor } from "../../lib/theme";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

/**
 * Pollen from /api/pollen: today's tree/grass/weed index bars and the five-day strip — the
 * mobile ui/home/OutlookSections.kt PollenSection. The endpoint answers {available:false}
 * without a server key, in which case the card renders nothing (and the Today rail simply
 * has one fewer card), per the docs.
 */
export function PollenCard({ pollen }: { pollen: PollenResponse }) {
  if (!pollen.available || !pollen.days || pollen.days.length === 0) return null;
  const today = pollen.days[0];
  const bars = todayBars(today);
  if (bars.length === 0) return null;
  const worst = Math.max(...bars.map((b) => b.index ?? 0));
  const worstBar = bars.find((b) => (b.index ?? 0) === worst);
  return (
    <WeatherCard title="Pollen" id="glance-pollen" action={<StaleNote slice="pollen" />}>
      <p style={{ color: pollenColor(worst), fontWeight: 600 }}>
        {pollenCategory(worst)} · {worstBar?.name.toLowerCase()} pollen
      </p>
      {bars.map((b) => (
        <div key={b.name} className="pollen-row">
          <span className="pollen-name">{b.name}</span>
          <span className="aqi-track" aria-hidden="true">
            <i className="aqi-fill" style={{ width: `${Math.min(((b.index ?? 0) / 5) * 100, 100)}%`, backgroundColor: pollenColor(b.index) }} />
          </span>
          <span className="pollen-cat" style={{ color: pollenColor(b.index) }}>{pollenCategory(b.index)}</span>
        </div>
      ))}
      {pollen.days.length > 1 && (
        <div className="pollen-days">
          {pollen.days.map((d) => {
            const index = worstIndex(d);
            return (
              <div key={d.date} className="pollen-day">
                <span className="muted">{weekday(d.date)}</span>
                <span style={{ color: pollenColor(index) }}>{pollenCategory(index).replace("Very ", "V. ")}</span>
              </div>
            );
          })}
        </div>
      )}
      <p className="fineprint muted">Google Pollen API</p>
    </WeatherCard>
  );
}

/** The brief's three headline types: today's tree/grass/weed, falling back to the day's types. */
function todayBars(day: PollenDay): { name: string; index: number | null }[] {
  const wanted = ["TREE", "GRASS", "WEED"];
  const named = ["Tree", "Grass", "Weed"];
  const bars = wanted
    .map((code, i) => ({ code, name: named[i] }))
    .map(({ code, name }) => {
      const t = day.types.find((x) => x.code.toUpperCase() === code);
      return t ? { name, index: t.index ?? 0 } : null;
    })
    .filter((b): b is { name: string; index: number } => b != null);
  if (bars.length > 0) return bars;
  return day.types.map((t) => ({ name: t.displayName, index: t.index ?? 0 }));
}

/** PollenSection's `worst` per day: the highest indexed type. */
function worstIndex(day: PollenDay): number | null {
  const indexes = day.types.map((t) => t.index).filter((i): i is number => i != null);
  return indexes.length ? Math.max(...indexes) : null;
}
