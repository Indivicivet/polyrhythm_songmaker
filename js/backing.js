(function (PolySong) {
  "use strict";

  // Auto-select complementary bass & chord backing voices based on the chosen main instrument
  const BACKING_PAIRINGS = {
    piano: {
      bass: { id: "bass_guitar", label: "Bass Guitar" },
      chords: { id: "piano_lh", label: "Piano Left Hand" },
    },
    marimba: {
      bass: { id: "bass_guitar", label: "Bass Guitar" },
      chords: { id: "epiano_pad", label: "Warm E-Piano" },
    },
    synth: {
      bass: { id: "synth_bass", label: "Analog Synth Bass" },
      chords: { id: "synth_pad", label: "Analog Poly-Pad" },
    },
    strings: {
      bass: { id: "synth_bass", label: "Deep Sub-Bass" },
      chords: { id: "string_pad", label: "Warm String Pad" },
    },
    woodwind: {
      bass: { id: "upright_bass", label: "Upright Bass" },
      chords: { id: "harp_chords", label: "Soft Harp Chords" },
    },
  };

  function getBackingPairing(melodyInstrument) {
    return BACKING_PAIRINGS[melodyInstrument] || BACKING_PAIRINGS.marimba;
  }

  // Clamp a bass MIDI note into a warm, punchy, non-muddy register (E1..E3 -> prefer C2..D3)
  function fitToBassRegister(midi) {
    let m = midi - 12;
    while (m < 36) m += 12; // Floor at C2 (65.4Hz) so laptop speakers still hear it cleanly
    while (m > 52) m -= 12; // Ceiling at E3 (164.8Hz) so it stays beneath melody & chords
    return m;
  }

  // Build harmonic windows aligned to Pulse 1 beats (the primary harmonic pulse of the polyrhythm)
  function buildHarmonicWindows(metrics) {
    const primary = metrics.activePulses[0];
    const rawBeats = PolySong.Polyrhythm.getPulseSteps(metrics, primary.slot);
    if (!rawBeats.length) {
      return [{ start: 0, end: metrics.totalSteps }];
    }

    // If Pulse 1 has very fast subdivisions (>8 beats per cycle), pair beats so harmony stays steady
    let beatSteps = rawBeats;
    if (primary.count > 8) {
      beatSteps = rawBeats.filter((_, idx) => idx % 2 === 0);
    }

    const windows = [];
    for (let i = 0; i < beatSteps.length; i++) {
      const start = beatSteps[i];
      const end = i + 1 < beatSteps.length ? beatSteps[i + 1] : metrics.totalSteps;
      if (end > start) {
        windows.push({ start, end });
      }
    }
    return windows;
  }

  // Candidate triads built for the active scale & root
  function buildCandidateTriads(scaleId, rootPc) {
    const root = ((rootPc % 12) + 12) % 12;
    const candidates = [];

    if (scaleId === "chromatic") {
      // Major and minor triads on all 12 pitch classes
      for (let r = 0; r < 12; r++) {
        candidates.push({
          rootPc: (root + r) % 12,
          pcs: [(root + r) % 12, (root + r + 4) % 12, (root + r + 7) % 12],
          quality: "maj",
          isTonic: r === 0,
        });
        candidates.push({
          rootPc: (root + r) % 12,
          pcs: [(root + r) % 12, (root + r + 3) % 12, (root + r + 7) % 12],
          quality: "min",
          isTonic: false,
        });
      }
      return candidates;
    }

    // For Pentatonic, derive full diatonic triads from the parent Major scale so harmonies sound lush
    const diatonicIntervals =
      scaleId === "minor" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];

    for (let deg = 0; deg < 7; deg++) {
      const p0 = (root + diatonicIntervals[deg]) % 12;
      const p2 = (root + diatonicIntervals[(deg + 2) % 7]) % 12;
      const p4 = (root + diatonicIntervals[(deg + 4) % 7]) % 12;
      const thirdSpan = (p2 - p0 + 12) % 12;
      const fifthSpan = (p4 - p0 + 12) % 12;
      const quality =
        fifthSpan === 6 ? "dim" : thirdSpan === 4 ? "maj" : "min";

      candidates.push({
        degree: deg,
        rootPc: p0,
        pcs: [p0, p2, p4],
        quality,
        isTonic: deg === 0,
      });
    }
    return candidates;
  }

  function pitchClassDist(a, b) {
    const d = Math.abs(((a - b) % 12 + 12) % 12);
    return Math.min(d, 12 - d);
  }

  function collectWindowNotes(notes, pitchRows, wStart, wEnd) {
    const out = [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const nEnd = n.start + n.length;
      const overlapStart = Math.max(n.start, wStart);
      const overlapEnd = Math.min(nEnd, wEnd);
      if (overlapEnd <= overlapStart) continue;
      const rowInfo = pitchRows[n.row];
      if (!rowInfo) continue;
      const midi = rowInfo.midi + (n.accidental || 0);
      out.push({
        note: n,
        row: n.row,
        midi,
        pc: ((midi % 12) + 12) % 12,
        overlap: overlapEnd - overlapStart,
        startsInWindow: n.start >= wStart && n.start < wEnd,
      });
    }
    return out;
  }

  function scoreTriadForWindow(triad, activeNotes, bassRootPc, prevRootPc, isFirstWindow) {
    let score = 0;

    // Avoid harsh diminished triads unless heavily supported
    if (triad.quality === "dim") score -= 1.6;
    if (isFirstWindow && triad.isTonic) score += 1.1;

    // Strong alignment with explicit or predicted bass root
    if (bassRootPc !== null) {
      if (triad.rootPc === bassRootPc) score += 4.2;
      else if (triad.pcs[1] === bassRootPc) score += 1.4; // 1st inversion slash chord
      else if (triad.pcs[2] === bassRootPc) score += 0.5;
      else score -= 1.2;
    }

    for (let i = 0; i < activeNotes.length; i++) {
      const an = activeNotes[i];
      const w = Math.min(2.5, 0.7 + an.overlap * 0.25) * (an.startsInWindow ? 1.2 : 0.85);
      const pc = an.pc;
      if (pc === triad.pcs[0]) {
        score += 2.6 * w;
      } else if (pc === triad.pcs[1]) {
        score += 2.5 * w;
      } else if (pc === triad.pcs[2]) {
        score += 2.0 * w;
      } else {
        // Penalize minor-second rubs against any chord tone
        let minSemitoneRub = 12;
        for (let c = 0; c < 3; c++) {
          const d = pitchClassDist(pc, triad.pcs[c]);
          if (d < minSemitoneRub) minSemitoneRub = d;
        }
        if (minSemitoneRub === 1) {
          score -= 2.4 * w;
        } else if (minSemitoneRub === 2) {
          // 9th / 6th / sus2 color tone: gentle neutral/slight positive
          score += 0.35 * w;
        }
      }
    }

    // Smooth harmonic progression preference (common-tone stay or circle-of-fifths motion)
    if (prevRootPc !== null) {
      const delta = (triad.rootPc - prevRootPc + 12) % 12;
      if (delta === 0) score += 0.55;
      else if (delta === 5 || delta === 7) score += 0.65; // 4th / 5th motion
      else if (delta === 2 || delta === 10 || delta === 3 || delta === 9) score += 0.35;
    }

    return score;
  }

  // Smooth voice-leading in the mid-low backing register (C3..G4 = MIDI 48..67)
  function voiceTriad(triad, prevMidis, maxTopMidi) {
    const lowBound = 48; // C3
    const highBound = Math.max(62, Math.min(69, maxTopMidi || 67));
    const pcs = triad.pcs;

    // Generate clean close-position voicings in the target register
    const options = [];
    for (let inv = 0; inv < 3; inv++) {
      const ordered = [pcs[inv], pcs[(inv + 1) % 3], pcs[(inv + 2) % 3]];
      for (let baseOct = 3; baseOct <= 5; baseOct++) {
        let m0 = baseOct * 12 + ordered[0];
        let m1 = baseOct * 12 + ordered[1];
        while (m1 <= m0) m1 += 12;
        let m2 = baseOct * 12 + ordered[2];
        while (m2 <= m1) m2 += 12;

        if (m0 >= lowBound && m2 <= highBound) {
          options.push([m0, m1, m2]);
        }
      }
    }

    if (!options.length) {
      // Safe fallback around C3-G3
      let m0 = 48 + pcs[0];
      let m1 = 48 + pcs[1];
      while (m1 <= m0) m1 += 12;
      let m2 = 48 + pcs[2];
      while (m2 <= m1) m2 += 12;
      return [m0, m1, m2];
    }

    const centerTarget = 58; // Bb3
    let best = options[0];
    let bestCost = Infinity;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      let cost = 0;
      if (prevMidis && prevMidis.length === 3) {
        cost +=
          Math.abs(opt[0] - prevMidis[0]) +
          Math.abs(opt[1] - prevMidis[1]) +
          Math.abs(opt[2] - prevMidis[2]);
      } else {
        const avg = (opt[0] + opt[1] + opt[2]) / 3;
        cost += Math.abs(avg - centerTarget) * 1.4;
      }
      // Subtle preference for root-position stability on first chord
      if (!prevMidis && opt[0] % 12 === triad.rootPc) {
        cost -= 1.2;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = opt;
      }
    }

    return best;
  }

  function analyzeBacking(song, metrics, pitchRows) {
    const pairing = getBackingPairing(song.melodyInstrument);
    if (!song.notes || !song.notes.length) {
      return {
        bassEvents: [],
        chordEvents: [],
        pairing,
      };
    }

    const scale = PolySong.Theory.SCALES[song.scale] || PolySong.Theory.SCALES.major;
    const lowestOctaveLimit = scale.intervals.length; // rows 0..lowestOctaveLimit-1 are the lowest octave
    const windows = buildHarmonicWindows(metrics);
    const candidates = buildCandidateTriads(song.scale, song.root);

    // Pre-scan explicit lowest-octave notes per window
    const windowInfo = windows.map((w) => {
      const active = collectWindowNotes(song.notes, pitchRows, w.start, w.end);
      const lowNotes = active
        .filter((a) => a.row < lowestOctaveLimit)
        .sort((a, b) => a.note.start - b.note.start || a.midi - b.midi);
      const upperNotes = active.filter((a) => a.row >= lowestOctaveLimit);
      return {
        start: w.start,
        end: w.end,
        active,
        lowNotes,
        upperNotes,
        anchorMidi: lowNotes.length ? lowNotes[0].midi : null,
      };
    });

    // Pass 1: Determine best harmonic triad & bass pitch for every window (extrapolating in gaps!)
    const bassEvents = [];
    const chordEvents = [];
    let prevRootPc = null;
    let prevBassMidi = null;
    let prevChordMidis = null;

    // Helper to look ahead for the next explicit bass anchor (for smooth approach extrapolation in gaps)
    function findNextAnchorMidi(fromIdx) {
      for (let j = fromIdx + 1; j < windowInfo.length; j++) {
        if (windowInfo[j].anchorMidi !== null) return windowInfo[j].anchorMidi;
      }
      for (let j = 0; j < fromIdx; j++) {
        if (windowInfo[j].anchorMidi !== null) return windowInfo[j].anchorMidi;
      }
      return null;
    }

    for (let i = 0; i < windowInfo.length; i++) {
      const w = windowInfo[i];
      const wLen = w.end - w.start;

      // Determine bass root PC for harmonic scoring
      let explicitBassPc = w.anchorMidi !== null ? ((w.anchorMidi % 12) + 12) % 12 : null;

      // Score candidate triads
      let chosenTriad = candidates[0];
      if (w.active.length > 0) {
        let bestScore = -Infinity;
        for (let c = 0; c < candidates.length; c++) {
          const sc = scoreTriadForWindow(
            candidates[c],
            w.active,
            explicitBassPc,
            prevRootPc,
            i === 0
          );
          if (sc > bestScore) {
            bestScore = sc;
            chosenTriad = candidates[c];
          }
        }
      } else if (prevRootPc !== null) {
        // Silent gap window: hold previous harmony or step toward next anchor's dominant/tonic
        const nextAnchor = findNextAnchorMidi(i);
        const nextPc = nextAnchor !== null ? ((nextAnchor % 12) + 12) % 12 : prevRootPc;
        const holdMatch = candidates.find((c) => c.rootPc === prevRootPc);
        const domPc = (nextPc + 7) % 12;
        const domMatch = candidates.find((c) => c.rootPc === domPc && c.quality !== "dim");
        // On the final gap right before a new explicit anchor, prefer a leading V chord if diatonic
        const nextIsAnchor = i + 1 < windowInfo.length && windowInfo[i + 1].anchorMidi !== null;
        if (nextIsAnchor && domMatch && domPc !== prevRootPc) {
          chosenTriad = domMatch;
        } else if (holdMatch) {
          chosenTriad = holdMatch;
        }
      }

      // Build Auto-Bass events for this window
      if (w.lowNotes.length > 0) {
        // Follow explicit lowest-octave notes tightly, and extrapolate if a large tail gap remains
        const startingLow = w.lowNotes.filter((ln) => ln.startsInWindow);
        if (startingLow.length > 0) {
          // Deduplicate by start step (pick lowest pitch if lowest-octave chord)
          const byStart = new Map();
          for (let k = 0; k < startingLow.length; k++) {
            const ln = startingLow[k];
            if (!byStart.has(ln.note.start) || ln.midi < byStart.get(ln.note.start).midi) {
              byStart.set(ln.note.start, ln);
            }
          }
          const sortedStarts = Array.from(byStart.values()).sort(
            (a, b) => a.note.start - b.note.start
          );
          for (let k = 0; k < sortedStarts.length; k++) {
            const cur = sortedStarts[k];
            const nextBoundary = k + 1 < sortedStarts.length ? sortedStarts[k + 1].note.start : w.end;
            const bassMidi = fitToBassRegister(cur.midi);
            // Extend gently through gaps inside the beat window up to the next beat/note
            const dur = Math.max(cur.note.length, nextBoundary - cur.note.start);
            bassEvents.push({
              start: cur.note.start,
              length: Math.min(dur, metrics.totalSteps - cur.note.start),
              midi: bassMidi,
              isPredicted: false,
            });
            prevBassMidi = bassMidi;
          }
        } else {
          // A held lowest-octave note from an earlier window continues across this beat
          const heldLow = w.lowNotes[0];
          const bassMidi = fitToBassRegister(heldLow.midi);
          // Only re-articulate if no prior bass event already covers this beat
          const alreadyCovered = bassEvents.some(
            (b) => b.start <= w.start && b.start + b.length > w.start
          );
          if (!alreadyCovered) {
            bassEvents.push({
              start: w.start,
              length: wLen,
              midi: bassMidi,
              isPredicted: false,
            });
            prevBassMidi = bassMidi;
          }
        }
      } else {
        // Gap with no lowest-octave note: extrapolate bass root from inferred harmony & smooth voice leading
        let targetMidi = fitToBassRegister(48 + chosenTriad.rootPc);
        if (prevBassMidi !== null) {
          // Choose octave of chosenTriad.rootPc closest to previous bass note within [36, 52]
          let bestM = targetMidi;
          let bestDist = Math.abs(targetMidi - prevBassMidi);
          for (let cand = 36 + chosenTriad.rootPc; cand <= 52; cand += 12) {
            const d = Math.abs(cand - prevBassMidi);
            if (d < bestDist) {
              bestDist = d;
              bestM = cand;
            }
          }
          targetMidi = bestM;
        }
        bassEvents.push({
          start: w.start,
          length: wLen,
          midi: targetMidi,
          isPredicted: true,
        });
        prevBassMidi = targetMidi;
      }

      // Build Auto-Chord voicing for this window
      // Keep chords below the lowest active upper melody note when feasible so melody stays clear
      let melodyFloor = 69;
      if (w.upperNotes.length > 0) {
        const minUpper = Math.min(...w.upperNotes.map((u) => u.midi));
        melodyFloor = Math.max(60, Math.min(69, minUpper - 1));
      }
      const voiced = voiceTriad(chosenTriad, prevChordMidis, melodyFloor);
      chordEvents.push({
        start: w.start,
        length: wLen,
        midis: voiced,
        rootPc: chosenTriad.rootPc,
        quality: chosenTriad.quality,
      });

      prevRootPc = chosenTriad.rootPc;
      prevChordMidis = voiced;
    }

    return {
      bassEvents,
      chordEvents,
      pairing,
    };
  }

  PolySong.Backing = {
    BACKING_PAIRINGS,
    getBackingPairing,
    analyzeBacking,
  };
})(window.PolySong = window.PolySong || {});
