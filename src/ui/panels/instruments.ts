import type { Session } from '../../app/session';
import { openProject, type AppStore } from '../../app/state';
import { InstrumentPlayer } from '../../audio/instrument';
import { INSTRUMENTS, type Chord, type Instrument, type InstrumentNote } from '../../dsp/instruments';
import { isBlackKey, noteName } from '../../dsp/notes';
import { effectiveGain, trackSemitones } from '../../project/model';
import { litColor } from '../colors';
import { $ } from '../dom';
import { formatTime } from '../format';
import type { PianoRoll } from '../piano-roll';

const LETTERS = 'AWSEDFTGYHUJK';

export function mountInstruments(store: AppStore, session: Session, roll: PianoRoll): void {
  const player = new InstrumentPlayer();
  const toggle = $<HTMLButtonElement>('instrument-toggle');
  const body = $('instrument-body');
  const keyboard = $('instrument-keys');
  const down = $<HTMLButtonElement>('octave-down');
  const up = $<HTMLButtonElement>('octave-up');
  const chord = $<HTMLSelectElement>('instrument-chord');
  const midi = $<HTMLButtonElement>('instrument-midi');
  const record = $<HTMLButtonElement>('part-record');
  const hint = $('part-hint');
  const pitches = $('playing-pitches');
  let octave = INSTRUMENTS.piano.octave;
  let armed = false;
  let capture: { offset: number; keyShift: number } | null = null;
  let pending: { sound: Instrument; notes: InstrumentNote[]; offset: number; keyShift: number } | null = null;
  let timer = 0;
  let saving = false;
  const sounds = (Object.keys(INSTRUMENTS) as Instrument[]).map((sound) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seg';
    button.textContent = INSTRUMENTS[sound].name;
    button.addEventListener('click', () => {
      if (sound !== player.sound) {
        releaseAll();
        player.sound = sound;
        octave = INSTRUMENTS[sound].octave;
        updateOctave();
      }
      show(true);
    });
    $('instrument-sounds').append(button);
    return { button, sound };
  });

  const root = () => (octave + 1) * 12;
  let whites = 0;
  const keys = [...LETTERS].map((letter, i) => {
    const key = document.createElement('button');
    key.type = 'button';
    key.style.setProperty('--key-color', litColor(i));
    if (isBlackKey(i)) {
      key.className = 'sharp';
      key.style.left = `${whites * 12.5}%`;
    } else whites++;
    key.textContent = letter;
    key.dataset.index = String(i);
    key.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      key.setPointerCapture(e.pointerId);
      press('pointer' + e.pointerId, root() + i);
    });
    key.addEventListener('lostpointercapture', (e) => release('pointer' + e.pointerId));
    key.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      press('accessible' + i, root() + i);
      window.setTimeout(() => release('accessible' + i), 300);
    });
    keyboard.append(key);
    return key;
  });

  function updateOctave(): void {
    down.disabled = octave <= 1;
    up.disabled = octave >= 5;
    $('octave-label').textContent = 'Oct ' + octave;
    keys.forEach((key, i) => {
      key.title = `${noteName(root() + i)} (${LETTERS[i]})`;
      key.setAttribute('aria-label', key.title);
      key.dataset.note = noteName(root() + i);
    });
  }

  function refreshKeys(): void {
    const held = [...new Set(player.pitches)];
    roll.setInstrumentKeys(held);
    pitches.textContent = held.map(noteName).join(' ');
    keys.forEach((key, i) => key.classList.toggle('sounding', held.includes(root() + i)));
  }

  function press(id: string, note: number): void {
    if (armed && !capture) {
      const state = store.get();
      const pos = session.player.currentTime;
      capture = { offset: pos < state.duration ? pos : 0, keyShift: openProject(state)?.keyShift ?? 0 };
      player.begin();
      timer = window.setInterval(() => {
        if (player.elapsed >= 180) finish();
        else hint.textContent = 'Recording · ' + formatTime(player.elapsed);
      }, 200);
      refresh();
    }
    player.press(id, note);
    refreshKeys();
  }

  function release(id: string): void {
    player.release(id);
    refreshKeys();
  }

  function releaseAll(): void {
    player.releaseAll();
    refreshKeys();
  }

  function stopCapture(): void {
    armed = false;
    window.clearInterval(timer);
    const target = capture;
    capture = null;
    const notes = player.finish();
    refreshKeys();
    if (target && notes.length) pending = { ...target, notes, sound: player.sound };
  }

  function finish(): void {
    if (armed) stopCapture();
    const part = pending;
    if (part) {
      saving = true;
      const { projectId, openId } = store.get();
      session.run(async () => {
        try {
          const state = store.get();
          if (projectId !== state.projectId || openId !== state.openId || session.isLive) return;
          await session.saveInstrumentPart(part.sound, part.notes, part.offset, part.keyShift);
          pending = null;
        } finally {
          saving = false;
          refresh();
        }
      });
    }
    refresh();
  }

  function refresh(): void {
    for (const { button, sound } of sounds) {
      const selected = !body.hidden && player.sound === sound;
      button.classList.toggle('is-on', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.disabled = !!capture;
    }
    const { mode, importing, calibrating } = store.get();
    const live = mode === 'recording' || mode === 'listening';
    record.disabled = saving || live || importing || calibrating;
    record.classList.toggle('is-recording', armed);
    record.textContent = capture || pending ? 'Save part' : armed ? 'Cancel' : 'Record part';
    toggle.disabled = !!capture;
    hint.textContent = saving ? 'Saving…' : capture ? 'Recording · ' + formatTime(player.elapsed)
      : armed ? 'Play the first note to start · 3 min max'
      : live ? 'Stop the mic to record a part'
      : pending ? INSTRUMENTS[pending.sound].name + ' ready to save ' + (store.get().projectId ? 'in this song' : 'in a new song')
      : 'Click a key or type the letters shown';
  }

  function show(open: boolean): void {
    if (!open) {
      armed = false;
      releaseAll();
    }
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    session.onInstrumentKey = open ? (note, on, source) => {
      if (on) press(source + note, note);
      else release(source + note);
    } : null;
    session.syncKeys();
    refresh();
  }

  toggle.addEventListener('click', () => show(!!body.hidden));
  down.addEventListener('click', () => { releaseAll(); octave--; updateOctave(); });
  up.addEventListener('click', () => { releaseAll(); octave++; updateOctave(); });
  chord.addEventListener('change', () => {
    player.chord = chord.value as Chord;
    chord.blur();
  });
  midi.addEventListener('click', () => void session.startMidi());
  record.addEventListener('click', () => {
    if (armed || pending) return finish();
    armed = true;
    refresh();
  });
  window.addEventListener('blur', releaseAll);
  document.addEventListener('keydown', (e) => {
    if (body.hidden || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (e.target instanceof Element && e.target.closest('input:not([type=range]):not([type=checkbox]),select,textarea,[contenteditable]')) return;
    const i = LETTERS.indexOf(e.key.toUpperCase());
    if (i < 0 || e.key.length !== 1) return;
    e.preventDefault();
    if (!e.repeat) press('key' + e.code, root() + i);
  });
  document.addEventListener('keyup', (e) => {
    if (!body.hidden) release('key' + e.code);
  });

  store.watch((s) => s.midi, ({ status, devices }) => {
    midi.classList.toggle('is-on', devices.length > 0);
    midi.title = devices.join(', ') || ({
      off: 'Connect a MIDI keyboard', on: 'No MIDI devices connected',
      denied: 'MIDI access denied', unsupported: 'MIDI unavailable',
    })[status];
    midi.disabled = status === 'unsupported';
    midi.textContent = status === 'off' || devices.length ? 'MIDI' : 'No MIDI';
  });

  store.watch((s) => [s.projectId, s.openId, s.mode] as const, () => {
    // Keep the performance in memory if the user switches songs or starts the mic.
    if (armed) stopCapture();
    if (pending && !saving) {
      pending.offset = 0;
      pending.keyShift = openProject(store.get())?.keyShift ?? 0;
    }
    refresh();
  }, { shallow: true });
  store.watch((s) => [s.mode, s.importing, s.calibrating] as const, refresh, { shallow: true });
  store.watch((s) => s.mode === 'playback' ? openProject(s) : null, (song) => {
    roll.setInstrumentParts(song ? song.tracks.flatMap((track) => {
      if (!track.part || !effectiveGain(track, song.tracks)) return [];
      const shift = trackSemitones(track, song);
      return track.part.notes.map((n) => ({ ...n, midi: n.midi + shift, start: n.start + track.offset }));
    }) : []);
  });
  updateOctave();
}
