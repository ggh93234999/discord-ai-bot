// 水墨倖存者：房間（一個 Discord Activity instance = 一個房間）、連線、快照。
// 流程：大廳（選角色／難度，任何人按開始）→ 遊戲中（20Hz）→ 結算 → 再來一局。最多 4 人，其餘旁觀。
// 伺服器 → 客戶端：遊戲快照用二進位（ArrayBuffer），其餘控制訊息用 JSON。
import * as SIM from "./sim.js";
import { CHARS, needXp } from "../../../shared/svdata.js";

const rooms = new Map();
const SEATS = 4;
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: "sv", ...o })); };
const q4 = (v) => Math.max(0, Math.min(65535, Math.round(v * 4)));

function getRoom(id) {
  if (!rooms.has(id)) rooms.set(id, { id, phase: "lobby", seats: Array(SEATS).fill(null), clients: new Set(), diff: "normal", sim: null, result: null, emptySince: null, perf: null });
  return rooms.get(id);
}
const seatOf = (r, ws) => r.seats.findIndex((s) => s && s.ws === ws);

function lobbyInfo(r) {
  return { a: "room", phase: r.phase, diff: r.diff, seats: r.seats.map((s) => (s ? { name: s.name, ch: s.ch } : null)), watchers: r.clients.size - r.seats.filter(Boolean).length };
}
function broadcastRoom(r) {
  for (const ws of r.clients) send(ws, { ...lobbyInfo(r), you: seatOf(r, ws) });
}

export function handleSv(ws, m) {
  if (m.a === "join") {
    if (ws.sv) return;
    const r = getRoom(String(m.room || "default").slice(0, 80));
    ws.sv = r; r.clients.add(ws); r.emptySince = null;
    const name = String(m.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 12) || String(ws.svAuthName || "").slice(0, 12);
    // 身分：有 Discord 登入就用使用者 id，否則用瀏覽器自己產生的 id；用來斷線重連接回原本的座位
    const key = ws.svUid ? "u:" + ws.svUid : m.cid ? "c:" + String(m.cid).slice(0, 40) : null;
    ws.svName = name; ws.svKey = key;
    const old = key ? r.seats.findIndex((s) => s && s.key === key) : -1;
    if (old >= 0) {
      const prev = r.seats[old].ws;
      r.seats[old].ws = ws;
      if (prev !== ws && prev.readyState === 1) send(prev, { a: "kicked" });
      if (r.phase === "play" && r.sim) { const p = SIM.rejoin(r.sim, old); if (p) sendMe(r, p); }
    } else {
      const i = r.phase === "lobby" ? r.seats.indexOf(null) : -1;
      if (i >= 0) r.seats[i] = { ws, key, name: name || `俠客${i + 1}`, ch: i % CHARS.length, dx: 0, dy: 0, seq: 0 };
    }
    broadcastRoom(r);
    if (r.phase === "play" && r.sim) send(ws, teamInfo(r.sim));
    if (r.phase === "over" && r.result) send(ws, r.result);
    return;
  }
  const r = ws.sv;
  if (!r) return;
  const seat = seatOf(r, ws);
  if (m.a === "in") {
    if (seat < 0 || r.phase !== "play" || !r.sim) return;
    const p = r.sim.ps.find((x) => x.seat === seat);
    if (!p) return;
    let x = Number(m.x) || 0, y = Number(m.y) || 0;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    p.dx = x; p.dy = y;
    p.ack = Number(m.s) & 0xffff;
  } else if (m.a === "auth") {                                  // 進來之後才用 Discord 登入：把座位綁到帳號上
    if (!ws.svUid) { send(ws, { a: "authed", ok: false }); return; }
    const key = "u:" + ws.svUid, nm = String(m.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 12) || String(ws.svAuthName || "").slice(0, 12);
    ws.svKey = key; if (nm) ws.svName = nm;
    if (seat >= 0) {
      const s = r.seats[seat]; s.key = key;
      if (nm) { s.name = nm; const p = r.sim && r.sim.ps.find((x) => x.seat === seat); if (p) p.name = nm; }
    }
    send(ws, { a: "authed", ok: true });
    broadcastRoom(r);
    if (r.phase === "play" && r.sim) { const info = teamInfo(r.sim); for (const w of r.clients) send(w, info); }
  } else if (m.a === "late") {                                  // 遊戲中途加入：有空位就以新角色加入
    if (seat >= 0 || r.phase !== "play" || !r.sim || r.sim.over) return;
    const c = Number(m.c), i = r.seats.indexOf(null);
    if (i < 0 || !Number.isInteger(c) || c < 0 || c >= CHARS.length) return;
    const name = ws.svName || `俠客${i + 1}`;
    r.seats[i] = { ws, key: ws.svKey, name, ch: c, dx: 0, dy: 0, seq: 0 };
    const p = SIM.addLate(r.sim, i, name, c);
    broadcastRoom(r);
    if (p) { sendMe(r, p); const info = teamInfo(r.sim); for (const w of r.clients) send(w, info); }
  } else if (m.a === "char") {
    if (seat < 0 || r.phase !== "lobby") return;
    const c = Number(m.c);
    if (Number.isInteger(c) && c >= 0 && c < CHARS.length) { r.seats[seat].ch = c; broadcastRoom(r); }
  } else if (m.a === "diff") {
    if (seat < 0 || r.phase !== "lobby" || !["easy", "normal", "hard"].includes(m.v)) return;
    r.diff = m.v; broadcastRoom(r);
  } else if (m.a === "start") {
    if (seat < 0 || r.phase !== "lobby") return;
    const list = r.seats.map((s, i) => (s ? { seat: i, name: s.name, ch: s.ch } : null)).filter(Boolean);
    r.sim = SIM.create(list, r.diff);
    r.phase = "play"; r.result = null; r.perf = { n: 0, sum: 0, max: 0, bytes: 0, t0: Date.now() };
    broadcastRoom(r);
  } else if (m.a === "pick") {
    if (seat < 0 || r.phase !== "play" || !r.sim) return;
    const p = r.sim.ps.find((x) => x.seat === seat);
    if (p && p.choices) { SIM.pick(r.sim, p, Math.max(0, Math.min(3, Number(m.i) | 0))); sendMe(r, p); }
  } else if (m.a === "cx") {
    if (seat < 0 || r.phase !== "play" || !r.sim) return;
    const p = r.sim.ps.find((x) => x.seat === seat);
    if (p && p.choices && ["reroll", "skip", "ban"].includes(m.op)) { SIM.choiceOp(r.sim, p, m.op, Math.max(0, Math.min(3, Number(m.i) | 0))); sendMe(r, p); }
  } else if (m.a === "again") {
    if (seat < 0 || r.phase !== "over") return;
    r.phase = "lobby"; r.sim = null; r.result = null;
    for (let i = 0; i < SEATS; i++) if (r.seats[i] && r.seats[i].ws.readyState !== 1) r.seats[i] = null;
    for (const w of r.clients) if (seatOf(r, w) < 0) { const k = r.seats.indexOf(null); if (k >= 0) r.seats[k] = { ws: w, key: w.svKey, name: w.svName || `俠客${k + 1}`, ch: k % CHARS.length }; }
    broadcastRoom(r);
  }
}

export function svClose(ws) {
  const r = ws.sv;
  if (!r) return;
  r.clients.delete(ws);
  const i = seatOf(r, ws);
  if (i >= 0) {
    r.seats[i] = r.phase === "lobby" ? null : r.seats[i];
    if (r.phase === "lobby") r.seats[i] = null;
    else if (r.sim) { const p = r.sim.ps.find((x) => x.seat === i); if (p) { p.leftUp = !p.down; p.left = true; p.down = true; p.dx = p.dy = 0; p.choices = null; } }
  }
  if (r.clients.size === 0) r.emptySince = Date.now();
  broadcastRoom(r);
}

// ------------------------------------------------------------------ 傳資料給客戶端
function coreInfo(p) {
  switch (p.core) {
    case "combo": return { k: "combo", v: p.combo, max: p.cmax, t: Math.max(0, p.comboT / p.cdur) };
    case "med": return { k: "med", v: p.med ? 1 : 0, max: 0, t: Math.min(1, p.still / 0.6) };
    case "shield": return { k: "shield", v: p.sh, max: p.shMax, t: p.sh < p.shMax ? p.shT / p.shRegen : 1 };
    case "blood": return { k: "blood", v: Math.round(p.mdmg / p.mdmgB * 100 - 100), max: 0, t: 1 - p.hp / p.maxhp };
    case "dodge": return { k: "dodge", v: Math.round(p.dodge * 100), max: 0, t: 0 };
    case "trail": return { k: "trail", v: 0, max: 0, t: 0 };
    default: return null;
  }
}
function sendMe(r, p) {
  const s = r.seats[p.seat];
  if (!s) return;
  const S = r.sim, waitN = S && S.choosing && !p.choices ? S.ps.filter((q) => !q.left && q.choices).length : 0;
  send(s.ws, { a: "me", lv: S ? S.lv : p.lv, xp: S ? S.xp : p.xp, need: S ? SIM.needT(S) : needXp(p.lv), pause: !!(S && S.choosing), waitN, spd: p.spd, area: p.marea,
    core: coreInfo(p), ar: p.arc, rage: p.rageT > 0 ? Math.ceil(p.rageT) : 0, late: p.late || 0, rv: p.rv, rr: p.rr, sk: p.sk, bn: p.bn, lbn: p.lb ? p.lb.dmg + p.lb.cd + p.lb.area + p.lb.spd + p.lb.hp : 0,
    choices: p.choices, ctime: p.choices ? Math.ceil(p.ctime) : 0, pend: (S ? S.pend : 0) + (p.choices ? 1 : 0),
    w: p.w.map((w) => [w.id, w.lv, w.evo ? 1 : 0]), pa: p.pa });
  p.dirty = false;
}

function teamInfo(S) {
  return { a: "team", tm: Math.round(S.t), evt: S.evt ? { id: S.evt.id, left: Math.max(0, Math.ceil(S.evt.end - S.t)) } : null, arc: !!S.arcRound, boss: S.bosses.length ? { type: S.et[S.bosses[0]], hp: S.ehp[S.bosses[0]] / S.emax[S.bosses[0]] } : null,
    players: S.ps.map((p) => ({ seat: p.seat, name: p.name, ch: p.ch, lv: p.lv, kills: p.kills, left: p.left, area: p.marea, w: p.w.map((w) => [w.id, w.lv, w.evo ? 1 : 0]) })) };
}

// 二進位快照。視野以 (cx, cy) 為中心。格式見 client 的 decode()。
function encode(S, cx, cy, ack) {
  const HW = 860, HH = 620, ids = [], gs = [], pjs = [], ebs = [], pks = [], evs = [];
  for (let i = 0; i < S.ehw; i++) if (S.ea[i] && Math.abs(S.ex[i] - cx) < HW && Math.abs(S.ey[i] - cy) < HH) ids.push(i);
  for (let k = 0; k < S.gn; k++) if (Math.abs(S.gx[k] - cx) < HW && Math.abs(S.gy[k] - cy) < HH) gs.push(k);
  for (const b of S.pj) if (Math.abs(b.x - cx) < HW && Math.abs(b.y - cy) < HH) pjs.push(b);
  for (const b of S.eb) if (Math.abs(b.x - cx) < HW && Math.abs(b.y - cy) < HH) ebs.push(b);
  for (const o of S.pk) pks.push(o);
  for (const e of S.ev) if ((e[0] >= 5 && e[0] !== 14) || (Math.abs(e[1] - cx) < HW && Math.abs(e[2] - cy) < HH)) evs.push(e);
  const zs = S.zones.filter((z) => Math.abs(z.x - cx) < HW + z.r && Math.abs(z.y - cy) < HH + z.r);
  const rs = S.rings;
  const size = 16 + S.ps.length * 15 + 2 + ids.length * 9 + 2 + gs.length * 5 + 2 + pjs.length * 6 + 2 + ebs.length * 6 + 1 + zs.length * 7 + 1 + rs.length * 8 + 1 + pks.length * 5 + 1 + Math.min(250, evs.length) * 7;
  const b = Buffer.allocUnsafe(size);
  let o = 0;
  const u8 = (v) => { b[o++] = v; }, u16 = (v) => { b.writeUInt16LE(v, o); o += 2; };
  u8(1); u16(S.tick & 0xffff); b.writeFloatLE(S.t, o); o += 4; u16(ack & 0xffff);
  u8((S.over ? 1 : 0) | (S.win ? 2 : 0)); u8(S.bosses.length);
  u8(S.ps.length);
  for (const p of S.ps) {
    u8(p.seat); u16(q4(p.x)); u16(q4(p.y)); u16(Math.max(0, Math.min(65535, Math.round(p.hp)))); u16(Math.min(65535, p.maxhp));
    u8((p.down ? 1 : 0) | (p.hurt > 0 ? 2 : 0) | (p.left ? 4 : 0) | (p.inv > 0 ? 8 : 0) | (p.med ? 16 : 0)); u8(Math.min(255, p.lv));
    u8(((Math.atan2(p.fy, p.fx) / (Math.PI * 2) + 1) % 1) * 255); u8(Math.round(Math.min(1, p.rev) * 255));
  }
  u16(ids.length);
  for (const i of ids) {
    u16(i); u16(q4(S.ex[i])); u16(q4(S.ey[i])); u8(S.et[i] | (S.ef[i] > 0 ? 0x80 : 0) | (S.stun[i] > 0 ? 0x40 : 0)); u8(Math.max(1, Math.round((S.ehp[i] / S.emax[i]) * 255)));
  }
  u16(gs.length);
  for (const k of gs) { u16(q4(S.gx[k])); u16(q4(S.gy[k])); u8(S.gv[k] >= 25 ? 2 : S.gv[k] >= 5 ? 1 : 0); }
  u16(pjs.length);
  for (const p of pjs) { u16(q4(p.x)); u16(q4(p.y)); u8(p.kind); u8(((Math.atan2(p.vy, p.vx) / (Math.PI * 2) + 1) % 1) * 255); }
  u16(ebs.length);
  for (const p of ebs) { u16(q4(p.x)); u16(q4(p.y)); u8(Math.hypot(p.vx, p.vy) > 190 ? 1 : 0); u8(((Math.atan2(p.vy, p.vx) / (Math.PI * 2) + 1) % 1) * 255); }
  u8(zs.length);
  for (const z of zs) { u16(q4(z.x)); u16(q4(z.y)); u8(Math.min(255, Math.round(z.r / 4))); u8(z.kind); u8(Math.round((z.life / z.max) * 255)); }
  u8(rs.length);
  for (const r of rs) { u16(q4(r.x)); u16(q4(r.y)); u8(Math.round(Math.min(1, r.t / r.dur) * 255)); u8(Math.min(255, Math.round(r.max / 4))); u8(r.p.seat); }
  u8(pks.length);
  for (const k of pks) { u16(q4(k.x)); u16(q4(k.y)); u8(k.type); }
  const ne = Math.min(250, evs.length);
  u8(ne);
  for (let k = 0; k < ne; k++) { const e = evs[k]; u8(e[0]); u16(q4(e[1])); u16(q4(e[2])); u16(e[3] & 0xffff); }
  return b.subarray(0, o);
}

function stepRoom(r) {
  const S = r.sim;
  const a = process.hrtime.bigint();
  SIM.step(S);
  const ms = Number(process.hrtime.bigint() - a) / 1e6;
  r.perf.n++; r.perf.sum += ms; if (ms > r.perf.max) r.perf.max = ms;
  for (const p of S.ps) if (p.dirty && r.seats[p.seat]) sendMe(r, p);
  const alive = S.ps.filter((p) => !p.down && !p.left), anyp = alive[0] || S.ps.find((p) => !p.left) || S.ps[0];
  for (const ws of r.clients) {
    if (ws.readyState !== 1 || ws.bufferedAmount > 400000) continue;
    const seat = seatOf(r, ws);
    const me = seat >= 0 ? S.ps.find((p) => p.seat === seat) : null;
    const c = me && !(me.down && alive.length) ? me : anyp;
    const buf = encode(S, c.x, c.y, me ? me.ack : 0);
    r.perf.bytes += buf.length;
    ws.send(buf, { binary: true });
    if (S.tick % 5 === 0 && me) sendMe(r, me);
  }
  if (S.tick % 10 === 0) { const info = teamInfo(S); for (const ws of r.clients) send(ws, info); }
  S.ev.length = 0;
  if (S.over && S.t >= S.endAt) finish(r);
}

function finish(r) {
  const S = r.sim;
  r.phase = "over";
  r.result = { a: "over", win: S.win, tm: Math.round(S.t), diff: S.diffName, stats: S.ps.map((p) => ({ seat: p.seat, name: p.name, ch: p.ch, lv: p.lv, kills: p.kills, dmg: Math.round(p.dmg), w: p.w.map((w) => [w.id, w.lv, w.evo ? 1 : 0]) })) };
  const pf = r.perf, secs = Math.max(1, (Date.now() - pf.t0) / 1000);
  console.log(`倖存者結束：${S.win ? "通關" : "全滅"} ${Math.round(S.t)}s ${S.ps.length}人 ${S.diffName} tick 平均 ${(pf.sum / pf.n).toFixed(2)}ms 最大 ${pf.max.toFixed(1)}ms 快照 ${Math.round(pf.bytes / secs / 1024)}KB/s（全部客戶端合計）`);
  for (const ws of r.clients) send(ws, r.result);
  broadcastRoom(r);
}

export function tickSv() {
  for (const [id, r] of rooms) {
    if (r.phase === "play" && r.sim) {
      try { stepRoom(r); } catch (e) { console.log("倖存者錯誤", e && e.stack); r.phase = "lobby"; r.sim = null; broadcastRoom(r); }
    }
    if (r.clients.size === 0 && r.emptySince && Date.now() - r.emptySince > 10 * 60 * 1000) rooms.delete(id);
  }
}
