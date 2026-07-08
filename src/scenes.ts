import type { BoxObstacle, SceneDef } from './types.ts';

let obId = 0;
function box(
  cx: number, cy: number, sx: number, sy: number,
  opts: Partial<BoxObstacle> = {}
): BoxObstacle {
  return {
    id: `ob${obId++}`,
    cx, cy, sx, sy,
    rot: 0,
    zBase: 0,
    zTop: 2.0,
    ...opts,
  };
}

/** Parklücke: seitliches Einparken zwischen zwei Fahrzeugen an einer Mauer. */
function parkluecke(): SceneDef {
  const carH = 1.6;
  return {
    id: 'preset-parkluecke',
    name: 'Parklücke (längs)',
    createdAt: new Date(0).toISOString(),
    metric: true,
    groundW: 34,
    groundH: 20,
    preset: true,
    obstacles: [
      // Mauer am Fahrbahnrand
      box(0, 7.2, 34, 0.4, { zTop: 1.8, label: 'Mauer', color: 0x8d8070 }),
      // Bordstein (überfahrbar für Karosserie, blockiert aber nicht: 0.12 m < Fahrzeug? -> relevant: zTop 0.12 > 0.08 => blockiert bewusst als Kante)
      // geparkte Fahrzeuge, Lücke ~11,4 m (≈ 1,6 × Fahrzeuglänge)
      box(-8, 5.6, 4.6, 1.9, { zTop: carH, label: 'PKW', color: 0x5577aa }),
      box(8, 5.6, 4.6, 1.9, { zTop: carH, label: 'PKW', color: 0xaa6655 }),
      // Gegenverkehrsseite
      box(0, -7.2, 34, 0.4, { zTop: 1.0, label: 'Leitplanke', color: 0x999999 }),
    ],
    start: { x: -8, y: 0.5, theta: 0 },
    suggestedGoal: { x: -1.2, y: 5.35, theta: 0 },
  };
}

/** Enge Hofeinfahrt: Torpfosten 3,2 m, dahinter Hof mit Mauer. */
function hofeinfahrt(): SceneDef {
  return {
    id: 'preset-hofeinfahrt',
    name: 'Enge Hofeinfahrt',
    createdAt: new Date(0).toISOString(),
    metric: true,
    groundW: 36,
    groundH: 26,
    preset: true,
    obstacles: [
      // Straßenmauer mit Toröffnung (3,2 m breit) bei x = 2
      box(-8.6, 2, 17.6, 0.5, { zTop: 2.2, label: 'Mauer', color: 0x9a8a76 }),
      box(9.4, 2, 12.0, 0.5, { zTop: 2.2, label: 'Mauer', color: 0x9a8a76 }),
      // Torpfosten
      box(0.55, 2, 0.5, 0.5, { zTop: 2.4, label: 'Pfosten', color: 0x776655 }),
      box(3.85, 2, 0.5, 0.5, { zTop: 2.4, label: 'Pfosten', color: 0x776655 }),
      // Hofbegrenzung
      box(-6, 8.5, 0.4, 13.5, { cx: -6.2, label: 'Hofmauer', color: 0x9a8a76 }),
      box(2, 12.8, 17, 0.4, { label: 'Hofmauer', color: 0x9a8a76 }),
      box(10.2, 8.5, 0.4, 13.5, { label: 'Hofmauer', color: 0x9a8a76 }),
      // Baum im Hof
      box(-3.5, 9, 0.8, 0.8, { zTop: 6, label: 'Baum', color: 0x557744 }),
      // Ast ragt in 2,6 m Höhe über die Ecke (Höhenprüfung!)
      box(-3.5, 7.2, 3.2, 2.6, { zBase: 2.6, zTop: 3.4, label: 'Ast (2,6 m)', color: 0x6b8f5a }),
      // Straßenrand gegenüber
      box(0, -9.5, 36, 0.5, { zTop: 0.9, label: 'Zaun', color: 0x888888 }),
    ],
    start: { x: -12, y: -4, theta: 0 },
    suggestedGoal: { x: 2.2, y: 7.0, theta: Math.PI / 2 },
  };
}

/** Campingplatz-Stellplatz: rückwärts zwischen Hecke und Nachbar-Camper. */
function stellplatz(): SceneDef {
  return {
    id: 'preset-stellplatz',
    name: 'Stellplatz (rückwärts)',
    createdAt: new Date(0).toISOString(),
    metric: true,
    groundW: 32,
    groundH: 24,
    preset: true,
    obstacles: [
      // Hecke hinten
      box(0, 10.4, 30, 1.2, { zTop: 2.2, label: 'Hecke', color: 0x4a7a3a }),
      // Nachbar-Camper links
      box(-6.5, 6.2, 2.35, 7.0, { zTop: 2.9, label: 'Nachbar-Camper', color: 0xd8d8d0 }),
      // Baum rechts der Lücke
      box(4.6, 7.5, 0.9, 0.9, { zTop: 7, label: 'Baum', color: 0x557744 }),
      // Picknicktisch
      box(-1.8, 8.8, 1.8, 0.9, { zTop: 0.8, label: 'Tisch', color: 0xa98860 }),
      // Stromsäule
      box(2.9, 9.6, 0.4, 0.4, { zTop: 1.2, label: 'Stromsäule', color: 0x445566 }),
      // Fahrgasse begrenzt durch Hecke vorn
      box(0, -9.5, 30, 1.0, { zTop: 2.0, label: 'Hecke', color: 0x4a7a3a }),
      // Schranke an der Einfahrt (Höhe 2,6 m -> für den T660 relevant!)
      box(-11, -3, 0.3, 6.5, { zBase: 2.6, zTop: 2.75, label: 'Dach-Schranke (2,6 m)', color: 0xcc4444 }),
    ],
    start: { x: -4, y: -4, theta: 0 },
    suggestedGoal: { x: 0.8, y: 6.4, theta: -Math.PI / 2 },
  };
}

/** Freies Übungsgelände ohne Hindernisse. */
function frei(): SceneDef {
  return {
    id: 'preset-frei',
    name: 'Freies Gelände',
    createdAt: new Date(0).toISOString(),
    metric: true,
    groundW: 40,
    groundH: 30,
    preset: true,
    obstacles: [],
    start: { x: -10, y: 0, theta: 0 },
  };
}

export function presetScenes(): SceneDef[] {
  obId = 0;
  return [parkluecke(), hofeinfahrt(), stellplatz(), frei()];
}

export function newObstacleId(): string {
  return `user-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}
