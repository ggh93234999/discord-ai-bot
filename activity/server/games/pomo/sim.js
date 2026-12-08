// 潑墨江山：伺服器端模擬（20Hz）。塗地格子、角色、招式、電腦都在這裡算；客戶端只負責畫。
// 招式的飛行物（墨團、劍氣、墨點、天降物、墨浪）在出手時用事件告訴客戶端，客戶端自己照同樣的軌跡畫。
import { A, TS, TPU, ROUND, DEFS, buildMap, initPaint, F, PICK_NAMES, TEAM_WIN } from "../../../shared/pmdata.js";

const rand = (a, b) => a + Math.random() * (b - a);
const r2 = (v) => Math.round(v * 100) / 100;
const DT = 0.05;
const DIFF = [{ think: .55, aim: 2.2, react: .45, spd: .9 }, { think: .35, aim: 1, react: .25, spd: 1 }, { think: .2, aim: .35, react: .12, spd: 1.04 }];

// players: [{ team, key, name, seat (-1 = 電腦) }]
export function create(players, diff, mapKey = "valley", nTeams = 2) {
  const n = nTeams === 3 ? 3 : 2, M = buildMap(mapKey, n);
  const { owner, protect, total } = initPaint(M);
  const counts = new Array(n + 1).fill(0);
  for (let k = 0; k < owner.length; k++) if (owner[k] >= 1 && owner[k] <= n) counts[owner[k]]++;
  const S = { t: 0, tick: 0, state: "count", count: 3.2, diff: Math.max(0, Math.min(2, diff | 0)), owner, protect, total, counts, chg: { 1: [], 2: [], 3: [] }, n, M, solids: M.solids, bases: M.bases, mapKey: M.key,
    chars: [], balls: [], drops: [], sprays: [], slashes: [], fallers: [], waves: [], delayed: [], pickup: null, nextPick: 18, half: false, last10: -1, ev: [], over: false, endAt: 0 };
  const perTeam = { 1: 0, 2: 0, 3: 0 };
  for (const p of players) {
    const def = DEFS[p.key], i = perTeam[p.team]++, nt = players.filter((q) => q.team === p.team).length;
    const b = S.bases[p.team];
    S.chars.push({ id: S.chars.length, team: p.team, key: p.key, def, name: p.name, seat: p.seat, bot: p.seat < 0,
      x: b.x + Math.cos(b.a) * (i - (nt - 1) / 2) * 2.6, z: b.z - Math.sin(b.a) * (i - (nt - 1) / 2) * 2.6, face: b.a + Math.PI, vx: 0, vz: 0,
      hp: def.hp, max: def.hp, ink: 100, ult: 0, cdP: 0, cdS: 0, dash: 0, dashX: 0, dashZ: 0, kx: 0, kz: 0, dead: 0, inv: 0, stun: 0,
      shield: 0, rain: 0, swordRain: 0, swordAcc: 0, hurtT: 9, flash: 0, anim: null, buff: {}, painted: 0, kos: 0, deaths: 0, moving: 0,
      ai: { t: 0, tx: 0, tz: 0 }, aiAct: 0, inp: { mx: 0, mz: 0, f: 0, ax: 0, az: 0 }, sweepHit: null });
  }
  return S;
}

// ── 塗地 ──
function paintArea(S, px, pz, R, team, by, inside) {
  const cx = (px + A) * TPU, cz = (pz + A) * TPU, rr = R * TPU;
  const i0 = Math.max(0, Math.floor(cx - rr - 1)), i1 = Math.min(TS - 1, Math.ceil(cx + rr + 1));
  const j0 = Math.max(0, Math.floor(cz - rr - 1)), j1 = Math.min(TS - 1, Math.ceil(cz + rr + 1));
  const { owner, protect, counts } = S, chg = S.chg[team];
  let n = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (!inside((i + .5) / TPU - A - px, (j + .5) / TPU - A - pz)) continue;
    const k = j * TS + i, o = owner[k];
    if (o === team || o === 255) continue;
    if (protect[k] && protect[k] !== team) continue;
    if (o) counts[o]--;
    owner[k] = team; counts[team]++; n++; chg.push(k);
  }
  if (n && by) { by.painted += n; by.ult = Math.min(100, by.ult + n * .014); }
  return n;
}
function paint(S, x, z, r, team, by) {
  return paintArea(S, x, z, r * 1.12, team, by, (dx, dz) => { const l = r * (.8 + Math.random() * .3); return dx * dx + dz * dz <= l * l; });
}
function paintRect(S, x, z, h, a, team, by) {
  const ca = Math.cos(a), sa = Math.sin(a);
  return paintArea(S, x, z, h * 1.5, team, by, (dx, dz) => { const l = h * (.93 + Math.random() * .1); return Math.abs(dx * ca - dz * sa) < l && Math.abs(dx * sa + dz * ca) < l; });
}
function ownerAt(S, x, z) {
  const i = Math.floor((x + A) * TPU), j = Math.floor((z + A) * TPU);
  if (i < 0 || j < 0 || i >= TS || j >= TS) return 255;
  return S.owner[j * TS + i];
}
function blockedAt(S, x, z, pad = .6) { if (Math.abs(x) > A - .6 || Math.abs(z) > A - .6) return true; for (const s of S.solids) if ((x - s.x) ** 2 + (z - s.z) ** 2 < (s.r + pad) ** 2) return true; return false; }
const inRect = (px, pz, x, z, h, a) => { const dx = px - x, dz = pz - z, ca = Math.cos(a), sa = Math.sin(a); return Math.abs(dx * ca - dz * sa) < h && Math.abs(dx * sa + dz * ca) < h; };
const foesOf = (S, c) => S.chars.filter((o) => o.team !== c.team && !o.dead);
const clampRange = (c, x, z, R) => { const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz); return d > R ? [c.x + dx / d * R, c.z + dz / d * R] : [x, z]; };
const ahead = (c, r) => [c.x + Math.sin(c.face) * r, c.z + Math.cos(c.face) * r];
const ev = (S, ...e) => S.ev.push(e);
const sfx = (S, name, x, z, v = 1) => ev(S, "sfx", name, r2(x), r2(z), v);
const feed = (S, text, team) => ev(S, "feed", text, team);
const announce = (S, html, dur) => ev(S, "ann", html, dur);

function burst(S, x, y, z, team, n, spd) {
  ev(S, "burst", team, r2(x), r2(y), r2(z), n, spd);
  for (let i = 0; i < n; i++) { const a = rand(0, 6.283), s = rand(.3, 1) * spd; S.drops.push({ team, x, y, z, vx: Math.cos(a) * s, vy: rand(3, 9), vz: Math.sin(a) * s }); }
  if (S.drops.length > 360) S.drops.splice(0, S.drops.length - 360);
}
function damage(S, c, dmg, by, kx, kz, stun = 0) {
  if (c.dead || c.inv > 0) return;
  if (c.shield > 0) { dmg *= .2; kx = kz = 0; stun = 0; }
  c.hp -= dmg; c.hurtT = 0; c.flash = .15; c.kx += kx; c.kz += kz; c.stun = Math.max(c.stun, stun);
  if (c.hp <= 0) {
    c.hp = 0; c.dead = 3.2; c.deaths++; c.shield = c.rain = c.swordRain = 0; c.anim = null; if (by) by.kos++;
    if (by) paint(S, c.x, c.z, 2.8, by.team, by);
    burst(S, c.x, 1.2, c.z, c.team, 26, 7);
    feed(S, `${by ? by.name : "?"} 打暈了 ${c.name}`, by ? by.team : 0);
    sfx(S, "ko", c.x, c.z);
    ev(S, "ko", c.id);
  }
}
const setAnim = (c, k, d) => { c.anim = { k, t: 0, d }; };

// ── 出招 ──
function act(S, c, which, aim) {
  if (!c || c.dead || c.stun > 0 || S.state !== "play") return false;
  const d = c.def;
  if (aim && (Math.abs(aim[0] - c.x) + Math.abs(aim[1] - c.z) > .05)) c.face = Math.atan2(aim[0] - c.x, aim[1] - c.z);
  if (which === 2) {
    if (c.ult < 100) return false;
    c.ult = 0; setAnim(c, "u", .7); ULTS[c.key](S, c, aim || ahead(c, 8));
    feed(S, `${c.name} 放出「${d.sk[2][0]}」`, c.team); return true;
  }
  const cd = which ? "cdS" : "cdP";
  if (c[cd] > 0 || c.ink < d.costs[which]) return false;
  c.ink -= d.costs[which]; c[cd] = d.cds[which];
  (which ? SKILLS : PRIMS)[c.key](S, c, aim || ahead(c, 8));
  return true;
}
const PRIMS = {
  scholar(S, c, aim) {
    const [tx, tz] = clampRange(c, aim[0], aim[1], 13);
    const T = Math.max(.25, Math.hypot(tx - c.x, tz - c.z) / 17), big = !!c.buff.big;
    S.balls.push({ team: c.team, by: c, x: c.x, z: c.z, sx: c.x, sz: c.z, tx, tz, t: 0, T, big });
    ev(S, "ball", c.team, r2(c.x), r2(c.z), r2(tx), r2(tz), r2(T), big ? 1 : 0);
    setAnim(c, "p", .35); sfx(S, "swish", c.x, c.z);
  },
  sword(S, c) {
    const a = c.face, x = c.x + Math.sin(a) * .8, z = c.z + Math.cos(a) * .8, big = !!c.buff.big;
    S.slashes.push({ team: c.team, by: c, x, z, vx: Math.sin(a) * 30, vz: Math.cos(a) * 30, a, life: .5, hit: new Set(), big });
    ev(S, "slash", c.team, r2(x), r2(z), r2(a), big ? 1 : 0);
    setAnim(c, "p", .26); sfx(S, "swish", c.x, c.z);
  },
  umbrella(S, c) {
    const list = [];
    for (let i = 0; i < 6; i++) {
      const a = c.face + rand(-.4, .4), s = rand(10, 14.5);
      const p = { team: c.team, by: c, x: c.x + Math.sin(a) * .9, y: 1.6, z: c.z + Math.cos(a) * .9, vx: Math.sin(a) * s, vy: rand(2, 4.5), vz: Math.cos(a) * s, dmg: 7, pr: .9, pa: c.buff.big ? 1.2 : .8 };
      S.sprays.push(p); list.push(r2(p.x), r2(p.z), r2(p.vx), r2(p.vy), r2(p.vz));
    }
    ev(S, "spr", c.team, 0, list);
    setAnim(c, "p", .2); if (Math.random() < .5) sfx(S, "swish", c.x, c.z);
  },
  seal(S, c) {
    setAnim(c, "p", .45);
    S.delayed.push({ t: .24, fn: () => {
      if (c.dead) return;
      const a = c.face, x = c.x + Math.sin(a) * 2.7, z = c.z + Math.cos(a) * 2.7, h = c.buff.big ? 3.1 : 2.5;
      paintRect(S, x, z, h, a, c.team, c);
      for (const o of foesOf(S, c)) if (inRect(o.x, o.z, x, z, h + .35, a)) damage(S, o, 50, c, (o.x - x) * 2, (o.z - z) * 2);
      ev(S, "stamp", c.team, r2(x), r2(z), r2(a), r2(h * 2));
      burst(S, x, .3, z, c.team, 12, 5); sfx(S, "splash", x, z, .9); ev(S, "shake", c.id, .18);
    } });
  },
};
const SKILLS = {
  scholar(S, c) { c.dash = .28; c.dashX = Math.sin(c.face); c.dashZ = Math.cos(c.face); c.sweepHit = new Set(); setAnim(c, "s", .32); sfx(S, "swish", c.x, c.z); },
  sword(S, c) {
    const a = c.face, dx = Math.sin(a), dz = Math.cos(a), sx = c.x, sz = c.z;
    let d = 0; while (d < 7.5 && !blockedAt(S, c.x + dx * (d + .25), c.z + dz * (d + .25), .45)) d += .25;
    for (let s = 0; s <= d; s += .5) paint(S, sx + dx * s, sz + dz * s, 1.3, c.team, c);
    c.x += dx * d; c.z += dz * d;
    for (const o of foesOf(S, c)) { const t = Math.max(0, Math.min(d, (o.x - sx) * dx + (o.z - sz) * dz)); if (Math.hypot(o.x - (sx + dx * t), o.z - (sz + dz * t)) < 1.6) damage(S, o, 26, c, dx * 10, dz * 10); }
    c.inv = Math.max(c.inv, .3); burst(S, sx, 1, sz, c.team, 10, 4); burst(S, c.x, 1, c.z, c.team, 10, 4);
    ev(S, "blink", c.id); setAnim(c, "s", .28); sfx(S, "swish", c.x, c.z);
  },
  umbrella(S, c) { c.shield = 2.4; setAnim(c, "s", .3); sfx(S, "swish", c.x, c.z); },
  seal(S, c) {
    setAnim(c, "s", .55);
    S.delayed.push({ t: .5, fn: () => {
      if (c.dead) return;
      S.waves.push({ team: c.team, by: c, x: c.x, z: c.z, t: 0, R: 5, dur: .32, dmg: 28, kb: 24, hit: new Set() });
      ev(S, "wave", c.team, r2(c.x), r2(c.z), 5, .32);
      burst(S, c.x, .4, c.z, c.team, 18, 7); sfx(S, "splash", c.x, c.z, 1.1); ev(S, "shake", c.id, .3);
    } });
  },
};
const ULTS = {
  scholar(S, c) {
    c.ink = 100; S.waves.push({ team: c.team, by: c, x: c.x, z: c.z, t: 0, R: 9, dur: .7, dmg: 70, kb: 22, hit: new Set() });
    ev(S, "wave", c.team, r2(c.x), r2(c.z), 9, .7);
    burst(S, c.x, 1, c.z, c.team, 60, 14); sfx(S, "ult", c.x, c.z); ev(S, "shake", c.id, .5);
  },
  sword(S, c) { c.ink = 100; c.swordRain = 2.4; c.swordAcc = 0; sfx(S, "gong", c.x, c.z); },
  umbrella(S, c) { c.ink = 100; c.rain = 3.6; sfx(S, "gong", c.x, c.z); },
  seal(S, c, aim) {
    const [tx, tz] = clampRange(c, aim[0], aim[1], 13);
    S.fallers.push({ kind: "seal", team: c.team, by: c, x: tx, z: tz, y: 24, vy: 0, delay: .75, a: c.face });
    ev(S, "fall", c.team, 1, r2(tx), r2(tz), r2(c.face));
    sfx(S, "gong", c.x, c.z);
  },
};

// ── 電腦 ──
function botAct(S, c, foe, fd) {
  const D = DIFF[S.diff], k = c.key, d = c.def;
  if (c.ult >= 100) {
    const ur = { scholar: 8, sword: 10, umbrella: 7, seal: 13 }[k];
    if ((foe && fd < ur) || Math.random() < .1) { act(S, c, 2, foe ? [foe.x, foe.z] : ahead(c, 8)); return; }
  }
  if (foe) {
    const lead = fd / ({ scholar: 17, sword: 30, umbrella: 13, seal: 99 }[k]);
    const aim = [foe.x + foe.vx * lead + rand(-D.aim, D.aim), foe.z + foe.vz * lead + rand(-D.aim, D.aim)];
    if (k === "scholar") { if (fd < 3.2 && c.cdS <= 0 && c.ink > 25) return act(S, c, 1, [foe.x, foe.z]); if (fd < 12.5 && c.ink > 30) return act(S, c, 0, aim); }
    if (k === "sword") {
      if (c.hp < 30 && fd < 6 && c.cdS <= 0) return act(S, c, 1, [c.x * 2 - foe.x, c.z * 2 - foe.z]);
      if (fd > 4.5 && fd < 8 && c.hp > 45 && c.cdS <= 0 && c.ink > 30) return act(S, c, 1, [foe.x, foe.z]);
      if (fd < 14 && c.ink > 20) return act(S, c, 0, aim);
    }
    if (k === "umbrella") { if (fd < 5 && c.hp < c.max * .75 && c.cdS <= 0 && c.ink > 24) return act(S, c, 1, [foe.x, foe.z]); if (fd < 6.5 && c.ink > 10) return act(S, c, 0, aim); }
    if (k === "seal") { if (fd < 4 && c.cdS <= 0 && c.ink > 26) return act(S, c, 1, [foe.x, foe.z]); if (fd < 4.6 && c.ink > 26) return act(S, c, 0, [foe.x, foe.z]); }
  }
  const want = k === "umbrella" ? 35 : 65;
  if (c.ink > want && Math.random() < (k === "umbrella" ? .8 : .4)) {
    const r = Math.min(d.range * .85, 10);
    for (let i = 0; i < 6; i++) {
      const a = c.face + rand(-1, 1), rr = rand(r * .5, r), x = c.x + Math.sin(a) * rr, z = c.z + Math.cos(a) * rr, o = ownerAt(S, x, z);
      if (o !== c.team && o !== 255) { act(S, c, 0, [x, z]); break; }
    }
  }
}
function botThink(S, c, dt) {
  const D = DIFF[S.diff], ai = c.ai;
  ai.t -= dt; c.aiAct -= dt;
  const foes = foesOf(S, c);
  let foe = null, fd = 1e9; for (const o of foes) { const d = Math.hypot(o.x - c.x, o.z - c.z); if (d < fd) { fd = d; foe = o; } }
  if (ai.t <= 0) {
    ai.t = D.think * rand(.8, 1.3);
    if (c.hp < c.max * .35 || c.ink < 18) {
      let best = null;
      for (let i = 0; i < 16; i++) { const a = rand(0, 6.28), r = rand(1, 12), x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r; if (ownerAt(S, x, z) === c.team && !blockedAt(S, x, z)) { best = [x, z]; break; } }
      [ai.tx, ai.tz] = best || [S.bases[c.team].x + rand(-3, 3), S.bases[c.team].z + rand(-3, 3)];
    } else if (foe && fd < c.def.fight + 6 && c.hp > c.max * .5 && Math.random() < .6) {
      const f = c.def.fight * .85; ai.tx = foe.x + (c.x - foe.x) / (fd || 1) * f + rand(-1.5, 1.5); ai.tz = foe.z + (c.z - foe.z) / (fd || 1) * f + rand(-1.5, 1.5);
    } else {
      let best = null, bs = -1e9;
      for (let i = 0; i < 14; i++) {
        const a = rand(0, 6.28), r = rand(3, 16), x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
        if (blockedAt(S, x, z)) continue;
        const o = ownerAt(S, x, z); if (o === 255) continue;
        let s = (o === c.team ? 0 : o === 0 ? 1 : 1.4) - r * .03 + rand(0, .4);
        for (const t in S.bases) if (+t !== c.team && Math.hypot(x - S.bases[t].x, z - S.bases[t].z) < 7) s -= 2;
        if (s > bs) { bs = s; best = [x, z]; }
      }
      if (best) [ai.tx, ai.tz] = best;
    }
  }
  if (c.aiAct <= 0) { c.aiAct = D.react * rand(.7, 1.3) * (c.key === "umbrella" ? .5 : 1); botAct(S, c, foe, fd); }
  let mx = ai.tx - c.x, mz = ai.tz - c.z; const L = Math.hypot(mx, mz);
  if (L < .8) { ai.t = 0; return [0, 0]; }
  mx /= L; mz /= L;
  for (const turn of [0, .7, -.7, 1.4, -1.4, 2.2, -2.2]) {
    const a = Math.atan2(mx, mz) + turn, nx = Math.sin(a), nz = Math.cos(a);
    if (!blockedAt(S, c.x + nx * 1.6, c.z + nz * 1.6, .7)) return [nx * D.spd, nz * D.spd];
  }
  ai.t = 0; return [mx, mz];
}

// 玩家輸入：移動方向、主招按住、瞄準點；技能和必殺另外送
export function input(S, c, m) {
  if (!c) return;
  let mx = Number(m.mx) || 0, mz = Number(m.mz) || 0; const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
  const ax = Number(m.ax), az = Number(m.az);
  c.inp = { mx, mz, f: m.f ? 1 : 0, ax: Number.isFinite(ax) ? ax : c.x, az: Number.isFinite(az) ? az : c.z };
  c.ack = (Number(m.s) | 0) & 0xffff;
}
export function action(S, c, w, ax, az) {
  if (!c || c.bot) return;
  const x = Number(ax), z = Number(az);
  act(S, c, w === 2 ? 2 : 1, [Number.isFinite(x) ? x : c.x, Number.isFinite(z) ? z : c.z]);
}

// ── 一個 tick ──
export function step(S) {
  const dt = DT;
  S.tick++;
  for (const c of S.chars) if (c.anim) { c.anim.t += dt; if (c.anim.t >= c.anim.d) c.anim = null; }
  if (S.state === "count") {
    const before = Math.ceil(S.count); S.count -= dt; const now = Math.ceil(S.count);
    if (now !== before && now > 0) { announce(S, `${now}`, .8); ev(S, "tock", 0); }
    if (S.count <= 0) { S.state = "play"; announce(S, "開戰！", 1); ev(S, "gong"); }
    return;
  }
  if (S.state === "end") { S.t += dt; return; }
  S.t += dt;
  const left = ROUND - S.t;
  if (left <= 30 && !S.half) { S.half = true; announce(S, "最後三十息<small>墨池的道具會出得更勤</small>", 2); ev(S, "tock", 1); S.nextPick = Math.min(S.nextPick, S.t + 1); }
  if (left <= 10 && Math.ceil(left) !== S.last10) { S.last10 = Math.ceil(left); ev(S, "tock", S.last10 <= 3 ? 1 : 0); }
  if (left <= 0) { endRound(S); return; }

  if (!S.pickup && S.t >= S.nextPick) {
    const k = ["big", "fast", "full"][Math.random() * 3 | 0];
    S.pickup = { k, x: 0, z: 0 }; ev(S, "pick", k);
  }
  if (S.pickup) for (const c of S.chars) if (!c.dead && Math.hypot(c.x - S.pickup.x, c.z - S.pickup.z) < 1.8) {
    const k = S.pickup.k;
    if (k === "full") { c.ink = 100; c.hp = c.max; c.ult = Math.min(100, c.ult + 30); } else c.buff[k] = 10;
    feed(S, `${c.name} 拿到「${PICK_NAMES[k]}」`, c.team); sfx(S, "pick", c.x, c.z);
    S.pickup = null; S.nextPick = S.t + (S.half ? 8 : 18); break;
  }

  for (const c of S.chars) {
    c.vx = c.vz = 0;
    if (c.dead > 0) {
      c.dead -= dt;
      if (c.dead <= 0) { c.dead = 0; const b = S.bases[c.team]; c.x = b.x + rand(-2, 2); c.z = b.z; c.hp = c.max; c.ink = 100; c.inv = 1.8; c.kx = c.kz = 0; c.stun = 0; }
      continue;
    }
    for (const k in c.buff) { c.buff[k] -= dt; if (c.buff[k] <= 0) delete c.buff[k]; }
    c.cdP -= dt; c.cdS -= dt; c.inv = Math.max(0, c.inv - dt); c.hurtT += dt; c.flash = Math.max(0, c.flash - dt); c.stun = Math.max(0, c.stun - dt);
    let mx = 0, mz = 0;
    if (c.stun <= 0) {
      if (c.bot) [mx, mz] = botThink(S, c, dt);
      else { mx = c.inp.mx; mz = c.inp.mz; if (c.inp.f) act(S, c, 0, [c.inp.ax, c.inp.az]); }
    }
    const ml = Math.hypot(mx, mz), under = ownerAt(S, c.x, c.z);
    let spd = (under === c.team ? 8.6 : under === 0 || under === 255 ? 7 : 4.6) * c.def.spd;
    if (c.buff.fast) spd *= 1.35;
    if (c.shield > 0) spd *= .75;
    if (ml > .08) { const k = Math.min(1, ml); c.vx = mx / ml * k * spd; c.vz = mz / ml * k * spd; if (c.dash <= 0 && !(c.anim && c.anim.k === "p")) c.face = Math.atan2(mx, mz); c.moving = Math.min(1, c.moving + dt * 6); }
    else c.moving = Math.max(0, c.moving - dt * 6);
    if (c.dash > 0) { c.dash -= dt; c.vx = c.dashX * 24; c.vz = c.dashZ * 24; }
    let nx = c.x + (c.vx + c.kx) * dt, nz = c.z + (c.vz + c.kz) * dt;
    c.kx *= Math.pow(.01, dt); c.kz *= Math.pow(.01, dt);
    for (const s of S.solids) { const dx = nx - s.x, dz = nz - s.z, d = Math.hypot(dx, dz), r = s.r + .55; if (d < r && d > 0) { nx = s.x + dx / d * r; nz = s.z + dz / d * r; } }
    for (const o of S.chars) if (o !== c && !o.dead) { const dx = nx - o.x, dz = nz - o.z, d = Math.hypot(dx, dz); if (d < 1.3 && d > 0) { nx += dx / d * (1.3 - d) * .5; nz += dz / d * (1.3 - d) * .5; } }
    c.x = Math.max(-A + .4, Math.min(A - .4, nx)); c.z = Math.max(-A + .4, Math.min(A - .4, nz));
    if ((ml > .08 || c.dash > 0) && c.ink > 0) {
      const r = c.dash > 0 ? 2.1 : c.def.trail * (c.buff.big ? 2 : 1);
      paint(S, c.x, c.z, r, c.team, c); c.ink = Math.max(0, c.ink - dt * (c.dash > 0 ? 0 : 3.5));
    }
    if (c.dash > 0) for (const o of foesOf(S, c)) if (!c.sweepHit.has(o) && Math.hypot(o.x - c.x, o.z - c.z) < 2.2) { c.sweepHit.add(o); damage(S, o, 34, c, c.dashX * 18, c.dashZ * 18); burst(S, o.x, 1, o.z, c.team, 10, 5); }
    if (c.shield > 0) {
      c.shield -= dt; paint(S, c.x, c.z, 2.1, c.team, c);
      for (const o of foesOf(S, c)) { const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 1; if (d < 2.9) { o.kx = dx / d * 10; o.kz = dz / d * 10; damage(S, o, 12 * dt, c, 0, 0); o.flash = 0; } }
    }
    if (c.rain > 0) {
      c.rain -= dt; let n = dt * 34; const list = [];
      while (n > 0) {
        if (Math.random() < n) {
          const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * 10;
          const p = { team: c.team, by: c, x: c.x + Math.cos(a) * r, y: rand(11, 15), z: c.z + Math.sin(a) * r, vx: 0, vy: -26, vz: 0, dmg: 9, pr: 1.2, pa: 1.2, rain: true };
          S.sprays.push(p); list.push(r2(p.x), r2(p.z), r2(p.y));
        }
        n -= 1;
      }
      if (list.length) ev(S, "spr", c.team, 1, list);
    }
    if (c.swordRain > 0) {
      c.swordRain -= dt; c.swordAcc += dt;
      while (c.swordAcc > .13) {
        c.swordAcc -= .13;
        const fs = foesOf(S, c).filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < 11);
        let x, z;
        if (fs.length && Math.random() < .65) { const o = fs[Math.random() * fs.length | 0]; x = o.x + rand(-1.3, 1.3); z = o.z + rand(-1.3, 1.3); }
        else { const a = rand(0, 6.28), r = rand(1.5, 9); x = c.x + Math.cos(a) * r; z = c.z + Math.sin(a) * r; }
        const a = rand(0, 6.28);
        S.fallers.push({ kind: "sword", team: c.team, by: c, x, z, y: 15, vy: -44, delay: 0, a });
        ev(S, "fall", c.team, 0, r2(x), r2(z), r2(a));
      }
    }
    const own = ownerAt(S, c.x, c.z) === c.team;
    c.ink = Math.min(100, c.ink + dt * (own ? (ml > .08 ? 14 : 30) : 4));
    if (own && c.hurtT > 1.5) c.hp = Math.min(c.max, c.hp + dt * 14);
  }

  for (const d of S.delayed) { d.t -= dt; if (d.t <= 0) { d.done = true; d.fn(); } }
  S.delayed = S.delayed.filter((d) => !d.done);
  for (const b of S.balls) {
    b.t += dt; const k = Math.min(1, b.t / b.T);
    b.x = b.sx + (b.tx - b.sx) * k; b.z = b.sz + (b.tz - b.sz) * k;
    if (k >= 1) {
      b.done = true; const R = b.big ? 4.3 : 3.2;
      paint(S, b.x, b.z, R, b.team, b.by); burst(S, b.x, .5, b.z, b.team, 16, 6);
      for (const o of foesOf(S, b.by)) { const d = Math.hypot(o.x - b.x, o.z - b.z); if (d < R * .85) damage(S, o, 48 * (1 - d / (R * 1.1)) + 8, b.by, (o.x - b.x) / (d || 1) * 8, (o.z - b.z) / (d || 1) * 8); }
      sfx(S, "splash", b.x, b.z);
    }
  }
  S.balls = S.balls.filter((b) => !b.done);
  for (const s of S.slashes) {
    s.x += s.vx * dt; s.z += s.vz * dt; s.life -= dt;
    paint(S, s.x, s.z, s.big ? 1.4 : .95, s.team, s.by);
    for (const o of foesOf(S, s.by)) if (!s.hit.has(o) && Math.hypot(o.x - s.x, o.z - s.z) < 1.5) { s.hit.add(o); damage(S, o, 26, s.by, s.vx * .25, s.vz * .25); burst(S, o.x, 1, o.z, s.team, 6, 4); }
    for (const so of S.solids) if (so.r > 1 && !so.pond && Math.hypot(s.x - so.x, s.z - so.z) < so.r) { s.life = 0; burst(S, s.x, 1, s.z, s.team, 8, 4); }
  }
  S.slashes = S.slashes.filter((s) => s.life > 0);
  for (const p of S.sprays) {
    if (!p.rain) p.vy -= 20 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (!p.rain && p.y < 2.6) for (const o of foesOf(S, p.by)) if (Math.hypot(o.x - p.x, o.z - p.z) < p.pr) { damage(S, o, p.dmg, p.by, p.vx * .12, p.vz * .12); p.done = true; break; }
    if (p.y <= .05) {
      p.done = true; paint(S, p.x, p.z, p.pa, p.team, p.by);
      if (p.rain) for (const o of foesOf(S, p.by)) if (Math.hypot(o.x - p.x, o.z - p.z) < p.pr) damage(S, o, p.dmg, p.by, 0, 0);
    }
  }
  S.sprays = S.sprays.filter((p) => !p.done);
  if (S.sprays.length > 600) S.sprays.splice(0, S.sprays.length - 600);
  for (const f of S.fallers) {
    if (f.delay > 0) { f.delay -= dt; continue; }
    f.vy += (f.kind === "seal" ? -70 : 0) * dt; f.y += f.vy * dt;
    if (f.y <= (f.kind === "seal" ? .8 : 1.2)) {
      f.done = true;
      if (f.kind === "sword") {
        paint(S, f.x, f.z, 2.1, f.team, f.by); burst(S, f.x, .4, f.z, f.team, 8, 4);
        for (const o of foesOf(S, f.by)) { const d = Math.hypot(o.x - f.x, o.z - f.z); if (d < 2.1) damage(S, o, 30, f.by, (o.x - f.x) / (d || 1) * 6, (o.z - f.z) / (d || 1) * 6); }
        if (Math.random() < .35) sfx(S, "splash", f.x, f.z, .5);
      } else {
        paintRect(S, f.x, f.z, 4.6, f.a, f.team, f.by); burst(S, f.x, .5, f.z, f.team, 46, 10);
        for (const o of foesOf(S, f.by)) if (inRect(o.x, o.z, f.x, f.z, 5, f.a)) damage(S, o, 85, f.by, (o.x - f.x) * 1.5, (o.z - f.z) * 1.5, 1.3);
        ev(S, "stamp", f.team, r2(f.x), r2(f.z), r2(f.a), 9.2);
        sfx(S, "ko", f.x, f.z); ev(S, "shakeAt", r2(f.x), r2(f.z), .6);
      }
    }
  }
  S.fallers = S.fallers.filter((f) => !f.done);
  for (const d of S.drops) {
    d.vy -= 26 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    if (d.y <= .05) { d.done = true; if (Math.random() < .6) paint(S, d.x, d.z, rand(.3, .6), d.team, null); }
  }
  S.drops = S.drops.filter((d) => !d.done);
  for (const w of S.waves) {
    w.t += dt; const k = Math.min(1, w.t / w.dur), r = w.R * (1 - Math.pow(1 - k, 3));
    paint(S, w.x, w.z, r, w.team, w.by);
    for (const o of foesOf(S, w.by)) if (!w.hit.has(o)) { const d = Math.hypot(o.x - w.x, o.z - w.z); if (d < r) { w.hit.add(o); damage(S, o, w.dmg, w.by, (o.x - w.x) / (d || 1) * w.kb, (o.z - w.z) / (d || 1) * w.kb); } }
  }
  S.waves = S.waves.filter((w) => w.t < w.dur);
}

function endRound(S) {
  S.state = "end"; S.over = true; S.endAt = S.t + 1.8;
  S.pct = []; for (let t = 1; t <= S.n; t++) S.pct.push(S.counts[t] / S.total * 100);
  const order = S.pct.map((v, i) => [v, i + 1]).sort((x, y) => y[0] - x[0]);
  S.win = order[0][0] - order[1][0] < .05 ? 0 : order[0][1];
  announce(S, S.win ? TEAM_WIN[S.win] : "平手", 1.6);
  ev(S, "gong");
}

// 給客戶端的角色狀態：[x, z, face, hp, ink, ult, dead, flags, anim, animProgress, moving, 已處理到的輸入序號]
export function charState(c) {
  let fl = 0;
  if (c.inv > 0) fl |= F.inv; if (c.stun > 0) fl |= F.stun; if (c.shield > 0) fl |= F.shield; if (c.rain > 0) fl |= F.rain;
  if (c.dash > 0) fl |= F.dash; if (c.buff.big) fl |= F.big; if (c.buff.fast) fl |= F.fast; if (c.flash > 0) fl |= F.flash;
  if (c.cdS > 0) fl |= F.cdS; if (c.bot) fl |= F.bot; if (c.swordRain > 0) fl |= F.sword;
  const a = c.anim ? "_psu".indexOf(c.anim.k) : 0;
  return [r2(c.x), r2(c.z), r2(c.face), Math.round(c.hp), Math.round(c.ink), Math.floor(c.ult), r2(c.dead), fl, a, c.anim ? r2(c.anim.t / c.anim.d) : 0, r2(c.moving), c.ack || 0];
}
