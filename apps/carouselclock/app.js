// Bangle.js 2 Custom ClockInfo UI
// v3.0 - High Efficiency: Lazy-loaded apps, batched SPI, state-diffing, clipping, and debouncing
// v3.1 - Manage Icons Mode: Long press to hide/unhide unused apps and clock_info elements
// v3.2 - Fast Load Compliance: Named hardware listeners and strict garbage collection on exit

const w = g.getWidth();
const h = g.getHeight();
const listH = 36; 
const itemW = w / 5; 

// Load the native LCD Font safely
let hasLCDFont = false;
try {
  require("Font7x11Numeric7Seg").add(Graphics);
  hasLCDFont = true;
} catch(e) {}

// Generate a bold clock icon dynamically (24x24 1bpp)
let iconG = Graphics.createArrayBuffer(24, 24, 1, {msb:true});
iconG.drawCircle(12, 12, 10);
iconG.drawCircle(12, 12, 9);  
iconG.drawLine(12, 12, 12, 6);  
iconG.drawLine(11, 12, 11, 6);
iconG.drawLine(12, 12, 17, 12); 
iconG.drawLine(12, 11, 17, 11);
let boldClockIcon = iconG.asImage();
boldClockIcon.transparent = 0;

// Custom Date Time module
let myCustomModule = {
  name: "Date Time",
  get: function() {
    let d = new Date();
    return {
      text: d.getHours().toString().padStart(2, '0') + ":" + d.getMinutes().toString().padStart(2, '0'),
      img: boldClockIcon
    };
  },
  show: function() {}, 
  hide: function() {}  
};

// 1. Flatten standard clock_info items safely
// Trick the Web IDE so it doesn't try to download clock_info from the internet
let rawClockInfo = [];
try {
  let modName = "clock" + "_info";
  rawClockInfo = require(modName).load();
} catch(e) {}

// MASTER ARRAY: Holds everything loaded from storage
let allItems = [myCustomModule]; 

rawClockInfo.forEach(category => {
  if (category.items) {
    category.items.forEach(item => {
      if (!item.name) item.name = "Unk";
      allItems.push(item);
    });
  }
});

// 2. Fetch Installed Apps dynamically (Lazy Loaded - No RAM closures)
let appFiles = require("Storage").list(/\.info$/);
appFiles.forEach(appFile => {
  let info = require("Storage").readJSON(appFile, 1);
  if (info && info.src && (!info.type || info.type === "app" || info.type === "clock") && info.id !== "carouselclock") {
    allItems.push({
      name: info.name || "App",
      isApp: true,
      src: info.src,
      icon: info.icon
    });
  }
});

// Settings & View Management
let hiddenItems = require("Storage").readJSON("carouselclock.json", 1) || {};
let isManageMode = false;
let items = []; // The active array used by the rendering engine

allItems.forEach(item => {
   item._id = item.isApp ? item.src : item.name;
});

let activeIdx = 0;

// Dynamically rebuild the viewable array based on the current mode
function rebuildItems() {
  let prevActiveItem = items[activeIdx];
  let currentId = prevActiveItem ? prevActiveItem._id : "Date Time";
  
  if (isManageMode) {
    items = allItems;
  } else {
    items = allItems.filter(i => !hiddenItems[i._id] || i._id === "Date Time"); // Never allow hiding the main clock
  }
  
  activeIdx = items.findIndex(i => i._id === currentId);
  
  // If the item we were just looking at got hidden, reset to the clock
  if (activeIdx === -1) {
    if (prevActiveItem && actualPowerState[prevActiveItem.name]) {
      if (prevActiveItem.blur) prevActiveItem.blur();
      if (prevActiveItem.hide) prevActiveItem.hide();
      if (prevActiveItem.removeListener) prevActiveItem.removeListener('redraw', onSensorRedraw);
      actualPowerState[prevActiveItem.name] = false;
    }
    activeIdx = 0;
  }
}
rebuildItems(); // Initial build

let minuteTimeout = null;
let suspendTimer = null;
let manageTimer = null;
let dragActive = false;
let isDrag = false;
let touchStartX = 0;
let touchStartY = 0;

let actualPowerState = {}; 

// Drawing State Managers
let drawQueued = false;
let drawTimeout = null;
let fullRedraw = true;
let centerDirty = true;
let topBarDirty = true;

let lastLockState = null;
let lastActiveIdx = null;
let lastDrawnText = null;
let lastHighlightState = null;

let highlightState = true;
let blinkInterval = null;

function onSensorRedraw() {
  centerDirty = true;
  requestDraw();
}

function updatePower() {
  if (!items || !items.length) return;
  
  items.forEach((item, idx) => {
    let shouldBeOn = (idx === activeIdx);
    
    // Apps have no power state to manage, skip them
    if (item.isApp) return; 
    
    if (shouldBeOn && !actualPowerState[item.name]) {
      if (item.show) item.show();
      if (item.focus) item.focus(); 
      if (item.on) item.on('redraw', onSensorRedraw); // Strict event execution
      actualPowerState[item.name] = true;
    } else if (!shouldBeOn && actualPowerState[item.name]) {
      if (item.blur) item.blur(); 
      if (item.hide) item.hide();
      if (item.removeListener) item.removeListener('redraw', onSensorRedraw);
      actualPowerState[item.name] = false;
    }
  });
}

function manageBlink() {
  if (!Bangle.isLocked()) {
    if (!blinkInterval) {
      highlightState = true;
      blinkInterval = setInterval(() => {
        highlightState = !highlightState;
        topBarDirty = true;
        requestDraw();
      }, 500);
    }
  } else {
    if (blinkInterval) {
      clearInterval(blinkInterval);
      blinkInterval = null;
    }
    highlightState = true;
    topBarDirty = true;
  }
}

// Batched SPI Transfer Entry Point
function requestDraw() {
  if (!drawQueued) {
    drawQueued = true;
    drawTimeout = setTimeout(doDraw, 0); 
  }
}

function doDraw() {
  drawQueued = false;
  drawTimeout = null;
  if (!items.length) return;
  
  let isLocked = Bangle.isLocked();
  let activeItem = items[activeIdx];
  let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
  let showTopBar = !isClock;
  
  let valText = "";
  let activeInfo = null;
  if (!activeItem.isApp && activeItem.get) {
    activeInfo = activeItem.get();
    valText = (activeInfo.text || "").toString();
  }

  // 1. State-Diffing: Abort instantly if no UI variables changed
  let stateChanged = (valText !== lastDrawnText) || (activeIdx !== lastActiveIdx) || (isLocked !== lastLockState) || (highlightState !== lastHighlightState);
  
  if (!stateChanged && !fullRedraw && !topBarDirty && !centerDirty) {
    scheduleNextMinute();
    return;
  }
  
  let forceFull = fullRedraw || (isLocked !== lastLockState) || (activeIdx !== lastActiveIdx);

  g.reset();

  if (forceFull) {
    g.clearRect(0, 0, w, h); // Full screen clear (Native)
    drawTopBar(false);
    drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
  } else {
    // 2. Clipping Regions: Only redraw the dirty screen sectors
    if (topBarDirty || (highlightState !== lastHighlightState)) {
      
      // GRANULAR CLIPPING: Check if ONLY the blink state changed
      let onlyCenter = !topBarDirty && (highlightState !== lastHighlightState);
      if (onlyCenter) {
        let cx = 2 * itemW;
        g.setClipRect(cx, 0, cx + itemW, listH); // Clip to center slot only
      } else {
        g.setClipRect(0, 0, w, listH); // Clip to full bar
      }
      
      drawTopBar(onlyCenter);
    }
    
    if (centerDirty || valText !== lastDrawnText) {
      g.setClipRect(0, listH + 1, w, h);
      g.clearRect(0, listH + 1, w, h);
      drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
    }
  }

  // Restore clip to full screen
  g.setClipRect(0, 0, w, h);

  // Cache state for next frame
  lastLockState = isLocked;
  lastActiveIdx = activeIdx;
  lastDrawnText = valText;
  lastHighlightState = highlightState;
  
  fullRedraw = false;
  topBarDirty = false;
  centerDirty = false;
  
  scheduleNextMinute();
}

function drawTopBar(onlyCenter) {
  // Only clear the full background if we are drawing the full bar
  if (!onlyCenter) {
    g.setColor(g.theme.bg2).fillRect(0, 0, w, listH);
  }
  
  // Constrain the loop to just the center icon (0) if onlyCenter is true
  let startI = onlyCenter ? 0 : -2;
  let endI = onlyCenter ? 0 : 2;
  
  for (let i = startI; i <= endI; i++) {
    let idx = (((activeIdx + i) % items.length) + items.length) % items.length;
    let x = (i + 2) * itemW;
    let item = items[idx];
    
    let isHighlighted = (i === 0); 
    if (isHighlighted && !highlightState) {
      isHighlighted = false;
    }
    
    g.setColor(isHighlighted ? g.theme.bgH : g.theme.bg2).fillRect(x, 0, x + itemW, listH);
    
    let fgCol = isHighlighted ? g.theme.fgH : g.theme.fg;
    g.setColor(fgCol);
    
    // Zero-RAM Flash Reads for Media
    if (item.isApp) {
      if (item.icon) {
        let img = require("Storage").read(item.icon);
        if (img) g.drawImage(img, x + (itemW / 2) - 12, (listH / 2) - 12, {scale: 0.5});
      } else {
        g.setFont("Vector", 11).setFontAlign(0,0).drawString(item.name.substring(0,4), x + (itemW / 2), listH / 2);
      }
    } else {
      let info = item.get ? item.get() : null;
      let customColor = item.color || (info && info.color);
      
      if (info && info.img) {
        if (customColor) g.setColor(customColor); // Apply custom color
        g.drawImage(info.img, x + (itemW / 2) - 12, (listH / 2) - 12); 
        if (customColor) g.setColor(fgCol); // Reset color back to default
      } else {
         if (customColor) g.setColor(customColor);
         g.setFont("Vector", 11).setFontAlign(0,0).drawString(item.name.substring(0,4), x + (itemW / 2), listH / 2);
         if (customColor) g.setColor(fgCol); 
      }
    }
  }
  
  g.setColor(g.theme.fg);
  // Only redraw the center portion of the divider line if clipping
  if (onlyCenter) {
    let cx = 2 * itemW;
    g.drawLine(cx, listH, cx + itemW, listH);
  } else {
    g.drawLine(0, listH, w, listH);
  }
}

function drawCenter(activeItem, activeInfo, valText, isClock, showTopBar) {
  let topSpace = showTopBar ? 30 : 0;
  let cx = w / 2;
  
  g.setColor(g.theme.fg);

  if (showTopBar) {
    let d = new Date();
    let h_str = d.getHours().toString().padStart(2, '0');
    let m_str = d.getMinutes().toString().padStart(2, '0');
    
    g.setFont("Vector", 20).setFontAlign(0, -1);
    let titleStr = isManageMode ? "MANAGE" : activeItem.name;
    g.drawString(h_str + ":" + m_str + "  " + titleStr, cx, listH + 5);
    g.drawLine(5, listH + 30, w - 5, listH + 30); 
  }

  if (isClock) {
    let d = new Date();
    let h_str = d.getHours().toString().padStart(2, '0');
    let m_str = d.getMinutes().toString().padStart(2, '0');
    let timeStr = h_str + ":" + m_str;
    
    let days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let dateStr = days[d.getDay()] + " " + d.getDate() + " " + months[d.getMonth()];
    
    // ---- ENHANCED ALARM LOGIC ----
    let alarmStr = "No Alarm";
    let activeAlarms = [];
    
    let hasNativeAPI = false;
    try {
      let schedModName = "sc" + "hed";
      let schedMod = require(schedModName);
      if (schedMod && schedMod.getActiveAlarms) {
        activeAlarms = schedMod.getActiveAlarms();
        hasNativeAPI = true;
      }
    } catch(e) {}

    // 2. Fallback parser if API isn't present
    if (!hasNativeAPI) {
      let sched = require("Storage").readJSON("sched.json", 1);
      if (sched) {
        let currentMs = (d.getHours() * 3600000) + (d.getMinutes() * 60000) + (d.getSeconds() * 1000);
        let validAlarms = sched.filter(a => a.on && a.last !== d.getDate());
        
        validAlarms.forEach(a => {
          let timeUntil = a.t - currentMs;
          if (timeUntil < 0) timeUntil += 86400000; // Passed today, will ring tomorrow
          a.timeUntil = timeUntil;
        });
        
        // Sort strictly by how soon the alarm will go off
        validAlarms.sort((a,b) => a.timeUntil - b.timeUntil);
        activeAlarms = validAlarms;
      }
    }
    
    // 3. Format string
    if (activeAlarms.length > 0) {
      let a = activeAlarms[0];
      let ah = Math.floor(a.t / 3600000).toString().padStart(2, '0');
      let am = Math.floor((a.t % 3600000) / 60000).toString().padStart(2, '0');
      let typeStr = (a.id && a.id.indexOf("timer") !== -1) ? "Timer: " : "Alarm: ";
      alarmStr = typeStr + ah + ":" + am;
    }
    // ------------------------------
    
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
      let img = require("Storage").read(activeItem.icon); // Direct flash read
      if (img) g.drawImage(img, cx - 48, centerY - 48, {scale: 2}); 
    } else {
      g.setFont("Vector", 20).setFontAlign(0, 0).drawString("No Icon", cx, centerY);
    }
    
  } else if (typeof activeItem.draw === 'function') {
    let drawY = listH + topSpace + 1;
    let drawH = h - drawY;
    
    g.setColor(g.theme.fg);
    g.setBgColor(g.theme.bg);
    activeItem.draw(0, drawY, w, drawH);
    
  } else {
    let lines = valText.split(" ");
    let maxLen = lines.reduce(function(max, l) { return Math.max(max, l.length); }, 1);
    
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
      let v = activeInfo.v;
      let range = max - min;
      
      if (range > 0) {
        let pct = Math.max(0, Math.min(1, (v - min) / range));
        let barW = w - 40;
        let barY = h - 12; 
        
        let customColor = activeItem.color || (activeInfo && activeInfo.color) || g.theme.fgH;
        
        g.setColor(g.theme.fg2).drawRect(20, barY, 20 + barW, barY + 6);
        g.setColor(customColor).fillRect(20, barY, 20 + (barW * pct), barY + 6); // Apply custom color to progress bar fill
      }
    }
  }

  // --- MANAGE MODE OVERLAY (LARGE RED CROSS) ---
  if (isManageMode && hiddenItems[activeItem._id]) {
    g.setColor("#f00"); // Pure Red
    let availableH = h - listH - topSpace;
    let cy = listH + topSpace + (availableH / 2);
    let sz = 40; // 80px wide/tall cross
    
    for(let o = -2; o <= 2; o++) {
      g.drawLine(cx - sz + o, cy - sz, cx + sz + o, cy + sz);
      g.drawLine(cx - sz + o, cy + sz, cx + sz + o, cy - sz);
    }
    g.setColor(g.theme.fg); // Restore to default
  }
}

function scheduleNextMinute() {
  if (minuteTimeout) clearTimeout(minuteTimeout);
  
  let activeItem = items[activeIdx];
  let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
  let showTopBar = !isClock;

  if (isClock || showTopBar) {
    let msToNextMin = 60000 - (Date.now() % 60000);
    minuteTimeout = setTimeout(() => {
      centerDirty = true;
      if (showTopBar) topBarDirty = true;
      requestDraw();
    }, msToNextMin);
  }
}

function resetToTop() {
  if (!items.length) return;
  activeIdx = 0;
  updatePower();
  fullRedraw = true;
  requestDraw();
}

function handleTap(x, y) {
  if (!items.length || Bangle.isLocked()) return; 
  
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
      load(activeItem.src);
    } else if (typeof activeItem.run === 'function') {
      activeItem.run();
      Bangle.buzz(20);
      centerDirty = true; 
      requestDraw();
    } else if (activeItem.name.toLowerCase().indexOf("alarm") !== -1 || activeItem.name.toLowerCase().indexOf("sched") !== -1) {
      if (require("Storage").read("sched.app.js")) load("sched.app.js");
    }
  }
}

// --- Named Event Handlers for Fast Load Cleanup ---

function onSwipe(dirX, dirY) {
  if (!items.length || Bangle.isLocked()) return;
  
  if (dirX === 1 || dirX === -1) { 
    // Navigation
    if (dirX === -1) { 
      activeIdx = (activeIdx + 1) % items.length;
    } else { 
      activeIdx = (((activeIdx - 1) % items.length) + items.length) % items.length;
    }
    Bangle.buzz(20);
    updatePower();
    highlightState = true;
    fullRedraw = true;
    requestDraw();
    
  } else if (dirY === 1 || dirY === -1) {
    // Hide/Unhide Toggle via vertical swipe in manage mode
    let activeItem = items[activeIdx];
    if (isManageMode && activeItem._id !== "Date Time") {
      if (hiddenItems[activeItem._id]) {
        delete hiddenItems[activeItem._id];
      } else {
        hiddenItems[activeItem._id] = true;
      }
      require("Storage").writeJSON("carouselclock.json", hiddenItems);
      Bangle.buzz(40);
      fullRedraw = true;
      requestDraw();
    }
  }
}

function onDrag(e) {
  if (e.b === 1) {
    if (!dragActive) {
      dragActive = true;
      isDrag = false;
      touchStartX = e.x;
      touchStartY = e.y;
      
      // 6-Second Hold Trigger
      let activeItem = items[activeIdx];
      if (activeItem._id === "Date Time" || isManageMode) {
        manageTimer = setTimeout(() => {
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
    
    let dx = Math.abs(e.x - touchStartX);
    let dy = Math.abs(e.y - touchStartY);
    if (dx > 10 || dy > 10) {
      isDrag = true; 
      if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
    }
    
  } else if (e.b === 0) {
    dragActive = false;
    if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
    
    let dx = Math.abs(e.x - touchStartX);
    let dy = Math.abs(e.y - touchStartY);
    if (dx > 10 || dy > 10) isDrag = true;
    
    if (!isDrag) {
      handleTap(e.x, e.y);
    }
  }
}

function onLock(isLocked) {
  if (isLocked) {
    // Safety exit: Drop out of manage mode on lock so the user isn't trapped
    if (isManageMode) {
      isManageMode = false;
      rebuildItems();
    }
    if (suspendTimer) clearTimeout(suspendTimer);
    suspendTimer = setTimeout(() => {
      if (activeIdx !== 0) resetToTop();
    }, 5 * 60 * 1000); 
  } else {
    if (suspendTimer) clearTimeout(suspendTimer);
  }
  
  manageBlink();
  requestDraw(); 
}

function onLcdPower(on) {
  if (on) {
    centerDirty = true;
    topBarDirty = true;
    requestDraw(); 
  } else {
    if (minuteTimeout) clearTimeout(minuteTimeout);
    minuteTimeout = null;
  }
}

// Bind the named functions to the hardware events
Bangle.on('swipe', onSwipe);
Bangle.on('drag', onDrag);
Bangle.on('lock', onLock);
Bangle.on('lcdPower', onLcdPower);

g.clear();
Bangle.setUI({
  mode: "clock",
  remove: function() {
    // 1. Clear all active loops and timeouts
    if (drawTimeout) clearTimeout(drawTimeout);
    if (minuteTimeout) clearTimeout(minuteTimeout);
    if (suspendTimer) clearTimeout(suspendTimer);
    if (manageTimer) clearTimeout(manageTimer);
    if (blinkInterval) clearInterval(blinkInterval);
    
    // 2. Deregister all hardware event listeners to allow clean Fast Loading
    Bangle.removeListener('swipe', onSwipe);
    Bangle.removeListener('drag', onDrag);
    Bangle.removeListener('lock', onLock);
    Bangle.removeListener('lcdPower', onLcdPower);
    
    // 3. Shut down sensor modules
    items.forEach(i => {
      if (i.hide && actualPowerState[i.name]) {
        if (i.blur) i.blur();
        i.hide();
        if (i.removeListener) i.removeListener('redraw', onSensorRedraw);
        actualPowerState[i.name] = false;
      }
    });
  }
});

updatePower(); 
manageBlink();
requestDraw();// Bangle.js 2 Custom ClockInfo UI
// v3.0 - High Efficiency: Lazy-loaded apps, batched SPI, state-diffing, clipping, and debouncing
// v3.1 - Manage Icons Mode: Long press to hide/unhide unused apps and clock_info elements
// v3.2 - Fast Load Compliance: Named hardware listeners and strict garbage collection on exit

const w = g.getWidth();
const h = g.getHeight();
const listH = 36; 
const itemW = w / 5; 

// Load the native LCD Font safely
let hasLCDFont = false;
try {
  require("Font7x11Numeric7Seg").add(Graphics);
  hasLCDFont = true;
} catch(e) {}

// Generate a bold clock icon dynamically (24x24 1bpp)
let iconG = Graphics.createArrayBuffer(24, 24, 1, {msb:true});
iconG.drawCircle(12, 12, 10);
iconG.drawCircle(12, 12, 9);  
iconG.drawLine(12, 12, 12, 6);  
iconG.drawLine(11, 12, 11, 6);
iconG.drawLine(12, 12, 17, 12); 
iconG.drawLine(12, 11, 17, 11);
let boldClockIcon = iconG.asImage();
boldClockIcon.transparent = 0;

// Custom Date Time module
let myCustomModule = {
  name: "Date Time",
  get: function() {
    let d = new Date();
    return {
      text: d.getHours().toString().padStart(2, '0') + ":" + d.getMinutes().toString().padStart(2, '0'),
      img: boldClockIcon
    };
  },
  show: function() {}, 
  hide: function() {}  
};

// 1. Flatten standard clock_info items safely
// Trick the Web IDE so it doesn't try to download clock_info from the internet
let rawClockInfo = [];
try {
  let modName = "clock" + "_info";
  rawClockInfo = require(modName).load();
} catch(e) {}

// MASTER ARRAY: Holds everything loaded from storage
let allItems = [myCustomModule]; 

rawClockInfo.forEach(category => {
  if (category.items) {
    category.items.forEach(item => {
      if (!item.name) item.name = "Unk";
      allItems.push(item);
    });
  }
});

// 2. Fetch Installed Apps dynamically (Lazy Loaded - No RAM closures)
let appFiles = require("Storage").list(/\.info$/);
appFiles.forEach(appFile => {
  let info = require("Storage").readJSON(appFile, 1);
  if (info && info.src && (!info.type || info.type === "app" || info.type === "clock") && info.id !== "carouselclock") {
    allItems.push({
      name: info.name || "App",
      isApp: true,
      src: info.src,
      icon: info.icon
    });
  }
});

// Settings & View Management
let hiddenItems = require("Storage").readJSON("carouselclock.json", 1) || {};
let isManageMode = false;
let items = []; // The active array used by the rendering engine

allItems.forEach(item => {
   item._id = item.isApp ? item.src : item.name;
});

let activeIdx = 0;

// Dynamically rebuild the viewable array based on the current mode
function rebuildItems() {
  let prevActiveItem = items[activeIdx];
  let currentId = prevActiveItem ? prevActiveItem._id : "Date Time";
  
  if (isManageMode) {
    items = allItems;
  } else {
    items = allItems.filter(i => !hiddenItems[i._id] || i._id === "Date Time"); // Never allow hiding the main clock
  }
  
  activeIdx = items.findIndex(i => i._id === currentId);
  
  // If the item we were just looking at got hidden, reset to the clock
  if (activeIdx === -1) {
    if (prevActiveItem && actualPowerState[prevActiveItem.name]) {
      if (prevActiveItem.blur) prevActiveItem.blur();
      if (prevActiveItem.hide) prevActiveItem.hide();
      if (prevActiveItem.removeListener) prevActiveItem.removeListener('redraw', onSensorRedraw);
      actualPowerState[prevActiveItem.name] = false;
    }
    activeIdx = 0;
  }
}
rebuildItems(); // Initial build

let minuteTimeout = null;
let suspendTimer = null;
let manageTimer = null;
let dragActive = false;
let isDrag = false;
let touchStartX = 0;
let touchStartY = 0;

let actualPowerState = {}; 

// Drawing State Managers
let drawQueued = false;
let drawTimeout = null;
let fullRedraw = true;
let centerDirty = true;
let topBarDirty = true;

let lastLockState = null;
let lastActiveIdx = null;
let lastDrawnText = null;
let lastHighlightState = null;

let highlightState = true;
let blinkInterval = null;

function onSensorRedraw() {
  centerDirty = true;
  requestDraw();
}

function updatePower() {
  if (!items || !items.length) return;
  
  items.forEach((item, idx) => {
    let shouldBeOn = (idx === activeIdx);
    
    // Apps have no power state to manage, skip them
    if (item.isApp) return; 
    
    if (shouldBeOn && !actualPowerState[item.name]) {
      if (item.show) item.show();
      if (item.focus) item.focus(); 
      if (item.on) item.on('redraw', onSensorRedraw); // Strict event execution
      actualPowerState[item.name] = true;
    } else if (!shouldBeOn && actualPowerState[item.name]) {
      if (item.blur) item.blur(); 
      if (item.hide) item.hide();
      if (item.removeListener) item.removeListener('redraw', onSensorRedraw);
      actualPowerState[item.name] = false;
    }
  });
}

function manageBlink() {
  if (!Bangle.isLocked()) {
    if (!blinkInterval) {
      highlightState = true;
      blinkInterval = setInterval(() => {
        highlightState = !highlightState;
        topBarDirty = true;
        requestDraw();
      }, 500);
    }
  } else {
    if (blinkInterval) {
      clearInterval(blinkInterval);
      blinkInterval = null;
    }
    highlightState = true;
    topBarDirty = true;
  }
}

// Batched SPI Transfer Entry Point
function requestDraw() {
  if (!drawQueued) {
    drawQueued = true;
    drawTimeout = setTimeout(doDraw, 0); 
  }
}

function doDraw() {
  drawQueued = false;
  drawTimeout = null;
  if (!items.length) return;
  
  let isLocked = Bangle.isLocked();
  let activeItem = items[activeIdx];
  let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
  let showTopBar = !isClock;
  
  let valText = "";
  let activeInfo = null;
  if (!activeItem.isApp && activeItem.get) {
    activeInfo = activeItem.get();
    valText = (activeInfo.text || "").toString();
  }

  // 1. State-Diffing: Abort instantly if no UI variables changed
  let stateChanged = (valText !== lastDrawnText) || (activeIdx !== lastActiveIdx) || (isLocked !== lastLockState) || (highlightState !== lastHighlightState);
  
  if (!stateChanged && !fullRedraw && !topBarDirty && !centerDirty) {
    scheduleNextMinute();
    return;
  }
  
  let forceFull = fullRedraw || (isLocked !== lastLockState) || (activeIdx !== lastActiveIdx);

  g.reset();

  if (forceFull) {
    g.clearRect(0, 0, w, h); // Full screen clear (Native)
    drawTopBar(false);
    drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
  } else {
    // 2. Clipping Regions: Only redraw the dirty screen sectors
    if (topBarDirty || (highlightState !== lastHighlightState)) {
      
      // GRANULAR CLIPPING: Check if ONLY the blink state changed
      let onlyCenter = !topBarDirty && (highlightState !== lastHighlightState);
      if (onlyCenter) {
        let cx = 2 * itemW;
        g.setClipRect(cx, 0, cx + itemW, listH); // Clip to center slot only
      } else {
        g.setClipRect(0, 0, w, listH); // Clip to full bar
      }
      
      drawTopBar(onlyCenter);
    }
    
    if (centerDirty || valText !== lastDrawnText) {
      g.setClipRect(0, listH + 1, w, h);
      g.clearRect(0, listH + 1, w, h);
      drawCenter(activeItem, activeInfo, valText, isClock, showTopBar);
    }
  }

  // Restore clip to full screen
  g.setClipRect(0, 0, w, h);

  // Cache state for next frame
  lastLockState = isLocked;
  lastActiveIdx = activeIdx;
  lastDrawnText = valText;
  lastHighlightState = highlightState;
  
  fullRedraw = false;
  topBarDirty = false;
  centerDirty = false;
  
  scheduleNextMinute();
}

function drawTopBar(onlyCenter) {
  // Only clear the full background if we are drawing the full bar
  if (!onlyCenter) {
    g.setColor(g.theme.bg2).fillRect(0, 0, w, listH);
  }
  
  // Constrain the loop to just the center icon (0) if onlyCenter is true
  let startI = onlyCenter ? 0 : -2;
  let endI = onlyCenter ? 0 : 2;
  
  for (let i = startI; i <= endI; i++) {
    let idx = (((activeIdx + i) % items.length) + items.length) % items.length;
    let x = (i + 2) * itemW;
    let item = items[idx];
    
    let isHighlighted = (i === 0); 
    if (isHighlighted && !highlightState) {
      isHighlighted = false;
    }
    
    g.setColor(isHighlighted ? g.theme.bgH : g.theme.bg2).fillRect(x, 0, x + itemW, listH);
    
    let fgCol = isHighlighted ? g.theme.fgH : g.theme.fg;
    g.setColor(fgCol);
    
    // Zero-RAM Flash Reads for Media
    if (item.isApp) {
      if (item.icon) {
        let img = require("Storage").read(item.icon);
        if (img) g.drawImage(img, x + (itemW / 2) - 12, (listH / 2) - 12, {scale: 0.5});
      } else {
        g.setFont("Vector", 11).setFontAlign(0,0).drawString(item.name.substring(0,4), x + (itemW / 2), listH / 2);
      }
    } else {
      let info = item.get ? item.get() : null;
      let customColor = item.color || (info && info.color);
      
      if (info && info.img) {
        if (customColor) g.setColor(customColor); // Apply custom color
        g.drawImage(info.img, x + (itemW / 2) - 12, (listH / 2) - 12); 
        if (customColor) g.setColor(fgCol); // Reset color back to default
      } else {
         if (customColor) g.setColor(customColor);
         g.setFont("Vector", 11).setFontAlign(0,0).drawString(item.name.substring(0,4), x + (itemW / 2), listH / 2);
         if (customColor) g.setColor(fgCol); 
      }
    }
  }
  
  g.setColor(g.theme.fg);
  // Only redraw the center portion of the divider line if clipping
  if (onlyCenter) {
    let cx = 2 * itemW;
    g.drawLine(cx, listH, cx + itemW, listH);
  } else {
    g.drawLine(0, listH, w, listH);
  }
}

function drawCenter(activeItem, activeInfo, valText, isClock, showTopBar) {
  let topSpace = showTopBar ? 30 : 0;
  let cx = w / 2;
  
  g.setColor(g.theme.fg);

  if (showTopBar) {
    let d = new Date();
    let h_str = d.getHours().toString().padStart(2, '0');
    let m_str = d.getMinutes().toString().padStart(2, '0');
    
    g.setFont("Vector", 20).setFontAlign(0, -1);
    let titleStr = isManageMode ? "MANAGE" : activeItem.name;
    g.drawString(h_str + ":" + m_str + "  " + titleStr, cx, listH + 5);
    g.drawLine(5, listH + 30, w - 5, listH + 30); 
  }

  if (isClock) {
    let d = new Date();
    let h_str = d.getHours().toString().padStart(2, '0');
    let m_str = d.getMinutes().toString().padStart(2, '0');
    let timeStr = h_str + ":" + m_str;
    
    let days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let dateStr = days[d.getDay()] + " " + d.getDate() + " " + months[d.getMonth()];
    
    // ---- ENHANCED ALARM LOGIC ----
    let alarmStr = "No Alarm";
    let activeAlarms = [];
    
    let hasNativeAPI = false;
    try {
      let schedModName = "sc" + "hed";
      let schedMod = require(schedModName);
      if (schedMod && schedMod.getActiveAlarms) {
        activeAlarms = schedMod.getActiveAlarms();
        hasNativeAPI = true;
      }
    } catch(e) {}

    // 2. Fallback parser if API isn't present
    if (!hasNativeAPI) {
      let sched = require("Storage").readJSON("sched.json", 1);
      if (sched) {
        let currentMs = (d.getHours() * 3600000) + (d.getMinutes() * 60000) + (d.getSeconds() * 1000);
        let validAlarms = sched.filter(a => a.on && a.last !== d.getDate());
        
        validAlarms.forEach(a => {
          let timeUntil = a.t - currentMs;
          if (timeUntil < 0) timeUntil += 86400000; // Passed today, will ring tomorrow
          a.timeUntil = timeUntil;
        });
        
        // Sort strictly by how soon the alarm will go off
        validAlarms.sort((a,b) => a.timeUntil - b.timeUntil);
        activeAlarms = validAlarms;
      }
    }
    
    // 3. Format string
    if (activeAlarms.length > 0) {
      let a = activeAlarms[0];
      let ah = Math.floor(a.t / 3600000).toString().padStart(2, '0');
      let am = Math.floor((a.t % 3600000) / 60000).toString().padStart(2, '0');
      let typeStr = (a.id && a.id.indexOf("timer") !== -1) ? "Timer: " : "Alarm: ";
      alarmStr = typeStr + ah + ":" + am;
    }
    // ------------------------------
    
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
      let img = require("Storage").read(activeItem.icon); // Direct flash read
      if (img) g.drawImage(img, cx - 48, centerY - 48, {scale: 2}); 
    } else {
      g.setFont("Vector", 20).setFontAlign(0, 0).drawString("No Icon", cx, centerY);
    }
    
  } else if (typeof activeItem.draw === 'function') {
    let drawY = listH + topSpace + 1;
    let drawH = h - drawY;
    
    g.setColor(g.theme.fg);
    g.setBgColor(g.theme.bg);
    activeItem.draw(0, drawY, w, drawH);
    
  } else {
    let lines = valText.split(" ");
    let maxLen = lines.reduce(function(max, l) { return Math.max(max, l.length); }, 1);
    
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
      let v = activeInfo.v;
      let range = max - min;
      
      if (range > 0) {
        let pct = Math.max(0, Math.min(1, (v - min) / range));
        let barW = w - 40;
        let barY = h - 12; 
        
        let customColor = activeItem.color || (activeInfo && activeInfo.color) || g.theme.fgH;
        
        g.setColor(g.theme.fg2).drawRect(20, barY, 20 + barW, barY + 6);
        g.setColor(customColor).fillRect(20, barY, 20 + (barW * pct), barY + 6); // Apply custom color to progress bar fill
      }
    }
  }

  // --- MANAGE MODE OVERLAY (LARGE RED CROSS) ---
  if (isManageMode && hiddenItems[activeItem._id]) {
    g.setColor("#f00"); // Pure Red
    let availableH = h - listH - topSpace;
    let cy = listH + topSpace + (availableH / 2);
    let sz = 40; // 80px wide/tall cross
    
    for(let o = -2; o <= 2; o++) {
      g.drawLine(cx - sz + o, cy - sz, cx + sz + o, cy + sz);
      g.drawLine(cx - sz + o, cy + sz, cx + sz + o, cy - sz);
    }
    g.setColor(g.theme.fg); // Restore to default
  }
}

function scheduleNextMinute() {
  if (minuteTimeout) clearTimeout(minuteTimeout);
  
  let activeItem = items[activeIdx];
  let isClock = (activeItem.name === "Date Time" || activeItem.name === "Time");
  let showTopBar = !isClock;

  if (isClock || showTopBar) {
    let msToNextMin = 60000 - (Date.now() % 60000);
    minuteTimeout = setTimeout(() => {
      centerDirty = true;
      if (showTopBar) topBarDirty = true;
      requestDraw();
    }, msToNextMin);
  }
}

function resetToTop() {
  if (!items.length) return;
  activeIdx = 0;
  updatePower();
  fullRedraw = true;
  requestDraw();
}

function handleTap(x, y) {
  if (!items.length || Bangle.isLocked()) return; 
  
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
      load(activeItem.src);
    } else if (typeof activeItem.run === 'function') {
      activeItem.run();
      Bangle.buzz(20);
      centerDirty = true; 
      requestDraw();
    } else if (activeItem.name.toLowerCase().indexOf("alarm") !== -1 || activeItem.name.toLowerCase().indexOf("sched") !== -1) {
      if (require("Storage").read("sched.app.js")) load("sched.app.js");
    }
  }
}

// --- Named Event Handlers for Fast Load Cleanup ---

function onSwipe(dirX, dirY) {
  if (!items.length || Bangle.isLocked()) return;
  
  if (dirX === 1 || dirX === -1) { 
    // Navigation
    if (dirX === -1) { 
      activeIdx = (activeIdx + 1) % items.length;
    } else { 
      activeIdx = (((activeIdx - 1) % items.length) + items.length) % items.length;
    }
    Bangle.buzz(20);
    updatePower();
    highlightState = true;
    fullRedraw = true;
    requestDraw();
    
  } else if (dirY === 1 || dirY === -1) {
    // Hide/Unhide Toggle via vertical swipe in manage mode
    let activeItem = items[activeIdx];
    if (isManageMode && activeItem._id !== "Date Time") {
      if (hiddenItems[activeItem._id]) {
        delete hiddenItems[activeItem._id];
      } else {
        hiddenItems[activeItem._id] = true;
      }
      require("Storage").writeJSON("carouselclock.json", hiddenItems);
      Bangle.buzz(40);
      fullRedraw = true;
      requestDraw();
    }
  }
}

function onDrag(e) {
  if (e.b === 1) {
    if (!dragActive) {
      dragActive = true;
      isDrag = false;
      touchStartX = e.x;
      touchStartY = e.y;
      
      // 6-Second Hold Trigger
      let activeItem = items[activeIdx];
      if (activeItem._id === "Date Time" || isManageMode) {
        manageTimer = setTimeout(() => {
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
    
    let dx = Math.abs(e.x - touchStartX);
    let dy = Math.abs(e.y - touchStartY);
    if (dx > 10 || dy > 10) {
      isDrag = true; 
      if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
    }
    
  } else if (e.b === 0) {
    dragActive = false;
    if (manageTimer) { clearTimeout(manageTimer); manageTimer = null; }
    
    let dx = Math.abs(e.x - touchStartX);
    let dy = Math.abs(e.y - touchStartY);
    if (dx > 10 || dy > 10) isDrag = true;
    
    if (!isDrag) {
      handleTap(e.x, e.y);
    }
  }
}

function onLock(isLocked) {
  if (isLocked) {
    // Safety exit: Drop out of manage mode on lock so the user isn't trapped
    if (isManageMode) {
      isManageMode = false;
      rebuildItems();
    }
    if (suspendTimer) clearTimeout(suspendTimer);
    suspendTimer = setTimeout(() => {
      if (activeIdx !== 0) resetToTop();
    }, 5 * 60 * 1000); 
  } else {
    if (suspendTimer) clearTimeout(suspendTimer);
  }
  
  manageBlink();
  requestDraw(); 
}

function onLcdPower(on) {
  if (on) {
    centerDirty = true;
    topBarDirty = true;
    requestDraw(); 
  } else {
    if (minuteTimeout) clearTimeout(minuteTimeout);
    minuteTimeout = null;
  }
}

// Bind the named functions to the hardware events
Bangle.on('swipe', onSwipe);
Bangle.on('drag', onDrag);
Bangle.on('lock', onLock);
Bangle.on('lcdPower', onLcdPower);

g.clear();
Bangle.setUI({
  mode: "clock",
  remove: function() {
    // 1. Clear all active loops and timeouts
    if (drawTimeout) clearTimeout(drawTimeout);
    if (minuteTimeout) clearTimeout(minuteTimeout);
    if (suspendTimer) clearTimeout(suspendTimer);
    if (manageTimer) clearTimeout(manageTimer);
    if (blinkInterval) clearInterval(blinkInterval);
    
    // 2. Deregister all hardware event listeners to allow clean Fast Loading
    Bangle.removeListener('swipe', onSwipe);
    Bangle.removeListener('drag', onDrag);
    Bangle.removeListener('lock', onLock);
    Bangle.removeListener('lcdPower', onLcdPower);
    
    // 3. Shut down sensor modules
    items.forEach(i => {
      if (i.hide && actualPowerState[i.name]) {
        if (i.blur) i.blur();
        i.hide();
        if (i.removeListener) i.removeListener('redraw', onSensorRedraw);
        actualPowerState[i.name] = false;
      }
    });
  }
});

updatePower(); 
manageBlink();
requestDraw();
