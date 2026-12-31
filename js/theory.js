(function (PolySong) {
  "use strict";

  const ROOT_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

  // Diatonic spelling templates for 7-note scales (Major & Natural Minor) so sharps/flats read musically
  const LETTER_NAMES = ["C", "D", "E", "F", "G", "A", "B"];
  const LETTER_SEMITONES = [0, 2, 4, 5, 7, 9, 11];

  const SCALES = {
    major: {
      id: "major",
      label: "Major",
      shortLabel: "Maj",
      intervals: [0, 2, 4, 5, 7, 9, 11],
      diatonic: true,
    },
    minor: {
      id: "minor",
      label: "Minor",
      shortLabel: "Min",
      intervals: [0, 2, 3, 5, 7, 8, 10],
      diatonic: true,
    },
    pentatonic: {
      id: "pentatonic",
      label: "Pentatonic",
      shortLabel: "Pent",
      intervals: [0, 2, 4, 7, 9],
      diatonic: true,
    },
    chromatic: {
      id: "chromatic",
      label: "Chromatic",
      shortLabel: "Chrom",
      intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      diatonic: false,
    },
  };

  // Chrome Music Lab / Boomwhacker rainbow palette mapped by pitch class relative to root (0..11)
  const DEGREE_COLORS_7 = [
    { fill: "#e63946", dark: "#b91c2b", text: "#ffffff" }, // 1: Red
    { fill: "#f77f00", dark: "#c76400", text: "#ffffff" }, // 2: Orange
    { fill: "#eab308", dark: "#b58504", text: "#1e293b" }, // 3: Golden Yellow
    { fill: "#65a30d", dark: "#497709", text: "#ffffff" }, // 4: Leaf Green
    { fill: "#0d9488", dark: "#0a6f66", text: "#ffffff" }, // 5: Teal
    { fill: "#3b5bdb", dark: "#2740a8", text: "#ffffff" }, // 6: Indigo Blue
    { fill: "#9333ea", dark: "#6f22b5", text: "#ffffff" }, // 7: Purple
  ];

  const DEGREE_COLORS_5 = [
    DEGREE_COLORS_7[0],
    DEGREE_COLORS_7[1],
    DEGREE_COLORS_7[2],
    DEGREE_COLORS_7[4],
    DEGREE_COLORS_7[5],
  ];

  const CHROMATIC_COLORS = [
    { fill: "#e63946", dark: "#b91c2b", text: "#ffffff" }, // C
    { fill: "#ef5b25", dark: "#be4215", text: "#ffffff" }, // C#
    { fill: "#f77f00", dark: "#c76400", text: "#ffffff" }, // D
    { fill: "#f59e0b", dark: "#bf7804", text: "#1e293b" }, // D#
    { fill: "#eab308", dark: "#b58504", text: "#1e293b" }, // E
    { fill: "#65a30d", dark: "#497709", text: "#ffffff" }, // F
    { fill: "#16a34a", dark: "#117a37", text: "#ffffff" }, // F#
    { fill: "#0d9488", dark: "#0a6f66", text: "#ffffff" }, // G
    { fill: "#0284c7", dark: "#036496", text: "#ffffff" }, // G#
    { fill: "#3b5bdb", dark: "#2740a8", text: "#ffffff" }, // A
    { fill: "#7c3aed", dark: "#5b21b6", text: "#ffffff" }, // A#
    { fill: "#a21caf", dark: "#7c1487", text: "#ffffff" }, // B
  ];

  const OCTAVE_OPTIONS = [2, 2.5, 3, 3.5, 4];

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function midiToPitchName(midi, preferFlat) {
    const namesSharp = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
    const namesFlat = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
    const pc = ((midi % 12) + 12) % 12;
    const oct = Math.floor(midi / 12) - 1;
    const name = preferFlat ? namesFlat[pc] : namesSharp[pc];
    return name + oct;
  }

  // Returns clean accidental pitch description for context menu and tooltips
  function formatNoteWithAccidental(rowInfo, accidental) {
    const acc = accidental || 0;
    const midi = rowInfo.midi + acc;
    if (acc === 0) {
      return {
        midi,
        label: rowInfo.name,
        shortLabel: rowInfo.shortName,
        enharmonic: "",
      };
    }

    const sym = acc > 0 ? "♯" : "♭";
    const basePitch = rowInfo.basePitchName; // e.g. "F" or "B♭"
    const actualName = midiToPitchName(midi, acc < 0);

    // If base note already has an accidental, show the resulting canonical pitch cleanly
    if (basePitch.includes("♯") || basePitch.includes("♭")) {
      return {
        midi,
        label: actualName,
        shortLabel: sym,
        enharmonic: "",
      };
    }

    const spelled = basePitch + sym + rowInfo.octave;
    const enharmonic = spelled !== actualName ? actualName : "";
    return {
      midi,
      label: spelled,
      shortLabel: sym,
      enharmonic,
    };
  }

  function getRowCount(scaleId, octaves) {
    const scale = SCALES[scaleId] || SCALES.major;
    const oct = Number(octaves) || 2.5;
    return Math.round(oct * scale.intervals.length) + 1;
  }

  function getRowColor(scaleId, degreeIndex) {
    if (scaleId === "chromatic") {
      return CHROMATIC_COLORS[degreeIndex % 12];
    }
    if (scaleId === "pentatonic") {
      return DEGREE_COLORS_5[degreeIndex % 5];
    }
    return DEGREE_COLORS_7[degreeIndex % 7];
  }

  // Build rows from lowest pitch (row 0) to highest pitch (row N-1)
  function buildPitchRows(scaleId, rootSemitone, startOctave, octaves) {
    const scale = SCALES[scaleId] || SCALES.major;
    const root = ((Number(rootSemitone) || 0) % 12 + 12) % 12;
    const baseOct = Math.max(1, Math.min(5, Math.round(Number(startOctave) || 3)));
    const count = getRowCount(scale.id, octaves);
    const rootMidi = (baseOct + 1) * 12 + root; // C3 = 48, C4 = 60

    // Prefer flat spelling for flat-key roots (F, Bb, Eb, Ab)
    const preferFlats = root === 5 || root === 10 || root === 3 || root === 8;

    // For 7-note scales, assign clean letter names if starting on a natural/flat/sharp root
    const rows = new Array(count);
    for (let r = 0; r < count; r++) {
      const octOffset = Math.floor(r / scale.intervals.length);
      const deg = r % scale.intervals.length;
      const semitoneOffset = octOffset * 12 + scale.intervals[deg];
      const midi = rootMidi + semitoneOffset;
      const fullName = midiToPitchName(midi, preferFlats);
      const oct = Math.floor(midi / 12) - 1;
      const basePitchName = fullName.replace(/-?\d+$/, "");
      const color = getRowColor(scale.id, deg);

      rows[r] = {
        row: r,
        degree: deg,
        isOctaveRoot: deg === 0,
        midi,
        octave: oct,
        basePitchName,
        name: fullName,
        shortName: basePitchName,
        color,
      };
    }
    return rows;
  }

  function supportsAccidentals(scaleId) {
    const scale = SCALES[scaleId] || SCALES.major;
    return scale.diatonic;
  }

  PolySong.Theory = {
    ROOT_NAMES,
    LETTER_NAMES,
    LETTER_SEMITONES,
    SCALES,
    OCTAVE_OPTIONS,
    midiToFreq,
    midiToPitchName,
    formatNoteWithAccidental,
    getRowCount,
    getRowColor,
    buildPitchRows,
    supportsAccidentals,
  };
})(window.PolySong = window.PolySong || {});
