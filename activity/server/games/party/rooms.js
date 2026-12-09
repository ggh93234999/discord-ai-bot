// 派對遊戲的房間：一個 Discord Activity instance = 一個房間。大廳坐下的人就是玩家，其他人旁觀；
// 開局後斷線的人由電腦代打（p.off），用同一個身分重連會接回來。
import { identify, out, botName } from "./common.js";

export class Rooms {
  constructor(tag, { max, init }) { this.tag = tag; this.max = max; this.init = init; this.map = new Map(); }
  get(id) {
    if (!this.map.has(id)) this.map.set(id, { id, tag: this.tag, clients: new Set(), players: [], phase: "lobby", emptySince: null, ...this.init() });
    return this.map.get(id);
  }
  humans(r) { return r.players.filter((p) => !p.bot); }
  join(ws, m) {
    const T = this.tag;
    if (ws[T]) return null;
    identify(ws, m, T);
    const r = this.get(String(m.room || "default").slice(0, 80));
    ws[T] = r; r.clients.add(ws); r.emptySince = null;
    const p = r.players.find((x) => !x.bot && x.key === ws[T + "Key"]);
    if (p) { if (p.ws && p.ws !== ws) out(p.ws, T, { a: "kicked" }); p.ws = ws; p.off = false; if (ws[T + "Name"]) p.name = ws[T + "Name"]; }
    else if (r.phase === "lobby" && this.humans(r).length < this.max) this.seat(r, ws);
    return r;
  }
  seat(r, ws) {
    const T = this.tag, n = this.humans(r).length + 1;
    r.players.push({ key: ws[T + "Key"], ws, name: ws[T + "Name"] || `玩家${n}`, bot: false, off: false });
  }
  me(r, ws) { return r.players.find((p) => p.ws === ws && !p.bot) || null; }
  sit(r, ws) { if (r.phase === "lobby" && !this.me(r, ws) && this.humans(r).length < this.max) this.seat(r, ws); }
  stand(r, ws) { if (r.phase === "lobby") r.players = r.players.filter((p) => p.ws !== ws || p.bot); }
  close(ws) {
    const r = ws[this.tag];
    if (!r) return null;
    r.clients.delete(ws);
    const p = r.players.find((x) => x.ws === ws && !x.bot);
    if (p) { if (r.phase === "lobby") r.players = r.players.filter((x) => x !== p); else p.off = true; }
    if (r.clients.size === 0) r.emptySince = Date.now();
    return r;
  }
  fillBots(r, n, extra = () => ({})) {
    const used = new Set(r.players.map((p) => p.name));
    while (r.players.length < n) { const name = botName(used); used.add(name); r.players.push({ key: "bot:" + name, ws: null, name, bot: true, off: false, ...extra() }); }
  }
  dropBots(r) { r.players = r.players.filter((p) => !p.bot && (p.ws && p.ws.readyState === 1)); for (const p of r.players) p.off = false; }
  sweep(onEach) {
    for (const [id, r] of this.map) {
      if (r.clients.size === 0 && r.emptySince && Date.now() - r.emptySince > 10 * 60 * 1000) { this.map.delete(id); continue; }
      try { onEach(r); } catch (e) { console.log(this.tag + " 錯誤", e && e.stack); }
    }
  }
}
export const auto = (p) => p.bot || p.off;
