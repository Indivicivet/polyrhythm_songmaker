(function (PolySong) {
  "use strict";

  const DRUM_ROW_H = 38;
  const MIN_MELODY_ROW_H = 22;
  const RULER_LANE_H = 20;
  const RULER_PAD_Y = 8;

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  class GridRenderer {
    constructor(opts) {
      this.rulerCanvas = opts.rulerCanvas;
      this.melodyCanvas = opts.melodyCanvas;
      this.drumCanvas = opts.drumCanvas;
      this.rulerViewport = opts.rulerViewport;
      this.melodyViewport = opts.melodyViewport;
      this.drumViewport = opts.drumViewport;
      this.pitchGutter = opts.pitchGutter;

      this.getState = opts.getState;
      this.audio = opts.audio;
      this.callbacks = opts.callbacks;

      this.zoomPx = null; // null = auto-fit
      this.cellW = 36;
      this.rowH = 28;
      this.gridW = 600;
      this.melodyH = 400;
      this.rulerH = 48;
      this.drumH = 152;
      this.visibleSteps = [];
      this.stepToVisCol = new Map();

      this.hoverMelody = null; // { row, visCol, step, hitNote, onRightEdge }
      this.hoverDrum = null; // { drumId, visCol, step }
      this.dragState = null;

      this._rafId = null;
      this._boundResize = () => this.layoutAndRender();

      this._bindEvents();
      this._startAnimationLoop();
    }

    setZoomPx(pxOrNull) {
      if (pxOrNull === null) {
        this.zoomPx = null;
      } else {
        this.zoomPx = Math.max(10, Math.min(72, Math.round(pxOrNull)));
      }
      this.layoutAndRender();
    }

    zoomBy(deltaFactor) {
      const current = this.zoomPx !== null ? this.zoomPx : this.cellW;
      this.setZoomPx(current * deltaFactor);
    }

    getEffectiveCellW() {
      return this.cellW;
    }

    getRulerHeight() {
      return this.rulerH;
    }

    getMelodyRowHeight() {
      return this.rowH;
    }

    getDrumRowHeight() {
      return DRUM_ROW_H;
    }

    getVisibleDrums() {
      const { song } = this.getState();
      return PolySong.State.DRUM_DEFS.filter((d) => d.id !== "snare" || song.showSnare);
    }

    layoutAndRender() {
      const { song, metrics, pitchRows } = this.getState();
      this.visibleSteps = PolySong.Polyrhythm.computeVisibleSteps(
        metrics,
        song.viewMode,
        song.notes,
        song.drums
      );
      this.stepToVisCol = new Map();
      for (let i = 0; i < this.visibleSteps.length; i++) {
        this.stepToVisCol.set(this.visibleSteps[i], i);
      }

      // Measure true viewport box independent of stale scrollbars from prior layout
      const vpRect = this.melodyViewport.getBoundingClientRect();
      const rawW = Math.max(240, Math.floor(vpRect.width));
      const rawH = Math.max(180, Math.floor(vpRect.height));
      const colCount = Math.max(1, this.visibleSteps.length);
      const numPitchRows = Math.max(1, pitchRows.length);

      const needScrollY = rawH / numPitchRows < MIN_MELODY_ROW_H;
      const availW = needScrollY ? Math.max(240, rawW - 10) : rawW;

      let needScrollX = false;
      if (this.zoomPx !== null) {
        this.cellW = this.zoomPx;
        needScrollX = colCount * this.cellW > availW;
      } else if (availW / colCount >= 22) {
        this.cellW = availW / colCount;
        needScrollX = false;
      } else {
        // Comfortable clickable default for higher LCMs (e.g. 4:6:7 = 84 cols)
        this.cellW = 24;
        needScrollX = colCount * this.cellW > availW;
      }

      const availH = needScrollX ? Math.max(180, rawH - 10) : rawH;

      this.gridW = needScrollX ? Math.round(colCount * this.cellW) : availW;
      if (!needScrollX && this.zoomPx === null) {
        this.cellW = this.gridW / colCount;
      }

      const idealRowH = availH / numPitchRows;
      if (idealRowH >= MIN_MELODY_ROW_H) {
        this.rowH = idealRowH;
        this.melodyH = availH;
      } else {
        this.rowH = MIN_MELODY_ROW_H;
        this.melodyH = Math.round(numPitchRows * this.rowH);
      }

      const pulseCount = Math.max(1, metrics.activePulses.length);
      this.rulerH = pulseCount * RULER_LANE_H + RULER_PAD_Y;

      const visibleDrums = this.getVisibleDrums();
      this.drumH = visibleDrums.length * DRUM_ROW_H;

      this._resizeCanvas(this.rulerCanvas, this.gridW, this.rulerH);
      this._resizeCanvas(this.melodyCanvas, this.gridW, this.melodyH);
      this._resizeCanvas(this.drumCanvas, this.gridW, this.drumH);

      // Keep ruler, drum strip, and pitch gutter flush with actual scrollbar dimensions
      const sbW = Math.max(0, this.melodyViewport.offsetWidth - this.melodyViewport.clientWidth);
      const sbH = Math.max(0, this.melodyViewport.offsetHeight - this.melodyViewport.clientHeight);
      this.rulerViewport.style.paddingRight = sbW + "px";
      this.drumViewport.style.paddingRight = sbW + "px";
      if (this.pitchGutter) {
        this.pitchGutter.style.paddingBottom = sbH + "px";
      }

      if (this.callbacks.onLayoutChanged) {
        this.callbacks.onLayoutChanged({
          rulerH: this.rulerH,
          rowH: this.rowH,
          melodyH: this.melodyH,
          drumRowH: DRUM_ROW_H,
          drumH: this.drumH,
          cellW: this.cellW,
          colCount,
        });
      }

      this.syncScroll();
      this.render();
    }

    _resizeCanvas(canvas, cssW, cssH) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.max(1, Math.round(cssW * dpr));
      const targetH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      canvas.style.width = cssW + "px";
      canvas.style.height = cssH + "px";
    }

    syncScroll() {
      const sx = this.melodyViewport.scrollLeft;
      const sy = this.melodyViewport.scrollTop;
      this.rulerViewport.scrollLeft = sx;
      this.drumViewport.scrollLeft = sx;
      if (this.pitchGutter) {
        this.pitchGutter.scrollTop = sy;
      }
    }

    _bindEvents() {
      window.addEventListener("resize", this._boundResize);

      this.melodyViewport.addEventListener("scroll", () => this.syncScroll());

      // Forward horizontal wheel scrolling from ruler and drum strip to melody viewport
      const forwardWheelX = (ev) => {
        if (ev.ctrlKey) {
          ev.preventDefault();
          this.zoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15);
          return;
        }
        if (Math.abs(ev.deltaX) > 0 || ev.shiftKey) {
          ev.preventDefault();
          const delta = Math.abs(ev.deltaX) > 0 ? ev.deltaX : ev.deltaY;
          this.melodyViewport.scrollLeft += delta;
          this.syncScroll();
        }
      };
      this.rulerViewport.addEventListener("wheel", forwardWheelX, { passive: false });
      this.drumViewport.addEventListener("wheel", forwardWheelX, { passive: false });
      this.melodyViewport.addEventListener(
        "wheel",
        (ev) => {
          if (ev.ctrlKey) {
            ev.preventDefault();
            this.zoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15);
          }
        },
        { passive: false }
      );

      // Melody canvas pointer events
      this.melodyCanvas.addEventListener("pointerdown", (e) => this._onMelodyPointerDown(e));
      this.melodyCanvas.addEventListener("pointermove", (e) => this._onMelodyPointerMove(e));
      this.melodyCanvas.addEventListener("pointerleave", () => {
        this.hoverMelody = null;
        this.melodyCanvas.style.cursor = "pointer";
      });
      this.melodyCanvas.addEventListener("contextmenu", (e) => this._onMelodyContextMenu(e));

      // Drum canvas pointer events
      this.drumCanvas.addEventListener("pointerdown", (e) => this._onDrumPointerDown(e));
      this.drumCanvas.addEventListener("pointermove", (e) => this._onDrumPointerMove(e));
      this.drumCanvas.addEventListener("pointerleave", () => {
        this.hoverDrum = null;
      });
      this.drumCanvas.addEventListener("contextmenu", (e) => this._onDrumContextMenu(e));

      // Global pointer move/up to finish drags cleanly even outside canvas bounds
      window.addEventListener("pointermove", (e) => this._onWindowPointerMove(e));
      window.addEventListener("pointerup", (e) => this._onWindowPointerUp(e));
    }

    _hitTestMelody(clientX, clientY) {
      const { song, pitchRows } = this.getState();
      const rect = this.melodyCanvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;

      const visCol = Math.max(0, Math.min(this.visibleSteps.length - 1, Math.floor(x / this.cellW)));
      const visualRowFromTop = Math.max(
        0,
        Math.min(pitchRows.length - 1, Math.floor(y / this.rowH))
      );
      const row = pitchRows.length - 1 - visualRowFromTop;
      const step = this.visibleSteps[visCol];
      const hitNote = PolySong.State.findNoteAt(song, row, step);

      let onRightEdge = false;
      if (hitNote) {
        const span = this._getNoteVisualSpan(hitNote);
        if (span) {
          const rightX = (span.endCol + 1) * this.cellW;
          const grabZone = Math.min(12, Math.max(6, this.cellW * 0.3));
          onRightEdge = x >= rightX - grabZone && x <= rightX + 3;
        }
      }

      return { row, visCol, step, hitNote, onRightEdge };
    }

    _hitTestDrum(clientX, clientY) {
      const visibleDrums = this.getVisibleDrums();
      const rect = this.drumCanvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;

      const visCol = Math.max(0, Math.min(this.visibleSteps.length - 1, Math.floor(x / this.cellW)));
      const drumIdx = Math.max(0, Math.min(visibleDrums.length - 1, Math.floor(y / DRUM_ROW_H)));
      const drum = visibleDrums[drumIdx];
      if (!drum) return null;
      return { drumId: drum.id, visCol, step: this.visibleSteps[visCol] };
    }

    _getNoteVisualSpan(note) {
      const vis = this.visibleSteps;
      if (!vis.length) return null;
      const noteEnd = note.start + note.length - 1;
      let startCol = -1;
      let endCol = -1;
      for (let i = 0; i < vis.length; i++) {
        const s = vis[i];
        if (s >= note.start && s <= noteEnd) {
          if (startCol === -1) startCol = i;
          endCol = i;
        } else if (s > noteEnd) {
          break;
        }
      }
      if (startCol === -1) return null;
      return { startCol, endCol };
    }

    _onMelodyPointerDown(e) {
      if (e.button !== 0) return;
      if (this.callbacks.onCloseContextMenu) this.callbacks.onCloseContextMenu();

      const hit = this._hitTestMelody(e.clientX, e.clientY);
      if (!hit) return;

      const { pitchRows } = this.getState();
      const rowInfo = pitchRows[hit.row];

      if (hit.hitNote) {
        const span = this._getNoteVisualSpan(hit.hitNote);
        if (hit.onRightEdge && span) {
          this.dragState = {
            kind: "melody-resize",
            noteId: hit.hitNote.id,
            row: hit.hitNote.row,
            startStep: hit.hitNote.start,
            startCol: span.startCol,
            currentCol: span.endCol,
            accidental: hit.hitNote.accidental || 0,
            moved: false,
          };
        } else {
          // Click removes; dragging horizontally resizes from start
          this.dragState = {
            kind: "melody-existing",
            noteId: hit.hitNote.id,
            row: hit.hitNote.row,
            startStep: hit.hitNote.start,
            startCol: span ? span.startCol : hit.visCol,
            anchorCol: hit.visCol,
            currentCol: span ? span.endCol : hit.visCol,
            accidental: hit.hitNote.accidental || 0,
            moved: false,
          };
        }
      } else {
        if (rowInfo) {
          this.audio.auditionNote(rowInfo.midi, 0.28, false);
        }
        this.dragState = {
          kind: "melody-create",
          row: hit.row,
          anchorCol: hit.visCol,
          currentCol: hit.visCol,
          accidental: 0,
        };
      }
    }

    _onMelodyPointerMove(e) {
      if (this.dragState) return;
      const hit = this._hitTestMelody(e.clientX, e.clientY);
      this.hoverMelody = hit;
      if (hit && hit.hitNote && hit.onRightEdge) {
        this.melodyCanvas.style.cursor = "ew-resize";
      } else {
        this.melodyCanvas.style.cursor = "pointer";
      }
    }

    _onMelodyContextMenu(e) {
      e.preventDefault();
      const hit = this._hitTestMelody(e.clientX, e.clientY);
      if (!hit) return;
      if (this.callbacks.onRequestAccidentalMenu) {
        this.callbacks.onRequestAccidentalMenu({
          clientX: e.clientX,
          clientY: e.clientY,
          row: hit.row,
          step: hit.step,
          hitNote: hit.hitNote,
        });
      }
    }

    _onDrumPointerDown(e) {
      if (e.button !== 0) return;
      if (this.callbacks.onCloseContextMenu) this.callbacks.onCloseContextMenu();
      const hit = this._hitTestDrum(e.clientX, e.clientY);
      if (!hit) return;

      const { song } = this.getState();
      const currentlyOn = (song.drums[hit.drumId] || []).includes(hit.step);
      const paintValue = !currentlyOn;
      if (paintValue) {
        this.audio.auditionDrum(hit.drumId);
      }

      this.dragState = {
        kind: "drum-paint",
        drumId: hit.drumId,
        paintValue,
        touchedSteps: new Set([hit.step]),
        changed: true,
      };
      this.callbacks.onDrumPaintStep(hit.drumId, hit.step, paintValue, true);
    }

    _onDrumPointerMove(e) {
      if (this.dragState) return;
      this.hoverDrum = this._hitTestDrum(e.clientX, e.clientY);
    }

    _onDrumContextMenu(e) {
      e.preventDefault();
      const hit = this._hitTestDrum(e.clientX, e.clientY);
      if (!hit) return;
      this.callbacks.onDrumPaintStep(hit.drumId, hit.step, false, true);
      this.callbacks.onCommitDrumPaint();
    }

    _onWindowPointerMove(e) {
      if (!this.dragState) return;

      if (
        this.dragState.kind === "melody-create" ||
        this.dragState.kind === "melody-resize" ||
        this.dragState.kind === "melody-existing"
      ) {
        const rect = this.melodyCanvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const visCol = Math.max(
          0,
          Math.min(this.visibleSteps.length - 1, Math.floor(x / this.cellW))
        );

        if (this.dragState.kind === "melody-create") {
          this.dragState.currentCol = visCol;
        } else if (this.dragState.kind === "melody-resize") {
          const nextCol = Math.max(this.dragState.startCol, visCol);
          if (nextCol !== this.dragState.currentCol) this.dragState.moved = true;
          this.dragState.currentCol = nextCol;
        } else if (this.dragState.kind === "melody-existing") {
          if (visCol !== this.dragState.anchorCol) {
            this.dragState.moved = true;
            this.dragState.currentCol = Math.max(this.dragState.startCol, visCol);
          }
        }
        return;
      }

      if (this.dragState.kind === "drum-paint") {
        const rect = this.drumCanvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        if (x < 0 || x >= rect.width) return;
        const visCol = Math.max(
          0,
          Math.min(this.visibleSteps.length - 1, Math.floor(x / this.cellW))
        );
        const step = this.visibleSteps[visCol];
        if (!this.dragState.touchedSteps.has(step)) {
          this.dragState.touchedSteps.add(step);
          if (this.dragState.paintValue) {
            this.audio.auditionDrum(this.dragState.drumId);
          }
          this.callbacks.onDrumPaintStep(
            this.dragState.drumId,
            step,
            this.dragState.paintValue,
            false
          );
        }
      }
    }

    _onWindowPointerUp() {
      if (!this.dragState) return;
      const d = this.dragState;
      this.dragState = null;

      if (d.kind === "melody-create") {
        const c0 = Math.min(d.anchorCol, d.currentCol);
        const c1 = Math.max(d.anchorCol, d.currentCol);
        const startStep = this.visibleSteps[c0];
        const endStep = this.visibleSteps[c1];
        const length = endStep - startStep + 1;
        this.callbacks.onUpsertMelodyNote(d.row, startStep, length, d.accidental);
        return;
      }

      if (d.kind === "melody-resize") {
        const endStep = this.visibleSteps[Math.max(d.startCol, d.currentCol)];
        const length = Math.max(1, endStep - d.startStep + 1);
        this.callbacks.onUpsertMelodyNote(d.row, d.startStep, length, d.accidental);
        return;
      }

      if (d.kind === "melody-existing") {
        if (!d.moved) {
          this.callbacks.onDeleteMelodyNote(d.noteId);
        } else {
          const endStep = this.visibleSteps[Math.max(d.startCol, d.currentCol)];
          const length = Math.max(1, endStep - d.startStep + 1);
          this.callbacks.onUpsertMelodyNote(d.row, d.startStep, length, d.accidental);
        }
        return;
      }

      if (d.kind === "drum-paint") {
        this.callbacks.onCommitDrumPaint();
      }
    }

    _startAnimationLoop() {
      const tick = () => {
        this.render();
        this._rafId = window.requestAnimationFrame(tick);
      };
      this._rafId = window.requestAnimationFrame(tick);
    }

    // Maps fractional canonical step [0, totalSteps) to smooth X pixel position
    _playheadStepToX(playStep, totalSteps) {
      if (playStep < 0 || !this.visibleSteps.length || totalSteps <= 0) return -1;
      const wrappedStep = ((playStep % totalSteps) + totalSteps) % totalSteps;
      const vis = this.visibleSteps;
      if (vis.length === totalSteps) {
        return wrappedStep * this.cellW;
      }
      // In Beats view: smoothly interpolate between visible columns
      let idx = 0;
      for (let i = 0; i < vis.length; i++) {
        if (vis[i] <= wrappedStep) idx = i;
        else break;
      }
      const s0 = vis[idx];
      const s1 = idx + 1 < vis.length ? vis[idx + 1] : totalSteps;
      const span = Math.max(1, s1 - s0);
      const frac = Math.max(0, Math.min(1, (wrappedStep - s0) / span));
      return (idx + frac) * this.cellW;
    }

    _getActiveFlashStrength(kind, idOrDrumId, step) {
      const now = this.audio.getCurrentTime();
      if (!this.audio.playing || !this.audio.hitFlashEvents.length) return 0;
      let best = 0;
      const list = this.audio.hitFlashEvents;
      for (let i = list.length - 1; i >= 0; i--) {
        const ev = list[i];
        if (ev.kind !== kind) continue;
        if (kind === "note" && ev.id !== idOrDrumId) continue;
        if (kind === "drum" && (ev.drumId !== idOrDrumId || ev.step !== step)) continue;
        const dt = now - ev.time;
        if (dt >= 0 && dt <= ev.duration) {
          const s = 1 - dt / ev.duration;
          if (s > best) best = s;
        }
      }
      return best;
    }

    render() {
      const { song, metrics, pitchRows } = this.getState();
      const playStep = this.audio.getPlayheadPosition();
      const playX = this._playheadStepToX(playStep, metrics.totalSteps);

      this._renderRuler(song, metrics, playX);
      this._renderMelody(song, metrics, pitchRows, playX, playStep);
      this._renderDrums(song, metrics, playX);
    }

    _renderRuler(song, metrics, playX) {
      const canvas = this.rulerCanvas;
      const ctx = canvas.getContext("2d");
      const dpr = canvas.width / Math.max(1, this.gridW);
      ctx.save();
      ctx.scale(dpr, dpr);

      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 0, this.gridW, this.rulerH);

      const vis = this.visibleSteps;
      const cw = this.cellW;
      const pulses = metrics.activePulses;
      const palette = PolySong.Polyrhythm.MASK_PALETTE;

      // Subtle column tint + cycle boundary lines
      for (let i = 0; i < vis.length; i++) {
        const step = vis[i];
        const x = i * cw;
        const mask = metrics.stepMasks[step];
        const isCycleStart = step % metrics.stepsPerCycle === 0;

        if (mask !== 0) {
          ctx.fillStyle = palette[mask].bg;
          ctx.fillRect(x, 0, cw, this.rulerH);
        }

        if (isCycleStart && i > 0) {
          ctx.fillStyle = "#94a3b8";
          ctx.fillRect(x - 0.5, 0, 1.5, this.rulerH);
        } else {
          ctx.fillStyle = "#e2e8f0";
          ctx.fillRect(x, 0, 1, this.rulerH);
        }
      }

      // Draw each active pulse lane
      for (let pIdx = 0; pIdx < pulses.length; pIdx++) {
        const p = pulses[pIdx];
        const laneY = RULER_PAD_Y / 2 + pIdx * RULER_LANE_H;
        const midY = laneY + RULER_LANE_H / 2;

        // Horizontal faint guide line per pulse lane
        ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(this.gridW, midY);
        ctx.stroke();

        for (let i = 0; i < vis.length; i++) {
          const step = vis[i];
          const beatNum = metrics.stepBeatNumbers[step][p.slot];
          if (beatNum < 0) continue;

          const x = i * cw;
          const pillW = Math.min(cw - 3, 26);
          const pillH = RULER_LANE_H - 4;
          const px = x + (cw - pillW) / 2;
          const py = laneY + 2;

          // Highlight beat 1 of each cycle slightly stronger
          ctx.fillStyle = beatNum === 1 ? p.color.strong : p.color.accent;
          roundRectPath(ctx, px, py, Math.max(8, pillW), pillH, 4);
          ctx.fill();

          if (cw >= 16) {
            ctx.fillStyle = "#ffffff";
            ctx.font =
              (beatNum === 1 ? "700 " : "600 ") +
              (cw < 22 ? "9px" : "10.5px") +
              " system-ui, -apple-system, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(String(beatNum), x + cw / 2, midY + 0.5);
          }
        }
      }

      // Bottom border of ruler
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(0, this.rulerH - 1, this.gridW, 1);

      // Playhead marker in ruler
      if (playX >= 0) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        ctx.fillRect(playX - 1, 0, 2, this.rulerH);
        ctx.beginPath();
        ctx.moveTo(playX - 5, 0);
        ctx.lineTo(playX + 5, 0);
        ctx.lineTo(playX, 6);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }

    _renderMelody(song, metrics, pitchRows, playX, playStep) {
      const canvas = this.melodyCanvas;
      const ctx = canvas.getContext("2d");
      const dpr = canvas.width / Math.max(1, this.gridW);
      ctx.save();
      ctx.scale(dpr, dpr);

      const vis = this.visibleSteps;
      const cw = this.cellW;
      const rh = this.rowH;
      const numRows = pitchRows.length;
      const palette = PolySong.Polyrhythm.MASK_PALETTE;

      // 1. Column backgrounds (color-mixed by active pulses) + cycle alternation
      for (let i = 0; i < vis.length; i++) {
        const step = vis[i];
        const x = i * cw;
        const cycleIdx = Math.floor(step / metrics.stepsPerCycle);
        const mask = metrics.stepMasks[step];
        const pal = palette[mask] || palette[0];

        ctx.fillStyle = cycleIdx % 2 === 1 ? pal.bgAlt : pal.bg;
        ctx.fillRect(x, 0, cw + 0.5, this.melodyH);

        // Top 3px color-mixed beat indicator strip
        if (pal.bar) {
          ctx.fillStyle = pal.bar;
          ctx.fillRect(x, 0, cw, 3);
        }
      }

      // 2. Playhead active column glow
      if (playX >= 0) {
        const activeCol = Math.floor(playX / cw);
        if (activeCol >= 0 && activeCol < vis.length) {
          ctx.fillStyle = "rgba(37, 99, 235, 0.08)";
          ctx.fillRect(activeCol * cw, 0, cw, this.melodyH);
        }
      }

      // 3. Hover cell highlight
      if (this.hoverMelody && !this.dragState) {
        const hx = this.hoverMelody.visCol * cw;
        const hy = (numRows - 1 - this.hoverMelody.row) * rh;
        ctx.fillStyle = "rgba(15, 23, 42, 0.055)";
        ctx.fillRect(hx, hy, cw, rh);
      }

      // 4. Grid lines (vertical: pulse-colored accent edges & cycle barlines)
      for (let i = 0; i < vis.length; i++) {
        const step = vis[i];
        const x = Math.round(i * cw) + 0.5;
        const mask = metrics.stepMasks[step];
        const isCycleStart = step % metrics.stepsPerCycle === 0;

        if (isCycleStart && i > 0) {
          ctx.strokeStyle = "#64748b";
          ctx.lineWidth = 1.6;
        } else if (mask !== 0) {
          ctx.strokeStyle = palette[mask].border;
          ctx.lineWidth = 1.1;
        } else {
          ctx.strokeStyle = "#e5e9f0";
          ctx.lineWidth = 1;
        }
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.melodyH);
        ctx.stroke();
      }

      // Horizontal pitch lines + Chrome Music Lab-style crisp blue octave dividers
      for (let vr = 0; vr <= numRows; vr++) {
        const y = Math.round(vr * rh) + 0.5;
        const rowAbove = numRows - vr; // row index immediately above this line
        const isOctaveLine =
          vr > 0 && vr < numRows && pitchRows[rowAbove] && pitchRows[rowAbove].isOctaveRoot;

        ctx.strokeStyle = isOctaveLine ? "#93b4f0" : "#e5e9f0";
        ctx.lineWidth = isOctaveLine ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.gridW, y);
        ctx.stroke();
      }

      // 4.5. Subtle Auto-Chord ghost capsules behind user notes
      const { backingPlan } = this.getState();
      if (backingPlan && song.autoChords) {
        this._renderAutoChordGhosts(ctx, pitchRows, backingPlan, playStep);
      }

      // 5. Placed melody notes (held capsules + sharp/flat indicators)
      const hiddenNoteId =
        this.dragState &&
        (this.dragState.kind === "melody-resize" ||
          (this.dragState.kind === "melody-existing" && this.dragState.moved))
          ? this.dragState.noteId
          : null;

      for (let i = 0; i < song.notes.length; i++) {
        const note = song.notes[i];
        if (note.id === hiddenNoteId) continue;
        const span = this._getNoteVisualSpan(note);
        if (!span) continue;
        const rowInfo = pitchRows[note.row];
        if (!rowInfo) continue;

        const flash = this._getActiveFlashStrength("note", note.id, note.start);
        const isHovered =
          this.hoverMelody && this.hoverMelody.hitNote && this.hoverMelody.hitNote.id === note.id;

        this._drawNoteCapsule(
          ctx,
          span.startCol,
          span.endCol,
          numRows - 1 - note.row,
          rowInfo,
          note.accidental || 0,
          flash,
          false,
          isHovered
        );
      }

      // 6. Live drag ghost capsule (creating or resizing a held note)
      if (
        this.dragState &&
        (this.dragState.kind === "melody-create" ||
          this.dragState.kind === "melody-resize" ||
          (this.dragState.kind === "melody-existing" && this.dragState.moved))
      ) {
        const d = this.dragState;
        const c0 =
          d.kind === "melody-create" ? Math.min(d.anchorCol, d.currentCol) : d.startCol;
        const c1 =
          d.kind === "melody-create"
            ? Math.max(d.anchorCol, d.currentCol)
            : Math.max(d.startCol, d.currentCol);
        const rowInfo = pitchRows[d.row];
        if (rowInfo) {
          this._drawNoteCapsule(
            ctx,
            c0,
            c1,
            numRows - 1 - d.row,
            rowInfo,
            d.accidental || 0,
            0.25,
            true,
            true
          );
        }
      }

      // 6.5. Subtle Auto-Bass underline along the bottom edge of bottom-octave pitch rows
      if (backingPlan && song.autoBass) {
        this._renderAutoBassGhosts(ctx, pitchRows, backingPlan, playStep);
      }

      // 7. Playhead vertical needle
      if (playX >= 0) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fillRect(playX - 1, 0, 2, this.melodyH);
      }

      ctx.restore();
    }

    _findRowForMidi(pitchRows, midi, foldIntoBottomOctave) {
      if (!pitchRows.length) return null;
      let target = midi;
      if (foldIntoBottomOctave) {
        const minMidi = pitchRows[0].midi;
        while (target < minMidi) target += 12;
      }
      for (let r = 0; r < pitchRows.length; r++) {
        if (pitchRows[r].midi === target) return { row: r, accidental: 0 };
      }
      for (let r = 0; r < pitchRows.length; r++) {
        if (pitchRows[r].midi === target - 1) return { row: r, accidental: 1 };
        if (pitchRows[r].midi === target + 1) return { row: r, accidental: -1 };
      }
      return null;
    }

    _renderAutoChordGhosts(ctx, pitchRows, backingPlan, playStep) {
      if (!backingPlan.chordEvents.length) return;
      const cw = this.cellW;
      const rh = this.rowH;
      const numRows = pitchRows.length;

      for (let i = 0; i < backingPlan.chordEvents.length; i++) {
        const ev = backingPlan.chordEvents[i];
        const span = this._getNoteVisualSpan(ev);
        if (!span) continue;
        const isSounding =
          playStep >= 0 && playStep >= ev.start && playStep < ev.start + ev.length;

        const padX = Math.min(3.5, cw * 0.14);
        const padY = Math.min(3.5, rh * 0.16);
        const x = span.startCol * cw + padX;
        const w = Math.max(6, (span.endCol - span.startCol + 1) * cw - padX * 2);
        const h = Math.max(7, rh - padY * 2);
        const radius = Math.min(6, h * 0.32, w * 0.32);

        for (let m = 0; m < ev.midis.length; m++) {
          const mapped = this._findRowForMidi(pitchRows, ev.midis[m], false);
          if (!mapped) continue;
          const rowInfo = pitchRows[mapped.row];
          const y = (numRows - 1 - mapped.row) * rh + padY;

          ctx.save();
          ctx.globalAlpha = isSounding ? 0.22 : 0.11;
          ctx.fillStyle = rowInfo.color.fill;
          roundRectPath(ctx, x, y, w, h, radius);
          ctx.fill();

          ctx.globalAlpha = isSounding ? 0.5 : 0.32;
          ctx.strokeStyle = rowInfo.color.dark;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(2, radius - 0.5));
          ctx.stroke();

          if (mapped.accidental !== 0 && w >= 18) {
            ctx.setLineDash([]);
            ctx.globalAlpha = 0.48;
            ctx.fillStyle = rowInfo.color.dark;
            ctx.font = `700 ${Math.max(9, Math.min(11, Math.floor(h * 0.58)))}px system-ui, sans-serif`;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(mapped.accidental > 0 ? "♯" : "♭", x + 4, y + h / 2 + 0.5);
          }
          ctx.restore();
        }
      }
    }

    _renderAutoBassGhosts(ctx, pitchRows, backingPlan, playStep) {
      if (!backingPlan.bassEvents.length) return;
      const cw = this.cellW;
      const rh = this.rowH;
      const numRows = pitchRows.length;

      for (let i = 0; i < backingPlan.bassEvents.length; i++) {
        const ev = backingPlan.bassEvents[i];
        const span = this._getNoteVisualSpan(ev);
        if (!span) continue;
        const mapped = this._findRowForMidi(pitchRows, ev.midi, true);
        if (!mapped) continue;
        const isSounding =
          playStep >= 0 && playStep >= ev.start && playStep < ev.start + ev.length;

        const padX = Math.min(4, cw * 0.14);
        const x = span.startCol * cw + padX;
        const w = Math.max(6, (span.endCol - span.startCol + 1) * cw - padX * 2);
        const lineY = (numRows - 1 - mapped.row) * rh + rh - 2.2;

        // Distinct cool-slate bottom rail + tiny onset diamond pip so Auto-Bass never blurs into Auto-Chords or placed notes
        ctx.save();
        ctx.strokeStyle = "#1e293b";
        ctx.fillStyle = "#1e293b";
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        if (ev.isPredicted) {
          ctx.globalAlpha = isSounding ? 0.8 : 0.5;
          ctx.setLineDash([4, 4]);
        } else {
          ctx.globalAlpha = isSounding ? 0.88 : 0.62;
        }
        ctx.beginPath();
        ctx.moveTo(x + 3, lineY);
        ctx.lineTo(x + w - 1, lineY);
        ctx.stroke();

        // Subtle onset pip on left edge of each bass note (hollow for predicted gap, solid for tracked bass)
        ctx.setLineDash([]);
        const pipR = 2.8;
        ctx.beginPath();
        ctx.moveTo(x + 2, lineY - pipR);
        ctx.lineTo(x + 2 + pipR, lineY);
        ctx.lineTo(x + 2, lineY + pipR);
        ctx.lineTo(x + 2 - pipR, lineY);
        ctx.closePath();
        if (ev.isPredicted) {
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.stroke();
        } else {
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _drawNoteCapsule(ctx, startCol, endCol, visualRow, rowInfo, accidental, flash, isDraft, isHovered) {
      const cw = this.cellW;
      const rh = this.rowH;
      const padX = Math.min(3, cw * 0.12);
      const padY = Math.min(3, rh * 0.13);
      const pop = flash > 0 ? flash * 1.8 : 0;

      const x = startCol * cw + padX - pop * 0.5;
      const y = visualRow * rh + padY - pop * 0.5;
      const w = Math.max(6, (endCol - startCol + 1) * cw - padX * 2 + pop);
      const h = Math.max(8, rh - padY * 2 + pop);
      const radius = Math.min(7, h * 0.34, w * 0.34);

      ctx.save();
      if (isDraft) ctx.globalAlpha = 0.86;

      // Subtle tactile drop lip
      ctx.fillStyle = rowInfo.color.dark;
      roundRectPath(ctx, x, y + 1.5, w, h, radius);
      ctx.fill();

      // Main note fill
      ctx.fillStyle = rowInfo.color.fill;
      roundRectPath(ctx, x, y, w, h - 1.5, radius);
      ctx.fill();

      // Playback flash gleam
      if (flash > 0.02) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.38 * flash})`;
        roundRectPath(ctx, x, y, w, h - 1.5, radius);
        ctx.fill();
      }

      // Subtle internal subdivision ticks for held multi-column notes
      if (endCol > startCol) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
        ctx.lineWidth = 1;
        for (let c = startCol + 1; c <= endCol; c++) {
          const tx = Math.round(c * cw) + 0.5;
          ctx.beginPath();
          ctx.moveTo(tx, y + 3);
          ctx.lineTo(tx, y + h - 4);
          ctx.stroke();
        }
      }

      // Visual treatment for Sharp (+1) and Flat (-1) notes
      if (accidental !== 0) {
        ctx.strokeStyle = accidental > 0 ? "rgba(255, 255, 255, 0.92)" : "rgba(15, 23, 42, 0.55)";
        ctx.lineWidth = 1.8;
        roundRectPath(ctx, x + 0.8, y + 0.8, w - 1.6, h - 3.1, Math.max(2, radius - 0.8));
        ctx.stroke();

        // Crisp accidental badge pill on the left edge (or centered on narrow cells)
        const sym = accidental > 0 ? "♯" : "♭";
        const fontSize = Math.max(10, Math.min(14, Math.floor(h * 0.68)));
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
        ctx.textBaseline = "middle";
        ctx.fillStyle = rowInfo.color.text;

        if (w >= 26) {
          // Badge pill on left inside note
          ctx.fillStyle = accidental > 0 ? "rgba(15, 23, 42, 0.42)" : "rgba(255, 255, 255, 0.78)";
          const bw = Math.min(18, w - 6);
          roundRectPath(ctx, x + 3, y + 2.5, bw, h - 6.5, 4);
          ctx.fill();
          ctx.fillStyle = accidental > 0 ? "#ffffff" : "#0f172a";
          ctx.textAlign = "center";
          ctx.fillText(sym, x + 3 + bw / 2, y + (h - 1.5) / 2 + 0.5);
        } else {
          ctx.textAlign = "center";
          ctx.fillText(sym, x + w / 2, y + (h - 1.5) / 2 + 0.5);
        }
      }

      // Subtle right-edge resize grip indicator on hover
      if (isHovered && w >= 18) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.68)";
        const gx = x + w - 5;
        const gy = y + h * 0.28;
        const gh = h * 0.42;
        ctx.fillRect(gx, gy, 1.5, gh);
      }

      ctx.restore();
    }

    _renderDrums(song, metrics, playX) {
      const canvas = this.drumCanvas;
      const ctx = canvas.getContext("2d");
      const dpr = canvas.width / Math.max(1, this.gridW);
      ctx.save();
      ctx.scale(dpr, dpr);

      const vis = this.visibleSteps;
      const cw = this.cellW;
      const visibleDrums = this.getVisibleDrums();
      const palette = PolySong.Polyrhythm.MASK_PALETTE;

      // 1. Column shading matching polyrhythm pulse colors
      for (let i = 0; i < vis.length; i++) {
        const step = vis[i];
        const x = i * cw;
        const cycleIdx = Math.floor(step / metrics.stepsPerCycle);
        const mask = metrics.stepMasks[step];
        const pal = palette[mask] || palette[0];

        ctx.fillStyle = cycleIdx % 2 === 1 ? pal.bgAlt : pal.bg;
        ctx.fillRect(x, 0, cw + 0.5, this.drumH);

        if (pal.bar) {
          ctx.fillStyle = pal.bar;
          ctx.fillRect(x, 0, cw, 2.5);
        }
      }

      // Playhead column highlight
      if (playX >= 0) {
        const activeCol = Math.floor(playX / cw);
        if (activeCol >= 0 && activeCol < vis.length) {
          ctx.fillStyle = "rgba(37, 99, 235, 0.08)";
          ctx.fillRect(activeCol * cw, 0, cw, this.drumH);
        }
      }

      // Hover highlight
      if (this.hoverDrum && !this.dragState) {
        const drumIdx = visibleDrums.findIndex((d) => d.id === this.hoverDrum.drumId);
        if (drumIdx >= 0) {
          ctx.fillStyle = "rgba(15, 23, 42, 0.055)";
          ctx.fillRect(this.hoverDrum.visCol * cw, drumIdx * DRUM_ROW_H, cw, DRUM_ROW_H);
        }
      }

      // 2. Grid lines
      for (let i = 0; i < vis.length; i++) {
        const step = vis[i];
        const x = Math.round(i * cw) + 0.5;
        const mask = metrics.stepMasks[step];
        const isCycleStart = step % metrics.stepsPerCycle === 0;
        if (isCycleStart && i > 0) {
          ctx.strokeStyle = "#64748b";
          ctx.lineWidth = 1.6;
        } else if (mask !== 0) {
          ctx.strokeStyle = palette[mask].border;
          ctx.lineWidth = 1.1;
        } else {
          ctx.strokeStyle = "#e5e9f0";
          ctx.lineWidth = 1;
        }
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.drumH);
        ctx.stroke();
      }

      for (let r = 0; r <= visibleDrums.length; r++) {
        const y = Math.round(r * DRUM_ROW_H) + 0.5;
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.gridW, y);
        ctx.stroke();
      }

      // 3. Inactive dot placeholders & active Chrome Music Lab-style geometric drum glyphs
      for (let r = 0; r < visibleDrums.length; r++) {
        const drum = visibleDrums[r];
        const hitSet = new Set(song.drums[drum.id] || []);
        const cy = r * DRUM_ROW_H + DRUM_ROW_H / 2;

        for (let i = 0; i < vis.length; i++) {
          const step = vis[i];
          const cx = i * cw + cw / 2;

          if (!hitSet.has(step)) {
            // Subtle center dot (brighter on pulse beats)
            const isBeat = metrics.stepMasks[step] !== 0;
            ctx.fillStyle = isBeat ? "rgba(100, 116, 139, 0.34)" : "rgba(148, 163, 184, 0.22)";
            ctx.beginPath();
            ctx.arc(cx, cy, isBeat ? 2.5 : 1.7, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }

          const flash = this._getActiveFlashStrength("drum", drum.id, step);
          const baseR = Math.max(5.5, Math.min(11, cw * 0.32, DRUM_ROW_H * 0.3));
          const rad = baseR * (1 + flash * 0.28);

          if (flash > 0.05) {
            ctx.fillStyle = drum.color + "33";
            ctx.beginPath();
            ctx.arc(cx, cy, rad + 4, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = drum.color;
          ctx.strokeStyle = drum.color;

          if (drum.shape === "circle") {
            ctx.beginPath();
            ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            ctx.fill();
          } else if (drum.shape === "triangle") {
            ctx.beginPath();
            ctx.moveTo(cx, cy - rad * 1.05);
            ctx.lineTo(cx + rad * 1.08, cy + rad * 0.85);
            ctx.lineTo(cx - rad * 1.08, cy + rad * 0.85);
            ctx.closePath();
            ctx.fill();
          } else if (drum.shape === "diamond") {
            ctx.beginPath();
            ctx.moveTo(cx, cy - rad * 1.05);
            ctx.lineTo(cx + rad * 1.05, cy);
            ctx.lineTo(cx, cy + rad * 1.05);
            ctx.lineTo(cx - rad * 1.05, cy);
            ctx.closePath();
            ctx.fill();
            // Crisp white inner diamond cutout for crisp hi-hat look
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.moveTo(cx, cy - rad * 0.42);
            ctx.lineTo(cx + rad * 0.42, cy);
            ctx.lineTo(cx, cy + rad * 0.42);
            ctx.lineTo(cx - rad * 0.42, cy);
            ctx.closePath();
            ctx.fill();
          } else if (drum.shape === "burst") {
            // Rounded X / starburst clap shape
            ctx.lineWidth = Math.max(2.6, rad * 0.42);
            ctx.lineCap = "round";
            const d = rad * 0.78;
            ctx.beginPath();
            ctx.moveTo(cx - d, cy - d);
            ctx.lineTo(cx + d, cy + d);
            ctx.moveTo(cx + d, cy - d);
            ctx.lineTo(cx - d, cy + d);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, rad * 0.38, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 4. Playhead line
      if (playX >= 0) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fillRect(playX - 1, 0, 2, this.drumH);
      }

      ctx.restore();
    }
  }

  PolySong.Canvas = {
    GridRenderer,
    DRUM_ROW_H,
  };
})(window.PolySong = window.PolySong || {});
