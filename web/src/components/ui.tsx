import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useAuxStale, type AuxSlice } from "../lib/state";

/**
 * The card header's "· old data" whisper: an auxiliary slice kept alive past an hour because its
 * endpoint stayed down. Renders nothing while fresh (the top-bar pill and "Updated …" carry it).
 */
export function StaleNote({ slice }: { slice: AuxSlice }) {
  const stale = useAuxStale(slice);
  if (!stale) return null;
  return <span className="stale-note" title="The service hasn't answered recently; these numbers may be behind.">· old data</span>;
}

/**
 * Inline notices — the desktop app never toasts over itself. Mirrors the mobile MessageCard
 * (stale/error banner atop the list) and HintText: quiet bordered blocks inside the grid.
 */
export function Notice({ tone, children, onRetry }: { tone: "info" | "warn" | "error"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <div className="notice-text">{children}</div>
      {onRetry && (
        <button type="button" className="text-button" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> Retry
        </button>
      )}
    </div>
  );
}

/** First-load shimmer; the mobile LoadingCard, stretched to the desktop grid. */
export function Skeleton({ className = "", height }: { className?: string; height?: number }) {
  return <div className={`skeleton ${className}`.trim()} style={height ? { minHeight: height } : undefined} aria-hidden="true" />;
}

/**
 * OutlookSections.kt ScoreRing: a track circle plus a colored arc for the score, number centered.
 * Used by the activities and laundry cards.
 */
export function ScoreRing({ score, color, size = 44 }: { score: number; color: string; size?: number }) {
  const stroke = size * 0.11;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  return (
    <span
      className="score-ring"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`score ${score} of 100`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-variant)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(circumference * Math.max(0, Math.min(100, score))) / 100} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <b style={{ color }} className="score-ring-num">{score}</b>
    </span>
  );
}
