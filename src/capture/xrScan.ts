import * as THREE from 'three';
import type { BoxObstacle, Pose, SceneDef, VehicleProfile } from '../types.ts';
import { buildGrid, poseCollides } from '../occupancy.ts';

// Umgebungs-Scan über WebXR Plane-/Mesh-Detection (Meta Quest).
// Die Quest liefert aus dem "Space Setup" Wände, Boden, Decke und Möbel als
// Ebenen/Meshes – metrisch und ohne Kamerabild-Zugriff. Daraus entsteht eine
// schematische Szene (Höhen-Boxen), exakt wie die manuell gebauten Szenen.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface PlaneData {
  matrix: number[];                    // 4x4, Spalten-major (XR-Raum, Y-up)
  polygon: { x: number; z: number }[]; // Punkte in der Ebene (lokal, y=0)
  orientation: 'horizontal' | 'vertical' | null;
  label?: string;
}

export interface MeshData {
  matrix: number[];
  vertices: Float32Array; // lokal, XR-Raum
  label?: string;
}

/** XR-Koordinaten (Y-up) -> Weltkoordinaten (Z-up). */
function xrToWorld(v: THREE.Vector3): THREE.Vector3 {
  return new THREE.Vector3(v.x, -v.z, v.y);
}

function planeWorldPoints(pd: PlaneData): THREE.Vector3[] {
  const m = new THREE.Matrix4().fromArray(pd.matrix);
  return pd.polygon.map((p) =>
    xrToWorld(new THREE.Vector3(p.x, 0, p.z).applyMatrix4(m))
  );
}

/** Hauptrichtung einer 2D-Punktmenge (PCA-Winkel). */
function principalAngle(pts: THREE.Vector3[]): number {
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx, dy = p.y - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy);
}

let scanObId = 0;

/** Orientierte Box (Grundriss) um eine Punktmenge, mit Höhenbereich. */
function boxFromPoints(
  pts: THREE.Vector3[],
  zBase: number,
  zTop: number,
  label: string,
  color: number,
  minThickness = 0.05
): BoxObstacle {
  const rot = principalAngle(pts);
  const c = Math.cos(rot), s = Math.sin(rot);
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const p of pts) {
    const u = p.x * c + p.y * s;
    const v = -p.x * s + p.y * c;
    uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
    vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
  }
  const uc = (uMin + uMax) / 2;
  const vc = (vMin + vMax) / 2;
  return {
    id: `scan-${scanObId++}`,
    cx: uc * c - vc * s,
    cy: uc * s + vc * c,
    sx: Math.max(minThickness, uMax - uMin),
    sy: Math.max(minThickness, vMax - vMin),
    rot,
    zBase: Math.max(0, zBase),
    zTop,
    label,
    color,
  };
}

/**
 * Wandelt die Scan-Rohdaten in eine schematische Szene um (pur, testbar).
 */
export function convertScanToScene(
  planes: PlaneData[],
  meshes: MeshData[],
  profile: VehicleProfile
): { scene: SceneDef; warnings: string[] } {
  scanObId = 0;
  const warnings: string[] = [];
  const obstacles: BoxObstacle[] = [];
  const floorPts: THREE.Vector3[] = [];
  let ceilings = 0;

  for (const pd of planes) {
    const pts = planeWorldPoints(pd);
    if (pts.length < 3) continue;
    const zs = pts.map((p) => p.z);
    const zMin = Math.min(...zs);
    const zMax = Math.max(...zs);
    const zAvg = zs.reduce((a, b) => a + b, 0) / zs.length;

    if (pd.orientation === 'horizontal' || zMax - zMin < 0.15) {
      if (zAvg < 0.3) {
        floorPts.push(...pts); // Boden
      } else if (zAvg > 2.2) {
        ceilings++; // Decke: ignorieren (sonst wäre nichts befahrbar)
      } else {
        // Tisch o. ä.: konservativ als Block vom Boden bis zur Fläche
        obstacles.push(boxFromPoints(pts, 0, zAvg, pd.label ?? 'Fläche', 0xa98860));
      }
    } else {
      // Wand: dünne Box über die Höhe der Ebene
      obstacles.push(boxFromPoints(pts, zMin, Math.max(zMax, zMin + 0.3), pd.label ?? 'Wand', 0x9a8a76, 0.12));
    }
  }
  if (ceilings > 0) {
    warnings.push(`${ceilings} Deckenfläche(n) ignoriert.`);
  }

  for (const md of meshes) {
    const n = md.vertices.length / 3;
    if (n < 4) continue;
    if (md.label === 'global mesh' || n > 30000) continue; // grobes Raum-Mesh
    const m = new THREE.Matrix4().fromArray(md.matrix);
    const stride = Math.max(1, Math.floor(n / 2000));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < n; i += stride) {
      const v = new THREE.Vector3(
        md.vertices[3 * i],
        md.vertices[3 * i + 1],
        md.vertices[3 * i + 2]
      ).applyMatrix4(m);
      pts.push(xrToWorld(v));
    }
    const zs = pts.map((p) => p.z);
    const zMin = Math.min(...zs);
    const zMax = Math.max(...zs);
    if (zMax < 0.05) continue; // flach am Boden
    obstacles.push(boxFromPoints(pts, zMin, zMax, md.label ?? 'Objekt', 0x7a8896));
  }

  // Bodenfläche bestimmen und Szene zentrieren
  let minX: number, maxX: number, minY: number, maxY: number;
  const extentPts = floorPts.length >= 3
    ? floorPts
    : obstacles.flatMap((o) => [
        new THREE.Vector3(o.cx - o.sx / 2, o.cy - o.sy / 2, 0),
        new THREE.Vector3(o.cx + o.sx / 2, o.cy + o.sy / 2, 0),
      ]);
  if (extentPts.length === 0) {
    throw new Error('Keine Raumdaten empfangen. Bitte auf der Quest das Space Setup ausführen und erneut scannen.');
  }
  minX = Math.min(...extentPts.map((p) => p.x));
  maxX = Math.max(...extentPts.map((p) => p.x));
  minY = Math.min(...extentPts.map((p) => p.y));
  maxY = Math.max(...extentPts.map((p) => p.y));
  if (floorPts.length < 3) {
    warnings.push('Kein Boden erkannt – Fläche aus den Hindernissen geschätzt.');
    minX -= 3; maxX += 3; minY -= 3; maxY += 3;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  for (const o of obstacles) {
    o.cx -= cx;
    o.cy -= cy;
  }
  const groundW = Math.max(6, maxX - minX + 1);
  const groundH = Math.max(6, maxY - minY + 1);

  if (groundW < profile.length + 2 || groundH < profile.width + 2) {
    warnings.push(
      `Gescannte Fläche (${groundW.toFixed(1)} × ${groundH.toFixed(1)} m) ist sehr klein für das Fahrzeug (${profile.length.toFixed(2)} × ${profile.width.toFixed(2)} m).`
    );
  }

  const scene: SceneDef = {
    id: `scan-${Date.now()}`,
    name: `VR-Scan ${new Date().toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`,
    createdAt: new Date().toISOString(),
    metric: true,
    groundW,
    groundH,
    obstacles,
    start: { x: 0, y: 0, theta: 0 },
  };

  // Freie Startpose suchen (Spirale um die Mitte, 8 Richtungen)
  const grid = buildGrid(scene, profile.height);
  const found = findFreePose(scene, grid, profile);
  if (found) {
    scene.start = found;
  } else {
    warnings.push('Kein freier Platz für das Fahrzeug gefunden – Startpose in der Mitte.');
  }
  return { scene, warnings };
}

function findFreePose(
  scene: SceneDef,
  grid: ReturnType<typeof buildGrid>,
  profile: VehicleProfile
): Pose | null {
  const maxR = Math.max(scene.groundW, scene.groundH) / 2;
  for (let r = 0; r <= maxR; r += 0.5) {
    const steps = r === 0 ? 1 : Math.max(8, Math.ceil((2 * Math.PI * r) / 0.75));
    for (let k = 0; k < steps; k++) {
      const a = (2 * Math.PI * k) / steps;
      const x = r * Math.cos(a);
      const y = r * Math.sin(a);
      for (let t = 0; t < 8; t++) {
        const theta = (Math.PI * t) / 4;
        const pose = { x, y, theta };
        if (!poseCollides(grid, profile, pose, 0.1)) return pose;
      }
    }
  }
  return null;
}

/**
 * Führt eine XR-Session mit Plane-/Mesh-Detection aus und sammelt Rohdaten.
 * Der Nutzer beendet den Scan mit dem Trigger (select) – oder nach 90 s.
 * Während des Scans zeigt eine Overlay-Szene die erkannten Umrisse.
 */
export class EnvironmentScanner {
  readonly overlayScene = new THREE.Scene();
  active = false;
  private renderer: THREE.WebGLRenderer;
  private planes = new Map<any, PlaneData>();
  private meshes = new Map<any, MeshData>();
  private feedback = new THREE.Group();
  private lastFeedback = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.overlayScene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1));
    this.overlayScene.add(this.feedback);
  }

  static async supported(): Promise<'ar' | 'vr' | null> {
    const xr = (navigator as any).xr;
    if (!xr) return null;
    try {
      if (await xr.isSessionSupported('immersive-ar')) return 'ar';
      if (await xr.isSessionSupported('immersive-vr')) return 'vr';
    } catch {
      /* durchfallen */
    }
    return null;
  }

  /** Startet die Session und liefert die gesammelten Rohdaten nach Session-Ende. */
  async run(onStatus: (msg: string) => void): Promise<{ planes: PlaneData[]; meshes: MeshData[] }> {
    const mode = await EnvironmentScanner.supported();
    if (!mode) throw new Error('WebXR wird von diesem Browser nicht unterstützt.');
    const xr = (navigator as any).xr;
    const session = await xr.requestSession(mode === 'ar' ? 'immersive-ar' : 'immersive-vr', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['plane-detection', 'mesh-detection'],
    });
    this.planes.clear();
    this.meshes.clear();
    this.feedback.clear();
    this.active = true;
    onStatus('Scan läuft – Umgebung ansehen, Trigger beendet den Scan.');

    this.renderer.xr.setReferenceSpaceType('local-floor');
    await this.renderer.xr.setSession(session);

    const timeout = setTimeout(() => session.end().catch(() => undefined), 90000);
    session.addEventListener('select', () => session.end().catch(() => undefined));

    await new Promise<void>((resolve) => session.addEventListener('end', () => resolve()));
    clearTimeout(timeout);
    this.active = false;

    const planes = [...this.planes.values()];
    const meshes = [...this.meshes.values()];
    if (planes.length === 0 && meshes.length === 0) {
      throw new Error(
        'Keine Raumdaten empfangen. Auf der Quest zuerst das Space Setup (Einstellungen -> Physischer Raum) ausführen; Wolvic unterstützt Mesh-Erkennung derzeit evtl. nicht – dann den Meta Quest Browser verwenden.'
      );
    }
    return { planes, meshes };
  }

  /** Aus der Render-Schleife mit dem aktuellen XRFrame aufrufen. */
  onFrame(frame: any, timeSec: number): void {
    if (!this.active || !frame) return;
    const refSpace = this.renderer.xr.getReferenceSpace();
    if (!refSpace) return;

    const detPlanes: Set<any> = frame.detectedPlanes ?? new Set();
    for (const plane of detPlanes) {
      const pose = frame.getPose(plane.planeSpace, refSpace);
      if (!pose) continue;
      this.planes.set(plane, {
        matrix: Array.from(pose.transform.matrix as Float32Array),
        polygon: (plane.polygon ?? []).map((p: any) => ({ x: p.x, z: p.z })),
        orientation: plane.orientation ?? null,
        label: plane.semanticLabel,
      });
    }
    const detMeshes: Set<any> = frame.detectedMeshes ?? new Set();
    for (const mesh of detMeshes) {
      const pose = frame.getPose(mesh.meshSpace, refSpace);
      if (!pose) continue;
      this.meshes.set(mesh, {
        matrix: Array.from(pose.transform.matrix as Float32Array),
        vertices: mesh.vertices as Float32Array,
        label: mesh.semanticLabel,
      });
    }

    // Sichtbares Feedback (4x pro Sekunde neu aufbauen)
    if (timeSec - this.lastFeedback > 0.25) {
      this.lastFeedback = timeSec;
      this.rebuildFeedback();
    }
  }

  private rebuildFeedback(): void {
    this.feedback.clear();
    const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
    for (const pd of this.planes.values()) {
      if (pd.polygon.length < 3) continue;
      const m = new THREE.Matrix4().fromArray(pd.matrix);
      const pts = pd.polygon.map((p) => new THREE.Vector3(p.x, 0, p.z).applyMatrix4(m));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this.feedback.add(new THREE.LineLoop(geo, lineMat));
    }
    const boxMat = new THREE.LineBasicMaterial({ color: 0x22c55e });
    for (const md of this.meshes.values()) {
      const n = md.vertices.length / 3;
      if (n < 4 || n > 30000) continue;
      const box = new THREE.Box3();
      const stride = Math.max(1, Math.floor(n / 500));
      const m = new THREE.Matrix4().fromArray(md.matrix);
      for (let i = 0; i < n; i += stride) {
        box.expandByPoint(
          new THREE.Vector3(md.vertices[3 * i], md.vertices[3 * i + 1], md.vertices[3 * i + 2]).applyMatrix4(m)
        );
      }
      const helper = new THREE.Box3Helper(box, 0x22c55e);
      (helper.material as THREE.LineBasicMaterial).copy(boxMat);
      this.feedback.add(helper);
    }
  }
}
