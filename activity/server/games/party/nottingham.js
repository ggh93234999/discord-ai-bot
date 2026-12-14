// 水墨警長（3～5 位真人，玩法源自桌遊「諾丁漢警長」，改成修仙坊市的城門的包裝）：每回一人當警長，其他商人把貨裝袋、口頭申報，警長決定開袋或放行，雙方可以賄賂談判。
// 流程：市場換牌 → 裝袋申報 → 警長盤查（可談賄賂）→ 回合結算。每人當 2 次警長（3 人時 3 次），最後比靈石＋貨物＋國王／王后獎勵。
// 沒有電腦玩家（這個遊戲的樂趣在人和人之間唬弄）；斷線的人由系統代打：不換牌、用誠實的袋子出貨、當警長就全部放行。
import { Rooms, auto } from "./rooms.js";
import { out, cleanText, shuffle, now } from "./common.js";

const T = "sn";
const MARKET_MS = 45000, LOAD_MS = 70000, PICK_MS = 90000, DEAL_MS = 80000, SUM_MS = 8000, HAND = 6, BAG = 5;
// v 賣價、p 罰金；legal 合法貨物。c 是牌的張數
export const GOODS = {
  apple: { n: "靈草", e: "🌿", v: 2, p: 2, c: 48, legal: true },
  cheese: { n: "靈茶", e: "🍵", v: 3, p: 2, c: 36, legal: true },
  bread: { n: "靈果", e: "🍑", v: 3, p: 2, c: 36, legal: true },
  chicken: { n: "靈禽", e: "🦢", v: 4, p: 2, c: 24, legal: true },
  pepper: { n: "血丹", e: "🩸", v: 6, p: 4, c: 22, legal: false },
  mead: { n: "魂幡", e: "🚩", v: 7, p: 4, c: 21, legal: false },
  silk: { n: "禁術玉簡", e: "📜", v: 8, p: 4, c: 12, legal: false },
  crossbow: { n: "魔劍", e: "🗡️", v: 9, p: 4, c: 5, legal: false },
};
const KEYS = Object.keys(GOODS), LEGAL = KEYS.filter((k) => GOODS[k].legal);
const BONUS = { apple: [20, 10], cheese: [15, 10], bread: [15, 10], chicken: [10, 5] };      // 國王／王后獎勵
const CONV = { pepper: ["chicken", 2], mead: ["bread", 2], silk: ["cheese", 3], crossbow: ["apple", 2] };   // 違禁品在算獎勵時當作幾個合法貨物
for (const k in CONV) GOODS[k].conv = CONV[k];      // 一起送給畫面，卡片上才能寫「＝2×靈禽」

const rooms = new Rooms(T, { max: 5, init: () => ({ g: null }) });

const nm = (r, i) => r.players[i].name;
const sortHand = (h) => h.sort((a, b) => KEYS.indexOf(a) - KEYS.indexOf(b));
const penalty = (cards) => cards.reduce((s, c) => s + GOODS[c].p, 0);
const group = (cards) => { const c = {}; for (const k of cards) c[k] = (c[k] || 0) + 1; return KEYS.filter((k) => c[k]).map((k) => `${c[k]}×${GOODS[k].e}`).join(" "); };
const goodsText = (o) => KEYS.filter((k) => o[k] > 0).map((k) => `${o[k]}×${GOODS[k].e}`).join(" ");
const intIn = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v)) || 0));
const merchants = (g) => g.ps.map((_, i) => i).filter((i) => i !== g.sheriff);
function takeCards(hand, cards) { const h = [...hand]; for (const c of cards) { const k = h.indexOf(c); if (k < 0) return null; h.splice(k, 1); } return h; }
function note(r, text) { const g = r.g; g.feed.push({ k: "log", round: g.round, text }); if (g.feed.length > 80) g.feed.splice(0, g.feed.length - 80); }
function draw(g) {
  if (!g.deck.length && g.discard.length) { g.deck = shuffle(g.discard); g.discard = []; }
  return g.deck.pop() || null;
}
function refill(g, p) { while (p.hand.length < HAND) { const c = draw(g); if (!c) break; p.hand.push(c); } sortHand(p.hand); }

function start(r) {
  const n = r.players.length;
  shuffle(r.players);
  const deck = [];
  for (const k of KEYS) for (let i = 0; i < GOODS[k].c; i++) deck.push(k);
  shuffle(deck);
  r.g = { round: 0, total: n * (n === 3 ? 3 : 2), deck, discard: [], sheriff: -1, queue: [], cur: -1, offer: null, feed: [], deadline: 0, scores: null, early: false,
    ps: r.players.map(() => ({ gold: 50, hand: [], stall: {}, bag: null, decl: null, mk: false, ld: false, done: false })) };
  for (const p of r.g.ps) refill(r.g, p);
  nextRound(r);
}
function nextRound(r) {
  const g = r.g, n = r.players.length;
  g.round++; g.sheriff = (g.round - 1) % n; g.queue = []; g.cur = -1; g.offer = null;
  for (const p of g.ps) { p.bag = null; p.decl = null; p.mk = false; p.ld = false; p.done = false; }
  note(r, `第 ${g.round} 回開始，${nm(r, g.sheriff)} 當警長`);
  r.phase = "market"; g.deadline = now() + MARKET_MS; push(r);
}

// ── 市場：每位商人可以丟掉最多 5 張牌，之後補到 6 張
function doDiscard(r, i, cards) {
  const g = r.g, p = g.ps[i];
  if (r.phase !== "market" || i === g.sheriff || p.mk) return "現在不能換牌";
  cards = (Array.isArray(cards) ? cards : []).filter((c) => GOODS[c]).slice(0, BAG);
  const rest = takeCards(p.hand, cards);
  if (!rest) return "手上沒有那些牌";
  p.hand = rest; g.discard.push(...cards); p.mk = true;
  if (merchants(g).every((k) => g.ps[k].mk)) {
    for (const k of merchants(g)) refill(g, g.ps[k]);
    r.phase = "load"; g.deadline = now() + LOAD_MS;
  }
  push(r); return null;
}
// ── 裝袋：選 1～5 張牌，申報成同一種合法貨物（張數就是申報的數量）
function doLoad(r, i, cards, decl) {
  const g = r.g, p = g.ps[i];
  if (r.phase !== "load" || i === g.sheriff || p.ld) return "現在不能裝袋";
  cards = (Array.isArray(cards) ? cards : []).filter((c) => GOODS[c]);
  if (cards.length < 1 || cards.length > BAG) return "袋子要放 1～5 張牌";
  if (!LEGAL.includes(decl)) return "要申報成靈草、靈茶、靈果或靈禽";
  const rest = takeCards(p.hand, cards);
  if (!rest) return "手上沒有那些牌";
  p.hand = rest; p.bag = cards; p.decl = decl; p.ld = true;
  if (merchants(g).every((k) => g.ps[k].ld)) startInspect(r); else push(r);
  return null;
}
function autoLoad(r, i) {
  const p = r.g.ps[i], cnt = {};
  for (const c of p.hand) if (GOODS[c].legal) cnt[c] = (cnt[c] || 0) + 1;
  const best = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  if (best) doLoad(r, i, Array(Math.min(3, cnt[best])).fill(best), best);
  else doLoad(r, i, [p.hand[0]], "apple");
}
function startInspect(r) {
  const g = r.g;
  g.queue = merchants(g); g.cur = -1; g.offer = null;
  note(r, `商人都裝好袋子了：${g.queue.map((i) => `${nm(r, i)} 申報 ${g.ps[i].bag.length}×${GOODS[g.ps[i].decl].e}`).join("、")}`);
  r.phase = "inspect"; g.deadline = now() + PICK_MS; push(r);
}

// ── 盤查：mode = pass 放行、open 開袋、bribe 收下賄賂放行
function resolve(r, i, mode) {
  const g = r.g, s = g.ps[g.sheriff], m = g.ps[i], sn = nm(r, g.sheriff), mn = nm(r, i), d = GOODS[m.decl];
  const add = (cards) => { for (const c of cards) m.stall[c] = (m.stall[c] || 0) + 1; };
  const declTxt = `${m.bag.length}×${d.e}${d.n}`;
  if (mode === "bribe") {
    const o = g.offer || { gold: 0, goods: {}, promise: "" };
    const gold = Math.min(o.gold, m.gold);
    m.gold -= gold; s.gold += gold;
    const gg = {};
    for (const k of KEYS) { const q = Math.min(o.goods[k] || 0, m.stall[k] || 0); if (q > 0) { m.stall[k] -= q; s.stall[k] = (s.stall[k] || 0) + q; gg[k] = q; } }
    const parts = [gold ? `${gold} 靈石` : "", goodsText(gg), o.promise ? `承諾「${o.promise}」` : ""].filter(Boolean);
    add(m.bag);
    note(r, `${sn} 收下 ${mn} 的賄賂（${parts.join("、") || "空手"}），${mn} 申報的 ${declTxt} 放行`);
  } else if (mode === "pass") {
    add(m.bag);
    note(r, `${sn} 讓 ${mn} 的袋子（申報 ${declTxt}）直接放行`);
  } else {
    const good = m.bag.filter((c) => c === m.decl), bad = m.bag.filter((c) => c !== m.decl);
    if (!bad.length) {
      const pay = Math.min(s.gold, penalty(good));
      s.gold -= pay; m.gold += pay; add(good);
      note(r, `${sn} 打開 ${mn} 的袋子：${group(m.bag)}，全都跟申報的一樣，警長賠 ${pay} 靈石`);
    } else {
      const fine = Math.min(m.gold, penalty(bad));
      m.gold -= fine; s.gold += fine; add(good); g.discard.push(...bad);
      note(r, `${sn} 打開 ${mn} 的袋子：${group(m.bag)}，搜出 ${group(bad)} 沒收，${mn} 罰款 ${fine} 靈石`);
    }
  }
  m.done = true; m.bag = null;
  g.queue = g.queue.filter((k) => k !== i); g.cur = -1; g.offer = null;
  if (!g.queue.length) endRound(r); else { g.deadline = now() + PICK_MS; push(r); }
}
function endRound(r) {
  const g = r.g;
  for (const k of merchants(g)) refill(g, g.ps[k]);
  note(r, `第 ${g.round} 回結束。靈石：${r.players.map((p, i) => `${p.name} ${g.ps[i].gold}`).join("、")}`);
  r.phase = "summary"; g.deadline = now() + SUM_MS; push(r);
}

// ── 結算
function finish(r, early) {
  const g = r.g, n = g.ps.length;
  const tally = g.ps.map((p) => { const t = {}; for (const k of KEYS) t[k] = p.stall[k] || 0; for (const k in CONV) { const [to, q] = CONV[k]; t[to] += q * (p.stall[k] || 0); } return t; });
  const bonus = g.ps.map(() => 0), bd = g.ps.map(() => []);
  for (const k of LEGAL) {
    const [kb, qb] = BONUS[k], arr = tally.map((t, i) => [t[k], i]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]);
    if (!arr.length) continue;
    const tops = arr.filter((x) => x[0] === arr[0][0]);
    if (tops.length > 1) { const each = Math.floor((kb + qb) / tops.length); for (const x of tops) { bonus[x[1]] += each; bd[x[1]].push(`${GOODS[k].e}${GOODS[k].n}並列第一 +${each}`); } }
    else {
      bonus[tops[0][1]] += kb; bd[tops[0][1]].push(`${GOODS[k].e}${GOODS[k].n}國王 +${kb}`);
      const rest = arr.filter((x) => x[0] < arr[0][0]);
      if (rest.length) { const secs = rest.filter((x) => x[0] === rest[0][0]), each = Math.floor(qb / secs.length); for (const x of secs) { bonus[x[1]] += each; bd[x[1]].push(`${GOODS[k].e}${GOODS[k].n}${secs.length > 1 ? "並列第二" : "王后"} +${each}`); } }
    }
  }
  g.scores = g.ps.map((p, i) => { const goods = KEYS.reduce((s, k) => s + (p.stall[k] || 0) * GOODS[k].v, 0); return { gold: p.gold, goods, bonus: bonus[i], total: p.gold + goods + bonus[i], bd: bd[i] }; });
  g.early = !!early; g.deadline = 0; g.cur = -1; g.offer = null; g.queue = [];
  r.phase = "over"; push(r);
}

// ── 給每個人的畫面
function view(r, ws) {
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g, shown = g && ["inspect", "summary"].includes(r.phase);
  const v = { a: "state", phase: r.phase, you: me, watchers: [...r.clients].filter((w) => !r.players.some((p) => p.ws === w)).length,
    players: r.players.map((p) => ({ name: p.name, off: p.off })) };
  if (g) {
    Object.assign(v, { round: g.round, total: g.total, sheriff: g.sheriff, left: g.deadline ? Math.max(0, g.deadline - now()) : 0, cur: g.cur, offer: g.offer, queue: g.queue,
      feed: g.feed.slice(-50), deckN: g.deck.length, goods: GOODS, early: g.early, scores: g.scores,
      gs: g.ps.map((p) => ({ gold: p.gold, stall: p.stall, handN: p.hand.length, mk: p.mk, ld: p.ld, done: p.done, bagN: p.bag ? p.bag.length : 0, decl: shown ? p.decl : null })) });
    if (me >= 0 && g.ps[me]) { v.hand = g.ps[me].hand; v.myBag = g.ps[me].bag; }
  }
  return v;
}
function push(r) { for (const ws of r.clients) out(ws, T, view(r, ws)); }

export function handleSn(ws, m) {
  if (m.a === "join") { const r = rooms.join(ws, m); if (r) push(r); return; }
  const r = ws[T]; if (!r) return;
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g;
  const err = (text) => out(ws, T, { a: "err", text });
  if (m.a === "sit") rooms.sit(r, ws);
  else if (m.a === "stand") rooms.stand(r, ws);
  else if (m.a === "start" && r.phase === "lobby" && me >= 0) {
    if (rooms.humans(r).length < 3) return err("至少要 3 個人才能開始");
    start(r); return;
  } else if (m.a === "discard" && g && me >= 0) { const e = doDiscard(r, me, m.cards); if (e) err(e); return; }
  else if (m.a === "load" && g && me >= 0) { const e = doLoad(r, me, m.cards, m.decl); if (e) err(e); return; }
  else if (g && me >= 0 && r.phase === "inspect") {
    if (me === g.sheriff) {
      if (m.a === "pick") { const i = Number(m.i); if (g.queue.includes(i)) { g.cur = i; g.offer = null; g.deadline = now() + DEAL_MS; } }
      else if (g.cur >= 0 && m.a === "pass") { resolve(r, g.cur, "pass"); return; }
      else if (g.cur >= 0 && m.a === "open") { resolve(r, g.cur, "open"); return; }
      else if (g.cur >= 0 && m.a === "accept") { if (!g.offer) return err("對方還沒有提議"); resolve(r, g.cur, "bribe"); return; }
    } else if (m.a === "offer" && g.cur === me) {
      const p = g.ps[me], goods = {};
      for (const k of KEYS) { const q = intIn(m.goods && m.goods[k], 0, p.stall[k] || 0); if (q) goods[k] = q; }
      const gold = intIn(m.gold, 0, p.gold), promise = cleanText(m.promise, 30);
      g.offer = gold || Object.keys(goods).length || promise ? { gold, goods, promise } : null;
    }
  } else if (m.a === "chat" && me >= 0 && g) {
    const text = cleanText(m.text, 80);
    if (text) { g.feed.push({ k: "chat", name: r.players[me].name, text }); if (g.feed.length > 80) g.feed.splice(0, g.feed.length - 80); }
  } else if (m.a === "end" && g && me >= 0 && !["lobby", "over"].includes(r.phase)) { finish(r, true); return; }
  else if (m.a === "again" && r.phase === "over") { r.phase = "lobby"; r.g = null; rooms.dropBots(r); }
  push(r);
}
export function snClose(ws) { const r = rooms.close(ws); if (r) push(r); }
export function tickSn() {
  rooms.sweep((r) => {
    const g = r.g; if (!g || r.phase === "lobby" || r.phase === "over") return;
    const t = now(), late = t > g.deadline;
    if (r.phase === "market") { for (const i of merchants(g)) if (r.phase === "market" && !g.ps[i].mk && (late || auto(r.players[i]))) doDiscard(r, i, []); }
    else if (r.phase === "load") { for (const i of merchants(g)) if (r.phase === "load" && !g.ps[i].ld && (late || auto(r.players[i]))) autoLoad(r, i); }
    else if (r.phase === "inspect") {
      if (auto(r.players[g.sheriff])) { while (r.phase === "inspect" && g.queue.length) resolve(r, g.queue[0], "pass"); }
      else if (late) { if (g.cur >= 0) resolve(r, g.cur, "pass"); else while (r.phase === "inspect" && g.queue.length) resolve(r, g.queue[0], "pass"); }
    } else if (r.phase === "summary" && late) { if (g.round >= g.total) finish(r, false); else nextRound(r); }
  });
}
