'use strict';
/*
 * TRINARY - a three-station co-op starship game for an arcade cabinet.
 *   P1 stick   = PILOT     (flies the ship, boost, brake, attractor field)
 *   Trackball  = GUNNER    (the only weapons: rapid cannon and heavy torpedo)
 *   P2 stick   = ENGINEER  (aims the shield arc, hull repair, emergency pulse)
 */
(() => {
  // ---------------------------------------------------------------- basics
  const H = 720;
  let W = 1280, scale = 1;
  const cv = document.getElementById('game');
  const ctx = cv.getContext('2d');
  const TAU = Math.PI * 2;
  const DEV = /[?&]dev\b/.test(location.search);
  // Which input device runs which station (0 = first controller / P1 keys, 1 = second controller / P2 keys).
  // On screen the pilot is always on the left and the engineer on the right; this only changes which
  // device drives them. Swap the two numbers if the sticks feel backwards on your cabinet.
  const PILOT_STICK = 1, ENGINEER_STICK = 0;
  Input.CFG.stations[PILOT_STICK] = 'pilot'; Input.CFG.stations[ENGINEER_STICK] = 'engineer'; // keyboard keys follow the station

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const turnTo = (cur, target, max) => cur + clamp(angDiff(target, cur), -max, max);

  const C = {
    pilot: '#35e0ff', gun: '#ff5fd8', eng: '#ffc93c', hull: '#6dff8a',
    bad: '#ff5a4f', white: '#eaf6ff', dim: '#6b7f99', rock: '#9aa7b8',
  };
  const FONT = '"Consolas","Lucida Console","Courier New",monospace';

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(320, Math.floor(innerWidth * dpr));
    cv.height = Math.max(240, Math.floor(innerHeight * dpr));
    scale = cv.height / H;
    W = cv.width / scale;
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------------------------------------------------------------- state
  let state = 'title', stateT = 0, paused = false;
  let G = { score: 0, mi: 0, loop: 0 };
  let ship, asts, enemies, bullets, shots, pickups, parts, texts;
  let world = { w: 3000, h: 2000 }, cam = { x: 0, y: 0 };
  let M = null;          // current mission runtime
  let stats = null, mTime = 0, shake = 0, alarmT = 0;
  const cross = { x: 640, y: 300 };
  let gunIdle = 99, engIdle = 99, gunAuto = true, engAuto = true;
  let highs = [];
  let entry = { letters: [0, 0, 0], pos: 0 };
  let results = null;
  let toast = '', toastT = 0;
  let zoom = 1; // camera zoom: 1 = normal, smaller = zoomed out
  // screen <-> world, allowing for the zoom (which is about the centre of the screen)
  const toScreen = (x, y) => [W / 2 + (x - cam.x - W / 2) * zoom, H / 2 + (y - cam.y - H / 2) * zoom];
  const toWorld = (x, y) => [cam.x + W / 2 + (x - W / 2) / zoom, cam.y + H / 2 + (y - H / 2) / zoom];

  try { highs = JSON.parse(localStorage.getItem('trinary.highs') || '[]'); } catch (e) { highs = []; }
  if (!Array.isArray(highs) || !highs.length) {
    highs = [{ n: 'ACE', s: 30000 }, { n: 'NOV', s: 20000 }, { n: 'ION', s: 12000 }, { n: 'ZAP', s: 8000 }, { n: 'BOB', s: 4000 }];
  }

  const stars = [];
  for (let i = 0; i < 260; i++) {
    stars.push({ x: Math.random() * 2400, y: Math.random() * 1400, z: rand(0.08, 0.7), s: rand(0.6, 2.2), c: pick(['#ffffff', '#bcd7ff', '#ffe3c2', '#c9b8ff']) });
  }

  // ---------------------------------------------------------------- helpers
  function addParts(x, y, n, color, speed, life, size) {
    for (let i = 0; i < n && parts.length < 700; i++) {
      const a = Math.random() * TAU, s = Math.random() * speed;
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * rand(0.5, 1), max: life, color, size: size || 2.5 });
    }
  }
  function addText(x, y, str, color) { texts.push({ x, y, str, color: color || C.white, life: 1.1 }); }
  function addScore(n, x, y) {
    n = Math.round(n * D().score);
    G.score += n;
    if (x !== undefined) addText(x, y, '+' + n, C.eng);
  }
  function explode(x, y, size, color) {
    addParts(x, y, 10 + size * 26, color, 120 + size * 220, 0.5 + size * 0.5, 2 + size * 2);
    addParts(x, y, 6 + size * 10, '#ffffff', 80 + size * 120, 0.3 + size * 0.3, 2);
    if (ship) shake = Math.max(shake, size * 14 * clamp(1 - Math.hypot(x - ship.x, y - ship.y) / 900, 0, 1));
    Sfx.boom(size);
  }
  function diff() { return G.loop; }
  // Crew-selected difficulty (title screen, stick left/right). HARD is the untouched tuning.
  //   dmg: hull damage taken   drain: shield cost per hit   rocks: asteroid count
  //   meteor: seconds between meteors   fire: enemy reload time   foes: wave size   score: score multiplier
  const DIFFS = [
    { name: 'EASY', dmg: 0.5, drain: 1.2, rocks: 0.55, meteor: 2.6, fire: 1.6, foes: 0.6, score: 0.5 },
    { name: 'NORMAL', dmg: 0.75, drain: 1.6, rocks: 0.75, meteor: 1.6, fire: 1.25, foes: 0.8, score: 1 },
    { name: 'HARD', dmg: 1, drain: 2, rocks: 1, meteor: 1, fire: 1, foes: 1, score: 1.5 },
  ];
  let diffIdx = 1;
  try { const d = parseInt(localStorage.getItem('trinary.diff'), 10); if (d >= 0 && d < DIFFS.length) diffIdx = d; } catch (e) { /* storage unavailable */ }
  const D = () => DIFFS[diffIdx];

  // ---------------------------------------------------------------- spawners
  function mkAst(x, y, tier, vx, vy) {
    const r = [18, 34, 58][tier];
    const n = 8 + tier * 2, shape = [];
    for (let i = 0; i < n; i++) shape.push(rand(0.74, 1.14));
    return {
      x, y, tier, r, hp: [2, 5, 10][tier], shape,
      vx: vx !== undefined ? vx : rand(-85, 85), vy: vy !== undefined ? vy : rand(-85, 85),
      rot: Math.random() * TAU, spin: rand(-0.8, 0.8), flash: 0,
    };
  }
  function spawnAsts(n, x0, x1, safe) {
    n = Math.round(n * D().rocks);
    for (let i = 0; i < n; i++) {
      let x, y, tries = 0;
      do { x = rand(x0, x1); y = rand(60, world.h - 60); }
      while (Math.hypot(x - ship.x, y - ship.y) < (safe || 380) && ++tries < 30);
      const t = Math.random();
      asts.push(mkAst(x, y, t < 0.3 ? 0 : t < 0.75 ? 1 : 2));
    }
  }
  // A fast rock thrown at where the ship is heading, from just off screen.
  function spawnMeteor() {
    if (asts.length > 480) return;
    const v = Math.hypot(ship.vx, ship.vy);
    const base = v > 60 ? Math.atan2(ship.vy, ship.vx) : Math.random() * TAU;
    const an = base + rand(-1.3, 1.3), d = Math.max(W, H) * 0.62 + 80;
    const x = clamp(ship.x + Math.cos(an) * d, 30, world.w - 30), y = clamp(ship.y + Math.sin(an) * d, 30, world.h - 30);
    if (Math.hypot(x - ship.x, y - ship.y) < 420) return;
    const sp = rand(170, 250) + 25 * diff(), t = (Math.hypot(x - ship.x, y - ship.y)) / sp;
    const aim = Math.atan2(ship.y + ship.vy * t * 0.7 - y, ship.x + ship.vx * t * 0.7 - x) + rand(-0.12, 0.12);
    const a = mkAst(x, y, Math.random() < 0.55 ? 0 : 1, Math.cos(aim) * sp, Math.sin(aim) * sp);
    a.fast = true;
    asts.push(a);
  }
  function mkEnemy(type, x, y, extra) {
    const base = {
      drone: { r: 13, hp: 4, score: 100 },
      fighter: { r: 15, hp: 8, score: 200 },
      mine: { r: 14, hp: 2, score: 50 },
      tractor: { r: 16, hp: 9, score: 150 },
      mimic: { r: 32, hp: 10, score: 250 },
      missile: { r: 9, hp: 2, score: 50 },
      turret: { r: 20, hp: 26, score: 400 },
      boss: { r: 78, hp: 120, score: 5000 },
    }[type];
    const e = Object.assign({
      type, x, y, vx: 0, vy: 0, ang: Math.random() * TAU, cd: rand(0.8, 2.2), stun: 0, flash: 0,
      side: Math.random() < 0.5 ? -1 : 1, dormant: false, armed: false, t: Math.random() * 10,
    }, base, extra || {});
    e.maxHp = e.hp;
    enemies.push(e);
    return e;
  }
  function spawnNear(type, minD, maxD, extra) {
    let x, y, tries = 0;
    do {
      const a = Math.random() * TAU, d = rand(minD, maxD);
      x = ship.x + Math.cos(a) * d; y = ship.y + Math.sin(a) * d;
    } while ((x < 40 || y < 40 || x > world.w - 40 || y > world.h - 40) && ++tries < 40);
    return mkEnemy(type, clamp(x, 40, world.w - 40), clamp(y, 40, world.h - 40), extra);
  }
  // ---------------------------------------------------------------- black hole
  // Pull (px/s^2) at distance r from the singularity. Gentle far out, steep close in. At the event
  // horizon it is HOLE_EDGE_PULL x the ship's normal thrust, so flying straight out still slowly
  // gains ground; inside the horizon it overpowers the engines and only BOOST can get you out.
  const SHIP_THRUST = 560, HOLE_FAR_PULL = 25, HOLE_EDGE_PULL = 0.9, HOLE_CORE_PULL = 1.6;
  function holePull(r) {
    const h = M.hole, edge = SHIP_THRUST * (h.edge || HOLE_EDGE_PULL), far = h.far || HOLE_FAR_PULL;
    if (r >= h.R) return far + (edge - far) * Math.pow(h.R / r, h.fall || 1.6);
    return lerp(SHIP_THRUST * HOLE_CORE_PULL, edge, clamp((r - h.core) / (h.R - h.core), 0, 1));
  }
  // Pulls o toward the hole; returns true if it has fallen into the singularity.
  function applyHole(o, dt, mul) {
    const h = M.hole;
    if (!h) return false;
    const dx = h.x - o.x, dy = h.y - o.y, r = Math.hypot(dx, dy) || 1;
    if (r < h.core) return true;
    const g = holePull(r) * (mul === undefined ? 1 : mul) * dt;
    o.vx += dx / r * g; o.vy += dy / r * g;
    return false;
  }
  // Velocity for a circular orbit at o's position (counter-clockwise on screen).
  function orbitVel(o) {
    const h = M.hole, dx = o.x - h.x, dy = o.y - h.y, r = Math.hypot(dx, dy) || 1, v = Math.sqrt(holePull(r) * r);
    return [dy / r * v, -dx / r * v];
  }
  function mkOrbiter(list, mk, r0, r1) {
    const h = M.hole, a = Math.random() * TAU, r = rand(r0, r1);
    const o = mk(h.x + Math.cos(a) * r, h.y + Math.sin(a) * r);
    const v = orbitVel(o); o.vx = v[0]; o.vy = v[1]; o.orbit = true;
    if (list) list.push(o);
    return o;
  }

  function mkMimic(x, y) {
    const tier = Math.random() < 0.55 ? 1 : 2, shape = [];
    for (let i = 0; i < 8 + tier * 2; i++) shape.push(rand(0.74, 1.14));
    return mkEnemy('mimic', x, y, { hidden: true, open: 0, shape, r: [18, 34, 58][tier], hp: [6, 10, 16][tier], maxHp: [6, 10, 16][tier], rot: Math.random() * TAU, spin: rand(-0.8, 0.8), vx: rand(-40, 40), vy: rand(-40, 40), split: 0, cd: 0.9 });
  }
  function mkPickup(type, x, y, vx, vy) {
    pickups.push({ type, x, y, vx: vx || rand(-30, 30), vy: vy || rand(-30, 30), r: type === 'pod' ? 16 : 11, t: Math.random() * 10, life: type === 'pod' ? Infinity : 22 });
  }

  // ---------------------------------------------------------------- missions
  const TIPS = {
    run: ['Weave through. BOOST past trouble.', 'Some rocks hide guns. Watch for them opening.', 'The shield breaks fast. Pick your hits.'],
    rescue: ['Fly close and hold B3. The field pulls pods in.', 'Keep the pirates off us while we collect.', 'Cover the ship while it slows down.'],
    battle: ['Keep moving. You are the hard target.', 'Cannon the drones, torpedo the fighters.', 'Block incoming fire. Pulse when swarmed.'],
    dock: ['Slip the gap, BRAKE in the bay. B3 reels us in.', 'Clear the mines off our approach.', 'Shield the side the mines come from.'],
    hole: ['Stay out of the red ring. Only BOOST gets us out.', 'Pop the blue bubbles when we are close. They come back.', 'Shield the debris stream. Repair when it is calm.'],
    maw: ['Spikes kill instantly. Fight the tow, BOOST to hold.', 'Shoot the spike banks. Caught? Fire to break out.', 'Caught? Pulse cracks the cage. Gunner finishes it.'],
    escort: ['Stay near the rear. The big gun covers the front.', 'Hunt what slips in behind. You cannot hurt the armada.', 'Watch our own shield - the armada has its own.'],
    dark: ['Blue arrows lead to energy. More light, safer flying.', 'Hot meteors glow. Shoot what you can see.', 'Keep the shield facing the way we fly.'],
    moon: ['Ride the orbit to whichever base is under attack.', 'Kill the bombers before they reach the domes.', 'Never touch the surface. Pulse when they swarm.'],
    maze: ['Brake into corners. Dead ends may be traps.', 'Two switches lower the exit shield. Each one brings a wave.', 'Pulse pings the map. Shield the wall we brush.'],
    hot: ['Outrun the hot rocks or lead them to the gunner.', 'Break hot rocks - the pieces are cold.', 'Heat makes the shield flicker. Pulse a hot crowd.'],
    masteroid: ['Keep moving. Never touch the rock.', 'Shoot turrets only while their covers are open.', 'Shield the open turrets. Pulse the rocket rocks.'],
    mine: ['Hold B3 to drill, then B3 again to dock at the freighter.', 'Every drill and every docking brings a raid.', 'Shield the side the raiders come from.'],
    final: ['Keep moving - sit still and missiles lock on.', 'Kill the six cannons. Shoot down missiles.', 'Save the pulse for the generator room.'],
    boss: ['Circle it. Never stop moving.', 'Kill the 4 turrets, then the core.', 'Shield toward the dreadnought. Pulse the drones.'],
  };
  const HOLE_MISSION = {
    name: 'EVENT HORIZON', type: 'hole', world: [3400, 3400], par: 120,
    brief: 'Escape pods are scattered round a black hole. Some are shielded - shoot the bubble, then grab them.',
    setup() {
      M.hole = { x: 1700, y: 1700, R: 170, core: 42, spin: 0 };
      ship.x = 240; ship.y = 1700;
      M.total = 6; M.rescued = 0; M.lost = 0; M.spawnT = 10; M.debris = Math.round((34 + 6 * diff()) * D().rocks);
      // Six pods, spread all the way round the hole so the crew has to travel:
      //   2 drifting in orbit, 2 holding position (they do not come to you, one sits deep in the well),
      //   2 holding position inside a shield bubble the gunner must shoot down first.
      const h = M.hole, start = Math.PI; // the ship starts on the left
      const place = (ang, r, shield) => {
        const a = ang + rand(-0.25, 0.25);
        mkPickup('pod', h.x + Math.cos(a) * r, h.y + Math.sin(a) * r, 0.001, 0.001);
        const p = pickups[pickups.length - 1];
        p.anchor = true; p.vx = p.vy = 0;
        if (shield) { p.shieldMax = Math.round(shield * (1 + 0.3 * diff())); p.shield = p.shieldMax; p.shieldT = 9; p.reboot = 0; }
      };
      place(start + Math.PI, 270 + 20 * diff(), 0);          // far side, deep in the well
      place(start + Math.PI / 2, 1150, 0);                   // bottom, out wide
      place(start - Math.PI / 2, 620, 22);                   // top, shielded
      place(start + Math.PI * 0.75, 980, 22);                // lower right, shielded
      for (const r of [520, 820]) mkOrbiter(null, (x, y) => { mkPickup('pod', x, y); return pickups[pickups.length - 1]; }, r - 30, r + 30);
      for (let i = 0; i < M.debris; i++) mkOrbiter(asts, (x, y) => mkAst(x, y, Math.random() < 0.5 ? 0 : 1), 260, 1500);
    },
    update(dt) {
      M.hole.spin += dt;
      // the accretion disc keeps feeding in fresh debris from outside
      if (asts.length < M.debris) mkOrbiter(asts, (x, y) => mkAst(x, y, Math.random() < 0.6 ? 0 : 1), 1350, 1600);
      M.spawnT -= dt;
      if (M.spawnT <= 0 && enemies.length < 3 + diff()) {
        M.spawnT = 14 - Math.min(5, diff() * 2);
        for (const type of ['drone', 'drone', 'fighter']) {
          let tries = 0, e;
          do { e = spawnNear(type, 650, 800); if (dist(e, M.hole) > 500) break; e.dead = true; } while (++tries < 10);
        }
        enemies = enemies.filter((e) => !e.dead);
      }
    },
    objective: () => 'RECOVER ESCAPE PODS  ' + M.rescued + '/' + M.total + (M.lost ? '   LOST ' + M.lost : ''),
    nav: () => {
      let best = null, bd = 1e9;
      for (const p of pickups) if (p.type === 'pod') { const d = dist(p, ship); if (d < bd) { bd = d; best = p; } }
      return best;
    },
    done: () => M.rescued >= M.total,
  };
  // ---------------------------------------------------------------- CRITICAL MASS (boss; "maw" in code)
  // A spiked square fortress. Its spikes kill on contact. It launches tractor drones that engulf the
  // ship and tow it into the spikes; the gunner breaks out by firing from inside. Strip all four
  // spike banks and it splits open to reveal a black hole, then it hunts the ship.
  const MAW_B = 95, MAW_SPIKE = 42, MAW_TOW = 600, MAW_CAGE = 36;
  function mawLocal(m, x, y) {
    const dx = x - m.x, dy = y - m.y, c = Math.cos(-m.rot), s = Math.sin(-m.rot);
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    const side = Math.abs(lx) >= Math.abs(ly) ? (lx > 0 ? 0 : 2) : (ly > 0 ? 1 : 3);
    return { lx, ly, side, depth: Math.max(Math.abs(lx), Math.abs(ly)), along: Math.min(Math.abs(lx), Math.abs(ly)) };
  }
  function mawOpen(m) {
    m.phase = 2; m.openT = 0;
    for (const e of enemies.slice()) if (e.type === 'tractor') killEnemy(e, null);
    ship.captor = null;
    shake = Math.max(shake, 20); Sfx.boom(1.5);
  }
  const MAW_MISSION = {
    name: 'CRITICAL MASS', type: 'maw', world: [3000, 2200], par: 170,
    brief: 'Its spikes kill on contact. Strip them off, then survive what is inside.',
    setup() {
      spawnAsts(6, 100, 2900);
      const bank = Math.round(55 + 15 * diff());
      M.maw = {
        x: 2000, y: 1100, vx: 0, vy: 0, rot: 0, t: 0, phase: 1, openT: 0, dead: false,
        banks: [bank, bank, bank, bank], bankMax: bank, flash: [0, 0, 0, 0],
        hp: 190 + 45 * diff(), hpMax: 190 + 45 * diff(), coreFlash: 0,
        targets: [0, 1, 2, 3].map(() => ({ x: 0, y: 0, vx: 0, vy: 0, r: 30, dead: false })),
        core: { x: 0, y: 0, vx: 0, vy: 0, r: 40, dead: false },
      };
      M.spawnT = 4;
    },
    update(dt) {
      const m = M.maw;
      if (m.dead) return;
      m.t += dt;
      for (let i = 0; i < 4; i++) m.flash[i] = Math.max(0, m.flash[i] - dt);
      m.coreFlash = Math.max(0, m.coreFlash - dt);
      const dx = ship.x - m.x, dy = ship.y - m.y, d = Math.hypot(dx, dy) || 1;
      if (m.phase === 1) {
        m.rot += 0.12 * dt;
        // creeps toward the crew
        const sp = d > 450 ? 30 + 5 * diff() : 0;
        m.vx = lerp(m.vx, dx / d * sp, Math.min(1, dt)); m.vy = lerp(m.vy, dy / d * sp, Math.min(1, dt));
        // tractor drones
        M.spawnT -= dt;
        const maxT = Math.max(2, Math.round((3 + diff()) * D().foes));
        if (M.spawnT <= 0) {
          M.spawnT = 4 - Math.min(1.5, diff() * 0.75);
          if (enemies.filter((e) => e.type === 'tractor').length < maxT) {
            const a = Math.atan2(dy, dx) + rand(-0.8, 0.8);
            mkEnemy('tractor', m.x + Math.cos(a) * (MAW_B + 70), m.y + Math.sin(a) * (MAW_B + 70), { capCd: 1 });
          }
        }
        // each broken side exposes the gravity core: debris starts streaming in through the gap
        const open = [0, 1, 2, 3].filter((i) => m.banks[i] <= 0);
        if (open.length) {
          M.inT = (M.inT || 0) - dt;
          if (M.inT <= 0 && asts.length < 60) {
            M.inT = 2.4 / open.length;
            const a = m.rot + pick(open) * Math.PI / 2 + rand(-0.55, 0.55), r = rand(750, 950);
            const x = m.x + Math.cos(a) * r, y = m.y + Math.sin(a) * r, sp = rand(90, 150);
            const rock = mkAst(x, y, Math.random() < 0.6 ? 0 : 1, -Math.cos(a) * sp, -Math.sin(a) * sp);
            rock.infall = true; asts.push(rock);
          }
        }
        for (const r of asts) {
          if (!r.infall || r.dead) continue;
          const ax = m.x - r.x, ay = m.y - r.y, ad = Math.hypot(ax, ay) || 1;
          r.vx += ax / ad * 140 * dt; r.vy += ay / ad * 140 * dt;
          if (mawLocal(m, r.x, r.y).depth < MAW_B + MAW_SPIKE) { r.dead = true; addParts(r.x, r.y, 10, '#ff8a3c', 90, 0.5, 2.5); }
        }
        // hull and spikes
        const L = mawLocal(m, ship.x, ship.y);
        if (state === 'play') {
          if (L.depth < MAW_B + 14 && L.along < MAW_B + 14) {
            // bounce off the armour
            const n = m.rot + L.side * Math.PI / 2, nx = Math.cos(n), ny = Math.sin(n);
            const push = MAW_B + 16 - L.depth;
            ship.x += nx * push; ship.y += ny * push; ship.vx = nx * 220; ship.vy = ny * 220;
            if (ship.inv <= 0) hurt(8);
          } else if (L.along < MAW_B + 6 && L.depth < MAW_B + MAW_SPIKE + 8 && m.banks[L.side] > 0) {
            ship.inv = 0; hurt(1000); addText(ship.x, ship.y - 40, 'IMPALED', C.bad);
          }
        }
        if (m.banks.every((b) => b <= 0)) mawOpen(m);
      } else {
        m.openT += dt;
        // the fortress implodes: it spins up and its matter streams inward
        m.rot += (m.openT < 1.2 ? 0.05 + m.openT * 4 : 0.05) * dt;
        if (m.openT < 1.2 && parts.length < 650) for (let k = 0; k < 6; k++) {
          const a = Math.random() * TAU, r = rand(120, 320);
          parts.push({ x: m.x + Math.cos(a) * r, y: m.y + Math.sin(a) * r, vx: -Math.cos(a) * r * 2.2, vy: -Math.sin(a) * r * 2.2, life: 0.42, max: 0.42, color: pick([C.bad, '#ff8a3c', '#ffd29a']), size: 3 });
        }
        if (m.openT > 1.2) {
          if (!M.hole) { M.hole = { x: m.x, y: m.y, R: 20, core: 8, spin: 0, edge: 0.97, far: 70, fall: 1.15 }; Sfx.boom(1.2); shake = Math.max(shake, 25); }
          const g = clamp((m.openT - 1.2) / 0.9, 0, 1);
          M.hole.R = lerp(20, 115, g); M.hole.core = lerp(8, 32, g);
          // hunts the ship, a little slower than it can fly
          const sp = 80 + 12 * diff();
          m.vx = lerp(m.vx, dx / d * sp, Math.min(1, dt * 0.8)); m.vy = lerp(m.vy, dy / d * sp, Math.min(1, dt * 0.8));
        }
      }
      // ordinary kill drones join the fight in both phases
      M.droneT = (M.droneT === undefined ? 6 : M.droneT) - dt;
      if (M.droneT <= 0) {
        M.droneT = 5 - Math.min(2, diff());
        const cap = Math.max(2, Math.round((4 + diff()) * D().foes));
        if (enemies.filter((e) => e.type === 'drone').length < cap) {
          const a = Math.random() * TAU;
          mkEnemy('drone', clamp(ship.x + Math.cos(a) * 750, 40, world.w - 40), clamp(ship.y + Math.sin(a) * 750, 40, world.h - 40));
          mkEnemy('drone', clamp(ship.x + Math.cos(a + 0.3) * 800, 40, world.w - 40), clamp(ship.y + Math.sin(a + 0.3) * 800, 40, world.h - 40));
        }
      }
      // in the black-hole phase, debris keeps falling in from all around
      if (m.phase === 2 && M.hole) {
        M.inT = (M.inT || 0) - dt;
        if (M.inT <= 0 && asts.length < 70) {
          M.inT = 0.55;
          const a = Math.random() * TAU, r = rand(850, 1100), sp = rand(40, 110);
          const x = clamp(m.x + Math.cos(a) * r, 30, world.w - 30), y = clamp(m.y + Math.sin(a) * r, 30, world.h - 30);
          asts.push(mkAst(x, y, Math.random() < 0.55 ? 0 : 1, -Math.sin(a) * sp, Math.cos(a) * sp));
        }
      }
      m.x = clamp(m.x + m.vx * dt, 250, world.w - 250); m.y = clamp(m.y + m.vy * dt, 250, world.h - 250);
      if (M.hole) { M.hole.x = m.x; M.hole.y = m.y; M.hole.spin += dt; }
      for (let i = 0; i < 4; i++) {
        const a = m.rot + i * Math.PI / 2, t = m.targets[i];
        t.x = m.x + Math.cos(a) * (MAW_B + MAW_SPIKE * 0.5); t.y = m.y + Math.sin(a) * (MAW_B + MAW_SPIKE * 0.5);
        t.vx = m.vx; t.vy = m.vy; t.dead = m.banks[i] <= 0;
      }
      m.core.x = m.x; m.core.y = m.y; m.core.vx = m.vx; m.core.vy = m.vy;
      if (m.hp <= 0) {
        m.dead = true; m.core.dead = true;
        for (let i = 0; i < 8; i++) explode(m.x + rand(-110, 110), m.y + rand(-110, 110), 1.3, pick([C.bad, C.eng, '#ffffff', '#ff8a3c']));
        addScore(8000 * (1 + G.loop), m.x, m.y);
        M.hole = null;
        for (const e of enemies.slice()) killEnemy(e, null);
        bullets.length = 0;
      }
    },
    shotHit(s) {
      const m = M.maw;
      if (!m || m.dead) return false;
      if (m.phase === 1) {
        const L = mawLocal(m, s.x, s.y);
        if (L.depth > MAW_B + MAW_SPIKE || L.along > MAW_B + 4) return false;
        if (m.banks[L.side] > 0) {
          m.banks[L.side] -= s.dmg; m.flash[L.side] = 0.08;
          if (m.banks[L.side] <= 0) {
            m.banks[L.side] = 0;
            const a = m.rot + L.side * Math.PI / 2;
            for (let k = -2; k <= 2; k++) explode(m.x + Math.cos(a) * MAW_B - Math.sin(a) * k * 36, m.y + Math.sin(a) * MAW_B + Math.cos(a) * k * 36, 0.5, C.bad);
            addScore(1000 * (1 + G.loop), m.x + Math.cos(a) * 160, m.y + Math.sin(a) * 160);
            addText(m.x + Math.cos(a) * 160, m.y + Math.sin(a) * 160 - 24, 'SPIKES DOWN', C.hull);
          }
        } else addParts(s.x, s.y, 4, '#8899aa', 100, 0.3, 2); // bare armour
        return true;
      }
      if (m.openT < 1.2) return false;
      if (Math.hypot(s.x - m.x, s.y - m.y) > 64) return false;
      m.hp -= s.dmg; m.coreFlash = 0.1;
      return true;
    },
    pulse() {
      const m = M.maw;
      if (!m || m.dead) return;
      if (m.phase === 1) {
        for (let i = 0; i < 4; i++) if (m.banks[i] > 0 && dist(m.targets[i], ship) < PULSE_R + 40) { m.banks[i] = Math.max(0.01, m.banks[i] - 12); m.flash[i] = 0.15; }
      } else if (dist(m, ship) < PULSE_R + 64) { m.hp -= 12; m.coreFlash = 0.15; }
    },
    lockables() {
      const m = M.maw;
      if (!m || m.dead) return [];
      return m.phase === 1 ? m.targets.filter((t) => !t.dead) : (m.openT > 1.2 ? [m.core] : []);
    },
    objective: () => {
      const m = M.maw;
      if (ship.captor) return 'CAPTURED! GUNNER: FIRE TO BREAK OUT';
      if (m.phase === 1) return 'DESTROY THE SPIKE BANKS  ' + m.banks.filter((b) => b <= 0).length + '/4';
      return 'SHOOT INTO THE BLACK HOLE  ' + Math.max(0, Math.ceil(100 * m.hp / m.hpMax)) + '%';
    },
    nav: () => (M.maw && !M.maw.dead ? M.maw : null),
    hud() {
      const m = M.maw;
      if (m && !m.dead && m.phase === 2 && m.openT < 5 && Math.floor(stateT * 4) % 2 === 0)
        txt("WARNING: CRITICAL MASS EXCEEDED! IT'S A BLACK HOLE!", W / 2, 110, 26, C.bad);
    },
    done: () => M.maw.dead,
  };

  function drawMaw(m) {
    ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.rot);
    const B = MAW_B;
    const shrink = m.phase === 2 ? clamp(1 - m.openT / 1.2, 0, 1) : 1;
    if (shrink > 0) {
      ctx.scale(shrink * shrink * (3 - 2 * shrink) + 0.02, shrink * shrink * (3 - 2 * shrink) + 0.02);
      ctx.fillStyle = '#1a0c16'; ctx.strokeStyle = C.bad; ctx.lineWidth = 4; ctx.lineJoin = 'round'; glow(C.bad, 18);
      ctx.fillRect(-B, -B, 2 * B, 2 * B); ctx.strokeRect(-B, -B, 2 * B, 2 * B); noGlow();
      ctx.strokeStyle = '#7a2a3a'; ctx.lineWidth = 2; ctx.setLineDash([10, 8]); ctx.strokeRect(-B + 18, -B + 18, 2 * B - 36, 2 * B - 36); ctx.setLineDash([]);
      // closed iris
      ctx.fillStyle = '#3a1020'; ctx.strokeStyle = C.bad; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 36, 0, TAU); ctx.fill(); ctx.stroke();
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6 + m.t * 0.5; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * 36, Math.sin(a) * 36); ctx.stroke(); }
      for (let i = 0; i < 4; i++) {
        ctx.save(); ctx.rotate(i * Math.PI / 2);
        if (m.banks[i] > 0) {
          ctx.fillStyle = m.flash[i] > 0 ? '#ffffff' : '#5a1520'; ctx.strokeStyle = m.flash[i] > 0 ? '#ffffff' : '#ff7a6a'; ctx.lineWidth = 2.5; glow(C.bad, 10);
          for (let j = 0; j < 5; j++) {
            const y0 = -B + j * (2 * B / 5), y1 = y0 + 2 * B / 5;
            ctx.beginPath(); ctx.moveTo(B, y0 + 2); ctx.lineTo(B + MAW_SPIKE, (y0 + y1) / 2); ctx.lineTo(B, y1 - 2); ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          noGlow();
          // the bank's health bar sits off each side, as in the sketch
          const f = m.banks[i] / m.bankMax, bx = B + MAW_SPIKE + 22;
          ctx.fillStyle = 'rgba(10,18,32,0.8)'; ctx.fillRect(bx, -48, 14, 96);
          ctx.fillStyle = C.bad; ctx.fillRect(bx + 2, -46, 10, 92 * f);
          ctx.strokeStyle = C.bad; ctx.lineWidth = 1.5; ctx.strokeRect(bx, -48, 14, 96);
        } else {
          glow('#ff8a3c', 24); ctx.strokeStyle = 'rgba(255,150,70,' + (0.55 + 0.35 * Math.sin(m.t * 6 + i)) + ')'; ctx.lineWidth = 7;
          ctx.beginPath(); ctx.moveTo(B - 4, -B + 10); ctx.lineTo(B - 4, B - 10); ctx.stroke(); noGlow();
          ctx.strokeStyle = '#6b3a44'; ctx.lineWidth = 3;
          for (let j = 0; j < 5; j++) { const y = -B + (j + 0.5) * (2 * B / 5); ctx.beginPath(); ctx.moveTo(B, y); ctx.lineTo(B + 8, y); ctx.stroke(); }
        }
        ctx.restore();
      }
    }
    ctx.restore();
    if (m.phase === 2) bar(m.x - 70, m.y - MAW_B - 80, 140, 9, m.hp / m.hpMax, C.bad);
  }
  function drawCaptured() {
    const e = ship.captor;
    if (!e || e.dead) return;
    // tow line back to the maw
    if (M.maw && !M.maw.dead) {
      ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 3; ctx.globalAlpha = 0.6; ctx.setLineDash([12, 8]); ctx.lineDashOffset = -stateT * 120;
      ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.lineTo(M.maw.x, M.maw.y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    // the drone wrapped round the ship: a yellow star-shaped cage
    ctx.save(); ctx.translate(ship.x, ship.y); ctx.rotate(stateT * 1.5);
    ctx.strokeStyle = e.flash > 0 ? '#ffffff' : '#ffe14d'; ctx.fillStyle = 'rgba(255,225,77,0.12)'; ctx.lineWidth = 3; glow('#ffe14d', 16);
    ctx.beginPath();
    for (let i = 0; i < 12; i++) { const a = i * TAU / 12, r = i % 2 ? MAW_CAGE - 10 : MAW_CAGE + 8; if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath(); ctx.fill(); ctx.stroke(); noGlow();
    if (e.cracked) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.8;
      for (const [a, l] of [[0.4, 1], [2.3, 0.8], [4.1, 0.9]]) {
        const r0 = MAW_CAGE + 6, r1 = r0 - 22 * l;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a + 0.12) * (r0 - 10 * l), Math.sin(a + 0.12) * (r0 - 10 * l)); ctx.lineTo(Math.cos(a - 0.05) * r1, Math.sin(a - 0.05) * r1); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    bar(ship.x - 30, ship.y + MAW_CAGE + 14, 60, 7, e.hp / e.maxHp, '#ffe14d');
  }

  // ---------------------------------------------------------------- 9. ARMADA (escort)
  // A convoy crosses the map inside a shield bubble. Its forward gun shreds anything in a cone ahead,
  // so raiders come at its flanks and rear. The crew's own weapons pass harmlessly over it.
  const ARMADA_GUN_CONE = 0.5, ARMADA_GUN_RANGE = 1100;
  function hitConvoy(dmg) {
    const c = M.convoy;
    if (!c || c.dead) return;
    dmg *= D().dmg; c.hitT = 0; c.flash = 0.15;
    if (c.shield > 0) {
      c.shield -= dmg;
      if (c.shield <= 0) { c.shield = 0; toast = 'ARMADA SHIELD DOWN!'; toastT = 2.5; Sfx.shieldDown(); }
    } else {
      c.hull -= dmg;
      addParts(c.x + rand(-140, 140), c.y + rand(-60, 60), 8, C.bad, 120, 0.4, 2.5);
      if (c.hull <= 0) {
        c.hull = 0; c.dead = true;
        for (let i = 0; i < 8; i++) explode(c.x + rand(-200, 200), c.y + rand(-90, 90), 1.2, pick([C.bad, '#9fe8ff', '#ffffff']));
        failMission('THE ARMADA WAS DESTROYED');
      }
    }
  }
  function inEllipse(x, y, cx, cy, rx, ry) { const u = (x - cx) / rx, v = (y - cy) / ry; return u * u + v * v < 1; }
  const ARMADA_MISSION = {
    name: 'ARMADA', type: 'escort', world: [9600, 2200], par: 150,
    brief: 'Escort the armada across. Its big gun covers the front - guard its flanks and rear.',
    setup() {
      ship.x = 380; ship.y = 760;
      const sh = Math.round(320 * (1 + 0.25 * diff()));
      M.convoy = { x: 700, y: 1100, vx: 75, vy: 0, rx: 330, ry: 190, shield: sh, shieldMax: sh, hull: 160, hullMax: 160, hitT: 9, flash: 0, gunCd: 1, beams: [], t: 0, dead: false };
      M.endX = 9000; M.spawnT = 4;
    },
    update(dt) {
      const c = M.convoy;
      if (c.dead) return;
      c.t += dt;
      c.x += c.vx * dt; c.y = 1100 + Math.sin(c.t * 0.25) * 140; c.vy = 140 * 0.25 * Math.cos(c.t * 0.25);
      c.flash = Math.max(0, c.flash - dt);
      c.hitT += dt;
      if (c.shield <= 0 && c.hitT > 10) { c.shield = c.shieldMax * 0.25; toast = 'ARMADA SHIELD RESTORED'; toastT = 2; Sfx.shieldUp(); }
      else if (c.shield > 0 && c.hitT > 6) c.shield = Math.min(c.shieldMax, c.shield + 1.5 * dt);
      // the forward gun
      c.gunCd -= dt;
      for (const b of c.beams) b.life -= dt;
      c.beams = c.beams.filter((b) => b.life > 0);
      if (c.gunCd <= 0) {
        const nx = c.x + 210, ny = c.y;
        let best = null, bd = ARMADA_GUN_RANGE;
        for (const e of enemies) {
          if (e.dead || e.hidden) continue;
          const ex = e.x - nx, ey = e.y - ny, d = Math.hypot(ex, ey);
          if (ex > 0 && d < bd && Math.abs(Math.atan2(ey, ex)) < ARMADA_GUN_CONE) { bd = d; best = e; }
        }
        if (best) {
          c.gunCd = 0.8; c.beams.push({ x1: nx, y1: ny, x2: best.x, y2: best.y, life: 0.25 });
          damageEnemy(best, 40, 'armada'); Sfx.cannon(); shake = Math.max(shake, 3);
        }
      }
      // a steady trickle of small raids from the rear and flanks, never too many at once
      const raiders = enemies.filter((e) => e.hunt === c).length;
      const cap = Math.max(4, Math.round((6 + diff()) * D().foes));
      M.spawnT -= dt;
      if (M.spawnT <= 0) {
        M.spawnT = rand(4.5, 6.5) - Math.min(1.5, diff() * 0.5);
        const room = cap - raiders;
        if (room > 0) {
          const base = pick([Math.PI, Math.PI * 0.65, -Math.PI * 0.65]);
          const group = Math.random() < 0.45 ? ['drone', 'fighter'] : ['drone', 'drone', 'fighter'];
          for (const type of group.slice(0, room)) {
            const a = base + rand(-0.35, 0.35), r = rand(900, 1050);
            const x = clamp(c.x + Math.cos(a) * r, 40, world.w - 40), y = clamp(c.y + Math.sin(a) * r, 40, world.h - 40);
            mkEnemy(type, x, y, Object.assign({ hunt: c, keepOff: 360, convoyShooter: true }, type === 'drone' ? { hp: 1 } : {})); // drones die to a single shot
          }
        }
      }
      // kamikaze drones and anything that rams the bubble
      for (const e of enemies) {
        if (e.dead || e.hunt !== c) continue;
        if (inEllipse(e.x, e.y, c.x, c.y, c.rx + e.r, c.ry + e.r)) {
          if (e.type === 'drone') { hitConvoy(20); killEnemy(e, null); }
          else { const a = Math.atan2(e.y - c.y, e.x - c.x); e.vx = Math.cos(a) * 220; e.vy = Math.sin(a) * 220; }
        }
      }
    },
    bulletHit(b) {
      const c = M.convoy;
      if (!c || c.dead) return false;
      if (c.shield > 0 ? inEllipse(b.x, b.y, c.x, c.y, c.rx, c.ry) : inEllipse(b.x, b.y, c.x, c.y, c.rx * 0.62, c.ry * 0.5)) { hitConvoy(5); return true; }
      return false;
    },
    objective: () => 'ESCORT THE ARMADA  ' + Math.round(100 * clamp((M.convoy.x - 700) / (M.endX - 700), 0, 1)) + '%',
    nav: () => (dist(ship, M.convoy) > 500 ? M.convoy : null),
    done: () => M.convoy.x >= M.endX,
    hud() {
      const c = M.convoy;
      txt('ARMADA', W / 2 - 160, 78, 12, '#9fe8ff', 'right');
      bar(W / 2 - 150, 71, 140, 12, c.shield / c.shieldMax, '#9fe8ff', 'SHIELD', c.shield <= 0);
      bar(W / 2 + 10, 71, 140, 12, c.hull / c.hullMax, C.hull, 'HULL', c.hull < c.hullMax * 0.3);
    },
    drawBelow(vis) {
      const c = M.convoy;
      if (c.dead || !vis(c, 1200)) return;
      ctx.save(); ctx.translate(c.x, c.y);
      // the gun's field of fire
      ctx.fillStyle = '#9fe8ff'; ctx.globalAlpha = 0.04;
      ctx.beginPath(); ctx.moveTo(210, 0); ctx.arc(210, 0, ARMADA_GUN_RANGE, -ARMADA_GUN_CONE, ARMADA_GUN_CONE); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      const ship2 = (x, y, L, Wd, main) => {
        ctx.save(); ctx.translate(x, y);
        ctx.fillStyle = '#0d2233'; ctx.strokeStyle = '#9fe8ff'; ctx.lineWidth = main ? 3 : 2; glow('#9fe8ff', 8);
        ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.lineTo(L / 4, -Wd / 2); ctx.lineTo(-L / 2, -Wd / 2.4); ctx.lineTo(-L / 2 + 10, 0); ctx.lineTo(-L / 2, Wd / 2.4); ctx.lineTo(L / 4, Wd / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
        noGlow();
        ctx.fillStyle = '#ffd29a'; ctx.globalAlpha = 0.6 + 0.4 * Math.sin(c.t * 20 + x);
        ctx.fillRect(-L / 2 - 8, -Wd / 5, 8, Wd / 2.5); ctx.globalAlpha = 1;
        if (main) {
          ctx.strokeStyle = '#9fe8ff'; ctx.lineWidth = 2; ctx.strokeRect(-L / 6, -Wd / 4, L / 4, Wd / 2);
          ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(L / 2 - 10, 0); ctx.lineTo(L / 2 + 50, 0); ctx.stroke();
        }
        ctx.restore();
      };
      ship2(0, 0, 320, 72, true);
      for (const [x, y] of [[-170, -110], [-170, 110], [50, -125], [50, 125]]) ship2(x, y, 90, 26, false);
      // shield bubble
      if (c.shield > 0) {
        const f = c.shield / c.shieldMax;
        ctx.fillStyle = '#9fe8ff'; ctx.globalAlpha = 0.05 + 0.06 * f; ctx.beginPath(); ctx.ellipse(0, 0, c.rx, c.ry, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = c.flash > 0 ? '#ffffff' : '#9fe8ff'; ctx.globalAlpha = 0.35 + 0.5 * f; ctx.lineWidth = 2 + 3 * f; glow('#9fe8ff', 16);
        for (let i = 0; i < 10; i++) { const a = c.t * 0.3 + i * TAU / 10; ctx.beginPath(); ctx.ellipse(0, 0, c.rx, c.ry, 0, a, a + TAU / 10 - 0.08); ctx.stroke(); }
        noGlow(); ctx.globalAlpha = 1;
      }
      ctx.restore();
      ctx.lineCap = 'round';
      for (const b of c.beams) {
        ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = b.life * 4; ctx.lineWidth = 6; glow('#9fe8ff', 20);
        ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke(); noGlow();
      }
      ctx.globalAlpha = 1;
    },
  };

  // ---------------------------------------------------------------- 10. THE SPACE BETWEEN (dark)
  // An asteroid run with the lights out. The ship carries a small bubble of light; blue energy drops
  // (marked by blue arrows) widen it. Hot meteors, enemy fire and energy glow through the dark.
  const LIGHT_START = 170, LIGHT_STEP = 55, LIGHT_MAX = 640;
  const DARK_MISSION = {
    name: 'THE SPACE BETWEEN', type: 'dark', world: [11000, 2000], par: 110, meteors: 2.2,
    brief: 'An asteroid field with the lights out. Grab energy to widen the light - or run for the gate.',
    setup() {
      ship.y = 1000;
      spawnAsts(260 + 30 * diff(), 500, 10600);
      for (let i = 0; i < 6 + 2 * diff(); i++) mkEnemy('drone', rand(1500, 10200), rand(150, 1850), { dormant: true });
      for (let i = 0; i < 3 + diff(); i++) mkEnemy('fighter', rand(3000, 10000), rand(200, 1800), { dormant: true });
      M.gate = { x: 10700, y: 1000, r: 90 };
      M.light = LIGHT_START; M.lightShown = LIGHT_START; M.lit = 0; M.drops = 0;
      for (let x = 1100; x < 10200; x += rand(900, 1250)) {
        const y = Math.random() < 0.5 ? rand(150, 650) : rand(1350, 1850); // off the straight line to the gate
        mkPickup('light', x, y, 0.001, 0.001);
        const p = pickups[pickups.length - 1]; p.anchor = true; p.vx = p.vy = 0; p.life = Infinity; M.drops++;
      }
    },
    update(dt) { M.lightShown = lerp(M.lightShown, M.light, Math.min(1, dt * 3)); },
    objective: () => 'REACH THE JUMP GATE   LIGHT ' + M.lit + '/' + M.drops,
    nav: () => M.gate,
    done: () => dist(ship, M.gate) < M.gate.r,
    hud() {
      for (const p of pickups) if (p.type === 'light' && dist(p, ship) < 3200) edgeArrow(p.x, p.y, '#5fb8ff', 10);
    },
    drawScreen() {
      const sx = ship.x - cam.x, sy = ship.y - cam.y, r = M.lightShown, fade = clamp(1 - M.doneT * 1.5, 0, 1);
      if (fade <= 0) return;
      // pitch black outside the ship's light
      const g = ctx.createRadialGradient(sx, sy, r * 0.6, sx, sy, r);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + fade + ')');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // the stars still shine in the dark, except where an unseen rock passes in front of them
      const occ = [];
      for (const a of asts) { const x = a.x - cam.x, y = a.y - cam.y; if (x > -a.r && x < W + a.r && y > -a.r && y < H + a.r) occ.push([x, y, a.r * 0.92]); }
      for (const e of enemies) { const x = e.x - cam.x, y = e.y - cam.y; if (x > -40 && x < W + 40 && y > -40 && y < H + 40) occ.push([x, y, e.r]); }
      for (const st of stars) {
        const p = starXY(st, cam.x, cam.y);
        if (!p) continue;
        const ld = Math.hypot(p[0] - sx, p[1] - sy);
        if (ld < r * 0.6) continue; // inside the light it was drawn already
        let hidden = false;
        for (const o of occ) if ((p[0] - o[0]) * (p[0] - o[0]) + (p[1] - o[1]) * (p[1] - o[1]) < o[2] * o[2]) { hidden = true; break; }
        if (hidden) continue;
        ctx.globalAlpha = (0.35 + st.z) * fade * clamp((ld - r * 0.6) / (r * 0.4), 0, 1);
        ctx.fillStyle = st.c; ctx.fillRect(p[0], p[1], st.s, st.s);
      }
      ctx.globalAlpha = 1;
      // a few things give off their own light
      ctx.save(); ctx.translate(-cam.x, -cam.y);
      ctx.globalAlpha = fade; ctx.fillStyle = '#ffd0c8'; glow(C.bad, 12);
      for (const b of bullets) { ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, TAU); ctx.fill(); }
      ctx.fillStyle = C.bad; ctx.globalAlpha = 0.6 * fade;
      for (const e of enemies) if (!e.dormant && !e.dead) { ctx.beginPath(); ctx.arc(e.x, e.y, 3, 0, TAU); ctx.fill(); } // engine glints
      noGlow();
      for (const p of pickups) {
        if (p.type !== 'light') continue;
        ctx.globalAlpha = fade; glow('#5fb8ff', 18); ctx.strokeStyle = '#5fb8ff'; ctx.lineWidth = 2.5;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.t * 1.5);
        ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 0); ctx.lineTo(0, 13); ctx.lineTo(-9, 0); ctx.closePath(); ctx.stroke();
        ctx.restore(); noGlow();
      }
      const gt = M.gate;
      ctx.globalAlpha = 0.5 * fade; ctx.strokeStyle = C.hull; ctx.lineWidth = 3; glow(C.hull, 14);
      ctx.beginPath(); ctx.arc(gt.x, gt.y, gt.r + 12, 0, TAU); ctx.stroke(); noGlow();
      ctx.restore(); ctx.globalAlpha = 1;
    },
  };

  // ---------------------------------------------------------------- 11. LUNACY (moon orbit)
  // The ship is in a circular orbit that carries it round the moon. Flying in or out changes the
  // orbit's height; it always stays round. Raiders attack in waves.
  function moonDrift(o, dt) {
    const m = M.moon, dx = o.x - m.x, dy = o.y - m.y, r = Math.hypot(dx, dy) || 1;
    const v = 150 * Math.sqrt(600 / Math.max(r, m.R + 20)); // lower orbits go round faster
    o.x += -dy / r * v * dt; o.y += dx / r * v * dt;
  }
  function placeBases() {
    const m = M.moon;
    for (const b of M.bases) { const a = b.ang + m.rot; b.x = m.x + Math.cos(a) * (m.R + 6); b.y = m.y + Math.sin(a) * (m.R + 6); }
  }
  function hitBase(b, dmg) {
    if (b.dead) return;
    b.hp -= dmg * D().dmg; b.hitT = 0;
    addParts(b.x, b.y, 6, '#7fd8ff', 100, 0.4, 2.5);
    if (b.hp <= 0) {
      b.hp = 0; b.dead = true; explode(b.x, b.y, 1.1, '#7fd8ff');
      const left = M.bases.filter((o) => !o.dead).length;
      toast = left ? 'BASE LOST - ' + left + ' LEFT' : ''; toastT = 2.5;
      if (!left) failMission('THE MOON BASES HAVE FALLEN');
    }
  }
  // the raider aims for a base round the far side from the ship, so the crew has to travel
  function pickBase() {
    const alive = M.bases.filter((b) => !b.dead);
    if (!alive.length) return null;
    const sa = Math.atan2(ship.y - M.moon.y, ship.x - M.moon.x);
    alive.sort((p, q) => Math.abs(angDiff(Math.atan2(q.y - M.moon.y, q.x - M.moon.x), sa)) - Math.abs(angDiff(Math.atan2(p.y - M.moon.y, p.x - M.moon.x), sa)));
    return alive[Math.floor(Math.random() * Math.ceil(alive.length / 2))];
  }
  const MOON_MISSION = {
    name: 'LUNACY', type: 'moon', world: [3600, 3600], par: 130,
    brief: 'Raiders are bombing the domed bases on the moon. Ride the orbit round and defend them.',
    setup() {
      M.moon = { x: 1800, y: 1800, R: 330, rot: 0, craters: [] };
      for (let i = 0; i < 16; i++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 280; M.moon.craters.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, r: rand(12, 46) }); }
      ship.x = 1800 - 650; ship.y = 1800;
      M.wave = 0; M.waves = 5; M.waveT = 3; M.bonus = false;
      M.bases = [];
      for (let i = 0; i < 5; i++) M.bases.push({ ang: i * TAU / 5 + rand(-0.2, 0.2), hp: 100, max: 100, x: 0, y: 0, vx: 0, vy: 0, r: 30, dead: false, hitT: 9 });
      placeBases();
      for (let i = 0; i < 24; i++) {
        const a = Math.random() * TAU, r = rand(470, 1350);
        const ast = mkAst(1800 + Math.cos(a) * r, 1800 + Math.sin(a) * r, Math.random() < 0.6 ? 0 : 1, 0, 0);
        ast.moonOrbit = true; asts.push(ast);
      }
    },
    update(dt) {
      const m = M.moon;
      m.rot += 0.02 * dt;
      placeBases();
      for (const b of M.bases) b.hitT += dt;
      for (const e of enemies) {
        if (e.hunt && e.hunt.dead) e.hunt = pickBase() || undefined; // that base is gone: pick another
        if (e.type === 'drone' && e.hunt && !e.hunt.dead && dist(e, e.hunt) < e.hunt.r + e.r + 6) { hitBase(e.hunt, 20); killEnemy(e, null); }
      }
      if (M.wave >= M.waves && enemies.length === 0 && !M.bonus) {
        M.bonus = true;
        const n = M.bases.filter((b) => !b.dead).length;
        if (n) addScore(1000 * n * (1 + G.loop), ship.x, ship.y - 40);
      }
      if (M.doneT === 0) moonDrift(ship, dt);
      for (const a of asts) if (a.moonOrbit) moonDrift(a, dt);
      for (const p of pickups) moonDrift(p, dt);
      // the surface
      const dx = ship.x - m.x, dy = ship.y - m.y, d = Math.hypot(dx, dy) || 1;
      if (d < m.R + 16) {
        const nx = dx / d, ny = dy / d, vn = ship.vx * nx + ship.vy * ny;
        ship.x = m.x + nx * (m.R + 16); ship.y = m.y + ny * (m.R + 16);
        if (vn < 0) { ship.vx -= nx * vn * 1.6; ship.vy -= ny * vn * 1.6; }
        if (ship.inv <= 0) { hurt(15); addText(ship.x, ship.y - 40, 'SURFACE IMPACT', C.bad); }
      }
      for (const a of asts) if (!a.dead && dist(a, m) < m.R + a.r * 0.5) { a.dead = true; addParts(a.x, a.y, 10, C.rock, 80, 0.5, 2.5); }
      for (const e of enemies) {
        const ex = e.x - m.x, ey = e.y - m.y, ed = Math.hypot(ex, ey) || 1;
        if (ed < m.R + e.r + 10) { e.x = m.x + ex / ed * (m.R + e.r + 10); e.y = m.y + ey / ed * (m.R + e.r + 10); }
      }
      // waves
      if (enemies.length === 0 && M.wave < M.waves) {
        M.waveT -= dt;
        if (M.waveT <= 0) {
          M.wave++; M.waveT = 3;
          const f = Math.round((1 + M.wave + diff()) * D().foes), dr = Math.round((2 + M.wave + diff()) * D().foes);
          // each wave strikes at one base; most raiders go for it, a few come for the ship
          const target = pickBase();
          const base = target ? Math.atan2(target.y - m.y, target.x - m.x) : Math.random() * TAU;
          for (let i = 0; i < f + dr; i++) {
            const a = base + rand(-0.6, 0.6), r = rand(1450, 1700);
            const forBase = target && Math.random() < 0.75;
            mkEnemy(i < f ? 'fighter' : 'drone', clamp(m.x + Math.cos(a) * r, 40, world.w - 40), clamp(m.y + Math.sin(a) * r, 40, world.h - 40), forBase ? { hunt: target, keepOff: 230, convoyShooter: true } : {});
          }
          toast = 'WAVE ' + M.wave + ' OF ' + M.waves; toastT = 2;
        }
      }
    },
    blocks: (x, y) => Math.hypot(x - M.moon.x, y - M.moon.y) < M.moon.R,
    bulletHit(b) {
      for (const base of M.bases) if (!base.dead && Math.hypot(b.x - base.x, b.y - base.y) < base.r + 4) { hitBase(base, 5); return true; }
      return false;
    },
    hud() {
      // bases under fire are flagged at the screen edge
      for (const b of M.bases) if (!b.dead && b.hitT < 1.5) edgeArrow(b.x, b.y, '#7fd8ff', 13, 'BASE');
    },
    objective: () => (M.wave === 0 ? 'DEFEND THE BASES' : 'WAVE ' + M.wave + '/' + M.waves + '   HOSTILES ' + enemies.length) + '   BASES ' + M.bases.filter((b) => !b.dead).length + '/5',
    nav: () => null,
    done: () => M.wave >= M.waves && enemies.length === 0,
    drawBelow(vis) {
      const m = M.moon;
      // a faint guide showing the orbit we are on
      const r = dist(ship, m);
      ctx.strokeStyle = C.pilot; ctx.globalAlpha = 0.12; ctx.lineWidth = 2; ctx.setLineDash([6, 14]);
      ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, TAU); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (!vis(m, m.R + 60)) return;
      ctx.save(); ctx.translate(m.x, m.y);
      const g = ctx.createRadialGradient(-m.R * 0.35, -m.R * 0.35, m.R * 0.1, 0, 0, m.R);
      g.addColorStop(0, '#d9dde4'); g.addColorStop(0.6, '#8a909c'); g.addColorStop(1, '#3b404a');
      ctx.fillStyle = g; glow('#c9d4e8', 30); ctx.beginPath(); ctx.arc(0, 0, m.R, 0, TAU); ctx.fill(); noGlow();
      ctx.save(); ctx.beginPath(); ctx.arc(0, 0, m.R, 0, TAU); ctx.clip(); ctx.rotate(m.rot);
      for (const c of m.craters) {
        ctx.fillStyle = 'rgba(40,44,54,0.35)'; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(230,235,245,0.25)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(c.x - 2, c.y - 2, c.r, Math.PI, Math.PI * 1.6); ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
      for (const b of M.bases) {
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang + m.rot + Math.PI / 2);
        if (b.dead) {
          ctx.fillStyle = '#3b404a'; ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-24, 6); ctx.lineTo(-12, -6); ctx.lineTo(-2, 2); ctx.lineTo(8, -9); ctx.lineTo(24, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
        } else {
          const hit = b.hitT < 0.15;
          ctx.fillStyle = '#20283a'; ctx.fillRect(-30, -2, 60, 10);
          ctx.fillStyle = 'rgba(127,216,255,0.25)'; ctx.strokeStyle = hit ? '#ffffff' : '#7fd8ff'; ctx.lineWidth = 2.5; glow('#7fd8ff', hit ? 20 : 10);
          ctx.beginPath(); ctx.arc(0, -2, 24, Math.PI, TAU); ctx.closePath(); ctx.fill(); ctx.stroke(); noGlow();
          ctx.fillStyle = Math.floor(stateT * 2 + b.ang * 3) % 2 ? '#ffe14d' : '#7a6a20';
          for (const x of [-12, 0, 12]) ctx.fillRect(x - 2, -10, 4, 4);
        }
        ctx.restore();
        if (!b.dead) { const a = b.ang + m.rot; bar(b.x + Math.cos(a) * 44 - 22, b.y + Math.sin(a) * 44 - 3, 44, 6, b.hp / b.max, b.hp < 35 ? C.bad : '#7fd8ff'); }
      }
    },
  };

  // ---------------------------------------------------------------- 12. PLANETFALL (final boss)
  // An enemy capital ship hangs along the top of the map over Earth, its six heavy cannons firing
  // beams down at the planet. Kill the cannons and recover six pods, board the hangar, then the
  // crew sabotage it step by step (pilot locks on, gunner hits the generator, engineer pulses)
  // and race to the safe zone before it blows.
  const MISSILE_LOCK = 1.6; // seconds sitting still before a launcher fires
  const PF_GONE = 2.4; // seconds into the finale when the capital ship breaks up
  const PF = { W: 4800, H: 3000, hangarX: 2400, hangarHalf: 120, hangarTop: 190, bottom: 380, earthR: 7000, safe: { x: 430, y: 1750, r: 110 }, escape: 60 };
  function pfEarthY(x) { const cx = PF.W / 2, cy = PF.H - 260 + PF.earthR; return cy - Math.sqrt(Math.max(0, PF.earthR * PF.earthR - (x - cx) * (x - cx))); }
  function pfHullBottom(x) {
    if (x < 300 || x > 4500) return -1e9;
    if (M.gone) return -1e9;
    let b = PF.bottom;
    if (x < 800) b = lerp(130, PF.bottom, (x - 300) / 500);
    else if (x > 4000) b = lerp(PF.bottom, 130, (x - 4000) / 500);
    if (M.hangarOpen > 0.6 && Math.abs(x - PF.hangarX) < PF.hangarHalf) b = PF.hangarTop;
    return b;
  }
  function pfHullBottomRaw(x) {
    if (x < 300 || x > 4500) return -1e9;
    if (x < 800) return lerp(130, PF.bottom, (x - 300) / 500);
    if (x > 4000) return lerp(PF.bottom, 130, (x - 4000) / 500);
    return PF.bottom;
  }
  function pfInHangar(o) { return M.hangarOpen > 0.6 && Math.abs(o.x - PF.hangarX) < PF.hangarHalf - 12 && o.y > PF.hangarTop && o.y < PF.bottom + 20; }
  const PLANETFALL_MISSION = {
    name: 'PLANETFALL', type: 'final', world: [PF.W, PF.H], par: 300, meteors: 2.8,
    brief: 'A capital ship is attacking Earth. Silence its cannons, save the pods, then blow it from inside.',
    setup() {
      ship.x = 300; ship.y = 1500;
      M.cannons = [900, 1450, 2000, 2800, 3350, 3900].map((x, i) => ({ x, y: PF.bottom + 30, vx: 0, vy: 0, r: 26, hp: 30 + 10 * diff(), maxHp: 30 + 10 * diff(), dead: false, st: 'idle', t: 1.5 + i * 0.9, flash: 0 }));
      M.gen = { x: PF.hangarX, y: PF.hangarTop + 26, vx: 0, vy: 0, r: 24, dead: false };
      // missile launchers: they lock on to a ship that sits still, then fire a homing missile
      M.launchers = [1175, 2620, 3625].map((x) => ({ x, y: PF.bottom + 20, vx: 0, vy: 0, r: 20, hp: 24 + 8 * diff(), maxHp: 24 + 8 * diff(), dead: false, lock: 0, cd: 2, ang: Math.PI / 2, flash: 0 }));
      // drifting rocks between the ship and the planet
      for (let i = 0; i < 18; i++) {
        const x = rand(500, 4400), y = rand(650, pfEarthY(x) - 160);
        asts.push(mkAst(x, y, Math.random() < 0.55 ? 0 : 1, rand(-70, 70), rand(-50, 50)));
      }
      // hull detail, laid out once
      M.greebles = [];
      for (let i = 0; i < 150; i++) {
        const x = rand(560, 4240), kind = pick(['box', 'box', 'dome', 'vent', 'mast', 'pipe']);
        const top = 8, bot = Math.min(PF.bottom, pfHullBottomRaw(x)) - 34;
        if (bot - top < 40) continue;
        M.greebles.push({ kind, x, y: rand(top, bot), w: rand(20, 90), h: rand(12, 44), p: Math.random() * 10 });
      }
      M.hangarOpen = 0; M.seq = 0; M.lockT = 0; M.locked = false; M.boomT = 0; M.blasts = []; M.safeT = 0; M.escT = PF.escape; M.gone = false; M.fxT = 0;
      M.total = 6; M.rescued = 0; M.spawnT = 4;
      for (const [x, y] of [[900, 1550], [1600, 2350], [2400, 1250], [3200, 2250], [3950, 1500], [4450, 2350]]) {
        mkPickup('pod', x, y, 0.001, 0.001); const p = pickups[pickups.length - 1]; p.anchor = true; p.vx = p.vy = 0;
      }
    },
    update(dt) {
      const alive = M.cannons.filter((c) => !c.dead);
      // cannons: idle, charge (a warning line), then a heavy beam straight down at the planet
      for (const c of M.cannons) {
        c.flash = Math.max(0, c.flash - dt);
        if (c.dead || M.seq >= 4) continue;
        c.t -= dt;
        if (c.t <= 0) {
          if (c.st === 'idle') { c.st = 'charge'; c.t = 1.4; }
          else if (c.st === 'charge') { c.st = 'fire'; c.t = 1.3; Sfx.boom(0.4); }
          else { c.st = 'idle'; c.t = rand(2.5, 4.5) * D().fire; }
        }
        if (c.st === 'fire' && Math.abs(ship.x - c.x) < 34 && ship.y > c.y && ship.y < pfEarthY(c.x)) {
          if (ship.inv <= 0) { hurt(16); addText(ship.x, ship.y - 40, 'BEAM!', C.bad); }
        }
        if (c.st === 'fire') for (const p of pickups) if (Math.abs(p.x - c.x) < 30 && p.type !== 'pod') p.life = 0;
      }
      // fighters and drones launch from the hull
      if (M.seq < 4) {
        M.spawnT -= dt;
        if (M.spawnT <= 0) {
          M.spawnT = 3 - Math.min(1, diff() * 0.4);
          if (enemies.filter((e) => e.type !== 'missile').length < Math.max(4, Math.round((9 + 2 * diff()) * D().foes))) mkEnemy(Math.random() < 0.45 ? 'fighter' : 'drone', rand(800, 4000), PF.bottom + 40, { vy: 120 });
        }
      }
      // missile launchers: lock on while the ship sits still, then fire
      const still = Math.hypot(ship.vx, ship.vy) < 90 && M.seq < 4 && M.doneT === 0;
      M.lockMax = 0;
      for (const L of M.launchers) {
        L.flash = Math.max(0, L.flash - dt);
        if (L.dead || M.seq >= 4) continue;
        L.ang = turnTo(L.ang, Math.atan2(ship.y - L.y, ship.x - L.x), 3 * dt);
        L.cd -= dt;
        if (still && L.cd <= 0 && dist(L, ship) < 1600) L.lock += dt; else L.lock = Math.max(0, L.lock - dt * 2);
        M.lockMax = Math.max(M.lockMax, L.lock / MISSILE_LOCK);
        if (L.lock >= MISSILE_LOCK) {
          L.lock = 0; L.cd = 5;
          mkEnemy('missile', L.x + Math.cos(L.ang) * 26, L.y + Math.sin(L.ang) * 26, { vx: Math.cos(L.ang) * 200, vy: Math.sin(L.ang) * 200, life: 7, ang: L.ang });
          Sfx.cannon(); addText(ship.x, ship.y - 50, 'MISSILE INCOMING!', C.bad);
        }
      }
      if (M.lockMax > 0) { M.beepT = (M.beepT || 0) - dt; if (M.beepT <= 0) { M.beepT = 0.45 - 0.3 * M.lockMax; Sfx.alarm(); } }
      for (const a of asts) {
        const ab = pfHullBottom(a.x);
        if (a.y - a.r < ab) { a.y = ab + a.r; a.vy = Math.abs(a.vy) + 20; }
        const aey = pfEarthY(a.x);
        if (a.y + a.r > aey) { a.y = aey - a.r; a.vy = -Math.abs(a.vy) - 20; }
      }
      // the hull, the hangar and the planet are solid
      const hb = pfHullBottom(ship.x);
      if (ship.y - 16 < hb) {
        ship.y = hb + 16; if (ship.vy < 0) ship.vy = -ship.vy * 0.4 + 40;
        if (ship.inv <= 0 && !pfInHangar(ship)) { hurt(6); addParts(ship.x, ship.y - 16, 6, C.white, 100, 0.3, 2); }
      }
      if (M.hangarOpen > 0.6 && ship.y < PF.bottom && Math.abs(ship.x - PF.hangarX) > PF.hangarHalf - 16 && Math.abs(ship.x - PF.hangarX) < PF.hangarHalf + 30) {
        ship.x = PF.hangarX + Math.sign(ship.x - PF.hangarX) * (PF.hangarHalf - 16); ship.vx *= -0.3;
      }
      const ey = pfEarthY(ship.x);
      if (ship.y + 16 > ey) {
        ship.y = ey - 16; if (ship.vy > 0) ship.vy = -ship.vy * 0.5 - 60;
        if (ship.inv <= 0) { hurt(8); addText(ship.x, ship.y - 40, 'ATMOSPHERE!', C.bad); }
      }
      for (const e of enemies) { const eb = pfHullBottom(e.x); if (e.y < eb + e.r) e.y = eb + e.r; const eey = pfEarthY(e.x); if (e.y > eey - e.r) e.y = eey - e.r; }
      // the boarding sequence
      if (alive.length === 0 && M.seq < 4) M.hangarOpen = Math.min(1, M.hangarOpen + dt / 1.5);
      const inside = pfInHangar(ship);
      if (M.seq === 0 && inside && M.rescued >= M.total) { M.seq = 1; Sfx.ui(); }
      if (M.seq >= 1 && M.seq <= 3) {
        M.locked = inside && ship.field;
        if (M.locked) {
          ship.x = lerp(ship.x, PF.hangarX, Math.min(1, dt * 4)); ship.y = lerp(ship.y, PF.hangarTop + 110, Math.min(1, dt * 4));
          ship.vx *= Math.exp(-6 * dt); ship.vy *= Math.exp(-6 * dt);
          ship.ang = turnTo(ship.ang, -Math.PI / 2, 4 * dt);
        }
        if (M.seq === 1 && M.locked) { M.lockT += dt; if (M.lockT > 1.2) { M.seq = 2; Sfx.ui(); } }
      }
      if (M.seq === 4) {
        M.escT -= dt;
        M.fxT -= dt;
        if (M.fxT <= 0) {
          M.fxT = 0.18;
          explode(rand(400, 4400), rand(40, PF.bottom), rand(0.4, 1.1), pick([C.bad, C.eng, '#ffffff']));
          if (Math.random() < 0.5) { const a = mkAst(rand(600, 4200), PF.bottom + 30, Math.random() < 0.6 ? 0 : 1, rand(-40, 40), rand(120, 220)); a.fast = true; asts.push(a); }
        }
        const sz = PF.safe, inZone = dist(ship, sz) < sz.r, slow = Math.hypot(ship.vx, ship.vy) < 70;
        if (inZone && slow) M.safeT += dt; else M.safeT = Math.max(0, M.safeT - dt * 2);
        if (M.safeT > 1.5) { M.seq = 5; M.boomT = 0; Sfx.fanfare(); }
        else if (M.escT <= 0) { ship.inv = 0; hurt(1000); M.failText = 'CAUGHT IN THE BLAST'; }
      }
      if (M.seq === 5) {
        M.boomT += dt;
        M.fxT -= dt;
        // the camera pans up first, then chain explosions run along the hull, then it goes
        if (M.fxT <= 0 && M.boomT > 0.8 && M.boomT < PF_GONE) {
          M.fxT = 0.09;
          const x = clamp(cam.x + rand(0, W), 320, 4480), y = rand(30, PF.bottom - 20);
          explode(x, y, rand(0.6, 1.4), pick([C.bad, C.eng, '#ffffff', '#ff8a3c']));
          M.blasts.push({ x, y, r: rand(50, 150), life: 0.6, max: 0.6 });
        }
        for (const bl of M.blasts) bl.life -= dt;
        M.blasts = M.blasts.filter((bl) => bl.life > 0);
        if (M.boomT > PF_GONE && !M.gone) {
          M.gone = true; shake = 40; Sfx.boom(2); Sfx.boom(1.5);
          for (let i = 0; i < 14; i++) M.blasts.push({ x: clamp(cam.x + rand(0, W), 300, 4500), y: rand(0, PF.bottom), r: rand(160, 320), life: 1.1, max: 1.1 });
          parts.length = 0;
          for (let i = 0; i < 650; i++) parts.push({ x: clamp(cam.x + rand(-200, W + 200), 300, 4500), y: rand(0, PF.bottom), vx: rand(-260, 260), vy: rand(-80, 320), life: rand(1, 2.5), max: 2.5, color: pick(['#7d8aa3', '#b8c7dd', C.eng, '#ffffff']), size: rand(2, 6) });
        }
      }
    },
    shotHit(s) {
      if (M.seq === 2 && Math.hypot(s.x - M.gen.x, s.y - M.gen.y) < M.gen.r + 6) {
        if (s.torp) {
          M.seq = 3; M.gen.dead = true; ship.pulse = 0;
          explode(M.gen.x, M.gen.y, 1, '#9fe8ff');
          toast = 'GENERATOR DOWN - PULSE RECHARGED'; toastT = 2.5;
        } else addParts(s.x, s.y, 4, '#9fe8ff', 100, 0.3, 2);
        return M.gen;
      }
      for (const L of M.launchers) {
        if (L.dead || Math.hypot(s.x - L.x, s.y - L.y) > L.r + 4) continue;
        L.hp -= s.dmg; L.flash = 0.08;
        if (L.hp <= 0) { L.dead = true; explode(L.x, L.y, 0.8, C.bad); addScore(800 * (1 + G.loop), L.x, L.y + 40); }
        return L;
      }
      for (const c of M.cannons) {
        if (c.dead || Math.hypot(s.x - c.x, s.y - c.y) > c.r + 4) continue;
        c.hp -= s.dmg; c.flash = 0.08;
        if (c.hp <= 0) { c.dead = true; explode(c.x, c.y, 1, C.bad); addScore(1500 * (1 + G.loop), c.x, c.y + 40); }
        return c;
      }
      return false;
    },
    blocks: (x, y) => y < pfHullBottom(x) - 6 || y > pfEarthY(x),
    pulse() {
      for (const L of M.launchers) if (!L.dead && dist(L, ship) < PULSE_R + L.r) { L.hp -= 12; L.flash = 0.15; if (L.hp <= 0) { L.dead = true; explode(L.x, L.y, 0.8, C.bad); } }
      for (const c of M.cannons) if (!c.dead && dist(c, ship) < PULSE_R + c.r) { c.hp -= 12; c.flash = 0.15; if (c.hp <= 0) { c.dead = true; explode(c.x, c.y, 1, C.bad); addScore(1500 * (1 + G.loop), c.x, c.y + 40); } }
      if (M.seq === 3) {
        M.seq = 4; M.locked = false; M.escT = PF.escape;
        for (const e of enemies.slice()) killEnemy(e, null);
        bullets.length = 0;
        toast = 'REACTOR CRITICAL - GET OUT!'; toastT = 3; shake = 25; Sfx.boom(1.5);
        ship.vy = 160;
      }
    },
    lockables: () => (M.seq === 2 ? [M.gen] : M.cannons.concat(M.launchers).filter((c) => !c.dead)),
    autoTarget: () => (M.seq === 2 && M.locked ? M.gen : null),
    wantPulse: () => M.seq === 3,
    objective: () => {
      const left = M.cannons.filter((c) => !c.dead).length;
      if (M.seq === 0) {
        if (left || M.rescued < M.total) return 'CANNONS ' + (6 - left) + '/6   PODS ' + M.rescued + '/' + M.total;
        return 'HANGAR OPEN - FLY INSIDE';
      }
      if (M.seq <= 3) return 'SABOTAGE THE SHIP';
      if (M.seq === 4) return 'REACH THE SAFE ZONE AND STOP   0:' + String(Math.max(0, Math.ceil(M.escT))).padStart(2, '0');
      return 'GET CLEAR...';
    },
    nav: () => {
      if (M.seq === 4) return PF.safe;
      let best = null, bd = 1e9;
      for (const p of pickups) if (p.type === 'pod') { const d = dist(p, ship); if (d < bd) { bd = d; best = p; } }
      if (best) return best;
      for (const c of M.cannons) if (!c.dead) { const d = dist(c, ship); if (d < bd) { bd = d; best = c; } }
      if (best) return best;
      return M.seq < 4 ? { x: PF.hangarX, y: PF.hangarTop + 110 } : null;
    },
    done: () => M.seq === 5 && M.boomT > PF_GONE + 2.8,
    camera: () => (M.seq === 5 ? { x: PF.hangarX, y: 380 } : null),
    drawAbove() {
      if (M.lockMax > 0 && M.seq < 4) {
        // targeting brackets closing in on a ship that sits still
        const k = M.lockMax, r = 70 - 40 * k;
        ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.5 + 0.5 * k;
        for (let q = 0; q < 4; q++) {
          const a = q * TAU / 4 + TAU / 8 + stateT * 2;
          ctx.beginPath(); ctx.arc(ship.x, ship.y, r, a - 0.35, a + 0.35); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        txt('MISSILE LOCK - MOVE!', ship.x, ship.y - r - 16, 13, C.bad, 'center', 0.5 + 0.5 * Math.sin(stateT * 20));
      }
      for (const bl of M.blasts || []) {
        const k = bl.life / bl.max, r = bl.r * (1.15 - k * 0.5);
        const g = ctx.createRadialGradient(bl.x, bl.y, 0, bl.x, bl.y, r);
        g.addColorStop(0, 'rgba(255,255,240,' + k + ')'); g.addColorStop(0.4, 'rgba(255,190,90,' + 0.8 * k + ')'); g.addColorStop(1, 'rgba(255,80,40,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bl.x, bl.y, r, 0, TAU); ctx.fill();
      }
    },
    drawScreen() {
      if (M.seq !== 5 || M.boomT < PF_GONE) return;
      const k = clamp(1 - (M.boomT - PF_GONE) / 0.7, 0, 1); // white-out as it blows
      ctx.fillStyle = '#ffffff'; ctx.globalAlpha = k * 0.9; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    },
    hud() {
      let msg = null, col = C.white;
      if (M.seq === 0 && M.hangarOpen > 0.6 && M.rescued < M.total) { msg = 'RECOVER ALL ' + M.total + ' PODS, THEN BOARD THE HANGAR'; col = C.hull; }
      else if (M.seq === 1) { msg = 'PILOT: HOLD B3 TO LOCK THE SHIP IN'; col = C.pilot; }
      else if (M.seq === 2) { msg = M.locked ? 'GUNNER: FIRE A MISSILE AT THE SHIELD GENERATOR' : 'PILOT: HOLD THE LOCK (B3)!'; col = M.locked ? C.gun : C.pilot; }
      else if (M.seq === 3) { msg = M.locked ? 'ENGINEER: FIRE THE PULSE!' : 'PILOT: HOLD THE LOCK (B3)!'; col = M.locked ? C.eng : C.pilot; }
      else if (M.seq === 4) { msg = dist(ship, PF.safe) < PF.safe.r ? 'NOW STOP!' : 'GET TO THE SAFE ZONE!'; col = C.bad; }
      if (msg) txt(msg, W / 2, 92, 24, col, 'center', Math.floor(stateT * 3) % 2 ? 1 : 0.65);
    },
    drawBelow(vis) {
      // Earth along the bottom edge
      const cx = PF.W / 2, cy = PF.H - 260 + PF.earthR;
      if (cam.y + H > PF.H - 700) {
        const g = ctx.createRadialGradient(cx - 900, cy - PF.earthR + 200, 200, cx, cy - PF.earthR + 1600, 2600);
        g.addColorStop(0, '#3fa0ff'); g.addColorStop(0.5, '#1d5fb0'); g.addColorStop(1, '#0a1f45');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, PF.earthR, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(150,210,255,0.7)'; ctx.lineWidth = 6; glow('#7cc8ff', 30);
        ctx.beginPath(); ctx.arc(cx, cy, PF.earthR + 4, 0, TAU); ctx.stroke(); noGlow();
        ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 14; ctx.lineCap = 'round';
        for (let i = 0; i < 9; i++) { const a = -Math.PI / 2 + (i - 4) * 0.045 + Math.sin(stateT * 0.05 + i) * 0.004; ctx.beginPath(); ctx.arc(cx, cy, PF.earthR - 50 - (i % 3) * 45, a, a + 0.025); ctx.stroke(); }
      }
      // safe zone during the escape
      if (M.seq >= 4) {
        const sz = PF.safe;
        ctx.strokeStyle = C.hull; ctx.lineWidth = 3; ctx.setLineDash([14, 10]); ctx.lineDashOffset = -stateT * 30; glow(C.hull, 14);
        ctx.beginPath(); ctx.arc(sz.x, sz.y, sz.r, 0, TAU); ctx.stroke(); ctx.setLineDash([]); noGlow();
        if (M.safeT > 0) { ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(sz.x, sz.y, sz.r, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(M.safeT / 1.5, 0, 1)); ctx.stroke(); }
        txt('SAFE ZONE', sz.x, sz.y - sz.r - 18, 14, C.hull);
      }
      // cannon beams
      for (const c of M.cannons) {
        if (c.dead || M.seq >= 4 || c.st === 'idle') continue;
        const y2 = pfEarthY(c.x);
        if (c.st === 'charge') {
          ctx.strokeStyle = C.bad; ctx.globalAlpha = 0.35 + 0.35 * Math.sin(stateT * 40); ctx.lineWidth = 2; ctx.setLineDash([10, 12]);
          ctx.beginPath(); ctx.moveTo(c.x, c.y + 20); ctx.lineTo(c.x, y2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = 'rgba(255,90,79,0.25)'; ctx.fillRect(c.x - 34, c.y, 68, y2 - c.y);
          glow('#ff8a7a', 30); ctx.fillStyle = '#ffd6cf'; ctx.fillRect(c.x - 12 + Math.sin(stateT * 60) * 2, c.y, 24, y2 - c.y); noGlow();
          addParts(c.x + rand(-30, 30), y2, 1, '#ffd29a', 160, 0.4, 3);
        }
      }
      if (M.gone) return;
      // the capital ship (its own design: a long armoured carrier with stepped decks)
      ctx.save();
      ctx.fillStyle = '#161d2b'; ctx.strokeStyle = '#7d8aa3'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(300, -60); ctx.lineTo(300, 130);
      const xs = [];
      for (let x = 300; x <= 4500; x += 50) xs.push(x);
      for (const e of [-1, 1]) for (const d of [-0.5, 0.5]) xs.push(PF.hangarX + e * PF.hangarHalf + d); // square hangar corners
      xs.sort((a, b) => a - b);
      for (const x of xs) { const b = pfHullBottom(x); if (b > -1e8) ctx.lineTo(x, b); }
      ctx.lineTo(4500, 130); ctx.lineTo(4500, -60); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#2c374d'; ctx.lineWidth = 2;
      for (let x = 400; x < 4400; x += 160) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Math.max(0, Math.min(PF.bottom, pfHullBottom(x)) - 30)); ctx.stroke(); }
      for (const y of [90, 200, 300]) { ctx.beginPath(); ctx.moveTo(700, y); ctx.lineTo(4100, y); ctx.stroke(); }
      ctx.fillStyle = '#212b3f'; ctx.strokeStyle = '#8f9cb5';
      for (const [x, w, h] of [[1150, 380, 150], [2950, 460, 170], [1900, 220, 110], [3700, 260, 120]]) { ctx.fillRect(x, 20, w, h); ctx.strokeRect(x, 20, w, h); }
      for (let i = 0; i < 26; i++) { const x = 500 + i * 150, on = Math.floor(stateT * 2 + i) % 3 === 0; ctx.fillStyle = on ? C.bad : '#4a2030'; ctx.fillRect(x, PF.bottom - 22, 8, 8); }
      // detail: blocks, sensor domes, vents, masts and pipe runs
      for (const g of M.greebles) {
        if (g.x < cam.x - 120 || g.x > cam.x + W + 120) continue;
        ctx.strokeStyle = '#8f9cb5'; ctx.lineWidth = 1.5;
        if (g.kind === 'box') {
          ctx.fillStyle = '#263148'; ctx.fillRect(g.x, g.y, g.w, g.h); ctx.strokeRect(g.x, g.y, g.w, g.h);
          ctx.fillStyle = '#1a2233'; ctx.fillRect(g.x + 4, g.y + 4, g.w * 0.4, g.h - 8);
          if (Math.floor(stateT * 1.5 + g.p) % 4 === 0) { ctx.fillStyle = '#9fe8ff'; ctx.fillRect(g.x + g.w - 8, g.y + 3, 4, 4); }
        } else if (g.kind === 'dome') {
          ctx.fillStyle = '#2c3850'; ctx.beginPath(); ctx.arc(g.x, g.y + 14, 14, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(g.x, g.y + 14); ctx.lineTo(g.x + Math.cos(stateT * 0.6 + g.p) * 20, g.y + 14 + Math.sin(stateT * 0.6 + g.p) * 20); ctx.stroke();
        } else if (g.kind === 'vent') {
          ctx.fillStyle = '#10151f'; ctx.fillRect(g.x, g.y, g.w * 0.6, 18); ctx.strokeRect(g.x, g.y, g.w * 0.6, 18);
          for (let k = 6; k < g.w * 0.6 - 3; k += 6) { ctx.beginPath(); ctx.moveTo(g.x + k, g.y + 3); ctx.lineTo(g.x + k, g.y + 15); ctx.stroke(); }
        } else if (g.kind === 'mast') {
          ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x, g.y + g.h + 10); ctx.moveTo(g.x - 8, g.y + 8); ctx.lineTo(g.x + 8, g.y + 8); ctx.stroke();
          ctx.fillStyle = Math.floor(stateT * 2 + g.p) % 2 ? C.bad : '#4a2030'; ctx.beginPath(); ctx.arc(g.x, g.y, 3, 0, TAU); ctx.fill();
        } else {
          ctx.strokeStyle = '#3d4a63'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x + g.w * 2, g.y); ctx.stroke();
          ctx.fillStyle = '#56637d'; for (let k = 0; k <= 2; k++) ctx.fillRect(g.x + k * g.w - 3, g.y - 5, 6, 10);
        }
      }
      // armour skirt along the underside
      ctx.fillStyle = '#1f2838'; ctx.strokeStyle = '#7d8aa3'; ctx.lineWidth = 1.5;
      for (let x = 820; x < 3980; x += 90) {
        if (Math.abs(x + 20 - PF.hangarX) < PF.hangarHalf + 40) continue;
        ctx.beginPath(); ctx.moveTo(x, PF.bottom); ctx.lineTo(x + 10, PF.bottom + 9); ctx.lineTo(x + 34, PF.bottom + 9); ctx.lineTo(x + 44, PF.bottom); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      // engine bank at the stern
      for (let k = 0; k < 4; k++) {
        const y = 40 + k * 55, fl = 0.6 + 0.4 * Math.sin(stateT * 20 + k);
        ctx.fillStyle = '#2a3346'; ctx.fillRect(4440, y, 70, 40); ctx.strokeRect(4440, y, 70, 40);
        glow('#9fe8ff', 20); ctx.fillStyle = 'rgba(159,232,255,' + fl + ')'; ctx.fillRect(4510, y + 8, 12 + fl * 10, 24); noGlow();
      }
      // missile launchers
      for (const L of M.launchers) {
        if (L.dead) { ctx.fillStyle = '#3a2a2a'; ctx.beginPath(); ctx.arc(L.x, PF.bottom + 4, 12, 0, Math.PI); ctx.fill(); continue; }
        ctx.fillStyle = L.flash > 0 ? '#ffffff' : '#30202a'; ctx.strokeStyle = L.lock > 0 ? C.bad : '#c48a9a'; ctx.lineWidth = 2.5; glow(C.bad, L.lock > 0 ? 18 : 6);
        ctx.fillRect(L.x - 18, L.y - 14, 36, 28); ctx.strokeRect(L.x - 18, L.y - 14, 36, 28); noGlow();
        ctx.save(); ctx.translate(L.x, L.y); ctx.rotate(L.ang);
        for (const o of [-6, 6]) { ctx.fillStyle = '#5a3a44'; ctx.fillRect(4, o - 3, 22, 6); }
        ctx.restore();
        bar(L.x - 22, L.y - 30, 44, 5, L.hp / L.maxHp, C.bad);
      }
      // hangar
      const o = M.hangarOpen, hx = PF.hangarX, hh = PF.hangarHalf;
      ctx.fillStyle = '#05070c'; ctx.fillRect(hx - hh, PF.hangarTop, hh * 2, PF.bottom - PF.hangarTop);
      ctx.strokeStyle = C.eng; ctx.lineWidth = 3; ctx.setLineDash([10, 8]); ctx.strokeRect(hx - hh, PF.hangarTop, hh * 2, PF.bottom - PF.hangarTop); ctx.setLineDash([]);
      ctx.fillStyle = '#2a3346'; ctx.strokeStyle = '#8f9cb5';
      ctx.fillRect(hx - hh - o * hh, PF.bottom - 26, hh, 26); ctx.strokeRect(hx - hh - o * hh, PF.bottom - 26, hh, 26);
      ctx.fillRect(hx + o * hh, PF.bottom - 26, hh, 26); ctx.strokeRect(hx + o * hh, PF.bottom - 26, hh, 26);
      if (o > 0.6 && !M.gen.dead) {
        const g = M.gen; glow('#9fe8ff', 24); ctx.fillStyle = '#9fe8ff'; ctx.beginPath(); ctx.arc(g.x, g.y, 12 + Math.sin(stateT * 8) * 2, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#9fe8ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(g.x, g.y, g.r, stateT * 3, stateT * 3 + 4.5); ctx.stroke(); noGlow();
      }
      // cannons
      for (const c of M.cannons) {
        if (c.dead) { ctx.fillStyle = '#3a2a2a'; ctx.beginPath(); ctx.arc(c.x, PF.bottom + 6, 14, 0, Math.PI); ctx.fill(); continue; }
        ctx.fillStyle = c.flash > 0 ? '#ffffff' : '#3a1218'; ctx.strokeStyle = C.bad; ctx.lineWidth = 3; glow(C.bad, c.st === 'charge' ? 24 : 10);
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x, c.y + 40); ctx.stroke(); noGlow();
        bar(c.x - 26, c.y - c.r - 14, 52, 6, c.hp / c.maxHp, C.bad);
      }
      ctx.restore();
    },
  };

  // ---------------------------------------------------------------- 13. TUNNEL VISION (maze)
  // A maze of tunnels inside a hollowed-out asteroid, generated fresh each time. Red gates are opened
  // by shooting a switch somewhere off the main route; cracked walls give way to a torpedo. The map in
  // the corner fills in as the crew explores, and the engineer's pulse pings the tunnels around the ship.
  function mzEdge(r, c, a, b) { const z = M.mz; return a === r ? ['v', r, Math.max(c, b)] : ['h', Math.max(r, a), c]; }
  function mzGet(e) { const z = M.mz; return e[0] === 'h' ? z.h[e[1]][e[2]] : z.v[e[1]][e[2]]; }
  function mzSet(e, val) { const z = M.mz; if (e[0] === 'h') z.h[e[1]][e[2]] = val; else z.v[e[1]][e[2]] = val; }
  function mzNeighbours(r, c, openOnly) {
    const z = M.mz, out = [];
    for (const [a, b] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (a < 0 || a >= z.rows || b < 0 || b >= z.cols) continue;
      const v = mzGet(mzEdge(r, c, a, b));
      if (v === 0 || (!openOnly && v === undefined)) out.push([a, b]);
    }
    return out;
  }
  function mzBfs(sr, sc) {
    const z = M.mz, dist2 = new Map(), prev = new Map(), q = [[sr, sc]];
    dist2.set(sr * z.cols + sc, 0);
    while (q.length) {
      const [r, c] = q.shift();
      for (const [a, b] of mzNeighbours(r, c, true)) {
        const k = a * z.cols + b;
        if (dist2.has(k)) continue;
        dist2.set(k, dist2.get(r * z.cols + c) + 1); prev.set(k, r * z.cols + c); q.push([a, b]);
      }
    }
    return { dist: dist2, prev };
  }
  function mzCentre(r, c) { const C2 = M.mz.C; return { x: (c + 0.5) * C2, y: (r + 0.5) * C2 }; }
  function mzBuild(cols, rows, C2) {
    const z = M.mz = { cols, rows, C: C2, T: 56, h: [], v: [], known: new Set() };
    for (let r = 0; r <= rows; r++) z.h.push(new Array(cols).fill(1));
    for (let r = 0; r < rows; r++) z.v.push(new Array(cols + 1).fill(1));
    const sr = Math.floor(rows / 2), seen = new Set([sr * cols]), stack = [[sr, 0]];
    while (stack.length) {
      const [r, c] = stack[stack.length - 1];
      const nb = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([a, b]) => a >= 0 && a < rows && b >= 0 && b < cols && !seen.has(a * cols + b));
      if (!nb.length) { stack.pop(); continue; }
      const [a, b] = pick(nb);
      mzSet(mzEdge(r, c, a, b), 0); seen.add(a * cols + b); stack.push([a, b]);
    }
    // knock through some extra walls so there is more than one way round
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (c < cols - 1 && z.v[r][c + 1] === 1 && Math.random() < 0.1) z.v[r][c + 1] = 0;
      if (r < rows - 1 && z.h[r + 1][c] === 1 && Math.random() < 0.1) z.h[r + 1][c] = 0;
    }
    // the exit is the cell farthest from the start
    const b0 = mzBfs(sr, 0);
    let ek = 0, ed = -1;
    for (const [k, d] of b0.dist) if (d > ed) { ed = d; ek = k; }
    const path = [ek];
    while (path[path.length - 1] !== sr * cols) path.push(b0.prev.get(path[path.length - 1]));
    path.reverse();
    const onPath = new Set(path);
    z.start = [sr, 0]; z.exit = [Math.floor(ek / cols), ek % cols];
    // two switches out in the far reaches of the maze, well away from the exit and from each other;
    // the exit stays shielded until both are hit
    M.switches = [];
    const fromExit = mzBfs(z.exit[0], z.exit[1]).dist, fromStart = b0.dist;
    const cand = [...fromExit.entries()].filter(([k]) => k !== sr * cols && (fromStart.get(k) || 0) > 3).sort((p, q) => q[1] - p[1]);
    const far = cand.slice(0, Math.max(4, Math.floor(cand.length * 0.35)));
    const first = pick(far)[0];
    const firstDist = mzBfs(Math.floor(first / cols), first % cols).dist;
    const second = far.filter(([k]) => k !== first).sort((p, q) => (firstDist.get(q[0]) || 0) - (firstDist.get(p[0]) || 0))[0][0];
    for (const k of [first, second]) {
      const cen = mzCentre(Math.floor(k / cols), k % cols);
      M.switches.push({ x: cen.x, y: cen.y, vx: 0, vy: 0, r: 18, dead: false, cell: k });
    }
    // trap chambers: dead ends off the main route. Fly in and the door slams shut behind you,
    // turrets in the walls open fire, and the door has to be shot down to get out.
    M.traps = []; M.wts = [];
    const used = new Set([sr * cols, ek, ...M.switches.map((w) => w.cell)]);
    const ends = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      if (used.has(k) || onPath.has(k) || c < 2) continue;
      const nb = mzNeighbours(r, c, true);
      if (nb.length === 1) ends.push([r, c, nb[0]]);
    }
    ends.sort(() => Math.random() - 0.5);
    for (const [r, c, [a, b]] of ends.slice(0, 3)) {
      const edge = mzEdge(r, c, a, b), cen = mzCentre(r, c);
      const trap = { r, c, edge, cx: cen.x, cy: cen.y, sprung: false, done: false, hp: 18 + 6 * diff(), maxHp: 18 + 6 * diff(), flash: 0 };
      M.traps.push(trap);
      used.add(r * cols + c);
      // turrets on the chamber's solid walls
      for (const side of mzSolidSides(r, c).slice(0, 3)) M.wts.push(mzWallTurret(r, c, side, trap));
    }
    // more wall turrets scattered through the tunnels
    let placed = 0, tries = 0;
    while (placed < 9 + 2 * diff() && tries++ < 300) {
      const r = Math.floor(Math.random() * rows), c = 2 + Math.floor(Math.random() * (cols - 2));
      if (used.has(r * cols + c)) continue;
      const sides = mzSolidSides(r, c);
      if (!sides.length) continue;
      M.wts.push(mzWallTurret(r, c, pick(sides), null)); used.add(r * cols + c); placed++;
    }
  }
  function mzSolidSides(r, c) {
    const z = M.mz, out = [];
    if (z.h[r][c] === 1) out.push('n');
    if (z.h[r + 1][c] === 1) out.push('s');
    if (z.v[r][c] === 1) out.push('w');
    if (z.v[r][c + 1] === 1) out.push('e');
    return out.sort(() => Math.random() - 0.5);
  }
  function mzWallTurret(r, c, side, trap) {
    const z = M.mz, C2 = z.C, inset = z.T / 2 + 14;
    const cx = (c + 0.5) * C2, cy = (r + 0.5) * C2, off = trap ? rand(-0.25, 0.25) * C2 : 0;
    const p = { n: [cx + off, r * C2 + inset], s: [cx + off, (r + 1) * C2 - inset], w: [c * C2 + inset, cy + off], e: [(c + 1) * C2 - inset, cy + off] }[side];
    const face = { n: Math.PI / 2, s: -Math.PI / 2, w: 0, e: Math.PI }[side];
    const hp = 10 + 3 * diff();
    return { x: p[0], y: p[1], vx: 0, vy: 0, r: 18, face, ang: face, hp, maxHp: hp, dead: false, cd: rand(0.5, 1.5), trap, cell: r * z.cols + c, flash: 0 };
  }
  // every switch brings a wave of drones and fighters out of the tunnels nearby
  function mzWave(sw) {
    const z = M.mz, n = Math.max(3, Math.round((4 + diff() + (M.waves || 0)) * D().foes));
    M.waves = (M.waves || 0) + 1;
    const cells = [];
    for (let r = 0; r < z.rows; r++) for (let c = 0; c < z.cols; c++) { const p = mzCentre(r, c), d = dist(p, sw); if (d > z.C * 1.6 && d < z.C * 3.4) cells.push(p); }
    for (let i = 0; i < n && cells.length; i++) { const p = pick(cells); mkEnemy(i % 3 === 2 ? 'fighter' : 'drone', p.x + rand(-50, 50), p.y + rand(-50, 50)); }
    Sfx.alarm(); shake = Math.max(shake, 8);
  }
  function mzDoorTarget(t) {
    const e = t.edge, C2 = M.mz.C;
    const x = e[0] === 'h' ? (e[2] + 0.5) * C2 : e[2] * C2, y = e[0] === 'h' ? e[1] * C2 : (e[1] + 0.5) * C2;
    if (!t.target) t.target = { x, y, vx: 0, vy: 0, r: 40, dead: false }; // one object, so the AI keeps its aim
    t.target.dead = t.done;
    return t.target;
  }
  function mzSight(a, b) {
    const n = Math.ceil(dist(a, b) / 40);
    for (let i = 1; i < n; i++) { const t = i / n, x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t); for (const R of mzRects(x, y)) if (x > R.x0 && x < R.x1 && y > R.y0 && y < R.y1) return false; }
    return true;
  }
  // the solid rectangles around a point: the four sides of its cell and the corner posts
  function mzRects(x, y) {
    const z = M.mz, C2 = z.C, T = z.T, out = [];
    const c = clamp(Math.floor(x / C2), 0, z.cols - 1), r = clamp(Math.floor(y / C2), 0, z.rows - 1);
    const add = (x0, y0, x1, y1, kind, edge) => out.push({ x0, y0, x1, y1, kind, edge });
    if (z.h[r][c]) add(c * C2, r * C2 - T / 2, (c + 1) * C2, r * C2 + T / 2, z.h[r][c], ['h', r, c]);
    if (z.h[r + 1][c]) add(c * C2, (r + 1) * C2 - T / 2, (c + 1) * C2, (r + 1) * C2 + T / 2, z.h[r + 1][c], ['h', r + 1, c]);
    if (z.v[r][c]) add(c * C2 - T / 2, r * C2, c * C2 + T / 2, (r + 1) * C2, z.v[r][c], ['v', r, c]);
    if (z.v[r][c + 1]) add((c + 1) * C2 - T / 2, r * C2, (c + 1) * C2 + T / 2, (r + 1) * C2, z.v[r][c + 1], ['v', r, c + 1]);
    for (const [gy, gx] of [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]]) if (mzPost(gy, gx)) add(gx * C2 - T / 2, gy * C2 - T / 2, gx * C2 + T / 2, gy * C2 + T / 2, 1, null);
    return out;
  }
  function mzPost(gy, gx) {
    const z = M.mz;
    return (gx > 0 && z.h[gy] && z.h[gy][gx - 1]) || (gx < z.cols && z.h[gy] && z.h[gy][gx]) || (gy > 0 && z.v[gy - 1] && z.v[gy - 1][gx]) || (gy < z.rows && z.v[gy] && z.v[gy][gx]);
  }
  function mzCollide(o, rad) {
    let hit = null;
    for (const R of mzRects(o.x, o.y)) {
      const cx = clamp(o.x, R.x0, R.x1), cy = clamp(o.y, R.y0, R.y1);
      let dx = o.x - cx, dy = o.y - cy, d = Math.hypot(dx, dy);
      if (d >= rad) continue;
      if (d < 0.01) { // centre inside the wall: push out the short way
        const pen = [[o.x - R.x0, -1, 0], [R.x1 - o.x, 1, 0], [o.y - R.y0, 0, -1], [R.y1 - o.y, 0, 1]].sort((p, q) => p[0] - q[0])[0];
        dx = pen[1]; dy = pen[2]; d = 0;
        o.x += dx * (pen[0] + rad); o.y += dy * (pen[0] + rad);
      } else { dx /= d; dy /= d; o.x += dx * (rad - d); o.y += dy * (rad - d); }
      const vn = o.vx * dx + o.vy * dy;
      if (vn < 0) { o.vx -= dx * vn * 1.5; o.vy -= dy * vn * 1.5; }
      hit = { nx: dx, ny: dy, vn };
    }
    return hit;
  }
  function mzReveal(cx, cy, rad) {
    const z = M.mz, C2 = z.C;
    for (let r = 0; r < z.rows; r++) for (let c = 0; c < z.cols; c++) if (Math.hypot((c + 0.5) * C2 - cx, (r + 0.5) * C2 - cy) < rad) z.known.add(r * z.cols + c);
  }
  const MAZE_MISSION = {
    name: 'TUNNEL VISION', type: 'maze', world: [3600, 2400], par: 150,
    brief: 'Two switches hidden deep in this maze lower the shield on the exit. Watch the walls - and the dead ends.',
    setup() {
      const C2 = diffIdx === 0 ? 340 : 300, cols = 12, rows = 8;
      mzBuild(cols, rows, C2);
      world.w = cols * C2; world.h = rows * C2;
      const s = mzCentre(M.mz.start[0], M.mz.start[1]); ship.x = s.x; ship.y = s.y;
      const e = mzCentre(M.mz.exit[0], M.mz.exit[1]); M.gate = { x: e.x, y: e.y, r: 70 };
      const n = Math.round((18 + 4 * diff()) * D().foes);
      for (let i = 0; i < n; i++) {
        const r = Math.floor(Math.random() * rows), c = 3 + Math.floor(Math.random() * (cols - 3)), p = mzCentre(r, c);
        mkEnemy(Math.random() < 0.75 ? 'drone' : 'fighter', p.x + rand(-60, 60), p.y + rand(-60, 60), { dormant: true });
      }
      mzReveal(ship.x, ship.y, C2 * 1.2);
    },
    update(dt) {
      const z = M.mz;
      mzReveal(ship.x, ship.y, z.C * 1.2);
      const hit = mzCollide(ship, 18);
      if (hit && -hit.vn > 140 && ship.inv <= 0 && M.doneT === 0) {
        if (shieldBlocks(Math.atan2(-hit.ny, -hit.nx))) { absorb(4); addParts(ship.x - hit.nx * 30, ship.y - hit.ny * 30, 6, C.eng, 120, 0.3, 2.5); }
        else { hurt(6); addParts(ship.x - hit.nx * 18, ship.y - hit.ny * 18, 8, '#c9a27a', 140, 0.4, 2.5); }
      }
      for (const e of enemies) {
        if (e.dormant && dist(e, ship) < 480) e.dormant = false;
        if (!e.dormant) mzCollide(e, e.r);
      }
      if (M.switches.some((w) => !w.dead)) {
        const g = M.gate, d = dist(ship, g), R = g.r + 40;
        if (d < R) {
          const nx = (ship.x - g.x) / (d || 1), ny = (ship.y - g.y) / (d || 1), vn = ship.vx * nx + ship.vy * ny;
          ship.x = g.x + nx * R; ship.y = g.y + ny * R;
          if (vn < 0) { ship.vx -= nx * vn * 1.6; ship.vy -= ny * vn * 1.6; }
          if (!M.shieldMsgT || M.shieldMsgT < mTime) { M.shieldMsgT = mTime + 2; toast = 'EXIT SHIELDED - HIT BOTH SWITCHES'; toastT = 2; Sfx.shield(); }
        }
      }
      for (const t of M.traps) {
        t.flash = Math.max(0, t.flash - dt);
        if (t.sprung) t.popT = (t.popT || 0) + dt;
        if (!t.sprung && Math.hypot(ship.x - t.cx, ship.y - t.cy) < z.C * 0.3 && M.doneT === 0) {
          t.sprung = true; t.popT = 0; mzSet(t.edge, 4); shake = 14; Sfx.boom(0.6); Sfx.alarm();
          for (const w of M.wts) if (w.trap === t) { addParts(w.x, w.y, 14, '#c9a27a', 160, 0.5, 3); w.cd = 0.7 + rand(0, 0.5); }
          toast = "IT'S A TRAP! SHOOT THE DOOR"; toastT = 2.5;
        }
      }
      for (const w of M.wts) {
        w.flash = Math.max(0, w.flash - dt);
        if (w.dead || (w.trap && !w.trap.sprung)) continue;
        const d = dist(w, ship);
        if (d > 700) continue;
        const want = Math.atan2(ship.y - w.y, ship.x - w.x);
        if (Math.abs(angDiff(want, w.face)) > 1.35) continue; // cannot turn into its own wall
        w.ang = turnTo(w.ang, want, 3 * dt);
        w.cd -= dt;
        if (w.cd <= 0 && mzSight(w, ship)) {
          const sp = 330 + 25 * diff();
          bullets.push({ x: w.x + Math.cos(w.ang) * 24, y: w.y + Math.sin(w.ang) * 24, vx: Math.cos(w.ang) * sp, vy: Math.sin(w.ang) * sp, life: 2.5 });
          w.cd = (w.trap ? 0.9 : 1.4) * D().fire + rand(0, 0.4);
        }
      }
      // fresh drones keep filtering in from the unexplored dark
      M.spawnT = (M.spawnT === undefined ? 12 : M.spawnT) - dt;
      if (M.spawnT <= 0) {
        M.spawnT = 11 - Math.min(4, diff() * 2);
        if (enemies.filter((e) => !e.dormant).length < Math.round((6 + diff()) * D().foes)) {
          const cands = [];
          for (let r = 0; r < z.rows; r++) for (let c = 0; c < z.cols; c++) { const p = mzCentre(r, c), d = dist(p, ship); if (d > z.C * 2.2 && d < z.C * 3.6) cands.push(p); }
          if (cands.length) { const p = pick(cands); mkEnemy('drone', p.x, p.y); mkEnemy('drone', p.x + 30, p.y + 30); }
        }
      }
    },
    autoTarget() {
      for (const t of M.traps) if (t.sprung && !t.done && Math.hypot(ship.x - t.cx, ship.y - t.cy) < M.mz.C * 0.6) return mzDoorTarget(t);
      return null;
    },
    blocks(x, y) { for (const R of mzRects(x, y)) if (x > R.x0 && x < R.x1 && y > R.y0 && y < R.y1) return true; return false; },
    shotHit(s) {
      for (const sw of M.switches) {
        if (sw.dead || Math.hypot(s.x - sw.x, s.y - sw.y) > sw.r + 6) continue;
        sw.dead = true;
        explode(sw.x, sw.y, 0.4, C.eng); Sfx.shieldUp();
        const left = M.switches.filter((w) => !w.dead).length;
        if (left) { addText(sw.x, sw.y - 30, 'SWITCH 1 OF 2', C.hull); toast = 'ONE SWITCH LEFT - AND THEY HEARD THAT'; }
        else { addText(sw.x, sw.y - 30, 'EXIT SHIELD DOWN', C.hull); toast = 'EXIT OPEN - INCOMING!'; M.mz.known.add(M.mz.exit[0] * M.mz.cols + M.mz.exit[1]); }
        toastT = 2.5;
        mzWave(sw);
        return sw;
      }
      for (const w of M.wts) {
        if (w.dead || (w.trap && !w.trap.sprung) || Math.hypot(s.x - w.x, s.y - w.y) > w.r + 6) continue;
        w.hp -= s.dmg; w.flash = 0.08;
        if (w.hp <= 0) { w.dead = true; explode(w.x, w.y, 0.6, C.bad); addScore(200 * (1 + G.loop), w.x, w.y); }
        return w;
      }
      for (const R of mzRects(s.x, s.y)) {
        if (!(s.x > R.x0 && s.x < R.x1 && s.y > R.y0 && s.y < R.y1) || R.kind !== 4) continue;
        const t = M.traps.find((q) => q.edge[0] === R.edge[0] && q.edge[1] === R.edge[1] && q.edge[2] === R.edge[2]);
        if (!t) return false;
        t.hp -= s.dmg; t.flash = 0.08;
        if (t.hp <= 0) { t.done = true; mzSet(t.edge, 0); explode((R.x0 + R.x1) / 2, (R.y0 + R.y1) / 2, 1, C.eng); addText(s.x, s.y - 30, 'DOOR DOWN', C.hull); Sfx.shieldUp(); }
        return R;
      }
      return false;
    },
    pulse() { mzReveal(ship.x, ship.y, M.mz.C * 4.5); toast = 'SONAR PING'; toastT = 1.2; },
    lockables: () => M.switches.filter((s) => !s.dead && M.mz.known.has(s.cell)).concat(M.wts.filter((w) => !w.dead && (!w.trap || w.trap.sprung) && dist(w, ship) < 700 && mzSight(w, ship))),
    objective: () => { const n = M.switches.filter((w) => w.dead).length; return n < 2 ? 'FIND AND SHOOT THE SWITCHES  ' + n + '/2' : 'EXIT OPEN - GET OUT'; },
    nav: () => {
      if (M.switches.every((w) => w.dead)) return M.gate;
      let best = null, bd = 1e9;
      for (const w of M.switches) if (!w.dead && M.mz.known.has(w.cell)) { const d = dist(w, ship); if (d < bd) { bd = d; best = w; } } // a switch we have seen
      return best;
    },
    done: () => M.switches.every((w) => w.dead) && dist(ship, M.gate) < M.gate.r,
    hud() {
      // explored map, top right
      const z = M.mz, s = 9, x0 = 30, y0 = 66; // top left, near the pilot
      ctx.fillStyle = 'rgba(6,10,22,0.75)'; ctx.fillRect(x0 - 6, y0 - 6, z.cols * s + 12, z.rows * s + 12);
      ctx.strokeStyle = C.dim; ctx.lineWidth = 1; ctx.strokeRect(x0 - 6, y0 - 6, z.cols * s + 12, z.rows * s + 12);
      for (let r = 0; r < z.rows; r++) for (let c = 0; c < z.cols; c++) {
        if (!z.known.has(r * z.cols + c)) continue;
        const x = x0 + c * s, y = y0 + r * s;
        ctx.fillStyle = '#2a2a34'; ctx.fillRect(x, y, s, s);
        const line = (v, ax, ay, bx, by) => { if (!v) return; ctx.strokeStyle = v === 2 ? C.bad : v === 4 ? C.eng : '#cfd6e4'; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); };
        line(z.h[r][c], x, y, x + s, y); line(z.h[r + 1][c], x, y + s, x + s, y + s);
        line(z.v[r][c], x, y, x, y + s); line(z.v[r][c + 1], x + s, y, x + s, y + s);
      }
      for (const sw of M.switches) if (!sw.dead && z.known.has(sw.cell)) { ctx.fillStyle = C.eng; ctx.fillRect(x0 + (sw.x / z.C) * s - 2, y0 + (sw.y / z.C) * s - 2, 4, 4); }
      if (z.known.has(z.exit[0] * z.cols + z.exit[1])) { ctx.fillStyle = C.hull; ctx.fillRect(x0 + (z.exit[1] + 0.5) * s - 3, y0 + (z.exit[0] + 0.5) * s - 3, 6, 6); }
      ctx.fillStyle = C.pilot; ctx.fillRect(x0 + (ship.x / z.C) * s - 2, y0 + (ship.y / z.C) * s - 2, 4, 4);
    },
    drawBelow() {
      // inside the rock: a dark floor instead of open space, then the tunnel walls
      const z = M.mz, C2 = z.C, T = z.T;
      ctx.fillStyle = '#100d0b'; ctx.fillRect(cam.x - 60, cam.y - 60, W + 120, H + 120);
      const c0 = Math.max(0, Math.floor(cam.x / C2) - 1), c1 = Math.min(z.cols, Math.ceil((cam.x + W) / C2) + 1);
      const r0 = Math.max(0, Math.floor(cam.y / C2) - 1), r1 = Math.min(z.rows, Math.ceil((cam.y + H) / C2) + 1);
      ctx.fillStyle = 'rgba(120,100,80,0.08)';
      for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) for (let k = 0; k < 4; k++) { const sx = (c * 7919 + r * 104729 + k * 1543) % 97 / 97; ctx.fillRect(c * C2 + sx * C2, r * C2 + ((k * 37 + c * 13 + r * 29) % 89) / 89 * C2, 6, 4); }
      const wall = (x0, y0, x1, y1, v) => {
        if (v === 4) { // a trap door, slammed shut
          const t = M.traps.find((q) => Math.abs(((q.edge[0] === 'h' ? (q.edge[2] + 0.5) : q.edge[2]) * C2) - (x0 + x1) / 2) < 2 && Math.abs(((q.edge[0] === 'h' ? q.edge[1] : (q.edge[1] + 0.5)) * C2) - (y0 + y1) / 2) < 2);
          ctx.fillStyle = t && t.flash > 0 ? '#ffffff' : '#5a4a1a'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
          ctx.strokeStyle = C.eng; ctx.lineWidth = 3; ctx.strokeRect(x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4);
          ctx.lineWidth = 2; for (let k = 1; k < 6; k++) { const hz = x1 - x0 > y1 - y0; ctx.beginPath(); if (hz) { ctx.moveTo(x0 + (x1 - x0) * k / 6, y0 + 4); ctx.lineTo(x0 + (x1 - x0) * k / 6 - 10, y1 - 4); } else { ctx.moveTo(x0 + 4, y0 + (y1 - y0) * k / 6); ctx.lineTo(x1 - 4, y0 + (y1 - y0) * k / 6 - 10); } ctx.stroke(); }
          if (t) bar((x0 + x1) / 2 - 30, (y0 + y1) / 2 - 4, 60, 8, t.hp / t.maxHp, C.eng);
          return;
        }
        if (v === 2) { // energy gate
          ctx.fillStyle = 'rgba(255,90,79,' + (0.45 + 0.25 * Math.sin(stateT * 14)) + ')'; glow(C.bad, 16); ctx.fillRect(x0, y0, x1 - x0, y1 - y0); noGlow();
          ctx.strokeStyle = '#ffd6cf'; ctx.lineWidth = 2; ctx.strokeRect(x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12);
          return;
        }
        ctx.fillStyle = v === 3 ? '#4a3d32' : '#2e2721'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.strokeStyle = v === 3 ? '#c9a27a' : '#6e5f50'; ctx.lineWidth = 2; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        if (v === 3) { // cracks
          const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, l = Math.max(x1 - x0, y1 - y0) / 2 - 10, hz = x1 - x0 > y1 - y0;
          ctx.beginPath();
          for (let k = -2; k <= 2; k++) { const a2 = k / 2 * l; ctx.lineTo(hz ? mx + a2 : mx + (k % 2 ? 8 : -8), hz ? my + (k % 2 ? 8 : -8) : my + a2); }
          ctx.stroke();
        }
      };
      for (let r = r0; r <= r1 && r <= z.rows; r++) for (let c = c0; c < c1; c++) if (z.h[r] && z.h[r][c]) wall(c * C2, r * C2 - T / 2, (c + 1) * C2, r * C2 + T / 2, z.h[r][c]);
      for (let r = r0; r < r1 && r < z.rows; r++) for (let c = c0; c <= c1 && c <= z.cols; c++) if (z.v[r][c]) wall(c * C2 - T / 2, r * C2, c * C2 + T / 2, (r + 1) * C2, z.v[r][c]);
      ctx.fillStyle = '#3a3129';
      for (let r = r0; r <= r1 && r <= z.rows; r++) for (let c = c0; c <= c1 && c <= z.cols; c++) if (mzPost(r, c)) ctx.fillRect(c * C2 - T / 2, r * C2 - T / 2, T, T);
      for (const w of M.wts) {
        if (w.x < cam.x - 60 || w.x > cam.x + W + 60 || w.y < cam.y - 60 || w.y > cam.y + H + 60) continue;
        if (w.trap && !w.trap.sprung) continue; // a trap's guns stay hidden in the rock until the door slams
        const pop = w.trap ? clamp(w.trap.popT / 0.35, 0, 1) : 1;
        ctx.save(); ctx.translate(w.x, w.y);
        if (pop < 1) ctx.scale(pop, pop);
        ctx.fillStyle = '#2e2721'; ctx.save(); ctx.rotate(w.face); ctx.fillRect(-22, -22, 12, 44); ctx.restore(); // mount on the wall
        if (w.dead) { ctx.fillStyle = '#1a1410'; ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.fill(); ctx.restore(); continue; }
        ctx.fillStyle = w.flash > 0 || pop < 1 ? '#ffffff' : '#3a1218'; ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; glow(C.bad, 8);
        ctx.beginPath(); ctx.arc(0, 0, 15, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.rotate(w.ang); ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(26, 0); ctx.stroke(); noGlow();
        ctx.restore();
      }
      for (const sw of M.switches) {
        if (sw.dead) continue;
        glow(C.eng, 16); ctx.fillStyle = Math.floor(stateT * 3) % 2 ? C.eng : '#7a6a20';
        ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r, 0, TAU); ctx.fill(); noGlow();
        ctx.strokeStyle = C.bad; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r + 6, 0, TAU); ctx.stroke();
        txt('SWITCH', sw.x, sw.y - 34, 11, C.eng);
      }
      if (M.switches.some((w) => !w.dead)) {
        const g = M.gate, f = 0.5 + 0.3 * Math.sin(stateT * 4);
        ctx.fillStyle = 'rgba(159,232,255,' + (0.1 + 0.08 * f) + ')'; ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 40, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#9fe8ff'; ctx.globalAlpha = 0.5 + 0.4 * f; ctx.lineWidth = 4; glow('#9fe8ff', 18);
        for (let i = 0; i < 8; i++) { const a = stateT * 0.6 + i * TAU / 8; ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 40, a, a + TAU / 8 - 0.1); ctx.stroke(); }
        noGlow(); ctx.globalAlpha = 1;
        txt('SHIELDED', g.x, g.y - g.r - 58, 13, '#9fe8ff');
      }
    },
  };

  // ---------------------------------------------------------------- 14. HOT MESS
  // An asteroid run where some rocks are molten. They chase the ship and heat it up: the heat drains
  // the boost, builds cannon heat, makes the shield wink out and finally cooks the hull. Breaking a
  // hot rock leaves ordinary cold pieces.
  const HEAT_R = 250;
  const HOT_MISSION = {
    name: 'HOT MESS', type: 'hot', world: [11000, 1800], par: 110, meteors: 2.6,
    brief: 'Molten rocks are hunting through this field. Their heat cooks every station. Break them up.',
    setup() {
      ship.y = 900;
      spawnAsts(170 + 20 * diff(), 500, 10600);
      const n = Math.round((22 + 6 * diff()) * D().foes);
      for (let i = 0; i < n; i++) {
        const a = mkAst(rand(1300, 10400), rand(150, 1650), Math.random() < 0.5 ? 1 : 2);
        a.hot = true; a.hp = Math.round(a.hp * 3); asts.push(a);
      }
      for (let i = 0; i < 4 + diff(); i++) mkEnemy('drone', rand(2500, 10000), rand(200, 1600), { dormant: true });
      M.gate = { x: 10700, y: 900, r: 90 };
      M.heat = 0;
    },
    update(dt) {
      let add = 0;
      for (const a of asts) {
        if (!a.hot || a.dead) continue;
        const d = dist(a, ship);
        if (d < 1500 && M.doneT === 0) { // drift after the ship
          const ang = Math.atan2(ship.y - a.y, ship.x - a.x), mx = 120 + 12 * diff();
          a.vx += Math.cos(ang) * 60 * dt; a.vy += Math.sin(ang) * 60 * dt;
          const sp = Math.hypot(a.vx, a.vy); if (sp > mx) { a.vx *= mx / sp; a.vy *= mx / sp; }
        }
        const k = 1 - (d - a.r) / HEAT_R;
        if (k > 0) add += k;
        if (Math.random() < dt * 8) parts.push({ x: a.x + rand(-a.r, a.r) * 0.6, y: a.y + rand(-a.r, a.r) * 0.6, vx: rand(-20, 20), vy: rand(-40, -10), life: 0.6, max: 0.6, color: pick(['#ff8a3c', '#ffd29a', C.bad]), size: 3 });
      }
      if (add > 0) M.heat = Math.min(1, M.heat + add * 0.45 * dt); else M.heat = Math.max(0, M.heat - 0.2 * dt);
      const h = M.doneT > 0 ? 0 : M.heat;
      // every station feels it
      ship.boost = Math.max(0, ship.boost - h * 0.65 * dt); // outpaces the normal recharge once it is warm
      ship.heat = Math.min(1, ship.heat + h * 0.8 * dt); // outpaces normal cooling
      if (ship.heat >= 1 && !ship.overheated) { ship.overheated = true; addText(ship.x, ship.y - 60, 'OVERHEAT', C.gun); }
      ship.wink = h > 0.35 && Math.sin(stateT * 19) + Math.sin(stateT * 7.3) > 2.3 - h * 2.6;
      if (h > 0.75 && state === 'play') {
        ship.hull -= (h - 0.75) * 24 * D().dmg * dt; stats.hullLost += (h - 0.75) * 24 * D().dmg * dt;
        if (Math.random() < dt * 10) addParts(ship.x, ship.y, 2, '#ff8a3c', 60, 0.4, 2.5);
        if (ship.hull <= 0) { ship.hull = 0.1; ship.inv = 0; hurt(1000); }
      }
    },
    lockables: () => asts.filter((a) => a.hot && !a.dead),
    objective: () => 'REACH THE JUMP GATE',
    nav: () => M.gate,
    done: () => dist(ship, M.gate) < M.gate.r,
    hud() {
      const h = M.heat;
      txt('SHIP HEAT', W / 2 - 110, 78, 12, '#ff8a3c', 'right');
      bar(W / 2 - 100, 71, 200, 12, h, '#ff8a3c', '', h > 0.75 && Math.floor(stateT * 6) % 2 === 0);
      if (h > 0.75) txt('MELTDOWN!', W / 2, 100, 18, C.bad, 'center', 0.6 + 0.4 * Math.sin(stateT * 12));
    },
    drawScreen() {
      const h = M.heat;
      if (h <= 0.02) return;
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.85);
      g.addColorStop(0, 'rgba(255,90,30,0)'); g.addColorStop(1, 'rgba(255,90,30,' + (0.45 * h) + ')');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    },
  };

  // ---------------------------------------------------------------- 15. MOTHER LODE (mining)
  // The ship orbits a huge ore asteroid. To mine, the pilot brings the ship over one of six ore veins and
  // holds B3: the drill on its tether bites in and holds the ship there while it mines. Meanwhile rocks
  // and raiders keep coming. With all six mined, the crust blasts away to reveal what is inside.
  const MINE_TIME = 11, DRILL_REACH = 270, XFER_TIME = 3.5, DRILL_LEASH = 120;
  // raiders close in from every direction at once
  function lodeRaid(n) {
    n = Math.max(2, Math.round(n * D().foes));
    const base = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 6; tries++) { // skip spots inside the rock or off the map, but always send the full raid
        const a = base + i * TAU / n + tries * 0.4, r = rand(820, 950);
        const x = clamp(ship.x + Math.cos(a) * r, 40, world.w - 40), y = clamp(ship.y + Math.sin(a) * r, 40, world.h - 40);
        if (Math.hypot(x - M.lode.x, y - M.lode.y) > M.lode.R + 120) { mkEnemy(i % 3 === 2 ? 'fighter' : 'drone', x, y); break; }
      }
    }
    toast = 'RAIDERS INCOMING'; toastT = 1.8;
  }
  function lodeDrift(o, dt) {
    const m = M.lode, dx = o.x - m.x, dy = o.y - m.y, r = Math.hypot(dx, dy) || 1;
    const v = 140 * Math.sqrt(650 / Math.max(r, m.R + 20));
    o.x += -dy / r * v * dt; o.y += dx / r * v * dt;
  }
  function veinPos(v, out) { const m = M.lode, a = v.ang + m.rot; return { x: m.x + Math.cos(a) * (m.R + (out || 0)), y: m.y + Math.sin(a) * (m.R + (out || 0)), a }; }
  const MINING_MISSION = {
    name: 'MOTHER LODE', type: 'mine', world: [3800, 3800], par: 280, meteors: 3,
    brief: 'Drill six ore veins and ferry each load out to the freighter. Raiders hit every stop.',
    chain: true, noJump: true,
    setup() {
      const shape = [];
      for (let i = 0; i < 48; i++) shape.push(rand(0.93, 1.06));
      M.lode = { x: 1900, y: 1900, R: 340, rot: 0, shape, veins: [], drill: null, reveal: -1, craters: [] };
      for (let i = 0; i < 6; i++) M.lode.veins.push({ ang: i * TAU / 6 + rand(-0.15, 0.15), prog: 0, done: false });
      for (let i = 0; i < 14; i++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 290; M.lode.craters.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, r: rand(14, 44) }); }
      ship.x = 1900 - 760; ship.y = 1900;
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * TAU, r = rand(520, 1500);
        const rock = mkAst(1900 + Math.cos(a) * r, 1900 + Math.sin(a) * r, Math.random() < 0.6 ? 0 : 1, 0, 0);
        rock.lodeOrbit = true; asts.push(rock);
      }
      M.spawnT = 6;
      M.freighter = { ang: Math.PI * 0.75, R: 1480, spin: 0.05, x: 0, y: 0 };
      M.cargo = false; M.docked = false; M.xfer = 0; M.delivered = 0; M.dock = { x: 0, y: 0 };
    },
    update(dt) {
      const m = M.lode;
      m.rot += 0.03 * dt;
      if (m.reveal >= 0) { MINING_MISSION.revealStep(dt); return; }
      // the drill: hold B3 near a vein to bite in; it holds the ship there while it mines
      let near = null, nd = DRILL_REACH;
      for (const v of m.veins) { if (v.done) continue; const p = veinPos(v), d = dist(p, ship); if (d < nd) { nd = d; near = v; } }
      M.nearVein = near;
      if (m.drill && (!ship.field || m.drill.done)) m.drill = null;
      if (!m.drill && near && ship.field && !M.cargo) {
        m.drill = near; Sfx.ui();
        if (!near.raided) { near.raided = true; lodeRaid(3 + diff() + Math.floor(m.veins.filter((v) => v.done).length / 2)); }
      }
      // the freighter: every load of ore has to be delivered before the next vein
      const f = M.freighter;
      f.ang += f.spin * dt;
      f.x = m.x + Math.cos(f.ang) * f.R; f.y = m.y + Math.sin(f.ang) * f.R;
      const dock = { x: f.x - Math.cos(f.ang) * 110, y: f.y - Math.sin(f.ang) * 110 };
      M.dock = dock;
      if (M.cargo && ship.field && dist(dock, ship) < 230 && M.doneT === 0) {
        if (!M.docked) { M.docked = true; Sfx.ui(); lodeRaid(2 + diff()); }
        ship.x = lerp(ship.x, dock.x, Math.min(1, dt * 4)); ship.y = lerp(ship.y, dock.y, Math.min(1, dt * 4));
        ship.vx = -Math.sin(f.ang) * f.spin * f.R; ship.vy = Math.cos(f.ang) * f.spin * f.R;
        M.xfer += dt / XFER_TIME;
        if (Math.random() < dt * 20) parts.push({ x: lerp(ship.x, f.x, Math.random()), y: lerp(ship.y, f.y, Math.random()), vx: 0, vy: 0, life: 0.4, max: 0.4, color: '#ffd34d', size: 3 });
        if (M.xfer >= 1) {
          M.cargo = false; M.docked = false; M.xfer = 0; M.delivered++;
          addScore(500 * (1 + G.loop), dock.x, dock.y); addText(dock.x, dock.y - 40, 'ORE DELIVERED', '#ffd34d'); Sfx.pickup();
        }
      } else { M.docked = false; M.xfer = Math.max(0, M.xfer - dt * 0.1); }
      if (m.drill) {
        // the drill tether lets the pilot move about within a short leash of the vein
        const v = m.drill, hold = veinPos(v, 150);
        ship.vx *= Math.exp(-1.5 * dt); ship.vy *= Math.exp(-1.5 * dt);
        const lx = ship.x - hold.x, ly = ship.y - hold.y, ld = Math.hypot(lx, ly);
        if (ld > DRILL_LEASH) {
          const nx = lx / ld, ny = ly / ld, vn = ship.vx * nx + ship.vy * ny;
          ship.x = hold.x + nx * DRILL_LEASH; ship.y = hold.y + ny * DRILL_LEASH;
          if (vn > 0) { ship.vx -= nx * vn; ship.vy -= ny * vn; }
        }
        v.prog += dt / MINE_TIME;
        if (Math.random() < dt * 25) { const p = veinPos(v, 4); parts.push({ x: p.x, y: p.y, vx: rand(-120, 120), vy: rand(-120, 120), life: 0.4, max: 0.4, color: pick(['#ffd34d', '#ffb070', '#ffffff']), size: 3 }); }
        if (v.prog >= 1) {
          v.prog = 1; v.done = true; m.drill = null; M.cargo = true;
          const p = veinPos(v, 10); explode(p.x, p.y, 0.5, '#ffd34d'); addScore(1000 * (1 + G.loop), p.x, p.y); addText(p.x, p.y - 30, 'ORE SECURED', '#ffd34d'); Sfx.pickup();
        }
      } else if (M.doneT === 0 && !M.docked) lodeDrift(ship, dt);
      for (const a of asts) if (a.lodeOrbit) lodeDrift(a, dt);
      // the rock is solid
      const dx = ship.x - m.x, dy = ship.y - m.y, d = Math.hypot(dx, dy) || 1;
      if (d < m.R + 18) {
        const nx = dx / d, ny = dy / d, vn = ship.vx * nx + ship.vy * ny;
        ship.x = m.x + nx * (m.R + 18); ship.y = m.y + ny * (m.R + 18);
        if (vn < 0) { ship.vx -= nx * vn * 1.6; ship.vy -= ny * vn * 1.6; }
        if (ship.inv <= 0) { hurt(12); addText(ship.x, ship.y - 40, 'IMPACT', C.bad); }
      }
      for (const a of asts) if (!a.dead && dist(a, m) < m.R + a.r * 0.4) { a.dead = true; addParts(a.x, a.y, 10, C.rock, 80, 0.5, 2.5); }
      for (const e of enemies) { const ex = e.x - m.x, ey = e.y - m.y, ed = Math.hypot(ex, ey) || 1; if (ed < m.R + e.r + 10) { e.x = m.x + ex / ed * (m.R + e.r + 10); e.y = m.y + ey / ed * (m.R + e.r + 10); } }
      // raiders keep coming
      M.spawnT -= dt;
      if (M.spawnT <= 0) {
        M.spawnT = 5.5 - Math.min(1.5, diff() * 0.5);
        const cap = Math.max(2, Math.round((4 + diff()) * D().foes));
        if (enemies.length < cap) {
          const a = Math.random() * TAU;
          for (const type of Math.random() < 0.5 ? ['drone', 'drone'] : ['drone', 'fighter']) {
            const x = clamp(ship.x + Math.cos(a) * rand(800, 950), 40, world.w - 40), y = clamp(ship.y + Math.sin(a) * rand(800, 950), 40, world.h - 40);
            if (dist({ x, y }, m) > m.R + 120) mkEnemy(type, x, y);
          }
        }
      }
      if (m.veins.every((v) => v.done) && !M.cargo) {
        m.reveal = 0; m.drill = null;
        for (const e of enemies.slice()) killEnemy(e, null);
        bullets.length = 0;
      }
    },
    // the crust blasts away to show what is inside
    revealStep(dt) {
      const m = M.lode;
      if (!M.preview) { M.preview = mkMasteroid(m.x, m.y); M.preview.preview = true; }
      M.preview.t += dt; M.preview.rot += 0.1 * dt;
      const was = m.reveal;
      m.reveal += dt;
      ship.safeT = 0.2;
      ship.vx *= Math.exp(-2 * dt); ship.vy *= Math.exp(-2 * dt);
      M.fxT = (M.fxT || 0) - dt;
      if (M.fxT <= 0 && m.reveal < 3) {
        M.fxT = 0.12;
        const a = Math.random() * TAU, r = m.R * rand(0.75, 1);
        explode(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r, rand(0.6, 1.3), pick(['#ff8a3c', C.bad, '#ffd29a']));
        if (Math.random() < 0.5) { const ch = mkAst(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r, 0, Math.cos(a) * 320, Math.sin(a) * 320); ch.fast = true; asts.push(ch); }
      }
      if (was < 2.4 && m.reveal >= 2.4) { shake = 35; Sfx.boom(2); for (let i = 0; i < 10; i++) { const a = i * TAU / 10; const ch = mkAst(m.x + Math.cos(a) * m.R * 0.8, m.y + Math.sin(a) * m.R * 0.8, 1, Math.cos(a) * 380, Math.sin(a) * 380); ch.fast = true; asts.push(ch); } }
      for (const a of asts) if (a.fast && dist(a, m) > 1600) a.dead = true;
    },
    blocks: (x, y) => M.lode.reveal < 2.4 && Math.hypot(x - M.lode.x, y - M.lode.y) < M.lode.R,
    objective: () => {
      const m = M.lode;
      if (m.reveal >= 0) return m.reveal < 2.4 ? 'THE CRUST IS BREAKING APART...' : 'SOMETHING IS INSIDE';
      return 'ORE DELIVERED  ' + M.delivered + '/6' + (m.drill ? '   DRILLING ' + Math.floor(m.drill.prog * 100) + '%' : M.docked ? '   TRANSFER ' + Math.floor(M.xfer * 100) + '%' : M.cargo ? '   ORE ABOARD' : '');
    },
    nav: () => {
      const m = M.lode;
      if (m.drill || m.reveal >= 0) return null;
      if (M.cargo) return M.docked ? null : M.dock;
      let best = null, bd = 1e9;
      for (const v of m.veins) if (!v.done) { const p = veinPos(v), d = dist(p, ship); if (d < bd) { bd = d; best = p; } }
      return best;
    },
    done: () => M.lode.reveal > 6,
    // the reveal centres on the asteroid and pulls back so all of it is in view (and the ship too, if it is near)
    camera: () => (M.lode.reveal >= 0 ? { x: M.lode.x, y: M.lode.y } : null),
    zoom: () => (M.lode.reveal >= 0 ? clamp((H / 2 - 30) / Math.max(M.lode.R * 1.35, dist(ship, M.lode) + 60), 0.42, 1) : 1),
    hud() {
      const m = M.lode;
      if (m.reveal >= 0) {
        if (m.reveal > 2.6) txt('MASTEROID', W / 2, 120, 64, C.bad, 'center', Math.floor(stateT * 5) % 2 ? 1 : 0.5);
        return;
      }
      const blinkA = Math.floor(stateT * 3) % 2 ? 1 : 0.6;
      if (m.drill) txt('DRILLING - HOLD B3 - DEFEND THE SHIP!', W / 2, 92, 18, '#ffd34d');
      else if (M.docked) txt('DOCKED - HOLD B3 - TRANSFERRING ORE', W / 2, 92, 18, '#ffd34d');
      else if (M.cargo && dist(M.dock, ship) < 230) txt('PILOT: HOLD B3 TO DOCK', W / 2, 92, 22, C.pilot, 'center', blinkA);
      else if (M.cargo) txt('ORE ABOARD - TAKE IT TO THE FREIGHTER', W / 2, 92, 18, '#ffd34d', 'center', blinkA);
      else if (M.nearVein) txt('PILOT: HOLD B3 TO DRILL', W / 2, 92, 22, C.pilot, 'center', blinkA);
    },
    drawBelow(vis) {
      const m = M.lode;
      // a faint guide for the orbit we are on
      ctx.strokeStyle = C.pilot; ctx.globalAlpha = 0.1; ctx.lineWidth = 2; ctx.setLineDash([6, 14]);
      ctx.beginPath(); ctx.arc(m.x, m.y, dist(ship, m), 0, TAU); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (!vis(m, m.R + 80)) return;
      const crust = m.reveal < 0 ? 1 : clamp(1 - m.reveal / 2.4, 0, 1);
      if (m.reveal >= 0 && M.preview) drawMasteroid(M.preview, vis); // what is inside: the Masteroid itself
      ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.rot);
      if (crust > 0) {
        ctx.globalAlpha = crust;
        const sc = 1 + (1 - crust) * 0.25;
        ctx.save(); ctx.scale(sc, sc);
        ctx.beginPath();
        for (let i = 0; i < m.shape.length; i++) { const a = i / m.shape.length * TAU, r = m.R * m.shape[i]; if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
        ctx.closePath();
        const g = ctx.createRadialGradient(-m.R * 0.3, -m.R * 0.3, m.R * 0.1, 0, 0, m.R);
        g.addColorStop(0, '#6b5a4a'); g.addColorStop(1, '#2a221c');
        ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#a08a70'; ctx.lineWidth = 3; ctx.stroke();
        for (const c of m.craters) { ctx.fillStyle = 'rgba(20,16,12,0.45)'; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.fill(); }
        if (m.reveal >= 0) { // glowing fractures as it breaks
          ctx.strokeStyle = '#ff8a3c'; ctx.lineWidth = 4; glow('#ff8a3c', 16);
          for (let i = 0; i < 7; i++) { const a = i * TAU / 7 + 0.3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * m.R * 0.5, Math.sin(a + 0.2) * m.R * 0.5); ctx.lineTo(Math.cos(a + 0.15) * m.R, Math.sin(a + 0.15) * m.R); ctx.stroke(); }
          noGlow();
        }
        ctx.restore(); ctx.globalAlpha = 1;
        // ore veins
        for (const v of m.veins) {
          ctx.save(); ctx.rotate(v.ang); ctx.translate(m.R - 6, 0);
          if (v.done) { ctx.fillStyle = '#1a1410'; ctx.beginPath(); ctx.arc(0, 0, 20, 0, TAU); ctx.fill(); }
          else {
            glow('#ffd34d', 18); ctx.fillStyle = '#ffd34d';
            for (const [x, y, s] of [[-6, -10, 9], [4, 6, 11], [-10, 10, 7], [8, -8, 6]]) { ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.6, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.6, y); ctx.closePath(); ctx.fill(); }
            noGlow();
            if (v.prog > 0) { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + TAU * v.prog); ctx.stroke(); }
          }
          ctx.restore();
        }
      }
      ctx.restore();
    },
    drawAbove() {
      const m = M.lode;
      // the ore freighter on its distant orbit
      const f = M.freighter;
      if (m.reveal < 0 && Math.abs(f.x - cam.x - W / 2) < W && Math.abs(f.y - cam.y - H / 2) < H) {
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.ang + Math.PI / 2);
        ctx.fillStyle = '#1d2a33'; ctx.strokeStyle = '#9fe8ff'; ctx.lineWidth = 2.5; glow('#9fe8ff', 8);
        ctx.fillRect(-130, -36, 260, 72); ctx.strokeRect(-130, -36, 260, 72); noGlow();
        ctx.fillStyle = '#2c3d4a';
        for (let k = 0; k < 5; k++) { ctx.fillRect(-118 + k * 48, -28, 40, 56); ctx.strokeRect(-118 + k * 48, -28, 40, 56); }
        ctx.fillStyle = '#9fe8ff'; ctx.fillRect(-150, -18, 20, 36); ctx.fillStyle = 'rgba(255,190,110,' + (0.6 + 0.4 * Math.sin(stateT * 20)) + ')'; ctx.fillRect(-170, -10, 20, 20);
        ctx.restore();
        if (M.cargo) {
          const d0 = M.dock;
          ctx.strokeStyle = C.hull; ctx.lineWidth = 2; ctx.setLineDash([8, 8]); ctx.lineDashOffset = -stateT * 30;
          ctx.beginPath(); ctx.arc(d0.x, d0.y, 230, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
          if (M.docked) { ctx.lineWidth = 6; glow(C.hull, 12); ctx.beginPath(); ctx.arc(d0.x, d0.y, 60, -Math.PI / 2, -Math.PI / 2 + TAU * M.xfer); ctx.stroke(); noGlow(); }
          txt('FREIGHTER DOCK', d0.x, d0.y - 245, 12, C.hull);
        }
      }
      // the mining drill on its tether, dangling toward the rock
      if (m.reveal >= 0 || state === 'gameover') return;
      const toward = Math.atan2(m.y - ship.y, m.x - ship.x);
      let ex, ey;
      if (m.drill) { const p = veinPos(m.drill, 6); ex = p.x; ey = p.y; }
      else { const sway = Math.sin(stateT * 2.2) * 0.25; ex = ship.x + Math.cos(toward + sway) * 58; ey = ship.y + Math.sin(toward + sway) * 58; }
      ctx.strokeStyle = m.drill ? '#ffd34d' : '#8f9cb5'; ctx.lineWidth = m.drill ? 3 : 2; if (m.drill) glow('#ffd34d', 10);
      ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.quadraticCurveTo((ship.x + ex) / 2 + 10, (ship.y + ey) / 2 + 10, ex, ey); ctx.stroke(); noGlow();
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(Math.atan2(ey - ship.y, ex - ship.x) + (m.drill ? stateT * 20 : 0));
      ctx.fillStyle = '#c9a24a'; ctx.strokeStyle = '#ffe7a0'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    },
  };

  // ---------------------------------------------------------------- 16. MASTEROID (boss, designed by Elliot)
  // Phase 1: a great asteroid with four turret bays. The covers are invincible - shots bounce off - and
  // open now and then to let the turrets fire: that is when they can be hit. It launches gunned
  // asteroids with rocket engines. Destroy all four turrets and it blasts apart... and its core darkens.
  // You had won! Or had you... Two big chunks of shell hook back onto the core and it lights up again.
  // Phase 2: the shell turns around the core with new turrets fully encased in rock; shoot through the
  // gaps in the shell to damage the core.
  const MST_R = 230, SHELL_IN = 104, SHELL_OUT = 228, SHELL_HALF = 1.1;
  function mstFire(src, ang) {
    const sp = 330 + 25 * diff();
    bullets.push({ x: src.x + Math.cos(ang) * 40, y: src.y + Math.sin(ang) * 40, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 3.2 });
  }
  function mstAim(src) {
    const sp = 330 + 25 * diff(), lead = dist(src, ship) / sp * 0.6;
    return Math.atan2(ship.y + ship.vy * lead - src.y, ship.x + ship.vx * lead - src.x);
  }
  function inShell(m, a) {
    for (let k = 0; k < 2; k++) if (Math.abs(angDiff(a, m.srot + k * Math.PI)) < SHELL_HALF) return k;
    return -1;
  }
  function launchRocketRock(m) {
    const a = Math.atan2(ship.y - m.y, ship.x - m.x) + rand(-0.9, 0.9), r = (m.phase === 2 ? SHELL_OUT : MST_R) + 50;
    const e = mkMimic(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r);
    e.rocket = true; e.r = 34; e.hp = e.maxHp = 10; e.shape = e.shape.slice(0, 10);
    e.vx = Math.cos(a) * 260; e.vy = Math.sin(a) * 260;
    Sfx.cannon();
  }
  function drawMasteroid(m, vis) {
      if (!vis(m, 700) || m.phase === 3 && m.bt > 0.6) return;
      ctx.save(); ctx.translate(m.x, m.y);
      // the core: red and alive, dark when it "dies", lit again as the shell returns
      let glowK = 1;
      if (m.phase === 1.5) glowK = m.bt < 1 ? 1 - m.bt : m.bt < 4.6 ? 0 : clamp((m.bt - 4.6) / 1.5, 0, 1);
      if (m.phase === 3) glowK = 1 - m.bt / 0.6;
      const cr = m.phase === 1 ? 50 : m.core.r;
      const flick = 0.75 + 0.25 * Math.sin(m.t * 6);
      ctx.fillStyle = m.core.flash > 0 ? '#ffffff' : 'rgb(' + Math.round(40 + 215 * glowK * flick) + ',' + Math.round(40 + 60 * glowK) + ',' + Math.round(40 + 20 * glowK) + ')';
      if (glowK > 0.05) glow('#ff4a2a', 40 * glowK);
      ctx.beginPath(); ctx.arc(0, 0, cr, 0, TAU); ctx.fill(); noGlow();
      ctx.strokeStyle = '#2a1410'; ctx.lineWidth = 4; ctx.stroke();
      if (m.phase === 1) {
        // the great rock, with four turret bays
        ctx.save(); ctx.rotate(m.rot);
        ctx.beginPath();
        for (let i = 0; i < m.shape.length; i++) { const a = i / m.shape.length * TAU, r = MST_R * m.shape[i]; if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
        ctx.closePath();
        const g = ctx.createRadialGradient(-80, -80, 20, 0, 0, MST_R);
        g.addColorStop(0, '#5b4c40'); g.addColorStop(1, '#241d18');
        ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#a08a70'; ctx.lineWidth = 3; ctx.stroke();
        // the central eye
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = '#120a08'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, 56, 0, TAU); ctx.stroke();
        ctx.fillStyle = m.core.flash > 0 ? '#fff' : 'rgba(255,' + Math.round(70 + 60 * flick) + ',40,0.85)'; glow('#ff4a2a', 24); ctx.beginPath(); ctx.arc(0, 0, 44, 0, TAU); ctx.fill(); noGlow();
        for (const tr of m.turrets) {
          ctx.save(); ctx.rotate(Math.PI / 4 + tr.k * Math.PI / 2); ctx.translate(MST_R - 34, 0);
          ctx.fillStyle = '#0d0907'; ctx.fillRect(-30, -30, 60, 60);
          if (tr.dead) {
            ctx.fillStyle = '#2a2420'; ctx.beginPath(); ctx.arc(0, 0, 18, 0, TAU); ctx.fill();
            if (Math.random() < 0.3) addParts(tr.x, tr.y, 1, '#6b7280', 30, 0.8, 4);
          } else {
            ctx.rotate(-(m.rot + Math.PI / 4 + tr.k * Math.PI / 2)); // turret faces the ship in world space
            ctx.rotate(tr.ang);
            ctx.fillStyle = tr.flash > 0 ? '#fff' : '#3a1218'; ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; glow(C.bad, tr.open > 0.5 ? 12 : 0);
            ctx.beginPath(); ctx.arc(0, 0, 18, 0, TAU); ctx.fill(); ctx.stroke();
            ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(18 + 16 * tr.open, 0); ctx.stroke(); noGlow();
            ctx.rotate(-tr.ang); ctx.rotate(m.rot + Math.PI / 4 + tr.k * Math.PI / 2);
            // two cover doors slide apart along the rim
            const o = tr.open * 30;
            ctx.fillStyle = '#4a3d33'; ctx.strokeStyle = tr.open < 0.05 ? '#cfd6e4' : '#a08a70'; ctx.lineWidth = 2.5;
            ctx.fillRect(-30, -30 - o, 60, 30); ctx.strokeRect(-30, -30 - o, 60, 30);
            ctx.fillRect(-30, o, 60, 30); ctx.strokeRect(-30, o, 60, 30);
            ctx.strokeStyle = 'rgba(207,214,228,0.5)'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(-24, -6 - o); ctx.lineTo(24, -6 - o); ctx.moveTo(-24, 6 + o); ctx.lineTo(24, 6 + o); ctx.stroke();
            if (tr.st === 'opening' || (tr.st === 'closed' && tr.t < 0.6)) { ctx.fillStyle = Math.floor(stateT * 10) % 2 ? C.eng : '#5a4a10'; ctx.fillRect(-4, -34, 8, 6); }
          }
          ctx.restore();
          if (!tr.dead && !m.preview) bar(tr.x - 22, tr.y - 44, 44, 5, tr.hp / tr.maxHp, C.bad);
        }
        ctx.restore();
      } else if (m.phase === 1.5 || m.phase === 2) {
        // the two shell chunks: flung out with the blast, then hooked back on
        let off = 0;
        if (m.phase === 1.5) off = m.bt < 1.2 ? m.bt / 1.2 * 520 : m.bt < 4.2 ? 520 : 520 * Math.pow(1 - clamp((m.bt - 4.2) / 2.0, 0, 1), 2);
        for (let k = 0; k < 2; k++) {
          const ph = m.srot + k * Math.PI;
          ctx.save(); ctx.translate(Math.cos(ph) * off, Math.sin(ph) * off);
          // hooks: bars from the core out to the shell
          if (off < 40) {
            ctx.strokeStyle = '#8f9cb5'; ctx.lineWidth = 10;
            for (const s of [-0.38, 0.38]) { ctx.beginPath(); ctx.moveTo(Math.cos(ph + s) * (m.core.r - 6), Math.sin(ph + s) * (m.core.r - 6)); ctx.lineTo(Math.cos(ph + s) * (SHELL_IN + 8), Math.sin(ph + s) * (SHELL_IN + 8)); ctx.stroke(); }
          }
          ctx.beginPath();
          const n = 12;
          for (let i = 0; i <= n; i++) { const a = ph - SHELL_HALF + (2 * SHELL_HALF) * i / n, r = SHELL_OUT * m.jag[(i + k * 12) % 24]; const p = [Math.cos(a) * r, Math.sin(a) * r]; if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
          for (let z = 1; z <= 3; z++) { const a = ph + SHELL_HALF + (z % 2 ? 0.08 : -0.02), r = SHELL_OUT - (SHELL_OUT - SHELL_IN) * z / 4; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
          for (let i = n; i >= 0; i--) { const a = ph - SHELL_HALF + (2 * SHELL_HALF) * i / n; ctx.lineTo(Math.cos(a) * SHELL_IN, Math.sin(a) * SHELL_IN); }
          for (let z = 1; z <= 3; z++) { const a = ph - SHELL_HALF + (z % 2 ? -0.08 : 0.02), r = SHELL_IN + (SHELL_OUT - SHELL_IN) * z / 4; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
          ctx.closePath();
          ctx.fillStyle = '#3b3029'; ctx.fill(); ctx.strokeStyle = '#a08a70'; ctx.lineWidth = 3; ctx.stroke();
          ctx.restore();
        }
        // encased turrets
        if (m.phase === 2) for (const st of m.sturrets) {
          ctx.save(); ctx.translate(st.x - m.x, st.y - m.y);
          ctx.fillStyle = '#2a221c'; ctx.strokeStyle = '#6e5f50'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 20, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.rotate(st.ang); ctx.strokeStyle = '#9aa7b8'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(34, 0); ctx.stroke();
          ctx.fillStyle = st.cd < 0.4 ? C.bad : '#5a1520'; ctx.beginPath(); ctx.arc(0, 0, 7, 0, TAU); ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
      if (m.phase === 2) bar(m.x - 80, m.y - SHELL_OUT - 30, 160, 9, m.core.hp / m.core.maxHp, C.bad);
  }
  function mkMasteroid(x, y) {
      const shape = [], jag = [];
      for (let i = 0; i < 36; i++) shape.push(rand(0.93, 1.05));
      for (let i = 0; i < 24; i++) jag.push(rand(0.9, 1.06));
      const hp = 16 + 5 * diff();
      return {
        x, y, vx: 0, vy: 0, rot: 0, t: 0, phase: 1, bt: 0, shape, jag,
        turrets: [0, 1, 2, 3].map((k) => ({ k, x: 0, y: 0, vx: 0, vy: 0, r: 24, hp, maxHp: hp, dead: false, st: 'closed', t: 2.5 + k * 1.3, open: 0, cd: 0.4, ang: 0, flash: 0 })),
        core: { x, y, vx: 0, vy: 0, r: 66, hp: 150 + 40 * diff(), maxHp: 150 + 40 * diff(), dead: false, flash: 0 },
        srot: 0, sspin: 0.45, flipT: 7, sturrets: [], rocketT: 5, fxT: 0, fanfare: false, alarm: false,
      };
  }
  const MASTEROID_MISSION = {
    name: 'MASTEROID', type: 'masteroid', world: [3800, 3800], par: 200,
    brief: 'The master asteroid. Shoot its turrets while their covers are open - closed covers deflect everything.',
    setup() {
      M.mst = G.carryMst || mkMasteroid(1900, 1900); G.carryMst = null;
      M.mst.preview = false;
      if (G.carry) { ship.x = G.carry.x; ship.y = G.carry.y; ship.ang = G.carry.ang; G.carry = null; M.intro = 2.6; } // opens on a wide shot
      else { ship.x = 1900 - 720; ship.y = 1900; }
      spawnAsts(10, 200, 3600, 700);
    },
    update(dt) {
      const m = M.mst, c = m.core;
      m.t += dt;
      c.flash = Math.max(0, c.flash - dt);
      const dx = ship.x - m.x, dy = ship.y - m.y, d = Math.hypot(dx, dy) || 1;
      if (m.phase === 1) {
        m.rot += 0.1 * dt;
        const sp = d > 520 ? 28 + 4 * diff() : 0;
        m.vx = lerp(m.vx, dx / d * sp, Math.min(1, dt)); m.vy = lerp(m.vy, dy / d * sp, Math.min(1, dt));
        for (const tr of m.turrets) {
          const a = m.rot + Math.PI / 4 + tr.k * Math.PI / 2;
          tr.x = m.x + Math.cos(a) * (MST_R - 34); tr.y = m.y + Math.sin(a) * (MST_R - 34); tr.vx = m.vx; tr.vy = m.vy;
          tr.flash = Math.max(0, tr.flash - dt);
          if (tr.dead) continue;
          tr.t -= dt;
          if (tr.t <= 0) {
            if (tr.st === 'closed') { tr.st = 'opening'; tr.t = 0.5; }
            else if (tr.st === 'opening') { tr.st = 'open'; tr.t = 3.3; tr.cd = 0.35; }
            else if (tr.st === 'open') { tr.st = 'closing'; tr.t = 0.5; }
            else { tr.st = 'closed'; tr.t = rand(2.5, 4.5) * D().fire; }
          }
          tr.open = tr.st === 'closed' ? 0 : tr.st === 'opening' ? 1 - tr.t / 0.5 : tr.st === 'open' ? 1 : tr.t / 0.5;
          tr.ang = turnTo(tr.ang, Math.atan2(ship.y - tr.y, ship.x - tr.x), 3 * dt);
          if (tr.st === 'open') {
            tr.cd -= dt;
            if (tr.cd <= 0 && dist(tr, ship) < 950) { mstFire(tr, mstAim(tr)); tr.cd = 0.55 * D().fire; }
          }
        }
        if (m.turrets.every((t) => t.dead)) {
          m.phase = 1.5; m.bt = 0;
          for (const e of enemies.slice()) killEnemy(e, null);
          bullets.length = 0; shake = 40; Sfx.boom(2);
          for (let i = 0; i < 9; i++) {
            const a = i * TAU / 9 + rand(-0.2, 0.2);
            const ch = mkAst(m.x + Math.cos(a) * MST_R * 0.7, m.y + Math.sin(a) * MST_R * 0.7, i % 3 ? 1 : 2, Math.cos(a) * rand(260, 380), Math.sin(a) * rand(260, 380));
            ch.fast = true; ch.debris = true; asts.push(ch);
          }
        }
      } else if (m.phase === 1.5) {
        // it blasts apart... the core darkens... you had won. Or had you?
        m.bt += dt; ship.safeT = 0.2;
        m.vx *= Math.exp(-2 * dt); m.vy *= Math.exp(-2 * dt);
        m.fxT -= dt;
        if (m.fxT <= 0 && m.bt < 1.6) { m.fxT = 0.1; explode(m.x + rand(-MST_R, MST_R), m.y + rand(-MST_R, MST_R), rand(0.7, 1.4), pick([C.bad, '#ff8a3c', '#ffd29a'])); }
        if (m.bt > 1.4 && !m.fanfare) { m.fanfare = true; Sfx.fanfare(); }
        if (m.bt > 4.2 && !m.alarm) { m.alarm = true; Sfx.alarm(); shake = 15; }
        if (m.bt > 4.2 && m.bt < 6.3 && Math.floor(m.bt * 4) !== Math.floor((m.bt - dt) * 4)) Sfx.alarm();
        if (m.bt >= 6.3) {
          m.phase = 2; shake = 30; Sfx.boom(1.6);
          toast = "IT'S NOT OVER!"; toastT = 2.5;
          m.sturrets = [];
          for (let k = 0; k < 2; k++) for (const off of [-0.7, 0, 0.7]) m.sturrets.push({ k, off, x: 0, y: 0, ang: 0, cd: rand(1, 3) });
        }
      } else if (m.phase === 2) {
        m.flipT -= dt;
        if (m.flipT <= 0) { m.flipT = rand(5, 9); m.sspin = -Math.sign(m.sspin) * rand(0.35, 0.6) * (1 + 0.15 * diff()); }
        m.srot += m.sspin * dt;
        const sp = d > 560 ? 35 + 5 * diff() : 0;
        m.vx = lerp(m.vx, dx / d * sp, Math.min(1, dt)); m.vy = lerp(m.vy, dy / d * sp, Math.min(1, dt));
        for (const st of m.sturrets) {
          const a = m.srot + st.k * Math.PI + st.off;
          st.x = m.x + Math.cos(a) * (SHELL_OUT - 24); st.y = m.y + Math.sin(a) * (SHELL_OUT - 24);
          st.ang = turnTo(st.ang, Math.atan2(ship.y - st.y, ship.x - st.x), 3 * dt);
          st.cd -= dt;
          if (st.cd <= 0 && dist(st, ship) < 950) { mstFire(st, mstAim(st)); st.cd = rand(1.8, 2.8) * D().fire; }
        }
        if (c.hp <= 0) {
          m.phase = 3; m.bt = 0; c.dead = true;
          for (const e of enemies.slice()) killEnemy(e, null);
          bullets.length = 0; shake = 45; Sfx.boom(2); Sfx.boom(1.5);
          addScore(12000 * (1 + G.loop), m.x, m.y - 60);
          for (let i = 0; i < 12; i++) {
            const a = i * TAU / 12;
            const ch = mkAst(m.x + Math.cos(a) * 160, m.y + Math.sin(a) * 160, i % 2 ? 1 : 0, Math.cos(a) * 420, Math.sin(a) * 420);
            ch.fast = true; ch.debris = true; asts.push(ch);
          }
        }
      } else {
        m.bt += dt; ship.safeT = 0.2;
        m.fxT -= dt;
        if (m.fxT <= 0 && m.bt < 1.8) { m.fxT = 0.07; explode(m.x + rand(-260, 260), m.y + rand(-260, 260), rand(0.8, 1.8), pick([C.bad, C.eng, '#ffffff', '#ff8a3c'])); }
      }
      // gunned asteroids with rocket engines
      if (m.phase === 1 || m.phase === 2) {
        m.rocketT -= dt;
        if (m.rocketT <= 0) {
          m.rocketT = (m.phase === 1 ? 6.5 : 8.5) - Math.min(2, diff());
          if (enemies.filter((e) => e.rocket).length < Math.max(2, Math.round((3 + diff()) * D().foes))) launchRocketRock(m);
        }
      }
      m.x = clamp(m.x + m.vx * dt, 400, world.w - 400); m.y = clamp(m.y + m.vy * dt, 400, world.h - 400);
      c.x = m.x; c.y = m.y; c.vx = m.vx; c.vy = m.vy;
      // the rock is solid
      const solid = m.phase === 1 ? MST_R : m.phase === 2 ? SHELL_OUT : 0;
      if (solid) {
        const ex = ship.x - m.x, ey = ship.y - m.y, ed = Math.hypot(ex, ey) || 1;
        if (ed < solid + 18) {
          const nx = ex / ed, ny = ey / ed, vn = ship.vx * nx + ship.vy * ny;
          ship.x = m.x + nx * (solid + 18); ship.y = m.y + ny * (solid + 18);
          if (vn < 0) { ship.vx -= nx * vn * 1.6; ship.vy -= ny * vn * 1.6; }
          if (ship.inv <= 0) { hurt(12); addText(ship.x, ship.y - 40, 'IMPACT', C.bad); }
        }
        for (const e of enemies) { const fx = e.x - m.x, fy = e.y - m.y, fd = Math.hypot(fx, fy) || 1; if (fd < solid + e.r) { e.x = m.x + fx / fd * (solid + e.r); e.y = m.y + fy / fd * (solid + e.r); } }
        for (const a of asts) if (!a.dead && !a.debris && dist(a, m) < solid + a.r * 0.4) { a.dead = true; addParts(a.x, a.y, 10, C.rock, 80, 0.5, 2.5); }
      }
      for (const a of asts) if (a.debris && dist(a, m) > 1700) a.dead = true;
    },
    shotHit(s) {
      const m = M.mst;
      if (!m || s.deflected) return false;
      const dx = s.x - m.x, dy = s.y - m.y, d = Math.hypot(dx, dy);
      const deflect = () => {
        if (s.torp) { s.life = 0; explode(s.x, s.y, 0.35, '#cfd6e4'); return 'deflect'; }
        const nx = dx / (d || 1), ny = dy / (d || 1), vn = s.vx * nx + s.vy * ny;
        s.vx -= 2 * vn * nx; s.vy -= 2 * vn * ny; s.dmg = 0; s.deflected = true; s.life = 0.3;
        addParts(s.x, s.y, 3, '#ffffff', 90, 0.2, 2); return 'deflect';
      };
      if (m.phase === 1) {
        for (const tr of m.turrets) {
          if (tr.dead || tr.open < 0.6 || Math.hypot(s.x - tr.x, s.y - tr.y) > tr.r + 22) continue; // the whole open bay, out to the rim
          tr.hp -= s.dmg; tr.flash = 0.08;
          if (tr.hp <= 0) { tr.dead = true; explode(tr.x, tr.y, 0.9, C.bad); addScore(1500 * (1 + G.loop), tr.x, tr.y); }
          return tr;
        }
        if (d < MST_R) return deflect(); // rock and closed covers
        return false;
      }
      if (m.phase === 2) {
        if (d > SHELL_IN && d < SHELL_OUT && inShell(m, Math.atan2(dy, dx)) >= 0) return deflect();
        if (d < m.core.r + 4) {
          m.core.hp -= s.dmg; m.core.flash = 0.08;
          return m.core;
        }
      }
      return false;
    },
    blocks: (x, y) => { const m = M.mst, d = Math.hypot(x - m.x, y - m.y); return m.phase === 1 ? d < MST_R - 4 : m.phase === 2 ? d < m.core.r : false; },
    pulse() {
      const m = M.mst;
      if (m.phase !== 1) return;
      for (const tr of m.turrets) if (!tr.dead && tr.open > 0.6 && dist(tr, ship) < PULSE_R + tr.r) { tr.hp -= 12; tr.flash = 0.15; if (tr.hp <= 0) { tr.dead = true; explode(tr.x, tr.y, 0.9, C.bad); } }
    },
    lockables() {
      const m = M.mst;
      if (m.phase === 1) { const sa = Math.atan2(ship.y - m.y, ship.x - m.x); return m.turrets.filter((t) => !t.dead && t.open > 0.6 && Math.abs(angDiff(Math.atan2(t.y - m.y, t.x - m.x), sa)) < 1.1); } // open and facing us
      if (m.phase === 2) return [m.core]; // torpedoes route round the shell to a gap
      return [];
    },
    objective: () => {
      const m = M.mst;
      if (m.phase === 1) return 'HIT THE TURRETS WHILE THEIR COVERS ARE OPEN  ' + m.turrets.filter((t) => t.dead).length + '/4';
      if (m.phase === 2) return 'SHOOT THROUGH THE GAPS INTO THE CORE  ' + Math.max(0, Math.ceil(100 * m.core.hp / m.core.maxHp)) + '%';
      return '';
    },
    nav: () => (dist(ship, M.mst) > 750 && M.mst.phase !== 3 ? M.mst : null),
    done: () => M.mst.phase === 3 && M.mst.bt > 2.4,
    // coming straight from Mother Lode: hold a wide shot of ship and boss, then ease in
    camera: () => (M.intro && mTime < M.intro ? { x: (ship.x + M.mst.x) / 2, y: (ship.y + M.mst.y) / 2 } : null),
    zoom: () => (M.intro && mTime < M.intro ? clamp((H / 2 - 40) / (dist(ship, M.mst) / 2 + MST_R + 40), 0.4, 1) : 1),
    hud() {
      const m = M.mst;
      if (m.phase !== 1.5) return;
      if (m.bt > 1.4 && m.bt < 4.0) txt('MASTEROID DESTROYED!', W / 2, H / 2 - 150, 52, C.hull, 'center', clamp((4.0 - m.bt) * 2, 0, 1));
      if (m.bt > 4.2) txt('...OR IS IT?', W / 2, H / 2 - 150, 48, C.bad, 'center', Math.floor(m.bt * 5) % 2 ? 1 : 0.45);
    },
    drawBelow(vis) { drawMasteroid(M.mst, vis); }
  };

  const MISSIONS = [
    {
      name: 'THE BELT', type: 'run', world: [12000, 1800], par: 80, meteors: 2,
      brief: 'Cross the asteroid belt and reach the jump gate.',
      setup() {
        spawnAsts(300 + 30 * diff(), 500, 11600);
        for (let i = 0; i < 3 + diff(); i++) mkEnemy('fighter', rand(4000, 11000), rand(200, 1600), { dormant: true });
        for (let i = 0; i < 8 + 2 * diff(); i++) mkEnemy('drone', rand(1500, 11000), rand(200, 1600), { dormant: true });
        M.gate = { x: 11700, y: 900, r: 90 };
      },
      objective: () => 'REACH THE JUMP GATE',
      nav: () => M.gate,
      done: () => dist(ship, M.gate) < M.gate.r,
    },
    {
      name: 'MAYDAY', type: 'rescue', world: [3000, 2200], par: 110, meteors: 3.5,
      brief: 'A liner broke up out here. Pull every escape pod aboard.',
      setup() {
        spawnAsts(40, 100, 2900);
        M.total = 5; M.rescued = 0; M.spawnT = 8;
        for (let i = 0; i < M.total; i++) {
          const a = (i / M.total) * TAU + rand(-0.3, 0.3), d = rand(650, 1000);
          mkPickup('pod', clamp(1500 + Math.cos(a) * d, 150, 2850), clamp(1100 + Math.sin(a) * d, 150, 2050), rand(-8, 8), rand(-8, 8));
        }
      },
      update(dt) {
        M.spawnT -= dt;
        if (M.spawnT <= 0 && enemies.length < 6 + diff()) {
          M.spawnT = 9 - Math.min(4, diff() * 2);
          spawnNear('fighter', 650, 800);
          spawnNear('drone', 650, 800);
          if (M.rescued >= 2) spawnNear('drone', 650, 800);
        }
      },
      objective: () => 'RESCUE ESCAPE PODS  ' + M.rescued + '/' + M.total,
      nav: () => {
        let best = null, bd = 1e9;
        for (const p of pickups) if (p.type === 'pod') { const d = dist(p, ship); if (d < bd) { bd = d; best = p; } }
        return best;
      },
      done: () => M.rescued >= M.total,
    },
    {
      name: 'AMBUSH', type: 'battle', world: [2600, 1900], par: 90, meteors: 5,
      brief: 'Pirate wings inbound. Destroy all three waves.',
      setup() { spawnAsts(18, 100, 2500); M.wave = 0; M.waveT = 2.5; M.waves = 3; },
      update(dt) {
        if (enemies.length === 0 && M.wave < M.waves) {
          M.waveT -= dt;
          if (M.waveT <= 0) {
            M.wave++; M.waveT = 3;
            const f = Math.round((2 + M.wave + diff()) * D().foes), d = Math.round((3 + M.wave + diff()) * D().foes);
            for (let i = 0; i < f; i++) spawnNear('fighter', 620, 820);
            for (let i = 0; i < d; i++) spawnNear('drone', 620, 820);
            toast = 'WAVE ' + M.wave + ' OF ' + M.waves; toastT = 2;
          }
        }
      },
      objective: () => (M.wave === 0 ? 'STAND BY...' : 'WAVE ' + M.wave + '/' + M.waves + '   HOSTILES ' + enemies.length),
      nav: () => null,
      done: () => M.wave >= M.waves && enemies.length === 0,
    },
    {
      name: 'DREADNOUGHT', type: 'boss', world: [2800, 2000], par: 150, meteors: 5,
      brief: 'A pirate flagship blocks the way home. Strip its turrets, then crack the core.',
      setup() {
        spawnAsts(8, 100, 2700);
        const b = mkEnemy('boss', 1900, 1000, { hp: 120 + 45 * diff(), rot: 0, burstT: 3, spawnT: 6 });
        M.boss = b;
        for (let i = 0; i < 4; i++) mkEnemy('turret', b.x, b.y, { parent: b, off: i * TAU / 4 + TAU / 8, hp: 20 + 8 * diff() });
      },
      objective: () => {
        const t = enemies.filter((e) => e.type === 'turret').length;
        return t ? 'DESTROY THE TURRETS  ' + (4 - t) + '/4' : 'CORE EXPOSED - FIRE!';
      },
      nav: () => (M.boss && !M.boss.dead ? M.boss : null),
      done: () => !M.boss || M.boss.dead,
    },
    {
      name: 'HOMECOMING', type: 'dock', world: [3400, 2000], par: 80,
      brief: 'Cross the minefield and dock inside the spinning station.',
      setup() {
        M.station = { x: 2750, y: 1000, R: 210, rot: 0, spin: 0.2 + 0.05 * diff(), gap: 1.1, dock: 0 };
        for (let i = 0; i < 22 + 6 * diff(); i++) {
          let x, y;
          do { x = rand(700, 3300); y = rand(100, 1900); } while (Math.hypot(x - 2750, y - 1000) < 330);
          mkEnemy('mine', x, y);
        }
        for (let i = 0; i < 5 + diff(); i++) mkEnemy('fighter', rand(1900, 2500), rand(300, 1700), { dormant: true });
        M.spawnT = 25;
      },
      update(dt) {
        const s = M.station;
        s.rot += s.spin * dt;
        M.spawnT -= dt;
        if (M.spawnT <= 0) { M.spawnT = 11; if (enemies.filter((e) => e.type === 'fighter').length < 4) spawnNear('fighter', 650, 800); }
        const inBay = dist(ship, s) < 60, slow = Math.hypot(ship.vx, ship.vy) < 70;
        if (inBay && slow) s.dock += dt; else s.dock = Math.max(0, s.dock - dt * 2);
      },
      objective: () => {
        const s = M.station;
        if (dist(ship, s) < 60) return Math.hypot(ship.vx, ship.vy) < 70 ? 'DOCKING... HOLD STEADY' : 'TOO FAST - BRAKE!';
        return 'DOCK INSIDE THE STATION';
      },
      nav: () => M.station,
      done: () => M.station.dock >= 2.2,
    },
    HOLE_MISSION,
    {
      name: 'IRON STORM', type: 'run', world: [14000, 1800], par: 100, meteors: 1.1,
      brief: 'Dense rock, live mines, pirate patrols. Punch through to the gate.',
      setup() {
        spawnAsts(350 + 30 * diff(), 500, 13600);
        for (let i = 0; i < 40 + 6 * diff(); i++) mkEnemy('mine', rand(1200, 13400), rand(120, 1680));
        for (let g = 0; g < 6; g++) {
          const gx = 2200 + g * 1900;
          for (let i = 0; i < 3 + diff(); i++) mkEnemy('fighter', gx + rand(-150, 150), rand(300, 1500), { dormant: true });
          mkEnemy('drone', gx + rand(-150, 150), rand(300, 1500), { dormant: true });
        }
        // rock turrets: look like ordinary asteroids until the ship comes close
        for (let i = 0; i < Math.round((42 + 6 * diff()) * D().foes); i++) mkMimic(rand(1500, 13200), Math.random() < 0.75 ? rand(450, 1350) : rand(150, 1650));
        M.gate = { x: 13700, y: 900, r: 90 };
      },
      objective: () => 'REACH THE JUMP GATE',
      nav: () => M.gate,
      done: () => dist(ship, M.gate) < M.gate.r,
    },
    MAW_MISSION,
    ARMADA_MISSION,
    DARK_MISSION,
    MOON_MISSION,
    PLANETFALL_MISSION,
    MAZE_MISSION,
    HOT_MISSION,
    MINING_MISSION,
    MASTEROID_MISSION,
  ];

  // ---------------------------------------------------------------- game flow
  function mkShip(x, y) {
    return {
      x, y, vx: 0, vy: 0, ang: 0, hull: 100, inv: 0,
      shield: 100, shieldAng: 0, shieldOn: true, shieldHitT: 9, shieldFlash: 0,
      boost: 1, boosting: false, thrusting: false, braking: false, field: false, fieldLock: false,
      heat: 0, overheated: false, turretCd: 0, turretAng: 0,
      captor: null, torpCd: 0, autoTorpMul: 2.5, pulse: 0, pulseFx: 0, repairing: false,
    };
  }
  // index.html?start=N begins a new game at mission N (handy for trying a particular level)
  const START_MISSION = (() => { const m = /[?&]start=(\d+)/.exec(location.search); return m ? clamp(parseInt(m[1], 10) - 1, 0, MISSIONS.length - 1) : 0; })();
  let startPick = START_MISSION; // chosen on the title screen with stick up/down
  function newGame() {
    G = { score: 0, mi: startPick, loop: 0 };
    startMission();
  }
  function startMission() {
    const def = MISSIONS[G.mi];
    world = { w: def.world[0], h: def.world[1] };
    asts = []; enemies = []; bullets = []; shots = []; pickups = []; parts = []; texts = [];
    ship = mkShip(260, world.h / 2);
    M = { def, doneT: 0 };
    stats = { shots: 0, hits: 0, missiles: 0, killsGun: 0, killsEng: 0, picked: 0, absorbed: 0, hullLost: 0, repaired: 0, topSpeed: 0, pods: 0 };
    mTime = 0; shake = 0; paused = false;
    cross.x = W / 2 + 160; cross.y = H / 2;
    cam.x = clamp(ship.x - W / 2, 0, world.w - W); cam.y = clamp(ship.y - H / 2, 0, world.h - H);
    def.setup();
    cam.x = clamp(ship.x - W / 2, 0, world.w - W); cam.y = clamp(ship.y - H / 2, 0, world.h - H);
    if (G.skipBrief) { G.skipBrief = false; setState('play'); toast = def.name; toastT = 2.5; } // straight on from the last mission
    else setState('briefing');
  }
  function setState(s) { state = s; stateT = 0; }
  function failMission(text) {
    if (state !== 'play') return;
    M.failText = text; Sfx.lose(); setState('gameover');
  }
  function finishMission() {
    const def = M.def;
    const clear = Math.round(1000 * (G.mi + 1) * (1 + G.loop) * D().score);
    const hullB = Math.round(ship.hull * 10 * D().score);
    const timeB = Math.max(0, Math.round((def.par - mTime) * 20 * D().score));
    results = { clear, hullB, timeB, total: clear + hullB + timeB, time: mTime };
    G.score += results.total;
    // a mission that leads straight into the next (Mother Lode into Masteroid) skips the results screen
    const next = MISSIONS[G.mi + 1];
    if (def.chain && next && next.type === 'masteroid') { G.carry = { x: ship.x, y: ship.y, ang: ship.ang }; G.carryMst = M.preview || null; G.skipBrief = true; nextMission(); return; }
    Sfx.fanfare();
    setState('results');
  }
  function nextMission() {
    G.mi++;
    if (G.mi >= MISSIONS.length) { G.mi = 0; G.loop++; }
    startMission();
  }
  function isHigh(s) { return s > 0 && (highs.length < 5 || s > highs[highs.length - 1].s); }
  function saveHigh(name, s) {
    highs.push({ n: name, s });
    highs.sort((a, b) => b.s - a.s);
    highs = highs.slice(0, 5);
    try { localStorage.setItem('trinary.highs', JSON.stringify(highs)); } catch (e) { /* storage unavailable */ }
  }

  // ---------------------------------------------------------------- combat
  function shieldHalf() { return 0.85; }
  function shieldBlocks(ang) { return ship.shieldOn && !ship.wink && Math.abs(angDiff(ang, ship.shieldAng)) < shieldHalf(); }
  function absorb(dmg) {
    ship.shield -= dmg * D().drain;
    ship.shieldHitT = 0; ship.shieldFlash = 0.25;
    stats.absorbed += dmg;
    Sfx.shield();
    if (ship.shield <= 0) { ship.shield = 0; ship.shieldOn = false; Sfx.shieldDown(); addText(ship.x, ship.y - 60, 'SHIELD DOWN', C.bad); }
  }
  function hurt(dmg) {
    if (ship.inv > 0 || ship.safeT > 0 || state !== 'play' || M.doneT > 0) return;
    dmg *= D().dmg;
    ship.hull -= dmg; ship.inv = 0.5; shake = Math.max(shake, 12);
    stats.hullLost += dmg;
    addParts(ship.x, ship.y, 14, C.bad, 220, 0.5, 3);
    Sfx.hull();
    if (ship.hull <= 0) {
      ship.hull = 0;
      explode(ship.x, ship.y, 1.6, C.pilot);
      explode(ship.x, ship.y, 1, C.eng);
      Sfx.lose();
      setState('gameover');
    }
  }
  function splitAst(a, by) {
    a.dead = true;
    explode(a.x, a.y, 0.25 + a.tier * 0.3, C.rock);
    if (by) addScore([20, 50, 100][a.tier], a.x, a.y);
    if (a.tier > 0) {
      for (let i = 0; i < 2; i++) {
        const an = Math.random() * TAU, s = rand(40, 90);
        asts.push(mkAst(a.x + Math.cos(an) * a.r * 0.4, a.y + Math.sin(an) * a.r * 0.4, a.tier - 1, a.vx + Math.cos(an) * s, a.vy + Math.sin(an) * s));
      }
    } else if (by && Math.random() < 0.3) mkPickup('crystal', a.x, a.y);
  }
  function damageAst(a, dmg, by) {
    a.hp -= dmg; a.flash = 0.08;
    if (a.hp <= 0 && !a.dead) splitAst(a, by);
  }
  function turretsAlive() { return enemies.some((e) => e.type === 'turret' && !e.dead); }
  function killEnemy(e, by) {
    if (e.dead) return;
    e.dead = true;
    if (ship && ship.captor === e) { ship.captor = null; addText(ship.x, ship.y - 50, 'BROKE FREE', C.hull); }
    explode(e.x, e.y, e.type === 'boss' ? 2.2 : e.type === 'turret' ? 0.9 : 0.6, e.type === 'mine' ? C.eng : C.bad);
    if (by) {
      addScore(e.score * (1 + G.loop), e.x, e.y);
      if (by === 'gun') stats.killsGun++; else if (by === 'eng') stats.killsEng++;
      const r = Math.random();
      if (e.type !== 'mine') { if (r < 0.12) mkPickup('cell', e.x, e.y); else if (r < 0.2) mkPickup('repair', e.x, e.y); }
    }
    if (e.type === 'boss') {
      for (const o of enemies) if (o !== e) killEnemy(o, null);
      bullets.length = 0;
      for (let i = 0; i < 6; i++) explode(e.x + rand(-80, 80), e.y + rand(-80, 80), 1.2, pick([C.bad, C.eng, '#ffffff']));
    }
  }
  function damageEnemy(e, dmg, by) {
    if (e.type === 'boss' && turretsAlive()) { addParts(e.x + rand(-40, 40), e.y + rand(-40, 40), 3, '#8899aa', 100, 0.3, 2); return; }
    e.hp -= dmg; e.flash = 0.1;
    if (e.hp <= 0) killEnemy(e, by);
  }
  function enemyFire(e, speedMul, angOff, tgt) {
    const T = tgt || ship;
    const sp = (330 + 25 * diff()) * (speedMul || 1);
    const d = dist(e, T), lead = (d / sp) * 0.6;
    let a = Math.atan2(T.y + (T.vy || 0) * lead - e.y, T.x + (T.vx || 0) * lead - e.x);
    if (angOff !== undefined) a = angOff;
    bullets.push({ x: e.x + Math.cos(a) * e.r, y: e.y + Math.sin(a) * e.r, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 3.2 });
  }
  function playerShot(x, y, ang, speed, dmg, by, life) {
    shots.push({ x, y, vx: Math.cos(ang) * speed + ship.vx * 0.4, vy: Math.sin(ang) * speed + ship.vy * 0.4, dmg, by, life });
    stats.shots++;
  }
  // Station ring: returns true if point (with radius r) touches the wall.
  function ringHit(x, y, r) {
    const s = M.station;
    if (!s) return false;
    const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy);
    if (Math.abs(d - s.R) > 16 + r) return false;
    let rel = (Math.atan2(dy, dx) - s.rot) % TAU;
    if (rel < 0) rel += TAU;
    const m = r / s.R;
    return !(rel > m && rel < s.gap - m);
  }

  // ---------------------------------------------------------------- crew stations
  const FIELD_R = 330;                    // pilot's attractor field radius
  const TORP_SPEED = 620, TORP_BLAST = 95, TORP_RELOAD = 2.4;
  // Target lock: when fired, a torpedo locks onto the enemy nearest the crosshair, if one is within
  // LOCK_RADIUS of it, and curves after that enemy at up to SEEK_TURN radians per second.
  // With nothing in the circle it flies straight.
  const LOCK_RADIUS = 110, SEEK_TURN = 3.2;
  function lockTarget(ax, ay) {
    let best = null, bd = LOCK_RADIUS;
    for (const e of enemies) {
      if (e.dead || e.dormant || e.hidden || (e.type === 'boss' && turretsAlive())) continue; // armoured boss: lock its turrets instead
      const d = Math.hypot(e.x - ax, e.y - ay) - e.r * 0.5; // big targets are a little easier to catch
      if (d < bd) { bd = d; best = e; }
    }
    if (M.def.lockables) for (const t of M.def.lockables()) {
      const d = Math.hypot(t.x - ax, t.y - ay) - t.r * 0.5;
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }
  const PULSE_R = 300, PULSE_CD = 30, TRACTOR_JAM = 2.5;     // engineer's emergency pulse

  // PILOT: point the stick to fly that way. No weapons - boost, brake and the attractor field.
  function updatePilot(dt) {
    const p = Input.p[PILOT_STICK];
    let dx = p.x, dy = p.y;
    const mag = Math.hypot(dx, dy);
    ship.field = p.b[2];
    // Boost works with the stick centred too: it fires along wherever the nose is pointing.
    ship.boosting = p.b[0] && ship.boost > 0.02 && !ship.field;
    ship.thrusting = mag > 0 || ship.boosting;
    ship.braking = p.b[1];
    const slow = ship.field ? 0.6 : 1; // the field draws engine power: no boost, lower top speed
    if (mag > 0) {
      dx /= mag; dy /= mag;
      ship.ang = turnTo(ship.ang, Math.atan2(dy, dx), 7.5 * dt);
      const acc = 560 * slow * (ship.boosting ? 1.8 : 1);
      ship.vx += dx * acc * dt; ship.vy += dy * acc * dt;
    } else if (ship.boosting) {
      ship.vx += Math.cos(ship.ang) * 560 * 1.8 * dt; ship.vy += Math.sin(ship.ang) * 560 * 1.8 * dt;
    }
    if (ship.boosting) ship.boost = Math.max(0, ship.boost - dt * 0.45);
    else ship.boost = Math.min(1, ship.boost + dt * 0.16);
    if (applyHole(ship, dt) && state === 'play') { ship.inv = 0; hurt(1000); addText(ship.x, ship.y - 40, 'SPAGHETTIFIED', C.bad); }
    const drag = Math.exp(-(ship.braking ? 4 : 0.85) * dt);
    ship.vx *= drag; ship.vy *= drag;
    const maxV = 320 * slow * (ship.boosting ? 1.6 : 1), v = Math.hypot(ship.vx, ship.vy);
    if (v > maxV) { const k = lerp(1, maxV / v, Math.min(1, dt * 6)); ship.vx *= k; ship.vy *= k; }
    stats.topSpeed = Math.max(stats.topSpeed, v);
    ship.x += ship.vx * dt; ship.y += ship.vy * dt;
    if (ship.x < 20) { ship.x = 20; ship.vx = Math.abs(ship.vx) * 0.4; }
    if (ship.y < 20) { ship.y = 20; ship.vy = Math.abs(ship.vy) * 0.4; }
    if (ship.x > world.w - 20) { ship.x = world.w - 20; ship.vx = -Math.abs(ship.vx) * 0.4; }
    if (ship.y > world.h - 20) { ship.y = world.h - 20; ship.vy = -Math.abs(ship.vy) * 0.4; }

    // attractor field: pulls every helpful object in range toward the ship
    ship.fieldLock = false;
    if (ship.field) {
      for (const t of pickups) {
        const d = dist(t, ship);
        if (d > FIELD_R || t.shield > 0) continue;
        // a gentle tug at the rim, a hard pull up close
        const near = 1 - d / FIELD_R, k2 = 0.08 + 0.92 * near * near;
        const a = Math.atan2(ship.y - t.y, ship.x - t.x), pull = (t.type === 'pod' ? 900 : 1500) * k2;
        t.vx += Math.cos(a) * pull * dt; t.vy += Math.sin(a) * pull * dt;
        const k = Math.exp(-2 * dt); t.vx *= k; t.vy *= k;
        ship.fieldLock = true;
      }
      const s = M.station;
      if (s && dist(s, ship) < FIELD_R) {
        // near the station the field grabs the docking beacon and reels the SHIP in
        const a = Math.atan2(s.y - ship.y, s.x - ship.x);
        ship.vx += Math.cos(a) * 230 * dt; ship.vy += Math.sin(a) * 230 * dt;
        const k = Math.exp(-1.2 * dt); ship.vx *= k; ship.vy *= k;
        ship.fieldLock = true;
      }
    }
    // engine trail
    if (ship.thrusting && parts.length < 650) {
      const back = ship.ang + Math.PI;
      parts.push({
        x: ship.x + Math.cos(back) * 14, y: ship.y + Math.sin(back) * 14,
        vx: Math.cos(back) * 160 + rand(-30, 30) + ship.vx * 0.3, vy: Math.sin(back) * 160 + rand(-30, 30) + ship.vy * 0.3,
        life: ship.boosting ? 0.45 : 0.25, max: 0.45, color: ship.boosting ? '#ffffff' : C.pilot, size: ship.boosting ? 4 : 2.5,
      });
    }
  }

  // Engulfed by a tractor drone: every shot hits the inside of its hull.
  function shootCaptor(ax, ay, dmg) {
    const e = ship.captor;
    if (!e || e.dead) return false;
    const a = Math.atan2(ay - ship.y, ax - ship.x);
    addParts(ship.x + Math.cos(a) * MAW_CAGE, ship.y + Math.sin(a) * MAW_CAGE, dmg > 2 ? 14 : 4, '#ffe14d', 140, 0.3, 2.5);
    stats.shots++; stats.hits++;
    damageEnemy(e, dmg, 'gun');
    return true;
  }
  // GUNNER: the only station with weapons. Left = rapid cannon, right = slow heavy torpedo.
  function fireCannon(ax, ay, rateMul) {
    if (ship.turretCd > 0 || ship.overheated) return;
    ship.turretCd = 0.12 / rateMul;
    ship.heat += 0.06;
    if (ship.heat >= 1) { ship.heat = 1; ship.overheated = true; Sfx.overheat(); addText(ship.x, ship.y - 60, 'OVERHEAT', C.gun); }
    if (shootCaptor(ax, ay, 1.5)) { Sfx.laser(); return; }
    const a = Math.atan2(ay - ship.y, ax - ship.x) + rand(-0.025, 0.025);
    playerShot(ship.x + Math.cos(a) * 18, ship.y + Math.sin(a) * 18, a, 950, 1.5, 'gun', 0.7);
    Sfx.laser();
  }
  function fireTorpedo(ax, ay, reloadMul, seekTgt) {
    if (ship.torpCd > 0) return;
    ship.torpCd = TORP_RELOAD * reloadMul;
    if (shootCaptor(ax, ay, 8)) { stats.missiles++; Sfx.torpedo(); return; }
    const a = Math.atan2(ay - ship.y, ax - ship.x);
    // flies straight through the crosshair and keeps going until it hits something
    shots.push({
      x: ship.x + Math.cos(a) * 18, y: ship.y + Math.sin(a) * 18, vx: Math.cos(a) * TORP_SPEED, vy: Math.sin(a) * TORP_SPEED,
      dmg: 8, by: 'gun', torp: true, life: M.mst && M.mst.phase === 2 ? 4.5 : 2.2, age: 0, seek: seekTgt || lockTarget(ax, ay),
    });
    stats.shots++;
    Sfx.torpedo();
  }
  // Torpedo burst: splash damage to everything nearby except the thing it hit directly.
  function detonate(s, direct) {
    let n = 0;
    explode(s.x, s.y, 0.55, C.gun);
    parts.push({ x: s.x, y: s.y, vx: 0, vy: 0, life: 0.22, max: 0.22, color: C.gun, size: TORP_BLAST, ring: true });
    for (const e of enemies.slice()) {
      if (e === direct || e.dead) continue;
      const d = Math.hypot(e.x - s.x, e.y - s.y) - e.r;
      if (d > TORP_BLAST) continue;
      // anything within 50px of the burst takes the full hit, so ships stacked together go down together
      damageEnemy(e, d < 50 ? s.dmg : lerp(s.dmg, s.dmg / 2, (d - 50) / (TORP_BLAST - 50)), 'gun'); n++;
    }
    for (const a of asts.slice()) if (a !== direct && !a.dead && Math.hypot(a.x - s.x, a.y - s.y) < TORP_BLAST + a.r) { damageAst(a, 4, 'gun'); n++; }
    if (!direct && n) { stats.hits++; stats.missiles++; }
  }
  function updateGunner(dt) {
    const m = Input.mouse;
    if (m.active) { gunIdle = 0; } else gunIdle += dt;
    gunAuto = gunIdle > 6;
    ship.turretCd -= dt;
    ship.torpCd = Math.max(0, ship.torpCd - dt);
    ship.heat = Math.max(0, ship.heat - dt * 0.3);
    if (ship.overheated && ship.heat < 0.35) ship.overheated = false;
    let fire = false, torp = false, rate = 1;

    if (!gunAuto) {
      if (m.locked) { cross.x += m.dx * (H / innerHeight); cross.y += m.dy * (H / innerHeight); }
      else if (m.moved) { cross.x = m.ax * (W / innerWidth); cross.y = m.ay * (H / innerHeight); }
      fire = m.left; torp = m.right;
    } else {
      // Auto-gunner: plays like a decent human, not a machine. It only engages what is on screen,
      // takes a moment to notice a new target and swing the reticle over, misses a good share of
      // its cannon shots, and sticks with a target rather than flitting between them.
      // On missions won by fighting it works the objective; elsewhere it is slower still.
      const combat = ['battle', 'boss', 'maw', 'escort', 'moon', 'final', 'masteroid'].includes(M.def.type);
      const onScreen = (t) => { const p = toScreen(t.x, t.y); return p[0] > 10 && p[0] < W - 10 && p[1] > 10 && p[1] < H - 10; };
      let tgt = null, isEnemy = false, best = Infinity, valuable = false;
      const pri = M.def.autoTarget && M.def.autoTarget();
      if (pri) { tgt = pri; isEnemy = true; valuable = true; best = 0; }
      else {
        // Score every target on screen: lower is better.
        const objectives = M.def.lockables ? M.def.lockables() : [];
        const consider = (t, score, val, enemy) => {
          if (t === M.aiTgt) score *= 0.6; // stick with what we are already on
          if (score < best) { best = score; tgt = t; isEnemy = enemy; valuable = val; }
        };
        for (const t of objectives) if (onScreen(t)) consider(t, dist(t, ship) * 0.6, true, true);
        for (const e of enemies) {
          if (e.dormant || e.hidden || e.dead || (e.type === 'boss' && turretsAlive()) || !onScreen(e)) continue;
          const d = dist(e, ship);
          let sc = d;
          if (e.type === 'missile') sc *= 0.3;
          else if (e.type === 'boss' || e.type === 'turret') sc *= 0.6;
          if (d < 300 && e.type !== 'turret') sc *= 0.5; // close enough to hurt us
          if (e.hunt && e.hunt !== ship && !e.hunt.dead) sc = Math.min(sc, dist(e, e.hunt) * 0.7); // closing on the armada or a base
          consider(e, sc, e.type !== 'drone' && e.type !== 'missile', true);
        }
        // shield bubbles round pods are a job in themselves: only a real threat pulls it away
        for (const p of pickups) if (p.shield > 0 && onScreen(p)) consider(p, dist(p, ship) * 0.45, true, false);
        if (!tgt) for (const a of asts) { const d = dist(a, ship) - a.r; if (d < 190 && onScreen(a)) consider(a, d * 2, false, false); }
      }
      if (tgt !== M.aiTgt) { M.aiTgt = tgt; M.aiReact = rand(0.25, 0.45) * (combat ? 1 : 1.6); } // a moment to notice it
      M.aiReact = Math.max(0, (M.aiReact || 0) - dt);
      const td = tgt ? dist(tgt, ship) : 9999;
      const lead = tgt ? td / 950 : 0; // aim where the target will be (shots inherit 40% of the ship's velocity)
      const aimW = tgt ? [tgt.x + ((tgt.vx || 0) - ship.vx * 0.4) * lead, tgt.y + ((tgt.vy || 0) - ship.vy * 0.4) * lead] : [ship.x + Math.cos(ship.ang) * 150, ship.y + Math.sin(ship.ang) * 150];
      const [px, py] = toScreen(aimW[0], aimW[1]);
      // the reticle travels at a hand's pace across the screen, not instantly
      if (M.aiReact <= 0) {
        const speed = combat ? 1100 : 650, ddx = px - cross.x, ddy = py - cross.y, dd = Math.hypot(ddx, ddy);
        const step = Math.min(dd, speed * dt + dd * Math.min(1, dt * 3));
        if (dd > 0.5) { cross.x += ddx / dd * step; cross.y += ddy / dd * step; }
      }
      const off = Math.hypot(px - cross.x, py - cross.y), size = tgt ? (tgt.r || 20) : 0;
      const onTarget = !!tgt && M.aiReact <= 0 && off < size + 14;
      fire = onTarget && td < 660 && ship.heat < (combat ? 0.9 : 0.7);
      torp = isEnemy && onTarget && td < 1250 && (valuable || (combat && td > 520) || ship.overheated);
      if (ship.captor) { fire = ship.heat < 0.9; torp = true; } // caught: shoot our way out
      rate = combat ? 1 : 0.4;
      ship.autoTorpMul = combat ? 1 : 2.5;
      ship.autoTgt = isEnemy ? tgt : null; // the AI's torpedoes lock straight onto what it is shooting at
      // about 38% of its cannon shots go wide
      if (fire && tgt && !ship.captor) {
        const a = Math.random() * TAU, miss = Math.random() < 0.42;
        const r = miss ? size + rand(14, 40) : rand(0, size * 0.45);
        M.aiShot = { x: tgt.x + ((tgt.vx || 0) - ship.vx * 0.4) * lead + Math.cos(a) * r, y: tgt.y + ((tgt.vy || 0) - ship.vy * 0.4) * lead + Math.sin(a) * r };
      } else M.aiShot = null;
    }
    cross.x = clamp(cross.x, 8, W - 8); cross.y = clamp(cross.y, 8, H - 8);
    const [ax, ay] = toWorld(cross.x, cross.y);
    ship.turretAng = Math.atan2(ay - ship.y, ax - ship.x);
    if (fire) { const sh = gunAuto && M.aiShot; fireCannon(sh ? sh.x : ax, sh ? sh.y : ay, rate); }
    if (torp) fireTorpedo(ax, ay, gunAuto ? ship.autoTorpMul : 1, gunAuto && ship.autoTgt && !ship.autoTgt.dead ? ship.autoTgt : null);
  }

  // ENGINEER: shield arc, hull repair, and the emergency pulse.
  function nearestThreatAngle() {
    let best = null, bs = 1e9;
    for (const b of bullets) { const d = dist(b, ship); if (d < 340 && d < bs) { bs = d; best = b; } }
    for (const e of enemies) { if (e.dormant) continue; const d = dist(e, ship) * (e.type === 'boss' ? 0.5 : 1.3); if (d < 480 && d < bs) { bs = d; best = e; } }
    for (const a of asts) { const d = (dist(a, ship) - a.r) * 1.6; if (d < 330 && d < bs) { bs = d; best = a; } }
    return best ? Math.atan2(best.y - ship.y, best.x - ship.x) : null;
  }
  // A shockwave that does heavy damage to everything around the ship. Long cooldown.
  function firePulse() {
    if (ship.pulse > 0) return;
    ship.pulse = PULSE_CD; ship.pulseFx = 0.5; Sfx.emp(); Sfx.boom(1); shake = Math.max(shake, 18);
    for (const b of bullets) if (dist(b, ship) < PULSE_R) { b.life = 0; addParts(b.x, b.y, 3, C.eng, 80, 0.3, 2); }
    for (const e of enemies.slice()) {
      if (e.dead || dist(e, ship) > PULSE_R + e.r) continue;
      // tractor drones shrug the blast off, but it jams them for a moment
      if (e.type === 'tractor') {
        e.stun = TRACTOR_JAM; e.flash = 0.2;
        if (ship.captor === e) {
          // cracks the cage to half strength (never breaks it): the gunner finishes the job
          e.hp = Math.max(1, e.hp - e.maxHp / 2); e.cracked = true;
          addText(ship.x, ship.y - 50, 'CAGE CRACKED - TOW JAMMED', C.eng);
        } else {
          const an = Math.atan2(e.y - ship.y, e.x - ship.x); e.vx = Math.cos(an) * 380; e.vy = Math.sin(an) * 380; // blown clear
        }
        continue;
      }
      damageEnemy(e, 12, 'eng');
    }
    for (const a of asts.slice()) if (!a.dead && dist(a, ship) < PULSE_R + a.r) damageAst(a, 12, 'eng');
    // whatever rubble is left gets thrown clear
    for (const a of asts) {
      if (a.dead || dist(a, ship) > PULSE_R + a.r) continue;
      const an = Math.atan2(a.y - ship.y, a.x - ship.x); a.vx += Math.cos(an) * 260; a.vy += Math.sin(an) * 260;
    }
    if (M.def.pulse) M.def.pulse();
  }
  function updateEngineer(dt) {
    const p = Input.p[ENGINEER_STICK];
    if (p.active) engIdle = 0; else engIdle += dt;
    engAuto = engIdle > 6;
    ship.repairing = false;
    if (!engAuto) {
      if (p.x || p.y) ship.shieldAng = turnTo(ship.shieldAng, Math.atan2(p.y, p.x), 9 * dt);
      if (p.b[0]) ship.repairing = true;
      if (p.pressed[1]) firePulse();
    } else {
      const a = nearestThreatAngle();
      // Deliberately sluggish: it never repairs or fires the pulse, and it turns too slowly to cover two threats.
      if (a !== null) ship.shieldAng = turnTo(ship.shieldAng, a, 1.6 * dt);
      if (M.def.wantPulse && M.def.wantPulse()) firePulse(); // a step that cannot be finished without it
      else if (ship.pulse <= 0 && state === 'play' && M.doneT === 0) {
        // a crowd around the ship, a missile about to hit, or a tractor cage: worth the 30 seconds
        let near = 0, urgent = false;
        for (const e of enemies) {
          if (e.dead || e.dormant || e.hidden) continue;
          const d = dist(e, ship);
          if (d < PULSE_R * 0.85 && e.type !== 'turret') near++;
          if (e.type === 'missile' && d < 160) urgent = true;
        }
        if (ship.captor || urgent || near >= 3 || (near >= 2 && ship.hull < 40)) firePulse();
      }
    }
    if (ship.repairing && ship.shield > 4 && ship.hull < 100 && ship.shieldOn) {
      ship.shield -= 14 * dt;
      const h = Math.min(100 - ship.hull, 5 * dt);
      ship.hull += h; stats.repaired += h;
      if (Math.random() < dt * 14) addParts(ship.x + rand(-12, 12), ship.y + rand(-12, 12), 1, C.hull, 40, 0.5, 2.5);
    } else ship.repairing = false;
    ship.shieldHitT += dt;
    // the shield waits a few seconds after the last hit, then comes back slowly
    if (ship.shieldHitT > 3 && !ship.repairing) ship.shield = Math.min(100, ship.shield + dt * 6);
    if (!ship.shieldOn && ship.shield >= 40) { ship.shieldOn = true; Sfx.shieldUp(); }
    ship.pulse = Math.max(0, ship.pulse - dt);
    ship.pulseFx = Math.max(0, ship.pulseFx - dt);
    ship.shieldFlash = Math.max(0, ship.shieldFlash - dt);
  }

  // ---------------------------------------------------------------- world update
  function updateAsts(dt) {
    for (const a of asts) {
      if (applyHole(a, dt)) { a.dead = true; addParts(a.x, a.y, 8, '#ffb070', 60, 0.5, 2); continue; }
      a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.spin * dt; a.flash -= dt;
      const sp = Math.hypot(a.vx, a.vy);
      if (sp > 120 && !a.fast && !a.orbit && !a.hot) { const k = Math.exp(-1.5 * dt); a.vx *= k; a.vy *= k; }
      if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx); }
      if (a.y < a.r) { a.y = a.r; a.vy = Math.abs(a.vy); }
      if (a.x > world.w - a.r) { a.x = world.w - a.r; a.vx = -Math.abs(a.vx); }
      if (a.y > world.h - a.r) { a.y = world.h - a.r; a.vy = -Math.abs(a.vy); }
      const dx = a.x - ship.x, dy = a.y - ship.y, d = Math.hypot(dx, dy) || 1;
      if (d > a.r + 46) continue;
      const an = Math.atan2(dy, dx), nx = dx / d, ny = dy / d;
      const blocked = shieldBlocks(an);
      if (!blocked && d > a.r + 15) continue;
      const rel = (a.vx - ship.vx) * nx + (a.vy - ship.vy) * ny; // closing speed along normal (<0 = approaching)
      const push = a.r + (blocked ? 46 : 15) - d;
      a.x += nx * push; a.y += ny * push;
      if (rel < 0) {
        const share = blocked ? 0.25 : 0.5;
        a.vx -= nx * rel * (2 - share * 1.4); a.vy -= ny * rel * (2 - share * 1.4);
        ship.vx += nx * rel * share; ship.vy += ny * rel * share;
      }
      a.vx += nx * 40; a.vy += ny * 40;
      if (blocked) { absorb([5, 10, 18][a.tier]); addParts(ship.x + nx * 44, ship.y + ny * 44, 8, C.eng, 160, 0.35, 2.5); damageAst(a, 2, 'eng'); }
      else if (ship.inv <= 0) { hurt([15, 28, 42][a.tier]); damageAst(a, 2, null); }
    }
  }

  function updateEnemies(dt) {
    for (const e of enemies) {
      if (e.dead) continue;
      e.flash -= dt; e.t += dt;
      if (e.dormant) { if (dist(e, ship) < 760) e.dormant = false; else continue; }
      const dx = ship.x - e.x, dy = ship.y - e.y, d = Math.hypot(dx, dy) || 1, a = Math.atan2(dy, dx);
      const H = e.hunt && !e.hunt.dead && d > 280 ? e.hunt : ship;
      const hx = H.x - e.x, hy = H.y - e.y, hd = Math.hypot(hx, hy) || 1, ha = Math.atan2(hy, hx);
      if (e.type === 'turret') {
        const b = e.parent;
        e.x = b.x + Math.cos(b.rot + e.off) * 92; e.y = b.y + Math.sin(b.rot + e.off) * 92;
        e.ang = a;
        if (e.stun > 0) { e.stun -= dt; continue; }
        e.cd -= dt;
        if (e.cd <= 0 && d < 760) { enemyFire(e); e.cd = 1.1 * D().fire / (1 + 0.2 * diff()) + rand(0, 0.6); }
        continue;
      }
      if (e.stun > 0 && e.type !== 'tractor') {
        e.stun -= dt; const k = Math.exp(-3 * dt); e.vx *= k; e.vy *= k;
      } else if (e.type === 'drone') {
        e.vx += Math.cos(ha) * 380 * dt; e.vy += Math.sin(ha) * 380 * dt; e.ang = ha;
        const sp = Math.hypot(e.vx, e.vy), mx = 250 + 20 * diff();
        if (sp > mx) { e.vx *= mx / sp; e.vy *= mx / sp; }
      } else if (e.type === 'fighter') {
        const want = H === ship ? 330 : (e.keepOff || 330), radial = clamp((hd - want) / want, -1, 1) * 1.6;
        e.vx += (Math.cos(ha) * radial + Math.cos(ha + Math.PI / 2) * e.side) * 240 * dt;
        e.vy += (Math.sin(ha) * radial + Math.sin(ha + Math.PI / 2) * e.side) * 240 * dt;
        const sp = Math.hypot(e.vx, e.vy), mx = 200 + 15 * diff();
        if (sp > mx) { e.vx *= mx / sp; e.vy *= mx / sp; }
        e.ang = ha; e.cd -= dt;
        const range = e.convoyShooter && H !== ship ? 400 : 640; // raiders must close in before firing on the armada
        if (e.cd <= 0 && hd < range) { enemyFire(e, undefined, undefined, H); e.cd = 1.3 * D().fire * (e.convoyShooter && H !== ship ? 2 : 1) / (1 + 0.2 * diff()) + rand(0, 0.6); }
      } else if (e.type === 'mimic') {
        e.rot += e.spin * dt * (e.hidden ? 1 : 0.2);
        if (e.hidden) {
          // drifts like any rock, but slowly wanders toward the ship so it gets to spring its trap
          const acc = e.rocket ? 170 : 22, cap = e.rocket ? 230 : 75;
          if (d < 1300 || e.rocket) { e.vx += Math.cos(a) * acc * dt; e.vy += Math.sin(a) * acc * dt; }
          const sp = Math.hypot(e.vx, e.vy);
          if (sp > cap) { e.vx *= cap / sp; e.vy *= cap / sp; }
          if (d < 380) {
            // split down the middle, across the line to the ship, so the gun faces it
            e.hidden = false; e.split = a + Math.PI / 2 - e.rot; e.vx *= 0.3; e.vy *= 0.3;
            Sfx.shieldDown(); addParts(e.x, e.y, 12, C.rock, 120, 0.4, 2.5);
          }
        } else {
          e.open = Math.min(1, e.open + dt * 2.5);
          if (e.rocket) { // the engine keeps it on our tail at gun range
            const push = clamp((d - 300) / 200, -1, 1) * 160;
            e.vx += Math.cos(a) * push * dt; e.vy += Math.sin(a) * push * dt;
            const sp = Math.hypot(e.vx, e.vy); if (sp > 170) { e.vx *= 170 / sp; e.vy *= 170 / sp; }
          } else { const k = Math.exp(-1.5 * dt); e.vx *= k; e.vy *= k; }
          e.ang = turnTo(e.ang, a, 2.5 * dt);
          e.cd -= dt;
          if (e.open >= 1 && e.cd <= 0 && d < 720 && Math.abs(angDiff(e.ang, a)) < 0.3) { enemyFire(e); e.cd = 1.5 * D().fire / (1 + 0.2 * diff()) + rand(0, 0.5); }
        }
      } else if (e.type === 'missile') {
        // homes on the ship; the gunner can shoot it down, the shield can stop it
        e.life -= dt;
        if (e.life <= 0) { killEnemy(e, null); continue; }
        const sp = 330 + 20 * diff(), cur = Math.atan2(e.vy, e.vx), na = turnTo(cur, a, 2.3 * dt);
        e.vx = Math.cos(na) * sp; e.vy = Math.sin(na) * sp; e.ang = na;
        if (parts.length < 650) parts.push({ x: e.x - Math.cos(na) * 10, y: e.y - Math.sin(na) * 10, vx: -e.vx * 0.2, vy: -e.vy * 0.2, life: 0.3, max: 0.3, color: '#ffb070', size: 3 });
      } else if (e.type === 'tractor') {
        if (ship.captor === e) {
          // wrapped round the ship, towing it back toward the maw's spikes
          e.x = ship.x; e.y = ship.y; e.vx = ship.vx; e.vy = ship.vy;
          const m = M.maw;
          if (e.stun > 0) { e.stun -= dt; continue; } // jammed by the pulse: no tow for a moment
          if (m && !m.dead) { const ta = Math.atan2(m.y - ship.y, m.x - ship.x); ship.vx += Math.cos(ta) * MAW_TOW * dt; ship.vy += Math.sin(ta) * MAW_TOW * dt; }
          continue;
        }
        if (e.stun > 0) { e.stun -= dt; const k = Math.exp(-1.2 * dt); e.vx *= k; e.vy *= k; e.capCd = Math.max(e.capCd, 0.5); }
        else {
        e.capCd -= dt;
        // while another drone has us, the rest circle at a distance
        const want = ship.captor ? 260 : 0, radial = ship.captor ? clamp((d - want) / 200, -1, 1) : 1;
        e.vx += (Math.cos(a) * radial + (ship.captor ? Math.cos(a + Math.PI / 2) : 0)) * 300 * dt;
        e.vy += (Math.sin(a) * radial + (ship.captor ? Math.sin(a + Math.PI / 2) : 0)) * 300 * dt;
        const sp = Math.hypot(e.vx, e.vy), mx = 175 + 15 * diff();
        if (sp > mx) { e.vx *= mx / sp; e.vy *= mx / sp; }
        e.ang = a;
        if (!ship.captor && d < 110 && e.capCd <= 0 && state === 'play') {
          ship.captor = e; Sfx.shieldDown(); shake = Math.max(shake, 8);
          e.hp = e.maxHp = 22 + 5 * diff(); // the closed cage is tougher than the drone in flight
          addText(ship.x, ship.y - 50, 'CAPTURED!', '#ffe14d');
          continue;
        }
        }
      } else if (e.type === 'mine') {
        if (d < 180) e.armed = true;
        if (e.armed) {
          e.vx += Math.cos(a) * 170 * dt; e.vy += Math.sin(a) * 170 * dt;
          const sp = Math.hypot(e.vx, e.vy), mx = 105 + 15 * diff();
          if (sp > mx) { e.vx *= mx / sp; e.vy *= mx / sp; }
        }
      } else if (e.type === 'boss') {
        e.rot += 0.35 * dt;
        if (d > 430) { e.vx += Math.cos(a) * 40 * dt; e.vy += Math.sin(a) * 40 * dt; }
        const k = Math.exp(-0.6 * dt); e.vx *= k; e.vy *= k;
        e.spawnT -= dt;
        if (e.spawnT <= 0) {
          e.spawnT = 5.5 - Math.min(3, diff());
          if (enemies.filter((o) => o.type === 'drone' && !o.dead).length < 4) mkEnemy('drone', e.x + Math.cos(a) * 90, e.y + Math.sin(a) * 90);
        }
        if (!turretsAlive()) {
          e.burstT -= dt;
          if (e.burstT <= 0) {
            e.burstT = 2.4;
            const n = 14;
            for (let i = 0; i < n; i++) enemyFire(e, 0.75, e.rot + (i / n) * TAU);
            enemyFire(e, 1.1);
          }
        }
      }
      if (e.type !== 'boss' && e.type !== 'turret' && applyHole(e, dt)) { addText(e.x, e.y - 20, 'SWALLOWED', C.eng); killEnemy(e, 'hole'); continue; }
      e.x += e.vx * dt; e.y += e.vy * dt;
      e.x = clamp(e.x, e.r, world.w - e.r); e.y = clamp(e.y, e.r, world.h - e.r);

      if (e.type === 'tractor') continue; // tractors grab rather than ram
      // contact with the ship / shield
      const an = Math.atan2(-dy, -dx); // direction from ship to enemy
      const blocked = shieldBlocks(an);
      if (d < e.r + (blocked ? 46 : 15)) {
        if (e.type === 'boss') {
          const push = e.r + 16 - d;
          if (push > 0) { ship.x += dx / d * push; ship.y += dy / d * push; ship.vx = dx / d * 260; ship.vy = dy / d * 260; if (blocked) absorb(12); else hurt(12); }
        } else if (e.type === 'fighter') {
          e.vx = -dx / d * 260; e.vy = -dy / d * 260;
          if (blocked) { absorb(6); damageEnemy(e, 2, 'eng'); } else if (ship.inv <= 0) { hurt(10); damageEnemy(e, 2, null); }
        } else {
          const dmg = e.type === 'mine' ? 28 : e.type === 'missile' ? 22 : 14;
          if (blocked) { absorb(dmg * 0.65); killEnemy(e, 'eng'); } else if (ship.inv <= 0) { hurt(dmg); killEnemy(e, null); } else killEnemy(e, null);
        }
      }
    }
  }

  function steerTorpedo(s, dt) {
    s.age += dt;
    const best = s.seek;
    if (!best) return;
    if (best.dead) { s.seek = null; return; } // target gone: carry on in a straight line
    const routing = M.mst && best === M.mst.core && M.mst.phase === 2;
    if (s.age < 0.12 && !routing) return; // clear the ship before it starts turning (except when it must dodge the shell)
    const head = Math.atan2(s.vy, s.vx);
    let sp = Math.hypot(s.vx, s.vy);
    let tx = best.x, ty = best.y, turn = SEEK_TURN;
    const m = M.mst;
    if (m && best === m.core && m.phase === 2) {
      // Masteroid's turning shell is solid: slow down, swing round outside it to the mouth of the
      // nearest gap (allowing for the spin), then turn hard and dive straight down the gap
      const ang = Math.atan2(s.y - m.y, s.x - m.x), r = Math.hypot(s.x - m.x, s.y - m.y);
      sp = lerp(sp, r < SHELL_OUT + 140 && !s.diving ? 330 : 420, Math.min(1, dt * 8));
      const entry = SHELL_OUT + 100;
      // pick a gap once and stick with it (from dead behind a shell half both are equally far,
      // and switching between them would leave the torpedo dithering until it runs out)
      if (s.gapK === undefined) {
        const d0 = angDiff(m.srot + Math.PI / 2, ang), d1 = angDiff(m.srot - Math.PI / 2, ang);
        s.gapK = Math.abs(d0) <= Math.abs(d1) ? 0 : 1;
      }
      const gap = m.srot + (s.gapK ? -Math.PI / 2 : Math.PI / 2), gd = Math.abs(angDiff(gap, ang));
      const lined = gd < 0.3 && r < entry + 50; // sitting in the mouth of the gap
      if (s.diving || lined) {
        s.diving = true;
        const lead = gap + m.sspin * 0.25; // the gap keeps turning while we fly down it
        tx = m.x + Math.cos(lead) * m.core.r * 0.3; ty = m.y + Math.sin(lead) * m.core.r * 0.3;
        turn = SEEK_TURN * 3;
      } else {
        // swing round outside the shell toward the mouth of the gap
        const step = clamp(angDiff(gap, ang), -0.6, 0.6);
        tx = m.x + Math.cos(ang + step) * entry; ty = m.y + Math.sin(ang + step) * entry;
        turn = SEEK_TURN * 2;
      }
    }
    const na = turnTo(head, Math.atan2(ty - s.y, tx - s.x), turn * dt);
    s.vx = Math.cos(na) * sp; s.vy = Math.sin(na) * sp;
  }
  function updateProjectiles(dt) {
    for (const b of bullets) {
      if (applyHole(b, dt, 0.5)) { b.life = 0; continue; }
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.life <= 0) continue;
      if (M.station && ringHit(b.x, b.y, 4)) { b.life = 0; addParts(b.x, b.y, 3, C.bad, 80, 0.25, 2); continue; }
      if ((M.def.bulletHit && M.def.bulletHit(b)) || (M.def.blocks && M.def.blocks(b.x, b.y))) { b.life = 0; addParts(b.x, b.y, 3, C.bad, 80, 0.25, 2); continue; }
      const d = dist(b, ship);
      if (d < 46 && shieldBlocks(Math.atan2(b.y - ship.y, b.x - ship.x))) {
        b.life = 0; absorb(6); addParts(b.x, b.y, 6, C.eng, 140, 0.3, 2.5);
      } else if (d < 14) { b.life = 0; hurt(12); }
    }
    for (const s of shots) {
      if (s.torp) steerTorpedo(s, dt);
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (s.life <= 0) continue; // a torpedo that hits nothing just fizzles out far off screen
      if (s.deflected) continue; // bounced off armour: harmless
      if (M.station && ringHit(s.x, s.y, 3)) { s.life = 0; if (s.torp) detonate(s, null); else addParts(s.x, s.y, 3, C.white, 80, 0.2, 2); continue; }
      let hit = null;
      for (const e of enemies) {
        if (e.dead || Math.hypot(e.x - s.x, e.y - s.y) > e.r + 5) continue;
        damageEnemy(e, s.dmg, s.by); hit = e; break;
      }
      if (!hit) for (const a of asts) {
        if (a.dead || Math.hypot(a.x - s.x, a.y - s.y) > a.r + 3) continue;
        damageAst(a, s.dmg, s.by); hit = a; break;
      }
      if (!hit) for (const p of pickups) {
        if (!(p.shield > 0) || Math.hypot(p.x - s.x, p.y - s.y) > POD_BUBBLE) continue;
        p.shield -= s.dmg; p.shieldT = 0; hit = p;
        if (p.shield <= 0) { p.shield = 0; p.reboot = 0; explode(p.x, p.y, 0.35, '#8fd8ff'); addText(p.x, p.y - 44, 'BUBBLE DOWN - GRAB IT!', C.hull); }
        break;
      }
      if (!hit && M.def.shotHit) { const h = M.def.shotHit(s); if (h === 'deflect') continue; if (h) hit = h === true ? (M.maw || s) : h; }
      if (!hit && M.def.blocks && M.def.blocks(s.x, s.y)) { s.life = 0; if (s.torp) detonate(s, null); else addParts(s.x, s.y, 3, C.white, 80, 0.2, 2); continue; }
      if (hit && s.torp) { detonate(s, hit); stats.missiles++; }
      if (hit) { s.life = 0; stats.hits++; addParts(s.x, s.y, 4, s.by === 'gun' ? C.gun : C.pilot, 120, 0.25, 2); }
    }
  }

  const POD_BUBBLE = 38, POD_REBOOT = 7;
  function updatePickups(dt) {
    for (const p of pickups) {
      p.t += dt; p.life -= dt;
      if (p.shieldMax) {
        p.shieldT += dt;
        if (p.shield > 0 && p.shieldT > 3) p.shield = Math.min(p.shieldMax, p.shield + p.shieldMax * 0.25 * dt);
        if (p.shield <= 0) {
          // a broken bubble reboots after a while, so the pilot has to be close when the gunner pops it
          p.reboot += dt;
          if (p.reboot >= POD_REBOOT) { p.shield = p.shieldMax; p.reboot = 0; p.shieldT = 0; addText(p.x, p.y - 44, 'SHIELD RESTORED', C.bad); Sfx.shieldUp(); }
        }
      }
      if (!p.anchor && applyHole(p, dt)) {
        p.life = 0; addParts(p.x, p.y, 10, C.white, 60, 0.6, 2);
        if (p.type === 'pod') {
          // a lost pod is replaced further out, so the mission can always be finished
          M.lost++; toast = 'POD LOST TO THE SINGULARITY'; toastT = 2.5; Sfx.shieldDown();
          mkOrbiter(null, (x, y) => { mkPickup('pod', x, y); return pickups[pickups.length - 1]; }, 1100, 1450);
        }
        continue;
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.anchor) { const k = Math.exp(-3 * dt); p.vx *= k; p.vy *= k; } // thrusters hold it in place
      else if (!p.orbit) { const k = Math.exp(-0.6 * dt); p.vx *= k; p.vy *= k; }
      p.x = clamp(p.x, 20, world.w - 20); p.y = clamp(p.y, 20, world.h - 20);
      if (dist(p, ship) < 30 + p.r && !(p.shield > 0)) {
        p.life = 0; Sfx.pickup(); stats.picked++;
        if (p.type === 'cell') { ship.shield = Math.min(100, ship.shield + 40); ship.boost = 1; addText(p.x, p.y, 'ENERGY', C.eng); }
        else if (p.type === 'repair') { ship.hull = Math.min(100, ship.hull + 25); addText(p.x, p.y, 'HULL +25', C.hull); }
        else if (p.type === 'crystal') addScore(150, p.x, p.y);
        else if (p.type === 'light') { M.light = Math.min(LIGHT_MAX, M.light + LIGHT_STEP); M.lit++; addText(p.x, p.y, 'LIGHT +', '#5fb8ff'); }
        else if (p.type === 'pod') { M.rescued++; stats.pods++; addScore(500, p.x, p.y); addText(p.x, p.y - 22, 'POD ABOARD', C.hull); }
      }
    }
  }

  function updateStationCollision() {
    const s = M.station;
    if (!s || !ringHit(ship.x, ship.y, 15)) return;
    const dx = ship.x - s.x, dy = ship.y - s.y, d = Math.hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
    const side = d >= s.R ? 1 : -1;
    const target = s.R + side * 32;
    ship.x = s.x + nx * target; ship.y = s.y + ny * target;
    const vn = ship.vx * nx + ship.vy * ny;
    if (vn * side < 0) {
      ship.vx -= nx * vn * 1.5; ship.vy -= ny * vn * 1.5;
      if (Math.abs(vn) > 90) { hurt(6); addParts(ship.x, ship.y, 8, C.white, 150, 0.3, 2); }
    }
  }

  // ---------------------------------------------------------------- hyperspace exit
  // On mission complete: MISSION COMPLETE holds on screen while the ship settles. Then the view
  // jumps forward: the stars shimmer and blur, stretch into lines radiating from the centre of the
  // screen, and it ends in a white flash. The ship stays put at the vanishing point.
  const JUMP_GO = 2.2, JUMP_FUZZ = 2.9, JUMP_STRETCH = 4.0, JUMP_TIME = 4.4;
  const jumpStars = [];
  for (let i = 0; i < 240; i++) jumpStars.push({ a: Math.random() * TAU, r: 30 + Math.pow(Math.random(), 0.7) * 820, w: rand(1, 2.4), c: pick(['#ffffff', '#ffffff', '#bcd7ff', '#9fe8ff', '#e3d2ff']), ph: Math.random() * TAU });
  function updateJump(dt) {
    const t = M.doneT;
    const k = Math.exp(-2.5 * dt); ship.vx *= k; ship.vy *= k; // coast to a stop and hold
    ship.x += ship.vx * dt; ship.y += ship.vy * dt;
    ship.thrusting = false; ship.boosting = false;
    ship.shieldFlash = Math.max(0, ship.shieldFlash - dt);
    if (t >= JUMP_GO && !M.jumpSnd) { M.jumpSnd = true; Sfx.hyper(); }
  }
  function drawJump() {
    const t = M.doneT;
    if (t < JUMP_GO) return;
    const cx = W / 2, cy = H / 2; // the camera rides on the ship, so this is where it sits
    const fz = clamp((t - JUMP_GO) / (JUMP_FUZZ - JUMP_GO), 0, 1);
    const st = clamp((t - JUMP_FUZZ) / (JUMP_STRETCH - JUMP_FUZZ), 0, 1), e = st * st * (3 - 2 * st);
    const fl = clamp((t - JUMP_STRETCH) / (JUMP_TIME - JUMP_STRETCH - 0.1), 0, 1);
    // the world falls away into deep space
    ctx.fillStyle = '#02030b'; ctx.globalAlpha = 0.35 + 0.6 * Math.max(fz * 0.6, e); ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    ctx.save(); ctx.lineCap = 'round';
    for (const s of jumpStars) {
      const dx = Math.cos(s.a), dy = Math.sin(s.a);
      if (st <= 0) {
        // shimmer: stars swell and blur before they move
        const j = Math.sin(stateT * 30 + s.ph) * 1.5 * fz, r = s.r + j;
        ctx.fillStyle = s.c; ctx.globalAlpha = 0.4 + 0.5 * fz * (0.6 + 0.4 * Math.sin(stateT * 17 + s.ph));
        glow(s.c, 6 + 10 * fz);
        ctx.beginPath(); ctx.arc(cx + dx * r, cy + dy * r, s.w * (0.8 + fz * 1.4), 0, TAU); ctx.fill();
      } else {
        // stretch: each star becomes a line racing outward from the centre
        const r0 = s.r * (1 + e * 0.6), r1 = r0 + 4 + e * (60 + s.r * 2.2);
        ctx.strokeStyle = s.c; ctx.globalAlpha = 0.55 + 0.45 * e; ctx.lineWidth = s.w * (1.2 + e * 1.3);
        glow(s.c, 8);
        ctx.beginPath(); ctx.moveTo(cx + dx * r0, cy + dy * r0); ctx.lineTo(cx + dx * r1, cy + dy * r1); ctx.stroke();
      }
    }
    noGlow(); ctx.restore(); ctx.globalAlpha = 1;
    // keep the ship in view at the vanishing point
    ctx.save(); ctx.translate(-cam.x, -cam.y); drawShip(); ctx.restore();
    // a blue-white bloom, then the flash
    ctx.fillStyle = '#bfe6ff'; ctx.globalAlpha = 0.2 * e; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; ctx.globalAlpha = fl; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  function updatePlay(dt) {
    if (Input.start) { paused = !paused; Sfx.ui(); }
    if (DEV && Input.devFinish) { finishMission(); return; } // F8 in ?dev mode
    if (paused) return;
    mTime += dt;
    ship.inv = Math.max(0, ship.inv - dt);
    ship.safeT = Math.max(0, (ship.safeT || 0) - dt);
    if (M.doneT > 0) updateJump(dt);
    else { updatePilot(dt); updateGunner(dt); updateEngineer(dt); }
    if (M.def.update) M.def.update(dt);
    if (M.def.meteors) {
      M.metT = (M.metT === undefined ? 3 : M.metT) - dt;
      if (M.metT <= 0) { M.metT = M.def.meteors * D().meteor / (1 + 0.25 * diff()) * rand(0.6, 1.4); spawnMeteor(); }
    }
    updateStationCollision();
    updateAsts(dt);
    updateEnemies(dt);
    updateProjectiles(dt);
    updatePickups(dt);
    asts = asts.filter((a) => !a.dead);
    enemies = enemies.filter((e) => !e.dead);
    bullets = bullets.filter((b) => b.life > 0);
    shots = shots.filter((s) => s.life > 0);
    pickups = pickups.filter((p) => p.life > 0);

    const zt = M.def.zoom ? M.def.zoom() : 1;
    zoom = lerp(zoom, zt, Math.min(1, dt * 1.6));
    if (M.doneT > 0) {
      // during the jump the camera rides with the ship, even past the edge of the map
      cam.x = lerp(cam.x, ship.x - W / 2, Math.min(1, dt * 3)); cam.y = lerp(cam.y, ship.y - H / 2, Math.min(1, dt * 3));
    } else if (M.def.camera && M.def.camera()) {
      const c = M.def.camera();
      cam.x = clamp(lerp(cam.x, c.x - W / 2, Math.min(1, dt * 2)), -60, world.w - W + 60);
      cam.y = clamp(lerp(cam.y, c.y - H / 2, Math.min(1, dt * 2)), -90, world.h - H + 130);
    } else {
      const tx = ship.x + ship.vx * 0.35 - W / 2, ty = ship.y + ship.vy * 0.35 - H / 2;
      // The view may overscroll the world edge a little so the HUD never hides the ship.
      cam.x = clamp(lerp(cam.x, tx, Math.min(1, dt * 4)), -60, world.w - W + 60);
      cam.y = clamp(lerp(cam.y, ty, Math.min(1, dt * 4)), -90, world.h - H + 130);
    }

    if (ship.hull < 30 && state === 'play') { alarmT -= dt; if (alarmT <= 0) { alarmT = 0.8; Sfx.alarm(); } }
    if (state === 'play' && (M.doneT > 0 || M.def.done())) {
      if (M.doneT === 0) { ship.captor = null; ship.field = false; }
      M.doneT += dt;
      if (M.doneT > JUMP_TIME || (M.def.noJump && M.doneT > 0.3)) finishMission();
    }
  }
  function updateFx(dt) {
    for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; const k = Math.exp(-1.6 * dt); p.vx *= k; p.vy *= k; }
    parts = parts.filter((p) => p.life > 0);
    for (const t of texts) { t.y -= 34 * dt; t.life -= dt; }
    texts = texts.filter((t) => t.life > 0);
    shake = Math.max(0, shake - dt * 40);
    toastT = Math.max(0, toastT - dt);
  }

  // ---------------------------------------------------------------- drawing
  function txt(str, x, y, size, color, align, alpha) {
    ctx.font = 'bold ' + size + 'px ' + FONT;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.fillStyle = color || C.white;
    ctx.fillText(str, x, y);
    ctx.globalAlpha = 1;
  }
  function glow(color, blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  function noGlow() { ctx.shadowBlur = 0; }
  function bar(x, y, w, h, frac, color, label, warn) {
    ctx.fillStyle = 'rgba(10,18,32,0.75)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = warn ? C.bad : color;
    ctx.fillRect(x + 2, y + 2, (w - 4) * clamp(frac, 0, 1), h - 4);
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);
    if (label && frac > 0.45) txt(label, x + 6, y + h / 2 + 1, Math.min(13, h - 3), '#04101c', 'left');
    else if (label) txt(label, x + w - 6, y + h / 2 + 1, Math.min(13, h - 3), color, 'right'); // sit in the empty part
  }

  function starXY(s, cx, cy) {
    let x = (s.x - cx * s.z) % 2400, y = (s.y - cy * s.z) % 1400;
    if (x < 0) x += 2400;
    if (y < 0) y += 1400;
    return x > W || y > H ? null : [x, y];
  }
  function drawBackground(cx, cy) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#050816'); g.addColorStop(0.55, '#0a0f24'); g.addColorStop(1, '#150a26');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (const s of stars) {
      const p = starXY(s, cx, cy);
      if (!p) continue;
      const x = p[0], y = p[1];
      ctx.globalAlpha = 0.35 + s.z;
      ctx.fillStyle = s.c;
      ctx.fillRect(x, y, s.s, s.s);
    }
    ctx.globalAlpha = 1;
  }

  function drawShip() {
    const blink = ship.inv > 0 && Math.floor(ship.inv * 20) % 2 === 0;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    // shield arc
    const half = shieldHalf();
    if (ship.shieldOn && !ship.wink) {
      const e = ship.shield / 100;
      ctx.strokeStyle = ship.shieldFlash > 0 ? '#ffffff' : C.eng;
      ctx.globalAlpha = 0.35 + 0.65 * e;
      ctx.lineWidth = 3 + 3 * e + (ship.shieldFlash > 0 ? 3 : 0);
      glow(C.eng, 16);
      ctx.beginPath(); ctx.arc(0, 0, 44, ship.shieldAng - half, ship.shieldAng + half); ctx.stroke();
      noGlow();
      ctx.globalAlpha = 0.1 + 0.1 * e;
      ctx.fillStyle = C.eng;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 44, ship.shieldAng - half, ship.shieldAng + half); ctx.fill();
    } else {
      ctx.strokeStyle = C.bad; ctx.globalAlpha = 0.5 * (0.5 + 0.5 * Math.sin(stateT * 20));
      ctx.setLineDash([5, 8]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 44, ship.shieldAng - half, ship.shieldAng + half); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    if (ship.pulseFx > 0) {
      const k = 1 - ship.pulseFx * 2; // 0 -> 1 as the shockwave expands
      ctx.fillStyle = C.eng; ctx.globalAlpha = (1 - k) * 0.25;
      ctx.beginPath(); ctx.arc(0, 0, PULSE_R * (k + 0.05), 0, TAU); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 8 * (1 - k) + 2; ctx.globalAlpha = 1 - k; glow(C.eng, 24);
      ctx.beginPath(); ctx.arc(0, 0, PULSE_R * (k + 0.05), 0, TAU); ctx.stroke(); noGlow();
      ctx.globalAlpha = 1;
    }
    if (!blink) {
      ctx.save();
      ctx.rotate(ship.ang);
      glow(C.pilot, 14);
      ctx.fillStyle = '#0b2030'; ctx.strokeStyle = C.pilot; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(20, 0); ctx.lineTo(-12, -14); ctx.lineTo(-6, 0); ctx.lineTo(-12, 14); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-2, -9); ctx.lineTo(-16, -19); ctx.moveTo(-2, 9); ctx.lineTo(-16, 19); ctx.stroke();
      noGlow();
      ctx.restore();
      // turret
      ctx.save();
      ctx.rotate(ship.turretAng);
      ctx.strokeStyle = ship.overheated ? C.bad : C.gun; ctx.lineWidth = 3.5;
      glow(C.gun, 8);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(17, 0); ctx.stroke();
      ctx.fillStyle = C.gun; ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, TAU); ctx.fill();
      noGlow();
      ctx.restore();
    }
    if (ship.repairing) { ctx.strokeStyle = C.hull; ctx.lineWidth = 2; ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(0, 0, 24 + Math.sin(stateT * 12) * 3, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
    ctx.restore();
  }

  function drawHole(h) {
    ctx.save(); ctx.translate(h.x, h.y);
    // faint rings showing how far the pull reaches
    ctx.strokeStyle = '#ff8a3c'; ctx.lineWidth = 1;
    for (const r of [h.R * 2.5, h.R * 4, h.R * 6]) { ctx.globalAlpha = 0.08; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); }
    // accretion disc
    const g = ctx.createRadialGradient(0, 0, h.core, 0, 0, h.R * 2.3);
    g.addColorStop(0, 'rgba(255,240,200,0.95)'); g.addColorStop(0.18, 'rgba(255,170,70,0.75)');
    g.addColorStop(0.45, 'rgba(200,60,120,0.35)'); g.addColorStop(1, 'rgba(60,20,90,0)');
    ctx.globalAlpha = 1; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, h.R * 2.3, 0, TAU); ctx.fill();
    ctx.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const r = h.R * (0.95 + (i % 7) * 0.19), a0 = -h.spin * (300 / r) + i * 2.1;
      ctx.strokeStyle = i % 2 ? '#ffd29a' : '#ff7a50'; ctx.globalAlpha = 0.5; ctx.lineWidth = 2 + (i % 3);
      ctx.beginPath(); ctx.arc(0, 0, r, a0, a0 + 0.9); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // event horizon
    ctx.fillStyle = '#000000'; glow('#ff9a40', 30);
    ctx.beginPath(); ctx.arc(0, 0, h.R * 0.82, 0, TAU); ctx.fill(); noGlow();
    ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.setLineDash([12, 10]); ctx.lineDashOffset = -h.spin * 20;
    ctx.beginPath(); ctx.arc(0, 0, h.R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
  }
  function drawWorld() {
    ctx.save();
    const sx = shake ? rand(-shake, shake) * 0.5 : 0, sy = shake ? rand(-shake, shake) * 0.5 : 0;
    // the view can zoom out about the centre of the screen (used for big reveals)
    ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.translate(-W / 2 - cam.x + sx, -H / 2 - cam.y + sy);
    const hw = W / 2 / zoom, hh = H / 2 / zoom, vcx = cam.x + W / 2, vcy = cam.y + H / 2;
    const vis = (o, r) => Math.abs(o.x - vcx) < hw + r && Math.abs(o.y - vcy) < hh + r;

    // world border
    ctx.strokeStyle = 'rgba(255,90,79,0.5)'; ctx.lineWidth = 3; ctx.setLineDash([18, 14]);
    ctx.strokeRect(0, 0, world.w, world.h); ctx.setLineDash([]);

    if (M.hole && vis(M.hole, 900)) drawHole(M.hole);
    if (M.maw && !M.maw.dead && vis(M.maw, 260)) drawMaw(M.maw);
    if (M.def.drawBelow) M.def.drawBelow(vis);
    if (M.gate && vis(M.gate, 150)) {
      const g = M.gate;
      ctx.save(); ctx.translate(g.x, g.y);
      for (let i = 0; i < 3; i++) {
        ctx.rotate(stateT * (0.5 + i * 0.3) * (i % 2 ? -1 : 1));
        ctx.strokeStyle = [C.hull, C.pilot, C.white][i]; ctx.lineWidth = 4 - i; glow(C.hull, 20);
        ctx.setLineDash([30 - i * 6, 14]);
        ctx.beginPath(); ctx.arc(0, 0, g.r + 12 - i * 16, 0, TAU); ctx.stroke();
      }
      ctx.setLineDash([]); noGlow();
      ctx.restore();
      txt('JUMP GATE', g.x, g.y - g.r - 34, 16, C.hull);
    }
    if (M.station && vis(M.station, 300)) {
      const s = M.station;
      ctx.save(); ctx.translate(s.x, s.y);
      ctx.strokeStyle = '#b8c7dd'; ctx.lineWidth = 30; glow('#7fa2d6', 14);
      ctx.beginPath(); ctx.arc(0, 0, s.R, s.rot + s.gap, s.rot + TAU); ctx.stroke();
      noGlow();
      ctx.strokeStyle = '#33425c'; ctx.lineWidth = 22; ctx.setLineDash([26, 10]);
      ctx.beginPath(); ctx.arc(0, 0, s.R, s.rot + s.gap + 0.04, s.rot + TAU - 0.04); ctx.stroke();
      ctx.setLineDash([]);
      // gap guide lights
      for (const a of [s.rot, s.rot + s.gap]) {
        ctx.fillStyle = Math.floor(stateT * 4) % 2 ? C.hull : '#1d5a2a';
        ctx.beginPath(); ctx.arc(Math.cos(a) * s.R, Math.sin(a) * s.R, 9, 0, TAU); ctx.fill();
      }
      // bay + beacon
      ctx.strokeStyle = C.hull; ctx.lineWidth = 2; ctx.setLineDash([8, 8]);
      ctx.beginPath(); ctx.arc(0, 0, 60, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      if (s.dock > 0) { ctx.lineWidth = 6; glow(C.hull, 14); ctx.beginPath(); ctx.arc(0, 0, 60, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(s.dock / 2.2, 0, 1)); ctx.stroke(); noGlow(); }
      ctx.fillStyle = C.hull; glow(C.hull, 18);
      ctx.beginPath(); ctx.arc(0, 0, 7 + Math.sin(stateT * 6) * 2, 0, TAU); ctx.fill(); noGlow();
      ctx.restore();
    }

    // asteroids
    for (const a of asts) {
      if (!vis(a, a.r + 10)) continue;
      ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.rot);
      ctx.beginPath();
      for (let i = 0; i < a.shape.length; i++) {
        const an = (i / a.shape.length) * TAU, r = a.r * a.shape[i];
        if (i) ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r); else ctx.moveTo(Math.cos(an) * r, Math.sin(an) * r);
      }
      ctx.closePath();
      if (a.hot) {
        const pulse = 0.6 + 0.4 * Math.sin(stateT * 5 + a.r);
        ctx.fillStyle = a.flash > 0 ? '#ffffff' : '#3a1408'; glow('#ff6a2a', 20 * pulse); ctx.fill(); noGlow();
        ctx.strokeStyle = 'rgba(255,' + Math.round(120 + 80 * pulse) + ',60,1)'; ctx.lineWidth = 3; ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,110,40,' + (0.12 * pulse) + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(a.x, a.y, a.r + HEAT_R * 0.8, 0, TAU); ctx.stroke();
        continue;
      }
      ctx.fillStyle = a.flash > 0 ? '#59657a' : '#1a2233'; ctx.fill();
      ctx.strokeStyle = a.flash > 0 ? '#ffffff' : a.fast ? '#ffa46b' : C.rock; ctx.lineWidth = a.fast ? 2.5 : 2; ctx.stroke();
      ctx.restore();
    }

    // pickups
    for (const p of pickups) {
      if (!vis(p, 30)) continue;
      const col = { cell: C.eng, repair: C.hull, crystal: C.pilot, pod: C.white, light: '#5fb8ff' }[p.type];
      if (p.life < 4 && Math.floor(p.life * 6) % 2) continue;
      ctx.save(); ctx.translate(p.x, p.y);
      glow(col, 12); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2;
      if (p.type === 'pod') {
        ctx.rotate(p.t * 0.6);
        ctx.fillStyle = '#18222e'; ctx.beginPath(); ctx.ellipse(0, 0, 16, 10, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = Math.floor(p.t * 3) % 2 ? C.bad : '#501512'; ctx.beginPath(); ctx.arc(8, 0, 3.5, 0, TAU); ctx.fill();
      } else if (p.type === 'crystal' || p.type === 'light') {
        ctx.rotate(p.t * 2);
        ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(7, 0); ctx.lineTo(0, 10); ctx.lineTo(-7, 0); ctx.closePath(); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(0, 0, 10, 0, TAU); ctx.stroke();
        noGlow();
        txt(p.type === 'cell' ? 'E' : '+', 0, 1, 14, col);
      }
      noGlow();
      ctx.restore();
      if (p.type === 'pod') txt('SOS', p.x, p.y - 24, 11, C.white, 'center', 0.5 + 0.5 * Math.sin(p.t * 5));
      if (p.shield > 0) {
        const f = p.shield / p.shieldMax, hitFx = p.shieldT < 0.12;
        ctx.save(); ctx.translate(p.x, p.y);
        ctx.fillStyle = '#8fd8ff'; ctx.globalAlpha = 0.08 + 0.1 * f; ctx.beginPath(); ctx.arc(0, 0, POD_BUBBLE, 0, TAU); ctx.fill();
        ctx.strokeStyle = hitFx ? '#ffffff' : '#8fd8ff'; ctx.globalAlpha = 0.5 + 0.5 * f; ctx.lineWidth = 2 + 2 * f; glow('#8fd8ff', 14);
        for (let i = 0; i < 6; i++) { const a = p.t * 0.8 + i * TAU / 6; ctx.beginPath(); ctx.arc(0, 0, POD_BUBBLE, a, a + TAU / 6 - 0.12); ctx.stroke(); }
        noGlow(); ctx.globalAlpha = 1; ctx.restore();
        bar(p.x - 24, p.y + POD_BUBBLE + 6, 48, 6, f, '#8fd8ff');
      } else if (p.shieldMax) {
        // countdown until the bubble comes back
        ctx.strokeStyle = C.bad; ctx.lineWidth = 3; ctx.globalAlpha = 0.8;
        ctx.beginPath(); ctx.arc(p.x, p.y, POD_BUBBLE, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - p.reboot / POD_REBOOT)); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // attractor field
    if (ship.field && state !== 'gameover') {
      ctx.strokeStyle = C.hull; ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const k = 1 - ((stateT * 0.9 + i / 3) % 1); // rings collapse inward
        ctx.globalAlpha = (ship.fieldLock ? 0.55 : 0.25) * (1 - k * 0.5);
        ctx.beginPath(); ctx.arc(ship.x, ship.y, 46 + (FIELD_R - 46) * k, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 0.5; ctx.setLineDash([6, 10]);
      ctx.beginPath(); ctx.arc(ship.x, ship.y, FIELD_R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // enemies
    for (const e of enemies) {
      if (!vis(e, e.r + 30)) continue;
      ctx.save(); ctx.translate(e.x, e.y);
      const col = e.flash > 0 ? '#ffffff' : e.stun > 0 ? '#8fa8ff' : C.bad;
      ctx.strokeStyle = col; ctx.fillStyle = '#2a0d12'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      if (e.type === 'drone') {
        ctx.rotate(e.ang); glow(C.bad, 8);
        ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-9, -10); ctx.lineTo(-4, 0); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fill(); ctx.stroke();
      } else if (e.type === 'fighter') {
        ctx.rotate(e.ang); glow(C.bad, 8);
        ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(0, -7); ctx.lineTo(-12, -16); ctx.lineTo(-8, 0); ctx.lineTo(-12, 16); ctx.lineTo(0, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
      } else if (e.type === 'mimic') {
        if (e.rocket) { // rocket engine on the far side from where it is heading
          const h = Math.atan2(e.vy, e.vx) + Math.PI, fl = 0.7 + 0.3 * Math.sin(stateT * 40);
          ctx.save(); ctx.rotate(h);
          ctx.fillStyle = '#6e7686'; ctx.fillRect(e.r - 6, -9, 16, 18);
          glow('#ffb070', 16); ctx.fillStyle = 'rgba(255,190,110,' + fl + ')';
          ctx.beginPath(); ctx.moveTo(e.r + 10, -7); ctx.lineTo(e.r + 10 + 26 * fl, 0); ctx.lineTo(e.r + 10, 7); ctx.closePath(); ctx.fill(); noGlow();
          ctx.restore();
        }
        const poly = () => {
          ctx.beginPath();
          for (let i = 0; i < e.shape.length; i++) { const an = (i / e.shape.length) * TAU, r = e.r * e.shape[i]; if (i) ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r); else ctx.moveTo(Math.cos(an) * r, Math.sin(an) * r); }
          ctx.closePath();
        };
        const rockFill = e.flash > 0 ? '#59657a' : '#1a2233', rockLine = e.flash > 0 ? '#ffffff' : C.rock;
        if (e.hidden) {
          ctx.rotate(e.rot); poly(); ctx.fillStyle = rockFill; ctx.fill(); ctx.strokeStyle = rockLine; ctx.lineWidth = 2; ctx.stroke();
        } else {
          // the hidden gun
          ctx.save(); ctx.rotate(e.ang);
          ctx.fillStyle = '#3a1218'; ctx.strokeStyle = col; ctx.lineWidth = 2.5; glow(C.bad, 10);
          const gs = e.r / 34;
          ctx.beginPath(); ctx.arc(0, 0, 13 * gs * e.open, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.lineWidth = 6 * gs; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(26 * gs * e.open, 0); ctx.stroke();
          noGlow(); ctx.restore();
          // two rock halves, parted along the split line
          ctx.rotate(e.rot);
          for (const side of [-1, 1]) {
            ctx.save();
            const nx = Math.cos(e.split + Math.PI / 2) * side, ny = Math.sin(e.split + Math.PI / 2) * side, o = e.open * e.r * 0.65;
            ctx.translate(nx * o, ny * o);
            ctx.save(); ctx.rotate(e.split); ctx.beginPath(); ctx.rect(-100, side > 0 ? 0 : -100, 200, 100); ctx.restore(); ctx.clip();
            poly(); ctx.fillStyle = rockFill; ctx.fill(); ctx.strokeStyle = rockLine; ctx.lineWidth = 2; ctx.stroke();
            ctx.restore();
          }
        }
      } else if (e.type === 'missile') {
        ctx.rotate(e.ang); glow(C.bad, 10);
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = col; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -5); ctx.lineTo(-8, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = C.bad; ctx.fillRect(-11, -6, 4, 12);
      } else if (e.type === 'tractor') {
        if (ship.captor === e) { ctx.restore(); continue; } // drawn as the cage round the ship
        ctx.rotate(e.ang); glow('#ffe14d', 12);
        ctx.strokeStyle = e.flash > 0 ? '#ffffff' : e.stun > 0 ? '#8fa8ff' : '#ffe14d'; ctx.fillStyle = '#2b2608';
        // an open claw facing the ship
        ctx.beginPath(); ctx.arc(0, 0, 15, 0.7, TAU - 0.7); ctx.lineTo(4, -6); ctx.arc(0, 0, 7, -0.9, 0.9, true); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(Math.cos(0.7) * 15, Math.sin(0.7) * 15); ctx.lineTo(22, 9); ctx.moveTo(Math.cos(-0.7) * 15, Math.sin(-0.7) * 15); ctx.lineTo(22, -9); ctx.stroke();
      } else if (e.type === 'mine') {
        ctx.rotate(e.t);
        const c2 = e.armed ? (Math.floor(e.t * 8) % 2 ? C.bad : '#ffffff') : C.eng;
        ctx.strokeStyle = e.flash > 0 ? '#fff' : c2; ctx.fillStyle = '#2b2410';
        ctx.beginPath(); ctx.arc(0, 0, 9, 0, TAU); ctx.fill(); ctx.stroke();
        for (let i = 0; i < 6; i++) { const an = i * TAU / 6; ctx.beginPath(); ctx.moveTo(Math.cos(an) * 9, Math.sin(an) * 9); ctx.lineTo(Math.cos(an) * 15, Math.sin(an) * 15); ctx.stroke(); }
      } else if (e.type === 'turret') {
        ctx.fillStyle = '#3a1218'; glow(C.bad, 10);
        ctx.beginPath(); ctx.arc(0, 0, e.r, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.rotate(e.ang); ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(28, 0); ctx.stroke();
      } else if (e.type === 'boss') {
        const open = !turretsAlive();
        ctx.rotate(e.rot); glow(C.bad, 20);
        ctx.fillStyle = '#1c0c14'; ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) { const an = i * TAU / 8, r = i % 2 ? 98 : 74; if (i) ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r); else ctx.moveTo(Math.cos(an) * r, Math.sin(an) * r); }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = open ? (Math.floor(e.t * 6) % 2 ? C.eng : C.bad) : '#4a2030';
        ctx.beginPath(); ctx.arc(0, 0, 30, 0, TAU); ctx.fill(); ctx.stroke();
      }
      noGlow();
      ctx.restore();
      if (e.type === 'boss' || e.type === 'turret') bar(e.x - 30, e.y - e.r - 22, 60, 7, e.hp / e.maxHp, C.bad);
    }

    // projectiles
    ctx.lineCap = 'round';
    for (const s of shots) {
      const col = s.by === 'gun' ? C.gun : C.pilot;
      ctx.strokeStyle = col; ctx.lineWidth = s.torp ? 7 : 2.5; glow(col, s.torp ? 18 : 8);
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * (s.torp ? 0.03 : 0.018), s.y - s.vy * (s.torp ? 0.03 : 0.018)); ctx.stroke();
      if (s.torp) { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, TAU); ctx.fill(); }
      if (s.seek && !s.seek.dead) {
        const t = s.seek, r = t.r + 9;
        ctx.lineWidth = 2; ctx.globalAlpha = 0.8;
        for (let q = 0; q < 4; q++) {
          const a = q * TAU / 4 + TAU / 8 + stateT * 3;
          ctx.beginPath(); ctx.arc(t.x, t.y, r, a - 0.3, a + 0.3); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }
    glow(C.bad, 12);
    for (const b of bullets) {
      ctx.fillStyle = '#ffd0c8'; ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, TAU); ctx.fill();
    }
    noGlow();

    if (state !== 'gameover') { drawShip(); drawCaptured(); }
    if (M.def.drawAbove) M.def.drawAbove(vis);

    ctx.globalCompositeOperation = 'lighter';
    for (const p of parts) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color;
      if (p.ring) { ctx.strokeStyle = p.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.05 - p.life / p.max * 0.6), 0, TAU); ctx.stroke(); continue; }
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    for (const t of texts) txt(t.str, t.x, t.y, 15, t.color, 'center', clamp(t.life * 1.5, 0, 1));
    ctx.restore();
  }

  function edgeArrow(wx, wy, color, size, label) {
    const x = wx - cam.x, y = wy - cam.y;
    if (x > 20 && x < W - 20 && y > 60 && y < H - 120) return;
    const cx = W / 2, cy = H / 2 - 30, a = Math.atan2(y - cy, x - cx);
    const k = Math.min((W / 2 - 34) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - 100) / Math.abs(Math.sin(a) || 1e-6));
    const px = cx + Math.cos(a) * k, py = cy + Math.sin(a) * k;
    ctx.save(); ctx.translate(px, py); ctx.rotate(a);
    ctx.fillStyle = color; glow(color, 8);
    ctx.beginPath(); ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, -size * 0.7); ctx.lineTo(-size * 0.7, size * 0.7); ctx.closePath(); ctx.fill();
    noGlow(); ctx.restore();
    if (label) txt(label, px - Math.cos(a) * 34, py - Math.sin(a) * 26, 13, color);
  }

  function drawHud() {
    // crosshair
    ctx.save(); ctx.translate(cross.x, cross.y);
    ctx.strokeStyle = ship.overheated ? C.bad : C.gun; ctx.lineWidth = 2.5; glow(C.gun, 10);
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU);
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4; ctx.moveTo(Math.cos(a) * 8, Math.sin(a) * 8); ctx.lineTo(Math.cos(a) * 21, Math.sin(a) * 21); }
    ctx.stroke(); noGlow();
    ctx.fillStyle = C.gun; ctx.fillRect(-1.5, -1.5, 3, 3);
    if (ship.torpCd <= 0 && state === 'play') {
      ctx.strokeStyle = C.gun; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.35; ctx.setLineDash([4, 8]);
      ctx.beginPath(); ctx.arc(0, 0, LOCK_RADIUS, 0, TAU); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (ship.torpCd <= 0 && state === 'play') {
      const t = lockTarget(cross.x + cam.x, cross.y + cam.y);
      if (t) {
        const x = t.x - cam.x, y = t.y - cam.y, r = t.r + 10;
        ctx.strokeStyle = C.gun; ctx.lineWidth = 2; ctx.globalAlpha = 0.9;
        for (let q = 0; q < 4; q++) {
          const cx = Math.cos(q * TAU / 4 + TAU / 8) * r, cy = Math.sin(q * TAU / 4 + TAU / 8) * r;
          ctx.beginPath(); ctx.moveTo(x + cx - Math.sign(cx) * 7, y + cy); ctx.lineTo(x + cx, y + cy); ctx.lineTo(x + cx, y + cy - Math.sign(cy) * 7); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    // offscreen indicators
    for (const e of enemies) if (!e.dormant && !e.hidden && e.type !== 'turret' && (e.type !== 'mine' || e.armed) && dist(e, ship) < 1100) edgeArrow(e.x, e.y, C.bad, 8);
    const nav = M.def.nav();
    if (nav) edgeArrow(nav.x, nav.y, C.hull, 14, Math.round(dist(nav, ship) / 10) + 'm');
    if (M.def.hud) M.def.hud();
    if (M.hole) {
      edgeArrow(M.hole.x, M.hole.y, '#ff8a3c', 11);
      const pull = holePull(Math.max(1, dist(ship, M.hole))) / SHIP_THRUST;
      if (pull > 0.35) {
        const danger = pull >= 0.75, inside = pull > HOLE_EDGE_PULL;
        const col = inside ? C.bad : danger ? '#ff8a3c' : C.eng;
        const label = inside ? 'GRAVITY ' + Math.round(pull * 100) + '% OF THRUST - BOOST OUT!' : 'GRAVITY ' + Math.round(pull * 100) + '% OF THRUST';
        txt(label, W / 2, 80, inside ? 20 : 15, col, 'center', inside && Math.floor(stateT * 6) % 2 ? 0.45 : 1);
      }
    }

    // top bar
    txt('HULL', 24, 30, 15, C.hull, 'left');
    bar(74, 19, 250, 22, ship.hull / 100, C.hull, '', ship.hull < 30 && Math.floor(stateT * 5) % 2 === 0);
    txt(M.def.objective(), W / 2, 30, 20, C.white);
    txt('MISSION ' + (G.mi + 1) + (G.loop ? '  LOOP ' + (G.loop + 1) : '') + '  -  ' + M.def.name, W / 2, 54, 12, C.dim);
    txt(String(G.score).padStart(7, '0'), W - 24, 30, 26, C.white, 'right');

    // station panels: laid out like the control panel (left stick, trackball centre, right stick)
    const pw = Math.min(300, (W - 60) / 3 - 10), py = H - 92, ph = 80;
    const panel = (cx, color, title, auto) => {
      const x = cx - pw / 2;
      ctx.fillStyle = 'rgba(6,10,22,0.72)'; ctx.fillRect(x, py, pw, ph);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x, py, pw, ph);
      txt(title, x + 10, py + 14, 14, color, 'left');
      if (auto) txt('AUTO', x + pw - 10, py + 14, 12, C.dim, 'right');
      return x;
    };
    // pilot
    let x = panel(30 + pw / 2, C.pilot, 'PILOT', false);
    if (ship.field) txt(ship.fieldLock ? 'FIELD PULLING' : 'FIELD ON', x + pw - 10, py + 14, 12, C.hull, 'right');
    bar(x + 10, py + 28, pw - 20, 16, ship.boost, C.pilot, 'BOOST');
    const sp = Math.hypot(ship.vx, ship.vy);
    bar(x + 10, py + 52, pw - 20, 16, sp / 520, sp < 70 ? C.hull : C.pilot, 'SPEED ' + Math.round(sp));
    // gunner
    x = panel(W / 2, C.gun, 'GUNNER', gunAuto);
    bar(x + 10, py + 28, pw - 20, 16, ship.heat, C.gun, ship.overheated ? 'CANNON OVERHEAT!' : 'CANNON HEAT', ship.overheated);
    bar(x + 10, py + 52, pw - 20, 16, 1 - ship.torpCd / TORP_RELOAD, ship.torpCd <= 0 ? C.white : C.gun, ship.torpCd <= 0 ? 'TORPEDO READY' : 'TORPEDO LOADING');
    // engineer
    x = panel(W - 30 - pw / 2, C.eng, 'ENGINEER', engAuto);
    if (ship.repairing) txt('REPAIRING', x + pw - 10, py + 14, 12, C.hull, 'right');
    bar(x + 10, py + 28, pw - 20, 16, ship.shield / 100, C.eng, ship.shieldOn ? 'SHIELD' : 'SHIELD OFFLINE', !ship.shieldOn);
    const ready = ship.pulse <= 0;
    bar(x + 10, py + 52, pw - 20, 16, 1 - ship.pulse / PULSE_CD, ready && Math.floor(stateT * 3) % 2 ? C.white : C.eng, ready ? 'PULSE READY' : 'PULSE ' + Math.ceil(ship.pulse) + 's');

    if (toastT > 0) txt(toast, W / 2, 150, 34, C.eng, 'center', clamp(toastT, 0, 1));
    if (mTime < 4 && G.mi === 0 && G.loop === 0) txt('WORK TOGETHER - ONE SHIP, THREE STATIONS', W / 2, 110, 18, C.white, 'center', clamp(4 - mTime, 0, 1));
    if (paused) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, W, H);
      txt('PAUSED', W / 2, H / 2 - 20, 60, C.white);
      txt('PRESS START TO RESUME', W / 2, H / 2 + 40, 18, C.dim);
    }
  }

  // ---------------------------------------------------------------- screens
  const ROLE = [
    { name: 'PILOT', stick: PILOT_STICK, dev: 'LEFT STICK', color: C.pilot, lines: ['STICK  fly the ship', 'B1  boost', 'B2  brake', 'B3  hold: attractor field'] },
    { name: 'GUNNER', stick: -1, dev: 'TRACKBALL', color: C.gun, lines: ['ROLL  aim the turret', 'LEFT  rapid cannon', 'RIGHT  homing torpedo', 'locks the enemy at the crosshair'] },
    { name: 'ENGINEER', stick: ENGINEER_STICK, dev: 'RIGHT STICK', color: C.eng, lines: ['STICK  aim the shield', 'B1  hold to repair hull', 'B2  emergency pulse', 'pulse: big blast, long recharge'] },
  ];
  function drawCards(y, h, tips) {
    const cw = Math.min(360, (W - 80) / 3 - 16);
    ROLE.forEach((r, i) => {
      const cx = W / 2 + (i - 1) * (cw + 20), x = cx - cw / 2; // pilot left, gunner centre, engineer right
      ctx.fillStyle = 'rgba(6,10,22,0.8)'; ctx.fillRect(x, y, cw, h);
      ctx.strokeStyle = r.color; ctx.lineWidth = 2.5; glow(r.color, 12); ctx.strokeRect(x, y, cw, h); noGlow();
      txt(r.name, cx, y + 28, 26, r.color);
      txt(r.dev, cx, y + 54, 13, C.dim);
      if (tips) {
        if (Array.isArray(tips[i])) tips[i].forEach((l, j) => txt(l, cx, y + 88 + j * 24, 16, C.white));
        else wrap(tips[i], cx, y + 92, cw - 30, 17, C.white);
      } else {
        r.lines.forEach((l, j) => txt(l, x + 18, y + 86 + j * 24, cw < 300 ? 12 : 14, C.white, 'left'));
        // live input check
        const ix = cx, iy = y + h - 34;
        ctx.strokeStyle = r.color; ctx.lineWidth = 1.5;
        if (r.stick < 0) {
          const m = Input.mouse;
          ctx.beginPath(); ctx.arc(ix - 40, iy, 14, 0, TAU); ctx.stroke();
          ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(ix - 40 + clamp(m.dx, -9, 9), iy + clamp(m.dy, -9, 9), 4, 0, TAU); ctx.fill();
          [m.left, m.right].forEach((on, k) => { ctx.beginPath(); ctx.arc(ix + 10 + k * 30, iy, 9, 0, TAU); if (on) ctx.fill(); ctx.stroke(); });
        } else {
          const p = Input.p[r.stick];
          const ox = ix - cw / 2 + 40;
          ctx.strokeRect(ox - 14, iy - 14, 28, 28);
          ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(ox + p.x * 9, iy + p.y * 9, 5, 0, TAU); ctx.fill();
          for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(ox + 44 + k * 26, iy, 9, 0, TAU); if (p.b[k]) ctx.fill(); ctx.stroke(); }
        }
      }
    });
  }
  function wrap(str, cx, y, maxW, size, color) {
    ctx.font = 'bold ' + size + 'px ' + FONT;
    const words = str.split(' '); let line = '', ly = y;
    for (const w of words) {
      if (ctx.measureText(line + w).width > maxW && line) { txt(line.trim(), cx, ly, size, color); line = ''; ly += size + 7; }
      line += w + ' ';
    }
    txt(line.trim(), cx, ly, size, color);
  }

  function drawTitle() {
    drawBackground(stateT * 40, stateT * 12);
    ctx.save();
    glow(C.pilot, 30);
    txt('TRINARY', W / 2, 96, 96, C.white);
    noGlow(); ctx.restore();
    txt('ONE SHIP  -  THREE STATIONS  -  ZERO MARGIN FOR ERROR', W / 2, 160, 17, C.dim);
    drawCards(200, 240, null);
    if (Math.floor(stateT * 2) % 2) txt('PRESS ANY BUTTON TO LAUNCH', W / 2, 470, 26, C.hull);
    txt('DIFFICULTY', W / 2 - 150, 508, 15, C.dim, 'right');
    DIFFS.forEach((d, i) => {
      const x = W / 2 - 80 + i * 110, on = i === diffIdx;
      if (on) { ctx.strokeStyle = C.eng; ctx.lineWidth = 2; ctx.strokeRect(x - 48, 494, 96, 28); }
      txt(d.name, x, 509, 16, on ? C.eng : C.dim);
    });
    txt('< STICK LEFT / RIGHT >', W / 2 + 290, 508, 12, C.dim, 'left');
    txt('START AT', W / 2 - 150, 538, 15, C.dim, 'right');
    txt((startPick + 1) + '  ' + MISSIONS[startPick].name, W / 2 - 128, 538, 16, startPick ? C.eng : C.white, 'left');
    txt('^ STICK UP / DOWN v', W / 2 + 290, 538, 12, C.dim, 'left');
    txt('TOP CREWS', W / 2, 568, 15, C.eng);
    highs.forEach((h, i) => txt((i + 1) + '.  ' + h.n + '   ' + String(h.s).padStart(7, '0'), W / 2, 589 + i * 20, 15, i === 0 ? C.white : C.dim));
    txt('Short-handed? Idle stations go on AUTO.   F2 swaps player sticks.   ESC quits.', W / 2, H - 22, 12, C.dim);
  }
  function drawBriefing() {
    drawBackground(cam.x, cam.y);
    drawWorld();
    ctx.fillStyle = 'rgba(2,4,12,0.78)'; ctx.fillRect(0, 0, W, H);
    txt('MISSION ' + (G.mi + 1) + (G.loop ? '   LOOP ' + (G.loop + 1) : ''), W / 2, 110, 20, C.dim);
    ctx.save(); glow(C.eng, 24); txt(M.def.name, W / 2, 170, 70, C.white); noGlow(); ctx.restore();
    txt(M.def.brief, W / 2, 236, 20, C.eng);
    drawCards(290, 190, TIPS[M.def.type]);
    if (stateT > 0.8 && Math.floor(stateT * 2) % 2) txt('PRESS ANY BUTTON', W / 2, 540, 22, C.hull);
  }
  function drawResults() {
    drawBackground(cam.x, cam.y);
    drawWorld();
    ctx.fillStyle = 'rgba(2,4,12,0.8)'; ctx.fillRect(0, 0, W, H);
    txt('MISSION COMPLETE', W / 2, 90, 52, C.hull);
    txt(M.def.name + '   ' + results.time.toFixed(1) + 's', W / 2, 138, 18, C.dim);
    const acc = stats.shots ? Math.round(100 * stats.hits / stats.shots) : 0;
    const tips = [
      ['TOP SPEED  ' + Math.round(stats.topSpeed), 'PODS RESCUED  ' + stats.pods, 'PICKUPS  ' + stats.picked, 'HULL LOST  ' + Math.round(stats.hullLost)],
      ['TURRET KILLS  ' + stats.killsGun, 'MISSILE STRIKES  ' + stats.missiles, 'ACCURACY  ' + acc + '%'],
      ['DAMAGE BLOCKED  ' + Math.round(stats.absorbed), 'HULL REPAIRED  ' + Math.round(stats.repaired), 'PULSE KILLS  ' + stats.killsEng],
    ];
    drawCards(180, 188, tips);
    const rows = [['MISSION CLEAR', results.clear], ['HULL BONUS', results.hullB], ['TIME BONUS', results.timeB]];
    rows.forEach((r, i) => {
      if (stateT < 0.5 + i * 0.4) return;
      txt(r[0], W / 2 - 20, 400 + i * 32, 20, C.white, 'right');
      txt('+' + r[1], W / 2 + 20, 400 + i * 32, 20, C.eng, 'left');
    });
    if (stateT > 1.8) txt('SCORE  ' + String(G.score).padStart(7, '0'), W / 2, 520, 32, C.white);
    if (stateT > 2.2 && Math.floor(stateT * 2) % 2) txt('PRESS ANY BUTTON', W / 2, 580, 20, C.hull);
  }
  function drawGameOver() {
    drawBackground(cam.x, cam.y);
    drawWorld();
    ctx.fillStyle = 'rgba(12,0,0,0.6)'; ctx.fillRect(0, 0, W, H);
    txt(M.failText || 'SHIP DESTROYED', W / 2, H / 2 - 110, M.failText ? 46 : 64, C.bad);
    if (stateT > 1.2) {
      txt('CONTINUE?', W / 2, H / 2 - 20, 34, C.white);
      txt(String(Math.max(0, Math.ceil(10.2 - stateT))), W / 2, H / 2 + 50, 80, C.eng);
      txt('PRESS ANY BUTTON  -  RESTART MISSION, SCORE HALVED', W / 2, H / 2 + 120, 16, C.dim);
    }
  }
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function drawEntry() {
    drawBackground(stateT * 30, 0);
    txt('NEW HIGH SCORE', W / 2, 150, 54, C.eng);
    txt(String(G.score).padStart(7, '0'), W / 2, 220, 40, C.white);
    txt('NAME YOUR CREW', W / 2, 290, 20, C.dim);
    for (let i = 0; i < 3; i++) {
      const x = W / 2 + (i - 1) * 90, on = i === entry.pos;
      txt(ALPHA[entry.letters[i]], x, 380, 90, on ? C.hull : C.white);
      if (on && Math.floor(stateT * 3) % 2) { ctx.fillStyle = C.hull; ctx.fillRect(x - 30, 432, 60, 6); }
    }
    txt('STICK UP/DOWN: LETTER     ANY BUTTON: NEXT', W / 2, 500, 16, C.dim);
  }

  // ---------------------------------------------------------------- main loop
  function update(dt) {
    stateT += dt;
    if (Input.exit) { try { window.close(); } catch (e) { /* ignore */ } }
    if (Input.swapToggled) { toast = 'PLAYER STICKS SWAPPED'; toastT = 2; }
    Sfx.music(dt, state === 'play' && !paused ? 1 : 0);
    switch (state) {
      case 'title':
        for (const pl of Input.p) {
          const step = pl.edge.right ? 1 : pl.edge.left ? -1 : 0;
          if (!step) continue;
          diffIdx = clamp(diffIdx + step, 0, DIFFS.length - 1); Sfx.ui();
          try { localStorage.setItem('trinary.diff', String(diffIdx)); } catch (e) { /* storage unavailable */ }
        }
        for (const pl of Input.p) {
          const step = pl.edge.down ? 1 : pl.edge.up ? -1 : 0;
          if (step) { startPick = (startPick + step + MISSIONS.length) % MISSIONS.length; Sfx.ui(); }
        }
        if (Input.any && stateT > 0.5) { Sfx.ui(); newGame(); }
        break;
      case 'briefing':
        if ((Input.any && stateT > 0.8) || stateT > 12) { Sfx.ui(); setState('play'); gunIdle = engIdle = 0; }
        break;
      case 'play':
        updatePlay(dt);
        break;
      case 'results':
        if ((Input.any && stateT > 2.2) || stateT > 14) { Sfx.ui(); nextMission(); }
        break;
      case 'gameover':
        if (Input.any && stateT > 1.2) { Sfx.ui(); G.score = Math.floor(G.score / 2); startMission(); }
        else if (stateT > 10.2) {
          if (isHigh(G.score)) { entry = { letters: [0, 0, 0], pos: 0 }; setState('entry'); } else setState('title');
        }
        break;
      case 'entry': {
        const e = Input.p[0].edge, f = Input.p[1].edge;
        if (e.up || f.up) { entry.letters[entry.pos] = (entry.letters[entry.pos] + 1) % 26; Sfx.ui(); }
        if (e.down || f.down) { entry.letters[entry.pos] = (entry.letters[entry.pos] + 25) % 26; Sfx.ui(); }
        if (Input.any || e.right || f.right) { entry.pos++; Sfx.pickup(); }
        if (entry.pos >= 3 || stateT > 40) {
          saveHigh(entry.letters.map((l) => ALPHA[l]).join(''), G.score);
          setState('title');
        }
        break;
      }
    }
    if (state !== 'title' && state !== 'entry') updateFx(dt);
  }
  function draw() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    switch (state) {
      case 'title': drawTitle(); break;
      case 'briefing': drawBriefing(); break;
      case 'play':
        drawBackground(cam.x, cam.y); drawWorld();
        if (M.def.drawScreen) M.def.drawScreen();
        if (M.doneT < JUMP_GO) drawHud(); // the panels clear away before the jump smears the view
        if (M.doneT > 0) { drawJump(); txt('MISSION COMPLETE', W / 2, H / 2 - 110, 44, C.hull, 'center', clamp(JUMP_GO + 0.5 - M.doneT, 0, 1)); }
        break;
      case 'results': drawResults(); break;
      case 'gameover': drawGameOver(); break;
      case 'entry': drawEntry(); break;
    }
    if (toastT > 0 && state !== 'play') txt(toast, W / 2, 30, 18, C.eng);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    Input.poll();
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }
  Input.onFirstInput = () => Sfx.init();
  window.addEventListener('mousedown', () => Sfx.init());
  window.addEventListener('keydown', () => Sfx.init());
  parts = []; texts = [];
  requestAnimationFrame(frame);

  if (DEV) {
    window.TRINARY = {
      get state() { return state; }, get G() { return G; }, get ship() { return ship; }, get M() { return M; }, get stats() { return stats; }, get autos() { return [gunAuto, engAuto, gunIdle.toFixed(1), engIdle.toFixed(1)]; }, get mTime() { return mTime; }, get cross() { return cross; }, get cam() { return cam; }, get W() { return W; }, get pickups() { return pickups; }, get shots() { return shots; }, get enemies() { return enemies; }, get asts() { return asts; }, get bulletsArr() { return bullets; }, get paused() { return paused; }, get stats() { return stats; },
      get counts() { return { asts: asts.length, enemies: enemies.length, bullets: bullets.length, shots: shots.length, parts: parts.length }; },
      goto(i) { G.mi = i; startMission(); },
    };
  }
})();
