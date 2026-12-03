/*
 * Dungeon Escape — a turn-based adventure. On each of 5 floors, find the 🔑 key, then reach the 🚪 door.
 * Dodge (or defeat) monsters, avoid spikes, collect 🪙 coins and ❤️ hearts. Every floor is randomly generated.
 *
 * This is plain JavaScript drawn on an HTML <canvas>: no libraries, no server, no image files.
 * That means it works on any static host (GitHub Pages, Cloudflare Pages, Netlify…) exactly as it does locally.
 *
 * HOW THIS FILE IS ORGANISED (top to bottom):
 *   1. settings (sizes, difficulty table, colours)   5. the game state ('run') + turn logic (movement, monsters, damage)
 *   2. saved data (localStorage)                     6. drawing the map on the canvas (with smooth movement)
 *   3. sound effects (Web Audio, no files)           7. HUD, scoreboard, overlays
 *   4. dungeon generator + path-finding              8. input (keyboard, swipe, on-screen arrows) + start-up
 *
 * KEY IDEA: the map is a flat list of N = COLS × ROWS squares (index = y * COLS + x). 'tiles' says what each square is
 * (wall / floor / spikes). Items and monsters are stored separately. The game is TURN-BASED: nothing moves until the
 * player does — each move runs act(), which moves the hero, then every monster once. draw() only paints what the state says.
 * Everything is wrapped in (() => { ... })() so nothing leaks into the page's global scope.
 */
(() => {
  'use strict';

  /* ---------- settings ---------- */
  const COLS = 13, ROWS = 11;          // map size in squares
  const N = COLS * ROWS;               // total squares
  const FLOORS = 5;                    // floors to escape from
  const MAX_HEARTS = 5;                // the most hearts you can hold
  const SWORD_CHARGES = 3;             // monsters a sword can defeat before it breaks
  const MOVE_MS = 130;                 // how long a slide animation takes
  const FOG_MEMORY = true;             // remember squares you have already seen (dimmed)

  // Difficulty table. Change these numbers to rebalance the game.
  //   hearts      – hearts you start with        fog – how far you can see (0 = the whole map is visible)
  //   enemies     – how many monsters on floors 1..5    spikes – how many spike traps on floors 1..5
  //   heartChance – chance a floor contains a spare ❤️
  const DIFFS = {
    easy:   { label: 'Easy',   hearts: 5, fog: 0, enemies: [1, 1, 2, 2, 3], spikes: [1, 1, 2, 2, 3], heartChance: 0.9 },
    normal: { label: 'Normal', hearts: 4, fog: 6, enemies: [1, 2, 3, 3, 4], spikes: [2, 3, 3, 4, 4], heartChance: 0.6 },
    hard:   { label: 'Hard',   hearts: 3, fog: 4, enemies: [2, 3, 3, 4, 5], spikes: [3, 3, 4, 5, 5], heartChance: 0.35 }
  };
  // Monster types. 'every' = it acts once every that-many turns (2 = half as fast as you, so you can outrun it).
  // 'chase' = path-finding distance at which it starts hunting you (0 = never chases, just flutters about).
  const ENEMY = {
    bat:      { icon: '🦇', every: 1, chase: 0, name: 'bat' },
    skeleton: { icon: '💀', every: 2, chase: 8, name: 'skeleton' },
    spider:   { icon: '🕷️', every: 1, chase: 5, name: 'spider' }
  };
  // Which monsters can appear on each floor (floor 1 is bats only; later floors add nastier ones).
  const POOL = [['bat'], ['bat', 'skeleton'], ['bat', 'skeleton', 'spider'], ['bat', 'skeleton', 'spider'], ['bat', 'skeleton', 'spider']];
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // up, right, down, left

  // Tile types stored in run.tiles.
  const WALL = 0, FLOOR = 1, SPIKE = 2;
  // Canvas colours (the HTML/CSS colours are in style.css).
  const COLOR = { void: '#05070d', floorA: '#1b2340', floorB: '#182039', wall: '#3f4d7e', wallTop: '#5668a3', wallDark: '#2c3760', spike: '#c3cbe0', fog: 'rgba(5,7,13,.62)' };
  const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  /* ---------- saved data ---------- */
  // localStorage wrapper. The try/catch keeps the game working if the browser blocks storage (e.g. private mode) —
  // the game still plays, it just won't remember anything.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  // 'prefs' = settings (difficulty, sound). 'data' = scoreboard.
  const prefs = Object.assign({ diff: 'normal', sound: true }, store.get('dungeon-prefs', {}));
  if (!DIFFS[prefs.diff]) prefs.diff = 'normal';
  const blank = v => ({ easy: v, normal: v, hard: v });
  const data = Object.assign({ played: 0, won: 0, streak: 0, bestStreak: 0, coins: 0, best: blank(0), fewest: blank(null) }, store.get('dungeon-data', {}));
  data.best = Object.assign(blank(0), data.best); data.fewest = Object.assign(blank(null), data.fewest);
  const savePrefs = () => store.set('dungeon-prefs', prefs);
  const saveData = () => store.set('dungeon-data', data);

  // Shorthand for document.getElementById. ri(n) = random whole number 0…n-1.
  const $ = id => document.getElementById(id);
  const ri = n => Math.floor(Math.random() * n);

  /* ---------- sound ---------- */
  // The AudioContext is created lazily because browsers only allow sound after a user gesture.
  let actx = null;
  function audio() {
    if (!prefs.sound) return null;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch (e) { return null; }
    return actx;
  }
  // Plays one synthesized note: frequency (Hz), duration (s), and options (wave type, volume, delay, pitch slide to).
  function tone(freq, dur, o = {}) {
    const ac = audio(); if (!ac) return;
    const t0 = ac.currentTime + (o.delay || 0);
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.15, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  // Named sound effects built from tone().
  const sfx = {
    step() { tone(170, .04, { vol: .05, type: 'triangle' }); },
    bump() { tone(110, .06, { vol: .08, type: 'square' }); },
    coin() { tone(988, .06, { type: 'square', vol: .07 }); tone(1319, .12, { delay: .06, type: 'square', vol: .07 }); },
    heart() { tone(523, .1, { type: 'triangle' }); tone(784, .16, { delay: .09, type: 'triangle' }); },
    key() { [660, 880, 1175].forEach((f, i) => tone(f, .12, { delay: i * .07, type: 'triangle' })); },
    sword() { tone(300, .12, { type: 'sawtooth', vol: .1, slide: 900 }); },
    hit() { tone(260, .1, { type: 'square', vol: .1, slide: 90 }); },            // you defeated a monster
    hurt() { tone(220, .25, { type: 'sawtooth', vol: .14, slide: 90 }); },       // you lost a heart
    locked() { tone(150, .1, { type: 'square', vol: .08 }); tone(150, .1, { delay: .13, type: 'square', vol: .08 }); },
    door() { [392, 523, 659, 784].forEach((f, i) => tone(f, .14, { delay: i * .08, type: 'triangle' })); },
    win() { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, .22, { delay: i * .11, type: 'triangle' })); },
    lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, .28, { delay: i * .17, type: 'sawtooth', vol: .1 })); }
  };
  // Unlock audio on the first tap/click (required by mobile browsers).
  document.addEventListener('pointerdown', () => audio(), { once: true });
  // Short vibration on phones that support it.
  const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };

  /* ---------- dungeon generator + path-finding ---------- */
  const idx = (x, y) => y * COLS + x;
  const inb = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;

  // Breadth-first search: how many steps from square 'from' to every other square you can walk on.
  // 'walkable(i)' says which squares may be walked on. Unreachable squares stay at -1.
  function bfs(from, walkable) {
    const dist = new Int16Array(N).fill(-1);
    dist[from] = 0;
    const q = [from];
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % COLS, y = (i / COLS) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (!inb(nx, ny)) continue;
        const j = idx(nx, ny);
        if (dist[j] < 0 && walkable(j)) { dist[j] = dist[i] + 1; q.push(j); }
      }
    }
    return dist;
  }

  /*
   * THE FLOOR GENERATOR.
   *  1) Drop 4–6 random, non-touching rectangular rooms on the grid.
   *  2) Join each room to the next with an L-shaped corridor (so every room is reachable), plus sometimes one extra loop.
   *  3) The hero starts in the first room; the door goes in the room that is FARTHEST (in steps) from the start;
   *     the key goes in a different room.
   *  4) Scatter coins, a possible heart/sword, spike traps, and monsters (never close to the start).
   *  5) Safety check: with spikes treated as walls you must still be able to reach the key and the door; if not, the spikes are removed.
   */
  function genFloor(floor, diff) {
    const cfg = DIFFS[diff];
    for (let attempt = 0; attempt < 400; attempt++) {
      const tiles = new Array(N).fill(WALL);
      const rooms = [];
      for (let t = 0; t < 60 && rooms.length < 6; t++) {
        const w = 3 + ri(3), h = 3 + ri(2), x = 1 + ri(COLS - 1 - w), y = 1 + ri(ROWS - 1 - h);
        // Skip rooms that would touch or overlap an existing one (keep a 1-square wall between rooms).
        if (rooms.some(r => x < r.x + r.w + 1 && x + w + 1 > r.x && y < r.y + r.h + 1 && y + h + 1 > r.y)) continue;
        rooms.push({ x, y, w, h });
        for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) tiles[idx(xx, yy)] = FLOOR;
      }
      if (rooms.length < 4) continue;

      const centre = r => ({ x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) });
      // Carve an L-shaped corridor: first sideways, then up/down.
      const carve = (a, b) => {
        let x = a.x, y = a.y;
        while (x !== b.x) { tiles[idx(x, y)] = FLOOR; x += Math.sign(b.x - x); }
        while (y !== b.y) { tiles[idx(x, y)] = FLOOR; y += Math.sign(b.y - y); }
        tiles[idx(x, y)] = FLOOR;
      };
      for (let i = 1; i < rooms.length; i++) carve(centre(rooms[i - 1]), centre(rooms[i]));
      if (Math.random() < 0.5) carve(centre(rooms[0]), centre(rooms[rooms.length - 1]));   // an extra loop

      const roomTiles = r => { const o = []; for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) o.push(idx(xx, yy)); return o; };
      const isFloor = i => tiles[i] !== WALL;
      const start = centre(rooms[0]), startI = idx(start.x, start.y);
      const dS = bfs(startI, isFloor);

      // The door: centre of the room farthest from the start.
      let ei = 1;
      for (let i = 2; i < rooms.length; i++) if (dS[idx(centre(rooms[i]).x, centre(rooms[i]).y)] > dS[idx(centre(rooms[ei]).x, centre(rooms[ei]).y)]) ei = i;
      const exitI = idx(centre(rooms[ei]).x, centre(rooms[ei]).y);

      const used = new Set([startI, exitI]);               // squares that already hold something
      const items = {};                                    // square index -> 'key' | 'coin' | 'heart' | 'sword' | 'door'
      items[exitI] = 'door';
      const takeFrom = list => {                           // pick a random unused square from a list and mark it used
        const free = list.filter(i => !used.has(i));
        if (!free.length) return -1;
        const i = free[ri(free.length)]; used.add(i); return i;
      };

      // The key: any room except the start room and the door room.
      const keyRooms = rooms.map((r, i) => i).filter(i => i !== 0 && i !== ei);
      const keyI = takeFrom(roomTiles(rooms[keyRooms[ri(keyRooms.length)]]));
      items[keyI] = 'key';

      const allFloor = []; for (let i = 0; i < N; i++) if (tiles[i] === FLOOR) allFloor.push(i);
      const farRoomTiles = rooms.slice(1).flatMap(roomTiles);   // every room square except the start room
      const coins = 4 + ri(3);
      for (let c = 0; c < coins; c++) { const i = takeFrom(allFloor); if (i >= 0) items[i] = 'coin'; }
      if (Math.random() < cfg.heartChance) { const i = takeFrom(allFloor); if (i >= 0) items[i] = 'heart'; }
      if (floor >= 2 && Math.random() < 0.55) { const i = takeFrom(allFloor); if (i >= 0) items[i] = 'sword'; }

      // Monsters: placed at least 5 steps from the start (or 3 if the map is too small).
      const enemies = [];
      const types = POOL[floor - 1];
      let spots = farRoomTiles.filter(i => dS[i] >= 5);
      if (spots.length < cfg.enemies[floor - 1] + 2) spots = farRoomTiles.filter(i => dS[i] >= 3);
      for (let e = 0; e < cfg.enemies[floor - 1]; e++) {
        const i = takeFrom(spots); if (i < 0) break;
        enemies.push({ type: types[ri(types.length)], x: i % COLS, y: (i / COLS) | 0, ox: i % COLS, oy: (i / COLS) | 0, stun: 0, t: ri(2) });
      }
      // Spike traps (only inside rooms, never in the start room).
      for (let s = 0; s < cfg.spikes[floor - 1]; s++) { const i = takeFrom(farRoomTiles); if (i >= 0) tiles[i] = SPIKE; }
      // Safety check — can you still reach the key and the door WITHOUT stepping on spikes?
      const dSafe = bfs(startI, i => tiles[i] === FLOOR);
      if (dSafe[keyI] < 0 || dSafe[exitI] < 0) for (let i = 0; i < N; i++) if (tiles[i] === SPIKE) tiles[i] = FLOOR;

      return { tiles, items, enemies, px: start.x, py: start.y };
    }
    throw new Error('could not build a floor');   // (practically impossible)
  }

  /* ---------- game state ---------- */
  // 'run' is the whole adventure in one plain object, so it can be saved to localStorage and restored as-is:
  //   diff, floor, hearts, coins, steps, sword (charges left), hasKey, status ('idle' | 'playing' | 'won' | 'lost'), counted,
  //   tiles / items / enemies (this floor's map), explored (squares seen so far), px / py (hero position).
  let run = null;
  let visible = new Uint8Array(N);   // squares the hero can see right now (recomputed each turn)
  const save = () => { if (run) store.set('dungeon-run', run); };
  const cfg = () => DIFFS[run.diff];

  // Start a brand-new adventure on floor 1. The map is shown straight away but the game waits on the Start card (status 'idle').
  function newRun(diff, startNow) {
    abandonIfNeeded();
    run = { diff, floor: 1, hearts: DIFFS[diff].hearts, coins: 0, steps: 0, sword: 0, hasKey: false, status: startNow ? 'playing' : 'idle', counted: false, explored: new Array(N).fill(0) };
    Object.assign(run, genFloor(1, diff));
    lastMsg(startNow ? 'Floor 1 — find the key 🔑' : '');
    floats.length = 0; resetAnim();
    computeVisible(); renderAll(); save();
    if (startNow) hideOverlay(); else showOverlay('start');
  }
  // Move on to the next floor (keeps hearts, coins and sword).
  function nextFloor() {
    run.floor++; run.hasKey = false;
    Object.assign(run, genFloor(run.floor, run.diff));
    run.explored = new Array(N).fill(0);
    floats.length = 0; resetAnim();
    banner = { text: 'Floor ' + run.floor, t0: performance.now() };
    lastMsg('Floor ' + run.floor + ' — find the key 🔑');
    computeVisible();
  }
  // Leaving an adventure that was really under way (10+ steps) counts as a played game and breaks the streak.
  function abandonIfNeeded() {
    if (run && run.status === 'playing' && !run.counted && run.steps >= 10) { run.counted = true; data.played++; data.streak = 0; saveData(); renderStats(); }
  }
  // Load a saved adventure (returns false if there isn't a valid one).
  function restore() {
    const s = store.get('dungeon-run', null);
    const arr = (a, n) => Array.isArray(a) && a.length === n;
    if (!s || !DIFFS[s.diff] || !arr(s.tiles, N) || !arr(s.explored, N) || !Array.isArray(s.enemies) || typeof s.items !== 'object' || !s.items
      || !(s.floor >= 1 && s.floor <= FLOORS) || !inb(s.px, s.py)) return false;
    run = s; prefs.diff = s.diff;
    if (run.status === 'idle') run.status = 'playing';   // came back mid-start: just play
    computeVisible();
    return true;
  }

  const score = () => run.coins * 10 + (run.floor - 1) * 100 + (run.status === 'won' ? 100 + run.hearts * 20 : 0);
  const isWalk = i => run.tiles[i] !== WALL;
  const enemyAt = (x, y) => run.enemies.find(e => e.x === x && e.y === y);

  // Work out which squares the hero can see. On Easy the whole map is always visible. Otherwise: squares within the
  // fog radius with a clear line of sight (walls block it). Everything seen is remembered in run.explored.
  function computeVisible() {
    visible = new Uint8Array(N);
    const r = cfg().fog;
    if (!r) { visible.fill(1); run.explored.fill(1); return; }
    for (let y = Math.max(0, run.py - r); y <= Math.min(ROWS - 1, run.py + r); y++) {
      for (let x = Math.max(0, run.px - r); x <= Math.min(COLS - 1, run.px + r); x++) {
        const dx = x - run.px, dy = y - run.py;
        if (dx * dx + dy * dy > r * r + 1) continue;
        if (lineClear(run.px, run.py, x, y)) { visible[idx(x, y)] = 1; run.explored[idx(x, y)] = 1; }
      }
    }
  }
  // Is there a clear line from (x0,y0) to (x1,y1)? Walks the line square by square (Bresenham); a wall in between blocks it
  // (the far square itself may be a wall — you still see the wall).
  function lineClear(x0, y0, x1, y1) {
    let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx + dy;
    for (;;) {
      if (x0 === x1 && y0 === y1) return true;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      if (x0 === x1 && y0 === y1) return true;
      if (run.tiles[idx(x0, y0)] === WALL) return false;
    }
  }

  /* ---------- turn logic ---------- */
  // The hero loses a heart: flash the screen, shake, sound, vibration.
  function hurt(x, y, why) {
    run.hearts--;
    flashT = performance.now(); shakeT = flashT;
    float(x, y, '−❤️', '#ff7b80');
    sfx.hurt(); buzz(80);
    if (why) lastMsg(why);
  }

  /*
   * ONE TURN. dx/dy = the direction the player pressed ((0,0) = wait). Order of events:
   *   1. the hero tries to move (walls block; bumping a monster fights it)   2. pick-ups / traps / door on the new square
   *   3. every monster takes its turn                                         4. check for defeat, update the view
   * Returns false if nothing happened (e.g. you walked into a wall, which doesn't use up a turn).
   */
  function act(dx, dy) {
    if (run.status !== 'playing') return false;
    const nx = run.px + dx, ny = run.py + dy;
    const waiting = dx === 0 && dy === 0;
    if (!waiting && (!inb(nx, ny) || run.tiles[idx(nx, ny)] === WALL)) { sfx.bump(); return false; }   // walls block you (no turn used)
    const floorBefore = run.floor;
    startAnim(); hOx = run.px; hOy = run.py;     // remember where the hero was so draw() can slide it across
    run.steps++;                                  // every real move (or wait) is one step
    if (!waiting) {
      const foe = enemyAt(nx, ny);
      if (foe) {
        if (run.sword > 0) {
          // Bump a monster with a sword: it is defeated and you step into its square.
          run.sword--; run.enemies.splice(run.enemies.indexOf(foe), 1);
          float(nx, ny, '💥', '#ffd27a'); sfx.hit();
          lastMsg('You defeated the ' + ENEMY[foe.type].name + '!' + (run.sword ? '' : ' Your sword broke.'));
          moveHero(nx, ny);
        } else {
          // No sword: the monster hurts you and is stunned for 2 turns, giving you time to run. You stay put.
          foe.stun = 2;
          hurt(nx, ny, 'Ouch! The ' + ENEMY[foe.type].name + ' got you. Run — or find a 🗡️!');
        }
      } else moveHero(nx, ny);
    }
    if (run.status === 'playing' && run.floor === floorBefore) monstersAct();   // (monsters wait while you arrive on a new floor)
    if (run.hearts <= 0 && run.status === 'playing') { finish(false); return true; }
    if (run.status === 'playing') { computeVisible(); }
    renderAll(); save();
    return true;
  }

  // Move the hero onto (x,y) and handle whatever is there.
  function moveHero(x, y) {
    run.px = x; run.py = y;
    const i = idx(x, y), item = run.items[i];
    if (!item) sfx.step();
    if (run.tiles[i] === SPIKE) hurt(x, y, 'Spikes! Watch where you step.');
    if (item === 'coin') { delete run.items[i]; run.coins++; float(x, y, '+10', '#ffe08a'); sfx.coin(); lastMsg('🪙 Coin!'); }
    else if (item === 'heart') {
      delete run.items[i];
      if (run.hearts < MAX_HEARTS) { run.hearts++; float(x, y, '+❤️', '#ff9ab0'); lastMsg('❤️ You feel better!'); } else { float(x, y, 'Full!', '#ff9ab0'); lastMsg('Hearts already full — nice find, though.'); }
      sfx.heart();
    }
    else if (item === 'sword') { delete run.items[i]; run.sword = SWORD_CHARGES; float(x, y, '🗡️', '#cfe3ff'); sfx.sword(); lastMsg('🗡️ Sword! Bump ' + SWORD_CHARGES + ' monsters to defeat them.'); }
    else if (item === 'key') { delete run.items[i]; run.hasKey = true; float(x, y, '🔑', '#ffe08a'); sfx.key(); lastMsg('🔑 You have the key! Find the 🚪 door.'); }
    else if (item === 'door') {
      if (!run.hasKey) { sfx.locked(); lastMsg('🔒 The door is locked. Find the key first!'); }
      else if (run.floor >= FLOORS) { finish(true); }
      else { sfx.door(); nextFloor(); }
    }
  }

  // Every monster takes its turn (after the hero moved).
  //   bat      – flutters in a random direction every turn.
  //   skeleton – hunts you when you are within 8 steps, but only moves every other turn (so you can outrun it).
  //   spider   – hunts you when you are within 5 steps, moving every turn.
  // A monster that walks into you hurts you, then is stunned for 2 turns (it stays where it is).
  function monstersAct() {
    if (!run.enemies.length) return;
    const dist = bfs(idx(run.px, run.py), isWalk);    // steps from the hero to every square (monsters walk downhill along this)
    const taken = new Set(run.enemies.map(e => idx(e.x, e.y)));
    const canStand = (x, y) => inb(x, y) && run.tiles[idx(x, y)] === FLOOR && !taken.has(idx(x, y));
    for (const e of run.enemies.slice()) {
      e.ox = e.x; e.oy = e.y;
      if (e.stun > 0) { e.stun--; continue; }
      const def = ENEMY[e.type];
      e.t++;
      if (e.t % def.every !== 0) continue;
      const here = dist[idx(e.x, e.y)];
      let dirs;
      if (def.chase && here >= 0 && here <= def.chase) {
        // Hunt: try the neighbouring squares in order of how close they are to the hero.
        dirs = DIRS.slice().sort((a, b) => (dist[idx(e.x + a[0], e.y + a[1])] ?? 99) - (dist[idx(e.x + b[0], e.y + b[1])] ?? 99));
        dirs = dirs.filter(d => { const dd = inb(e.x + d[0], e.y + d[1]) ? dist[idx(e.x + d[0], e.y + d[1])] : -1; return dd >= 0 && dd < here; });
      } else if (def.chase && Math.random() < 0.5) continue;           // hunters sometimes just stand still when you are far away
      else dirs = DIRS.slice().sort(() => Math.random() - 0.5);         // otherwise wander in a random direction
      for (const [dx, dy] of dirs) {
        const x = e.x + dx, y = e.y + dy;
        if (x === run.px && y === run.py) {                              // walked into the hero: attack!
          e.stun = 2; hurt(x, y, 'Ouch! A ' + def.name + ' attacked you.');
          break;
        }
        if (canStand(x, y)) { taken.delete(idx(e.x, e.y)); e.x = x; e.y = y; taken.add(idx(x, y)); break; }
      }
      if (run.hearts <= 0) break;
    }
  }

  // The adventure ended: won = escaped the last floor; otherwise the hero ran out of hearts.
  function finish(won) {
    run.status = won ? 'won' : 'lost';
    computeVisible();
    if (!run.counted) {
      run.counted = true; data.played++; data.coins += run.coins;
      const sc = score();
      if (won) {
        data.won++; data.streak++; data.bestStreak = Math.max(data.bestStreak, data.streak);
        if (data.fewest[run.diff] == null || run.steps < data.fewest[run.diff]) data.fewest[run.diff] = run.steps;
      } else data.streak = 0;
      if (sc > data.best[run.diff]) data.best[run.diff] = sc;
      saveData();
    }
    if (won) { sfx.win(); buzz([60, 40, 60]); } else { sfx.lose(); buzz(200); }
    renderAll(); save();
    setTimeout(() => { if (run.status === (won ? 'won' : 'lost')) showOverlay(won ? 'won' : 'lost'); }, 500);
  }

  /* ---------- drawing ---------- */
  const canvas = $('board');
  const ctx = canvas.getContext ? canvas.getContext('2d') : null;   // (null in non-browser test environments — drawing is then skipped)
  let cssW = 0, cssH = 0, dpr = 1;
  const floats = [];          // floating text like "+10" : {x, y, text, color, t0}
  let animStart = -1e9;       // when the current slide animation began
  let flashT = -1e9, shakeT = -1e9;   // when the red hurt-flash / screen-shake began
  let banner = null;          // big "Floor 2" text {text, t0}
  let hOx = 0, hOy = 0;       // where the hero was before the last move (for the slide animation)
  const float = (x, y, text, color) => floats.push({ x, y, text, color, t0: performance.now() });
  const startAnim = () => { animStart = performance.now(); };
  function resetAnim() { animStart = -1e9; flashT = -1e9; shakeT = -1e9; hOx = run.px; hOy = run.py; }

  // Make the canvas fill its box, with extra pixels on high-resolution (retina) screens so everything stays sharp.
  function resize() {
    const w = $('boardWrap').clientWidth || 360;
    dpr = window.devicePixelRatio || 1;
    cssW = w; cssH = Math.round(w * ROWS / COLS);
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    schedule();
  }
  // Animation loop: it only runs while something is moving (slides, floating text, flash), so an idle page uses no battery.
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (draw(performance.now())) schedule(); }); }
  const clamp01 = v => Math.max(0, Math.min(1, v));

  // Draw one emoji centred in a square (cx, cy = centre in pixels).
  function emoji(ch, cx, cy, size) {
    ctx.font = Math.round(size) + 'px ' + EMOJI_FONT;
    ctx.fillText(ch, cx, cy + size * 0.06);
  }

  // Paint the whole map. Returns true while animations are still running (so the loop keeps going).
  function draw(now) {
    if (!ctx || !run) return false;
    const ts = cssW / COLS;
    let busy = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COLOR.void; ctx.fillRect(0, 0, cssW, cssH);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // Screen shake after being hurt.
    const sk = now - shakeT;
    if (sk < 250) { busy = true; ctx.translate((Math.random() - .5) * 6 * (1 - sk / 250), (Math.random() - .5) * 6 * (1 - sk / 250)); }
    const p = clamp01((now - animStart) / MOVE_MS), ease = p * (2 - p);
    if (p < 1) busy = true;

    // 1) floor, walls, spikes (only squares you have explored)
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const i = idx(x, y); if (!run.explored[i]) continue;
      const px = x * ts, py = y * ts, t = run.tiles[i];
      if (t === WALL) {
        // Walls only get drawn if they touch a floor square (so the solid rock far from any room stays black).
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (inb(x + dx, y + dy) && run.tiles[idx(x + dx, y + dy)] !== WALL) { edge = true; break; }
        if (!edge) continue;
        ctx.fillStyle = COLOR.wall; ctx.fillRect(px, py, ts, ts);
        ctx.fillStyle = COLOR.wallTop; ctx.fillRect(px, py, ts, ts * .18);                 // lit top edge
        ctx.fillStyle = COLOR.wallDark; ctx.fillRect(px, py + ts * .55, ts, ts * .06);      // brick line
        ctx.fillRect(px + ts * (y % 2 ? .3 : .7), py, ts * .05, ts * .55);
      } else {
        ctx.fillStyle = (x + y) % 2 ? COLOR.floorA : COLOR.floorB; ctx.fillRect(px, py, ts, ts);
        if (t === SPIKE) {
          ctx.fillStyle = COLOR.spike;
          for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(px + ts * (.15 + k * .28), py + ts * .78); ctx.lineTo(px + ts * (.29 + k * .28), py + ts * .3); ctx.lineTo(px + ts * (.43 + k * .28), py + ts * .78); ctx.closePath(); ctx.fill(); }
        }
      }
    }
    // 2) items (remembered once seen)
    for (const k in run.items) {
      const i = +k; if (!run.explored[i]) continue;
      const x = i % COLS, y = (i / COLS) | 0, cx = (x + .5) * ts, cy = (y + .5) * ts, it = run.items[k];
      if (it === 'door') {
        if (run.hasKey) { ctx.fillStyle = 'rgba(255,214,102,.3)'; ctx.fillRect(x * ts, y * ts, ts, ts); }   // glows once unlocked
        emoji('🚪', cx, cy, ts * .8);
        if (!run.hasKey) emoji('🔒', cx + ts * .22, cy + ts * .2, ts * .38);
      } else {
        emoji({ key: '🔑', coin: '🪙', heart: '❤️', sword: '🗡️' }[it], cx, cy, ts * .68);
      }
    }
    // 3) dim the squares you remember but cannot see right now
    if (cfg().fog) {
      ctx.fillStyle = COLOR.fog;
      for (let i = 0; i < N; i++) if (run.explored[i] && !visible[i]) ctx.fillRect((i % COLS) * ts, ((i / COLS) | 0) * ts, ts, ts);
    }
    // 4) monsters (only the ones you can see), sliding from their old square to the new one
    for (const e of run.enemies) {
      if (!visible[idx(e.x, e.y)]) continue;
      const x = e.ox + (e.x - e.ox) * ease, y = e.oy + (e.y - e.oy) * ease;
      ctx.globalAlpha = e.stun > 0 ? .55 : 1;                            // stunned monsters look faded
      emoji(ENEMY[e.type].icon, (x + .5) * ts, (y + .5) * ts, ts * .78);
      ctx.globalAlpha = 1;
    }
    // 5) the hero (a small hop gives it a bit of life)
    {
      const hx = (hOx + (run.px - hOx) * ease + .5) * ts, hy = (hOy + (run.py - hOy) * ease + .5) * ts;
      emoji(run.status === 'lost' ? '😵' : '🧙', hx, hy, ts * .8);
    }
    // 6) floating text ("+10", "−❤️"…)
    for (let k = floats.length - 1; k >= 0; k--) {
      const f = floats[k], a = (now - f.t0) / 800;
      if (a >= 1) { floats.splice(k, 1); continue; }
      busy = true;
      ctx.globalAlpha = 1 - a; ctx.fillStyle = f.color; ctx.font = 'bold ' + Math.round(ts * .5) + 'px system-ui, sans-serif';
      ctx.fillText(f.text, (f.x + .5) * ts, (f.y + .2) * ts - a * ts * .9);
      ctx.globalAlpha = 1;
    }
    // 7) red flash when hurt, and the big "Floor N" banner
    const fl = (now - flashT) / 350;
    if (fl < 1) { busy = true; ctx.fillStyle = 'rgba(229,72,77,' + (0.35 * (1 - fl)) + ')'; ctx.fillRect(0, 0, cssW, cssH); }
    if (banner) {
      const b = (now - banner.t0) / 1200;
      if (b >= 1) banner = null;
      else { busy = true; ctx.globalAlpha = b < .7 ? 1 : 1 - (b - .7) / .3; ctx.fillStyle = '#fff'; ctx.font = '800 ' + Math.round(ts * 1.1) + 'px system-ui, sans-serif'; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 5; ctx.strokeText(banner.text, cssW / 2, cssH / 2); ctx.fillText(banner.text, cssW / 2, cssH / 2); ctx.globalAlpha = 1; }
    }
    return busy;
  }

  /* ---------- HUD, scoreboard, overlays ---------- */
  let msgText = '';
  function lastMsg(t) { msgText = t; $('msg').textContent = t; }

  // Status bar chips: floor, hearts, coins, key, sword.
  function renderHud() {
    const chip = (text, cls) => { const s = document.createElement('span'); s.className = 'chip' + (cls ? ' ' + cls : ''); s.textContent = text; return s; };
    const hud = $('hud'); hud.textContent = '';
    hud.append(
      chip('🏰 ' + run.floor + '/' + FLOORS),
      chip('❤️'.repeat(Math.max(0, run.hearts)) + '🖤'.repeat(Math.max(0, MAX_HEARTS - run.hearts)), run.hearts <= 1 ? 'low' : ''),
      chip('🪙 ' + run.coins),
      chip('🔑', run.hasKey ? '' : 'dim'),
      chip('🗡️' + (run.sword ? ' ×' + run.sword : ''), run.sword ? '' : 'dim')
    );
  }
  const fmtDiff = k => DIFFS[k].label;
  function renderStats() {
    const d = run ? run.diff : prefs.diff;
    const rate = data.played ? Math.round(data.won / data.played * 100) + '%' : '–';
    const tiles = [
      ['Escapes', data.won], ['Played', data.played], ['Win streak', data.streak],
      ['Best ' + fmtDiff(d), data.best[d] || '–'], ['Fewest steps', data.fewest[d] == null ? '–' : data.fewest[d]], ['Coins found', data.coins]
    ];
    const box = $('stats'); box.textContent = '';
    for (const [label, value] of tiles) {
      const el = document.createElement('div'); el.className = 'stat';
      const s = document.createElement('span'); s.textContent = label;
      const b = document.createElement('b'); b.textContent = value;
      el.append(s, b); box.appendChild(el);
    }
  }
  // Refresh everything that is not the map itself, then redraw the map.
  function renderAll() {
    renderHud();
    $('soundBtn').setAttribute('aria-pressed', prefs.sound);
    $('soundBtn').textContent = prefs.sound ? '🔊 Sound' : '🔇 Muted';
    document.querySelectorAll('#diffSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.diff === run.diff));
    renderStats();
    schedule();
  }

  // Tiny helper to create an element with a class and text.
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  // The card over the map: 'start', 'won' or 'lost'.
  function showOverlay(kind) {
    const o = $('overlay'); o.textContent = ''; o.hidden = false;
    const row = el('div', 'row');
    if (kind === 'start') {
      o.append(el('h3', '', '🏰 Dungeon Escape'), el('p', '', 'You are trapped in a dungeon with ' + FLOORS + ' floors. On each floor find the key, then reach the door!'));
      const lg = el('div', 'legend');
      ['🧙 You', '🔑 Key', '🚪 Exit door', '🪙 Coin (+10)', '❤️ Heart', '🗡️ Sword', '🦇💀🕷️ Monsters', '▲ Spikes hurt!'].forEach(t => lg.append(el('span', '', t)));
      o.append(lg);
      const b = el('button', 'btn', '▶ Enter the dungeon'); b.onclick = () => { run.status = 'playing'; hideOverlay(); lastMsg('Floor 1 — find the key 🔑'); renderAll(); save(); }; row.append(b);
      o.append(row); return;
    }
    if (kind === 'won') {
      o.append(el('h3', '', '🎉 You escaped!'), el('div', 'big', String(score())), el('p', '', 'points'));
      const chips = el('div', 'chips');
      chips.append(el('span', '', '👣 ' + run.steps + ' steps'), el('span', '', '🪙 ' + run.coins + ' coins'), el('span', '', '❤️ ' + run.hearts + ' hearts left'));
      o.append(chips);
      if (score() === data.best[run.diff]) o.append(el('p', '', '🏆 New best score on ' + fmtDiff(run.diff) + '!'));
    } else {
      o.append(el('h3', '', '😵 Knocked out!'), el('p', '', 'You made it to floor ' + run.floor + ' of ' + FLOORS + ' with ' + run.coins + ' coins.'));
      o.append(el('div', 'big', String(score())), el('p', '', 'points'));
    }
    const again = el('button', 'btn', kind === 'won' ? 'Play again' : 'Try again');
    again.onclick = () => newRun(run.diff, true); row.append(again);
    o.append(row);
  }
  function hideOverlay() { $('overlay').hidden = true; $('overlay').textContent = ''; }

  /* ---------- input ---------- */
  // Make a move, but only when the game is on (ignored while a card is showing).
  function move(dx, dy) { if (run.status === 'playing') act(dx, dy); }
  // Keyboard: arrows or WASD move, Space/'.' waits, M mutes. Ignored when Ctrl/Cmd/Alt is held so browser shortcuts still work.
  const KEYS = { ArrowUp: [0, -1], w: [0, -1], W: [0, -1], ArrowDown: [0, 1], s: [0, 1], S: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0], ArrowRight: [1, 0], d: [1, 0], D: [1, 0], ' ': [0, 0], '.': [0, 0] };
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'm' || e.key === 'M') { $('soundBtn').click(); return; }
    const m = KEYS[e.key];
    if (!m) return;
    e.preventDefault();            // stops the arrow keys / Space from scrolling the page
    move(m[0], m[1]);
  });
  // Swipe on the map: the longer of the horizontal / vertical distance decides the direction. Tiny drags are ignored.
  let sw = null;
  canvas.addEventListener('pointerdown', e => { sw = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', e => {
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y; sw = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 1 : -1, 0); else move(0, dy > 0 ? 1 : -1);
  });
  canvas.addEventListener('pointercancel', () => { sw = null; });
  // On-screen arrow buttons. Holding a button repeats the move (first after 320ms, then every 150ms).
  let holdT = 0, holdI = 0;
  const stopHold = () => { clearTimeout(holdT); clearInterval(holdI); holdT = holdI = 0; };
  document.querySelectorAll('#dpad button').forEach(b => {
    const dx = +b.dataset.dx, dy = +b.dataset.dy;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); stopHold(); move(dx, dy);
      holdT = setTimeout(() => { holdI = setInterval(() => move(dx, dy), 150); }, 320);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stopHold));
    b.addEventListener('contextmenu', e => e.preventDefault());
  });
  // After a mouse click, un-focus the button so pressing Space doesn't re-trigger it.
  document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });

  /* ---------- controls ---------- */
  // Ask first if the adventure is well under way, so a stray tap doesn't throw away progress.
  const confirmLeave = () => !(run.status === 'playing' && run.steps >= 10) || confirm('Start a new adventure? Your current one will be lost.');
  document.querySelectorAll('#diffSeg button').forEach(b => b.onclick = () => {
    if (b.dataset.diff === run.diff) return;
    if (!confirmLeave()) return;
    prefs.diff = b.dataset.diff; savePrefs(); newRun(prefs.diff, false);
  });
  $('newBtn').onclick = () => { if (confirmLeave()) newRun(run.diff, false); };
  $('soundBtn').onclick = () => { prefs.sound = !prefs.sound; savePrefs(); renderAll(); if (prefs.sound) sfx.coin(); };
  $('resetScores').onclick = () => {
    if (!confirm('Reset your Dungeon Escape scoreboard?')) return;
    data.played = 0; data.won = 0; data.streak = 0; data.bestStreak = 0; data.coins = 0; data.best = blank(0); data.fewest = blank(null);
    saveData(); renderStats();
  };
  window.addEventListener('resize', resize);

  /* ---------- start ---------- */
  // Start-up: size the canvas, then resume the saved adventure (or begin a fresh one that waits on the Start card).
  resize();
  if (restore()) {
    lastMsg(run.hasKey ? '🔑 You have the key! Find the 🚪 door.' : 'Floor ' + run.floor + ' — find the key 🔑');
    renderAll();
    if (run.status === 'won' || run.status === 'lost') showOverlay(run.status);
  } else {
    newRun(prefs.diff, false);
  }
})();
