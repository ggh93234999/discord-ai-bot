// 你畫我猜（2～8 人＋電腦）：輪流當畫家，從三個題目挑一個畫，其他人打字搶答。
// 題目由語言模型依主題出（失敗用內建題庫）；答案不完全一樣時（同義詞、別名）也請語言模型判斷算不算對。
// 時間過一段會依序提示字數、揭露一兩個字。電腦玩家會看畫（伺服器把筆畫畫成圖送給會看圖的模型），再加上提示一起猜；
// 看圖失敗或關掉（PARTY_VISION_MODEL=off）就只靠提示猜。
// 輪到電腦當畫家時，從「先畫好、檢查過」的塗鴉圖庫（genart.mjs doodle）挑一張，開畫後慢慢揭露。
import fs from "node:fs";
import path from "node:path";
import { Rooms, auto } from "./rooms.js";
import { out, llmJson, llmVisionJson, VISION, renderStrokes, cleanText, shuffle, pick, rint, now, DIRS } from "./common.js";

const T = "dr";
const CHOOSE_MS = 15000, REVEAL_MS = 5000;
export const DR_TOPICS = ["隨機", "動物", "食物", "日常物品", "動作", "地點", "職業", "運動", "交通工具", "成語", "節日"];
export const DR_FALLBACK = { 動物: ["長頸鹿", "企鵝", "章魚", "蝸牛", "熊貓", "鱷魚", "刺蝟", "孔雀", "海豚", "蝙蝠"], 食物: ["珍珠奶茶", "西瓜", "漢堡", "壽司", "雞腿", "冰淇淋", "披薩", "粽子", "臭豆腐", "鳳梨"],
  日常物品: ["雨傘", "牙刷", "眼鏡", "時鐘", "剪刀", "電風扇", "馬桶", "枕頭", "鑰匙", "手機"], 動作: ["跳繩", "游泳", "打噴嚏", "睡覺", "跳舞", "釣魚", "放風箏", "拍照", "滑雪", "打電動"],
  地點: ["海灘", "醫院", "夜市", "動物園", "學校", "火山", "城堡", "便利商店", "機場", "沙漠"], 職業: ["醫生", "消防員", "廚師", "魔術師", "警察", "太空人", "郵差", "理髮師", "畫家", "農夫"],
  運動: ["籃球", "保齡球", "射箭", "衝浪", "拳擊", "高爾夫", "排球", "桌球", "溜冰", "舉重"], 交通工具: ["熱氣球", "腳踏車", "潛水艇", "直升機", "火箭", "公車", "帆船", "纜車", "摩托車", "雪橇"],
  成語: ["畫蛇添足", "對牛彈琴", "井底之蛙", "守株待兔", "一石二鳥", "雞飛狗跳", "亡羊補牢", "狐假虎威", "如魚得水", "對症下藥"], 節日: ["聖誕節", "端午節", "中秋節", "萬聖節", "過年", "情人節", "元宵節", "生日", "跨年", "母親節"] };

const rooms = new Rooms(T, { max: 8, init: () => ({ cfg: { rounds: 2, time: 80, topic: "隨機", bots: 2, botDraw: true }, g: null }) });
const norm = (s) => String(s || "").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
function lev(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }

// ── 題目
async function refillWords(r) {
  const g = r.g; if (!g || g.filling) return;
  g.filling = true;
  const topic = r.cfg.topic === "隨機" ? pick(DR_TOPICS.slice(1)) : r.cfg.topic;
  try {
    const j = await llmJson("你是「你畫我猜」的出題人，只輸出 JSON。",
      `出 12 個適合「你畫我猜」的題目，主題：${topic}。要能用簡單的圖畫出來、台灣人都知道、2～5 個字、繁體中文、難度有易有難，不要重複，不要用：${g.used.join("、") || "無"}。輸出 {"words":["…",…]}`,
      { temperature: 1.0, maxTokens: 300 });
    const ws = (Array.isArray(j.words) ? j.words : []).map((w) => cleanText(w, 8)).filter((w) => w && !g.used.includes(w));
    for (const w of ws) g.pool.push({ w, topic });
  } catch (e) { console.log("你畫我猜出題失敗，用內建題庫", e.message); }
  if (g.pool.length < 3) { const tp = DR_FALLBACK[topic] ? topic : pick(Object.keys(DR_FALLBACK)); for (const w of shuffle(DR_FALLBACK[tp].slice())) if (!g.used.includes(w)) g.pool.push({ w, topic: tp }); }
  g.filling = false;
}
function takeWords(r, n) {
  const g = r.g, outW = [];
  while (outW.length < n && g.pool.length) { const x = g.pool.shift(); if (!g.used.includes(x.w) && !outW.some((o) => o.w === x.w)) outW.push(x); }
  if (g.pool.length < 6) refillWords(r);
  while (outW.length < n) { const tp = pick(Object.keys(DR_FALLBACK)), w = pick(DR_FALLBACK[tp]); if (!g.used.includes(w) && !outW.some((o) => o.w === w)) outW.push({ w, topic: tp }); }
  return outW;
}

// ── 電腦當畫家：從檢查過的塗鴉圖庫挑
const LIB = path.join(DIRS.dr, "lib.json");
function library() { try { return JSON.parse(fs.readFileSync(LIB, "utf8")).filter((x) => x.ok && fs.existsSync(path.join(DIRS.dr, x.id + ".jpg"))); } catch { return []; } }

async function start(r) {
  rooms.fillBots(r, rooms.humans(r).length + r.cfg.bots);
  if (r.players.length < 2) rooms.fillBots(r, 2);
  for (const p of r.players) { p.score = 0; }
  const lib = shuffle(library());
  const drawers = r.players.map((p, i) => i).filter((i) => !r.players[i].bot || (r.cfg.botDraw && lib.length));
  const turns = [];
  for (let k = 0; k < r.cfg.rounds; k++) for (const i of drawers) turns.push({ i, round: k + 1 });
  r.g = { turns, t: -1, pool: [], used: [], jobs: [], chat: [], strokes: [], guessed: [], word: "", choices: [], deadline: 0, hints: 0, reveal: [], botAt: {}, busy: new Set(), wrong: [] };
  const g0 = r.g;
  r.phase = "choose"; push(r);
  await refillWords(r);
  if (r.g !== g0 || r.phase === "over") return;          // 出題期間已被提前結束（或重開），不要再往下接
  for (const tn of turns) if (r.players[tn.i].bot) { const x = lib.shift(); tn.job = x ? { word: x.word, topic: x.topic, img: `api/party/dr/${x.id}.jpg` } : { fail: true }; }
  nextTurn(r);
}
function sys(r, text, extra = {}) { r.g.chat.push({ k: "sys", text, ...extra }); if (r.g.chat.length > 60) r.g.chat.shift(); }
function nextTurn(r) {
  const g = r.g;
  g.t++;
  if (g.t >= g.turns.length) { r.phase = "over"; g.deadline = 0; push(r); return; }
  const tn = g.turns[g.t];
  g.strokes = []; g.guessed = []; g.word = ""; g.reveal = []; g.hints = 0; g.botImg = null; g.botAt = {}; g.wrong = [];
  for (const w of r.clients) out(w, T, { a: "clear" });
  if (r.players[tn.i].bot) {
    if (!tn.job.img && !tn.job.fail) { r.phase = "wait"; g.deadline = now() + 25000; sys(r, `${r.players[tn.i].name} 正在畫…`); push(r); return; }
    if (tn.job.fail || !tn.job.img) { sys(r, `${r.players[tn.i].name} 這次畫不出來，跳過`); return nextTurn(r); }
    beginDraw(r, tn.job.word, tn.job.topic, tn.job.img);
    return;
  }
  g.choices = takeWords(r, 3);
  r.phase = "choose"; g.deadline = now() + CHOOSE_MS;
  push(r);
}
function beginDraw(r, word, topic, img) {
  const g = r.g, tn = g.turns[g.t];
  g.word = word; g.topic = topic; g.used.push(word); g.choices = [];
  r.phase = "draw"; g.t0 = now(); g.deadline = now() + r.cfg.time * 1000;
  g.botImg = img || null;
  g.revealSeed = rint(2147483647);      // 電腦的畫一格一格揭開的順序，每個人用同一個種子，看到的畫面才會一樣
  sys(r, `第 ${tn.round} 輪：${r.players[tn.i].name} 開始畫（${topic}）`);
  for (let i = 0; i < r.players.length; i++) if (i !== tn.i && auto(r.players[i])) g.botAt[i] = g.t0 + r.cfg.time * 1000 * (.38 + Math.random() * .2);
  push(r);
}
function maskOf(g) {
  if (g.hints < 1) return "";
  return [...g.word].map((ch, k) => (g.reveal.includes(k) ? ch : "＿")).join(" ");
}
function hint(r) {
  const g = r.g, f = (now() - g.t0) / (r.cfg.time * 1000), L = [...g.word].length;
  let lv = f >= .8 ? 3 : f >= .6 ? 2 : f >= .35 ? 1 : 0;
  if (lv > g.hints) {
    g.hints = lv;
    if (lv >= 2 && L >= 2 && g.reveal.length < lv - 1 && g.reveal.length < L - 1) { const cand = [...Array(L).keys()].filter((k) => !g.reveal.includes(k)); g.reveal.push(pick(cand)); }
    const msg = lv === 1 ? `提示：${L} 個字` : `提示：${maskOf(g)}`;
    if (msg !== g.lastHint) { g.lastHint = msg; sys(r, msg); }
    for (let i = 0; i < r.players.length; i++) if (i !== g.turns[g.t].i && auto(r.players[i]) && !g.guessed.includes(i)) g.botAt[i] = now() + 1500 + rint(5000);
    push(r);
  }
}
function correct(r, i) {
  const g = r.g, tn = g.turns[g.t];
  if (g.guessed.includes(i)) return;
  g.guessed.push(i);
  const k = g.guessed.length - 1, pts = Math.max(3, [10, 8, 7, 6, 5, 4][k] ?? 3);
  r.players[i].score += pts; r.players[tn.i].score += 3;
  sys(r, `${r.players[i].name} 猜對了！+${pts}`, { ok: 1 });
  const others = r.players.filter((p, j) => j !== tn.i && !p.off);
  if (others.every((p) => g.guessed.includes(r.players.indexOf(p)))) endTurn(r); else push(r);
}
function endTurn(r) {
  const g = r.g; if (r.phase !== "draw") return;
  r.phase = "reveal"; g.deadline = now() + REVEAL_MS;
  sys(r, `答案是「${g.word}」`);
  push(r);
}
async function guess(r, i, text) {
  const g = r.g, tn = g.turns[g.t];
  text = cleanText(text, 24); if (!text) return;
  if (r.phase !== "draw" || i === tn.i || g.guessed.includes(i)) { g.chat.push({ k: "talk", i, text, secret: r.phase === "draw" && (i === tn.i || g.guessed.includes(i)) ? 1 : 0 }); push(r); return; }
  const a = norm(text), w = norm(g.word);
  if (a === w) return correct(r, i);
  g.chat.push({ k: "g", i, text }); if (g.chat.length > 60) g.chat.shift();
  g.wrong.push(text); if (g.wrong.length > 30) g.wrong.shift();
  const close = a.length >= 2 && (lev(a, w) <= 1 || (a.length >= 2 && w.includes(a)) || (w.length >= 2 && a.includes(w)));
  if (close) out(r.players[i].ws, T, { a: "close", text });
  push(r);
  // 不完全一樣：問語言模型算不算對（同義詞、別名、不同說法）
  if (a.length >= 1 && a.length <= 10 && !close) {
    const turn = g.t;
    try {
      const j = await llmJson("你是「你畫我猜」的裁判，只輸出 JSON。", `題目是「${g.word}」，玩家猜「${text}」。同義詞、別名、常見的不同說法或錯字都算猜對；只是相關、範圍更大或更小都不算。輸出 {"ok":true或false,"close":true或false}`, { temperature: 0, maxTokens: 40, timeout: 8000 });
      if (r.g === g && g.t === turn && r.phase === "draw" && !g.guessed.includes(i)) {
        if (j.ok === true) correct(r, i);
        else if (j.close === true) out(r.players[i].ws, T, { a: "close", text });
      }
    } catch {}
  }
}
// 電腦看得到畫：人畫的就把目前的筆畫畫成圖；電腦畫家的塗鴉要等揭開過半才給看（跟人看到的差不多）
async function sightOf(r) {
  const g = r.g;
  if (!VISION) return null;
  if (g.botImg) {
    const f = (now() - g.t0) / (r.cfg.time * 1000);
    if (f < .55) return null;
    const m = /([0-9a-f]{12})\.jpg$/.exec(g.botImg); if (!m) return null;
    try { return fs.readFileSync(path.join(DIRS.dr, m[1] + ".jpg")); } catch { return null; }
  }
  const n = g.strokes.reduce((a, s) => a + s.p.length, 0);
  if (n < 20) return null;
  const key = g.strokes.length + ":" + n;
  if (g.sight && g.sight.key === key) return g.sight.img;
  const img = await renderStrokes(g.strokes.map((s) => ({ c: s.c, w: s.w, p: s.p })));
  g.sight = { key, img }; return img;
}
async function botGuess(r, i) {
  const g = r.g;
  const L = [...g.word].length, mask = maskOf(g) || `（還不知道字數）`;
  let img = null;
  try { img = await sightOf(r); } catch (e) { console.log("你畫我猜畫圖給電腦看失敗", e.message); }
  if (img) try {
    const j = await llmVisionJson("你在玩「你畫我猜」，要看圖猜答案，只輸出 JSON。",
      [`主題：${g.topic}。${g.hints >= 1 ? `提示：${mask}（共 ${L} 個字）。` : ""}大家猜錯過的：${g.wrong.slice(-12).join("、") || "無"}。\n這是畫家目前畫的圖（可能還沒畫完）：`, img,
        `\n猜一個最可能的答案（${g.hints >= 1 ? "要符合字數與已揭露的字，" : ""}不要猜錯過的，用常見的說法）。輸出 {"guess":"…"}`],
      { temperature: 0.8, maxTokens: 40 });
    const s = cleanText(j.guess, 12); if (s) return s;
  } catch (e) { console.log("你畫我猜看圖失敗，改用提示", e.message); }
  if (g.hints < 1) return "";
  try {
    const j = await llmJson("你在玩「你畫我猜」，看不到畫，只能靠提示猜，只輸出 JSON。",
      `主題：${g.topic}。提示：${mask}（共 ${L} 個字）。大家猜錯過的：${g.wrong.slice(-12).join("、") || "無"}。猜一個最可能的答案（要符合字數與已揭露的字，不要猜錯過的）。輸出 {"guess":"…"}`,
      { temperature: 0.9, maxTokens: 40 });
    return cleanText(j.guess, 12);
  } catch { return ""; }
}

function view(r, ws) {
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g;
  const tn = g && g.turns[g.t];
  const iDraw = tn ? tn.i : -1, knows = g && (me === iDraw || g.guessed.includes(me) || r.phase === "reveal" || r.phase === "over");
  const v = { a: "state", phase: r.phase, cfg: r.cfg, topics: DR_TOPICS, you: me, watchers: [...r.clients].filter((w) => !r.players.some((p) => p.ws === w)).length,
    players: r.players.map((p, i) => ({ name: p.name, bot: p.bot, off: p.off, score: p.score || 0, got: g ? g.guessed.includes(i) : false })) };
  if (g) Object.assign(v, { early: !!g.early, turn: g.t, turns: g.turns.length, round: tn ? tn.round : 0, rounds: r.cfg.rounds, drawer: iDraw, left: Math.max(0, g.deadline - now()), total: r.cfg.time * 1000,
    word: knows ? g.word : "", mask: maskOf(g), topic: g.topic || "", choices: me === iDraw && r.phase === "choose" ? g.choices.map((c) => c.w) : null,
    botImg: g.botImg, seed: g.revealSeed, elapsed: g.t0 ? now() - g.t0 : 0,
    chat: g.chat.filter((c) => !c.secret || knows).slice(-40).map((c) => ({ ...c, name: c.i !== undefined ? r.players[c.i]?.name : undefined })) });
  return v;
}
function push(r) { for (const ws of r.clients) out(ws, T, view(r, ws)); }

export function handleDr(ws, m) {
  if (m.a === "join") {
    const r = rooms.join(ws, m); if (!r) return;
    push(r);
    if (r.g) out(ws, T, { a: "strokes", list: r.g.strokes });
    return;
  }
  const r = ws[T]; if (!r) return;
  const me = r.players.findIndex((p) => p.ws === ws && !p.bot), g = r.g, tn = g && g.turns[g.t];
  if (m.a === "st") {                                                     // 畫家的筆畫
    if (!g || r.phase !== "draw" || !tn || me !== tn.i) return;
    const pts = Array.isArray(m.p) ? m.p.slice(0, 400).map((v) => Math.max(0, Math.min(1000, v | 0))) : [];
    const id = String(m.id || "").slice(0, 16), col = m.c === "eraser" || /^#[0-9a-f]{6}$/i.test(m.c) ? m.c : "#1d1b18", w = Math.max(1, Math.min(60, m.w | 0));
    let s = g.strokes.find((x) => x.id === id);
    if (!s) { if (g.strokes.length > 1500) return; s = { id, c: col, w, p: [] }; g.strokes.push(s); }
    if (s.p.length < 6000) s.p.push(...pts);
    for (const w2 of r.clients) if (w2 !== ws) out(w2, T, { a: "st", id, c: col, w, p: pts });
    return;
  }
  if (m.a === "undo" || m.a === "wipe") {
    if (!g || r.phase !== "draw" || me !== tn.i) return;
    if (m.a === "undo") g.strokes.pop(); else g.strokes = [];
    for (const w2 of r.clients) out(w2, T, { a: "strokes", list: g.strokes });
    return;
  }
  if (m.a === "sit") rooms.sit(r, ws);
  else if (m.a === "stand") rooms.stand(r, ws);
  else if (m.a === "cfg" && r.phase === "lobby" && me >= 0) {
    if ([1, 2, 3].includes(Number(m.rounds))) r.cfg.rounds = Number(m.rounds);
    if ([60, 80, 100].includes(Number(m.time))) r.cfg.time = Number(m.time);
    if (DR_TOPICS.includes(m.topic)) r.cfg.topic = m.topic;
    if ([0, 1, 2, 3].includes(Number(m.bots))) r.cfg.bots = Number(m.bots);
    if (typeof m.botDraw === "boolean") r.cfg.botDraw = m.botDraw;
  } else if (m.a === "start" && r.phase === "lobby" && me >= 0) { start(r).catch((e) => { console.log("你畫我猜開局錯誤", e); r.phase = "lobby"; push(r); }); return; }
  else if (m.a === "pick" && g && r.phase === "choose" && me === tn.i) { const c = g.choices[Number(m.i)] || g.choices[0]; if (c) beginDraw(r, c.w, c.topic); return; }
  else if (m.a === "g" && g && me >= 0) { guess(r, me, m.text); return; }
  else if (m.a === "skip" && g && r.phase === "draw" && me === tn.i) { endTurn(r); return; }
  else if (m.a === "end" && g && me >= 0 && !["lobby", "gen", "over"].includes(r.phase)) { g.early = true; g.deadline = 0; r.phase = "over"; }
  else if (m.a === "again" && r.phase === "over") { r.phase = "lobby"; r.g = null; rooms.dropBots(r); }
  push(r);
}
export function drClose(ws) { const r = rooms.close(ws); if (r) push(r); }
export function tickDr() {
  rooms.sweep((r) => {
    const g = r.g; if (!g) return;
    const t = now(), tn = g.turns[g.t];
    if (r.phase === "wait") { if (tn.job.img) beginDraw(r, tn.job.word, tn.job.topic, tn.job.img); else if (tn.job.fail || t > g.deadline) { sys(r, `${r.players[tn.i].name} 來不及畫完，跳過`); nextTurn(r); } }
    else if (r.phase === "choose") {
      if (!tn || !g.choices.length) return;            // 開局還在出題（等語言模型）
      if (t > g.deadline || auto(r.players[tn.i])) { const c = g.choices[rint(g.choices.length)]; beginDraw(r, c.w, c.topic); }
    } else if (r.phase === "draw") {
      if (t > g.deadline) return endTurn(r);
      hint(r);
      for (const k in g.botAt) {
        const i = Number(k); if (g.botAt[k] > t || g.busy.has(i) || g.guessed.includes(i)) continue;
        g.botAt[k] = t + 7000 + rint(7000);
        if (g.hints < 1 && !(VISION && !g.botImg && g.strokes.length)) continue;
        g.busy.add(i); const turn = g.t;
        botGuess(r, i).then((s) => { if (s && r.g === g && g.t === turn && r.phase === "draw") guess(r, i, s); }).finally(() => g.busy.delete(i));
      }
    } else if (r.phase === "reveal" && t > g.deadline) nextTurn(r);
  });
}
