// Canvas painters for the Radar page's windy-style layers. Everything is pure drawing: feed it a
// FieldResponse (docs /api/field — nx×ny values, row-major from the NORTH edge, cell-CENTRED
// sample points, nulls possible) and it hands back a canvas to wrap in an L.imageOverlay.
//
// Why cell centres matter: the server samples at (col+0.5)/nx, row-from-north (col+0.5)/ny — so
// the interpolation nodes are one half-cell inside the bbox. Sampling bilinearly over those
// nodes and clamping the half-cell border to the edge value paints the FULL bbox with no seam.

import type L from "leaflet";
import type { FieldResponse } from "./types";
import { colorFor } from "./layerColors";

/**
 * Canvas pixels per source cell in the field overlay. The task asks for ~2× the pixel-per-cell
 * that reaches the screen for smoothness; at the radar's zooms a cell is ~30–70 CSS px, and
 * every imageOverlay is stretched by Leaflet to the geographic bounds anyway, so the canvas
 * resolution only decides how finely the BILINEAR value gradients get baked in. 16 px/cell
 * (≤384×384 for the contract's 24×24 cap) bakes each cell-to-cell gradient on ~16 samples —
 * far past the ~2× floor — while staying cheap enough to repaint on every pan.
 */
const CELL_PX = 16;

const newCanvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas context unavailable");
  return [canvas, ctx];
};

/**
 * Bilinear read of a node grid at fractional node coordinates (node j sits at index j).
 * Null-safe: corners the model lacks drop out and the remaining weights renormalize, so holes
 * fade smoothly into the valid neighbourhood instead of punching transparent gaps mid-field.
 * Only fully null 2×2 blocks return null (→ transparent pixels).
 */
export function sampleGrid(grid: (number | null)[], nx: number, ny: number, fx: number, fy: number): number | null {
  const j0 = Math.min(Math.max(Math.floor(fx), 0), nx - 1);
  const i0 = Math.min(Math.max(Math.floor(fy), 0), ny - 1);
  const j1 = Math.min(j0 + 1, nx - 1);
  const i1 = Math.min(i0 + 1, ny - 1);
  const tx = Math.min(Math.max(fx - j0, 0), 1);
  const ty = Math.min(Math.max(fy - i0, 0), 1);
  let sum = 0;
  let weight = 0;
  const at = (i: number, j: number) => grid[i * nx + j];
  const put = (v: number | null | undefined, w: number) => {
    if (v == null || w <= 0) return;
    sum += v * w;
    weight += w;
  };
  put(at(i0, j0), (1 - tx) * (1 - ty));
  put(at(i0, j1), tx * (1 - ty));
  put(at(i1, j0), (1 - tx) * ty);
  put(at(i1, j1), tx * ty);
  return weight > 0 ? sum / weight : null;
}

/**
 * The bilinear wind BLOW vector (unit-ish east/north) plus speed at fractional node coords.
 * Directions are interpolated as vectors, never as degrees: averaging 350° and 10° arithmetically
 * gives 180° — a lie — while averaging their blow vectors gives the due-north-ish truth.
 * (The contract's degrees are wind FROM, so blow = from + 180; sin/cos carry it directly.)
 */
export function sampleWind(
  field: FieldResponse,
  fx: number,
  fy: number,
): { speed: number; bx: number; by: number } | null {
  const dirs = field.directions;
  if (!dirs) return null;
  const { nx, ny } = field;
  const speed = sampleGrid(field.values, nx, ny, fx, fy);
  if (speed == null) return null;
  const j0 = Math.min(Math.max(Math.floor(fx), 0), nx - 1);
  const i0 = Math.min(Math.max(Math.floor(fy), 0), ny - 1);
  const j1 = Math.min(j0 + 1, nx - 1);
  const i1 = Math.min(i0 + 1, ny - 1);
  const tx = Math.min(Math.max(fx - j0, 0), 1);
  const ty = Math.min(Math.max(fy - i0, 0), 1);
  let ex = 0;
  let ny2 = 0;
  let weight = 0;
  const wts = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const cells = [i0 * nx + j0, i0 * nx + j1, i1 * nx + j0, i1 * nx + j1];
  for (let k = 0; k < 4; k++) {
    const d = dirs[cells[k]];
    const v = field.values[cells[k]];
    if (d == null || v == null || wts[k] <= 0) continue;
    const rad = ((d + 180) * Math.PI) / 180; // blow-toward bearing
    ex += Math.sin(rad) * v * wts[k]; // weight each unit vector by its speed
    ny2 += Math.cos(rad) * v * wts[k];
    weight += v * wts[k];
  }
  if (weight <= 0) return null;
  return { speed, bx: ex / weight, by: ny2 / weight };
}

/** The node fraction (0..1 across the bbox) of a canvas pixel — and back to node coordinates. */
const nodeCoord = (px: number, n: number) => ((px + 0.5) / (n * CELL_PX)) * n - 0.5;

/** The color field: every canvas pixel smoothly sampled from the grid, ramped, alpha-baked.
 *  After the per-pixel pass the bitmap is re-stroked through a canvas blur: bilinear interpolation
 *  is C0 only — its derivative jumps at every cell boundary — and at radar zooms a source cell
 *  spans ~60 screen px, so those creases read as faint faceting. A blur of ~CELL_PX/5 px (applied
 *  in canvas space, then stretched with the overlay) dissolves the creases while keeping the ramp
 *  bands where the DATA has bands, which is the "no blocky cells" bar. */
export function paintField(field: FieldResponse): HTMLCanvasElement {
  const { nx, ny } = field;
  const w = nx * CELL_PX;
  const h = ny * CELL_PX;
  const [src, sctx] = newCanvas(w, h);
  const img = sctx.createImageData(w, h);
  const data = img.data;
  for (let py = 0; py < h; py++) {
    const fy = nodeCoord(py, ny);
    for (let px = 0; px < w; px++) {
      const o = (py * w + px) * 4;
      const value = sampleGrid(field.values, nx, ny, nodeCoord(px, nx), fy);
      if (value == null) continue; // alpha 0 → transparent hole
      const [r, g, b, a] = colorFor(field.var, value);
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = Math.round(a * 255);
    }
  }
  sctx.putImageData(img, 0, 0);
  const [out, octx] = newCanvas(w, h);
  // ctx.filter is Chromium/FF/Safari ≥ 16.4-era; a missing filter just skips the smoothing.
  if ("filter" in octx) octx.filter = "blur(3px)";
  octx.drawImage(src, 0, 0);
  return out;
}

/** Screen CSS pixels one field cell occupies at the map's current zoom (Web Mercator math). */
export function screenPxPerCell(map: L.Map, field: FieldResponse): number {
  const zoomPx = 256 * Math.pow(2, map.getZoom());
  const [minLon, , maxLon] = field.bbox;
  return (zoomPx / 360) * ((maxLon - minLon) / field.nx);
}

/**
 * The wind quiver: one small chevron per grid node, pointing TO where the wind blows (the
 * contract's degrees are wind FROM, so draw at from+180). Canvas rather than per-node markers:
 * up to 576 nodes would otherwise be 576 DOM elements redone on every pan. Each arrow is
 * stroked twice — a dark halo then a bright core — so it stays legible over the light topo, the
 * dark inverted basemap, the field wash and radar cores alike.
 * `pxPerCell` sizes the canvas to roughly the on-screen cell size (clamped), keeping arrows
 * crisp without baking a 4K bitmap for a 12-column grid.
 */
export function paintQuiver(field: FieldResponse, pxPerCell: number): HTMLCanvasElement | null {
  const dirs = field.directions;
  if (!dirs) return null;
  const { nx, ny } = field;
  const px = Math.min(96, Math.max(26, Math.round(pxPerCell)));
  const w = nx * px;
  const h = ny * px;
  const [canvas, ctx] = newCanvas(w, h);
  const size = px * 0.26;
  const barb = size * 0.68;
  const halo = Math.max(1.5, px * 0.13);
  const core = Math.max(1, px * 0.075);
  const span = Math.max(1e-6, field.max - field.min);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < ny; i++) {
    for (let j = 0; j < nx; j++) {
      const idx = i * nx + j;
      const v = field.values[idx];
      const d = dirs[idx];
      if (v == null || d == null) continue;
      const cx = (j + 0.5) * px;
      const cy = (i + 0.5) * px;
      const bearing = (((d + 180) % 360) * Math.PI) / 180;
      const tipX = cx + Math.sin(bearing) * size;
      const tipY = cy - Math.cos(bearing) * size;
      const path = new Path2D();
      // tail → tip shaft, plus two barbs swept back from the tip (a fletched arrow reads at a
      // glance; a bare line does not).
      path.moveTo(cx - Math.sin(bearing) * size * 0.75, cy + Math.cos(bearing) * size * 0.75);
      path.lineTo(tipX, tipY);
      path.moveTo(tipX, tipY);
      path.lineTo(tipX + Math.sin(bearing + 2.62) * barb, tipY - Math.cos(bearing + 2.62) * barb);
      path.moveTo(tipX, tipY);
      path.lineTo(tipX + Math.sin(bearing - 2.62) * barb, tipY - Math.cos(bearing - 2.62) * barb);
      // Calm nodes recede a little; busy ones stay fully on.
      ctx.globalAlpha = 0.55 + 0.45 * Math.min(1, Math.max(0, (v - field.min) / span));
      ctx.strokeStyle = "rgba(9, 13, 22, 0.6)";
      ctx.lineWidth = halo;
      ctx.stroke(path);
      ctx.strokeStyle = "rgba(248, 250, 255, 0.95)";
      ctx.lineWidth = core;
      ctx.stroke(path);
    }
  }
  return canvas;
}

/** ~300 particles per the spec; enough for flow to read, few enough that a frame is trivial. */
const PARTICLES = 300;

/** Screen px a full-speed (60+ km/h) particle advances per 60 fps frame. A gentle 2.2 keeps the
 * flow legible without turning the map into weather-TV static next to the arrows and the radar. */
const PARTICLE_SPEED = 2.2;

/**
 * The STRETCH feature: animated wind streaks on a plain screen-space canvas above the map.
 * Particles live in lat/lon (so pans keep the flow glued to the geography) and are advected by
 * the BILINEAR field (sampleWind) — same math as the color layer, so arrows, colors and motion
 * can never disagree. Trails come from erasing a thin alpha slice each frame with
 * destination-out, the classic comet-tail trick.
 * The caller must NOT run this under prefers-reduced-motion; Radar.tsx checks that and this
 * engine also pauses while the tab is hidden. Returns the stop function.
 */
export function startWindParticles(map: L.Map, canvas: HTMLCanvasElement, field: FieldResponse, dark: boolean): () => void {
  if (!field.directions) return () => undefined;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => undefined;
  const [minLon, minLat, maxLon, maxLat] = field.bbox;
  const { nx, ny } = field;
  const lonSpan = Math.max(1e-9, maxLon - minLon);
  const latSpan = Math.max(1e-9, maxLat - minLat);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let cssW = 0;
  let cssH = 0;
  const resize = () => {
    const host = map.getContainer();
    cssW = host.clientWidth;
    cssH = host.clientHeight;
    // Both sizes, always: an un-styled canvas box follows its width/height ATTRIBUTES (intrinsic
    // size), so a dpr-scaled bitmap would otherwise spill dpr× past the map into the alerts panel.
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);
  map.on("resize", resize);

  interface Particle { lat: number; lon: number; prev: [number, number] | null; life: number }
  const respawn = (p: Particle) => {
    p.lon = minLon + Math.random() * lonSpan;
    p.lat = minLat + Math.random() * latSpan;
    p.prev = null;
    p.life = 1.5 + Math.random() * 4; // seconds, so density renews instead of draining
  };
  const particles: Particle[] = Array.from({ length: PARTICLES }, () => {
    const p: Particle = { lat: 0, lon: 0, prev: null, life: 0 };
    respawn(p);
    return p;
  });

  let raf = 0;
  let last = 0;
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (document.hidden) { last = now; return; }
    const dt = last === 0 ? 16.7 : Math.min(now - last, 66);
    last = now;
    const frames = dt / 16.7;
    // fade old trails (0.11/frame ≈ a 5–6 frame comet — short enough to never mask the radar)
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.4, 0.11 * frames).toFixed(3)})`;
    ctx.fillRect(0, 0, cssW, cssH);
    // draw new segments in one batched path
    ctx.globalCompositeOperation = "source-over";
    ctx.beginPath();
    const zoomPx = 256 * Math.pow(2, map.getZoom());
    const degLon = 360 / zoomPx;
    for (const p of particles) {
      p.life -= dt / 1000;
      const fx = ((p.lon - minLon) / lonSpan) * nx - 0.5;
      const fy = ((maxLat - p.lat) / latSpan) * ny - 0.5;
      const wind = p.life > 0 ? sampleWind(field, fx, fy) : null;
      if (!wind || wind.speed <= 0.1) { respawn(p); continue; }
      const norm = Math.hypot(wind.bx, wind.by) || 1;
      const step = Math.min(9, PARTICLE_SPEED * frames * Math.min(1.35, Math.max(0.15, wind.speed / 55)));
      const degLat = degLon * Math.cos((p.lat * Math.PI) / 180);
      p.lon += (wind.bx / norm) * step * degLon;
      p.lat += (wind.by / norm) * step * degLat;
      if (p.lon < minLon || p.lon > maxLon || p.lat < minLat || p.lat > maxLat) { respawn(p); continue; }
      const pt = map.latLngToContainerPoint([p.lat, p.lon]);
      if (p.prev) {
        const [x0, y0] = p.prev;
        // a jump (map pan / respawn edge) must not draw a line across the viewport — break the trail
        if (Math.hypot(pt.x - x0, pt.y - y0) < 120) {
          ctx.moveTo(x0, y0);
          ctx.lineTo(pt.x, pt.y);
        }
      }
      p.prev = [pt.x, pt.y];
    }
    // white on the dark scheme, slate ink on the light one — same "subtle" brief as the quiver
    ctx.strokeStyle = dark ? "rgba(233, 242, 255, 0.8)" : "rgba(23, 37, 60, 0.6)";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    ctx.stroke();
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    map.off("resize", resize);
    ctx.clearRect(0, 0, cssW, cssH);
  };
}
