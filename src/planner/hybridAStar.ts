// Hybrid-A*-Planer auf dem Belegungsraster, mit Reeds-Shepp-Heuristik,
// hindernisbewusster 2D-Dijkstra-Heuristik und analytischem RS-"Schuss"
// auf die Zielpose (Spec Abschnitt 10).

import type { PlanPoint, PlanResult, Pose, SerializedGrid, VehicleProfile } from '../types.ts';
import { maxSteerRad, stepKinematics } from '../vehicle.ts';
import { poseCollides } from '../occupancy.ts';
import { mod2pi, sampleRSPath, shortestRSPath, rsLength } from './reedsShepp.ts';

const REVERSE_PENALTY = 1.6;
const SWITCH_PENALTY = 2.2;
const STEER_CHANGE_PENALTY = 0.4; // pro rad Lenkänderung zwischen Primitiven
const STEER_PENALTY = 0.15;       // Aufschlag fürs Fahren mit Einschlag
const PRIM_LENGTH = 0.85;         // m pro Bewegungsprimitive
const COLL_STEP = 0.28;           // m Abtastung der Kollisionsprüfung
const ANALYTIC_EVERY = 6;         // jede n-te Expansion RS-Schuss versuchen
const MAX_EXPANSIONS = 120000;
const TIME_BUDGET_MS = 6000;
const XY_BIN = 0.35;              // m, Diskretisierung Zustandsraum
const THETA_BINS = 72;            // 5°

interface Node {
  x: number; y: number; theta: number;
  dir: 1 | -1;
  steer: number;
  g: number;
  f: number;
  parent: number; // Index in nodes, -1 = kein Elternknoten
  idx: number;
  isStart?: boolean;
}

// Binärer Min-Heap auf f
class Heap {
  arr: Node[] = [];
  push(n: Node): void {
    const a = this.arr;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): Node | undefined {
    const a = this.arr;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size(): number { return this.arr.length; }
}

/** Hindernisbewusste 2D-Heuristik: Dijkstra vom Ziel auf einem groben Raster. */
function buildDijkstraHeuristic(
  grid: SerializedGrid,
  goal: Pose,
  inflate: number
): { res: number; w: number; h: number; d: Float32Array } {
  const res = 0.3;
  const w = Math.ceil((grid.width * grid.resolution) / res);
  const h = Math.ceil((grid.height * grid.resolution) / res);
  const d = new Float32Array(w * h).fill(Infinity);
  const pass = (gx: number, gy: number): boolean => {
    const wx = grid.originX + (gx + 0.5) * res;
    const wy = grid.originY + (gy + 0.5) * res;
    const ox = Math.floor((wx - grid.originX) / grid.resolution);
    const oy = Math.floor((wy - grid.originY) / grid.resolution);
    if (ox < 0 || oy < 0 || ox >= grid.width || oy >= grid.height) return false;
    return grid.dist[oy * grid.width + ox] > inflate;
  };
  const sx = Math.floor((goal.x - grid.originX) / res);
  const sy = Math.floor((goal.y - grid.originY) / res);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return { res, w, h, d };
  // Dijkstra mit einfachem Heap (Index, Kosten gepackt)
  const heap: [number, number][] = [[0, sy * w + sx]];
  d[sy * w + sx] = 0;
  const NB = [
    [1, 0, res], [-1, 0, res], [0, 1, res], [0, -1, res],
    [1, 1, res * Math.SQRT2], [1, -1, res * Math.SQRT2],
    [-1, 1, res * Math.SQRT2], [-1, -1, res * Math.SQRT2],
  ] as const;
  while (heap.length > 0) {
    // Min extrahieren
    let mi = 0;
    for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[mi][0]) mi = i;
    const [cost, idx] = heap[mi];
    heap[mi] = heap[heap.length - 1];
    heap.pop();
    if (cost > d[idx]) continue;
    const cx = idx % w;
    const cy = (idx / w) | 0;
    for (const [ddx, ddy, cst] of NB) {
      const nx = cx + ddx, ny = cy + ddy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (!pass(nx, ny)) continue;
      const ni = ny * w + nx;
      const nc = cost + cst;
      if (nc < d[ni]) {
        d[ni] = nc;
        heap.push([nc, ni]);
      }
    }
  }
  return { res, w, h, d };
}

/** Prüft einen konstant gekrümmten Bogen ab pose (Abtastung + Endpunkt). */
function arcCollides(
  grid: SerializedGrid,
  profile: VehicleProfile,
  pose: Pose,
  dir: 1 | -1,
  steer: number,
  length: number,
  margin: number
): { end: Pose; collides: boolean } {
  const n = Math.max(1, Math.ceil(length / COLL_STEP));
  let cur = pose;
  for (let i = 0; i < n; i++) {
    cur = stepKinematics(profile, cur, dir, steer, length / n);
    if (poseCollides(grid, profile, cur, margin)) return { end: cur, collides: true };
  }
  return { end: cur, collides: false };
}

function samplePathFromNodes(
  chain: Node[],
  profile: VehicleProfile,
  start: Pose
): PlanPoint[] {
  // Kette von Primitiven erneut fein integrieren
  const pts: PlanPoint[] = [];
  let cur = { ...start };
  for (const node of chain) {
    const n = Math.max(1, Math.ceil(PRIM_LENGTH / 0.15));
    for (let i = 0; i < n; i++) {
      cur = stepKinematics(profile, cur, node.dir, node.steer, PRIM_LENGTH / n);
      pts.push({ x: cur.x, y: cur.y, theta: cur.theta, dir: node.dir, steer: node.steer });
    }
  }
  return pts;
}

function extractCusps(points: PlanPoint[], start: Pose): Pose[] {
  const cusps: Pose[] = [];
  for (let i = 1; i < points.length; i++) {
    if (points[i].dir !== points[i - 1].dir) {
      cusps.push({ x: points[i - 1].x, y: points[i - 1].y, theta: points[i - 1].theta });
    }
  }
  void start;
  return cusps;
}

function pathLength(points: PlanPoint[], start: Pose): number {
  let len = 0;
  let px = start.x, py = start.y;
  for (const p of points) {
    len += Math.hypot(p.x - px, p.y - py);
    px = p.x; py = p.y;
  }
  return len;
}

export function planPath(
  start: Pose,
  goal: Pose,
  grid: SerializedGrid,
  profile: VehicleProfile,
  safetyMargin: number,
  onProgress?: (expansions: number) => void
): { result?: PlanResult; failure?: string; fallback?: PlanResult } {
  const t0 = Date.now();
  const maxSteer = maxSteerRad(profile);
  const radius = profile.wheelbase / Math.tan(maxSteer) + 0.15; // etwas ruhiger als Minimum
  const steerSet = [-maxSteer, -maxSteer / 2, 0, maxSteer / 2, maxSteer];

  if (poseCollides(grid, profile, goal, safetyMargin)) {
    return { failure: 'Zielpose kollidiert mit einem Hindernis. Bitte Ziel verschieben.' };
  }
  if (poseCollides(grid, profile, start, 0)) {
    return { failure: 'Startpose steht bereits in Kollision.' };
  }

  const dij = buildDijkstraHeuristic(grid, goal, profile.width / 2 + safetyMargin);
  const heuristic = (x: number, y: number, theta: number): number => {
    const hRS = rsLength(x, y, theta, goal.x, goal.y, goal.theta, radius);
    const gx = Math.floor((x - grid.originX) / dij.res);
    const gy = Math.floor((y - grid.originY) / dij.res);
    let hD = 0;
    if (gx >= 0 && gy >= 0 && gx < dij.w && gy < dij.h) {
      const v = dij.d[gy * dij.w + gx];
      if (Number.isFinite(v)) hD = v;
    }
    return Math.max(hRS, hD);
  };

  const key = (x: number, y: number, theta: number, dir: 1 | -1): number => {
    const xi = Math.floor((x - grid.originX) / XY_BIN);
    const yi = Math.floor((y - grid.originY) / XY_BIN);
    const ti = Math.floor(((theta + Math.PI) / (2 * Math.PI)) * THETA_BINS) % THETA_BINS;
    return ((xi * 4096 + yi) * THETA_BINS + ti) * 2 + (dir === 1 ? 0 : 1);
  };

  const nodes: Node[] = [];
  const bestG = new Map<number, number>();
  const open = new Heap();

  const startNode: Node = {
    x: start.x, y: start.y, theta: start.theta,
    dir: 1, steer: 0, g: 0,
    f: heuristic(start.x, start.y, start.theta),
    parent: -1, idx: -1, isStart: true,
  };
  open.push(startNode);
  bestG.set(key(start.x, start.y, start.theta, 1), 0);

  let expansions = 0;
  let bestToGoal: Node | null = null;
  let bestToGoalH = Infinity;

  const finish = (chainEnd: Node | null, rsFrom: Pose, rsSteerScale: number): PlanResult | null => {
    // Pfad aus Baumkette + RS-Schuss zusammensetzen
    const chain: Node[] = [];
    let n = chainEnd;
    while (n && !n.isStart) {
      chain.push(n);
      n = n.parent >= 0 ? nodes[n.parent] : null;
    }
    chain.reverse();
    const treePts = samplePathFromNodes(chain, profile, start);
    const from = treePts.length > 0 ? treePts[treePts.length - 1] : { ...start, dir: 1 as const, steer: 0 };
    const rs = shortestRSPath(from.x, from.y, from.theta, goal.x, goal.y, goal.theta, radius, REVERSE_PENALTY);
    if (!rs) return null;
    const rsSamples = sampleRSPath(rs, from.x, from.y, from.theta, 0.15);
    for (const s of rsSamples) {
      if (poseCollides(grid, profile, { x: s.x, y: s.y, theta: s.theta }, safetyMargin)) return null;
    }
    const rsPts: PlanPoint[] = rsSamples.map((s) => ({
      x: s.x, y: s.y, theta: s.theta, dir: s.dir,
      steer: s.steer * rsSteerScale,
    }));
    const points = [...treePts, ...rsPts];
    if (points.length === 0) return null;
    void rsFrom;
    return {
      points,
      cusps: extractCusps(points, start),
      lengthM: pathLength(points, start),
      collisionFree: true,
      timeMs: Date.now() - t0,
      expansions,
    };
  };

  const rsSteerScale = Math.atan(profile.wheelbase / radius);

  while (open.size > 0) {
    if (expansions > MAX_EXPANSIONS || Date.now() - t0 > TIME_BUDGET_MS) break;
    const cur = open.pop()!;
    const k = key(cur.x, cur.y, cur.theta, cur.dir);
    const known = bestG.get(k);
    if (known !== undefined && cur.g > known + 1e-9) continue;

    expansions++;
    if (onProgress && expansions % 2000 === 0) onProgress(expansions);

    const h = heuristic(cur.x, cur.y, cur.theta);
    if (h < bestToGoalH) {
      bestToGoalH = h;
      bestToGoal = cur;
    }

    // Analytischer RS-Schuss (häufiger in Zielnähe)
    const near = h < 3 * radius;
    if (near || expansions % ANALYTIC_EVERY === 0) {
      const res = finish(cur.isStart ? null : cur, start, rsSteerScale);
      if (res) return { result: res };
    }

    // Expansion der Bewegungsprimitiven
    for (const dir of [1, -1] as const) {
      for (const steer of steerSet) {
        const { end, collides } = arcCollides(grid, profile, cur, dir, steer, PRIM_LENGTH, safetyMargin);
        if (collides) continue;
        let cost = PRIM_LENGTH * (dir === 1 ? 1 : REVERSE_PENALTY);
        if (dir !== cur.dir) cost += SWITCH_PENALTY;
        cost += STEER_CHANGE_PENALTY * Math.abs(steer - cur.steer);
        cost += STEER_PENALTY * Math.abs(steer) * PRIM_LENGTH;
        const g = cur.g + cost;
        const nk = key(end.x, end.y, end.theta, dir);
        const old = bestG.get(nk);
        if (old !== undefined && g >= old) continue;
        bestG.set(nk, g);
        const node: Node = {
          x: end.x, y: end.y, theta: mod2pi(end.theta),
          dir, steer, g,
          f: g + heuristic(end.x, end.y, end.theta),
          parent: cur.idx,
          idx: nodes.length,
        };
        // Elternknoten registrieren, falls noch nicht geschehen
        if (cur.idx === -1) {
          cur.idx = nodes.length;
          nodes.push(cur);
          node.parent = cur.idx;
          node.idx = nodes.length;
        }
        nodes.push(node);
        open.push(node);
      }
    }
  }

  // Kein kollisionsfreier Weg: ehrliche Meldung + rote Warn-Variante (Spec 10.4)
  let fallback: PlanResult | undefined;
  const rs = shortestRSPath(start.x, start.y, start.theta, goal.x, goal.y, goal.theta, radius, REVERSE_PENALTY);
  if (rs) {
    const samples = sampleRSPath(rs, start.x, start.y, start.theta, 0.15);
    const points: PlanPoint[] = samples.map((s) => ({
      x: s.x, y: s.y, theta: s.theta, dir: s.dir, steer: s.steer * rsSteerScale,
    }));
    fallback = {
      points,
      cusps: extractCusps(points, start),
      lengthM: pathLength(points, start),
      collisionFree: false,
      timeMs: Date.now() - t0,
      expansions,
    };
  }
  void bestToGoal;
  return {
    failure:
      'Kein kollisionsfreier Weg gefunden. Ziel etwas verschieben oder erst freifahren und neu rechnen.',
    fallback,
  };
}
