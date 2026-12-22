import { describe, expect, it } from 'vitest';
import { BANK_RATE, chordNotes, INSTRUMENTS, renderPart, synthesizeStrike } from '../src/dsp/instruments';
import { midiToFreq } from '../src/dsp/notes';
import { Yin } from '../src/dsp/yin';
import {
  addTrack, createInstrumentalTrack, createProject, instrumentalOf, trackSemitones, withInstrumental,
} from '../src/project/model';
import { rms } from './signals';

describe('instrument sounds', () => {
  it.each(['piano', 'guitar', 'bass'] as const)('plays %s in tune, with a decaying envelope', (sound) => {
    const midi = 12 * (INSTRUMENTS[sound].octave + 1);
    const strike = synthesizeStrike(sound, midi);
    const yin = new Yin(BANK_RATE, { minFreq: 40 });
    const pitch = yin.detect(strike.subarray(3200));
    expect(Math.abs(pitch!.freq / midiToFreq(midi) - 1)).toBeLessThan(0.005);
    expect(rms(strike.subarray(1000, 5000))).toBeGreaterThan(0.06);
    expect(rms(strike.subarray(-5000))).toBeLessThan(0.01);
    expect(strike[0]).toEqual(0);
  });

  it('strums guitar triads in order and strikes piano chords together', () => {
    expect(chordNotes(60, 'minor', 'guitar')).toEqual([
      { midi: 60, delay: 0 }, { midi: 63, delay: 0.019 }, { midi: 67, delay: 0.038 },
    ]);
    expect(chordNotes(60, 'major', 'piano')).toEqual([
      { midi: 60, delay: 0 }, { midi: 64, delay: 0 }, { midi: 67, delay: 0 },
    ]);
    expect(chordNotes(36, 'single', 'bass')).toEqual([{ midi: 36, delay: 0 }]);
  });

  it('keeps timing, releases the last key smoothly and bounds overlapping strikes', () => {
    const note = { midi: 60, start: 0.25, duration: 0.5 };
    const mix = renderPart('piano', Array(10).fill(note));
    expect(mix.length).toBe(Math.ceil((0.75 + INSTRUMENTS.piano.release) * BANK_RATE));
    expect(rms(mix.subarray(0, BANK_RATE / 4))).toBe(0);
    expect(rms(mix.subarray(BANK_RATE / 4, BANK_RATE / 2))).toBeGreaterThan(0.1);
    expect(mix.every((v) => Math.abs(v) <= 1)).toBe(true);
    expect(Math.abs(mix.at(-1)!)).toBeLessThan(0.001);
  });

  it('keeps recorded parts alongside a replaced beat and accounts for the key shift when played', () => {
    const project = createProject('Song');
    const part = {
      ...createInstrumentalTrack({ id: 'a', name: 'Guitar' }),
      part: { sound: 'guitar' as const, notes: [] },
      pitch: -3,
    };
    const song = addTrack(project, part);
    expect(instrumentalOf(song)).toBeNull();
    const beat = createInstrumentalTrack({ id: 'b', name: 'Beat' });
    const next = createInstrumentalTrack({ id: 'c', name: 'New beat' });
    const updated = withInstrumental(withInstrumental(song, beat), next);
    expect(instrumentalOf(updated)).toEqual(next);
    expect(updated.tracks).toEqual([next, part]);
    expect(trackSemitones(part, { ...updated, keyShift: 3 })).toBe(0);
    expect(trackSemitones(part, { ...updated, keyShift: 5 })).toBe(2);
  });
});
