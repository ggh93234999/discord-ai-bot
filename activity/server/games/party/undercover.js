// 誰是臥底（4～10 人，人不夠電腦補）：大家拿到同類但不同的詞，平民多、臥底少（可加白板）。
// 每輪輪流用一句話描述自己的詞（不能說出詞），再投票淘汰一人。臥底全出局平民贏；臥底人數追上平民就臥底贏。
// 臥底（或白板）被投出去時有一次猜平民的詞的機會，猜對臥底這邊直接獲勝。
// 詞組由語言模型即時出題（可選主題，失敗就用內建題庫）；電腦玩家也用語言模型描述與投票。
import { Rooms, auto } from "./rooms.js";
import { out, llmJson, cleanText, shuffle, pick, rint, now } from "./common.js";

const T = "uc";
const DESC_MS = 60000, VOTE_MS = 45000, RESULT_MS = 6000, GUESS_MS = 30000;
export const UC_TOPICS = ["隨機", "食物", "動物", "日常用品", "地點", "職業", "運動", "交通工具", "台灣", "卡通電影", "抽象概念"];
const FALLBACK = [["牛奶", "豆漿"], ["包子", "饅頭"], ["咖啡", "奶茶"], ["火鍋", "麻辣燙"], ["珍珠奶茶", "布丁奶茶"], ["筷子", "湯匙"], ["眼鏡", "隱形眼鏡"], ["沙發", "床"], ["口紅", "唇膏"], ["面紙", "衛生紙"],
  ["貓", "老虎"], ["企鵝", "海豹"], ["蝴蝶", "蜜蜂"], ["醫生", "護理師"], ["老師", "教授"], ["警察", "保全"], ["籃球", "排球"], ["游泳", "潛水"], ["捷運", "火車"], ["機車", "腳踏車"],
  ["夜市", "菜市場"], ["圖書館", "書店"], ["電影院", "KTV"], ["101", "高雄85大樓"], ["鳳梨酥", "太陽餅"], ["月餅", "粽子"], ["情人節", "七夕"], ["過年", "中秋節"], ["蜘蛛人", "蝙蝠俠"], ["哆啦A夢", "皮卡丘"],
  ["鋼琴", "吉他"], ["手機", "平板"], ["冰箱", "冷氣"], ["雨傘", "雨衣"], ["枕頭", "抱枕"], ["鹹酥雞", "雞排"], ["滷肉飯", "雞肉飯"], ["初戀", "暗戀"], ["夢想", "目標"], ["西瓜", "哈密瓜"]];
const recentGlobal = [];

const rooms = new Rooms(T, { max: 10, init: () => ({ cfg: { n: 6, spies: 1, blank: false, topic: "隨機" }, g: null, recent: [] }) });

function aliveIdx(g) { return g.ps.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0); }
function sideCount(g) { let civ = 0, spy = 0; for (const p of g.ps) if (p.alive) (p.role === "civ" ? civ++ : spy++); return { civ, spy }; }

// 為了讓每場的詞不要都長一樣：每次先隨機抽一個「子類別」和一種「兩個詞的關係」，再請模型一次出好幾組，最後由程式隨機挑一組沒用過的。
const SUBS = {
  食物: ["早餐", "宵夜和小吃", "甜點和蛋糕", "麵食", "飯類和便當", "火鍋和燒烤", "水果", "蔬菜", "零食和餅乾", "飲料", "各國料理（日式、韓式、泰式、義式）", "調味料和醬料", "節慶食物", "麵包和烘焙", "冰品"],
  動物: ["家裡養的寵物", "農場和牧場動物", "鳥類", "昆蟲", "爬蟲類和兩棲類", "非洲草原動物", "森林和山區動物", "極地和寒帶動物", "淡水魚和觀賞魚", "海洋哺乳類", "水族館常見的動物", "夜行性動物", "台灣常見的動物", "動物園熱門動物", "貓科和犬科動物", "恐龍和史前生物"],
  日常用品: ["廚房用品", "浴室和盥洗用品", "文具", "3C 和電器", "服飾和配件", "寢具和家具", "清潔用品", "化妝保養品", "運動和戶外用品", "工具和五金", "包包和鞋子", "辦公室用品"],
  地點: ["學校裡的地方", "城市裡的公共場所", "旅遊景點", "購物的地方", "吃飯的地方", "自然景觀", "交通場站", "醫院和政府機關", "娛樂場所", "台灣的縣市和地標", "國外著名城市", "住家裡的空間"],
  職業: ["醫療相關", "餐飲相關", "教育相關", "工程和科技", "藝術和表演", "運輸和駕駛", "公家機關", "服務業", "創作和媒體", "法律和金融", "農林漁牧", "運動員和教練"],
  運動: ["球類運動", "水上運動", "冬季運動", "田徑和體能", "格鬥和武術", "球拍類運動", "極限和戶外運動", "奧運項目", "健身房的器材和課程", "電競和棋牌", "騎乘類運動"],
  交通工具: ["兩輪的", "大眾運輸", "水上和空中", "軌道運輸", "工作用的車", "親子和代步", "特殊用途車輛", "古代和未來的交通工具", "台灣街頭常見的"],
  台灣: ["夜市小吃", "傳統節慶", "縣市特產", "台灣的飲料和甜品", "廟宇和民俗", "台灣的交通和生活", "台灣的流行文化", "台灣的自然景點", "台式早餐和便當", "台灣的老東西和童年回憶"],
  卡通電影: ["迪士尼和皮克斯", "日本動畫", "漫威和 DC 英雄", "經典童話故事", "科幻電影", "奇幻冒險", "兒童節目角色", "電玩遊戲角色", "喜劇和愛情片", "恐怖和懸疑片", "歐美卡通"],
  抽象概念: ["情緒和心情", "人際關係", "學習和工作", "時間和季節", "價值觀和品格", "夢想和計畫", "生活中的狀態", "金錢和消費", "節日和紀念日", "溝通和說話方式"],
};
const RELATIONS = ["同一類東西，只差一個特徵", "會在同一個場合出現的兩樣東西", "功能很像但不一樣的兩樣東西", "同一個系列或品牌下的不同款", "常被拿來比較的兩樣東西", "外型很像但用途不同的兩樣東西", "一個是另一個的進階版或簡化版"];
const recentSub = [];
const has = (list, w) => list.some((x) => x === w || x.includes(w) || w.includes(x));

export async function makeWords(r) {
  const avoid = [...r.recent, ...recentGlobal].slice(-60);
  const topic = r.cfg.topic === "隨機" ? pick(UC_TOPICS.slice(1)) : r.cfg.topic;
  const subs = SUBS[topic] || [];
  const fresh = subs.filter((x) => !recentSub.includes(x));
  const sub = subs.length ? pick(fresh.length ? fresh : subs) : "";
  if (sub) { recentSub.push(sub); if (recentSub.length > 8) recentSub.shift(); }
  const rel = pick(RELATIONS);
  try {
    const j = await llmJson("你是桌遊「誰是臥底」的出題人。只輸出 JSON。",
      `一次出 8 組誰是臥底的詞。每組兩個詞屬於同一類、很像但不同，描述時容易混淆（例如 牛奶/豆漿、包子/饅頭、醫生/護理師）。\n主題：${topic}${sub ? `，這次限定在「${sub}」的範圍` : ""}。兩個詞的關係：${rel}。\n要求：台灣人熟悉、每個詞 2～5 個字、用繁體中文；8 組要彼此不同，不要都挑最典型最常見的那幾個，盡量挑有變化、有點意外的組合，但每個詞都要是一般台灣人聽過、說得出特徵的，不要冷僻的物種、學名或專業術語；不能和這些重複：${avoid.join("、") || "無"}。\n輸出 {"pairs":[{"a":"詞一","b":"詞二"}, ...共 8 組]}`,
      { temperature: 1.1, maxTokens: 500 });
    const ok = (Array.isArray(j.pairs) ? j.pairs : []).map((x) => [cleanText(x?.a, 8), cleanText(x?.b, 8)])
      .filter(([a, b]) => a && b && a !== b && !has(avoid, a) && !has(avoid, b));
    if (ok.length) { const [a, b] = pick(ok); return [a, b, sub ? `${topic}・${sub}` : topic]; }
  } catch (e) { console.log("臥底出題失敗，用內建題庫", e.message); }
  const pool = FALLBACK.filter((p) => !has(avoid, p[0]) && !has(avoid, p[1]));
  return [...pick(pool.length ? pool : FALLBACK), "內建題庫"];
}

async function start(r) {
  const hum = rooms.humans(r).length;
  const n = Math.max(4, Math.min(10, Math.max(r.cfg.n, hum)));
  rooms.fillBots(r, n);
  shuffle(r.players);
  r.phase = "gen"; r.g = null; push(r);
  const [a, b, topic] = await makeWords(r);
  if (r.phase !== "gen") return;
  r.recent.push(a, b); recentGlobal.push(a, b); if (recentGlobal.length > 120) recentGlobal.splice(0, 40);
  const [civ, spy] = rint(2) ? [a, b] : [b, a];
  const spies = Math.min(r.cfg.spies, n >= 7 ? 2 : 1), blank = r.cfg.blank && n >= 6 ? 1 : 0;
  const roles = shuffle([...Array(spies).fill("spy"), ...Array(blank).fill("blank"), ...Array(n - spies - blank).fill("civ")]);
  r.g = { topic, civ, spy, round: 0, ps: r.players.map((p, i) => ({ role: roles[i], word: roles[i] === "civ" ? civ : roles[i] === "spy" ? spy : "", alive: true })),
    descs: [], votes: {}, order: [], turn: 0, deadline: 0, botAt: {}, busy: new Set(), lastOut: null, winner: null, history: [] };
  r.phase = "desc"; newRound(r);
}
function newRound(r) {
  const g = r.g; g.round++;
  const al = aliveIdx(g), s = rint(al.length);
  g.order = [...al.slice(s), ...al.slice(0, s)]; g.turn = 0; g.votes = {}; g.lastOut = null;
  r.phase = "desc"; beginTurn(r);
}
function beginTurn(r) {
  const g = r.g, i = g.order[g.turn];
  g.deadline = now() + DESC_MS;
  if (auto(r.players[i])) g.botAt[i] = now() + 1800 + rint(2200);
  push(r);
}
function submitDesc(r, i, text) {
  const g = r.g;
  if (r.phase !== "desc" || g.order[g.turn] !== i) return "還沒輪到你";
  const w = g.ps[i].word;
  text = cleanText(text, 30);
  if (!text) text = "（沒有說話）";
  if (w && text.includes(w)) return "不能直接說出自己的詞";
  g.descs.push({ round: g.round, i, text });
  g.turn++;
  if (g.turn >= g.order.length) startVote(r, null);
  else beginTurn(r);
  return null;
}
const voters = (g) => aliveIdx(g).filter((k) => !g.pk || !g.pk.includes(k));
function castVote(r, i, target) {
  const g = r.g;
  if (r.phase !== "vote" || !g.ps[i] || !g.ps[i].alive || g.votes[i] !== undefined || (g.pk && g.pk.includes(i))) return;
  if (!g.ps[target] || !g.ps[target].alive || target === i || (g.pk && !g.pk.includes(target))) return;
  g.votes[i] = target;
  if (voters(g).every((k) => g.votes[k] !== undefined)) tally(r); else push(r);
}
function startVote(r, pk) {
  const g = r.g; g.votes = {}; g.pk = pk || null;
  r.phase = "vote"; g.deadline = now() + (pk ? 30000 : VOTE_MS);
  for (const k of voters(g)) if (auto(r.players[k])) g.botAt[k] = now() + 1500 + rint(4000);
  push(r);
}
function tally(r) {
  const g = r.g, cnt = {};
  for (const k in g.votes) cnt[g.votes[k]] = (cnt[g.votes[k]] || 0) + 1;
  const max = Math.max(0, ...Object.values(cnt)), top = Object.keys(cnt).filter((k) => cnt[k] === max).map(Number);
  g.history.push({ round: g.round, votes: { ...g.votes }, pk: !!g.pk });
  if (top.length > 1 && !g.pk && aliveIdx(g).some((k) => !top.includes(k))) { g.tie = top; return startVote(r, top); }   // 平票：其他人在平票的人裡再投一次
  if (top.length === 1 && max > 0) { const k = top[0]; g.ps[k].alive = false; g.lastOut = { i: k, role: g.ps[k].role }; }
  else g.lastOut = { i: -1 };
  g.pk = null;
  if (g.lastOut.i >= 0 && g.ps[g.lastOut.i].role !== "civ") return startGuess(r, g.lastOut.i);   // 臥底／白板被投出去：給他一次猜平民詞的機會
  conclude(r);
}
function conclude(r) {
  const g = r.g;
  const { civ, spy } = sideCount(g);
  if (spy === 0) g.winner = "civ";
  else if (spy >= civ || g.round >= 8) g.winner = "spy";
  r.phase = g.winner ? "over" : "result";
  g.deadline = now() + RESULT_MS;
  push(r);
}
function startGuess(r, k) {
  const g = r.g;
  r.phase = "guess"; g.guesser = k; g.deadline = now() + GUESS_MS;
  if (auto(r.players[k])) g.botAt[k] = now() + 2500 + rint(3000);
  push(r);
}
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
function submitGuess(r, i, text) {
  const g = r.g;
  if (r.phase !== "guess" || g.guesser !== i) return "現在不是你猜";
  finishGuess(r, text);
  return null;
}
function finishGuess(r, text) {
  const g = r.g;
  text = cleanText(text, 12) || "";
  const ok = !!norm(text) && norm(text) === norm(g.civ);
  Object.assign(g.lastOut, { guess: text || null, ok });
  g.guesser = null;
  if (ok) { g.winner = "spy"; r.phase = "over"; g.deadline = now() + RESULT_MS; push(r); }   // 猜中：臥底這邊直接贏
  else conclude(r);
}

// ── 電腦玩家
function transcript(r) {
  const g = r.g;
  return g.descs.map((d) => `第${d.round}輪 ${d.i + 1}號${r.players[d.i].name}：${d.text}`).join("\n") || "（還沒有人描述）";
}
// 電腦描述的說話角度：每次隨機抽一個，避免大家都在講最典型的特徵（那樣臥底一聽就知道詞）
const DESC_STYLES = ["講你使用或遇到它時的感受，不要講它長什麼樣子", "講一個會讓你想到它的場合或時間點，不要講它的特徵", "給一個很主觀的評價（喜歡、麻煩、有點貴、還好之類），不要講具體特徵", "講它給人的印象或氛圍，要抽象一點", "講一個大家對它的普遍看法，語氣隨意", "只講一個很籠統、很不起眼的特徵，不能是最有代表性的那個", "講一段跟它有關的個人小經驗，但不要點出細節"];
export async function botDesc(r, i) {
  const g = r.g, me = g.ps[i];
  const who = me.word ? `你的詞是「${me.word}」。你不知道自己是平民還是臥底：如果大家的描述跟你的詞對不太上，你可能是臥底，就要往大家的方向描述，別被抓到。` : "你是白板，沒有詞。請從別人的描述猜出大家的詞，然後講一句模糊但說得通的話混進去。";
  const style = pick(DESC_STYLES);
  const more = g.round > 1 ? "這已經不是第一輪，可以比前一輪稍微具體一點點，但仍然不能是最有代表性的特徵。" : "第一輪要講得特別含蓄。";
  try {
    const j = await llmJson("你在玩「誰是臥底」，只輸出 JSON。",
      `${who}\n目前的描述：\n${transcript(r)}\n\n現在輪到你（${i + 1}號）描述。用一句很短的話（12 字內、口語）。規則：描述要模糊、含蓄；絕對不能講這個詞最有代表性的特徵（外觀、味道、成分、功能名稱這類一聽就知道的），也不能講出它的同類詞或上位詞（例如詞是蘋果就不能說「水果」）；寧可說得抽象一點，讓人要想一下才對得上。壞例子（太具體，禁止）：鴕鳥→「不會飛的大鳥」、冰淇淋→「冰冰甜甜的」、捷運→「在地下跑的電車」；好例子：鴕鳥→「看到會多看兩眼」、冰淇淋→「放著不管會有點麻煩」、捷運→「通常不太會遲到」。${more}\n這次的說法方向：${style}。不要跟前面的人用一樣的角度，也不要跟別人重複。輸出 {"say":"你的描述"}`,
      { temperature: 1.1, maxTokens: 80 });
    let s = cleanText(j.say, 30);
    if (!s || (me.word && s.includes(me.word))) s = pick(["我覺得很常見", "大家應該都有經驗", "這個我滿喜歡的", "看情況吧", "跟生活很有關"]);
    return s;
  } catch { return pick(["很常見的東西", "生活中會遇到", "我蠻喜歡的", "跟前面說的差不多", "很多人都知道"]); }
}
async function botVote(r, i) {
  const g = r.g, me = g.ps[i];
  const cands = (g.pk || aliveIdx(g)).filter((k) => k !== i);
  try {
    const who = me.word ? `你的詞是「${me.word}」（你不確定自己是不是臥底）。` : "你是白板，沒有詞，要投給你覺得最不像大家的人，保護自己。";
    const j = await llmJson("你在玩「誰是臥底」，只輸出 JSON。",
      `${who}\n所有描述：\n${transcript(r)}\n\n還在場的人：${cands.map((k) => `${k + 1}號${r.players[k].name}`).join("、")}。投給你覺得描述最對不上的人（號碼）。輸出 {"vote":號碼,"why":"一句話"}`,
      { temperature: 0.7, maxTokens: 120 });
    const k = Number(j.vote) - 1;
    if (cands.includes(k)) return k;
  } catch {}
  return pick(cands);
}

async function botGuess(r, i) {
  const g = r.g, me = g.ps[i];
  const who = me.word ? `你的詞是「${me.word}」，你是臥底，剛被投出去了。` : "你是白板，沒有詞，剛被投出去了。";
  try {
    const j = await llmJson("你在玩「誰是臥底」，只輸出 JSON。",
      `${who}\n平民拿到的詞跟你的詞很像但不一樣。根據大家的描述猜平民的詞，猜對你這邊就贏：\n${transcript(r)}\n輸出 {"guess":"你猜的詞（2～5 個字）"}`,
      { temperature: 0.5, maxTokens: 60 });
    return cleanText(j.guess, 12) || "";
  } catch { return ""; }
}

function runBots(r) {
  const g = r.g; if (!g) return;
  const t = now();
  for (const k in g.botAt) {
    const i = Number(k);
    if (g.botAt[k] > t || g.busy.has(i)) continue;
    delete g.botAt[k];
    if (!auto(r.players[i])) continue;
    g.busy.add(i);
    const ph = r.phase, round = g.round;
    (ph === "desc" ? botDesc(r, i).then((s) => { if (r.g === g && r.phase === "desc" && g.round === round && g.order[g.turn] === i) submitDesc(r, i, s); })
      : ph === "vote" ? botVote(r, i).then((k2) => { if (r.g === g && r.phase === "vote" && g.round === round) castVote(r, i, k2); })
      : ph === "guess" ? botGuess(r, i).then((t2) => { if (r.g === g && r.phase === "guess" && g.guesser === i) finishGuess(r, t2); }) : Promise.resolve())
      .finally(() => g.busy.delete(i));
  }
}

// ── 給每個人的畫面
function view(r, ws) {
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot);
  const g = r.g, over = r.phase === "over";
  const v = { a: "state", phase: r.phase, cfg: r.cfg, topics: UC_TOPICS, you: me, watchers: [...r.clients].filter((w) => !r.players.some((p) => p.ws === w)).length,
    players: r.players.map((p, i) => ({ name: p.name, bot: p.bot, off: p.off, alive: g ? g.ps[i]?.alive !== false : true,
      role: g && (over || (g.ps[i] && !g.ps[i].alive)) ? g.ps[i].role : null, word: g && over ? g.ps[i].word : null })) };
  if (g) {
    Object.assign(v, { round: g.round, descs: g.descs, left: Math.max(0, g.deadline - now()), speaker: r.phase === "desc" ? g.order[g.turn] : -1, order: g.order,
      voted: Object.keys(g.votes).map(Number), pk: g.pk, lastOut: g.lastOut, winner: g.winner, guesser: r.phase === "guess" ? g.guesser : -1, early: !!g.early, topic: g.topic, history: g.history });
    if (me >= 0 && g.ps[me]) { v.myWord = g.ps[me].word; v.blank = g.ps[me].role === "blank"; v.myVote = g.votes[me]; }
    if (over) { v.civ = g.civ; v.spy = g.spy; }
  }
  return v;
}
function push(r) { for (const ws of r.clients) out(ws, T, view(r, ws)); }

export function handleUc(ws, m) {
  if (m.a === "join") { const r = rooms.join(ws, m); if (r) push(r); return; }
  const r = ws[T]; if (!r) return;
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot);
  if (m.a === "sit") rooms.sit(r, ws);
  else if (m.a === "stand") rooms.stand(r, ws);
  else if (m.a === "cfg" && r.phase === "lobby" && me >= 0) {
    if (Number(m.n) >= 4 && Number(m.n) <= 10) r.cfg.n = Number(m.n);
    if ([1, 2].includes(Number(m.spies))) r.cfg.spies = Number(m.spies);
    if (typeof m.blank === "boolean") r.cfg.blank = m.blank;
    if (UC_TOPICS.includes(m.topic)) r.cfg.topic = m.topic;
  } else if (m.a === "start" && r.phase === "lobby" && me >= 0) { start(r).catch((e) => { console.log("臥底開局錯誤", e); r.phase = "lobby"; push(r); }); return; }
  else if (m.a === "desc" && me >= 0) { const err = submitDesc(r, me, m.text); if (err) out(ws, T, { a: "err", text: err }); return; }
  else if (m.a === "vote" && me >= 0) { castVote(r, me, Number(m.i)); return; }
  else if (m.a === "guess" && me >= 0) { const err = submitGuess(r, me, m.text); if (err) out(ws, T, { a: "err", text: err }); return; }
  else if (m.a === "end" && r.g && me >= 0 && !["lobby", "gen", "over"].includes(r.phase)) { r.g.winner = "none"; r.g.early = true; r.g.deadline = 0; r.phase = "over"; }
  else if (m.a === "again" && r.phase === "over") { r.phase = "lobby"; r.g = null; rooms.dropBots(r); }
  push(r);
}
export function ucClose(ws) { const r = rooms.close(ws); if (r) push(r); }
export function tickUc() {
  rooms.sweep((r) => {
    const g = r.g; if (!g) return;
    runBots(r);
    const t = now();
    if (r.phase === "desc" && t > g.deadline) submitDesc(r, g.order[g.turn], "（時間到，沒有說話）");
    else if (r.phase === "vote" && t > g.deadline) tally(r);
    else if (r.phase === "guess" && t > g.deadline) finishGuess(r, "");
    else if (r.phase === "result" && t > g.deadline) newRound(r);
    // 斷線的人輪到他時交給電腦
    if (r.phase === "desc") { const i = g.order[g.turn]; if (auto(r.players[i]) && g.botAt[i] === undefined && !g.busy.has(i)) g.botAt[i] = t + 1500; }
    if (r.phase === "guess") { const k = g.guesser; if (k !== null && k !== undefined && auto(r.players[k]) && g.botAt[k] === undefined && !g.busy.has(k)) g.botAt[k] = t + 1500; }
    if (r.phase === "vote") for (const k of voters(g)) if (auto(r.players[k]) && g.votes[k] === undefined && g.botAt[k] === undefined && !g.busy.has(k)) g.botAt[k] = t + 1500 + rint(3000);
  });
}
