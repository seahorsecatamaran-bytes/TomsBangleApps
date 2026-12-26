{
  // DashClock for Bangle.js 2 (v5 - Full-Screen Colour-Coded Exercise Tracker)
  const storage = require("Storage");
  const locale = require("locale");
  const w = g.getWidth();
  const h = g.getHeight();
  const listH = 36;
  const itemW = w / 5;

  // Load the native LCD Font safely
  let hasLCDFont = false;
  try {
    require("Font7x11Numeric7Seg").add(Graphics);
    hasLCDFont = true;
  } catch (e) {}

  // Generate bold clock icon (24x24 1bpp) and release temporary Graphics buffer
  let boldClockIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.drawCircle(12, 12, 10);
    iconG.drawCircle(12, 12, 9);
    iconG.drawLine(12, 12, 12, 6);
    iconG.drawLine(11, 12, 11, 6);
    iconG.drawLine(12, 12, 17, 12);
    iconG.drawLine(12, 11, 17, 11);
    boldClockIcon = iconG.asImage();
    boldClockIcon.transparent = 0;
  }

  // Generate water drop icon for Keep Hydrated (24x24 1bpp)
  let hydrateIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.fillCircle(12, 15, 6);
    iconG.fillPoly([12, 3, 6, 14, 18, 14]);
    iconG.setColor(0);
    iconG.fillCircle(10, 16, 1);
    hydrateIcon = iconG.asImage();
    hydrateIcon.transparent = 0;
  }

  // Generate runner icon for Exercise Tracker (24x24 1bpp)
  let exerciseIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.fillCircle(15, 5, 2); // Head
    iconG.drawLine(14, 7, 11, 13); // Torso
    iconG.drawLine(15, 7, 12, 13);
    iconG.drawLine(13, 9, 18, 10); // Front arm
    iconG.drawLine(13, 9, 8, 11);  // Back arm
    iconG.drawLine(11, 13, 16, 17); // Front leg
    iconG.drawLine(16, 17, 15, 21);
    iconG.drawLine(11, 13, 7, 18);  // Back leg
    iconG.drawLine(7, 18, 4, 18);
    exerciseIcon = iconG.asImage();
    exerciseIcon.transparent = 0;
  }

  // Reusable Date instance to avoid per-frame allocations
  const d = new Date();

  let getTodayStr = function() {
    d.setTime(Date.now());
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  };

  let fmtMinSec = function(sec) {
    let m = Math.floor(sec / 60);
    let s = sec % 60;
    return m + ":" + (s < 10 ? "0" + s : s);
  };

  // Persistent Keep Hydrated state
  let hydrateData = storage.readJSON("dashclock.hydrate.json", 1) || { date: "", yes: 0, no: 0, missed: 0 };

  let ensureHydrateToday = function() {
    let today = getTodayStr();
    if (hydrateData.date !== today) {
      hydrateData.date = today;
      hydrateData.yes = 0;
      hydrateData.no = 0;
      hydrateData.missed = 0;
      storage.writeJSON("dashclock.hydrate.json", hydrateData);
    }
  };

  ensureHydrateToday();

  // Persistent Exercise Tracker state & defaults
  let defaultExCfg = {
    walkMaxSpm: 115,
    jogMaxSpm: 150,
    walkMaxVel: 0.35,
    jogMaxVel: 0.70,
    calibrated: false,
    learnt: null
  };
  let exData = storage.readJSON("dashclock.exercise.json", 1) || {};
  if (!exData.daily) exData.daily = { walk: 0, jog: 0, run: 0, steps: 0 };
  if (!exData.cfg) exData.cfg = defaultExCfg;
  if (!exData.date) exData.date = "";

  let ensureExerciseToday = function() {
    let today = getTodayStr();
    if (exData.date !== today) {
      exData.date = today;
      exData.daily = { walk: 0, jog: 0, run: 0, steps: 0 };
      storage.writeJSON("dashclock.exercise.json", exData);
    }
  };

  ensureExerciseToday();

  // Exercise Runtime State (Zero-GC circular buffer for step timestamps)
  const STEP_BUF_LEN = 8;
  const stepTimes = new Float64Array(STEP_BUF_LEN);
  let stepHead = 0;
  let stepCount = 0;
  let exLastStepTime = 0;
  let exStepPeakVel = 0;
  let exCurrentSpm = 0;
  let exCurrentVel = 0;
  let exZone = "IDLE"; // IDLE, PAUSED, WALK, JOG, RUN
  let exMode = 0;      // 0 = idle, 1 = running workout, 2 = learning
  let exSubScreen = 0; // 0 = main, 1 = learn/config, 2 = last session
  let exListenersAttached = false;
  let exTickInterval = null;
  let exStageTimeout = null;
  let exBuzzTimeout = null;
  let lastExFullKey = null;

  let exSession = {
    walk: 0, jog: 0, run: 0, steps: 0, peakSpm: 0, peakVel: 0
  };

  const LEARN_STAGE_MS = 45000; // 45s per stage (~3m45s total)
  const LEARN_STAGES = [
    { label: "WALK", key: "walk", buzz: 1 },
    { label: "JOG",  key: "jog",  buzz: 2 },
    { label: "RUN",  key: "run",  buzz: 3 },
    { label: "JOG",  key: "jog",  buzz: 2 },
    { label: "WALK", key: "walk", buzz: 1 }
  ];
  let exLearnIdx = 0;
  let exLearnStageStart = 0;
  let exLearnStats = null;

  // Solid 3-bit colours for crisp daylight legibility
  let getZoneColors = function(zone) {
    if (zone === "WALK") return { bg: "#0f0", fg: "#000", btnBg: "#000", btnFg: "#0f0" };
    if (zone === "JOG")  return { bg: "#ff0", fg: "#000", btnBg: "#000", btnFg: "#ff0" };
    if (zone === "RUN")  return { bg: "#f00", fg: "#fff", btnBg: "#000", btnFg: "#fff" };
    return { bg: "#000", fg: "#fff", btnBg: "#f00", btnFg: "#fff" }; // PAUSED / IDLE
  };

  let buzzCount = function(n) {
    if (exBuzzTimeout) { clearTimeout(exBuzzTimeout); exBuzzTimeout = null; }
    Bangle.buzz(120);
    if (n > 1) {
      let rem = n - 1;
      let nextBuzz = function() {
        exBuzzTimeout = null;
        Bangle.buzz(120);
        rem--;
        if (rem > 0) exBuzzTimeout = setTimeout(nextBuzz, 280);
      };
      exBuzzTimeout = setTimeout(nextBuzz, 280);
    }
  };

  // Forward declarations
  let requestDraw;
  let manageBlink;
  let fullRedraw = true;
  let centerDirty = true;

  let onExerciseAccel = function(xyz) {
    if (xyz.diff > exStepPeakVel) exStepPeakVel = xyz.diff;
  };

  let onExerciseStep = function() {
    let now = Date.now();
    exLastStepTime = now;

    stepTimes[stepHead] = now;
    stepHead = (stepHead + 1) % STEP_BUF_LEN;
    if (stepCount < STEP_BUF_LEN) stepCount++;

    if (stepCount >= 2) {
      let oldestIdx = (stepCount < STEP_BUF_LEN) ? 0 : stepHead;
      let dt = now - stepTimes[oldestIdx];
      if (dt > 500) {
        exCurrentSpm = Math.round(((stepCount - 1) * 60000) / dt);
      }
    }

    exCurrentVel = exStepPeakVel;
    exStepPeakVel = 0;

    if (exMode === 1) {
      exSession.steps++;
      exData.daily.steps++;
      if (exCurrentSpm > exSession.peakSpm) exSession.peakSpm = exCurrentSpm;
      if (exCurrentVel > exSession.peakVel) exSession.peakVel = exCurrentVel;
    } else if (exMode === 2 && exLearnStats) {
      if (now - exLearnStageStart > 5000 && exCurrentSpm > 30) {
        let s = exLearnStats[LEARN_STAGES[exLearnIdx].key];
        s.spmSum += exCurrentSpm;
        s.spmCnt++;
        s.velSum += exCurrentVel;
        s.velCnt++;
        if (exCurrentVel > s.velMax) s.velMax = exCurrentVel;
      }
    }
  };

  let attachExerciseSensors = function() {
    if (!exListenersAttached) {
      stepHead = 0;
      stepCount = 0;
      exCurrentSpm = 0;
      exCurrentVel = 0;
      exStepPeakVel = 0;
      exLastStepTime = Date.now();
      Bangle.on("step", onExerciseStep);
      Bangle.on("accel", onExerciseAccel);
      exListenersAttached = true;
    }
  };

  let detachExerciseSensors = function() {
    if (exListenersAttached) {
      Bangle.removeListener("step", onExerciseStep);
      Bangle.removeListener("accel", onExerciseAccel);
      exListenersAttached = false;
    }
    if (exTickInterval) { clearInterval(exTickInterval); exTickInterval = null; }
    if (exStageTimeout) { clearTimeout(exStageTimeout); exStageTimeout = null; }
    if (exBuzzTimeout) { clearTimeout(exBuzzTimeout); exBuzzTimeout = null; }
  };

  let classifyExercise = function() {
    if (Date.now() - exLastStepTime > 7000) return "PAUSED";
    let cfg = exData.cfg;
    let spm = exCurrentSpm;
    let vel = exCurrentVel;
    if (spm <= 0) return "PAUSED";
    if (spm > cfg.jogMaxSpm || (spm > cfg.jogMaxSpm - 8 && vel > cfg.jogMaxVel)) return "RUN";
    if (spm > cfg.walkMaxSpm || (spm > cfg.walkMaxSpm - 8 && vel > cfg.walkMaxVel)) return "JOG";
    return "WALK";
  };

  let stopExercise = function() {
    let prevMode = exMode;
    if (exMode === 1) {
      let totalSec = exSession.walk + exSession.jog + exSession.run;
      if (totalSec > 0 || exSession.steps > 0) {
        exData.last = {
          totalSec: totalSec,
          walk: exSession.walk,
          jog: exSession.jog,
          run: exSession.run,
          steps: exSession.steps,
          peakSpm: exSession.peakSpm,
          peakVel: Math.round(exSession.peakVel * 100) / 100
        };
      }
      storage.writeJSON("dashclock.exercise.json", exData);
      exSubScreen = 2; // Instant exit summary
    } else if (exMode === 2) {
      exSubScreen = 1;
    }
    exMode = 0;
    exZone = "IDLE";
    lastExFullKey = null;
    detachExerciseSensors();
    Bangle.buzz(150);
    fullRedraw = true;
    centerDirty = true;
    if (manageBlink) manageBlink();
    if (requestDraw) requestDraw();
    return prevMode;
  };

  let finishLearn = function() {
    let wS = exLearnStats.walk;
    let jS = exLearnStats.jog;
    let rS = exLearnStats.run;

    let wSpm = wS.spmCnt ? (wS.spmSum / wS.spmCnt) : 100;
    let jSpm = jS.spmCnt ? (jS.spmSum / jS.spmCnt) : 135;
    let rSpm = rS.spmCnt ? (rS.spmSum / rS.spmCnt) : 170;

    let wVel = wS.velCnt ? (wS.velSum / wS.velCnt) : 0.25;
    let jVel = jS.velCnt ? (jS.velSum / jS.velCnt) : 0.55;
    let rVel = rS.velCnt ? (rS.velSum / rS.velCnt) : 0.90;

    exData.cfg = {
      walkMaxSpm: Math.round((wSpm + jSpm) / 2),
      jogMaxSpm: Math.round((jSpm + rSpm) / 2),
      walkMaxVel: Math.round(((wVel + jVel) / 2) * 100) / 100,
      jogMaxVel: Math.round(((jVel + rVel) / 2) * 100) / 100,
      calibrated: true,
      learnt: {
        walk: { spm: Math.round(wSpm), vel: Math.round(wVel * 100) / 100 },
        jog:  { spm: Math.round(jSpm), vel: Math.round(jVel * 100) / 100 },
        run:  { spm: Math.round(rSpm), vel: Math.round(rVel * 100) / 100 }
      }
    };
    storage.writeJSON("dashclock.exercise.json", exData);

    exMode = 0;
    exZone = "IDLE";
    exSubScreen = 1;
    lastExFullKey = null;
    exLearnStats = null;
    detachExerciseSensors();
    Bangle.buzz(300);
    fullRedraw = true;
    centerDirty = true;
    if (manageBlink) manageBlink();
    if (requestDraw) requestDraw();
  };

  let advanceLearnStage = function() {
    exLearnIdx++;
    if (exLearnIdx >= LEARN_STAGES.length) {
      finishLearn();
      return;
    }
    exLearnStageStart = Date.now();
    buzzCount(LEARN_STAGES[exLearnIdx].buzz);
    exStageTimeout = setTimeout(advanceLearnStage, LEARN_STAGE_MS);
    if (Bangle.isLCDOn()) {
      centerDirty = true;
      if (requestDraw) requestDraw();
    }
  };

  let startRunExercise = function() {
    ensureExerciseToday();
    if (exMode !== 0) stopExercise();
    exMode = 1;
    exSubScreen = 0;
    exZone = "PAUSED";
    lastExFullKey = null;
    exSession.walk = 0;
    exSession.jog = 0;
    exSession.run = 0;
    exSession.steps = 0;
    exSession.peakSpm = 0;
    exSession.peakVel = 0;
    attachExerciseSensors();
    Bangle.buzz(100);
    if (manageBlink) manageBlink();
    exTickInterval = setInterval(() => {
      ensureExerciseToday();
      let newZone = classifyExercise();
      if (newZone !== exZone && exZone !== "IDLE") {
        Bangle.buzz(35); // Subtle zone-shift buzz
      }
      exZone = newZone;
      if (exZone === "WALK") { exSession.walk++; exData.daily.walk++; }
      else if (exZone === "JOG") { exSession.jog++; exData.daily.jog++; }
      else if (exZone === "RUN") { exSession.run++; exData.daily.run++; }
      if (Bangle.isLCDOn()) {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }, 1000);
    fullRedraw = true;
    centerDirty = true;
    if (requestDraw) requestDraw();
  };

  let startLearnExercise = function() {
    if (exMode !== 0) stopExercise();
    exMode = 2;
    exSubScreen = 0;
    exLearnIdx = 0;
    lastExFullKey = null;
    exLearnStageStart = Date.now();
    exLearnStats = {
      walk: { spmSum: 0, spmCnt: 0, velSum: 0, velCnt: 0, velMax: 0 },
      jog:  { spmSum: 0, spmCnt: 0, velSum: 0, velCnt: 0, velMax: 0 },
      run:  { spmSum: 0, spmCnt: 0, velSum: 0, velCnt: 0, velMax: 0 }
    };
    attachExerciseSensors();
    if (manageBlink) manageBlink();
    buzzCount(LEARN_STAGES[0].buzz);
    exStageTimeout = setTimeout(advanceLearnStage, LEARN_STAGE_MS);
    exTickInterval = setInterval(() => {
      if (Bangle.isLCDOn()) {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }, 1000);
    fullRedraw = true;
    centerDirty = true;
    if (requestDraw) requestDraw();
  };

  // Full-Screen Colour-Coded Active Exercise & Learn Renderer
  let drawExerciseFullScreen = function(isLocked, forceFullPaint) {
    let zone = (exMode === 1) ? exZone : LEARN_STAGES[exLearnIdx].label;
    let c = getZoneColors(zone);
    let fullKey = exMode + ":" + zone + ":" + (isLocked ? 1 : 0);
    let needFull = forceFullPaint || (fullKey !== lastExFullKey);
    let cx = w / 2;

    g.reset();
    g.setBgColor(c.bg);

    if (needFull) {
      g.setClipRect(0, 0, w, h);
      g.clearRect(0, 0, w, h);

      // Top strip: Current time + Locked/Active status
      d.setTime(Date.now());
      g.setColor(c.fg).setFont("Vector", 14);
      g.setFontAlign(-1, -1).drawString(locale.time(d, 1), 6, 4);
      let statusStr = (exMode === 2)
        ? (/*LANG*/"LEARN " + (exLearnIdx + 1) + "/5")
        : (isLocked ? /*LANG*/"LOCKED" : /*LANG*/"ACTIVE");
      g.setFontAlign(1, -1).drawString(statusStr, w - 6, 4);

      // Zone banner
      g.setFont("Vector", 28).setFontAlign(0, -1);
      g.drawString(zone, cx, 24);

      // Bottom Action Button (Rain/Sleeve Guard when locked)
      if (isLocked) {
        g.setColor(c.fg).drawRect(14, 140, w - 14, 170);
        g.setFont("Vector", 13).setFontAlign(0, 0);
        g.drawString((exMode === 2) ? /*LANG*/"Unlock to Cancel" : /*LANG*/"Unlock to Stop", cx, 155);
      } else {
        g.setColor(c.btnBg).fillRect(14, 140, w - 14, 170);
        g.setColor(c.btnFg).setFont("Vector", 18).setFontAlign(0, 0);
        g.drawString((exMode === 2) ? /*LANG*/"CANCEL" : /*LANG*/"STOP", cx, 155);
      }
    } else {
      // Partial redraw: only hero timer, stats row, and stacked bar
      g.setClipRect(0, 58, w, 136);
      g.clearRect(0, 58, w, 136);
    }

    // Hero Timer + Stats Row
    g.setColor(c.fg);
    if (exMode === 1) {
      let totalSec = exSession.walk + exSession.jog + exSession.run;
      g.setFontAlign(0, 0);
      g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 4 : 36);
      g.drawString(fmtMinSec(totalSec), cx, 80);

      g.setFont("Vector", 14).setFontAlign(0, -1);
      g.drawString(exCurrentSpm + " spm   " + exSession.steps + " stp", cx, 106);

      // 6px stacked zone bar (Walk=Green, Jog=Yellow, Run=Red)
      let barX = 14;
      let barW = w - 28;
      let barY = 125;
      g.setColor("#000").drawRect(barX - 1, barY - 1, barX + barW, barY + 7);
      if (totalSec > 0) {
        let wW = Math.round((exSession.walk / totalSec) * barW);
        let jW = Math.round((exSession.jog / totalSec) * barW);
        let rW = Math.max(0, barW - wW - jW);
        if (wW > 0) g.setColor("#0f0").fillRect(barX, barY, barX + wW, barY + 6);
        if (jW > 0) g.setColor("#ff0").fillRect(barX + wW, barY, barX + wW + jW, barY + 6);
        if (rW > 0) g.setColor("#f00").fillRect(barX + wW + jW, barY, barX + barW, barY + 6);
      } else {
        g.setColor(c.bg).fillRect(barX, barY, barX + barW, barY + 6);
      }
    } else {
      let remSec = Math.max(0, Math.ceil((LEARN_STAGE_MS - (Date.now() - exLearnStageStart)) / 1000));
      g.setFontAlign(0, 0);
      g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 4 : 36);
      g.drawString(remSec + "s", cx, 80);

      g.setFont("Vector", 15).setFontAlign(0, -1);
      g.drawString(exCurrentSpm + " spm", cx, 106);

      let pct = Math.max(0, Math.min(1, (Date.now() - exLearnStageStart) / LEARN_STAGE_MS));
      let barW = w - 28;
      g.setColor(c.fg).drawRect(14, 125, 14 + barW, 131);
      g.fillRect(14, 125, 14 + Math.round(barW * pct), 131);
    }

    g.setClipRect(0, 0, w, h);
    g.setBgColor(g.theme.bg);
    lastExFullKey = fullKey;
  };

  // Custom Date Time module
  let myCustomModule = {
    name: "Date Time",
    get: function() {
      d.setTime(Date.now());
      return {
        text: locale.time(d, 1),
        img: boldClockIcon
      };
    },
    show: function() {},
    hide: function() {}
  };

  // Custom Keep Hydrated module
  let hydrateModule = {
    name: "Hydrate",
    get: function() {
      ensureHydrateToday();
      let total = hydrateData.yes + hydrateData.no + hydrateData.missed;
      return {
        text: hydrateData.yes + "/" + total,
        img: hydrateIcon
      };
    },
    run: function() {
      ensureHydrateToday();
      hydrateData.yes++;
      storage.writeJSON("dashclock.hydrate.json", hydrateData);
    },
    show: function() {},
    hide: function() {}
  };

  // Custom Exercise Tracker module
  let exerciseModule = {
    name: "Exercise",
    get: function() {
      ensureExerciseToday();
      let activeSec = (exMode === 1)
        ? (exSession.walk + exSession.jog + exSession.run)
        : (exData.daily.walk + exData.daily.jog + exData.daily.run);
      return {
        text: (exMode === 2 ? "LRN " : "") + fmtMinSec(activeSec),
        img: exerciseIcon
      };
    },
    draw: function(x, y, dw, dh) {
      ensureExerciseToday();
      let cx = x + (dw / 2);
      let btnY = y + dh - 36;

      if (exSubScreen === 0) {
        // Screen 0: Today Summary + START
        let dailySec = exData.daily.walk + exData.daily.jog + exData.daily.run;
        g.setFont("Vector", 13).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"TODAY", cx, y + 2);

        g.setFont("Vector", 28).setColor(g.theme.fg);
        g.drawString(fmtMinSec(dailySec), cx, y + 18);

        g.setFont("Vector", 14).setColor(g.theme.fg2);
        g.drawString(exData.daily.steps + /*LANG*/" steps", cx, y + 50);

        g.setColor(g.theme.bgH).fillRect(x + 18, btnY, x + dw - 18, btnY + 30);
        g.setColor(g.theme.fgH).setFont("Vector", 16).setFontAlign(0, 0);
        g.drawString(/*LANG*/"START", cx, btnY + 15);
      } else if (exSubScreen === 1) {
        // Screen 1: Thresholds + LEARN
        let cfg = exData.cfg;
        g.setFont("Vector", 13).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(cfg.calibrated ? /*LANG*/"CALIBRATED" : /*LANG*/"DEFAULT", cx, y + 2);

        g.setFont("Vector", 14).setColor(g.theme.fg);
        g.drawString("W/J: " + cfg.walkMaxSpm + " spm", cx, y + 22);
        g.drawString("J/R: " + cfg.jogMaxSpm + " spm", cx, y + 40);
        g.setFont("Vector", 12).setColor(g.theme.fg2);
        g.drawString("Vel: " + cfg.walkMaxVel + " / " + cfg.jogMaxVel, cx, y + 58);

        g.setColor(g.theme.bgH).fillRect(x + 18, btnY, x + dw - 18, btnY + 30);
        g.setColor(g.theme.fgH).setFont("Vector", 16).setFontAlign(0, 0);
        g.drawString(/*LANG*/"LEARN", cx, btnY + 15);
      } else {
        // Screen 2: Last Session Splits
        let last = exData.last;
        g.setFont("Vector", 13).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"LAST SESSION", cx, y + 2);

        g.setColor(g.theme.fg);
        if (!last) {
          g.setFont("Vector", 16).setFontAlign(0, 0);
          g.drawString(/*LANG*/"No Data", cx, y + (dh / 2));
        } else {
          g.setFont("Vector", 22);
          g.drawString(fmtMinSec(last.totalSec), cx, y + 20);
          g.setFont("Vector", 13).setColor(g.theme.fg2);
          g.drawString("W:" + fmtMinSec(last.walk) + " J:" + fmtMinSec(last.jog), cx, y + 46);
          g.drawString("R:" + fmtMinSec(last.run) + " " + last.steps + "s", cx, y + 63);
          g.drawString("Max " + last.peakSpm + "spm " + last.peakVel + "v", cx, y + 80);
        }
      }
      g.setColor(g.theme.fg);
    },
    onTap: function(tx, ty) {
      if (ty < h - 46) return;
      if (exSubScreen === 0) {
        startRunExercise();
      } else if (exSubScreen === 1) {
        startLearnExercise();
      }
    },
    show: function() {},
    hide: function() {}
  };

  // 1. Flatten standard clock_info items safely
  let rawClockInfo = [];
  try {
    rawClockInfo = require("clock_info").load();
  } catch (e) {}

  let allItems = [myCustomModule, hydrateModule, exerciseModule];
  rawClockInfo.forEach(category => {
    if (category.items) {
      category.items.forEach(item => {
        if (!item.name) item.name = "Unk";
        allItems.push(item);
      });
    }
  });
  rawClockInfo = null; // Allow temporary outer array to be freed

  // 2. Fetch Installed Apps dynamically (Lazy Loaded - No RAM closures)
  storage.list(/\.info$/).forEach(appFile => {
    let info = storage.readJSON(appFile, 1);
    if (info && info.src && (!info.type || info.type === "app" || info.type === "clock") && info.id !== "dashclock") {
      allItems.push({
        name: info.name || "App",
        isApp: true,
        src: info.src,
        icon: info.icon
      });
    }
  });

  // Settings & View Management
  let hiddenItems = storage.readJSON("dashclock.json", 1) || {};
  let isManageMode = false;
  let items = [];

  allItems.forEach(item => {
    item._id = item.isApp ? item.src : item.name;
  });

  let activeIdx = 0;
  let actualPowerState = {};

  // Timers & Touch State
  let minuteTimeout = null;
  let suspendTimer = null;
  let manageTimer = null;
  let blinkInterval = null;
  let drawTimeout = null;
  let hydrateTimeout = null;
  let hydrateDismissTimeout = null;
  let hydratePromptActive = false;
  let isShowingInternalPrompt = false;

  let dragActive = false;
  let isDrag = false;
  let touchStartX = 0;
  let touchStartY = 0;

  // Drawing State Managers
  let drawQueued = false;
  let topBarDirty = true;
  let lastLockState = null;
  let lastActiveIdx = null;
  let lastDrawnText = null;
  let lastHighlightState = null;
  let highlightState = true;

  requestDraw = function() {
    if (!drawQueued && !hydratePromptActive) {
      drawQueued = true;
      drawTimeout = setTimeout(doDraw, 0);
    }
  };

  let onSensorRedraw = function() {
    centerDirty = true;
    requestDraw();
  };

  let rebuildItems = function() {
    let prevActiveItem = items[activeIdx];
    let currentId = prevActiveItem ? prevActiveItem._id : "Date Time";

    if (isManageMode) {
      items = allItems;
    } else {
      items = allItems.filter(i => !hiddenItems[i._id] || i._id === "Date Time");
    }

    activeIdx = items.findIndex(i => i._id === currentId);

    if (activeIdx === -1) {
      if (prevActiveItem && actualPowerState[prevActiveItem._id]) {
        if (prevActiveItem.blur) prevActiveItem.blur();
        if (prevActiveItem.hide) prevActiveItem.hide();
        if (prevActiveItem.removeListener) prevActiveItem.removeListener("redraw", onSensorRedraw);
        actualPowerState[prevActiveItem._id] = false;
      }
      activeIdx = 0;
    }
  };

  rebuildItems();

  let updatePower = function() {
    if (!items || !items.length) return;
    items.forEach((item, idx) => {
      if (item.isApp) return;
      let shouldBeOn = (idx === activeIdx);
      let id = item._id;

      if (shouldBeOn && !actualPowerState[id]) {
        if (item.show) item.show();
        if (item.focus) item.focus();
        if (item.on) item.on("redraw", onSensorRedraw);
        actualPowerState[id] = true;
      } else if (!shouldBeOn && actualPowerState[id]) {
        if (item.blur) item.blur();
        if (item.hide) item.hide();
        if (item.removeListener) item.removeListener("redraw", onSensorRedraw);
        actualPowerState[id] = false;
      }
    });
  };

  manageBlink = function() {
    if (!Bangle.isLocked() && Bangle.isLCDOn() && !hydratePromptActive && exMode === 0) {
      if (!blinkInterval) {
        highlightState = true;
        blinkInterval = setInterval(() => {
          highlightState = !highlightState;
          requestDraw();
        }, 500);
      }
    } else {
      if (blinkInterval) {
        clearInterval(blinkInterval);
        blinkInterval = null;
      }
      highlightState = true;
    }
  };

  let scheduleNextMinute = function() {
    if (minuteTimeout) clearTimeout(minuteTimeout);
    minuteTimeout = null;
    if (!Bangle.isLCDOn() || hydratePromptActive) return;

    let activeItem = items[activeIdx];
    let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
    let showTopBar = !isClock;

    if (exMode !== 0 || isClock || showTopBar) {
      let msToNextMin = 60000 - (Date.now() % 60000);
      minuteTimeout = setTimeout(() => {
        minuteTimeout = null;
        if (exMode !== 0) {
          fullRedraw = true;
        } else {
          centerDirty = true;
          if (showTopBar) topBarDirty = true;
        }
        requestDraw();
      }, msToNextMin);
    }
  };

  let drawTopBar = function(onlyCenter) {
    let startI = onlyCenter ? 0 : -2;
    let endI = onlyCenter ? 0 : 2;
    let len = items.length;

    for (let i = startI; i <= endI; i++) {
      let idx = (((activeIdx + i) % len) + len) % len;
      let x = (i + 2) * itemW;
      let item = items[idx];

      let isHighlighted = (i === 0) && highlightState;
      g.setColor(isHighlighted ? g.theme.bgH : g.theme.bg2).fillRect(x, 0, x + itemW, listH);

      let fgCol = isHighlighted ? g.theme.fgH : g.theme.fg;
      g.setColor(fgCol);

      if (item.isApp) {
        if (item.icon) {
          let img = storage.read(item.icon);
          if (img) g.drawImage(img, x + (itemW / 2) - 12, (listH / 2) - 12, { scale: 0.5 });
        } else {
          g.setFont("Vector", 11).setFontAlign(0, 0).drawString(item.name.substring(0, 4), x + (itemW / 2), listH / 2);
        }
      } else {
        let info = item.get ? item.get() : null;
        let customColor = item.color || (info && info.color);

        if (customColor) g.setColor(customColor);
        if (info && info.img) {
          g.drawImage(info.img, x + (itemW / 2) - 12, (listH / 2) - 12);
        } else {
          g.setFont("Vector", 11).setFontAlign(0, 0).drawString(item.name.substring(0, 4), x + (itemW / 2), listH / 2);
        }
        if (customColor) g.setColor(fgCol);
      }
    }

    g.setColor(g.theme.fg);
    if (onlyCenter) {
      let cx = 2 * itemW;
      g.drawLine(cx, listH, cx + itemW, listH);
    } else {
      g.drawLine(0, listH, w, listH);
    }
  };

  let drawCenter = function(activeItem, activeInfo, valText, isClock, showTopBar) {
    let topSpace = showTopBar ? 30 : 0;
    let cx = w / 2;

    g.setColor(g.theme.fg);
    if (showTopBar) {
      d.setTime(Date.now());
      g.setFont("Vector", 20).setFontAlign(0, -1);
      let titleStr = isManageMode ? /*LANG*/"MANAGE" : activeItem.name;
      g.drawString(locale.time(d, 1) + "  " + titleStr, cx, listH + 5);
      g.drawLine(5, listH + 30, w - 5, listH + 30);
    }

    if (isClock) {
      d.setTime(Date.now());
      let timeStr = locale.time(d, 1);
      let dateStr = locale.dow(d, 1) + " " + d.getDate() + " " + locale.month(d, 1);

      let alarmStr = /*LANG*/"No Alarm";
      let activeAlarms = [];
      let hasNativeAPI = false;

      try {
        let schedMod = require("sched");
        if (schedMod && schedMod.getActiveAlarms) {
          activeAlarms = schedMod.getActiveAlarms();
          hasNativeAPI = true;
        }
      } catch (e) {}

      if (!hasNativeAPI) {
        let sched = storage.readJSON("sched.json", 1);
        if (sched) {
          let currentMs = (d.getHours() * 3600000) + (d.getMinutes() * 60000) + (d.getSeconds() * 1000);
          let validAlarms = sched.filter(a => a.on && a.last !== d.getDate());
          validAlarms.forEach(a => {
            let timeUntil = a.t - currentMs;
            if (timeUntil < 0) timeUntil += 86400000;
            a.timeUntil = timeUntil;
          });
          validAlarms.sort((a, b) => a.timeUntil - b.timeUntil);
          activeAlarms = validAlarms;
        }
      }

      if (activeAlarms.length > 0) {
        let a = activeAlarms[0];
        let ah = Math.floor(a.t / 3600000).toString().padStart(2, "0");
        let am = Math.floor((a.t % 3600000) / 60000).toString().padStart(2, "0");
        let typeStr = (a.id && a.id.indexOf("timer") !== -1) ? /*LANG*/"Timer: " : /*LANG*/"Alarm: ";
        alarmStr = typeStr + ah + ":" + am;
      }

      let availableH = h - listH;
      let centerY = listH + (availableH / 2);

      g.setFontAlign(0, 0);
      g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 5 : 50);
      g.drawString(timeStr, cx, centerY - 32);

      g.setFont("Vector", 22);
      g.drawString(dateStr, cx, centerY + 16);

      g.setFont("Vector", 16).setColor(g.theme.fg2);
      g.drawString(alarmStr, cx, centerY + 42);
      g.setColor(g.theme.fg);

    } else if (activeItem.isApp) {
      let availableH = h - listH - topSpace - 10;
      let centerY = listH + topSpace + (availableH / 2);

      if (activeItem.icon) {
        let img = storage.read(activeItem.icon);
        if (img) g.drawImage(img, cx - 48, centerY - 48, { scale: 2 });
      } else {
        g.setFont("Vector", 20).setFontAlign(0, 0).drawString(/*LANG*/"No Icon", cx, centerY);
      }

    } else if (typeof activeItem.draw === "function") {
      let drawY = listH + topSpace + 1;
      let drawH = h - drawY;
      g.setColor(g.theme.fg).setBgColor(g.theme.bg);
      activeItem.draw(0, drawY, w, drawH);

    } else {
      let lines = valText.split(" ");
      let maxLen = lines.reduce((max, l) => Math.max(max, l.length), 1);

      let hasProgressBar = (activeItem.hasRange && activeInfo && activeInfo.v !== undefined);
      let bottomMargin = hasProgressBar ? 24 : 10;
      let availableH = h - listH - topSpace - bottomMargin;

      let calcSizeW = Math.floor((w - 8) / (maxLen * 0.6));
      let calcSizeH = Math.floor(availableH / lines.length);

      let maxAllowedFontSize = 80;
      let isAlarmData = (activeItem.name.indexOf("Alarm") !== -1 || activeItem.name.indexOf("Sched") !== -1);
      if (isAlarmData && valText.indexOf(":") !== -1 && valText.length <= 5) {
        maxAllowedFontSize = 45;
      }

      let fontSize = Math.max(16, Math.min(calcSizeW, calcSizeH, maxAllowedFontSize));
      g.setFont("Vector", fontSize).setFontAlign(0, 0);
      let centerY = listH + topSpace + (availableH / 2);

      lines.forEach((line, i) => {
        let yOffset = (i - (lines.length - 1) / 2) * (fontSize * 0.95);
        g.drawString(line, cx, centerY + yOffset);
      });

      if (hasProgressBar) {
        let min = activeInfo.min !== undefined ? activeInfo.min : 0;
        let max = activeInfo.max !== undefined ? activeInfo.max : 100;
        let range = max - min;
        if (range > 0) {
          let pct = Math.max(0, Math.min(1, (activeInfo.v - min) / range));
          let barW = w - 40;
          let barY = h - 12;
          let customColor = activeItem.color || (activeInfo && activeInfo.color) || g.theme.fgH;
          g.setColor(g.theme.fg2).drawRect(20, barY, 20 + barW, barY + 6);
          g.setColor(customColor).fillRect(20, barY, 20 + (barW * pct), barY + 6);
        }
      }
    }

    if (isManageMode && hiddenItems[activeItem._id]) {
      g.setColor("#f00");
      let availableH = h - listH - topSpace;
      let cy = listH + topSpace + (availableH / 2);
      let sz = 40;
      for (let o = -2; o <= 2; o++) {
        g.drawLine(cx - sz + o, cy - sz, cx + sz + o, cy + sz);
        g.drawLine(cx - sz + o, cy + sz, cx + sz + o, cy - sz);
      }
      g.setColor(g.theme.fg);
    }
  };

  let doDraw = function() {
    drawQueued = false;
    drawTimeout = null;
    if (!items.length || hydratePromptActive) return;

    let isLocked = Bangle.isLocked();

    // Full-Screen Colour-Coded Workout / Learn Mode
    if (exMode !== 0) {
      drawExerciseFullScreen(isLocked, fullRedraw);
      lastLockState = isLocked;
      fullRedraw = false;
      topBarDirty = false;
      centerDirty = false;
      scheduleNextMinute();
      return;
    }

    let activeItem = items[activeIdx];
    let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
    let showTopBar = !isClock;

    let valText = "";
    let activeInfo = null;
    if (!activeItem.isApp && activeItem.get) {
      activeInfo = activeItem.get();
      valText = (activeInfo.text || "").toString();
    }

    let highlightChanged = (highlightState !== lastHighlightState);
    let stateChanged = (valText !== lastDrawnText) || (activeIdx !== lastActiveIdx) || (isLocked !== lastLockState) || highlightChanged;

    if (!stateChanged && !fullRedraw && !topBarDirty && !centerDirty) {
      scheduleNextMinute();
      return;
    }

    let forceFull = fullRedraw || (activeIdx !== lastActiveIdx);
    g.reset();

    if (forceFull) {
      g.clearRect(0, 0, w, h);
      drawTopBar(false);
      drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
    } else {
      if (topBarDirty || highlightChanged || (isLocked !== lastLockState)) {
        let onlyCenter = !topBarDirty;
        if (onlyCenter) {
          let cx = 2 * itemW;
          g.setClipRect(cx, 0, cx + itemW, listH);
        } else {
          g.setClipRect(0, 0, w, listH);
        }
        drawTopBar(onlyCenter);
      }

      if (centerDirty || valText !== lastDrawnText) {
        g.setClipRect(0, listH + 1, w, h);
        g.clearRect(0, listH + 1, w, h);
        drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
      }
    }

    g.setClipRect(0, 0, w, h);

    lastLockState = isLocked;
    lastActiveIdx = activeIdx;
    lastDrawnText = valText;
    lastHighlightState = highlightState;

    fullRedraw = false;
    topBarDirty = false;
    centerDirty = false;

    scheduleNextMinute();
  };

  let resetToTop = function() {
    if (!items.length) return;
    activeIdx = 0;
    updatePower();
    fullRedraw = true;
    requestDraw();
  };

  let handleTap = function(x, y) {
    if (!items.length || Bangle.isLocked() || hydratePromptActive) return;

    if (exMode !== 0) {
      if (y >= 136) stopExercise();
      return;
    }

    if (y <= listH) {
      let slot = Math.floor(x / itemW);
      let offset = slot - 2;
      if (offset !== 0) {
        activeIdx = (((activeIdx + offset) % items.length) + items.length) % items.length;
        Bangle.buzz(20);
        updatePower();
        highlightState = true;
        fullRedraw = true;
        requestDraw();
      }
    } else {
      let activeItem = items[activeIdx];
      if (activeItem.isApp && activeItem.src) {
        Bangle.load(activeItem.src);
      } else if (typeof activeItem.onTap === "function") {
        activeItem.onTap(x, y);
      } else if (typeof activeItem.run === "function") {
        activeItem.run();
        Bangle.buzz(20);
        centerDirty = true;
        requestDraw();
      } else if (activeItem.name.toLowerCase().indexOf("alarm") !== -1 || activeItem.name.toLowerCase().indexOf("sched") !== -1) {
        if (storage.read("sched.app.js")) Bangle.load("sched.app.js");
      }
    }
  };

  let onSwipe = function(dirX, dirY) {
    if (!items.length || Bangle.isLocked() || hydratePromptActive || exMode !== 0) return;

    if (dirX === 1 || dirX === -1) {
      activeIdx = (dirX === -1)
        ? (activeIdx + 1) % items.length
        : (((activeIdx - 1) % items.length) + items.length) % items.length;
      Bangle.buzz(20);
      updatePower();
      highlightState = true;
      fullRedraw = true;
      requestDraw();
    } else if (dirY === 1 || dirY === -1) {
      let activeItem = items[activeIdx];
      if (isManageMode && activeItem._id !== "Date Time") {
        if (hiddenItems[activeItem._id]) {
          delete hiddenItems[activeItem._id];
        } else {
          hiddenItems[activeItem._id] = true;
        }
        storage.writeJSON("dashclock.json", hiddenItems);
        Bangle.buzz(40);
        fullRedraw = true;
        requestDraw();
      } else if (!isManageMode && activeItem._id === "Exercise") {
        exSubScreen = (exSubScreen + (dirY === -1 ? 1 : 2)) % 3;
        Bangle.buzz(20);
        centerDirty = true;
        requestDraw();
      }
    }
  };

  let onDrag = function(e) {
    if (hydratePromptActive) return;
    if (e.b === 1) {
      if (!dragActive) {
        dragActive = true;
        isDrag = false;
        touchStartX = e.x;
        touchStartY = e.y;

        if (exMode === 0) {
          let activeItem = items[activeIdx];
          if (activeItem._id === "Date Time" || isManageMode) {
            manageTimer = setTimeout(() => {
              manageTimer = null;
              if (dragActive && !isDrag) {
                Bangle.buzz(150);
                isManageMode = !isManageMode;
                rebuildItems();
                updatePower();
                fullRedraw = true;
                requestDraw();
              }
            }, 6000);
          }
        }
      }

      if (Math.abs(e.x - touchStartX) > 10 || Math.abs(e.y - touchStartY) > 10) {
        isDrag = true;
        if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
      }
    } else if (e.b === 0) {
      dragActive = false;
      if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
      if (Math.abs(e.x - touchStartX) > 10 || Math.abs(e.y - touchStartY) > 10) isDrag = true;
      if (!isDrag) handleTap(e.x, e.y);
    }
  };

  let onLock = function(isLocked) {
    if (isLocked) {
      if (isManageMode) {
        isManageMode = false;
        rebuildItems();
      }
      if (suspendTimer) clearTimeout(suspendTimer);
      suspendTimer = setTimeout(() => {
        suspendTimer = null;
        if (activeIdx !== 0 && exMode === 0) resetToTop();
      }, 5 * 60 * 1000);
    } else {
      if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = null; }
    }
    manageBlink();
    requestDraw();
  };

  let onLcdPower = function(on) {
    if (on) {
      if (hydratePromptActive) return;
      if (exMode !== 0) fullRedraw = true;
      centerDirty = true;
      topBarDirty = true;
      manageBlink();
      requestDraw();
    } else {
      if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }
      if (blinkInterval) { clearInterval(blinkInterval); blinkInterval = null; }
    }
  };

  let uiConfig;

  let finishHydratePrompt = function(outcome) {
    if (!hydratePromptActive) return;
    hydratePromptActive = false;
    if (hydrateDismissTimeout) { clearTimeout(hydrateDismissTimeout); hydrateDismissTimeout = null; }

    ensureHydrateToday();
    if (outcome === true) hydrateData.yes++;
    else if (outcome === false) hydrateData.no++;
    else hydrateData.missed++;
    storage.writeJSON("dashclock.hydrate.json", hydrateData);

    isShowingInternalPrompt = true;
    Bangle.setUI(uiConfig);
    isShowingInternalPrompt = false;

    fullRedraw = true;
    manageBlink();
    requestDraw();
    scheduleNextHydrate();
  };

  let showHydratePrompt = function() {
    hydrateTimeout = null;
    if (hydratePromptActive) return;
    hydratePromptActive = true;

    if (drawTimeout) { clearTimeout(drawTimeout); drawTimeout = null; drawQueued = false; }
    if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }
    if (blinkInterval) { clearInterval(blinkInterval); blinkInterval = null; }

    Bangle.setLCDPower(1);
    Bangle.buzz(200);

    hydrateDismissTimeout = setTimeout(() => {
      hydrateDismissTimeout = null;
      E.showPrompt();
      finishHydratePrompt(null);
    }, 5 * 60 * 1000);

    isShowingInternalPrompt = true;
    E.showPrompt(/*LANG*/"Have you drunk?", {
      title: /*LANG*/"Hydrate",
      buttons: { /*LANG*/"YES": true, /*LANG*/"NO": false }
    }).then(res => {
      finishHydratePrompt(res);
    });
    isShowingInternalPrompt = false;
  };

  let scheduleNextHydrate = function() {
    if (hydrateTimeout) { clearTimeout(hydrateTimeout); hydrateTimeout = null; }
    d.setTime(Date.now());
    let nowMs = d.getTime();
    let hours = [9, 12, 15, 18, 21];
    let nextMs = null;

    for (let i = 0; i < hours.length; i++) {
      let target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hours[i], 0, 0, 0).getTime();
      if (target > nowMs + 1000) {
        nextMs = target;
        break;
      }
    }
    if (nextMs === null) {
      nextMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0, 0, 0).getTime();
    }
    hydrateTimeout = setTimeout(showHydratePrompt, nextMs - nowMs);
  };

  uiConfig = {
    mode: "clock",
    remove: function() {
      if (isShowingInternalPrompt) return;

      if (drawTimeout) clearTimeout(drawTimeout);
      if (minuteTimeout) clearTimeout(minuteTimeout);
      if (suspendTimer) clearTimeout(suspendTimer);
      if (manageTimer) clearTimeout(manageTimer);
      if (blinkInterval) clearInterval(blinkInterval);
      if (hydrateTimeout) clearTimeout(hydrateTimeout);
      if (hydrateDismissTimeout) clearTimeout(hydrateDismissTimeout);

      detachExerciseSensors();

      Bangle.removeListener("swipe", onSwipe);
      Bangle.removeListener("drag", onDrag);
      Bangle.removeListener("lock", onLock);
      Bangle.removeListener("lcdPower", onLcdPower);

      items.forEach(i => {
        if (i.hide && actualPowerState[i._id]) {
          if (i.blur) i.blur();
          i.hide();
          if (i.removeListener) i.removeListener("redraw", onSensorRedraw);
          actualPowerState[i._id] = false;
        }
      });

      require("widget_utils").show();
    }
  };

  Bangle.on("swipe", onSwipe);
  Bangle.on("drag", onDrag);
  Bangle.on("lock", onLock);
  Bangle.on("lcdPower", onLcdPower);

  g.clear();
  Bangle.loadWidgets();
  require("widget_utils").swipeOn();
  Bangle.setUI(uiConfig);

  updatePower();
  manageBlink();
  scheduleNextHydrate();
  requestDraw();
}
