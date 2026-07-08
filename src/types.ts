// Zentrale Datenmodelle (siehe Spezifikation Abschnitt 13)

export interface VehicleProfile {
  id: string;
  name: string;
  length: number;        // m, Gesamtlänge
  width: number;         // m, Aufbaubreite
  height: number;        // m
  wheelbase: number;     // m, Radstand
  frontOverhang: number; // m
  rearOverhang: number;  // m
  trackWidth: number;    // m, Spurweite
  tireDiameter: number;  // m
  tireWidth: number;     // m
  maxSteerDeg: number;   // °, maximaler Lenkeinschlag
  minTurnRadius: number; // m, Hinterachse (abgeleitet: wheelbase / tan(maxSteer))
}

export interface Pose {
  x: number;     // m, Bodenebene
  y: number;     // m
  theta: number; // rad, 0 = +x
}

// Quaderförmiges Hindernis in der Bodenebene, optional gedreht und angehoben
// (z. B. Schranke: zBase > 0).
export interface BoxObstacle {
  id: string;
  cx: number;    // Mittelpunkt X (m)
  cy: number;    // Mittelpunkt Y (m)
  sx: number;    // Ausdehnung entlang lokaler X-Achse (m)
  sy: number;    // Ausdehnung entlang lokaler Y-Achse (m)
  rot: number;   // rad
  zBase: number; // Unterkante über Boden (m)
  zTop: number;  // Oberkante über Boden (m)
  label?: string;
  color?: number;
}

export interface SceneDef {
  id: string;
  name: string;
  createdAt: string;
  metric: true;
  groundW: number;          // befahrbare Fläche, Breite (m, X)
  groundH: number;          // Tiefe (m, Y)
  obstacles: BoxObstacle[];
  start: Pose;              // Startpose Fahrzeug (Hinterachse)
  suggestedGoal?: Pose;     // optionale vordefinierte Zielpose
  preset?: boolean;         // eingebaute Szene (nicht löschbar)
}

export interface PlanPoint {
  x: number;
  y: number;
  theta: number;
  dir: 1 | -1;   // vorwärts / rückwärts
  steer: number; // rad, Lenkwinkel
}

export interface PlanResult {
  points: PlanPoint[];
  cusps: Pose[];        // Gangwechsel-Punkte
  lengthM: number;
  collisionFree: boolean;
  timeMs: number;
  expansions: number;
}

export type PlanRequest = {
  type: 'plan';
  reqId: number;
  start: Pose;
  goal: Pose;
  profile: VehicleProfile;
  grid: SerializedGrid;
  safetyMargin: number; // m
};

export type PlanResponse =
  | { type: 'result'; reqId: number; result: PlanResult }
  | { type: 'failure'; reqId: number; message: string; fallback?: PlanResult }
  | { type: 'progress'; reqId: number; expansions: number };

export interface SerializedGrid {
  resolution: number;
  width: number;   // Zellen
  height: number;  // Zellen
  originX: number; // Weltkoordinate der Ecke von Zelle (0,0)
  originY: number;
  blocked: Uint8Array;
  heightMap: Float32Array;
  dist: Float32Array; // m, Abstand Zellzentrum -> nächste belegte Zelle
}

// ---- Rekonstruktions-Schnittstelle (Modul B, Meilenstein 3+) ----

export interface CaptureBundle {
  frames: ImageBitmap[];
  poses: Float32Array[] | null; // 4x4 Matrizen (WebXR) oder null (Fallback)
  timestamps: number[];
  intrinsics: { fx: number; fy: number; cx: number; cy: number } | null;
}

export interface ReconstructionResult {
  model: unknown;              // GltfMesh | PointCloud | GaussianSplat
  metricScale: number | null;  // 1.0 falls metrisch (WebXR), sonst null
  confidence: number;          // 0..1
}

export interface Reconstructor {
  reconstruct(input: CaptureBundle): Promise<ReconstructionResult>;
}
