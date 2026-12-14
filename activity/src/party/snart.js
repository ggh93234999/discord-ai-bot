// 水墨警長的貨物圖示（水墨 PNG）。畫面和規則說明共用，文字裡的貨物符號一律換成同一組圖
export const ART = {};
for (const [pth, url] of Object.entries(import.meta.glob("../sn-art/*.png", { eager: true, query: "?url", import: "default" }))) ART[pth.split("/").pop().slice(0, -4)] = url;
const KEY = { "🌿": "apple", "🍵": "cheese", "🍑": "bread", "🦢": "chicken", "🩸": "pepper", "🚩": "mead", "📜": "silk", "🗡": "crossbow" };
const NAME = { apple: "靈草", cheese: "靈茶", bread: "靈果", chicken: "靈禽", pepper: "血丹", mead: "魂幡", silk: "禁術玉簡", crossbow: "魔劍" };
export const gimg = (k) => (ART[k] ? `<img class="gi" src="${ART[k]}" alt="${NAME[k]}">` : "");
// 把已經 escape 過的文字裡的貨物符號換成圖示
export const iconize = (s) => String(s).replace(/🌿|🍵|🍑|🦢|🩸|🚩|📜|🗡\uFE0F?/g, (m) => gimg(KEY[m.replace("\uFE0F", "")]) || m);
