// 水墨警長：畫面與操作（規則在伺服器 server/games/party/nottingham.js；貨物表由伺服器傳來）
import { esc, connect, shell, lobbyList } from "./party.js";
import { ART, iconize } from "./snart.js";

const LEGAL = ["apple", "cheese", "bread", "chicken"];
export function mountSn(root, { env, back }) {
  const ui = shell(root, "sn", "水墨警長", "連線中…", "sn");
  let st = null, mode = "", sel = new Set(), decl = "apple", selKey = "", actKey = "";
  const net = connect(env, "sn", (m) => {
    if (m.a === "state") { st = m; render(); }
    else if (m.a === "err") ui.toast(m.text);
    else if (m.a === "kicked") { net.close(); ui.conn.hidden = false; ui.conn.textContent = "你在別的視窗開了這個遊戲，這裡先停了。"; }
  }, ui.conn);
  ui.back.onclick = () => back();
  const G = (k) => st.goods[k];
  const ic = (k) => (ART[k] ? `<img class="gi" src="${ART[k]}" alt="${G(k).n}">` : G(k).e);
  const tag = (k, n) => `${n}×${ic(k)}`;
  const cvText = (k) => (G(k).conv ? `折 ${G(k).conv[1]}×${ic(G(k).conv[0])}${G(G(k).conv[0]).n}` : "&nbsp;");      // 違禁品折成幾個合法貨物（算國王／王后獎勵用）；合法貨物留空行，卡片高度才一樣
  const cvTitle = (k) => (G(k).conv ? ` title="算獎勵時，1 個${G(k).n}當作 ${G(k).conv[1]} 個${G(G(k).conv[0]).n}"` : "");
  const stallHtml = (s) => { const a = Object.keys(st.goods).filter((k) => s[k] > 0).map((k) => tag(k, s[k]) + (G(k).conv ? `<small class="pt-hint">（折 ${s[k] * G(k).conv[1]}×${ic(G(k).conv[0])}）</small>` : "")); return a.length ? a.join(" ") : "<span class='pt-hint'>（空）</span>"; };
  const LEGALS = () => Object.keys(st.goods).filter((k) => st.goods[k].legal);
  // 折合後的合法貨物：自己的合法貨物 ＋ 違禁品依折算表換成的份數（國王／王后就是用這個數量比）
  const eq = (stall) => { const t = {}; for (const k of LEGALS()) t[k] = stall[k] || 0; for (const k of Object.keys(st.goods)) if (G(k).conv) t[G(k).conv[0]] += (stall[k] || 0) * G(k).conv[1]; return t; };
  const eqHtml = (i) => { const all = st.gs.map((g) => eq(g.stall)), t = all[i]; return LEGALS().map((k) => `<span class="${t[k] > 0 && t[k] === Math.max(...all.map((x) => x[k])) ? "top" : ""}">${ic(k)}${t[k]}</span>`).join(""); };
  const legend = () => Object.keys(st.goods).filter((k) => G(k).conv).map((k) => `<span>${ic(k)}${G(k).n}＝${G(k).conv[1]}×${ic(G(k).conv[0])}${G(G(k).conv[0]).n}</span>`).join("");
  const nm = (i) => (st.players[i] ? esc(st.players[i].name) : "?");
  const offerText = (o) => !o ? "" : [o.gold ? `💎 ${o.gold} 靈石` : "", Object.keys(st.goods).filter((k) => o.goods[k]).map((k) => tag(k, o.goods[k])).join(" "), o.promise ? `承諾「${esc(o.promise)}」` : ""].filter(Boolean).join("　");

  function render() {
    ui.timer.set(st.left || 0);
    const ph = st.phase, me = st.you;
    ui.sub.textContent = ph === "lobby" ? "大廳" : ph === "over" ? "結算" : `第 ${st.round}/${st.total} 回・${{ market: "換貨", load: "裝袋", inspect: "盤查", summary: "結算" }[ph]}`;
    ui.endBtn(me >= 0 && ph !== "lobby" && ph !== "over", () => net.send({ a: "end" }));
    if (ph === "lobby") return renderLobby();
    if (mode !== "game") {
      mode = "game";
      ui.main.innerHTML = `<div class="ps"></div><div class="pt-box hand" hidden></div><div class="act"></div>
        <div class="pt-box"><h2>城門紀錄</h2><div class="feed"></div>
        <form class="chatf pt-row" style="margin-top:8px"><input class="pt-input chat" maxlength="80" placeholder="跟大家說話、談條件…" autocomplete="off"><button class="pt-btn small" type="submit">送出</button></form></div>`;
    }
    const key = `${ph}|${st.round}`;
    if (key !== selKey) { selKey = key; sel.clear(); }
    renderPlayers(); renderAct(); renderHand(); renderFeed();
  }
  function renderPlayers() {
    const ph = st.phase;
    ui.main.querySelector(".ps").innerHTML = st.players.map((p, i) => {
      const g = st.gs[i], sh = i === st.sheriff && ph !== "over";
      let stt = "";
      if (ph === "market") stt = sh ? "等商販換貨" : g.mk ? "已換貨" : "換貨中…";
      else if (ph === "load") stt = sh ? "等商販裝袋" : g.ld ? "已裝袋" : "裝袋中…";
      else if (ph === "inspect" || ph === "summary") stt = sh ? "把守城門" : g.done ? "已過關" : g.decl ? `申報 ${tag(g.decl, g.bagN)}${G(g.decl).n}` : "";
      return `<div class="pl${sh ? " sh" : ""}${i === st.you ? " me" : ""}${i === st.cur ? " cur" : ""}"><span class="n">${sh ? "👮 警長" : "商販"}${i === st.you ? "（你）" : ""}${p.off ? " ・離線" : ""}</span><b>${esc(p.name)}</b>
        <span>💎 ${g.gold}</span><span class="stall">${stallHtml(g.stall)}</span><span class="eq" title="合法貨物＋違禁品折算後的總數（比國王／王后用）">折合 ${eqHtml(i)}</span><span class="stt">${stt}</span></div>`;
    }).join("");
  }
  function renderAct() {
    const box = ui.main.querySelector(".act"), ph = st.phase, me = st.you;
    const key = `${ph}|${st.round}|${st.cur}|${JSON.stringify(st.offer)}|${st.queue}|${me}|${st.gs.map((g) => (g.mk ? 1 : 0) + "" + (g.ld ? 1 : 0)).join("")}`;
    if (key === actKey && box.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
    actKey = key;
    const isSh = me === st.sheriff, merchant = me >= 0 && !isSh, mg = me >= 0 ? st.gs[me] : null;
    let h = "";
    if (ph === "market") {
      if (merchant && !mg.mk) h = `<div class="pt-box"><b>換貨</b><p class="pt-hint">想換掉不要的牌，就在下面手牌點選（最多 5 張），再按按鈕；丟掉的會補到 6 張。不想換就直接按「不換」。</p>
        <button class="pt-btn small" data-act="disc" type="button">${sel.size ? `換掉 ${sel.size} 張` : "不換，直接出貨"}</button></div>`;
      else h = `<div class="pt-box"><b>${merchant ? "等其他商販換貨…" : isSh ? "你是警長，等商販備貨。" : "你在旁觀。"}</b></div>`;
    } else if (ph === "load") {
      if (merchant && !mg.ld) {
        const n = sel.size;
        h = `<div class="pt-box"><b>裝袋申報</b><p class="pt-hint">從手牌選 1～5 張放進袋子，再選要<b>申報</b>成什麼貨。袋子裡可以放別的貨（包括違禁品），但警長只聽得到你的申報：「${n || "N"} 個${G(decl).n}」。</p>
          <div class="pt-seg" data-k="decl"><span>申報</span>${LEGAL.map((k) => `<button type="button" data-decl="${k}" aria-pressed="${decl === k}">${ic(k)} ${G(k).n}</button>`).join("")}</div>
          <button class="pt-btn small seal" data-act="load" type="button"${n < 1 || n > 5 ? " disabled" : ""}>裝袋出發（${n} 張，申報 ${n}×${G(decl).n}）</button></div>`;
      } else h = `<div class="pt-box"><b>${merchant ? "已裝好袋子，等其他商販…" : isSh ? "你是警長，等商販裝袋。" : "你在旁觀。"}</b></div>`;
    } else if (ph === "inspect") {
      const cur = st.cur, q = st.queue;
      const list = q.map((i) => `<button class="pt-btn small${i === cur ? " seal" : ""}" data-act="pick" data-i="${i}" type="button"${isSh ? "" : " disabled"}>${nm(i)}：申報 ${st.gs[i].bagN}×${ic(st.gs[i].decl)}${G(st.gs[i].decl).n}</button>`).join(" ");
      if (!q.length) h = "";
      else if (cur < 0) h = `<div class="pt-box"><b>${isSh ? "點一位商販，開始盤查" : `警長 ${nm(st.sheriff)} 正在挑人盤查…`}</b><p class="pt-hint">${isSh ? "每個人都要處理：可以開袋檢查、直接放行，或收下賄賂。" : "輪到你時，可以向警長提出賄賂，說服他別開袋。"}</p><div class="pt-row">${list}</div></div>`;
      else {
        const o = st.offer, m = st.gs[cur];
        let body = "";
        if (isSh) body = `<p class="pt-hint">跟對方談條件（語音或下面的聊天都行）。收下賄賂就必須放行，不能再開袋。</p>
          <div class="pt-row"><button class="pt-btn small seal" data-act="accept" type="button"${o ? "" : " disabled"}>收下賄賂，放行</button><button class="pt-btn small" data-act="pass" type="button">不收，直接放行</button><button class="pt-btn small seal" data-act="open" type="button">開袋檢查</button></div>`;
        else if (me === cur) {
          const mine = st.gs[me], cur0 = o || { gold: 0, goods: {}, promise: "" };
          body = `<p class="pt-hint">想讓警長放過你的袋子，就出個價：靈石、攤位上的貨、或一句承諾（口頭承諾沒有約束力）。警長收下就等於同意放行；他也可以不理你直接開袋。</p>
            <form class="offerf"><label>💎 靈石<input type="number" class="og" min="0" max="${mine.gold}" value="${cur0.gold}"></label>
            ${Object.keys(st.goods).filter((k) => mine.stall[k] > 0).map((k) => `<label>${ic(k)}${G(k).n}（有 ${mine.stall[k]}）<input type="number" class="oq" data-k="${k}" min="0" max="${mine.stall[k]}" value="${cur0.goods[k] || 0}"></label>`).join("")}
            <label>承諾<input type="text" class="pt-input op" maxlength="30" placeholder="例如：下回合我不盤你" value="${esc(cur0.promise)}"></label>
            <button class="pt-btn small" type="submit">${o ? "修改提議" : "送出提議"}</button></form>`;
        } else body = `<p class="pt-hint">其他人也可以在聊天裡幫腔或起鬨。</p>`;
        h = `<div class="pt-box"><b>${nm(st.sheriff)} 正在盤查 ${nm(cur)}：申報 ${tag(m.decl, m.bagN)}${G(m.decl).n}</b>
          <p class="offer">${o ? `<b class="seal">${nm(cur)} 提議：</b>${offerText(o)}` : `<span class="pt-hint">${nm(cur)} 還沒有提議。</span>`}</p>${body}
          <p class="pt-hint" style="margin-top:8px">待處理：</p><div class="pt-row">${list}</div></div>`;
      }
    } else if (ph === "summary") {
      const lines = st.feed.filter((f) => f.k === "log" && f.round === st.round).slice(-6);
      h = `<div class="pt-box"><b>第 ${st.round} 回結束</b>${lines.map((f) => `<p class="pt-hint">${iconize(esc(f.text))}</p>`).join("")}<p class="pt-hint">${st.round >= st.total ? "最後一回，馬上結算。" : "幾秒後換下一位警長。"}</p></div>`;
    } else if (ph === "over") {
      h = `<div class="pt-box"><div class="pt-row" style="justify-content:center"><button class="pt-btn small" data-act="again" type="button">再來一局</button></div></div>`;
    }
    box.innerHTML = h;
  }
  function overHtml() {
    const me = st.you, sc = st.scores, best = Math.max(...sc.map((s) => s.total));
      const order = sc.map((s, i) => i).sort((a, b) => sc[b].total - sc[a].total);
    return `<p class="pt-banner seal">${st.early ? "提前結算" : "城門關閉，結算！"}</p>
        <p class="pt-hint" style="text-align:center">總分 ＝ 靈石 ＋ 攤位貨物價值 ＋ 各貨的國王／王后獎勵（違禁品也算價值，並折成合法貨物算獎勵）</p>
        <ul class="pt-score">${order.map((i) => { const s = sc[i]; return `<li class="${i === me ? "me" : ""}"><span>${s.total === best ? "🏆 " : ""}${nm(i)}${i === me ? "（你）" : ""}<br><span class="pt-hint">💎${s.gold} ＋ 貨物 ${s.goods} ＋ 獎勵 ${s.bonus}${s.bd.length ? "　" + s.bd.map((b) => iconize(esc(b))).join("、") : ""}</span><br><span class="pt-hint">攤位：${stallHtml(st.gs[i].stall)}</span><br><span class="pt-hint eq">折合合法貨物：${eqHtml(i)}</span></span><span class="s"><b>${s.total}</b></span></li>`; }).join("")}</ul>`;
  }
  function renderHand() {
    const box = ui.main.querySelector(".hand"), me = st.you, ph = st.phase;
    if (ph === "over") { box.hidden = false; box.innerHTML = overHtml(); return; }
    if (me < 0 || !st.hand) { box.hidden = true; return; }
    const pick = (ph === "market" && me !== st.sheriff && !st.gs[me].mk) || (ph === "load" && me !== st.sheriff && !st.gs[me].ld);
    box.hidden = false;
    let h = `<h2>手牌${pick ? "（點選要用的牌）" : ""}</h2><div class="cards">${st.hand.map((k, i) => `<button type="button" class="cd${G(k).legal ? "" : " ban"}" data-card="${i}" aria-pressed="${sel.has(i)}"${pick ? "" : " disabled"}><span class="em">${ic(k)}</span><span>${G(k).n}</span><small>${G(k).legal ? "" : "違禁・"}值 ${G(k).v}</small><small class="cv"${cvTitle(k)}>${cvText(k)}</small></button>`).join("") || "<span class='pt-hint'>（沒有牌）</span>"}</div>`;
    h += `<p class="pt-hint bagline">${st.myBag && ph === "inspect" ? `你的袋子（只有你看得到）：${st.myBag.map((k) => ic(k) + G(k).n).join(" ")}` : "&nbsp;"}</p>`;
    h += `<div class="legend"><b>違禁品折算</b><span class="lgd">${legend()}</span><small>（只用來比國王／王后，賣價另算）</small></div>`;
    h += `<p class="pt-hint" style="margin-top:6px">牌庫剩 ${st.deckN} 張。違禁品賣價高，但被抓到會沒收並罰金。</p>`;
    box.innerHTML = h;
  }
  function renderFeed() {
    const f = ui.main.querySelector(".feed"), near = f.scrollHeight - f.scrollTop - f.clientHeight < 40;
    f.innerHTML = st.feed.map((x) => (x.k === "chat" ? `<p><b>${esc(x.name)}</b>：${esc(x.text)}</p>` : `<p class="lg">· ${iconize(esc(x.text))}</p>`)).join("") || `<p class="pt-hint">還沒有動靜。</p>`;
    if (near) f.scrollTop = f.scrollHeight;
  }
  function renderLobby() {
    mode = "lobby";
    const dis = st.you < 0, n = st.players.length;
    ui.main.innerHTML = `<div class="pt-box"><h2>水墨警長</h2><p class="pt-hint">城門口，每回有一位當警長，其他人是想把貨運進城的商販。商販把貨裝進袋子，只用嘴巴申報「我帶了 3 個靈草」，袋裡其實可以夾帶血丹、魂幡；警長聽完決定開袋還是放行。誠實被查，警長賠錢；說謊被抓，貨被沒收還要罰款。當然，商販也可以行賄。每個人輪流當警長，最後比誰賺得多。</p>
      <p class="pt-hint">3～5 人，只限真人（電腦不會唬人）。第一次玩？按右上角「📖 規則」看完整玩法和計分。</p></div>
      <div class="pt-box"><h2>玩家</h2>${lobbyList(st)}</div>
      <div class="pt-box"><div class="pt-row"><button class="pt-btn start" type="button"${dis || n < 3 ? " disabled" : ""}>開始</button><span class="pt-hint">${n < 3 ? `還差 ${3 - n} 個人才能開始。` : `共 ${n} 人，每人當 ${n === 3 ? 3 : 2} 次警長。`}</span></div></div>`;
  }

  ui.main.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled || !st) return;
    if (b.dataset.card !== undefined) { const i = +b.dataset.card; if (sel.has(i)) sel.delete(i); else if (sel.size < 5) sel.add(i); else return ui.toast("最多 5 張"); actKey = ""; renderAct(); renderHand(); return; }
    if (b.dataset.decl) { decl = b.dataset.decl; actKey = ""; renderAct(); return; }
    if (b.classList.contains("start")) return net.send({ a: "start" });
    const act = b.dataset.act; if (!act) return;
    const cards = () => [...sel].sort((x, y) => x - y).map((i) => st.hand[i]);
    if (act === "disc") { net.send({ a: "discard", cards: cards() }); sel.clear(); }
    else if (act === "load") { net.send({ a: "load", cards: cards(), decl }); sel.clear(); }
    else if (act === "pick") net.send({ a: "pick", i: +b.dataset.i });
    else net.send({ a: act });
  });
  ui.main.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.classList.contains("chatf")) { const inp = e.target.querySelector(".chat"), v = inp.value.trim(); if (v) { net.send({ a: "chat", text: v }); inp.value = ""; } return; }
    if (e.target.classList.contains("offerf")) {
      const goods = {};
      for (const el of e.target.querySelectorAll(".oq")) goods[el.dataset.k] = +el.value || 0;
      net.send({ a: "offer", gold: +e.target.querySelector(".og").value || 0, goods, promise: e.target.querySelector(".op").value });
    }
  });
  return () => { net.close(); ui.timer.stop(); };
}
