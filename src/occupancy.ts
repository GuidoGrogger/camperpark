import type { BoxObstacle, Pose, SceneDef, SerializedGrid, VehicleProfile } from './types.ts';
import { footprintCorners } from './vehicle.ts';

// Hindernisse unterhalb dieser Höhe gelten als überfahrbar (Bordstein-Schwelle)
export const GROUND_CLEARANCE = 0.08;

/**
 * Baut das 2D-Belegungsraster mit Höheninformation aus einer Szene.
 * Eine Zelle blockiert die Karosserie, wenn ein Hindernis den Höhenbereich
 * [GROUND_CLEARANCE, Fahrzeughöhe] schneidet (Abschnitt 7.3/7.4 der Spec).
 */
export function buildGrid(
  scene: SceneDef,
  vehicleHeight: number,
  resolution = 0.075
): SerializedGrid {
  const pad = 2; // m Rand um die befahrbare Fläche
  const originX = -scene.groundW / 2 - pad;
  const originY = -scene.groundH / 2 - pad;
  const width = Math.ceil((scene.groundW + 2 * pad) / resolution);
  const height = Math.ceil((scene.groundH + 2 * pad) / resolution);
  const blocked = new Uint8Array(width * height);
  const heightMap = new Float32Array(width * height);

  for (const ob of scene.obstacles) {
    rasterizeBox(ob, blocked, heightMap, {
      resolution, width, height, originX, originY, vehicleHeight,
    });
  }

  // Rand der befahrbaren Fläche als Begrenzung markieren
  const bx0 = Math.floor((-scene.groundW / 2 - originX) / resolution);
  const by0 = Math.floor((-scene.groundH / 2 - originY) / resolution);
  const bx1 = Math.ceil((scene.groundW / 2 - originX) / resolution);
  const by1 = Math.ceil((scene.groundH / 2 - originY) / resolution);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < bx0 || x >= bx1 || y < by0 || y >= by1) {
        blocked[y * width + x] = 1;
        heightMap[y * width + x] = Math.max(heightMap[y * width + x], vehicleHeight);
      }
    }
  }

  const dist = distanceTransform(blocked, width, height, resolution);
  return { resolution, width, height, originX, originY, blocked, heightMap, dist };
}

function rasterizeBox(
  ob: BoxObstacle,
  blocked: Uint8Array,
  heightMap: Float32Array,
  g: { resolution: number; width: number; height: number; originX: number; originY: number; vehicleHeight: number }
): void {
  const relevant = ob.zBase < g.vehicleHeight && ob.zTop > GROUND_CLEARANCE;
  const c = Math.cos(ob.rot);
  const s = Math.sin(ob.rot);
  const hx = ob.sx / 2;
  const hy = ob.sy / 2;
  // Bounding Box in Weltkoordinaten
  const ex = Math.abs(hx * c) + Math.abs(hy * s);
  const ey = Math.abs(hx * s) + Math.abs(hy * c);
  const x0 = Math.max(0, Math.floor((ob.cx - ex - g.originX) / g.resolution));
  const x1 = Math.min(g.width - 1, Math.ceil((ob.cx + ex - g.originX) / g.resolution));
  const y0 = Math.max(0, Math.floor((ob.cy - ey - g.originY) / g.resolution));
  const y1 = Math.min(g.height - 1, Math.ceil((ob.cy + ey - g.originY) / g.resolution));
  for (let gy = y0; gy <= y1; gy++) {
    for (let gx = x0; gx <= x1; gx++) {
      const wx = g.originX + (gx + 0.5) * g.resolution - ob.cx;
      const wy = g.originY + (gy + 0.5) * g.resolution - ob.cy;
      // in lokale Box-Koordinaten drehen
      const lx = wx * c + wy * s;
      const ly = -wx * s + wy * c;
      if (Math.abs(lx) <= hx && Math.abs(ly) <= hy) {
        const i = gy * g.width + gx;
        heightMap[i] = Math.max(heightMap[i], ob.zTop);
        if (relevant) blocked[i] = 1;
      }
    }
  }
}

/** Chamfer-Distanztransformation (3-4-Maske), Ergebnis in Metern. */
export function distanceTransform(
  blocked: Uint8Array,
  width: number,
  height: number,
  resolution: number
): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(width * height);
  for (let i = 0; i < d.length; i++) d[i] = blocked[i] ? 0 : INF;
  const ORTH = 1;
  const DIAG = Math.SQRT2;
  // Vorwärts-Pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + ORTH);
      if (y > 0) {
        v = Math.min(v, d[i - width] + ORTH);
        if (x > 0) v = Math.min(v, d[i - width - 1] + DIAG);
        if (x < width - 1) v = Math.min(v, d[i - width + 1] + DIAG);
      }
      d[i] = v;
    }
  }
  // Rückwärts-Pass
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      let v = d[i];
      if (x < width - 1) v = Math.min(v, d[i + 1] + ORTH);
      if (y < height - 1) {
        v = Math.min(v, d[i + width] + ORTH);
        if (x < width - 1) v = Math.min(v, d[i + width + 1] + DIAG);
        if (x > 0) v = Math.min(v, d[i + width - 1] + DIAG);
      }
      d[i] = v;
    }
  }
  for (let i = 0; i < d.length; i++) d[i] *= resolution;
  return d;
}

/** Abstand (m) vom Punkt zur nächsten belegten Zelle, grob interpoliert. */
export function distAt(g: SerializedGrid, x: number, y: number): number {
  const gx = Math.floor((x - g.originX) / g.resolution);
  const gy = Math.floor((y - g.originY) / g.resolution);
  if (gx < 0 || gy < 0 || gx >= g.width || gy >= g.height) return 0;
  return g.dist[gy * g.width + gx];
}

function cellBlocked(g: SerializedGrid, gx: number, gy: number): boolean {
  if (gx < 0 || gy < 0 || gx >= g.width || gy >= g.height) return true;
  return g.blocked[gy * g.width + gx] === 1;
}

/**
 * Kollisionsprüfung der Fahrzeugkontur gegen das Raster.
 * Zweistufig: Schnelltest über Abstandsfeld (überdeckende Kreise entlang
 * der Längsachse), Feintest per Rechteck-Rasterisierung nur im Zweifel.
 */
export function poseCollides(
  g: SerializedGrid,
  p: VehicleProfile,
  pose: Pose,
  margin = 0
): boolean {
  const xMin = -p.rearOverhang;
  const xMax = p.wheelbase + p.frontOverhang;
  const half = p.width / 2 + margin;
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);

  // Schnelltest: 4 Kreise entlang der Mittellinie
  const N = 4;
  const segLen = (xMax - xMin) / N;
  const R = Math.hypot(segLen / 2, half);
  let ambiguous = false;
  for (let i = 0; i < N; i++) {
    const lx = xMin + (i + 0.5) * segLen;
    const d = distAt(g, pose.x + lx * c, pose.y + lx * s);
    if (d > R + g.resolution) continue; // sicher frei
    if (d < g.resolution) return true;  // Zentrum praktisch belegt
    ambiguous = true;
  }
  if (!ambiguous) return false;

  // Feintest: alle Zellzentren im (aufgeblähten) Rechteck prüfen
  const corners = footprintCorners(p, pose, margin);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of corners) {
    minX = Math.min(minX, px); maxX = Math.max(maxX, px);
    minY = Math.min(minY, py); maxY = Math.max(maxY, py);
  }
  const gx0 = Math.floor((minX - g.originX) / g.resolution);
  const gx1 = Math.ceil((maxX - g.originX) / g.resolution);
  const gy0 = Math.floor((minY - g.originY) / g.resolution);
  const gy1 = Math.ceil((maxY - g.originY) / g.resolution);
  const xLo = xMin - margin;
  const xHi = xMax + margin;
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      if (!cellBlocked(g, gx, gy)) continue;
      const wx = g.originX + (gx + 0.5) * g.resolution - pose.x;
      const wy = g.originY + (gy + 0.5) * g.resolution - pose.y;
      const lx = wx * c + wy * s;
      const ly = -wx * s + wy * c;
      if (lx >= xLo && lx <= xHi && Math.abs(ly) <= half) return true;
    }
  }
  return false;
}

export interface ClearanceInfo {
  min: number;                 // m, kleinster Abstand Kontur -> Hindernis
  point: [number, number];     // Weltkoordinate des kritischsten Konturpunkts
}

/** Kleinster Abstand der Fahrzeugkontur zu Hindernissen (Perimeter-Abtastung). */
export function minClearance(
  g: SerializedGrid,
  p: VehicleProfile,
  pose: Pose
): ClearanceInfo {
  const corners = footprintCorners(p, pose, 0);
  let best = Infinity;
  let bestPt: [number, number] = [pose.x, pose.y];
  const step = 0.35;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % 4];
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      const d = distAt(g, px, py);
      if (d < best) {
        best = d;
        bestPt = [px, py];
      }
    }
  }
  return { min: best, point: bestPt };
}
