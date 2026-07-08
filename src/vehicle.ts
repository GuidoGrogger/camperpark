import type { Pose, VehicleProfile } from './types.ts';

// Standardprofil: Bürstner Delphin T660 (Citroën-Jumper-Basis)
export const T660: VehicleProfile = {
  id: 't660',
  name: 'Bürstner Delphin T660',
  length: 6.95,
  width: 2.32,
  height: 2.95,
  wheelbase: 3.8,
  frontOverhang: 1.0,
  rearOverhang: 2.15,
  trackWidth: 1.8,
  tireDiameter: 0.744,
  tireWidth: 0.225,
  maxSteerDeg: 35,
  minTurnRadius: 3.8 / Math.tan((35 * Math.PI) / 180), // ≈ 5.43 m
};

export function maxSteerRad(p: VehicleProfile): number {
  return (p.maxSteerDeg * Math.PI) / 180;
}

/**
 * Eckpunkte der Fahrzeugkontur (Grundriss) in Weltkoordinaten.
 * Referenzpunkt der Pose ist die Mitte der Hinterachse; das Fahrzeug
 * erstreckt sich von -rearOverhang bis wheelbase+frontOverhang entlang
 * der Fahrzeug-X-Achse. margin bläht die Kontur symmetrisch auf.
 */
export function footprintCorners(
  p: VehicleProfile,
  pose: Pose,
  margin = 0
): [number, number][] {
  const xMin = -p.rearOverhang - margin;
  const xMax = p.wheelbase + p.frontOverhang + margin;
  const yHalf = p.width / 2 + margin;
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const pts: [number, number][] = [
    [xMax, yHalf],
    [xMax, -yHalf],
    [xMin, -yHalf],
    [xMin, yHalf],
  ];
  return pts.map(([lx, ly]) => [pose.x + lx * c - ly * s, pose.y + lx * s + ly * c]);
}

/** Kinematisches Einspurmodell, Referenz Hinterachse. v in m/s, dt in s. */
export function stepKinematics(
  p: VehicleProfile,
  pose: Pose,
  v: number,
  steer: number,
  dt: number
): Pose {
  const ds = v * dt;
  if (Math.abs(steer) < 1e-6) {
    return {
      x: pose.x + ds * Math.cos(pose.theta),
      y: pose.y + ds * Math.sin(pose.theta),
      theta: pose.theta,
    };
  }
  const kappa = Math.tan(steer) / p.wheelbase; // Krümmung
  const dTheta = ds * kappa;
  const R = 1 / kappa;
  return {
    x: pose.x + R * (Math.sin(pose.theta + dTheta) - Math.sin(pose.theta)),
    y: pose.y - R * (Math.cos(pose.theta + dTheta) - Math.cos(pose.theta)),
    theta: normAngle(pose.theta + dTheta),
  };
}

export function normAngle(a: number): number {
  a = a % (2 * Math.PI);
  if (a < -Math.PI) a += 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** Fahrzustand für den interaktiven Simulator. */
export class DriveState {
  pose: Pose;
  v = 0;               // m/s, vorzeichenbehaftet
  steer = 0;           // rad, aktuell
  steerTarget = 0;     // rad, Sollwert (von UI)
  throttle = 0;        // -1..1 (rückwärts..vorwärts)
  readonly vMaxFwd = 1.9;  // ~7 km/h Schrittgeschwindigkeit
  readonly vMaxRev = 1.4;  // ~5 km/h
  readonly accel = 1.6;    // m/s²
  readonly brake = 3.5;    // m/s²
  readonly steerRate = (60 * Math.PI) / 180; // rad/s Lenkgeschwindigkeit

  constructor(start: Pose) {
    this.pose = { ...start };
  }

  /** Liefert die neue Pose; der Aufrufer prüft Kollision und übernimmt sie ggf. */
  step(p: VehicleProfile, dt: number): Pose {
    // Lenkung ratenbegrenzt Richtung Sollwert
    const dSteer = this.steerTarget - this.steer;
    const maxD = this.steerRate * dt;
    this.steer += Math.max(-maxD, Math.min(maxD, dSteer));
    const lim = maxSteerRad(p);
    this.steer = Math.max(-lim, Math.min(lim, this.steer));

    // Längsdynamik: Gas Richtung Ziel-v, sonst bremsen
    const vTarget =
      this.throttle > 0 ? this.throttle * this.vMaxFwd :
      this.throttle < 0 ? this.throttle * this.vMaxRev : 0;
    const rate = Math.abs(vTarget) > Math.abs(this.v) ? this.accel : this.brake;
    const dv = vTarget - this.v;
    this.v += Math.max(-rate * dt, Math.min(rate * dt, dv));
    if (this.throttle === 0 && Math.abs(this.v) < 0.02) this.v = 0;

    return stepKinematics(p, this.pose, this.v, this.steer, dt);
  }

  stop(): void {
    this.v = 0;
    this.throttle = 0;
  }
}
