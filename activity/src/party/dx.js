// 妙語說書人：畫面與操作（規則、計分、電腦都在伺服器 server/games/party/dixit.js）
// 版面：提示 → 分數小標籤 → 桌面／手牌大格子 → 底部操作列。點牌直接選，牌角的 🔍 才放大。
import { esc, connect, shell, lobbyList, seg, imgUrl } from "./party.js";

export function mountDx(root, { env, back }) {
  const ui = shell(root, "dx", "妙語說書人", "連線中…", "dixit");
  let st = null, zoom = null, lastHtml = "", built = false, pick = null, pickKey = "", clueDraft = "", barSig = "";
  const net = connect(env, "dx", (m) => {
    if (m.a === "state") { st = m; render(); }
    else if (m.a === "err") ui.toast(m.text, 4000);
    else if (m.a === "kicked") { net.close(); ui.conn.hidden = false; ui.conn.textContent = "你在別的視窗開了這個遊戲，這裡先停了。"; }
  }, ui.conn);
  ui.back.onclick = () => back();
  const U = (c) => imgUrl(env, c.url);
  const pn = (i) => esc(st.players[i]?.name || "?");
  const cols = (n) => (n <= 4 ? Math.max(n, 1) : n <= 6 ? 3 : 4);
  const findCard = (id) => (st.hand || []).find((c) => c.id === id) || (st.table || []).find((c) => c.id === id);

  function render() {
    const ph = st.phase, me = st.you;
    ui.timer.set(["tell", "play", "vote", "score"].includes(ph) ? st.left : 0);
    ui.sub.textContent = ph === "lobby" ? "大廳" : ph === "over" ? "結束" : `第 ${st.roundNo} 回・說書人 ${st.players[st.teller]?.name || ""}`;
    ui.endBtn(me >= 0 && ph !== "lobby" && ph !== "over", () => net.send({ a: "end" }));
    if (ph === "lobby") return renderLobby();
    if (!built) { built = true; lastHtml = ""; barSig = ""; ui.main.innerHTML = `<div class="dxbody"></div><div class="dxbar"></div>`; }
    const key = `${st.roundNo}|${ph}`;
    if (key !== pickKey) { pickKey = key; pick = null; clueDraft = ""; }
    const iTell = me === st.teller;
    const canTell = ph === "tell" && iTell, canPlay = ph === "play" && me >= 0 && !iTell && !st.myPlay, canVote = ph === "vote" && me >= 0 && !iTell && !st.myVote;
    const L = st.last;
    let head = "", table = "";
    if (ph === "tell") head = iTell ? `<p class="clue">你是說書人<small>選一張手牌，寫一句話形容它</small></p>` : `<p class="clue">${pn(st.teller)} 正在想題目…</p>`;
    else head = `<p class="clue">「${esc(st.clue)}」<small>${pn(st.teller)} 的提示</small></p>`;
    const cardBtn = (c, k, opts) => {
      const selectable = opts.selectable, isPick = pick === c.id;
      const cls = `cd${isPick ? " pk" : ""}${opts.sel ? " sel" : ""}${opts.mine ? " mine" : ""}`;
      return `<div class="cw"><button class="${cls}" type="button" data-id="${c.id}"${opts.hand ? ' data-hand="1"' : ""}${selectable ? ' data-pick="1"' : ""}><img src="${U(c)}" alt="${opts.hand ? "手牌" : `第 ${k + 1} 張`}" decoding="async">${opts.no ? `<span class="no">${k + 1}</span>` : ""}${opts.lb || ""}</button><button class="zm" type="button" data-zoom="${c.id}"${opts.hand ? ' data-hand="1"' : ""} aria-label="放大看">🔍</button></div>`;
    };
    if (ph === "play") table = `<div class="pt-box"><b>${iTell ? "等大家出牌…" : st.myPlay ? "你出好牌了，等其他人…" : "從下面挑一張最像這句話的，蓋出去騙別人"}</b>
      <p class="pt-hint">${st.players.map((p, i) => i === st.teller ? "" : `${esc(p.name)}${p.done ? " ✓" : " …"}`).filter(Boolean).join("　")}</p></div>`;
    else if (ph === "vote" || ph === "score" || ph === "over") {
      const cards = st.table.map((c, k) => {
        let lb = "";
        if (L) { const o = L.owner[c.id], vs = Object.entries(L.votes).filter(([, v]) => v === c.id).map(([i]) => pn(+i)); lb = `<span class="lb${c.id === L.tellCard ? " tell" : ""}">${c.id === L.tellCard ? "說書人：" : ""}${pn(o)}${vs.length ? `<br>被投：${vs.join("、")}` : ""}</span>`; }
        const mine = c.id === st.myPlay;
        if (mine && !L) lb = `<span class="lb">你的牌</span>`;
        return cardBtn(c, k, { no: true, lb, mine: mine && !L, sel: st.myVote === c.id, selectable: canVote && !mine });
      }).join("");
      const note = ph === "vote" ? (iTell ? "大家在猜哪一張是你的…" : st.myVote ? "投好了，等其他人…" : "猜猜哪一張是說書人的牌（不能投自己的）") : ph === "score" ? scoreLine(L) : "";
      table = `<div class="pt-box"><b>${note}</b><div class="cards" style="margin-top:10px;--cols:${cols(st.table.length)}">${cards}</div>${ph === "score" ? `<div class="pt-row" style="margin-top:12px"><button class="pt-btn small next" type="button">下一回</button><span class="pt-hint">${Math.ceil(st.left / 1000)} 秒後自動開始</span></div>` : ""}</div>`;
    }
    let final = "";
    if (ph === "over") {
      const top = st.players.map((p, i) => ({ ...p, i })).sort((a, b) => b.score - a.score);
      head = `<p class="pt-banner seal">${st.early ? "提前結束，目前最高分：" : ""}${st.winner.map((i) => pn(i)).join("、")}${st.early ? "" : " 獲勝！"}</p>` + (L ? `<p class="clue small">最後一回：「${esc(L.clue)}」</p>` : "");
      final = `<div class="pt-box"><h2>最終分數</h2><ul class="pt-score">${top.map((p) => `<li class="${p.i === me ? "me" : ""}"><span>${esc(p.name)}</span><span class="s">${p.score}</span></li>`).join("")}</ul><div class="pt-row" style="justify-content:center;margin-top:10px"><button class="pt-btn small again" type="button">再來一局</button></div></div>`;
    }
    const chips = st.players.map((p, i) => `<span class="chip${i === me ? " me" : ""}${i === st.teller && ph !== "over" ? " tl" : ""}">${esc(p.name)}${i === st.teller && ph !== "over" ? " 🖌" : ""}${p.off ? "（離線）" : ""} <b>${p.score}</b>${L && ph === "score" && L.gain[i] ? `<small>+${L.gain[i]}</small>` : ""}</span>`).join("");
    const scorebar = `<div class="scorebar"><span class="sbt">${st.cfg.target} 分獲勝</span>${chips}</div>`;
    const showHand = me >= 0 && st.hand.length && (ph === "tell" || (ph === "play" && !iTell && !st.myPlay));
    const hand = showHand ? `<div class="pt-box handbox"><h2>你的手牌<small>${st.hand.length} 張${canTell || canPlay ? "，點一張選它" : ""}</small></h2><div class="cards" style="--cols:${cols(st.hand.length)}">${st.hand.map((c, k) => cardBtn(c, k, { hand: true, sel: c.id === st.myPlay, selectable: canTell || canPlay })).join("")}</div></div>` : me < 0 ? `<p class="pt-hint">你在旁觀。</p>` : "";
    const html = `${head}${scorebar}${table}${final}${hand}`;
    if (html !== lastHtml) {                       // 內容沒變就不重畫，避免頁面捲動被拉回
      const sy = window.scrollY, body = ui.main.querySelector(".dxbody");
      body.innerHTML = html; lastHtml = html;
      if (window.scrollY !== sy) window.scrollTo(0, sy);
    }
    renderBar(canTell, canPlay, canVote);
    if (zoom) { const z = ui.el.querySelector(".zoom"); if (!z || zoom.ph !== st.phase || zoom.act !== st.myPlay + "|" + st.myVote) openZoom(zoom.id, zoom.hand); }
  }
  // 底部操作列：選了牌之後才出現可按的按鈕；輸入框內容另外記著，重畫不會洗掉
  function renderBar(canTell, canPlay, canVote) {
    const bar = ui.main.querySelector(".dxbar"), c = pick ? findCard(pick) : null;
    const sig = `${canTell}|${canPlay}|${canVote}|${pick}`;
    if (sig === barSig) return;
    barSig = sig;
    const th = c ? `<img class="bth" src="${U(c)}" alt="選中的牌">` : `<span class="bth empty">?</span>`;
    if (canTell) bar.innerHTML = `<div class="bw">${th}<form class="tellf"><input class="pt-input clueI" maxlength="40" placeholder="${c ? "一句話形容這張牌" : "先在上面點一張手牌"}" value="${esc(clueDraft)}" autocomplete="off"${c ? "" : " disabled"}><button class="pt-btn small seal" type="submit"${c ? "" : " disabled"}>就這張</button></form></div>`;
    else if (canPlay) bar.innerHTML = `<div class="bw">${th}<span class="msg">${c ? "就出這張？" : "點一張最像這句話的牌"}</span><button class="pt-btn small seal doplay" type="button"${c ? "" : " disabled"}>出這張</button></div>`;
    else if (canVote) bar.innerHTML = `<div class="bw">${th}<span class="msg">${c ? "就投這張？" : "點你覺得是說書人的牌"}</span><button class="pt-btn small seal dovote" type="button"${c ? "" : " disabled"}>投這張</button></div>`;
    else bar.innerHTML = "";
  }
  function scoreLine(L) {
    if (!L) return "";
    const n = st.players.length - 1;
    if (L.right.length === 0) return `沒有人猜中說書人的牌，說書人 0 分，其他人各 +2`;
    if (L.right.length === n) return `所有人都猜中了，太簡單！說書人 0 分，其他人各 +2`;
    return `${L.right.map(pn).join("、")} 猜中了，跟說書人各 +3；被投到的牌主人每票 +1`;
  }
  // 放大一張牌（看細節用），也保留那個階段能按的按鈕
  function openZoom(id, hand) {
    closeZoom(false);
    zoom = { id, hand, ph: st.phase, act: st.myPlay + "|" + st.myVote };
    const url = imgUrl(env, `api/party/card/${id}.jpg`), ph = st.phase, me = st.you, iTell = me === st.teller;
    let act = "";
    if (hand && ph === "tell" && iTell) act = `<form class="pt-row tellf"><input class="pt-input clueI" maxlength="40" placeholder="一句話形容這張牌" autocomplete="off"><button class="pt-btn small seal" type="submit">就這張</button></form>`;
    else if (hand && ph === "play" && !iTell && !st.myPlay) act = `<button class="pt-btn small seal doplay" type="button">出這張</button>`;
    else if (!hand && ph === "vote" && !iTell && !st.myVote && id !== st.myPlay) act = `<button class="pt-btn small seal dovote" type="button">投這張</button>`;
    const d = st.last && st.last.desc && st.last.desc[id];
    const z = document.createElement("div"); z.className = "zoom";
    z.innerHTML = `<img src="${url}" alt="放大的牌">${d ? `<p style="color:#f6efe2;margin:0">畫面：${esc(d)}</p>` : ""}${act}<button class="pt-btn small" type="button" data-close="1" style="background:#f6efe2;color:#1d1b18">關閉</button>`;
    ui.el.appendChild(z);
    const inp = z.querySelector(".clueI"); if (inp) inp.focus();
    z.addEventListener("click", (e) => {
      if (e.target === z || e.target.dataset.close) return closeZoom(true);
      if (e.target.closest(".doplay")) { net.send({ a: "play", id }); closeZoom(true); }
      if (e.target.closest(".dovote")) { net.send({ a: "vote", id }); closeZoom(true); }
    });
    z.addEventListener("submit", (e) => { e.preventDefault(); const v = inp.value.trim(); if (!v) return ui.toast("要寫一句話"); net.send({ a: "tell", id, clue: v }); closeZoom(true); });
  }
  function closeZoom(clear) { const z = ui.el.querySelector(".zoom"); if (z) z.remove(); if (clear) zoom = null; }
  ui.main.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const sg = b.closest(".pt-seg");
    if (sg) { net.send({ a: "cfg", [sg.dataset.k]: +b.dataset.v }); return; }
    if (b.dataset.act) return net.send({ a: b.dataset.act });
    if (b.classList.contains("start")) return net.send({ a: "start" });
    if (b.classList.contains("again")) return net.send({ a: "again" });
    if (b.classList.contains("next")) return net.send({ a: "next" });
    if (b.classList.contains("doplay") && pick) { net.send({ a: "play", id: pick }); pick = null; return; }
    if (b.classList.contains("dovote") && pick) { net.send({ a: "vote", id: pick }); pick = null; return; }
    if (b.dataset.zoom) return openZoom(b.dataset.zoom, !!b.dataset.hand);
    if (b.dataset.id) {
      if (b.dataset.pick) { pick = pick === b.dataset.id ? null : b.dataset.id; lastHtml = ""; render(); }
      else openZoom(b.dataset.id, !!b.dataset.hand);
    }
  });
  ui.main.addEventListener("input", (e) => { if (e.target.classList && e.target.classList.contains("clueI")) clueDraft = e.target.value; });
  ui.main.addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = e.target.querySelector(".clueI"); if (!inp || !pick) return;
    const v = inp.value.trim(); if (!v) return ui.toast("要寫一句話");
    net.send({ a: "tell", id: pick, clue: v }); pick = null; clueDraft = "";
  });
  function renderLobby() {
    const dis = st.you < 0, c = st.cfg, ready = st.pool >= st.poolNeed;
    lastHtml = ""; built = false; barSig = "";
    ui.main.innerHTML = `<div class="pt-box"><h2>妙語說書人</h2><p class="pt-hint">每回有一位說書人，挑一張手牌、說一句話形容它（可以是一個詞、一句詩、一種感覺）。其他人從手牌挑一張最像這句話的蓋出去，洗勻翻開後大家猜哪張是說書人的。全部人都猜中或都沒猜中，說書人 0 分；所以提示不能太直白也不能太難。牌全是大笨bot 畫的。</p><p class="pt-hint">第一次玩？按右上角「📖 規則」看完整玩法和計分。</p></div>
      <div class="pt-box"><h2>玩家</h2>${lobbyList(st)}</div>
      <div class="pt-box"><h2>設定</h2>
        ${seg("n", "人數", [3, 4, 5, 6, 7, 8].map((v) => [v, v + " 人"]), c.n, dis)}
        ${seg("target", "目標", (st.targets || [15, 25, 30]).map((v) => [v, v + " 分" + (v <= 10 ? "（很短）" : v === 15 ? "（短）" : v === 25 ? "（預設）" : v >= 50 ? "（很長）" : v === 40 ? "（長）" : "")]), c.target, dis)}
        ${seg("hand", "手牌", (st.hands || [6, 8, 10, 12]).map((v) => [v, v === 6 ? "6 張（原版）" : v + " 張"]), c.hand || 6, dis)}
        <p class="pt-hint">手牌越多，說書人越好挑、出牌也越好騙人，但一回要看的圖也比較多。</p>
        <p class="pt-hint">牌庫：${st.pool} 張${ready ? "" : `（${c.n} 人、每人 ${c.hand || 6} 張手牌要 ${st.poolNeed} 張，先選少一點的手牌或人數）`}</p>
        <div class="pt-row" style="margin-top:10px"><button class="pt-btn start" type="button"${dis || !ready ? " disabled" : ""}>開始</button><span class="pt-hint">人數不足的位置由電腦補。</span></div>
      </div>`;
  }
  return () => { net.close(); ui.timer.stop(); closeZoom(true); };
}
