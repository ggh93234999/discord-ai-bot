// 潑墨江山：房間（一個 Discord Activity instance = 一個房間）、大廳、快照。
// 座位 0～2 黑墨隊、3～5 朱砂隊、6～8 青黛隊（三隊模式才用）；開戰時每隊不足人數的用電腦補。
// 伺服器 → 客戶端：JSON（t:"pm"）＋二進位塗地資料（7 = 這個 tick 變動的格子，8 = 整張地圖）。
import * as SIM from "./sim.js";
import { TS, ROUND, MAXTEAM, MAXTEAMS, DEFS, DEF_KEYS, MAPS, TEAM_WIN } from "../../../shared/pmdata.js";

const rooms = new Map();
const NSEAT = MAXTEAM * MAXTEAMS;
const teamOfSeat = (i) => Math.floor(i / MAXTEAM) + 1;
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: "pm", ...o })); };
const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 12);

function getRoom(id) {
  if (!rooms.has(id)) rooms.set(id, { id, phase: "lobby", seats: Array(NSEAT).fill(null), clients: new Set(), size: 2, diff: 1, teams: 2, map: "valley", sim: null, result: null, emptySince: null, mark: new Uint8Array(TS * TS) });
  return rooms.get(id);
}
const seatOf = (r, ws) => r.seats.findIndex((s) => s && s.ws === ws);
const humans = (r, team) => r.seats.filter((s, i) => s && teamOfSeat(i) === team).length;

function roomInfo(r) {
  return { a: "room", phase: r.phase, size: r.size, diff: r.diff, teams: r.teams, map: r.map, seats: r.seats.map((s) => (s ? { name: s.name, ch: s.ch, on: s.ws.readyState === 1 } : null)), watchers: [...r.clients].filter((w) => seatOf(r, w) < 0).length };
}
function broadcastRoom(r) { const info = roomInfo(r); for (const ws of r.clients) send(ws, { ...info, you: seatOf(r, ws) }); }
function teamInfo(S) { return { a: "team", n: S.n, map: S.mapKey, chars: S.chars.map((c) => ({ id: c.id, team: c.team, key: c.key, name: c.name, seat: c.seat, max: c.max })) }; }
function fullPaint(S) { const b = Buffer.allocUnsafe(1 + TS * TS); b[0] = 8; Buffer.from(S.owner.buffer, S.owner.byteOffset, S.owner.byteLength).copy(b, 1); return b; }
// 找空位：人最少的隊優先
function freeSeat(r) {
  const order = []; for (let t = 1; t <= r.teams; t++) order.push(t);
  order.sort((a, b) => humans(r, a) - humans(r, b));
  for (const t of order) for (let i = (t - 1) * MAXTEAM; i < t * MAXTEAM; i++) if (!r.seats[i]) return i;
  return -1;
}

export function handlePm(ws, m) {
  if (m.a === "join") {
    if (ws.pm) return;
    const r = getRoom(String(m.room || "default").slice(0, 80));
    ws.pm = r; r.clients.add(ws); r.emptySince = null;
    const name = cleanName(m.name) || cleanName(ws.pmAuthName);
    const key = ws.pmUid ? "u:" + ws.pmUid : m.cid ? "c:" + String(m.cid).slice(0, 40) : null;
    ws.pmName = name; ws.pmKey = key;
    const old = key ? r.seats.findIndex((s) => s && s.key === key) : -1;
    if (old >= 0) {
      const prev = r.seats[old].ws;
      r.seats[old].ws = ws;
      if (prev !== ws && prev.readyState === 1) send(prev, { a: "kicked" });
      if (r.sim) { const c = r.sim.chars.find((x) => x.seat === old); if (c) c.bot = false; }
    } else if (r.phase === "lobby") {
      const i = freeSeat(r);
      if (i >= 0) r.seats[i] = { ws, key, name: name || `畫手${i + 1}`, ch: DEF_KEYS[i % DEF_KEYS.length] };
    }
    broadcastRoom(r);
    if (r.sim && r.phase === "play") { send(ws, teamInfo(r.sim)); if (ws.readyState === 1) ws.send(fullPaint(r.sim), { binary: true }); }
    if (r.phase === "over" && r.result) send(ws, r.result);
    return;
  }
  const r = ws.pm;
  if (!r) return;
  const seat = seatOf(r, ws);
  const myChar = () => (r.sim && seat >= 0 ? r.sim.chars.find((c) => c.seat === seat) : null);
  if (m.a === "in") {
    if (r.phase !== "play" || !r.sim) return;
    const c = myChar(); if (c && !c.bot) SIM.input(r.sim, c, m);
  } else if (m.a === "act") {
    if (r.phase !== "play" || !r.sim) return;
    const c = myChar(); if (c) SIM.action(r.sim, c, Number(m.w), m.ax, m.az);
  } else if (m.a === "auth") {
    if (!ws.pmUid) return;
    const key = "u:" + ws.pmUid, nm = cleanName(m.name) || cleanName(ws.pmAuthName);
    ws.pmKey = key; if (nm) ws.pmName = nm;
    if (seat >= 0) { const s = r.seats[seat]; s.key = key; if (nm) s.name = nm; }
    broadcastRoom(r);
  } else if (m.a === "seat") {                       // 大廳：換位子（換隊）或從旁觀坐下
    if (r.phase !== "lobby") return;
    const i = Number(m.i);
    if (!Number.isInteger(i) || i < 0 || i >= NSEAT || r.seats[i] || teamOfSeat(i) > r.teams) return;
    const prev = seat >= 0 ? r.seats[seat] : { ws, key: ws.pmKey, name: ws.pmName || `畫手${i + 1}`, ch: DEF_KEYS[i % DEF_KEYS.length] };
    if (seat >= 0) r.seats[seat] = null;
    r.seats[i] = prev; broadcastRoom(r);
  } else if (m.a === "char") {
    if (seat < 0 || r.phase !== "lobby" || !DEFS[m.k]) return;
    r.seats[seat].ch = m.k; broadcastRoom(r);
  } else if (m.a === "cfg") {
    if (seat < 0 || r.phase !== "lobby") return;
    if ([1, 2, 3].includes(Number(m.size))) r.size = Number(m.size);
    if ([0, 1, 2].includes(Number(m.diff))) r.diff = Number(m.diff);
    if (MAPS[m.map]) r.map = m.map;
    if ([2, 3].includes(Number(m.teams)) && Number(m.teams) !== r.teams) {
      r.teams = Number(m.teams);
      if (r.teams === 2) for (let i = 2 * MAXTEAM; i < NSEAT; i++) if (r.seats[i]) {   // 第三隊的人搬到前兩隊的空位，沒位子就變旁觀
        const s = r.seats[i]; r.seats[i] = null; const j = freeSeat(r); if (j >= 0) r.seats[j] = s;
      }
    }
    broadcastRoom(r);
  } else if (m.a === "start") {
    if (seat < 0 || r.phase !== "lobby") return;
    const players = [];
    for (let team = 1; team <= r.teams; team++) {
      const hs = r.seats.map((s, i) => (s && teamOfSeat(i) === team ? { team, key: s.ch, name: s.name, seat: i } : null)).filter(Boolean);
      const n = Math.max(r.size, hs.length), used = hs.map((h) => h.key);
      players.push(...hs);
      for (let k = hs.length; k < n; k++) {
        const pool = DEF_KEYS.filter((x) => !used.includes(x)), list = pool.length ? pool : DEF_KEYS, key = list[Math.random() * list.length | 0];
        used.push(key); players.push({ team, key, name: `電腦・${DEFS[key].n}`, seat: -1 });
      }
    }
    r.sim = SIM.create(players, r.diff, r.map, r.teams);
    r.phase = "play"; r.result = null;
    broadcastRoom(r);
    const info = teamInfo(r.sim), full = fullPaint(r.sim);
    for (const w of r.clients) { send(w, info); if (w.readyState === 1) w.send(full, { binary: true }); }
  } else if (m.a === "late") {                       // 遊戲中加入：接手某一隊的一個電腦
    if (seat >= 0 || r.phase !== "play" || !r.sim) return;
    const team = Math.max(1, Math.min(r.sim.n, Number(m.team) | 0));
    const c = r.sim.chars.find((x) => x.team === team && x.seat < 0);
    if (!c) return;
    let i = -1; for (let k = (team - 1) * MAXTEAM; k < team * MAXTEAM; k++) if (!r.seats[k]) { i = k; break; }
    if (i < 0) return;
    const name = ws.pmName || `畫手${i + 1}`;
    r.seats[i] = { ws, key: ws.pmKey, name, ch: c.key };
    c.seat = i; c.bot = false; c.name = name;
    broadcastRoom(r);
    const info = teamInfo(r.sim); for (const w of r.clients) send(w, info);
  } else if (m.a === "again") {
    if (r.phase !== "over") return;
    r.phase = "lobby"; r.sim = null; r.result = null;
    for (let i = 0; i < NSEAT; i++) if (r.seats[i] && r.seats[i].ws.readyState !== 1) r.seats[i] = null;
    broadcastRoom(r);
  }
}

export function pmClose(ws) {
  const r = ws.pm;
  if (!r) return;
  r.clients.delete(ws);
  const i = seatOf(r, ws);
  if (i >= 0) {
    if (r.phase === "lobby") r.seats[i] = null;
    else if (r.sim) { const c = r.sim.chars.find((x) => x.seat === i); if (c) { c.bot = true; c.inp = { mx: 0, mz: 0, f: 0, ax: 0, az: 0 }; } }
  }
  if (r.clients.size === 0) r.emptySince = Date.now();
  broadcastRoom(r);
}

// 這個 tick 變動的格子：[7][隊數][每隊：u16 數量, u16 格子…]
function paintDiff(r, S) {
  const mark = r.mark, lists = {};
  for (let t = 1; t <= S.n; t++) lists[t] = [];
  for (let t = 1; t <= S.n; t++) for (const k of S.chg[t]) if (!mark[k]) { mark[k] = 1; const o = S.owner[k]; if (lists[o]) lists[o].push(k); }
  let total = 0;
  for (let t = 1; t <= S.n; t++) { for (const k of S.chg[t]) mark[k] = 0; S.chg[t].length = 0; total += lists[t].length; }
  if (!total) return null;
  const b = Buffer.allocUnsafe(2 + S.n * 2 + total * 2);
  let o = 0; b[o++] = 7; b[o++] = S.n;
  for (let t = 1; t <= S.n; t++) { b.writeUInt16LE(lists[t].length, o); o += 2; for (const k of lists[t]) { b.writeUInt16LE(k, o); o += 2; } }
  return b;
}

function stepRoom(r) {
  const S = r.sim;
  SIM.step(S);
  const cnt = []; for (let t = 1; t <= S.n; t++) cnt.push(S.counts[t]); cnt.push(S.total);
  const snap = JSON.stringify({ t: "pm", a: "s", st: S.state, cd: Math.max(0, S.count), tl: Math.max(0, ROUND - S.t), cnt, cs: S.chars.map(SIM.charState), pk: S.pickup ? S.pickup.k : "", ev: S.ev });
  const diff = paintDiff(r, S);
  for (const ws of r.clients) {
    if (ws.readyState !== 1 || ws.bufferedAmount > 600000) continue;
    ws.send(snap);
    if (diff) ws.send(diff, { binary: true });
  }
  S.ev.length = 0;
  if (S.over && S.t >= S.endAt) finish(r);
}

function finish(r) {
  const S = r.sim;
  r.phase = "over";
  r.result = { a: "over", win: S.win, pct: S.pct, n: S.n, map: S.mapKey, stats: S.chars.map((c) => ({ id: c.id, team: c.team, key: c.key, name: c.name, seat: c.seat, painted: Math.round(c.painted / 16), kos: c.kos, deaths: c.deaths })) };
  console.log(`潑墨江山結束：${S.win ? TEAM_WIN[S.win] : "平手"} ${S.pct.map((v) => v.toFixed(1)).join(" / ")} ${S.n}隊 ${S.mapKey} ${S.chars.length}人（真人 ${S.chars.filter((c) => c.seat >= 0).length}）`);
  for (const ws of r.clients) send(ws, r.result);
  broadcastRoom(r);
}

export function tickPm() {
  for (const [id, r] of rooms) {
    if (r.phase === "play" && r.sim) {
      try { stepRoom(r); } catch (e) { console.log("潑墨江山錯誤", e && e.stack); r.phase = "lobby"; r.sim = null; broadcastRoom(r); }
    }
    if (r.clients.size === 0 && r.emptySince && Date.now() - r.emptySince > 10 * 60 * 1000) rooms.delete(id);
  }
}
