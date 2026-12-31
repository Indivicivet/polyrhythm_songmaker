(function (PolySong) {
  "use strict";

  const STORAGE_KEY = "polysong_state_v1";
  const MAX_HISTORY = 80;

  const DRUM_DEFS = [
    { id: "hat", label: "Hat", shortLabel: "HH", color: "#0ea5e9", shape: "diamond", midiNote: 42 },
    { id: "clap", label: "Clap", shortLabel: "CL", color: "#f97316", shape: "burst", midiNote: 39 },
    { id: "snare", label: "Snare", shortLabel: "SN", color: "#8b5cf6", shape: "triangle", midiNote: 38 },
    { id: "kick", label: "Kick", shortLabel: "KK", color: "#2563eb", shape: "circle", midiNote: 36 },
  ];

  const MELODY_INSTRUMENTS = [
    { id: "marimba", label: "Marimba" },
    { id: "piano", label: "Piano" },
    { id: "synth", label: "Synth" },
    { id: "strings", label: "Strings" },
    { id: "woodwind", label: "Woodwind" },
  ];

  const DRUM_KITS = [
    { id: "electronic", label: "Electronic" },
    { id: "acoustic", label: "Acoustic" },
    { id: "wood", label: "Wood" },
  ];

  const REVERB_ROOMS = [
    { id: "room", label: "Room", duration: 1.15, decay: 2.8, preDelay: 0.012 },
    { id: "hall", label: "Hall", duration: 2.3, decay: 2.3, preDelay: 0.022 },
    { id: "cathedral", label: "Cathedral", duration: 3.9, decay: 2.0, preDelay: 0.032 },
  ];

  const RATIO_PRESETS = [
    { label: "3:5", pulses: [3, 5, null], cycles: 2 },
    { label: "2:3", pulses: [2, 3, null], cycles: 2 },
    { label: "3:4", pulses: [3, 4, null], cycles: 2 },
    { label: "4:5", pulses: [4, 5, null], cycles: 1 },
    { label: "5:6", pulses: [5, 6, null], cycles: 1 },
    { label: "2:3:5", pulses: [2, 3, 5], cycles: 1 },
    { label: "3:4:5", pulses: [3, 4, 5], cycles: 1 },
    { label: "4:6:7", pulses: [4, 6, 7], cycles: 1 },
    { label: "4 (Straight)", pulses: [4, null, null], cycles: 2 },
  ];

  let nextNoteId = 1;

  function makeNote(row, start, length, accidental) {
    return {
      id: nextNoteId++,
      row,
      start,
      length: Math.max(1, length || 1),
      accidental: accidental === 1 ? 1 : accidental === -1 ? -1 : 0,
    };
  }

  function createEmptyDrums() {
    return {
      hat: [],
      clap: [],
      snare: [],
      kick: [],
    };
  }

  function createDefaultSong() {
    return {
      version: 1,
      pulses: [3, 5, null],
      subdiv: 1,
      cycles: 2,
      bpm: 112,
      bpmAnchor: "0", // "0" | "1" | "2" | "cycle"
      scale: "major",
      root: 0, // C
      startOctave: 3,
      octaves: 2.5,
      melodyInstrument: "marimba",
      drumKit: "electronic",
      reverbWet: 0.3,
      reverbRoom: "hall",
      showSnare: true,
      autoBass: true,
      autoChords: true,
      sidechain: true,
      sidechainDepth: 0.75,
      mix: {
        melody: 1,
        drums: 1,
        bass: 1,
        chords: 1,
      },
      viewMode: "all", // "all" | "beats"
      notes: [],
      drums: createEmptyDrums(),
    };
  }

  // Curated starter songs showcasing 3:5, held notes, reverb, accidentals, and 4:6:7!
  function buildPresetSongs() {
    // 1. 3:5 Shimmer (30 steps = 2 cycles of 15)
    // Pulse 3 hits: 0, 5, 10 | 15, 20, 25
    // Pulse 5 hits: 0, 3, 6, 9, 12 | 15, 18, 21, 24, 27
    const shimmer = createDefaultSong();
    shimmer.pulses = [3, 5, null];
    shimmer.cycles = 2;
    shimmer.bpm = 108;
    shimmer.octaves = 2.5;
    shimmer.melodyInstrument = "piano";
    shimmer.reverbWet = 0.35;
    shimmer.notes = [
      // Held bass foundation on Pulse 3
      makeNote(0, 0, 5, 0),   // C3 held across beat 1 of 3
      makeNote(4, 5, 5, 0),   // G3
      makeNote(5, 10, 5, 0),  // A3
      makeNote(3, 15, 5, 0),  // F3
      makeNote(4, 20, 5, 0),  // G3
      makeNote(0, 25, 5, 0),  // C3
      // Sparkling upper melody weaving along Pulse 5 (with a held blue-note F# and Bb!)
      makeNote(7, 0, 3, 0),   // C4
      makeNote(9, 3, 3, 0),   // E4
      makeNote(11, 6, 3, 0),  // G4
      makeNote(13, 9, 3, 0),  // B4
      makeNote(14, 12, 3, 0), // C5
      makeNote(12, 15, 3, 0), // A4
      makeNote(11, 18, 3, 0), // G4
      makeNote(10, 21, 3, 1), // F#4 (right-click sharp!)
      makeNote(11, 24, 3, 0), // G4
      makeNote(16, 27, 3, 0), // E5
    ];
    shimmer.drums = {
      kick: [0, 5, 10, 15, 20, 25], // Pulse 3
      hat: [0, 3, 6, 9, 12, 15, 18, 21, 24, 27], // Pulse 5
      clap: [5, 15, 20],
      snare: [10, 25],
    };

    // 2. 4:5 Cascade (40 steps = 2 cycles of 20)
    // Pulse 4 hits: 0, 5, 10, 15 | 20, 25, 30, 35
    // Pulse 5 hits: 0, 4, 8, 12, 16 | 20, 24, 28, 32, 36
    const cascade45 = createDefaultSong();
    cascade45.pulses = [4, 5, null];
    cascade45.cycles = 2;
    cascade45.bpm = 116;
    cascade45.scale = "major";
    cascade45.root = 0;
    cascade45.octaves = 3;
    cascade45.melodyInstrument = "marimba";
    cascade45.reverbWet = 0.34;
    cascade45.notes = [
      // Held harmonic foundation on Pulse 4 (5 steps each)
      makeNote(0, 0, 5, 0),    // C3
      makeNote(4, 0, 5, 0),    // G3
      makeNote(5, 5, 5, 0),    // A3
      makeNote(9, 5, 5, 0),    // E4
      makeNote(3, 10, 5, 0),   // F3
      makeNote(7, 10, 5, 0),   // C4
      makeNote(4, 15, 5, 0),   // G3
      makeNote(8, 15, 5, 0),   // D4
      makeNote(3, 20, 5, 0),   // F3
      makeNote(7, 20, 5, 0),   // C4
      makeNote(3, 25, 5, 1),   // F#3 (sharp accidental)
      makeNote(8, 25, 5, 0),   // D4
      makeNote(4, 30, 5, 0),   // G3
      makeNote(6, 30, 5, 0),   // B3
      makeNote(4, 35, 5, 0),   // G3
      makeNote(6, 35, 5, -1),  // Bb3 (flat accidental)
      // Upper cascading melody along Pulse 5 (4 steps each)
      makeNote(16, 0, 4, 0),   // E5
      makeNote(15, 4, 4, 0),   // D5
      makeNote(14, 8, 4, 0),   // C5
      makeNote(12, 12, 4, 0),  // A4
      makeNote(13, 16, 4, 0),  // B4
      makeNote(14, 20, 4, 0),  // C5
      makeNote(15, 24, 4, 0),  // D5
      makeNote(16, 28, 4, 0),  // E5
      makeNote(18, 32, 4, 0),  // G5
      makeNote(21, 36, 4, 0),  // C6
    ];
    cascade45.drums = {
      kick: [0, 5, 10, 15, 20, 25, 30, 35], // Pulse 4
      hat: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36], // Pulse 5
      clap: [10, 30],
      snare: [16, 36],
    };

    // 3. 3:4 Ambient Drift (24 steps = 2 cycles of 12)
    const drift = createDefaultSong();
    drift.pulses = [3, 4, null];
    drift.cycles = 2;
    drift.bpm = 104;
    drift.scale = "major";
    drift.root = 2; // D Major
    drift.octaves = 3;
    drift.melodyInstrument = "strings";
    drift.reverbWet = 0.5;
    drift.notes = [
      makeNote(0, 0, 8, 0),
      makeNote(4, 8, 4, 0),
      makeNote(3, 12, 8, 0),
      makeNote(4, 20, 4, 0),
      makeNote(9, 0, 3, 0),
      makeNote(11, 3, 3, 0),
      makeNote(14, 6, 6, 0),
      makeNote(13, 12, 3, 0),
      makeNote(11, 15, 3, 0),
      makeNote(10, 18, 3, 0),
      makeNote(9, 21, 3, 0),
    ];
    drift.drums = {
      kick: [0, 4, 8, 12, 16, 20], // Pulse 3
      hat: [0, 3, 6, 9, 12, 15, 18, 21], // Pulse 4
      clap: [6, 18],
      snare: [],
    };

    // 3. 4:6:7 Polyrhythm Playground (84 steps = 1 cycle)
    // Pulse 4: 0, 21, 42, 63
    // Pulse 6: 0, 14, 28, 42, 56, 70
    // Pulse 7: 0, 12, 24, 36, 48, 60, 72
    const chaos = createDefaultSong();
    chaos.pulses = [4, 6, 7];
    chaos.cycles = 1;
    chaos.bpm = 96;
    chaos.scale = "pentatonic";
    chaos.root = 0;
    chaos.octaves = 3;
    chaos.melodyInstrument = "marimba";
    chaos.reverbWet = 0.32;
    chaos.viewMode = "beats";
    chaos.notes = [
      // Pulse 4 held bass
      makeNote(0, 0, 21, 0),
      makeNote(3, 21, 21, 0),
      makeNote(4, 42, 21, 0),
      makeNote(2, 63, 21, 0),
      // Pulse 6 mid chordal melody
      makeNote(5, 0, 10, 0),
      makeNote(7, 14, 10, 0),
      makeNote(8, 28, 10, 0),
      makeNote(7, 42, 10, 0),
      makeNote(6, 56, 10, 0),
      makeNote(8, 70, 10, 0),
      // Pulse 7 sparkling top arpeggio
      makeNote(10, 0, 6, 0),
      makeNote(11, 12, 6, 0),
      makeNote(12, 24, 6, 0),
      makeNote(13, 36, 6, 0),
      makeNote(14, 48, 6, 0),
      makeNote(12, 60, 6, 0),
      makeNote(15, 72, 6, 0),
    ];
    chaos.drums = {
      kick: [0, 21, 42, 63], // Pulse 4
      clap: [0, 14, 28, 42, 56, 70], // Pulse 6
      hat: [0, 12, 24, 36, 48, 60, 72], // Pulse 7
      snare: [42],
    };

    // 4. 5:7 Chromatic Flair (35 steps = 1 cycle)
    const fiveSeven = createDefaultSong();
    fiveSeven.pulses = [5, 7, null];
    fiveSeven.cycles = 1;
    fiveSeven.bpm = 128;
    fiveSeven.scale = "major";
    fiveSeven.root = 0;
    fiveSeven.octaves = 2.5;
    fiveSeven.melodyInstrument = "synth";
    fiveSeven.reverbWet = 0.28;
    fiveSeven.notes = [
      // Pulse 5 (every 7)
      makeNote(0, 0, 7, 0),
      makeNote(6, 7, 7, -1),  // Bb3 (flat!)
      makeNote(5, 14, 7, 0),  // A3
      makeNote(5, 21, 7, -1), // Ab3 (flat!)
      makeNote(4, 28, 7, 0),  // G3
      // Pulse 7 (every 5)
      makeNote(7, 0, 4, 0),
      makeNote(9, 5, 4, 0),
      makeNote(11, 10, 4, 0),
      makeNote(13, 15, 4, -1), // Bb4
      makeNote(14, 20, 4, 0),
      makeNote(11, 25, 4, 0),
      makeNote(10, 30, 5, 1),  // F#4
    ];
    fiveSeven.drums = {
      kick: [0, 7, 14, 21, 28],
      hat: [0, 5, 10, 15, 20, 25, 30],
      clap: [14, 28],
      snare: [7, 21],
    };

    return [
      { id: "shimmer-3-5", name: "3:5 Shimmer", song: shimmer },
      { id: "cascade-4-5", name: "4:5 Cascade", song: cascade45 },
      { id: "drift-3-4", name: "3:4 Ambient Drift", song: drift },
      { id: "chaos-4-6-7", name: "4:6:7 Playground", song: chaos },
      { id: "flair-5-7", name: "5:7 Jazz Accidentals", song: fiveSeven },
    ];
  }

  function cloneSong(song) {
    return {
      ...song,
      pulses: song.pulses.slice(),
      mix: {
        melody: song.mix ? song.mix.melody : 1,
        drums: song.mix ? song.mix.drums : 1,
        bass: song.mix ? song.mix.bass : 1,
        chords: song.mix ? song.mix.chords : 1,
      },
      notes: song.notes.map((n) => ({ ...n })),
      drums: {
        hat: (song.drums.hat || []).slice(),
        clap: (song.drums.clap || []).slice(),
        snare: (song.drums.snare || []).slice(),
        kick: (song.drums.kick || []).slice(),
      },
    };
  }

  function sanitizeSong(raw) {
    const base = createDefaultSong();
    if (!raw || typeof raw !== "object") return base;

    base.pulses = PolySong.Polyrhythm.normalizePulses(raw.pulses);
    base.subdiv = Math.max(1, Math.min(4, Math.round(Number(raw.subdiv) || 1)));
    base.cycles = Math.max(1, Math.min(16, Math.round(Number(raw.cycles) || 2)));
    base.bpm = Math.max(40, Math.min(240, Math.round(Number(raw.bpm) || 112)));
    base.bpmAnchor = ["0", "1", "2", "cycle"].includes(String(raw.bpmAnchor))
      ? String(raw.bpmAnchor)
      : "0";
    base.scale = PolySong.Theory.SCALES[raw.scale] ? raw.scale : "major";
    base.root = ((Math.round(Number(raw.root) || 0) % 12) + 12) % 12;
    base.startOctave = Math.max(1, Math.min(5, Math.round(Number(raw.startOctave) || 3)));
    base.octaves = PolySong.Theory.OCTAVE_OPTIONS.includes(Number(raw.octaves))
      ? Number(raw.octaves)
      : 2.5;
    base.melodyInstrument = MELODY_INSTRUMENTS.some((m) => m.id === raw.melodyInstrument)
      ? raw.melodyInstrument
      : "marimba";
    base.drumKit = DRUM_KITS.some((d) => d.id === raw.drumKit)
      ? raw.drumKit
      : "electronic";
    base.reverbWet = Math.max(0, Math.min(1, Number(raw.reverbWet ?? 0.3)));
    base.reverbRoom = REVERB_ROOMS.some((r) => r.id === raw.reverbRoom)
      ? raw.reverbRoom
      : "hall";
    base.showSnare = raw.showSnare !== false;
    base.autoBass = raw.autoBass !== false;
    base.autoChords = raw.autoChords !== false;
    base.sidechain = raw.sidechain !== false;
    base.sidechainDepth = Math.max(0, Math.min(1, Number(raw.sidechainDepth ?? 0.75)));
    const rawMix = raw.mix && typeof raw.mix === "object" ? raw.mix : {};
    base.mix = {
      melody: Math.max(0, Math.min(1.5, Number(rawMix.melody ?? 1))),
      drums: Math.max(0, Math.min(1.5, Number(rawMix.drums ?? 1))),
      bass: Math.max(0, Math.min(1.5, Number(rawMix.bass ?? 1))),
      chords: Math.max(0, Math.min(1.5, Number(rawMix.chords ?? 1))),
    };
    base.viewMode = raw.viewMode === "beats" ? "beats" : "all";

    const metrics = PolySong.Polyrhythm.computeGridMetrics(
      base.pulses,
      base.subdiv,
      base.cycles
    );
    base.subdiv = metrics.subdiv;
    base.cycles = metrics.cycles;
    const rowCount = PolySong.Theory.getRowCount(base.scale, base.octaves);

    if (Array.isArray(raw.notes)) {
      const cleaned = [];
      for (let i = 0; i < raw.notes.length; i++) {
        const n = raw.notes[i];
        if (!n) continue;
        const row = Math.round(Number(n.row));
        const start = Math.round(Number(n.start));
        const len = Math.max(1, Math.round(Number(n.length) || 1));
        if (row < 0 || row >= rowCount || start < 0 || start >= metrics.totalSteps) continue;
        const clampedLen = Math.min(len, metrics.totalSteps - start);
        const acc = PolySong.Theory.supportsAccidentals(base.scale)
          ? n.accidental === 1
            ? 1
            : n.accidental === -1
            ? -1
            : 0
          : 0;
        cleaned.push(makeNote(row, start, clampedLen, acc));
      }
      base.notes = resolveRowOverlapsAll(cleaned);
    }

    if (raw.drums && typeof raw.drums === "object") {
      DRUM_DEFS.forEach((d) => {
        const arr = Array.isArray(raw.drums[d.id]) ? raw.drums[d.id] : [];
        const unique = new Set();
        for (let i = 0; i < arr.length; i++) {
          const s = Math.round(Number(arr[i]));
          if (s >= 0 && s < metrics.totalSteps) unique.add(s);
        }
        base.drums[d.id] = Array.from(unique).sort((a, b) => a - b);
      });
    }

    return base;
  }

  function resolveRowOverlapsAll(notes) {
    const byRow = new Map();
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (!byRow.has(n.row)) byRow.set(n.row, []);
      byRow.get(n.row).push(n);
    }
    const result = [];
    byRow.forEach((rowNotes) => {
      rowNotes.sort((a, b) => a.start - b.start);
      for (let i = 0; i < rowNotes.length; i++) {
        const cur = rowNotes[i];
        const prev = result.length && result[result.length - 1].row === cur.row
          ? result[result.length - 1]
          : null;
        if (prev && prev.start + prev.length > cur.start) {
          if (prev.start === cur.start) {
            // Keep the later/longer note
            result[result.length - 1] = cur;
            continue;
          }
          prev.length = Math.max(1, cur.start - prev.start);
        }
        result.push(cur);
      }
    });
    return result;
  }

  function findNoteAt(song, row, step) {
    for (let i = 0; i < song.notes.length; i++) {
      const n = song.notes[i];
      if (n.row === row && step >= n.start && step < n.start + n.length) {
        return n;
      }
    }
    return null;
  }

  function upsertNote(song, row, start, length, accidental, totalSteps) {
    const clampedStart = Math.max(0, Math.min(totalSteps - 1, start));
    const clampedLen = Math.max(1, Math.min(totalSteps - clampedStart, length));
    const end = clampedStart + clampedLen;

    // Trim or remove overlapping notes on the same row
    const kept = [];
    for (let i = 0; i < song.notes.length; i++) {
      const n = song.notes[i];
      if (n.row !== row) {
        kept.push(n);
        continue;
      }
      const nEnd = n.start + n.length;
      if (nEnd <= clampedStart || n.start >= end) {
        kept.push(n);
      } else if (n.start < clampedStart) {
        // Trim tail before new note
        kept.push({ ...n, length: clampedStart - n.start });
        if (nEnd > end) {
          kept.push(makeNote(n.row, end, nEnd - end, n.accidental));
        }
      } else if (nEnd > end) {
        // Trim head after new note
        kept.push(makeNote(n.row, end, nEnd - end, n.accidental));
      }
    }

    const created = makeNote(row, clampedStart, clampedLen, accidental);
    kept.push(created);
    song.notes = kept;
    return created;
  }

  function removeNoteById(song, id) {
    song.notes = song.notes.filter((n) => n.id !== id);
  }

  function toggleDrumStep(song, drumId, step) {
    const arr = song.drums[drumId] || [];
    const idx = arr.indexOf(step);
    if (idx >= 0) {
      arr.splice(idx, 1);
      song.drums[drumId] = arr;
      return false;
    }
    arr.push(step);
    arr.sort((a, b) => a - b);
    song.drums[drumId] = arr;
    return true;
  }

  function isDrumPopulatedOnPulse(song, metrics, drumId, slot) {
    const pulseSteps = PolySong.Polyrhythm.getPulseSteps(metrics, slot);
    if (!pulseSteps.length) return false;
    const set = new Set(song.drums[drumId] || []);
    for (let i = 0; i < pulseSteps.length; i++) {
      if (!set.has(pulseSteps[i])) return false;
    }
    return true;
  }

  // Toggles all beats of polyrhythm pulse `slot` for `drumId`.
  // If all beats of that pulse are already active, clears those beats; otherwise populates them.
  function toggleDrumPulse(song, metrics, drumId, slot) {
    const pulseSteps = PolySong.Polyrhythm.getPulseSteps(metrics, slot);
    if (!pulseSteps.length) return false;
    const set = new Set(song.drums[drumId] || []);
    const allPresent = pulseSteps.every((s) => set.has(s));
    if (allPresent) {
      pulseSteps.forEach((s) => set.delete(s));
    } else {
      pulseSteps.forEach((s) => set.add(s));
    }
    song.drums[drumId] = Array.from(set).sort((a, b) => a - b);
    return !allPresent;
  }

  // Proportionally remap notes & drums when stepsPerCycle changes (exact for subdiv changes & multiples!)
  function remapSongTiming(song, oldMetrics, newMetrics) {
    const ratio = newMetrics.stepsPerCycle / oldMetrics.stepsPerCycle;
    const remappedNotes = [];
    for (let i = 0; i < song.notes.length; i++) {
      const n = song.notes[i];
      const oldCycle = Math.floor(n.start / oldMetrics.stepsPerCycle);
      if (oldCycle >= newMetrics.cycles) continue;
      const oldLocal = n.start % oldMetrics.stepsPerCycle;
      const newLocal = Math.round(oldLocal * ratio);
      const newStart = oldCycle * newMetrics.stepsPerCycle + newLocal;
      if (newStart >= newMetrics.totalSteps) continue;
      const newLen = Math.max(
        1,
        Math.min(Math.round(n.length * ratio), newMetrics.totalSteps - newStart)
      );
      remappedNotes.push(makeNote(n.row, newStart, newLen, n.accidental));
    }
    song.notes = resolveRowOverlapsAll(remappedNotes);

    DRUM_DEFS.forEach((d) => {
      const oldHits = song.drums[d.id] || [];
      const set = new Set();
      for (let i = 0; i < oldHits.length; i++) {
        const s = oldHits[i];
        const oldCycle = Math.floor(s / oldMetrics.stepsPerCycle);
        if (oldCycle >= newMetrics.cycles) continue;
        const oldLocal = s % oldMetrics.stepsPerCycle;
        const newStart = oldCycle * newMetrics.stepsPerCycle + Math.round(oldLocal * ratio);
        if (newStart >= 0 && newStart < newMetrics.totalSteps) {
          set.add(newStart);
        }
      }
      song.drums[d.id] = Array.from(set).sort((a, b) => a - b);
    });
  }

  // Compact serialization for shareable URL hash
  function encodeSongToHash(song) {
    const compact = {
      v: 1,
      p: song.pulses,
      sd: song.subdiv,
      c: song.cycles,
      b: song.bpm,
      ba: song.bpmAnchor,
      sc: song.scale,
      r: song.root,
      so: song.startOctave,
      o: song.octaves,
      mi: song.melodyInstrument,
      dk: song.drumKit,
      rw: Math.round(song.reverbWet * 100) / 100,
      rr: song.reverbRoom,
      ss: song.showSnare ? 1 : 0,
      ab: song.autoBass ? 1 : 0,
      ac: song.autoChords ? 1 : 0,
      scb: song.sidechain ? 1 : 0,
      scd: Math.round((song.sidechainDepth ?? 0.75) * 100) / 100,
      mx: [
        Math.round(((song.mix && song.mix.melody) ?? 1) * 100) / 100,
        Math.round(((song.mix && song.mix.drums) ?? 1) * 100) / 100,
        Math.round(((song.mix && song.mix.bass) ?? 1) * 100) / 100,
        Math.round(((song.mix && song.mix.chords) ?? 1) * 100) / 100,
      ],
      vm: song.viewMode,
      n: song.notes.map((n) =>
        n.accidental ? [n.row, n.start, n.length, n.accidental] : [n.row, n.start, n.length]
      ),
      d: song.drums,
    };
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeSongFromHash(hashStr) {
    const cleaned = hashStr.replace(/^#?(s=)?/, "").trim();
    if (!cleaned) return null;
    try {
      const b64 = cleaned.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const compact = JSON.parse(new TextDecoder().decode(bytes));
      if (!compact || typeof compact !== "object") return null;
      return sanitizeSong({
        pulses: compact.p,
        subdiv: compact.sd,
        cycles: compact.c,
        bpm: compact.b,
        bpmAnchor: compact.ba,
        scale: compact.sc,
        root: compact.r,
        startOctave: compact.so,
        octaves: compact.o,
        melodyInstrument: compact.mi,
        drumKit: compact.dk,
        reverbWet: compact.rw,
        reverbRoom: compact.rr,
        showSnare: compact.ss !== 0,
        autoBass: compact.ab !== 0,
        autoChords: compact.ac !== 0,
        sidechain: compact.scb !== 0,
        sidechainDepth: compact.scd !== undefined ? compact.scd : 0.75,
        mix: Array.isArray(compact.mx)
          ? {
              melody: compact.mx[0],
              drums: compact.mx[1],
              bass: compact.mx[2],
              chords: compact.mx[3],
            }
          : undefined,
        viewMode: compact.vm,
        notes: Array.isArray(compact.n)
          ? compact.n.map((a) => ({
              row: a[0],
              start: a[1],
              length: a[2],
              accidental: a[3] || 0,
            }))
          : [],
        drums: compact.d,
      });
    } catch (_err) {
      return null;
    }
  }

  function saveToLocalStorage(song) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(song));
    } catch (_err) {
      // Ignore storage quota or private mode failures
    }
  }

  function loadFromLocalStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return sanitizeSong(JSON.parse(raw));
    } catch (_err) {
      return null;
    }
  }

  class HistoryManager {
    constructor(initialSong) {
      this.undoStack = [];
      this.redoStack = [];
      this.current = cloneSong(initialSong);
    }

    push(songSnapshot) {
      this.undoStack.push(cloneSong(this.current));
      if (this.undoStack.length > MAX_HISTORY) {
        this.undoStack.shift();
      }
      this.redoStack.length = 0;
      this.current = cloneSong(songSnapshot);
    }

    undo() {
      if (!this.undoStack.length) return null;
      this.redoStack.push(cloneSong(this.current));
      this.current = this.undoStack.pop();
      return cloneSong(this.current);
    }

    redo() {
      if (!this.redoStack.length) return null;
      this.undoStack.push(cloneSong(this.current));
      this.current = this.redoStack.pop();
      return cloneSong(this.current);
    }

    canUndo() {
      return this.undoStack.length > 0;
    }

    canRedo() {
      return this.redoStack.length > 0;
    }
  }

  PolySong.State = {
    DRUM_DEFS,
    MELODY_INSTRUMENTS,
    DRUM_KITS,
    REVERB_ROOMS,
    RATIO_PRESETS,
    makeNote,
    createEmptyDrums,
    createDefaultSong,
    buildPresetSongs,
    cloneSong,
    sanitizeSong,
    findNoteAt,
    upsertNote,
    removeNoteById,
    toggleDrumStep,
    isDrumPopulatedOnPulse,
    toggleDrumPulse,
    remapSongTiming,
    encodeSongToHash,
    decodeSongFromHash,
    saveToLocalStorage,
    loadFromLocalStorage,
    HistoryManager,
  };
})(window.PolySong = window.PolySong || {});
