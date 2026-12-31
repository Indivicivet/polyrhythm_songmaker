(function (PolySong) {
  "use strict";

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createNoiseBuffer(ctx, durationSec) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * (durationSec || 1.5)));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rand = mulberry32(133742);
    for (let i = 0; i < length; i++) {
      data[i] = rand() * 2 - 1;
    }
    return buffer;
  }

  function getRoomSpec(roomId) {
    const rooms = PolySong.State.REVERB_ROOMS;
    return rooms.find((r) => r.id === roomId) || rooms[1];
  }

  // Synthesize a warm, natural stereo impulse response with pre-delay, early reflections, and damped tail
  function createReverbImpulse(ctx, roomId) {
    const spec = getRoomSpec(roomId);
    const sampleRate = ctx.sampleRate;
    const totalLength = Math.floor(sampleRate * (spec.duration + spec.preDelay));
    const buffer = ctx.createBuffer(2, totalLength, sampleRate);
    const preSamples = Math.floor(sampleRate * spec.preDelay);
    const tailLen = Math.max(1, totalLength - preSamples);

    const earlyTaps = [
      { ms: 8, gain: 0.42, pan: -0.6 },
      { ms: 15, gain: 0.36, pan: 0.55 },
      { ms: 23, gain: 0.28, pan: -0.4 },
      { ms: 34, gain: 0.24, pan: 0.7 },
      { ms: 47, gain: 0.19, pan: -0.25 },
      { ms: 61, gain: 0.15, pan: 0.35 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const rand = mulberry32(ch === 0 ? 90125 : 44819);

      // Early reflection taps
      for (let t = 0; t < earlyTaps.length; t++) {
        const tap = earlyTaps[t];
        const idx = preSamples + Math.floor((tap.ms / 1000) * sampleRate);
        if (idx < totalLength) {
          const panGain = ch === 0 ? 0.5 * (1 - tap.pan) : 0.5 * (1 + tap.pan);
          data[idx] += tap.gain * (0.6 + panGain * 0.7) * (rand() > 0.5 ? 1 : -1);
        }
      }

      // Smoothly darkened diffuse tail
      let lpState = 0;
      for (let i = 0; i < tailLen; i++) {
        const progress = i / tailLen;
        const env = Math.pow(1 - progress, spec.decay);
        // Smooth fade-in over first 18ms of diffuse tail to avoid metallic click
        const fadeIn = Math.min(1, i / (sampleRate * 0.018));
        const white = rand() * 2 - 1;
        // Progressive lowpass darkening as tail decays
        const cutoffAlpha = 0.42 * (1 - progress * 0.72) + 0.06;
        lpState = lpState + cutoffAlpha * (white - lpState);
        data[preSamples + i] += lpState * env * fadeIn * 0.52;
      }
    }

    return buffer;
  }

  const BASE_BUS_GAINS = {
    melody: 1.32,
    drums: 0.92,
    bass: 0.88,
    chords: 0.72,
  };

  function createAudioGraph(ctx, roomId, reverbWet, mixLevels) {
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.9;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -8;
    compressor.knee.value = 16;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.15;

    const melodyIn = ctx.createGain();
    melodyIn.gain.value = BASE_BUS_GAINS.melody;

    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    const convolver = ctx.createConvolver();
    convolver.normalize = true;
    convolver.buffer = createReverbImpulse(ctx, roomId || "hall");

    const drumIn = ctx.createGain();
    drumIn.gain.value = BASE_BUS_GAINS.drums;

    // Dedicated backing buses with sample-accurate sidechain ducking
    const bassIn = ctx.createGain();
    bassIn.gain.value = BASE_BUS_GAINS.bass;
    const bassSidechain = ctx.createGain();
    bassSidechain.gain.value = 1.0;

    const chordsIn = ctx.createGain();
    chordsIn.gain.value = BASE_BUS_GAINS.chords;
    const chordsSidechain = ctx.createGain();
    chordsSidechain.gain.value = 1.0;
    const chordsReverbSend = ctx.createGain();
    chordsReverbSend.gain.value = 0.28;

    melodyIn.connect(dryGain);
    dryGain.connect(compressor);

    melodyIn.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(compressor);

    bassIn.connect(bassSidechain);
    bassSidechain.connect(compressor);

    chordsIn.connect(chordsSidechain);
    chordsSidechain.connect(compressor);
    chordsSidechain.connect(chordsReverbSend);
    chordsReverbSend.connect(convolver);

    drumIn.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    const irCache = new Map();
    irCache.set(roomId || "hall", convolver.buffer);

    const duckTracker = {
      bass: { start: -1, startVal: 1.0, depth: 1.0, attack: 0.008, release: 0.2 },
      chords: { start: -1, startVal: 1.0, depth: 1.0, attack: 0.008, release: 0.2 },
    };

    function evaluateDuckAt(st, t) {
      if (st.start < 0 || t <= st.start) return 1.0;
      const dt = t - st.start;
      if (dt < st.attack) {
        const f = dt / st.attack;
        return st.startVal + (st.depth - st.startVal) * f;
      }
      const relDt = dt - st.attack;
      if (relDt >= st.release) return 1.0;
      const f = relDt / st.release;
      return st.depth * Math.pow(1.0 / Math.max(0.05, st.depth), f);
    }

    function applyDuckToNode(gainParam, st, t0, depth, releaseSec) {
      const safeDepth = Math.max(0.08, Math.min(0.95, depth));
      const safeRel = Math.max(0.06, Math.min(0.45, releaseSec));
      const attack = 0.008;
      const curVal = Math.max(0.08, Math.min(1.0, evaluateDuckAt(st, t0)));

      gainParam.cancelScheduledValues(t0);
      gainParam.setValueAtTime(curVal, t0);
      gainParam.linearRampToValueAtTime(safeDepth, t0 + attack);
      gainParam.exponentialRampToValueAtTime(1.0, t0 + attack + safeRel);

      st.start = t0;
      st.startVal = curVal;
      st.depth = safeDepth;
      st.attack = attack;
      st.release = safeRel;
    }

    function applyWet(wetVal, atTime) {
      const w = Math.max(0, Math.min(1, Number(wetVal) || 0));
      const dry = 1 - 0.52 * w;
      const wet = w * 1.18;
      const chordsSend = 0.14 + w * 0.32;
      if (atTime !== undefined) {
        dryGain.gain.setTargetAtTime(dry, atTime, 0.015);
        wetGain.gain.setTargetAtTime(wet, atTime, 0.015);
        chordsReverbSend.gain.setTargetAtTime(chordsSend, atTime, 0.02);
      } else {
        dryGain.gain.value = dry;
        wetGain.gain.value = wet;
        chordsReverbSend.gain.value = chordsSend;
      }
    }

    function applyMix(mix, atTime) {
      const m = mix || {};
      const mVal = BASE_BUS_GAINS.melody * Math.max(0, Math.min(1.5, Number(m.melody ?? 1)));
      const dVal = BASE_BUS_GAINS.drums * Math.max(0, Math.min(1.5, Number(m.drums ?? 1)));
      const bVal = BASE_BUS_GAINS.bass * Math.max(0, Math.min(1.5, Number(m.bass ?? 1)));
      const cVal = BASE_BUS_GAINS.chords * Math.max(0, Math.min(1.5, Number(m.chords ?? 1)));
      if (atTime !== undefined) {
        melodyIn.gain.setTargetAtTime(mVal, atTime, 0.015);
        drumIn.gain.setTargetAtTime(dVal, atTime, 0.015);
        bassIn.gain.setTargetAtTime(bVal, atTime, 0.015);
        chordsIn.gain.setTargetAtTime(cVal, atTime, 0.015);
      } else {
        melodyIn.gain.value = mVal;
        drumIn.gain.value = dVal;
        bassIn.gain.value = bVal;
        chordsIn.gain.value = cVal;
      }
    }

    applyWet(reverbWet);
    applyMix(mixLevels);

    return {
      melodyIn,
      drumIn,
      bassIn,
      chordsIn,
      bassSidechain,
      chordsSidechain,
      dryGain,
      wetGain,
      convolver,
      compressor,
      masterGain,
      setReverbWet(val) {
        applyWet(val, ctx.currentTime);
      },
      setMixLevels(mix) {
        applyMix(mix, ctx.currentTime);
      },
      setReverbRoom(nextRoomId) {
        const key = nextRoomId || "hall";
        if (!irCache.has(key)) {
          irCache.set(key, createReverbImpulse(ctx, key));
        }
        convolver.buffer = irCache.get(key);
      },
      triggerSidechain(t0, strength, releaseSec, depthAmount) {
        // depthAmount in [0, 1] scales how hard the backing buses duck on drum hits
        const amt = Math.max(0, Math.min(1, depthAmount === undefined ? 0.75 : depthAmount));
        if (amt <= 0.01) return;
        const bassDepth =
          strength === "kick"
            ? Math.max(0.06, 1 - amt * 1.08)
            : strength === "medium"
            ? Math.max(0.14, 1 - amt * 0.84)
            : Math.max(0.38, 1 - amt * 0.42);
        const chordDepth =
          strength === "kick"
            ? Math.max(0.08, 1 - amt * 0.98)
            : strength === "medium"
            ? Math.max(0.18, 1 - amt * 0.76)
            : Math.max(0.42, 1 - amt * 0.36);
        applyDuckToNode(bassSidechain.gain, duckTracker.bass, t0, bassDepth, releaseSec);
        applyDuckToNode(chordsSidechain.gain, duckTracker.chords, t0, chordDepth, releaseSec * 1.08);
      },
      resetSidechain() {
        const now = ctx.currentTime;
        bassSidechain.gain.cancelScheduledValues(now);
        chordsSidechain.gain.cancelScheduledValues(now);
        bassSidechain.gain.setTargetAtTime(1.0, now, 0.02);
        chordsSidechain.gain.setTargetAtTime(1.0, now, 0.02);
        duckTracker.bass.start = -1;
        duckTracker.chords.start = -1;
      },
    };
  }

  function scheduleMelodyNote(
    ctx,
    destination,
    instrumentId,
    freq,
    startTime,
    durationSec,
    velocity,
    isHeld,
    noiseBuffer
  ) {
    const t0 = Math.max(startTime, ctx.currentTime);
    const vel = Math.max(0.05, Math.min(1, velocity || 0.72));
    const holdDur = Math.max(0.06, durationSec || 0.2);

    switch (instrumentId) {
      case "piano":
        synthPiano(ctx, destination, freq, t0, holdDur, vel, isHeld, noiseBuffer);
        break;
      case "synth":
        synthAnalog(ctx, destination, freq, t0, holdDur, vel);
        break;
      case "strings":
        synthStrings(ctx, destination, freq, t0, holdDur, vel);
        break;
      case "woodwind":
        synthWoodwind(ctx, destination, freq, t0, holdDur, vel, noiseBuffer);
        break;
      case "marimba":
      default:
        synthMarimba(ctx, destination, freq, t0, holdDur, vel, isHeld);
        break;
    }
  }

  function synthMarimba(ctx, destination, freq, t0, holdDur, vel, isHeld) {
    const out = ctx.createGain();
    out.connect(destination);

    // Warm fundamental sine
    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, t0);

    // Classic marimba 4th harmonic wooden overtone (2 octaves up)
    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 4, t0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.linearRampToValueAtTime(0.2 * vel, t0 + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.065);

    // Subtle warm 2nd harmonic
    const osc3 = ctx.createOscillator();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(freq * 2, t0);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0.09 * vel, t0);
    g3.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(0.25, holdDur + 0.1));

    osc1.connect(out);
    osc2.connect(g2);
    g2.connect(out);
    osc3.connect(g3);
    g3.connect(out);

    const peak = 0.42 * vel;
    let endTime;
    if (isHeld) {
      // Held marimba/vibraphone ring: stays warm while held, soft damp on release
      const sustainEnd = t0 + holdDur;
      const release = 0.15;
      const decayKnee = t0 + Math.min(0.18, holdDur * 0.55);
      endTime = sustainEnd + release + 0.02;
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.linearRampToValueAtTime(peak, t0 + 0.006);
      out.gain.exponentialRampToValueAtTime(peak * 0.48, decayKnee);
      out.gain.linearRampToValueAtTime(peak * 0.42, Math.max(decayKnee + 0.005, sustainEnd));
      out.gain.exponentialRampToValueAtTime(0.0001, sustainEnd + release);
    } else {
      const decay = Math.max(0.28, Math.min(0.55, holdDur * 1.45));
      endTime = t0 + decay + 0.03;
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.linearRampToValueAtTime(peak, t0 + 0.005);
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    }

    osc1.start(t0);
    osc2.start(t0);
    osc3.start(t0);
    osc1.stop(endTime);
    osc2.stop(endTime);
    osc3.stop(endTime);
  }

  function synthPiano(ctx, destination, freq, t0, holdDur, vel, isHeld, noiseBuffer) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    const startCutoff = Math.min(14000, freq * 14);
    const bodyCutoff = Math.min(5400, Math.max(1400, freq * 4.8));
    filter.frequency.setValueAtTime(startCutoff, t0);
    filter.frequency.exponentialRampToValueAtTime(bodyCutoff, t0 + 0.42);
    filter.Q.value = 1.1;

    const env = ctx.createGain();
    filter.connect(env);
    env.connect(destination);

    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freq, t0);

    const osc2 = ctx.createOscillator();
    osc2.type = "sawtooth";
    osc2.frequency.setValueAtTime(freq, t0);
    osc2.detune.setValueAtTime(2.5, t0);
    const g2 = ctx.createGain();
    g2.gain.value = 0.34;

    const osc3 = ctx.createOscillator();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(freq * 2, t0);
    const g3 = ctx.createGain();
    g3.gain.value = 0.3;

    // Bright upper partial for crisp piano sparkle on attack
    const osc4 = ctx.createOscillator();
    osc4.type = "sine";
    osc4.frequency.setValueAtTime(freq * 3, t0);
    const g4 = ctx.createGain();
    g4.gain.setValueAtTime(0.18, t0);
    g4.gain.exponentialRampToValueAtTime(0.015, t0 + 0.22);

    osc1.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);
    osc3.connect(g3);
    g3.connect(filter);
    osc4.connect(g4);
    g4.connect(filter);

    // Crisp wooden hammer strike transient for stronger initial "hit"
    if (noiseBuffer) {
      const hammer = ctx.createBufferSource();
      hammer.buffer = noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(4800, Math.max(1600, freq * 4.5));
      bp.Q.value = 1.8;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, t0);
      hg.gain.linearRampToValueAtTime(0.11 * vel, t0 + 0.002);
      hg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.02);
      hammer.connect(bp);
      bp.connect(hg);
      hg.connect(destination);
      hammer.start(t0);
      hammer.stop(t0 + 0.026);
    }

    const peak = 0.48 * vel;
    const gateDur = isHeld ? holdDur : Math.max(0.24, holdDur * 1.15);
    const release = isHeld ? 0.11 : 0.18;
    const releaseStart = t0 + gateDur;
    const endTime = releaseStart + release + 0.03;

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.0035);
    // Natural piano string decay while key is held
    const sustainLevel = Math.max(peak * 0.16, peak * Math.exp(-gateDur * 1.1));
    env.gain.exponentialRampToValueAtTime(sustainLevel, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

    osc1.start(t0);
    osc2.start(t0);
    osc3.start(t0);
    osc4.start(t0);
    osc1.stop(endTime);
    osc2.stop(endTime);
    osc3.stop(endTime);
    osc4.stop(endTime);
  }

  function synthAnalog(ctx, destination, freq, t0, holdDur, vel) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 2.0;
    const fPeak = Math.min(7500, freq * 7);
    const fSus = Math.min(2800, Math.max(700, freq * 2.8));
    filter.frequency.setValueAtTime(Math.max(400, freq * 1.5), t0);
    filter.frequency.exponentialRampToValueAtTime(fPeak, t0 + 0.02);
    filter.frequency.exponentialRampToValueAtTime(fSus, t0 + 0.2);

    const env = ctx.createGain();
    filter.connect(env);
    env.connect(destination);

    const osc1 = ctx.createOscillator();
    osc1.type = "sawtooth";
    osc1.frequency.setValueAtTime(freq, t0);
    osc1.detune.setValueAtTime(-6, t0);

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq, t0);
    osc2.detune.setValueAtTime(6, t0);

    const g1 = ctx.createGain();
    g1.gain.value = 0.45;
    const g2 = ctx.createGain();
    g2.gain.value = 0.65;

    osc1.connect(g1);
    g1.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);

    const peak = 0.28 * vel;
    const gateDur = Math.max(0.11, holdDur);
    const release = 0.14;
    const releaseStart = t0 + gateDur;
    const endTime = releaseStart + release + 0.03;

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(peak * 0.72, t0 + Math.min(0.14, gateDur * 0.7));
    env.gain.setValueAtTime(peak * 0.72, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(endTime);
    osc2.stop(endTime);
  }

  function synthStrings(ctx, destination, freq, t0, holdDur, vel) {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 110;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = Math.min(3400, Math.max(1400, freq * 4.5));
    lp.Q.value = 0.7;

    const env = ctx.createGain();
    hp.connect(lp);
    lp.connect(env);
    env.connect(destination);

    const detunes = [-8, 0, 8];
    const oscs = detunes.map((d) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(freq, t0);
      o.detune.setValueAtTime(d, t0);
      o.connect(hp);
      return o;
    });

    // Subtle ensemble vibrato
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 5.2;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 4.5;
    lfo.connect(lfoGain);
    oscs.forEach((o) => lfoGain.connect(o.detune));

    const gateDur = Math.max(0.16, holdDur);
    const attack = Math.min(0.11, gateDur * 0.42);
    const release = 0.24;
    const releaseStart = t0 + gateDur;
    const endTime = releaseStart + release + 0.04;
    const peak = 0.16 * vel;

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + attack);
    env.gain.setValueAtTime(peak * 0.92, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

    lfo.start(t0);
    lfo.stop(endTime);
    oscs.forEach((o) => {
      o.start(t0);
      o.stop(endTime);
    });
  }

  function synthWoodwind(ctx, destination, freq, t0, holdDur, vel, noiseBuffer) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = Math.min(4800, Math.max(1600, freq * 4.2));

    const env = ctx.createGain();
    lp.connect(env);
    env.connect(destination);

    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freq, t0);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 3, t0);
    const g2 = ctx.createGain();
    g2.gain.value = 0.14;

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 5.4;
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, t0);
    lfoGain.gain.linearRampToValueAtTime(6, t0 + Math.min(0.2, holdDur * 0.6));
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.detune);

    osc1.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);

    const gateDur = Math.max(0.12, holdDur);
    const attack = Math.min(0.032, gateDur * 0.25);
    const release = 0.1;
    const releaseStart = t0 + gateDur;
    const endTime = releaseStart + release + 0.03;
    const peak = 0.34 * vel;

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + attack);
    env.gain.setValueAtTime(peak * 0.88, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

    // Soft breath transient
    if (noiseBuffer) {
      const breath = ctx.createBufferSource();
      breath.buffer = noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(3500, freq * 2.2);
      bp.Q.value = 2.0;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, t0);
      bg.gain.linearRampToValueAtTime(0.06 * vel, t0 + 0.015);
      bg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.075);
      breath.connect(bp);
      bp.connect(bg);
      bg.connect(destination);
      breath.start(t0);
      breath.stop(t0 + 0.09);
    }

    osc1.start(t0);
    osc2.start(t0);
    lfo.start(t0);
    osc1.stop(endTime);
    osc2.stop(endTime);
    lfo.stop(endTime);
  }

  function scheduleDrumHit(ctx, destination, kitId, drumId, startTime, noiseBuffer) {
    const t0 = Math.max(startTime, ctx.currentTime);
    const kit = kitId || "electronic";

    if (drumId === "kick") {
      synthKick(ctx, destination, kit, t0, noiseBuffer);
    } else if (drumId === "snare") {
      synthSnare(ctx, destination, kit, t0, noiseBuffer);
    } else if (drumId === "clap") {
      synthClap(ctx, destination, kit, t0, noiseBuffer);
    } else if (drumId === "hat") {
      synthHat(ctx, destination, kit, t0, noiseBuffer);
    }
  }

  function synthKick(ctx, dest, kit, t0, noiseBuffer) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(dest);

    if (kit === "wood") {
      // Resonant low conga/bongo
      osc.type = "triangle";
      osc.frequency.setValueAtTime(215, t0);
      osc.frequency.exponentialRampToValueAtTime(118, t0 + 0.075);
      gain.gain.setValueAtTime(0.8, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
      osc.start(t0);
      osc.stop(t0 + 0.24);
      return;
    }

    osc.type = "sine";
    if (kit === "acoustic") {
      osc.frequency.setValueAtTime(132, t0);
      osc.frequency.exponentialRampToValueAtTime(52, t0 + 0.08);
      gain.gain.setValueAtTime(0.98, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      // Soft beater thump
      if (noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 320;
        bp.Q.value = 1.2;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.28, t0);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.032);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(dest);
        src.start(t0);
        src.stop(t0 + 0.04);
      }
      osc.start(t0);
      osc.stop(t0 + 0.26);
    } else {
      // Electronic punchy 808/909 kick
      osc.frequency.setValueAtTime(160, t0);
      osc.frequency.exponentialRampToValueAtTime(45, t0 + 0.085);
      gain.gain.setValueAtTime(1.06, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      // Crisp attack click
      const click = ctx.createOscillator();
      click.type = "triangle";
      click.frequency.setValueAtTime(920, t0);
      click.frequency.exponentialRampToValueAtTime(120, t0 + 0.012);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.34, t0);
      cg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.015);
      click.connect(cg);
      cg.connect(dest);
      click.start(t0);
      click.stop(t0 + 0.02);

      osc.start(t0);
      osc.stop(t0 + 0.32);
    }
  }

  function synthSnare(ctx, dest, kit, t0, noiseBuffer) {
    if (kit === "wood") {
      // Crisp rimshot / mid woodblock
      const o1 = ctx.createOscillator();
      o1.type = "triangle";
      o1.frequency.setValueAtTime(760, t0);
      o1.frequency.exponentialRampToValueAtTime(520, t0 + 0.035);
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.45, t0);
      g1.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      o1.connect(g1);
      g1.connect(dest);
      o1.start(t0);
      o1.stop(t0 + 0.1);
      return;
    }

    // Drum shell body
    const body = ctx.createOscillator();
    body.type = "triangle";
    const startFreq = kit === "acoustic" ? 190 : 215;
    body.frequency.setValueAtTime(startFreq, t0);
    body.frequency.exponentialRampToValueAtTime(118, t0 + 0.07);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(kit === "acoustic" ? 0.42 : 0.36, t0);
    bg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    body.connect(bg);
    bg.connect(dest);
    body.start(t0);
    body.stop(t0 + 0.14);

    // Snare wire noise
    if (noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = kit === "acoustic" ? 1400 : 1150;
      const ng = ctx.createGain();
      const tail = kit === "acoustic" ? 0.2 : 0.16;
      ng.gain.setValueAtTime(0.48, t0);
      ng.gain.exponentialRampToValueAtTime(0.0001, t0 + tail);
      noise.connect(hp);
      hp.connect(ng);
      ng.connect(dest);
      noise.start(t0);
      noise.stop(t0 + tail + 0.02);
    }
  }

  function synthClap(ctx, dest, kit, t0, noiseBuffer) {
    if (kit === "wood") {
      // High crisp clave
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(2420, t0);
      const o2 = ctx.createOscillator();
      o2.type = "triangle";
      o2.frequency.setValueAtTime(1640, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.36, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.055);
      o.connect(g);
      o2.connect(g);
      g.connect(dest);
      o.start(t0);
      o2.start(t0);
      o.stop(t0 + 0.065);
      o2.stop(t0 + 0.065);
      return;
    }

    if (!noiseBuffer) return;

    // Multi-tap staggered burst clap (authentic 808/909 + handclap feel)
    const offsets = kit === "acoustic" ? [0, 0.011, 0.023] : [0, 0.009, 0.018, 0.028];
    const centerFreq = kit === "acoustic" ? 1100 : 1350;

    for (let i = 0; i < offsets.length; i++) {
      const tapTime = t0 + offsets[i];
      const isLast = i === offsets.length - 1;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = centerFreq;
      bp.Q.value = isLast ? 1.3 : 2.1;

      const g = ctx.createGain();
      const dur = isLast ? 0.145 : 0.018;
      const amp = isLast ? 0.56 : 0.44;
      g.gain.setValueAtTime(amp, tapTime);
      g.gain.exponentialRampToValueAtTime(0.0001, tapTime + dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(dest);
      src.start(tapTime, i * 0.05);
      src.stop(tapTime + dur + 0.015);
    }
  }

  function synthHat(ctx, dest, kit, t0, noiseBuffer) {
    if (!noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;

    if (kit === "wood") {
      // Crisp shaker
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 5200;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.32, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.068);
      src.connect(bp);
      bp.connect(g);
      g.connect(dest);
      src.start(t0);
      src.stop(t0 + 0.08);
      return;
    }

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = kit === "acoustic" ? 5800 : 7200;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = kit === "acoustic" ? 8800 : 10200;
    bp.Q.value = 0.9;

    const g = ctx.createGain();
    const dur = kit === "acoustic" ? 0.085 : 0.052;
    g.gain.setValueAtTime(kit === "acoustic" ? 0.34 : 0.38, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(t0);
    src.stop(t0 + dur + 0.015);
  }

  // --- Auto-Bass & Auto-Chord Backing Synthesizers ---

  function scheduleBassNote(ctx, destination, bassVoiceId, freq, startTime, durationSec) {
    const t0 = Math.max(startTime, ctx.currentTime);
    const gateDur = Math.max(0.12, durationSec || 0.35);

    if (bassVoiceId === "synth_bass") {
      // Punchy analog sub + resonant lowpass sawtooth
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 3.2;
      filter.frequency.setValueAtTime(Math.min(1400, freq * 8), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 2.4), t0 + 0.16);

      const env = ctx.createGain();
      filter.connect(env);
      env.connect(destination);

      const saw = ctx.createOscillator();
      saw.type = "sawtooth";
      saw.frequency.setValueAtTime(freq, t0);
      const sawG = ctx.createGain();
      sawG.gain.value = 0.5;

      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(freq, t0);
      const subG = ctx.createGain();
      subG.gain.value = 0.72;

      saw.connect(sawG);
      sawG.connect(filter);
      sub.connect(subG);
      subG.connect(filter);

      const rel = 0.09;
      const releaseStart = t0 + Math.max(0.08, gateDur * 0.94);
      const endTime = releaseStart + rel + 0.02;

      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(0.46, t0 + 0.01);
      env.gain.exponentialRampToValueAtTime(0.32, t0 + Math.min(0.16, gateDur * 0.5));
      env.gain.linearRampToValueAtTime(0.28, releaseStart);
      env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

      saw.start(t0);
      sub.start(t0);
      saw.stop(endTime);
      sub.stop(endTime);
      return;
    }

    if (bassVoiceId === "upright_bass") {
      // Woody acoustic upright plucked bass
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 0.9;
      filter.frequency.setValueAtTime(Math.min(950, freq * 6), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(170, freq * 2.1), t0 + 0.22);

      const env = ctx.createGain();
      filter.connect(env);
      env.connect(destination);

      const osc1 = ctx.createOscillator();
      osc1.type = "triangle";
      osc1.frequency.setValueAtTime(freq, t0);

      const osc2 = ctx.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2, t0);
      const g2 = ctx.createGain();
      g2.gain.value = 0.22;

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);

      const rel = 0.14;
      const releaseStart = t0 + Math.max(0.12, gateDur * 0.9);
      const endTime = releaseStart + rel + 0.02;

      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(0.56, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.22, releaseStart);
      env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

      osc1.start(t0);
      osc2.start(t0);
      osc1.stop(endTime);
      osc2.stop(endTime);
      return;
    }

    // Default: warm fingered electric bass guitar
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(Math.min(1800, freq * 10), t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 2.6), t0 + 0.18);

    const env = ctx.createGain();
    filter.connect(env);
    env.connect(destination);

    const fund = ctx.createOscillator();
    fund.type = "sine";
    fund.frequency.setValueAtTime(freq, t0);

    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(freq, t0);
    const bodyG = ctx.createGain();
    bodyG.gain.value = 0.55;

    const harm = ctx.createOscillator();
    harm.type = "sawtooth";
    harm.frequency.setValueAtTime(freq * 2, t0);
    const harmG = ctx.createGain();
    harmG.gain.setValueAtTime(0.22, t0);
    harmG.gain.exponentialRampToValueAtTime(0.03, t0 + 0.14);

    fund.connect(filter);
    body.connect(bodyG);
    bodyG.connect(filter);
    harm.connect(harmG);
    harmG.connect(filter);

    const rel = 0.085;
    const releaseStart = t0 + Math.max(0.09, gateDur * 0.94);
    const endTime = releaseStart + rel + 0.02;

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.5, t0 + 0.007);
    env.gain.exponentialRampToValueAtTime(0.3, t0 + Math.min(0.22, gateDur * 0.55));
    env.gain.linearRampToValueAtTime(0.24, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

    fund.start(t0);
    body.start(t0);
    harm.start(t0);
    fund.stop(endTime);
    body.stop(endTime);
    harm.stop(endTime);
  }

  function scheduleChordVoicing(ctx, destination, chordVoiceId, midis, startTime, durationSec) {
    if (!midis || !midis.length) return;
    const t0 = Math.max(startTime, ctx.currentTime);
    const gateDur = Math.max(0.14, durationSec || 0.45);
    const perNoteVel = 0.58 / Math.pow(midis.length, 0.5);

    const strumStep =
      chordVoiceId === "harp_chords" ? 0.022 : chordVoiceId === "piano_lh" ? 0.011 : 0.004;

    for (let i = 0; i < midis.length; i++) {
      const nt = t0 + i * strumStep;
      const freq = PolySong.Theory.midiToFreq(midis[i]);
      const ndur = Math.max(0.1, gateDur - i * strumStep);

      if (chordVoiceId === "piano_lh") {
        // Mellow left-hand felt piano
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(Math.min(2600, freq * 5.2), nt);
        lp.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 2.1), nt + 0.28);

        const env = ctx.createGain();
        lp.connect(env);
        env.connect(destination);

        const o1 = ctx.createOscillator();
        o1.type = "triangle";
        o1.frequency.setValueAtTime(freq, nt);

        const o2 = ctx.createOscillator();
        o2.type = "sine";
        o2.frequency.setValueAtTime(freq * 2, nt);
        const g2 = ctx.createGain();
        g2.gain.value = 0.18;

        o1.connect(lp);
        o2.connect(g2);
        g2.connect(lp);

        const rel = 0.14;
        const releaseStart = nt + ndur * 0.94;
        const endTime = releaseStart + rel + 0.02;
        const peak = 0.34 * perNoteVel;

        env.gain.setValueAtTime(0.0001, nt);
        env.gain.linearRampToValueAtTime(peak, nt + 0.01);
        env.gain.exponentialRampToValueAtTime(Math.max(peak * 0.2, peak * Math.exp(-ndur * 0.9)), releaseStart);
        env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

        o1.start(nt);
        o2.start(nt);
        o1.stop(endTime);
        o2.stop(endTime);
      } else if (chordVoiceId === "synth_pad") {
        // Lush warm detuned analog poly-pad (shines under sidechain pumping!)
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = Math.min(2200, Math.max(700, freq * 3.8));
        lp.Q.value = 1.1;

        const env = ctx.createGain();
        lp.connect(env);
        env.connect(destination);

        const o1 = ctx.createOscillator();
        o1.type = "sawtooth";
        o1.frequency.setValueAtTime(freq, nt);
        o1.detune.setValueAtTime(-7, nt);

        const o2 = ctx.createOscillator();
        o2.type = "sawtooth";
        o2.frequency.setValueAtTime(freq, nt);
        o2.detune.setValueAtTime(7, nt);

        o1.connect(lp);
        o2.connect(lp);

        const attack = Math.min(0.09, ndur * 0.32);
        const rel = 0.22;
        const releaseStart = nt + ndur * 0.96;
        const endTime = releaseStart + rel + 0.03;
        const peak = 0.2 * perNoteVel;

        env.gain.setValueAtTime(0.0001, nt);
        env.gain.linearRampToValueAtTime(peak, nt + attack);
        env.gain.setValueAtTime(peak * 0.94, releaseStart);
        env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

        o1.start(nt);
        o2.start(nt);
        o1.stop(endTime);
        o2.stop(endTime);
      } else if (chordVoiceId === "string_pad") {
        // Warm low-mid bowed ensemble cushion
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = Math.min(1900, Math.max(650, freq * 3.2));

        const env = ctx.createGain();
        lp.connect(env);
        env.connect(destination);

        const o1 = ctx.createOscillator();
        o1.type = "sawtooth";
        o1.frequency.setValueAtTime(freq, nt);
        o1.detune.setValueAtTime(-5, nt);

        const o2 = ctx.createOscillator();
        o2.type = "triangle";
        o2.frequency.setValueAtTime(freq, nt);
        o2.detune.setValueAtTime(5, nt);

        o1.connect(lp);
        o2.connect(lp);

        const attack = Math.min(0.14, ndur * 0.42);
        const rel = 0.26;
        const releaseStart = nt + ndur * 0.96;
        const endTime = releaseStart + rel + 0.03;
        const peak = 0.24 * perNoteVel;

        env.gain.setValueAtTime(0.0001, nt);
        env.gain.linearRampToValueAtTime(peak, nt + attack);
        env.gain.setValueAtTime(peak * 0.9, releaseStart);
        env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

        o1.start(nt);
        o2.start(nt);
        o1.stop(endTime);
        o2.stop(endTime);
      } else if (chordVoiceId === "harp_chords") {
        // Delicate plucked felt-harp accompaniment
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(Math.min(3200, freq * 6), nt);
        lp.frequency.exponentialRampToValueAtTime(Math.max(650, freq * 2.2), nt + 0.3);

        const env = ctx.createGain();
        lp.connect(env);
        env.connect(destination);

        const o1 = ctx.createOscillator();
        o1.type = "triangle";
        o1.frequency.setValueAtTime(freq, nt);

        o1.connect(lp);

        const decay = Math.max(0.32, Math.min(1.1, ndur * 1.15));
        const endTime = nt + decay + 0.03;
        const peak = 0.36 * perNoteVel;

        env.gain.setValueAtTime(0.0001, nt);
        env.gain.linearRampToValueAtTime(peak, nt + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, nt + decay);

        o1.start(nt);
        o1.stop(endTime);
      } else {
        // epiano_pad: Warm Rhodes-style tine electric piano cushion
        const env = ctx.createGain();
        env.connect(destination);

        const o1 = ctx.createOscillator();
        o1.type = "sine";
        o1.frequency.setValueAtTime(freq, nt);

        const tine = ctx.createOscillator();
        tine.type = "sine";
        tine.frequency.setValueAtTime(freq * 3, nt);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.11 * perNoteVel, nt);
        tg.gain.exponentialRampToValueAtTime(0.0001, nt + 0.12);

        o1.connect(env);
        tine.connect(tg);
        tg.connect(env);

        const rel = 0.18;
        const releaseStart = nt + ndur * 0.95;
        const endTime = releaseStart + rel + 0.03;
        const peak = 0.32 * perNoteVel;

        env.gain.setValueAtTime(0.0001, nt);
        env.gain.linearRampToValueAtTime(peak, nt + 0.012);
        env.gain.exponentialRampToValueAtTime(peak * 0.62, releaseStart);
        env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);

        o1.start(nt);
        tine.start(nt);
        o1.stop(endTime);
        tine.stop(endTime);
      }
    }
  }

  class AudioEngine {
    constructor(getStateFn) {
      this.getState = getStateFn;
      this.ctx = null;
      this.graph = null;
      this.noiseBuffer = null;

      this.playing = false;
      this.schedulerTimer = null;
      this.nextStepIndex = 0;
      this.nextStepTime = 0;
      this.lookaheadMs = 25;
      this.scheduleAheadSec = 0.12;

      // Timeline of recently scheduled steps for smooth sub-step playhead interpolation
      this.stepQueue = [];
      this.hitFlashEvents = [];
    }

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();
        const { song } = this.getState();
        this.graph = createAudioGraph(this.ctx, song.reverbRoom, song.reverbWet, song.mix);
        this.noiseBuffer = createNoiseBuffer(this.ctx, 1.5);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      return this.ctx;
    }

    updateReverb(wet, roomId) {
      if (!this.graph) return;
      this.graph.setReverbWet(wet);
      if (roomId) {
        this.graph.setReverbRoom(roomId);
      }
    }

    updateMix(mix) {
      if (!this.graph) return;
      this.graph.setMixLevels(mix);
    }

    resetSidechainIfDisabled(sidechainEnabled) {
      if (this.graph && !sidechainEnabled) {
        this.graph.resetSidechain();
      }
    }

    auditionNote(midi, durationSec, isHeld) {
      const ctx = this.ensureContext();
      const { song } = this.getState();
      const freq = PolySong.Theory.midiToFreq(midi);
      scheduleMelodyNote(
        ctx,
        this.graph.melodyIn,
        song.melodyInstrument,
        freq,
        ctx.currentTime + 0.004,
        durationSec || 0.28,
        0.74,
        Boolean(isHeld),
        this.noiseBuffer
      );
    }

    auditionDrum(drumId) {
      const ctx = this.ensureContext();
      const { song } = this.getState();
      scheduleDrumHit(
        ctx,
        this.graph.drumIn,
        song.drumKit,
        drumId,
        ctx.currentTime + 0.004,
        this.noiseBuffer
      );
    }

    start() {
      const ctx = this.ensureContext();
      if (this.playing) return;
      this.playing = true;
      this.nextStepIndex = 0;
      this.nextStepTime = ctx.currentTime + 0.04;
      this.stepQueue = [];
      this.hitFlashEvents = [];

      this._scheduleLoop();
      this.schedulerTimer = window.setInterval(() => this._scheduleLoop(), this.lookaheadMs);
    }

    stop() {
      this.playing = false;
      if (this.schedulerTimer !== null) {
        window.clearInterval(this.schedulerTimer);
        this.schedulerTimer = null;
      }
      this.stepQueue = [];
    }

    _scheduleLoop() {
      if (!this.playing || !this.ctx) return;
      const state = this.getState();
      const { song, metrics, pitchRows } = state;
      const totalSteps = metrics.totalSteps;
      if (totalSteps <= 0) return;

      const stepDur = PolySong.Polyrhythm.getStepDurationSeconds(
        metrics,
        song.bpm,
        song.bpmAnchor
      );

      while (this.nextStepTime < this.ctx.currentTime + this.scheduleAheadSec) {
        const step = this.nextStepIndex % totalSteps;
        this._scheduleStep(step, this.nextStepTime, stepDur, state);

        this.stepQueue.push({
          step,
          startTime: this.nextStepTime,
          duration: stepDur,
        });
        if (this.stepQueue.length > 64) {
          this.stepQueue.shift();
        }

        this.nextStepTime += stepDur;
        this.nextStepIndex = (step + 1) % totalSteps;
      }
    }

    _scheduleStep(step, time, stepDur, state) {
      const { song, pitchRows } = state;
      // Collect melody notes starting on this step
      const startingNotes = [];
      for (let i = 0; i < song.notes.length; i++) {
        if (song.notes[i].start === step) {
          startingNotes.push(song.notes[i]);
        }
      }

      if (startingNotes.length) {
        const vel = 0.78 / Math.pow(startingNotes.length, 0.34);
        for (let i = 0; i < startingNotes.length; i++) {
          const n = startingNotes[i];
          const rowInfo = pitchRows[n.row];
          if (!rowInfo) continue;
          const midi = rowInfo.midi + (n.accidental || 0);
          const freq = PolySong.Theory.midiToFreq(midi);
          const isHeld = n.length > 1;
          const noteDur = isHeld ? n.length * stepDur : Math.max(0.14, stepDur);

          scheduleMelodyNote(
            this.ctx,
            this.graph.melodyIn,
            song.melodyInstrument,
            freq,
            time,
            noteDur,
            vel,
            isHeld,
            this.noiseBuffer
          );
          this.hitFlashEvents.push({
            kind: "note",
            id: n.id,
            time,
            duration: Math.max(0.18, Math.min(0.4, noteDur)),
          });
        }
      }

      // Schedule Auto-Bass & Auto-Chords backing tracks
      const backing = state.backingPlan;
      if (backing && (song.autoBass || song.autoChords)) {
        if (song.autoBass) {
          for (let i = 0; i < backing.bassEvents.length; i++) {
            const ev = backing.bassEvents[i];
            if (ev.start !== step) continue;
            const freq = PolySong.Theory.midiToFreq(ev.midi);
            scheduleBassNote(
              this.ctx,
              this.graph.bassIn,
              backing.pairing.bass.id,
              freq,
              time,
              ev.length * stepDur
            );
          }
        }
        if (song.autoChords) {
          for (let i = 0; i < backing.chordEvents.length; i++) {
            const ev = backing.chordEvents[i];
            if (ev.start !== step) continue;
            scheduleChordVoicing(
              this.ctx,
              this.graph.chordsIn,
              backing.pairing.chords.id,
              ev.midis,
              time,
              ev.length * stepDur
            );
          }
        }
      }

      // Schedule active drum rows & trigger sidechain ducking on backing buses
      const drums = PolySong.State.DRUM_DEFS;
      let hitKick = false;
      let hitBackbeat = false;
      for (let i = 0; i < drums.length; i++) {
        const d = drums[i];
        if (d.id === "snare" && !song.showSnare) continue;
        const hits = song.drums[d.id];
        if (hits && hits.includes(step)) {
          scheduleDrumHit(this.ctx, this.graph.drumIn, song.drumKit, d.id, time, this.noiseBuffer);
          if (d.id === "kick") hitKick = true;
          else if (d.id === "snare" || d.id === "clap") hitBackbeat = true;
          this.hitFlashEvents.push({
            kind: "drum",
            drumId: d.id,
            step,
            time,
            duration: 0.18,
          });
        }
      }

      if (song.sidechain && (song.autoBass || song.autoChords)) {
        const hasAnyKick = (song.drums.kick || []).length > 0;
        const releaseSec = Math.max(0.13, Math.min(0.3, stepDur * 2.6));
        const scAmt = song.sidechainDepth ?? 0.75;
        if (hitKick) {
          this.graph.triggerSidechain(time, "kick", releaseSec, scAmt);
        } else if (hitBackbeat) {
          this.graph.triggerSidechain(
            time,
            hasAnyKick ? "snare" : "medium",
            hasAnyKick ? Math.min(0.12, releaseSec * 0.55) : releaseSec * 0.85,
            scAmt
          );
        }
      }

      // Prune stale visual flashes
      const now = this.ctx.currentTime;
      if (this.hitFlashEvents.length > 120) {
        this.hitFlashEvents = this.hitFlashEvents.filter((e) => e.time + e.duration > now - 0.1);
      }
    }

    // Returns exact fractional playhead step (e.g. 4.35) or -1 if stopped
    getPlayheadPosition() {
      if (!this.playing || !this.ctx || !this.stepQueue.length) return -1;
      const now = this.ctx.currentTime;
      let active = null;
      for (let i = this.stepQueue.length - 1; i >= 0; i--) {
        if (this.stepQueue[i].startTime <= now) {
          active = this.stepQueue[i];
          break;
        }
      }
      if (!active) return 0;
      const frac = Math.max(0, Math.min(0.999, (now - active.startTime) / active.duration));
      return active.step + frac;
    }

    getCurrentTime() {
      return this.ctx ? this.ctx.currentTime : 0;
    }
  }

  PolySong.Audio = {
    createNoiseBuffer,
    createReverbImpulse,
    createAudioGraph,
    scheduleMelodyNote,
    scheduleBassNote,
    scheduleChordVoicing,
    scheduleDrumHit,
    AudioEngine,
  };
})(window.PolySong = window.PolySong || {});
