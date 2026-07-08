import * as THREE from 'three';
import type { Pose, VehicleProfile } from '../types.ts';

export type ViewMode = 'cockpit' | 'chase' | 'top' | 'orbit';

/** Verwaltet die drei umschaltbaren Ansichten (Spec Abschnitt 11.2). */
export class CameraRig {
  mode: ViewMode = 'chase';
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private profile: VehicleProfile;
  private chasePos = new THREE.Vector3();
  private chaseLook = new THREE.Vector3();
  private topCenter = new THREE.Vector2();
  topZoom = 13; // halbe Sichthöhe in m (Draufsicht)
  private initialized = false;

  // Freie Ansicht (Orbit um das Fahrzeug)
  private orbitYaw = -Math.PI / 3;
  private orbitPitch = 0.55; // rad über Horizont
  private orbitDist = 16;
  private orbitTarget = new THREE.Vector3();

  constructor(profile: VehicleProfile, aspect: number) {
    this.profile = profile;
    this.persp = new THREE.PerspectiveCamera(68, aspect, 0.1, 300);
    this.persp.up.set(0, 0, 1);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.ortho.up.set(0, 1, 0);
    this.setAspect(aspect);
  }

  get active(): THREE.Camera {
    return this.mode === 'top' ? this.ortho : this.persp;
  }

  /** In der Ich-Perspektive wird die Außenhülle durch den Innenraum ersetzt. */
  get interiorActive(): boolean {
    return this.mode === 'cockpit';
  }

  /** Direkter Zugriff für WebXR (three steuert diese Kamera in VR). */
  get perspCamera(): THREE.PerspectiveCamera {
    return this.persp;
  }

  /** Freie Ansicht: Ziehen dreht um das Fahrzeug. dx/dy in Pixeln. */
  orbitDrag(dx: number, dy: number): void {
    this.orbitYaw -= dx * 0.006;
    this.orbitPitch = Math.min(1.45, Math.max(0.06, this.orbitPitch + dy * 0.005));
  }

  zoomOrbit(factor: number): void {
    this.orbitDist = Math.min(70, Math.max(4, this.orbitDist * factor));
  }

  setAspect(aspect: number): void {
    this.persp.aspect = aspect;
    this.persp.updateProjectionMatrix();
    this.updateOrthoFrustum(aspect);
  }

  private updateOrthoFrustum(aspect: number): void {
    this.ortho.left = -this.topZoom * aspect;
    this.ortho.right = this.topZoom * aspect;
    this.ortho.top = this.topZoom;
    this.ortho.bottom = -this.topZoom;
    this.ortho.updateProjectionMatrix();
  }

  zoomTop(factor: number, aspect: number): void {
    this.topZoom = Math.min(40, Math.max(5, this.topZoom * factor));
    this.updateOrthoFrustum(aspect);
  }

  panTop(dx: number, dy: number): void {
    this.topCenter.x += dx;
    this.topCenter.y += dy;
  }

  /** Draufsicht wieder auf das Fahrzeug zentrieren. */
  recenter(pose: Pose): void {
    this.topCenter.set(pose.x, pose.y);
  }

  update(pose: Pose, dt: number): void {
    const p = this.profile;
    const c = Math.cos(pose.theta);
    const s = Math.sin(pose.theta);

    if (this.mode === 'cockpit') {
      // Fahrerposition: vorn links, Augenhöhe ~2 m
      const ex = p.wheelbase + p.frontOverhang - 1.1;
      const ey = 0.55;
      this.persp.position.set(pose.x + ex * c - ey * s, pose.y + ex * s + ey * c, 1.95);
      const lx = ex + 8;
      this.persp.lookAt(pose.x + lx * c - ey * s, pose.y + lx * s + ey * c, 1.2);
      this.persp.fov = 75;
      this.persp.updateProjectionMatrix();
    } else if (this.mode === 'chase') {
      // Verfolger: schräg hinten oben, weich nachgeführt
      const back = -10.5;
      const target = new THREE.Vector3(pose.x + back * c, pose.y + back * s, 6.2);
      const look = new THREE.Vector3(pose.x + 2.5 * c, pose.y + 2.5 * s, 1.2);
      if (!this.initialized) {
        this.chasePos.copy(target);
        this.chaseLook.copy(look);
        this.initialized = true;
      }
      const k = 1 - Math.exp(-4.5 * dt);
      this.chasePos.lerp(target, k);
      this.chaseLook.lerp(look, k);
      this.persp.position.copy(this.chasePos);
      this.persp.lookAt(this.chaseLook);
      this.persp.fov = 62;
      this.persp.updateProjectionMatrix();
    } else if (this.mode === 'orbit') {
      // Freie Ansicht: Orbit um das Fahrzeug, Blickwinkel/Abstand per Geste
      const k = 1 - Math.exp(-5 * dt);
      this.orbitTarget.lerp(new THREE.Vector3(pose.x, pose.y, 1.4), k);
      const cp = Math.cos(this.orbitPitch);
      this.persp.position.set(
        this.orbitTarget.x + this.orbitDist * cp * Math.cos(this.orbitYaw),
        this.orbitTarget.y + this.orbitDist * cp * Math.sin(this.orbitYaw),
        this.orbitTarget.z + this.orbitDist * Math.sin(this.orbitPitch)
      );
      this.persp.lookAt(this.orbitTarget);
      this.persp.fov = 55;
      this.persp.updateProjectionMatrix();
    } else {
      // Draufsicht: folgt dem Fahrzeug weich, Norden oben
      const k = 1 - Math.exp(-3 * dt);
      this.topCenter.x += (pose.x - this.topCenter.x) * k * 0.4;
      this.topCenter.y += (pose.y - this.topCenter.y) * k * 0.4;
      this.ortho.position.set(this.topCenter.x, this.topCenter.y, 60);
      this.ortho.lookAt(this.topCenter.x, this.topCenter.y, 0);
    }
  }
}
