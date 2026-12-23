import { useEffect, useRef, useState } from "react";
import { Layers } from "lucide-react";
import { useSettings, type LayerChoice } from "../lib/state";
import { FIELD_META, legendCss, swatchFor } from "../lib/layerColors";

/** The menu order the spec fixes: None first, then the /api/field variables in contract order. */
const CHOICES: { id: LayerChoice; label: string }[] = [
  { id: "none", label: "None" },
  { id: "wind", label: FIELD_META.wind.label },
  { id: "gusts", label: FIELD_META.gusts.label },
  { id: "temp", label: FIELD_META.temp.label },
  { id: "rh", label: FIELD_META.rh.label },
  { id: "pressure", label: FIELD_META.pressure.label },
  { id: "clouds", label: FIELD_META.clouds.label },
];

/**
 * The windy-style layer picker: a floating icon-button over the map (under the zoom control)
 * opening a small panel — one row per layer, each with a miniature of its own legend ramp, the
 * active one checked. The choice goes through the settings store, so it persists (samw- namespaced
 * localStorage) and survives reloads. While a layer is on, the button also wears a chip with the
 * layer's name, so the state reads without opening anything.
 */
export function LayerMenu() {
  const layer = useSettings((s) => s.layer);
  const setLayer = useSettings((s) => s.setLayer);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Windy's panels close on the next click anywhere else, and on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="layer-ctl" ref={rootRef}>
      <div className="layer-ctl-row">
        {layer !== "none" && (
          <button
            type="button"
            className="layer-chip"
            title={`${FIELD_META[layer].label} layer on — change it`}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="layer-chip-dot" style={{ background: swatchFor(layer) }} aria-hidden="true" />
            {FIELD_META[layer].label}
          </button>
        )}
        <button
          type="button"
          className={`icon-button layer-open ${layer !== "none" ? "on" : ""}`}
          aria-label="Weather layers"
          aria-expanded={open}
          title="Weather layers (wind, gusts, temperature…)"
          onClick={() => setOpen((v) => !v)}
        >
          <Layers size={18} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div className="layer-panel" role="menu" aria-label="Weather layers">
          <p className="layer-panel-title">Weather layers</p>
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={layer === c.id}
              className={`layer-opt ${layer === c.id ? "on" : ""}`}
              onClick={() => {
                setLayer(c.id);
                setOpen(false);
              }}
            >
              {c.id === "none" ? (
                <span className="layer-swatch none" aria-hidden="true" />
              ) : (
                <span className="layer-swatch" style={{ backgroundImage: legendCss(c.id, ...FIELD_META[c.id].domain) }} aria-hidden="true" />
              )}
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
