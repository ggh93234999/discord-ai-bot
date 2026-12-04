// 水墨倖存者（最多 4 人合作）：伺服器算怪物與傷害，這裡負責畫面、輸入、介面和音效。
// 連線：JSON 控制訊息（t:"sv"）＋二進位遊戲快照（格式對應 server/games/survivors/room.js 的 encode）。
import "./sv.css";
import { wsUrl } from "../gomoku.js";
import { AW, AH, WEAPONS, PASSIVES, CHARS, ET, EV, SEAT_COLORS, WLIST, ARCANA, EVENTS, ITEMS, orbitSwords } from "../../shared/svdata.js";
import * as D from "./svdraw.js";
import { art } from "../mmo/art.js";
import { sfx } from "./svsfx.js";
import { openGuide } from "./guide.js";
import { ensureSession } from "../wager.js";
import { wIcon, pIcon, iconImg } from "./svicons.js";

const VH = 720, MAXV = 1700, DELAY = 100;
const TAU = Math.PI * 2;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DIFFS = [["easy", "輕鬆"], ["normal", "普通"], ["hard", "艱難"]];
const DDESC = { easy: "怪物較少、較弱、傷害減半左右，每人 2 次復活，適合第一次玩", normal: "標準難度", hard: "怪物更多、更硬、更快" };
const SP_PJ = [540, 540, 680, 680, 560, 480, 0, 420, 320, 560, 260, 480, 300], SP_EB = [150, 230];
const fmtT = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ------------------------------------------------------------------ 快照解碼
function decode(buf) {
  const dv = new DataView(buf);
  let o = 0;
  const u8 = () => dv.getUint8(o++), u16 = () => { const v = dv.getUint16(o, true); o += 2; return v; };
  if (u8() !== 1) return null;
  const s = { rt: performance.now(), tick: u16() };
  s.t = dv.getFloat32(o, true); o += 4;
  s.ack = u16(); const fl = u8(); s.over = !!(fl & 1); s.win = !!(fl & 2); s.nboss = u8();
  const np = u8(); s.ps = [];
  for (let i = 0; i < np; i++) { const p = { seat: u8(), x: u16() / 4, y: u16() / 4, hp: u16(), maxhp: u16() }; const st = u8(); p.down = !!(st & 1); p.hurt = !!(st & 2); p.left = !!(st & 4); p.inv = !!(st & 8); p.med = !!(st & 16); p.lv = u8(); p.ang = (u8() / 255) * TAU; p.rev = u8() / 255; s.ps.push(p); }
  const ne = u16(); s.ne = ne; s.eid = new Uint16Array(ne); s.ex = new Float32Array(ne); s.ey = new Float32Array(ne); s.ety = new Uint8Array(ne); s.efl = new Uint8Array(ne); s.est = new Uint8Array(ne); s.ehp = new Uint8Array(ne);
  for (let i = 0; i < ne; i++) { s.eid[i] = u16(); s.ex[i] = u16() / 4; s.ey[i] = u16() / 4; const t = u8(); s.ety[i] = t & 0x3f; s.efl[i] = t >> 7; s.est[i] = (t >> 6) & 1; s.ehp[i] = u8(); }
  const ng = u16(); s.ng = ng; s.gx = new Float32Array(ng); s.gy = new Float32Array(ng); s.gk = new Uint8Array(ng);
  for (let i = 0; i < ng; i++) { s.gx[i] = u16() / 4; s.gy[i] = u16() / 4; s.gk[i] = u8(); }
  const nj = u16(); s.pj = [];
  for (let i = 0; i < nj; i++) s.pj.push({ x: u16() / 4, y: u16() / 4, k: u8(), a: (u8() / 255) * TAU });
  const nb = u16(); s.eb = [];
  for (let i = 0; i < nb; i++) s.eb.push({ x: u16() / 4, y: u16() / 4, k: u8(), a: (u8() / 255) * TAU });
  const nz = u8(); s.zones = [];
  for (let i = 0; i < nz; i++) s.zones.push({ x: u16() / 4, y: u16() / 4, r: u8() * 4, kind: u8(), life: u8() / 255 * 3.2 });
  const nr = u8(); s.rings = [];
  for (let i = 0; i < nr; i++) s.rings.push({ x: u16() / 4, y: u16() / 4, prog: u8() / 255, max: u8() * 4, seat: u8() });
  const nk = u8(); s.pk = [];
  for (let i = 0; i < nk; i++) s.pk.push({ x: u16() / 4, y: u16() / 4, type: u8() });
  const nev = u8(); s.ev = [];
  for (let i = 0; i < nev; i++) s.ev.push({ k: u8(), x: u16() / 4, y: u16() / 4, v: u16() });
  return s;
}

export function mountSv(root, { env, back }) {
  root.innerHTML = `
  <div class="sv">
    <canvas class="sv-cv"></canvas>
    <div class="sv-fog" hidden></div><div class="sv-rain" hidden></div>
    <div class="sv-hud" hidden>
      <div class="sv-xp"><i></i><b></b></div>
      <div class="sv-time"><b>00:00</b><div class="sv-boss" hidden><span></span><div><i></i></div></div></div>
      <div class="sv-core" hidden><b></b><div><i></i></div></div>
      <div class="sv-me"><div class="sv-hpbar"><i></i><span></span></div></div>
      <div class="sv-team"></div>
      <div class="sv-kit"></div>
      <div class="sv-btns"><button class="sv-mute" title="靜音 (M)"></button><button class="sv-set" title="音量">⚙</button><button class="sv-leave" title="離開">離開</button>
        <div class="sv-vol" hidden><label>音樂<input type="range" id="sv-vm" min="0" max="100"></label><label>音效<input type="range" id="sv-vs" min="0" max="100"></label></div></div>
      <div class="sv-evt" hidden></div>
      <div class="sv-latejoin" hidden><button class="sv-go" data-late="open">加入戰局</button><div class="sv-late-ch" hidden></div></div>
      <div class="sv-banner"></div>
      <div class="sv-toasts"></div>
      <div class="sv-down" hidden></div>
    </div>
    <div class="sv-lv" hidden></div>
    <div class="sv-lobby" hidden></div>
    <div class="sv-guide" hidden></div>
    <div class="sv-over" hidden></div>
    <div class="sv-conn">連線中…</div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const cv = $(".sv-cv"), g = cv.getContext("2d");
  const hud = $(".sv-hud"), lobbyEl = $(".sv-lobby"), lvEl = $(".sv-lv"), overEl = $(".sv-over"), connEl = $(".sv-conn"), bannerEl = $(".sv-banner"), toastEl = $(".sv-toasts");

  let ws = null, closed = false, retry = 0;
  let lobby = null, team = null, me = null, seat = -1, phase = "lobby";
  const snaps = [];
  let seq = 0, lastSend = 0, pending = [], dirX = 0, dirY = 0, kx = 0, ky = 0, joy = null;
  const pred = { x: AW / 2, y: AH / 2, ok: false };
  const cam = { x: AW / 2, y: AH / 2 };
  let lateTold = false, lobbyT = 0, spectate = -1, lastChoiceKey = "", hudAt = 0, clock = 0, raf = 0, last = performance.now();
  const parts = [], texts = [], fxs = [], evq = [];
  const flip = new Uint8Array(1500), prevX = new Float32Array(1500);
  let scale = 1, vw = 1280, vh = VH, dpr = 1, cw = 0, ch = 0;

  const send = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "sv", ...o })); };
  const toast = (msg) => { const d = document.createElement("div"); d.textContent = msg; toastEl.appendChild(d); setTimeout(() => d.remove(), 3200); while (toastEl.children.length > 4) toastEl.firstChild.remove(); };
  const banner = (msg, cls = "") => { bannerEl.className = "sv-banner"; void bannerEl.offsetWidth; bannerEl.textContent = msg; bannerEl.className = "sv-banner on " + cls; };

  // ------------------------------------------------------------------ 連線
  function connect() {
    ws = new WebSocket(wsUrl(env.inDiscord));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { retry = 0; connEl.hidden = true; send({ a: "join", room: env.instanceId, name: myName(), token: (env.session && env.session.token) || "", cid: clientId() }); };
    ws.onmessage = (e) => {
      if (typeof e.data === "string") { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.t === "sv") onMsg(m); }
      else onSnap(e.data);
    };
    ws.onclose = () => { if (closed) return; connEl.hidden = false; connEl.textContent = "連線中斷，重新連線…"; setTimeout(connect, Math.min(5000, 700 * ++retry)); };
    ws.onerror = () => {};
  }
  // 名稱：選單填的名稱優先，其次 Discord 名稱
  function myName() { let n = ""; try { n = localStorage.getItem("pokername") || ""; } catch {} return n || (env.session && env.session.name) || ""; }
  let authNote = "", loggingIn = false;
  async function login() {
    if (loggingIn) return; loggingIn = true;
    try {
      await ensureSession(env, (t) => { authNote = t; if (phase === "lobby") renderLobby(); });
      authNote = ""; send({ a: "auth", token: env.session.token, name: myName() });
    } catch (e) { authNote = (e && (e.message || e.code)) ? "登入沒有完成：" + (e.message || e.code) : "登入沒有完成"; }
    loggingIn = false; if (phase === "lobby") renderLobby();
  }
  function authRow() {
    if (env.session) return `<p class="sv-auth on">✓ 已用 Discord 登入（${esc(env.session.name || "")}）：斷線、換裝置或重開 Activity 都能接回同一個角色</p>`;
    if (!env.inDiscord || !env.sdk) return `<p class="sv-auth">在 Discord 裡開啟才能用 Discord 登入；沒登入也能玩，只是換裝置就接不回角色</p>`;
    return `<p class="sv-auth"><button data-act="login" ${loggingIn ? "disabled" : ""}>用 Discord 登入</button><span>${esc(authNote || "登入後，斷線、換裝置或重開 Activity 都能接回同一個角色；不登入也能玩")}</span></p>`;
  }
  function clientId() {
    let id = ""; try { id = localStorage.getItem("sv_cid") || ""; if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("sv_cid", id); } } catch { id = "t" + Math.random().toString(36).slice(2); }
    return id;
  }
  function onMsg(m) {
    if (m.a === "authed") { if (!m.ok) { env.session = null; authNote = "登入已失效，請再登入一次"; } if (phase === "lobby") renderLobby(); return; }
    if (m.a === "kicked") { toast("你在別的視窗進入了這一局，這裡改為旁觀"); return; }
    if (m.a === "room") {
      lobby = m; seat = m.you; const was = phase; phase = m.phase;
      if (phase === "lobby") { sfx.stopMusic(); snaps.length = 0; team = null; me = null; pred.ok = false; overEl.hidden = true; lvEl.hidden = true; hud.hidden = true; renderLobby(); }
      else if (phase === "play") { lobbyEl.hidden = true; overEl.hidden = true; hud.hidden = false; if (was !== "play") { sfx.music("calm"); parts.length = 0; texts.length = 0; fxs.length = 0; } }
    } else if (m.a === "team") { team = m; }
    else if (m.a === "me") { if (m.late && !lateTold) { lateTold = true; toast(`中途加入：已自動補上 ${m.late} 次升級`); } me = m; renderChoices(); }
    else if (m.a === "over") { showOver(m); }
  }
  function onSnap(buf) {
    const s = decode(buf);
    if (!s) return;
    snaps.push(s); if (snaps.length > 8) snaps.shift();
    const meSn = s.ps.find((p) => p.seat === seat);
    if (meSn && !meSn.down) {
      // 校正：以伺服器位置為準，再把還沒被伺服器處理的輸入重播一遍
      while (pending.length && ((s.ack - pending[0].s) & 0xffff) < 0x8000) pending.shift();
      let x = meSn.x, y = meSn.y; const spd = me ? me.spd : 190;
      for (const q of pending) { const l = Math.hypot(q.x, q.y); if (l > 0.05) { x += (q.x / l) * spd * Math.min(1, l) * 0.05; y += (q.y / l) * spd * Math.min(1, l) * 0.05; } }
      if (!pred.ok || Math.hypot(x - pred.x, y - pred.y) > 160) { pred.x = x; pred.y = y; pred.ok = true; }
      else { pred.x += (x - pred.x) * 0.3; pred.y += (y - pred.y) * 0.3; }
    } else if (meSn) { pred.x = meSn.x; pred.y = meSn.y; pred.ok = true; }
    for (const e of s.ev) evq.push({ at: s.rt + DELAY, e });
  }

  // ------------------------------------------------------------------ 大廳與結算
  function paintPrev() {
    lobbyEl.querySelectorAll("canvas[data-p]").forEach((c) => {
      const i = +c.dataset.p, spr = D.playerSprite(i, seat >= 0 ? seat : 0, 0, false), x = c.getContext("2d");
      x.clearRect(0, 0, 64, 80);
      if (spr.v) { const k = Math.min(64 / spr.u, 78 / spr.v); x.drawImage(spr, 32 - (spr.u * k) / 2, 79 - spr.v * k, spr.u * k, spr.v * k); }
      else x.drawImage(spr, 0, 6, 64, 64 * (spr.height / spr.width));
    });
  }
  function renderLobby() {
    if (!lobby) return;
    lobbyEl.hidden = false;
    const mySeat = seat, mine = mySeat >= 0 ? lobby.seats[mySeat] : null;
    const sel = CHARS[mine ? mine.ch : 0];
    const chars = CHARS.map((c, i) => `<button class="sv-ch${mine && mine.ch === i ? " on" : ""}" data-ch="${i}" ${mySeat < 0 ? "disabled" : ""}><canvas width="64" height="80" data-p="${i}"></canvas><b>${c.n}</b><span>${WEAPONS[c.w].n}</span><small>${c.d}</small><em>生命 ${c.hp}　速度 ${c.sp}</em>${c.core ? `<i class="sv-corebadge">${c.core.n}</i>` : ""}</button>`).join("");
    const seats = lobby.seats.map((s, i) => `<li style="--c:${SEAT_COLORS[i]}" class="${i === mySeat ? "me" : ""}">${s ? `<b>${esc(s.name)}</b><span>${CHARS[s.ch].n}</span>` : "<i>空位</i>"}</li>`).join("");
    lobbyEl.innerHTML = `
      <div class="sv-card">
        <button class="sv-x" data-act="back">← 回選單</button>
        <h1>水墨倖存者</h1>
        <p class="sv-sub">墨染江湖，妖潮四起。與同伴撐過十五分鐘，擊敗最後的墨魔。經驗與等級全隊共用，升級時全員暫停選技能。</p>
        <div class="sv-seats"><h3>同行俠客</h3><ul>${seats}</ul>${lobby.watchers ? `<small>另有 ${lobby.watchers} 人旁觀</small>` : ""}</div>
        ${authRow()}
        <h3>選擇角色${mySeat < 0 ? "（旁觀中，無法選角）" : ""}</h3>
        <div class="sv-chars">${chars}</div>
        <div class="sv-det"><b>${sel.n}</b>　天賦「${sel.tal.n}」：${sel.tal.d}<br>${sel.core ? `核心機制「${sel.core.n}」：${sel.core.d}<br>` : ""}可學武器：${sel.wp.map((id) => WEAPONS[id].n).join("、")}<br>可學被動：${sel.pp.map((id) => PASSIVES[id].n).join("、")}</div>
        <div class="sv-row"><span>難度</span><div class="sv-seg">${DIFFS.map(([k, n]) => `<button data-diff="${k}" class="${lobby.diff === k ? "on" : ""}" ${mySeat < 0 ? "disabled" : ""}>${n}</button>`).join("")}</div><button class="sv-guide-btn" data-act="guide">📖 遊戲說明／技能圖鑑</button></div>
        <p class="sv-dd">${DDESC[lobby.diff] || ""}</p>
        <button class="sv-go" data-act="start" ${mySeat < 0 ? "disabled" : ""}>開始遊戲</button>
        <p class="sv-help">移動：<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 或方向鍵（也能用滑鼠／手指拖曳）。攻擊全自動。升級時按 <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd><kbd>4</kbd> 選技能；倒下的隊友，站到他身邊 3 秒就能扶起來。</p>
      </div>`;
    paintPrev(); clearTimeout(lobbyT); lobbyT = setTimeout(paintPrev, 900); setTimeout(() => { if (!closed) paintPrev(); }, 2500);
  }
  const guideEl = $(".sv-guide");
  lobbyEl.addEventListener("click", (e) => {
    sfx.unlock();
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    if (b.dataset.ch !== undefined) send({ a: "char", c: +b.dataset.ch });
    else if (b.dataset.diff) send({ a: "diff", v: b.dataset.diff });
    else if (b.dataset.act === "start") send({ a: "start" });
    else if (b.dataset.act === "back") back();
    else if (b.dataset.act === "guide") { openGuide(guideEl); }
    else if (b.dataset.act === "login") login();
  });
  function showOver(m) {
    overEl.hidden = false; lvEl.hidden = true; sfx.jingle(m.win ? "win" : "lose");
    const rows = m.stats.map((s) => `<tr style="--c:${SEAT_COLORS[s.seat]}"><td><b>${esc(s.name)}</b><small>${CHARS[s.ch].n}</small></td><td>${s.lv}</td><td>${s.kills.toLocaleString()}</td><td>${s.dmg.toLocaleString()}</td><td>${s.w.map((w) => `${WEAPONS[w[0]].n}${w[2] ? "★" : ""}`).join("、")}</td></tr>`).join("");
    overEl.innerHTML = `<div class="sv-card ${m.win ? "win" : "lose"}"><h1>${m.win ? "妖氛盡散" : "墨沉江湖"}</h1><p class="sv-sub">${m.win ? "你們擊敗了墨魔，江湖重歸平靜。" : "全員倒下，這一局到此為止。"}　撐了 ${fmtT(m.tm)}　難度：${DIFFS.find((d) => d[0] === m.diff)[1]}</p>
      <table><thead><tr><th>俠客</th><th>等級</th><th>擊殺</th><th>總傷害</th><th>技能</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="sv-row"><button class="sv-go" data-act="again" ${seat < 0 ? "disabled" : ""}>再來一局</button><button data-act="back">回選單</button></div></div>`;
  }
  overEl.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; if (b.dataset.act === "again") send({ a: "again" }); else if (b.dataset.act === "back") back(); });

  // ------------------------------------------------------------------ 升級選單
  function choiceInfo(c) {
    if (c.k === "lb") { const T = { dmg: ["力道", "傷害 +5%"], cd: ["迅疾", "冷卻 −3%"], area: ["廣袤", "技能範圍 +5%"], spd: ["輕靈", "移動速度 +3%"], hp: ["強身", "最大生命 +8%（並回復該量）"] }[c.id]; return { t: `凝練・${T[0]}`, d: T[1], tag: "技能與被動都練滿了，改為無上限的凝練", ic: "凝" }; }
    if (c.k === "ar") { const A = ARCANA[c.id]; return { t: `秘卷・${A.n}`, d: A.d, tag: "整局有效", ic: iconImg("a_" + c.id, A.n) }; }
    if (c.k === "heal") return { t: "回復生命", d: "回復 30% 最大生命", tag: "", ic: "❤" };
    if (c.k === "w") { const W = WEAPONS[c.id]; const ic = wIcon(c.id, W.n), pr = PASSIVES[W.pair], own = me && me.pa && me.pa[W.pair] ? `（已有 Lv${me.pa[W.pair]}）` : "（還沒有）", pair = `進化搭配：被動「${pr.n}」${own} → ${W.evo}`; return c.lv === 1 ? { t: W.n, d: W.d, tag: "新技能", ic, pair } : { ic, pair, t: `${W.n}　Lv${c.lv}`, d: W.ups[c.lv - 2], tag: c.lv === 8 ? `滿級！搭配「${PASSIVES[W.pair].n}」開寶箱可進化` : "" }; }
    const P = PASSIVES[c.id]; const mine = (me && me.w) || [], ws = Object.keys(WEAPONS).filter((id) => WEAPONS[id].pair === c.id && CHARS[((team && team.players.find((u) => u.seat === seat)) || {}).ch || 0].wp.includes(id)), pair = ws.length ? "進化搭配：" + ws.map((id) => `${WEAPONS[id].n}${mine.some((w) => w[0] === id) ? "（已有）" : ""}`).join("、") : "沒有進化搭配（純強化）"; return { ic: pIcon(c.id, P.n), pair, t: `${P.n}　Lv${c.lv}`, d: P.d, tag: c.lv === 1 ? "新被動" : "" };
  }
  function renderChoices() {
    const key = me && me.choices ? JSON.stringify(me.choices) + "|" + me.rr + me.sk + me.bn : "";
    if (!key) {
      if (me && me.pause) { const k = "wait" + me.waitN; if (k !== lastChoiceKey) { lastChoiceKey = k; lvEl.hidden = false; lvEl.classList.remove("arc"); lvEl.innerHTML = `<div class="sv-lv-h"><b>${team && team.arc ? "秘卷" : "全隊升級"}</b><span>你選好了，等待另外 ${me.waitN} 位俠客選擇……</span></div>`; } }
      else { lvEl.hidden = true; lastChoiceKey = ""; }
      return;
    }
    if (key === lastChoiceKey) { const t = lvEl.querySelector(".sv-lv-t"); if (t) t.textContent = me.ctime; return; }
    lastChoiceKey = key; lvEl.hidden = false;
    const arc = me.choices[0] && me.choices[0].k === "ar";
    lvEl.classList.toggle("arc", arc);
    lvEl.innerHTML = (arc ? `<div class="sv-lv-h"><b>秘卷現世</b><span>擊敗首領，每人從三卷秘卷中選一卷，效果持續整局。按 1／2／3 選擇　<em class="sv-lv-t">${me.ctime}</em> 秒後自動選第一個</span></div>`
      : `<div class="sv-lv-h"><b>全隊升級！</b><span>經驗全隊共用，大家選完才繼續。按 1／2／3／4 選擇　<em class="sv-lv-t">${me.ctime}</em> 秒後自動選第一個${me.pend > 1 ? `　（還有 ${me.pend - 1} 次）` : ""}</span></div>`) + `<div class="sv-lv-c">${me.choices.map((c, i) => { const f = choiceInfo(c); return `<button data-i="${i}"><kbd>${i + 1}</kbd>${c.k === "w" || c.k === "p" ? `<span class="ban" data-ban="${i}" title="永久不再出現這個選項">封印 ×${me.bn}</span>` : ""}${f.ic && f.ic.startsWith("<") ? f.ic : `<span class="gi gi-f">${f.ic || ""}</span>`}<b>${f.t}</b><span>${f.d}</span>${f.pair ? `<small class="pair">${f.pair}</small>` : ""}${f.tag ? `<em>${f.tag}</em>` : ""}</button>`; }).join("")}</div><div class="sv-lv-ops"><button data-op="reroll" ${me.rr ? "" : "disabled"}>🔄 重抽 (R)　剩 ${me.rr}</button><button data-op="skip" ${me.sk ? "" : "disabled"}>⏭ 跳過 (X)　剩 ${me.sk}</button>${arc ? "" : `<span>卡片右上「封印」：這局永不再出現（剩 ${me.bn} 次）</span>`}</div>`;
  }
  function cx(op, i) { if (!me || !me.choices) return; if (op === "reroll" && !me.rr) return; if (op === "skip" && !me.sk) return; if (op === "ban" && !me.bn) return; sfx[op === "reroll" ? "reroll" : op === "skip" ? "skip" : "ban"](); send({ a: "cx", op, i }); }
  lvEl.addEventListener("click", (e) => {
    const bn = e.target.closest("[data-ban]"); if (bn) { e.stopPropagation(); cx("ban", +bn.dataset.ban); return; }
    const op = e.target.closest("[data-op]"); if (op) { cx(op.dataset.op); return; }
    const b = e.target.closest("button[data-i]"); if (b) pick(+b.dataset.i);
  });
  function pick(i) { if (!me || !me.choices || !me.choices[i]) return; send({ a: "pick", i }); lvEl.hidden = true; lastChoiceKey = ""; me.choices = null; }

  // ------------------------------------------------------------------ 抬頭顯示
  function updateHud(sn) {
    if (!sn) return;
    const mp = sn.ps.find((p) => p.seat === seat) || sn.ps[0];
    $(".sv-time b").textContent = fmtT(sn.t);
    if (me) {
      $(".sv-xp i").style.width = Math.min(100, (me.xp / me.need) * 100) + "%";
      $(".sv-xp b").textContent = `Lv ${me.lv}`;
      $(".sv-kit").innerHTML = me.w.map((w) => `<span class="${w[2] ? "evo" : ""}">${w[2] ? "★" : ""}${w[2] ? WEAPONS[w[0]].evo : WEAPONS[w[0]].n}<i>${w[1]}</i></span>`).join("") + (me.rv ? `<span class="pa">復活<i>${me.rv}</i></span>` : "") + (me.lbn ? `<span class="pa">凝練<i>${me.lbn}</i></span>` : "") + (me.ar || []).map((k) => `<span class="ar" title="${ARCANA[k].d}">卷・${ARCANA[k].n}</span>`).join("") + (me.rage ? `<span class="rage">戰意<i>${me.rage}</i></span>` : "") + Object.entries(me.pa).map(([k, v]) => `<span class="pa">${PASSIVES[k].n}<i>${v}</i></span>`).join("");
    }
    const ce = $(".sv-core");
    if (me && me.core) {
      ce.hidden = false; const c = me.core, b = ce.querySelector("b"), i = ce.querySelector("i");
      if (c.k === "combo") { ce.dataset.k = "combo"; b.textContent = `劍意 ${c.v} ／ ${c.max}　傷害 +${Math.round(c.v * 1)}%`; i.style.width = Math.round((c.v / c.max) * 100) + "%"; i.style.opacity = c.v ? 0.55 + 0.45 * c.t : 0.3; ce.dataset.k = "combo"; }
      else if (c.k === "med") { b.textContent = c.v ? "入定中：傷害加成、冷卻加快" : "站定不動就能入定"; i.style.width = Math.round(c.t * 100) + "%"; i.style.opacity = c.v ? 1 : 0.55; ce.dataset.k = "med"; }
      else if (c.k === "shield") { b.textContent = `劍盾 ${"◆".repeat(c.v)}${"◇".repeat(Math.max(0, c.max - c.v))}`; i.style.width = Math.round((c.v >= c.max ? 1 : c.t) * 100) + "%"; i.style.opacity = 0.85; ce.dataset.k = "shield"; }
      else if (c.k === "blood") { b.textContent = `血祭　傷害 +${c.v}%`; i.style.width = Math.round(c.t * 100) + "%"; i.style.opacity = 0.9; ce.dataset.k = "blood"; }
      else if (c.k === "dodge") { b.textContent = `閃影　閃避率 ${c.v}%`; i.style.width = "100%"; i.style.opacity = 0.35; ce.dataset.k = "dodge"; }
      else { b.textContent = "墨痕　移動時留下墨跡"; i.style.width = "100%"; i.style.opacity = 0.35; ce.dataset.k = "trail"; }
    } else ce.hidden = true;
    if (mp) {
      $(".sv-hpbar i").style.width = Math.max(0, (mp.hp / mp.maxhp) * 100) + "%";
      $(".sv-hpbar span").textContent = `${mp.hp} / ${mp.maxhp}`;
      $(".sv-hpbar").classList.toggle("low", mp.hp / mp.maxhp < 0.3);
    }
    const dn = $(".sv-down");
    const canLate = seat < 0 && lobby && lobby.seats.includes(null) && !sn.over;
    $(".sv-latejoin").hidden = !canLate;
    dn.hidden = !((mp && mp.down && seat >= 0) || seat < 0);
    if (!dn.hidden) dn.textContent = seat < 0 ? (canLate ? "旁觀中：按「加入戰局」以新角色加入，錯過的升級會自動補上。點一下畫面可切換視角" : "旁觀中：隊伍已滿，這局結束後才能加入。點一下畫面可切換視角，右上角可離開") : sn.ps.every((p) => p.down || p.left) ? "全員倒下……" : "你倒下了。隊友站到你身邊 3 秒就能扶你起來";
    if (team) {
      $(".sv-team").innerHTML = team.players.map((p) => { const s = sn.ps.find((q) => q.seat === p.seat); return `<div style="--c:${SEAT_COLORS[p.seat]}" class="${p.seat === seat ? "me" : ""}${s && s.down ? " dead" : ""}"><b>${esc(p.name)}</b><span>Lv${p.lv}${p.left ? " 離線" : s && s.down ? " 倒地" : ""}</span><div><i style="width:${s ? Math.max(0, (s.hp / s.maxhp) * 100) : 0}%"></i></div></div>`; }).join("");
      const bo = $(".sv-boss"); sfx.bossAlive(!!(team.boss && sn.nboss));
      const ev = $(".sv-evt"), E = team.evt && EVENTS[team.evt.id];
      ev.hidden = !E; if (E) ev.innerHTML = `<b class="${E.good ? "good" : "bad"}">${E.n}</b> ${team.evt.left} 秒`;
      $(".sv-fog").hidden = !(E && E.id === 1); $(".sv-rain").hidden = !(E && E.id === 0);
      if (team.boss && sn.nboss) { bo.hidden = false; bo.querySelector("span").textContent = ET[team.boss.type].n; bo.querySelector("i").style.width = Math.max(0, team.boss.hp * 100) + "%"; } else bo.hidden = true;
    }
    $(".sv-mute").textContent = sfx.isMuted() ? "🔇" : "🔊";
  }
  $(".sv-mute").addEventListener("click", () => { sfx.unlock(); sfx.setMuted(!sfx.isMuted()); });
  $(".sv-leave").addEventListener("click", () => back());
  const volEl = $(".sv-vol");
  $(".sv-set").addEventListener("click", () => { volEl.hidden = !volEl.hidden; const v = sfx.getVol(); $("#sv-vm").value = Math.round(v.m * 100); $("#sv-vs").value = Math.round(v.s * 100); });
  volEl.addEventListener("input", (e) => { sfx.unlock(); if (e.target.id === "sv-vm") sfx.setVol({ m: e.target.value / 100 }); else if (e.target.id === "sv-vs") { sfx.setVol({ s: e.target.value / 100 }); sfx.hit(); } });
  const lateEl = $(".sv-latejoin");
  lateEl.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const box = lateEl.querySelector(".sv-late-ch");
    if (b.dataset.late === "open") { box.hidden = !box.hidden; box.innerHTML = CHARS.map((c, i) => `<button data-lc="${i}"><b>${c.n}</b><small>${WEAPONS[c.w].n}</small></button>`).join(""); }
    else if (b.dataset.lc !== undefined) { send({ a: "late", c: +b.dataset.lc }); box.hidden = true; }
  });

  // ------------------------------------------------------------------ 輸入
  const keys = new Set();
  const KMAP = { w: "u", arrowup: "u", s: "d", arrowdown: "d", a: "l", arrowleft: "l", d: "r", arrowright: "r" };
  const onKey = (e) => {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase(), dn = e.type === "keydown";
    if (dn) { sfx.unlock(); if (k === "1" || k === "2" || k === "3" || k === "4") pick(+k - 1); else if (k === "r") cx("reroll"); else if (k === "x") cx("skip"); else if (k === "m") sfx.setMuted(!sfx.isMuted()); }
    if (KMAP[k]) { if (dn) keys.add(KMAP[k]); else keys.delete(KMAP[k]); e.preventDefault(); }
  };
  const releaseAll = () => { keys.clear(); joy = null; joyEl.hidden = true; };
  window.addEventListener("keydown", onKey); window.addEventListener("keyup", onKey); window.addEventListener("blur", releaseAll);
  const joyEl = document.createElement("div"); joyEl.className = "sv-joy"; joyEl.hidden = true; joyEl.innerHTML = "<i></i>"; root.querySelector(".sv").appendChild(joyEl);
  cv.addEventListener("pointerdown", (e) => {
    sfx.unlock();
    const meSn = snaps.length && snaps[snaps.length - 1].ps.find((p) => p.seat === seat);
    if (phase === "play" && (seat < 0 || (meSn && meSn.down))) { spectate++; return; }
    joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
    joyEl.hidden = false; joyEl.style.left = e.clientX + "px"; joyEl.style.top = e.clientY + "px"; joyEl.firstChild.style.transform = "translate(0,0)";
    try { cv.setPointerCapture(e.pointerId); } catch {}
  });
  cv.addEventListener("pointermove", (e) => {
    if (!joy || e.pointerId !== joy.id) return;
    let dx = (e.clientX - joy.ox) / 55, dy = (e.clientY - joy.oy) / 55; const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    joy.x = Math.abs(dx) < 0.12 ? 0 : dx; joy.y = Math.abs(dy) < 0.12 ? 0 : dy;
    joyEl.firstChild.style.transform = `translate(${dx * 40}px,${dy * 40}px)`;
  });
  const joyEnd = (e) => { if (joy && e.pointerId === joy.id) { joy = null; joyEl.hidden = true; } };
  cv.addEventListener("pointerup", joyEnd); cv.addEventListener("pointercancel", joyEnd);

  // ------------------------------------------------------------------ 事件（伺服器說發生了什麼）→ 特效與音效
  let shake = 0;
  const pname = (s) => (team && team.players.find((p) => p.seat === s) ? team.players.find((p) => p.seat === s).name : `俠客${s + 1}`);
  function handleEv(e) {
    switch (e.k) {
      case EV.HIT: if (texts.length < 70) texts.push({ x: e.x + (Math.random() - 0.5) * 12, y: e.y, v: e.v & 0x7fff, crit: !!(e.v & 0x8000), t: 0 }); sfx.hit(); break;
      case EV.DIE: {
        const T = ET[e.v], n = T.boss ? 70 : T.elite ? 22 : 5;
        for (let i = 0; i < n && parts.length < 500; i++) { const a = Math.random() * TAU, sp = (T.boss ? 320 : 150) * (0.3 + Math.random()); parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, life: 0.45 + Math.random() * 0.5, max: 0.95, r: 1.8 + Math.random() * (T.boss ? 6 : 3.2), c: T.boss ? "80,20,20" : "14,12,10" }); }
        if (T.elite || T.boss) { shake = Math.max(shake, T.boss ? 14 : 5); fxs.push({ kind: "splat", x: e.x, y: e.y, r: T.sz * 0.7, t: 0, life: 0.6 }); }
        sfx.kill(); break;
      }
      case EV.THUNDER: fxs.push(D.thunderFx(e.x, e.y, e.v)); sfx.thunder(); break;
      case EV.BOSS: banner(`${ET[e.v].n} 現身！`, "boss"); sfx.boss(); shake = 10; break;
      case EV.LEVEL: fxs.push({ kind: "lv", x: e.x, y: e.y, t: 0, life: 0.8, seat: e.v }); if (e.v === seat) { sfx.level(); toast("升級！"); } break;
      case EV.EVOLVE: { const s = e.v & 7, W = WEAPONS[WLIST[e.v >> 3]]; banner(`${pname(s)} 的「${W.n}」進化為「${W.evo}」！`, "evo"); sfx.evolve(); fxs.push({ kind: "lv", x: e.x, y: e.y, t: 0, life: 1.2, seat: s, big: 1 }); break; }
      case EV.CHEST: if (e.v === seat) { toast("寶箱：回復生命、獲得經驗"); } sfx.chest(); break;
      case EV.HEAL: if (e.v === seat) toast("靈芝：回復生命"); sfx.heal(); break;
      case EV.MAGNET: toast("磁石：所有經驗寶石飛向" + pname(e.v)); break;
      case EV.DOWN: toast(`${pname(e.v)} 倒下了！`); sfx.down(); break;
      case EV.REVIVE: toast((e.v & 16) ? `${pname(e.v & 15)} 使用復活，原地起身！` : `${pname(e.v)} 被扶起來了`); sfx.revive(); if (e.v & 16) shake = Math.max(shake, 8); break;
      case EV.FX: {
        const id = e.v & 31, ang = (((e.v >> 5) & 127) / 127) * TAU, R = (((e.v >> 12) & 15) + 1) * 16;
        if (id === 1) { fxs.push({ kind: "slash", x: e.x, y: e.y, a: ang, R, t: 0, life: 0.32 }); sfx.sword(); }
        else if (id === 2) { fxs.push({ kind: "quake", x: e.x, y: e.y, R, t: 0, life: 0.55 }); shake = Math.max(shake, 7); sfx.thunder(); }
        else if (id === 3) { fxs.push({ kind: "bell", x: e.x, y: e.y, R, t: 0, life: 0.65 }); sfx.chest(); }
        else if (id === 5) { fxs.push({ kind: "drop", x: e.x, y: e.y, R, t: 0, life: 0.55 }); sfx.sword(); if (R > 90) shake = Math.max(shake, 8); }
        else if (id === 6) { fxs.push({ kind: "ghost", x: e.x, y: e.y, t: 0, life: 0.45 }); sfx.revive(); }
        else if (id === 7) { fxs.push({ kind: "brush", x: e.x, y: e.y, a: ang, R: (((e.v >> 12) & 15) + 1) * 40, t: 0, life: 0.4 }); sfx.ink(); }
        else if (id === 8) { fxs.push({ kind: "boom", x: e.x, y: e.y, R, t: 0, life: 0.5 }); shake = Math.max(shake, 5); sfx.fire(); }
        else if (id === 4) { fxs.push({ kind: "burst", x: e.x, y: e.y, R, t: 0, life: 0.5 }); sfx.level(); shake = Math.max(shake, 4); }
        break;
      }
      case EV.SWARM: banner("蝠群來襲！", "boss"); sfx.swarm(); break;
      case EV.EVENT: { const E = EVENTS[e.v]; if (E) { banner(E.n, E.good ? "evo" : "boss"); toast(E.d); E.good ? sfx.chest() : sfx.swarm(); } break; }
      case EV.ITEM: {
        const t = e.v >> 3, s = e.v & 7, I = ITEMS[t]; if (!I) break;
        toast(`${pname(s)} 撿到${I.n}：${I.d}`);
        if (t === 3) { shake = Math.max(shake, 14); fxs.push({ kind: "burst", x: e.x, y: e.y, R: 260, t: 0, life: 0.7 }); sfx.thunder(); }
        else if (t === 4) { fxs.push({ kind: "bell", x: e.x, y: e.y, R: 240, t: 0, life: 0.8 }); sfx.chest(); }
        else { fxs.push({ kind: "lv", x: e.x, y: e.y, t: 0, life: 0.8, seat: s }); sfx.level(); }
        break;
      }
      default: break;
    }
  }

  // ------------------------------------------------------------------ 每格更新
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  let prevHp = 0;
  function update(dt, now) {
    clock += dt;
    while (evq.length && evq[0].at <= now) handleEv(evq.shift().e);
    for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; } p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.93; p.vy *= 0.93; }
    for (let i = texts.length - 1; i >= 0; i--) { texts[i].t += dt; if (texts[i].t > 0.75) { texts[i] = texts[texts.length - 1]; texts.pop(); } }
    for (let i = fxs.length - 1; i >= 0; i--) { fxs[i].t += dt; if (fxs[i].t > fxs[i].life) { fxs[i] = fxs[fxs.length - 1]; fxs.pop(); } }
    shake *= Math.exp(-dt * 7);
    if (phase !== "play" || !snaps.length) { cam.x = AW / 2 + Math.sin(clock * 0.07) * 500; cam.y = AH / 2 + Math.cos(clock * 0.05) * 400; return; }
    const sn = snaps[snaps.length - 1], meSn = sn.ps.find((p) => p.seat === seat);
    let x = joy ? joy.x : (keys.has("r") ? 1 : 0) - (keys.has("l") ? 1 : 0), y = joy ? joy.y : (keys.has("d") ? 1 : 0) - (keys.has("u") ? 1 : 0);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    if (me && me.pause) { x = 0; y = 0; }
    if (seat >= 0 && now - lastSend >= 50) { lastSend = now; seq = (seq + 1) & 0xffff; send({ a: "in", s: seq, x: +x.toFixed(2), y: +y.toFixed(2) }); pending.push({ s: seq, x, y }); if (pending.length > 24) pending.shift(); }
    const alive = meSn && !meSn.down;
    if (alive && pred.ok) { const spd = me ? me.spd : 190; pred.x = clamp(pred.x + x * spd * dt, 16, AW - 16); pred.y = clamp(pred.y + y * spd * dt, 16, AH - 16); }
    let tx = pred.x, ty = pred.y;
    if (!alive) { const al = sn.ps.filter((p) => !p.down && !p.left); const t = al.length ? al[((spectate % al.length) + al.length) % al.length] : sn.ps[0]; if (t) { tx = t.x; ty = t.y; } }
    const k = 1 - Math.exp(-dt * 12);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
    if (meSn) { if (meSn.hp < prevHp - 0.5) { sfx.hurt(); shake = Math.max(shake, 4); } prevHp = meSn.hp; }
    root.querySelector(".sv").classList.toggle("lowhp", !!(meSn && !meSn.down && meSn.hp / meSn.maxhp < 0.3));
    if (now - hudAt > 100) { hudAt = now; updateHud(sn); if (me && me.choices) { const t = lvEl.querySelector(".sv-lv-t"); if (t) t.textContent = me.ctime; } }
  }

  // ------------------------------------------------------------------ 畫面
  const ix = new Float32Array(1500), iy = new Float32Array(1500), ord = new Uint16Array(1500);
  function resize() {
    cw = root.clientWidth || 1280; ch = root.clientHeight || 720; dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    scale = ch / VH; vw = cw / scale; vh = VH;
    if (vw > MAXV) { scale = cw / MAXV; vw = MAXV; vh = ch / scale; }
    if (Math.min(cw, ch) < 600) { scale = Math.sqrt((cw * ch) / (1000 * 560)); vw = cw / scale; vh = ch / scale; }   // 手機：直式、橫式都看到差不多大的範圍
    root.querySelector(".sv").classList.toggle("sv-phone", Math.min(cw, ch) < 600);
    root.querySelector(".sv").classList.toggle("sv-tall", ch > cw);
  }
  const ro = new ResizeObserver(resize); ro.observe(root); resize();

  function draw(now) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#14120e"; g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0;
    g.translate(vw / 2 - cam.x + sx, vh / 2 - cam.y + sy);
    D.drawArena(g, cam.x, cam.y, vw, vh);
    D.drawDecor(g, cam.x, cam.y, vw, vh);
    D.drawBorder(g, cam.x, cam.y, vw, vh);
    if (phase !== "play" || !snaps.length) return;

    const R = now - DELAY;
    let a = snaps[0], b = snaps[0];
    for (let i = 0; i < snaps.length; i++) { if (snaps[i].rt <= R) a = snaps[i]; if (snaps[i].rt > R) { b = snaps[i]; break; } b = snaps[i]; }
    if (a === b) { /* 資料還沒到：停在最新的一份 */ }
    const al = a === b ? 1 : clamp((R - a.rt) / (b.rt - a.rt), 0, 1);
    if (!a.idx) { a.idx = new Int16Array(1500).fill(-1); for (let j = 0; j < a.ne; j++) a.idx[a.eid[j]] = j; }
    const tNow = a.t + (b.t - a.t) * al;

    // 玩家位置（自己用預測，其他人內插）
    const pos = {};
    for (const p of b.ps) {
      const q = a.ps.find((u) => u.seat === p.seat);
      let x = p.x, y = p.y;
      if (q && !p.down) { const dx = p.x - q.x, dy = p.y - q.y; if (Math.abs(dx) < 300 && Math.abs(dy) < 300) { x = q.x + dx * al; y = q.y + dy * al; } }
      if (p.seat === seat && !p.down && pred.ok) { x = pred.x; y = pred.y; }
      pos[p.seat] = { x, y, p, mv: q ? Math.hypot(p.x - q.x, p.y - q.y) > 0.5 : false };
    }
    // 火圈、墨潮、墨海領域
    b.zones.forEach((z, i) => D.drawZone(g, z, clock, i));
    for (const r of a.rings) D.drawInkRing(g, { ...r, prog: clamp(r.prog + (R - a.rt) / 650, 0, 1) });
    if (team) for (const tp of team.players) { const w = tp.w.find((v) => v[0] === "ink" && v[2]), pp = pos[tp.seat]; if (w && pp && !pp.p.down) D.drawAura(g, pp.x, pp.y, 215 * tp.area, clock); }
    // 寶石、拾取物
    for (let i = 0; i < b.ng; i++) { const s = D.gemSprite(b.gk[i]); g.drawImage(s, b.gx[i] - s.u / 2, b.gy[i] - s.u / 2 + Math.sin(clock * 4 + i) * 1.2, s.u, s.u); }
    for (const k of b.pk) { const s = D.pickupSprite(k.type), bob = Math.sin(clock * 3 + k.x) * 3; g.drawImage(s, k.x - s.u / 2, k.y - s.u / 2 - 6 + bob, s.u, s.u); }

    // 敵人：內插位置，由上到下畫
    let n = 0;
    for (let j = 0; j < b.ne; j++) {
      const id = b.eid[j], ia = a.idx[id];
      let x = b.ex[j], y = b.ey[j];
      if (ia >= 0 && a.ety[ia] === b.ety[j]) { const dx = x - a.ex[ia], dy = y - a.ey[ia]; if (Math.abs(dx) < 250 && Math.abs(dy) < 250) { x = a.ex[ia] + dx * al; y = a.ey[ia] + dy * al; if (Math.abs(dx) > 0.3) flip[id] = dx < 0 ? 1 : 0; } }
      if (Math.abs(x - cam.x) > vw / 2 + 120 || Math.abs(y - cam.y) > vh / 2 + 120) continue;
      ix[j] = x; iy[j] = y; ord[n++] = j;
    }
    const view = ord.subarray(0, n); view.sort((p, q) => iy[p] - iy[q]);
    for (let k = 0; k < n; k++) {
      const j = view[k], id = b.eid[j], t = b.ety[j], T = ET[t], x = ix[j], y = iy[j];
      const s = D.enemySprite(t, flip[id], b.efl[j]), bob = T.boss ? 0 : Math.sin(clock * 9 + id) * 1.6;
      g.fillStyle = "rgba(40,32,22,.22)"; g.beginPath(); g.ellipse(x, y + T.r * 0.55, T.r * 0.95, T.r * 0.38, 0, 0, TAU); g.fill();
      const hh = s.v || s.u, top = s.v ? y + T.r * 0.45 - s.v : y - s.u * 0.62; if (b.est[j]) { g.strokeStyle = "rgba(110,190,255,.9)"; g.lineWidth = 2.5; g.beginPath(); g.ellipse(x, y + T.r * 0.55, T.r * 1.1, T.r * 0.45, 0, 0, TAU); g.stroke(); for (let q = 0; q < 3; q++) { const aa = clock * 5 + q * 2.1; g.fillStyle = "rgba(255,230,120,.95)"; g.beginPath(); g.arc(x + Math.cos(aa) * 12, top + bob + 4 + Math.sin(aa) * 4, 2.6, 0, TAU); g.fill(); } }
      g.drawImage(s, x - s.u / 2, top + bob, s.u, hh);
      if ((T.elite || T.boss) && b.ehp[j] < 255) { const w = Math.min(160, (s.v ? s.u : T.sz) * 0.7); g.fillStyle = "rgba(20,16,12,.8)"; g.fillRect(x - w / 2, top - 9, w, 5); g.fillStyle = "#c0392b"; g.fillRect(x - w / 2 + 1, top - 8, (w - 2) * (b.ehp[j] / 255), 3); }
    }
    // 玩家
    const seats = Object.keys(pos).map(Number).sort((p, q) => pos[p].y - pos[q].y);
    for (const sIdx of seats) {
      const { x, y, p, mv } = pos[sIdx], tp = team && team.players.find((u) => u.seat === sIdx), ch = tp ? tp.ch : (lobby && lobby.seats[sIdx] ? lobby.seats[sIdx].ch : 0);
      if (p.left) continue;
      const fr = mv || (sIdx === seat && (keys.size || joy)) ? Math.floor(clock * 9) % 2 : 0, fl = Math.cos(p.ang) < 0;
      const s = D.playerSprite(ch, sIdx, fr, fl), pw = s.v ? s.u : 64, ph = s.v || 64, pty = s.v ? y + 26 - ph : y - 34;
      g.strokeStyle = SEAT_COLORS[sIdx]; g.globalAlpha = 0.85; g.lineWidth = 2.5; g.beginPath(); g.ellipse(x, y + 23, 21, 7.5, 0, 0, TAU); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = "rgba(40,32,22,.28)"; g.beginPath(); g.ellipse(x, y + 22, 15, 6, 0, 0, TAU); g.fill();
      if (p.med && !p.down) D.drawMed(g, x, y, clock);
      if (tp && !p.down) { const fw = tp.w.find((u) => u[0] === "fs"); if (fw) D.drawFireAura(g, x, y, (95 + 7 * fw[1]) * tp.area * (fw[2] ? 1.5 : 1), clock); }
      if (sIdx === seat && !p.down && me && me.core && me.core.k === "shield") D.drawShield(g, x, y, me.core.v, clock);
      g.save();
      if (p.down) { g.translate(x, y + 8); g.rotate(-Math.PI / 2); g.globalAlpha = 0.55; g.drawImage(s, -pw / 2, -ph / 2, pw, ph); g.restore();
        g.strokeStyle = "rgba(20,16,12,.5)"; g.lineWidth = 5; g.beginPath(); g.arc(x, y, 34, 0, TAU); g.stroke();
        g.strokeStyle = SEAT_COLORS[sIdx]; g.lineWidth = 5; g.beginPath(); g.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + TAU * p.rev); g.stroke(); }
      else { if (p.inv && Math.floor(now / 70) % 2) g.globalAlpha = 0.45; g.drawImage(s, x - pw / 2, pty + (fr ? -2 : 0), pw, ph); g.restore(); }
      g.font = "bold 13px sans-serif"; g.textAlign = "center"; g.lineWidth = 3; g.strokeStyle = "rgba(242,236,220,.9)"; g.fillStyle = SEAT_COLORS[sIdx];
      const nm = tp ? tp.name : pname(sIdx); const ny = s.v ? pty - 6 : y - 50; g.strokeText(nm, x, ny); g.fillText(nm, x, ny);
      if (sIdx === seat && !p.down) { g.fillStyle = SEAT_COLORS[sIdx]; g.beginPath(); const my = (s.v ? pty - 6 : y - 50) - 20; g.moveTo(x - 5, my); g.lineTo(x + 5, my); g.lineTo(x, my + 8); g.fill(); }
      if (!p.down) { const w = 38; g.fillStyle = "rgba(20,16,12,.75)"; g.fillRect(x - w / 2, y + 30, w, 5); g.fillStyle = p.hp / p.maxhp < 0.3 ? "#e0553a" : "#4aa86a"; g.fillRect(x - w / 2 + 1, y + 31, (w - 2) * Math.max(0, p.hp / p.maxhp), 3); }
    }
    // 劍陣
    if (team) for (const tp of team.players) {
      const w = tp.w.find((v) => v[0] === "orb"), pp = pos[tp.seat]; if (!w || !pp || pp.p.down || pp.p.left) continue;
      const sp = D.orbSprite(w[2] ? 1 : 0);
      for (const [x, y, ang] of orbitSwords({ lv: w[1], evo: !!w[2] }, tNow, pp.x, pp.y, tp.area)) { g.save(); g.translate(x, y); g.rotate(ang); g.drawImage(sp, -sp.u / 2, -sp.v / 2, sp.u, sp.v); g.restore(); }
    }
    // 飛劍、暗器、敵方彈幕
    const dtp = clamp((R - a.rt) / 1000, 0, 0.15);
    for (const p of a.pj) { const sp = p.k === 9 ? D.daggerSprite(0) : p.k >= 4 ? D.projSprite(p.k) : p.k < 2 ? D.swordSprite(p.k) : D.daggerSprite(p.k - 2); if (!sp) continue; const v = SP_PJ[p.k] * dtp; g.save(); g.translate(p.x + Math.cos(p.a) * v, p.y + Math.sin(p.a) * v); if (p.k === 3) g.rotate(clock * 12); else if (p.k === 5 || p.k === 11) g.rotate(clock * 16); else if (p.k === 8) g.rotate(clock * 3); else g.rotate(p.a + (p.k === 7 ? Math.PI / 2 : p.k === 10 ? -Math.PI / 2 : 0)); g.drawImage(sp, -sp.u / 2, -sp.v / 2, sp.u, sp.v); g.restore(); }
    const eb = D.bulletSprite();
    for (const p of a.eb) { const v = SP_EB[p.k] * dtp; g.drawImage(eb, p.x + Math.cos(p.a) * v - eb.u / 2, p.y + Math.sin(p.a) * v - eb.u / 2, eb.u, eb.u); }
    // 特效
    for (const f of fxs) {
      if (f.kind === "th") D.drawThunder(g, f);
      else if (f.kind === "slash" || f.kind === "quake" || f.kind === "bell" || f.kind === "burst" || f.kind === "drop" || f.kind === "ghost" || f.kind === "brush" || f.kind === "boom") D.drawFx(g, f);
      else if (f.kind === "splat") { const k = 1 - f.t / f.life; g.fillStyle = `rgba(14,12,10,${0.3 * k})`; g.beginPath(); g.arc(f.x, f.y, f.r * (1.6 - k * 0.6), 0, TAU); g.fill(); }
      else if (f.kind === "lv") { const k = f.t / f.life, pp = pos[f.seat], x = pp ? pp.x : f.x, y = pp ? pp.y : f.y; g.strokeStyle = `rgba(232,190,70,${1 - k})`; g.lineWidth = f.big ? 7 : 4; g.beginPath(); g.arc(x, y, 20 + k * (f.big ? 160 : 90), 0, TAU); g.stroke(); g.save(); g.globalCompositeOperation = "lighter"; const gr = g.createRadialGradient(x, y, 0, x, y, 60 + k * 50); gr.addColorStop(0, `rgba(255,220,120,${0.45 * (1 - k)})`); gr.addColorStop(1, "rgba(255,200,80,0)"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 110, 0, TAU); g.fill(); g.restore(); }
    }
    for (const p of parts) { g.fillStyle = `rgba(${p.c},${Math.max(0, p.life / p.max)})`; g.beginPath(); g.arc(p.x, p.y, p.r, 0, TAU); g.fill(); }
    g.textAlign = "center"; g.lineJoin = "round";
    for (const t of texts) { const k = t.t / 0.75; g.globalAlpha = 1 - k * k; g.font = `bold ${t.crit ? 21 : 15}px sans-serif`; g.lineWidth = 3.5; g.strokeStyle = "rgba(246,240,224,.95)"; g.fillStyle = t.crit ? "#c4561a" : "#2a2420"; const yy = t.y - k * 34; g.strokeText(t.v, t.x, yy); g.fillText(t.v, t.x, yy); }
    g.globalAlpha = 1;
  }

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (ts - last) / 1000); last = ts;
    update(dt, ts); draw(ts);
  }
  raf = requestAnimationFrame(frame);
  connect();

  return () => {
    closed = true; cancelAnimationFrame(raf); ro.disconnect();
    sfx.stopMusic(); window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKey); window.removeEventListener("blur", releaseAll);
    try { ws && ws.close(); } catch {}
  };
}
