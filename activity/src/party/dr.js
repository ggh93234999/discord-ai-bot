// 你畫我猜：畫面、畫布、搶答（規則、出題、判斷都在伺服器 server/games/party/draw.js）
import { esc, connect, shell, lobbyList, seg, imgUrl } from "./party.js";

const COLORS = ["#1d1b18", "#b3261e", "#245a7a", "#2c6e3f", "#c98a1b", "#7a4a2a"];
const SIZES = [[4, "細"], [10, "中"], [24, "粗"]];
const PAPER = "#fffdf8";
export function mountDr(root, { env, back }) {
  const ui = shell(root, "dr", "你畫我猜", "連線中…", "draw");
  ui.main.innerHTML = `<div class="lobbyv"></div>
  <div class="gamev" hidden><div class="pt-grid">
    <div>
      <div class="wordbar"><span class="w"></span><span class="pt-hint info"></span></div>
      <div class="stage"><canvas></canvas><img alt="大笨bot 的畫" hidden><div class="tiles" hidden></div><div class="choose" hidden></div></div>
      <div class="tools" hidden>
        ${COLORS.map((c, i) => `<button class="col" type="button" data-col="${c}" style="background:${c}" aria-label="顏色" aria-pressed="${i === 0}"></button>`).join("")}
        <button type="button" data-col="eraser" aria-pressed="false">橡皮擦</button>
        ${SIZES.map(([w, t], i) => `<button type="button" data-w="${w}" aria-pressed="${i === 1}">${t}</button>`).join("")}
        <button type="button" data-act="undo">復原</button><button type="button" data-act="wipe">清空</button><button type="button" data-act="skip">放棄這題</button>
      </div>
      <div class="pt-box result" hidden></div>
    </div>
    <div>
      <div class="pt-box"><h2>分數</h2><ul class="pt-score"></ul></div>
      <div class="pt-box"><div class="chat"></div><form class="pt-row gf"><input class="pt-input gi" maxlength="24" placeholder="打字猜答案" autocomplete="off"><button class="pt-btn small" type="submit">送出</button></form></div>
    </div>
  </div></div>`;
  const $ = (s) => ui.main.querySelector(s);
  const cv = $("canvas"), ctx = cv.getContext("2d"), img = $(".stage img"), tiles = $(".tiles");
  let st = null, strokes = [], color = COLORS[0], width = 10, myStroke = null, sendBuf = [], lastSend = 0, tileOrder = [], tileTurn = "", recvAt = 0;
  const net = connect(env, "dr", (m) => {
    if (m.a === "state") { recvAt = Date.now(); st = m; render(); }
    else if (m.a === "strokes") { strokes = m.list.map((s) => ({ ...s, p: s.p.slice() })); redraw(); }
    else if (m.a === "st") { let s = strokes.find((x) => x.id === m.id); if (!s) { s = { id: m.id, c: m.c, w: m.w, p: [] }; strokes.push(s); } const from = s.p.length; s.p.push(...m.p); drawPart(s, Math.max(0, from - 2)); }
    else if (m.a === "clear") { strokes = []; redraw(); }
    else if (m.a === "close") ui.toast(`「${m.text}」很接近了！`);
    else if (m.a === "err") ui.toast(m.text);
    else if (m.a === "kicked") { net.close(); ui.conn.hidden = false; ui.conn.textContent = "你在別的視窗開了這個遊戲，這裡先停了。"; }
  }, ui.conn);
  ui.back.onclick = () => back();

  // ── 畫布（座標統一 0～1000 × 0～750）
  function fit() { const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); cv.width = Math.max(1, r.width * d); cv.height = Math.max(1, r.height * d); redraw(); }
  const ro = new ResizeObserver(fit); ro.observe(cv);
  const sx = () => cv.width / 1000, sy = () => cv.height / 750;
  function redraw() { ctx.fillStyle = PAPER; ctx.fillRect(0, 0, cv.width, cv.height); for (const s of strokes) drawPart(s, 0); }
  function drawPart(s, from) {
    const p = s.p; if (p.length < 2) return;
    ctx.strokeStyle = s.c === "eraser" ? PAPER : s.c; ctx.lineWidth = s.w * sx(); ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(p[from] * sx(), p[from + 1] * sy());
    if (p.length === 2) ctx.lineTo(p[0] * sx() + .1, p[1] * sy());
    for (let k = from + 2; k < p.length; k += 2) ctx.lineTo(p[k] * sx(), p[k + 1] * sy());
    ctx.stroke();
  }
  const amDrawer = () => st && st.phase === "draw" && st.drawer === st.you && !st.botImg;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round((e.clientY - r.top) / r.height * 750)]; };
  cv.addEventListener("pointerdown", (e) => {
    if (!amDrawer()) return;
    e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {}
    const [x, y] = pos(e);
    myStroke = { id: Math.random().toString(36).slice(2, 10), c: color, w: color === "eraser" ? width * 2.5 : width, p: [x, y] };
    strokes.push(myStroke); sendBuf = [x, y]; drawPart(myStroke, 0); flush(true);
  });
  cv.addEventListener("pointermove", (e) => {
    if (!myStroke) return;
    const [x, y] = pos(e), p = myStroke.p;
    if (Math.abs(x - p[p.length - 2]) + Math.abs(y - p[p.length - 1]) < 3) return;
    p.push(x, y); sendBuf.push(x, y); drawPart(myStroke, p.length - 4); flush(false);
  });
  const endStroke = () => { if (myStroke) { flush(true); myStroke = null; } };
  cv.addEventListener("pointerup", endStroke); cv.addEventListener("pointercancel", endStroke);
  function flush(force) {
    if (!myStroke || !sendBuf.length) return;
    if (!force && Date.now() - lastSend < 40 && sendBuf.length < 200) return;
    net.send({ a: "st", id: myStroke.id, c: myStroke.c, w: myStroke.w, p: sendBuf }); sendBuf = []; lastSend = Date.now();
  }
  $(".tools").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.col) { color = b.dataset.col; for (const x of $(".tools").querySelectorAll("[data-col]")) x.setAttribute("aria-pressed", x === b); }
    else if (b.dataset.w) { width = +b.dataset.w; for (const x of $(".tools").querySelectorAll("[data-w]")) x.setAttribute("aria-pressed", x === b); }
    else if (b.dataset.act) net.send({ a: b.dataset.act });
  });
  $(".gf").addEventListener("submit", (e) => { e.preventDefault(); const v = $(".gi").value.trim(); if (v) net.send({ a: "g", text: v }); $(".gi").value = ""; });
  $(".choose").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) net.send({ a: "pick", i: +b.dataset.i }); });

  // ── 電腦畫的圖：一格一格揭開
  function revealTick() {
    if (!st || !st.botImg || st.phase !== "draw") return;
    const tk = st.turn + ":" + st.seed;
    if (tileTurn !== tk) { tileTurn = tk; tileOrder = seededOrder(48, Number(st.seed) || (st.turn + 1) * 7919); tiles.innerHTML = "<i></i>".repeat(48); }     // 順序由伺服器的種子決定，每個人一樣
    const el = st.elapsed + (Date.now() - recvAt), f = Math.min(1, el / (st.total * .85));
    const n = Math.floor(f * 48), cells = tiles.children;
    for (let k = 0; k < 48; k++) cells[tileOrder[k]].style.opacity = k < n ? 0 : 1;
  }
  const rv = setInterval(revealTick, 200);
  function seededOrder(n, seed) {          // 固定種子的洗牌（mulberry32 + Fisher-Yates），同一個種子在每個人的瀏覽器都得到同一個順序
    let a = seed >>> 0;
    const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const o = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
    return o;
  }

  function render() {
    const ph = st.phase;
    ui.timer.set(ph === "draw" || ph === "choose" || ph === "wait" ? st.left : 0);
    ui.sub.textContent = ph === "lobby" ? "大廳" : ph === "over" ? "結束" : `第 ${st.round}/${st.rounds} 輪・${st.players[st.drawer]?.name || ""} 畫`;
    ui.endBtn(st.you >= 0 && ph !== "lobby" && ph !== "over", () => net.send({ a: "end" }));
    $(".lobbyv").hidden = ph !== "lobby"; $(".gamev").hidden = ph === "lobby";
    if (ph === "lobby") return renderLobby();
    const me = st.you, drawer = st.drawer, iDraw = me === drawer;
    const w = $(".wordbar .w"), info = $(".wordbar .info");
    const dn = st.players[drawer]?.name;
    if (ph === "choose") { w.textContent = iDraw ? "選一個題目" : "…"; info.textContent = iDraw ? "" : dn ? `${dn} 正在選題目` : "大笨bot 正在出題…"; }
    else if (ph === "wait") { w.textContent = "…"; info.textContent = `${dn || "電腦"} 正在準備`; }
    else if (ph === "draw") { w.textContent = st.word || st.mask || "？？？"; info.textContent = iDraw ? `你在畫（${st.topic}）` : st.word ? "你猜對了！" : `主題：${st.topic}`; }
    else if (ph === "reveal") { w.textContent = st.word; info.textContent = "答案"; }
    else { w.textContent = "遊戲結束"; info.textContent = ""; }
    const ch = $(".choose");
    ch.hidden = !(ph === "choose" && iDraw && st.choices);
    if (!ch.hidden) ch.innerHTML = st.choices.map((c, i) => `<button type="button" data-i="${i}">${esc(c)}</button>`).join("");
    $(".tools").hidden = !amDrawer();
    img.hidden = tiles.hidden = !(st.botImg && (ph === "draw" || ph === "reveal"));
    if (!img.hidden) { const u = imgUrl(env, st.botImg); if (img.getAttribute("src") !== u) img.src = u; if (ph === "reveal") for (const c of tiles.children) c.style.opacity = 0; else revealTick(); }
    cv.style.cursor = amDrawer() ? "crosshair" : "default";
    const gi = $(".gi"); gi.disabled = ph !== "draw" || iDraw || me < 0; gi.placeholder = me < 0 ? "旁觀中" : iDraw ? "你在畫，不能猜" : st.players[me]?.got ? "你猜對了，可以跟其他猜對的人聊天" : "打字猜答案";
    if (st.players[me]?.got && ph === "draw") gi.disabled = false;
    const sorted = st.players.map((p, i) => ({ ...p, i })).sort((a, b) => b.score - a.score);
    $(".pt-score").innerHTML = sorted.map((p) => `<li class="${p.i === me ? "me" : ""}"><span>${esc(p.name)}${p.i === drawer && ph !== "over" ? " ✎" : ""}${p.got ? " ✓" : ""}${p.off ? "<span class='pt-tag'>離線</span>" : ""}</span><span class="s">${p.score}</span></li>`).join("");
    const chat = $(".chat"), atBottom = chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 30;
    chat.innerHTML = (st.chat || []).map((c) => c.k === "sys" ? `<p class="${c.ok ? "ok" : "sys"}">${esc(c.text)}</p>` : `<p class="${c.secret ? "sec" : ""}"><b>${esc(c.name)}：</b>${esc(c.text)}</p>`).join("");
    if (atBottom) chat.scrollTop = chat.scrollHeight;
    const res = $(".result");
    res.hidden = ph !== "over";
    if (ph === "over") res.innerHTML = `<p class="pt-banner seal">${st.early ? `提前結束，目前最高分：${esc(sorted[0].name)}` : `${esc(sorted[0].name)} 拿下第一！`}</p><div class="pt-row" style="justify-content:center"><button class="pt-btn small again" type="button">再來一局</button></div>`;
  }
  ui.main.addEventListener("click", (e) => { const b = e.target.closest(".again"); if (b) net.send({ a: "again" }); });
  function renderLobby() {
    const dis = st.you < 0, c = st.cfg;
    $(".lobbyv").innerHTML = `<div class="pt-box"><h2>你畫我猜</h2><p class="pt-hint">輪流當畫家，從三個題目挑一個畫出來，其他人打字搶答，越早猜對分數越高，畫家也會加分。題目由大笨bot 依主題即時出題；意思一樣的說法（同義詞、別名）也算對。時間過一段會提示字數、再揭露一兩個字。</p>
      <p class="pt-hint">電腦玩家看得到你的畫，會配合提示一起猜；輪到電腦當畫家時，會拿出一張大笨bot 事先畫好的塗鴉，一格一格揭開給大家猜。</p><p class="pt-hint">第一次玩？按右上角「📖 規則」看完整玩法和計分。</p></div>
      <div class="pt-box"><h2>玩家</h2>${lobbyList(st)}</div>
      <div class="pt-box"><h2>設定</h2>
        ${seg("rounds", "輪數", [[1, "1 輪"], [2, "2 輪"], [3, "3 輪"]], c.rounds, dis)}
        ${seg("time", "每題", [[60, "60 秒"], [80, "80 秒"], [100, "100 秒"]], c.time, dis)}
        ${seg("bots", "電腦", [[0, "不要"], [1, "1 個"], [2, "2 個"], [3, "3 個"]], c.bots, dis)}
        ${seg("botDraw", "電腦畫", [[true, "也要輪流畫"], [false, "只猜不畫"]], c.botDraw, dis)}
        ${seg("topic", "主題", st.topics.map((t) => [t, t]), c.topic, dis)}
        <div class="pt-row" style="margin-top:10px"><button class="pt-btn start" type="button"${dis ? " disabled" : ""}>開始</button></div>
      </div>`;
  }
  $(".lobbyv").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const sg = b.closest(".pt-seg");
    if (sg) { let v = b.dataset.v; v = v === "true" ? true : v === "false" ? false : isNaN(+v) ? v : +v; net.send({ a: "cfg", [sg.dataset.k]: v }); return; }
    if (b.dataset.act) return net.send({ a: b.dataset.act });
    if (b.classList.contains("start")) net.send({ a: "start" });
  });
  return () => { net.close(); ui.timer.stop(); clearInterval(rv); ro.disconnect(); };
}
