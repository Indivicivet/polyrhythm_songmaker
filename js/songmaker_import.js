(function (PolySong) {
  "use strict";

  const P = PolySong.Polyrhythm;
  const T = PolySong.Theory;
  const S = PolySong.State;

  const SONG_MAKER_DATA_URL = "https://musiclab.chromeexperiments.com/Song-Maker/data/";
  const SONG_MAKER_MIDI_URL = "https://storage.googleapis.com/song-maker-midifiles-prod/";
  const SONG_MAKER_PAGE_URL = "https://musiclab.chromeexperiments.com/Song-Maker/song/";

  function extractSongMakerId(input) {
    if (!input) return null;
    const str = String(input).trim();
    const urlMatch = str.match(/Song-Maker\/(?:song|data)\/(\d{8,24})/i);
    if (urlMatch) return urlMatch[1];
    const gcsMatch = str.match(/song-maker-midifiles-prod\/(\d{8,24})\.mid/i);
    if (gcsMatch) return gcsMatch[1];
    const rawId = str.match(/^(\d{8,24})$/);
    if (rawId) return rawId[1];
    return null;
  }

  // Standard MIDI File (Format 0 or Format 1) binary parser
  function parseMidiBytes(uint8) {
    const bytes = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8);
    if (bytes.length < 14) {
      throw new Error("File is too small to be a MIDI file.");
    }
    const headerMagic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (headerMagic !== "MThd") {
      throw new Error("Not a valid Standard MIDI file (missing MThd header).");
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerLen = view.getUint32(4, false);
    const format = view.getUint16(8, false);
    const numTracks = view.getUint16(10, false);
    const division = view.getUint16(12, false);
    if (division & 0x8000) {
      throw new Error("SMPTE timecode MIDI files are not supported.");
    }
    const ppq = division || 960;

    let offset = 8 + headerLen;
    let tempoBpm = 120;
    let timeSig = null;
    let maxEndOfTrackTick = 0;
    const rawMelody = [];
    const rawDrums = [];

    for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
      const chunkId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );
      const chunkLen = view.getUint32(offset + 4, false);
      const chunkEnd = Math.min(bytes.length, offset + 8 + chunkLen);
      offset += 8;

      if (chunkId !== "MTrk") {
        offset = chunkEnd;
        continue;
      }

      let p = offset;
      let tick = 0;
      let runningStatus = 0;
      const openNotes = new Map(); // key: `${ch}:${pitch}` -> [{ tick, vel }]

      while (p < chunkEnd) {
        let delta = 0;
        let b;
        do {
          if (p >= chunkEnd) break;
          b = bytes[p++];
          delta = (delta << 7) | (b & 0x7f);
        } while (b & 0x80);
        tick += delta;

        if (p >= chunkEnd) break;
        let status = bytes[p];
        if (status & 0x80) {
          p++;
          if (status < 0xf0) runningStatus = status;
        } else {
          status = runningStatus;
        }

        if (status === 0xff) {
          if (p >= chunkEnd) break;
          const metaType = bytes[p++];
          let metaLen = 0;
          do {
            if (p >= chunkEnd) break;
            b = bytes[p++];
            metaLen = (metaLen << 7) | (b & 0x7f);
          } while (b & 0x80);

          if (metaType === 0x51 && metaLen === 3 && p + 3 <= chunkEnd) {
            const usPerQuarter = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
            if (usPerQuarter > 0) {
              tempoBpm = Math.round(60000000 / usPerQuarter);
            }
          } else if (metaType === 0x58 && metaLen >= 2 && p + 2 <= chunkEnd) {
            timeSig = {
              numerator: bytes[p],
              denominator: Math.pow(2, bytes[p + 1]),
            };
          } else if (metaType === 0x2f) {
            if (tick > maxEndOfTrackTick) maxEndOfTrackTick = tick;
          }
          p += metaLen;
        } else if (status === 0xf0 || status === 0xf7) {
          let syxLen = 0;
          do {
            if (p >= chunkEnd) break;
            b = bytes[p++];
            syxLen = (syxLen << 7) | (b & 0x7f);
          } while (b & 0x80);
          p += syxLen;
        } else {
          const hi = status & 0xf0;
          const ch = status & 0x0f;
          const d1 = p < chunkEnd ? bytes[p++] : 0;
          const d2 = hi === 0xc0 || hi === 0xd0 ? 0 : p < chunkEnd ? bytes[p++] : 0;

          if (hi === 0x90 && d2 > 0) {
            const key = ch + ":" + d1;
            if (!openNotes.has(key)) openNotes.set(key, []);
            openNotes.get(key).push({ startTick: tick, pitch: d1, vel: d2, ch });
          } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
            const key = ch + ":" + d1;
            const stack = openNotes.get(key);
            if (stack && stack.length) {
              const started = stack.shift();
              const durTick = Math.max(1, tick - started.startTick);
              const ev = {
                startTick: started.startTick,
                durTick,
                pitch: started.pitch,
                vel: started.vel,
                ch,
              };
              if (ch === 9) rawDrums.push(ev);
              else rawMelody.push(ev);
            }
          }
        }
      }

      // Close any dangling notes at track end
      openNotes.forEach((stack) => {
        for (let i = 0; i < stack.length; i++) {
          const started = stack[i];
          const ev = {
            startTick: started.startTick,
            durTick: Math.max(1, Math.min(ppq, tick - started.startTick || ppq / 2)),
            pitch: started.pitch,
            vel: started.vel,
            ch: started.ch,
          };
          if (started.ch === 9) rawDrums.push(ev);
          else rawMelody.push(ev);
        }
      });

      offset = chunkEnd;
    }

    let maxNoteTick = 0;
    for (let i = 0; i < rawMelody.length; i++) {
      const e = rawMelody[i].startTick + rawMelody[i].durTick;
      if (e > maxNoteTick) maxNoteTick = e;
    }
    for (let i = 0; i < rawDrums.length; i++) {
      const e = rawDrums[i].startTick + rawDrums[i].durTick;
      if (e > maxNoteTick) maxNoteTick = e;
    }

    return {
      format,
      ppq,
      tempoBpm: Math.max(40, Math.min(240, tempoBpm || 120)),
      timeSig,
      totalTicks: Math.max(maxEndOfTrackTick, maxNoteTick, ppq),
      melody: rawMelody,
      drums: rawDrums,
    };
  }

  // Infer Song Maker's subdivision ("Split beats into") from MIDI onset ticks relative to PPQ
  function inferSubdivisionFromMidi(parsed) {
    const ppq = parsed.ppq;
    const onsets = [];
    for (let i = 0; i < parsed.melody.length; i++) onsets.push(parsed.melody[i].startTick);
    for (let i = 0; i < parsed.drums.length; i++) onsets.push(parsed.drums[i].startTick);
    if (!onsets.length) return 2;

    const tol = Math.max(2, ppq * 0.035);
    const candidates = [1, 2, 3, 4, 5, 6, 7, 8];
    let bestS = 2;
    let bestHitRate = -1;

    for (let c = 0; c < candidates.length; c++) {
      const s = candidates[c];
      const stepTicks = ppq / s;
      let hits = 0;
      for (let i = 0; i < onsets.length; i++) {
        const nearest = Math.round(onsets[i] / stepTicks) * stepTicks;
        if (Math.abs(onsets[i] - nearest) <= tol) hits++;
      }
      const rate = hits / onsets.length;
      if (rate >= 0.985) {
        return s;
      }
      if (rate > bestHitRate) {
        bestHitRate = rate;
        bestS = s;
      }
    }
    return bestS;
  }

  // Infer beats per bar from MIDI totalBeats and onset periodicity when not explicitly specified
  function inferBeatsPerBarFromMidi(parsed, subdivision) {
    if (parsed.timeSig && parsed.timeSig.numerator >= 2 && parsed.timeSig.numerator <= 12) {
      return parsed.timeSig.numerator;
    }

    const totalBeats = Math.max(1, Math.round(parsed.totalTicks / parsed.ppq));
    const stepTicks = parsed.ppq / subdivision;
    const allSteps = [];
    for (let i = 0; i < parsed.melody.length; i++) {
      allSteps.push(Math.round(parsed.melody[i].startTick / stepTicks));
    }
    for (let i = 0; i < parsed.drums.length; i++) {
      allSteps.push(Math.round(parsed.drums[i].startTick / stepTicks));
    }

    const divisors = [];
    for (let b = 2; b <= 8; b++) {
      if (totalBeats % b === 0) {
        const bars = totalBeats / b;
        if (bars >= 1 && bars <= 16) {
          divisors.push({ beats: b, bars });
        }
      }
    }
    if (!divisors.length) {
      return totalBeats <= 8 ? Math.max(2, totalBeats) : 4;
    }

    // Score each candidate bar length: favor genuine coprime polyrhythm cross-hits or clean 4/4 / 3/4 meters
    let best = divisors[0];
    let bestScore = -Infinity;

    for (let i = 0; i < divisors.length; i++) {
      const cand = divisors[i];
      const b = cand.beats;
      const stepsPerBar = b * subdivision;
      let score = 0;

      // Check bar downbeat alignment and cross-pulse activity
      if (allSteps.length) {
        let downbeats = 0;
        let pulseBCount = 0;
        for (let k = 0; k < allSteps.length; k++) {
          const loc = allSteps[k] % stepsPerBar;
          if (loc === 0) downbeats++;
          if (loc % b === 0) pulseBCount++;
        }
        score += (downbeats / allSteps.length) * 3.0;
        if (subdivision >= 2 && P.gcd(b, subdivision) === 1 && pulseBCount > downbeats) {
          // Evidence of active cross-pulse hits at stride `b` (true b:subdivision polyrhythm!)
          score += (pulseBCount / allSteps.length) * 2.4;
        }
      }

      // Musical priors for standard Song Maker bar lengths
      if (b === 4) score += 1.4;
      else if (b === 3) score += 1.1;
      else if (b === 5) score += 0.6;
      else if (b === 6) score += 0.5;
      else if (b === 7) score += 0.4;

      if (cand.bars >= 2 && cand.bars <= 8) score += 0.4;

      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    return best.beats;
  }

  // Core polyrhythm inference from Song Maker's (beats per bar, subdivision) + optional onset analysis
  function inferPolyrhythm(beatsPerBar, subdivision, bars, onsetSteps) {
    const beats = Math.max(1, Math.min(16, Math.round(Number(beatsPerBar) || 4)));
    const sub = Math.max(1, Math.min(16, Math.round(Number(subdivision) || 2)));
    const safeBars = Math.max(1, Math.min(16, Math.round(Number(bars) || 1)));
    const stepsPerBar = beats * sub;

    // 1. Coprime beats & subdivision (e.g. 3 beats x 5 split -> 3:5, 4x3 -> 4:3, 5x4 -> 5:4, 2x3 -> 2:3)
    if (beats >= 2 && sub >= 2 && P.gcd(beats, sub) === 1) {
      return {
        pulses: [beats, sub, null],
        subdiv: 1,
        cycles: safeBars,
        reason: `${beats} beats split into ${sub} → ${beats}:${sub} polyrhythm`,
      };
    }

    // 2. Non-dividing composite pair (e.g. 6 beats x 4 split -> 6:4 with x2 subdiv, 6x9 -> 6:9 x3)
    if (beats >= 2 && sub >= 2 && beats % sub !== 0 && sub % beats !== 0) {
      const g = P.gcd(beats, sub);
      if (g <= 4) {
        return {
          pulses: [beats, sub, null],
          subdiv: g,
          cycles: safeBars,
          reason: `${beats} beats split into ${sub} → ${beats}:${sub} (×${g} split)`,
        };
      }
    }

    // 3. Check if a 12-step bar (e.g. 6x2 or 2x6) actually plays a 3:4 cross-rhythm in the notes
    if (stepsPerBar === 12 && onsetSteps && onsetSteps.length >= 4) {
      let hit3 = 0;
      let hit4 = 0;
      for (let i = 0; i < onsetSteps.length; i++) {
        const loc = onsetSteps[i] % 12;
        if (loc % 4 === 0) hit3++;
        if (loc % 3 === 0) hit4++;
      }
      if (hit3 >= 2 && hit4 >= 2 && hit3 + hit4 >= onsetSteps.length * 0.7) {
        return {
          pulses: [3, 4, null],
          subdiv: 1,
          cycles: safeBars,
          reason: `${beats}×${sub} (12 steps/bar) has active 3:4 cross-hits → 3:4 polyrhythm`,
        };
      }
    }

    // 4. Straight meter (e.g. 4 beats x 2 split -> Pulse 4 with x2 subdiv; 4x4 -> Pulse 4 with x4)
    if (sub <= 4) {
      return {
        pulses: [beats, null, null],
        subdiv: sub,
        cycles: safeBars,
        reason: `Straight ${beats} beats/bar ×${sub} subdivision`,
      };
    }

    // 5. Fallback for large straight subdivisions (e.g. 4 beats x 8 split = 32 steps)
    return {
      pulses: [Math.min(16, beats * 2), null, null],
      subdiv: Math.min(4, Math.max(1, Math.round(sub / 2))),
      cycles: safeBars,
      reason: `Mapped ${beats}×${sub} grid cleanly`,
    };
  }

  function inferScaleAndRange(melodyMidis, meta) {
    if (meta && meta.scale && T.SCALES[meta.scale]) {
      const root =
        meta.rootPitch !== undefined
          ? ((Number(meta.rootPitch) % 12) + 12) % 12
          : meta.rootNote !== undefined
          ? ((Number(meta.rootNote) % 12) + 12) % 12
          : 0;
      let startOctave =
        meta.rootNote !== undefined
          ? Math.max(2, Math.min(4, Math.floor(Number(meta.rootNote) / 12) - 1))
          : meta.rootOctave !== undefined
          ? Math.max(2, Math.min(4, Number(meta.rootOctave) - 1))
          : 3;
      let octaves = T.OCTAVE_OPTIONS.includes(Number(meta.octaves))
        ? Number(meta.octaves)
        : 3;

      // Expand range if actual MIDI notes extend below or above declared bounds
      if (melodyMidis.length) {
        const minM = Math.min(...melodyMidis);
        const maxM = Math.max(...melodyMidis);
        while ((startOctave + 1) * 12 + root > minM && startOctave > 1) {
          startOctave--;
        }
        const neededSemitones = maxM - ((startOctave + 1) * 12 + root);
        for (let i = 0; i < T.OCTAVE_OPTIONS.length; i++) {
          const opt = T.OCTAVE_OPTIONS[i];
          if (opt * 12 >= neededSemitones && opt >= octaves) {
            octaves = opt;
            break;
          }
        }
        if (octaves * 12 < neededSemitones) octaves = 4;
      }

      return { scale: meta.scale, root, startOctave, octaves };
    }

    if (!melodyMidis.length) {
      return { scale: "major", root: 0, startOctave: 3, octaves: 2.5 };
    }

    const minM = Math.min(...melodyMidis);
    const maxM = Math.max(...melodyMidis);
    const pcs = new Set(melodyMidis.map((m) => ((m % 12) + 12) % 12));

    let chosenScale = "major";
    let chosenRoot = 0;

    if (pcs.size >= 9) {
      chosenScale = "chromatic";
      chosenRoot = 0;
    } else {
      // Score major, pentatonic, and minor across all 12 roots
      const scaleOrder = ["pentatonic", "major", "minor"];
      let bestScore = -Infinity;
      for (let r = 0; r < 12; r++) {
        for (let si = 0; si < scaleOrder.length; si++) {
          const scId = scaleOrder[si];
          const intervals = T.SCALES[scId].intervals;
          const allowed = new Set(intervals.map((iv) => (r + iv) % 12));
          let inScale = 0;
          for (let i = 0; i < melodyMidis.length; i++) {
            if (allowed.has(((melodyMidis[i] % 12) + 12) % 12)) inScale++;
          }
          const fit = inScale / melodyMidis.length;
          let score = fit * 10;
          // Prefer C root and Major on ties (matches Song Maker default!)
          if (r === 0) score += 0.35;
          if (scId === "major") score += 0.25;
          if (scId === "pentatonic" && fit === 1) score += 0.15;
          if (score > bestScore) {
            bestScore = score;
            chosenScale = scId;
            chosenRoot = r;
          }
        }
      }

      // Fall back to chromatic if >22% of notes don't fit any diatonic scale cleanly
      const allowed = new Set(
        T.SCALES[chosenScale].intervals.map((iv) => (chosenRoot + iv) % 12)
      );
      const fitRatio =
        melodyMidis.filter((m) => allowed.has(((m % 12) + 12) % 12)).length / melodyMidis.length;
      if (fitRatio < 0.78) {
        chosenScale = "chromatic";
        chosenRoot = 0;
      }
    }

    // Choose startOctave and octaves covering [minM..maxM]
    let startOctave = Math.max(1, Math.min(4, Math.floor((minM - chosenRoot) / 12) - 1));
    const baseMidi = (startOctave + 1) * 12 + chosenRoot;
    const spanSemitones = Math.max(12, maxM - baseMidi);
    let octaves = 4;
    for (let i = 0; i < T.OCTAVE_OPTIONS.length; i++) {
      if (T.OCTAVE_OPTIONS[i] * 12 >= spanSemitones) {
        octaves = T.OCTAVE_OPTIONS[i];
        break;
      }
    }

    return { scale: chosenScale, root: chosenRoot, startOctave, octaves };
  }

  function mapMidiToPitchRow(pitchRows, midi, allowAccidental) {
    if (!pitchRows.length) return null;
    for (let r = 0; r < pitchRows.length; r++) {
      if (pitchRows[r].midi === midi) return { row: r, accidental: 0 };
    }
    if (allowAccidental) {
      for (let r = 0; r < pitchRows.length; r++) {
        if (pitchRows[r].midi === midi - 1) return { row: r, accidental: 1 };
        if (pitchRows[r].midi === midi + 1) return { row: r, accidental: -1 };
      }
    }
    // Nearest row fallback if note is slightly out of range
    let bestRow = 0;
    let bestDist = Infinity;
    for (let r = 0; r < pitchRows.length; r++) {
      const d = Math.abs(pitchRows[r].midi - midi);
      if (d < bestDist) {
        bestDist = d;
        bestRow = r;
      }
    }
    return { row: bestRow, accidental: 0 };
  }

  function mapDrumPitch(pitch, uniqueDrumPitches) {
    // Classic 2-row Chrome Music Lab Song Maker percussion: low row -> kick, high row -> hat
    if (uniqueDrumPitches.length <= 2) {
      const sorted = uniqueDrumPitches.slice().sort((a, b) => a - b);
      if (sorted.length === 1) {
        return pitch <= 37 ? "kick" : "hat";
      }
      return pitch === sorted[0] ? "kick" : "hat";
    }

    // Multi-drum GM MIDI mapping
    if (pitch === 35 || pitch === 36) return "kick";
    if (pitch === 39 || pitch === 54) return "clap";
    if (pitch === 37 || pitch === 38 || pitch === 40) return "snare";
    if ([42, 44, 46, 49, 51, 53, 55, 57, 59].includes(pitch)) return "hat";
    return pitch < 40 ? "kick" : "hat";
  }

  function mapSongMakerInstrument(inst) {
    const valid = ["marimba", "piano", "synth", "strings", "woodwind"];
    const low = String(inst || "").toLowerCase();
    return valid.includes(low) ? low : "marimba";
  }

  function mapSongMakerKit(perc) {
    const low = String(perc || "").toLowerCase();
    if (low === "kit" || low === "acoustic") return "acoustic";
    if (low === "blocks" || low === "woodblock" || low === "conga" || low === "wood") return "wood";
    return "electronic";
  }

  function convertSongMakerMidiToPolySong(midiBytes, options) {
    const opts = options || {};
    const meta = opts.meta || null;
    const parsed = parseMidiBytes(midiBytes);

    const subdivision =
      opts.subdivision ||
      (meta && Number(meta.subdivision)) ||
      inferSubdivisionFromMidi(parsed);

    const beatsPerBar =
      opts.beatsPerBar ||
      (meta && Number(meta.beats)) ||
      inferBeatsPerBarFromMidi(parsed, subdivision);

    const totalBeats = Math.max(beatsPerBar, Math.round(parsed.totalTicks / parsed.ppq));
    const bars = Math.max(
      1,
      Math.min(
        16,
        (meta && Number(meta.bars)) || Math.max(1, Math.ceil(totalBeats / beatsPerBar))
      )
    );

    const stepTicks = parsed.ppq / subdivision;
    const onsetSteps = [];
    for (let i = 0; i < parsed.melody.length; i++) {
      onsetSteps.push(Math.round(parsed.melody[i].startTick / stepTicks));
    }
    for (let i = 0; i < parsed.drums.length; i++) {
      onsetSteps.push(Math.round(parsed.drums[i].startTick / stepTicks));
    }

    const poly = inferPolyrhythm(beatsPerBar, subdivision, bars, onsetSteps);
    const metrics = P.computeGridMetrics(poly.pulses, poly.subdiv, poly.cycles);
    const totalSteps = metrics.totalSteps;

    // Infer scale, root, octave range
    const melodyMidis = parsed.melody.map((n) => n.pitch);
    const pitchSpec = inferScaleAndRange(melodyMidis, meta);
    const pitchRows = T.buildPitchRows(
      pitchSpec.scale,
      pitchSpec.root,
      pitchSpec.startOctave,
      pitchSpec.octaves
    );
    const allowAcc = T.supportsAccidentals(pitchSpec.scale);

    const song = S.createDefaultSong();
    song.pulses = metrics.pulses;
    song.subdiv = metrics.subdiv;
    song.cycles = metrics.cycles;
    song.bpm = Math.max(
      40,
      Math.min(240, Math.round((meta && Number(meta.tempo)) || parsed.tempoBpm || 120))
    );
    song.bpmAnchor = "0";
    song.scale = pitchSpec.scale;
    song.root = pitchSpec.root;
    song.startOctave = pitchSpec.startOctave;
    song.octaves = pitchSpec.octaves;
    song.melodyInstrument = mapSongMakerInstrument(meta && meta.instrument);
    song.drumKit = mapSongMakerKit(meta && meta.percussion);
    song.reverbWet = 0.25;
    song.viewMode = "all";

    // Quantize melody notes onto canonical grid steps
    const stepRatio = metrics.stepsPerCycle / (beatsPerBar * subdivision);
    for (let i = 0; i < parsed.melody.length; i++) {
      const ev = parsed.melody[i];
      const rawStart = Math.round(ev.startTick / stepTicks);
      const startStep = Math.round(rawStart * stepRatio);
      if (startStep < 0 || startStep >= totalSteps) continue;

      const rawLen = Math.max(1, Math.round(ev.durTick / stepTicks));
      const lenSteps = Math.max(1, Math.min(Math.round(rawLen * stepRatio), totalSteps - startStep));
      const mapped = mapMidiToPitchRow(pitchRows, ev.pitch, allowAcc);
      if (!mapped) continue;

      S.upsertNote(song, mapped.row, startStep, lenSteps, mapped.accidental, totalSteps);
    }

    // Quantize percussion hits (Hat + Kick, plus Snare/Clap if multi-drum MIDI)
    const uniqueDrumPitches = Array.from(new Set(parsed.drums.map((d) => d.pitch)));
    const drumSets = {
      hat: new Set(),
      clap: new Set(),
      snare: new Set(),
      kick: new Set(),
    };
    for (let i = 0; i < parsed.drums.length; i++) {
      const ev = parsed.drums[i];
      const rawStart = Math.round(ev.startTick / stepTicks);
      const startStep = Math.round(rawStart * stepRatio);
      if (startStep < 0 || startStep >= totalSteps) continue;
      const drumId = mapDrumPitch(ev.pitch, uniqueDrumPitches);
      drumSets[drumId].add(startStep);
    }
    song.drums = {
      hat: Array.from(drumSets.hat).sort((a, b) => a - b),
      clap: Array.from(drumSets.clap).sort((a, b) => a - b),
      snare: Array.from(drumSets.snare).sort((a, b) => a - b),
      kick: Array.from(drumSets.kick).sort((a, b) => a - b),
    };

    const sanitized = S.sanitizeSong(song);
    return {
      song: sanitized,
      summary: {
        beatsPerBar,
        subdivision,
        bars: sanitized.cycles,
        ratioLabel: P.formatRatio(sanitized.pulses),
        subdivMultiplier: sanitized.subdiv,
        reason: poly.reason,
        bpm: sanitized.bpm,
        scaleLabel: `${T.ROOT_NAMES[sanitized.root]} ${T.SCALES[sanitized.scale].label}`,
        octaves: sanitized.octaves,
        melodyCount: sanitized.notes.length,
        kickCount: sanitized.drums.kick.length,
        hatCount: sanitized.drums.hat.length,
        snareCount: sanitized.drums.snare.length,
        clapCount: sanitized.drums.clap.length,
      },
    };
  }

  // Try fetching a Song Maker song directly by ID (succeeds if CORS permits; otherwise returns direct download URLs)
  async function tryFetchSongMakerById(songId) {
    const midiUrl = SONG_MAKER_MIDI_URL + songId + ".mid";
    const dataUrl = SONG_MAKER_DATA_URL + songId;
    const pageUrl = SONG_MAKER_PAGE_URL + songId;

    let meta = null;
    let midiBytes = null;

    try {
      const midiRes = await fetch(midiUrl, { mode: "cors" });
      if (midiRes.ok) {
        midiBytes = new Uint8Array(await midiRes.arrayBuffer());
      }
    } catch (_err) {
      // Expected on cross-origin browser pages where Google Cloud Storage omits CORS headers
    }

    if (midiBytes) {
      try {
        const metaRes = await fetch(dataUrl, { method: "POST", body: "", mode: "cors" });
        if (metaRes.ok) {
          meta = await metaRes.json();
        }
      } catch (_err) {
        // Optional metadata; MIDI parser still infers beats/subdivision/scale cleanly
      }
      return { ok: true, midiBytes, meta, midiUrl, pageUrl };
    }

    return { ok: false, corsBlocked: true, midiUrl, pageUrl };
  }

  PolySong.SongMakerImport = {
    extractSongMakerId,
    parseMidiBytes,
    inferSubdivisionFromMidi,
    inferBeatsPerBarFromMidi,
    inferPolyrhythm,
    convertSongMakerMidiToPolySong,
    tryFetchSongMakerById,
    SONG_MAKER_MIDI_URL,
    SONG_MAKER_PAGE_URL,
  };
})(window.PolySong = window.PolySong || {});
