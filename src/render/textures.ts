import * as THREE from 'three';

// Lädt die prozedural generierten, kachelbaren Texturen (siehe
// scripts/generate-textures.mjs) und baut daraus die Materialien der Szene.

const loader = new THREE.TextureLoader();

function load(name: string, srgb: boolean): THREE.Texture {
  const tex = loader.load(`${import.meta.env.BASE_URL}textures/${name}`);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Asphalt für die befahrbare Fläche; repeat wird pro Szene gesetzt. */
export function createAsphaltMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: load('asphalt.png', true),
    bumpMap: load('asphalt_bump.png', false),
    bumpScale: 0.35,
    roughness: 0.95,
  });
}

/** Wiese für den umgebenden Boden. */
export function createGrassMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: load('grass.png', true),
    roughness: 1,
  });
}

// Hindernisse teilen sich eine helle, fast neutrale Betontextur, die mit der
// Hindernis-Farbe multipliziert wird – farbige Hindernisse bleiben farbig.
let concreteMap: THREE.Texture | null = null;
let concreteBump: THREE.Texture | null = null;

export function createObstacleMaterial(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  concreteMap ??= load('concrete.png', true);
  concreteBump ??= load('concrete_bump.png', false);
  return new THREE.MeshStandardMaterial({
    color,
    map: concreteMap,
    bumpMap: concreteBump,
    bumpScale: 0.25,
    roughness: 0.9,
  });
}

/**
 * UVs einer BoxGeometry auf Weltmaße umrechnen (1 Kachel = `tile` Meter),
 * damit die Betontextur auf großen wie kleinen Hindernissen gleich fein ist.
 */
export function mapBoxUVsToMeters(geo: THREE.BoxGeometry, tile = 1.2): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    let u: number;
    let v: number;
    if (Math.abs(nor.getX(i)) > 0.5) {
      u = pos.getY(i);
      v = pos.getZ(i);
    } else if (Math.abs(nor.getY(i)) > 0.5) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u / tile, v / tile);
  }
  uv.needsUpdate = true;
}
