{
  // DashClock for Bangle.js 2 (v14 - Fixed Sleep Thresholds + Progressive Onset 3->2->1->0)
  const storage = require("Storage");
  const locale = require("locale");
  const w = g.getWidth();
  const h = g.getHeight();
  const listH = 36;
  const itemW = w / 5;

  let safeNum = function(v, def) {
    return (typeof v === "number" && isFinite(v)) ? v : (def || 0);
  };

  // Load the native LCD Font safely
  let hasLCDFont = false;
  try {
    require("Font7x11Numeric7Seg").add(Graphics);
    hasLCDFont = true;
  } catch (e) {}

  // Generate bold clock icon (24x24 1bpp)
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

  // Generate runner icon for Exercise Tracker (idle 1bpp + active red/green 2bpp)
  let exerciseIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.fillCircle(15, 5, 2);
    iconG.drawLine(14, 7, 11, 13);
    iconG.drawLine(15, 7, 12, 13);
    iconG.drawLine(13, 9, 18, 10);
    iconG.drawLine(13, 9, 8, 11);
    iconG.drawLine(11, 13, 16, 17);
    iconG.drawLine(16, 17, 15, 21);
    iconG.drawLine(11, 13, 7, 18);
    iconG.drawLine(7, 18, 4, 18);
    exerciseIcon = iconG.asImage();
    exerciseIcon.transparent = 0;
  }

  let exerciseActiveIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 2, { msb: true });
    // Color 1 = Green (#0f0), Color 2 = Red (#f00)
    iconG.setColor(1);
    iconG.fillCircle(15, 5, 2);
    iconG.drawLine(14, 7, 11, 13);
    iconG.drawLine(15, 7, 12, 13);
    iconG.drawLine(13, 9, 18, 10);
    iconG.drawLine(13, 9, 8, 11);
    iconG.setColor(2);
    iconG.drawLine(11, 13, 16, 17);
    iconG.drawLine(16, 17, 15, 21);
    iconG.drawLine(11, 13, 7, 18);
    iconG.drawLine(7, 18, 4, 18);
    exerciseActiveIcon = {
      width: 24,
      height: 24,
      bpp: 2,
      transparent: 0,
      palette: new Uint16Array([0x0000, 0x07E0, 0xF800, 0xFFFF]),
      buffer: iconG.buffer
    };
  }

  // Generate crescent moon + star icon for Sleep Tracker (24x24 1bpp)
  let sleepIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.fillCircle(12, 12, 8);
    iconG.setColor(0);
    iconG.fillCircle(16, 10, 7);
    iconG.setColor(1);
    iconG.fillRect(17, 6, 19, 6);
    iconG.fillRect(18, 5, 18, 7);
    sleepIcon = iconG.asImage();
    sleepIcon.transparent = 0;
  }

  // Reusable Date instance to avoid per-frame allocations
  const d = new Date();

  let getTodayStr = function() {
    d.setTime(Date.now());
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  };

  let fmtMinSec = function(sec) {
    sec = Math.max(0, Math.round(safeNum(sec, 0)));
    let m = Math.floor(sec / 60);
    let s = sec % 60;
    return m + ":" + (s < 10 ? "0" + s : s);
  };

  let fmtWhen = function(ts) {
    if (!ts) return "";
    d.setTime(ts);
    let nowStr = getTodayStr();
    let tsStr = d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
    if (tsStr === nowStr) return /*LANG*/"Today " + locale.time(d, 1);
    return locale.date(d, 1) + " " + locale.time(d, 1);
  };

  // Persistent Keep Hydrated state
  let hydrateData = storage.readJSON("dashclock.hydrate.json", 1) || {};
  hydrateData.yes = safeNum(hydrateData.yes, 0);
  hydrateData.no = safeNum(hydrateData.no, 0);
  hydrateData.missed = safeNum(hydrateData.missed, 0);
  if (!hydrateData.date) hydrateData.date = "";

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

  // Persistent Automatic Sleep Tracker state (10-min health blocks, max 18h = 108 blocks)
  const SLEEP_MAX_BLOCKS = 108;
  const SLEEP_MOV_THRESH = 400;
  let sleepSubScreen = 0; // 0 = summary, 1 = movement bar chart
  let sleepData = storage.readJSON("dashclock.sleep.json", 1) || {};
  if (!Array.isArray(sleepData.blocks)) sleepData.blocks = [];
  let cachedSleepSummary = null;
  let sleepPending = [];
  let sleepConfirmed = false;
  let sleepActiveStreak = 0;
  let sleepReqBlocks = 3; // Progressive onset: 3 -> 2 -> 1 -> 0

  let fmtHoursMin = function(totalMin) {
    totalMin = Math.max(0, Math.round(safeNum(totalMin, 0)));
    let hrs = Math.floor(totalMin / 60);
    let mins = totalMin % 60;
    return hrs + "h " + (mins < 10 ? "0" : "") + mins + "m";
  };

  let calcSleepSummary = function() {
    let blks = sleepData.blocks;
    let n = blks.length;
    if (n < 3) return null;

    let isAsleep = function(b) {
      d.setTime(safeNum(b.t, 0));
      let hr = d.getHours();
      if (hr >= 8 && hr < 22) return false;
      let s = safeNum(b.s, 0);
      let m = safeNum(b.m, 0);
      return (s === 0 && m < SLEEP_MOV_THRESH) || (s <= 15 && m < 250);
    };

    let bestStart = -1, bestEnd = -1, bestLen = 0;
    let curStart = -1, curGap = 0, curSleepCount = 0;

    for (let i = 0; i < n; i++) {
      if (isAsleep(blks[i])) {
        if (curStart === -1) {
          curStart = i;
          curGap = 0;
          curSleepCount = 1;
        } else {
          curSleepCount++;
          curGap = 0;
        }
        if (curSleepCount > bestLen) {
          bestLen = curSleepCount;
          bestStart = curStart;
          bestEnd = i;
        }
      } else if (curStart !== -1) {
        curGap++;
        if (curGap > 1) {
          curStart = -1;
          curGap = 0;
          curSleepCount = 0;
        }
      }
    }

    if (bestLen < 3) return null;
    let still = 0, restless = 0, gaps = 0;
    for (let i = bestStart; i <= bestEnd; i++) {
      if (isAsleep(blks[i])) {
        if (safeNum(blks[i].s, 0) === 0 && safeNum(blks[i].m, 0) < 100) still++;
        else restless++;
      } else {
        gaps++;
      }
    }
    return {
      totalMin: bestLen * 10,
      bedTs: safeNum(blks[bestStart].t, Date.now()) - 600000,
      wakeTs: safeNum(blks[bestEnd].t, Date.now()),
      stillMin: still * 10,
      restlessMin: restless * 10,
      gaps: gaps
    };
  };

  cachedSleepSummary = calcSleepSummary();

  let onHealth = function(info) {
    if (!info) return;
    let now = Date.now();
    d.setTime(now);
    let hr = d.getHours();
    if (hr >= 8 && hr < 22) {
      // Off during daytime (8am - 10pm); reset night state for next evening
      sleepPending = [];
      sleepConfirmed = false;
      sleepActiveStreak = 0;
      sleepReqBlocks = 3;
      return;
    }

    let blk = {
      t: now,
      m: Math.round(safeNum(info.movement, 0)),
      s: safeNum(info.steps, 0),
      a: info.activity || ""
    };
    let isQuiet = (blk.s === 0 && blk.m < SLEEP_MOV_THRESH) || (blk.s <= 15 && blk.m < 250);

    if (!sleepConfirmed) {
      if (sleepReqBlocks <= 0) {
        // Trigger reduced to 0 -> always enter sleep mode
        sleepData.blocks = [blk];
        sleepPending = [];
        sleepConfirmed = true;
        sleepActiveStreak = 0;
      } else if (isQuiet) {
        sleepPending.push(blk);
        if (sleepPending.length >= sleepReqBlocks) {
          sleepData.blocks = sleepPending;
          sleepPending = [];
          sleepConfirmed = true;
          sleepActiveStreak = 0;
        } else {
          return; // Still in pending onset window; no flash write yet
        }
      } else {
        // Steps or movement detected -> reset onset and lower trigger (3 -> 2 -> 1 -> 0)
        sleepPending = [];
        if (sleepReqBlocks > 0) sleepReqBlocks--;
        if (sleepReqBlocks <= 0) {
          sleepData.blocks = [blk];
          sleepConfirmed = true;
          sleepActiveStreak = 0;
        } else {
          return;
        }
      }
    } else {
      if (!isQuiet) {
        sleepActiveStreak++;
        if (sleepActiveStreak >= 3) {
          // 30 mins of sustained activity -> end current sleep session
          sleepConfirmed = false;
          sleepPending = [];
          sleepActiveStreak = 0;
          return;
        }
      } else {
        sleepActiveStreak = 0;
      }
      sleepData.blocks.push(blk);
      if (sleepData.blocks.length > SLEEP_MAX_BLOCKS) {
        sleepData.blocks = sleepData.blocks.slice(sleepData.blocks.length - SLEEP_MAX_BLOCKS);
      }
    }

    cachedSleepSummary = calcSleepSummary();
    storage.writeJSON("dashclock.sleep.json", sleepData);
    if (items && items[activeIdx] && items[activeIdx]._id === "Sleep" && Bangle.isLCDOn()) {
      centerDirty = true;
      if (requestDraw) requestDraw();
    }
  };

  // Persistent Exercise Tracker state & 5'8" (173cm) defaults (Walk / Run)
  let defaultExCfg = {
    walkMaxSpm: 130,
    walkMaxVel: 0.48,
    walkStride: 0.72,
    runStride: 1.20,
    calibrated: false,
    learnt: null
  };
  let exData = storage.readJSON("dashclock.exercise.json", 1) || {};
  if (!exData.daily) exData.daily = {};
  exData.daily.walk = safeNum(exData.daily.walk, 0);
  exData.daily.run = safeNum(exData.daily.run, 0);
  exData.daily.steps = safeNum(exData.daily.steps, 0);
  exData.daily.dist = safeNum(exData.daily.dist, 0);
  if (!Array.isArray(exData.history)) exData.history = [];
  if (!exData.cfg) exData.cfg = defaultExCfg;
  exData.cfg.walkMaxSpm = safeNum(exData.cfg.walkMaxSpm, defaultExCfg.walkMaxSpm);
  exData.cfg.walkMaxVel = safeNum(exData.cfg.walkMaxVel, defaultExCfg.walkMaxVel);
  exData.cfg.walkStride = safeNum(exData.cfg.walkStride, defaultExCfg.walkStride);
  exData.cfg.runStride = safeNum(exData.cfg.runStride, defaultExCfg.runStride);
  if (!exData.date) exData.date = "";
  if (exData.last) {
    exData.last.totalSec = safeNum(exData.last.totalSec, 0);
    exData.last.walk = safeNum(exData.last.walk, 0);
    exData.last.run = safeNum(exData.last.run, 0);
    exData.last.walkSteps = safeNum(exData.last.walkSteps, 0);
    exData.last.runSteps = safeNum(exData.last.runSteps, 0);
    exData.last.walkDist = safeNum(exData.last.walkDist, 0);
    exData.last.runDist = safeNum(exData.last.runDist, 0);
    exData.last.steps = safeNum(exData.last.steps, 0);
    exData.last.dist = safeNum(exData.last.dist, 0);
  }

  let ensureExerciseToday = function() {
    let today = getTodayStr();
    if (exData.date !== today) {
      if (exData.date) {
        exData.history.push({
          d: exData.date,
          walk: safeNum(exData.daily.walk, 0),
          run: safeNum(exData.daily.run, 0),
          dist: Math.round(safeNum(exData.daily.dist, 0))
        });
        if (exData.history.length > 14) {
          exData.history = exData.history.slice(exData.history.length - 14);
        }
      }
      exData.date = today;
      exData.daily = { walk: 0, run: 0, steps: 0, dist: 0 };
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
  let exZone = "IDLE"; // IDLE, PAUSED, WALK, RUN
  let exMode = 0;      // 0 = idle, 1 = running workout, 2 = learning
  let exSubScreen = 0; // 0 = Start/Live, 1 = Details, 2 = Walk, 3 = Run, 4 = 2-Wk Chart, 5 = Learn/Cfg
  const EX_NUM_SCREENS = 6;
  let exListenersAttached = false;
  let exTickInterval = null;
  let exStageTimeout = null;
  let exBuzzTimeout = null;
  let lastExFullKey = null;

  let exSession = {
    startTime: 0,
    walk: 0, run: 0,
    walkSteps: 0, runSteps: 0,
    walkDist: 0, runDist: 0,
    steps: 0, dist: 0
  };

  const LEARN_STAGE_MS = 45000; // 45s per stage (~2m15s total)
  const LEARN_STAGES = [
    { label: "WALK", key: "walk", buzz: 1 },
    { label: "RUN",  key: "run",  buzz: 2 },
    { label: "WALK", key: "walk", buzz: 1 }
  ];
  let exLearnIdx = 0;
  let exLearnStageStart = 0;
  let exLearnStats = null;

  // Solid 3-bit colours for crisp daylight legibility
  let getZoneColors = function(zone) {
    if (zone === "WALK") return { bg: "#0f0", fg: "#000", btnBg: "#000", btnFg: "#0f0" };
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
  let fullRedraw = true;
  let centerDirty = true;
  let topBarDirty = true;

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
      let cfg = exData.cfg;
      let isRun = (exZone === "RUN");
      let stride = isRun ? cfg.runStride : cfg.walkStride;

      exSession.steps++;
      exSession.dist += stride;
      exData.daily.steps++;
      exData.daily.dist += stride;

      if (isRun) {
        exSession.runSteps++;
        exSession.runDist += stride;
      } else {
        exSession.walkSteps++;
        exSession.walkDist += stride;
      }
    } else if (exMode === 2 && exLearnStats) {
      if (now - exLearnStageStart > 5000 && exCurrentSpm > 30) {
        let s = exLearnStats[LEARN_STAGES[exLearnIdx].key];
        s.spmSum += exCurrentSpm;
        s.spmCnt++;
        s.velSum += exCurrentVel;
        s.velCnt++;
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
    if (spm > cfg.walkMaxSpm || (spm > cfg.walkMaxSpm - 8 && vel > cfg.walkMaxVel)) return "RUN";
    return "WALK";
  };

  let stopExercise = function() {
    let prevMode = exMode;
    if (exMode === 1) {
      let totalSec = exSession.walk + exSession.run;
      if (totalSec > 0 || exSession.steps > 0) {
        exData.last = {
          when: exSession.startTime,
          totalSec: totalSec,
          walk: exSession.walk,
          run: exSession.run,
          walkSteps: exSession.walkSteps,
          runSteps: exSession.runSteps,
          walkDist: Math.round(exSession.walkDist),
          runDist: Math.round(exSession.runDist),
          steps: exSession.steps,
          dist: Math.round(exSession.dist)
        };
      }
      storage.writeJSON("dashclock.exercise.json", exData);
      exSubScreen = 0;
    } else if (exMode === 2) {
      exSubScreen = 5;
    }
    exMode = 0;
    exZone = "IDLE";
    lastExFullKey = null;
    detachExerciseSensors();
    Bangle.buzz(150);
    fullRedraw = true;
    topBarDirty = true;
    centerDirty = true;
    if (requestDraw) requestDraw();
    return prevMode;
  };

  let finishLearn = function() {
    let wS = exLearnStats.walk;
    let rS = exLearnStats.run;

    let wSpm = wS.spmCnt ? (wS.spmSum / wS.spmCnt) : 110;
    let rSpm = rS.spmCnt ? (rS.spmSum / rS.spmCnt) : 155;

    let wVel = wS.velCnt ? (wS.velSum / wS.velCnt) : 0.30;
    let rVel = rS.velCnt ? (rS.velSum / rS.velCnt) : 0.70;

    exData.cfg = {
      walkMaxSpm: Math.round((wSpm + rSpm) / 2),
      walkMaxVel: Math.round(((wVel + rVel) / 2) * 100) / 100,
      walkStride: exData.cfg.walkStride || defaultExCfg.walkStride,
      runStride: exData.cfg.runStride || defaultExCfg.runStride,
      calibrated: true,
      learnt: {
        walk: { spm: Math.round(wSpm), vel: Math.round(wVel * 100) / 100 },
        run:  { spm: Math.round(rSpm), vel: Math.round(rVel * 100) / 100 }
      }
    };
    storage.writeJSON("dashclock.exercise.json", exData);

    exMode = 0;
    exZone = "IDLE";
    exSubScreen = 5;
    lastExFullKey = null;
    exLearnStats = null;
    detachExerciseSensors();
    Bangle.buzz(300);
    fullRedraw = true;
    topBarDirty = true;
    centerDirty = true;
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
    if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Exercise") {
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
    exSession.startTime = Date.now();
    exSession.walk = 0;
    exSession.run = 0;
    exSession.walkSteps = 0;
    exSession.runSteps = 0;
    exSession.walkDist = 0;
    exSession.runDist = 0;
    exSession.steps = 0;
    exSession.dist = 0;
    attachExerciseSensors();
    Bangle.buzz(100);
    exTickInterval = setInterval(() => {
      ensureExerciseToday();
      let newZone = classifyExercise();
      if (newZone !== exZone && exZone !== "IDLE") {
        Bangle.buzz(35);
      }
      exZone = newZone;
      if (exZone === "WALK") { exSession.walk++; exData.daily.walk++; }
      else if (exZone === "RUN") { exSession.run++; exData.daily.run++; }
      if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Exercise") {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }, 1000);
    fullRedraw = true;
    topBarDirty = true;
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
      walk: { spmSum: 0, spmCnt: 0, velSum: 0, velCnt: 0 },
      run:  { spmSum: 0, spmCnt: 0, velSum: 0, velCnt: 0 }
    };
    attachExerciseSensors();
    buzzCount(LEARN_STAGES[0].buzz);
    exStageTimeout = setTimeout(advanceLearnStage, LEARN_STAGE_MS);
    exTickInterval = setInterval(() => {
      if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Exercise") {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }, 1000);
    fullRedraw = true;
    topBarDirty = true;
    centerDirty = true;
    if (requestDraw) requestDraw();
  };

  // Full-Screen Colour-Coded Active Exercise & Learn Renderer (no spm/steps clutter on Live Run)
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
        ? (/*LANG*/"LEARN " + (exLearnIdx + 1) + "/3")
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
      g.setClipRect(0, 56, w, 136);
      g.clearRect(0, 56, w, 136);
    }

    g.setColor(c.fg);
    if (exMode === 1) {
      // Live Run Screen: Only Time + Distance (same large size) + Split Bar
      let totalSec = exSession.walk + exSession.run;
      g.setFontAlign(0, 0);
      g.setFont("Vector", 28);
      g.drawString(fmtMinSec(totalSec), cx, 72);
      g.drawString(locale.distance(Math.round(exSession.dist)), cx, 104);

      // 6px stacked zone bar (Walk=Green, Run=Red)
      let barX = 14;
      let barW = w - 28;
      let barY = 127;
      g.setColor("#000").drawRect(barX - 1, barY - 1, barX + barW, barY + 7);
      if (totalSec > 0) {
        let wW = Math.round((exSession.walk / totalSec) * barW);
        if (wW > 0) g.setColor("#0f0").fillRect(barX, barY, barX + wW, barY + 6);
        if (barW - wW > 0) g.setColor("#f00").fillRect(barX + wW, barY, barX + barW, barY + 6);
      } else {
        g.setColor(c.bg).fillRect(barX, barY, barX + barW, barY + 6);
      }
    } else {
      // Learn Screen: Countdown + live SPM & Velocity
      let remSec = Math.max(0, Math.ceil((LEARN_STAGE_MS - (Date.now() - exLearnStageStart)) / 1000));
      g.setFontAlign(0, 0);
      g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 4 : 34);
      g.drawString(remSec + "s", cx, 76);

      g.setFont("Vector", 14).setFontAlign(0, -1);
      g.drawString(exCurrentSpm + " spm  " + (Math.round(exCurrentVel * 100) / 100) + "v", cx, 104);

      let pct = Math.max(0, Math.min(1, (Date.now() - exLearnStageStart) / LEARN_STAGE_MS));
      let barW = w - 28;
      g.setColor(c.fg).drawRect(14, 126, 14 + barW, 132);
      g.fillRect(14, 126, 14 + Math.round(barW * pct), 132);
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
      return {
        text: safeNum(hydrateData.yes, 0) + "/5",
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
        ? (exSession.walk + exSession.run)
        : (exData.daily.walk + exData.daily.run);
      return {
        text: (exMode === 2 ? "LRN " : "") + fmtMinSec(activeSec),
        img: (exMode === 1) ? exerciseActiveIcon : exerciseIcon
      };
    },
    draw: function(x, y, dw, dh) {
      ensureExerciseToday();
      let cx = x + (dw / 2);
      let btnY = y + dh - 34;
      let last = exData.last;

      // Page indicator dots along right edge
      for (let i = 0; i < EX_NUM_SCREENS; i++) {
        let dy = y + 14 + (i * 10);
        if (i === exSubScreen) g.setColor(g.theme.fg).fillCircle(x + dw - 6, dy, 2.5);
        else g.setColor(g.theme.fg2).drawCircle(x + dw - 6, dy, 2);
      }

      if (exSubScreen === 0) {
        // Screen 0: Daily Total Time & Distance (same large size) + START
        let dailySec = exData.daily.walk + exData.daily.run;
        let dailyDist = exData.daily.dist;

        g.setFontAlign(0, 0).setColor(g.theme.fg);
        g.setFont("Vector", 28);
        g.drawString(fmtMinSec(dailySec), cx, y + 20);
        g.drawString(locale.distance(Math.round(dailyDist)), cx, y + 52);

        g.setColor(g.theme.bgH).fillRect(x + 14, btnY, x + dw - 14, btnY + 30);
        g.setColor(g.theme.fgH).setFont("Vector", 18).setFontAlign(0, 0);
        g.drawString(/*LANG*/"START", cx, btnY + 15);

      } else if (exSubScreen === 1) {
        // Screen 1: Dedicated Details (Live during workout, or Last Session when idle)
        let isLive = (exMode === 1);
        let src = isLive ? exSession : last;
        g.setFont("Vector", 13).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(isLive ? /*LANG*/"LIVE DETAILS" : /*LANG*/"LAST DETAILS", cx, y + 2);

        g.setColor(g.theme.fg);
        if (!src) {
          g.setFont("Vector", 16).setFontAlign(0, 0);
          g.drawString(/*LANG*/"No Data", cx, y + (dh / 2));
        } else {
          let tot = isLive ? (src.walk + src.run) : safeNum(src.totalSec, 0);
          if (isLive) {
            g.setFont("Vector", 14).setColor(g.theme.fgH);
            g.drawString(exZone + "  " + exCurrentSpm + " spm", cx, y + 18);
          } else {
            g.setFont("Vector", 12).setColor(g.theme.fg2);
            g.drawString(fmtWhen(src.when), cx, y + 18);
          }

          g.setFont("Vector", 22).setColor(g.theme.fg);
          g.drawString(fmtMinSec(tot) + "  " + locale.distance(Math.round(safeNum(src.dist, 0))), cx, y + 38);

          g.setFont("Vector", 14).setColor(g.theme.fg2);
          g.drawString(safeNum(src.steps, 0) + /*LANG*/" steps", cx, y + 66);
          g.setFontAlign(1, -1).setColor("#0f0").drawString("W:" + fmtMinSec(src.walk), cx - 6, y + 84);
          g.setFontAlign(-1, -1).setColor("#f00").drawString("R:" + fmtMinSec(src.run), cx + 6, y + 84);
          g.setFontAlign(0, -1);
        }

      } else if (exSubScreen === 2 || exSubScreen === 3) {
        // Screen 2: WALK drill-down (Green), Screen 3: RUN drill-down (Red)
        let isWalk = (exSubScreen === 2);
        let zBg = isWalk ? "#0f0" : "#f00";
        let zFg = isWalk ? "#000" : "#fff";
        g.setColor(zBg).fillRect(x, y, x + dw, y + dh);
        for (let i = 0; i < EX_NUM_SCREENS; i++) {
          let dy = y + 14 + (i * 10);
          g.setColor(zFg);
          if (i === exSubScreen) g.fillCircle(x + dw - 6, dy, 2.5);
          else g.drawCircle(x + dw - 6, dy, 2);
        }
        g.setFont("Vector", 15).setFontAlign(0, -1).setColor(zFg);
        g.drawString(isWalk ? /*LANG*/"WALK" : /*LANG*/"RUN", cx, y + 4);

        let src = (exMode === 1) ? exSession : last;
        if (!src) {
          g.setFont("Vector", 16).setFontAlign(0, 0);
          g.drawString(/*LANG*/"No Data", cx, y + (dh / 2));
        } else {
          let tot = (exMode === 1) ? (src.walk + src.run) : safeNum(src.totalSec, 0);
          let zSec = safeNum(isWalk ? src.walk : src.run, 0);
          let zDist = safeNum(isWalk ? src.walkDist : src.runDist, 0);
          let zSteps = safeNum(isWalk ? src.walkSteps : src.runSteps, 0);
          let pct = tot > 0 ? Math.round((zSec / tot) * 100) : 0;

          g.setFont("Vector", 24);
          g.drawString(fmtMinSec(zSec) + " (" + pct + "%)", cx, y + 24);

          g.setFont("Vector", 20);
          g.drawString(locale.distance(Math.round(zDist)), cx, y + 52);

          g.setFont("Vector", 14);
          g.drawString(zSteps + /*LANG*/" steps", cx, y + 78);
        }

      } else if (exSubScreen === 4) {
        // Screen 4: 2-Week Daily Active Minutes Bar Chart (Green=Walk, Red=Run)
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"LAST 14 DAYS (MIN)", cx, y + 2);

        let chartX = x + 8;
        let chartW = dw - 24;
        let chartBottom = y + dh - 18;
        let chartH = dh - 40;
        let barW = Math.floor(chartW / 14);

        // Build 14-slot view (up to 13 past days + today on far right)
        let hist = exData.history.slice(-13);
        let bars = hist.map(e => ({ w: safeNum(e.walk, 0), r: safeNum(e.run, 0) }));
        bars.push({ w: exData.daily.walk, r: exData.daily.run });

        let maxMin = 30;
        bars.forEach(b => {
          let m = Math.ceil((b.w + b.r) / 60);
          if (m > maxMin) maxMin = m;
        });

        let startSlot = 14 - bars.length;
        for (let i = 0; i < bars.length; i++) {
          let b = bars[i];
          let totSec = b.w + b.r;
          let bx = chartX + ((startSlot + i) * barW);
          let totH = Math.round(((totSec / 60) / maxMin) * chartH);
          if (totSec > 0 && totH < 2) totH = 2;
          if (totH > 0) {
            let wH = Math.round((b.w / totSec) * totH);
            let rH = totH - wH;
            if (wH > 0) g.setColor("#0f0").fillRect(bx, chartBottom - wH, bx + Math.max(2, barW - 2), chartBottom);
            if (rH > 0) g.setColor("#f00").fillRect(bx, chartBottom - totH, bx + Math.max(2, barW - 2), chartBottom - wH);
          } else {
            g.setColor(g.theme.fg2).fillRect(bx, chartBottom - 1, bx + Math.max(2, barW - 2), chartBottom);
          }
        }

        g.setColor(g.theme.fg2).drawLine(chartX, chartBottom, chartX + (14 * barW), chartBottom);
        g.setFont("Vector", 10).setFontAlign(-1, -1).drawString("Max " + maxMin + "m", chartX, chartBottom + 3);
        g.setFontAlign(1, -1).drawString(/*LANG*/"Today", chartX + chartW, chartBottom + 3);

      } else {
        // Screen 5: Learn & Stride Config (SPM & Velocity shown here)
        let cfg = exData.cfg;
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(cfg.calibrated ? /*LANG*/"CALIBRATED" : /*LANG*/"DEFAULT 5'8\"", cx, y + 2);

        g.setFont("Vector", 13).setColor(g.theme.fg);
        g.drawString("Split: " + cfg.walkMaxSpm + "spm / " + cfg.walkMaxVel + "v", cx, y + 20);
        g.setFont("Vector", 12).setColor(g.theme.fg2);
        g.drawString("Stride W:" + cfg.walkStride + "m R:" + cfg.runStride + "m", cx, y + 38);
        if (cfg.learnt) {
          g.drawString("W:" + cfg.learnt.walk.spm + "spm  R:" + cfg.learnt.run.spm + "spm", cx, y + 54);
        }

        g.setColor(g.theme.bgH).fillRect(x + 14, btnY, x + dw - 14, btnY + 30);
        g.setColor(g.theme.fgH).setFont("Vector", 18).setFontAlign(0, 0);
        g.drawString(/*LANG*/"LEARN", cx, btnY + 15);
      }
      g.setColor(g.theme.fg);
    },
    onTap: function(tx, ty) {
      if (ty < h - 44) return;
      if (exSubScreen === 0 && exMode === 0) {
        startRunExercise();
      } else if (exSubScreen === 5 && exMode === 0) {
        startLearnExercise();
      }
    },
    show: function() {},
    hide: function() {}
  };

  // Custom Automatic Sleep Tracker module
  let sleepModule = {
    name: "Sleep",
    get: function() {
      let sum = cachedSleepSummary;
      return {
        text: sum ? fmtHoursMin(sum.totalMin) : /*LANG*/"0h 00m",
        img: sleepIcon
      };
    },
    draw: function(x, y, dw, dh) {
      let cx = x + (dw / 2);

      for (let i = 0; i < 2; i++) {
        let dy = y + 26 + (i * 14);
        if (i === sleepSubScreen) g.setColor(g.theme.fg).fillCircle(x + dw - 6, dy, 2.5);
        else g.setColor(g.theme.fg2).drawCircle(x + dw - 6, dy, 2);
      }

      if (sleepSubScreen === 0) {
        let sum = cachedSleepSummary;
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"LAST SLEEP", cx, y + 4);

        if (!sum) {
          d.setTime(Date.now());
          let hr = d.getHours();
          let isDay = (hr >= 8 && hr < 22);
          g.setFont("Vector", 18).setColor(g.theme.fg).setFontAlign(0, 0);
          g.drawString(isDay ? /*LANG*/"Daytime (Off)" : /*LANG*/"Tracking...", cx, y + (dh / 2) - 8);
          g.setFont("Vector", 11).setColor(g.theme.fg2);
          g.drawString(sleepData.blocks.length + /*LANG*/" x 10m logged", cx, y + (dh / 2) + 14);
        } else {
          g.setFont("Vector", 28).setColor(g.theme.fg);
          g.drawString(fmtHoursMin(sum.totalMin), cx, y + 22);

          d.setTime(sum.bedTs);
          let bedStr = locale.time(d, 1);
          d.setTime(sum.wakeTs);
          let wakeStr = locale.time(d, 1);

          g.setFont("Vector", 15).setColor(g.theme.fgH);
          g.drawString(bedStr + " -> " + wakeStr, cx, y + 54);

          g.setFont("Vector", 12).setColor(g.theme.fg2);
          g.drawString(/*LANG*/"Still " + fmtHoursMin(sum.stillMin), cx, y + 76);
          g.drawString(/*LANG*/"Restless " + fmtHoursMin(sum.restlessMin), cx, y + 92);
        }
      } else {
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"OVERNIGHT MOVE", cx, y + 4);

        let blks = sleepData.blocks;
        let maxBars = Math.min(blks.length, 48);
        if (maxBars === 0) {
          g.setFont("Vector", 16).setColor(g.theme.fg).setFontAlign(0, 0);
          g.drawString(/*LANG*/"No Data", cx, y + (dh / 2));
        } else {
          let startIdx = blks.length - maxBars;
          let chartX = x + 8;
          let chartW = dw - 22;
          let chartBottom = y + dh - 22;
          let chartH = dh - 44;
          let barW = Math.max(2, Math.floor(chartW / maxBars));
          let maxMov = SLEEP_MOV_THRESH * 2;

          for (let i = 0; i < maxBars; i++) {
            let b = blks[startIdx + i];
            let mVal = safeNum(b.m, 0);
            let bh = Math.max(2, Math.min(chartH, Math.round((mVal / maxMov) * chartH)));
            let bx = chartX + (i * barW);
            let sVal = safeNum(b.s, 0);
            if (sVal > 15 || mVal >= SLEEP_MOV_THRESH) g.setColor("#f00");
            else if (sVal > 0 || mVal >= 100) g.setColor("#ff0");
            else g.setColor("#0ff");
            g.fillRect(bx, chartBottom - bh, bx + Math.max(1, barW - 1), chartBottom);
          }

          g.setColor(g.theme.fg2).drawLine(chartX, chartBottom, chartX + (maxBars * barW), chartBottom);
          d.setTime(blks[startIdx].t);
          let tStart = locale.time(d, 1);
          d.setTime(blks[blks.length - 1].t);
          let tEnd = locale.time(d, 1);
          g.setFont("Vector", 11).setFontAlign(-1, -1).drawString(tStart, chartX, chartBottom + 4);
          g.setFontAlign(1, -1).drawString(tEnd, chartX + chartW, chartBottom + 4);
        }
      }
      g.setColor(g.theme.fg);
    },
    show: function() {},
    hide: function() {}
  };

  // 1. Flatten standard clock_info items safely
  let rawClockInfo = [];
  try {
    rawClockInfo = require("clock_info").load();
  } catch (e) {}

  let allItems = [myCustomModule, hydrateModule, exerciseModule, sleepModule];
  rawClockInfo.forEach(category => {
    if (category.items) {
      category.items.forEach(item => {
        if (!item.name) item.name = "Unk";
        allItems.push(item);
      });
    }
  });
  rawClockInfo = null;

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
  let lastLockState = null;
  let lastActiveIdx = null;
  let lastDrawnText = null;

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
        if (exMode !== 0 && activeItem._id === "Exercise") {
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
    let unlocked = !Bangle.isLocked();

    for (let i = startI; i <= endI; i++) {
      let idx = (((activeIdx + i) % len) + len) % len;
      let x = (i + 2) * itemW;
      let item = items[idx];

      let isHighlighted = (i === 0) && unlocked;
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

      ensureExerciseToday();
      let totalRunMins = Math.floor((exData.daily.walk + exData.daily.run) / 60);
      let runStr = (exMode === 1)
        ? (exZone + ": " + Math.floor((exSession.walk + exSession.run) / 60) + "m")
        : (/*LANG*/"Run: " + totalRunMins + "m");

      let availableH = h - listH;
      let centerY = listH + (availableH / 2);

      g.setFontAlign(0, 0);
      g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 5 : 50);
      g.drawString(timeStr, cx, centerY - 32);

      g.setFont("Vector", 22);
      g.drawString(dateStr, cx, centerY + 16);

      g.setFont("Vector", 16).setColor(exMode === 1 ? (exZone === "RUN" ? "#f00" : "#0f0") : g.theme.fg2);
      g.drawString(runStr, cx, centerY + 42);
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
    let activeItem = items[activeIdx];

    // Full-Screen Colour-Coded Workout / Learn Mode (only when on Exercise Page 0)
    if (exMode !== 0 && activeItem._id === "Exercise") {
      drawExerciseFullScreen(isLocked, fullRedraw);
      lastLockState = isLocked;
      lastActiveIdx = activeIdx;
      fullRedraw = false;
      topBarDirty = false;
      centerDirty = false;
      scheduleNextMinute();
      return;
    }

    let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
    let showTopBar = !isClock;

    let valText = "";
    let activeInfo = null;
    if (!activeItem.isApp && activeItem.get) {
      activeInfo = activeItem.get();
      valText = (activeInfo.text || "").toString();
    }

    let lockChanged = (isLocked !== lastLockState);
    let stateChanged = (valText !== lastDrawnText) || (activeIdx !== lastActiveIdx) || lockChanged;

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
      if (topBarDirty || lockChanged) {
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

    let activeItem = items[activeIdx];
    if (exMode !== 0 && activeItem._id === "Exercise") {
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
        fullRedraw = true;
        requestDraw();
      }
    } else {
      if (activeItem.isApp && activeItem.src) {
        load(activeItem.src);
      } else if (typeof activeItem.onTap === "function") {
        activeItem.onTap(x, y);
      } else if (typeof activeItem.run === "function") {
        activeItem.run();
        Bangle.buzz(20);
        centerDirty = true;
        requestDraw();
      } else if (activeItem.name.toLowerCase().indexOf("alarm") !== -1 || activeItem.name.toLowerCase().indexOf("sched") !== -1) {
        if (storage.read("sched.app.js")) load("sched.app.js");
      }
    }
  };

  let onSwipe = function(dirX, dirY) {
    if (!items.length || Bangle.isLocked() || hydratePromptActive) return;

    if (dirX === 1 || dirX === -1) {
      activeIdx = (dirX === -1)
        ? (activeIdx + 1) % items.length
        : (((activeIdx - 1) % items.length) + items.length) % items.length;
      Bangle.buzz(20);
      updatePower();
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
      } else if (!isManageMode && activeItem._id === "Exercise" && exMode === 0) {
        exSubScreen = (exSubScreen + (dirY === -1 ? 1 : EX_NUM_SCREENS - 1)) % EX_NUM_SCREENS;
        Bangle.buzz(20);
        fullRedraw = true;
        centerDirty = true;
        requestDraw();
      } else if (!isManageMode && activeItem._id === "Sleep") {
        sleepSubScreen = 1 - sleepSubScreen;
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
    requestDraw();
  };

  let onLcdPower = function(on) {
    if (on) {
      if (hydratePromptActive) return;
      if (exMode !== 0) fullRedraw = true;
      centerDirty = true;
      topBarDirty = true;
      requestDraw();
    } else {
      if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }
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
    requestDraw();
    scheduleNextHydrate();
  };

  let showHydratePrompt = function() {
    hydrateTimeout = null;
    if (hydratePromptActive) return;
    if (!Bangle.CLOCK) {
      // Alarm or another screen is active -> defer and re-check in 60s
      hydrateTimeout = setTimeout(showHydratePrompt, 60000);
      return;
    }
    hydratePromptActive = true;

    if (drawTimeout) { clearTimeout(drawTimeout); drawTimeout = null; drawQueued = false; }
    if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }

    Bangle.setLCDPower(1);
    Bangle.buzz(200);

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
      if (hydrateTimeout) clearTimeout(hydrateTimeout);
      if (hydrateDismissTimeout) clearTimeout(hydrateDismissTimeout);

      detachExerciseSensors();

      Bangle.removeListener("swipe", onSwipe);
      Bangle.removeListener("drag", onDrag);
      Bangle.removeListener("lock", onLock);
      Bangle.removeListener("lcdPower", onLcdPower);
      Bangle.removeListener("health", onHealth);

      items.forEach(i => {
        if (i.hide && actualPowerState[i._id]) {
          if (i.blur) i.blur();
          i.hide();
          if (i.removeListener) i.removeListener("redraw", onSensorRedraw);
          actualPowerState[i._id] = false;
        }
      });

    }
  };

  Bangle.on("swipe", onSwipe);
  Bangle.on("drag", onDrag);
  Bangle.on("lock", onLock);
  Bangle.on("lcdPower", onLcdPower);
  Bangle.on("health", onHealth);

  g.clear();
  Bangle.setUI(uiConfig);

  updatePower();
  scheduleNextMinute();
  scheduleNextHydrate();
  requestDraw();
}
