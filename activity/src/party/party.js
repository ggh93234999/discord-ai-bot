// 派對遊戲（誰是臥底、你畫我猜、妙語說書人）前端共用：連線、身分、圖片網址、倒數、大廳。
import { attachRules } from "../rules.js";
import "./party.css";
import { wsUrl } from "../gomoku.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function myName(env) { let n = ""; try { n = localStorage.getItem("pokername") || ""; } catch {} return n || (env.session && env.session.name) || ""; }
export function clientId() { let id = ""; try { id = localStorage.getItem("sv_cid") || ""; if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("sv_cid", id); } } catch { id = "t" + Math.random().toString(36).slice(2); } return id; }
export const imgUrl = (env, p) => (env.inDiscord ? `/.proxy/${p}` : new URL(p, location.href).pathname);

// 連線：自動重連；onMsg 收到 {t, ...}
export function connect(env, t, onMsg, connEl) {
  let ws = null, closed = false, retry = 0;
  const send = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t, ...o })); };
  function open() {
    if (closed) return;
    ws = new WebSocket(wsUrl(env.inDiscord));
    ws.onopen = () => { retry = 0; connEl.hidden = true; send({ a: "join", room: env.instanceId, name: myName(env), token: (env.session && env.session.token) || "", cid: clientId() }); };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.t === t) onMsg(m); };
    ws.onclose = () => { if (closed) return; connEl.hidden = false; connEl.textContent = "連線中斷，重新連線…"; setTimeout(open, Math.min(5000, 700 * ++retry)); };
  }
  open();
  return { send, close() { closed = true; try { ws && ws.close(); } catch {} } };
}

// 倒數：伺服器給剩幾毫秒，這裡記下收到的時間自己倒數
export function timer(el) {
  let end = 0, iv = setInterval(tick, 250);
  function tick() { if (!end) { el.textContent = ""; return; } const s = Math.max(0, Math.ceil((end - Date.now()) / 1000)); el.textContent = s ? `${s} 秒` : ""; el.classList.toggle("hurry", s > 0 && s <= 10); }
  return { set(ms) { end = ms ? Date.now() + ms : 0; tick(); }, stop() { clearInterval(iv); } };
}

// 外框：標題列＋內容
export function shell(root, cls, title, sub, rulesKey) {
  root.innerHTML = `<div class="pt ${cls}">
    <header class="pt-top"><button class="pt-back" type="button">← 選單</button><div class="pt-ttl"><b>${title}</b><span class="pt-sub">${sub}</span></div><button class="pt-end" type="button" hidden>結束</button><span class="pt-timer"></span></header>
    <main class="pt-main"></main>
    <div class="pt-conn" hidden>連線中…</div><div class="pt-toast" hidden></div>
  </div>`;
  const el = root.querySelector(".pt");
  if (rulesKey) attachRules(el, rulesKey);
  const endB = el.querySelector(".pt-end");
  let endH = 0, endFn = null;
  endB.onclick = () => {
    if (endB.dataset.sure) { clearTimeout(endH); delete endB.dataset.sure; endB.textContent = "結束"; endB.hidden = true; endFn && endFn(); return; }
    endB.dataset.sure = "1"; endB.textContent = "確定？";
    endH = setTimeout(() => { delete endB.dataset.sure; endB.textContent = "結束"; }, 4000);
  };
  return { el, endBtn(show, fn) { endFn = fn; if (!show && endB.dataset.sure) { clearTimeout(endH); delete endB.dataset.sure; endB.textContent = "結束"; } endB.hidden = !show; }, main: el.querySelector(".pt-main"), conn: el.querySelector(".pt-conn"), timer: timer(el.querySelector(".pt-timer")), back: el.querySelector(".pt-back"), sub: el.querySelector(".pt-sub"),
    toast(text, ms = 2600) { const t = el.querySelector(".pt-toast"); t.textContent = text; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, ms); } };
}

// 大廳的玩家名單
export function lobbyList(st) {
  const rows = st.players.map((p, i) => `<li class="${i === st.you ? "me" : ""}">${esc(p.name)}${i === st.you ? "<em>（你）</em>" : ""}</li>`).join("");
  return `<ul class="pt-plist">${rows || "<li class='empty'>還沒有人坐下</li>"}</ul>
    <p class="pt-note">${st.you >= 0 ? `<button class="pt-link" data-act="stand" type="button">起來旁觀</button>` : `<button class="pt-btn small" data-act="sit" type="button">坐下來玩</button>`}${st.watchers ? `　另外有 ${st.watchers} 人在旁觀` : ""}</p>`;
}
export function seg(name, label, opts, cur, disabled) {
  return `<div class="pt-seg" data-k="${name}"><span>${label}</span>${opts.map(([v, t]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}"${disabled ? " disabled" : ""}>${esc(t)}</button>`).join("")}</div>`;
}
