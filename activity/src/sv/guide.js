// 水墨倖存者：遊戲說明／圖鑑（分頁、篩選、搜尋、圖文並茂）
import { WEAPONS, PASSIVES, CHARS, ET, ARCANA, EVENTS, ITEMS } from "../../shared/svdata.js";
import * as D from "./svdraw.js";
import { wIcon, pIcon } from "./svicons.js";

// 武器類型、冷卻與傷害（基礎值，尚未計入加成；數值對應伺服器 sim.js）
const WS = {
  sw: ["遠程", "1.14 → 0.5｜進化 0.65", ""], orb: ["近身 持續", "持續旋轉", "12 → 33"], th: ["範圍", "1.9 → 1.0｜進化 1.0", "39 → 102"],
  ink: ["近身 範圍 控場", "2.3 → 1.3", "24.5 → 70"], kn: ["遠程", "0.95 → 0.45｜進化 0.6", "13.5 → 38（每枚）"], fi: ["持續 範圍", "2.4 → 1.4｜進化 1.6", "10 → 31（每跳）"],
  sl: ["近身 範圍", "1.31 → 0.7｜進化 0.8", "29 → 78"], bm: ["遠程", "2.08 → 1.2｜進化 1.4", ""], qk: ["近身 範圍 控場", "3.45 → 2.2｜進化 1.8", "40 → 110"],
  jz: ["持續 範圍", "4.85 → 3.4｜進化 2.8", "12 → 33（每跳）"], fz: ["持續 範圍", "7.8 → 5.5｜進化 4.5", "8.5 → 26（每跳）"], fl: ["追蹤", "1.43 → 0.9｜進化 1.0", ""],
  zl: ["範圍 控場", "6.25 → 4.0｜進化 3.2", ""], wl: ["連鎖", "2.48 → 1.6｜進化 1.4", "27 → 76"], jl: ["遠程", "2.85 → 1.8｜進化 1.6", ""],
  jr: ["範圍", "2.88 → 1.8｜進化 1.4", "27 → 76"], jm: ["近身 範圍", "5.3 → 3.5｜進化 2.5", ""], gc: ["單體", "6.25 → 4.0｜進化 2.6", "80 → 220"],
  pm: ["持續 控場", "3.08 → 2.0｜進化 1.6", ""], ml: ["追蹤", "4.05 → 2.6｜進化 2.0", ""], bs: ["遠程", "2.3 → 1.4｜進化 1.2", "27 → 76"],
  yt: ["單體 控場", "6.75 → 4.5｜進化 3.5", ""], lh: ["近身", "1.72 → 1.1｜進化 0.9", ""], dw: ["持續 範圍 控場", "6.25 → 4.0｜進化 3.0", "7 → 21（每跳）"],
  lx: ["連鎖", "1.9 → 1.2｜進化 1.0", ""], fe: ["追蹤", "1.34 → 0.9｜進化 0.7", ""], gh: ["追蹤", "2.5 → 1.6｜進化 1.4", ""],
  by: ["範圍 持續", "4.8 → 3.0｜進化 2.4", "8 → 22（火海每跳）"], xj: ["近身 範圍", "8.7 → 6.0｜進化 5.0", ""], fs: ["近身 持續", "持續灼燒", "11 → 32"],
};
const WTAGS = ["近身", "遠程", "範圍", "追蹤", "連鎖", "持續", "控場", "單體"];
const TABS = [["how", "玩法"], ["chars", "角色"], ["weap", "武器"], ["pass", "被動"], ["mons", "敵人"]];
const st = { tab: "how", wc: -1, wt: "", q: "", pc: -2, open: new Set() };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const learners = (id) => CHARS.map((c, i) => [c, i]).filter(([c]) => c.wp.includes(id));
const pLearners = (id) => CHARS.map((c, i) => [c, i]).filter(([c]) => c.pp.includes(id));

function weaponCard(id) {
  const W = WEAPONS[id], s = WS[id] || ["", "", ""], P = PASSIVES[W.pair], open = st.open.has(id);
  return `<article class="gw" data-id="${id}">
    <div class="gw-h">${wIcon(id, W.n)}<div><b>${W.n}</b><div class="gw-tags">${s[0].split(" ").filter(Boolean).map((t) => `<i>${t}</i>`).join("")}</div></div></div>
    <p class="gw-d">${W.d}</p>
    <div class="gw-who">${learners(id).map(([c]) => `<span>${c.n}</span>`).join("")}</div>
    <dl class="gw-s"><dt>冷卻（秒）</dt><dd>${s[1] || "—"}</dd>${s[2] ? `<dt>基礎傷害 Lv1 → Lv8</dt><dd>${s[2]}</dd>` : ""}</dl>
    <div class="gw-evo">${pIcon(W.pair, P.n)}<span>滿級＋被動「<b>${P.n}</b>」＋寶箱<br>→ 進化 <b>${W.evo}</b>${W.evod ? `<small>${W.evod}</small>` : ""}</span></div>
    <button class="gw-up" data-up="${id}">${open ? "收起升級內容 ▴" : "看升級內容 ▾"}</button>
    ${open ? `<ul class="gw-ups">${W.ups.map((u, i) => `<li><b>Lv${i + 2}</b>　${u}</li>`).join("")}</ul>` : ""}
  </article>`;
}
function weaponList() {
  const q = st.q.trim();
  const ids = Object.keys(WEAPONS).filter((id) => {
    const W = WEAPONS[id], s = WS[id] || ["", "", ""];
    if (st.wc >= 0 && !CHARS[st.wc].wp.includes(id)) return false;
    if (st.wt && !s[0].split(" ").includes(st.wt)) return false;
    if (q && !(W.n + W.d + W.evo + W.ups.join("")).includes(q)) return false;
    return true;
  });
  return ids.length ? ids.map(weaponCard).join("") : `<p class="g-empty">沒有符合的武器，換個條件看看。</p>`;
}
function passiveList() {
  const ids = Object.keys(PASSIVES).filter((id) => {
    const P = PASSIVES[id];
    if (st.pc === -1) return !P.only;
    if (st.pc >= 0) return CHARS[st.pc].pp.includes(id);
    return true;
  });
  const wOf = (id) => Object.keys(WEAPONS).filter((w) => WEAPONS[w].pair === id).map((w) => WEAPONS[w].n);
  return ids.map((id) => {
    const P = PASSIVES[id], ws = wOf(id);
    return `<article class="gw gp"><div class="gw-h">${pIcon(id, P.n)}<div><b>${P.n}</b><div class="gw-tags">${P.only ? `<i class="ex">${P.only}專屬</i>` : "<i>共用</i>"}</div></div></div>
      <p class="gw-d">${P.d}<small>（每級疊加，最高 5 級）</small></p>
      <div class="gw-who">${pLearners(id).map(([c]) => `<span>${c.n}</span>`).join("")}</div>
      ${ws.length ? `<div class="gp-pair">進化搭配：${ws.map((n) => `<span>${n}</span>`).join("")}</div>` : ""}</article>`;
  }).join("");
}
function charCards() {
  return CHARS.map((c, i) => `<article class="gc"><div class="gc-h"><canvas width="72" height="88" data-gp="${i}"></canvas><div><b>${c.n}</b><small>${c.d}</small><em>生命 ${c.hp}　移速 ${c.sp}</em></div></div>
    <p><b>天賦・${c.tal.n}</b>${c.tal.d}</p>${c.core ? `<p class="core"><b>核心・${c.core.n}</b>${c.core.d}</p>` : ""}
    <h5>可學武器</h5><div class="gc-ic">${c.wp.map((id) => `<span title="${WEAPONS[id].d}">${wIcon(id, WEAPONS[id].n)}<small>${WEAPONS[id].n}${id === c.w ? "（起手）" : ""}</small></span>`).join("")}</div>
    <h5>可學被動</h5><div class="gc-ic">${c.pp.map((id) => `<span title="${PASSIVES[id].d}">${pIcon(id, PASSIVES[id].n)}<small>${PASSIVES[id].n}</small></span>`).join("")}</div></article>`).join("");
}
function monsterCards() {
  const note = ["", "飛行", "", "蛇行", "", "每 70 秒出現", "5 分鐘登場", "10 分鐘登場", "15 分鐘登場，打倒就通關", "速度快", "", "飛行", "皮厚", "蛇行", "會朝你射彈幕", "", "飛行", "又大又慢，很耐打", "速度快、蛇行", "精英：會射三發彈幕，5 分鐘後出現", "精英：10 分鐘後出現"];
  return ET.map((e, i) => `<article class="gm"><canvas width="96" height="100" data-gm="${i}"></canvas><div><b>${e.n}</b>${e.boss ? "<i class='bs'>Boss</i>" : e.elite ? "<i class='el'>精英</i>" : ""}
    <dl><dt>血量</dt><dd>${e.hp.toLocaleString()}</dd><dt>速度</dt><dd>${e.sp}</dd><dt>接觸傷害</dt><dd>${e.d}</dd>${e.xp ? `<dt>經驗</dt><dd>${e.xp}</dd>` : ""}</dl>${note[i] ? `<small>${note[i]}</small>` : ""}</div></article>`).join("")
    + `<p class="g-note">一般怪血量隨時間成長：5 分鐘約 2 倍、10 分鐘約 3.6 倍、15 分鐘約 5.8 倍；人越多怪越硬（每多 1 人一般怪 +18%、Boss +40%）。接觸傷害和移動速度也會慢慢變強。</p>`;
}
function howTo() {
  return `<div class="g-how"><section><h4>操作</h4><p>移動：<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>／方向鍵／滑鼠或手指拖曳。攻擊全自動，打怪掉的經驗寶石靠近就會吸過來。</p></section>
    <section><h4>全隊共用升級</h4><p>經驗與等級全隊共用，誰撿到都算大家的。升級時<b>全員暫停</b>，每個人各自從最多 4 個選項挑 1 個（<kbd>1</kbd>～<kbd>4</kbd>，最多 4 個選項，每個都會標出進化搭配），全部選完才繼續；25 秒沒選會自動選第一個。每人每局有 3 次<b>重抽</b>（<kbd>R</kbd>）、2 次<b>跳過</b>（<kbd>X</kbd>）、2 次<b>封印</b>（點卡片右上角，這個選項整局不再出現）。</p></section>
    <section><h4>技能與進化</h4><p>最多 5 種武器、6 種被動，每種都能升級。每個角色可學的不同，另有天賦和專屬核心機制。武器升到 Lv8，加上配對的被動（至少 1 級），再打開寶箱就會<b>進化</b>。</p></section>
    <section><h4>場上物件</h4><p>寶箱由精英和 Boss 掉落；靈芝回血；磁石會把全場寶石和寶箱吸過來。稀有道具：${Object.values(ITEMS).map((i) => `<b>${i.n}</b>（${i.d}）`).join("、")}，多半由精英掉落。</p></section>
    <section><h4>秘卷</h4><p>擊敗第 5 分鐘和第 10 分鐘的 Boss 後，每人從三卷秘卷中選一卷，效果持續整局：${Object.values(ARCANA).map((a) => `<b>${a.n}</b>`).join("、")}。</p></section>
    <section><h4>隨機事件</h4><p>大約每 2 分鐘會發生一次：${EVENTS.map((e) => `<b>${e.n}</b>（${e.d}）`).join("；")}。</p></section>
    <section><h4>合作與勝負</h4><p>每人每局有 <b>1 次復活</b>（輕鬆難度 2 次）：被打倒的瞬間會自動原地起身（50% 生命、2.5 秒無敵，並震開周圍的怪）。用完之後再被打倒就會躺在地上，隊友站到身邊 3 秒才能扶起來。全員倒下就失敗。5、10、15 分鐘各有一隻 Boss，打倒第三隻「墨魔」就通關。</p></section></div>`;
}
function bar() {
  const chips = (arr, cur, key) => arr.map(([v, n]) => `<button class="gchip${cur === v ? " on" : ""}" data-${key}="${v}">${n}</button>`).join("");
  if (st.tab === "weap") return `<div class="g-bar"><input class="g-q" placeholder="搜尋武器名稱或效果" value="${esc(st.q)}"><div class="g-chips"><span>角色</span>${chips([[-1, "全部"], ...CHARS.map((c, i) => [i, c.n])], st.wc, "wc")}</div><div class="g-chips"><span>類型</span>${chips([["", "全部"], ...WTAGS.map((t) => [t, t])], st.wt, "wt")}</div></div>`;
  if (st.tab === "pass") return `<div class="g-bar"><div class="g-chips"><span>篩選</span>${chips([[-2, "全部"], [-1, "共用"], ...CHARS.map((c, i) => [i, c.n + "可學"])], st.pc, "pc")}</div></div>`;
  return "";
}
export function guideHtml() {
  const body = st.tab === "how" ? howTo() : st.tab === "chars" ? `<div class="g-grid gcs">${charCards()}</div>` : st.tab === "weap" ? `<div class="g-grid" data-list="w">${weaponList()}</div>` : st.tab === "pass" ? `<div class="g-grid">${passiveList()}</div>` : `<div class="g-grid gms">${monsterCards()}</div>`;
  return `<div class="sv-card sv-gcard"><button class="sv-x" data-act="gclose">✕ 關閉</button><h1>遊戲說明・圖鑑</h1>
    <nav class="g-tabs">${TABS.map(([k, n]) => `<button class="${st.tab === k ? "on" : ""}" data-gt="${k}">${n}</button>`).join("")}</nav>${bar()}<div class="g-body">${body}</div></div>`;
}
function paint(root) {
  root.querySelectorAll("canvas[data-gp]").forEach((c) => {
    const spr = D.playerSprite(+c.dataset.gp, 0, 0, false), x = c.getContext("2d");
    if (spr.v) { const k = Math.min(70 / spr.u, 86 / spr.v); x.drawImage(spr, 36 - (spr.u * k) / 2, 87 - spr.v * k, spr.u * k, spr.v * k); } else x.drawImage(spr, 0, 6, 72, 72 * (spr.height / spr.width));
  });
  root.querySelectorAll("canvas[data-gm]").forEach((c) => {
    const spr = D.enemySprite(+c.dataset.gm, false, 0), x = c.getContext("2d");
    if (spr.v) { const k = Math.min(92 / spr.u, 96 / spr.v); x.drawImage(spr, 48 - (spr.u * k) / 2, 98 - spr.v * k, spr.u * k, spr.v * k); } else x.drawImage(spr, 8, 8, 80, 80 * (spr.height / spr.width));
  });
}
export function openGuide(el) {
  const render = (keepScroll) => {
    const sc = el.querySelector(".g-body"), top = keepScroll && sc ? sc.scrollTop : 0;
    el.innerHTML = guideHtml(); el.hidden = false;
    const nb = el.querySelector(".g-body"); if (nb) nb.scrollTop = top;
    paint(el); setTimeout(() => { if (!el.hidden) paint(el); }, 700);
  };
  el.onclick = (e) => {
    if (e.target === el || e.target.closest("[data-act=gclose]")) { el.hidden = true; return; }
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.gt) { st.tab = b.dataset.gt; render(false); }
    else if (b.dataset.wc !== undefined) { st.wc = +b.dataset.wc; render(true); }
    else if (b.dataset.wt !== undefined) { st.wt = b.dataset.wt; render(true); }
    else if (b.dataset.pc !== undefined) { st.pc = +b.dataset.pc; render(true); }
    else if (b.dataset.up) { const id = b.dataset.up; st.open.has(id) ? st.open.delete(id) : st.open.add(id); render(true); }
  };
  el.oninput = (e) => {
    if (!e.target.classList.contains("g-q")) return;
    st.q = e.target.value;
    const list = el.querySelector("[data-list=w]"); if (list) list.innerHTML = weaponList();
  };
  render(false);
}
