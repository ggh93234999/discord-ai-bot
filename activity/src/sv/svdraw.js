// 水墨倖存者：畫面。所有圖都是程式在載入時畫在離屏 canvas 上的水墨風精靈，執行時只做 drawImage。
import { AW, AH, ET, SEAT_COLORS, CHARS } from "../../shared/svdata.js";
import { art } from "../mmo/art.js";

export const rngOf = (seed) => { let s = (seed >>> 0) || 1; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };
const cv = (w, h) => { const c = document.createElement("canvas"); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };
const TAU = Math.PI * 2;

// 不規則的墨團
function blob(g, x, y, rx, ry, rng, jit = 0.12, n = 14) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU, k = 1 + (rng() - 0.5) * 2 * jit; pts.push([x + Math.cos(a) * rx * k, y + Math.sin(a) * ry * k]); }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  g.beginPath(); g.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) { const p = pts[i], m = mid(p, pts[(i + 1) % n]); g.quadraticCurveTo(p[0], p[1], m[0], m[1]); }
  g.closePath();
}
function fillInk(g, col, edge = "rgba(10,8,6,.85)", w = 1.6) { g.fillStyle = col; g.fill(); if (edge) { g.strokeStyle = edge; g.lineWidth = w; g.stroke(); } }
function eye(g, x, y, r, col = "#f8f4e4", pup = "#111") { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = pup; g.beginPath(); g.arc(x + r * 0.15, y + r * 0.1, r * 0.5, 0, TAU); g.fill(); }
function stroke(g, pts, w, col, cap = "round") { g.strokeStyle = col; g.lineWidth = w; g.lineCap = cap; g.lineJoin = "round"; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.stroke(); }
function wash(g, x, y, r, col) { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }

// 子畫布：畫在 2 倍解析度，座標空間是 W×W
function sprite(W, draw, seed) {
  const c = cv(W * 2, W * 2), g = c.getContext("2d");
  g.scale(2, 2); g.translate(W / 2, W / 2);
  draw(g, rngOf(seed), W);
  c.u = W;
  return c;
}
function flipped(c) { const o = cv(c.width, c.height), g = o.getContext("2d"); g.translate(c.width, 0); g.scale(-1, 1); g.drawImage(c, 0, 0); o.u = c.u; return o; }
function flashed(c) { const o = cv(c.width, c.height), g = o.getContext("2d"); g.drawImage(c, 0, 0); g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgba(255,250,235,.8)"; g.fillRect(0, 0, c.width, c.height); o.u = c.u; return o; }

// ------------------------------------------------------------------ 敵人
const DRAW = [
  (g, r, W) => {                                                   // 0 小鬼：墨色小幽靈
    const s = W / 60;
    g.scale(s, s);
    blob(g, 0, -4, 14, 15, r, 0.1); g.lineTo(0, 0); fillInk(g, "#2b2a36");
    g.beginPath(); g.moveTo(-14, 6); for (let i = 0; i < 4; i++) g.quadraticCurveTo(-14 + i * 7 + 3.5, 20 - (i % 2) * 6, -14 + (i + 1) * 7, 8); g.lineTo(14, 4); g.lineTo(-14, 4); fillInk(g, "#2b2a36");
    wash(g, -5, -10, 12, "rgba(180,180,210,.35)");
    eye(g, -5, -6, 4, "#ffe9a0"); eye(g, 6, -6, 4, "#ffe9a0");
    g.fillStyle = "#b5342a"; g.beginPath(); g.ellipse(0, 3, 3, 1.8, 0, 0, TAU); g.fill();
  },
  (g, r, W) => {                                                   // 1 蝠妖
    const s = W / 60; g.scale(s, s);
    for (const f of [-1, 1]) { g.save(); g.scale(f, 1); g.beginPath(); g.moveTo(3, -2); g.quadraticCurveTo(14, -22, 28, -10); g.quadraticCurveTo(24, -4, 22, 4); g.quadraticCurveTo(17, 0, 14, 8); g.quadraticCurveTo(9, 3, 5, 10); g.closePath(); fillInk(g, "#3a2c4d"); g.restore(); }
    blob(g, 0, 1, 6, 8, r, 0.08); fillInk(g, "#241a30");
    g.fillStyle = "#241a30"; g.beginPath(); g.moveTo(-5, -6); g.lineTo(-3, -13); g.lineTo(-1, -6); g.moveTo(1, -6); g.lineTo(3, -13); g.lineTo(5, -6); g.fill();
    eye(g, -2.5, -1, 1.8, "#ff5a4a", "#300"); eye(g, 2.5, -1, 1.8, "#ff5a4a", "#300");
  },
  (g, r, W) => {                                                   // 2 骷髏兵
    const s = W / 72; g.scale(s, s);
    stroke(g, [[0, 6], [0, 24]], 3, "#cfc8b0"); for (let i = 0; i < 3; i++) stroke(g, [[-9, 9 + i * 5], [9, 9 + i * 5]], 2.2, "#b9b19a");
    stroke(g, [[-8, 14], [-14, 26]], 3, "#cfc8b0"); stroke(g, [[8, 14], [16, 22]], 3, "#cfc8b0");
    stroke(g, [[16, 22], [20, -6]], 3, "#7a7468"); stroke(g, [[17, 6], [24, 8]], 3, "#7a4a2a");
    blob(g, 0, -8, 12, 11, r, 0.06); fillInk(g, "#ece6d2");
    g.fillStyle = "#1b1914"; g.beginPath(); g.ellipse(-4.5, -9, 3.4, 4, 0, 0, TAU); g.ellipse(4.5, -9, 3.4, 4, 0, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(0, -5); g.lineTo(-1.8, -1.5); g.lineTo(1.8, -1.5); g.fill();
    stroke(g, [[-6, 1], [6, 1]], 1.4, "#5a5448");
    g.fillStyle = "#cc3a2a"; g.beginPath(); g.arc(-4.5, -9, 1.2, 0, TAU); g.arc(4.5, -9, 1.2, 0, TAU); g.fill();
  },
  (g, r, W) => {                                                   // 3 狐妖
    const s = W / 66; g.scale(s, s);
    g.beginPath(); g.moveTo(8, 12); g.quadraticCurveTo(32, 14, 30, -8); g.quadraticCurveTo(22, 2, 8, 2); g.closePath(); fillInk(g, "#e07a2a");
    g.beginPath(); g.moveTo(26, -2); g.quadraticCurveTo(31, -4, 30, -8); g.quadraticCurveTo(26, -5, 24, 0); g.fillStyle = "#f6f0e0"; g.fill();
    blob(g, 0, 8, 12, 10, r, 0.08); fillInk(g, "#d96a22");
    g.beginPath(); g.moveTo(-13, -4); g.lineTo(-10, -22); g.lineTo(-2, -10); g.lineTo(2, -10); g.lineTo(10, -22); g.lineTo(13, -4); g.quadraticCurveTo(0, 6, -13, -4); fillInk(g, "#e8803a");
    g.beginPath(); g.moveTo(-9, 0); g.quadraticCurveTo(0, 12, 9, 0); g.quadraticCurveTo(0, 6, -9, 0); g.fillStyle = "#f6f0e0"; g.fill();
    stroke(g, [[-8, -7], [-3, -5]], 2, "#16110c"); stroke(g, [[8, -7], [3, -5]], 2, "#16110c");
    g.fillStyle = "#ffd24a"; g.beginPath(); g.arc(-5.5, -6, 1.3, 0, TAU); g.arc(5.5, -6, 1.3, 0, TAU); g.fill();
    g.fillStyle = "#16110c"; g.beginPath(); g.arc(0, 1, 1.7, 0, TAU); g.fill();
    stroke(g, [[-3, -14], [-3, -10]], 1.6, "#b5342a"); stroke(g, [[3, -14], [3, -10]], 1.6, "#b5342a");
  },
  (g, r, W) => {                                                   // 4 石魔
    const s = W / 100; g.scale(s, s);
    blob(g, -22, 6, 11, 14, r, 0.12); fillInk(g, "#5a5a5c"); blob(g, 22, 6, 11, 14, r, 0.12); fillInk(g, "#5a5a5c");
    blob(g, 0, 4, 24, 28, r, 0.1, 12); fillInk(g, "#707072");
    blob(g, 0, -20, 15, 13, r, 0.1); fillInk(g, "#7d7d80");
    wash(g, -6, -8, 24, "rgba(220,220,225,.28)");
    g.strokeStyle = "rgba(20,20,22,.7)"; g.lineWidth = 1.4; for (const [a, b, c2, d] of [[-8, -4, 2, 12], [10, -2, 4, 14], [-14, 14, -4, 22]]) { g.beginPath(); g.moveTo(a, b); g.lineTo((a + c2) / 2 + 3, (b + d) / 2); g.lineTo(c2, d); g.stroke(); }
    g.fillStyle = "#ff5a2a"; g.beginPath(); g.ellipse(-6, -21, 3.4, 2.2, 0.2, 0, TAU); g.ellipse(6, -21, 3.4, 2.2, -0.2, 0, TAU); g.fill();
    g.fillStyle = "rgba(60,90,50,.6)"; g.beginPath(); g.ellipse(-12, -30, 7, 3, 0, 0, TAU); g.fill();
  },
  (g, r, W) => {                                                   // 5 厲鬼（精英）
    const s = W / 90; g.scale(s, s);
    wash(g, 0, -4, 46, "rgba(150,40,40,.35)");
    g.beginPath(); g.moveTo(-18, -12); g.quadraticCurveTo(-30, 10, -20, 36); g.quadraticCurveTo(-8, 28, 0, 40); g.quadraticCurveTo(8, 28, 20, 36); g.quadraticCurveTo(30, 10, 18, -12); g.closePath(); fillInk(g, "#d9e4ee", "rgba(30,40,60,.7)");
    wash(g, 0, 10, 26, "rgba(120,150,190,.35)");
    blob(g, 0, -14, 15, 17, r, 0.06); fillInk(g, "#eef3f6", "rgba(30,40,60,.7)");
    g.beginPath(); g.moveTo(-18, -22); g.quadraticCurveTo(-20, 30, -12, 44); g.quadraticCurveTo(-6, 10, -9, -10); g.quadraticCurveTo(0, -14, 9, -10); g.quadraticCurveTo(6, 10, 12, 44); g.quadraticCurveTo(20, 30, 18, -22); g.quadraticCurveTo(0, -36, -18, -22); g.fillStyle = "#14121a"; g.fill();
    g.fillStyle = "#ff3a2a"; g.beginPath(); g.ellipse(-5.5, -14, 3.2, 4.4, 0, 0, TAU); g.ellipse(5.5, -14, 3.2, 4.4, 0, 0, TAU); g.fill();
    g.fillStyle = "#111"; g.beginPath(); g.ellipse(0, -2, 3, 5, 0, 0, TAU); g.fill();
    g.strokeStyle = "rgba(200,20,20,.8)"; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, 41, 0.3, 2.8); g.stroke();
  },
  (g, r, W) => {                                                   // 6 九尾妖狐
    const s = W / 170; g.scale(s, s);
    for (let i = 0; i < 9; i++) {
      const a = -2.9 + (i / 8) * 2.6; g.save(); g.rotate(a);
      g.beginPath(); g.moveTo(-6, -24); g.quadraticCurveTo(-26, -72, 0, -84 - (i % 3) * 5); g.quadraticCurveTo(26, -72, 6, -24); g.closePath(); fillInk(g, i % 2 ? "#e8863a" : "#f09a4a");
      g.beginPath(); g.moveTo(-8, -66); g.quadraticCurveTo(0, -92, 8, -66); g.quadraticCurveTo(0, -72, -8, -66); g.fillStyle = "#f8f2e4"; g.fill(); g.restore();
    }
    blob(g, 0, 20, 36, 32, r, 0.07); fillInk(g, "#e07a2a");
    g.beginPath(); g.moveTo(-36, -10); g.lineTo(-32, -56); g.lineTo(-10, -30); g.lineTo(10, -30); g.lineTo(32, -56); g.lineTo(36, -10); g.quadraticCurveTo(0, 20, -36, -10); fillInk(g, "#ec8a3c");
    g.beginPath(); g.moveTo(-26, 0); g.quadraticCurveTo(0, 30, 26, 0); g.quadraticCurveTo(0, 14, -26, 0); g.fillStyle = "#f8f2e4"; g.fill();
    stroke(g, [[-22, -16], [-8, -10]], 4, "#14100c"); stroke(g, [[22, -16], [8, -10]], 4, "#14100c");
    g.fillStyle = "#ffd24a"; g.beginPath(); g.ellipse(-14, -14, 4.5, 3, 0.3, 0, TAU); g.ellipse(14, -14, 4.5, 3, -0.3, 0, TAU); g.fill();
    g.fillStyle = "#14100c"; g.beginPath(); g.arc(0, 6, 4, 0, TAU); g.fill();
    stroke(g, [[-8, -40], [-8, -28]], 3, "#b5342a"); stroke(g, [[8, -40], [8, -28]], 3, "#b5342a"); stroke(g, [[0, -42], [0, -30]], 3, "#b5342a");
  },
  (g, r, W) => {                                                   // 7 千年屍王
    const s = W / 190; g.scale(s, s);
    blob(g, 0, 40, 46, 56, r, 0.05, 12); fillInk(g, "#2f4a46");
    stroke(g, [[-40, 10], [-80, -4]], 14, "#2f4a46"); stroke(g, [[40, 10], [80, -4]], 14, "#2f4a46");
    for (const f of [-1, 1]) { g.fillStyle = "#8aa58e"; g.beginPath(); g.ellipse(f * 84, -4, 10, 7, 0, 0, TAU); g.fill(); stroke(g, [[f * 92, -6], [f * 100, -10]], 3, "#cfd8c0"); stroke(g, [[f * 92, -2], [f * 101, -2]], 3, "#cfd8c0"); }
    wash(g, 0, 50, 50, "rgba(160,200,180,.2)");
    stroke(g, [[-16, 90], [-16, 100]], 12, "#111"); stroke(g, [[16, 90], [16, 100]], 12, "#111");
    blob(g, 0, -30, 26, 28, r, 0.05); fillInk(g, "#9bb59a");
    g.fillStyle = "#16160f"; g.beginPath(); g.moveTo(-34, -42); g.lineTo(-26, -66); g.lineTo(26, -66); g.lineTo(34, -42); g.lineTo(0, -52); g.fill();
    g.fillStyle = "#16160f"; g.fillRect(-30, -62, 60, 22);
    g.fillStyle = "#e8d276"; g.fillRect(-9, -34, 18, 36); g.strokeStyle = "#a02418"; g.lineWidth = 1.6; g.strokeRect(-9, -34, 18, 36);
    stroke(g, [[-5, -28], [5, -28]], 1.4, "#a02418"); stroke(g, [[0, -28], [0, -4]], 1.4, "#a02418"); stroke(g, [[-5, -14], [5, -10]], 1.4, "#a02418");
    g.fillStyle = "#ff3a2a"; g.beginPath(); g.ellipse(-12, -38, 3.6, 2.4, 0, 0, TAU); g.ellipse(12, -38, 3.6, 2.4, 0, 0, TAU); g.fill();
  },
  (g, r, W) => {                                                   // 8 墨魔
    const s = W / 220; g.scale(s, s);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU + r(), l = 78 + r() * 24; g.beginPath(); g.moveTo(Math.cos(a) * 30, Math.sin(a) * 30); g.quadraticCurveTo(Math.cos(a + 0.5) * l * 0.7, Math.sin(a + 0.5) * l * 0.7, Math.cos(a) * l, Math.sin(a) * l); g.lineWidth = 10 + r() * 6; g.lineCap = "round"; g.strokeStyle = "#0e0d12"; g.stroke(); }
    blob(g, 0, 0, 62, 60, r, 0.16, 16); fillInk(g, "#101016", "rgba(0,0,0,1)", 2);
    wash(g, -16, -20, 50, "rgba(120,110,170,.28)");
    for (let i = 0; i < 7; i++) { const a = r() * TAU, d = r() * 34; eye(g, Math.cos(a) * d, Math.sin(a) * d - 6, 5 + r() * 4, "#ffecc0", "#b5191a"); }
    g.strokeStyle = "rgba(180,40,40,.7)"; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 70, 0.2, 2.4); g.stroke();
    g.fillStyle = "rgba(10,10,14,.9)"; for (let i = 0; i < 16; i++) { g.beginPath(); g.arc((r() - 0.5) * 190, (r() - 0.5) * 190, 2 + r() * 4, 0, TAU); g.fill(); }
  },
];
const SPRITES = {};
function enemySpriteProc(type, flip, flash) {
  const key = type + (flip ? "f" : "") + (flash ? "!" : "");
  if (SPRITES[key]) return SPRITES[key];
  const base = SPRITES[type + "_"] || (SPRITES[type + "_"] = sprite(Math.round(ET[type].sz * 1.5), DRAW[type], type * 77 + 3));
  let c = base;
  if (flash) c = flashed(c);
  if (flip) c = flipped(c);
  return (SPRITES[key] = c);
}

// ------------------------------------------------------------------ 玩家
function drawPlayer(g, r, W, ch, seat, frame) {
  const col = SEAT_COLORS[seat] || "#444", hat = CHARS[ch].hat, bob = frame ? -1.5 : 0;
  g.translate(0, bob);
  stroke(g, [[-5, 14], [-6 + (frame ? 3 : -2), 28]], 5, "#16140f"); stroke(g, [[5, 14], [6 + (frame ? -3 : 2), 28]], 5, "#16140f");
  g.beginPath(); g.moveTo(-11, -4); g.quadraticCurveTo(-15, 14, -13, 22); g.lineTo(13, 22); g.quadraticCurveTo(15, 14, 11, -4); g.closePath(); fillInk(g, col, "rgba(10,8,6,.9)", 1.8);
  g.strokeStyle = "rgba(255,255,255,.28)"; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-3, -3); g.quadraticCurveTo(0, 8, -2, 20); g.stroke();
  g.fillStyle = "#16140f"; g.fillRect(-10, 6, 20, 3);
  blob(g, 0, -12, 8.5, 9, r, 0.04); fillInk(g, "#f1d9b8", "rgba(10,8,6,.9)", 1.4);
  g.fillStyle = "#16140f"; g.beginPath(); g.arc(-3, -12, 1.1, 0, TAU); g.arc(3.4, -12, 1.1, 0, TAU); g.fill();
  g.fillStyle = "#16140f";
  if (hat === "bamboo") { g.beginPath(); g.moveTo(-16, -15); g.quadraticCurveTo(0, -34, 16, -15); g.quadraticCurveTo(0, -19, -16, -15); g.fill(); g.strokeStyle = "#8a6a2a"; g.lineWidth = 1; g.stroke(); }
  else if (hat === "crown") { g.beginPath(); g.moveTo(-8, -19); g.lineTo(-7, -29); g.lineTo(0, -25); g.lineTo(7, -29); g.lineTo(8, -19); g.fill(); g.fillStyle = "#c9a23a"; g.fillRect(-8, -21, 16, 2.4); }
  else if (hat === "daoist") { g.beginPath(); g.moveTo(-9, -18); g.lineTo(-6, -32); g.lineTo(6, -32); g.lineTo(9, -18); g.fill(); g.fillStyle = "#c9a23a"; g.fillRect(-1.5, -30, 3, 8); }
  else if (hat === "scholar") { g.beginPath(); g.moveTo(-10, -18); g.lineTo(-8, -28); g.lineTo(8, -28); g.lineTo(10, -18); g.fill(); stroke(g, [[10, -22], [18, -20]], 2.2, "#16140f"); }
  else if (hat === "ribbon") { g.beginPath(); g.arc(0, -17, 9, Math.PI, 0); g.fill(); stroke(g, [[8, -20], [18, -12], [14, -2]], 2.4, "#b5342a"); stroke(g, [[-8, -19], [-16, -10]], 2.4, "#16140f"); }
  else { g.beginPath(); g.arc(0, -17, 9, Math.PI, 0); g.fill(); stroke(g, [[-7, -23], [-11, -33]], 2.6, "#e8e0c8"); stroke(g, [[7, -23], [11, -33]], 2.6, "#e8e0c8"); }
}
function playerSpriteProc(ch, seat, frame, flip) {
  const key = `p${ch}_${seat}_${frame}${flip ? "f" : ""}`;
  if (SPRITES[key]) return SPRITES[key];
  const base = SPRITES[`p${ch}_${seat}_${frame}`] || (SPRITES[`p${ch}_${seat}_${frame}`] = sprite(64, (g, r, W) => { g.scale(W / 60, W / 60); drawPlayer(g, r, W, ch, seat, frame); }, ch * 31 + seat));
  return (SPRITES[key] = flip ? flipped(base) : base);
}

// ------------------------------------------------------------------ 小東西
function make(name, w, h, fn) { if (SPRITES[name]) return SPRITES[name]; const c = cv(w * 2, h * 2), g = c.getContext("2d"); g.scale(2, 2); g.translate(w / 2, h / 2); fn(g); c.u = w; c.v = h; return (SPRITES[name] = c); }
const swordProc = (kind) => make("sw" + kind, kind ? 76 : 50, kind ? 22 : 14, (g) => {
  const L = kind ? 34 : 22, wd = kind ? 6 : 3.4;
  if (kind) wash(g, 0, 0, 30, "rgba(255,210,90,.45)");
  g.beginPath(); g.moveTo(-L, 0); g.lineTo(-L + 8, -wd * 0.6); g.lineTo(L - 6, -wd); g.lineTo(L, 0); g.lineTo(L - 6, wd); g.lineTo(-L + 8, wd * 0.6); g.closePath();
  g.fillStyle = kind ? "#fff0b8" : "#e9f2fa"; g.fill(); g.strokeStyle = kind ? "#a8741a" : "#1b2430"; g.lineWidth = 1.4; g.stroke();
  g.fillStyle = kind ? "#c9962a" : "#2a3340"; g.fillRect(-L - 2, -wd * 0.5, 5, wd);
});
const daggerProc = (kind) => make("kn" + kind, kind ? 30 : 34, kind ? 20 : 12, (g) => {
  if (kind) { wash(g, 0, 0, 12, "rgba(255,160,190,.55)"); for (let i = 0; i < 5; i++) { g.save(); g.rotate((i / 5) * TAU); g.fillStyle = "#fbe2e8"; g.strokeStyle = "#9a3a52"; g.lineWidth = 1; g.beginPath(); g.ellipse(5, 0, 5, 3, 0, 0, TAU); g.fill(); g.stroke(); g.restore(); } g.fillStyle = "#e8b83a"; g.beginPath(); g.arc(0, 0, 2.4, 0, TAU); g.fill(); return; }
  g.beginPath(); g.moveTo(-12, 0); g.lineTo(-4, -2.4); g.lineTo(14, 0); g.lineTo(-4, 2.4); g.closePath(); g.fillStyle = "#cfd6dc"; g.fill(); g.strokeStyle = "#1b2024"; g.lineWidth = 1.2; g.stroke();
  stroke(g, [[-12, 0], [-16, 3]], 2, "#b5342a");
});
const orbProc = (evo) => make("orb" + evo, 56, 18, (g) => {
  wash(g, 0, 0, 24, evo ? "rgba(255,215,110,.5)" : "rgba(120,190,255,.5)");
  g.beginPath(); g.moveTo(-22, 0); g.lineTo(-14, -3); g.lineTo(18, -3.4); g.lineTo(24, 0); g.lineTo(18, 3.4); g.lineTo(-14, 3); g.closePath();
  g.fillStyle = evo ? "#fff0b8" : "#eaf6ff"; g.fill(); g.strokeStyle = evo ? "#a8741a" : "#1c3a58"; g.lineWidth = 1.4; g.stroke();
  g.fillStyle = evo ? "#c9962a" : "#2a4a6a"; g.fillRect(-26, -2, 6, 4);
});
export const gemSprite = (k) => make("gem" + k, 26, 26, (g) => {
  const col = ["#5fb7e8", "#4fd18b", "#ee5a4e"][k], r = [5, 6.6, 9][k];
  wash(g, 0, 0, r * 2.2, col + "66");
  g.beginPath(); g.moveTo(0, -r); g.lineTo(r * 0.8, 0); g.lineTo(0, r); g.lineTo(-r * 0.8, 0); g.closePath(); g.fillStyle = col; g.fill(); g.strokeStyle = "rgba(10,20,30,.8)"; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = "rgba(255,255,255,.7)"; g.beginPath(); g.moveTo(0, -r + 1); g.lineTo(r * 0.35, -1); g.lineTo(0, -1); g.fill();
});
export const bulletSprite = () => make("eb", 26, 26, (g) => { wash(g, 0, 0, 12, "rgba(200,30,30,.5)"); g.fillStyle = "#14121a"; g.beginPath(); g.arc(0, 0, 6.5, 0, TAU); g.fill(); g.strokeStyle = "#c8281c"; g.lineWidth = 2; g.stroke(); g.fillStyle = "rgba(255,255,255,.35)"; g.beginPath(); g.arc(-2, -2, 1.8, 0, TAU); g.fill(); });
const pickupProc = (type) => make("pk" + type, 44, 44, (g) => {
  if (type === 0) { wash(g, 0, 0, 20, "rgba(255,90,110,.4)"); g.fillStyle = "#c92f3c"; g.beginPath(); g.ellipse(0, -3, 11, 8, 0, Math.PI, 0); g.fill(); g.strokeStyle = "#2a0a0e"; g.lineWidth = 1.4; g.stroke(); g.fillStyle = "#f3e2c6"; g.fillRect(-3, -3, 6, 11); g.strokeRect(-3, -3, 6, 11); g.fillStyle = "rgba(255,255,255,.6)"; for (const [x, y] of [[-5, -7], [3, -9], [6, -5]]) { g.beginPath(); g.arc(x, y, 1.6, 0, TAU); g.fill(); } }
  else if (type === 1) { wash(g, 0, 0, 22, "rgba(255,210,90,.55)"); g.fillStyle = "#7a4a22"; g.fillRect(-14, -6, 28, 18); g.strokeStyle = "#1a0e06"; g.lineWidth = 1.6; g.strokeRect(-14, -6, 28, 18); g.fillStyle = "#9a6030"; g.beginPath(); g.moveTo(-14, -6); g.quadraticCurveTo(0, -20, 14, -6); g.closePath(); g.fill(); g.stroke(); g.fillStyle = "#e8b83a"; g.fillRect(-3, -4, 6, 8); g.fillRect(-14, 0, 28, 2.2); }
  else { wash(g, 0, 0, 20, "rgba(110,170,255,.5)"); g.strokeStyle = "#2a5a9a"; g.lineWidth = 5; g.beginPath(); g.arc(0, 2, 9, Math.PI, 0); g.stroke(); stroke(g, [[-9, 2], [-9, 9]], 5, "#c0392b"); stroke(g, [[9, 2], [9, 9]], 5, "#e8e8e8"); }
});

// ------------------------------------------------------------------ 地面與景物
let GROUND = null, GROUND_BASE = null, GROUND_ART = false;
export function groundPattern(g) {
  if (!GROUND) {
    const c = cv(768, 768), x = c.getContext("2d"), r = rngOf(9);
    x.fillStyle = "#d8cfb6"; x.fillRect(0, 0, 768, 768);
    for (let i = 0; i < 26; i++) { const px = r() * 768, py = r() * 768, rr = 60 + r() * 140; for (const [ox, oy] of [[0, 0], [768, 0], [-768, 0], [0, 768], [0, -768]]) wash(x, px + ox, py + oy, rr, r() < 0.5 ? "rgba(120,110,85,.10)" : "rgba(255,250,235,.14)"); }
    x.lineCap = "round";
    for (let i = 0; i < 1800; i++) { const px = r() * 768, py = r() * 768; x.strokeStyle = `rgba(${90 + r() * 30},${80 + r() * 30},60,${0.05 + r() * 0.08})`; x.lineWidth = 0.6 + r() * 1.2; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 14, py + (r() - 0.5) * 6); x.stroke(); }
    for (let i = 0; i < 90; i++) { const px = r() * 768, py = r() * 768; x.strokeStyle = `rgba(60,70,50,${0.25 + r() * 0.25})`; x.lineWidth = 1.3; for (let k = -1; k <= 1; k++) { x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + k * 2, py - 5, px + k * 5, py - 9 - r() * 3); x.stroke(); } }
    for (let i = 0; i < 40; i++) { const px = r() * 768, py = r() * 768; blob(x, px, py, 2 + r() * 3, 1.5 + r() * 2, r, 0.2, 8); x.fillStyle = "rgba(70,66,56,.35)"; x.fill(); }
    GROUND = g.createPattern(c, "repeat"); GROUND_BASE = c;
  }
  if (!GROUND_ART) {
    const im = art("g_snow");
    if (im) {
      const c = cv(1024, 1024), x = c.getContext("2d");
      x.drawImage(GROUND_BASE, 0, 0, 1024, 1024);
      // 2×2 鏡射拼接，接縫就看不出來
      const t = cv(1024, 1024), y = t.getContext("2d");
      for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { y.save(); y.translate(sx < 0 ? 1024 : 0, sy < 0 ? 1024 : 0); y.scale(sx, sy); y.drawImage(im, 0, 0, 512, 512); y.restore(); }
      x.globalCompositeOperation = "multiply"; x.globalAlpha = 0.6; x.drawImage(t, 0, 0);
      x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
      GROUND = g.createPattern(c, "repeat"); GROUND_ART = true;
    }
  }
  return GROUND;
}
const DECOR = [];
function decorSprite(kind, v) {
  const key = `d${kind}_${v}`;
  if (SPRITES[key]) return SPRITES[key];
  return make(key, 120, 150, (g) => {
    const r = rngOf(kind * 13 + v * 7 + 5);
    if (kind === 0) { g.fillStyle = "rgba(60,50,35,.18)"; g.beginPath(); g.ellipse(0, 36, 40, 10, 0, 0, TAU); g.fill(); blob(g, 0, 18, 32, 22, r, 0.14); fillInk(g, "#8b8a84"); blob(g, -6, 10, 20, 12, r, 0.14); fillInk(g, "#a3a29a", null); g.strokeStyle = "rgba(20,20,20,.55)"; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-14, 14); g.lineTo(-4, 24); g.lineTo(10, 18); g.stroke(); g.fillStyle = "rgba(70,100,60,.45)"; g.beginPath(); g.ellipse(-10, 2, 14, 4, 0, 0, TAU); g.fill(); }
    else if (kind === 1) { g.fillStyle = "rgba(60,50,35,.15)"; g.beginPath(); g.ellipse(0, 52, 36, 8, 0, 0, TAU); g.fill(); for (let i = 0; i < 4; i++) { const x = -18 + i * 12 + (r() - 0.5) * 6, h = 90 + r() * 40; stroke(g, [[x, 56], [x + (r() - 0.5) * 6, 56 - h]], 5, "#4d6a46"); for (let n = 1; n < 5; n++) stroke(g, [[x - 3, 56 - (h * n) / 5], [x + 3, 56 - (h * n) / 5]], 2, "#1f2b1c"); for (let l = 0; l < 4; l++) { const ly = 56 - h + l * 8; g.fillStyle = "rgba(60,95,55,.8)"; g.beginPath(); g.ellipse(x + 8, ly, 12, 2.6, -0.5, 0, TAU); g.ellipse(x - 8, ly + 3, 12, 2.6, 0.5, 0, TAU); g.fill(); } } }
    else { g.fillStyle = "rgba(60,50,35,.15)"; g.beginPath(); g.ellipse(0, 54, 30, 7, 0, 0, TAU); g.fill(); stroke(g, [[0, 56], [-2, 10], [4, -24], [0, -50]], 9, "#2a2620"); stroke(g, [[-1, 10], [-26, -6], [-40, -28]], 5, "#2a2620"); stroke(g, [[3, -14], [28, -22], [40, -48]], 5, "#2a2620"); stroke(g, [[2, -34], [-14, -50]], 3.5, "#2a2620"); g.fillStyle = "rgba(40,36,30,.6)"; for (let i = 0; i < 14; i++) { g.beginPath(); g.arc((r() - 0.5) * 80, -50 + r() * 50, 4 + r() * 8, 0, TAU); g.fill(); } }
  });
}
function hash(a, b) { let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function drawDecor(g, camx, camy, vw, vh) {
  const C = 240, x0 = Math.floor((camx - vw / 2 - 80) / C), x1 = Math.floor((camx + vw / 2 + 80) / C), y0 = Math.floor((camy - vh / 2 - 100) / C), y1 = Math.floor((camy + vh / 2 + 120) / C);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const h = hash(cx, cy); if (h > 0.34) continue;
    const x = cx * C + hash(cy, cx) * C, y = cy * C + hash(cx + 9, cy + 3) * C;
    if (x < 60 || y < 60 || x > AW - 60 || y > AH - 60) continue;
    if (Math.hypot(x - AW / 2, y - AH / 2) < 150) continue;
    const kind = Math.min(4, Math.floor((h / 0.34) * 5)), v = Math.floor(h * 1000) % 3, a = artCanvas(`d${kind}_${v}`, DECOR_ART[kind][v], DECOR_ART[kind][3]);
    if (a) { g.drawImage(a, x - a.u / 2, y - a.v + 14, a.u, a.v); continue; }
    const s = decorSprite(Math.min(2, kind), v);
    g.drawImage(s, x - s.u / 2, y - s.v / 2 - 20, s.u, s.v);
  }
}
export function drawArena(g, camx, camy, vw, vh) {
  g.fillStyle = groundPattern(g);
  g.fillRect(camx - vw / 2 - 40, camy - vh / 2 - 40, vw + 80, vh + 80);
}
export function drawBorder(g, camx, camy, vw, vh) {
  const L = camx - vw / 2 - 60, R = camx + vw / 2 + 60, T = camy - vh / 2 - 60, B = camy + vh / 2 + 60;
  g.fillStyle = "#14120e";
  if (T < 0) g.fillRect(L, T, R - L, -T); if (B > AH) g.fillRect(L, AH, R - L, B - AH);
  if (L < 0) g.fillRect(L, T, -L, B - T); if (R > AW) g.fillRect(AW, T, R - AW, B - T);
  const band = (x, y, w, h, gx, gy, gx2, gy2) => { const gr = g.createLinearGradient(gx, gy, gx2, gy2); gr.addColorStop(0, "rgba(20,18,14,.85)"); gr.addColorStop(1, "rgba(20,18,14,0)"); g.fillStyle = gr; g.fillRect(x, y, w, h); };
  if (T < 140) band(L, 0, R - L, 140, 0, 0, 0, 140); if (B > AH - 140) band(L, AH - 140, R - L, 140, 0, AH, 0, AH - 140);
  if (L < 140) band(0, T, 140, B - T, 0, 0, 140, 0); if (R > AW - 140) band(AW - 140, T, 140, B - T, AW, 0, AW - 140, 0);
}

// ------------------------------------------------------------------ 技能效果
export function drawFireZone(g, z, tm, i) {
  const k = Math.min(1, z.life * 3), r = z.r, evo = z.kind === 1;
  const gr = g.createRadialGradient(z.x, z.y, 0, z.x, z.y, r);
  gr.addColorStop(0, `rgba(255,${evo ? 230 : 200},110,${0.6 * k})`); gr.addColorStop(0.55, `rgba(${evo ? 255 : 235},${evo ? 90 : 80},30,${0.4 * k})`); gr.addColorStop(1, "rgba(60,16,8,0)");
  g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.fill();
  g.strokeStyle = `rgba(30,12,8,${0.45 * k})`; g.lineWidth = 3; g.beginPath(); g.arc(z.x, z.y, r * 0.96, 0, TAU); g.stroke();
  const rg = rngOf(i * 977 + 3);
  for (let n = 0; n < 7; n++) {
    const a = rg() * TAU, d = Math.sqrt(rg()) * r * 0.8, ph = tm * (5 + rg() * 3) + rg() * 6, fh = (12 + rg() * 16) * (0.7 + 0.3 * Math.sin(ph)), fx = z.x + Math.cos(a) * d, fy = z.y + Math.sin(a) * d * 0.7;
    g.fillStyle = `rgba(255,${150 + rg() * 80},60,${0.75 * k})`; g.beginPath(); g.moveTo(fx - 5, fy); g.quadraticCurveTo(fx - 3, fy - fh * 0.6, fx + Math.sin(ph) * 3, fy - fh); g.quadraticCurveTo(fx + 3, fy - fh * 0.5, fx + 5, fy); g.fill();
  }
}
export function drawInkRing(g, rg) {
  const p = rg.prog, e = 1 - (1 - p) * (1 - p), R = rg.max * e, a = 1 - p * p;
  g.fillStyle = `rgba(20,18,16,${0.07 * a})`; g.beginPath(); g.arc(rg.x, rg.y, R, 0, TAU); g.fill();
  g.strokeStyle = `rgba(14,12,10,${0.9 * a})`; g.lineWidth = 18 * (1 - p * 0.55); g.beginPath(); g.arc(rg.x, rg.y, Math.max(1, R - 6), 0, TAU); g.stroke();
  g.strokeStyle = `rgba(70,66,58,${0.5 * a})`; g.lineWidth = 5; g.beginPath(); g.arc(rg.x, rg.y, Math.max(1, R - 20), 0, TAU); g.stroke();
  const rr = rngOf(7); g.fillStyle = `rgba(14,12,10,${0.7 * a})`; for (let i = 0; i < 18; i++) { const an = rr() * TAU, d = R - 4 + rr() * 14; g.beginPath(); g.arc(rg.x + Math.cos(an) * d, rg.y + Math.sin(an) * d, 1.5 + rr() * 3, 0, TAU); g.fill(); }
}
export function drawAura(g, x, y, R, tm) {
  const gr = g.createRadialGradient(x, y, R * 0.3, x, y, R); gr.addColorStop(0, "rgba(14,12,10,0)"); gr.addColorStop(0.8, "rgba(14,12,10,.22)"); gr.addColorStop(1, "rgba(14,12,10,.4)");
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
  g.strokeStyle = "rgba(14,12,10,.55)"; g.lineWidth = 4; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(x, y, R - 4, tm * 1.3 + i * 2.1, tm * 1.3 + i * 2.1 + 1.1); g.stroke(); }
}
export function thunderFx(x, y, r) {
  const pts = [[x + (Math.random() - 0.5) * 60, y - 560]], n = 7;
  for (let i = 1; i < n; i++) pts.push([x + (Math.random() - 0.5) * 70 * (1 - i / n), y - 560 + (560 * i) / n]);
  pts.push([x, y]);
  return { kind: "th", x, y, r, t: 0, life: 0.55, pts };
}
export function drawThunder(g, f) {
  const k = 1 - f.t / f.life;
  g.save(); g.globalCompositeOperation = "lighter";
  const gr = g.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * (1.1 - k * 0.3)); gr.addColorStop(0, `rgba(255,245,200,${0.75 * k})`); gr.addColorStop(0.6, `rgba(255,210,90,${0.35 * k})`); gr.addColorStop(1, "rgba(255,200,80,0)");
  g.fillStyle = gr; g.beginPath(); g.arc(f.x, f.y, f.r * 1.1, 0, TAU); g.fill();
  if (k > 0.35) { for (const [w, c] of [[14, `rgba(255,220,110,${0.4 * k})`], [6, `rgba(255,248,215,${0.9 * k})`], [2.4, `rgba(255,255,255,${k})`]]) stroke(g, f.pts, w, c); }
  g.restore();
  g.strokeStyle = `rgba(14,12,10,${0.7 * k})`; g.lineWidth = 6; g.beginPath(); g.arc(f.x, f.y, f.r * (1 - k * 0.15), 0, TAU); g.stroke();
}
export const SEAT = SEAT_COLORS;


// ------------------------------------------------------------------ 水墨江湖的素材（圖載好就用，沒載好先用程式畫的版本）
const ENEMY_ART = [["m_wisp", 60], ["m_bat", 52], ["m_ghostsoldier", 82], ["m_foxspirit", 80], ["m_golem", 112], ["m_wraith", 140], ["b_fox", 240], ["b_corpse", 280], ["b_yama", 340], ["m_wolf", 62], ["m_bandit", 84], ["m_firecrow", 58], ["m_zombie", 92], ["m_snake", 66], ["m_cultist", 86], ["m_yaksha", 104], ["m_iceghost", 92], ["m_lavagolem", 124], ["m_assassin", 82], ["m_leigong", 150], ["m_oxhead", 158]];
const PLAYER_ART = ["p_sword", "p_tj", "p_ts", "p_mage", "p_jx", "p_ft"];
const DECOR_ART = [["e_rock1", "e_rock2", "e_rock3", 78], ["e_bamboo1", "e_bamboo2", "e_bamboo3", 140], ["e_dtree1", "e_dtree2", "e_pine1", 150], ["e_plum1", "e_pine2", "e_cloudpine", 140], ["e_grave1", "e_lantern", "e_stone", 82]];
for (const [n] of ENEMY_ART) art(n);
for (const n of PLAYER_ART) art(n);
for (const row of DECOR_ART) for (let i = 0; i < 3; i++) art(row[i]);
for (const n of ["x_sword", "x_arrow", "i_hp", "e_chest", "x_taiji", "x_flame", "g_snow"]) art(n);
const AC = {};
// 把素材縮成指定高度的離屏 canvas（.u .v 是畫面上的邏輯大小，內部是 2 倍解析度）；pad＝四周留的光暈空間
function artCanvas(key, name, h, o = {}) {
  if (AC[key]) return AC[key];
  const im = art(name); if (!im) return null;
  const k = h / im.naturalHeight, w = im.naturalWidth * k, pad = o.pad || 0, S = 2;
  const c = cv((w + pad * 2) * S, (h + pad * 2) * S), g = c.getContext("2d");
  if (o.flip) { g.translate(c.width, 0); g.scale(-1, 1); }
  if (o.glow) { const gr = g.createRadialGradient(c.width / 2, c.height / 2, 0, c.width / 2, c.height / 2, Math.max(c.width, c.height) / 2); gr.addColorStop(0, o.glow); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(im, pad * S, pad * S, w * S, h * S);
  if (o.flash) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgba(255,250,235,.75)"; g.fillRect(0, 0, c.width, c.height); }
  c.u = w + pad * 2; c.v = h + pad * 2; c.art = true;
  return (AC[key] = c);
}
export function enemySprite(type, flip, flash) {
  const [n, h] = ENEMY_ART[type];
  return artCanvas(`e${type}${flip ? "f" : ""}${flash ? "!" : ""}`, n, h, { flip, flash }) || enemySpriteProc(type, flip, flash);
}
export function playerSprite(ch, seat, frame, flip) {
  return artCanvas(`p${ch}${flip ? "f" : ""}`, PLAYER_ART[ch], 84, { flip }) || playerSpriteProc(ch, seat, frame, flip);
}
export const swordSprite = (kind) => artCanvas("sw" + kind, "x_sword", kind ? 40 : 28, { pad: kind ? 12 : 0, glow: kind ? "rgba(255,210,90,.55)" : null }) || swordProc(kind);
export const daggerSprite = (kind) => (kind ? daggerProc(kind) : artCanvas("kn0", "x_arrow", 9) || daggerProc(kind));
export const orbSprite = (evo) => artCanvas("orb" + evo, "x_sword", evo ? 32 : 26, { pad: 10, glow: evo ? "rgba(255,215,110,.5)" : "rgba(120,190,255,.5)" }) || orbProc(evo);
const bellProc = () => make("pk4", 44, 44, (g) => {
  wash(g, 0, 0, 21, "rgba(120,220,255,.5)");
  g.fillStyle = "#b8862a"; g.strokeStyle = "#2a1a06"; g.lineWidth = 1.6;
  g.beginPath(); g.moveTo(-11, 9); g.quadraticCurveTo(-11, -12, 0, -12); g.quadraticCurveTo(11, -12, 11, 9); g.closePath(); g.fill(); g.stroke();
  g.fillRect(-13, 8, 26, 4); g.strokeRect(-13, 8, 26, 4); g.beginPath(); g.arc(0, -14, 3, 0, TAU); g.stroke();
  g.strokeStyle = "rgba(255,240,200,.7)"; g.beginPath(); g.moveTo(-5, -6); g.lineTo(-6, 4); g.stroke();
});
const itemSprite = (type) => type === 3 ? artCanvas("pk3", "x_talisman", 34, { pad: 8, glow: "rgba(255,215,90,.6)" }) : type === 4 ? bellProc() : artCanvas("pk5", "i_mp", 34, { pad: 8, glow: "rgba(255,120,60,.6)" });
export const pickupSprite = (type) => type >= 3 ? itemSprite(type) || pickupProc(type) : (type === 0 ? artCanvas("pk0", "i_hp", 36, { pad: 8, glow: "rgba(255,90,110,.4)" }) : type === 1 ? artCanvas("pk1", "e_chest", 46, { pad: 10, glow: "rgba(255,210,90,.55)" }) : artCanvas("pk2", "x_taiji", 34, { pad: 8, glow: "rgba(110,170,255,.5)" })) || pickupProc(type);

export const projSprite = (k) => (k === 8 ? artCanvas("pj8", "x_bloom", 38) : k === 10 ? artCanvas("pj10", "x_flame", 34, { pad: 8, glow: "rgba(120,255,170,.5)" }) : k === 11 ? artCanvas("pj11", "x_halo", 30) : k === 12 ? artCanvas("pj12", "x_slash", 100) : k === 4 ? artCanvas("pj4", "x_slash", 70) : k === 5 ? artCanvas("pj5", "x_sword", 34, { pad: 6, glow: "rgba(120,190,255,.45)" }) : k === 7 ? artCanvas("pj7", "x_talisman", 32, { pad: 5, glow: "rgba(255,200,80,.5)" }) : null);
for (const n of ["x_slash", "x_talisman", "x_taiji", "x_crack", "x_halo", "x_bloom", "x_dry", "x_mist", "x_flame", "x_sword"]) art(n);
// 區域：劍冢（插著的劍）和符陣（太極＋金圈）；0/1 是火符
export function drawZone(g, z, tm, i) {
  if (z.kind < 2) return drawFireZone(g, z, tm, i);
  if (z.kind >= 4) return drawInkZone(g, z, tm, i);
  const f = Math.max(0, Math.min(1, z.life / 3.2)), fade = Math.min(1, f * 5), r = z.r;
  g.save();
  if (z.kind === 2) {
    const gr = g.createRadialGradient(z.x, z.y, 0, z.x, z.y, r); gr.addColorStop(0, `rgba(150,170,190,${0.22 * fade})`); gr.addColorStop(1, "rgba(150,170,190,0)");
    g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.fill();
    g.strokeStyle = `rgba(60,80,100,${0.35 * fade})`; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.arc(z.x, z.y, r * 0.95, 0, TAU); g.stroke(); g.setLineDash([]);
    const sw = artCanvas("zsw", "x_sword", 38), rg = rngOf(i * 131 + 7);
    if (sw) for (let n = 0; n < 3; n++) { const a = rg() * TAU, rr = r * (0.25 + rg() * 0.6), px = z.x + Math.cos(a) * rr, py = z.y + Math.sin(a) * rr; g.save(); g.translate(px, py); g.rotate(Math.PI / 2 + (rg() - 0.5) * 0.5 + Math.sin(tm * 3 + n) * 0.03); g.globalAlpha = fade; g.drawImage(sw, -sw.u * 0.9, -sw.v / 2, sw.u, sw.v); g.restore(); }
  } else {
    const gr = g.createRadialGradient(z.x, z.y, r * 0.3, z.x, z.y, r); gr.addColorStop(0, `rgba(255,230,150,${0.16 * fade})`); gr.addColorStop(1, `rgba(255,200,80,${0.05 * fade})`);
    g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.fill();
    g.strokeStyle = `rgba(190,140,30,${0.7 * fade})`; g.lineWidth = 3; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.stroke();
    g.strokeStyle = `rgba(190,140,30,${0.35 * fade})`; g.lineWidth = 1.5; g.beginPath(); g.arc(z.x, z.y, r * 0.78, 0, TAU); g.stroke();
    const tj = art("x_taiji");
    if (tj) { g.save(); g.translate(z.x, z.y); g.rotate(tm * 0.5); g.globalAlpha = 0.32 * fade; g.drawImage(tj, -r * 0.62, -r * 0.62, r * 1.24, r * 1.24); g.restore(); }
    g.fillStyle = `rgba(60,140,80,${0.5 * fade})`; for (let n = 0; n < 4; n++) { const a = tm * 0.8 + n * 1.57, rr = r * (0.5 + 0.3 * Math.sin(tm * 2 + n)); g.beginPath(); g.arc(z.x + Math.cos(a) * rr, z.y + Math.sin(a) * rr, 3, 0, TAU); g.fill(); }
  }
  g.restore();
}
// 入定：腳下的太極
export function drawMed(g, x, y, tm) {
  const tj = art("x_taiji"), gr = g.createRadialGradient(x, y + 22, 0, x, y + 22, 70);
  gr.addColorStop(0, "rgba(255,220,120,.35)"); gr.addColorStop(1, "rgba(255,220,120,0)"); g.fillStyle = gr; g.beginPath(); g.arc(x, y + 22, 70, 0, TAU); g.fill();
  if (tj) { g.save(); g.translate(x, y + 22); g.scale(1, 0.4); g.rotate(tm * 0.9); g.globalAlpha = 0.55; g.drawImage(tj, -48, -48, 96, 96); g.restore(); }
}
// 一次性特效（劍氣斬／震地／鈴聲／連擊爆發）
export function drawFx(g, f) {
  const k = f.t / f.life, a = 1 - k;
  if (f.kind === "slash") {
    const im = art("x_slash"); if (!im) return;
    const h = f.R * 1.7 * (0.85 + 0.2 * k), w = (h * im.naturalWidth) / im.naturalHeight, off = f.R * 0.42;
    g.save(); g.translate(f.x + Math.cos(f.a) * off, f.y + Math.sin(f.a) * off); g.rotate(f.a); g.globalAlpha = Math.min(1, a * 1.6); g.drawImage(im, -w / 2, -h / 2, w, h); g.restore();
  } else if (f.kind === "quake") {
    const im = art("x_crack"), R = f.R * (0.35 + 0.75 * k);
    if (im) { g.save(); g.globalAlpha = 0.85 * a; g.drawImage(im, f.x - R * 1.15, f.y - R * 1.15, R * 2.3, R * 2.3); g.restore(); }
    g.strokeStyle = `rgba(90,70,40,${0.6 * a})`; g.lineWidth = 5 * a + 1; g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.stroke();
  } else if (f.kind === "bell") {
    const im = art("x_halo"), R = f.R * (0.25 + 0.85 * k);
    if (im) { g.save(); g.globalAlpha = 0.8 * a; g.drawImage(im, f.x - R, f.y - R, R * 2, R * 2); g.restore(); }
    g.strokeStyle = `rgba(200,150,40,${0.8 * a})`; g.lineWidth = 4 * a + 1; g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.stroke();
  } else if (f.kind === "drop") {                            // 劍雨／天劍：劍從天上落下
    const im = art("x_sword"), fall = Math.min(1, k / 0.35), R = f.R;
    if (k < 0.45 && im) { const yy = f.y - 200 * (1 - fall) - 4, w = 34 + R * 0.25, h = w * (im.naturalHeight / im.naturalWidth); g.save(); g.translate(f.x, yy); g.rotate(Math.PI / 2); g.globalAlpha = 0.95; g.drawImage(im, -w / 2, -h / 2, w, h); g.restore(); }
    if (k > 0.3) { const kk = (k - 0.3) / 0.7; g.strokeStyle = `rgba(60,70,90,${0.7 * (1 - kk)})`; g.lineWidth = 4 * (1 - kk) + 1; g.beginPath(); g.arc(f.x, f.y, R * (0.4 + 0.6 * kk), 0, TAU); g.stroke(); g.fillStyle = `rgba(170,190,215,${0.25 * (1 - kk)})`; g.beginPath(); g.arc(f.x, f.y, R * kk, 0, TAU); g.fill(); }
  } else if (f.kind === "ghost") {                           // 閃影：殘影
    g.save(); g.globalAlpha = 0.5 * a; g.fillStyle = "rgba(80,100,130,1)"; g.beginPath(); g.ellipse(f.x, f.y, 16 + 14 * k, 30, 0, 0, TAU); g.fill(); g.restore();
  } else if (f.kind === "brush") {                           // 驚鴻筆
    const im = art("x_dry"); if (!im) return;
    g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.globalAlpha = Math.min(1, a * 1.8); const h = 54 * (0.9 + 0.2 * k); g.drawImage(im, 0, -h / 2, f.R * (0.7 + 0.3 * Math.min(1, k * 3)), h); g.restore();
  } else if (f.kind === "boom") {                            // 爆炎
    const R = f.R * (0.3 + 0.8 * k);
    g.save(); g.globalCompositeOperation = "lighter"; const gr = g.createRadialGradient(f.x, f.y, 0, f.x, f.y, R); gr.addColorStop(0, `rgba(255,230,140,${0.8 * a})`); gr.addColorStop(0.5, `rgba(255,120,40,${0.5 * a})`); gr.addColorStop(1, "rgba(200,40,20,0)"); g.fillStyle = gr; g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.fill(); g.restore();
    g.strokeStyle = `rgba(90,30,15,${0.6 * a})`; g.lineWidth = 3; g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.stroke();
  } else if (f.kind === "burst") {
    const R = f.R * (0.2 + 0.85 * k);
    g.save(); g.globalCompositeOperation = "lighter"; g.strokeStyle = `rgba(255,215,110,${0.9 * a})`; g.lineWidth = 9 * a + 1; g.beginPath(); g.arc(f.x, f.y, R, 0, TAU); g.stroke(); g.restore();
    g.strokeStyle = `rgba(120,80,20,${0.5 * a})`; g.lineWidth = 2; g.beginPath(); g.arc(f.x, f.y, R * 0.96, 0, TAU); g.stroke();
  }
}

function drawInkZone(g, z, tm, i) {
  const f = Math.max(0, Math.min(1, z.life / 3.2)), fade = Math.min(1, f * 4), r = z.r;
  g.save();
  if (z.kind === 4) {                                        // 墨痕
    const gr = g.createRadialGradient(z.x, z.y, 0, z.x, z.y, r); gr.addColorStop(0, `rgba(18,16,14,${0.55 * fade})`); gr.addColorStop(0.7, `rgba(18,16,14,${0.3 * fade})`); gr.addColorStop(1, "rgba(18,16,14,0)");
    g.fillStyle = gr; g.beginPath(); g.ellipse(z.x, z.y, r, r * 0.7, 0, 0, TAU); g.fill();
  } else if (z.kind === 5) {                                 // 墨池
    const gr = g.createRadialGradient(z.x, z.y, 0, z.x, z.y, r); gr.addColorStop(0, `rgba(14,12,10,${0.6 * fade})`); gr.addColorStop(0.8, `rgba(14,12,10,${0.4 * fade})`); gr.addColorStop(1, "rgba(14,12,10,0)");
    g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.fill();
    g.strokeStyle = `rgba(14,12,10,${0.5 * fade})`; g.lineWidth = 2; for (let n = 0; n < 2; n++) { const k = ((tm * 0.6 + n * 0.5) % 1); g.globalAlpha = (1 - k) * fade; g.beginPath(); g.arc(z.x, z.y, r * (0.3 + 0.7 * k), 0, TAU); g.stroke(); }
  } else {                                                   // 毒霧
    const gr = g.createRadialGradient(z.x, z.y, 0, z.x, z.y, r); gr.addColorStop(0, `rgba(110,170,70,${0.4 * fade})`); gr.addColorStop(1, "rgba(110,170,70,0)");
    g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r, 0, TAU); g.fill();
    const im = art("x_mist");
    if (im) for (let n = 0; n < 3; n++) { const a = tm * 0.4 + n * 2.1 + i, rr = r * 0.35; g.globalAlpha = 0.5 * fade; g.drawImage(im, z.x + Math.cos(a) * rr - r * 0.55, z.y + Math.sin(a) * rr * 0.6 - r * 0.45, r * 1.1, r * 0.9); }
  }
  g.restore();
}
export function drawFireAura(g, x, y, R, tm) {
  const gr = g.createRadialGradient(x, y + 10, R * 0.2, x, y + 10, R);
  gr.addColorStop(0, "rgba(255,140,50,.0)"); gr.addColorStop(0.7, `rgba(255,120,40,${0.22 + 0.06 * Math.sin(tm * 9)})`); gr.addColorStop(1, "rgba(200,40,20,.0)");
  g.fillStyle = gr; g.beginPath(); g.arc(x, y + 10, R, 0, TAU); g.fill();
  const im = art("x_flame");
  if (im) for (let n = 0; n < 8; n++) { const a = tm * 1.2 + (n * TAU) / 8, h = 26 + 8 * Math.sin(tm * 8 + n); g.drawImage(im, x + Math.cos(a) * R * 0.78 - h * 0.23, y + 10 + Math.sin(a) * R * 0.5 - h, h * 0.46, h); }
}
// 劍盾：繞著自己轉的小劍
export function drawShield(g, x, y, n, tm) {
  const im = art("x_sword"); if (!im || !n) return;
  for (let k = 0; k < n; k++) { const a = tm * 2.2 + (k * TAU) / n; g.save(); g.translate(x + Math.cos(a) * 36, y - 6 + Math.sin(a) * 18); g.rotate(a + Math.PI / 2); g.globalAlpha = 0.9; g.drawImage(im, -11, -5.5, 22, 11); g.restore(); }
}
