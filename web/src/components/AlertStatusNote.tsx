import { smart } from "../lib/time";
import { ALERTS_FAILED_TEXT, ALERTS_IEM_NOTE, type AlertStatus } from "../lib/alertstatus";
import { Notice } from "./ui";

/** "Last checked Today 3:25 PM" for an epoch ms, in the place's zone; null when never. */
export function lastChecked(ms: number | null, timeZone: string | null): string | null {
  return ms != null ? `last checked ${smart(new Date(ms).toISOString(), timeZone)}` : null;
}

/**
 * The alert check's health, shared by the Alerts page and Today: a failed check says so (and,
 * when this place's previous alerts are still listed, when they were last confirmed); the IEM
 * backup feed gets its one-line explanation. A healthy NWS answer renders nothing.
 */
export function AlertStatusNote({ status, timeZone, onRetry }: { status: AlertStatus; timeZone: string | null; onRetry?: () => void }) {
  if (status.kind === "ok") {
    return status.source === "iem" ? <Notice tone="info">{ALERTS_IEM_NOTE}</Notice> : null;
  }
  const when = lastChecked(status.lastOkAt, timeZone);
  return (
    <Notice tone="warn" onRetry={onRetry}>
      {ALERTS_FAILED_TEXT}
      {status.kind === "stale" && (
        <> Showing the alerts from the last successful check{when ? ` (${when})` : ""}; they may have changed since.</>
      )}
      {status.kind === "stale" && status.source === "iem" && <> {ALERTS_IEM_NOTE}</>}
    </Notice>
  );
}
