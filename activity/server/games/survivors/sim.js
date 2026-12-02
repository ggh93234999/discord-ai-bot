// 水墨倖存者：伺服器端模擬（20Hz，權威）。怪物用 typed array + 空間格子，1000 隻怪一個 tick 約 1ms。
import { AW, AH, WIN_AT, WEAPONS, PASSIVES, CHARS, ET, EV, WLIST, PLIST, ARCANA, EVENTS, needXp, orbitSwords } from "../../../shared/svdata.js";

export const DT = 0.05;
export const MAXE = 1400;
const MAXG = 600, MAXPJ = 500, MAXZ = 130, CELL = 64, GW = Math.ceil(AW / CELL), GH = Math.ceil(AH / CELL);
const DIFF = { easy: { hp: 0.5, sp: 0.85, n: 0.6, dmg: 0.5, rv: 2, drop: 3 }, normal: { hp: 1, sp: 1, n: 1, dmg: 1, rv: 1, drop: 1 }, hard: { hp: 1.35, sp: 1.25, n: 1.25, dmg: 1, rv: 1, drop: 1 } };
const rnd = Math.random, PI2 = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function create(seats, diffName = "normal") {
  const S = {
    t: 0, tick: 0, lv: 1, xp: 0, pend: 0, choosing: false, xpk: 1, over: false, win: false, endAt: 0, diffName, diff: DIFF[diffName] || DIFF.normal,
    ps: [],
    stun: new Float32Array(MAXE), slow: new Float32Array(MAXE), ex: new Float32Array(MAXE), ey: new Float32Array(MAXE), evx: new Float32Array(MAXE), evy: new Float32Array(MAXE),
    ehp: new Float32Array(MAXE), emax: new Float32Array(MAXE), ef: new Float32Array(MAXE), ez: new Float32Array(MAXE),
    et1: new Float32Array(MAXE), et2: new Float32Array(MAXE), eorb: new Float32Array(MAXE * 4),
    et: new Uint8Array(MAXE), ea: new Uint8Array(MAXE), efree: [], ehw: 0, en: 0,
    next: new Int32Array(MAXE), head: new Int32Array(GW * GH), qs: new Int32Array(MAXE),
    pj: [], eb: [], zones: [], rings: [], pk: [], ev: [], bosses: [],
    gx: new Float32Array(MAXG), gy: new Float32Array(MAXG), gv: new Uint16Array(MAXG), gs: new Int8Array(MAXG).fill(-1), gn: 0,
    nextElite: 70, nextSwarm: 40, bossIdx: 0, kills: 0, arcPend: 0, evt: null, nextEvt: 100,
  };
  for (const s of seats) { const p = newPlayer(s.seat, s.name, s.ch); p.rv = S.diff.rv; S.ps.push(p); }
  S.xpk = 1 + 0.3 * (S.ps.length - 1);
  return S;
}

function newPlayer(seat, name, ch) {
  const c = CHARS[ch] || CHARS[0];
  const p = {
    seat, name, ch, x: AW / 2 + (seat - 1.5) * 60, y: AH / 2, dx: 0, dy: 0, fx: 1, fy: 0, ack: 0,
    hp: 1, maxhp: 0, down: false, left: false, rev: 0, inv: 0, hurt: 0, lv: 1, xp: 0, pend: 0, choices: null, ctime: 0,
    lb: { dmg: 0, cd: 0, area: 0, spd: 0, hp: 0 }, arc: [], arT: 0, rageT: 0, rv: 1, rr: 3, sk: 2, bn: 2, ban: [], combo: 0, comboT: 0, comboHi: 0, still: 0, med: false, kills: 0, dmg: 0, w: [{ id: c.w, lv: 1, cd: 0.3, evo: false, acc: 0 }], pa: {}, dirty: true,
  };
  recalc(p);
  p.hp = p.maxhp; p.sh = p.shMax; p.shT = 0; p.buffT = 0; p.trT = 0;
  return p;
}

function recalc(p) {
  const c = CHARS[p.ch], g = (k) => p.pa[k] || 0;
  const t = c.tal || {}, L = p.lb || { dmg: 0, cd: 0, area: 0, spd: 0, hp: 0 }, A = (k) => (p.arc || []).includes(k);
  p.mdmgB = 1 + 0.1 * g("pw") + (t.dmg || 0) + 0.05 * L.dmg; p.mdmg = p.mdmgB; p.marea = 1 + 0.1 * g("pa") + (t.area || 0) + 0.05 * L.area + (A("wx") ? 0.25 : 0); p.mcd = Math.max(0.3, 1 - 0.08 * g("pc") - (t.cd || 0) - 0.03 * L.cd - (A("sm") ? 0.15 : 0));
  p.spd = c.sp * (1 + 0.08 * g("ps") + 0.04 * g("fb") + (t.spd || 0) + 0.03 * L.spd) * (A("sd") ? 1.2 : 1); p.armB = (1 - 0.08 * g("pd") - (t.arm || 0)) * (A("jz") ? 0.8 : 1); p.arm = p.armB; p.mag = 70 * (1 + 0.3 * g("pm") + (t.mag || 0)) * (A("sd") ? 1.5 : 1);
  const mh = Math.round(c.hp * (1 + 0.15 * g("ph") + 0.08 * L.hp) * (A("tm") ? 1.3 : 1));
  if (p.maxhp && mh > p.maxhp) p.hp += mh - p.maxhp;
  p.maxhp = mh; p.regen = 0.25 * g("ph") + (t.regen || 0);
  p.xpm = A("jl") ? 1.25 : 1;
  p.crit = 0.1 + 0.05 * g("cr") + (A("pj") ? 0.15 : 0); p.critd = 1.8 + 0.2 * g("cd") + (A("pj") ? 0.5 : 0); p.klife = (A("xy") ? 0.5 : 0) + 0.25 * g("jh") + (c.core && c.core.k === "blood" ? 0.35 + 0.3 * g("xn") + 0.6 * g("sj") : 0); p.fyx = Math.floor(g("fy") / 2) + (g("fy") ? 1 : 0);
  p.core = (c.core && c.core.k) || ""; p.cmax = 30 + 5 * g("jy"); p.cdur = 3 + 0.4 * g("jy"); p.cper = 0.01 + 0.003 * g("jy");
  p.shMax = 3 + g("sd"); p.shRegen = 6 - 0.8 * g("sd"); p.swd = 1 + 0.12 * g("gg"); p.jqx = 0.15 * g("jq");
  p.nmx = 1 + 0.15 * g("nm"); p.bfx = 1 + 0.12 * g("bf"); p.trLife = 2.4 + 0.5 * g("fb");
  p.dodge = 0.2 + 0.06 * g("qs"); p.ddx = 1 + 0.12 * g("dd"); p.lfx = Math.floor(g("lf") / 2) + (g("lf") ? 1 : 0);
  p.xnx = 1 + 0.2 * g("xn"); p.yhx = 1 + 0.12 * g("yh");
  p.medB = 0.3 + 0.1 * g("md"); p.medArm = 0.08 * g("dh"); p.medHeal = 0.005 * g("dh");
}

// 斷線的人回來：接回原本的角色
export function rejoin(S, seat) {
  const p = S.ps.find((q) => q.seat === seat);
  if (!p) return null;
  if (p.left) { p.left = false; if (p.leftUp) { p.down = false; p.inv = 3; p.rev = 0; } p.leftUp = false; p.dx = p.dy = 0; }
  p.dirty = true;
  return p;
}
// 遊戲開始後才加入：新角色出現在隊友身邊，自動補上之前錯過的升級
export function addLate(S, seat, name, ch) {
  if (S.ps.some((q) => q.seat === seat)) return null;
  const p = newPlayer(seat, name, ch), mate = S.ps.find((q) => !q.down && !q.left) || S.ps[0];
  if (mate) { p.x = clamp(mate.x + (Math.random() - 0.5) * 80, 16, AW - 16); p.y = clamp(mate.y + (Math.random() - 0.5) * 80, 16, AH - 16); }
  p.rv = S.diff.rv; p.lv = S.lv; p.late = S.lv - 1;
  for (let k = 1; k < S.lv; k++) {                                  // 錯過的每一級自動挑：優先升級手上的武器，其次被動
    genChoices(p);
    const want = k % 3 === 0 ? "p" : "w";
    const c = p.choices.find((o) => o.k === want && o.lv > 1) || p.choices.find((o) => o.k === want) || p.choices[0];
    applyChoice(p, c); recalc(p);
  }
  p.choices = null; recalc(p); p.hp = p.maxhp; p.inv = 3;
  S.ps.push(p); S.ps.sort((a, b) => a.seat - b.seat);
  S.xpk = 1 + 0.3 * (S.ps.filter((q) => !q.left).length - 1);
  if (S.choosing) { if (S.arcRound) genArc(p); else genChoices(p); }
  p.dirty = true;
  return p;
}

// ------------------------------------------------------------------ 空間格子
const cellOf = (x, y) => clamp((y / CELL) | 0, 0, GH - 1) * GW + clamp((x / CELL) | 0, 0, GW - 1);
function buildGrid(S) {
  S.head.fill(-1);
  for (let i = 0; i < S.ehw; i++) if (S.ea[i]) { const c = cellOf(S.ex[i], S.ey[i]); S.next[i] = S.head[c]; S.head[c] = i; }
}
// 圓形範圍內的怪（圓心距 ≤ 半徑 + 怪的半徑），結果放進 S.qs，回傳數量
function queryR(S, x, y, rad) {
  const q = S.qs; let n = 0;
  const x0 = Math.max(0, ((x - rad - 64) / CELL) | 0), x1 = Math.min(GW - 1, ((x + rad + 64) / CELL) | 0);
  const y0 = Math.max(0, ((y - rad - 64) / CELL) | 0), y1 = Math.min(GH - 1, ((y + rad + 64) / CELL) | 0);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    for (let i = S.head[cy * GW + cx]; i >= 0; i = S.next[i]) {
      if (!S.ea[i]) continue;
      const dx = S.ex[i] - x, dy = S.ey[i] - y, rr = rad + ET[S.et[i]].r;
      if (dx * dx + dy * dy <= rr * rr) q[n++] = i;
    }
  }
  return n;
}
function nearest(S, x, y, maxR) {
  let best = -1, bd = maxR * maxR;
  const x0 = Math.max(0, ((x - maxR) / CELL) | 0), x1 = Math.min(GW - 1, ((x + maxR) / CELL) | 0);
  const y0 = Math.max(0, ((y - maxR) / CELL) | 0), y1 = Math.min(GH - 1, ((y + maxR) / CELL) | 0);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    for (let i = S.head[cy * GW + cx]; i >= 0; i = S.next[i]) {
      if (!S.ea[i]) continue;
      const dx = S.ex[i] - x, dy = S.ey[i] - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

// 朝向型武器自動瞄最近的敵人，沒有敵人才朝移動方向
function aimAng(S, p) {
  const i = nearest(S, p.x, p.y, 560);
  return i >= 0 ? Math.atan2(S.ey[i] - p.y, S.ex[i] - p.x) : Math.atan2(p.fy, p.fx);
}

// ------------------------------------------------------------------ 敵人
function hpScale(S, type) {
  const n = S.ps.filter((p) => !p.left).length || 1, T = ET[type];
  if (T.boss) return S.diff.hp * (1 + 0.4 * (n - 1));
  const mn = S.t / 60;
  return (1 + mn * 0.14 + mn * mn * 0.012) * S.diff.hp * (1 + 0.18 * (n - 1)) * (T.elite ? 1.4 : 1);
}
function spawnE(S, type, x, y) {
  const i = S.efree.length ? S.efree.pop() : S.ehw < MAXE ? S.ehw++ : -1;
  if (i < 0) return -1;
  S.stun[i] = 0; S.slow[i] = 0; S.ex[i] = x; S.ey[i] = y; S.evx[i] = 0; S.evy[i] = 0; S.et[i] = type; S.ea[i] = 1; S.ef[i] = 0;
  S.ehp[i] = S.emax[i] = ET[type].hp * hpScale(S, type);
  S.ez[i] = rnd() * PI2; S.et1[i] = 2 + rnd() * 2; S.et2[i] = 1 + rnd() * 2;
  for (let k = 0; k < 4; k++) S.eorb[i * 4 + k] = -9;
  S.en++;
  if (ET[type].boss) S.bosses.push(i);
  return i;
}
function ringPos(p, rmin, rmax) {
  const a = rnd() * PI2, r = rmin + rnd() * (rmax - rmin);
  return [clamp(p.x + Math.cos(a) * r, 30, AW - 30), clamp(p.y + Math.sin(a) * r, 30, AH - 30)];
}
// 各階段的怪種權重：{怪種編號: 權重}，編號見 shared/svdata.js 的 ET
const PHASES = [
  [90, { 0: 70, 1: 30 }],
  [200, { 0: 25, 1: 18, 2: 20, 3: 12, 9: 13, 13: 12 }],
  [330, { 0: 10, 1: 10, 2: 12, 3: 10, 4: 8, 9: 9, 10: 9, 11: 8, 13: 6, 14: 8, 18: 5, 12: 5 }],
  [480, { 1: 5, 2: 9, 3: 7, 4: 10, 9: 5, 10: 8, 11: 6, 12: 9, 14: 10, 15: 8, 16: 8, 18: 8, 13: 4 }],
  [700, { 2: 5, 3: 5, 4: 9, 10: 7, 11: 5, 12: 9, 14: 11, 15: 12, 16: 9, 17: 9, 18: 10, 9: 4 }],
  [1e9, { 4: 8, 12: 9, 14: 12, 15: 14, 16: 10, 17: 13, 18: 12, 10: 8, 11: 5, 2: 3, 3: 3 }],
];
function pickType(t) {
  const w = Object.entries(PHASES.find((p) => t < p[0])[1]);
  let r = rnd() * w.reduce((a, b) => a + b[1], 0);
  for (const [k, v] of w) { r -= v; if (r < 0) return +k; }
  return 0;
}
function eliteType(t) { const pool = t < 300 ? [5] : t < 600 ? [5, 5, 19] : [5, 19, 20]; return pool[(rnd() * pool.length) | 0]; }
function pushEv(S, kind, x, y, val, force) {
  if (!force && S.ev.length >= 110) return;
  if (S.ev.length >= 250) return;
  S.ev.push([kind, x, y, val | 0]);
}

function director(S) {
  const alive = S.ps.filter((p) => !p.down && !p.left);
  if (!alive.length) return;
  const n = S.ps.filter((p) => !p.left).length;
  const BT = [300, 600, 900];
  if (S.bossIdx < 3 && S.t >= BT[S.bossIdx]) {
    const p = alive[(rnd() * alive.length) | 0], [x, y] = ringPos(p, 520, 600), ty = 6 + S.bossIdx;
    if (spawnE(S, ty, x, y) >= 0) { pushEv(S, EV.BOSS, x, y, ty, true); S.bossIdx++; }
  }
  if (S.t >= S.nextElite) {
    S.nextElite += 70;
    for (let k = 0; k < n; k++) { const [x, y] = ringPos(alive[(rnd() * alive.length) | 0], 520, 680); spawnE(S, eliteType(S.t), x, y); }
  }
  if (S.t >= S.nextSwarm) {
    S.nextSwarm += 55;
    const p = alive[(rnd() * alive.length) | 0], cnt = 36 + 12 * n;
    for (let k = 0; k < cnt; k++) { const a = (PI2 * k) / cnt; spawnE(S, 1, clamp(p.x + Math.cos(a) * 600, 30, AW - 30), clamp(p.y + Math.sin(a) * 600, 30, AH - 30)); }
    pushEv(S, EV.SWARM, p.x, p.y, 0, true);
  }
  // 隨機事件：約每 2 分鐘一次，避開 Boss 登場前後 25 秒
  if (S.evt && S.t >= S.evt.end) S.evt = null;
  if (S.t >= S.nextEvt) {
    S.nextEvt += 105 + rnd() * 30;
    const nearBoss = [300, 600, 900].some((b) => Math.abs(S.t - b) < 25);
    if (!nearBoss && !S.evt) startEvent(S, alive);
  }
  const fog = S.evt && S.evt.id === 1 ? 1.5 : 1;
  const want = Math.min(1000, (8 + 0.07 * S.t + 0.0011 * S.t * S.t) * (0.65 + 0.35 * n) * S.diff.n * fog);
  let k = Math.min(18, Math.ceil((want - S.en) * 0.2));
  while (k-- > 0) { const [x, y] = ringPos(alive[(rnd() * alive.length) | 0], fog > 1 ? 380 : 520, fog > 1 ? 520 : 700); if (spawnE(S, pickType(S.t), x, y) < 0) break; }
}

function startEvent(S, alive) {
  const pool = S.t < 200 ? [0, 2, 3] : [0, 1, 2, 3, 4];
  let id = pool[(rnd() * pool.length) | 0];
  if (id === S.lastEvt) id = pool[(pool.indexOf(id) + 1) % pool.length];
  S.lastEvt = id;
  const E = EVENTS[id], p = alive[(rnd() * alive.length) | 0];
  S.evt = E.dur ? { id, end: S.t + E.dur } : null;
  if (id === 2) {                                                   // 精英護送隊：每人一隻精英，外圍一圈小怪
    const n = S.ps.filter((q) => !q.left).length, [cx, cy] = ringPos(p, 560, 640);
    for (let k = 0; k < n + 1; k++) spawnE(S, eliteType(S.t + 120), clamp(cx + (k - n / 2) * 50, 30, AW - 30), cy);
    for (let k = 0; k < 14; k++) { const a = (PI2 * k) / 14; spawnE(S, pickType(S.t), clamp(cx + Math.cos(a) * 110, 30, AW - 30), clamp(cy + Math.sin(a) * 110, 30, AH - 30)); }
  } else if (id === 3) {                                            // 限時寶箱：放在離玩家 450～600 的地方
    const [x, y] = ringPos(p, 450, 600);
    S.pk.push({ x, y, type: 1, life: E.dur });
  }
  pushEv(S, EV.EVENT, p.x, p.y, id, true);
}

function stepEnemies(S, dt) {
  const alive = S.ps.filter((p) => !p.down && !p.left);
  for (let i = 0; i < S.ehw; i++) {
    if (!S.ea[i]) continue;
    const T = ET[S.et[i]], x = S.ex[i], y = S.ey[i];
    if (S.ef[i] > 0) S.ef[i] -= dt;
    let vx = 0, vy = 0;
    if (alive.length) {
      let bd = 1e12, bp = null;
      for (const p of alive) { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; bp = p; } }
      const d = Math.sqrt(bd) || 1;
      if (d > 1300 && !T.boss) {                                   // 離太遠的怪：丟回玩家附近，保持壓力
        const [nx, ny] = ringPos(bp, 560, 640); S.ex[i] = nx; S.ey[i] = ny; continue;
      }
      const ev = S.evt ? (S.evt.id === 0 ? 0.6 : S.evt.id === 4 ? 1.3 : 1) : 1;
      const sp = T.sp * S.diff.sp * ev * (T.boss ? 1 : 1 + Math.min(0.5, (S.t / WIN_AT) * 0.4));
      const ux = (bp.x - x) / d, uy = (bp.y - y) / d;
      vx = ux * sp; vy = uy * sp;
      if (T.zig) { const z = Math.sin(S.t * 3 + S.ez[i]) * 0.7; vx += -uy * sp * z; vy += ux * sp * z; }
    }
    if (S.stun[i] > 0) { S.stun[i] -= dt; vx = 0; vy = 0; }
    else if (S.slow[i] > 0) { S.slow[i] -= dt; vx *= 0.45; vy *= 0.45; }
    // 分開重疊的怪（只看同格和鄰格最多 8 隻）
    let sx = 0, sy = 0;
    if (!T.fly) {
      const cx = clamp((x / CELL) | 0, 0, GW - 1), cy = clamp((y / CELL) | 0, 0, GH - 1);
      let cnt = 0;
      for (let gy = Math.max(0, cy - 1); gy <= Math.min(GH - 1, cy + 1) && cnt < 8; gy++) for (let gx = Math.max(0, cx - 1); gx <= Math.min(GW - 1, cx + 1) && cnt < 8; gx++) {
        for (let j = S.head[gy * GW + gx]; j >= 0 && cnt < 8; j = S.next[j]) {
          if (j === i || !S.ea[j]) continue;
          const dx = x - S.ex[j], dy = y - S.ey[j], m = T.r + ET[S.et[j]].r, d2 = dx * dx + dy * dy;
          if (d2 < m * m * 0.7 && d2 > 0.01) { const d = Math.sqrt(d2); const f = ((m - d) / m) * 90; sx += (dx / d) * f; sy += (dy / d) * f; cnt++; }
        }
      }
    }
    S.ex[i] = clamp(x + (vx + S.evx[i] + sx) * dt, 10, AW - 10);
    S.ey[i] = clamp(y + (vy + S.evy[i] + sy) * dt, 10, AH - 10);
    const dec = Math.exp(-dt * 7);
    S.evx[i] *= dec; S.evy[i] *= dec;
  }
}

// 玩家被碰到：同一瞬間只算最痛的那隻
function contactDamage(S) {
  for (const p of S.ps) {
    if (p.down || p.left || p.inv > 0) continue;
    const n = queryR(S, p.x, p.y, 14);
    let best = 0;
    for (let k = 0; k < n; k++) { const d = ET[S.et[S.qs[k]]].d; if (d > best) best = d; }
    if (best) hurtPlayer(S, p, best * (1 + S.t / 900 * 0.6));
  }
}
function hurtPlayer(S, p, d) {
  if (p.inv > 0 || p.down) return;
  if (p.core === "dodge" && rnd() < p.dodge) {
    p.inv = 0.4;
    pushEv(S, EV.FX, p.x, p.y, packFx(6, Math.atan2(p.fy, p.fx), 1), true);
    const kl = (p.w.find((w) => w.id === "kn") || { lv: 1 }).lv;
    for (let k = 0; k < 8; k++) addPj(S, p, (PI2 * k) / 8 + rnd() * 0.3, 640, (9 + 3 * kl) * p.mdmg * p.ddx, 0, 2, 0.8);
    return;
  }
  if (p.core === "shield" && p.sh > 0) {
    p.sh--; p.inv = 0.6; p.dirty = true; if (p.jqx) p.buffT = 3;
    if (S.rings.length < 30) S.rings.push({ x: p.x, y: p.y, t: 0, dur: 0.4, max: 150 * p.marea, dmg: (14 + 2.5 * S.lv) * p.mdmg, p, hit: new Set() });
    pushEv(S, EV.FX, p.x, p.y, packFx(4, 0, 8), true);
    return;
  }
  p.hp -= d * p.arm * S.diff.dmg; p.inv = 0.7; p.hurt = 0.25;
  if (p.hp <= 0 && p.rv > 0) {                                   // 復活：原地起身、震開周圍的怪、短暫無敵
    p.rv--; p.hp = p.maxhp * 0.5; p.inv = 2.5; p.dirty = true;
    aoe(S, p, p.x, p.y, 280, (30 + S.lv) * p.mdmg, 420, 3, 1.5);
    pushEv(S, EV.REVIVE, p.x, p.y, p.seat | 16, true);
    return;
  }
  if (p.hp <= 0) { p.hp = 0; p.down = true; p.rev = 0; pushEv(S, EV.DOWN, p.x, p.y, p.seat, true); }
}

// ------------------------------------------------------------------ 傷害、擊殺、掉落
function hit(S, i, dmg, p, kx, ky, kb) {
  if (!S.ea[i]) return;
  const T = ET[S.et[i]];
  const crit = rnd() < p.crit;
  if (crit) dmg *= p.critd;
  S.ehp[i] -= dmg; S.ef[i] = 0.1; p.dmg += dmg;
  if (kb && !T.boss) { S.evx[i] += kx * kb; S.evy[i] += ky * kb; }
  pushEv(S, EV.HIT, S.ex[i], S.ey[i] - T.r, Math.min(32000, Math.round(dmg)) | (crit ? 0x8000 : 0));
  if (S.ehp[i] <= 0) killE(S, i, p);
}
function killE(S, i, p) {
  const type = S.et[i], T = ET[type], x = S.ex[i], y = S.ey[i];
  S.ea[i] = 0; S.efree.push(i); S.en--; p.kills++; S.kills++;
  if (p.klife && !p.down) p.hp = Math.min(p.maxhp, p.hp + p.klife);
  if (p.core === "combo" && !p.down) {
    p.combo = Math.min(p.cmax, p.combo + 1); p.comboT = p.cdur;
    for (const th of [10, 20, 30, 40]) if (p.combo >= th && p.comboHi < th && th <= p.cmax) {
      p.comboHi = th;
      if (S.rings.length < 30) S.rings.push({ x: p.x, y: p.y, t: 0, dur: 0.5, max: (170 + th * 3) * p.marea, dmg: (22 + th) * p.mdmg, p, hit: new Set() });
      pushEv(S, EV.FX, p.x, p.y, packFx(4, 0, Math.min(15, Math.round((170 + th * 3) * p.marea / 16) - 1)), true);
    }
    p.dirty = true;
  }
  pushEv(S, EV.DIE, x, y, type);
  if (T.boss) {
    S.bosses.splice(S.bosses.indexOf(i), 1);
    S.pk.push({ x, y, type: 1, life: 1e9 });
    if (type === 8) { S.win = true; S.over = true; S.endAt = S.t + 2.5; }
    else S.arcPend++;                                              // 前兩隻 Boss：全隊各選一卷秘卷
    addXp(S, null, 40 + type * 20 * Math.max(1, S.ps.filter((q) => !q.left).length) * 0.6);
    return;
  }
  if (T.elite) { S.pk.push({ x, y, type: 1, life: 1e9 }); if (rnd() < 0.3) dropItem(S, x + 24, y); }
  else {
    const r = rnd();
    // 補品、磁鐵的掉率隨時間遞減：開局約原本的一半，每 90 秒減半，後期壓到原本的 1/100
    const f = Math.max(0.01, 0.5 * Math.pow(0.5, S.t / 90)) * S.diff.drop;
    if (r < 0.006 * f) S.pk.push({ x, y, type: 0, life: 60 });
    else if (r < 0.0095 * f) S.pk.push({ x, y, type: 2, life: 60 });
    else if (r > 1 - 0.0012) dropItem(S, x, y);
  }
  dropGem(S, x, y, T.xp, p);
}
// 特殊拾取物：清屏符(3)、定身鐘(4)、戰意丹(5)，同一種場上最多 1 個
function dropItem(S, x, y) {
  const free = [3, 4, 5].filter((t) => !S.pk.some((o) => o.type === t));
  if (!free.length) return;
  S.pk.push({ x, y, type: free[(rnd() * free.length) | 0], life: 45 });
}
function dropGem(S, x, y, v, p) {
  if (S.gn >= MAXG) { addXp(S, p, v); return; }
  const k = S.gn++;
  S.gx[k] = x + (rnd() - 0.5) * 14; S.gy[k] = y + (rnd() - 0.5) * 14; S.gv[k] = v; S.gs[k] = -1;
}
const needT = (S) => Math.round(needXp(S.lv) * S.xpk);
export { needT };
function addXp(S, p, v) {
  S.xp += v;
  while (S.xp >= needT(S)) {
    S.xp -= needT(S); S.lv++; S.pend++;
    for (const q of S.ps) if (!q.left) { q.lv = S.lv; if (!q.down) q.hp = Math.min(q.maxhp, q.hp + q.maxhp * 0.02); }
    pushEv(S, EV.LEVEL, p ? p.x : 0, p ? p.y : 0, p ? p.seat : 0, true);
  }
  nextRound(S);
  for (const q of S.ps) q.dirty = true;
}
function nextRound(S) {
  if (S.choosing || S.over) return;
  if (S.arcPend > 0) { S.arcPend--; S.choosing = true; S.arcRound = true; for (const q of S.ps) if (!q.left) { genArc(q); q.dx = q.dy = 0; } return; }
  S.arcRound = false;
  if (S.pend > 0) startRound(S);
}
function genArc(p) {
  const ids = Object.keys(ARCANA).filter((k) => !p.arc.includes(k)), out = [];
  while (out.length < 3 && ids.length) out.push({ k: "ar", id: ids.splice((rnd() * ids.length) | 0, 1)[0] });
  p.choices = out.length ? out : [{ k: "heal" }]; p.ctime = 30; p.dirty = true;
}
function startRound(S) {
  S.pend--; S.choosing = true;
  for (const q of S.ps) if (!q.left) { genChoices(q); q.dx = q.dy = 0; }
}
function checkRound(S) {
  if (!S.choosing) return;
  if (S.ps.some((q) => !q.left && q.choices)) return;
  S.choosing = false;
  nextRound(S);
  for (const q of S.ps) q.dirty = true;
}
const LIMIT_BREAK = true;                                       // 滿級後的「凝練」獎勵
function genChoices(p) {
  const wp = [], pp = [], wn = p.w.length, pn = Object.keys(p.pa).length, bn = p.ban || [];
  for (const w of p.w) if (w.lv < 8 && !bn.includes(w.id)) wp.push({ k: "w", id: w.id, lv: w.lv + 1 });
  if (wn < 5) for (const id of CHARS[p.ch].wp) if (!p.w.some((w) => w.id === id) && !bn.includes(id)) wp.push({ k: "w", id, lv: 1 });
  for (const id of CHARS[p.ch].pp) { if (bn.includes(id)) continue; const l = p.pa[id] || 0; if (l > 0 && l < 5) pp.push({ k: "p", id, lv: l + 1 }); else if (l === 0 && pn < 6) pp.push({ k: "p", id, lv: 1 }); }
  if (LIMIT_BREAK && !wp.length && !pp.length) {                               // 武器與被動都練滿了：改成「凝練」（無上限的數值強化）
    const ids = ["dmg", "cd", "area", "spd", "hp"], o2 = [];
    while (o2.length < 4) o2.push({ k: "lb", id: ids.splice((rnd() * ids.length) | 0, 1)[0] });
    p.choices = o2; p.ctime = 25; p.dirty = true; return;
  }
  const take = (a) => a.splice((rnd() * a.length) | 0, 1)[0];
  const out = [];
  // 每次最多 4 個選項：武器、被動各至少 1 個（有的話），其餘隨機補
  if (wp.length) out.push(take(wp));
  if (pp.length) out.push(take(pp));
  const pool = wp.concat(pp);
  while (out.length < 4 && pool.length) out.push(take(pool));
  if (!out.length) out.push({ k: "heal" });
  p.choices = out; p.ctime = 25; p.dirty = true;
}
// 升級時的重抽／跳過／封印
export function choiceOp(S, p, op, i) {
  if (!p.choices) return;
  const arc = p.choices[0] && p.choices[0].k === "ar";
  if (op === "reroll" && p.rr > 0) { p.rr--; if (arc) genArc(p); else genChoices(p); }
  else if (op === "ban" && arc) return;
  else if (op === "ban" && p.bn > 0) {
    const c = p.choices[i];
    if (c && (c.k === "w" || c.k === "p")) { p.bn--; (p.ban = p.ban || []).push(c.id); genChoices(p); }
  } else if (op === "skip" && p.sk > 0) { p.sk--; p.choices = null; p.dirty = true; checkRound(S); }
}
export function pick(S, p, i) {
  if (!p.choices) return;
  const c = p.choices[i] || p.choices[0];
  applyChoice(p, c);
  p.choices = null;
  recalc(p);
  p.dirty = true;
  checkRound(S);
}
function applyChoice(p, c) {
  if (c.k === "w") { const w = p.w.find((x) => x.id === c.id); if (w) w.lv = c.lv; else p.w.push({ id: c.id, lv: 1, cd: 0.3, evo: false, acc: 0 }); }
  else if (c.k === "p") p.pa[c.id] = c.lv;
  else if (c.k === "ar") { if (!p.arc.includes(c.id)) p.arc.push(c.id); if (c.id === "tm") p.rv++; }
  else if (c.k === "lb") { p.lb[c.id]++; if (c.id === "hp") { const o = p.maxhp; recalc(p); p.hp += p.maxhp - o; } }
  else p.hp = Math.min(p.maxhp, p.hp + p.maxhp * 0.3);
}

// ------------------------------------------------------------------ 武器
function stepWeapons(S, p, dt0) {
  const dt = p.med ? dt0 * 1.35 : dt0, md0 = p.mdmg;
  for (const w of p.w) {
    const lv = w.lv, evo = w.evo;
    p.mdmg = md0 * wmult(p, w.id);
    switch (w.id) {
      case "sw": {
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 720);
        if (t < 0) { w.cd = 0.15; break; }
        w.cd = (evo ? 0.65 : Math.max(0.5, 1.2 - 0.06 * lv)) * p.mcd;
        const n = evo ? 9 : 1 + Math.floor(lv / 2), base = Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x);
        for (let k = 0; k < n; k++) {
          const a = base + (k - (n - 1) / 2) * 0.13 + (evo ? (rnd() - 0.5) * 0.3 : 0);
          addPj(S, p, a, 540, (14 + 4 * lv) * p.mdmg * (evo ? 1.5 : 1), (evo ? 4 : 0) + 1 + Math.floor(lv / 3), evo ? 1 : 0, 1.3);
        }
        break;
      }
      case "kn": {
        if ((w.cd -= dt) > 0) break;
        w.cd = (evo ? 0.6 : Math.max(0.45, 1 - 0.05 * lv)) * p.mcd;
        const n = evo ? 14 : 3 + Math.floor((lv - 1) / 2), base = aimAng(S, p), dm = (10 + 3.5 * lv) * p.mdmg * (evo ? 1.4 : 1), pr = evo ? 3 : lv >= 7 ? 3 : lv >= 5 ? 2 : lv >= 3 ? 1 : 0;
        if (evo) for (let k = 0; k < n; k++) addPj(S, p, (PI2 * k) / n + w.acc, 680, dm, pr, 3, 0.9);
        else for (let k = 0; k < n; k++) addPj(S, p, base + (k - (n - 1) / 2) * (0.7 / Math.max(1, n - 1)), 680, dm, pr, 2, 0.9);
        w.acc += 0.2;
        break;
      }
      case "th": {
        if ((w.cd -= dt) > 0) break;
        const cnt = queryR(S, p.x, p.y, 540);
        if (!cnt) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.0 : Math.max(1.0, 2.0 - 0.1 * lv)) * p.mcd;
        const n = 1 + Math.floor(lv / 2) + (evo ? 3 : 0), picks = [];
        for (let k = 0; k < n; k++) { const e = S.qs[(rnd() * Math.min(cnt, 60)) | 0]; picks.push([S.ex[e], S.ey[e]]); }
        const rad = (52 + 4 * lv) * p.marea * (evo ? 1.5 : 1), dm = (30 + 9 * lv) * p.mdmg * (evo ? 1.6 : 1);
        for (const [x, y] of picks) {
          pushEv(S, EV.THUNDER, x, y, Math.round(rad), true);
          const m = queryR(S, x, y, rad);
          for (let k = 0; k < m; k++) { const e = S.qs[k]; const dx = S.ex[e] - x, dy = S.ey[e] - y, d = Math.hypot(dx, dy) || 1; hit(S, e, dm, p, dx / d, dy / d, 120); }
        }
        break;
      }
      case "fi": {
        if ((w.cd -= dt) > 0) break;
        w.cd = (evo ? 1.6 : Math.max(1.4, 2.5 - 0.1 * lv)) * p.mcd;
        const n = 1 + Math.floor(lv / 3) + (evo ? 2 : 0), cnt = queryR(S, p.x, p.y, 480), spots = [];
        for (let k = 0; k < n; k++) {
          if (cnt) { const e = S.qs[(rnd() * Math.min(cnt, 60)) | 0]; spots.push([S.ex[e], S.ey[e]]); } else { const a = rnd() * PI2; spots.push([p.x + Math.cos(a) * 150, p.y + Math.sin(a) * 150]); }
        }
        for (const [x, y] of spots) {
          if (S.zones.length >= MAXZ) S.zones.shift();
          S.zones.push({ x, y, r: (60 + 5 * lv) * p.marea * (evo ? 1.6 : 1), life: evo ? 6 : 3.2, max: evo ? 6 : 3.2, tick: 0, dmg: (7 + 3 * lv) * p.mdmg * (evo ? 1.8 : 1), p, kind: evo ? 1 : 0 });
        }
        break;
      }
      case "ink": {
        if (evo) {
          if ((w.acc += dt) >= 0.35) {
            w.acc = 0;
            const rad = 215 * p.marea, m = queryR(S, p.x, p.y, rad), dm = (16 + 5 * lv) * p.mdmg;
            for (let k = 0; k < m; k++) { const e = S.qs[k]; const dx = S.ex[e] - p.x, dy = S.ey[e] - p.y, d = Math.hypot(dx, dy) || 1; hit(S, e, dm, p, dx / d, dy / d, 40); }
          }
        } else if ((w.cd -= dt) <= 0) {
          w.cd = Math.max(1.3, 2.4 - 0.1 * lv) * p.mcd;
          if (S.rings.length < 30) S.rings.push({ x: p.x, y: p.y, t: 0, dur: 0.65, max: (150 + 16 * lv) * p.marea, dmg: (18 + 6.5 * lv) * p.mdmg, p, hit: new Set() });
        }
        break;
      }
      case "sl": {                                                 // 劍客：劍氣斬
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 380);
        if (t < 0) { w.cd = 0.15; break; }
        w.cd = (evo ? 0.8 : Math.max(0.7, 1.4 - 0.09 * lv)) * p.mcd;
        const a = Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x), R = (118 + 9 * lv) * p.marea * (evo ? 1.4 : 1), dm = (22 + 7 * lv) * p.mdmg * (evo ? 1.5 : 1);
        slash(S, p, a, R, evo ? 1.15 : 0.85, dm);
        if (lv >= 4 || evo) slash(S, p, a + Math.PI, R * 0.8, evo ? 1.15 : 0.85, dm * 0.7);
        if (evo) addPj(S, p, a, 560, dm * 0.8, 99, 4, 0.8);
        break;
      }
      case "bm": {                                                 // 劍客：回旋劍
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 520);
        if (t < 0) { w.cd = 0.2; break; }
        w.cd = (evo ? 1.4 : Math.max(1.2, 2.2 - 0.12 * lv)) * p.mcd;
        const n = evo ? 3 : lv >= 3 ? 2 : 1, base = Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x);
        for (let k = 0; k < n; k++) {
          addPj(S, p, base + (k - (n - 1) / 2) * 0.5, 480, (16 + 5 * lv) * p.mdmg * (evo ? 1.5 : 1), 99, 5, 4);
          const b = S.pj[S.pj.length - 1]; if (b && b.p === p) b.boom = { out: 0.45 + 0.025 * lv + (evo ? 0.15 : 0), back: false };
        }
        break;
      }
      case "qk": {                                                 // 劍客：鎮嶽劍
        if ((w.cd -= dt) > 0) break;
        const R = (105 + 8 * lv) * p.marea * (evo ? 1.3 : 1);
        if (!queryR(S, p.x, p.y, R * 1.2)) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.8 : Math.max(2.2, 3.6 - 0.15 * lv)) * p.mcd;
        const dm = (30 + 10 * lv) * p.mdmg * (evo ? 1.5 : 1);
        quake(S, p, R, dm);
        if ((lv >= 3 || evo) && S.rings.length < 30) S.rings.push({ x: p.x, y: p.y, t: 0, dur: 0.45, max: R * 1.7, dmg: dm * 0.6, p, hit: new Set() });
        if (evo && S.rings.length < 30) { S.rings.push({ x: p.x, y: p.y, t: -0.35, dur: 0.45, max: R * 2.1, dmg: dm * 0.7, p, hit: new Set() }); S.rings.push({ x: p.x, y: p.y, t: -0.7, dur: 0.45, max: R * 2.5, dmg: dm * 0.8, p, hit: new Set() }); }
        break;
      }
      case "jz": {                                                 // 劍客：劍冢
        if ((w.cd -= dt) > 0) break;
        w.cd = (evo ? 2.8 : Math.max(3.4, 5 - 0.15 * lv)) * p.mcd;
        const n = (evo ? 8 : 2 + Math.floor((lv + 1) / 2)), r = (50 + 4 * lv) * p.marea * (evo ? 1.3 : 1), life = (evo ? 7 : 4.5 + 0.2 * lv);
        for (let k = 0; k < n; k++) {
          if (S.zones.length >= MAXZ) S.zones.shift();
          const [x, y] = ringPos(p, 80, 280);
          S.zones.push({ x, y, r, life, max: life, tick: 0, dmg: (9 + 3 * lv) * p.mdmg * (evo ? 1.6 : 1), p, kind: 2 });
        }
        break;
      }
      case "fz": {                                                 // 道士：符陣（回血＋傷害）
        if ((w.cd -= dt) > 0) break;
        w.cd = (evo ? 4.5 : Math.max(5.5, 8 - 0.2 * lv)) * p.mcd;
        for (let k = S.zones.length - 1; k >= 0; k--) if (S.zones[k].kind === 3 && S.zones[k].p === p) S.zones.splice(k, 1);
        const life = (evo ? 11 : 8 + (lv >= 6 ? 2 : 0));
        S.zones.push({ x: p.x, y: p.y, r: (95 + 7 * lv) * p.marea * (evo ? 1.5 : 1), life, max: life, tick: 0, dmg: (6 + 2.5 * lv) * p.mdmg * (evo ? 1.8 : 1), p, kind: 3, heal: (0.005 + 0.0008 * lv) * (evo ? 1.8 : 1) });
        break;
      }
      case "fl": {                                                 // 道士：追魂符
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 460)) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.0 : Math.max(0.9, 1.5 - 0.07 * lv)) * p.mcd;
        const n = 2 + Math.floor(lv / 2) + (evo ? 4 : 0) + p.fyx, base = aimAng(S, p);
        for (let k = 0; k < n; k++) {
          addPj(S, p, base + (rnd() - 0.5) * 2.4, 380, (12 + 4 * lv) * p.mdmg * (evo ? 1.4 : 1), evo ? 2 : lv >= 6 ? 1 : 0, 7, 3);
          const b = S.pj[S.pj.length - 1]; if (b && b.p === p) { b.home = true; b.tg = -1; b.tgT = 0; }
        }
        break;
      }
      case "zl": {                                                 // 道士：鎮妖鈴
        if ((w.cd -= dt) > 0) break;
        const R = (170 + 12 * lv) * p.marea * (evo ? 1.4 : 1);
        if (queryR(S, p.x, p.y, R * 0.7) < 1) { w.cd = 0.3; break; }
        w.cd = (evo ? 3.2 : Math.max(4, 6.5 - 0.25 * lv)) * p.mcd;
        bell(S, p, R, (24 + 8 * lv) * p.mdmg * (evo ? 1.5 : 1), evo ? 2.2 : 0.9 + 0.12 * lv);
        if (evo && S.rings.length < 30) S.rings.push({ x: p.x, y: p.y, t: -0.4, dur: 0.5, max: R * 1.3, dmg: (24 + 8 * lv) * p.mdmg * 0.7, p, hit: new Set() });
        break;
      }
      case "wl": {                                                 // 道士：連環雷
        if ((w.cd -= dt) > 0) break;
        let cur = nearest(S, p.x, p.y, 500);
        if (cur < 0) { w.cd = 0.25; break; }
        w.cd = (evo ? 1.4 : Math.max(1.6, 2.6 - 0.12 * lv)) * p.mcd;
        const hops = 3 + Math.floor(lv / 2) + (evo ? 4 : 0) + p.fyx, seen = [], dm = (20 + 7 * lv) * p.mdmg;
        for (let h = 0; h < hops && cur >= 0; h++) {
          seen.push(cur);
          const x = S.ex[cur], y = S.ey[cur], d = dm * Math.pow(0.92, h);
          pushEv(S, EV.THUNDER, x, y, evo ? 56 : 34, true);
          hit(S, cur, d, p, 0, 0, 0);
          if (evo) { const m = queryR(S, x, y, 56); for (let k = 0; k < m; k++) { const e = S.qs[k]; if (e !== cur) hit(S, e, d * 0.5, p, 0, 0, 40); } }
          const m = queryR(S, x, y, 230); let nx = -1, bd = 1e12;
          for (let k = 0; k < m; k++) { const e = S.qs[k]; if (seen.includes(e) || !S.ea[e]) continue; const dd = (S.ex[e] - x) ** 2 + (S.ey[e] - y) ** 2; if (dd < bd) { bd = dd; nx = e; } }
          cur = nx;
        }
        break;
      }
      case "jl": {                                                 // 劍修：劍浪
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 560);
        if (t < 0) { w.cd = 0.2; break; }
        w.cd = (evo ? 1.6 : Math.max(1.8, 3.0 - 0.15 * lv)) * p.mcd;
        const n = evo ? 5 : lv >= 5 ? 3 : lv >= 3 ? 2 : 1, base = Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x);
        for (let k = 0; k < n; k++) { addPj(S, p, base + (k - (n - 1) / 2) * 0.3, 300, (18 + 6 * lv) * p.mdmg * (evo ? 1.5 : 1), 99, 12, 1.7); const b = S.pj[S.pj.length - 1]; if (b && b.p === p) b.rad = 30 + 3 * lv; }
        break;
      }
      case "jr": {                                                 // 劍修：劍雨
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 540)) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.4 : Math.max(1.8, 3 - 0.12 * lv)) * p.mcd;
        const n = 3 + Math.floor(lv / 2) + (evo ? 4 : 0), R = (46 + 3 * lv) * p.marea * (evo ? 1.4 : 1), dm = (20 + 7 * lv) * p.mdmg * (evo ? 1.4 : 1);
        for (let k = 0; k < n; k++) { const e = rndEnemy(S, p, 540); if (e < 0) break; aoe(S, p, S.ex[e], S.ey[e], R, dm, 90, 5); }
        break;
      }
      case "jm": {                                                 // 劍修：劍鳴
        if ((w.cd -= dt) > 0) break;
        const R = (150 + 10 * lv) * p.marea * (evo ? 1.4 : 1);
        if (!queryR(S, p.x, p.y, R * 0.8)) { w.cd = 0.4; break; }
        w.cd = (evo ? 2.5 : Math.max(3.5, 5.5 - 0.2 * lv)) * p.mcd;
        aoe(S, p, p.x, p.y, R, (18 + 6 * lv) * p.mdmg * (evo ? 1.5 : 1), 200, 4);
        if (p.core === "shield" && p.sh < p.shMax) { p.sh = Math.min(p.shMax, p.sh + (evo ? 2 : 1)); p.dirty = true; }
        break;
      }
      case "gc": {                                                 // 劍修：天劍
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 500);
        if (t < 0) { w.cd = 0.25; break; }
        w.cd = (evo ? 2.6 : Math.max(4, 6.5 - 0.25 * lv)) * p.mcd;
        const R = (80 + 6 * lv) * p.marea * (evo ? 1.3 : 1), dm = (60 + 20 * lv) * p.mdmg * (evo ? 1.6 : 1), x = S.ex[t], y = S.ey[t];
        aoe(S, p, x, y, R, dm, 220, 5);
        if (evo) for (let k = 0; k < 2; k++) { const a = rnd() * PI2; aoe(S, p, x + Math.cos(a) * R * 1.2, y + Math.sin(a) * R * 1.2, R, dm * 0.8, 220, 5); }
        break;
      }
      case "pm": {                                                 // 墨客：潑墨
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 520)) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.6 : Math.max(2, 3.2 - 0.12 * lv)) * p.mcd;
        const n = 1 + Math.floor(lv / 3) + (evo ? 2 : 0);
        for (let k = 0; k < n; k++) {
          const e = rndEnemy(S, p, 520); if (e < 0) break;
          if (S.zones.length >= MAXZ) S.zones.shift();
          const life = evo ? 6 : 3.5 + (lv >= 6 ? 1 : 0);
          S.zones.push({ x: S.ex[e], y: S.ey[e], r: (55 + 4 * lv) * p.marea * (evo ? 1.5 : 1), life, max: life, tick: 0, dmg: (6 + 2.5 * lv) * p.mdmg * (evo ? 1.6 : 1), p, kind: 5, slow: true });
        }
        break;
      }
      case "ml": {                                                 // 墨客：墨龍
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 520)) { w.cd = 0.3; break; }
        w.cd = (evo ? 2.0 : Math.max(2.6, 4.2 - 0.15 * lv)) * p.mcd;
        const n = 1 + (lv >= 4 ? 1 : 0) + (evo ? 1 : 0), base = aimAng(S, p);
        for (let k = 0; k < n; k++) {
          addPj(S, p, base + (k - (n - 1) / 2) * 0.9, 320, (22 + 7 * lv) * p.mdmg * (evo ? 1.4 : 1), evo ? 99 : 3 + Math.floor(lv / 2), 8, 3.4);
          const b = S.pj[S.pj.length - 1]; if (b && b.p === p) { b.home = true; b.tg = -1; b.tgT = 0; b.rad = 20; b.turn = 4.5; }
        }
        break;
      }
      case "bs": {                                                 // 墨客：驚鴻筆
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 460);
        if (t < 0) { w.cd = 0.2; break; }
        w.cd = (evo ? 1.2 : Math.max(1.4, 2.4 - 0.1 * lv)) * p.mcd;
        const base = Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x), L = (300 + 20 * lv) * p.marea * (evo ? 1.3 : 1), W = (30 + (lv >= 3 ? 8 : 0) + (lv >= 5 ? 6 : 0)) * (evo ? 1.5 : 1), dm = (20 + 7 * lv) * p.mdmg * (evo ? 1.4 : 1);
        for (const da of evo ? [-0.55, 0, 0.55] : [0]) brush(S, p, base + da, L, W, dm);
        break;
      }
      case "yt": {                                                 // 墨客：硯台
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 500);
        if (t < 0) { w.cd = 0.25; break; }
        w.cd = (evo ? 3.5 : Math.max(4.5, 7 - 0.25 * lv)) * p.mcd;
        aoe(S, p, S.ex[t], S.ey[t], (70 + 5 * lv) * p.marea * (evo ? 1.4 : 1), (40 + 13 * lv) * p.mdmg * (evo ? 1.5 : 1), 160, 2, evo ? 2.2 : 0.8 + 0.1 * lv);
        break;
      }
      case "lh": {                                                 // 俠女：梨花針
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 300)) { w.cd = 0.25; break; }
        w.cd = (evo ? 0.9 : Math.max(1.1, 1.8 - 0.08 * lv)) * p.mcd;
        const n = 6 + lv + (evo ? 10 : 0) + p.lfx * 2, base = aimAng(S, p);
        for (let k = 0; k < n; k++) addPj(S, p, base + (rnd() - 0.5) * 1.0, 640 + rnd() * 120, (8 + 3 * lv) * p.mdmg * (evo ? 1.3 : 1), 0, 2, 0.4);
        break;
      }
      case "dw": {                                                 // 俠女：毒霧
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 500)) { w.cd = 0.3; break; }
        w.cd = (evo ? 3 : Math.max(4, 6.5 - 0.25 * lv)) * p.mcd;
        const n = evo ? 3 : 1;
        for (let k = 0; k < n; k++) {
          const e = rndEnemy(S, p, 500); if (e < 0) break;
          if (S.zones.length >= MAXZ) S.zones.shift();
          const life = evo ? 6 : 5;
          S.zones.push({ x: S.ex[e], y: S.ey[e], r: (70 + 5 * lv) * p.marea * (evo ? 1.4 : 1), life, max: life, tick: 0, dmg: (5 + 2 * lv) * p.mdmg * (evo ? 1.6 : 1), p, kind: 6, slow: true });
        }
        break;
      }
      case "lx": {                                                 // 俠女：流星鏢
        if ((w.cd -= dt) > 0) break;
        const t = nearest(S, p.x, p.y, 520);
        if (t < 0) { w.cd = 0.2; break; }
        w.cd = (evo ? 1.0 : Math.max(1.2, 2.0 - 0.1 * lv)) * p.mcd;
        const bn = 3 + Math.floor(lv / 2) + (evo ? 4 : 0);
        addPj(S, p, Math.atan2(S.ey[t] - p.y, S.ex[t] - p.x), 520, (13 + 4 * lv) * p.mdmg * (evo ? 1.4 : 1), bn, 11, 3.2);
        const b = S.pj[S.pj.length - 1]; if (b && b.p === p) { b.home = true; b.excl = true; b.tg = -1; b.tgT = 0; b.rad = 13; b.turn = 14; b.vmax = evo ? 700 : 600; }
        break;
      }
      case "fe": {                                                 // 俠女：飛燕
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 480)) { w.cd = 0.25; break; }
        w.cd = (evo ? 0.7 : Math.max(0.9, 1.4 - 0.06 * lv)) * p.mcd;
        const n = 2 + Math.floor(lv / 3) + (evo ? 3 : 0) + p.lfx, base = aimAng(S, p);
        for (let k = 0; k < n; k++) {
          addPj(S, p, base + (rnd() - 0.5) * 1.8, 520, (9 + 3 * lv) * p.mdmg * (evo ? 1.3 : 1), evo ? 1 : 0, 9, 2.4);
          const b = S.pj[S.pj.length - 1]; if (b && b.p === p) { b.home = true; b.tg = -1; b.tgT = 0; b.turn = 9; b.vmax = 620; }
        }
        break;
      }
      case "gh": {                                                 // 巫祝：鬼火
        if ((w.cd -= dt) > 0) break;
        if (!queryR(S, p.x, p.y, 460)) { w.cd = 0.3; break; }
        w.cd = (evo ? 1.4 : Math.max(1.6, 2.6 - 0.1 * lv)) * p.mcd;
        const n = 2 + Math.floor(lv / 2) + (evo ? 3 : 0), base = aimAng(S, p);
        for (let k = 0; k < n; k++) {
          addPj(S, p, base + (rnd() - 0.5) * 2.6, 260, (11 + 4 * lv) * p.mdmg * (evo ? 1.4 : 1), (evo ? 3 : 1) + (lv >= 5 ? 1 : 0), 10, 3.5);
          const b = S.pj[S.pj.length - 1]; if (b && b.p === p) { b.home = true; b.tg = -1; b.tgT = 0; b.turn = 4; b.vmax = 340; b.rad = 14; }
        }
        break;
      }
      case "by": {                                                 // 巫祝：爆炎
        if ((w.cd -= dt) > 0) break;
        const e = rndEnemy(S, p, 520);
        if (e < 0) { w.cd = 0.3; break; }
        w.cd = (evo ? 2.4 : Math.max(3, 5 - 0.2 * lv)) * p.mcd;
        const x = S.ex[e], y = S.ey[e], R = (75 + 5 * lv) * p.marea * (evo ? 1.4 : 1);
        aoe(S, p, x, y, R, (35 + 11 * lv) * p.mdmg * (evo ? 1.5 : 1), 160, 8);
        if (S.zones.length >= MAXZ) S.zones.shift();
        S.zones.push({ x, y, r: R * 0.8, life: evo ? 5 : 3, max: evo ? 5 : 3, tick: 0, dmg: (6 + 2 * lv) * p.mdmg * (evo ? 1.6 : 1), p, kind: evo ? 1 : 0 });
        break;
      }
      case "xj": {                                                 // 巫祝：獻祭
        if ((w.cd -= dt) > 0) break;
        const R = (190 + 12 * lv) * p.marea * (evo ? 1.3 : 1);
        if (p.hp < p.maxhp * 0.3 || !queryR(S, p.x, p.y, R * 0.6)) { w.cd = 0.4; break; }
        w.cd = (evo ? 5 : Math.max(6, 9 - 0.3 * lv)) * p.mcd;
        p.hp = Math.max(1, p.hp - p.maxhp * (evo ? 0.04 : 0.06));
        aoe(S, p, p.x, p.y, R, (60 + 20 * lv) * p.mdmg * (evo ? 1.6 : 1) * (1 + 0.6 * (1 - p.hp / p.maxhp)), 320, 8);
        break;
      }
      case "fs": {                                                 // 巫祝：焚身
        w.acc += dt;
        const gap = evo ? 0.35 : Math.max(0.35, 0.55 - 0.02 * lv);
        if (w.acc < gap) break;
        w.acc = 0;
        const R = (95 + 7 * lv) * p.marea * (evo ? 1.5 : 1), m = queryR(S, p.x, p.y, R), dm = (8 + 3 * lv) * p.mdmg * (evo ? 1.6 : 1);
        for (let k = 0; k < m; k++) hit(S, S.qs[k], dm, p, 0, 0, 0);
        break;
      }
      default: break;                                              // orb 在 stepOrbit
    }
  }
  p.mdmg = md0;
}
const FIRE = new Set(["fi", "gh", "by", "xj", "fs"]), SWORD = new Set(["sw", "orb", "jl", "jr", "jm", "gc", "sl", "bm", "qk", "jz"]), DART = new Set(["kn", "lh", "dw", "lx", "fe"]);
function wmult(p, id) {
  if (FIRE.has(id)) return p.yhx;
  if (SWORD.has(id)) return p.swd;
  if (DART.has(id)) return p.ddx;
  if (id === "pm") return p.nmx;
  if (id === "ml" || id === "bs") return p.bfx;
  return 1;
}
function rndEnemy(S, p, range) {
  const m = queryR(S, p.x, p.y, range);
  return m ? S.qs[(rnd() * Math.min(m, 60)) | 0] : -1;
}
function aoe(S, p, x, y, R, dm, kb, fx, stun) {
  pushEv(S, EV.FX, x, y, packFx(fx, 0, Math.min(15, Math.round(R / 16) - 1)), true);
  const m = queryR(S, x, y, R);
  for (let k = 0; k < m; k++) { const e = S.qs[k], dx = S.ex[e] - x, dy = S.ey[e] - y, d = Math.hypot(dx, dy) || 1; if (stun && !ET[S.et[e]].boss) S.stun[e] = Math.max(S.stun[e], stun); hit(S, e, dm, p, dx / d, dy / d, kb); }
}
function brush(S, p, a, L, W, dm) {
  pushEv(S, EV.FX, p.x, p.y, packFx(7, a, Math.min(15, Math.round(L / 40) - 1)), true);
  const ca = Math.cos(a), sa = Math.sin(a), m = queryR(S, p.x + ca * L / 2, p.y + sa * L / 2, L / 2 + W);
  for (let k = 0; k < m; k++) {
    const e = S.qs[k], dx = S.ex[e] - p.x, dy = S.ey[e] - p.y, along = dx * ca + dy * sa, perp = Math.abs(-dx * sa + dy * ca);
    if (along < -10 || along > L || perp > W + ET[S.et[e]].r) continue;
    hit(S, e, dm, p, ca, sa, 90);
  }
}
const packFx = (id, ang, size) => (id & 31) | ((Math.round(((ang % PI2) + PI2) % PI2 / PI2 * 127) & 127) << 5) | ((size & 15) << 12);
function slash(S, p, a, R, half, dm) {
  pushEv(S, EV.FX, p.x, p.y, packFx(1, a, Math.min(15, Math.round(R / 16) - 1)), true);
  const m = queryR(S, p.x, p.y, R);
  for (let k = 0; k < m; k++) {
    const e = S.qs[k], dx = S.ex[e] - p.x, dy = S.ey[e] - p.y;
    let da = Math.atan2(dy, dx) - a; da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
    if (da > half && Math.hypot(dx, dy) > 36) continue;
    const d = Math.hypot(dx, dy) || 1; hit(S, e, dm, p, dx / d, dy / d, 140);
  }
}
function quake(S, p, R, dm) {
  pushEv(S, EV.FX, p.x, p.y, packFx(2, 0, Math.min(15, Math.round(R / 16) - 1)), true);
  const m = queryR(S, p.x, p.y, R);
  for (let k = 0; k < m; k++) { const e = S.qs[k], dx = S.ex[e] - p.x, dy = S.ey[e] - p.y, d = Math.hypot(dx, dy) || 1; hit(S, e, dm, p, dx / d, dy / d, 320); }
}
function bell(S, p, R, dm, stun) {
  pushEv(S, EV.FX, p.x, p.y, packFx(3, 0, Math.min(15, Math.round(R / 16) - 1)), true);
  const m = queryR(S, p.x, p.y, R);
  for (let k = 0; k < m; k++) { const e = S.qs[k], dx = S.ex[e] - p.x, dy = S.ey[e] - p.y, d = Math.hypot(dx, dy) || 1; if (!ET[S.et[e]].boss) S.stun[e] = Math.max(S.stun[e], stun); hit(S, e, dm, p, dx / d, dy / d, 120); }
}
function addPj(S, p, a, sp, dmg, pierce, kind, life) {
  if (S.pj.length >= MAXPJ) return;
  S.pj.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, a, dmg, pierce, kind, life, p, hits: [] });
}
function stepOrbit(S, p) {
  const w = p.w.find((x) => x.id === "orb");
  if (!w) return;
  const sw = orbitSwords(w, S.t, p.x, p.y, p.marea), dm = (9 + 3 * w.lv) * p.mdmg * p.swd * (w.evo ? 1.4 : 1);
  for (const [sx, sy] of sw) {
    const m = queryR(S, sx, sy, 20);
    for (let k = 0; k < m; k++) {
      const e = S.qs[k], slot = e * 4 + p.seat;
      if (S.t - S.eorb[slot] < 0.45) continue;
      S.eorb[slot] = S.t;
      const dx = S.ex[e] - p.x, dy = S.ey[e] - p.y, d = Math.hypot(dx, dy) || 1;
      hit(S, e, dm, p, dx / d, dy / d, 60);
    }
  }
}
function stepProjectiles(S, dt) {
  for (let k = S.pj.length - 1; k >= 0; k--) {
    const b = S.pj[k];
    if (b.boom) {
      if (!b.boom.back && (b.boom.out -= dt) <= 0) { b.boom.back = true; b.hits.length = 0; }
      if (b.boom.back) { const dx = b.p.x - b.x, dy = b.p.y - b.y, d = Math.hypot(dx, dy) || 1; b.vx = (dx / d) * 520; b.vy = (dy / d) * 520; if (d < 28) { b.life = 0; } }
    }
    if (b.home) {
      if ((b.tgT -= dt) <= 0 || (b.tg >= 0 && !S.ea[b.tg])) {
        b.tgT = 0.25;
        if (b.excl) { b.tg = -1; const m = queryR(S, b.x, b.y, 340); let bd = 1e12; for (let j = 0; j < m; j++) { const e = S.qs[j]; if (b.hits.includes(e)) continue; const dd = (S.ex[e] - b.x) ** 2 + (S.ey[e] - b.y) ** 2; if (dd < bd) { bd = dd; b.tg = e; } } }
        else b.tg = nearest(S, b.x, b.y, 520);
      }
      if (b.tg >= 0) {
        const want = Math.atan2(S.ey[b.tg] - b.y, S.ex[b.tg] - b.x); let cur = Math.atan2(b.vy, b.vx), da = want - cur; da = Math.atan2(Math.sin(da), Math.cos(da));
        const vm = b.vmax || 520; cur += Math.max(-1, Math.min(1, da)) * (b.turn || 6.5) * dt * 2.4; const sp = Math.hypot(b.vx, b.vy) || 380; b.vx = Math.cos(cur) * Math.min(vm, sp + 260 * dt); b.vy = Math.sin(cur) * Math.min(vm, sp + 260 * dt);
      }
    }
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    let dead = b.life <= 0 || b.x < 0 || b.y < 0 || b.x > AW || b.y > AH;
    if (!dead) {
      const m = queryR(S, b.x, b.y, b.rad || (b.boom ? 16 : 9)), kx = b.vx / (Math.hypot(b.vx, b.vy) || 1), ky = b.vy / (Math.hypot(b.vx, b.vy) || 1);
      for (let j = 0; j < m && !dead; j++) {
        const e = S.qs[j];
        if (b.hits.includes(e)) continue;
        b.hits.push(e);
        hit(S, e, b.dmg, b.p, kx, ky, 50);
        if (b.excl) b.tgT = 0;
        if (--b.pierce < 0) dead = true;
      }
    }
    if (dead) { S.pj[k] = S.pj[S.pj.length - 1]; S.pj.pop(); }
  }
}
function stepZonesRings(S, dt) {
  for (let k = S.zones.length - 1; k >= 0; k--) {
    const z = S.zones[k];
    z.life -= dt; z.tick -= dt;
    if (z.tick <= 0) {
      z.tick = 0.4;
      const m = queryR(S, z.x, z.y, z.r);
      for (let j = 0; j < m; j++) { const e = S.qs[j]; if (z.slow && !ET[S.et[e]].boss) S.slow[e] = 0.5; hit(S, e, z.dmg, z.p, 0, 0, 0); }
      if (z.heal) for (const q of S.ps) if (!q.down && !q.left && (q.x - z.x) ** 2 + (q.y - z.y) ** 2 < z.r * z.r) q.hp = Math.min(q.maxhp, q.hp + q.maxhp * z.heal);
    }
    if (z.life <= 0) S.zones.splice(k, 1);
  }
  for (let k = S.rings.length - 1; k >= 0; k--) {
    const r = S.rings[k];
    r.t += dt;
    if (r.t < 0) continue;
    const R = r.max * Math.min(1, r.t / r.dur), m = queryR(S, r.x, r.y, R + 14);
    for (let j = 0; j < m; j++) {
      const e = S.qs[j];
      if (r.hit.has(e)) continue;
      const dx = S.ex[e] - r.x, dy = S.ey[e] - r.y, d = Math.hypot(dx, dy) || 1;
      if (d < R - 40) continue;
      r.hit.add(e);
      hit(S, e, r.dmg, r.p, dx / d, dy / d, 260);
    }
    if (r.t >= r.dur) S.rings.splice(k, 1);
  }
}

// ------------------------------------------------------------------ 王的攻擊、敵方彈幕
function stepBosses(S, dt) {
  const alive = S.ps.filter((p) => !p.down && !p.left);
  if (!alive.length) return;
  for (const i of S.bosses) {
    const type = S.et[i];
    S.et1[i] -= dt; S.et2[i] -= dt;
    if (S.et1[i] <= 0) {                                           // 一圈彈幕
      S.et1[i] = 4.2 - (type - 6) * 0.5;
      const n = 14 + (type - 6) * 4, off = rnd() * PI2;
      for (let k = 0; k < n && S.eb.length < 300; k++) { const a = off + (PI2 * k) / n; S.eb.push({ x: S.ex[i], y: S.ey[i], vx: Math.cos(a) * 150, vy: Math.sin(a) * 150, life: 8, d: 9 + (type - 6) * 2 }); }
    }
    if (type >= 7 && S.et2[i] <= 0) {                              // 瞄準玩家的一串
      S.et2[i] = 2.4;
      let bp = alive[0], bd = 1e12;
      for (const p of alive) { const d = (p.x - S.ex[i]) ** 2 + (p.y - S.ey[i]) ** 2; if (d < bd) { bd = d; bp = p; } }
      const base = Math.atan2(bp.y - S.ey[i], bp.x - S.ex[i]);
      for (let k = -2; k <= 2 && S.eb.length < 300; k++) { const a = base + k * 0.16; S.eb.push({ x: S.ex[i], y: S.ey[i], vx: Math.cos(a) * 230, vy: Math.sin(a) * 230, life: 6, d: 11 + (type - 6) * 3 }); }
    }
  }
}
// 會射擊的一般怪（邪教徒、雷公）：隔幾秒朝最近的玩家射一發
function stepShooters(S, dt) {
  const alive = S.ps.filter((p) => !p.down && !p.left);
  if (!alive.length) return;
  for (let i = 0; i < S.ehw; i++) {
    if (!S.ea[i] || !ET[S.et[i]].shoot || S.stun[i] > 0) continue;
    if ((S.et1[i] -= dt) > 0) continue;
    const T = ET[S.et[i]], x = S.ex[i], y = S.ey[i];
    let bp = null, bd = 560 * 560;
    for (const p of alive) { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; bp = p; } }
    S.et1[i] = (T.elite ? 2.6 : 3.4) + rnd() * 1.2;
    if (!bp || S.eb.length > 240) continue;
    const a = Math.atan2(bp.y - y, bp.x - x), n = T.elite ? 3 : 1;
    for (let k = 0; k < n; k++) { const aa = a + (k - (n - 1) / 2) * 0.22; S.eb.push({ x, y, vx: Math.cos(aa) * 200, vy: Math.sin(aa) * 200, life: 4, d: T.elite ? 12 : 6 }); }
  }
}
function stepBullets(S, dt) {
  for (let k = S.eb.length - 1; k >= 0; k--) {
    const b = S.eb[k];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    let dead = b.life <= 0 || b.x < 0 || b.y < 0 || b.x > AW || b.y > AH;
    if (!dead) for (const p of S.ps) {
      if (p.down || p.left || p.inv > 0) continue;
      if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 < 22 * 22) { hurtPlayer(S, p, b.d); dead = true; break; }
    }
    if (dead) { S.eb[k] = S.eb[S.eb.length - 1]; S.eb.pop(); }
  }
}

// ------------------------------------------------------------------ 寶石、拾取物
function stepGems(S, dt) {
  const alive = S.ps.filter((p) => !p.down && !p.left);
  if (!alive.length) return;
  for (let k = S.gn - 1; k >= 0; k--) {
    let tp = S.gs[k] >= 0 ? S.ps.find((p) => p.seat === S.gs[k] && !p.down && !p.left) : null;
    if (!tp) {
      S.gs[k] = -1;
      for (const p of alive) if ((p.x - S.gx[k]) ** 2 + (p.y - S.gy[k]) ** 2 < p.mag * p.mag) { tp = p; S.gs[k] = p.seat; break; }
    }
    if (!tp) continue;
    const dx = tp.x - S.gx[k], dy = tp.y - S.gy[k], d = Math.hypot(dx, dy) || 1, sp = 420 * dt;
    if (d < 18 + sp) {
      addXp(S, tp, S.gv[k] * (tp.xpm || 1));
      const l = --S.gn;
      S.gx[k] = S.gx[l]; S.gy[k] = S.gy[l]; S.gv[k] = S.gv[l]; S.gs[k] = S.gs[l];
    } else { S.gx[k] += (dx / d) * sp; S.gy[k] += (dy / d) * sp; }
  }
  for (let k = S.pk.length - 1; k >= 0; k--) {
    const o = S.pk[k];
    o.life -= dt;
    if (o.pull !== undefined) {                                  // 被磁鐵吸引的寶箱／補品：飛向吸它的人
      const q = S.ps.find((u) => u.seat === o.pull);
      if (q && !q.left && !q.down) { const dx = q.x - o.x, dy = q.y - o.y, d = Math.hypot(dx, dy) || 1, v = Math.min(d, 620 * dt); o.x += (dx / d) * v; o.y += (dy / d) * v; }
    }
    let got = null;
    for (const p of alive) if ((p.x - o.x) ** 2 + (p.y - o.y) ** 2 < 30 * 30) { got = p; break; }
    if (got) {
      if (o.type === 0) { got.hp = Math.min(got.maxhp, got.hp + got.maxhp * 0.2); pushEv(S, EV.HEAL, got.x, got.y, got.seat, true); }
      else if (o.type === 2) { for (let g = 0; g < S.gn; g++) S.gs[g] = got.seat; for (const o2 of S.pk) if (o2.type !== 2) o2.pull = got.seat; pushEv(S, EV.MAGNET, got.x, got.y, got.seat, true); }
      else if (o.type >= 3) useItem(S, got, o.type);
      else openChest(S, got);
      S.pk.splice(k, 1);
    } else if (o.life <= 0) S.pk.splice(k, 1);
  }
}
function useItem(S, p, type) {
  if (type === 3) {                                                // 清屏符：畫面內（約 900×560）的一般怪全滅，精英與 Boss 受重傷
    for (let i = 0; i < S.ehw; i++) {
      if (!S.ea[i] || Math.abs(S.ex[i] - p.x) > 900 || Math.abs(S.ey[i] - p.y) > 560) continue;
      const T = ET[S.et[i]];
      if (T.boss) hit(S, i, S.emax[i] * 0.08, p, 0, 0, 0); else if (T.elite) hit(S, i, S.emax[i] * 0.5, p, 0, 0, 0); else killE(S, i, p);
    }
  } else if (type === 4) {                                         // 定身鐘：全場定身
    for (let i = 0; i < S.ehw; i++) if (S.ea[i]) S.stun[i] = Math.max(S.stun[i], ET[S.et[i]].boss ? 2 : 6);
  } else if (type === 5) p.rageT = 12;
  pushEv(S, EV.ITEM, p.x, p.y, type * 8 + p.seat, true);
  p.dirty = true;
}
function openChest(S, p) {
  const w = p.w.find((x) => x.lv >= 8 && !x.evo && (p.pa[WEAPONS[x.id].pair] || 0) >= 1);
  if (w) { w.evo = true; pushEv(S, EV.EVOLVE, p.x, p.y, WLIST.indexOf(w.id) * 8 + p.seat, true); }
  else { p.hp = Math.min(p.maxhp, p.hp + p.maxhp * 0.25); addXp(S, p, Math.round(needT(S) * 0.3)); pushEv(S, EV.CHEST, p.x, p.y, p.seat, true); }
  p.dirty = true;
}

// ------------------------------------------------------------------ 玩家與整體
function stepPlayers(S, dt) {
  for (const p of S.ps) {
    if (p.left) { if (!p.down) p.leftUp = true; p.down = true; continue; }
    if (p.inv > 0) p.inv -= dt;
    if (p.hurt > 0) p.hurt -= dt;
    if (p.down) {                                                  // 倒地：隊友靠近扶起來
      const mate = S.ps.some((q) => q !== p && !q.down && !q.left && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 75 * 75);
      p.rev = mate ? p.rev + dt / 3 : Math.max(0, p.rev - dt / 6);
      if (p.rev >= 1) { p.down = false; p.hp = p.maxhp * 0.5; p.inv = 2.5; p.rev = 0; pushEv(S, EV.REVIVE, p.x, p.y, p.seat, true); }
      continue;
    }
    const l = Math.hypot(p.dx, p.dy);
    if (l > 0.05) {
      const ux = p.dx / l, uy = p.dy / l, sp = p.spd * Math.min(1, l);
      p.x = clamp(p.x + ux * sp * dt, 16, AW - 16); p.y = clamp(p.y + uy * sp * dt, 16, AH - 16);
      p.fx = ux; p.fy = uy;
    }
    if (p.regen > 0) p.hp = Math.min(p.maxhp, p.hp + p.regen * dt);
    let mul = 1;
    if (p.core === "combo") {
      if (p.combo > 0 && (p.comboT -= dt) <= 0) { p.combo = 0; p.comboHi = 0; p.dirty = true; }
      mul = 1 + p.combo * p.cper;
    } else if (p.core === "med") {
      if (l > 0.05) p.still = 0; else p.still += dt;
      const m = p.still >= 0.6;
      if (m !== p.med) { p.med = m; p.dirty = true; }
      mul = m ? 1 + p.medB : 1; p.arm = p.armB * (m ? 1 - p.medArm : 1);
      if (m && p.medHeal) p.hp = Math.min(p.maxhp, p.hp + p.maxhp * p.medHeal * dt);
    } else if (p.core === "blood") {
      mul = 1 + 0.6 * p.xnx * (1 - p.hp / p.maxhp);
    } else if (p.core === "shield") {
      if (p.sh < p.shMax && (p.shT += dt) >= p.shRegen) { p.shT = 0; p.sh++; p.dirty = true; }
    } else if (p.core === "trail" && l > 0.05) {
      if ((p.trT += dt) >= 0.2) {
        p.trT = 0;
        if (S.zones.length >= MAXZ) S.zones.shift();
        S.zones.push({ x: p.x - p.fx * 14, y: p.y - p.fy * 14 + 14, r: 30 * p.marea, life: p.trLife, max: 3.2, tick: 0, dmg: (7 + 0.5 * S.lv) * p.mdmg * p.nmx, p, kind: 4 });
      }
    }
    if (p.buffT > 0) { p.buffT -= dt; mul *= 1 + p.jqx; }
    if (p.rageT > 0) { p.rageT -= dt; mul *= 1.6; }
    if (p.arc.includes("yj") && (p.arT += dt) >= 4) { p.arT = 0; aoe(S, p, p.x, p.y, 190 * p.marea, (24 + 2.2 * S.lv) * p.mdmgB * mul, 220, 8); }
    p.mdmg = p.mdmgB * mul;
  }
}

export function step(S, inputs) {
  const dt = DT;
  if (S.over && (S.choosing || S.pend)) {                       // 已經分出勝負：不要再停在升級選擇，讓結算畫面準時出現
    S.choosing = false; S.pend = 0; for (const p of S.ps) p.choices = null;
  }
  if (S.choosing) {            // 升級選擇中：全隊暫停，時間不走
    S.tick++;
    for (const p of S.ps) { if (p.left) p.choices = null; else if (p.choices && (p.ctime -= dt) <= 0) pick(S, p, 0); }   // 25 秒沒選就自動選第一個
    checkRound(S);
    return;
  }
  S.t += dt; S.tick++;
  if (!S.over) {
    stepPlayers(S, dt);
    buildGrid(S);
    stepEnemies(S, dt);
    contactDamage(S);
    for (const p of S.ps) if (!p.down && !p.left) { stepWeapons(S, p, dt); stepOrbit(S, p); }
    stepProjectiles(S, dt);
    stepZonesRings(S, dt);
    stepBosses(S, dt);
    stepShooters(S, dt); stepBullets(S, dt);
    stepGems(S, dt);
    director(S);
    if (S.ps.every((p) => p.down || p.left)) { S.over = true; S.win = false; S.endAt = S.t + 2.5; }
  }
}
