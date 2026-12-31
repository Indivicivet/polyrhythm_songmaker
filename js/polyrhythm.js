(function (PolySong) {
  "use strict";

  const MAX_STEPS_PER_CYCLE = 720;
  const MAX_TOTAL_STEPS = 1440;

  // RYB-inspired color mixing for up to 3 simultaneous pulses:
  // Bit 0 (1): Pulse 1 = Coral Red
  // Bit 1 (2): Pulse 2 = Cobalt Blue
  // Bit 2 (4): Pulse 3 = Warm Gold
  // 1+2 (3) = Purple, 1+3 (5) = Orange, 2+3 (6) = Emerald Teal, 1+2+3 (7) = Deep Slate
  const PULSE_SLOT_COLORS = [
    {
      name: "Coral",
      accent: "#ef4444",
      strong: "#dc2626",
      soft: "#feecec",
      border: "#fca5a5",
      text: "#ffffff",
    },
    {
      name: "Blue",
      accent: "#2563eb",
      strong: "#1d4ed8",
      soft: "#ebf3ff",
      border: "#93c5fd",
      text: "#ffffff",
    },
    {
      name: "Gold",
      accent: "#d97706",
      strong: "#b45309",
      soft: "#fef6dc",
      border: "#fcd34d",
      text: "#ffffff",
    },
  ];

  const MASK_PALETTE = {
    0: {
      bg: "#ffffff",
      bgAlt: "#fafbfd",
      bar: null,
      border: "#e5e9f0",
      badge: "#94a3b8",
      label: "",
    },
    1: {
      bg: "#fef0f0",
      bgAlt: "#fde8e8",
      bar: "#ef4444",
      border: "#f8b4b4",
      badge: "#dc2626",
      label: "P1",
    },
    2: {
      bg: "#edf4ff",
      bgAlt: "#e4efff",
      bar: "#2563eb",
      border: "#9dc5fc",
      badge: "#2563eb",
      label: "P2",
    },
    4: {
      bg: "#fef8e2",
      bgAlt: "#fdf3cf",
      bar: "#d97706",
      border: "#f7cf68",
      badge: "#b45309",
      label: "P3",
    },
    3: {
      bg: "#f2ecfe",
      bgAlt: "#ebe2fd",
      bar: "#7c3aed",
      border: "#c4b0fb",
      badge: "#7c3aed",
      label: "P1+P2",
    },
    5: {
      bg: "#fff1e4",
      bgAlt: "#ffe8d4",
      bar: "#ea580c",
      border: "#fdb57a",
      badge: "#ea580c",
      label: "P1+P3",
    },
    6: {
      bg: "#e6faf2",
      bgAlt: "#daf6eb",
      bar: "#059669",
      border: "#74e3b8",
      badge: "#059669",
      label: "P2+P3",
    },
    7: {
      bg: "#e8edf5",
      bgAlt: "#dfe6f1",
      bar: "#1e293b",
      border: "#7c8ea6",
      badge: "#0f172a",
      label: "All",
    },
  };

  function gcd(a, b) {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  }

  function lcm(a, b) {
    if (!a || !b) return Math.max(a || 0, b || 0, 1);
    return Math.abs(Math.round((a / gcd(a, b)) * b));
  }

  function lcmList(values) {
    if (!values.length) return 1;
    return values.reduce((acc, v) => lcm(acc, v), 1);
  }

  function normalizePulses(rawPulses) {
    const out = [null, null, null];
    for (let i = 0; i < 3; i++) {
      const v = rawPulses && rawPulses[i];
      if (v === null || v === undefined || v === "") {
        out[i] = null;
      } else {
        const n = Math.max(1, Math.min(16, Math.round(Number(v) || 1)));
        out[i] = n;
      }
    }
    // Always keep at least pulse 1 active
    if (out[0] === null && out[1] === null && out[2] === null) {
      out[0] = 4;
    }
    return out;
  }

  function getActivePulses(pulses) {
    const list = [];
    for (let slot = 0; slot < 3; slot++) {
      const count = pulses[slot];
      if (count !== null && count >= 1) {
        list.push({
          slot,
          count,
          bit: 1 << slot,
          color: PULSE_SLOT_COLORS[slot],
        });
      }
    }
    return list;
  }

  function computeGridMetrics(pulses, subdiv, cycles) {
    const normPulses = normalizePulses(pulses);
    const activePulses = getActivePulses(normPulses);
    const rawLcm = lcmList(activePulses.map((p) => p.count));
    const safeSubdiv = Math.max(1, Math.min(4, Math.round(subdiv || 1)));

    let effectiveSubdiv = safeSubdiv;
    let clamped = false;
    while (rawLcm * effectiveSubdiv > MAX_STEPS_PER_CYCLE && effectiveSubdiv > 1) {
      effectiveSubdiv -= 1;
      clamped = true;
    }

    const stepsPerCycle = Math.min(rawLcm * effectiveSubdiv, MAX_STEPS_PER_CYCLE);
    if (rawLcm * effectiveSubdiv > MAX_STEPS_PER_CYCLE) {
      clamped = true;
    }

    const maxAllowedCycles = Math.max(1, Math.floor(MAX_TOTAL_STEPS / stepsPerCycle));
    const requestedCycles = Math.max(1, Math.min(16, Math.round(cycles || 1)));
    const effectiveCycles = Math.min(requestedCycles, maxAllowedCycles);
    if (effectiveCycles < requestedCycles) {
      clamped = true;
    }

    const totalSteps = stepsPerCycle * effectiveCycles;
    const isExact = rawLcm * effectiveSubdiv <= MAX_STEPS_PER_CYCLE;

    // Precompute per-step metadata across all cycles
    const stepMasks = new Uint8Array(totalSteps);
    // For each active pulse, stride in steps within a cycle
    const pulseInfos = activePulses.map((p) => ({
      ...p,
      stride: isExact ? stepsPerCycle / p.count : stepsPerCycle / p.count,
    }));

    // Step-level beat numbers per slot (-1 if not a beat of that slot)
    const stepBeatNumbers = new Array(totalSteps);
    for (let s = 0; s < totalSteps; s++) {
      const local = s % stepsPerCycle;
      let mask = 0;
      const beats = [-1, -1, -1];
      for (let i = 0; i < pulseInfos.length; i++) {
        const p = pulseInfos[i];
        if (isExact) {
          if (local % p.stride === 0) {
            mask |= p.bit;
            beats[p.slot] = Math.floor(local / p.stride) + 1;
          }
        } else {
          // Fallback approximate alignment when raw LCM exceeds MAX_STEPS_PER_CYCLE
          const nearestBeat = Math.round((local * p.count) / stepsPerCycle);
          const expectedStep = Math.round((nearestBeat * stepsPerCycle) / p.count);
          if (nearestBeat < p.count && local === expectedStep) {
            mask |= p.bit;
            beats[p.slot] = nearestBeat + 1;
          }
        }
      }
      stepMasks[s] = mask;
      stepBeatNumbers[s] = beats;
    }

    return {
      pulses: normPulses,
      activePulses: pulseInfos,
      rawLcm,
      subdiv: effectiveSubdiv,
      cycles: effectiveCycles,
      stepsPerCycle,
      totalSteps,
      isExact,
      clamped,
      stepMasks,
      stepBeatNumbers,
    };
  }

  function getPulseSteps(metrics, slot) {
    const bit = 1 << slot;
    const steps = [];
    for (let s = 0; s < metrics.totalSteps; s++) {
      if ((metrics.stepMasks[s] & bit) !== 0) {
        steps.push(s);
      }
    }
    return steps;
  }

  function getCycleDurationSeconds(metrics, bpm, bpmAnchor) {
    const safeBpm = Math.max(30, Math.min(300, Number(bpm) || 120));
    if (bpmAnchor === "cycle") {
      return 60 / safeBpm;
    }
    const slot = Number(bpmAnchor);
    let pulseCount = metrics.pulses[slot];
    if (!pulseCount) {
      pulseCount = metrics.activePulses[0] ? metrics.activePulses[0].count : 4;
    }
    return (pulseCount * 60) / safeBpm;
  }

  function getStepDurationSeconds(metrics, bpm, bpmAnchor) {
    return getCycleDurationSeconds(metrics, bpm, bpmAnchor) / metrics.stepsPerCycle;
  }

  // Returns ordered list of canonical step indices shown in the grid.
  // In "all" mode: 0..totalSteps-1.
  // In "beats" mode: steps belonging to at least one pulse, plus any step holding a note/drum so nothing vanishes.
  function computeVisibleSteps(metrics, viewMode, notes, drums) {
    if (viewMode !== "beats") {
      const all = new Array(metrics.totalSteps);
      for (let i = 0; i < metrics.totalSteps; i++) all[i] = i;
      return all;
    }

    const included = new Uint8Array(metrics.totalSteps);
    for (let s = 0; s < metrics.totalSteps; s++) {
      if (metrics.stepMasks[s] !== 0) {
        included[s] = 1;
      }
    }
    if (notes) {
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.start >= 0 && n.start < metrics.totalSteps) {
          included[n.start] = 1;
        }
      }
    }
    if (drums) {
      const keys = Object.keys(drums);
      for (let k = 0; k < keys.length; k++) {
        const arr = drums[keys[k]];
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const s = arr[i];
          if (s >= 0 && s < metrics.totalSteps) included[s] = 1;
        }
      }
    }

    const visible = [];
    for (let s = 0; s < metrics.totalSteps; s++) {
      if (included[s]) visible.push(s);
    }
    return visible.length ? visible : [0];
  }

  function formatRatio(pulses) {
    return getActivePulses(normalizePulses(pulses))
      .map((p) => p.count)
      .join(":");
  }

  PolySong.Polyrhythm = {
    MAX_STEPS_PER_CYCLE,
    MAX_TOTAL_STEPS,
    PULSE_SLOT_COLORS,
    MASK_PALETTE,
    gcd,
    lcm,
    lcmList,
    normalizePulses,
    getActivePulses,
    computeGridMetrics,
    getPulseSteps,
    getCycleDurationSeconds,
    getStepDurationSeconds,
    computeVisibleSteps,
    formatRatio,
  };
})(window.PolySong = window.PolySong || {});
