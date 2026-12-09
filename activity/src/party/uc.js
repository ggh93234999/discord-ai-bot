// 誰是臥底：畫面與操作（規則和電腦都在伺服器 server/games/party/undercover.js）
import { esc, connect, shell, lobbyList, seg } from "./party.js";

const ROLE = { civ: "平民", spy: "臥底", blank: "白板" };
export function mountUc(root, { env, back }) {
  const ui = shell(root, "uc", "誰是臥底", "連線中…", "uc");
  let st = null, sel = -1, lastKey = "";
  const net = connect(env, "uc", (m) => {
    if (m.a === "state") { st = m; render(); }
    else if (m.a === "err") ui.toast(m.text);
    else if (m.a === "kicked") { net.close(); ui.conn.hidden = false; ui.conn.textContent = "你在別的視窗開了這個遊戲，這裡先停了。"; }
  }, ui.conn);
  ui.back.onclick = () => back();
  const pname = (i) => (st.players[i] ? `${i + 1}號 ${esc(st.players[i].name)}` : "?");

  function render() {
    ui.timer.set(st.left || 0);
    const me = st.you, ph = st.phase;
    ui.sub.textContent = ph === "lobby" ? "大廳" : ph === "gen" ? "出題中…" : ph === "over" ? "結束" : `第 ${st.round} 輪・${ph === "desc" ? "輪流描述" : ph === "vote" ? "投票" : "公布結果"}`;
    ui.endBtn(me >= 0 && ph !== "lobby" && ph !== "gen" && ph !== "over", () => net.send({ a: "end" }));
    if (ph === "lobby") return renderLobby();
    // 輸入框存在時不要整個重畫，免得打到一半被洗掉
    const key = `${ph}|${st.round}|${st.speaker}|${me}`;
    const typing = ui.main.querySelector(".mydesc");
    const keepInput = typing && key === lastKey && document.activeElement === typing;
    const draft = typing ? typing.value : "";
    lastKey = key;
    if (ph === "gen") { ui.main.innerHTML = `<div class="pt-box"><p class="pt-banner">出題中…</p><p class="pt-hint" style="text-align:center">大笨bot 正在想一組很像但不一樣的詞。</p></div>`; return; }
    const meP = me >= 0 ? st.players[me] : null;
    const word = me < 0 ? `<p class="pt-hint">你在旁觀，看不到大家的詞。</p>` : st.blank ? `<div class="card blank">白板</div><p class="pt-hint">你沒有詞。聽大家怎麼說，猜出他們的詞再混進去。</p>` : `<div class="card">${esc(st.myWord)}</div><p class="pt-hint">你的詞。你不知道自己是平民還是臥底。</p>`;
    let action = "";
    if (ph === "desc") {
      if (st.speaker === me) action = `<div class="pt-box"><b>輪到你描述</b><p class="pt-hint">用一句話形容你的詞，不能直接說出來。在語音裡講也可以，但電腦聽不到，記得打一句在這裡。</p>
        <form class="pt-row descf"><input class="pt-input mydesc" maxlength="30" placeholder="一句話描述（30 字內）" autocomplete="off"><button class="pt-btn small" type="submit">說完了</button></form></div>`;
      else action = `<div class="pt-box"><b>${pname(st.speaker)} 正在描述…</b></div>`;
    } else if (ph === "vote") {
      const inPk = st.pk && st.pk.includes(me), canVote = meP && meP.alive && st.myVote === undefined && !inPk;
      const pkNote = st.pk ? `<p class="pt-banner seal" style="font-size:22px">平票！在 ${st.pk.map(pname).join("、")} 之間再投一次</p>` : "";
      action = `<div class="pt-box">${pkNote}<b>${inPk ? "你在平票名單裡，這次不能投，等其他人決定…" : canVote ? "投給你覺得是臥底的人" : meP && meP.alive ? `你投給了 ${pname(st.myVote)}，等其他人…` : "大家正在投票…"}</b>
        <p class="pt-hint">已投票 ${st.voted.length} 人。${canVote ? "點下面的人選，再按投票。" : ""}</p>${canVote ? `<button class="pt-btn small seal dovote" type="button"${sel < 0 ? " disabled" : ""}>投給 ${sel >= 0 ? pname(sel) : "…"}</button>` : ""}</div>`;
    } else if (ph === "result") {
      const lo = st.lastOut;
      action = `<div class="pt-box"><p class="pt-banner${lo && lo.i >= 0 && lo.role !== "civ" ? " seal" : ""}">${!lo || lo.i < 0 ? "平票，這輪沒有人出局" : `${pname(lo.i)} 出局，他是${ROLE[lo.role]}`}</p>${voteTable(st.history[st.history.length - 1])}</div>`;
    } else if (ph === "over") {
      action = `<div class="pt-box"><p class="pt-banner seal">${st.early ? "提前結束" : st.winner === "civ" ? "平民獲勝！" : "臥底獲勝！"}</p>
        <p style="text-align:center;font-size:18px">平民的詞：<b>${esc(st.civ)}</b>　臥底的詞：<b>${esc(st.spy)}</b>　<span class="pt-hint">（主題：${esc(st.topic)}）</span></p>
        <div class="pt-row" style="justify-content:center;margin-top:8px"><button class="pt-btn small again" type="button">再來一局</button></div></div>`;
    }
    const cards = st.players.map((p, i) => {
      const isBtn = ph === "vote" && meP && meP.alive && st.myVote === undefined && p.alive && i !== me && !(st.pk && st.pk.includes(me)) && (!st.pk || st.pk.includes(i));
      const tags = `${p.bot ? "<span class='pt-tag'>電腦</span>" : ""}${p.off ? "<span class='pt-tag'>離線</span>" : ""}${p.role ? `<span class="pt-tag${p.role !== "civ" ? " seal" : ""}">${ROLE[p.role]}</span>` : ""}${ph === "over" && p.word !== null ? `<span class="pt-tag">${esc(p.word || "白板")}</span>` : ""}${ph === "vote" && st.voted.includes(i) ? "<span class='pt-tag'>已投</span>" : ""}`;
      const cls = `p${p.alive ? "" : " out"}${st.speaker === i ? " talk" : ""}${i === me ? " me" : ""}`;
      return isBtn ? `<button class="${cls}" type="button" data-i="${i}" aria-pressed="${sel === i}"><span class="n">${i + 1} 號</span><b>${esc(p.name)}</b><span>${tags}</span></button>`
        : `<div class="${cls}"><span class="n">${i + 1} 號${i === me ? "（你）" : ""}</span><b>${esc(p.name)}</b><span>${tags}</span></div>`;
    }).join("");
    const rounds = {};
    for (const d of st.descs) (rounds[d.round] ||= []).push(d);
    const log = Object.keys(rounds).map((r) => `<h3>第 ${r} 輪</h3>${rounds[r].map((d) => `<p><b>${pname(d.i)}</b>${esc(d.text)}</p>`).join("")}`).join("") || `<p class="pt-hint">還沒有人描述。</p>`;
    if (keepInput) {           // 只更新輸入框以外的區塊
      ui.main.querySelector(".ps").innerHTML = cards; ui.main.querySelector(".log").innerHTML = log; return;
    }
    ui.main.innerHTML = `<div class="pt-box word">${word}</div>${action}<div class="ps">${cards}</div><div class="pt-box"><h2>描述紀錄</h2><div class="log">${log}</div></div>`;
    const inp = ui.main.querySelector(".mydesc"); if (inp) { inp.value = draft; inp.focus(); }
    const lg = ui.main.querySelector(".log"); lg.scrollTop = lg.scrollHeight;
  }
  function voteTable(h) {
    if (!h) return "";
    const rows = Object.entries(h.votes).map(([k, v]) => `${pname(+k)} → ${pname(v)}`);
    return `<p class="pt-hint" style="text-align:center">${rows.join("　")}</p>`;
  }
  function renderLobby() {
    const dis = st.you < 0, c = st.cfg;
    ui.main.innerHTML = `<div class="pt-box"><h2>誰是臥底</h2><p class="pt-hint">大家拿到一個詞，其中一兩個人的詞跟大家不一樣（臥底）。每輪輪流用一句話描述自己的詞，然後投票淘汰一人。把臥底都投出去平民贏；臥底撐到人數跟平民一樣多就臥底贏。詞由大笨bot 即時出題，人不夠電腦補。</p><p class="pt-hint">第一次玩？按右上角「📖 規則」看完整玩法和計分。</p></div>
      <div class="pt-box"><h2>玩家</h2>${lobbyList(st)}</div>
      <div class="pt-box"><h2>設定</h2>
        ${seg("n", "人數", [4, 5, 6, 7, 8, 9, 10].map((v) => [v, v + " 人"]), c.n, dis)}
        ${seg("spies", "臥底", [[1, "1 人"], [2, "2 人（7 人以上）"]], c.spies, dis)}
        ${seg("blank", "白板", [[false, "不要"], [true, "加 1 個（6 人以上）"]], c.blank, dis)}
        ${seg("topic", "主題", st.topics.map((t) => [t, t]), c.topic, dis)}
        <div class="pt-row" style="margin-top:10px"><button class="pt-btn start" type="button"${dis ? " disabled" : ""}>開始</button><span class="pt-hint">人數不足的位置由電腦補。</span></div>
      </div>`;
  }
  ui.main.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const sg = b.closest(".pt-seg");
    if (sg) { let v = b.dataset.v; v = v === "true" ? true : v === "false" ? false : isNaN(+v) ? v : +v; net.send({ a: "cfg", [sg.dataset.k]: v }); return; }
    if (b.dataset.act) return net.send({ a: b.dataset.act });
    if (b.classList.contains("start")) return net.send({ a: "start" });
    if (b.classList.contains("again")) return net.send({ a: "again" });
    if (b.classList.contains("dovote")) { if (sel >= 0) net.send({ a: "vote", i: sel }); sel = -1; return; }
    if (b.dataset.i !== undefined) { sel = +b.dataset.i; render(); }
  });
  ui.main.addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = ui.main.querySelector(".mydesc"); if (!inp) return;
    const v = inp.value.trim(); if (!v) return ui.toast("先打一句描述");
    net.send({ a: "desc", text: v }); inp.value = "";
  });
  return () => { net.close(); ui.timer.stop(); };
}
