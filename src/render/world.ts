import * as THREE from 'three';
import type { BoxObstacle, PlanResult, Pose, SceneDef, VehicleProfile } from '../types.ts';
import { buildCamper, type CamperModel } from './camper.ts';
import {
  createAsphaltMaterial,
  createGrassMaterial,
  createObstacleMaterial,
  mapBoxUVsToMeters,
} from './textures.ts';

const COL_FWD = new THREE.Color(0x22c55e);
const COL_REV = new THREE.Color(0xf59e0b);
const COL_BAD = new THREE.Color(0xef4444);

/** Verwaltet die three.js-Szene: Boden, Hindernisse, Fahrzeug, Ideallinie. */
export class World {
  readonly scene = new THREE.Scene();
  /** Enthält die komplette Welt; wird in VR auf Y-up gedreht. */
  readonly root = new THREE.Group();
  readonly camper: CamperModel;
  readonly ghost: CamperModel;
  private profile: VehicleProfile;
  private obstacleGroup = new THREE.Group();
  private groundGroup = new THREE.Group();
  private obstacleMeshes = new Map<string, THREE.Mesh>();
  private pathLine: THREE.Line | null = null;
  private cuspGroup = new THREE.Group();
  private swingLines: THREE.Line[] = [];
  private contactMarkers = new THREE.Group();
  private collisionFlash: THREE.Mesh;
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private asphaltMat = createAsphaltMaterial();
  private grassMat = createGrassMaterial();

  constructor(profile: VehicleProfile) {
    this.profile = profile;
    this.scene.background = new THREE.Color(0xbfd4e0);
    this.scene.fog = new THREE.Fog(0xbfd4e0, 60, 140);

    this.scene.add(this.root);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x66757f, 0.9);
    this.root.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
    sun.position.set(18, 10, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -25;
    sun.shadow.camera.right = 25;
    sun.shadow.camera.top = 25;
    sun.shadow.camera.bottom = -25;
    sun.shadow.camera.far = 80;
    this.root.add(sun, sun.target);

    this.root.add(this.groundGroup, this.obstacleGroup, this.cuspGroup, this.contactMarkers);

    this.camper = buildCamper(profile, false);
    this.root.add(this.camper.group);
    this.ghost = buildCamper(profile, true);
    this.ghost.group.visible = false;
    this.root.add(this.ghost.group);

    // Schwenkkurven-Vorschau (4 Eckspuren)
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({
          color: i < 2 ? 0x38bdf8 : 0x94a3b8,
          transparent: true,
          opacity: i < 2 ? 0.85 : 0.55,
        })
      );
      line.frustumCulled = false;
      this.swingLines.push(line);
      this.root.add(line);
    }

    this.collisionFlash = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9 })
    );
    this.collisionFlash.visible = false;
    this.root.add(this.collisionFlash);
  }

  loadScene(def: SceneDef): void {
    this.groundGroup.clear();
    this.obstacleGroup.clear();
    this.obstacleMeshes.clear();
    this.clearPath();
    this.clearContacts();

    // Umgebender Boden (Wiese); 1 Kachel = 2,5 m
    this.grassMat.map?.repeat.set(160, 160);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), this.grassMat);
    outer.position.z = -0.02;
    outer.receiveShadow = true;
    this.groundGroup.add(outer);

    // Befahrbare Fläche (Asphalt); 1 Kachel = 2 m
    this.asphaltMat.map?.repeat.set(def.groundW / 2, def.groundH / 2);
    this.asphaltMat.bumpMap?.repeat.set(def.groundW / 2, def.groundH / 2);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(def.groundW, def.groundH),
      this.asphaltMat
    );
    ground.receiveShadow = true;
    this.groundGroup.add(ground);

    // Meter-Raster auf der Fläche
    const gridGeo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const hw = def.groundW / 2;
    const hh = def.groundH / 2;
    for (let x = -Math.floor(hw); x <= Math.floor(hw); x++) {
      verts.push(x, -hh, 0.005, x, hh, 0.005);
    }
    for (let y = -Math.floor(hh); y <= Math.floor(hh); y++) {
      verts.push(-hw, y, 0.005, hw, y, 0.005);
    }
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const grid = new THREE.LineSegments(
      gridGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12 })
    );
    this.groundGroup.add(grid);

    // Randmarkierung
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-hw, -hh, 0.01),
        new THREE.Vector3(hw, -hh, 0.01),
        new THREE.Vector3(hw, hh, 0.01),
        new THREE.Vector3(-hw, hh, 0.01),
      ]),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 })
    );
    this.groundGroup.add(border);

    for (const ob of def.obstacles) this.addObstacleMesh(ob);
  }

  addObstacleMesh(ob: BoxObstacle): void {
    const h = ob.zTop - ob.zBase;
    const geo = new THREE.BoxGeometry(ob.sx, ob.sy, h);
    mapBoxUVsToMeters(geo);
    const mesh = new THREE.Mesh(geo, createObstacleMaterial(ob.color ?? 0x8a7f70));
    mesh.position.set(ob.cx, ob.cy, ob.zBase + h / 2);
    mesh.rotation.z = ob.rot;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.obstacleId = ob.id;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.4 })
    );
    mesh.add(edges);
    this.obstacleGroup.add(mesh);
    this.obstacleMeshes.set(ob.id, mesh);
  }

  removeObstacleMesh(id: string): void {
    const m = this.obstacleMeshes.get(id);
    if (m) {
      this.obstacleGroup.remove(m);
      this.obstacleMeshes.delete(id);
    }
  }

  /** Liefert die Hindernis-ID unter dem Strahl, sonst null. */
  pickObstacle(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObjects(this.obstacleGroup.children, false);
    return hits.length > 0 ? ((hits[0].object.userData.obstacleId as string) ?? null) : null;
  }

  /** Schnittpunkt eines Strahls mit der Bodenebene. */
  intersectGround(raycaster: THREE.Raycaster): THREE.Vector3 | null {
    const v = new THREE.Vector3();
    return raycaster.ray.intersectPlane(this.groundPlane, v);
  }

  setVehiclePose(pose: Pose, steer: number, movedDist: number): void {
    this.camper.group.position.set(pose.x, pose.y, 0);
    this.camper.group.rotation.z = pose.theta;
    this.camper.setSteer(steer);
    this.camper.setWheelRoll(movedDist);
  }

  setGhostPose(pose: Pose | null): void {
    if (!pose) {
      this.ghost.group.visible = false;
      return;
    }
    this.ghost.group.visible = true;
    this.ghost.group.position.set(pose.x, pose.y, 0);
    this.ghost.group.rotation.z = pose.theta;
  }

  showPlan(plan: PlanResult, start: Pose): void {
    this.clearPath();
    const pts: THREE.Vector3[] = [new THREE.Vector3(start.x, start.y, 0.04)];
    const colors: number[] = [];
    const c0 = plan.collisionFree
      ? plan.points[0]?.dir === 1 ? COL_FWD : COL_REV
      : COL_BAD;
    colors.push(c0.r, c0.g, c0.b);
    for (const p of plan.points) {
      pts.push(new THREE.Vector3(p.x, p.y, 0.04));
      const c = plan.collisionFree ? (p.dir === 1 ? COL_FWD : COL_REV) : COL_BAD;
      colors.push(c.r, c.g, c.b);
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.pathLine = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 2 })
    );
    this.root.add(this.pathLine);

    // Gangwechsel-Marker
    for (const cusp of plan.cusps) {
      const marker = new THREE.Mesh(
        new THREE.ConeGeometry(0.22, 0.5, 10),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
      );
      marker.position.set(cusp.x, cusp.y, 0.25);
      marker.rotation.x = Math.PI / 2;
      this.cuspGroup.add(marker);
    }
  }

  clearPath(): void {
    if (this.pathLine) {
      this.root.remove(this.pathLine);
      this.pathLine.geometry.dispose();
      this.pathLine = null;
    }
    this.cuspGroup.clear();
  }

  /** Schwenkkurven der vier Eckpunkte beim aktuellen Lenkeinschlag. */
  updateSwingPreview(pose: Pose, steer: number, dir: 1 | -1, visible: boolean): void {
    const p = this.profile;
    const corners: [number, number][] = [
      [p.wheelbase + p.frontOverhang, p.width / 2],
      [p.wheelbase + p.frontOverhang, -p.width / 2],
      [-p.rearOverhang, p.width / 2],
      [-p.rearOverhang, -p.width / 2],
    ];
    const N = 32;
    const lookahead = 6; // m
    const cos = Math.cos(pose.theta);
    const sin = Math.sin(pose.theta);
    for (let i = 0; i < 4; i++) {
      const line = this.swingLines[i];
      line.visible = visible;
      if (!visible) continue;
      const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const [lx, ly] = corners[i];
      if (Math.abs(steer) < 0.02) {
        for (let k = 0; k < N; k++) {
          const s = (k / (N - 1)) * lookahead * dir;
          const wx = pose.x + (lx + s) * cos - ly * sin;
          const wy = pose.y + (lx + s) * sin + ly * cos;
          attr.setXYZ(k, wx, wy, 0.06);
        }
      } else {
        const R = p.wheelbase / Math.tan(steer); // signiert, ICR bei (0, R) lokal
        const dPhi = (lookahead / Math.abs(R)) * Math.sign(R) * dir;
        for (let k = 0; k < N; k++) {
          const phi = (k / (N - 1)) * dPhi;
          const cp = Math.cos(phi);
          const sp = Math.sin(phi);
          // Ecke um lokalen ICR (0, R) drehen
          const rx = lx - 0;
          const ry = ly - R;
          const nx = rx * cp - ry * sp;
          const ny = rx * sp + ry * cp + R;
          const wx = pose.x + nx * cos - ny * sin;
          const wy = pose.y + nx * sin + ny * cos;
          attr.setXYZ(k, wx, wy, 0.06);
        }
      }
      attr.needsUpdate = true;
    }
  }

  flashCollision(point: [number, number]): void {
    this.collisionFlash.visible = true;
    this.collisionFlash.position.set(point[0], point[1], 0.8);
    setTimeout(() => (this.collisionFlash.visible = false), 350);
  }

  addContactMarker(point: [number, number]): void {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.7 })
    );
    m.position.set(point[0], point[1], 0.5);
    this.contactMarkers.add(m);
  }

  clearContacts(): void {
    this.contactMarkers.clear();
  }
}
