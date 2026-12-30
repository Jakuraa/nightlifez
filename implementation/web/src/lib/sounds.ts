import type { Sound } from "@/lib/marketplace/bellTypes";

/** Small sounds made by the browser itself: no files, nothing to load. */
let ctx: AudioContext | null = null;
const get = () => { const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!ctx && C) ctx = new C(); return ctx; };
/** Browsers allow sound only after a tap. Any tap on the page opens it. */
export function unlockSound(): void { const c = get(); if (c && c.state !== "running") void c.resume().catch(() => {}); }
export const soundReady = (): boolean => ctx?.state === "running";
/** start, length, pitch, loudness, kind of wave, pitch at the end */
type Tone = [number, number, number, number, OscillatorType, number?];
const S: Record<Exclude<Sound, "none">, Tone[]> = {
  ring: [0, 0.09, 0.18, 0.27, 0.36, 0.45, 0.54, 0.63, 0.72, 0.81].map((t, i): Tone => [t, 0.09, i % 2 ? 1250 : 1000, 0.5, "square"]),
  cash: [[0, 0.06, 1400, 0.35, "triangle"], [0.07, 0.06, 1800, 0.35, "triangle"], [0.16, 0.7, 2637, 0.4, "sine"], [0.16, 0.6, 3951, 0.18, "sine"]],
  chime: [[0, 0.5, 784, 0.45, "sine"], [0.16, 0.5, 988, 0.45, "sine"], [0.32, 0.9, 1319, 0.45, "sine"]],
  bell: [[0, 1.2, 1047, 0.45, "sine"], [0, 0.9, 2794, 0.16, "sine"], [0.35, 1.2, 1047, 0.4, "sine"]],
  pop: [[0, 0.13, 420, 0.6, "sine", 880]]
};
export function play(sound: Sound, volume = 80): boolean {
  if (sound === "none" || volume <= 0 || typeof window === "undefined") return true; const c = get(); if (!c) return false; if (c.state !== "running") { unlockSound(); if ((c.state as string) !== "running") return false; }
  const master = c.createGain(); master.gain.value = (volume / 100) * 0.7; master.connect(c.destination);
  for (const [at, len, hz, loud, wave, to] of S[sound]) { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + 0.02 + at; o.type = wave; o.frequency.setValueAtTime(hz, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + len); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(loud, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len); o.connect(g).connect(master); o.start(t); o.stop(t + len + 0.03); }
  return true;
}
