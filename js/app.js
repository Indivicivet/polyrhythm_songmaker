(function (PolySong) {
  "use strict";

  function boot() {
    const P = PolySong.Polyrhythm;
    const T = PolySong.Theory;
    const S = PolySong.State;

    const presets = S.buildPresetSongs();

    // Load initial song: URL hash -> localStorage -> default 3:5 Shimmer starter
    let initialSong = null;
    if (window.location.hash && window.location.hash.length > 2) {
      initialSong = S.decodeSongFromHash(window.location.hash);
    }
    if (!initialSong) {
      initialSong = S.loadFromLocalStorage();
    }
    if (!initialSong) {
      initialSong = S.cloneSong(presets[0].song);
    }

    const appState = {
      song: initialSong,
      metrics: null,
      pitchRows: null,
      backingPlan: null,
      exportLoops: 2,
    };

    const history = new S.HistoryManager(appState.song);
    let drumDragSnapshotPushed = false;
    let toastTimer = null;

    function recomputeDerived() {
      appState.metrics = P.computeGridMetrics(
        appState.song.pulses,
        appState.song.subdiv,
        appState.song.cycles
      );
      appState.song.subdiv = appState.metrics.subdiv;
      appState.song.cycles = appState.metrics.cycles;
      appState.pitchRows = T.buildPitchRows(
        appState.song.scale,
        appState.song.root,
        appState.song.startOctave,
        appState.song.octaves
      );
      appState.backingPlan = PolySong.Backing.analyzeBacking(
        appState.song,
        appState.metrics,
        appState.pitchRows
      );
    }

    recomputeDerived();

    const audio = new PolySong.Audio.AudioEngine(() => appState);

    // DOM elements
    const els = {
      pulseInputs: [
        document.getElementById("pulse-0"),
        document.getElementById("pulse-1"),
        document.getElementById("pulse-2"),
      ],
      pulse1Wrap: document.getElementById("pulse-1-wrap"),
      pulse2Wrap: document.getElementById("pulse-2-wrap"),
      addPulse1: document.getElementById("add-pulse-1"),
      addPulse2: document.getElementById("add-pulse-2"),
      removePulse1: document.getElementById("remove-pulse-1"),
      removePulse2: document.getElementById("remove-pulse-2"),
      colon2: document.getElementById("colon-2"),
      lcmBadge: document.getElementById("lcm-badge"),
      ratioPresetsBtn: document.getElementById("ratio-presets-btn"),
      ratioPresetsMenu: document.getElementById("ratio-presets-menu"),

      cyclesDec: document.getElementById("cycles-dec"),
      cyclesInc: document.getElementById("cycles-inc"),
      cyclesInput: document.getElementById("cycles-input"),
      subdivSeg: document.getElementById("subdiv-seg"),

      viewSeg: document.getElementById("view-seg"),
      zoomOut: document.getElementById("zoom-out"),
      zoomFit: document.getElementById("zoom-fit"),
      zoomIn: document.getElementById("zoom-in"),

      scaleSeg: document.getElementById("scale-seg"),
      octavesSeg: document.getElementById("octaves-seg"),

      undoBtn: document.getElementById("undo-btn"),
      redoBtn: document.getElementById("redo-btn"),
      clearBtn: document.getElementById("clear-btn"),

      settingsBtn: document.getElementById("settings-btn"),
      settingsPopover: document.getElementById("settings-popover"),
      rootGrid: document.getElementById("root-grid"),
      startOctSeg: document.getElementById("start-oct-seg"),
      reverbRoomSeg: document.getElementById("reverb-room-seg"),
      bpmAnchorSeg: document.getElementById("bpm-anchor-seg"),

      ioBtn: document.getElementById("io-btn"),
      ioPopover: document.getElementById("io-popover"),
      presetSongsList: document.getElementById("preset-songs-list"),
      copyLinkBtn: document.getElementById("copy-link-btn"),
      saveJsonBtn: document.getElementById("save-json-btn"),
      loadJsonBtn: document.getElementById("load-json-btn"),
      loadJsonInput: document.getElementById("load-json-input"),
      openSmImportBtn: document.getElementById("open-sm-import-btn"),
      smModal: document.getElementById("sm-import-modal"),
      smCloseBtn: document.getElementById("sm-close-btn"),
      smCancelBtn: document.getElementById("sm-cancel-btn"),
      smUrlInput: document.getElementById("sm-url-input"),
      smFetchBtn: document.getElementById("sm-fetch-btn"),
      smCorsHelper: document.getElementById("sm-cors-helper"),
      smDropzone: document.getElementById("sm-dropzone"),
      smFileLabel: document.getElementById("sm-file-label"),
      smMidInput: document.getElementById("sm-mid-input"),
      smBeatsInput: document.getElementById("sm-beats-input"),
      smSubdivInput: document.getElementById("sm-subdiv-input"),
      smPreview: document.getElementById("sm-preview"),
      smApplyBtn: document.getElementById("sm-apply-btn"),
      exportLoopsSeg: document.getElementById("export-loops-seg"),
      exportWavBtn: document.getElementById("export-wav-btn"),
      exportMidiBtn: document.getElementById("export-midi-btn"),

      rulerCorner: document.getElementById("ruler-corner"),
      pitchGutter: document.getElementById("pitch-gutter"),
      drumGutter: document.getElementById("drum-gutter"),

      playBtn: document.getElementById("play-btn"),
      melodyInstSeg: document.getElementById("melody-inst-seg"),
      reverbSlider: document.getElementById("reverb-slider"),
      reverbNum: document.getElementById("reverb-num"),
      sidechainSlider: document.getElementById("sidechain-slider"),
      sidechainNum: document.getElementById("sidechain-num"),
      mixMelodySlider: document.getElementById("mix-melody-slider"),
      mixMelodyNum: document.getElementById("mix-melody-num"),
      mixDrumsSlider: document.getElementById("mix-drums-slider"),
      mixDrumsNum: document.getElementById("mix-drums-num"),
      mixBassSlider: document.getElementById("mix-bass-slider"),
      mixBassNum: document.getElementById("mix-bass-num"),
      mixChordsSlider: document.getElementById("mix-chords-slider"),
      mixChordsNum: document.getElementById("mix-chords-num"),
      advancedBar: document.getElementById("advanced-bar"),
      advancedCheck: document.getElementById("advanced-check"),
      advancedLabel: document.getElementById("advanced-label"),
      drumKitSeg: document.getElementById("drum-kit-seg"),
      snareToggleBtn: document.getElementById("snare-toggle-btn"),
      autoBassCheck: document.getElementById("auto-bass-check"),
      autoBassLabel: document.getElementById("auto-bass-label"),
      autoChordsCheck: document.getElementById("auto-chords-check"),
      autoChordsLabel: document.getElementById("auto-chords-label"),
      sidechainCheck: document.getElementById("sidechain-check"),
      sidechainLabel: document.getElementById("sidechain-label"),
      bpmSlider: document.getElementById("bpm-slider"),
      bpmNum: document.getElementById("bpm-num"),
      cycleTimeReadout: document.getElementById("cycle-time-readout"),

      accidentalMenu: document.getElementById("accidental-menu"),
      toast: document.getElementById("toast"),
    };

    function showToast(msg) {
      els.toast.textContent = msg;
      els.toast.classList.remove("hidden");
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        els.toast.classList.add("hidden");
      }, 2200);
    }

    function commitState(skipHistory) {
      recomputeDerived();
      if (!skipHistory) {
        history.push(appState.song);
      }
      S.saveToLocalStorage(appState.song);
      syncAllUI();
      grid.layoutAndRender();
    }

    function closeAllPopovers() {
      els.ratioPresetsMenu.classList.add("hidden");
      els.settingsPopover.classList.add("hidden");
      els.ioPopover.classList.add("hidden");
      closeAccidentalMenu();
    }

    function closeAccidentalMenu() {
      els.accidentalMenu.classList.add("hidden");
      els.accidentalMenu.innerHTML = "";
    }

    function openAccidentalMenu(info) {
      closeAllPopovers();
      const { song, pitchRows } = appState;
      const rowInfo = pitchRows[info.row];
      if (!rowInfo) return;

      const menu = els.accidentalMenu;
      menu.innerHTML = "";

      const curAcc = info.hitNote ? info.hitNote.accidental || 0 : null;
      const allowAcc = T.supportsAccidentals(song.scale);

      const header = document.createElement("div");
      header.className = "ctx-header";
      header.innerHTML = `<span>${rowInfo.name}</span><span>Step ${info.step + 1}</span>`;
      menu.appendChild(header);

      if (allowAcc) {
        const choices = [
          { acc: 1, sym: "♯", name: "Sharp" },
          { acc: 0, sym: "♮", name: "Natural" },
          { acc: -1, sym: "♭", name: "Flat" },
        ];

        choices.forEach((ch) => {
          const formatted = T.formatNoteWithAccidental(rowInfo, ch.acc);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ctx-item" + (curAcc === ch.acc ? " active" : "");

          const pitchDetail = formatted.enharmonic
            ? `${formatted.label} (${formatted.enharmonic})`
            : formatted.label;

          btn.innerHTML = `
            <span class="ctx-left"><span class="ctx-sym">${ch.sym}</span>${ch.name}</span>
            <span class="ctx-pitch">${pitchDetail}</span>
          `;

          btn.addEventListener("click", () => {
            if (info.hitNote) {
              info.hitNote.accidental = ch.acc;
            } else {
              S.upsertNote(
                appState.song,
                info.row,
                info.step,
                1,
                ch.acc,
                appState.metrics.totalSteps
              );
            }
            audio.auditionNote(rowInfo.midi + ch.acc, 0.3, false);
            closeAccidentalMenu();
            commitState();
          });
          menu.appendChild(btn);
        });
      } else {
        const note = document.createElement("div");
        note.className = "ctx-note";
        note.textContent = "Chromatic scale already lists all 12 semitones.";
        menu.appendChild(note);
      }

      if (info.hitNote) {
        const div = document.createElement("div");
        div.className = "ctx-divider";
        menu.appendChild(div);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ctx-item danger";
        delBtn.textContent = "Delete note";
        delBtn.addEventListener("click", () => {
          S.removeNoteById(appState.song, info.hitNote.id);
          closeAccidentalMenu();
          commitState();
        });
        menu.appendChild(delBtn);
      }

      menu.classList.remove("hidden");
      const mw = menu.offsetWidth || 180;
      const mh = menu.offsetHeight || 150;
      const left = Math.max(8, Math.min(window.innerWidth - mw - 8, info.clientX + 4));
      const top = Math.max(8, Math.min(window.innerHeight - mh - 8, info.clientY + 4));
      menu.style.left = left + "px";
      menu.style.top = top + "px";
    }

    // Build Canvas Controller
    const grid = new PolySong.Canvas.GridRenderer({
      rulerCanvas: document.getElementById("ruler-canvas"),
      melodyCanvas: document.getElementById("melody-canvas"),
      drumCanvas: document.getElementById("drum-canvas"),
      rulerViewport: document.getElementById("ruler-viewport"),
      melodyViewport: document.getElementById("melody-viewport"),
      drumViewport: document.getElementById("drum-viewport"),
      pitchGutter: els.pitchGutter,
      getState: () => appState,
      audio,
      callbacks: {
        onCloseContextMenu: () => closeAccidentalMenu(),
        onRequestAccidentalMenu: (info) => openAccidentalMenu(info),
        onUpsertMelodyNote: (row, startStep, length, accidental) => {
          S.upsertNote(
            appState.song,
            row,
            startStep,
            length,
            accidental,
            appState.metrics.totalSteps
          );
          commitState();
        },
        onDeleteMelodyNote: (noteId) => {
          S.removeNoteById(appState.song, noteId);
          commitState();
        },
        onDrumPaintStep: (drumId, step, isOn, isStart) => {
          if (isStart) drumDragSnapshotPushed = false;
          const arr = appState.song.drums[drumId] || [];
          const has = arr.includes(step);
          if (isOn && !has) {
            arr.push(step);
            arr.sort((a, b) => a - b);
            appState.song.drums[drumId] = arr;
            drumDragSnapshotPushed = true;
          } else if (!isOn && has) {
            appState.song.drums[drumId] = arr.filter((s) => s !== step);
            drumDragSnapshotPushed = true;
          }
          renderDrumGutter();
        },
        onCommitDrumPaint: () => {
          if (drumDragSnapshotPushed) {
            drumDragSnapshotPushed = false;
            commitState();
          }
        },
        onLayoutChanged: (layout) => {
          renderRulerCorner(layout.rulerH);
          renderPitchGutter(layout.rowH);
          renderDrumGutter();
        },
      },
    });

    // Gutter Renderers
    function renderRulerCorner(rulerH) {
      els.rulerCorner.style.height = rulerH + "px";
      const pulses = appState.metrics.activePulses;
      els.rulerCorner.innerHTML = "";
      pulses.forEach((p) => {
        const lane = document.createElement("div");
        lane.className = "corner-lane";
        lane.innerHTML = `
          <span class="corner-pill">
            <span class="corner-swatch" style="background:${p.color.accent}"></span>
            <span>Pulse ${p.count}</span>
          </span>
          <span class="corner-sub">÷${Math.round(appState.metrics.stepsPerCycle / p.count)}</span>
        `;
        els.rulerCorner.appendChild(lane);
      });
    }

    function renderPitchGutter(rowH) {
      const rows = appState.pitchRows;
      els.pitchGutter.innerHTML = "";
      const inner = document.createElement("div");
      inner.className = "pitch-gutter-inner";

      for (let vr = 0; vr < rows.length; vr++) {
        const rowInfo = rows[rows.length - 1 - vr];
        const div = document.createElement("div");
        div.className = "pitch-row-label" + (rowInfo.isOctaveRoot ? " octave-root" : "");
        div.style.height = rowH + "px";
        div.innerHTML = `
          <span>${rowInfo.name}</span>
          <span class="pitch-swatch" style="background:${rowInfo.color.fill}"></span>
        `;
        div.addEventListener("pointerdown", () => {
          audio.auditionNote(rowInfo.midi, 0.3, false);
        });
        inner.appendChild(div);
      }
      els.pitchGutter.appendChild(inner);
      els.pitchGutter.scrollTop = document.getElementById("melody-viewport").scrollTop;
    }

    function renderDrumGutter() {
      const { song, metrics } = appState;
      const visibleDrums = grid.getVisibleDrums();
      els.drumGutter.innerHTML = "";

      visibleDrums.forEach((drum) => {
        const row = document.createElement("div");
        row.className = "drum-gutter-row";

        const labelBtn = document.createElement("button");
        labelBtn.type = "button";
        labelBtn.className = "drum-label-btn";
        labelBtn.title = `Audition ${drum.label}`;
        const iconStyle =
          drum.shape === "triangle"
            ? `color:${drum.color}`
            : `background:${drum.color}`;
        labelBtn.innerHTML = `
          <span class="drum-icon-dot ${drum.shape}" style="${iconStyle}"></span>
          <span>${drum.label}</span>
        `;
        labelBtn.addEventListener("click", () => audio.auditionDrum(drum.id));
        row.appendChild(labelBtn);

        const controls = document.createElement("div");
        controls.className = "drum-pulse-btns";

        // One-click polyrhythm pulse auto-populate buttons for each active pulse
        metrics.activePulses.forEach((p) => {
          const active = S.isDrumPopulatedOnPulse(song, metrics, drum.id, p.slot);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `drum-pulse-btn slot-${p.slot}` + (active ? " active" : "");
          btn.textContent = String(p.count);
          btn.title = active
            ? `Clear ${drum.label} from Pulse ${p.count}`
            : `Auto-populate ${drum.label} on Pulse ${p.count}`;
          btn.addEventListener("click", () => {
            const turnedOn = S.toggleDrumPulse(appState.song, appState.metrics, drum.id, p.slot);
            if (turnedOn) audio.auditionDrum(drum.id);
            commitState();
          });
          controls.appendChild(btn);
        });

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "drum-clear-btn";
        clearBtn.title = `Clear ${drum.label} row`;
        clearBtn.textContent = "×";
        clearBtn.addEventListener("click", () => {
          if ((appState.song.drums[drum.id] || []).length) {
            appState.song.drums[drum.id] = [];
            commitState();
          }
        });
        controls.appendChild(clearBtn);

        row.appendChild(controls);
        els.drumGutter.appendChild(row);
      });
    }

    // Populate static menus once
    function populateStaticMenus() {
      // Polyrhythm Ratio Presets
      els.ratioPresetsMenu.innerHTML = "";
      S.RATIO_PRESETS.forEach((preset) => {
        const lcmVal = P.lcmList(preset.pulses.filter(Boolean));
        const btn = document.createElement("button");
        btn.type = "button";
        btn.innerHTML = `<span>${preset.label}</span><span class="menu-sub">LCM ${lcmVal}</span>`;
        btn.addEventListener("click", () => {
          applyTimingChange(preset.pulses, 1, preset.cycles);
          closeAllPopovers();
        });
        els.ratioPresetsMenu.appendChild(btn);
      });

      // Key Root Grid (12 semitones)
      els.rootGrid.innerHTML = "";
      T.ROOT_NAMES.forEach((name, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.val = String(idx);
        btn.textContent = name;
        btn.addEventListener("click", () => {
          appState.song.root = idx;
          commitState();
        });
        els.rootGrid.appendChild(btn);
      });

      // Starter Song Presets
      els.presetSongsList.innerHTML = "";
      presets.forEach((p) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "preset-item-btn";
        btn.innerHTML = `
          <span>${p.name}</span>
          <span class="preset-meta">${P.formatRatio(p.song.pulses)} · ${p.song.bpm} bpm</span>
        `;
        btn.addEventListener("click", () => {
          appState.song = S.cloneSong(p.song);
          grid.setZoomPx(null);
          closeAllPopovers();
          commitState();
          showToast(`Loaded "${p.name}"`);
        });
        els.presetSongsList.appendChild(btn);
      });
    }

    function applyTimingChange(nextPulses, nextSubdiv, nextCycles) {
      const oldMetrics = appState.metrics;
      const normPulses = P.normalizePulses(nextPulses);
      const rawLcm = P.lcmList(P.getActivePulses(normPulses).map((p) => p.count));
      let cycles = nextCycles;
      if (cycles === undefined) {
        cycles = rawLcm > 40 && oldMetrics.stepsPerCycle <= 40 ? 1 : appState.song.cycles;
      }
      const newMetrics = P.computeGridMetrics(normPulses, nextSubdiv, cycles);

      appState.song.pulses = normPulses;
      appState.song.subdiv = newMetrics.subdiv;
      appState.song.cycles = newMetrics.cycles;

      // Ensure BPM anchor points to an active pulse (or cycle)
      if (
        appState.song.bpmAnchor !== "cycle" &&
        !appState.song.pulses[Number(appState.song.bpmAnchor)]
      ) {
        appState.song.bpmAnchor = String(newMetrics.activePulses[0].slot);
      }

      if (oldMetrics.stepsPerCycle !== newMetrics.stepsPerCycle || oldMetrics.cycles !== newMetrics.cycles) {
        S.remapSongTiming(appState.song, oldMetrics, newMetrics);
      }

      if (newMetrics.clamped) {
        showToast(`Grid capped at ${newMetrics.stepsPerCycle} steps/cycle for smooth editing`);
      }

      grid.setZoomPx(null);
      commitState();
    }

    function setSegmentedActive(container, activeVal) {
      const valStr = String(activeVal);
      container.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.val === valStr);
      });
    }

    function syncBpmAnchorControls() {
      const pulses = appState.metrics.activePulses;
      els.bpmAnchorSeg.innerHTML = "";
      pulses.forEach((p) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.val = String(p.slot);
        btn.textContent = `Pulse ${p.count}`;
        if (String(appState.song.bpmAnchor) === String(p.slot)) btn.classList.add("active");
        btn.addEventListener("click", () => {
          appState.song.bpmAnchor = String(p.slot);
          commitState(true);
        });
        els.bpmAnchorSeg.appendChild(btn);
      });

      const cycBtn = document.createElement("button");
      cycBtn.type = "button";
      cycBtn.dataset.val = "cycle";
      cycBtn.textContent = "Bar";
      if (appState.song.bpmAnchor === "cycle") cycBtn.classList.add("active");
      cycBtn.addEventListener("click", () => {
        appState.song.bpmAnchor = "cycle";
        commitState(true);
      });
      els.bpmAnchorSeg.appendChild(cycBtn);
    }

    function syncAllUI() {
      const { song, metrics } = appState;

      // Polyrhythm inputs
      els.pulseInputs[0].value = song.pulses[0] ?? 3;
      const hasP1 = song.pulses[1] !== null;
      const hasP2 = song.pulses[2] !== null;

      els.pulse1Wrap.classList.toggle("hidden", !hasP1);
      els.addPulse1.classList.toggle("hidden", hasP1);
      if (hasP1) els.pulseInputs[1].value = song.pulses[1];

      els.colon2.classList.toggle("hidden", !hasP2);
      els.pulse2Wrap.classList.toggle("hidden", !hasP2);
      els.addPulse2.classList.toggle("hidden", !hasP1 || hasP2);
      if (hasP2) els.pulseInputs[2].value = song.pulses[2];

      const lcmText =
        metrics.subdiv > 1
          ? `LCM ${metrics.rawLcm}×${metrics.subdiv}`
          : `LCM ${metrics.rawLcm}`;
      els.lcmBadge.textContent = lcmText;
      els.lcmBadge.classList.toggle("clamped", metrics.clamped);
      els.lcmBadge.title = `${metrics.stepsPerCycle} steps/cycle · ${metrics.totalSteps} total steps`;

      // Bars, subdiv, view, scale, octaves
      els.cyclesInput.value = song.cycles;
      setSegmentedActive(els.subdivSeg, song.subdiv);
      setSegmentedActive(els.viewSeg, song.viewMode);
      setSegmentedActive(els.scaleSeg, song.scale);
      setSegmentedActive(els.octavesSeg, song.octaves);

      // History buttons
      els.undoBtn.disabled = !history.canUndo();
      els.redoBtn.disabled = !history.canRedo();

      // Settings popover controls
      setSegmentedActive(els.rootGrid, song.root);
      setSegmentedActive(els.startOctSeg, song.startOctave);
      setSegmentedActive(els.reverbRoomSeg, song.reverbRoom);
      syncBpmAnchorControls();

      // Bottom transport & audio controls
      setSegmentedActive(els.melodyInstSeg, song.melodyInstrument);
      setSegmentedActive(els.drumKitSeg, song.drumKit);
      els.snareToggleBtn.classList.toggle("active", song.showSnare);

      const pairing = PolySong.Backing.getBackingPairing(song.melodyInstrument);
      els.autoBassCheck.checked = Boolean(song.autoBass);
      els.autoBassLabel.classList.toggle("checked", Boolean(song.autoBass));
      els.autoBassLabel.title = `Auto-Bass (${pairing.bass.label}) — tracks lowest octave & extrapolates gaps`;

      els.autoChordsCheck.checked = Boolean(song.autoChords);
      els.autoChordsLabel.classList.toggle("checked", Boolean(song.autoChords));
      els.autoChordsLabel.title = `Auto-Chords (${pairing.chords.label}) — voice-led backing harmony`;

      const anyBacking = Boolean(song.autoBass || song.autoChords);
      els.sidechainCheck.checked = Boolean(song.sidechain);
      els.sidechainLabel.classList.toggle("checked", Boolean(song.sidechain));
      els.sidechainLabel.classList.toggle("dimmed", !anyBacking);
      audio.resetSidechainIfDisabled(song.sidechain && anyBacking);

      const revPct = Math.round(song.reverbWet * 100);
      els.reverbSlider.value = revPct;
      els.reverbNum.value = revPct;

      const scPct = Math.round((song.sidechainDepth ?? 0.75) * 100);
      els.sidechainSlider.value = scPct;
      els.sidechainNum.value = scPct;

      const mix = song.mix || { melody: 1, drums: 1, bass: 1, chords: 1 };
      const syncMixPair = (slider, num, val) => {
        const p = Math.round((val ?? 1) * 100);
        slider.value = p;
        num.value = p;
      };
      syncMixPair(els.mixMelodySlider, els.mixMelodyNum, mix.melody);
      syncMixPair(els.mixDrumsSlider, els.mixDrumsNum, mix.drums);
      syncMixPair(els.mixBassSlider, els.mixBassNum, mix.bass);
      syncMixPair(els.mixChordsSlider, els.mixChordsNum, mix.chords);

      els.bpmSlider.value = song.bpm;
      els.bpmNum.value = song.bpm;

      const cycleSec = P.getCycleDurationSeconds(metrics, song.bpm, song.bpmAnchor);
      els.cycleTimeReadout.textContent = `${cycleSec.toFixed(2)}s/bar`;

      audio.updateReverb(song.reverbWet, song.reverbRoom);
      audio.updateMix(mix);
    }

    function updatePlayButtonUI() {
      const playing = audio.playing;
      els.playBtn.classList.toggle("playing", playing);
      els.playBtn.setAttribute("aria-label", playing ? "Stop" : "Play");
      els.playBtn.querySelector(".play-icon").textContent = playing ? "■" : "▶";
    }

    function togglePlayback() {
      if (audio.playing) {
        audio.stop();
      } else {
        audio.start();
      }
      updatePlayButtonUI();
    }

    // Wire UI Events
    function bindSegmented(container, onSelect) {
      container.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-val]");
        if (!btn) return;
        onSelect(btn.dataset.val);
      });
    }

    // Disable scroll wheel on range sliders (per interaction skill)
    [
      els.reverbSlider,
      els.sidechainSlider,
      els.mixMelodySlider,
      els.mixDrumsSlider,
      els.mixBassSlider,
      els.mixChordsSlider,
      els.bpmSlider,
    ].forEach((slider) => {
      slider.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
        },
        { passive: false }
      );
    });

    // Pulse number inputs
    els.pulseInputs.forEach((input, slot) => {
      const applySlot = () => {
        const raw = Math.max(1, Math.min(16, Math.round(Number(input.value) || 1)));
        input.value = raw;
        const next = appState.song.pulses.slice();
        if (next[slot] === raw) return;
        next[slot] = raw;
        applyTimingChange(next, appState.song.subdiv);
      };
      input.addEventListener("change", applySlot);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          applySlot();
          input.blur();
        }
      });
    });

    els.addPulse1.addEventListener("click", () => {
      const next = appState.song.pulses.slice();
      next[1] = next[0] === 5 ? 3 : 5;
      applyTimingChange(next, appState.song.subdiv);
    });

    els.removePulse1.addEventListener("click", () => {
      const next = [appState.song.pulses[0], appState.song.pulses[2], null];
      applyTimingChange(next, appState.song.subdiv);
    });

    els.addPulse2.addEventListener("click", () => {
      const next = appState.song.pulses.slice();
      next[2] = 7;
      applyTimingChange(next, appState.song.subdiv);
    });

    els.removePulse2.addEventListener("click", () => {
      const next = [appState.song.pulses[0], appState.song.pulses[1], null];
      applyTimingChange(next, appState.song.subdiv);
    });

    // Bars / cycles & subdiv
    els.cyclesDec.addEventListener("click", () => {
      const next = Math.max(1, appState.song.cycles - 1);
      if (next !== appState.song.cycles) applyTimingChange(appState.song.pulses, appState.song.subdiv, next);
    });
    els.cyclesInc.addEventListener("click", () => {
      const next = Math.min(16, appState.song.cycles + 1);
      if (next !== appState.song.cycles) applyTimingChange(appState.song.pulses, appState.song.subdiv, next);
    });
    els.cyclesInput.addEventListener("change", () => {
      const next = Math.max(1, Math.min(16, Math.round(Number(els.cyclesInput.value) || 1)));
      applyTimingChange(appState.song.pulses, appState.song.subdiv, next);
    });

    bindSegmented(els.subdivSeg, (val) => {
      const nextSub = Number(val);
      if (nextSub !== appState.song.subdiv) {
        applyTimingChange(appState.song.pulses, nextSub, appState.song.cycles);
      }
    });

    // View & Zoom
    bindSegmented(els.viewSeg, (val) => {
      appState.song.viewMode = val === "beats" ? "beats" : "all";
      grid.setZoomPx(null);
      commitState(true);
    });
    els.zoomOut.addEventListener("click", () => grid.zoomBy(0.8));
    els.zoomIn.addEventListener("click", () => grid.zoomBy(1.25));
    els.zoomFit.addEventListener("click", () => grid.setZoomPx(null));

    // Scale & Octaves
    bindSegmented(els.scaleSeg, (val) => {
      if (appState.song.scale === val) return;
      appState.song.scale = val;
      const newMaxRow = T.getRowCount(val, appState.song.octaves);
      appState.song.notes = appState.song.notes
        .filter((n) => n.row < newMaxRow)
        .map((n) => (T.supportsAccidentals(val) ? n : { ...n, accidental: 0 }));
      commitState();
    });

    bindSegmented(els.octavesSeg, (val) => {
      const oct = Number(val);
      if (appState.song.octaves === oct) return;
      appState.song.octaves = oct;
      const newMaxRow = T.getRowCount(appState.song.scale, oct);
      appState.song.notes = appState.song.notes.filter((n) => n.row < newMaxRow);
      commitState();
    });

    bindSegmented(els.startOctSeg, (val) => {
      appState.song.startOctave = Number(val);
      commitState();
    });

    bindSegmented(els.reverbRoomSeg, (val) => {
      appState.song.reverbRoom = val;
      commitState(true);
    });

    // Bottom sound controls
    els.playBtn.addEventListener("click", togglePlayback);

    bindSegmented(els.melodyInstSeg, (val) => {
      appState.song.melodyInstrument = val;
      commitState(true);
      // Audition middle tonic so user hears the new instrument immediately
      const midRow = appState.pitchRows[Math.floor(appState.pitchRows.length / 2)];
      if (midRow) audio.auditionNote(midRow.midi, 0.32, false);
    });

    bindSegmented(els.drumKitSeg, (val) => {
      appState.song.drumKit = val;
      commitState(true);
      audio.auditionDrum("kick");
    });

    els.snareToggleBtn.addEventListener("click", () => {
      appState.song.showSnare = !appState.song.showSnare;
      commitState();
    });

    els.autoBassCheck.addEventListener("change", () => {
      appState.song.autoBass = els.autoBassCheck.checked;
      commitState(true);
      if (appState.song.autoBass) {
        const pairing = PolySong.Backing.getBackingPairing(appState.song.melodyInstrument);
        showToast(`Auto-Bass on (${pairing.bass.label})`);
      }
    });

    els.autoChordsCheck.addEventListener("change", () => {
      appState.song.autoChords = els.autoChordsCheck.checked;
      commitState(true);
      if (appState.song.autoChords) {
        const pairing = PolySong.Backing.getBackingPairing(appState.song.melodyInstrument);
        showToast(`Auto-Chords on (${pairing.chords.label})`);
      }
    });

    els.sidechainCheck.addEventListener("change", () => {
      appState.song.sidechain = els.sidechainCheck.checked;
      commitState(true);
    });

    els.advancedCheck.addEventListener("change", () => {
      const open = els.advancedCheck.checked;
      els.advancedBar.classList.toggle("hidden", !open);
      els.advancedLabel.classList.toggle("checked", open);
      grid.layoutAndRender();
    });

    // Reverb slider + synced numeric box
    function setReverbPercent(pct) {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      appState.song.reverbWet = clamped / 100;
      els.reverbSlider.value = clamped;
      els.reverbNum.value = clamped;
      audio.updateReverb(appState.song.reverbWet, appState.song.reverbRoom);
      S.saveToLocalStorage(appState.song);
    }
    els.reverbSlider.addEventListener("input", () => setReverbPercent(els.reverbSlider.value));
    els.reverbNum.addEventListener("change", () => setReverbPercent(els.reverbNum.value));

    // Sidechain depth slider + synced numeric box
    function setSidechainPercent(pct) {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      appState.song.sidechainDepth = clamped / 100;
      els.sidechainSlider.value = clamped;
      els.sidechainNum.value = clamped;
      S.saveToLocalStorage(appState.song);
    }
    els.sidechainSlider.addEventListener("input", () =>
      setSidechainPercent(els.sidechainSlider.value)
    );
    els.sidechainNum.addEventListener("change", () =>
      setSidechainPercent(els.sidechainNum.value)
    );

    // Advanced bus mix sliders (Melody, Drums, Bass, Chords)
    function bindMixSlider(key, slider, num) {
      const apply = (pct) => {
        const clamped = Math.max(0, Math.min(150, Math.round(Number(pct) || 0)));
        if (!appState.song.mix) {
          appState.song.mix = { melody: 1, drums: 1, bass: 1, chords: 1 };
        }
        appState.song.mix[key] = clamped / 100;
        slider.value = clamped;
        num.value = clamped;
        audio.updateMix(appState.song.mix);
        S.saveToLocalStorage(appState.song);
      };
      slider.addEventListener("input", () => apply(slider.value));
      num.addEventListener("change", () => apply(num.value));
    }
    bindMixSlider("melody", els.mixMelodySlider, els.mixMelodyNum);
    bindMixSlider("drums", els.mixDrumsSlider, els.mixDrumsNum);
    bindMixSlider("bass", els.mixBassSlider, els.mixBassNum);
    bindMixSlider("chords", els.mixChordsSlider, els.mixChordsNum);

    // BPM slider + synced numeric box
    function setBpmValue(val) {
      const clamped = Math.max(40, Math.min(240, Math.round(Number(val) || 112)));
      appState.song.bpm = clamped;
      els.bpmSlider.value = clamped;
      els.bpmNum.value = clamped;
      const cycleSec = P.getCycleDurationSeconds(
        appState.metrics,
        appState.song.bpm,
        appState.song.bpmAnchor
      );
      els.cycleTimeReadout.textContent = `${cycleSec.toFixed(2)}s/bar`;
      S.saveToLocalStorage(appState.song);
    }
    els.bpmSlider.addEventListener("input", () => setBpmValue(els.bpmSlider.value));
    els.bpmNum.addEventListener("change", () => setBpmValue(els.bpmNum.value));

    // Undo / Redo / Clear
    function doUndo() {
      const prev = history.undo();
      if (!prev) return;
      appState.song = prev;
      commitState(true);
    }

    function doRedo() {
      const next = history.redo();
      if (!next) return;
      appState.song = next;
      commitState(true);
    }

    els.undoBtn.addEventListener("click", doUndo);
    els.redoBtn.addEventListener("click", doRedo);
    els.clearBtn.addEventListener("click", () => {
      if (
        !appState.song.notes.length &&
        Object.values(appState.song.drums).every((a) => !a.length)
      ) {
        return;
      }
      appState.song.notes = [];
      appState.song.drums = S.createEmptyDrums();
      commitState();
      showToast("Cleared grid (Ctrl+Z to undo)");
    });

    // Popover toggles
    function togglePopover(popover) {
      const wasHidden = popover.classList.contains("hidden");
      closeAllPopovers();
      if (wasHidden) popover.classList.remove("hidden");
    }

    els.ratioPresetsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(els.ratioPresetsMenu);
    });
    els.settingsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(els.settingsPopover);
    });
    els.ioBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(els.ioPopover);
    });

    document.addEventListener("pointerdown", (e) => {
      if (
        !e.target.closest(".popover-anchor") &&
        !e.target.closest("#accidental-menu")
      ) {
        closeAllPopovers();
      }
    });

    // Save / Share / Load / Export
    bindSegmented(els.exportLoopsSeg, (val) => {
      appState.exportLoops = Number(val) || 2;
      setSegmentedActive(els.exportLoopsSeg, appState.exportLoops);
    });

    els.copyLinkBtn.addEventListener("click", async () => {
      const encoded = S.encodeSongToHash(appState.song);
      const url = window.location.href.split("#")[0] + "#s=" + encoded;
      try {
        window.history.replaceState(null, "", "#s=" + encoded);
      } catch (_err) {
        // Ignore on restricted origins
      }
      try {
        await navigator.clipboard.writeText(url);
        showToast("Shareable song URL copied");
      } catch (_err) {
        showToast("URL updated in address bar");
      }
      closeAllPopovers();
    });

    els.saveJsonBtn.addEventListener("click", () => {
      const ratio = P.formatRatio(appState.song.pulses).replace(/:/g, "-");
      const blob = new Blob([JSON.stringify(appState.song, null, 2)], {
        type: "application/json",
      });
      PolySong.Export.triggerDownload(blob, `polysong-${ratio}.json`);
      closeAllPopovers();
      showToast("Saved JSON project");
    });

    els.loadJsonBtn.addEventListener("click", () => {
      els.loadJsonInput.value = "";
      els.loadJsonInput.click();
    });

    els.loadJsonInput.addEventListener("change", () => {
      const file = els.loadJsonInput.files && els.loadJsonInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          appState.song = S.sanitizeSong(parsed);
          grid.setZoomPx(null);
          closeAllPopovers();
          commitState();
          showToast(`Loaded "${file.name}"`);
        } catch (_err) {
          showToast("Invalid JSON song file");
        }
      };
      reader.readAsText(file);
    });

    // --- Google Song Maker Importer Modal ---
    const smImportState = {
      midiBytes: null,
      meta: null,
      result: null,
    };

    function openSmModal() {
      closeAllPopovers();
      els.smModal.classList.remove("hidden");
      els.smUrlInput.focus();
    }

    function closeSmModal() {
      els.smModal.classList.add("hidden");
    }

    function refreshSmPreview() {
      if (!smImportState.midiBytes) {
        smImportState.result = null;
        els.smPreview.classList.add("hidden");
        els.smApplyBtn.disabled = true;
        return;
      }

      const beatsOverride = Number(els.smBeatsInput.value) || undefined;
      const subdivOverride = Number(els.smSubdivInput.value) || undefined;

      try {
        const converted = PolySong.SongMakerImport.convertSongMakerMidiToPolySong(
          smImportState.midiBytes,
          {
            meta: smImportState.meta,
            beatsPerBar: beatsOverride,
            subdivision: subdivOverride,
          }
        );
        smImportState.result = converted;
        const sm = converted.summary;
        const drumParts = [`${sm.kickCount} kick`, `${sm.hatCount} hat`];
        if (sm.snareCount) drumParts.push(`${sm.snareCount} snare`);
        if (sm.clapCount) drumParts.push(`${sm.clapCount} clap`);

        els.smPreview.className = "sm-preview";
        els.smPreview.innerHTML = `
          <div class="sm-preview-main">${sm.reason}</div>
          <div>${sm.bars} bar${sm.bars === 1 ? "" : "s"} · ${sm.bpm} BPM · ${sm.scaleLabel} (${sm.octaves} oct)</div>
          <div>${sm.melodyCount} melody notes · ${drumParts.join(", ")}</div>
        `;
        els.smApplyBtn.disabled = false;
      } catch (err) {
        smImportState.result = null;
        els.smPreview.className = "sm-preview error";
        els.smPreview.textContent = err && err.message ? err.message : "Could not parse MIDI file.";
        els.smApplyBtn.disabled = true;
      }
    }

    function loadMidiFileObj(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        smImportState.midiBytes = new Uint8Array(reader.result);
        els.smFileLabel.textContent = file.name;
        refreshSmPreview();
      };
      reader.readAsArrayBuffer(file);
    }

    els.openSmImportBtn.addEventListener("click", openSmModal);
    els.smCloseBtn.addEventListener("click", closeSmModal);
    els.smCancelBtn.addEventListener("click", closeSmModal);
    els.smModal.addEventListener("pointerdown", (e) => {
      if (e.target === els.smModal) closeSmModal();
    });

    els.smFetchBtn.addEventListener("click", async () => {
      const songId = PolySong.SongMakerImport.extractSongMakerId(els.smUrlInput.value);
      if (!songId) {
        els.smCorsHelper.classList.remove("hidden");
        els.smCorsHelper.textContent =
          "Enter a Song Maker link (musiclab.chromeexperiments.com/Song-Maker/song/...) or numeric ID.";
        return;
      }

      els.smFetchBtn.disabled = true;
      els.smFetchBtn.textContent = "Checking…";
      els.smCorsHelper.classList.add("hidden");

      const res = await PolySong.SongMakerImport.tryFetchSongMakerById(songId);
      els.smFetchBtn.disabled = false;
      els.smFetchBtn.textContent = "Get MIDI";

      if (res.ok && res.midiBytes) {
        smImportState.midiBytes = res.midiBytes;
        smImportState.meta = res.meta;
        els.smFileLabel.textContent = `Song Maker #${songId}.mid`;
        if (res.meta) {
          if (res.meta.beats) els.smBeatsInput.value = res.meta.beats;
          if (res.meta.subdivision) els.smSubdivInput.value = res.meta.subdivision;
        }
        refreshSmPreview();
      } else {
        els.smCorsHelper.classList.remove("hidden");
        els.smCorsHelper.innerHTML = `
          <div>Browser CORS blocks direct fetch from Google Song Maker. Download the .mid in one click, then drop it below:</div>
          <div class="cors-links">
            <a href="${res.midiUrl}" target="_blank" rel="noopener">Download ${songId}.mid</a>
            <a href="${res.pageUrl}" target="_blank" rel="noopener">Open in Song Maker</a>
          </div>
        `;
      }
    });

    els.smDropzone.addEventListener("click", () => {
      els.smMidInput.value = "";
      els.smMidInput.click();
    });
    els.smDropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      els.smDropzone.classList.add("dragover");
    });
    els.smDropzone.addEventListener("dragleave", () => {
      els.smDropzone.classList.remove("dragover");
    });
    els.smDropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      els.smDropzone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      loadMidiFileObj(file);
    });
    els.smMidInput.addEventListener("change", () => {
      const file = els.smMidInput.files && els.smMidInput.files[0];
      loadMidiFileObj(file);
    });

    els.smBeatsInput.addEventListener("input", refreshSmPreview);
    els.smSubdivInput.addEventListener("input", refreshSmPreview);

    els.smApplyBtn.addEventListener("click", () => {
      if (!smImportState.result) return;
      appState.song = S.cloneSong(smImportState.result.song);
      const sm = smImportState.result.summary;
      grid.setZoomPx(null);
      closeSmModal();
      commitState();
      showToast(`Imported Song Maker (${sm.reason})`);
    });

    els.exportWavBtn.addEventListener("click", async () => {
      const ratio = P.formatRatio(appState.song.pulses).replace(/:/g, "-");
      els.exportWavBtn.disabled = true;
      els.exportWavBtn.textContent = "Rendering…";
      try {
        const blob = await PolySong.Export.renderSongToWavBlob(
          appState.song,
          appState.exportLoops
        );
        PolySong.Export.triggerDownload(blob, `polysong-${ratio}.wav`);
        showToast(`Exported polysong-${ratio}.wav`);
      } catch (_err) {
        showToast("WAV export failed in this browser");
      } finally {
        els.exportWavBtn.disabled = false;
        els.exportWavBtn.textContent = "Export WAV";
        closeAllPopovers();
      }
    });

    els.exportMidiBtn.addEventListener("click", () => {
      const ratio = P.formatRatio(appState.song.pulses).replace(/:/g, "-");
      const blob = PolySong.Export.buildMidiBlob(appState.song, appState.exportLoops);
      PolySong.Export.triggerDownload(blob, `polysong-${ratio}.mid`);
      closeAllPopovers();
      showToast(`Exported polysong-${ratio}.mid`);
    });

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      const tag = e.target && e.target.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        closeAllPopovers();
        closeSmModal();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !inInput) {
        if (e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) doRedo();
          else doUndo();
          return;
        }
        if (e.key.toLowerCase() === "y") {
          e.preventDefault();
          doRedo();
          return;
        }
      }

      if (e.code === "Space" && !inInput) {
        e.preventDefault();
        togglePlayback();
      }
    });

    // Initialize UI & first render
    populateStaticMenus();
    syncAllUI();
    grid.layoutAndRender();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})(window.PolySong = window.PolySong || {});
