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
 * Parametrisches Wohnmobil-Modell, exakt aus den Profilmaßen aufgebaut.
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
  const bodyBottom = 0.45;
  const cabTop = 2.1;
  const exterior: THREE.Object3D[] = [];
  const mirrorGlass: { left: THREE.Mesh | null; right: THREE.Mesh | null } = {
    left: null,
    right: null,
  };

  // Aufbau (weißer Kasten) hinter dem Fahrerhaus
  const habLen = xFront - 1.5 - xRear;
  const hab = new THREE.Mesh(
    new THREE.BoxGeometry(habLen, p.width, p.height - bodyBottom),
    mat(ghost ? 0x22c55e : 0xf2f1ec)
  );
  hab.position.set(xRear + habLen / 2, 0, bodyBottom + (p.height - bodyBottom) / 2);
  g.add(hab);
  exterior.push(hab);

  // Fahrerhaus (etwas schmaler und niedriger)
  const cabLen = 1.5;
  const cabW = p.width - 0.28;
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(cabLen, cabW, cabTop - bodyBottom),
    mat(ghost ? 0x22c55e : 0xd9d9d4)
  );
  cab.position.set(xFront - cabLen / 2, 0, bodyBottom + (cabTop - bodyBottom) / 2);
  g.add(cab);
  exterior.push(cab);

  // Alkoven-Schräge über dem Fahrerhaus
  const nose = new THREE.Mesh(
    new THREE.BoxGeometry(cabLen - 0.2, p.width, p.height - cabTop),
    mat(ghost ? 0x22c55e : 0xf2f1ec)
  );
  nose.position.set(xFront - 1.5 - (cabLen - 0.2) / 2 + 0.65, 0, cabTop + (p.height - cabTop) / 2);
  nose.rotation.y = 0.06;
  g.add(nose);
  exterior.push(nose);

  const interior = new THREE.Group();
  interior.visible = false;

  if (!ghost) {
    // Windschutzscheibe
    const ws = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, cabW - 0.3, 0.75),
      mat(0x2a3540, { roughness: 0.2, metalness: 0.4 })
    );
    ws.position.set(xFront - 0.08, 0, 1.55);
    ws.rotation.y = 0.28;
    g.add(ws);
    exterior.push(ws);

    // Seitenfenster Fahrerhaus
    for (const side of [1, -1]) {
      const win = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.05, 0.55),
        mat(0x2a3540, { roughness: 0.2 })
      );
      win.position.set(xFront - 0.85, side * (cabW / 2 + 0.005), 1.5);
      g.add(win);
      exterior.push(win);
    }

    // Zierstreifen
    for (const side of [1, -1]) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(habLen - 0.1, 0.03, 0.35),
        mat(0xb8b0a0)
      );
      stripe.position.set(xRear + habLen / 2, side * (p.width / 2 + 0.005), 1.1);
      g.add(stripe);
      exterior.push(stripe);
    }

    // Stoßfänger
    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(0.12, cabW, 0.4), mat(0x3c3c3c));
    bumperF.position.set(xFront - 0.06, 0, 0.55);
    g.add(bumperF);
    exterior.push(bumperF);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(0.12, p.width, 0.4), mat(0x3c3c3c));
    bumperR.position.set(xRear + 0.06, 0, 0.55);
    g.add(bumperR);
    exterior.push(bumperR);

    // Außenspiegel: Arm + Gehäuse + Glasfläche (Render-Target-Spiegel)
    for (const side of [1, -1] as const) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.05), mat(0x3c3c3c));
      arm.position.set(xFront - 0.55, side * (p.width / 2 + 0.15), 1.86);
      g.add(arm);
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.36), mat(0x3c3c3c));
      housing.position.set(xFront - 0.55, side * (p.width / 2 + 0.3), 1.72);
      g.add(housing);
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(0.2, 0.32),
        mat(0x334455, { roughness: 0.1, metalness: 0.6 })
      );
      // Glas zeigt nach hinten (-X), Bild-Hochachse = Fahrzeug-Z
      glass.position.set(xFront - 0.55 - 0.04, side * (p.width / 2 + 0.3), 1.72);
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
      const door = new THREE.Mesh(new THREE.BoxGeometry(cabLen - 0.1, 0.05, 0.75), imat(0x33383f));
      door.position.set(xFront - cabLen / 2, side * (cabW / 2 - 0.04), 0.85);
      interior.add(door);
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

  // Räder
  const r = p.tireDiameter / 2;
  const wheelGeo = new THREE.CylinderGeometry(r, r, p.tireWidth, 20);
  const wheelMat = mat(0x1e1e1e, { roughness: 0.9 });
  const hubGeo = new THREE.CylinderGeometry(r * 0.45, r * 0.45, p.tireWidth + 0.02, 12);
  const hubMat = mat(0x9a9a9a, { metalness: 0.5, roughness: 0.4 });

  const wheels: THREE.Group[] = [];
  const frontPivots: THREE.Group[] = [];
  const mkWheel = (x: number, y: number, steerable: boolean) => {
    const wheel = new THREE.Group();
    const tire = new THREE.Mesh(wheelGeo, wheelMat);
    const hub = new THREE.Mesh(hubGeo, hubMat);
    wheel.add(tire, hub);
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
