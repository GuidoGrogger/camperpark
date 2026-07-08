/** Einparkhilfe-Akustik: Piepfrequenz steigt bei Annäherung (Spec 9.2). */
export class ParkBeeper {
  enabled = true;
  private ctx: AudioContext | null = null;
  private nextBeep = 0;
  private continuous: OscillatorNode | null = null;

  private ensureCtx(): AudioContext | null {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Bei erster Nutzergeste aufrufen (Autoplay-Policy). */
  unlock(): void {
    this.ensureCtx();
  }

  update(minDist: number, now: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      this.stopContinuous();
      return;
    }
    const WARN = 1.2;   // ab hier piepen
    const SOLID = 0.32; // ab hier Dauerton
    if (minDist <= SOLID) {
      this.startContinuous();
      return;
    }
    this.stopContinuous();
    if (minDist > WARN) return;
    // Intervall 120 ms (nah) .. 650 ms (fern)
    const t = (minDist - SOLID) / (WARN - SOLID);
    const interval = 0.12 + t * 0.53;
    if (now >= this.nextBeep) {
      this.beep(880, 0.07, 0.25);
      this.nextBeep = now + interval;
    }
  }

  collision(): void {
    if (!this.enabled) return;
    this.beep(220, 0.25, 0.4);
    if ('vibrate' in navigator) navigator.vibrate(120);
  }

  private beep(freq: number, dur: number, gainV: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'square';
    gain.gain.value = gainV;
    gain.gain.setTargetAtTime(0, ctx.currentTime + dur * 0.7, 0.02);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  }

  private startContinuous(): void {
    if (this.continuous || !this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = 880;
    osc.type = 'square';
    gain.gain.value = 0.22;
    osc.connect(gain).connect(this.ctx.destination);
    osc.start();
    this.continuous = osc;
  }

  private stopContinuous(): void {
    if (this.continuous) {
      this.continuous.stop();
      this.continuous = null;
    }
  }
}
