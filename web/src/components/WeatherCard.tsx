import type { ReactNode } from "react";

/**
 * The app's card shell: rounded 20px corners on a surfaceContainer background with the
 * title inside the card, exactly like ui/components/WeatherCard.kt on mobile.
 */
export function WeatherCard({
  title, action, children, className = "", footer,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  return (
    <section className={`card ${className}`.trim()} aria-label={title}>
      {title && (
        <header className="card-head">
          <h2>{title}</h2>
          {action}
        </header>
      )}
      <div className="card-body">{children}</div>
      {footer && <div className="card-foot">{footer}</div>}
    </section>
  );
}
