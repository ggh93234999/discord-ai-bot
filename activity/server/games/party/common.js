// 派對遊戲（誰是臥底、你畫我猜、妙語說書人）共用：房間與座位、身分辨識、語言模型、繪圖、圖片檔。
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { randomInt, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ENV } from "../../bet.js";
import { arecDir } from "../../paths.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const rid = () => randomBytes(6).toString("hex");
export const rint = (n) => randomInt(n);
export const pick = (a) => a[randomInt(a.length)];
export const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 12);
export const cleanText = (s, n = 40) => String(s || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => Date.now();

const BOT_NAMES = ["阿發", "小明", "老王", "花花", "阿牛", "小美", "豆豆", "阿嬤", "胖虎", "小星", "阿呆", "糖糖", "大頭", "阿福"];
export function botName(used) {
  const pool = BOT_NAMES.filter((n) => !used.has("🤖" + n));
  return "🤖" + (pool.length ? pick(pool) : "電腦" + (used.size + 1));
}

// ── 連線身分：有 Discord 登入用帳號 id，否則用瀏覽器產生的 id（重連時接回原本的位子）
export function identify(ws, m, tag) {
  ws[tag + "Name"] = cleanName(m.name) || cleanName(ws.ptAuthName) || "";
  ws[tag + "Key"] = ws.ptUid ? "u:" + ws.ptUid : m.cid ? "c:" + String(m.cid).slice(0, 40) : "w:" + rid();
}
export const out = (ws, t, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t, ...o })); };

// ── 語言模型（預設用 deepseek：快又便宜；.env 可設 PARTY_LLM_MODEL）
const LLM_URL = String(ENV.PARTY_LLM_BASE_URL || ENV.LLM_BASE_URL || "http://localhost:4000/v1").replace(/\/+$/, "");
const LLM_KEY = ENV.PARTY_LLM_API_KEY || ENV.LLM_API_KEY || "";
const LLM_MODEL = ENV.PARTY_LLM_MODEL || "deepseek";
const headers = () => ({ "Content-Type": "application/json", ...(LLM_KEY ? { Authorization: "Bearer " + LLM_KEY } : {}) });
export async function llmJson(system, user, { maxTokens = 300, temperature = 0.9, timeout = 25000 } = {}) {
  const r = await fetch(LLM_URL + "/chat/completions", {
    method: "POST", headers: headers(), signal: AbortSignal.timeout(timeout),
    body: JSON.stringify({ model: LLM_MODEL, temperature, max_tokens: maxTokens, stream: false, reasoning_effort: ENV.PARTY_LLM_REASONING ?? "none",
      messages: [{ role: "system", content: system + "所有中文一律用繁體中文（台灣用字），不要用簡體字。" }, { role: "user", content: user }] }),
  });
  if (!r.ok) throw new Error("LLM HTTP " + r.status);
  const j = await r.json();
  const txt = String(j?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("LLM 沒回 JSON：" + txt.slice(0, 80));
  return JSON.parse(m[0]);
}

// ── 繪圖（預設 draw-klein，約半分鐘一張）。回傳 PNG Buffer
const IMG_URL = String(ENV.IMAGE_BASE_URL || ENV.LLM_BASE_URL || "http://localhost:4000/v1").replace(/\/+$/, "");
const IMG_KEY = ENV.IMAGE_API_KEY || ENV.LLM_API_KEY || "";
export const IMG_MODEL = ENV.PARTY_IMAGE_MODEL || "draw-klein";
export async function drawImage(prompt, size = "768x1024") {
  const r = await fetch(IMG_URL + "/images/generations", {
    method: "POST", signal: AbortSignal.timeout(600_000),
    headers: { "Content-Type": "application/json", ...(IMG_KEY ? { Authorization: "Bearer " + IMG_KEY } : {}) },
    body: JSON.stringify({ model: IMG_MODEL, prompt, size, n: 1 }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("繪圖 HTTP " + r.status + " " + JSON.stringify(body).slice(0, 160));
  const b64 = body?.data?.[0]?.b64_json;
  if (!b64) throw new Error("繪圖沒有回傳圖片");
  return Buffer.from(b64, "base64");
}
// PNG → 縮小的 JPEG（用機器人的 Python + Pillow）
const PY = ENV.OPENCC_PYTHON || "/home/ggh93234999/.venvs/discord-bot/bin/python";
const SHRINK_PY = path.join(HERE, "shrink.py");
export async function saveJpeg(png, dst, maxSide = 640) {
  const tmp = dst + ".png";
  fs.writeFileSync(tmp, png);
  await new Promise((res, rej) => execFile(PY, [SHRINK_PY, tmp, dst, String(maxSide)], { timeout: 30_000 }, (e) => (e ? rej(e) : res())));
  try { fs.unlinkSync(tmp); } catch {}
}

// ── 看圖：電腦玩家看畫布和牌。預設跟文字同一個模型（deepseek 可以看圖）；.env 的 PARTY_VISION_MODEL 可換別的，設 off 就關掉（電腦退回只看文字）
const VISION_ENV = String(ENV.PARTY_VISION_MODEL || "").trim();
export const VISION = VISION_ENV !== "off";
const VISION_MODEL = VISION_ENV && VISION_ENV !== "off" ? VISION_ENV : LLM_MODEL;
// parts：字串或 JPEG Buffer，照順序排成一則訊息（圖前面可以放「第 1 張：」之類的說明）
export async function llmVisionJson(system, parts, { maxTokens = 200, temperature = 0.7, timeout = 30000 } = {}) {
  const content = parts.map((x) => (Buffer.isBuffer(x) ? { type: "image_url", image_url: { url: "data:image/jpeg;base64," + x.toString("base64") } } : { type: "text", text: String(x) }));
  const body = JSON.stringify({ model: VISION_MODEL, temperature, max_tokens: maxTokens, stream: false, reasoning_effort: ENV.PARTY_LLM_REASONING ?? "none",
    messages: [{ role: "system", content: system + "所有中文一律用繁體中文（台灣用字），不要用簡體字。" }, { role: "user", content }] });
  let r;
  for (let k = 0; ; k++) {          // 連線偶爾會斷（fetch failed），重試一次
    try { r = await fetch(LLM_URL + "/chat/completions", { method: "POST", headers: headers(), signal: AbortSignal.timeout(timeout), body }); break; }
    catch (e) { if (k >= 1 || e.name === "TimeoutError") throw e; await sleep(400); }
  }
  if (!r.ok) throw new Error("看圖 HTTP " + r.status);
  const j = await r.json();
  const txt = String(j?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("看圖沒回 JSON：" + txt.slice(0, 80));
  return JSON.parse(m[0]);
}
// 你畫我猜的筆畫 → JPEG（畫布座標 1000×750）
const STROKES_PY = path.join(HERE, "strokes.py");
export function renderStrokes(strokes) {
  return new Promise((res, rej) => {
    const ch = execFile(PY, [STROKES_PY], { timeout: 15_000, encoding: "buffer", maxBuffer: 4 << 20 }, (e, stdout) => (e ? rej(e) : res(stdout)));
    ch.stdin.end(JSON.stringify(strokes));
  });
}
// 縮小的牌（給電腦看，省流量也比較快），第一次用到時產生並存起來
const smallCache = new Map();
export async function smallCard(id) {
  if (smallCache.has(id)) return smallCache.get(id);
  const dir = path.join(DIRS.card, "s"), dst = path.join(dir, id + ".jpg");
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(dir, { recursive: true });
    await new Promise((res, rej) => execFile(PY, [SHRINK_PY, path.join(DIRS.card, id + ".jpg"), dst, "400"], { timeout: 30_000 }, (e) => (e ? rej(e) : res())));
  }
  const b = fs.readFileSync(dst);
  if (smallCache.size > 500) smallCache.clear();
  smallCache.set(id, b); return b;
}

// ── 圖片目錄與 HTTP：/api/party/<kind>/<id>.jpg（id 是隨機字串）
export const DIRS = { card: arecDir("party/dixit"), dr: arecDir("party/draw") };
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
export function serveParty(req, res) {
  const m = /^\/api\/party\/(card|dr)\/([0-9a-f]{12})\.jpg(?:\?.*)?$/.exec(req.url || "");
  if (!m) return false;
  const f = path.join(DIRS[m[1]], m[2] + ".jpg");
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" }); res.end(buf);
  });
  return true;
}
