import './style.css';
import * as THREE from 'three';
import type {
  BoxObstacle, PlanRequest, PlanResponse, PlanResult, Pose, SceneDef, SerializedGrid, VehicleProfile,
} from './types.ts';
import { DriveState, T660, maxSteerRad, normAngle } from './vehicle.ts';
import { buildGrid, minClearance, poseCollides } from './occupancy.ts';
import { presetScenes, newObstacleId } from './scenes.ts';
import { World } from './render/world.ts';
import { CameraRig, type ViewMode } from './render/cameras.ts';
import { MirrorSystem } from './render/mirrors.ts';
import { ParkBeeper } from './audio.ts';
import { deleteScene, listScenes, loadProfile, saveProfile, saveScene } from './store.ts';
import { detectCapabilities, renderScanInfo } from './capture/capabilities.ts';
import { EnvironmentScanner, convertScanToScene } from './capture/xrScan.ts';
import { VRMode } from './vr.ts';

type Mode = 'drive' | 'goal' | 'edit' | 'follow';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} fehlt`);
  return el;
}

class App {
  profile: VehicleProfile = T660;
  scene: SceneDef;
  grid: SerializedGrid;
  drive: DriveState;
  world: World;
  rig: CameraRig;
  beeper = new ParkBeeper();
  renderer: THREE.WebGLRenderer;
  raycaster = new THREE.Raycaster();
  worker: Worker;
  mirrors: MirrorSystem;
  vr: VRMode;
  scanner: EnvironmentScanner;

  mode: Mode = 'drive';
  goal: Pose | null = null;
  plan: PlanResult | null = null;
  planStart: Pose | null = null;
  planning = false;
  reqId = 0;

  // Abfahren
  followS = 0;
  followPauseUntil = 0;
  cum: number[] = [];
  cuspS: number[] = [];

  // Zieleingabe / Editor
  dragStart: THREE.Vector3 | null = null;
  editPreview: THREE.Mesh | null = null;
  pendingBox: { cx: number; cy: number; sx: number; sy: number } | null = null;

  // Draufsicht-Gesten
  pointers = new Map<number, { x: number; y: number }>();
  lastPinch = 0;

  contacts: { time: string; x: number; y: number }[] = [];
  lastT = 0;
  msgTimer = 0;

  constructor(profile: VehicleProfile) {
    this.profile = profile;
    this.scene = presetScenes()[0];
    this.grid = buildGrid(this.scene, profile.height);
    this.drive = new DriveState(this.scene.start);

    const canvas = $('gl') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0); // AR-Passthrough beim Scan
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.xr.enabled = true;

    this.world = new World(profile);
    this.rig = new CameraRig(profile, innerWidth / innerHeight);
    this.world.loadScene(this.scene);
    this.mirrors = new MirrorSystem(this.world.camper);
    this.vr = new VRMode(this.renderer, this.world, profile, this.rig.perspCamera);
    this.scanner = new EnvironmentScanner(this.renderer);

    this.worker = new Worker(new URL('./planner/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<PlanResponse>) => this.onPlanMessage(ev.data);

    this.applyScene(this.scene);
    this.wireUi(canvas);
    this.maybeShowIntro();
    this.resize();
    addEventListener('resize', () => this.resize());

    // setAnimationLoop statt requestAnimationFrame: nötig für WebXR
    this.renderer.setAnimationLoop((t: number, frame?: unknown) => this.loop(t, frame));
  }

  // ---------- Szenen ----------

  applyScene(def: SceneDef): void {
    this.scene = structuredClone(def);
    this.grid = buildGrid(this.scene, this.profile.height);
    this.drive = new DriveState(this.scene.start);
    this.world.loadScene(this.scene);
    this.plan = null;
    this.planStart = null;
    this.world.clearPath();
    this.goal = this.scene.suggestedGoal ? { ...this.scene.suggestedGoal } : null;
    this.world.setGhostPose(this.goal);
    this.rig.recenter(this.scene.start);
    this.setMode('drive');
    this.updateActionButtons();
    this.toast(`Szene „${this.scene.name}" geladen`, 2200);
  }

  rebuildGrid(): void {
    this.grid = buildGrid(this.scene, this.profile.height);
    this.plan = null;
    this.planStart = null;
    this.world.clearPath();
    this.updateActionButtons();
  }

  // ---------- Einführung ----------

  private static readonly INTRO_SEEN_KEY = 'camperpark.introSeen';

  maybeShowIntro(): void {
    let seen = false;
    try {
      seen = localStorage.getItem(App.INTRO_SEEN_KEY) === '1';
    } catch {
      // localStorage nicht verfügbar -> Einführung trotzdem zeigen
    }
    if (!seen) this.showIntro();
  }

  showIntro(): void {
    $('intro').classList.remove('hidden');
  }

  closeIntro(): void {
    $('intro').classList.add('hidden');
    try {
      localStorage.setItem(App.INTRO_SEEN_KEY, '1');
    } catch {
      // ignorieren, wenn Speichern nicht möglich ist
    }
  }

  // ---------- Modus & UI ----------

  setMode(m: Mode): void {
    if (this.mode === 'edit' && m !== 'edit') this.cancelEditPreview();
    this.mode = m;
    $('btnGoal').classList.toggle('active', m === 'goal');
    $('btnEdit').classList.toggle('active', m === 'edit');
    const followBtn = $('btnFollow');
    followBtn.textContent = m === 'follow' ? '⏹ Stopp' : '▶ Abfahren';
    const hint = $('hint');
    if (m === 'goal') {
      this.switchView('top');
      hint.textContent = 'Auf den Boden tippen: Position. Ziehen: Richtung.';
      hint.classList.remove('hidden');
    } else if (m === 'edit') {
      this.switchView('top');
      hint.textContent = 'Ziehen: neues Hindernis. Auf Hindernis tippen: löschen.';
      hint.classList.remove('hidden');
    } else {
      hint.classList.add('hidden');
    }
  }

  switchView(v: ViewMode): void {
    if (this.rig.mode === v) return;
    const canvas = $('gl');
    canvas.style.opacity = '0';
    setTimeout(() => {
      this.rig.mode = v;
      this.rig.recenter(this.drive.pose);
      canvas.style.opacity = '1';
    }, 160);
    document.querySelectorAll('#viewSwitch .chip').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.view === v);
    });
  }

  toast(text: string, ms = 3000, error = false): void {
    const el = $('msg');
    el.textContent = text;
    el.classList.remove('hidden');
    el.classList.toggle('error', error);
    clearTimeout(this.msgTimer);
    this.msgTimer = window.setTimeout(() => el.classList.add('hidden'), ms);
  }

  updateActionButtons(): void {
    ($('btnPlan') as HTMLButtonElement).disabled = !this.goal || this.planning;
    const followOk =
      !!this.plan && this.plan.collisionFree && !!this.planStart &&
      Math.hypot(this.drive.pose.x - this.planStart.x, this.drive.pose.y - this.planStart.y) < 0.5;
    ($('btnFollow') as HTMLButtonElement).disabled = !followOk && this.mode !== 'follow';
  }

  // ---------- Planung ----------

  requestPlan(): void {
    if (!this.goal || this.planning) return;
    this.planning = true;
    this.reqId++;
    this.plan = null;
    this.world.clearPath();
    this.updateActionButtons();
    this.toast('Berechne Ideallinie …', 60000);
    const req: PlanRequest = {
      type: 'plan',
      reqId: this.reqId,
      start: { ...this.drive.pose },
      goal: { ...this.goal },
      profile: this.profile,
      grid: this.grid,
      safetyMargin: 0.08,
    };
    this.worker.postMessage(req);
  }

  onPlanMessage(msg: PlanResponse): void {
    if (msg.reqId !== this.reqId) return;
    if (msg.type === 'progress') {
      $('msg').textContent = `Berechne Ideallinie … (${msg.expansions.toLocaleString('de-DE')} Knoten)`;
      return;
    }
    this.planning = false;
    if (msg.type === 'result') {
      this.plan = msg.result;
      this.planStart = { ...this.drive.pose };
      this.buildFollowTables();
      this.world.showPlan(msg.result, this.planStart);
      this.toast(
        `Ideallinie: ${msg.result.lengthM.toFixed(1).replace('.', ',')} m, ` +
        `${msg.result.cusps.length}× Gangwechsel (${(msg.result.timeMs / 1000).toFixed(1).replace('.', ',')} s)`,
        3500
      );
    } else {
      if (msg.fallback) {
        this.plan = null;
        this.world.showPlan(msg.fallback, this.drive.pose);
      }
      this.toast(msg.message, 6000, true);
    }
    this.updateActionButtons();
  }

  buildFollowTables(): void {
    if (!this.plan || !this.planStart) return;
    const pts = this.plan.points;
    this.cum = [];
    let s = 0;
    let px = this.planStart.x, py = this.planStart.y;
    for (const p of pts) {
      s += Math.hypot(p.x - px, p.y - py);
      this.cum.push(s);
      px = p.x; py = p.y;
    }
    this.cuspS = [];
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].dir !== pts[i - 1].dir) this.cuspS.push(this.cum[i - 1]);
    }
  }

  startFollow(): void {
    if (!this.plan || !this.plan.collisionFree) return;
    this.followS = 0;
    this.followPauseUntil = 0;
    this.drive.stop();
    this.setMode('follow');
    this.updateActionButtons();
  }

  stepFollow(dt: number, now: number): void {
    const plan = this.plan;
    if (!plan || plan.points.length === 0) {
      this.setMode('drive');
      return;
    }
    const total = this.cum[this.cum.length - 1];
    if (now < this.followPauseUntil) return;

    // Geschwindigkeit: sanft, bremst vor Gangwechsel und Ziel
    let dStop = total - this.followS;
    for (const cs of this.cuspS) {
      if (cs > this.followS + 0.01) {
        dStop = Math.min(dStop, cs - this.followS);
        break;
      }
    }
    const v = Math.min(1.5, 0.25 + Math.sqrt(Math.max(0, 1.1 * dStop)));
    const prevS = this.followS;
    this.followS = Math.min(total, this.followS + v * dt);

    // Gangwechsel überfahren? -> exakt anhalten und pausieren
    for (const cs of this.cuspS) {
      if (prevS < cs && this.followS >= cs) {
        this.followS = cs;
        this.followPauseUntil = now + 0.7;
        break;
      }
    }

    // Pose interpolieren
    const pts = plan.points;
    let i = this.cum.findIndex((c) => c >= this.followS);
    if (i < 0) i = pts.length - 1;
    const p1 = pts[i];
    const c1 = this.cum[i];
    const c0 = i > 0 ? this.cum[i - 1] : 0;
    const p0 = i > 0 ? pts[i - 1] : { ...this.planStart!, dir: p1.dir, steer: p1.steer };
    const t = c1 > c0 ? (this.followS - c0) / (c1 - c0) : 1;
    const dTheta = normAngle(p1.theta - p0.theta);
    const pose: Pose = {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
      theta: normAngle(p0.theta + dTheta * t),
    };
    const moved = this.followS - prevS;
    this.drive.pose = pose;
    this.drive.steer = p1.steer;
    this.drive.v = v * p1.dir;
    (document.getElementById('steer') as HTMLInputElement).value =
      String(Math.round((-p1.steer / maxSteerRad(this.profile)) * 100));
    this.world.setVehiclePose(pose, p1.steer, moved * p1.dir);

    if (this.followS >= total) {
      this.drive.stop();
      this.setMode('drive');
      this.toast('Ziel erreicht ✅', 2500);
      this.updateActionButtons();
    }
  }

  // ---------- Fahr-Schleife ----------

  loop(tMs: number, xrFrame?: unknown): void {
    const now = tMs / 1000;
    const dt = Math.min(0.05, this.lastT ? now - this.lastT : 0.016);
    this.lastT = now;

    // Scan-Modus: nur Rohdaten sammeln und Feedback-Overlay rendern
    if (this.scanner.active) {
      this.scanner.onFrame(xrFrame, now);
      this.renderer.render(this.scanner.overlayScene, this.rig.perspCamera);
      return;
    }

    // VR: Controller lesen (setzt Gas/Lenkung), Dolly nachführen
    if (this.vr.active) {
      this.vr.update(this.drive, this.drive.pose, maxSteerRad(this.profile));
    }

    if (this.mode === 'follow') {
      this.stepFollow(dt, now);
    } else {
      const prev = { ...this.drive.pose };
      const cand = this.drive.step(this.profile, dt);
      const moving = Math.abs(this.drive.v) > 1e-4;
      if (moving) {
        if (poseCollides(this.grid, this.profile, cand, 0)) {
          // Kontakt: Bewegung zurücknehmen, warnen (Spec 9.2)
          const info = minClearance(this.grid, this.profile, cand);
          this.drive.pose = prev;
          this.drive.stop();
          this.onCollision(info.point);
        } else {
          this.drive.pose = cand;
        }
      }
      const movedDist = Math.hypot(this.drive.pose.x - prev.x, this.drive.pose.y - prev.y);
      this.world.setVehiclePose(this.drive.pose, this.drive.steer, movedDist * Math.sign(this.drive.v || 1));
    }

    // Abstand & Warnungen
    const clr = minClearance(this.grid, this.profile, this.drive.pose);
    this.beeper.update(clr.min, now);
    this.updateHud(clr.min);

    // Innenraum in Ich-Perspektive (Desktop-Cockpit oder VR-Fahrersitz)
    const interiorOn =
      (this.vr.active && this.vr.seat === 'driver') ||
      (!this.vr.active && this.rig.interiorActive);
    this.world.camper.setInterior(interiorOn);

    // Schwenkkurven in Verfolger/Draufsicht/Frei
    const dir: 1 | -1 = this.drive.v < -0.01 ? -1 : this.drive.throttle < 0 ? -1 : 1;
    this.world.updateSwingPreview(
      this.drive.pose, this.drive.steer, dir,
      !interiorOn && this.mode !== 'follow'
    );

    if (!this.vr.active) this.rig.update(this.drive.pose, dt);
    if (interiorOn) {
      this.mirrors.render(this.renderer, this.world.scene, this.world.camper, true);
    }
    const cam = this.vr.active ? this.rig.perspCamera : this.rig.active;
    this.renderer.render(this.world.scene, cam);

    // Desktop-Cockpit: Außenspiegel als Bild-in-Bild oben links/rechts
    if (interiorOn && !this.vr.active) {
      this.mirrors.renderPiP(this.renderer, innerWidth, innerHeight);
    }
  }

  onCollision(point: [number, number]): void {
    this.beeper.collision();
    this.world.flashCollision(point);
    this.world.addContactMarker(point);
    this.contacts.push({
      time: new Date().toLocaleTimeString('de-DE'),
      x: point[0], y: point[1],
    });
    const v = $('vignette');
    v.classList.add('flash');
    setTimeout(() => v.classList.remove('flash'), 300);
  }

  updateHud(minDist: number): void {
    const gear = this.drive.v > 0.05 ? 'D' : this.drive.v < -0.05 ? 'R' : 'N';
    $('stGear').textContent = gear;
    $('stSpeed').textContent = `${(Math.abs(this.drive.v) * 3.6).toFixed(1).replace('.', ',')} km/h`;
    const deg = (this.drive.steer * 180) / Math.PI;
    $('stSteer').textContent = `${deg > 0 ? 'L' : deg < 0 ? 'R' : ''} ${Math.abs(deg).toFixed(0)}°`;
    const distEl = $('stDist');
    if (!Number.isFinite(minDist) || minDist > 9.9) {
      distEl.textContent = '> 10 m';
      distEl.className = 'stat ok';
    } else {
      distEl.textContent = `${minDist.toFixed(2).replace('.', ',')} m`;
      distEl.className = `stat ${minDist < 0.35 ? 'bad' : minDist < 1.0 ? 'warn' : 'ok'}`;
    }
  }

  resize(): void {
    this.renderer.setSize(innerWidth, innerHeight);
    this.rig.setAspect(innerWidth / innerHeight);
  }

  // ---------- Eingaben ----------

  private screenRay(ev: PointerEvent): THREE.Raycaster {
    const x = (ev.clientX / innerWidth) * 2 - 1;
    const y = -(ev.clientY / innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.rig.active);
    return this.raycaster;
  }

  wireUi(canvas: HTMLCanvasElement): void {
    // Erste Geste entsperrt Audio
    addEventListener('pointerdown', () => this.beeper.unlock(), { once: true });

    // Ansichten
    document.querySelectorAll('#viewSwitch .chip').forEach((b) => {
      b.addEventListener('click', () => this.switchView((b as HTMLElement).dataset.view as ViewMode));
    });

    // Pedale
    const bindPedal = (id: string, throttle: number) => {
      const el = $(id);
      const press = (ev: PointerEvent) => {
        ev.preventDefault();
        el.setPointerCapture(ev.pointerId);
        el.classList.add('pressed');
        if (this.mode === 'follow') this.setMode('drive');
        this.drive.throttle = throttle;
      };
      const release = () => {
        el.classList.remove('pressed');
        this.drive.throttle = 0;
      };
      el.addEventListener('pointerdown', press);
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    };
    bindPedal('pedalFwd', 1);
    bindPedal('pedalRev', -1);

    // Lenkung
    const steer = $('steer') as HTMLInputElement;
    steer.addEventListener('input', () => {
      this.drive.steerTarget = -(Number(steer.value) / 100) * maxSteerRad(this.profile);
    });
    $('steerCenter').addEventListener('click', () => {
      steer.value = '0';
      this.drive.steerTarget = 0;
    });

    // Tastatur (Desktop)
    const keys = new Set<string>();
    window.addEventListener('keydown', (ev) => {
      if (ev.repeat) return;
      keys.add(ev.key);
      if (ev.key === 'ArrowUp') this.drive.throttle = 1;
      if (ev.key === 'ArrowDown') this.drive.throttle = -1;
      if (ev.key === ' ') this.drive.stop();
      if (ev.key === 'v') {
        const order: ViewMode[] = ['chase', 'top', 'orbit', 'cockpit'];
        this.switchView(order[(order.indexOf(this.rig.mode) + 1) % order.length]);
      }
    });
    window.addEventListener('keyup', (ev) => {
      keys.delete(ev.key);
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        this.drive.throttle = keys.has('ArrowUp') ? 1 : keys.has('ArrowDown') ? -1 : 0;
      }
    });
    setInterval(() => {
      // Lenken über Pfeiltasten: kontinuierlich, Anzeige synchron halten
      const st = maxSteerRad(this.profile);
      if (keys.has('ArrowLeft')) this.drive.steerTarget = Math.min(st, this.drive.steerTarget + 0.045);
      if (keys.has('ArrowRight')) this.drive.steerTarget = Math.max(-st, this.drive.steerTarget - 0.045);
      if (keys.has('ArrowLeft') || keys.has('ArrowRight')) {
        steer.value = String(Math.round((-this.drive.steerTarget / st) * 100));
      }
    }, 50);

    // Aktionen
    $('btnGoal').addEventListener('click', () => {
      this.setMode(this.mode === 'goal' ? 'drive' : 'goal');
    });
    $('btnPlan').addEventListener('click', () => this.requestPlan());
    $('btnFollow').addEventListener('click', () => {
      if (this.mode === 'follow') {
        this.drive.stop();
        this.setMode('drive');
      } else {
        this.startFollow();
      }
    });
    $('btnEdit').addEventListener('click', () => {
      this.setMode(this.mode === 'edit' ? 'drive' : 'edit');
    });
    $('btnReset').addEventListener('click', () => {
      this.drive = new DriveState(this.scene.start);
      (document.getElementById('steer') as HTMLInputElement).value = '0';
      this.world.clearContacts();
      this.contacts = [];
      this.setMode('drive');
      this.rig.recenter(this.scene.start);
      this.updateActionButtons();
    });

    $('btnSound').addEventListener('click', () => {
      this.beeper.enabled = !this.beeper.enabled;
      $('btnSound').textContent = this.beeper.enabled ? '🔊' : '🔇';
    });

    // Canvas-Zeiger: Ziel setzen, Editor, Draufsicht-Gesten
    canvas.addEventListener('pointerdown', (ev) => this.onCanvasDown(ev));
    canvas.addEventListener('pointermove', (ev) => this.onCanvasMove(ev));
    canvas.addEventListener('pointerup', (ev) => this.onCanvasUp(ev));
    canvas.addEventListener('pointercancel', (ev) => {
      this.pointers.delete(ev.pointerId);
    });
    canvas.addEventListener(
      'wheel',
      (ev) => {
        if (this.rig.mode === 'top') {
          this.rig.zoomTop(ev.deltaY > 0 ? 1.1 : 0.9, innerWidth / innerHeight);
        } else if (this.rig.mode === 'orbit') {
          this.rig.zoomOrbit(ev.deltaY > 0 ? 1.1 : 0.9);
        }
      },
      { passive: true }
    );

    // VR-Modus (Meta Quest)
    void VRMode.supported().then((ok) => {
      if (ok) $('btnVr').classList.remove('hidden');
    });
    $('btnVr').addEventListener('click', () => {
      this.vr.enter(this.drive.pose).catch((e: unknown) => {
        this.toast(`VR-Start fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`, 6000, true);
      });
    });
    this.vr.onSessionEnd = () => {
      this.drive.stop();
      this.toast('VR-Sitzung beendet', 2000);
    };

    // Umgebungs-Scan (Quest, Plane-/Mesh-Detection)
    void EnvironmentScanner.supported().then((mode) => {
      if (mode) ($('btnScan') as HTMLButtonElement).disabled = false;
    });
    $('btnScan').addEventListener('click', () => void this.runScan());

    // Höhen-Dialog
    $('obOk').addEventListener('click', () => this.confirmObstacle());
    $('obCancel').addEventListener('click', () => {
      this.pendingBox = null;
      this.cancelEditPreview();
      $('heightDialog').classList.add('hidden');
    });

    // Menü
    $('btnMenu').addEventListener('click', () => {
      this.refreshMenu();
      $('menu').classList.remove('hidden');
    });
    $('btnCloseMenu').addEventListener('click', () => $('menu').classList.add('hidden'));
    $('btnIntroStart').addEventListener('click', () => this.closeIntro());
    $('btnShowIntro').addEventListener('click', () => {
      $('menu').classList.add('hidden');
      this.showIntro();
    });
    $('btnSaveScene').addEventListener('click', () => void this.saveCurrentScene());
    $('btnSaveProfile').addEventListener('click', () => void this.saveProfileFromForm());

    this.buildProfileForm();
    void detectCapabilities().then((caps) => {
      $('scanInfo').innerHTML = renderScanInfo(caps);
    });
  }

  onCanvasDown(ev: PointerEvent): void {
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
      return;
    }
    const ray = this.screenRay(ev);
    if (this.mode === 'goal') {
      const pt = this.world.intersectGround(ray);
      if (pt) {
        this.goal = { x: pt.x, y: pt.y, theta: this.goal?.theta ?? this.drive.pose.theta };
        this.dragStart = pt;
        this.world.setGhostPose(this.goal);
      }
    } else if (this.mode === 'edit') {
      const hitId = this.world.pickObstacle(ray);
      if (hitId) {
        this.scene.obstacles = this.scene.obstacles.filter((o) => o.id !== hitId);
        this.world.removeObstacleMesh(hitId);
        this.rebuildGrid();
        this.toast('Hindernis gelöscht', 1500);
        return;
      }
      const pt = this.world.intersectGround(ray);
      if (pt) this.dragStart = pt;
    }
  }

  onCanvasMove(ev: PointerEvent): void {
    const prev = this.pointers.get(ev.pointerId);
    if (prev) this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    // Pinch-Zoom in Draufsicht und freier Ansicht
    if (this.pointers.size === 2 && (this.rig.mode === 'top' || this.rig.mode === 'orbit')) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.lastPinch > 0 && d > 0) {
        if (this.rig.mode === 'top') this.rig.zoomTop(this.lastPinch / d, innerWidth / innerHeight);
        else this.rig.zoomOrbit(this.lastPinch / d);
      }
      this.lastPinch = d;
      return;
    }

    if (this.mode === 'goal' && this.dragStart && this.goal) {
      const pt = this.world.intersectGround(this.screenRay(ev));
      if (pt) {
        const dx = pt.x - this.dragStart.x;
        const dy = pt.y - this.dragStart.y;
        if (Math.hypot(dx, dy) > 0.6) this.goal.theta = Math.atan2(dy, dx);
        this.world.setGhostPose(this.goal);
      }
    } else if (this.mode === 'edit' && this.dragStart) {
      const pt = this.world.intersectGround(this.screenRay(ev));
      if (pt) this.updateEditPreview(this.dragStart, pt);
    } else if (this.mode === 'drive' && this.rig.mode === 'top' && prev && this.pointers.size === 1) {
      // Karte verschieben
      const scale = (2 * this.rig.topZoom) / innerHeight;
      this.rig.panTop(-(ev.clientX - prev.x) * scale, (ev.clientY - prev.y) * scale);
    } else if (this.mode === 'drive' && this.rig.mode === 'orbit' && prev && this.pointers.size === 1) {
      // Freie Ansicht drehen
      this.rig.orbitDrag(ev.clientX - prev.x, ev.clientY - prev.y);
    }
  }

  onCanvasUp(ev: PointerEvent): void {
    this.pointers.delete(ev.pointerId);
    if (this.mode === 'goal' && this.dragStart && this.goal) {
      this.dragStart = null;
      if (poseCollides(this.grid, this.profile, this.goal, 0.05)) {
        this.toast('Zielpose kollidiert – bitte anpassen.', 3000, true);
      } else {
        this.setMode('drive');
        this.toast('Ziel gesetzt. 🧭 Ideallinie berechnen?', 2500);
      }
      this.plan = null;
      this.world.clearPath();
      this.updateActionButtons();
    } else if (this.mode === 'edit' && this.dragStart) {
      const pt = this.world.intersectGround(this.screenRay(ev));
      this.dragStart && pt && this.finishEditBox(this.dragStart, pt);
      this.dragStart = null;
    }
  }

  // ---------- Umgebungs-Scan (Quest) ----------

  async runScan(): Promise<void> {
    if (this.vr.active) this.vr.exit();
    $('menu').classList.add('hidden');
    this.drive.stop();
    try {
      const data = await this.scanner.run((s) => this.toast(s, 10000));
      this.toast('Scan wird ausgewertet …', 5000);
      const { scene, warnings } = convertScanToScene(data.planes, data.meshes, this.profile);
      await saveScene(scene);
      this.applyScene(scene);
      const warn = warnings.length ? ` – ${warnings.join(' ')}` : '';
      this.toast(
        `Scan übernommen: ${scene.obstacles.length} Hindernisse, ` +
        `${scene.groundW.toFixed(0)} × ${scene.groundH.toFixed(0)} m${warn}`,
        9000
      );
    } catch (e) {
      this.toast(e instanceof Error ? e.message : String(e), 10000, true);
    }
  }

  // ---------- Hindernis-Editor ----------

  updateEditPreview(a: THREE.Vector3, b: THREE.Vector3): void {
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const sx = Math.max(0.1, Math.abs(b.x - a.x));
    const sy = Math.max(0.1, Math.abs(b.y - a.y));
    if (!this.editPreview) {
      this.editPreview = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 0.6),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.4 })
      );
      this.world.root.add(this.editPreview);
    }
    this.editPreview.scale.set(sx, sy, 1);
    this.editPreview.position.set(cx, cy, 0.3);
  }

  cancelEditPreview(): void {
    if (this.editPreview) {
      this.world.root.remove(this.editPreview);
      this.editPreview = null;
    }
  }

  finishEditBox(a: THREE.Vector3, b: THREE.Vector3): void {
    const sx = Math.abs(b.x - a.x);
    const sy = Math.abs(b.y - a.y);
    if (sx < 0.25 || sy < 0.25) {
      this.cancelEditPreview();
      return;
    }
    this.pendingBox = { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, sx, sy };
    $('heightDialog').classList.remove('hidden');
  }

  confirmObstacle(): void {
    $('heightDialog').classList.add('hidden');
    this.cancelEditPreview();
    if (!this.pendingBox) return;
    const h = Number(($('obHeight') as HTMLInputElement).value) || 2.0;
    const base = Number(($('obBase') as HTMLInputElement).value) || 0;
    const ob: BoxObstacle = {
      id: newObstacleId(),
      ...this.pendingBox,
      rot: 0,
      zBase: base,
      zTop: base + h,
      color: 0x7a8896,
      label: 'Manuell',
    };
    this.pendingBox = null;
    this.scene.obstacles.push(ob);
    this.world.addObstacleMesh(ob);
    this.rebuildGrid();
    this.toast(`Hindernis ${ob.sx.toFixed(1)} × ${ob.sy.toFixed(1)} m, Höhe ${h.toFixed(1)} m`, 2500);
  }

  // ---------- Menü ----------

  async refreshMenu(): Promise<void> {
    const list = $('sceneList');
    list.innerHTML = '';
    const saved = await listScenes().catch(() => [] as SceneDef[]);
    const mk = (def: SceneDef, deletable: boolean) => {
      const row = document.createElement('div');
      row.className = 'sceneItem';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = def.name + (def.preset ? ' (Vorlage)' : '');
      const load = document.createElement('button');
      load.className = 'act';
      load.textContent = 'Laden';
      load.addEventListener('click', () => {
        this.applyScene(def);
        $('menu').classList.add('hidden');
      });
      row.append(name, load);
      if (deletable) {
        const del = document.createElement('button');
        del.className = 'act';
        del.textContent = '🗑';
        del.addEventListener('click', async () => {
          await deleteScene(def.id);
          void this.refreshMenu();
        });
        row.append(del);
      }
      list.append(row);
    };
    for (const p of presetScenes()) mk(p, false);
    for (const s of saved) mk(s, true);

    const log = $('contactLog');
    if (this.contacts.length === 0) {
      log.innerHTML = '<em>Keine Kontakte.</em>';
    } else {
      log.innerHTML = this.contacts
        .map((c) => `⚠️ ${c.time} — bei x=${c.x.toFixed(1)} m, y=${c.y.toFixed(1)} m`)
        .join('<br>');
    }
  }

  async saveCurrentScene(): Promise<void> {
    const name = prompt('Name der Szene:', this.scene.name);
    if (!name) return;
    const def: SceneDef = {
      ...structuredClone(this.scene),
      id: `user-${Date.now()}`,
      name,
      preset: false,
      createdAt: new Date().toISOString(),
      start: { ...this.drive.pose },
      suggestedGoal: this.goal ? { ...this.goal } : undefined,
    };
    await saveScene(def);
    this.toast(`Szene „${name}" gespeichert`, 2000);
    void this.refreshMenu();
  }

  buildProfileForm(): void {
    const fields: [keyof VehicleProfile, string][] = [
      ['length', 'Länge (m)'],
      ['width', 'Breite (m)'],
      ['height', 'Höhe (m)'],
      ['wheelbase', 'Radstand (m)'],
      ['frontOverhang', 'Überhang vorn (m)'],
      ['rearOverhang', 'Überhang hinten (m)'],
      ['trackWidth', 'Spurweite (m)'],
      ['maxSteerDeg', 'Max. Lenkeinschlag (°)'],
    ];
    const form = $('profileForm');
    form.innerHTML = '';
    for (const [key, label] of fields) {
      const l = document.createElement('label');
      l.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.01';
      input.id = `pf-${key}`;
      input.value = String(this.profile[key]);
      l.append(input);
      form.append(l);
    }
    const note = document.createElement('p');
    note.className = 'fine';
    note.style.gridColumn = '1 / -1';
    note.textContent = `Profil: ${this.profile.name}. Wendekreis (Hinterachse): ${this.profile.minTurnRadius.toFixed(2)} m.`;
    form.append(note);
  }

  async saveProfileFromForm(): Promise<void> {
    const get = (key: string, fallback: number) => {
      const el = document.getElementById(`pf-${key}`) as HTMLInputElement | null;
      const v = el ? Number(el.value) : NaN;
      return Number.isFinite(v) && v > 0 ? v : fallback;
    };
    const p: VehicleProfile = {
      ...this.profile,
      id: 'active',
      length: get('length', this.profile.length),
      width: get('width', this.profile.width),
      height: get('height', this.profile.height),
      wheelbase: get('wheelbase', this.profile.wheelbase),
      frontOverhang: get('frontOverhang', this.profile.frontOverhang),
      rearOverhang: get('rearOverhang', this.profile.rearOverhang),
      trackWidth: get('trackWidth', this.profile.trackWidth),
      maxSteerDeg: get('maxSteerDeg', this.profile.maxSteerDeg),
    };
    p.minTurnRadius = p.wheelbase / Math.tan((p.maxSteerDeg * Math.PI) / 180);
    await saveProfile(p);
    location.reload();
  }
}

// ---------- Start ----------

async function boot(): Promise<void> {
  let profile = T660;
  try {
    const saved = await loadProfile('active');
    if (saved) profile = { ...T660, ...saved, name: T660.name };
  } catch {
    // IndexedDB nicht verfügbar -> Standardprofil
  }
  new App(profile);

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  }
}

void boot();
