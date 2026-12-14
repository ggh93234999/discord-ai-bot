// 妙語說書人（3～8 人，人不夠電腦補）：說書人挑一張手牌、說一句話；其他人從手牌挑最像那句話的牌蓋出去；
// 洗勻翻開後大家猜哪張是說書人的。全部猜中或全部沒猜中 → 說書人 0 分、其他人各 2 分；否則說書人和猜中的人各 3 分，
// 其他人每被投一票 +1。先到目標分數的人贏。
// 牌全部由繪圖模型畫，先用 genart.mjs 畫好、人工檢查過（cards.json 的 ok）才會用；.env 設 PARTY_DIXIT_LIVE=1 才會在背景自動補新牌（沒檢查過）。
// 電腦玩家直接看牌（縮小成 400px 送給會看圖的模型）來說書、出牌、投票；看圖失敗或關掉（PARTY_VISION_MODEL=off）時改用每張牌的中文描述。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENV } from "../../bet.js";
import { Rooms, auto } from "./rooms.js";
import { out, llmJson, llmVisionJson, VISION, smallCard, cleanText, shuffle, pick, rint, now, rid, drawImage, saveJpeg, DIRS } from "./common.js";

const T = "dx";
export const HANDS = [6, 8, 10, 12];       // 開局前可選手牌張數（原版 6 張）
const TELL_MS = 100000, PLAY_MS = 70000, VOTE_MS = 70000, SCORE_MS = 14000;
const POOL_TARGET = Number(ENV.PARTY_DIXIT_POOL || 72);
const DB = path.join(DIRS.card, "cards.json");

// ── 牌庫（存檔）
let cards = [];
let allCards = [];
// 隨 repo 附的內建牌庫（dixit-cards/）：啟動時把缺的卡圖和資料補進 data/，別人 clone 下來就能直接玩
function seedCards() {
  const SEED = path.join(path.dirname(fileURLToPath(import.meta.url)), "dixit-cards");
  try {
    if (!fs.existsSync(path.join(SEED, "cards.json"))) return;
    const seed = JSON.parse(fs.readFileSync(path.join(SEED, "cards.json"), "utf8"));
    let have = []; try { have = JSON.parse(fs.readFileSync(DB, "utf8")); } catch {}
    const ids = new Set(have.map((c) => c.id)); let add = 0;
    for (const c of seed) {
      if (ids.has(c.id)) continue;
      const dst = path.join(DIRS.card, c.id + ".jpg");
      if (!fs.existsSync(dst)) fs.copyFileSync(path.join(SEED, c.id + ".jpg"), dst);
      have.push(c); add++;
    }
    if (add) { fs.writeFileSync(DB + ".tmp", JSON.stringify(have)); fs.renameSync(DB + ".tmp", DB); console.log("說書人：補入內建牌庫", add, "張"); }
  } catch (e) { console.log("說書人內建牌庫載入失敗", e.message); }
}
seedCards();
function loadCards() { try { allCards = JSON.parse(fs.readFileSync(DB, "utf8")); } catch { allCards = []; } cards = allCards.filter((c) => c.ok !== false && fs.existsSync(path.join(DIRS.card, c.id + ".jpg"))); }
loadCards();
setInterval(loadCards, 60000).unref();          // 檢查完新的一批，一分鐘內就會生效
const saveDb = () => { try { fs.writeFileSync(DB + ".tmp", JSON.stringify(allCards)); fs.renameSync(DB + ".tmp", DB); } catch (e) { console.log("說書人牌庫存檔失敗", e.message); } };
const byId = (id) => cards.find((c) => c.id === id);
const SEEDS = ["月亮", "鑰匙", "迷宮", "紙船", "燈籠", "鯨魚", "樓梯", "時鐘", "面具", "雨", "門", "鳥籠", "影子", "橋", "風箏", "鏡子", "種子", "火焰", "雲", "井", "書", "貓", "狐狸", "龍", "茶杯", "山", "瀑布", "島", "花", "蝴蝶",
  "老人", "小孩", "旅人", "巨人", "漁夫", "舞者", "睡著的人", "孤獨", "等待", "回憶", "勇氣", "秘密", "約定", "迷路", "重逢", "夢", "成長", "選擇", "希望", "恐懼", "溫柔", "離別", "自由", "童年", "遠方", "沉默", "好奇", "失落"];
let genBusy = false, genFail = 0, genLast = 0, genPausedUntil = 0;
const activeGames = () => [...rooms.map.values()].filter((r) => r.g && r.phase !== "over").length;
async function genCard() {
  const seeds = shuffle(SEEDS.slice()).slice(0, 3);
  const j = await llmJson("你在為桌遊「妙語說書人（Dixit）」設計卡牌畫面。只輸出 JSON。",
    `用這幾個元素當靈感（不一定全用）：${seeds.join("、")}。設計一張夢幻、超現實、有故事感、可以有很多種解讀的畫面，不要太直白，畫面裡不要有文字。輸出 {"zh":"一句繁體中文畫面描述（30 字內）","en":"detailed English image prompt (one paragraph)"}`,
    { temperature: 1.1, maxTokens: 300 });
  const zh = cleanText(j.zh, 60), en = String(j.en || "").slice(0, 600);
  if (!zh || !en) throw new Error("描述不完整");
  const png = await drawImage(`${en}. Whimsical dreamlike surreal storybook illustration, Chinese ink wash painting with soft watercolor tints, rice paper texture, poetic, no text, no letters, no border, no frame`, "768x1024");
  const id = rid(); await saveJpeg(png, path.join(DIRS.card, id + ".jpg"), 720);
  const c = { id, zh, en, t: Date.now(), ok: true, live: true };
  allCards.push(c); cards.push(c); saveDb();
  for (const r of rooms.map.values()) if (r.g && r.phase !== "over") r.g.deck.splice(rint(Math.min(4, r.g.deck.length + 1)), 0, id);   // 新牌放進正在玩的牌堆前面
  return c;
}
async function genLoop() {
  if (ENV.PARTY_DIXIT_LIVE !== "1" || genBusy || Date.now() < genPausedUntil) return;
  const want = cards.length < POOL_TARGET || (activeGames() > 0 && Date.now() - genLast > 45000);
  if (!want) return;
  genBusy = true;
  try { await genCard(); genFail = 0; genLast = Date.now(); for (const r of rooms.map.values()) if (r.phase === "lobby") push(r); }
  catch (e) { genFail++; console.log("說書人畫牌失敗", e.message); if (genFail >= 3) { genPausedUntil = Date.now() + 5 * 60 * 1000; genFail = 0; } }
  finally { genBusy = false; }
}
setInterval(genLoop, 5000).unref();

const TARGETS = [10, 15, 20, 25, 30, 40, 50, 60];      // 大廳可選的目標分數
const rooms = new Rooms(T, { max: 8, init: () => ({ cfg: { n: 5, target: 25, hand: 6 }, g: null }) });
const handOf = (r) => (HANDS.includes(r.cfg.hand) ? r.cfg.hand : 6);
const need = (n, h = 6) => n * h + n;

function start(r) {
  const n = Math.max(3, Math.min(8, Math.max(r.cfg.n, rooms.humans(r).length)));
  const H = handOf(r);
  if (cards.length < need(n, H)) return `牌庫還不夠，目前 ${cards.length} 張，${n} 人每人 ${H} 張手牌要至少 ${need(n, H)} 張`;
  rooms.fillBots(r, n);
  shuffle(r.players);
  for (const p of r.players) { p.score = 0; p.hand = []; }
  // 新畫的牌比較常被摸到：依時間排序後前半段洗一洗放上面
  const sorted = cards.slice().sort((a, b) => b.t - a.t).map((c) => c.id), fresh = shuffle(sorted.slice(0, 24)), rest = shuffle(sorted.slice(24));
  const deck = shuffle([...fresh.slice(0, 12), ...rest.slice(0, n * 4)]).concat(shuffle([...fresh.slice(12), ...rest.slice(n * 4)]));
  r.g = { deck, discard: [], teller: rint(n), clue: "", tellCard: null, played: {}, table: [], votes: {}, deadline: 0, botAt: {}, busy: new Set(), last: null, roundNo: 0, winner: null };
  r.g.hand = H;
  for (const p of r.players) for (let k = 0; k < H; k++) p.hand.push(draw(r));
  beginTell(r);
  return null;
}
function draw(r) {
  const g = r.g;
  if (!g.deck.length) { g.deck = shuffle(g.discard); g.discard = []; }
  return g.deck.shift();
}
function beginTell(r) {
  const g = r.g; g.roundNo++;
  g.clue = ""; g.tellCard = null; g.played = {}; g.table = []; g.votes = {}; g.last = null;
  r.phase = "tell"; g.deadline = now() + TELL_MS;
  if (auto(r.players[g.teller])) g.botAt[g.teller] = now() + 2500;
  push(r);
}
function tell(r, i, cardId, clue) {
  const g = r.g, p = r.players[i];
  if (r.phase !== "tell" || i !== g.teller || !p.hand.includes(cardId)) return "請先選一張牌";
  clue = cleanText(clue, 40); if (!clue) return "要說一句話";
  g.clue = clue; g.tellCard = cardId; g.played[i] = cardId; p.hand = p.hand.filter((c) => c !== cardId);
  r.phase = "play"; g.deadline = now() + PLAY_MS;
  r.players.forEach((q, k) => { if (k !== i && auto(q)) g.botAt[k] = now() + 2000 + rint(5000); });
  push(r); return null;
}
function play(r, i, cardId) {
  const g = r.g, p = r.players[i];
  if (r.phase !== "play" || i === g.teller || g.played[i] || !p.hand.includes(cardId)) return;
  g.played[i] = cardId; p.hand = p.hand.filter((c) => c !== cardId);
  if (r.players.every((q, k) => g.played[k])) beginVote(r); else push(r);
}
function beginVote(r) {
  const g = r.g;
  r.players.forEach((q, k) => { if (!g.played[k]) { const c = q.hand.splice(rint(q.hand.length), 1)[0]; g.played[k] = c; } });
  g.table = shuffle(Object.values(g.played));
  r.phase = "vote"; g.deadline = now() + VOTE_MS;
  r.players.forEach((q, k) => { if (k !== g.teller && auto(q)) g.botAt[k] = now() + 2500 + rint(6000); });
  push(r);
}
function vote(r, i, cardId) {
  const g = r.g;
  if (r.phase !== "vote" || i === g.teller || g.votes[i] || !g.table.includes(cardId) || g.played[i] === cardId) return;
  g.votes[i] = cardId;
  if (r.players.every((q, k) => k === g.teller || g.votes[k])) score(r); else push(r);
}
function score(r) {
  const g = r.g, n = r.players.length, owner = {};
  for (const k in g.played) owner[g.played[k]] = Number(k);
  const voters = r.players.map((q, k) => k).filter((k) => k !== g.teller);
  const right = voters.filter((k) => g.votes[k] === g.tellCard);
  const gain = Array(n).fill(0);
  if (right.length === 0 || right.length === voters.length) { for (const k of voters) gain[k] += 2; }
  else { gain[g.teller] += 3; for (const k of right) gain[k] += 3; }
  for (const k of voters) { const v = g.votes[k]; if (v && v !== g.tellCard) gain[owner[v]] += 1; }
  r.players.forEach((q, k) => { q.score += gain[k]; });
  g.last = { owner, votes: { ...g.votes }, gain, right, tellCard: g.tellCard, teller: g.teller, clue: g.clue };
  g.discard.push(...g.table);
  for (const q of r.players) while (q.hand.length < (g.hand || 6)) { const c = draw(r); if (!c) break; q.hand.push(c); }
  const top = Math.max(...r.players.map((q) => q.score));
  if (top >= r.cfg.target) { g.winner = r.players.map((q, k) => (q.score === top ? k : -1)).filter((k) => k >= 0); r.phase = "over"; }
  else { r.phase = "score"; g.deadline = now() + SCORE_MS; g.ready = new Set(); }
  push(r);
}

// ── 電腦
const desc = (id) => byId(id)?.zh || "（看不清楚的一張畫）";
// 會看圖時：把牌一張一張附上去（前面標編號），文字描述只當補充
async function cardParts(list) {
  const parts = [];
  for (let k = 0; k < list.length; k++) parts.push(`第 ${k + 1} 張：`, await smallCard(list[k]));
  return parts;
}
const CLUE_STYLES = [
  "一句成語或改過的成語", "一句歌詞或詩句的感覺（不要照抄原文）", "只用一個詞", "一個動作", "一句反話或反諷", "一種心情或身體感覺",
  "一個疑問句", "一個聲音或氣味", "一句俗諺或老人家的口頭禪", "一句電影或小說裡會出現的台詞", "一個看似無關、但細想有關的物件",
  "一個比喻（像…一樣）", "一個時間或季節的感覺", "故事的開頭或結尾那一句", "一個很具體的小場景（不描述圖裡有的東西）", "一個人物會說的內心話",
];
function tellRule(r) {
  const g = r.g, hist = g.clueHist || (g.clueHist = []), recent = hist.slice(-3).map((x) => x.s);
  const style = pick(CLUE_STYLES.filter((x) => !recent.includes(x)));
  g.curStyle = style;
  const used = hist.slice(-8).map((x) => x.c);
  return `這次的提示風格：${style}。挑一張，照這個風格寫一句提示（2～14 字）。要拐彎：不要提到畫面上看得到的東西或顏色，改從它引發的聯想、情緒、故事或反差下手，讓人猜得到的只有少數幾個（最好 1～2 人猜中；全部猜中或沒人猜中，說書人都 0 分）。${used.length ? `不要重複或雷同本局用過的提示：${used.join("、")}。` : ""}輸出 {"card":編號,"clue":"…"}`;
}
function noteClue(r, clue) { const g = r.g; (g.clueHist || (g.clueHist = [])).push({ c: clue, s: g.curStyle || "" }); }
async function botTell(r, i) {
  const p = r.players[i];
  if (VISION) try {
    const j = await llmVisionJson("你在玩「妙語說書人（Dixit）」，當說書人。只輸出 JSON。",
      ["以下是你的手牌：", ...(await cardParts(p.hand)),
        `\n仔細看每張圖。${tellRule(r)}`],
      { temperature: 1.2, maxTokens: 140 });
    const k = Number(j.card) - 1, clue = cleanText(j.clue, 30);
    if (p.hand[k] && clue) { noteClue(r, clue); return [p.hand[k], clue]; }
  } catch (e) { console.log("說書人看圖失敗，改用文字", e.message); }
  try {
    const j = await llmJson("你在玩「妙語說書人（Dixit）」，當說書人。只輸出 JSON。",
      `你的手牌：\n${p.hand.map((id, k) => `${k + 1}. ${desc(id)}`).join("\n")}\n${tellRule(r)}`,
      { temperature: 1.2, maxTokens: 140 });
    const k = Number(j.card) - 1, clue = cleanText(j.clue, 30);
    if (p.hand[k] && clue) { noteClue(r, clue); return [p.hand[k], clue]; }
  } catch {}
  const id = pick(p.hand); return [id, pick(["夢裡見過", "回不去的地方", "等待", "秘密", "很久以前", "另一個世界"])];
}
async function botPick(r, i, list, mode) {
  const g = r.g;
  if (VISION) try {
    const j = await llmVisionJson("你在玩「妙語說書人（Dixit）」。只輸出 JSON。",
      [`說書人的提示：「${g.clue}」\n${mode === "play" ? "以下是你的手牌：" : "以下是桌上翻開的牌（不含你自己出的那張）："}`, ...(await cardParts(list)),
        `\n${mode === "play" ? "挑一張最符合提示、最能騙到別人以為是說書人的牌。" : "仔細看每張圖，猜哪一張是說書人的牌（最符合提示的）。"}輸出 {"card":編號}`],
      { temperature: 0.6, maxTokens: 60 });
    const k = Number(j.card) - 1; if (list[k]) return list[k];
  } catch (e) { console.log("說書人看圖失敗，改用文字", e.message); }
  try {
    const j = await llmJson("你在玩「妙語說書人（Dixit）」。只輸出 JSON。",
      `說書人的提示：「${g.clue}」\n${mode === "play" ? "你的手牌" : "桌上的牌"}：\n${list.map((id, k) => `${k + 1}. ${desc(id)}`).join("\n")}\n${mode === "play" ? "挑一張最符合提示、能騙到別人的牌。" : "猜哪一張是說書人的牌（最符合提示的）。"}輸出 {"card":編號}`,
      { temperature: 0.6, maxTokens: 60 });
    const k = Number(j.card) - 1; if (list[k]) return list[k];
  } catch {}
  return pick(list);
}
function runBots(r) {
  const g = r.g, t = now();
  for (const k in g.botAt) {
    const i = Number(k); if (g.botAt[k] > t || g.busy.has(i)) continue;
    delete g.botAt[k];
    if (!auto(r.players[i])) continue;
    g.busy.add(i); const ph = r.phase, rn = g.roundNo;
    const ok = () => r.g === g && r.phase === ph && g.roundNo === rn;
    let job;
    if (ph === "tell" && i === g.teller) job = botTell(r, i).then(([id, clue]) => { if (ok()) tell(r, i, id, clue); });
    else if (ph === "play" && i !== g.teller && !g.played[i]) job = botPick(r, i, r.players[i].hand, "play").then((id) => { if (ok()) play(r, i, id); });
    else if (ph === "vote" && i !== g.teller && !g.votes[i]) job = botPick(r, i, g.table.filter((id) => id !== g.played[i]), "vote").then((id) => { if (ok()) vote(r, i, id); });
    else job = Promise.resolve();
    job.finally(() => g.busy.delete(i));
  }
}

const url = (id) => `api/party/card/${id}.jpg`;
function view(r, ws) {
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g;
  const v = { a: "state", phase: r.phase, cfg: r.cfg, you: me, pool: cards.length, poolNeed: need(Math.max(3, Math.min(8, Math.max(r.cfg.n, rooms.humans(r).length))), handOf(r)), hands: HANDS, targets: TARGETS, painting: genBusy,
    watchers: [...r.clients].filter((w) => !r.players.some((p) => p.ws === w)).length,
    players: r.players.map((p, i) => ({ name: p.name, bot: p.bot, off: p.off, score: p.score || 0, done: g ? (r.phase === "play" ? !!g.played[i] : r.phase === "vote" ? !!g.votes[i] : false) : false })) };
  if (g) {
    Object.assign(v, { teller: g.teller, clue: g.clue, left: Math.max(0, g.deadline - now()), roundNo: g.roundNo, winner: g.winner, early: !!g.early,
      hand: me >= 0 ? r.players[me].hand.map((id) => ({ id, url: url(id) })) : [],
      myPlay: me >= 0 ? g.played[me] || null : null, myVote: me >= 0 ? g.votes[me] || null : null,
      table: r.phase === "vote" || r.phase === "score" || r.phase === "over" ? g.table.map((id) => ({ id, url: url(id) })) : [],
      tellUrl: me === g.teller && g.tellCard ? url(g.tellCard) : null });
    if ((r.phase === "score" || r.phase === "over") && g.last) v.last = { ...g.last, desc: Object.fromEntries(g.table.map((id) => [id, desc(id)])) };
  }
  return v;
}
function push(r) { for (const ws of r.clients) out(ws, T, view(r, ws)); }

export function handleDx(ws, m) {
  if (m.a === "join") { const r = rooms.join(ws, m); if (r) push(r); return; }
  const r = ws[T]; if (!r) return;
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g;
  if (m.a === "sit") rooms.sit(r, ws);
  else if (m.a === "stand") rooms.stand(r, ws);
  else if (m.a === "cfg" && r.phase === "lobby" && me >= 0) {
    if (Number(m.n) >= 3 && Number(m.n) <= 8) r.cfg.n = Number(m.n);
    if (TARGETS.includes(Number(m.target))) r.cfg.target = Number(m.target);
    if (HANDS.includes(Number(m.hand))) r.cfg.hand = Number(m.hand);
  } else if (m.a === "start" && r.phase === "lobby" && me >= 0) { const err = start(r); if (err) out(ws, T, { a: "err", text: err }); return; }
  else if (m.a === "tell" && g && me >= 0) { const err = tell(r, me, String(m.id), m.clue); if (err) out(ws, T, { a: "err", text: err }); return; }
  else if (m.a === "play" && g && me >= 0) { play(r, me, String(m.id)); return; }
  else if (m.a === "vote" && g && me >= 0) { vote(r, me, String(m.id)); return; }
  else if (m.a === "next" && g && r.phase === "score" && me >= 0) { g.ready.add(me); if (rooms.humans(r).filter((p) => !p.off).every((p) => g.ready.has(r.players.indexOf(p)))) g.deadline = 0; }
  else if (m.a === "end" && g && me >= 0 && !["lobby", "gen", "over"].includes(r.phase)) { const top = Math.max(...r.players.map((q) => q.score || 0)); g.winner = r.players.map((q, k) => ((q.score || 0) === top ? k : -1)).filter((k) => k >= 0); g.early = true; g.deadline = 0; r.phase = "over"; }
  else if (m.a === "again" && r.phase === "over") { r.phase = "lobby"; r.g = null; rooms.dropBots(r); }
  push(r);
}
export function dxClose(ws) { const r = rooms.close(ws); if (r) push(r); }
export function tickDx() {
  rooms.sweep((r) => {
    const g = r.g; if (!g) return;
    runBots(r);
    const t = now();
    if (r.phase === "tell") {
      if (auto(r.players[g.teller]) && g.botAt[g.teller] === undefined && !g.busy.has(g.teller)) g.botAt[g.teller] = t + 1500;
      if (t > g.deadline) { const p = r.players[g.teller]; tell(r, g.teller, pick(p.hand), "（說書人睡著了）"); }
    } else if (r.phase === "play") {
      r.players.forEach((q, k) => { if (k !== g.teller && auto(q) && !g.played[k] && g.botAt[k] === undefined && !g.busy.has(k)) g.botAt[k] = t + 1500 + rint(3000); });
      if (t > g.deadline) beginVote(r);
    } else if (r.phase === "vote") {
      r.players.forEach((q, k) => { if (k !== g.teller && auto(q) && !g.votes[k] && g.botAt[k] === undefined && !g.busy.has(k)) g.botAt[k] = t + 1500 + rint(3000); });
      if (t > g.deadline) { r.players.forEach((q, k) => { if (k !== g.teller && !g.votes[k]) { const opts = g.table.filter((id) => id !== g.played[k]); g.votes[k] = pick(opts); } }); score(r); }
    } else if (r.phase === "score" && t > g.deadline) { g.teller = (g.teller + 1) % r.players.length; beginTell(r); }
  });
}
export const dixitPool = () => ({ cards: cards.length, target: POOL_TARGET, busy: genBusy });
