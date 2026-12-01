// 技能／被動圖示（AI 繪製，src/sv/icons/w_<武器id>.webp、p_<被動id>.webp）；缺圖就退回文字徽章。
const U = {};
for (const [p, url] of Object.entries(import.meta.glob("./icons/*.webp", { eager: true, query: "?url", import: "default" }))) U[p.split("/").pop().slice(0, -5)] = url;
export const hasIcon = (key) => !!U[key];
export const iconImg = (key, label = "", cls = "gi") =>
  U[key] ? `<img class="${cls}" src="${U[key]}" alt="${label}" draggable="false">` : `<span class="${cls} gi-f">${label.slice(0, 1)}</span>`;
export const wIcon = (id, label) => iconImg("w_" + id, label);
export const pIcon = (id, label) => iconImg("p_" + id, label);
