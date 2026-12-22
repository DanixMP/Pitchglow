// A small offline sound bank. Preview and recorded parts share the same synthesized strikes.
import { midiToFreq } from './notes';

export const INSTRUMENTS = {
  piano: { name: 'Piano', octave: 4, release: 0.24, hue: 190 },
  guitar: { name: 'Guitar', octave: 3, release: 0.15, hue: 26 },
  bass: { name: 'Bass', octave: 2, release: 0.09, hue: 268 },
};
export type Instrument = keyof typeof INSTRUMENTS;
export type Chord = 'single' | 'major' | 'minor';

export interface InstrumentNote {
  midi: number;
  start: number;
  duration: number;
}

export const BANK_RATE = 24000;
export const STRIKE_SECONDS = 5;

export function chordNotes(root: number, chord: Chord, sound: Instrument): { midi: number; delay: number }[] {
  const steps = chord === 'single' ? [0] : [0, chord === 'major' ? 4 : 3, 7];
  return steps.map((step, i) => ({ midi: root + step, delay: sound === 'guitar' ? i * 0.019 : 0 }));
}

/** Damped sinusoid via a two-sample recurrence. The higher partials die out first. */
function partial(out: Float32Array, hz: number, amplitude: number, decay: number): void {
  if (hz >= BANK_RATE * 0.48) return;
  const w = (2 * Math.PI * hz) / BANK_RATE;
  const r = Math.exp(-1 / (decay * BANK_RATE));
  const a = 2 * r * Math.cos(w);
  const b = r * r;
  let prev = 0;
  let y = Math.sin(w) * amplitude;
  const length = Math.min(out.length, Math.ceil(8 * decay * BANK_RATE));
  for (let i = 0; i < length; i++) {
    out[i] += y;
    const next = a * y - b * prev;
    prev = y;
    y = next;
  }
}

export function synthesizeStrike(sound: Instrument, midi: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(BANK_RATE * STRIKE_SECONDS);
  const f = midiToFreq(midi);
  if (sound === 'piano') {
    // Stretched upper partials, a slightly detuned second string and a bright hammer transient.
    const decay = Math.min(1.6, 1.1 * Math.sqrt(260 / f));
    for (const [i, level] of [1, 0.52, 0.32, 0.14, 0.12, 0.08, 0.035, 0.02].entries()) {
      const n = i + 1;
      const hz = f * n * Math.sqrt(1 + 0.00022 * (n * n - 1));
      partial(out, hz, 0.123 * level, decay / (1 + 0.32 * i));
      partial(out, hz * 1.0017, 0.07 * level, decay / (1 + 0.55 * i));
    }
    partial(out, 5.4 * f, 0.046, 0.024);
  } else if (sound === 'guitar') {
    // Pluck near the bridge. Pick position creates notches in the string spectrum.
    for (let n = 1; n <= 18; n++) {
      partial(out, n * f, 0.32 * Math.sin(n * 0.58) / Math.pow(n, 1.32), 0.95 / (1 + 0.17 * n));
    }
    partial(out, 107, 0.04, 0.055);
    partial(out, 203, 0.024, 0.04);
  } else {
    partial(out, f, 0.25, 1.15);
    partial(out, 2 * f, 0.115, 0.62);
    partial(out, 3 * f, 0.055, 0.26);
    partial(out, 5 * f, 0.035, 0.065);
  }
  const attack = BANK_RATE * (sound === 'guitar' ? 0.001 : 0.005);
  for (let i = 0; i < attack; i++) out[i] *= i / attack;
  const fade = BANK_RATE * 0.06;
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** Mix a performance into one mono asset, keeping release tails and overlapping notes. */
export function renderPart(sound: Instrument, notes: readonly InstrumentNote[]): Float32Array<ArrayBuffer> {
  const release = INSTRUMENTS[sound].release;
  const end = notes.reduce((max, n) => Math.max(max, n.start + Math.min(STRIKE_SECONDS, n.duration + release)), 0);
  const out = new Float32Array(Math.ceil(end * BANK_RATE));
  const strikes = new Map<number, Float32Array>();
  for (const n of notes) {
    let strike = strikes.get(n.midi);
    if (!strike) {
      strike = synthesizeStrike(sound, n.midi);
      strikes.set(n.midi, strike);
    }
    const start = Math.round(n.start * BANK_RATE);
    const hold = n.duration * BANK_RATE;
    const tail = release * BANK_RATE;
    const count = Math.min(strike.length, Math.ceil(hold + tail), out.length - start);
    for (let i = 0; i < count; i++) out[start + i] += strike[i] * Math.min(1, (hold + tail - i) / tail);
  }
  let peak = 1;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 1) for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}
