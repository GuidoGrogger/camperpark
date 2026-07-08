import * as THREE from 'three';
import type { Pose, VehicleProfile } from './types.ts';
import type { DriveState } from './vehicle.ts';
import type { World } from './render/world.ts';

// WebXR-Objekte werden bewusst untypisiert behandelt (kein @types/webxr nötig).
/* eslint-disable @typescript-eslint/no-explicit-any */

export type VRSeat = 'driver' | 'free';

/**
 * VR-Modus für Meta Quest (Wolvic / Meta Quest Browser).
 * - Welt (Z-up) wird über world.root um -90° X gedreht (WebXR ist Y-up).
 * - Der "Dolly" trägt die Kamera: am Fahrersitz gekoppelt oder frei beweglich.
 * - Rechter Stick: Gas/Rückwärts (sitzend) bzw. Snap-Turn (frei).
 *   Linker Stick: Lenken (sitzend) bzw. Gehen (frei).
 *   A-Taste: Platz wechseln (Fahrersitz <-> frei), B-Taste: Sitzhöhe neu kalibrieren.
 */
export class VRMode {
  readonly dolly = new THREE.Group();
  seat: VRSeat = 'driver';
  onSessionEnd: (() => void) | null = null;
  onSeatChange: ((s: VRSeat) => void) | null = null;

  private renderer: THREE.WebGLRenderer;
  private world: World;
  private profile: VehicleProfile;
  private camera: THREE.PerspectiveCamera;
  private session: any = null;
  private eyeOffsetZ = 0.75; // Fahreraugenhöhe minus reale Kopfhöhe
  private calibrated = false;
  private freePos = new THREE.Vector3();
  private freeYaw = 0;
  private turnLatch = false;
  private moveLatch = false;
  private btnLatch = new Map<string, boolean>();

  constructor(
    renderer: THREE.WebGLRenderer,
    world: World,
    profile: VehicleProfile,
    camera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;
    this.world = world;
    this.profile = profile;
    this.camera = camera;
    world.root.add(this.dolly);
  }

  static async supported(): Promise<boolean> {
    const xr = (navigator as any).xr;
    if (!xr) return false;
    try {
      return await xr.isSessionSupported('immersive-vr');
    } catch {
      return false;
    }
  }

  get active(): boolean {
    return this.renderer.xr.isPresenting;
  }

  async enter(pose: Pose): Promise<void> {
    const xr = (navigator as any).xr;
    if (!xr) throw new Error('WebXR nicht verfügbar.');
    const session = await xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
    });
    this.session = session;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    await this.renderer.xr.setSession(session);
    // Welt von Z-up nach Y-up drehen, Kamera an den Dolly hängen
    this.world.root.rotation.x = -Math.PI / 2;
    this.dolly.add(this.camera);
    this.seat = 'driver';
    this.calibrated = false;
    this.freePos.set(pose.x - 2.5, pose.y - 3.5, 0);
    this.freeYaw = pose.theta;
    session.addEventListener('end', () => {
      this.world.root.rotation.x = 0;
      this.camera.removeFromParent();
      this.session = null;
      this.onSessionEnd?.();
    });
  }

  exit(): void {
    this.session?.end();
  }

  private edge(key: string, pressed: boolean, fn: () => void): void {
    const prev = this.btnLatch.get(key) ?? false;
    if (pressed && !prev) fn();
    this.btnLatch.set(key, pressed);
  }

  private headHeight(): number {
    // Kameraposition relativ zum Dolly = Pose im Referenzraum (Y = Höhe)
    return this.camera.position.y;
  }

  private toggleSeat(pose: Pose): void {
    if (this.seat === 'driver') {
      this.seat = 'free';
      // Aussteigen: links neben die Fahrertür stellen
      const c = Math.cos(pose.theta);
      const s = Math.sin(pose.theta);
      const ex = this.profile.wheelbase + this.profile.frontOverhang - 1.1;
      const ey = this.profile.width / 2 + 1.2;
      this.freePos.set(pose.x + ex * c - ey * s, pose.y + ex * s + ey * c, 0);
      this.freeYaw = pose.theta;
    } else {
      this.seat = 'driver';
      this.calibrated = false;
    }
    this.onSeatChange?.(this.seat);
  }

  /** Pro Frame: Controller auswerten, Dolly positionieren, Fahreingaben setzen. */
  update(drive: DriveState, pose: Pose, maxSteer: number): void {
    if (!this.active || !this.session) return;

    let steerAxis = 0;
    let throttleAxis = 0;
    let moveX = 0;
    let moveY = 0;
    let turnAxis = 0;
    for (const src of this.session.inputSources ?? []) {
      const gp = src.gamepad;
      if (!gp) continue;
      const sx = gp.axes[2] ?? gp.axes[0] ?? 0;
      const sy = gp.axes[3] ?? gp.axes[1] ?? 0;
      if (src.handedness === 'left') {
        steerAxis = sx;
        moveX = sx;
        moveY = sy;
        this.edge('X', !!gp.buttons[4]?.pressed, () => this.toggleSeat(pose));
        this.edge('Y', !!gp.buttons[5]?.pressed, () => (this.calibrated = false));
      } else if (src.handedness === 'right') {
        throttleAxis = -sy;
        turnAxis = sx;
        this.edge('A', !!gp.buttons[4]?.pressed, () => this.toggleSeat(pose));
        this.edge('B', !!gp.buttons[5]?.pressed, () => (this.calibrated = false));
      }
    }
    const dead = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);

    if (this.seat === 'driver') {
      drive.steerTarget = -dead(steerAxis) * maxSteer;
      drive.throttle = dead(throttleAxis);

      if (!this.calibrated) {
        const h = this.headHeight();
        if (h > 0.3) {
          this.eyeOffsetZ = 1.95 - h; // Fahreraugenhöhe im T660 ~1,95 m
          this.calibrated = true;
        }
      }
      const ex = this.profile.wheelbase + this.profile.frontOverhang - 1.15;
      const ey = 0.55; // Fahrersitz links
      const c = Math.cos(pose.theta);
      const s = Math.sin(pose.theta);
      this.dolly.position.set(
        pose.x + ex * c - ey * s,
        pose.y + ex * s + ey * c,
        this.eyeOffsetZ
      );
      this.setDollyYaw(pose.theta);
    } else {
      drive.throttle = 0;
      drive.steerTarget = drive.steer;

      // Snap-Turn (rechter Stick X)
      const t = Math.abs(turnAxis) > 0.6 ? Math.sign(turnAxis) : 0;
      if (t !== 0 && !this.turnLatch) {
        this.freeYaw -= t * (Math.PI / 6);
        this.turnLatch = true;
      } else if (t === 0) {
        this.turnLatch = false;
      }

      // Schrittweise Fortbewegung (Komfort, wie Snap-Turn): kurzer
      // Stick-Ausschlag = ein Sprung, keine kontinuierliche Bewegung.
      const mx = dead(moveX);
      const my = dead(moveY);
      const mag = Math.hypot(mx, my);
      if (mag > 0.6 && !this.moveLatch) {
        this.moveLatch = true;
        const dirRender = new THREE.Vector3();
        this.camera.getWorldDirection(dirRender);
        const qInv = this.world.root.quaternion.clone().invert();
        const dirWorld = dirRender.applyQuaternion(qInv);
        const yaw = Math.atan2(dirWorld.y, dirWorld.x);
        const STEP = 1.5; // m pro Sprung
        const fwd = (-my / mag) * STEP;
        const strafe = (mx / mag) * STEP;
        this.freePos.x += fwd * Math.cos(yaw) + strafe * Math.sin(yaw);
        this.freePos.y += fwd * Math.sin(yaw) - strafe * Math.cos(yaw);
      } else if (mag < 0.3) {
        this.moveLatch = false;
      }
      this.dolly.position.set(this.freePos.x, this.freePos.y, 0);
      this.setDollyYaw(this.freeYaw);
    }
  }

  /** Dolly-Rotation: Referenzraum (Y-up, Blick -Z) -> Welt (Z-up, Blick +X bei yaw). */
  private setDollyYaw(yaw: number): void {
    const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw - Math.PI / 2);
    this.dolly.quaternion.multiplyQuaternions(qz, qx);
  }
}
