// Reeds-Shepp-Kurven: kürzeste Pfade für ein Fahrzeug mit minimalem
// Wenderadius, vorwärts und rückwärts. Familien SCS, CSC, CCC mit
// Timeflip-/Reflect-Varianten. Jeder Kandidat wird durch Vorwärts-
// integration validiert; numerisch ungültige Kandidaten werden verworfen.

export type SegType = 'L' | 'S' | 'R';

export interface RSSegment {
  type: SegType;
  length: number; // vorzeichenbehaftet, in Einheiten des Wenderadius (S) bzw. rad (L/R)
}

export interface RSPath {
  segments: RSSegment[];
  totalLength: number; // m (nach Skalierung mit Radius)
  radius: number;
}

const PI = Math.PI;

function mod2pi(a: number): number {
  a = a % (2 * PI);
  if (a < -PI) a += 2 * PI;
  if (a > PI) a -= 2 * PI;
  return a;
}

function polar(x: number, y: number): [number, number] {
  return [Math.hypot(x, y), Math.atan2(y, x)];
}

type Candidate = { types: SegType[]; lengths: number[] } | null;

// ---- Basisformeln (Zielpose x, y, phi bei Einheitsradius) ----

function LSL(x: number, y: number, phi: number): Candidate {
  const [u, t] = polar(x - Math.sin(phi), y - 1 + Math.cos(phi));
  if (t >= 0) {
    const v = mod2pi(phi - t);
    if (v >= 0) return { types: ['L', 'S', 'L'], lengths: [t, u, v] };
  }
  return null;
}

function LSR(x: number, y: number, phi: number): Candidate {
  const [u1, t1] = polar(x + Math.sin(phi), y - 1 - Math.cos(phi));
  const u1sq = u1 * u1;
  if (u1sq >= 4) {
    const u = Math.sqrt(u1sq - 4);
    const theta = Math.atan2(2, u);
    const t = mod2pi(t1 + theta);
    const v = mod2pi(t - phi);
    if (t >= 0 && v >= 0) return { types: ['L', 'S', 'R'], lengths: [t, u, v] };
  }
  return null;
}

function LRL(x: number, y: number, phi: number): Candidate {
  const [u1, t1] = polar(x - Math.sin(phi), y - 1 + Math.cos(phi));
  if (u1 <= 4) {
    const u = -2 * Math.asin(u1 / 4);
    const t = mod2pi(t1 + u / 2 + PI);
    const v = mod2pi(phi - t + u);
    if (t >= 0 && u <= 0) return { types: ['L', 'R', 'L'], lengths: [t, u, v] };
  }
  return null;
}

function SLS(x: number, y: number, phi: number): Candidate {
  const phim = mod2pi(phi);
  if (phim > 0.01 && phim < PI * 0.99 && Math.abs(y) > 1e-9) {
    const xd = -y / Math.tan(phim) + x;
    const t = xd - Math.tan(phim / 2);
    const u = phim;
    const d = Math.hypot(x - xd, y);
    if (y > 0) {
      const v = d - Math.tan(phim / 2);
      return { types: ['S', 'L', 'S'], lengths: [t, u, v] };
    } else {
      const v = -d - Math.tan(phim / 2);
      return { types: ['S', 'L', 'S'], lengths: [t, u, v] };
    }
  }
  return null;
}

const FLIP: Record<SegType, SegType> = { L: 'R', R: 'L', S: 'S' };

/** Alle Kandidaten für (x, y, phi) bei Einheitsradius, validiert. */
function candidates(x: number, y: number, phi: number): { types: SegType[]; lengths: number[] }[] {
  const base: ((x: number, y: number, p: number) => Candidate)[] = [LSL, LSR, LRL, SLS];
  const out: { types: SegType[]; lengths: number[] }[] = [];
  for (const fn of base) {
    const variants: [number, number, number, boolean, boolean][] = [
      // [x, y, phi, timeflip, reflect]
      [x, y, phi, false, false],
      [-x, y, -phi, true, false],
      [x, -y, -phi, false, true],
      [-x, -y, phi, true, true],
    ];
    for (const [vx, vy, vphi, tf, rf] of variants) {
      const c = fn(vx, vy, vphi);
      if (!c) continue;
      let types = c.types;
      let lengths = c.lengths;
      if (tf) lengths = lengths.map((l) => -l);
      if (rf) types = types.map((t) => FLIP[t]);
      if (validate(types, lengths, x, y, phi)) out.push({ types, lengths });
    }
  }
  return out;
}

/** Integriert die Segmentfolge und prüft, ob die Zielpose erreicht wird. */
function validate(types: SegType[], lengths: number[], gx: number, gy: number, gphi: number): boolean {
  let x = 0, y = 0, th = 0;
  for (let i = 0; i < types.length; i++) {
    const l = lengths[i];
    if (!Number.isFinite(l)) return false;
    const t = types[i];
    if (t === 'S') {
      x += l * Math.cos(th);
      y += l * Math.sin(th);
    } else if (t === 'L') {
      x += Math.sin(th + l) - Math.sin(th);
      y += -Math.cos(th + l) + Math.cos(th);
      th += l;
    } else {
      x += Math.sin(th) - Math.sin(th - l);
      y += Math.cos(th - l) - Math.cos(th);
      th -= l;
    }
  }
  const eps = 1e-4;
  return (
    Math.abs(x - gx) < eps &&
    Math.abs(y - gy) < eps &&
    Math.abs(mod2pi(th - gphi)) < eps
  );
}

/**
 * Kürzester Reeds-Shepp-Pfad von start nach goal (Weltkoordinaten, Meter)
 * bei gegebenem Wenderadius. Liefert null, wenn keiner gefunden wird
 * (praktisch nur bei degenerierten Eingaben).
 */
export function shortestRSPath(
  sx: number, sy: number, sth: number,
  gx: number, gy: number, gth: number,
  radius: number,
  reversePenalty = 1
): RSPath | null {
  // Ziel in Startkoordinaten transformieren und mit Radius normieren
  const dx = gx - sx;
  const dy = gy - sy;
  const c = Math.cos(sth);
  const s = Math.sin(sth);
  const x = (dx * c + dy * s) / radius;
  const y = (-dx * s + dy * c) / radius;
  const phi = mod2pi(gth - sth);

  const search = (qx: number, qy: number, qphi: number): RSPath | null => {
    let best: RSPath | null = null;
    let bestCost = Infinity;
    for (const cand of candidates(qx, qy, qphi)) {
      let cost = 0;
      let total = 0;
      for (const l of cand.lengths) {
        total += Math.abs(l);
        cost += Math.abs(l) * (l < 0 ? reversePenalty : 1);
      }
      if (total < 1e-9) continue;
      if (cost < bestCost) {
        bestCost = cost;
        best = {
          segments: cand.types.map((t, i) => ({ type: t, length: cand.lengths[i] })),
          totalLength: total * radius,
          radius,
        };
      }
    }
    return best;
  };

  let best = search(x, y, phi);
  if (!best) {
    // Numerischer Randfall an einer Gültigkeitsgrenze: minimal gestört
    // erneut versuchen (Abweichung im Bereich von Hundertstel-Millimetern).
    for (const eps of [1e-5, -1e-5]) {
      best = search(x + eps, y - eps, phi + eps);
      if (best) break;
    }
  }
  return best;
}

/** Untere Schranke der Pfadlänge (für Heuristik). */
export function rsLength(
  sx: number, sy: number, sth: number,
  gx: number, gy: number, gth: number,
  radius: number
): number {
  const p = shortestRSPath(sx, sy, sth, gx, gy, gth, radius);
  return p ? p.totalLength : Math.hypot(gx - sx, gy - sy);
}

export interface RSSample {
  x: number;
  y: number;
  theta: number;
  dir: 1 | -1;
  steer: number; // rad-Äquivalent: Vorzeichen der Krümmung, Betrag 1 => atan(L/R) beim Aufrufer
}

/**
 * Tastet einen RS-Pfad ab startpose ab. steer wird als Krümmungsvorzeichen
 * (-1, 0, +1) geliefert; der Aufrufer skaliert auf den Lenkwinkel.
 */
export function sampleRSPath(
  path: RSPath,
  sx: number, sy: number, sth: number,
  stepM: number
): RSSample[] {
  const out: RSSample[] = [];
  let x = sx, y = sy, th = sth;
  const r = path.radius;
  for (const seg of path.segments) {
    const lenM = Math.abs(seg.length) * r;
    if (lenM < 1e-9) continue;
    const dir: 1 | -1 = seg.length >= 0 ? 1 : -1;
    const steerSign = seg.type === 'L' ? 1 : seg.type === 'R' ? -1 : 0;
    const n = Math.max(1, Math.ceil(lenM / stepM));
    for (let k = 1; k <= n; k++) {
      const sAbs = (lenM * k) / n; // zurückgelegte Bogenlänge im Segment
      const l = (seg.length >= 0 ? sAbs : -sAbs) / r; // Parameter (rad bzw. Einheiten)
      let nx: number, ny: number, nth: number;
      if (seg.type === 'S') {
        nx = x + l * r * Math.cos(th);
        ny = y + l * r * Math.sin(th);
        nth = th;
      } else if (seg.type === 'L') {
        nx = x + r * (Math.sin(th + l) - Math.sin(th));
        ny = y + r * (-Math.cos(th + l) + Math.cos(th));
        nth = th + l;
      } else {
        nx = x + r * (Math.sin(th) - Math.sin(th - l));
        ny = y + r * (Math.cos(th - l) - Math.cos(th));
        nth = th - l;
      }
      out.push({ x: nx, y: ny, theta: mod2pi(nth), dir, steer: steerSign });
    }
    // Segmentende als neuen Ausgangspunkt übernehmen
    const last = out[out.length - 1];
    x = last.x; y = last.y; th = last.theta;
  }
  return out;
}

export { mod2pi };
