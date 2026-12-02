// 水墨倖存者：簡單的合成音效（WebAudio，沒有音檔）。每種音效有節流，怪多的時候不會變成一團噪音。
import { makeMusic } from "./svmusic.js";
let ac = null, master = null, sfxG = null, musG = null, muted = false, vol = { m: 0.8, s: 1 };
try { muted = localStorage.getItem("sv_mute") === "1"; const v = JSON.parse(localStorage.getItem("sv_vol") || "null"); if (v) vol = { m: +v.m, s: +v.s }; } catch {}
const last = {};
function ctx() {
  if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.32; master.connect(ac.destination); sfxG = ac.createGain(); sfxG.gain.value = vol.s; sfxG.connect(master); musG = ac.createGain(); musG.gain.value = vol.m; musG.connect(master); } catch { return null; } }
  if (ac.state === "suspended") ac.resume().catch(() => {});
  return ac;
}
const ok = (k, ms) => { const n = performance.now(); if (n - (last[k] || 0) < ms) return false; last[k] = n; return !muted; };
function tone(f, d, type = "sine", v = 0.2, to = 0, delay = 0) {
  const c = ctx(); if (!c) return;
  const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(sfxG); o.start(t); o.stop(t + d + 0.02);
}
function noise(d, v = 0.15, freq = 1800, delay = 0) {
  const c = ctx(); if (!c) return;
  const n = Math.floor(c.sampleRate * d), buf = c.createBuffer(1, n, c.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + delay;
  s.buffer = buf; f.type = "lowpass"; f.frequency.value = freq; g.gain.value = v;
  s.connect(f); f.connect(g); g.connect(sfxG); s.start(t);
}
let want = null;                                 // 目前「應該」播的曲子；靜音時記著，取消靜音再接著播
const music = makeMusic(() => ctx(), () => musG, () => muted || vol.m <= 0);
export const sfx = {
  // 武器類音效
  sword() { if (ok("sword", 60)) { noise(0.12, 0.09, 5200); tone(1400, 0.1, "triangle", 0.04, 700); } },
  ink() { if (ok("ink", 80)) { noise(0.18, 0.09, 1100); tone(320, 0.16, "sine", 0.08, 160); } },
  fire() { if (ok("fire", 90)) { noise(0.3, 0.14, 1500); tone(180, 0.3, "sawtooth", 0.06, 90); } },
  dart() { if (ok("dart", 50)) { tone(2200, 0.05, "square", 0.03, 1500); } },
  reroll() { if (ok("rr", 80)) { tone(500, 0.08, "triangle", 0.1, 800); tone(800, 0.08, "triangle", 0.1, 500, 0.08); } },
  ban() { if (ok("ban", 80)) { noise(0.12, 0.12, 800); tone(140, 0.2, "sawtooth", 0.1, 70); } },
  skip() { if (ok("skip", 80)) tone(400, 0.1, "sine", 0.08, 250); },
  music(m) { want = m; if (muted) { music.stop(); return; } music.play(m); },
  bossAlive(v) { if (!want) return; want = v ? "boss" : "calm"; if (muted) return; if (music.mode() !== want) music.play(want); },
  stopMusic() { want = null; music.stop(); },
  jingle(k) { want = null; music.stop(); music.jingle(k); },
  hit() { if (ok("hit", 45)) noise(0.05, 0.07, 2600); },
  kill() { if (ok("kill", 35)) tone(240, 0.07, "triangle", 0.07, 110); },
  gem() { if (ok("gem", 55)) tone(1100 + Math.random() * 300, 0.06, "sine", 0.05); },
  hurt() { if (ok("hurt", 150)) { tone(170, 0.18, "sawtooth", 0.14, 70); noise(0.1, 0.12, 900); } },
  level() { if (ok("level", 200)) [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, "triangle", 0.12, 0, i * 0.07)); },
  thunder() { if (ok("thunder", 120)) { noise(0.35, 0.22, 700); tone(70, 0.3, "sine", 0.2, 40); } },
  boss() { if (ok("boss", 500)) { tone(62, 1.1, "sawtooth", 0.2, 38); noise(0.6, 0.18, 500); } },
  chest() { if (ok("chest", 200)) [660, 880, 1320].forEach((f, i) => tone(f, 0.22, "sine", 0.12, 0, i * 0.08)); },
  evolve() { if (ok("evolve", 400)) [392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, "triangle", 0.13, 0, i * 0.08)); },
  heal() { if (ok("heal", 200)) { tone(520, 0.2, "sine", 0.1, 780); } },
  down() { if (ok("down", 300)) tone(300, 0.6, "sawtooth", 0.14, 90); },
  revive() { if (ok("rev", 300)) [440, 660, 880].forEach((f, i) => tone(f, 0.2, "sine", 0.1, 0, i * 0.07)); },
  swarm() { if (ok("swarm", 600)) { tone(110, 0.7, "square", 0.1, 160); tone(113, 0.7, "square", 0.1, 163); } },
  setMuted(v) { muted = !!v; if (muted) music.stop(); else if (want) { ctx(); music.play(want); } try { localStorage.setItem("sv_mute", v ? "1" : "0"); } catch {} },
  isMuted: () => muted,
  getVol: () => ({ ...vol }),
  setVol(v) { vol = { ...vol, ...v }; if (musG) musG.gain.value = vol.m; if (sfxG) sfxG.gain.value = vol.s; try { localStorage.setItem("sv_vol", JSON.stringify(vol)); } catch {} },
  unlock() { ctx(); },
};
