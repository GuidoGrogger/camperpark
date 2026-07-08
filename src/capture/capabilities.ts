import type { CaptureBundle, ReconstructionResult, Reconstructor } from '../types.ts';

// Modul A/B (Meilenstein 3+): Fähigkeits-Erkennung und Rekonstruktions-
// Schnittstelle. Die eigentliche Aufnahme/Rekonstruktion ist vorbereitet,
// aber noch nicht implementiert (siehe Roadmap in der Spec, Abschnitt 18).

export interface Capabilities {
  camera: boolean;
  webxrVR: boolean;
  webxrAR: boolean;
  webgpu: boolean;
}

export async function detectCapabilities(): Promise<Capabilities> {
  let webxrAR = false;
  let webxrVR = false;
  const nav = navigator as Navigator & { xr?: { isSessionSupported(m: string): Promise<boolean> } };
  if (nav.xr) {
    try {
      webxrAR = await nav.xr.isSessionSupported('immersive-ar');
    } catch {
      webxrAR = false;
    }
    try {
      webxrVR = await nav.xr.isSessionSupported('immersive-vr');
    } catch {
      webxrVR = false;
    }
  }
  return {
    camera: !!navigator.mediaDevices?.getUserMedia,
    webxrVR,
    webxrAR,
    webgpu: 'gpu' in navigator,
  };
}

/** Platzhalter, bis On-Device-Rekonstruktion (M3) implementiert ist. */
export class StubReconstructor implements Reconstructor {
  reconstruct(_input: CaptureBundle): Promise<ReconstructionResult> {
    return Promise.reject(
      new Error(
        'Die 3D-Rekonstruktion aus Kameraaufnahmen ist in dieser Version noch nicht enthalten (Meilenstein 3). ' +
        'Szenen können manuell metrisch aufgebaut werden (✏️ Hindernis).'
      )
    );
  }
}

export function renderScanInfo(caps: Capabilities): string {
  const yn = (b: boolean) => (b ? '✅ verfügbar' : '❌ nicht verfügbar');
  return `
    <table>
      <tr><td>WebXR VR (immersive-vr)</td><td>${yn(caps.webxrVR)}</td></tr>
      <tr><td>WebXR AR / Passthrough</td><td>${yn(caps.webxrAR)}</td></tr>
      <tr><td>Kamera (getUserMedia)</td><td>${yn(caps.camera)}</td></tr>
      <tr><td>WebGPU</td><td>${yn(caps.webgpu)}</td></tr>
    </table>
    <p class="fine">Der Umgebungs-Scan nutzt die WebXR Plane-/Mesh-Erkennung der
    Meta Quest: Das Headset liefert Wände, Boden und Möbel als metrische Formen
    (kein Kamerabild nötig). Voraussetzung: auf der Quest einmal das
    <strong>Space Setup</strong> ausführen (Einstellungen → Physischer Raum) und die
    App über <strong>HTTPS</strong> öffnen. Im Meta Quest Browser funktioniert die
    Mesh-Erkennung am zuverlässigsten; Wolvic eignet sich für den VR-Fahrmodus.
    Hindernisse lassen sich außerdem jederzeit manuell anlegen (✏️, Draufsicht).</p>`;
}
