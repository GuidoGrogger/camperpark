import * as THREE from 'three';
import type { CamperModel } from './camper.ts';

/** Spiegelt die U-Koordinaten einer Geometrie (horizontales Spiegelbild). */
function flipU(geo: THREE.BufferGeometry): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  uv.needsUpdate = true;
}

/**
 * Außenspiegel als Render-Target-Texturen: eine Kamera je Spiegel schaut
 * nach hinten, das Bild wird horizontal gespiegelt aufs Glas gelegt.
 * Wird nur gerendert, wenn Cockpit/VR-Fahrersitz aktiv ist.
 */
export class MirrorSystem {
  private entries: {
    rt: THREE.WebGLRenderTarget;
    cam: THREE.PerspectiveCamera;
    glass: THREE.Mesh;
    outward: number; // +1 links, -1 rechts
    quad: THREE.Mesh;
  }[] = [];
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(camper: CamperModel) {
    for (const [glass, outward] of [
      [camper.mirrorGlass.left, 1],
      [camper.mirrorGlass.right, -1],
    ] as const) {
      if (!glass) continue;
      const rt = new THREE.WebGLRenderTarget(320, 512);
      const cam = new THREE.PerspectiveCamera(38, 0.625, 0.4, 150);
      const material = new THREE.MeshBasicMaterial({ map: rt.texture });
      // Spiegelbild: U-Koordinaten der Flächen spiegeln (robuster als
      // Textur-Transformation, die bei Render-Targets nicht greift)
      flipU(glass.geometry);
      glass.material = material;
      // Bild-in-Bild-Quad für das Desktop-Cockpit
      const quadGeo = new THREE.PlaneGeometry(2, 2);
      flipU(quadGeo);
      const quad = new THREE.Mesh(quadGeo, material);
      quad.visible = false;
      this.quadScene.add(quad);
      this.entries.push({ rt, cam, glass, outward, quad });
    }
  }

  /** Rendert beide Spiegelbilder. Muss vor dem Hauptrender laufen. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camper: CamperModel, interiorOn: boolean): void {
    if (this.entries.length === 0) return;
    const group = camper.group;
    group.updateWorldMatrix(true, true);
    const fwd = new THREE.Vector3();
    const left = new THREE.Vector3();
    const up = new THREE.Vector3();
    const m = group.matrixWorld;
    fwd.setFromMatrixColumn(m, 0);   // Fahrzeug +X in Renderkoordinaten
    left.setFromMatrixColumn(m, 1);  // Fahrzeug +Y
    up.setFromMatrixColumn(m, 2);    // Fahrzeug +Z

    // Spiegel zeigen die Außenhülle, nicht den Innenraum
    if (interiorOn) camper.setInterior(false);
    const xrWasEnabled = renderer.xr.enabled;
    renderer.xr.enabled = false;
    const prevTarget = renderer.getRenderTarget();

    for (const e of this.entries) {
      e.glass.visible = false;
      const pos = new THREE.Vector3();
      e.glass.getWorldPosition(pos);
      e.cam.position.copy(pos);
      e.cam.up.copy(up);
      // Blick nach hinten, ganz leicht nach außen und zum Boden geneigt.
      // Die Neigung ist so gewählt, dass die eigene Fahrzeugflanke am
      // Innenrand sichtbar bleibt (Referenz beim Rangieren, wie real).
      const target = pos
        .clone()
        .addScaledVector(fwd, -25)
        .addScaledVector(left, e.outward * 1.1)
        .addScaledVector(up, -1.0);
      e.cam.lookAt(target);
      renderer.setRenderTarget(e.rt);
      renderer.render(scene, e.cam);
      e.glass.visible = true;
    }

    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = xrWasEnabled;
    if (interiorOn) camper.setInterior(true);
  }

  /**
   * Bild-in-Bild-Spiegel für das Desktop-Cockpit (oben links/rechts).
   * Nach dem Hauptrender aufrufen; in VR unnötig (Kopf drehen genügt).
   */
  renderPiP(renderer: THREE.WebGLRenderer, width: number, height: number): void {
    if (this.entries.length === 0) return;
    const pw = Math.min(Math.round(width * 0.17), 170);
    const ph = Math.round(pw * 1.6);
    const margin = 10;
    const top = height - ph - 54; // unterhalb der Kopfzeile
    renderer.setScissorTest(true);
    for (const e of this.entries) {
      const x = e.outward === 1 ? margin : width - pw - margin;
      renderer.setViewport(x, top, pw, ph);
      renderer.setScissor(x, top, pw, ph);
      e.quad.visible = true;
      renderer.render(this.quadScene, this.quadCam);
      e.quad.visible = false;
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
  }
}
