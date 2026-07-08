import * as THREE from 'three';
import type { VehicleProfile } from '../types.ts';

export interface CamperModel {
  group: THREE.Group;
  setSteer(rad: number): void;
  setWheelRoll(delta: number): void;
  /** Ich-Perspektive: Außenhülle aus, Innenraum (Armaturen, Säulen, Sitze) an. */
  setInterior(on: boolean): void;
  /** Spiegelglas-Flächen (links/rechts) für Render-Target-Spiegel. */
  mirrorGlass: { left: THREE.Mesh | null; right: THREE.Mesh | null };
}

/**
 * Parametrisches Wohnmobil-Modell nach dem Vorbild des Bürstner Delfin T660
 * (teilintegriert, Citroën-Jumper-/Fiat-Ducato-Basis): Fahrerhaus mit stark
 * geneigter Frontscheibe, weißer Aufbau mit abgerundeter Dachhaube samt
 * Panorama-Dachfenster, blaue Dekorschwünge, bündige dunkle Fenster.
 * Ursprung: Mitte Hinterachse, +X = Fahrtrichtung, +Z = oben.
 */
export function buildCamper(p: VehicleProfile, ghost = false): CamperModel {
  const g = new THREE.Group();
  const mat = (color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.75,
      metalness: 0.05,
      ...opts,
    });
    if (ghost) {
      m.transparent = true;
      m.opacity = 0.35;
      m.depthWrite = false;
    }
    return m;
  };

  const xFront = p.wheelbase + p.frontOverhang;
  const xRear = -p.rearOverhang;
  const W = p.width;
  const H = p.height;
  const cabW = W - 0.26;
  const wheelR = p.tireDiameter / 2;
  const exterior: THREE.Object3D[] = [];
  const mirrorGlass: { left: THREE.Mesh | null; right: THREE.Mesh | null } = {
    left: null,
    right: null,
  };

  // Farbwelt nach Fotovorbild
  const COL_BODY = 0xf4f3ee;   // GFK-Wände
  const COL_CAB = 0xe9eae8;    // Fahrerhaus (Weiß/Silber)
  const COL_GLASS = 0x1c242e;  // getönte Scheiben
  const COL_DARK = 0x33373b;   // Anthrazit (Grill, Stoßfänger unten)
  const COL_SKIRT = 0xbdc1c4;  // helle Schürzen
  const COL_DECOR = 0x27436e;  // Dekor-Blau

  const bodyMat = mat(ghost ? 0x22c55e : COL_BODY, { roughness: 0.4 });
  const cabMat = mat(ghost ? 0x22c55e : COL_CAB, { roughness: 0.45, metalness: 0.15 });
  const glassMat = mat(COL_GLASS, { roughness: 0.15, metalness: 0.35 });
  const darkMat = mat(COL_DARK, { roughness: 0.85 });
  const decorMat = mat(COL_DECOR, { roughness: 0.55, side: THREE.DoubleSide });

  /** Seitenprofil (x/z) quer zur Fahrtrichtung extrudieren, mittig auf y=0. */
  const sideExtrude = (shape: THREE.Shape, width: number, material: THREE.Material) => {
    const depth = width - 0.06;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.028,
      bevelSegments: 2,
      curveSegments: 14,
    });
    geo.rotateX(Math.PI / 2); // Shape-y -> Fahrzeug-z, Extrusion -> -y
    geo.translate(0, depth / 2, 0);
    return new THREE.Mesh(geo, material);
  };

  // ---- Aufbau (Seitenprofil mit hinterem Radlauf) ----
  const xBodyFront = xFront - 1.5;
  const bodyTop = H - 0.07;
  const body = new THREE.Shape();
  body.moveTo(xRear + 0.02, 0.42);
  body.lineTo(-0.56, 0.42);
  body.lineTo(-0.54, 0.38);
  body.absarc(0, 0.36, 0.54, Math.PI, 0, true); // hinterer Radlauf
  body.lineTo(0.56, 0.42);
  body.lineTo(xBodyFront, 0.42);
  body.lineTo(xBodyFront, bodyTop - 0.1);
  body.quadraticCurveTo(xBodyFront, bodyTop, xBodyFront - 0.12, bodyTop);
  body.lineTo(xRear + 0.14, bodyTop);
  body.quadraticCurveTo(xRear + 0.02, bodyTop, xRear + 0.02, bodyTop - 0.12);
  body.closePath();
  const hab = sideExtrude(body, W, bodyMat);
  g.add(hab);
  exterior.push(hab);

  // ---- Dachhaube über dem Fahrerhaus (rundes „Visier") ----
  const capNose = xFront - 1.08;
  const cap = new THREE.Shape();
  cap.moveTo(xBodyFront - 1.0, 2.28);
  cap.lineTo(xBodyFront - 1.0, H - 0.02);
  cap.quadraticCurveTo(xBodyFront + 0.55, H - 0.06, capNose, H - 0.48);
  cap.quadraticCurveTo(capNose + 0.07, H - 0.55, capNose, H - 0.64);
  cap.lineTo(xFront - 1.32, 2.12);
  cap.closePath();
  const roofCap = sideExtrude(cap, W - 0.04, bodyMat);
  g.add(roofCap);
  exterior.push(roofCap);

  // ---- Fahrerhaus (Seitenprofil mit vorderem Radlauf) ----
  const xWs0 = xFront - 0.82; // Frontscheibe unten
  const xWs1 = xFront - 1.28; // Frontscheibe oben
  const zWs0 = 1.26;
  const zWs1 = 2.12;
  const cabShape = new THREE.Shape();
  cabShape.moveTo(xBodyFront - 0.2, 0.42);
  cabShape.lineTo(p.wheelbase - 0.54, 0.42);
  cabShape.lineTo(p.wheelbase - 0.52, 0.38);
  cabShape.absarc(p.wheelbase, 0.36, 0.52, Math.PI, 0, true); // vorderer Radlauf
  cabShape.lineTo(p.wheelbase + 0.54, 0.42);
  cabShape.lineTo(xFront - 0.1, 0.42);
  cabShape.quadraticCurveTo(xFront, 0.44, xFront, 0.6);
  cabShape.lineTo(xFront, 0.98);                    // Stoßfänger/Front
  cabShape.lineTo(xFront - 0.06, 1.04);
  cabShape.lineTo(xWs0, zWs0);                      // Motorhaube
  cabShape.lineTo(xWs1, zWs1);                      // Frontscheiben-Rake
  cabShape.quadraticCurveTo(xWs1 - 0.1, 2.2, xWs1 - 0.24, 2.2);
  cabShape.lineTo(xBodyFront - 0.2, 2.2);
  cabShape.closePath();
  const cab = sideExtrude(cabShape, cabW, cabMat);
  g.add(cab);
  exterior.push(cab);

  const interior = new THREE.Group();
  interior.visible = false;

  if (!ghost) {
    const addExt = (m: THREE.Mesh) => {
      g.add(m);
      exterior.push(m);
    };
    const box = (
      sx: number, sy: number, sz: number,
      x: number, y: number, z: number,
      material: THREE.Material
    ) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
      m.position.set(x, y, z);
      addExt(m);
      return m;
    };

    // ---- Frontscheibe (bündig auf dem Rake) ----
    const wsLen = Math.hypot(xWs0 - xWs1, zWs1 - zWs0);
    const wsTilt = Math.atan2(xWs0 - xWs1, zWs1 - zWs0); // Rake: oben weiter hinten
    const ws = box(0.04, cabW - 0.28, wsLen - 0.12,
      (xWs0 + xWs1) / 2 + 0.03, 0, (zWs0 + zWs1) / 2 + 0.02, glassMat);
    ws.rotation.y = -wsTilt;
    // Scheibenwischer-Feld (dunkler Streifen am Scheibenfuß)
    const cowl = box(0.05, cabW - 0.5, 0.14, xWs0 + 0.03, 0, zWs0 + 0.06, darkMat);
    cowl.rotation.y = -wsTilt;

    // ---- Kühlergrill, Scheinwerfer, Stoßfänger ----
    box(0.05, 1.1, 0.3, xFront + 0.005, 0, 0.86, darkMat); // oberer Grill
    box(0.05, 0.9, 0.24, xFront + 0.005, 0, 0.52, darkMat); // unterer Lufteinlass
    box(0.04, 1.3, 0.035, xFront + 0.02, 0, 1.0, mat(0xc8ccd0, { metalness: 0.7, roughness: 0.3 })); // Chromspange
    box(0.06, cabW - 0.06, 0.16, xFront - 0.015, 0, 0.34, darkMat); // Spoilerlippe
    box(0.02, 0.52, 0.11, xFront + 0.015, 0, 0.62, mat(0xffffff, { roughness: 0.5 })); // Kennzeichen
    for (const side of [1, -1]) {
      // gepfeilte Scheinwerfer auf den Haubenecken
      const hl = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.16, 0.13),
        mat(0xd9dde2, { roughness: 0.2, metalness: 0.5 })
      );
      hl.position.set(xFront - 0.22, side * (cabW / 2 - 0.28), 1.06);
      hl.rotation.z = side * 0.35;
      hl.rotation.y = -0.12;
      addExt(hl);
      box(0.04, 0.16, 0.08, xFront - 0.005, side * 0.62, 0.4, mat(0xe8e4c8)); // Nebelleuchte
    }

    // ---- Fahrerhaus-Details ----
    for (const side of [1, -1]) {
      // Seitenscheiben + Türfuge
      const win = box(0.86, 0.04, 0.5, xFront - 1.02, side * (cabW / 2 + 0.005), 1.72, glassMat);
      win.rotation.y = 0.1;
      box(0.015, 0.02, 1.3, xFront - 1.62, side * (cabW / 2 + 0.005), 1.25, mat(0xb9bcbe));
      // dunkler Radlauf-Bogen über dem Vorderrad
      const arch = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.55, 20, 1, 0, Math.PI),
        darkMat
      );
      arch.position.set(p.wheelbase, side * (cabW / 2 + 0.012), 0.36);
      arch.rotation.x = Math.PI / 2;
      addExt(arch);
      // graue Schwellerleiste unter der Tür
      box(1.6, 0.05, 0.22, xFront - 1.7, side * (cabW / 2 - 0.01), 0.5, mat(COL_SKIRT));
    }

    // ---- Dachhaube: Panorama-Dachfenster + Bürstner-Plakette ----
    const skyTilt = Math.atan2(0.46, 1.4);
    const sky = box(0.62, 1.15, 0.05, capNose - 0.45, 0, H - 0.17, glassMat);
    sky.rotation.y = skyTilt;
    const badge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.03, 20),
      mat(0xb01f24, { roughness: 0.4 })
    );
    badge.position.set(capNose + 0.02, 0, H - 0.58);
    badge.rotation.z = Math.PI / 2;
    badge.rotation.y = -0.5;
    addExt(badge);
    // dunkle Dachkante am Übergang Haube/Dach
    box(0.4, W - 0.5, 0.05, xBodyFront - 1.1, 0, H - 0.045, darkMat);

    // ---- Dachaufbauten (Heki-Luken) ----
    box(0.75, 0.55, 0.09, 1.4, 0, bodyTop + 0.03, mat(0xe8e8e4));
    box(0.6, 0.5, 0.09, -1.2, 0, bodyTop + 0.03, mat(0xe8e8e4));

    // ---- Aufbau-Fenster (bündig, dunkel) ----
    const flushWin = (x: number, z: number, len: number, h: number, side: 1 | -1) => {
      const m = box(len, 0.035, h, x, side * (W / 2 + 0.006), z, glassMat);
      return m;
    };
    // links (Fahrerseite): Küchenfenster + langes Fenster am Heckbett
    flushWin(1.15, 1.72, 1.05, 0.62, 1);
    flushWin(-1.25, 1.72, 1.35, 0.62, 1);
    // rechts: Aufbautür mit Fenster, Dinettenfenster, kleines Badfenster
    flushWin(1.35, 1.72, 1.0, 0.62, -1);
    flushWin(-1.7, 1.95, 0.55, 0.42, -1);
    const door = box(0.62, 0.045, 1.72, -0.45, -(W / 2 + 0.004), 1.36, mat(0xeceae2));
    door.renderOrder = 1;
    box(0.4, 0.055, 0.42, -0.45, -(W / 2 + 0.004), 1.82, glassMat); // Türfenster
    box(0.28, 0.06, 0.03, -0.62, -(W / 2 + 0.004), 1.3, darkMat);   // Türgriff
    // Serviceklappen
    box(0.85, 0.03, 0.5, -1.35, -(W / 2 + 0.004), 0.85, mat(0xe4e2da));
    box(0.7, 0.03, 0.45, 0.4, W / 2 + 0.004, 0.8, mat(0xe4e2da));

    // ---- Dekor: blaue Schwünge + Zierlinien (beidseitig) ----
    for (const side of [1, -1] as const) {
      const y = side * (W / 2 + 0.006);
      // großer Schwung hinter dem Fahrerhaus
      const sw = new THREE.Shape();
      sw.moveTo(xBodyFront + 0.05, 0.78);
      sw.quadraticCurveTo(xBodyFront - 0.7, 1.9, xBodyFront - 1.8, 1.5);
      sw.quadraticCurveTo(xBodyFront - 0.75, 1.68, xBodyFront - 0.05, 0.62);
      sw.closePath();
      const swoosh = new THREE.Mesh(new THREE.ShapeGeometry(sw, 16), decorMat);
      swoosh.rotation.x = Math.PI / 2;
      swoosh.position.set(0, y, 0);
      addExt(swoosh);
      // Delfin-Schwung am Heck
      const tail = new THREE.Shape();
      tail.moveTo(xRear + 0.4, 2.05);
      tail.quadraticCurveTo(xRear + 1.15, 2.3, xRear + 1.9, 1.75);
      tail.quadraticCurveTo(xRear + 1.1, 2.14, xRear + 0.42, 1.9);
      tail.closePath();
      const tailSw = new THREE.Mesh(new THREE.ShapeGeometry(tail, 12), decorMat);
      tailSw.rotation.x = Math.PI / 2;
      tailSw.position.set(0, y, 0);
      addExt(tailSw);
      // Zierlinien zum Heck
      box(3.6, 0.02, 0.035, 0.1, y, 1.32, decorMat);
      box(3.3, 0.02, 0.015, -0.05, y, 1.26, decorMat);
      // helle Schürze unten
      box(xBodyFront - xRear - 0.15, 0.025, 0.16, (xBodyFront + xRear) / 2, side * (W / 2 + 0.002), 0.5, mat(COL_SKIRT));
    }

    // ---- Heck ----
    box(0.1, W - 0.1, 0.42, xRear + 0.05, 0, 0.52, mat(COL_SKIRT)); // Heckschürze
    box(0.02, 0.52, 0.12, xRear - 0.005, 0, 0.72, mat(0xffffff, { roughness: 0.5 })); // Kennzeichen
    box(0.03, 1.1, 0.05, xRear - 0.005, 0, bodyTop - 0.12, mat(0x8c2020)); // 3. Bremsleuchte
    for (const side of [1, -1]) {
      // vertikale Rückleuchten
      box(0.04, 0.16, 0.55, xRear - 0.005, side * (W / 2 - 0.2), 1.05, mat(0x8c1f24, { roughness: 0.3 }));
      box(0.04, 0.16, 0.14, xRear - 0.005, side * (W / 2 - 0.2), 0.68, mat(0xd9d9d9, { roughness: 0.3 }));
    }

    // ---- Außenspiegel: Arm + Gehäuse + Glasfläche (Render-Target-Spiegel) ----
    for (const side of [1, -1] as const) {
      const mx = xFront - 1.05;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.06), darkMat);
      arm.position.set(mx, side * (cabW / 2 + 0.14), 1.9);
      g.add(arm);
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.26, 0.4), darkMat);
      housing.position.set(mx, side * (cabW / 2 + 0.3), 1.74);
      g.add(housing);
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(0.2, 0.32),
        mat(0x334455, { roughness: 0.1, metalness: 0.6 })
      );
      // Glas zeigt nach hinten (-X), Bild-Hochachse = Fahrzeug-Z
      glass.position.set(mx - 0.06, side * (cabW / 2 + 0.3), 1.74);
      const basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, -1, 0), // Bild-X
        new THREE.Vector3(0, 0, 1),  // Bild-Y (oben)
        new THREE.Vector3(-1, 0, 0)  // Normale (nach hinten)
      );
      glass.quaternion.setFromRotationMatrix(basis);
      if (side === 1) mirrorGlass.left = glass;
      else mirrorGlass.right = glass;
      g.add(glass);
    }

    // ---- Cockpit-Innenraum (nur in der Ich-Perspektive sichtbar) ----
    const imat = (c: number) => mat(c, { roughness: 0.95 });
    const dashTopZ = 1.42;
    // Innen-Dachhöhe großzügiger als die Außenkante, damit die Sicht frei bleibt
    const cabRoofZ = 2.3;
    const cabLen = 1.5;

    // Armaturenbrett
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.5, cabW - 0.12, 0.5), imat(0x2b2f36));
    dash.position.set(xFront - 0.42, 0, dashTopZ - 0.25);
    interior.add(dash);

    // Boden + Dach + Rückwand des Fahrerhauses
    const floor = new THREE.Mesh(new THREE.BoxGeometry(cabLen + 0.6, cabW - 0.06, 0.06), imat(0x3a3f46));
    floor.position.set(xFront - cabLen / 2 - 0.2, 0, 0.48);
    interior.add(floor);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(cabLen + 0.2, cabW - 0.06, 0.06), imat(0xd8d5cc));
    roof.position.set(xFront - cabLen / 2, 0, cabRoofZ + 0.03);
    interior.add(roof);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.06, cabW - 0.06, cabRoofZ - 0.5), imat(0xcfccc2));
    backWall.position.set(xFront - cabLen - 0.55, 0, 0.5 + (cabRoofZ - 0.5) / 2);
    interior.add(backWall);

    // A-Säulen
    for (const side of [1, -1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, cabRoofZ - dashTopZ), imat(0x2b2f36));
      pillar.position.set(xFront - 0.14, side * (cabW / 2 - 0.08), dashTopZ + (cabRoofZ - dashTopZ) / 2);
      interior.add(pillar);
    }

    // Türverkleidungen unterhalb der Fenster
    for (const side of [1, -1]) {
      const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(cabLen - 0.1, 0.05, 0.75), imat(0x33383f));
      doorTrim.position.set(xFront - cabLen / 2, side * (cabW / 2 - 0.04), 0.85);
      interior.add(doorTrim);
    }

    // Sitze (Fahrer links, Beifahrer rechts)
    for (const side of [1, -1]) {
      const seatY = side * 0.55;
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.55, 0.16), imat(0x4a4f58));
      cushion.position.set(xFront - 1.15, seatY, 1.02);
      interior.add(cushion);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.55, 0.7), imat(0x4a4f58));
      back.position.set(xFront - 1.42, seatY, 1.45);
      interior.add(back);
    }
  }

  // Lenkrad: Halterung (Neigung) + Dreh-Gruppe (folgt der Lenkung)
  const wheelMount = new THREE.Group();
  wheelMount.position.set(xFront - 0.72, 0.55, 1.28);
  wheelMount.rotation.y = -Math.PI / 2 + 0.5; // Normale zum Fahrer, nach oben geneigt
  const wheelSpin = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 10, 28), mat(0x1b1d20));
  wheelSpin.add(rim);
  for (const a of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.18, 0.02), mat(0x1b1d20));
    spoke.position.set(0.09 * Math.sin(a), 0.09 * Math.cos(a), 0);
    spoke.rotation.z = -a;
    wheelSpin.add(spoke);
  }
  wheelMount.add(wheelSpin);
  if (!ghost) interior.add(wheelMount);
  g.add(interior);

  // ---- Räder: Reifen + dunkle Alufelge mit 5 Speichen ----
  const r = wheelR;
  const wheelGeo = new THREE.CylinderGeometry(r, r, p.tireWidth, 24);
  const wheelMat = mat(0x161719, { roughness: 0.92 });
  const rimGeo = new THREE.CylinderGeometry(r * 0.56, r * 0.56, p.tireWidth + 0.02, 18);
  const rimMat = mat(0x2c2f33, { metalness: 0.55, roughness: 0.35 });
  const spokeGeo = new THREE.BoxGeometry(r * 0.32, p.tireWidth + 0.05, r * 0.9);
  const spokeMat = mat(0x9aa0a6, { metalness: 0.7, roughness: 0.3 });
  const capGeo = new THREE.CylinderGeometry(r * 0.14, r * 0.14, p.tireWidth + 0.06, 10);

  const wheels: THREE.Group[] = [];
  const frontPivots: THREE.Group[] = [];
  const mkWheel = (x: number, y: number, steerable: boolean) => {
    const wheel = new THREE.Group();
    wheel.add(new THREE.Mesh(wheelGeo, wheelMat), new THREE.Mesh(rimGeo, rimMat));
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(spokeGeo, spokeMat);
      const a = (i / 5) * Math.PI * 2;
      spoke.position.set(Math.sin(a) * r * 0.28, 0, Math.cos(a) * r * 0.28);
      spoke.rotation.y = a;
      wheel.add(spoke);
    }
    wheel.add(new THREE.Mesh(capGeo, spokeMat));
    wheels.push(wheel);
    if (steerable) {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, r);
      pivot.add(wheel);
      frontPivots.push(pivot);
      g.add(pivot);
    } else {
      wheel.position.set(x, y, r);
      g.add(wheel);
    }
  };
  mkWheel(0, p.trackWidth / 2, false);
  mkWheel(0, -p.trackWidth / 2, false);
  mkWheel(p.wheelbase, p.trackWidth / 2, true);
  mkWheel(p.wheelbase, -p.trackWidth / 2, true);

  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = !ghost;
      o.receiveShadow = false;
    }
  });

  return {
    group: g,
    setSteer(rad: number) {
      for (const piv of frontPivots) piv.rotation.z = rad;
      wheelSpin.rotation.z = -rad * 6; // vereinfachte Lenkübersetzung
    },
    setWheelRoll(delta: number) {
      for (const w of wheels) w.rotation.y -= delta / r;
    },
    setInterior(on: boolean) {
      interior.visible = on;
      for (const e of exterior) e.visible = !on;
    },
    mirrorGlass,
  };
}
