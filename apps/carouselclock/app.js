{
  // DashClock for Bangle.js 2 (v21 - Body/HRV Readiness, Night Baseline, Post-Workout Check)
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
  } catch (e) { /* ignore */ }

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

  // Generate heart + pulse icon for Body/HRV Readiness (24x24 1bpp)
  let bodyIcon;
  {
    let iconG = Graphics.createArrayBuffer(24, 24, 1, { msb: true });
    iconG.fillCircle(8, 9, 4);
    iconG.fillCircle(16, 9, 4);
    iconG.fillPoly([4, 10, 20, 10, 12, 20]);
    iconG.setColor(0);
    iconG.drawLine(6, 12, 9, 12);
    iconG.drawLine(9, 12, 11, 8);
    iconG.drawLine(11, 8, 13, 15);
    iconG.drawLine(13, 15, 15, 12);
    iconG.drawLine(15, 12, 18, 12);
    bodyIcon = iconG.asImage();
    bodyIcon.transparent = 0;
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

  let fmtDist = function(m) {
    m = Math.max(0, Math.round(safeNum(m, 0)));
    if (m >= 1000) return (m / 1000).toFixed(2) + "km";
    return m + "m";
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
  if (!sleepData.night) sleepData.night = "";

  let getNightKey = function(ts) {
    d.setTime(ts);
    let hr = d.getHours();
    if (hr < 12) d.setTime(ts - 86400000);
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  };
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

  let reconcileHealthExercise;

  let onHealth = function(info) {
    if (!info) return;
    let now = Date.now();
    d.setTime(now);
    let hr = d.getHours();
    reconcileHealthExercise(info);
    saveExerciseIfDirty();
    if (hr >= 8 && hr < 22) {
      // Off during daytime (8am - 10pm); reset night state for next evening
      sleepPending = [];
      sleepConfirmed = false;
      sleepActiveStreak = 0;
      sleepReqBlocks = 3;
      // Morning fallback HRV prompt (8-11am) if overnight still-sleep baseline was missed
      if (hr >= 8 && hr < 11 && safeNum(info.steps, 0) > 20) {
        let todayStr = getTodayStr();
        let lastNightKey = getNightKey(now);
        if (hrvData.nightKey !== lastNightKey && hrvData.morningDoneDate !== todayStr && !hrvMeasuring) {
          hrvData.morningDoneDate = todayStr;
          storage.writeJSON("dashclock.hrv.json", hrvData);
          scheduleHrvPrompt("morning");
        }
      }
      return;
    }

    let nightKey = getNightKey(now);
    if (sleepData.night !== nightKey) {
      sleepData.night = nightKey;
      sleepData.blocks = [];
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
        // Trigger reduced to 0 -> always enter sleep mode without wiping earlier night blocks
        sleepData.blocks.push(blk);
        sleepPending = [];
        sleepConfirmed = true;
        sleepActiveStreak = 0;
      } else if (isQuiet) {
        sleepPending.push(blk);
        if (sleepPending.length >= sleepReqBlocks) {
          for (let i = 0; i < sleepPending.length; i++) sleepData.blocks.push(sleepPending[i]);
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
          sleepData.blocks.push(blk);
          sleepConfirmed = true;
          sleepActiveStreak = 0;
        } else {
          return;
        }
      }
      if (sleepData.blocks.length > SLEEP_MAX_BLOCKS) {
        sleepData.blocks = sleepData.blocks.slice(sleepData.blocks.length - SLEEP_MAX_BLOCKS);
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
    // Once-per-night silent HRV baseline during still sleep (00:00 - 06:59)
    if (sleepConfirmed && blk.s === 0 && blk.m < 100 && hr >= 0 && hr < 7) {
      if (hrvData.nightKey !== nightKey && !hrvMeasuring) {
        startHrvMeasure("night", nightKey);
      }
    }
  };

  // Persistent Always-On Exercise Tracker state & 5'8" (173cm) defaults (Walk / Run)
  const WALK_MAX_SPM = 125;
  const WALK_STRIDE = 0.72;
  const RUN_STRIDE = 1.20;
  let exDirty = false;
  let exData = storage.readJSON("dashclock.exercise.json", 1) || {};
  if (!exData.daily) exData.daily = {};
  exData.daily.walk = safeNum(exData.daily.walk, 0);
  exData.daily.run = safeNum(exData.daily.run, 0);
  exData.daily.walkDist = safeNum(exData.daily.walkDist, 0);
  exData.daily.runDist = safeNum(exData.daily.runDist, 0);
  exData.daily.steps = safeNum(exData.daily.steps, 0);
  let exStepsAtLastHealth = exData.daily.steps;
  if (!Array.isArray(exData.history)) exData.history = [];
  if (!exData.date) exData.date = "";

  let saveExerciseIfDirty = function() {
    if (exDirty) {
      exDirty = false;
      storage.writeJSON("dashclock.exercise.json", exData);
    }
  };

  let ensureExerciseToday = function() {
    let today = getTodayStr();
    if (exData.date !== today) {
      if (exData.date) {
        exData.history.push({
          d: exData.date,
          walk: Math.round(safeNum(exData.daily.walk, 0)),
          run: Math.round(safeNum(exData.daily.run, 0)),
          dist: Math.round(safeNum(exData.daily.walkDist, 0) + safeNum(exData.daily.runDist, 0))
        });
        if (exData.history.length > 14) {
          exData.history = exData.history.slice(exData.history.length - 14);
        }
      }
      exData.date = today;
      exData.daily = { walk: 0, run: 0, walkDist: 0, runDist: 0, steps: 0 };
      exStepsAtLastHealth = 0;
      exDirty = false;
      storage.writeJSON("dashclock.exercise.json", exData);
    }
  };

  ensureExerciseToday();

  // Always-On Exercise Runtime State (Zero-GC circular buffer for step timestamps)
  const STEP_BUF_LEN = 6;
  const stepTimes = new Float64Array(STEP_BUF_LEN);
  let stepHead = 0;
  let stepCount = 0;
  let exLastStepTime = 0;
  let exLastStepUp = null;
  let exCurrentSpm = 0;
  let exState = "IDLE"; // "IDLE", "WALK", "RUN"
  let exIdleTimeout = null;
  let exSubScreen = 0; // 0 = Walk/Run, 1 = 2-Wk Chart
  const EX_NUM_SCREENS = 2;
  let exFullScreen = false;

  // Forward declarations
  let requestDraw;
  let fullRedraw = true;
  let centerDirty = true;
  let topBarDirty = true;
  let startHrvMeasure;
  let scheduleHrvPrompt;
  let onExerciseIdleForHrv;

  reconcileHealthExercise = function(info) {
    ensureExerciseToday();
    let hSteps = safeNum(info && info.steps, 0);
    let recordedSinceHealth = exData.daily.steps - exStepsAtLastHealth;
    if (hSteps > 0 && recordedSinceHealth < hSteps) {
      let missed = hSteps - Math.max(0, recordedSinceHealth);
      let isRun = (info.activity === "EXERCISE");
      let estSpm = isRun ? 150 : 100;
      let dtSec = (missed * 60) / estSpm;
      exData.daily.steps += missed;
      if (isRun) {
        exData.daily.run += dtSec;
        exData.daily.runDist += missed * RUN_STRIDE;
      } else {
        exData.daily.walk += dtSec;
        exData.daily.walkDist += missed * WALK_STRIDE;
      }
      exDirty = true;
    }
    exStepsAtLastHealth = exData.daily.steps;
  };

  let onExerciseStep = function(up) {
    let now = Date.now();
    let gap = exLastStepTime ? (now - exLastStepTime) : 0;
    exLastStepTime = now;

    let stepDelta = 1;
    if (typeof up === "number") {
      if (exLastStepUp !== null && up > exLastStepUp && (up - exLastStepUp) <= 20) {
        stepDelta = up - exLastStepUp;
      }
      exLastStepUp = up;
    }

    if (gap > 5000) {
      stepHead = 0;
      stepCount = 0;
      exCurrentSpm = 0;
    }

    stepTimes[stepHead] = now;
    stepHead = (stepHead + 1) % STEP_BUF_LEN;
    if (stepCount < STEP_BUF_LEN) stepCount++;

    if (stepCount >= 2) {
      let oldestIdx = (stepCount < STEP_BUF_LEN) ? 0 : stepHead;
      let dt = now - stepTimes[oldestIdx];
      if (dt > 300) {
        exCurrentSpm = Math.round(((stepCount - 1) * 60000) / dt);
      }
    }

    ensureExerciseToday();
    let isRun = (stepCount >= 2 && exCurrentSpm > WALK_MAX_SPM);
    let dtSec = (gap > 0 && gap <= 5000) ? (gap / 1000) : (stepDelta * 0.6);
    exData.daily.steps += stepDelta;
    if (isRun) {
      exData.daily.run += dtSec;
      exData.daily.runDist += stepDelta * RUN_STRIDE;
      exState = "RUN";
    } else {
      exData.daily.walk += dtSec;
      exData.daily.walkDist += stepDelta * WALK_STRIDE;
      exState = "WALK";
    }
    exDirty = true;

    if (exIdleTimeout) clearTimeout(exIdleTimeout);
    exIdleTimeout = setTimeout(() => {
      exIdleTimeout = null;
      exState = "IDLE";
      if (onExerciseIdleForHrv) onExerciseIdleForHrv();
      if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Exercise") {
        if (exFullScreen) fullRedraw = true;
        else centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }, 8000);

    if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Exercise") {
      if (exFullScreen) fullRedraw = true;
      else centerDirty = true;
      if (requestDraw) requestDraw();
    }
  };

  let drawWRView = function(x, y, dw, dh, isFull) {
    let wSec = exData.daily.walk;
    let rSec = exData.daily.run;
    let wDist = exData.daily.walkDist;
    let rDist = exData.daily.runDist;

    let bgCol = isFull ? "#000" : g.theme.bg;
    let fgCol = isFull ? "#fff" : g.theme.fg;
    if (exState === "WALK") {
      bgCol = "#0f0";
      fgCol = "#000";
    } else if (exState === "RUN") {
      bgCol = "#f00";
      fgCol = "#fff";
    }

    g.setColor(bgCol).fillRect(x, y, x + dw, y + dh);
    g.setColor(fgCol).setFontAlign(0, 0);

    if (isFull && exState !== "IDLE") {
      let isRun = (exState === "RUN");
      let cx = x + (dw / 2);
      g.setFont("Vector", 40).drawString(isRun ? /*LANG*/"RUN" : /*LANG*/"WALK", cx, y + 34);
      g.setFont("Vector", 34).drawString(fmtDist(isRun ? rDist : wDist), cx, y + 90);
      g.setFont("Vector", 34).drawString(fmtMinSec(isRun ? rSec : wSec), cx, y + 140);
    } else {
      let usableW = isFull ? dw : (dw - 12);
      let colW = usableW / 2;
      let leftCx = x + (colW / 2);
      let rightCx = x + colW + (colW / 2);

      let hdrFont = isFull ? 22 : 16;
      let valFont = isFull ? 22 : 17;
      let hdrY = y + Math.round(dh * 0.20);
      let distY = y + Math.round(dh * 0.52);
      let timeY = y + Math.round(dh * 0.80);

      g.setFont("Vector", hdrFont);
      g.drawString(/*LANG*/"WALK", leftCx, hdrY);
      g.drawString(/*LANG*/"RUN", rightCx, hdrY);

      g.setFont("Vector", valFont);
      g.drawString(fmtDist(wDist), leftCx, distY);
      g.drawString(fmtDist(rDist), rightCx, distY);

      g.drawString(fmtMinSec(wSec), leftCx, timeY);
      g.drawString(fmtMinSec(rSec), rightCx, timeY);
    }

    g.setColor(g.theme.fg);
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

  // Custom Always-On Exercise Tracker module
  let exerciseModule = {
    name: "Exercise",
    get: function() {
      ensureExerciseToday();
      let activeSec = exData.daily.walk + exData.daily.run;
      let isMoving = (Date.now() - exLastStepTime < 10000);
      return {
        text: fmtMinSec(activeSec),
        img: isMoving ? exerciseActiveIcon : exerciseIcon
      };
    },
    draw: function(x, y, dw, dh) {
      ensureExerciseToday();
      let cx = x + (dw / 2);

      if (exSubScreen === 0) {
        drawWRView(x, y, dw, dh, false);
      } else {
        // Screen 1: 2-Week Daily Vertical Stacked Bar Chart (Green=Walk, Red=Run)
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"LAST 14 DAYS (MIN)", cx, y + 2);

        let chartX = x + 8;
        let chartW = dw - 24;
        let chartBottom = y + dh - 18;
        let chartH = dh - 40;
        let barW = Math.floor(chartW / 14);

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
      }
      // Page indicator dots along right edge
      let dotFg = (exSubScreen === 0 && exState === "WALK") ? "#000" : ((exSubScreen === 0 && exState === "RUN") ? "#fff" : g.theme.fg);
      let dotFg2 = (exSubScreen === 0 && exState !== "IDLE") ? dotFg : g.theme.fg2;
      for (let i = 0; i < EX_NUM_SCREENS; i++) {
        let dy = y + 26 + (i * 14);
        if (i === exSubScreen) g.setColor(dotFg).fillCircle(x + dw - 6, dy, 2.5);
        else g.setColor(dotFg2).drawCircle(x + dw - 6, dy, 2);
      }
      g.setColor(g.theme.fg);
    },
    onTap: function() {
      if (exSubScreen === 0) {
        exFullScreen = !exFullScreen;
        Bangle.buzz(20);
        fullRedraw = true;
        requestDraw();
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
  } catch (e) { /* ignore */ }


  // Persistent Body / HRV Readiness State
  let hrvData = storage.readJSON("dashclock.hrv.json", 1) || {};
  if (!Array.isArray(hrvData.history)) hrvData.history = [];
  if (!hrvData.date) hrvData.date = "";
  if (!hrvData.nightKey) hrvData.nightKey = "";
  if (!hrvData.morningDoneDate) hrvData.morningDoneDate = "";
  hrvData.base = safeNum(hrvData.base, 0);
  hrvData.lastPostCheckDist = safeNum(hrvData.lastPostCheckDist, 0);
  if (hrvData.last) {
    hrvData.last.rmssd = safeNum(hrvData.last.rmssd, 0);
    hrvData.last.bpm = safeNum(hrvData.last.bpm, 0);
    hrvData.last.conf = safeNum(hrvData.last.conf, 0);
    hrvData.last.ts = safeNum(hrvData.last.ts, 0);
  }

  let bodySubScreen = 0; // 0 = Readiness, 1 = 60s Live Measure, 2 = 14-Day HRV Chart
  const BODY_NUM_SCREENS = 3;
  let hrvMeasuring = false;
  let hrvMeasureKind = "manual"; // "night", "manual", "post", "morning"
  let hrvMeasureNightKey = "";
  let hrvMeasureStart = 0;
  let hrvMeasureDurMs = 60000;
  let hrvMeasureTimeout = null;
  let hrvTickInterval = null;
  let hrvPostWorkoutTimeout = null;
  let hrvPromptTimeout = null;
  let hrvPromptKind = null;
  let hrvPromptActive = false;

  // HRV Signal Processing State
  let hrvPrevFilt = 0;
  let hrvPrevPrevFilt = 0;
  let hrvEnv = 20;
  let hrvLastPeakTs = 0;
  let hrvPrevIbi = 0;
  let hrvIbiDiffSqSum = 0;
  let hrvIbiDiffCount = 0;
  let hrvLastBpm = 0;
  let hrvLastConf = 0;
  let hrvBeatCount = 0;

  let ensureHrvToday = function() {
    let today = getTodayStr();
    if (hrvData.date !== today) {
      hrvData.date = today;
      hrvData.lastPostCheckDist = 0;
      storage.writeJSON("dashclock.hrv.json", hrvData);
    }
  };
  ensureHrvToday();

  let stopHrvMeasure = function(saveResult, skipDraw) {
    if (!hrvMeasuring) return;
    hrvMeasuring = false;
    if (hrvMeasureTimeout) { clearTimeout(hrvMeasureTimeout); hrvMeasureTimeout = null; }
    if (hrvTickInterval) { clearInterval(hrvTickInterval); hrvTickInterval = null; }
    Bangle.removeListener("HRM-raw", onHrmRaw);
    Bangle.setHRMPower(false, "dashclock");

    if (saveResult && hrvIbiDiffCount >= 10) {
      let rmssd = Math.round(Math.sqrt(hrvIbiDiffSqSum / hrvIbiDiffCount));
      rmssd = Math.max(5, Math.min(180, rmssd));
      let bpm = Math.round(hrvLastBpm || 60);
      let conf = Math.round(hrvLastConf);
      let now = Date.now();

      hrvData.last = {
        rmssd: rmssd,
        bpm: bpm,
        conf: conf,
        ts: now,
        kind: hrvMeasureKind
      };

      if (hrvMeasureKind === "night") {
        hrvData.nightKey = hrvMeasureNightKey;
        hrvData.base = hrvData.base > 0
          ? Math.round((hrvData.base * 0.75) + (rmssd * 0.25))
          : rmssd;
      } else if (hrvData.base <= 0) {
        hrvData.base = rmssd;
      }

      let today = getTodayStr();
      let hLen = hrvData.history.length;
      if (hLen > 0 && hrvData.history[hLen - 1].d === today) {
        hrvData.history[hLen - 1].rmssd = rmssd;
        hrvData.history[hLen - 1].bpm = bpm;
      } else {
        hrvData.history.push({ d: today, rmssd: rmssd, bpm: bpm });
        if (hrvData.history.length > 14) {
          hrvData.history = hrvData.history.slice(hrvData.history.length - 14);
        }
      }
      storage.writeJSON("dashclock.hrv.json", hrvData);
    }

    if (hrvMeasureKind !== "night" && !skipDraw) {
      bodySubScreen = 0;
      if (saveResult) Bangle.buzz(150);
      if (items && items[activeIdx] && items[activeIdx]._id === "Body" && Bangle.isLCDOn()) {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }
  };

  let onHrmRaw = function(hrm) {
    if (!hrvMeasuring || !hrm) return;
    let now = Date.now();
    hrvLastBpm = safeNum(hrm.bpm, hrvLastBpm);
    hrvLastConf = safeNum(hrm.confidence, hrvLastConf);

    // Wait 8s for HRM LED auto-gain & filter to settle
    if (now - hrvMeasureStart < 8000) return;

    let f = safeNum(hrm.filt, 0);
    let absF = Math.abs(f);
    hrvEnv = (hrvEnv * 0.96) + (absF * 0.04);
    let thresh = Math.max(15, hrvEnv * 0.35);

    if (hrvPrevFilt > hrvPrevPrevFilt && hrvPrevFilt >= f && hrvPrevFilt > thresh) {
      let ibi = hrvLastPeakTs ? (now - hrvLastPeakTs) : 0;
      if (!hrvLastPeakTs || ibi >= 330) {
        hrvLastPeakTs = now;
        hrvBeatCount++;
        if (ibi >= 330 && ibi <= 1500) {
          if (hrvPrevIbi > 0) {
            let diff = ibi - hrvPrevIbi;
            if (Math.abs(diff) <= 350) {
              hrvIbiDiffSqSum += diff * diff;
              hrvIbiDiffCount++;
            }
          }
          hrvPrevIbi = ibi;
        } else if (ibi > 1500) {
          hrvPrevIbi = 0;
        }
      }
    }
    hrvPrevPrevFilt = hrvPrevFilt;
    hrvPrevFilt = f;
  };

  startHrvMeasure = function(kind, nightKey) {
    if (hrvMeasuring) return;
    ensureHrvToday();
    hrvMeasuring = true;
    hrvMeasureKind = kind || "manual";
    hrvMeasureNightKey = nightKey || "";
    hrvMeasureStart = Date.now();
    hrvMeasureDurMs = (hrvMeasureKind === "night") ? 75000 : 60000;

    hrvPrevFilt = 0;
    hrvPrevPrevFilt = 0;
    hrvEnv = 20;
    hrvLastPeakTs = 0;
    hrvPrevIbi = 0;
    hrvIbiDiffSqSum = 0;
    hrvIbiDiffCount = 0;
    hrvLastBpm = 0;
    hrvLastConf = 0;
    hrvBeatCount = 0;

    Bangle.setOptions({ hrmPollInterval: 40 });
    Bangle.on("HRM-raw", onHrmRaw);
    Bangle.setHRMPower(true, "dashclock");

    hrvMeasureTimeout = setTimeout(() => {
      hrvMeasureTimeout = null;
      stopHrvMeasure(true);
    }, hrvMeasureDurMs);

    if (hrvMeasureKind !== "night") {
      bodySubScreen = 1;
      hrvTickInterval = setInterval(() => {
        if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Body") {
          centerDirty = true;
          if (requestDraw) requestDraw();
        }
      }, 1000);
      if (Bangle.isLCDOn() && items && items[activeIdx] && items[activeIdx]._id === "Body") {
        centerDirty = true;
        if (requestDraw) requestDraw();
      }
    }
  };

  let getReadiness = function() {
    ensureExerciseToday();
    ensureHydrateToday();
    d.setTime(Date.now());
    let hr = d.getHours();
    let last = hrvData.last;
    let base = hrvData.base;
    let walkSec = exData.daily.walk;
    let runSec = exData.daily.run;
    let totDist = exData.daily.walkDist + exData.daily.runDist;
    let sleepMin = cachedSleepSummary ? cachedSleepSummary.totalMin : 0;
    let water = safeNum(hydrateData.yes, 0);
    let expectedWater = (hr >= 21) ? 4 : (hr >= 18 ? 3 : (hr >= 15 ? 2 : (hr >= 12 ? 1 : 0)));

    if (!last || !last.rmssd) {
      return { status: /*LANG*/"MEASURE", color: g.theme.fgH, tip: /*LANG*/"Tap for 60s HRV" };
    }

    let ratio = (base > 0) ? (last.rmssd / base) : 1;
    if (hr >= 20) {
      return { status: /*LANG*/"PACE", color: "#ff0", tip: /*LANG*/"Wind down for sleep" };
    }
    if (ratio < 0.88 && (runSec >= 600 || totDist >= 2000)) {
      return { status: /*LANG*/"HYDRATE", color: "#ff0", tip: /*LANG*/"Post-run dip: rest & water" };
    }
    if (ratio < 0.85) {
      return { status: /*LANG*/"REST", color: "#f00", tip: /*LANG*/"Low HRV: easy walk today" };
    }
    if (sleepMin > 0 && sleepMin < 360) {
      return { status: /*LANG*/"PACE", color: "#ff0", tip: /*LANG*/"Short sleep: pace today" };
    }
    if (hr >= 15 && water < expectedWater && totDist >= 1500) {
      return { status: /*LANG*/"HYDRATE", color: "#ff0", tip: /*LANG*/"Drink water (" + water + "/5)" };
    }
    if (hr >= 12 && hr < 19 && ratio >= 0.95 && (walkSec + runSec) < 1200) {
      return { status: /*LANG*/"READY", color: "#0f0", tip: /*LANG*/"Good window for a Run" };
    }
    if (ratio >= 0.95) {
      return { status: /*LANG*/"READY", color: "#0f0", tip: /*LANG*/"Good recovery: ready" };
    }
    return { status: /*LANG*/"PACE", color: "#ff0", tip: /*LANG*/"Steady pace today" };
  };

  let bodyModule = {
    name: "Body",
    get: function() {
      let r = getReadiness();
      let last = hrvData.last;
      return {
        text: (last && last.rmssd) ? (last.rmssd + "ms") : r.status,
        img: bodyIcon
      };
    },
    draw: function(x, y, dw, dh) {
      let cx = x + (dw / 2);

      for (let i = 0; i < BODY_NUM_SCREENS; i++) {
        let dy = y + 22 + (i * 12);
        if (i === bodySubScreen) g.setColor(g.theme.fg).fillCircle(x + dw - 6, dy, 2.5);
        else g.setColor(g.theme.fg2).drawCircle(x + dw - 6, dy, 2);
      }

      if (bodySubScreen === 0) {
        let r = getReadiness();
        let last = hrvData.last;
        let btnY = y + dh - 30;

        g.setFontAlign(0, 0);
        g.setFont("Vector", 24).setColor(r.color).drawString(r.status, cx, y + 16);

        g.setColor(g.theme.fg).setFont("Vector", 16);
        if (last && last.rmssd) {
          let baseStr = (hrvData.base > 0) ? (" (B:" + hrvData.base + ")") : "";
          g.drawString(last.rmssd + "ms" + baseStr, cx, y + 42);
          g.setFont("Vector", 13).setColor(g.theme.fg2);
          g.drawString(last.bpm + " bpm", cx, y + 60);
        } else {
          g.drawString(/*LANG*/"No HRV yet", cx, y + 46);
        }

        g.setFont("Vector", 11).setColor(g.theme.fg2);
        g.drawString(r.tip, cx, y + 76);

        g.setColor(g.theme.bgH).fillRect(x + 14, btnY, x + dw - 14, btnY + 26);
        g.setColor(g.theme.fgH).setFont("Vector", 15).drawString(/*LANG*/"MEASURE", cx, btnY + 13);

      } else if (bodySubScreen === 1) {
        let elapsed = Date.now() - hrvMeasureStart;
        let remSec = hrvMeasuring ? Math.max(0, Math.ceil((hrvMeasureDurMs - elapsed) / 1000)) : 0;
        let btnY = y + dh - 30;

        g.setFontAlign(0, -1).setFont("Vector", 13).setColor(g.theme.fgH);
        g.drawString(hrvMeasuring ? /*LANG*/"SIT STILL" : /*LANG*/"DONE", cx, y + 4);

        g.setFontAlign(0, 0).setColor(g.theme.fg);
        g.setFont(hasLCDFont ? "7x11Numeric7Seg" : "Vector", hasLCDFont ? 4 : 30);
        g.drawString(remSec + "s", cx, y + 36);

        g.setFont("Vector", 14).setColor(g.theme.fg2);
        g.drawString((hrvLastBpm ? Math.round(hrvLastBpm) : "--") + " bpm  " + hrvIbiDiffCount + "b", cx, y + 62);

        let barW = dw - 36;
        let qPct = Math.max(0, Math.min(1, hrvLastConf / 100));
        g.setColor(g.theme.fg2).drawRect(x + 14, y + 74, x + 14 + barW, y + 80);
        g.setColor(qPct >= 0.5 ? "#0f0" : "#ff0").fillRect(x + 14, y + 74, x + 14 + Math.round(barW * qPct), y + 80);

        g.setColor(g.theme.bgH).fillRect(x + 14, btnY, x + dw - 14, btnY + 26);
        g.setColor(g.theme.fgH).setFont("Vector", 15).drawString(hrvMeasuring ? /*LANG*/"CANCEL" : /*LANG*/"START", cx, btnY + 13);

      } else {
        // Screen 2: 14-Day HRV Trend Chart
        g.setFont("Vector", 12).setFontAlign(0, -1).setColor(g.theme.fg2);
        g.drawString(/*LANG*/"14-DAY HRV (MS)", cx, y + 2);

        let hist = hrvData.history.slice(-14);
        if (hist.length === 0) {
          g.setFont("Vector", 15).setColor(g.theme.fg).setFontAlign(0, 0);
          g.drawString(/*LANG*/"No History", cx, y + (dh / 2));
        } else {
          let chartX = x + 8;
          let chartW = dw - 24;
          let chartBottom = y + dh - 18;
          let chartH = dh - 40;
          let barW = Math.floor(chartW / 14);
          let maxVal = Math.max(60, hrvData.base + 20);
          hist.forEach(e => { if (e.rmssd > maxVal) maxVal = e.rmssd; });

          let startSlot = 14 - hist.length;
          for (let i = 0; i < hist.length; i++) {
            let v = safeNum(hist[i].rmssd, 0);
            let bx = chartX + ((startSlot + i) * barW);
            let bh = Math.max(2, Math.round((v / maxVal) * chartH));
            let col = "#0ff";
            if (hrvData.base > 0) {
              if (v >= hrvData.base * 0.95) col = "#0f0";
              else if (v >= hrvData.base * 0.85) col = "#ff0";
              else col = "#f00";
            }
            g.setColor(col).fillRect(bx, chartBottom - bh, bx + Math.max(2, barW - 2), chartBottom);
          }

          if (hrvData.base > 0) {
            let baseY = chartBottom - Math.round((hrvData.base / maxVal) * chartH);
            g.setColor(g.theme.fg).drawLine(chartX, baseY, chartX + (14 * barW), baseY);
          }
          g.setColor(g.theme.fg2).drawLine(chartX, chartBottom, chartX + (14 * barW), chartBottom);
          g.setFont("Vector", 10).setFontAlign(-1, -1).drawString("Base " + (hrvData.base || "--"), chartX, chartBottom + 3);
          g.setFontAlign(1, -1).drawString(/*LANG*/"Today", chartX + chartW, chartBottom + 3);
        }
      }
      g.setColor(g.theme.fg);
    },
    onTap: function(tx, ty) {
      if (ty < h - 38) return;
      if (bodySubScreen === 0) {
        startHrvMeasure("manual");
        Bangle.buzz(20);
      } else if (bodySubScreen === 1) {
        if (hrvMeasuring) stopHrvMeasure(false, true);
        else startHrvMeasure("manual");
        Bangle.buzz(20);
      }
    },
    show: function() {},
    hide: function() {}
  };

  let allItems = [myCustomModule, hydrateModule, exerciseModule, sleepModule, bodyModule];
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
    if (!drawQueued && !hydratePromptActive && !hrvPromptActive) {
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
    if (!Bangle.isLCDOn() || hydratePromptActive || hrvPromptActive) return;

    let activeItem = items[activeIdx];
    let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
    let showTopBar = !isClock;

    if (isClock || showTopBar) {
      let msToNextMin = 60000 - (Date.now() % 60000);
      minuteTimeout = setTimeout(() => {
        minuteTimeout = null;
        centerDirty = true;
        if (showTopBar) topBarDirty = true;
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

      let alarmStr = /*LANG*/"No Alarm";
      let activeAlarms = [];
      let hasNativeAPI = false;
      try {
        let schedMod = require("sched");
        if (schedMod && schedMod.getActiveAlarms) {
          activeAlarms = schedMod.getActiveAlarms();
          hasNativeAPI = true;
        }
      } catch (e) { /* ignore */ }

      if (!hasNativeAPI) {
        let sched = storage.readJSON("sched.json", 1);
        if (Array.isArray(sched)) {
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
        let ah = Math.floor(a.t / 3600000);
        let am = Math.floor((a.t % 3600000) / 60000);
        let typeStr = (a.id && a.id.indexOf("timer") !== -1) ? /*LANG*/"Timer: " : /*LANG*/"Alarm: ";
        alarmStr = typeStr + (ah < 10 ? "0" : "") + ah + ":" + (am < 10 ? "0" : "") + am;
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
    if (!items.length || hydratePromptActive || hrvPromptActive) return;

    let isLocked = Bangle.isLocked();
    let activeItem = items[activeIdx];

    // Full-Screen W/R Exercise View (tap to toggle)
    if (exFullScreen && activeItem._id === "Exercise" && exSubScreen === 0) {
      g.reset();
      g.setClipRect(0, 0, w, h);
      g.clearRect(0, 0, w, h);
      drawWRView(0, 0, w, h, true);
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
    if (!items.length || Bangle.isLocked() || hydratePromptActive || hrvPromptActive) return;

    let activeItem = items[activeIdx];
    if (exFullScreen && activeItem._id === "Exercise" && exSubScreen === 0) {
      exFullScreen = false;
      Bangle.buzz(20);
      fullRedraw = true;
      requestDraw();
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
    if (!items.length || Bangle.isLocked() || hydratePromptActive || hrvPromptActive) return;

    if (dirX === 1 || dirX === -1) {
      exFullScreen = false;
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
      } else if (!isManageMode && activeItem._id === "Exercise") {
        exFullScreen = false;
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
      } else if (!isManageMode && activeItem._id === "Body" && !hrvMeasuring) {
        bodySubScreen = (bodySubScreen + (dirY === -1 ? 1 : BODY_NUM_SCREENS - 1)) % BODY_NUM_SCREENS;
        Bangle.buzz(20);
        centerDirty = true;
        requestDraw();
      }
    }
  };

  let onDrag = function(e) {
    if (hydratePromptActive || hrvPromptActive) return;
    if (e.b === 1) {
      if (!dragActive) {
        dragActive = true;
        isDrag = false;
        touchStartX = e.x;
        touchStartY = e.y;

        if (!exFullScreen) {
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
      saveExerciseIfDirty();
      if (isManageMode) {
        isManageMode = false;
        rebuildItems();
      }
      if (suspendTimer) clearTimeout(suspendTimer);
      suspendTimer = setTimeout(() => {
        suspendTimer = null;
        if (activeIdx !== 0) {
          exFullScreen = false;
          resetToTop();
        }
      }, 5 * 60 * 1000);
    } else {
      if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = null; }
    }
    requestDraw();
  };

  let onLcdPower = function(on) {
    if (on) {
      if (hydratePromptActive || hrvPromptActive) return;
      if (exFullScreen) fullRedraw = true;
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
    if (!Bangle.CLOCK || hrvPromptActive) {
      // Alarm or another prompt is active -> defer and re-check in 60s
      hydrateTimeout = setTimeout(showHydratePrompt, 60000);
      return;
    }
    hydratePromptActive = true;

    if (drawTimeout) { clearTimeout(drawTimeout); drawTimeout = null; drawQueued = false; }
    if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }

    Bangle.setLCDPower(1);
    Bangle.buzz(200);

    let promptMsg = (exData.daily.runDist >= 1000)
      ? /*LANG*/"Post-run: have you drunk?"
      : /*LANG*/"Have you drunk?";

    isShowingInternalPrompt = true;
    let hydrateBtns = {};
    hydrateBtns[/*LANG*/"YES"] = true;
    hydrateBtns[/*LANG*/"NO"] = false;
    E.showPrompt(promptMsg, {
      title: /*LANG*/"Hydrate",
      buttons: hydrateBtns
    }).then(res => {
      finishHydratePrompt(res);
    });
    isShowingInternalPrompt = false;
  };

  let showHrvPrompt = function() {
    hrvPromptTimeout = null;
    if (hrvPromptActive || hrvMeasuring) return;
    if (!Bangle.CLOCK || hydratePromptActive) {
      hrvPromptTimeout = setTimeout(showHrvPrompt, 60000);
      return;
    }
    hrvPromptActive = true;
    if (drawTimeout) { clearTimeout(drawTimeout); drawTimeout = null; drawQueued = false; }
    if (minuteTimeout) { clearTimeout(minuteTimeout); minuteTimeout = null; }

    Bangle.setLCDPower(1);
    Bangle.buzz(200);

    let msg = (hrvPromptKind === "post")
      ? /*LANG*/"Workout done - 60s HRV?"
      : /*LANG*/"Missed night HRV - 60s?";
    let hrvBtns = {};
    hrvBtns[/*LANG*/"YES"] = true;
    hrvBtns[/*LANG*/"SKIP"] = false;

    isShowingInternalPrompt = true;
    E.showPrompt(msg, {
      title: /*LANG*/"Body HRV",
      buttons: hrvBtns
    }).then(res => {
      hrvPromptActive = false;
      isShowingInternalPrompt = true;
      Bangle.setUI(uiConfig);
      isShowingInternalPrompt = false;
      if (res === true) {
        let bodyIdx = items.findIndex(i => i._id === "Body");
        if (bodyIdx !== -1) activeIdx = bodyIdx;
        updatePower();
        startHrvMeasure(hrvPromptKind || "manual");
      }
      fullRedraw = true;
      requestDraw();
    });
    isShowingInternalPrompt = false;
  };

  scheduleHrvPrompt = function(kind) {
    hrvPromptKind = kind;
    if (hrvPromptTimeout) clearTimeout(hrvPromptTimeout);
    hrvPromptTimeout = setTimeout(showHrvPrompt, 1000);
  };

  onExerciseIdleForHrv = function() {
    ensureExerciseToday();
    let totDist = exData.daily.walkDist + exData.daily.runDist;
    let newDist = totDist - hrvData.lastPostCheckDist;
    if ((exData.daily.run >= 600 || exData.daily.walk >= 1200) && newDist >= 800 && !hrvMeasuring) {
      if (hrvPostWorkoutTimeout) clearTimeout(hrvPostWorkoutTimeout);
      hrvPostWorkoutTimeout = setTimeout(() => {
        hrvPostWorkoutTimeout = null;
        if (exState === "IDLE" && !hrvMeasuring) {
          hrvData.lastPostCheckDist = exData.daily.walkDist + exData.daily.runDist;
          storage.writeJSON("dashclock.hrv.json", hrvData);
          scheduleHrvPrompt("post");
        }
      }, 120000);
    }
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
      if (exIdleTimeout) clearTimeout(exIdleTimeout);
      if (hrvPostWorkoutTimeout) clearTimeout(hrvPostWorkoutTimeout);
      if (hrvPromptTimeout) clearTimeout(hrvPromptTimeout);
      if (hrvMeasuring) stopHrvMeasure(false, true);

      saveExerciseIfDirty();

      Bangle.removeListener("step", onExerciseStep);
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

  Bangle.on("step", onExerciseStep);
  Bangle.on("swipe", onSwipe);
  Bangle.on("drag", onDrag);
  Bangle.on("lock", onLock);
  Bangle.on("lcdPower", onLcdPower);
  Bangle.on("health", onHealth);

  g.reset();
  g.clearRect(0, 0, w, h);
  Bangle.setUI(uiConfig);

  updatePower();
  scheduleNextMinute();
  scheduleNextHydrate();
  requestDraw();
}
