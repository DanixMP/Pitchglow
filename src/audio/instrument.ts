import { sharedContext } from './context';
import {
  BANK_RATE, chordNotes, INSTRUMENTS, STRIKE_SECONDS, synthesizeStrike,
  type Chord, type Instrument, type InstrumentNote,
} from '../dsp/instruments';

interface Strike {
  midi: number;
  start: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
  note?: InstrumentNote;
}

/** One input (pointer or computer key) can play several strings. Releasing it only ends its own voices. */
export class InstrumentPlayer {
  sound: Instrument = 'piano';
  chord: Chord = 'single';
  private readonly bank = new Map<string, AudioBuffer>();
  private readonly held = new Map<string, Strike[]>();
  private recording: { start: number; notes: InstrumentNote[] } | null = null;

  get pitches(): number[] {
    return [...this.held.values()].flatMap((group) => group.map((s) => s.midi));
  }

  get elapsed(): number {
    return this.recording ? sharedContext().currentTime - this.recording.start : 0;
  }

  begin(): void {
    this.releaseAll();
    this.recording = { start: sharedContext().currentTime, notes: [] };
  }

  finish(): InstrumentNote[] {
    this.releaseAll();
    const notes = this.recording?.notes ?? [];
    this.recording = null;
    return notes;
  }

  press(id: string, root: number): void {
    if (this.held.has(id)) return;
    const ctx = sharedContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const notes = chordNotes(root, this.chord, this.sound);
    const buffers = notes.map(({ midi }) => {
      const key = this.sound + midi;
      let buffer = this.bank.get(key);
      if (!buffer) {
        const samples = synthesizeStrike(this.sound, midi);
        buffer = ctx.createBuffer(1, samples.length, BANK_RATE);
        buffer.copyToChannel(samples, 0);
        if (this.bank.size >= 36) this.bank.delete(this.bank.keys().next().value!);
        this.bank.set(key, buffer);
      }
      return buffer;
    });
    const now = ctx.currentTime;
    this.held.set(id, notes.map(({ midi, delay }, i) => {
      const source = ctx.createBufferSource();
      source.buffer = buffers[i];
      const gain = ctx.createGain();
      source.connect(gain).connect(ctx.destination);
      const start = now + delay;
      source.start(start);
      const strike: Strike = { midi, source, gain, start };
      if (this.recording) {
        strike.note = { midi, start: start - this.recording.start, duration: STRIKE_SECONDS };
        this.recording.notes.push(strike.note);
      }
      return strike;
    }));
  }

  release(id: string): void {
    const voices = this.held.get(id);
    if (!voices) return;
    this.held.delete(id);
    const now = sharedContext().currentTime;
    for (const { gain, start, source, note } of voices) {
      const end = Math.max(start + 0.045, now);
      const stop = end + INSTRUMENTS[this.sound].release;
      gain.gain.setValueAtTime(1, end);
      gain.gain.linearRampToValueAtTime(0, stop);
      source.stop(stop);
      if (note) note.duration = Math.min(STRIKE_SECONDS, end - start);
    }
  }

  releaseAll(): void {
    for (const id of this.held.keys()) this.release(id);
  }
}
