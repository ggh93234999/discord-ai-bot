// 潑墨江山：伺服器和客戶端共用的場地、地圖、角色數值（改這裡兩邊一起生效）。
export const A = 32;                 // 可塗範圍：-32～32（世界單位）
export const TS = 256;               // 塗地格子 256×256
export const TPU = TS / (2 * A);     // 每單位幾格
export const ROUND = 120;            // 一局秒數
export const MAXTEAM = 3;            // 每隊最多幾人
export const MAXTEAMS = 3;           // 最多幾隊
export const BASE_R = 4.6;
export const BASE_DIST = 27;
export const PIT_R = 2.7;
export const TEAM_NAMES = { 1: "黑墨隊", 2: "朱砂隊", 3: "青黛隊" };
export const TEAM_SHORT = { 1: "黑", 2: "朱", 3: "青" };
export const TEAM_WIN = { 1: "黑墨勝", 2: "朱砂勝", 3: "青黛勝" };
export const TEAM_CSS = { 1: "#1d1b18", 2: "#b3261e", 3: "#245a7a" };

// 基地：第 1 隊在南（畫面下方），其餘照角度平均排
export function basesFor(n) {
  const b = {};
  for (let k = 1; k <= n; k++) { const a = (k - 1) * Math.PI * 2 / n; b[k] = { x: Math.round(Math.sin(a) * BASE_DIST * 100) / 100, z: Math.round(Math.cos(a) * BASE_DIST * 100) / 100, a }; }
  return b;
}

// 地圖：每張圖寫一個「扇區樣板」，依隊伍數旋轉複製，所以 2 隊、3 隊都公平。
// 樣板每項 [種類, f, r, 大小]：f = 在這隊扇區裡的角度比例（-0.5～0.5），r = 離中心距離。
export const MAPS = {
  valley: { n: "墨池山谷", d: "開闊的山谷，中央墨池、幾塊大石頭可以躲，邊上各有一口池塘",
    tpl: [["rock", 0, 14, 1.5], ["rock", -.31, 14.4, 2.2], ["rock", .27, 18.4, 1.8], ["rock", .35, 6.7, 1.2], ["rock", -.5, 22, 2.4], ["rock", -.34, 28.6, 1.6], ["rock", -.1, 23.1, 1.3],
      ["pond", -.25, 25.5, 4.2], ["lantern", -.43, 5.3, 0]] },
  bamboo: { n: "竹林小徑", d: "竹叢把場地切成好幾條小路，轉角多，適合埋伏",
    tpl: [["bamboo", 0, 13, 1.6], ["bamboo", -.22, 17, 1.4], ["bamboo", .22, 17, 1.4], ["bamboo", -.4, 11, 1.5], ["bamboo", .4, 11, 1.5], ["bamboo", -.36, 24, 1.3], ["bamboo", .36, 24, 1.3],
      ["bamboo", -.12, 8, 1.1], ["bamboo", -.5, 19, 1.6], ["rock", -.5, 28, 1.8], ["lantern", -.43, 5.3, 0]] },
  lotus: { n: "荷塘", d: "幾片大荷塘圍著中央，只能從塘間的小路過去搶地",
    tpl: [["pond", -.25, 16, 4.6], ["pond", .25, 16, 4.6], ["rock", 0, 9.5, 1.1], ["rock", -.5, 25, 2], ["lantern", -.43, 5.3, 0]] },
};
export const MAP_KEYS = Object.keys(MAPS);

// 依地圖與隊伍數產生：基地、場地物件（畫圖用）、障礙（碰撞用）
export function buildMap(key, n) {
  const k0 = MAPS[key] ? key : "valley", map = MAPS[k0], bases = basesFor(n), items = [], solids = [];
  const sector = Math.PI * 2 / n;
  for (let k = 0; k < n; k++) for (const [kind, f, r, size] of map.tpl) {
    const a = k * sector + f * sector;
    let x = Math.sin(a) * r, z = Math.cos(a) * r;
    x = Math.round(Math.max(-A + 2, Math.min(A - 2, x)) * 100) / 100; z = Math.round(Math.max(-A + 2, Math.min(A - 2, z)) * 100) / 100;
    items.push({ kind, x, z, size, a });
    if (kind === "rock") solids.push({ x, z, r: size * .95 });
    else if (kind === "pond") solids.push({ x, z, r: size + .2, pond: 1 });
    else if (kind === "lantern") solids.push({ x, z, r: .7 });
    else if (kind === "bamboo") solids.push({ x, z, r: size, bamboo: 1 });
  }
  for (let t = 1; t <= n; t++) {
    const b = bases[t], ox = Math.sin(b.a), oz = Math.cos(b.a), px = Math.cos(b.a), pz = -Math.sin(b.a);
    b.poles = [-1, 1].map((s) => ({ x: b.x + px * s * 4.6 + ox * 2.2, z: b.z + pz * s * 4.6 + oz * 2.2 }));
    for (const p of b.poles) solids.push({ x: p.x, z: p.z, r: .35, pole: 1 });
  }
  return { key: k0, n, bases, items, solids };
}

// 初始塗地：池塘、大石頭、竹叢底下、中央墨池不能塗（255）；各隊基地先塗好並受保護
export function initPaint(M) {
  const owner = new Uint8Array(TS * TS), protect = new Uint8Array(TS * TS);
  let total = 0;
  for (let j = 0; j < TS; j++) for (let i = 0; i < TS; i++) {
    const x = (i + .5) / TPU - A, z = (j + .5) / TPU - A, k = j * TS + i;
    let blocked = Math.hypot(x, z) < PIT_R;
    if (!blocked) for (const s of M.solids) if (s.r > 1 && (x - s.x) ** 2 + (z - s.z) ** 2 < (s.r * (s.pond ? 1 : .8)) ** 2) { blocked = true; break; }
    if (blocked) { owner[k] = 255; continue; }
    total++;
    for (const t in M.bases) { const b = M.bases[t]; if (Math.hypot(x - b.x, z - b.z) < BASE_R) { protect[k] = +t; owner[k] = +t; } }
  }
  return { owner, protect, total };
}

export const DEFS = {
  scholar: { n: "書生", w: "大毛筆", hp: 100, spd: 1, trail: 1.05, keys: ["潑", "掃", "山水"], flavor: "四平八穩，丟得遠、塗得大",
    sk: [["潑墨", "丟出墨團，落地塗一大片，炸到對手會受傷"], ["橫掃", "往前衝一段，邊衝邊塗，撞飛對手"], ["潑墨山水", "以自己為中心，整片潑開"]],
    costs: [22, 18], cds: [.55, 2.6], range: 12.5, fight: 8 },
  sword: { n: "劍客", w: "墨劍", hp: 88, spd: 1.08, trail: .9, keys: ["劍", "閃", "萬劍"], flavor: "跑得快、打得遠，血比較薄",
    sk: [["劍氣", "揮出一道月牙劍氣，直線穿透，一路塗過去"], ["瞬步", "往前閃身一段，路上的對手都挨一刀"], ["萬劍歸宗", "兩秒多的時間裡，飛劍從天而降追著對手砸"]],
    costs: [14, 16], cds: [.42, 3.2], range: 14, fight: 9 },
  umbrella: { n: "傘娘", w: "紙傘", hp: 95, spd: 1, trail: 1, keys: ["傘", "護", "墨雨"], flavor: "近身連發，撐起傘來很難打",
    sk: [["傘雨", "轉傘甩出一把墨點，近距離可以按住連發"], ["開傘", "撐傘擋下八成傷害，把靠近的人推開"], ["墨雨", "身邊下三秒半的墨雨，走到哪下到哪"]],
    costs: [8, 20], cds: [.16, 6], range: 6.5, fight: 4.5 },
  seal: { n: "印師", w: "大印", hp: 130, spd: .92, trail: 1.35, keys: ["印", "震", "天印"], flavor: "慢又硬，一印就是一整塊",
    sk: [["蓋印", "往前蓋下方印，塗一整塊方地"], ["震地", "跳起來砸地，震飛周圍的人"], ["天降大印", "指定地點砸下巨印，塗一大塊，壓到的人會暈"]],
    costs: [20, 22], cds: [.7, 4.2], range: 4.3, fight: 3.2 },
};
export const DEF_KEYS = ["scholar", "sword", "umbrella", "seal"];
export const PICK_NAMES = { big: "大筆", fast: "疾風", full: "滿墨" };
export const PICK_DESC = { big: "筆變粗，塗得更寬", fast: "跑得更快", full: "墨、血回滿，必殺加三成" };
// 快照裡角色旗標
export const F = { inv: 1, stun: 2, shield: 4, rain: 8, dash: 16, big: 32, fast: 64, flash: 128, cdS: 256, bot: 512, sword: 1024 };
