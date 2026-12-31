(function (PolySong) {
  "use strict";

  function encodeWav16(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const numFrames = audioBuffer.length;
    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const dataByteLength = numFrames * blockAlign;

    const buffer = new ArrayBuffer(44 + dataByteLength);
    const view = new DataView(buffer);

    function writeString(offset, str) {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    }

    writeString(0, "RIFF");
    view.setUint32(4, 36 + dataByteLength, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, dataByteLength, true);

    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) {
      channels.push(audioBuffer.getChannelData(ch));
    }

    let offset = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }

    return new Blob([buffer], { type: "audio/wav" });
  }

  async function renderSongToWavBlob(song, loopCount) {
    const loops = Math.max(1, Math.min(8, Math.round(loopCount || 2)));
    const metrics = PolySong.Polyrhythm.computeGridMetrics(
      song.pulses,
      song.subdiv,
      song.cycles
    );
    const pitchRows = PolySong.Theory.buildPitchRows(
      song.scale,
      song.root,
      song.startOctave,
      song.octaves
    );
    const stepDur = PolySong.Polyrhythm.getStepDurationSeconds(
      metrics,
      song.bpm,
      song.bpmAnchor
    );
    const loopDur = metrics.totalSteps * stepDur;
    const tailSec = song.reverbWet > 0.01 ? 2.6 : 0.8;
    const totalSec = loopDur * loops + tailSec;
    const sampleRate = 44100;

    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OfflineCtx(2, Math.ceil(totalSec * sampleRate), sampleRate);
    const graph = PolySong.Audio.createAudioGraph(ctx, song.reverbRoom, song.reverbWet);
    const noiseBuffer = PolySong.Audio.createNoiseBuffer(ctx, 1.5);

    const notesByStep = new Map();
    for (let i = 0; i < song.notes.length; i++) {
      const n = song.notes[i];
      if (!notesByStep.has(n.start)) notesByStep.set(n.start, []);
      notesByStep.get(n.start).push(n);
    }

    const startOffset = 0.03;
    for (let loop = 0; loop < loops; loop++) {
      const loopStart = startOffset + loop * loopDur;

      notesByStep.forEach((stepNotes, step) => {
        const t = loopStart + step * stepDur;
        const vel = 0.78 / Math.pow(stepNotes.length, 0.34);
        for (let i = 0; i < stepNotes.length; i++) {
          const n = stepNotes[i];
          const rowInfo = pitchRows[n.row];
          if (!rowInfo) continue;
          const midi = rowInfo.midi + (n.accidental || 0);
          const freq = PolySong.Theory.midiToFreq(midi);
          const isHeld = n.length > 1;
          const noteDur = isHeld ? n.length * stepDur : Math.max(0.14, stepDur);

          PolySong.Audio.scheduleMelodyNote(
            ctx,
            graph.melodyIn,
            song.melodyInstrument,
            freq,
            t,
            noteDur,
            vel,
            isHeld,
            noiseBuffer
          );
        }
      });

      const drums = PolySong.State.DRUM_DEFS;
      for (let dIdx = 0; dIdx < drums.length; dIdx++) {
        const d = drums[dIdx];
        if (d.id === "snare" && !song.showSnare) continue;
        const hits = song.drums[d.id] || [];
        for (let h = 0; h < hits.length; h++) {
          const t = loopStart + hits[h] * stepDur;
          PolySong.Audio.scheduleDrumHit(ctx, graph.drumIn, song.drumKit, d.id, t, noiseBuffer);
        }
      }
    }

    const rendered = await ctx.startRendering();
    return encodeWav16(rendered);
  }

  // Standard MIDI File (Format 1) encoder with exact polyrhythm tick timing
  function writeVarLen(out, value) {
    let v = Math.max(0, Math.round(value));
    const bytes = [v & 0x7f];
    while ((v >>= 7) > 0) {
      bytes.unshift((v & 0x7f) | 0x80);
    }
    for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
  }

  function writeUint16BE(out, value) {
    out.push((value >> 8) & 0xff, value & 0xff);
  }

  function writeUint32BE(out, value) {
    out.push((value >> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);
  }

  function writeAscii(out, str) {
    for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0xff);
  }

  function encodeMidiTrack(events) {
    // Sort by tick, placing note-offs before note-ons at the exact same tick
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const data = [];
    let prevTick = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const delta = Math.max(0, ev.tick - prevTick);
      prevTick = ev.tick;
      writeVarLen(data, delta);
      for (let b = 0; b < ev.bytes.length; b++) data.push(ev.bytes[b]);
    }
    // End-of-track meta event
    writeVarLen(data, 0);
    data.push(0xff, 0x2f, 0x00);

    const track = [];
    writeAscii(track, "MTrk");
    writeUint32BE(track, data.length);
    for (let i = 0; i < data.length; i++) track.push(data[i]);
    return track;
  }

  function buildMidiBlob(song, loopCount) {
    const loops = Math.max(1, Math.min(8, Math.round(loopCount || 2)));
    const metrics = PolySong.Polyrhythm.computeGridMetrics(
      song.pulses,
      song.subdiv,
      song.cycles
    );
    const pitchRows = PolySong.Theory.buildPitchRows(
      song.scale,
      song.root,
      song.startOctave,
      song.octaves
    );
    const stepDur = PolySong.Polyrhythm.getStepDurationSeconds(
      metrics,
      song.bpm,
      song.bpmAnchor
    );

    // High PPQ (960) gives sub-millisecond timing accuracy for any polyrhythm (3:5, 4:6:7, etc.)
    const ppq = 960;
    const tempoBpm = Math.max(40, Math.min(240, Math.round(song.bpm || 120)));
    const usPerQuarter = Math.round(60000000 / tempoBpm);
    const ticksPerSecond = (ppq * tempoBpm) / 60;
    const ticksPerStep = stepDur * ticksPerSecond;
    const ticksPerLoop = Math.round(metrics.totalSteps * ticksPerStep);

    const programMap = {
      marimba: 12,
      piano: 0,
      synth: 81,
      strings: 48,
      woodwind: 73,
    };
    const program = programMap[song.melodyInstrument] ?? 12;

    // Track 0: Tempo & metadata
    const metaEvents = [
      {
        tick: 0,
        order: 0,
        bytes: [
          0xff,
          0x51,
          0x03,
          (usPerQuarter >> 16) & 0xff,
          (usPerQuarter >> 8) & 0xff,
          usPerQuarter & 0xff,
        ],
      },
    ];

    // Track 1: Melody (Channel 0)
    const melodyEvents = [
      { tick: 0, order: 0, bytes: [0xc0, program] }, // Program Change
      {
        tick: 0,
        order: 1,
        bytes: [0xb0, 91, Math.round((song.reverbWet || 0) * 127)], // CC91 Reverb Send
      },
    ];

    for (let loop = 0; loop < loops; loop++) {
      const baseTick = loop * ticksPerLoop;
      for (let i = 0; i < song.notes.length; i++) {
        const n = song.notes[i];
        const rowInfo = pitchRows[n.row];
        if (!rowInfo) continue;
        const midi = Math.max(0, Math.min(127, rowInfo.midi + (n.accidental || 0)));
        const onTick = baseTick + Math.round(n.start * ticksPerStep);
        const durTicks = Math.max(60, Math.round(n.length * ticksPerStep * 0.96));
        const offTick = onTick + durTicks;
        melodyEvents.push({ tick: onTick, order: 2, bytes: [0x90, midi, 96] });
        melodyEvents.push({ tick: offTick, order: 1, bytes: [0x80, midi, 0] });
      }
    }

    // Track 2: Drums (Channel 9 = GM Percussion Channel 10)
    const drumEvents = [];
    const drums = PolySong.State.DRUM_DEFS;
    for (let loop = 0; loop < loops; loop++) {
      const baseTick = loop * ticksPerLoop;
      for (let dIdx = 0; dIdx < drums.length; dIdx++) {
        const d = drums[dIdx];
        if (d.id === "snare" && !song.showSnare) continue;
        const hits = song.drums[d.id] || [];
        for (let h = 0; h < hits.length; h++) {
          const onTick = baseTick + Math.round(hits[h] * ticksPerStep);
          const offTick = onTick + Math.max(40, Math.round(ticksPerStep * 0.5));
          drumEvents.push({ tick: onTick, order: 2, bytes: [0x99, d.midiNote, 104] });
          drumEvents.push({ tick: offTick, order: 1, bytes: [0x89, d.midiNote, 0] });
        }
      }
    }

    const header = [];
    writeAscii(header, "MThd");
    writeUint32BE(header, 6);
    writeUint16BE(header, 1); // Format 1
    writeUint16BE(header, 3); // 3 tracks
    writeUint16BE(header, ppq);

    const bytes = new Uint8Array([
      ...header,
      ...encodeMidiTrack(metaEvents),
      ...encodeMidiTrack(melodyEvents),
      ...encodeMidiTrack(drumEvents),
    ]);

    return new Blob([bytes], { type: "audio/midi" });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  PolySong.Export = {
    renderSongToWavBlob,
    buildMidiBlob,
    triggerDownload,
  };
})(window.PolySong = window.PolySong || {});
