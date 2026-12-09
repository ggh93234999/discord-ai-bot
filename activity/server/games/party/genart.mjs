// 先畫好、人工檢查過才給遊戲用的圖：
//   node genart.mjs dixit 80     → 妙語說書人的牌（data/records/activity/party/dixit/，cards.json 標 ok:false 待檢查）
//   node genart.mjs doodle 60    → 你畫我猜電腦畫家用的塗鴉（data/records/activity/party/draw/lib.json）
//   node genart.mjs approve dixit <id...> / reject dixit <id...>（doodle 同理）
import fs from "node:fs";
import path from "node:path";
import { llmJson, drawImage, saveJpeg, DIRS, rid, shuffle, cleanText } from "./common.js";
import { DR_FALLBACK } from "./draw.js";

const [kind, ...args] = process.argv.slice(2);
const DXDB = path.join(DIRS.card, "cards.json"), DRDB = path.join(DIRS.dr, "lib.json");
const load = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return []; } };
const save = (f, v) => { fs.writeFileSync(f + ".tmp", JSON.stringify(v, null, 0)); fs.renameSync(f + ".tmp", f); };
const SEEDS = ["月亮", "鑰匙", "迷宮", "紙船", "燈籠", "鯨魚", "樓梯", "時鐘", "面具", "雨", "門", "鳥籠", "影子", "橋", "風箏", "鏡子", "種子", "火焰", "雲", "井", "書", "貓", "狐狸", "龍", "茶杯", "山", "瀑布", "島", "花", "蝴蝶",
  "老人", "小孩", "旅人", "巨人", "漁夫", "舞者", "睡著的人", "孤獨", "等待", "回憶", "勇氣", "秘密", "約定", "迷路", "重逢", "夢", "成長", "選擇", "希望", "恐懼", "溫柔", "離別", "自由", "童年", "遠方", "沉默", "好奇", "失落"];

// 牌要夠多樣：場景、時間天氣、色調、主角都隨機挑，並避開最近畫過的
const MORE = ["腳踏車", "雨傘", "郵筒", "電話亭", "火車", "熱氣球", "潛水艇", "燈塔", "風車", "帳篷", "梯子", "沙漏", "望遠鏡", "信封", "蠟燭", "棋盤", "骰子", "氣球", "雪人", "南瓜", "蘑菇", "樹屋", "城堡", "市場", "廚房", "教室", "屋頂", "沙漠", "冰山", "森林", "稻田", "海底", "洞穴", "廢墟", "馬戲團", "劇場",
  "大象", "烏龜", "章魚", "兔子", "熊", "貓頭鷹", "青蛙", "蝸牛", "水母", "刺蝟", "螞蟻", "長頸鹿", "企鵝", "獅子", "麻雀", "金魚", "機器人", "稻草人", "國王", "小丑", "廚師", "郵差", "園丁", "騎士", "音樂家", "畫家", "雙胞胎", "一家人", "陌生人",
  "嫉妒", "驕傲", "後悔", "惡作劇", "懶惰", "貪心", "慶祝", "比賽", "交換", "躲藏", "犧牲", "謊言", "誤會", "等不到", "差一點", "太晚了", "新的開始", "平衡", "負擔", "陷阱", "保護", "偷看"];
const SCENE = ["白天晴朗的戶外", "下雪的冬天", "秋天落葉", "夏天正午", "清晨薄霧", "黃昏", "雨天", "室內暖黃燈光", "水底", "高空", "春天花開", "暴風雨", "沙漠烈日", "夜晚"];
const PALETTE = ["warm orange and gold palette", "fresh green and yellow palette", "cool teal and white palette", "rose pink and cream palette", "deep red and ochre palette", "pale blue and silver palette", "earthy brown and olive palette", "vivid multicolor palette", "monochrome ink with one red accent", "lavender and peach palette"];
// 畫風每張隨機挑（不用在世畫家的名字）
const STYLES = [
  ["水墨", "Chinese ink wash painting with soft watercolor tints, rice paper texture"],
  ["水彩繪本", "soft watercolor children's storybook illustration, loose wet edges"],
  ["油畫", "rich oil painting on canvas, visible brush strokes, dramatic lighting"],
  ["不透明水彩", "gouache painting, flat matte colors, mid-century book illustration"],
  ["粉彩蠟筆", "soft pastel and crayon drawing on textured paper"],
  ["浮世繪木刻", "Japanese woodblock print style, bold outlines, flat color areas, wood grain texture"],
  ["剪紙拼貼", "layered cut paper collage, torn paper edges, handmade craft look"],
  ["版畫", "linocut print, bold carved lines, limited two or three ink colors"],
  ["彩色玻璃", "stained glass window art, glowing colored glass pieces with dark lead lines"],
  ["鉛筆淡彩", "detailed pencil sketch with light colored pencil shading"],
  ["超現實油畫", "surrealist oil painting, smooth realistic rendering of impossible scene, clear sky"],
  ["新藝術海報", "art nouveau poster style, flowing organic lines, ornamental decorative curves"],
  ["童話插畫", "vintage fairy tale book plate illustration, fine ink lines and watercolor wash"],
  ["黏土定格", "claymation diorama, handmade clay figures, soft studio lighting, miniature set"],
  ["低多邊形", "low poly 3D art, faceted geometric shapes, soft gradient lighting"],
  ["點描", "pointillism painting made of tiny colorful dots"],
  ["刺繡", "embroidery art, stitched thread texture on linen fabric"],
  ["黑白墨線", "black and white ink pen illustration, intricate cross-hatching, high contrast"],
  ["夢幻數位繪", "soft glowing digital painting, cinematic light, painterly concept art"],
  ["民俗藝術", "folk art painting, naive style, bright patterns, decorative flat shapes"],
];
async function dixitOne() {
  const pool = [...SEEDS, ...MORE, ...MORE];
  const seeds = shuffle(pool).slice(0, 3), scene = shuffle(SCENE.slice())[0], pal = shuffle(PALETTE.slice())[0];
  const recent = load(DXDB).slice(-60).map((x) => x.zh).join("／");
  const j = await llmJson("你在為桌遊「妙語說書人（Dixit）」設計卡牌畫面。只輸出 JSON。",
    `用這幾個元素當靈感（不一定全用）：${seeds.join("、")}；場景氣氛：${scene}。設計一張夢幻、超現實、有故事感、可以有很多種解讀的畫面；主體清楚、構圖簡單（一兩個主角就好），畫面裡不要有文字。
已經畫過的牌（不要重複類似的主角、物件和構圖；少用月亮、鳥籠、浮空島、小女孩、小男孩、夜空，除非元素要求）：${recent}
輸出 {"zh":"一句繁體中文畫面描述（30 字內）","en":"detailed English image prompt (one paragraph) describing only the scene content, no art style or medium words"}`,
    { temperature: 1.1, maxTokens: 300 });
  const zh = cleanText(j.zh, 60), en = String(j.en || "").slice(0, 600);
  if (!zh || !en) throw new Error("描述不完整");
  const st = shuffle(STYLES.slice())[0];
  const png = await drawImage(`${en}. ${st[1]}, ${pal}. Whimsical dreamlike surreal picture-card illustration, poetic, absolutely no text, no letters, no writing, no signature, no seal stamp, no border, no frame`, "768x1024");
  const id = rid(); await saveJpeg(png, path.join(DIRS.card, id + ".jpg"), 720);
  const db = load(DXDB); db.push({ id, zh, en, style: st[0], t: Date.now(), ok: false }); save(DXDB, db);
  console.log("dixit", id, st[0], zh);
}
async function doodleOne(word, topic) {
  let en = word;
  try { const j = await llmJson("Translate for an image prompt. Output JSON only.", `把「${word}」翻成一個簡短、好畫的英文畫圖主題（名詞片語，成語就寫字面畫面），輸出 {"en":"..."}`, { temperature: 0.2, maxTokens: 60 }); if (j.en) en = String(j.en).slice(0, 80); } catch {}
  const png = await drawImage(`a simple black marker doodle of ${en}, like a quick pictionary drawing on a whiteboard, the object is instantly recognizable, clear outline, few lines, centered, plain white background, absolutely no text, no letters, no words, no signs, no labels, no shading`, "1024x1024");
  const id = rid(); await saveJpeg(png, path.join(DIRS.dr, id + ".jpg"), 640);
  const db = load(DRDB); db.push({ id, word, topic, en, ok: false }); save(DRDB, db);
  console.log("doodle", id, word, en);
}

if (kind === "dixit") {
  const n = Number(args[0] || 10);
  for (let k = 0; k < n; k++) { try { await dixitOne(); } catch (e) { console.log("失敗", e.message); } }
} else if (kind === "doodle") {
  const n = Number(args[0] || 10), have = new Set(load(DRDB).map((x) => x.word));
  const words = [];
  for (const [topic, list] of Object.entries(DR_FALLBACK)) if (topic !== "成語") for (const w of list) if (!have.has(w)) words.push([w, topic]);
  for (const [w, topic] of shuffle(words).slice(0, n)) { try { await doodleOne(w, topic); } catch (e) { console.log("失敗", w, e.message); } }
} else if (kind === "approve" || kind === "reject") {
  const [which, ...ids] = args, f = which === "dixit" ? DXDB : DRDB, dir = which === "dixit" ? DIRS.card : DIRS.dr;
  let db = load(f);
  if (kind === "approve") { for (const x of db) if (ids.includes(x.id) || ids[0] === "all-pending") x.ok = true; }
  else { db = db.filter((x) => { if (ids.includes(x.id)) { try { fs.unlinkSync(path.join(dir, x.id + ".jpg")); } catch {} return false; } return true; }); }
  save(f, db); console.log(kind, which, ids.length, "→ 現在", db.length, "張，已確認", db.filter((x) => x.ok).length);
}
process.exit(0);
