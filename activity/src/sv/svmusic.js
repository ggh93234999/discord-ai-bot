// 水墨倖存者：程式作曲的背景音樂（五聲音階，WebAudio 即時合成，沒有音檔）。
// 樂器：古箏（撥弦）、笛（顫音長音）、二胡風低音、太鼓、鑼、木魚。
// getCtx() 回傳 AudioContext，getOut() 回傳要接的 GainNode，muted() 回傳是否靜音。
export function makeMusic(getCtx, getOut, muted) {
  let timer = null, mode = null, step = 0, nextT = 0, bar = 0, vol = 1;
  const PENT = { major: [0, 2, 4, 7, 9], minor: [0, 3, 5, 7, 10] };
  const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const deg = (tonic, sc, d) => tonic + sc[((d % 5) + 5) % 5] + 12 * Math.floor(d / 5);
  const noiseBuf = (c) => { if (!noiseBuf.b) { const n = c.sampleRate * 1, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; noiseBuf.b = b; } return noiseBuf.b; };

  // 古箏：兩條略微失諧的鋸齒波＋低通掃頻＋起音瞬間一點上滑
  function pluck(c, out, f, t, dur, v) {
    const g = c.createGain(), lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 2;
    lp.frequency.setValueAtTime(Math.min(7000, f * 9), t); lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 1.6), t + dur * 0.7);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const dt of [-4, 4]) { const o = c.createOscillator(); o.type = "sawtooth"; o.detune.value = dt; o.frequency.setValueAtTime(f * 1.012, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05); o.connect(lp); o.start(t); o.stop(t + dur + 0.05); }
    lp.connect(g); g.connect(out);
  }
  // 笛：正弦＋弱三倍頻＋氣音，慢起音、顫音
  function flute(c, out, f, t, dur, v) {
    const g = c.createGain(), o = c.createOscillator(), o2 = c.createOscillator(), g2 = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = "sine"; o.frequency.value = f; o2.type = "sine"; o2.frequency.value = f * 3; g2.gain.value = 0.12;
    lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.012, t + Math.min(0.4, dur * 0.6)); lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.07); g.gain.setValueAtTime(v * 0.9, t + Math.max(0.08, dur - 0.12)); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(g); o2.connect(g2); g2.connect(g);
    const nz = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain(); nz.buffer = noiseBuf(c); nz.loop = true; bp.type = "bandpass"; bp.frequency.value = f * 2; bp.Q.value = 3; ng.gain.value = v * 0.18;
    nz.connect(bp); bp.connect(ng); ng.connect(g); g.connect(out);
    for (const n of [o, o2, lfo, nz]) { n.start(t); n.stop(t + dur + 0.05); }
  }
  // 二胡風低音：鋸齒波過低通＋慢顫音
  function drone(c, out, f, t, dur, v) {
    const g = c.createGain(), lp = c.createBiquadFilter(), o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain();
    lp.type = "lowpass"; lp.frequency.value = 700; o.type = "sawtooth"; o.frequency.value = f; lfo.frequency.value = 4.6; lg.gain.value = f * 0.008; lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.35); g.gain.setValueAtTime(v, t + dur - 0.4); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(lp); lp.connect(g); g.connect(out); o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  }
  function taiko(c, out, t, v, pitch = 1) {
    const o = c.createOscillator(), g = c.createGain(); o.type = "sine"; o.frequency.setValueAtTime(150 * pitch, t); o.frequency.exponentialRampToValueAtTime(48 * pitch, t + 0.18);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.45);
    const nz = c.createBufferSource(), lp = c.createBiquadFilter(), ng = c.createGain(); nz.buffer = noiseBuf(c); lp.type = "lowpass"; lp.frequency.value = 900; ng.gain.setValueAtTime(v * 0.5, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    nz.connect(lp); lp.connect(ng); ng.connect(out); nz.start(t); nz.stop(t + 0.1);
  }
  function gong(c, out, t, v) {
    const g = c.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2); g.connect(out);
    for (const [r, a] of [[1, 1], [1.47, 0.5], [2.09, 0.35], [2.56, 0.25], [3.41, 0.12]]) { const o = c.createOscillator(), og = c.createGain(); o.type = "sine"; o.frequency.value = 196 * r; og.gain.value = a; o.connect(og); og.connect(g); o.start(t); o.stop(t + 3.3); }
  }
  function wood(c, out, t, v) {
    const o = c.createOscillator(), g = c.createGain(); o.type = "square"; o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(600, t + 0.04);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.08);
  }

  let rvb = null;
  function reverb(c, out) { if (rvb && rvb.c === c) return rvb.cv; const len = c.sampleRate * 3, b = c.createBuffer(2, len, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); } const cv = c.createConvolver(); cv.buffer = b; cv.connect(out); rvb = { c, cv }; return cv; }
  function bell(c, out, f, t, dur, v) { const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); g.connect(out); for (const [r, a] of [[1, 1], [2.76, 0.4], [5.4, 0.2]]) { const o = c.createOscillator(), og = c.createGain(); o.type = "sine"; o.frequency.value = f * r; og.gain.value = a; o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05); } }
  function pad(c, out, f, t, dur, v) { const g = c.createGain(), lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + dur * 0.4); g.gain.linearRampToValueAtTime(0.0001, t + dur); for (const dt of [-7, 0, 7]) { const o = c.createOscillator(); o.type = "sawtooth"; o.detune.value = dt; o.frequency.value = f; o.connect(lp); o.start(t); o.stop(t + dur + 0.05); } lp.connect(g); g.connect(out); }
  const HI = [0, 2, 3, 7, 8];

  // ------------------------------------------------------------ 樂譜（step = 八分音符；一段 64 步＝8 小節）
  const THEMES = {
    calm: { // 水墨：日式音階、長音笛、鈴、殘響（16 分音符網格，128 步）
      g16: true, bpm: 66, tonic: 62, sc: HI, wet: 0.8,
      mel: [[0, 4, 6], [8, 5, 4], [12, 3, 4], [16, 4, 8], [28, 2, 4], [32, 3, 8], [40, 1, 4], [44, 0, 4], [48, 2, 12], [64, 5, 6], [72, 4, 4], [76, 3, 4], [80, 2, 8], [88, 3, 4], [92, 1, 4], [96, 0, 16], [112, 2, 8], [120, 0, 8]],
      roots: [0, 0, -2, -2, 1, 1, 0, 0], arp: [0, 2, 3, 2, 4, 2],
    },
    boss: {
      bpm: 126, tonic: 57, sc: PENT.minor,
      mel: [[0, 8, 2], [2, 8, 1], [3, 9, 1], [4, 10, 4], [8, 9, 2], [10, 8, 2], [12, 7, 4], [16, 8, 2], [18, 8, 1], [19, 7, 1], [20, 6, 4], [24, 7, 2], [26, 8, 2], [28, 9, 4], [32, 10, 3], [35, 9, 1], [36, 8, 2], [38, 7, 2], [40, 8, 4], [44, 6, 4], [48, 5, 2], [50, 6, 2], [52, 7, 2], [54, 8, 2], [56, 9, 4], [60, 10, 4]],
      roots: [0, 0, -1, 3, 0, 0, -1, 3], pat: [0, 2, 4, 2, 0, 2, 4, 2], pv: 0.11, mv: 0.15, drone: true,
      perc(c, out, s, b) { if (s % 4 === 0) taiko(c, out, b, 0.4, 0.85); else if (s % 2 === 0) taiko(c, out, b, 0.16, 1.5); if (s === 0 && bar % 4 === 0) gong(c, out, b, 0.2); if (s === 62) taiko(c, out, b, 0.35, 1.2); },
    },
  };

  function schedule() {
    const c = getCtx(); if (!c || !mode) return;
    const out = getOut(), T = THEMES[mode], sdur = 60 / T.bpm / (T.g16 ? 4 : 2);
    if (T.g16) {
      const rv = reverb(c, out);
      while (nextT < c.currentTime + 0.4) {
        if (nextT < c.currentTime - 0.1) nextT = c.currentTime + 0.05;
        const s = step % 128, b = nextT, root = T.roots[s >> 4];
        if (!muted()) {
          const o = c.createGain(); o.gain.value = vol; o.connect(out); const send = c.createGain(); send.gain.value = T.wet; o.connect(send); send.connect(rv);
          if (s % 4 === 0) pluck(c, o, midi(deg(T.tonic, T.sc, root + T.arp[(s / 4) % T.arp.length])), b, sdur * 5, 0.075);
          if (s % 16 === 0) pad(c, o, midi(deg(T.tonic - 12, T.sc, root)), b, sdur * 16, 0.035);
          for (const [st, dg, len] of T.mel) if (st === s) flute(c, o, midi(deg(T.tonic, T.sc, dg)), b, Math.max(0.2, len * sdur * 0.95), 0.15);
          if (s === 0) taiko(c, o, b, 0.2, 0.7);
          if (s === 0 && bar % 2 === 0) gong(c, o, b, 0.12);
          if (s % 32 === 24) bell(c, o, midi(deg(79, HI, [0, 3, 2, 1][(s >> 5) % 4])), b, 2.5, 0.05);
          setTimeout(() => { try { o.disconnect(); send.disconnect(); } catch {} }, 6000);
        }
        if (s === 127) bar++;
        step++; nextT += sdur;
      }
      return;
    }
    while (nextT < c.currentTime + 0.35) {
      if (nextT < c.currentTime - 0.1) nextT = c.currentTime + 0.05;
      const s = step % 64, b = nextT, barNo = Math.floor(s / 8), within = s % 8;
      if (!muted()) {
        const o = c.createGain(); o.gain.value = vol; o.connect(out);
        const root = T.roots[barNo], d = root + T.pat[within];
        pluck(c, o, midi(deg(T.tonic, T.sc, d)), b, sdur * 3.2, T.pv);
        if (within === 0 && T.drone) drone(c, o, midi(deg(T.tonic - 12, T.sc, root)), b, sdur * 8, 0.05);
        for (const [st, dg, len] of T.mel) if (st === s) flute(c, o, midi(deg(T.tonic, T.sc, dg)), b, Math.max(0.2, len * sdur * 0.95), T.mv);
        T.perc(c, o, s, b);
        setTimeout(() => { try { o.disconnect(); } catch {} }, 5000);
      }
      if (s === 63) bar++;
      step++; nextT += sdur;
    }
  }
  function play(m) {
    const c = getCtx(); if (!c || mode === m) return;
    mode = m; step = 0; bar = 0; nextT = c.currentTime + 0.1;
    if (!timer) timer = setInterval(schedule, 90);
  }
  function stop() { mode = null; if (timer) { clearInterval(timer); timer = null; } }
  // 結算短曲：勝利＝上行五聲音階，失敗＝緩慢下行
  function jingle(kind) {
    const c = getCtx(); if (!c || muted()) return;
    const o = c.createGain(); o.gain.value = vol; o.connect(getOut()); const t0 = c.currentTime + 0.05, sc = PENT.major;
    if (kind === "win") { [0, 2, 4, 5, 7, 9, 10].forEach((d, i) => pluck(c, o, midi(deg(62, sc, d)), t0 + i * 0.16, 1.6, 0.14)); [5, 7, 9].forEach((d) => flute(c, o, midi(deg(62, sc, d)), t0 + 1.2, 2.6, 0.14)); taiko(c, o, t0, 0.35); gong(c, o, t0 + 1.2, 0.2); }
    else { [9, 8, 6, 5, 3, 1, 0].forEach((d, i) => pluck(c, o, midi(deg(57, PENT.minor, d - 5)), t0 + i * 0.32, 2.2, 0.13)); flute(c, o, midi(deg(57, PENT.minor, 3)), t0 + 0.2, 3.5, 0.13); gong(c, o, t0, 0.22); taiko(c, o, t0 + 1.4, 0.2, 0.7); }
    setTimeout(() => { try { o.disconnect(); } catch {} }, 8000);
  }
  return { play, stop, jingle, mode: () => mode, setVolume: (v) => { vol = v; } };
}
