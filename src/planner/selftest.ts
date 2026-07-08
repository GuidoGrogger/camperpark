// Selbsttest für Reeds-Shepp und Hybrid-A* (läuft in Node):
//   npm run test:planner

import * as THREE from 'three';
import { T660 } from '../vehicle.ts';
import { buildGrid, poseCollides } from '../occupancy.ts';
import { presetScenes } from '../scenes.ts';
import { convertScanToScene } from '../capture/xrScan.ts';
import { shortestRSPath, sampleRSPath, mod2pi } from './reedsShepp.ts';
import { planPath } from './hybridAStar.ts';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

// 1) Reeds-Shepp: zufällige Zielposen müssen exakt erreicht werden
{
  let worst = 0;
  let found = 0;
  const N = 500;
  for (let i = 0; i < N; i++) {
    const gx = (Math.random() - 0.5) * 40;
    const gy = (Math.random() - 0.5) * 40;
    const gth = (Math.random() - 0.5) * 2 * Math.PI;
    const p = shortestRSPath(0, 0, 0, gx, gy, gth, 5.5);
    if (!p) continue;
    found++;
    const samples = sampleRSPath(p, 0, 0, 0, 0.1);
    const last = samples[samples.length - 1];
    const err = Math.hypot(last.x - gx, last.y - gy) + Math.abs(mod2pi(last.theta - gth));
    worst = Math.max(worst, err);
  }
  check('RS: Pfad für alle Zufallsposen gefunden', found === N, `${found}/${N}`);
  check('RS: Endpose exakt erreicht', worst < 1e-3, `max. Fehler ${worst.toExponential(2)}`);
}

// 2) Wendekreis-Plausibilität
{
  const R = T660.wheelbase / Math.tan((T660.maxSteerDeg * Math.PI) / 180);
  check('T660: min. Wendekreis Hinterachse ≈ 5,4 m', Math.abs(R - 5.43) < 0.05, `${R.toFixed(2)} m`);
}

// 3) Hybrid-A* auf allen Preset-Szenen mit vordefiniertem Ziel
for (const scene of presetScenes()) {
  if (!scene.suggestedGoal) continue;
  const grid = buildGrid(scene, T660.height);
  const t0 = Date.now();
  const out = planPath(scene.start, scene.suggestedGoal, grid, T660, 0.08);
  const dt = Date.now() - t0;
  if (!out.result) {
    check(`Plan „${scene.name}"`, false, out.failure ?? 'kein Ergebnis');
    continue;
  }
  const r = out.result;
  // Jeden Punkt nochmals ohne Sicherheitsmarge prüfen
  let collisions = 0;
  for (const pt of r.points) {
    if (poseCollides(grid, T660, pt, 0)) collisions++;
  }
  const last = r.points[r.points.length - 1];
  const goalErr = Math.hypot(last.x - scene.suggestedGoal.x, last.y - scene.suggestedGoal.y);
  check(
    `Plan „${scene.name}"`,
    r.collisionFree && collisions === 0 && goalErr < 0.2,
    `${r.lengthM.toFixed(1)} m, ${r.cusps.length} Gangwechsel, ${r.expansions} Exp., ${dt} ms, Zielfehler ${(goalErr * 100).toFixed(0)} cm`
  );
}

// 4) Unerreichbares Ziel muss ehrlich scheitern
{
  const scene = presetScenes()[1]; // Hofeinfahrt
  const blockedGoal = { x: -20, y: 20, theta: 0 }; // außerhalb der Fläche
  const grid = buildGrid(scene, T660.height);
  const out = planPath(scene.start, blockedGoal, grid, T660, 0.08);
  check('Unerreichbares Ziel -> Fehlermeldung', !out.result && !!out.failure, out.failure ?? '');
}

// 5) Scan-Konvertierung: synthetischer Quest-Raum (Boden, Wand, Möbelbox)
{
  const floorMat = new THREE.Matrix4().identity();
  // Wand bei Welt-y = 3, 8 m breit, 2,5 m hoch (XR ist Y-up, Welt Z-up)
  const wallMat = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 1.25, -3);
  const meshMat = new THREE.Matrix4().makeTranslation(2, 0, -1);
  const verts: number[] = [];
  for (const x of [-0.4, 0.4])
    for (const y of [0, 1.1])
      for (const z of [-0.3, 0.3]) verts.push(x, y, z);
  const { scene, warnings } = convertScanToScene(
    [
      {
        matrix: floorMat.toArray(),
        polygon: [{ x: -4, z: -3 }, { x: 4, z: -3 }, { x: 4, z: 3 }, { x: -4, z: 3 }],
        orientation: 'horizontal',
      },
      {
        matrix: wallMat.toArray(),
        polygon: [{ x: -4, z: -1.25 }, { x: 4, z: -1.25 }, { x: 4, z: 1.25 }, { x: -4, z: 1.25 }],
        orientation: 'vertical',
      },
    ],
    [{ matrix: meshMat.toArray(), vertices: new Float32Array(verts) }],
    T660
  );
  const wall = scene.obstacles.find((o) => o.label === 'Wand');
  const obj = scene.obstacles.find((o) => o.label === 'Objekt');
  check('Scan: Wand + Objekt erkannt', scene.obstacles.length === 2 && !!wall && !!obj);
  check(
    'Scan: Wandlage und -höhe metrisch',
    !!wall && Math.abs(wall.cy - 3) < 0.2 && Math.abs(wall.zTop - 2.5) < 0.1 &&
      Math.abs(Math.max(wall.sx, wall.sy) - 8) < 0.3,
    wall ? `cy=${wall.cy.toFixed(2)}, zTop=${wall.zTop.toFixed(2)}, L=${Math.max(wall.sx, wall.sy).toFixed(2)}` : ''
  );
  check(
    'Scan: Objektbox metrisch',
    !!obj && Math.abs(obj.zTop - 1.1) < 0.05 &&
      Math.abs(Math.max(obj.sx, obj.sy) - 0.8) < 0.1 &&
      Math.abs(obj.cx - 2) < 0.15 && Math.abs(obj.cy - 1) < 0.15,
    obj ? `cx=${obj.cx.toFixed(2)}, cy=${obj.cy.toFixed(2)}, zTop=${obj.zTop.toFixed(2)}` : ''
  );
  check(
    'Scan: Bodenfläche und Startpose',
    Math.abs(scene.groundW - 9) < 0.5 && Math.abs(scene.groundH - 7) < 0.5,
    `${scene.groundW.toFixed(1)} × ${scene.groundH.toFixed(1)} m, Start (${scene.start.x.toFixed(1)}, ${scene.start.y.toFixed(1)}), Warnungen: ${warnings.join('; ') || 'keine'}`
  );
}

console.log(failures === 0 ? '\nAlle Tests bestanden.' : `\n${failures} Test(s) fehlgeschlagen.`);
(globalThis as { process?: { exitCode?: number } }).process!.exitCode = failures === 0 ? 0 : 1;
