(() => {
  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");

  // HUD elements
  const elFlowRate = document.getElementById("flowRate");
  const elTotalStore = document.getElementById("totalStore");
  const elCarFill = document.getElementById("carFill");
  const elMarbleCount = document.getElementById("marbleCount");
  const phaseDots = Array.from(document.querySelectorAll(".phase-dot"));
  const elGoalProgress = document.getElementById("goalProgress");
  const elDispatched = document.getElementById("dispatched");
  const btnPause = document.getElementById("btnPause");
  const liftSpeedInput = document.getElementById("liftSpeed");
  const speedLabel = document.getElementById("speedLabel");
  const gateBtns = Array.from(document.querySelectorAll(".gate-btn"));
  const valveBtns = Array.from(document.querySelectorAll(".valve-btn"));
  const btnDispatch = document.getElementById("btnDispatch");
  const btnRefill = document.getElementById("btnRefill");
  const btnRestart = document.getElementById("btnRestart");
  const btnMute = document.getElementById("btnMute");
  const victoryModal = document.getElementById("victoryModal");
  const btnPlayAgain = document.getElementById("btnPlayAgain");
  const elFinalMarbles = document.getElementById("finalMarbles");
  const elFinalHoppers = document.getElementById("finalHoppers");
  const elFinalCars = document.getElementById("finalCars");
  const elFinalScore = document.getElementById("finalScore");

  // Audio (lazy Web Audio API)
  let audioCtx = null;
  let muted = false;
  function ensureAudio() {
    if (!audioCtx && !muted) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended" && !muted) {
      audioCtx.resume().catch(() => {});
    }
  }
  function playTone(freq, duration = 0.08, type = "triangle", gainPeak = 0.05) {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
  function playDispatchWhistle() {
    if (muted || !audioCtx) return;
    playTone(520, 0.22, "sine", 0.07);
    setTimeout(() => playTone(660, 0.34, "sine", 0.07), 160);
  }

  // Virtual scene coordinates (aspect-preserving letterboxed or scaled fill)
  const VW = 1280;
  const VH = 720;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    scale = Math.min(w / VW, h / VH);
    offsetX = (w - VW * scale) * 0.5;
    offsetY = (h - VH * scale) * 0.5;
  }
  window.addEventListener("resize", resize);
  resize();

  function toVirtual(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - offsetX) / scale,
      y: (clientY - rect.top - offsetY) / scale,
    };
  }

  // Game state
  const state = {
    time: 0,
    paused: false,
    liftSpeed: 1.0,
    beltOffset: 0,
    pitGrain: 180,        // grain waiting in receiving pit
    activeGate: 0,        // 0=A, 1=B, 2=C
    valves: [false, false, false],
    spoutHeld: false,
    dragThimble: null,    // { idx, startY, startPos }
    dragBridge: null,     // { idx, startY, startTilt }
    silos: [
      { id: "A", level: 55, cap: 100, x: 560, w: 96, topY: 225, bottomY: 452, color: "#d9b98b", thimblePos: 0, thimbleAngle: 0 },
      { id: "B", level: 38, cap: 100, x: 690, w: 96, topY: 250, bottomY: 477, color: "#ccb18c", thimblePos: 0, thimbleAngle: 0 },
      { id: "C", level: 72, cap: 100, x: 820, w: 96, topY: 275, bottomY: 502, color: "#c4a379", thimblePos: 0, thimbleAngle: 0 },
    ],
    car: {
      x: 685,
      targetX: 685,
      fill: 0,
      cap: 100,
      leaving: false,
      entering: false,
    },
    dispatched: 0,
    marblesCollected: 0,
    marbleSpawnTimer: 0,
    hoppersCleared: 0,
    victory: false,
    spilled: 0,
    flowRate: 0,
    flowSmooth: 0,
    toast: null,
    player: {
      x: 520,
      y: 606,
      vx: 0,
      vy: 0,
      speed: 240,
      jumpPower: 520,
      gravity: 1280,
      grounded: true,
      coyote: 0,
      dropTimer: 0,
      facing: 1, // 1 = right, -1 = left
      walkPhase: 0,
      moving: false,
    },
  };

  // Solid / one-way terrace platforms aligned with the visual scene
  const platforms = [
    // Ground rail yard (solid floor)
    { x: 0, y: 606, w: VW, oneWay: false },
    // Lower-left grass terrace
    { x: 0, y: 538, w: 254, oneWay: true },
    // Middle-left terrace & receiving pit shed roof
    { x: 0, y: 404, w: 434, oneWay: true },
    { x: 264, y: 472, w: 140, oneWay: true },
    // Middle-right & upper-right terraces
    { x: 946, y: 466, w: 334, oneWay: true },
    { x: 916, y: 316, w: 364, oneWay: true },
    // Upper-left terrace
    { x: 0, y: 266, w: 384, oneWay: true },
    // Silo top ledges (A, B, C)
    { x: 556, y: 225, w: 104, oneWay: true },
    { x: 686, y: 250, w: 104, oneWay: true },
    { x: 816, y: 275, w: 104, oneWay: true },
    // Overhead distributor gallery walkway
    { x: 477, y: 104, w: 474, oneWay: true },
    // Alternate bypass catwalks over clogged auger hoppers
    { x: 36,   y: 204, w: 132, oneWay: true, isBypass: true },
    { x: 140,  y: 342, w: 142, oneWay: true, isBypass: true },
    { x: 860,  y: 540, w: 146, oneWay: true, isBypass: true },
    { x: 1052, y: 254, w: 136, oneWay: true, isBypass: true },
  ];

  // Adjustable narrow bridges between terrace platforms (drag handle or scroll to tilt)
  const bridges = [
    { id: "West",       x1: 376, x2: 560,  baseY: 250, tilt: -22, minTilt: -55, maxTilt: 65 },
    { id: "Mid",        x1: 654, x2: 822,  baseY: 260, tilt: 14,  minTilt: -50, maxTilt: 55 },
    { id: "East",       x1: 914, x2: 1050, baseY: 296, tilt: 20,  minTilt: -55, maxTilt: 60 },
    { id: "Low West",   x1: 248, x2: 422,  baseY: 516, tilt: -16, minTilt: -48, maxTilt: 48 },
    { id: "Low East",   x1: 944, x2: 1128, baseY: 448, tilt: 18,  minTilt: -48, maxTilt: 52 },
  ];

  function bridgeYAt(b, x) {
    const t = (x - b.x1) / (b.x2 - b.x1);
    return b.baseY + (t - 0.5) * b.tilt * 2;
  }

  function bridgeHandle(b) {
    const cx = (b.x1 + b.x2) * 0.5;
    return { x: cx, y: bridgeYAt(b, cx) };
  }

  const keysDown = new Set();

  // Ambient clouds
  const clouds = Array.from({ length: 6 }, (_, i) => ({
    x: i * 240 + Math.random() * 90,
    y: 55 + Math.random() * 95,
    s: 0.7 + Math.random() * 0.7,
    v: 6 + Math.random() * 8,
  }));

  // Wheat stalks along terraces
  const wheat = [];
  const terraceRanges = [
    { x1: 20, x2: 340, y: 268 },
    { x1: 950, x2: 1260, y: 318 },
    { x1: 40, x2: 245, y: 406 },
    { x1: 985, x2: 1260, y: 468 },
    { x1: 25, x2: 215, y: 540 },
  ];
  terraceRanges.forEach((tr) => {
    for (let x = tr.x1; x < tr.x2; x += 9 + Math.random() * 6) {
      wheat.push({
        x,
        y: tr.y,
        h: 16 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
      });
    }
  });

  // Clogged auger hopper obstacles on terraces & yard
  // Each hopper has a target color phase (0=amber, 1=coral, 2=teal);
  // passage is allowed only when the global barrier color phase matches it.
  const hoppers = [
    { x: 100,  y: 266, w: 50, h: 36, clogged: true,  spin: 0, jamTimer: 0,  phaseIdx: 2 },
    { x: 210,  y: 404, w: 54, h: 40, clogged: true,  spin: 0, jamTimer: 0,  phaseIdx: 0 },
    { x: 620,  y: 104, w: 48, h: 34, clogged: true,  spin: 0, jamTimer: 0,  phaseIdx: 1 },
    { x: 930,  y: 606, w: 58, h: 42, clogged: true,  spin: 0, jamTimer: 0,  phaseIdx: 1 },
    { x: 1040, y: 466, w: 52, h: 38, clogged: true,  spin: 0, jamTimer: 0,  phaseIdx: 0 },
    { x: 1120, y: 316, w: 52, h: 38, clogged: false, spin: 0, jamTimer: 12, phaseIdx: 2 },
  ];

  function currentBarrierPhase() {
    return Math.floor(state.time * 1.1) % barrierColors.length;
  }

  function isHopperBlocking(h) {
    return h.clogged && currentBarrierPhase() !== h.phaseIdx;
  }

  function clearHopper(idx) {
    const h = hoppers[idx];
    if (!h || !h.clogged) return;
    h.clogged = false;
    h.jamTimer = 18 + Math.random() * 12;
    state.hoppersCleared += 1;
    spawnDust(h.x, h.y - h.h * 0.6, 10);
    for (let i = 0; i < 10; i++) {
      spawnGrain(h.x + (Math.random() - 0.5) * 16, h.y - h.h + 4, (Math.random() - 0.5) * 80, -80 - Math.random() * 50, h.y, -1, false);
    }
    playTone(440, 0.08, "triangle", 0.05);
    setTimeout(() => playTone(580, 0.12, "sine", 0.05), 70);
    showToast("Auger hopper unclogged!", "#8fe394");
  }

  // Moving hazard shuttles patrolling terraces & yard
  const hazards = [
    { x: 180, y: 404, minX: 46,  maxX: 370, vx: 115, r: 15, spin: 0 },
    { x: 520, y: 606, minX: 390, maxX: 860, vx: 150, r: 16, spin: 0 },
    { x: 1090, y: 316, minX: 950, maxX: 1244, vx: -125, r: 14, spin: 0 },
  ];

  // Final marble delivery target bin on the bottom-right terrace
  const deliveryTarget = { x: 1135, y: 606, w: 76, h: 44, pulse: 0 };

  // Victory confetti particles
  const confetti = [];
  function spawnConfettiBurst(x, y, count = 48) {
    const colors = ["#f5c451", "#5ab0b5", "#e85a3c", "#8fe394", "#fff3c4"];
    for (let i = 0; i < count; i++) {
      confetti.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 380,
        vy: -160 - Math.random() * 280,
        size: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 0,
        maxLife: 2.2 + Math.random() * 1.4,
      });
    }
  }

  // Falling grain particles & dust puffs
  const grains = [];
  const dust = [];

  // Rolling collectible marbles
  const marbles = [];
  const marblePalettes = [
    { base: "#f5c451", hi: "#fff3c4", rim: "#9a6b14" }, // golden brass
    { base: "#5ab0b5", hi: "#d4f7f7", rim: "#215a60" }, // verdigris teal
    { base: "#df6e4a", hi: "#ffd9c8", rim: "#7c2c16" }, // terracotta ruby
    { base: "#86c86e", hi: "#e2ffd6", rim: "#2f6b24" }, // harvest jade
  ];

  function spawnMarble(x, y, vx = 0) {
    if (marbles.length >= 16) return;
    const pal = marblePalettes[Math.floor(Math.random() * marblePalettes.length)];
    marbles.push({
      x,
      y,
      vx: vx || (Math.random() > 0.5 ? 1 : -1) * (48 + Math.random() * 68),
      vy: -60 - Math.random() * 50,
      r: 9,
      angle: Math.random() * Math.PI * 2,
      pal,
      life: 0,
    });
  }

  // Seed initial rolling marbles across terraces
  spawnMarble(140, 240, 62);
  spawnMarble(1060, 290, -58);
  spawnMarble(610, 84, 72);
  spawnMarble(260, 380, 55);

  function spawnGrain(x, y, vx, vy, targetY, siloIdx = -1, fromValve = false) {
    if (grains.length > 520) return;
    grains.push({
      x,
      y,
      vx,
      vy,
      r: 2 + Math.random() * 1.4,
      targetY,
      siloIdx,
      fromValve,
      color: Math.random() > 0.4 ? "#f0b949" : "#dca033",
    });
  }

  function spawnDust(x, y, count = 3) {
    for (let i = 0; i < count; i++) {
      if (dust.length > 140) return;
      dust.push({
        x: x + (Math.random() - 0.5) * 18,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 28,
        vy: -14 - Math.random() * 24,
        r: 4 + Math.random() * 6,
        alpha: 0.45,
        life: 0,
        maxLife: 0.7 + Math.random() * 0.6,
      });
    }
  }

  function showToast(text, color = "#f6c96c") {
    state.toast = { text, color, timer: 2.2 };
  }

  // Hitboxes for canvas click interactions
  const gateHitboxes = state.silos.map((s, i) => ({
    i,
    x: s.x + s.w / 2 - 22,
    y: 165,
    w: 44,
    h: 34,
  }));
  const valveHitboxes = state.silos.map((s, i) => ({
    i,
    x: s.x + s.w / 2 - 24,
    y: s.bottomY + 2,
    w: 48,
    h: 30,
  }));
  const thimbleHitboxes = state.silos.map((s, i) => ({
    i,
    x: s.x + s.w / 2 + 24,
    y: s.bottomY + 2,
    w: 44,
    h: 28,
  }));

  function syncButtons() {
    gateBtns.forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.silo) === state.activeGate);
    });
    valveBtns.forEach((b) => {
      const idx = Number(b.dataset.valve);
      b.classList.toggle("valve-open", state.valves[idx]);
    });
    btnPause.textContent = state.paused ? "▶" : "⏸";
    speedLabel.textContent = `${state.liftSpeed.toFixed(1)}×`;
    btnMute.textContent = muted ? "🔇" : "🔊";
  }

  function setGate(idx) {
    ensureAudio();
    state.activeGate = idx;
    playTone(280 + idx * 55, 0.07, "square", 0.03);
    syncButtons();
  }

  function toggleValve(idx) {
    ensureAudio();
    state.valves[idx] = !state.valves[idx];
    playTone(state.valves[idx] ? 360 : 210, 0.07, "triangle", 0.04);
    syncButtons();
  }

  function dispatchCar() {
    ensureAudio();
    if (state.car.leaving || state.car.entering) return;
    if (state.car.fill < 10) {
      showToast("Fill the railcar before dispatching!", "#e69a5c");
      return;
    }
    const pct = Math.round(state.car.fill);
    state.dispatched += 1;
    state.car.leaving = true;
    state.car.targetX = 1480;
    playDispatchWhistle();
    spawnDust(state.car.x - 40, 610, 12);
    if (pct >= 88 && pct <= 100) {
      showToast(`Perfect load (${pct}%)! Car #${state.dispatched} dispatched`, "#8fe394");
    } else if (pct > 100) {
      showToast(`Overfilled (${pct}%)! Watch the micrometer dial`, "#f08c6e");
    } else {
      showToast(`Car #${state.dispatched} dispatched (${pct}%)`, "#f6c96c");
    }
  }

  function refillPit() {
    ensureAudio();
    state.pitGrain = Math.min(260, state.pitGrain + 120);
    spawnDust(345, 530, 10);
    playTone(190, 0.14, "sawtooth", 0.035);
    showToast("Fresh harvest delivered to receiving pit!", "#f6c96c");
  }

  // Controls events
  btnPause.addEventListener("click", () => {
    ensureAudio();
    state.paused = !state.paused;
    syncButtons();
  });
  liftSpeedInput.addEventListener("input", () => {
    state.liftSpeed = parseFloat(liftSpeedInput.value);
    syncButtons();
  });
  gateBtns.forEach((b) =>
    b.addEventListener("click", () => setGate(Number(b.dataset.silo)))
  );
  valveBtns.forEach((b) =>
    b.addEventListener("click", () => toggleValve(Number(b.dataset.valve)))
  );
  btnDispatch.addEventListener("click", dispatchCar);
  btnRefill.addEventListener("click", refillPit);
  btnRestart.addEventListener("click", resetLevel);
  btnPlayAgain.addEventListener("click", resetLevel);
  btnMute.addEventListener("click", () => {
    muted = !muted;
    syncButtons();
  });

  // Canvas clicks
  canvas.addEventListener("pointerdown", (e) => {
    ensureAudio();
    const p = toVirtual(e.clientX, e.clientY);
    for (const hb of gateHitboxes) {
      if (p.x >= hb.x && p.x <= hb.x + hb.w && p.y >= hb.y && p.y <= hb.y + hb.h) {
        setGate(hb.i);
        return;
      }
    }
    for (const hb of valveHitboxes) {
      if (p.x >= hb.x && p.x <= hb.x + hb.w && p.y >= hb.y && p.y <= hb.y + hb.h) {
        toggleValve(hb.i);
        return;
      }
    }
    for (const hb of thimbleHitboxes) {
      if (p.x >= hb.x && p.x <= hb.x + hb.w && p.y >= hb.y && p.y <= hb.y + hb.h) {
        const s = state.silos[hb.i];
        state.dragThimble = { idx: hb.i, startY: p.y, startX: p.x, startPos: s.thimblePos };
        canvas.setPointerCapture?.(e.pointerId);
        return;
      }
    }
    for (let i = 0; i < bridges.length; i++) {
      const h = bridgeHandle(bridges[i]);
      if (Math.hypot(p.x - h.x, p.y - h.y) <= 18) {
        state.dragBridge = { idx: i, startY: p.y, startTilt: bridges[i].tilt };
        canvas.setPointerCapture?.(e.pointerId);
        return;
      }
    }
    for (let i = 0; i < hoppers.length; i++) {
      const h = hoppers[i];
      if (p.x >= h.x - h.w * 0.6 && p.x <= h.x + h.w * 0.6 && p.y >= h.y - h.h - 16 && p.y <= h.y + 4) {
        if (h.clogged) {
          clearHopper(i);
          return;
        }
      }
    }
    // Clicking the railcar dispatches if ready
    if (p.x >= state.car.x - 105 && p.x <= state.car.x + 105 && p.y >= 540 && p.y <= 622) {
      dispatchCar();
    }
    // Clicking the receiving pit drops a harvest boost
    if (p.x >= 260 && p.x <= 410 && p.y >= 515 && p.y <= 590) {
      refillPit();
    }
  });

  // Drag to rotate screw-thimbles or adjust narrow bridges
  canvas.addEventListener("pointermove", (e) => {
    const p = toVirtual(e.clientX, e.clientY);
    if (state.dragBridge) {
      const { idx, startY, startTilt } = state.dragBridge;
      const b = bridges[idx];
      b.tilt = Math.max(b.minTilt, Math.min(b.maxTilt, startTilt + (p.y - startY) * 0.9));
      return;
    }
    if (!state.dragThimble) return;
    const { idx, startY, startX, startPos } = state.dragThimble;
    const delta = ((startY - p.y) + (p.x - startX) * 0.8) / 90;
    const nextPos = Math.max(0, Math.min(1, startPos + delta));
    const s = state.silos[idx];
    const diff = nextPos - s.thimblePos;
    s.thimblePos = nextPos;
    s.thimbleAngle += diff * Math.PI * 6;
    state.valves[idx] = nextPos > 0.04;
    syncButtons();
  });

  function endThimbleDrag() {
    state.dragThimble = null;
    state.dragBridge = null;
  }
  canvas.addEventListener("pointerup", endThimbleDrag);
  canvas.addEventListener("pointercancel", endThimbleDrag);

  // Scroll wheel over a screw-thimble to fine-rotate it
  canvas.addEventListener("wheel", (e) => {
    const p = toVirtual(e.clientX, e.clientY);
    for (const hb of thimbleHitboxes) {
      if (p.x >= hb.x && p.x <= hb.x + hb.w && p.y >= hb.y && p.y <= hb.y + hb.h) {
        e.preventDefault();
        ensureAudio();
        const s = state.silos[hb.i];
        const step = e.deltaY < 0 ? 0.1 : -0.1;
        const nextPos = Math.max(0, Math.min(1, s.thimblePos + step));
        s.thimbleAngle += (nextPos - s.thimblePos) * Math.PI * 6;
        s.thimblePos = nextPos;
        state.valves[hb.i] = nextPos > 0.04;
        playTone(300 + nextPos * 240, 0.035, "triangle", 0.025);
        syncButtons();
        return;
      }
    }
  }, { passive: false });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) {
      e.preventDefault();
    }
    keysDown.add(k);
    if (e.repeat) return;
    if (k === "1") setGate(0);
    else if (k === "2") setGate(1);
    else if (k === "3") setGate(2);
    else if (k === "z") toggleValve(0);
    else if (k === "x") toggleValve(1);
    else if (k === "c") toggleValve(2);
    else if (k === "p") {
      state.paused = !state.paused;
      syncButtons();
    } else if (k === "enter") {
      dispatchCar();
    } else if (k === "r") {
      resetLevel();
    } else if (k === "f") {
      const pl = state.player;
      for (let i = 0; i < hoppers.length; i++) {
        const h = hoppers[i];
        if (h.clogged && Math.hypot(pl.x - h.x, pl.y - h.y) < 75) {
          clearHopper(i);
          break;
        }
      }
    } else if (k === "w" || k === "arrowup" || k === " ") {
      triggerJump();
    } else if (k === "s" || k === "arrowdown") {
      if (state.player.grounded && state.player.y < 605) {
        state.player.dropTimer = 0.22;
        state.player.grounded = false;
        state.player.vy = 60;
      }
    }
  });
  window.addEventListener("keyup", (e) => {
    const k = e.key.toLowerCase();
    keysDown.delete(k);
  });

  function resetLevel() {
    state.marblesCollected = 0;
    state.dispatched = 0;
    state.hoppersCleared = 0;
    state.victory = false;
    state.car.fill = 0;
    state.car.x = 685;
    state.car.leaving = false;
    state.car.entering = false;
    state.pitGrain = 180;
    state.player.x = 520;
    state.player.y = 606;
    state.player.vx = 0;
    state.player.vy = 0;
    hoppers.forEach((h, i) => {
      h.clogged = i < 3;
      h.jamTimer = 12;
    });
    marbles.length = 0;
    confetti.length = 0;
    victoryModal.classList.add("hidden");
    spawnMarble(bridges[0].x1 + 10, bridgeYAt(bridges[0], bridges[0].x1 + 10) - 12, 130);
    spawnMarble(bridges[1].x1 + 10, bridgeYAt(bridges[1], bridges[1].x1 + 10) - 12, 120);
    spawnMarble(bridges[2].x2 - 10, bridgeYAt(bridges[2], bridges[2].x2 - 10) - 12, -125);
    showToast("Final Level reset! Good luck!", "#f6c96c");
  }

  function triggerJump() {
    const pl = state.player;
    if (pl.grounded || pl.coyote > 0) {
      pl.vy = -pl.jumpPower;
      pl.grounded = false;
      pl.coyote = 0;
      spawnDust(pl.x, pl.y, 4);
      playTone(300, 0.08, "triangle", 0.03);
    }
  }

  // Update simulation
  let lastTs = performance.now();
  function update(dt) {
    state.time += dt;

    // Platformer player movement, jumping, and platform collisions
    const pl = state.player;
    let mx = 0;
    if (keysDown.has("a") || keysDown.has("arrowleft")) mx -= 1;
    if (keysDown.has("d") || keysDown.has("arrowright")) mx += 1;

    pl.vx = mx * pl.speed;
    pl.x = Math.max(20, Math.min(VW - 20, pl.x + pl.vx * dt));
    pl.moving = mx !== 0;
    if (mx !== 0) pl.facing = mx > 0 ? 1 : -1;
    if (pl.moving && pl.grounded) pl.walkPhase += dt * 11;

    if (pl.dropTimer > 0) pl.dropTimer -= dt;
    if (pl.grounded) {
      pl.coyote = 0.12;
    } else if (pl.coyote > 0) {
      pl.coyote -= dt;
    }

    const prevY = pl.y;
    pl.vy += pl.gravity * dt;
    pl.y += pl.vy * dt;
    pl.grounded = false;

    if (pl.vy >= 0) {
      for (const p of platforms) {
        if (p.oneWay && pl.dropTimer > 0) continue;
        const withinX = pl.x >= p.x - 10 && pl.x <= p.x + p.w + 10;
        const crossedTop = prevY <= p.y + 4 && pl.y >= p.y;
        if (withinX && crossedTop) {
          if (pl.vy > 260) spawnDust(pl.x, p.y, 4);
          pl.y = p.y;
          pl.vy = 0;
          pl.grounded = true;
          break;
        }
      }
      if (!pl.grounded && pl.dropTimer <= 0) {
        for (const b of bridges) {
          if (pl.x >= b.x1 - 6 && pl.x <= b.x2 + 6) {
            const by = bridgeYAt(b, Math.max(b.x1, Math.min(b.x2, pl.x)));
            if (prevY <= by + 6 && pl.y >= by - 2) {
              if (pl.vy > 260) spawnDust(pl.x, by, 3);
              pl.y = by;
              pl.vy = 0;
              pl.grounded = true;
              break;
            }
          }
        }
      }
    }

    // Safety floor clamp
    if (pl.y > 606) {
      pl.y = 606;
      pl.vy = 0;
      pl.grounded = true;
    }

    // Move clouds
    clouds.forEach((c) => {
      c.x += c.v * dt;
      if (c.x > VW + 120) c.x = -140;
    });

    if (state.toast) {
      state.toast.timer -= dt;
      if (state.toast.timer <= 0) state.toast = null;
    }

    // Railcar movement
    if (state.car.leaving) {
      state.car.x += 260 * dt;
      if (state.car.x > 1460) {
        state.car.leaving = false;
        state.car.entering = true;
        state.car.x = -220;
        state.car.fill = 0;
        state.car.targetX = 685;
      }
    } else if (state.car.entering) {
      state.car.x += 240 * dt;
      if (state.car.x >= state.car.targetX) {
        state.car.x = state.car.targetX;
        state.car.entering = false;
      }
    }

    let instFlow = 0;

    // Bucket elevator lifting from pit to active silo
    if (!state.paused && state.liftSpeed > 0.01 && state.pitGrain > 0.2) {
      state.beltOffset = (state.beltOffset + state.liftSpeed * 68 * dt) % 36;
      const liftAmt = Math.min(state.pitGrain, state.liftSpeed * 12.5 * dt);
      const targetSilo = state.silos[state.activeGate];
      if (targetSilo.level < targetSilo.cap) {
        const added = Math.min(liftAmt, targetSilo.cap - targetSilo.level);
        state.pitGrain -= added;
        targetSilo.level += added;
        instFlow += added / Math.max(dt, 0.001);

        // Spawn falling grain from distributor into selected silo
        const sx = targetSilo.x + targetSilo.w * 0.5;
        if (Math.random() < Math.min(1, state.liftSpeed * 0.85)) {
          spawnGrain(
            sx + (Math.random() - 0.5) * 12,
            152,
            (Math.random() - 0.5) * 18,
            40 + Math.random() * 40,
            targetSilo.topY + 10,
            state.activeGate,
            false
          );
        }
      }
    }

    // Silo bottom valves pouring into bottom chute -> railcar spout
    const carReady = !state.car.leaving && !state.car.entering;
    state.silos.forEach((s, i) => {
      const isDragging = state.dragThimble && state.dragThimble.idx === i;
      if (!isDragging) {
        const targetThimble = (state.valves[i] || (state.spoutHeld && i === state.activeGate)) ? Math.max(s.thimblePos, state.valves[i] ? (s.thimblePos > 0.04 ? s.thimblePos : 1) : 1) : 0;
        const prev = s.thimblePos;
        s.thimblePos += (targetThimble - s.thimblePos) * Math.min(1, dt * 8);
        s.thimbleAngle += (s.thimblePos - prev) * Math.PI * 6;
      }
      const openAmt = state.spoutHeld && i === state.activeGate ? Math.max(s.thimblePos, 1) : s.thimblePos;
      if (openAmt > 0.04 && s.level > 0.05) {
        const rate = 20 * openAmt * dt;
        const out = Math.min(s.level, rate);
        s.level -= out;
        instFlow += out / Math.max(dt, 0.001);

        const sx = s.x + s.w * 0.5;
        if (Math.random() < 0.9) {
          spawnGrain(
            sx + (Math.random() - 0.5) * 8,
            s.bottomY + 20,
            (Math.random() - 0.5) * 12,
            90,
            carReady ? 545 : 618,
            i,
            true
          );
        }
        if (Math.random() < 0.16) {
          spawnDust(sx, carReady ? 548 : 618, 1);
        }

        if (carReady) {
          if (state.car.fill < 105) {
            state.car.fill += out * 1.15;
          } else {
            state.spilled += out;
          }
        } else {
          state.spilled += out;
        }
      }
    });

    // Smooth flow rate readout
    state.flowSmooth += (instFlow * 2.4 - state.flowSmooth) * Math.min(1, dt * 6);

    // Update clogged auger hopper obstacles
    hoppers.forEach((h) => {
      const blocking = isHopperBlocking(h);
      if (h.clogged) {
        h.spin += Math.sin(state.time * 28) * 0.05; // jammed jitter
        // Only push player out during non-matching color phases
        if (blocking) {
          const dx = pl.x - h.x;
          const dy = (pl.y - 20) - (h.y - h.h * 0.5);
          if (Math.abs(dx) < h.w * 0.52 + 12 && Math.abs(dy) < h.h * 0.6 + 14) {
            pl.x = h.x + (dx >= 0 ? 1 : -1) * (h.w * 0.52 + 12);
          }
        }
      } else {
        h.spin += dt * 5.2;
        h.jamTimer -= dt;
        if (h.jamTimer <= 0) {
          h.clogged = true;
        }
      }
    });

    // Update moving hazards
    hazards.forEach((hz) => {
      hz.x += hz.vx * dt;
      hz.spin += (hz.vx * dt) * 0.12;
      if (hz.x <= hz.minX) {
        hz.x = hz.minX;
        hz.vx = Math.abs(hz.vx);
      } else if (hz.x >= hz.maxX) {
        hz.x = hz.maxX;
        hz.vx = -Math.abs(hz.vx);
      }

      // Check player collision with moving hazard
      const dx = pl.x - hz.x;
      const dy = (pl.y - 22) - (hz.y - hz.r);
      if (dx * dx + dy * dy < (hz.r + 14) * (hz.r + 14)) {
        const push = dx >= 0 ? 1 : -1;
        pl.x = Math.max(24, Math.min(VW - 24, hz.x + push * (hz.r + 22)));
        pl.vy = -260;
        pl.grounded = false;
        spawnDust(hz.x, hz.y - hz.r, 6);
        playTone(150, 0.12, "sawtooth", 0.05);
        showToast("Watch out for moving hazards!", "#e85a3c");
      }
    });

    // Update rolling marbles & player collection
    state.marbleSpawnTimer += dt;
    if (state.marbleSpawnTimer >= 2.1) {
      state.marbleSpawnTimer = 0;
      const spawnPoints = [
        // Feed directly onto the West, Mid, and East calibrated bridges
        { x: bridges[0].x1 + 10, y: bridgeYAt(bridges[0], bridges[0].x1 + 10) - 12, vx: 135 },
        { x: bridges[1].x1 + 10, y: bridgeYAt(bridges[1], bridges[1].x1 + 10) - 12, vx: 125 },
        { x: bridges[2].x2 - 10, y: bridgeYAt(bridges[2], bridges[2].x2 - 10) - 12, vx: -130 },
      ];
      const sp = spawnPoints[Math.floor(Math.random() * spawnPoints.length)];
      spawnMarble(sp.x, sp.y, sp.vx);
    }

    for (let i = marbles.length - 1; i >= 0; i--) {
      const m = marbles[i];
      m.life += dt;
      const prevY = m.y;
      m.vy += 880 * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.angle += (m.vx * dt) / m.r;

      // Wall bounces
      if (m.x < m.r + 6) {
        m.x = m.r + 6;
        m.vx = Math.abs(m.vx) * 0.92;
      } else if (m.x > VW - m.r - 6) {
        m.x = VW - m.r - 6;
        m.vx = -Math.abs(m.vx) * 0.92;
      }

      // Platform collisions & bouncing
      for (const p of platforms) {
        if (m.vy >= 0 && m.x >= p.x && m.x <= p.x + p.w) {
          if (prevY + m.r <= p.y + 6 && m.y + m.r >= p.y) {
            m.y = p.y - m.r;
            if (Math.abs(m.vy) > 95) {
              m.vy = -m.vy * 0.42;
            } else {
              m.vy = 0;
            }
          }
        }
      }

      // Calibrated narrow bridge collisions (marbles stay smoothly seated & roll along slope)
      for (const b of bridges) {
        if (m.x >= b.x1 && m.x <= b.x2) {
          const by = bridgeYAt(b, m.x);
          const onBridge = m.y + m.r >= by - 3 && prevY + m.r <= by + 12;
          if (m.vy >= 0 && onBridge) {
            m.y = by - m.r;
            const slope = (b.tilt * 2) / (b.x2 - b.x1);
            m.vx += slope * 680 * dt;
            // Faster rolling speed cap
            m.vx = Math.max(-340, Math.min(340, m.vx));
            m.vy = 0;
          }
        }
      }

      // Safety floor
      if (m.y + m.r > 606) {
        m.y = 606 - m.r;
        m.vy = Math.abs(m.vy) > 95 ? -m.vy * 0.42 : 0;
      }

      // Keep gentle rolling momentum on ground
      if (Math.abs(m.vx) < 28) {
        m.vx += (m.vx >= 0 ? 1 : -1) * 20 * dt;
      }

      // Block marble movement near clogged auger hoppers during non-matching color phases
      for (const h of hoppers) {
        if (!isHopperBlocking(h)) continue;
        const padX = h.w * 0.5 + m.r + 14;
        const padY = h.h * 0.65 + m.r + 6;
        const dx = m.x - h.x;
        const dy = m.y - (h.y - h.h * 0.5);
        if (Math.abs(dx) < padX && Math.abs(dy) < padY) {
          m.x = h.x + (dx >= 0 ? 1 : -1) * (padX + 1);
          m.vx = 0; // halt marble right beside the clogged hopper
          spawnDust(m.x, m.y, 1);
        }
      }

      // Final marble delivery target bin check
      if (
        Math.abs(m.x - deliveryTarget.x) < deliveryTarget.w * 0.5 &&
        m.y >= deliveryTarget.y - deliveryTarget.h - 10 &&
        m.y <= deliveryTarget.y + 4
      ) {
        state.marblesCollected += 1;
        deliveryTarget.pulse = 1;
        spawnDust(deliveryTarget.x, deliveryTarget.y - deliveryTarget.h, 8);
        playTone(720 + (state.marblesCollected % 5) * 75, 0.12, "sine", 0.06);
        marbles.splice(i, 1);
        continue;
      }

      // Player collection check (circle vs player body)
      const dx = m.x - pl.x;
      const dy = m.y - (pl.y - 26);
      if (dx * dx + dy * dy < 32 * 32) {
        state.marblesCollected += 1;
        spawnDust(m.x, m.y, 6);
        playTone(620 + (state.marblesCollected % 5) * 70, 0.1, "sine", 0.055);
        marbles.splice(i, 1);
      }
    }

    // Update particles
    for (let i = grains.length - 1; i >= 0; i--) {
      const g = grains[i];
      g.vy += 420 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (g.y >= g.targetY) {
        if (g.fromValve && Math.random() < 0.25) spawnDust(g.x, g.targetY, 1);
        grains.splice(i, 1);
      }
    }
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      d.life += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.r += 10 * dt;
      d.alpha = Math.max(0, 0.42 * (1 - d.life / d.maxLife));
      if (d.life >= d.maxLife) dust.splice(i, 1);
    }

    // Update HUD text
    const totalPct =
      (state.silos.reduce((sum, s) => sum + s.level, 0) /
        state.silos.reduce((sum, s) => sum + s.cap, 0)) *
      100;
    elFlowRate.innerHTML = `${state.flowSmooth.toFixed(1)} <small>t/h</small>`;
    elTotalStore.innerHTML = `${Math.round(totalPct)} <small>%</small>`;
    elCarFill.innerHTML = `${Math.min(105, Math.round(state.car.fill))} <small>%</small>`;
    elMarbleCount.textContent = `${state.marblesCollected}`;
    elDispatched.textContent = `${state.dispatched}`;
    const goalMarbles = state.marblesCollected >= 10;
    const goalHoppers = state.hoppersCleared >= 3;
    const goalCars = state.dispatched >= 2;
    const doneCount = (goalMarbles ? 1 : 0) + (goalHoppers ? 1 : 0) + (goalCars ? 1 : 0);
    elGoalProgress.textContent = `${doneCount}/3`;
    if (deliveryTarget.pulse > 0) {
      deliveryTarget.pulse = Math.max(0, deliveryTarget.pulse - dt * 2.5);
    }

    // Update victory confetti
    if (state.victory && Math.random() < 0.08) {
      spawnConfettiBurst(160 + Math.random() * (VW - 320), 120 + Math.random() * 140, 10);
    }
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.life += dt;
      c.vy += 420 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vrot * dt;
      if (c.life >= c.maxLife || c.y > VH + 20) confetti.splice(i, 1);
    }

    if (doneCount === 3 && !state.victory) {
      state.victory = true;
      const totalScore = state.marblesCollected * 100 + state.hoppersCleared * 150 + state.dispatched * 300;
      elFinalMarbles.textContent = `${state.marblesCollected}`;
      elFinalHoppers.textContent = `${state.hoppersCleared}`;
      elFinalCars.textContent = `${state.dispatched}`;
      elFinalScore.textContent = `${totalScore}`;
      victoryModal.classList.remove("hidden");
      playDispatchWhistle();
      spawnConfettiBurst(deliveryTarget.x, deliveryTarget.y - 60, 64);
      spawnConfettiBurst(VW * 0.5, VH * 0.35, 64);
      showToast("FINAL LEVEL COMPLETE! Press R to replay", "#8fe394");
    }
    const activePhase = currentBarrierPhase();
    phaseDots.forEach((dot, i) => {
      dot.classList.toggle("active", i === activePhase);
    });
  }

  // Drawing helpers
  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, "#3a5e7a");
    g.addColorStop(0.32, "#7ca0ab");
    g.addColorStop(0.58, "#e6be83");
    g.addColorStop(0.82, "#f0cf99");
    g.addColorStop(1, "#c89659");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);

    // Warm sun disc
    const sunGrad = ctx.createRadialGradient(1040, 145, 16, 1040, 145, 155);
    sunGrad.addColorStop(0, "rgba(255, 245, 200, 0.95)");
    sunGrad.addColorStop(0.35, "rgba(255, 215, 130, 0.45)");
    sunGrad.addColorStop(1, "rgba(255, 190, 100, 0)");
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(1040, 145, 155, 0, Math.PI * 2);
    ctx.fill();

    // Clouds
    ctx.fillStyle = "rgba(255, 246, 228, 0.55)";
    clouds.forEach((c) => {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(c.s, c.s);
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.arc(26, -8, 32, 0, Math.PI * 2);
      ctx.arc(58, -2, 24, 0, Math.PI * 2);
      ctx.arc(24, 8, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // Distant rolling hills
    ctx.fillStyle = "#8a9b78";
    ctx.beginPath();
    ctx.moveTo(0, 320);
    ctx.quadraticCurveTo(220, 210, 480, 270);
    ctx.quadraticCurveTo(790, 180, 1040, 250);
    ctx.quadraticCurveTo(1180, 220, VW, 260);
    ctx.lineTo(VW, VH);
    ctx.lineTo(0, VH);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#b99c62";
    ctx.beginPath();
    ctx.moveTo(0, 360);
    ctx.quadraticCurveTo(320, 260, 620, 325);
    ctx.quadraticCurveTo(940, 265, VW, 340);
    ctx.lineTo(VW, VH);
    ctx.lineTo(0, VH);
    ctx.closePath();
    ctx.fill();
  }

  function drawTerraceBlock(x, y, w, h, stoneColor, grassColor) {
    // Stone retaining wall
    ctx.fillStyle = stoneColor;
    ctx.fillRect(x, y, w, h);

    // Subtle stone courses
    ctx.strokeStyle = "rgba(40, 28, 18, 0.28)";
    ctx.lineWidth = 1.5;
    for (let row = y + 18; row < y + h; row += 18) {
      ctx.beginPath();
      ctx.moveTo(x, row);
      ctx.lineTo(x + w, row);
      ctx.stroke();
      const offset = ((row - y) / 18) % 2 === 0 ? 0 : 22;
      for (let col = x + offset; col < x + w; col += 44) {
        ctx.beginPath();
        ctx.moveTo(col, row - 18);
        ctx.lineTo(col, row);
        ctx.stroke();
      }
    }

    // Top grass lip
    ctx.fillStyle = grassColor;
    ctx.fillRect(x - 4, y - 8, w + 8, 12);
    ctx.fillStyle = "rgba(255, 240, 180, 0.25)";
    ctx.fillRect(x - 4, y - 8, w + 8, 4);
  }

  function drawTerraces() {
    // Upper terrace (left & right wings)
    drawTerraceBlock(0, 274, 380, 140, "#8f7d67", "#7fa059");
    drawTerraceBlock(920, 324, 360, 150, "#8a7660", "#769752");

    // Middle terrace
    drawTerraceBlock(0, 412, 430, 136, "#786653", "#6e8f4b");
    drawTerraceBlock(950, 474, 330, 140, "#75634f", "#6a8a47");

    // Silo stepped foundation terrace
    drawTerraceBlock(440, 452, 515, 160, "#685847", "#7b8c52");

    // Bottom rail yard terrace
    ctx.fillStyle = "#5c4d3e";
    ctx.fillRect(0, 610, VW, VH - 610);
    ctx.fillStyle = "#8a7b68";
    ctx.fillRect(0, 606, VW, 10);

    // Lower grass strip on left
    drawTerraceBlock(0, 546, 250, 64, "#675746", "#648244");

    // Swaying wheat stalks
    ctx.lineWidth = 2;
    wheat.forEach((s) => {
      const sway = Math.sin(state.time * 2.1 + s.phase) * 4;
      ctx.strokeStyle = "#e3b549";
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.quadraticCurveTo(s.x + sway * 0.4, s.y - s.h * 0.5, s.x + sway, s.y - s.h);
      ctx.stroke();
      ctx.fillStyle = "#f4cd68";
      ctx.beginPath();
      ctx.ellipse(s.x + sway, s.y - s.h, 2.5, 5, 0.25, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawBypassCatwalks() {
    platforms.forEach((p) => {
      if (!p.isBypass) return;
      ctx.save();
      // Slim steel support struts down to the terrace
      ctx.strokeStyle = "rgba(70, 74, 78, 0.72)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(p.x + 12, p.y + 4);
      ctx.lineTo(p.x + 12, p.y + 62);
      ctx.moveTo(p.x + p.w - 12, p.y + 4);
      ctx.lineTo(p.x + p.w - 12, p.y + 62);
      ctx.stroke();

      // Timber bypass deck
      ctx.fillStyle = "#8a6239";
      ctx.strokeStyle = "#332212";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y - 3, p.w, 8, 3);
      ctx.fill();
      ctx.stroke();

      // Subtle highlight lip
      ctx.fillStyle = "#e3c088";
      ctx.fillRect(p.x + 3, p.y - 2, p.w - 6, 2);

      // Tiny bypass arrow label
      ctx.fillStyle = "rgba(255, 240, 200, 0.75)";
      ctx.font = "bold 9px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("BYPASS ⇄", p.x + p.w * 0.5, p.y - 8);
      ctx.restore();
    });
  }

  function drawBridges() {
    bridges.forEach((b, i) => {
      const y1 = bridgeYAt(b, b.x1);
      const y2 = bridgeYAt(b, b.x2);
      const h = bridgeHandle(b);
      const active = state.dragBridge && state.dragBridge.idx === i;

      // Subtle under-deck steel truss
      ctx.strokeStyle = "#4d5257";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x1, y1 + 4);
      ctx.lineTo(b.x2, y2 + 4);
      ctx.stroke();

      // Narrow timber plank deck
      ctx.strokeStyle = "#9c6d3e";
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(b.x1, y1);
      ctx.lineTo(b.x2, y2);
      ctx.stroke();

      // Top highlight edge
      ctx.strokeStyle = "#e0ba82";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(b.x1, y1 - 3);
      ctx.lineTo(b.x2, y2 - 3);
      ctx.stroke();

      // Fine calibration tick marks along the bridge deck
      const dx = b.x2 - b.x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      const nx = -dy / len;
      const ny = dx / len;
      const ticks = 10;
      ctx.strokeStyle = "rgba(43, 29, 18, 0.72)";
      ctx.lineWidth = 1.2;
      for (let t = 1; t < ticks; t++) {
        const u = t / ticks;
        const tx = b.x1 + dx * u;
        const ty = y1 + dy * u;
        const tickLen = t === 5 ? 6 : 3.5;
        ctx.beginPath();
        ctx.moveTo(tx - nx * 2, ty - ny * 2);
        ctx.lineTo(tx + nx * tickLen, ty + ny * tickLen);
        ctx.stroke();
      }

      // Center brass adjustment knob
      ctx.fillStyle = active ? "#a8eab0" : "#e6b850";
      ctx.strokeStyle = "#2b1d12";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(h.x, h.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#2b1d12";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("↕", h.x, h.y + 3.5);

      // Calibrated grade readout badge
      const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
      const label = Math.abs(deg) <= 1 ? "LEVEL" : `${deg > 0 ? "+" : ""}${deg}°`;
      ctx.fillStyle = "rgba(38, 28, 19, 0.78)";
      ctx.beginPath();
      ctx.roundRect(h.x - 20, h.y + 12, 40, 14, 4);
      ctx.fill();
      ctx.fillStyle = "#f5d487";
      ctx.font = "bold 9px sans-serif";
      ctx.fillText(label, h.x, h.y + 22);
    });
  }

  const barrierColors = [
    { body: "#e8a838", glow: "232, 168, 56",  label: "#fff3c4" }, // amber
    { body: "#e85a3c", glow: "232, 90, 60",   label: "#ffd9cc" }, // coral red
    { body: "#4fb8a8", glow: "79, 184, 168",  label: "#d8fff8" }, // verdigris teal
  ];

  function drawHoppers() {
    const activePhase = currentBarrierPhase();
    const activeColor = barrierColors[activePhase];
    hoppers.forEach((h) => {
      const bc = barrierColors[h.phaseIdx];
      const passable = !isHopperBlocking(h);
      ctx.save();
      ctx.translate(h.x, h.y);

      if (h.clogged && passable) {
        ctx.globalAlpha = 0.48;
      }

      // Tapered steel hopper body (shows its assigned barrier color when clogged)
      ctx.fillStyle = h.clogged ? bc.body : "#5e6a70";
      ctx.strokeStyle = h.clogged && passable ? activeColor.label : "#2b211a";
      ctx.lineWidth = h.clogged && passable ? 2.5 : 2;
      if (h.clogged && passable) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(-h.w * 0.5, -h.h);
      ctx.lineTo(h.w * 0.5, -h.h);
      ctx.lineTo(h.w * 0.28, -4);
      ctx.lineTo(-h.w * 0.28, -4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      // Base flange
      ctx.fillStyle = "#3a3129";
      ctx.fillRect(-h.w * 0.34, -5, h.w * 0.68, 5);

      // Spinning / jammed auger screw inside mouth
      ctx.strokeStyle = h.clogged ? "#2b211a" : "#d9e1e6";
      ctx.lineWidth = 3;
      const offset = (h.spin * 6) % 10;
      for (let ax = -h.w * 0.36 + offset; ax < h.w * 0.36; ax += 10) {
        ctx.beginPath();
        ctx.moveTo(ax, -h.h + 4);
        ctx.lineTo(ax - 4, -h.h + 14);
        ctx.stroke();
      }

      if (h.clogged) {
        ctx.globalAlpha = 1;
        // Chunky grain jam mound
        ctx.fillStyle = "#e0a238";
        ctx.beginPath();
        ctx.moveTo(-h.w * 0.42, -h.h);
        ctx.quadraticCurveTo(0, -h.h - 14, h.w * 0.42, -h.h);
        ctx.closePath();
        ctx.fill();

        // Pulsing jam warning lamp matching the hopper's color phase
        const pulse = passable ? 0.95 : 0.55 + Math.sin(state.time * 8) * 0.45;
        ctx.fillStyle = `rgba(${bc.glow}, ${pulse.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(0, -h.h - 18, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = passable ? "#c9ffd0" : bc.label;
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(passable ? "PASS" : "CLOG! [F]", 0, -h.h - 27);
      }

      ctx.restore();
    });
  }

  function drawReceivingPit() {
    // Timber dump shed on middle-left terrace
    ctx.fillStyle = "#6e4628";
    ctx.fillRect(268, 475, 132, 72);
    ctx.fillStyle = "#4d2f1a";
    ctx.beginPath();
    ctx.moveTo(256, 475);
    ctx.lineTo(334, 438);
    ctx.lineTo(412, 475);
    ctx.closePath();
    ctx.fill();

    // Hopper opening & grain mound
    ctx.fillStyle = "#2b1d12";
    ctx.fillRect(284, 522, 100, 26);

    const moundRatio = Math.min(1, state.pitGrain / 180);
    if (moundRatio > 0.02) {
      ctx.fillStyle = "#e6aa3e";
      ctx.beginPath();
      ctx.moveTo(286, 546);
      ctx.quadraticCurveTo(334, 546 - moundRatio * 34, 382, 546);
      ctx.closePath();
      ctx.fill();
    }

    // Label
    ctx.fillStyle = "#f6e6c8";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("RECEIVING PIT", 334, 464);
  }

  function drawBucketElevator() {
    // Vertical elevator tower
    const tx = 415;
    const ty = 86;
    const tw = 64;
    const th = 468;

    // Headhouse roof
    ctx.fillStyle = "#8a4229";
    ctx.beginPath();
    ctx.moveTo(tx - 16, ty + 20);
    ctx.lineTo(tx + tw / 2, ty - 18);
    ctx.lineTo(tx + tw + 16, ty + 20);
    ctx.closePath();
    ctx.fill();

    // Tower casing
    const grad = ctx.createLinearGradient(tx, ty, tx + tw, ty);
    grad.addColorStop(0, "#754b2c");
    grad.addColorStop(0.5, "#9c683d");
    grad.addColorStop(1, "#694125");
    ctx.fillStyle = grad;
    ctx.fillRect(tx, ty + 18, tw, th - 18);

    // Belt cutaway window
    ctx.fillStyle = "#241911";
    ctx.fillRect(tx + 14, ty + 48, 36, th - 66);

    // Moving buckets
    const startY = ty + 52;
    const endY = ty + th - 26;
    for (let y = startY + (state.beltOffset % 36); y < endY; y += 36) {
      // Going up side (left)
      ctx.fillStyle = "#d9c29c";
      ctx.fillRect(tx + 18, y, 11, 8);
      if (state.pitGrain > 1 && !state.paused && state.liftSpeed > 0.05) {
        ctx.fillStyle = "#f2ba49";
        ctx.fillRect(tx + 19, y - 3, 9, 4);
      }
      // Going down side (right)
      ctx.fillStyle = "#8d7b63";
      ctx.fillRect(tx + 35, endY - (y - startY), 11, 8);
    }

    // Horizontal overhead distributor gallery
    ctx.fillStyle = "#5a4938";
    ctx.fillRect(tx + tw - 2, 112, 468, 42);
    ctx.fillStyle = "#8a4229";
    ctx.fillRect(tx + tw - 4, 104, 474, 10);

    // Micrometer gauge mounted on headhouse
    drawMicrometerDial(tx + tw / 2, ty + 18);
  }

  function drawMicrometerDial(cx, cy) {
    const r = 24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "#291e14";
    ctx.beginPath();
    ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f5ebd4";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Ticks
    ctx.strokeStyle = "#4d3a27";
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI * 0.75 + (i / 8) * Math.PI * 1.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r - 6), Math.sin(a) * (r - 6));
      ctx.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
      ctx.stroke();
    }

    // Needle based on flow rate
    const norm = Math.min(1, state.flowSmooth / 90);
    const angle = Math.PI * 0.75 + norm * Math.PI * 1.5;
    ctx.strokeStyle = "#c8462a";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * (r - 5), Math.sin(angle) * (r - 5));
    ctx.stroke();

    ctx.fillStyle = "#291e14";
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSilos() {
    state.silos.forEach((s, i) => {
      const cx = s.x + s.w / 2;

      // Overhead drop chute from distributor
      ctx.fillStyle = i === state.activeGate ? "#d99b38" : "#615141";
      ctx.fillRect(cx - 10, 152, 20, s.topY - 152);

      // Interactive diverter gate badge
      const gateActive = i === state.activeGate;
      ctx.fillStyle = gateActive ? "#f0b949" : "#3a2c20";
      ctx.strokeStyle = gateActive ? "#fff1c9" : "#a88f6d";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx - 22, 165, 44, 30, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = gateActive ? "#23170b" : "#f0dfbe";
      ctx.font = "bold 12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(gateActive ? `● ${s.id}` : s.id, cx, 184);

      // Silo cylindrical body
      const g = ctx.createLinearGradient(s.x, s.topY, s.x + s.w, s.topY);
      g.addColorStop(0, "#8e7f6d");
      g.addColorStop(0.32, "#dfd1ba");
      g.addColorStop(0.7, "#c7b69d");
      g.addColorStop(1, "#7d6e5d");
      ctx.fillStyle = g;
      ctx.fillRect(s.x, s.topY, s.w, s.bottomY - s.topY);

      // Conical metal cap
      ctx.fillStyle = "#6c7378";
      ctx.beginPath();
      ctx.moveTo(s.x - 4, s.topY);
      ctx.lineTo(cx, s.topY - 26);
      ctx.lineTo(s.x + s.w + 4, s.topY);
      ctx.closePath();
      ctx.fill();

      // Horizontal steel hoops
      ctx.strokeStyle = "rgba(65, 55, 44, 0.45)";
      ctx.lineWidth = 2;
      for (let y = s.topY + 26; y < s.bottomY; y += 30) {
        ctx.beginPath();
        ctx.moveTo(s.x, y);
        ctx.lineTo(s.x + s.w, y);
        ctx.stroke();
      }

      // Cutaway grain level sight glass
      const winX = cx - 16;
      const winY = s.topY + 22;
      const winW = 32;
      const winH = s.bottomY - s.topY - 40;
      ctx.fillStyle = "#2b2016";
      ctx.fillRect(winX, winY, winW, winH);

      const fillH = (s.level / s.cap) * (winH - 4);
      const grainGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY);
      grainGrad.addColorStop(0, "#d89c2e");
      grainGrad.addColorStop(0.5, "#f5c85b");
      grainGrad.addColorStop(1, "#c88d24");
      ctx.fillStyle = grainGrad;
      ctx.fillRect(winX + 2, winY + winH - 2 - fillH, winW - 4, fillH);

      ctx.strokeStyle = "#594836";
      ctx.lineWidth = 2;
      ctx.strokeRect(winX, winY, winW, winH);

      // Bottom valve button
      const valveOpen = state.valves[i] || (state.spoutHeld && i === state.activeGate);
      ctx.fillStyle = valveOpen ? "#5ca662" : "#403124";
      ctx.strokeStyle = valveOpen ? "#a8eab0" : "#b39976";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx - 24, s.bottomY + 2, 48, 28, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = valveOpen ? "#0f2412" : "#f5e6cb";
      ctx.font = "bold 11px sans-serif";
      ctx.fillText(valveOpen ? "OPEN" : `${s.id} ↓`, cx, s.bottomY + 20);

      // Machined micrometer screw-thimble beside each silo chute
      drawScrewThimble(cx + 25, s.bottomY + 16, s.thimblePos, s.thimbleAngle, valveOpen);

      // Percentage label above silo
      ctx.fillStyle = "#2c1e12";
      ctx.font = "bold 11px sans-serif";
      ctx.fillText(`${Math.round(s.level)}%`, cx, s.topY + 14);
    });
  }

  function drawScrewThimble(x, y, pos, angle, open) {
    ctx.save();
    ctx.translate(x, y);

    // Threaded steel spindle connecting into the chute valve
    ctx.fillStyle = "#b8bfc4";
    ctx.fillRect(0, -3, 18 + pos * 6, 6);
    ctx.strokeStyle = "#4d5358";
    ctx.lineWidth = 1;
    for (let tx = 2; tx < 18 + pos * 6; tx += 3) {
      ctx.beginPath();
      ctx.moveTo(tx, -3);
      ctx.lineTo(tx + 1.2, 3);
      ctx.stroke();
    }

    // Graduated brass sleeve
    ctx.fillStyle = "#c9a45c";
    ctx.fillRect(10, -5, 10, 10);
    ctx.strokeStyle = "#3f2e16";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(11, -3);
    ctx.lineTo(19, -3);
    ctx.moveTo(11, 0);
    ctx.lineTo(19, 0);
    ctx.moveTo(11, 3);
    ctx.lineTo(19, 3);
    ctx.stroke();

    // Knurled rotating thimble head (slides outward when valve opens)
    const headX = 18 + pos * 8;
    const grad = ctx.createLinearGradient(headX, -9, headX, 9);
    grad.addColorStop(0, open ? "#a8eab0" : "#e6c77b");
    grad.addColorStop(0.5, open ? "#5ca662" : "#9c7b38");
    grad.addColorStop(1, open ? "#2f6b35" : "#4f3a16");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(headX, -9, 14, 18, 3);
    ctx.fill();
    ctx.strokeStyle = "#2b1e10";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Knurling marks (rotate smoothly with thimble angle)
    ctx.strokeStyle = "rgba(30, 20, 10, 0.5)";
    ctx.lineWidth = 1;
    const shift = (((angle * 1.4) % 3) + 3) % 3;
    for (let ky = -6 + shift; ky <= 6; ky += 3) {
      ctx.beginPath();
      ctx.moveTo(headX + 2, ky);
      ctx.lineTo(headX + 12, ky);
      ctx.stroke();
    }

    // Ratchet tip cap
    ctx.fillStyle = "#6c7378";
    ctx.beginPath();
    ctx.roundRect(headX + 14, -5, 5, 10, 2);
    ctx.fill();

    ctx.restore();
  }

  function drawTracksAndCar() {
    // Sleepers
    ctx.fillStyle = "#3f2e20";
    for (let x = 10; x < VW; x += 28) {
      ctx.fillRect(x, 622, 14, 10);
    }
    // Steel rail
    ctx.fillStyle = "#8a9299";
    ctx.fillRect(0, 618, VW, 5);

    // Railcar
    const cx = state.car.x;
    const cy = 544;
    const cw = 216;
    const ch = 64;

    // Wheels
    [-72, -46, 46, 72].forEach((dx) => {
      ctx.fillStyle = "#262320";
      ctx.beginPath();
      ctx.arc(cx + dx, 614, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#5c5752";
      ctx.beginPath();
      ctx.arc(cx + dx, 614, 5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Hopper car body
    ctx.fillStyle = "#8e3e28";
    ctx.beginPath();
    ctx.roundRect(cx - cw / 2, cy, cw, ch, 8);
    ctx.fill();
    ctx.strokeStyle = "#4d1f12";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Cutaway fill meter inside railcar
    const innerX = cx - cw / 2 + 16;
    const innerY = cy + 12;
    const innerW = cw - 32;
    const innerH = ch - 24;
    ctx.fillStyle = "#2b1c12";
    ctx.fillRect(innerX, innerY, innerW, innerH);

    const pct = Math.min(1, state.car.fill / state.car.cap);
    ctx.fillStyle = state.car.fill > 100 ? "#e06d44" : "#f0b949";
    ctx.fillRect(innerX + 2, innerY + 2, (innerW - 4) * pct, innerH - 4);

    // Target zone marker (90–100%)
    ctx.strokeStyle = "#8fe394";
    ctx.lineWidth = 2;
    ctx.strokeRect(innerX + innerW * 0.88, innerY, innerW * 0.12, innerH);

    ctx.fillStyle = "#fff3dc";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`GRAIN CAR  ·  ${Math.min(105, Math.round(state.car.fill))}%`, cx, cy + 37);
  }

  function drawHazards() {
    hazards.forEach((hz) => {
      ctx.save();
      ctx.translate(hz.x, hz.y - hz.r);

      // Ground shadow
      ctx.fillStyle = "rgba(25, 14, 8, 0.35)";
      ctx.beginPath();
      ctx.ellipse(0, hz.r + 1, hz.r * 0.95, 4, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating hazard blade / chevron wheel
      ctx.rotate(hz.spin);
      ctx.fillStyle = "#c9422c";
      ctx.strokeStyle = "#2b1610";
      ctx.lineWidth = 2;
      ctx.beginPath();
      const spikes = 8;
      for (let i = 0; i < spikes * 2; i++) {
        const a = (i / (spikes * 2)) * Math.PI * 2;
        const rad = i % 2 === 0 ? hz.r + 4 : hz.r - 3;
        if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Caution hub
      ctx.fillStyle = "#f5c451";
      ctx.beginPath();
      ctx.arc(0, 0, hz.r * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#2b1d12";
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    });
  }

  function drawMarbles() {
    marbles.forEach((m) => {
      ctx.save();
      ctx.translate(m.x, m.y);

      // Subtle ground contact shadow
      ctx.fillStyle = "rgba(25, 16, 8, 0.3)";
      ctx.beginPath();
      ctx.ellipse(0, m.r - 1, m.r * 0.9, 3, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating marble body
      ctx.rotate(m.angle);
      const grad = ctx.createRadialGradient(-3, -3, 1.5, 0, 0, m.r);
      grad.addColorStop(0, m.pal.hi);
      grad.addColorStop(0.55, m.pal.base);
      grad.addColorStop(1, m.pal.rim);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, m.r, 0, Math.PI * 2);
      ctx.fill();

      // Swirl stripe so rolling spin is readable
      ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, m.r * 0.52, -0.4, 1.3);
      ctx.stroke();

      ctx.restore();
    });
  }

  function drawParticles() {
    grains.forEach((g) => {
      ctx.fillStyle = g.color;
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2);
      ctx.fill();
    });
    dust.forEach((d) => {
      ctx.fillStyle = `rgba(245, 224, 178, ${d.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawPlayer() {
    const pl = state.player;
    const bob = pl.moving ? Math.abs(Math.sin(pl.walkPhase)) * 4 : Math.sin(state.time * 2.5) * 1;
    const legSwing = pl.moving ? Math.sin(pl.walkPhase) * 6 : 0;

    ctx.save();
    ctx.translate(pl.x, pl.y);

    // Ground shadow
    ctx.fillStyle = "rgba(20, 14, 8, 0.35)";
    ctx.beginPath();
    ctx.ellipse(0, 4, 15, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.scale(pl.facing, 1);

    // Boots / legs
    ctx.strokeStyle = "#3c2818";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-4, -14 - bob);
    ctx.lineTo(-4 + legSwing, 0);
    ctx.moveTo(4, -14 - bob);
    ctx.lineTo(4 - legSwing, 0);
    ctx.stroke();

    // Overalls torso
    ctx.fillStyle = "#3e6280";
    ctx.beginPath();
    ctx.roundRect(-10, -34 - bob, 20, 22, 5);
    ctx.fill();
    // Shirt collar / shoulder
    ctx.fillStyle = "#c95b36";
    ctx.fillRect(-10, -34 - bob, 20, 7);

    // Head
    ctx.fillStyle = "#f2cfa6";
    ctx.beginPath();
    ctx.arc(0, -44 - bob, 10, 0, Math.PI * 2);
    ctx.fill();

    // Eye
    ctx.fillStyle = "#2b1d12";
    ctx.beginPath();
    ctx.arc(4, -45 - bob, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Straw hat
    ctx.fillStyle = "#e6b850";
    ctx.beginPath();
    ctx.ellipse(0, -51 - bob, 16, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-9, -60 - bob, 18, 10, 4);
    ctx.fill();
    ctx.fillStyle = "#9e3f28";
    ctx.fillRect(-9, -53 - bob, 18, 2.5);

    ctx.restore();
  }

  function drawDeliveryTarget() {
    const dtg = deliveryTarget;
    const glow = 0.35 + Math.sin(state.time * 5) * 0.2 + dtg.pulse * 0.45;
    ctx.save();
    ctx.translate(dtg.x, dtg.y);

    // Beacon halo
    const g = ctx.createRadialGradient(0, -dtg.h * 0.6, 8, 0, -dtg.h * 0.6, 62);
    g.addColorStop(0, `rgba(143, 227, 148, ${glow.toFixed(2)})`);
    g.addColorStop(1, "rgba(143, 227, 148, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, -dtg.h * 0.6, 62, 0, Math.PI * 2);
    ctx.fill();

    // Brass target funnel bin
    ctx.fillStyle = "#5c8c58";
    ctx.strokeStyle = "#223b20";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-dtg.w * 0.5, -dtg.h);
    ctx.lineTo(dtg.w * 0.5, -dtg.h);
    ctx.lineTo(dtg.w * 0.34, 0);
    ctx.lineTo(-dtg.w * 0.34, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Top rim
    ctx.fillStyle = "#e6c15c";
    ctx.fillRect(-dtg.w * 0.52, -dtg.h - 4, dtg.w * 1.04, 7);

    // Label
    ctx.fillStyle = "#e8ffe8";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("TARGET", 0, -dtg.h * 0.45);
    ctx.fillText("BIN ↓", 0, -dtg.h - 10);

    ctx.restore();
  }

  function drawConfetti() {
    confetti.forEach((c) => {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.globalAlpha = Math.max(0, 1 - c.life / c.maxLife);
      ctx.fillRect(-c.size * 0.5, -c.size * 0.3, c.size, c.size * 0.6);
      ctx.restore();
    });
  }

  function drawVictoryOverlay() {
    if (!state.victory) return;
    ctx.save();
    ctx.fillStyle = "rgba(24, 16, 10, 0.72)";
    ctx.beginPath();
    ctx.roundRect(VW / 2 - 210, VH / 2 - 78, 420, 156, 14);
    ctx.fill();
    ctx.strokeStyle = "#f6c96c";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = "#f6c96c";
    ctx.font = "bold 24px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("FINAL LEVEL COMPLETE", VW / 2, VH / 2 - 28);

    ctx.fillStyle = "#f5ead6";
    ctx.font = "14px sans-serif";
    ctx.fillText(`Marbles: ${state.marblesCollected}  ·  Hoppers Cleared: ${state.hoppersCleared}  ·  Cars: ${state.dispatched}`, VW / 2, VH / 2 + 8);

    ctx.fillStyle = "#8fe394";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText("Press R to play again", VW / 2, VH / 2 + 46);
    ctx.restore();
  }

  function drawToast() {
    if (!state.toast) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, state.toast.timer);
    ctx.font = "bold 14px sans-serif";
    const tw = ctx.measureText(state.toast.text).width + 32;
    const x = VW / 2 - tw / 2;
    const y = 78;
    ctx.fillStyle = "rgba(34, 24, 15, 0.9)";
    ctx.strokeStyle = state.toast.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, tw, 34, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = state.toast.color;
    ctx.textAlign = "center";
    ctx.fillText(state.toast.text, VW / 2, y + 22);
    ctx.restore();
  }

  function render() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.fillStyle = "#1e1812";
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    drawSky();
    drawTerraces();
    drawReceivingPit();
    drawBucketElevator();
    drawSilos();
    drawBypassCatwalks();
    drawBridges();
    drawHoppers();
    drawParticles();
    drawTracksAndCar();
    drawDeliveryTarget();
    drawHazards();
    drawMarbles();
    drawPlayer();
    drawToast();
    drawConfetti();
    drawVictoryOverlay();

    ctx.restore();
  }

  function loop(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  syncButtons();
  requestAnimationFrame(loop);
})();
