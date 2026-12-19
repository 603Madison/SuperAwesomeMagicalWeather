import { useId, type JSX } from "react";
import type { IconSpec } from "../lib/types";

// Colors straight from the mobile app's ui/.../WeatherIcon.kt; the drawing is the same set of
// primitives in a 100×100 viewBox, so every fraction below matches the Compose code one-to-one
// (w*0.5 → 50).
const SUN = "#FFC83D";
const SUN_HOT = "#FF9F1C";
const MOON = "#E8ECF5";
const DROP = "#4A9BEF";
const FLAKE = "#BFE0FF";
const BOLT = "#FFB020";
const MIST = "#AAB6C6";
const HURRICANE_EYE = "#E53935";
const DUST = "#C9A66B";

/** NwsIcons.conditionForCode, as drawing keys. */
const CODE_KEYS: Record<string, string> = {
  skc: "clear", few: "mostly_clear", sct: "partly", bkn: "mostly_cloudy", ovc: "overcast",
  wind_skc: "windy", wind_few: "windy", wind_sct: "windy", wind_bkn: "windy", wind_ovc: "windy",
  wind_s: "windy", wind_m: "windy", wind_l: "windy",
  snow: "snow", rain_snow: "rain_snow", rain_sleet: "sleet", snow_sleet: "sleet", sleet: "sleet",
  fzra: "freezing_rain", rain_fzra: "freezing_rain", snow_fzra: "freezing_rain",
  rain: "rain", rain_showers: "showers", rain_showers_hi: "showers",
  tsra: "thunderstorm", tsra_sct: "thunderstorm", tsra_hi: "thunderstorm",
  tornado: "tornado", hurricane: "hurricane", tropical_storm: "tropical_storm",
  dust: "dust", smoke: "smoke", haze: "haze", hot: "hot", cold: "cold", blizzard: "blizzard", fog: "fog",
};

/** WeatherCondition.rank: two codes for one period, the more significant one drives the glyph. */
const RANK: Record<string, number> = {
  clear: 0, mostly_clear: 1, partly: 2, mostly_cloudy: 3, overcast: 4,
  windy: 5, hot: 5, cold: 5, haze: 6, smoke: 7, dust: 7, fog: 8, drizzle: 9, showers: 10,
  rain: 11, snow: 12, rain_snow: 13, sleet: 14, freezing_rain: 15, blizzard: 16, thunderstorm: 16,
  tropical_storm: 18, hurricane: 19, tornado: 20,
};

const SKY_KEYS = new Set(["clear", "mostly_clear", "partly", "mostly_cloudy", "overcast"]);
// Cloud-shaped precipitation glyphs; a sky code alongside them peeks out from behind (the blend).
const CLOUD_PRECIP = new Set(["drizzle", "showers", "rain", "snow", "rain_snow", "sleet", "freezing_rain"]);

export interface WeatherIconProps {
  /** The structured icon from the contract: day/night plus one or two NWS codes. */
  condition: IconSpec | null | undefined;
  size?: number;
  /** Picks cloud tones for colored/dark backgrounds, like `onDark` in Compose. */
  onDark?: boolean;
  /** Human-readable condition for screen readers (defaults to "weather icon"). */
  label?: string;
  className?: string;
}

export function WeatherIcon({ condition, size = 40, onDark = false, label, className }: WeatherIconProps) {
  const id = useId();
  const cloudLight = onDark ? "#F4F7FB" : "#C9D3E1";
  const cloudDark = onDark ? "#C3CCD8" : "#8E9BAF";
  const isDay = condition?.isDay ?? true;
  const keys = (condition?.codes ?? []).map((c) => CODE_KEYS[c.code]).filter(Boolean);
  const primary = keys.length ? keys.reduce((a, b) => ((RANK[b] ?? -1) > (RANK[a] ?? -1) ? b : a)) : "unknown";
  // NWS pairs a precip code with a sky code ("sct,30/rain,60"); draw their union: sun/moon
  // peeking behind the rain cloud, exactly what the showers branch does on mobile.
  const peek = CLOUD_PRECIP.has(primary) && keys.some((k) => SKY_KEYS.has(k)) && primary !== "showers";

  const celestial = (cx: number, cy: number, r: number) =>
    isDay ? sun(cx, cy, r, SUN) : moon(cx, cy, r);

  function sun(cx: number, cy: number, r: number, color: string) {
    const rays = [];
    for (let i = 0; i < 8; i++) {
      const a = ((i * 45) * Math.PI) / 180;
      rays.push(
        <line key={i} x1={cx + Math.cos(a) * r * 1.35} y1={cy + Math.sin(a) * r * 1.35}
          x2={cx + Math.cos(a) * r * 1.7} y2={cy + Math.sin(a) * r * 1.7}
          stroke={color} strokeWidth={r * 0.2} strokeLinecap="round" />,
      );
    }
    return <g key={`sun${cx},${cy}`}>{rays}<circle cx={cx} cy={cy} r={r} fill={color} /></g>;
  }

  // Crescent by path difference (disc minus bite), as a mask.
  function moon(cx: number, cy: number, r: number) {
    const maskId = `moon-${id}`;
    return (
      <g key={`moon${cx},${cy}`}>
        <mask id={maskId}>
          <rect x={0} y={0} width={100} height={100} fill="black" />
          <circle cx={cx} cy={cy} r={r} fill="white" />
          <circle cx={cx + r * 0.55} cy={cy - r * 0.35} r={r * 0.9} fill="black" />
        </mask>
        <rect x={0} y={0} width={100} height={100} fill={MOON} mask={`url(#${maskId})`} />
      </g>
    );
  }

  /** Cloud fitted to bounds, like WeatherIcon.kt cloud(): rounded base plus three lobes. */
  function cloud(x0: number, y0: number, x1: number, y1: number, fill: string, key?: string) {
    const w = x1 - x0;
    const h = y1 - y0;
    const fx = (f: number) => x0 + w * f;
    const fy = (f: number) => y0 + h * f;
    return (
      <g key={key ?? `cloud${x0},${y0}`}>
        <rect x={fx(0.06)} y={fy(0.52)} width={w * 0.88} height={h * 0.46} rx={h * 0.23} fill={fill} />
        <circle cx={fx(0.3)} cy={fy(0.6)} r={w * 0.2} fill={fill} />
        <circle cx={fx(0.54)} cy={fy(0.48)} r={w * 0.26} fill={fill} />
        <circle cx={fx(0.76)} cy={fy(0.66)} r={w * 0.17} fill={fill} />
      </g>
    );
  }

  const drop = (x: number, y: number, length = 14, key?: string) => (
    <line key={key ?? `drop${x},${y}`} x1={x} y1={y} x2={x - 5} y2={y + length} stroke={DROP} strokeWidth={5.5} strokeLinecap="round" />
  );

  function rainCloud(fill: string, drops: number, short = false, celestialBehind = false) {
    const parts = [];
    if (celestialBehind) parts.push(celestial(32, 26, 16));
    parts.push(cloud(6, 6, 94, 62, fill, "rc"));
    const length = short ? 8 : 15;
    for (let i = 0; i < drops; i++) {
      const x = 28 + i * (46 / Math.max(drops - 1, 1));
      const y = 70 + (i % 2 === 1 ? 6 : 0);
      parts.push(drop(x, y, length, `rd${i}`));
    }
    return <g key="raincloud">{parts}</g>;
  }

  function snowCloud(fill: string, flakes: number, celestialBehind = false) {
    const parts = [];
    if (celestialBehind) parts.push(celestial(32, 26, 16));
    parts.push(cloud(6, 6, 94, 62, fill, "sc"));
    for (let i = 0; i < flakes; i++) {
      parts.push(flake(28 + i * 22, 76 + (i % 2 === 1 ? 8 : 0), 8, 3.5, `sf${i}`));
    }
    return <g key="snowcloud">{parts}</g>;
  }

  /** Three crossing lines, 90° apart, like flake() in Compose. */
  function flake(cx: number, cy: number, r: number, sw: number, key?: string) {
    const arms = [];
    for (let i = 0; i < 3; i++) {
      const a = ((90 + i * 60) * Math.PI) / 180;
      const dx = Math.cos(a) * r;
      const dy = Math.sin(a) * r;
      arms.push(<line key={i} x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} stroke={FLAKE} strokeWidth={sw} strokeLinecap="round" />);
    }
    return <g key={key ?? `flake${cx},${cy}`}>{arms}</g>;
  }

  const mistLines = (color: string, rows: number[]) => (
    <g key="mist">
      {rows.map((row, i) => {
        const inset = i % 2 === 0 ? 12 : 20;
        return <line key={i} x1={inset} y1={row} x2={100 - inset} y2={row} stroke={color} strokeWidth={7} strokeLinecap="round" />;
      })}
    </g>
  );

  /** Streamlines with a curl at the end: rows of line + 270° arc, as windLines() draws them. */
  function windLines(color: string, top = 20, scale = 1) {
    const rows: [number, number][] = [[25, 62], [50, 82], [75, 50]];
    return (
      <g key="wind">
        {rows.map(([y, length], i) => {
          const yy = top + (y - 20) * scale + (scale < 1 ? 55 : 0);
          const xEnd = 10 + length * 0.75;
          const r = 8 * Math.max(scale, 0.6);
          return (
            <g key={i}>
              <line x1={10} y1={yy} x2={xEnd} y2={yy} stroke={color} strokeWidth={6.5} strokeLinecap="round" />
              <path d={`M ${xEnd} ${yy} A ${r} ${r} 0 1 0 ${xEnd - r} ${yy - r}`} fill="none" stroke={color} strokeWidth={6.5} strokeLinecap="round" />
            </g>
          );
        })}
      </g>
    );
  }

  /** Two opposed spiral arcs around an eye, the hurricane/tropical-storm glyph. */
  function cyclone(light: string, dark: string, eye: string) {
    const arc = (start: number, sweep: number, color: string, key: string) => {
      const rad = (a: number) => (a * Math.PI) / 180;
      const x1 = 50 + 35 * Math.cos(rad(start));
      const y1 = 50 + 35 * Math.sin(rad(start));
      const x2 = 50 + 35 * Math.cos(rad(start + sweep));
      const y2 = 50 + 35 * Math.sin(rad(start + sweep));
      return <path key={key} d={`M ${x1} ${y1} A 35 35 0 ${sweep > 180 ? 1 : 0} 1 ${x2} ${y2}`} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" />;
    };
    return (
      <g key="cyclone">
        {arc(200, 220, dark, "a1")}
        {arc(20, 220, light, "a2")}
        <circle cx={50} cy={50} r={9} fill={eye} />
      </g>
    );
  }

  function draw(): JSX.Element[] {
    switch (primary) {
      case "hot":
        return [sun(50, 50, 26, SUN_HOT)];
      case "cold":
        return [flake(50, 50, 30, 6)];
      case "mostly_clear":
        return [celestial(42, 42, 22), cloud(42, 52, 98, 88, cloudLight)];
      case "partly":
        return [celestial(38, 36, 20), cloud(18, 38, 96, 88, cloudLight)];
      case "mostly_cloudy":
        return [celestial(30, 30, 16), cloud(6, 26, 98, 88, cloudLight)];
      case "overcast":
        return [cloud(30, 12, 98, 60, cloudDark), cloud(2, 34, 86, 88, cloudLight)];
      case "fog":
        return [cloud(12, 8, 88, 52, cloudLight), mistLines(MIST, [60, 74, 88])];
      case "haze":
      case "smoke":
      case "dust":
        return [celestial(50, 34, 18), mistLines(primary === "dust" ? DUST : MIST, [60, 74, 88])];
      case "windy":
        return [windLines(cloudLight)];
      case "drizzle":
        return [rainCloud(cloudLight, 2, true, peek)];
      case "showers":
        return [rainCloud(cloudLight, 3)];
      case "rain":
        return [rainCloud(cloudLight, 3, false, peek)];
      case "snow":
        return [snowCloud(cloudLight, 3, peek)];
      case "blizzard":
        return [snowCloud(cloudDark, 3), windLines(MIST, 0, 0.45)];
      case "rain_snow":
      case "sleet":
      case "freezing_rain": {
        const parts = [
          ...(peek ? [celestial(32, 26, 16)] : []),
          cloud(6, 6, 94, 60, cloudLight, "mixcloud"),
          drop(30, 72, 14),
          flake(52, 80, 8, 3.5),
        ];
        parts.push(
          primary === "freezing_rain"
            ? <circle key="ice" cx={74} cy={74} r={4.5} fill={FLAKE} />
            : drop(74, 72, 14),
        );
        return parts;
      }
      case "thunderstorm":
        return [
          ...(peek ? [celestial(32, 26, 16)] : []),
          cloud(6, 4, 94, 58, cloudDark, "tscloud"),
          <path key="bolt" d="M55 42 L38 70 L50 70 L42 96 L66 62 L53 62 L62 42 Z" fill={BOLT} />,
          drop(24, 72, 14),
          drop(78, 72, 14),
        ];
      case "tornado": {
        const widths = [80, 64, 50, 36, 24];
        return [
          <g key="funnel">
            {widths.map((fraction, i) => {
              const y = 20 + i * 15;
              const shift = 4 * i;
              return <line key={i} x1={50 - fraction / 2 + shift} y1={y} x2={50 + fraction / 2 + shift} y2={y} stroke={cloudLight} strokeWidth={8} strokeLinecap="round" />;
            })}
          </g>,
        ];
      }
      case "hurricane":
        return [cyclone(cloudLight, cloudDark, HURRICANE_EYE)];
      case "tropical_storm":
        return [cyclone(cloudLight, cloudDark, BOLT)];
      default:
        // CLEAR and UNKNOWN: just the sun or moon, centered.
        return [celestial(50, 50, 24)];
    }
  }

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label={label ?? "weather icon"}
      className={className}
      style={{ flexShrink: 0 }}
    >
      {draw()}
    </svg>
  );
}
