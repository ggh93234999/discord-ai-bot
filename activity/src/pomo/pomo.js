// 潑墨江山（2～6 人，黑墨隊對朱砂隊，人不夠補電腦）：伺服器算勝負，這裡畫 3D 筆墨畫面、收輸入、介面和音效。
// 連線：JSON（t:"pm"）＋二進位塗地資料（7 = 這一個 tick 變動的格子，8 = 整張地圖）。格式見 server/games/pomo/room.js。
// 畫法：場景先畫成「墨色濃淡／朱紅／物件編號」三個通道，後製再從深度與編號描墨線、鋪宣紙（筆紋跟著世界座標走）。
import * as THREE from "three";
import "./pomo.css";
import { wsUrl } from "../gomoku.js";
import { A, TS, TPU, BASE_R, MAXTEAM, DEFS, DEF_KEYS, PICK_NAMES, PICK_DESC, F, buildMap, MAPS, MAP_KEYS, TEAM_NAMES, TEAM_SHORT, TEAM_WIN, TEAM_CSS } from "../../shared/pmdata.js";

const T = THREE;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rand = (a, b) => a + Math.random() * (b - a);
let M = buildMap("valley", 2), solids = M.solids;

// ════════ 著色器 ════════
const NOISE = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);}`;
const VS = `
uniform float uId; uniform float uInstId; uniform float uWave;
attribute float aId;
varying vec3 vN; varying vec3 vW; varying float vId;
void main(){
  mat4 m = modelMatrix; float id = aId > .5 ? aId : uId;
  #ifdef USE_INSTANCING
    m = m * instanceMatrix;
    id = mod(uId + float(gl_InstanceID) * 37. * uInstId, 253.) + 1.;
  #endif
  vec3 pos = position;
  pos.z += sin(pos.x * 3. + uWave) * .12 * uv.x;
  vec4 wp = m * vec4(pos, 1.);
  vW = wp.xyz; vN = normalize(mat3(m) * normal); vId = id;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FS = `
uniform float uTone, uAccent, uAccent2, uStroke, uFade; uniform vec3 uLight;
varying vec3 vN; varying vec3 vW; varying float vId;
${NOISE}
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float shade = 1. - (dot(N, uLight) * .5 + .5);
  vec3 a = abs(N);
  vec2 p = a.y > max(a.x, a.z) ? vW.xz : (a.x > a.z ? vW.zy : vW.xy);
  vec2 q = vec2(p.x * .7 + p.y * .7, -p.x * .7 + p.y * .7);
  float streak = noise(vec2(q.x * .8, q.y * 9.));
  float grain = noise(p * 3.7);
  float v = uTone * (.68 + .32 * shade) + shade * .2 * uStroke;
  v += (streak - .5) * .34 * uStroke * (.35 + uTone);
  float lv = v * 3.2 + (grain - .5) * .55;
  v = (floor(lv) + smoothstep(.3, .7, fract(lv))) / 3.2;
  v = clamp(v * uFade, 0., 1.);
  float sk = (.82 + .18 * streak) * uFade;
  gl_FragColor = vec4(v, uAccent * sk, uAccent2 * sk, vId / 255.);
}`;
const GROUND_FS = `
uniform sampler2D uPaint; uniform float uA; uniform vec3 uSh[10]; uniform float uLite; uniform float uShN;
varying vec3 vN; varying vec3 vW; varying float vId;
${NOISE}
void main(){
  vec2 p = vW.xz;
  vec2 q = vec2(p.x * .7 + p.y * .7, -p.x * .7 + p.y * .7);
  float grain = noise(p * 3.7);
  float pool = 0., st = 0.;
  if (uLite < .5) {          // 省效能時不畫地上的淡墨塊和刷痕
    pool = smoothstep(.64, .82, noise(p * .045) + noise(p * .13) * .25);
    st = smoothstep(.74, .92, noise(vec2(q.x * .45, q.y * 5.5)));
  }
  float v = .02 + pool * .16 + st * .12 * (1. - pool);
  float inside = step(abs(p.x), uA) * step(abs(p.y), uA);
  if (inside < .5) { if (uLite < .5) v += .06 + noise(p * .3) * .08; else v += .1; }
  float acc = 0., acc2 = 0.; float id = vId;
  if (inside > .5) {
    vec2 j = vec2((grain - .5) * .012);
    float e = (grain - .5) * .32, sweep = fract(grain * 7.13);
    if (uLite < .5) { j = (vec2(noise(p * 1.7), noise(p * 1.7 + 9.3)) - .5) * .022; e = (noise(p * 2.3) - .5) * .32; sweep = noise(vec2(q.x * 1.1, q.y * 7.)); }
    vec4 pt = texture2D(uPaint, (p + uA) / (2. * uA) + j);
    float bk = smoothstep(.46, .54, pt.r + e);
    float rd = smoothstep(.46, .54, pt.g + e);
    float bl = smoothstep(.46, .54, pt.b + e);
    v = mix(v, .72 + (sweep - .5) * .34 + (grain - .5) * .12, bk);
    acc = rd * (.78 + .22 * sweep);
    acc2 = bl * (.78 + .22 * sweep);
    v = mix(v, .06 + (sweep - .5) * .06, max(rd, bl));
    if (bk > .5) id = 250.; else if (rd > .5) id = 251.; else if (bl > .5) id = 252.;
  }
  for (int i = 0; i < 10; i++) {
    if (float(i) >= uShN) break;           // 只算有用到的影子
    float d = length(p - uSh[i].xy);
    float s = (1. - smoothstep(uSh[i].z * .55, uSh[i].z, d)) * step(.01, uSh[i].z);
    v = max(v, v + s * .28); acc *= 1. - s * .25; acc2 *= 1. - s * .25;
  }
  float lv = v * 3.2 + (grain - .5) * .5;
  v = (floor(lv) + smoothstep(.3, .7, fract(lv))) / 3.2;
  gl_FragColor = vec4(clamp(v, 0., 1.), acc, acc2, id / 255.);
}`;
const POST_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const POST_FS = `
uniform sampler2D tC; uniform sampler2D tD; uniform vec2 uRes; uniform float uBoil, uNear, uFar, uTime, uPx, uTaps;
varying vec2 vUv;
${NOISE}
float lin(float d){ float z = d * 2. - 1.; return 2. * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
void main(){
  vec2 px = 1. / uRes; vec2 frag = vUv * uRes;
  vec2 wob = vec2(noise(frag * .03 / uPx + uBoil * 17.1), noise(frag * .03 / uPx + 31.7 + uBoil * 13.3)) - .5;
  vec2 uv = vUv + wob * 2.4 * uPx * px;
  vec4 c = texture2D(tC, uv);
  float d = lin(texture2D(tD, uv).r);
  float w = mix(2.5, .9, smoothstep(14., 70., d)) * uPx;
  float e = 0., ep = 0.;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= uTaps) break;          // 省效能時只取 4 個方向描邊
    float ang = float(i) * 6.2832 / uTaps + .3927 * (8. - uTaps) / 4.;
    vec2 o = vec2(cos(ang), sin(ang)) * w * px;
    vec4 cn = texture2D(tC, uv + o);
    float dn = lin(texture2D(tD, uv + o).r);
    e = max(e, smoothstep(.025, .07, abs(dn - d) / d));
    float idd = step(.5 / 255., abs(cn.a - c.a));
    bool paintEdge = (c.a > 249.5 / 255. || cn.a > 249.5 / 255.) && abs(dn - d) / d < .02;
    if (paintEdge) ep = max(ep, idd); else e = max(e, idd);
  }
  bool lite = uTaps < 5.;     // 省效能：紙紋、霧氣少算幾層
  float br = noise(frag * .045 / uPx + uBoil * 5.3);
  e *= .35 + .65 * smoothstep(.12, .42, br);
  ep *= .55 * smoothstep(.3, .6, lite ? fract(br * 3.7) : noise(frag * .06 / uPx + uBoil * 3.1));
  vec3 paper = vec3(.937, .910, .847);
  float fib = .5;
  if (!lite) fib = noise(frag * vec2(.9, .07) / uPx) * .5 + noise(frag * .22 / uPx) * .5;
  paper *= .962 + .055 * fib;
  vec3 ink = vec3(.115, .108, .098);
  bool bg = c.a < .5 / 255.;
  vec3 col = mix(paper, ink, bg ? 0. : c.r * .95);
  col = mix(col, vec3(.72, .16, .12), bg ? 0. : c.g * .92);
  col = mix(col, vec3(.15, .35, .49), bg ? 0. : c.b * .92);
  float fog = smoothstep(40., 80., d);
  float mist = .5;
  if (!lite) mist = noise(vec2(frag.x * .004 / uPx + uTime * .03, d * .09));
  fog = clamp(fog + (mist - .5) * .35 * smoothstep(26., 60., d), 0., 1.);
  if (bg) fog = 1.;
  col = mix(col, paper, fog);
  col = mix(col, ink, max(e, ep) * (1. - fog) * .9);
  vec2 vv = vUv - .5; col *= 1. - dot(vv, vv) * .36;
  gl_FragColor = vec4(col, 1.);
}`;

export function mountPomo(root, { env, back }) {
  root.innerHTML = `
  <div class="pm">
    <canvas class="pm-gl"></canvas>
    <div class="tags"></div>
    <div class="hud" hidden>
      <div class="top"><div class="clock">2:00</div><div class="terr"></div><div class="pct"></div></div>
      <canvas class="mini" width="128" height="128" aria-label="小地圖"></canvas>
      <div class="feed"></div>
      <div class="mine">
        <div class="status"><div class="bar hp"><span>血</span><i class="hpb"></i></div><div class="bar ink"><span>墨</span><i class="inkb"></i></div></div>
        <div class="acts">
          <button class="act big bP" type="button"><span>潑</span><small><i class="mb l"></i>左鍵・J</small></button>
          <button class="act ult bU" type="button"><b class="ultf"></b><span class="ultName">山水</span><small>必殺・E／L</small></button>
          <button class="act bS" type="button"><span>掃</span><small><i class="mb r"></i>右鍵・K／Q</small></button>
        </div>
      </div>
      <div class="watch" hidden></div>
      <button class="mute" type="button">聲音：開</button>
      <button class="view" type="button" title="切換視角（V），滾輪拉近拉遠">視角：近景</button>
      <button class="qual" type="button" title="畫質越低越順；自動會依幀率調整">畫質：自動</button>
    </div>
    <div class="announce"></div>
    <div class="stick"><i></i></div>
    <div class="veil lobby" hidden>
      <div class="sheet lsheet">
        <div><h1 class="title">潑墨江山<span class="seal" aria-hidden="true">筆戰</span></h1><p class="sub">黑墨、朱砂、青黛各據一方，把山谷塗成自己的顏色，兩分鐘後誰的地盤大誰贏。人不夠電腦補。</p></div>
        <div>
          <div class="teams"></div>
          <div class="picks"></div>
          <div class="detail"></div>
          <div class="opts">
            <div class="seg tm"><span>隊伍</span><button type="button" data-v="2">兩隊</button><button type="button" data-v="3">三隊</button></div>
            <div class="seg mp"><span>地圖</span></div>
          </div>
          <p class="keys mapd"></p>
          <div class="opts">
            <div class="seg sz"><span>每隊</span><button type="button" data-v="1">1 人</button><button type="button" data-v="2">2 人</button><button type="button" data-v="3">3 人</button></div>
            <div class="seg df"><span>電腦</span><button type="button" data-v="0">新手</button><button type="button" data-v="1">普通</button><button type="button" data-v="2">高手</button></div>
            <button class="btn start" type="button">開戰</button>
          </div>
          <p class="keys lnote"></p>
          <p class="keys"><b>WASD</b> 移動，邊走邊畫。<b>滑鼠左鍵（或 J）</b> 主招，可以按住；<b>滑鼠右鍵（或 K、Q）</b> 技能；<b>E（或 L）</b> 必殺，集滿才能放。<b>V</b> 換視角、滾輪拉近拉遠。站在自己的顏色上走得快、回墨回血，踩到對方的顏色會變慢。各隊<b>出生點</b>（白圈加一圈小木樁圍起來的地方）永遠是那隊的顏色，塗不掉，不用去清。手機：左邊按住拖曳移動，右下按鈕出招。</p>
        </div>
      </div>
    </div>
    <div class="veil result" hidden>
      <div class="sheet">
        <h2 class="rTitle">黑墨勝</h2>
        <div class="rbar"></div>
        <div class="rpct"></div>
        <div class="tbl"><table class="rTable"></table></div>
        <div class="rbtns"><button class="btn again" type="button">再來一局</button></div>
      </div>
    </div>
    <div class="conn" hidden>連線中…</div>
    <button class="pm-back" type="button">← 選單</button>
  </div>`;
  const wrap = root.querySelector(".pm");
  const $ = (s) => wrap.querySelector(s);
  const canvas = $(".pm-gl");
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" }); }
  catch (e) { $(".conn").hidden = false; $(".conn").textContent = "這台裝置不支援 WebGL，沒辦法顯示。"; $(".pm-back").onclick = () => back(); return () => {}; }
  renderer.setClearColor(0x000000, 0); renderer.autoClear = false;

  const LIGHT = new T.Vector3(-.5, 1, .35).normalize();
  let idSeed = 11;
  function mat({ tone = .5, accent = 0, accent2 = 0, stroke = 1, id = null, inst = 1, side = T.FrontSide } = {}) {
    if (id === null) { idSeed = (idSeed * 7 + 29) % 241; id = idSeed + 3; }
    return new T.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, side,
      uniforms: { uId: { value: id }, uInstId: { value: inst }, uWave: { value: 0 }, uTone: { value: tone }, uAccent: { value: accent }, uAccent2: { value: accent2 }, uStroke: { value: stroke }, uFade: { value: 1 }, uLight: { value: LIGHT } } });
  }
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(40, 1, 1, 100);     // 80 以外全被霧蓋住，不用畫那麼遠
  const M4 = new T.Matrix4(), V3 = new T.Vector3(), Q = new T.Quaternion(), S3 = new T.Vector3(), EU = new T.Euler();
  function setM(mesh, i, x, y, z, ry, sx, sy, sz, rx = 0, rz = 0) { EU.set(rx, ry, rz); Q.setFromEuler(EU); V3.set(x, y, z); S3.set(sx, sy, sz); M4.compose(V3, Q, S3); mesh.setMatrixAt(i, M4); }
  function inst(geo, m, n) { const im = new T.InstancedMesh(geo, m, n); im.frustumCulled = false; im.count = 0; scene.add(im); return im; }
  // 不會動的擺設：開場就把每一個的位置直接烤進頂點，合併成一塊一塊的網格（比 instancing 快很多，尤其是內顯和軟體繪圖），
  // 每塊各自有外框，鏡頭看不到的整塊不畫。每個擺設的編號寫進 aId，描邊照樣分得出相鄰的兩個。
  function staticSet(geo, m, list, parent, cell = 0) {
    const src = geo.index ? geo.toNonIndexed() : geo, pos = src.attributes.position, nor = src.attributes.normal, vc = pos.count;
    const groups = new Map();
    list.forEach((o, k) => { const key = cell ? Math.floor(o.x / cell) + "," + Math.floor(o.z / cell) : "all"; if (!groups.has(key)) groups.set(key, []); groups.get(key).push([o, k]); });
    const baseId = m.uniforms.uId.value, mm = new T.Matrix4(), nm = new T.Matrix3(), v = new T.Vector3();
    for (const items of groups.values()) {
      const n = items.length, P = new Float32Array(n * vc * 3), N = new Float32Array(n * vc * 3), U = new Float32Array(n * vc * 2), I = new Float32Array(n * vc);
      items.forEach(([o, k], j) => {
        EU.set(o.rx || 0, o.ry || 0, o.rz || 0); Q.setFromEuler(EU); V3.set(o.x, o.y || 0, o.z); S3.set(o.sx || 1, o.sy || 1, o.sz || 1); mm.compose(V3, Q, S3); nm.getNormalMatrix(mm);
        const id = ((baseId + k * 37) % 253) + 1;
        for (let i = 0, b = j * vc; i < vc; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(mm); P[(b + i) * 3] = v.x; P[(b + i) * 3 + 1] = v.y; P[(b + i) * 3 + 2] = v.z;
          v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N[(b + i) * 3] = v.x; N[(b + i) * 3 + 1] = v.y; N[(b + i) * 3 + 2] = v.z;
          I[b + i] = id;          // uv 留 0：頂點著色器的旗子飄動只看 uv.x，擺設不能跟著飄
        }
      });
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(P, 3)); g.setAttribute("normal", new T.BufferAttribute(N, 3)); g.setAttribute("uv", new T.BufferAttribute(U, 2)); g.setAttribute("aId", new T.BufferAttribute(I, 1));
      g.computeBoundingSphere();
      const mesh = new T.Mesh(g, m); (parent || scene).add(mesh);
    }
    if (src !== geo) src.dispose();
    geo.dispose();
  }
  const staticChunks = (geo, m, list) => staticSet(geo, m, list, null, 0);
  const cullUpdate = () => {};
  let cullAt = null;

  // ── 塗地 ──
  const owner = new Uint8Array(TS * TS);
  const paintData = new Uint8Array(TS * TS * 4);
  const paintTex = new T.DataTexture(paintData, TS, TS, T.RGBAFormat);
  paintTex.magFilter = T.LinearFilter; paintTex.minFilter = T.LinearFilter; paintTex.needsUpdate = true;
  let paintDirty = false;
  const setOwner = (k, o) => { owner[k] = o; paintData[k * 4] = o === 1 ? 255 : 0; paintData[k * 4 + 1] = o === 2 ? 255 : 0; paintData[k * 4 + 2] = o === 3 ? 255 : 0; };
  const ownerAt = (x, z) => { const i = Math.floor((x + A) * TPU), j = Math.floor((z + A) * TPU); return i < 0 || j < 0 || i >= TS || j >= TS ? 255 : owner[j * TS + i]; };
  function demoPaint() {      // 大廳背景：隨手潑幾筆
    owner.fill(0); paintData.fill(0);
    for (let n = 0; n < 30; n++) {
      const x = rand(-A, A), z = rand(-A, A), r = rand(1.5, 4.5), t = n % 3 + 1;
      for (let j = Math.max(0, Math.floor((z - r + A) * TPU)); j < Math.min(TS, Math.ceil((z + r + A) * TPU)); j++)
        for (let i = Math.max(0, Math.floor((x - r + A) * TPU)); i < Math.min(TS, Math.ceil((x + r + A) * TPU)); i++) {
          const dx = (i + .5) / TPU - A - x, dz = (j + .5) / TPU - A - z, l = r * (.8 + Math.random() * .3);
          if (dx * dx + dz * dz < l * l) setOwner(j * TS + i, t);
        }
    }
    paintDirty = true;
  }

  // ── 場地 ──
  const shUniform = Array.from({ length: 10 }, () => new T.Vector3());
  const groundMat = new T.ShaderMaterial({ vertexShader: VS, fragmentShader: GROUND_FS,
    uniforms: { uId: { value: 1 }, uInstId: { value: 0 }, uWave: { value: 0 }, uPaint: { value: paintTex }, uA: { value: A }, uSh: { value: shUniform }, uLite: { value: 0 }, uShN: { value: 0 } } });
  scene.add(new T.Mesh(new T.PlaneGeometry(320, 320).rotateX(-Math.PI / 2), groundMat));
  const pit = new T.Mesh(new T.CylinderGeometry(2.5, 2.7, .3, 24), mat({ tone: .38, stroke: 1.2 })); pit.position.y = .15; scene.add(pit);
  const pitInk = new T.Mesh(new T.CircleGeometry(2.05, 24).rotateX(-Math.PI / 2), mat({ tone: .95, stroke: .3 })); pitInk.position.y = .32; scene.add(pitInk);
  const curb = [];
  for (let t = -A; t <= A; t += 2) for (const [x, z] of [[t, -A - .6], [t, A + .6], [-A - .6, t], [A + .6, t]]) curb.push({ x: x + rand(-.15, .15), z: z + rand(-.15, .15), y: .2, ry: rand(-.3, .3), sx: rand(.8, 1.2), sy: rand(.5, .8), sz: rand(.7, 1) });
  staticChunks(new T.BoxGeometry(1.4, .7, 1), mat({ tone: .5, stroke: 1 }), curb);
  const bamboo = [], leaves = [], pinesT = [], pinesC = [], outRocks = [], grass = [];
  const outside = () => { for (;;) { const x = rand(-70, 70), z = rand(-70, 55); if ((Math.abs(x) > A + 3 || Math.abs(z) > A + 3) && !(Math.abs(x) < 16 && z < -A && z > -62)) return [x, z]; } };
  for (let c = 0; c < 34; c++) {
    const [cx, cz] = outside(), n = 4 + (Math.random() * 4 | 0);
    for (let k = 0; k < n; k++) {
      const x = cx + rand(-1.8, 1.8), z = cz + rand(-1.8, 1.8), h = rand(4.5, 8);
      bamboo.push({ x, z, y: h / 2, ry: rand(0, 6.28), rx: rand(-.1, .1), sy: h });
      for (let l = 0; l < 4; l++) leaves.push({ x: x + rand(-1, 1), z: z + rand(-1, 1), y: h * rand(.55, 1), ry: rand(0, 6.28), rx: rand(-1.2, 1.2), sx: .22, sz: rand(.9, 1.5) });
    }
  }
  for (let c = 0; c < 22; c++) { const [x, z] = outside(), h = rand(3, 5), s = rand(.9, 1.6); pinesT.push({ x, z, y: h / 2, sx: s, sy: h, sz: s }); for (let l = 0; l < 3; l++) pinesC.push({ x, z, y: h * .7 + l * 1.25 * s, ry: rand(0, 6.28), sx: (3.4 - l * .9) * s, sy: 1.3 * s, sz: (3.4 - l * .9) * s }); }
  for (let c = 0; c < 30; c++) { const [x, z] = outside(); outRocks.push({ x, z, y: .3, ry: rand(0, 6.28), sx: rand(1, 3), sy: rand(.6, 1.8), sz: rand(1, 2.6) }); }
  for (let c = 0; c < 240; c++) { const [x, z] = outside(); grass.push({ x, z, y: .35, ry: rand(0, 6.28), rx: rand(-.5, .5), rz: rand(-.5, .5), sy: rand(.5, 1.1) }); }
  staticChunks(new T.CylinderGeometry(.13, .15, 1, 6), mat({ tone: .62, stroke: .6 }), bamboo);
  staticChunks(new T.ConeGeometry(.5, 1, 4).rotateX(Math.PI / 2), mat({ tone: .82, stroke: .4 }), leaves);
  staticChunks(new T.CylinderGeometry(.22, .35, 1, 6, 1, true), mat({ tone: .7 }), pinesT);
  staticChunks(new T.ConeGeometry(1, 1, 7), mat({ tone: .55, stroke: 1.2 }), pinesC);
  staticChunks(new T.DodecahedronGeometry(1, 0), mat({ tone: .42, stroke: 1.4 }), outRocks);
  staticChunks(new T.ConeGeometry(.08, 1, 3, 1, true), mat({ tone: .85, stroke: .3 }), grass);
  // 隨地圖變的東西（石頭、池塘、竹叢、燈籠、各隊基地）放在 arena 群組，換圖就整組重建
  const tmat = (team, o = {}) => (team === 1 ? mat({ tone: .95, ...o }) : team === 2 ? mat({ tone: .06, accent: 1, ...o }) : mat({ tone: .06, accent2: 1, ...o }));
  let arena = null, flags = [];
  function buildArena(mapKey, n) {
    if (arena && arena.key === mapKey && arena.n === n) return;
    if (arena) { scene.remove(arena.g); arena.g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
    M = buildMap(mapKey, n); solids = M.solids;
    const g = new T.Group(); scene.add(g); arena = { key: mapKey, n, g }; flags = [];
    const add = (m) => { g.add(m); return m; };
    const rocks = M.items.filter((o) => o.kind === "rock").map((o) => ({ x: o.x, z: o.z, y: o.size * .35, ry: rand(0, 6.28), sx: o.size, sy: o.size * rand(.7, 1), sz: o.size * rand(.85, 1.1), rx: rand(-.2, .2) }));
    if (rocks.length) staticSet(new T.DodecahedronGeometry(1, 0), mat({ tone: .42, stroke: 1.4 }), rocks, g);
    for (const o of M.items.filter((o) => o.kind === "pond")) {
      const water = add(new T.Mesh(new T.CircleGeometry(o.size, 40).rotateX(-Math.PI / 2), mat({ tone: .3, stroke: 2 }))); water.position.set(o.x, .03, o.z);
      const rim = add(new T.Mesh(new T.TorusGeometry(o.size, .35, 6, 40).rotateX(-Math.PI / 2), mat({ tone: .45, stroke: 1.2 }))); rim.position.set(o.x, .1, o.z);
      const pads = []; for (let i = 0; i < 7; i++) { const a = rand(0, 6.28), d = rand(.5, o.size - 1); pads.push({ x: o.x + Math.cos(a) * d, z: o.z + Math.sin(a) * d, y: .08, ry: rand(0, 6.28), sx: rand(.4, .75), sz: rand(.4, .75) }); }
      staticSet(new T.CircleGeometry(1, 10).rotateX(-Math.PI / 2), mat({ tone: .62, stroke: .6 }), pads, g);
    }
    const stalks = [], lv = [];
    for (const o of M.items.filter((o) => o.kind === "bamboo")) {
      const n2 = 4 + (Math.random() * 2 | 0);
      for (let k = 0; k < n2; k++) {
        const a = rand(0, 6.28), d = Math.sqrt(Math.random()) * o.size * .75, x = o.x + Math.cos(a) * d, z = o.z + Math.sin(a) * d, h = rand(2.4, 3.8);
        stalks.push({ x, z, y: h / 2, ry: rand(0, 6.28), rx: rand(-.08, .08), sy: h });
        for (let l = 0; l < 2; l++) lv.push({ x: x + rand(-1, 1), z: z + rand(-1, 1), y: h * rand(.55, 1), ry: rand(0, 6.28), rx: rand(-1.2, 1.2), sx: .22, sz: rand(.9, 1.5) });
      }
    }
    if (stalks.length) { staticSet(new T.CylinderGeometry(.13, .15, 1, 6), mat({ tone: .62, stroke: .6 }), stalks, g); staticSet(new T.ConeGeometry(.5, 1, 4).rotateX(Math.PI / 2), mat({ tone: .82, stroke: .4 }), lv, g); }
    for (const o of M.items.filter((o) => o.kind === "lantern")) {
      const lan = add(new T.Group());
      const p1 = new T.Mesh(new T.CylinderGeometry(.55, .7, .5, 6), mat({ tone: .45 })); p1.position.y = .25;
      const p2 = new T.Mesh(new T.CylinderGeometry(.2, .25, 1.2, 6), mat({ tone: .5 })); p2.position.y = 1.1;
      const p3 = new T.Mesh(new T.BoxGeometry(.8, .7, .8), mat({ tone: .25, stroke: .8 })); p3.position.y = 2.0;
      const p4 = new T.Mesh(new T.ConeGeometry(.85, .6, 4), mat({ tone: .6 })); p4.position.y = 2.65; p4.rotation.y = Math.PI / 4;
      lan.add(p1, p2, p3, p4); lan.position.set(o.x, 0, o.z);
    }
    for (let team = 1; team <= n; team++) {
      const b = M.bases[team], ox = Math.sin(b.a), oz = Math.cos(b.a);
      const stone = add(new T.Mesh(new T.BoxGeometry(4.2, .45, 2.6), mat({ tone: .45, stroke: 1.2 }))); stone.position.set(b.x + ox * 1.6, .22, b.z + oz * 1.6); stone.rotation.y = b.a;
      const poolM = add(new T.Mesh(new T.PlaneGeometry(3.2, 1.6).rotateX(-Math.PI / 2), tmat(team, { stroke: .3 }))); poolM.position.set(stone.position.x, .46, stone.position.z); poolM.rotation.y = b.a;
      b.poles.forEach((pp, k) => {
        const pole = add(new T.Mesh(new T.CylinderGeometry(.08, .1, 5.2, 6), mat({ tone: .6, stroke: .4 }))); pole.position.set(pp.x, 2.6, pp.z);
        const fm = tmat(team, { stroke: .5, side: T.DoubleSide });
        const flag = add(new T.Mesh(new T.PlaneGeometry(1.7, 1.1, 8, 2).translate(.85, 0, 0), fm)); flag.position.set(pp.x, 4.4, pp.z); flag.rotation.y = b.a + (k ? Math.PI : 0); flags.push(fm);
      });
      // 出生點的範圍（伺服器保護、塗不掉）：地上一圈白邊＋一圈隊色小木樁，一看就知道是圍起來的
      const rim = add(new T.Mesh(new T.RingGeometry(BASE_R - .2, BASE_R + .08, 72).rotateX(-Math.PI / 2), mat({ tone: .02, stroke: .15 }))); rim.position.set(b.x, .05, b.z);
      const stakes = [];
      for (let i = 0; i < 22; i++) { const a = i / 22 * Math.PI * 2; stakes.push({ x: b.x + Math.sin(a) * (BASE_R + .05), z: b.z + Math.cos(a) * (BASE_R + .05), y: .35, ry: a, rx: rand(-.08, .08), sy: rand(.85, 1.1) }); }
      staticSet(new T.CylinderGeometry(.11, .14, .7, 5), tmat(team, { stroke: .6 }), stakes, g);
    }
    for (const t of baseTags) t.remove();
    baseTags = [];
    for (let team = 1; team <= n; team++) {
      const d = document.createElement("div"); d.className = "tag btag t" + team; d.dataset.team = team; d.style.display = "none";
      $(".tags").append(d); baseTags.push(d);
    }
  }
  let baseTags = [];
  buildArena("valley", 2);

  // ════════ 角色造型 ════════
  const trimMat = (team) => (team === 1 ? mat({ tone: .95, stroke: .3 }) : team === 2 ? mat({ tone: .1, accent: 1, stroke: .3 }) : mat({ tone: .1, accent2: 1, stroke: .3 }));
  function robeGeo(h, hem, waist, top) {
    const pts = [[0, 0], [hem, 0], [hem * .9, h * .2], [waist * 1.06, h * .52], [waist, h * .6], [top + .07, h * .84], [top, h * .94], [.05, h]];
    return new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), 18);
  }
  function base(team, o) {
    const dark = team === 1, lift = o.lift || 0, top = o.top || .3;
    const g = new T.Group(), rig = new T.Group(); g.add(rig);
    // 衣袍穿隊伍的顏色：黑墨隊濃墨、朱砂隊朱紅、青黛隊靛藍，一眼分得出是哪隊
    const robe = dark ? mat({ tone: .86, stroke: 1, side: T.DoubleSide }) : mat({ tone: .08, accent: team === 2 ? .95 : 0, accent2: team === 3 ? .95 : 0, stroke: 1, side: T.DoubleSide });
    const body = new T.Mesh(robeGeo(o.h, o.hem, o.waist, top), robe); body.position.y = lift; rig.add(body);
    const edgeM = mat({ tone: .04, stroke: .3 });     // 白色滾邊，把隊色衣袍襯出來
    const sash = new T.Mesh(new T.CylinderGeometry(o.waist + .05, o.waist + .08, .2, 16), edgeM); sash.position.y = lift + o.h * .58; rig.add(sash);
    const collar = new T.Mesh(new T.TorusGeometry(top + .03, .065, 6, 18).rotateX(Math.PI / 2), edgeM); collar.position.y = lift + o.h * .92; rig.add(collar);
    const headG = new T.Group(); headG.position.y = lift + o.h + .36; rig.add(headG);
    headG.add(new T.Mesh(new T.SphereGeometry(.44, 18, 14), mat({ tone: .03, stroke: .15 })));
    if (o.hair !== false) { const hair = new T.Mesh(new T.SphereGeometry(.465, 18, 10, 0, Math.PI * 2, 0, Math.PI * .5), mat({ tone: .93, stroke: .4 })); hair.rotation.x = -.4; hair.position.set(0, .03, -.03); headG.add(hair); }
    const eyeM = mat({ tone: .97, stroke: 0 });
    for (const s of [-1, 1]) { const e = new T.Mesh(new T.SphereGeometry(.06, 8, 6), eyeM); e.position.set(s * .16, 0, .4); e.scale.set(1, 1.5, .6); headG.add(e); }
    const arm = (s) => {
      const p = new T.Group(); p.position.set(s * (o.sh || .36), lift + o.h * .86, 0); p.rotation.z = s * .16;
      const sl = new T.Mesh(new T.ConeGeometry(o.sleeve || .25, .8, 10, 1, true), robe); sl.position.y = -.36; p.add(sl);
      const hand = new T.Group(); hand.position.y = -.78; p.add(hand);
      hand.add(new T.Mesh(new T.SphereGeometry(.11, 10, 8), mat({ tone: .03, stroke: .1 })));
      rig.add(p); return [p, hand];
    };
    const [armL, handL] = arm(1), [armR, handR] = arm(-1);
    return { g, rig, robe, robeTone: robe.uniforms.uTone.value, robeAcc: [robe.uniforms.uAccent.value, robe.uniforms.uAccent2.value], headG, armL, handL, armR, handR, lift, h: o.h };
  }
  const BUILD = {
    scholar(team) {
      const b = base(team, { h: 1.85, hem: .82, waist: .42 });
      const capM = mat({ tone: .95, stroke: .3 });
      const cap = new T.Mesh(new T.BoxGeometry(.64, .3, .56), capM); cap.position.set(0, .4, -.05); b.headG.add(cap);
      for (const s of [-1, 1]) { const f = new T.Mesh(new T.BoxGeometry(.05, .5, .16), capM); f.position.set(s * .22, .3, -.36); f.rotation.set(.55, 0, s * .45); b.headG.add(f); }
      const w = new T.Group();
      const handle = new T.Mesh(new T.CylinderGeometry(.06, .075, 2.2, 8), mat({ tone: .5, stroke: .6 })); handle.position.y = .45;
      const ferrule = new T.Mesh(new T.CylinderGeometry(.11, .09, .22, 8), mat({ tone: .8, stroke: .3 })); ferrule.position.y = -.62;
      const tip = new T.Mesh(new T.ConeGeometry(.27, .8, 10).rotateX(Math.PI), trimMat(team)); tip.position.y = -1.1;
      w.add(handle, ferrule, tip); w.rotation.x = 1.0; b.handR.add(w);
      const scroll = new T.Mesh(new T.CylinderGeometry(.1, .1, .75, 10), mat({ tone: .12, stroke: .6 })); scroll.rotation.z = Math.PI / 2; b.handL.add(scroll);
      b.weapon = w; return b;
    },
    sword(team) {
      const b = base(team, { h: 1.5, hem: .6, waist: .37, sh: .34, lift: .48 });
      b.legs = [];
      for (const s of [-1, 1]) { const leg = new T.Mesh(new T.CylinderGeometry(.13, .11, .56, 8), mat({ tone: .75, stroke: .6 })); leg.position.set(s * .17, .28, 0); b.rig.add(leg); b.legs.push(leg); }
      const hat = new T.Mesh(new T.ConeGeometry(1.3, .44, 22), mat({ tone: .3, stroke: 1.6 })); hat.position.y = .5; b.headG.add(hat);
      const band = new T.Mesh(new T.TorusGeometry(.43, .05, 6, 18).rotateX(Math.PI / 2), trimMat(team)); band.position.y = .3; b.headG.add(band);
      const scarf = new T.Group(); scarf.position.set(0, b.lift + b.h * .9, -.25);
      for (const s of [-1, 1]) { const t = new T.Mesh(new T.BoxGeometry(.15, .03, 1.2).translate(0, 0, -.6), trimMat(team)); t.position.x = s * .09; t.rotation.y = s * .12; scarf.add(t); }
      b.rig.add(scarf); b.scarf = scarf;
      const w = new T.Group();
      const blade = new T.Mesh(new T.BoxGeometry(.11, .025, 1.75).translate(0, 0, 1.05), mat({ tone: .02, stroke: .1 }));
      const guard = new T.Mesh(new T.BoxGeometry(.42, .07, .08), mat({ tone: .9, stroke: .3 })); guard.position.z = .16;
      const hilt = new T.Mesh(new T.CylinderGeometry(.05, .05, .36, 6).rotateX(Math.PI / 2), mat({ tone: .7, stroke: .4 }));
      const tassel = new T.Mesh(new T.ConeGeometry(.07, .3, 6), trimMat(team)); tassel.position.set(0, -.15, -.2);
      w.add(blade, guard, hilt, tassel); w.rotation.x = .55; b.handR.add(w);
      b.weapon = w; return b;
    },
    umbrella(team) {
      const b = base(team, { h: 1.9, hem: 1.0, waist: .35, top: .26, sleeve: .3 });
      const hairM = mat({ tone: .93, stroke: .4 });
      for (const s of [-1, 1]) { const bun = new T.Mesh(new T.SphereGeometry(.2, 12, 10), hairM); bun.position.set(s * .3, .34, -.1); b.headG.add(bun); }
      const pin = new T.Mesh(new T.CylinderGeometry(.025, .025, .75, 5), mat({ tone: .5, stroke: .2 })); pin.position.set(.32, .44, -.12); pin.rotation.z = 1.1; b.headG.add(pin);
      const bead = new T.Mesh(new T.SphereGeometry(.08, 8, 6), trimMat(team)); bead.position.set(.66, .6, -.12); b.headG.add(bead);
      const blush = mat({ tone: .1, accent: .55, stroke: 0 });
      for (const s of [-1, 1]) { const c = new T.Mesh(new T.SphereGeometry(.06, 8, 6), blush); c.position.set(s * .25, -.12, .37); c.scale.set(1.3, .8, .5); b.headG.add(c); }
      const u = new T.Group();
      const stick = new T.Mesh(new T.CylinderGeometry(.035, .035, 2.1, 6), mat({ tone: .55, stroke: .3 })); stick.position.y = .75;
      const cg = new T.Group(); cg.position.y = 1.72;
      const canopy = new T.Mesh(new T.ConeGeometry(1.5, .52, 16, 1, true), team === 1 ? mat({ tone: .82, stroke: 1.4, side: T.DoubleSide }) : mat({ tone: .1, accent: team === 2 ? .92 : 0, accent2: team === 3 ? .92 : 0, stroke: 1, side: T.DoubleSide }));
      const ribM = mat({ tone: .45, stroke: .2 });
      for (let i = 0; i < 8; i++) { const r = new T.Mesh(new T.BoxGeometry(.03, .03, 1.58).translate(0, 0, .79), ribM); r.rotation.set(-.33, i * Math.PI / 4, 0, "YXZ"); r.position.y = .25; cg.add(r); }
      const knob = new T.Mesh(new T.SphereGeometry(.08, 8, 6), mat({ tone: .9 })); knob.position.y = .3;
      cg.add(canopy, knob); u.add(stick, cg); u.rotation.set(-.55, 0, .25); b.handR.add(u);
      b.weapon = u; b.canopy = cg; return b;
    },
    seal(team) {
      const b = base(team, { h: 1.65, hem: 1.02, waist: .72, top: .38, sh: .62, sleeve: .3, hair: false, dt: .62, lt: .14 });
      const knot = new T.Mesh(new T.SphereGeometry(.15, 10, 8), mat({ tone: .93, stroke: .3 })); knot.position.set(0, .44, -.08); b.headG.add(knot);
      const band = new T.Mesh(new T.TorusGeometry(.44, .05, 6, 20).rotateX(Math.PI / 2), trimMat(team)); band.position.y = .14; b.headG.add(band);
      for (const s of [-1, 1]) { const brow = new T.Mesh(new T.BoxGeometry(.14, .03, .04), mat({ tone: .95, stroke: 0 })); brow.position.set(s * .16, .13, .41); brow.rotation.z = s * -.2; b.headG.add(brow); }
      const beads = new T.Mesh(new T.TorusGeometry(.5, .075, 6, 20).rotateX(Math.PI / 2), mat({ tone: .9, stroke: .4 })); beads.position.set(0, b.h * .82, .08); beads.rotation.x = -.35; b.rig.add(beads);
      const st = new T.Group(); st.position.set(0, b.h * .5, .95);
      const block = new T.Mesh(new T.BoxGeometry(1.0, .66, 1.0), mat({ tone: .32, stroke: 1.2 }));
      const plate = new T.Mesh(new T.BoxGeometry(1.04, .12, 1.04), trimMat(team)); plate.position.y = -.38;
      const lion = new T.Mesh(new T.DodecahedronGeometry(.36, 0), mat({ tone: .5, stroke: 1 })); lion.position.y = .58;
      st.add(block, plate, lion); b.rig.add(st);
      b.stamp = st; b.stampY = st.position.y; return b;
    },
  };
  let clock = 0;
  function poseCommon(c, b) {
    const mv = c.moving, ph = clock * 11 + c.ph;
    b.rig.position.y = Math.abs(Math.sin(ph)) * .1 * mv; b.rig.rotation.set(0, 0, Math.sin(ph) * .04 * mv);
    b.armL.rotation.x = Math.sin(ph) * .6 * mv; b.armR.rotation.x = -Math.sin(ph) * .6 * mv;
    b.armL.rotation.y = 0; b.armR.rotation.y = 0; b.g.position.y = 0;
    return [c.ak || "", c.ap || 0, mv, ph];
  }
  const POSES = {
    scholar(c, b) {
      const [k, p] = poseCommon(c, b);
      b.armR.rotation.x += -.3;
      if (k === "p") b.armR.rotation.x = -2.7 * Math.sin(p * Math.PI);
      if (k === "s" || c.fl & F.dash) { b.armR.rotation.x = -1.5; b.rig.rotation.x = .35; }
      if (k === "u") { b.armR.rotation.x = -3 * Math.sin(p * Math.PI); b.armL.rotation.x = -2.6 * Math.sin(p * Math.PI); }
      b.weapon.scale.setScalar(c.fl & F.big ? 1.5 : 1);
    },
    sword(c, b) {
      const [k, p, mv, ph] = poseCommon(c, b);
      b.legs[0].rotation.x = -Math.sin(ph) * .7 * mv; b.legs[1].rotation.x = Math.sin(ph) * .7 * mv;
      b.armR.rotation.x += -.45;
      if (k === "p") { b.armR.rotation.x = -1.5; b.armR.rotation.y = 1.3 - 2.6 * p; b.rig.rotation.y = .4 - .8 * p; }
      if (k === "s") { b.rig.rotation.x = .55; b.armR.rotation.x = -.2; b.armR.rotation.y = -1; }
      if (k === "u" || c.fl & F.sword) b.armR.rotation.x = -3.1;
      b.scarf.rotation.x = -.15 + Math.sin(clock * 9 + c.ph) * .12 - mv * .35;
      b.scarf.rotation.y = Math.sin(clock * 5 + c.ph) * .15;
    },
    umbrella(c, b, dt) {
      const [k, p] = poseCommon(c, b);
      b.armR.rotation.x = -.8; b.weapon.rotation.set(-.55, 0, .25);
      let spin = 1.5;
      if (k === "p") { b.armR.rotation.x = -1.1 - Math.sin(p * Math.PI) * .5; b.weapon.rotation.x = .15; spin = 16; }
      if (c.fl & F.shield) { b.armR.rotation.x = -1.45; b.weapon.rotation.set(1.35, 0, 0); spin = 14; }
      if (c.fl & F.rain) { b.armR.rotation.x = -2.9; b.weapon.rotation.set(.1, 0, 0); spin = 6; }
      b.canopy.rotation.y += dt * spin;
    },
    seal(c, b) {
      const [k, p, mv, ph] = poseCommon(c, b);
      b.armL.rotation.x = b.armR.rotation.x = -1.05 + Math.sin(ph) * .08 * mv;
      b.stamp.position.y = b.stampY; b.stamp.position.z = .95;
      if (k === "p") {
        if (p < .5) { const q = Math.sin(p / .5 * Math.PI / 2); b.stamp.position.y = b.stampY + q * 1.3; b.armL.rotation.x = b.armR.rotation.x = -1.05 - q * 1.2; }
        else { const q = Math.min(1, (p - .5) / .5 * 3); b.stamp.position.y = b.stampY + 1.3 - q * 1.9; b.stamp.position.z = .95 + q * .6; b.armL.rotation.x = b.armR.rotation.x = -.8; }
      }
      if (k === "s") { b.g.position.y = Math.sin(p * Math.PI) * 2.4; b.armL.rotation.x = b.armR.rotation.x = -2.6; }
      if (k === "u") { b.armL.rotation.x = b.armR.rotation.x = -2.9 * Math.sin(p * Math.PI); b.stamp.position.y = b.stampY + Math.sin(p * Math.PI) * 1.8; }
    },
  };
  function makeModel(key, team) { const b = BUILD[key](team); b.g.scale.setScalar(1.3); scene.add(b.g); return b; }

  // ── 招式的模型 ──
  const teamPair = (geo, n) => ({ 1: inst(geo, tmat(1, { stroke: .3 }), n), 2: inst(geo, tmat(2, { stroke: .3 }), n), 3: inst(geo, tmat(3, { stroke: .3 }), n) });
  const ballsM = teamPair(new T.SphereGeometry(.45, 12, 9), 60);
  const dropsM = teamPair(new T.SphereGeometry(.17, 6, 5), 700);
  const crescM = teamPair(new T.TorusGeometry(1.15, .16, 4, 18, Math.PI).rotateX(Math.PI / 2), 40);
  const swordsM = teamPair(new T.ConeGeometry(.17, 2.6, 4).rotateX(Math.PI), 40);
  const ringGeo = new T.RingGeometry(.84, 1, 64).rotateX(-Math.PI / 2);
  const ringPool = { 1: [], 2: [], 3: [] }, stampPool = { 1: [], 2: [], 3: [] };
  for (const t of [1, 2, 3]) for (let i = 0; i < 4; i++) {
    const r = new T.Mesh(ringGeo, tmat(t, { stroke: .3 })); r.position.y = .1; r.visible = false; scene.add(r); ringPool[t].push(r);
    const s = new T.Group();
    const blk = new T.Mesh(new T.BoxGeometry(1, .5, 1), mat({ tone: .32, stroke: 1.2 })); const pl = new T.Mesh(new T.BoxGeometry(1.02, .1, 1.02), trimMat(t)); pl.position.y = -.28;
    const kn = new T.Mesh(new T.DodecahedronGeometry(.3, 0), mat({ tone: .5, stroke: 1 })); kn.position.y = .45;
    s.add(blk, pl, kn); s.visible = false; scene.add(s); stampPool[t].push({ g: s, mats: [blk.material, pl.material, kn.material] });
  }
  const pickupMeshes = {
    big: (() => { const g = new T.Group(); const h = new T.Mesh(new T.CylinderGeometry(.1, .12, 2.2, 6), mat({ tone: .5 })); const t = new T.Mesh(new T.ConeGeometry(.4, 1, 8).rotateX(Math.PI), mat({ tone: .95, stroke: .3 })); t.position.y = -1.3; g.add(h, t); return g; })(),
    fast: (() => { const g = new T.Group(); const f = new T.Mesh(new T.ConeGeometry(.45, 2, 6), mat({ tone: .2, stroke: 1.5 })); f.scale.set(1, 1, .25); const q = new T.Mesh(new T.CylinderGeometry(.04, .04, 2.4, 4), mat({ tone: .8 })); q.position.y = -.1; g.add(f, q); g.rotation.z = .5; return g; })(),
    full: (() => { const g = new T.Group(); const a = new T.Mesh(new T.SphereGeometry(.7, 14, 10), mat({ tone: .55, stroke: 1 })); const b = new T.Mesh(new T.SphereGeometry(.45, 12, 9), mat({ tone: .55, stroke: 1 })); b.position.y = .95; const c = new T.Mesh(new T.CylinderGeometry(.12, .15, .3, 8), mat({ tone: .9 })); c.position.y = 1.45; const s = new T.Mesh(new T.TorusGeometry(.42, .07, 6, 16).rotateX(Math.PI / 2), mat({ tone: .1, accent: 1, stroke: .2 })); s.position.y = .55; g.add(a, b, c, s); g.position.y = -.4; return g; })(),
  };
  const pickupHolder = new T.Group(); scene.add(pickupHolder);
  for (const k in pickupMeshes) { pickupMeshes[k].visible = false; pickupHolder.add(pickupMeshes[k]); }

  // ── 後製 ──
  const rt = new T.WebGLRenderTarget(4, 4, { minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthTexture: new T.DepthTexture(4, 4) });
  const postMat = new T.ShaderMaterial({ vertexShader: POST_VS, fragmentShader: POST_FS, depthTest: false, depthWrite: false,
    uniforms: { tC: { value: rt.texture }, tD: { value: rt.depthTexture }, uRes: { value: new T.Vector2() }, uBoil: { value: 0 }, uNear: { value: camera.near }, uFar: { value: camera.far }, uTime: { value: 0 }, uPx: { value: 1 }, uTaps: { value: 8 } } });
  const postScene = new T.Scene(), postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  postScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), postMat));
  let VW = 1, VH = 1;
  // ── 畫質：畫面先用較低解析度畫，再放大到整個視窗（水墨筆觸看不太出差別，但顯卡負擔差很多）
  // 自動：依實際幀率在 0.5～1 倍之間調；軟體繪圖（Discord 沒開硬體加速）一開始就用低畫質
  const QUALS = [["自動", 0], ["高", 1.25], ["中", .85], ["低", .55]];
  let qualI = 0;
  try { qualI = Math.min(QUALS.length - 1, Math.max(0, +localStorage.getItem("pm_qual") || 0)); } catch {}
  let softGL = false;
  try { const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info"); const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ""; softGL = /swiftshader|llvmpipe|software|basic render/i.test(name); } catch {}
  let autoScale = softGL ? .4 : .85, lastPr = 0;
  const minScale = softGL ? .3 : .45;
  const curScale = () => (qualI === 0 ? autoScale : QUALS[qualI][1]);
  function applyQuality() {
    const s = curScale();
    postMat.uniforms.uTaps.value = s < .7 ? 4 : 8;
    groundMat.uniforms.uLite.value = s < .7 ? 1 : 0;
    const q = $(".qual"); if (q) q.textContent = `畫質：${QUALS[qualI][0]}${fpsNow ? `・${fpsNow} fps` : ""}`;
  }
  let fpsNow = 0;
  if (softGL) $(".hud").insertAdjacentHTML("beforeend", `<div class="softwarn">這台電腦現在是用 CPU 硬算 3D（顯示卡沒派上用場），所以會卡。Discord 的話到「設定 → 進階」打開「硬體加速」再重開 Discord，會順很多。</div>`);
  function resize() {
    VW = wrap.clientWidth || 1; VH = wrap.clientHeight || 1;
    const pr = Math.max(.35, Math.min(devicePixelRatio || 1, 1.25) * curScale());
    lastPr = pr; applyQuality();
    renderer.setPixelRatio(pr); renderer.setSize(VW, VH, false);
    const W = Math.round(VW * pr), H = Math.round(VH * pr);
    rt.setSize(W, H); postMat.uniforms.uRes.value.set(W, H); postMat.uniforms.uPx.value = pr;
    camera.aspect = VW / VH; camera.fov = VW / VH < .8 ? 54 : 40; camera.updateProjectionMatrix();
    cullAt = null;
  }
  const ro = new ResizeObserver(resize); ro.observe(wrap); resize();

  // ════════ 音效 ════════
  let AC = null, master = null, muted = false;
  try { muted = localStorage.getItem("pm_mute") === "1"; } catch {}
  $(".mute").textContent = muted ? "聲音：關" : "聲音：開";
  function audio() { if (AC) { if (AC.state === "suspended") AC.resume(); return; } try { AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = .5; master.connect(AC.destination); } catch { AC = null; } }
  let noiseBuf = null;
  const noise = () => { if (!noiseBuf) { noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const s = AC.createBufferSource(); s.buffer = noiseBuf; return s; };
  const envG = (g, t, a, peak, dec) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + dec); };
  const sfx = {
    splash(vol = 1) { if (!AC || muted) return; const t = AC.currentTime, s = noise(), f = AC.createBiquadFilter(), g = AC.createGain(); f.type = "lowpass"; f.frequency.setValueAtTime(rand(1400, 2200), t); f.frequency.exponentialRampToValueAtTime(220, t + .35); envG(g, t, .005, .55 * vol, .38); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + .5);
      const o = AC.createOscillator(), og = AC.createGain(); o.frequency.setValueAtTime(rand(160, 210), t); o.frequency.exponentialRampToValueAtTime(60, t + .2); envG(og, t, .005, .35 * vol, .2); o.connect(og).connect(master); o.start(t); o.stop(t + .3); },
    swish(vol = 1) { if (!AC || muted) return; const t = AC.currentTime, s = noise(), f = AC.createBiquadFilter(), g = AC.createGain(); f.type = "bandpass"; f.Q.value = 2; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(3200, t + .22); envG(g, t, .04, .3 * vol, .22); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + .35); },
    ko(vol = 1) { if (!AC || muted) return; const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(); o.type = "triangle"; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(55, t + .5); envG(g, t, .01, .5 * vol, .55); o.connect(g).connect(master); o.start(t); o.stop(t + .7); sfx.splash(.8 * vol); },
    tock(hi) { if (!AC || muted) return; const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = hi ? 1180 : 820; envG(g, t, .002, .45, .12); o.connect(g).connect(master); o.start(t); o.stop(t + .2); },
    gong(vol = 1) { if (!AC || muted) return; const t = AC.currentTime; for (const [f, v] of [[98, .5], [196, .25], [262, .12], [311, .08]]) { const o = AC.createOscillator(), g = AC.createGain(); o.frequency.setValueAtTime(f * 1.02, t); o.frequency.exponentialRampToValueAtTime(f, t + 1.5); envG(g, t, .01, v * vol, 2.4); o.connect(g).connect(master); o.start(t); o.stop(t + 2.6); } },
    pick(vol = 1) { if (!AC || muted) return; const t = AC.currentTime; [523, 587, 659, 784, 880].forEach((f, i) => { const o = AC.createOscillator(), g = AC.createGain(); o.type = "triangle"; o.frequency.value = f; envG(g, t + i * .06, .005, .22 * vol, .25); o.connect(g).connect(master); o.start(t + i * .06); o.stop(t + i * .06 + .35); }); },
    ult(vol = 1) { sfx.gong(vol); setTimeout(() => sfx.splash(1.3 * vol), 60); setTimeout(() => sfx.splash(vol), 200); },
  };
  // 視角：按鈕或 V 鍵切換，滑鼠滾輪拉近拉遠（記在這台裝置）
  // [名稱, 橫向高度, 橫向後退, 直向高度, 直向後退, 看的高度, 看的前方距離]
  const VIEWS = [["近景", 8.5, 15, 11.5, 19, 2, 5], ["俯瞰", 17.5, 16, 22, 19, 1, 1], ["遠景", 25, 20, 31, 24, 0, 1], ["正上方", 32, 4, 40, 5, 0, 0]];
  let viewI = 0, zoom = 1;
  try { viewI = Math.min(VIEWS.length - 1, Math.max(0, +localStorage.getItem("pm_view2") || 0)); zoom = Math.min(1.5, Math.max(.65, +localStorage.getItem("pm_zoom") || 1)); } catch {}
  const showView = () => { $(".view").textContent = `視角：${VIEWS[viewI][0]}`; };
  const saveView = () => { try { localStorage.setItem("pm_view2", String(viewI)); localStorage.setItem("pm_zoom", zoom.toFixed(2)); } catch {} };
  const nextView = () => { viewI = (viewI + 1) % VIEWS.length; zoom = 1; saveView(); showView(); };
  $(".qual").onclick = (e) => { e.currentTarget.blur(); qualI = (qualI + 1) % QUALS.length; try { localStorage.setItem("pm_qual", String(qualI)); } catch {} resize(); };
  applyQuality();
  showView();
  $(".view").onclick = (e) => { e.currentTarget.blur(); nextView(); };
  addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "v" && !e.repeat && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) nextView(); });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.min(1.5, Math.max(.65, zoom * (e.deltaY > 0 ? 1.07 : 1 / 1.07))); saveView(); }, { passive: false });
  $(".mute").onclick = () => { muted = !muted; $(".mute").textContent = muted ? "聲音：關" : "聲音：開"; try { localStorage.setItem("pm_mute", muted ? "1" : "0"); } catch {} };

  // ════════ 連線與狀態 ════════
  let ws = null, closed = false, retry = 0;
  let room = null, mySeat = -1, chars = [], result = null, nTeams = 2;
  let snaps = [];          // 最近的快照（插值用）
  let latest = null;       // 最新快照
  const effects = { balls: [], drops: [], sprays: [], slashes: [], fallers: [], waves: [], stamps: [] };
  let shake = 0, annT = 0;
  const feedLines = [];
  const send = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "pm", ...o })); };
  const myName = () => { let n = ""; try { n = localStorage.getItem("pokername") || ""; } catch {} return n || (env.session && env.session.name) || ""; };
  function clientId() { let id = ""; try { id = localStorage.getItem("sv_cid") || ""; if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("sv_cid", id); } } catch { id = "t" + Math.random().toString(36).slice(2); } return id; }
  function connect() {
    if (closed) return;
    ws = new WebSocket(wsUrl(env.inDiscord));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { retry = 0; $(".conn").hidden = true; send({ a: "join", room: env.instanceId, name: myName(), token: (env.session && env.session.token) || "", cid: clientId() }); };
    ws.onmessage = (e) => { if (typeof e.data === "string") { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.t === "pm") onMsg(m); } else onBin(e.data); };
    ws.onclose = () => { if (closed) return; $(".conn").hidden = false; $(".conn").textContent = "連線中斷，重新連線…"; setTimeout(connect, Math.min(5000, 700 * ++retry)); };
  }
  function onBin(buf) {
    const dv = new DataView(buf), type = dv.getUint8(0);
    if (type === 8) { const src = new Uint8Array(buf, 1); for (let k = 0; k < TS * TS; k++) setOwner(k, src[k]); paintDirty = true; }
    else if (type === 7) {
      const nt = dv.getUint8(1); let o = 2;
      for (let t = 1; t <= nt; t++) { const n = dv.getUint16(o, true); o += 2; for (let i = 0; i < n; i++) { setOwner(dv.getUint16(o, true), t); o += 2; } }
      paintDirty = true;
    }
  }
  function onMsg(m) {
    if (m.a === "room") {
      const wasPhase = room && room.phase;
      room = m; mySeat = m.you;
      if (m.phase === "lobby") { result = null; chars.forEach((c) => { scene.remove(c.b.g); c.tag.remove(); }); chars = []; latest = null; snaps = []; if (wasPhase !== "lobby") { demoPaint(); clearEffects(); } }
      showPhase();
    } else if (m.a === "team") { buildArena(m.map || "valley", m.n || 2); nTeams = m.n || 2; setupChars(m.chars); }
    else if (m.a === "s") onSnap(m);
    else if (m.a === "over") { result = m; showResult(); }
    else if (m.a === "kicked") { closed = true; $(".conn").hidden = false; $(".conn").textContent = "你在別的視窗開了這個遊戲，這裡先停了。"; }
  }

  // 角色模型與名牌
  const tagsBox = $(".tags");
  function setupChars(list) {
    const keep = new Map(chars.map((c) => [c.id, c]));
    const next = [];
    for (const d of list) {
      let c = keep.get(d.id);
      if (c && c.key !== d.key) { scene.remove(c.b.g); c.tag.remove(); c = null; }
      if (!c) {
        const b = makeModel(d.key, d.team);
        const tag = document.createElement("div"); tag.className = "tag t" + d.team;
        tag.innerHTML = `<span></span><span class="hpm"><i></i></span>`; tagsBox.appendChild(tag);
        c = { id: d.id, key: d.key, team: d.team, def: DEFS[d.key], b, tag, tagName: tag.firstChild, tagHp: tag.querySelector(".hpm i"), x: 0, z: 0, face: 0, moving: 0, ph: rand(0, 6), fl: 0, hp: 1, ink: 0, ult: 0, dead: 0, ak: "", ap: 0, halo: null };
      }
      keep.delete(d.id);
      c.name = d.name; c.seat = d.seat; c.max = d.max; c.me = d.seat >= 0 && d.seat === mySeat;
      c.tag.classList.toggle("me", c.me);
      if (c.me && !c.halo) { c.halo = new T.Mesh(new T.RingGeometry(1.0, 1.3, 36).rotateX(-Math.PI / 2), mat({ tone: 0, stroke: 0 })); c.halo.position.y = .06; c.b.g.add(c.halo); }
      if (!c.me && c.halo) { c.b.g.remove(c.halo); c.halo = null; }
      next.push(c);
    }
    for (const c of keep.values()) { scene.remove(c.b.g); c.tag.remove(); }
    chars = next;
    const me = meChar();
    if (me) {
      const d = me.def; $(".bP span").textContent = d.keys[0]; $(".bS span").textContent = d.keys[1]; $(".ultName").textContent = d.keys[2];
      pred.x = me.x || pred.x; pred.z = me.z || pred.z; pred.init = false;
    }
    showPhase();
  }
  const meChar = () => chars.find((c) => c.me) || null;

  // ── 快照 ──
  const pred = { x: 0, z: 0, init: false, corrX: 0, corrZ: 0 };
  let seq = 0; const pending = [];
  function onSnap(m) {
    m.rt = performance.now();
    snaps.push(m); if (snaps.length > 6) snaps.shift();
    const prev = latest; latest = m;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i], s = m.cs[i]; if (!s) continue;
      c.hp = s[3]; c.ink = s[4]; c.ult = s[5]; c.dead = s[6]; c.fl = s[7]; c.ak = ["", "p", "s", "u"][s[8]] || ""; c.ap = s[9]; c.moving = s[10]; c.ack = s[11] || 0;
      if (c.me) {
        while (pending.length && pending[0].s <= c.ack) pending.shift();
        let rx = s[0], rz = s[1];
        if (!(c.fl & (F.dash | F.stun)) && !c.dead) for (const p of pending) { const sp = speedAt(c, rx, rz); [rx, rz] = collide(rx + p.mx * sp * .05, rz + p.mz * sp * .05); }
        if (!pred.init || c.dead || Math.hypot(rx - pred.x, rz - pred.z) > 3 || (c.fl & F.dash)) { pred.x = rx; pred.z = rz; pred.corrX = pred.corrZ = 0; pred.init = true; }
        else { pred.corrX = rx - pred.x; pred.corrZ = rz - pred.z; }
      }
    }
    for (const e of m.ev) onEvent(e);
    if (prev && prev.st === "count" && m.st === "play") showPhase();
  }
  function speedAt(c, x, z) {
    const u = ownerAt(x, z);
    let s = (u === c.team ? 8.6 : u === 0 || u === 255 ? 7 : 4.6) * c.def.spd;
    if (c.fl & F.fast) s *= 1.35; if (c.fl & F.shield) s *= .75;
    return s;
  }
  function collide(nx, nz) {
    for (const s of solids) { const dx = nx - s.x, dz = nz - s.z, d = Math.hypot(dx, dz), r = s.r + .55; if (d < r && d > 0) { nx = s.x + dx / d * r; nz = s.z + dz / d * r; } }
    return [Math.max(-A + .4, Math.min(A - .4, nx)), Math.max(-A + .4, Math.min(A - .4, nz))];
  }
  const focusPos = () => { const me = meChar(); if (me && !me.dead) return [pred.x, pred.z]; const f = chars.find((c) => c.seat >= 0 && !c.dead) || chars.find((c) => !c.dead) || chars[0]; return f ? [f.x, f.z] : [0, 0]; };
  const nearMe = (x, z) => { const [fx, fz] = focusPos(); return Math.max(0, 1 - Math.hypot(x - fx, z - fz) / 26); };
  function onEvent(e) {
    const k = e[0];
    if (k === "sfx") { const v = nearMe(e[2], e[3]) * (e[4] || 1); if (v > .05 && sfx[e[1]]) sfx[e[1]](Math.min(1.3, v + .15)); }
    else if (k === "feed") feed(e[1], e[2]);
    else if (k === "ann") announce(e[1], e[2]);
    else if (k === "tock") sfx.tock(!!e[1]);
    else if (k === "gong") sfx.gong();
    else if (k === "pick") { announce(`墨池出現：${PICK_NAMES[e[1]]}<small>${PICK_DESC[e[1]]}</small>`, 1.8); sfx.pick(.8); }
    else if (k === "burst") burst(e[2], e[3], e[4], e[1], e[5], e[6]);
    else if (k === "ball") effects.balls.push({ team: e[1], sx: e[2], sz: e[3], tx: e[4], tz: e[5], T: e[6], big: e[7], t: 0, x: e[2], z: e[3], y: 1.5 });
    else if (k === "slash") effects.slashes.push({ team: e[1], x: e[2], z: e[3], a: e[4], vx: Math.sin(e[4]) * 30, vz: Math.cos(e[4]) * 30, life: .5, big: e[5] });
    else if (k === "spr") {
      const L = e[3];
      if (e[2]) for (let i = 0; i < L.length; i += 3) effects.sprays.push({ team: e[1], x: L[i], z: L[i + 1], y: L[i + 2], vx: 0, vy: -26, vz: 0, rain: 1 });
      else for (let i = 0; i < L.length; i += 5) effects.sprays.push({ team: e[1], x: L[i], z: L[i + 1], y: 1.6, vx: L[i + 2], vy: L[i + 3], vz: L[i + 4], rain: 0 });
    } else if (k === "fall") effects.fallers.push(e[2] ? { team: e[1], kind: "seal", x: e[3], z: e[4], a: e[5], y: 24, vy: 0, delay: .75 } : { team: e[1], kind: "sword", x: e[3], z: e[4], a: e[5], y: 15, vy: -44, delay: 0 });
    else if (k === "wave") effects.waves.push({ team: e[1], x: e[2], z: e[3], R: e[4], dur: e[5], t: 0 });
    else if (k === "stamp") effects.stamps.push({ team: e[1], x: e[2], z: e[3], a: e[4], size: e[5], t: 0 });
    else if (k === "shake") { const c = chars[e[1]]; if (c && c.me) shake = Math.max(shake, e[2]); }
    else if (k === "shakeAt") { if (nearMe(e[1], e[2]) > .3) shake = Math.max(shake, e[3]); }
    else if (k === "ko") { const c = chars[e[1]]; if (c && c.me) shake = Math.max(shake, .4); }
    else if (k === "blink") { const c = chars[e[1]]; if (c) c.snapNext = true; }
  }
  function burst(x, y, z, team, n, spd) {
    for (let i = 0; i < n; i++) { const a = rand(0, 6.283), s = rand(.3, 1) * spd; effects.drops.push({ team, x, y, z, vx: Math.cos(a) * s, vy: rand(3, 9), vz: Math.sin(a) * s }); }
    if (effects.drops.length > 360) effects.drops.splice(0, effects.drops.length - 360);
  }
  function clearEffects() { for (const k in effects) effects[k].length = 0; }
  function feed(text, team) {
    const d = document.createElement("div"); d.textContent = text; if (team) d.className = "t" + team;
    $(".feed").prepend(d); feedLines.push({ d, t: 0 });
    if (feedLines.length > 5) feedLines.shift().d.remove();
  }
  function announce(html, dur) { const a = $(".announce"); a.innerHTML = html; a.classList.add("on"); annT = dur; }

  // ════════ 介面 ════════
  let pickKey = DEF_KEYS[0];
  function showPhase() {
    const ph = room ? room.phase : "lobby";
    $(".lobby").hidden = ph !== "lobby";
    $(".hud").hidden = ph === "lobby";
    $(".result").hidden = !(ph === "over" && result);
    $(".pm-back").hidden = ph === "play" && !!meChar();
    if (ph === "lobby") renderLobby();
    if (ph === "play") {
      const me = meChar();
      $(".mine").hidden = !me;
      const w = $(".watch");
      if (!me && latest) {
        const freeBot = (t) => chars.some((c) => c.team === t && c.seat < 0);
        w.hidden = false;
        let h = "<span>旁觀中</span>"; for (let t = 1; t <= nTeams; t++) if (freeBot(t)) h += `<button type="button" class="t${t}" data-t="${t}">接手${TEAM_NAMES[t]}的電腦</button>`;
        w.innerHTML = h;
      } else w.hidden = true;
    }
  }
  function renderLobby() {
    if (!room) return;
    const seats = room.seats, mine = mySeat >= 0 ? seats[mySeat] : null;
    if (mine) pickKey = mine.ch;
    const team = (t) => {
      const rows = [];
      for (let i = (t - 1) * MAXTEAM; i < t * MAXTEAM; i++) {
        const s = seats[i], inUse = (i % MAXTEAM) < room.size;
        if (s) rows.push(`<div class="seatrow${i === mySeat ? " me" : ""}${s.on ? "" : " off"}"><span class="nm">${esc(s.name)}</span><span class="ch">${DEFS[s.ch] ? DEFS[s.ch].n : ""}</span></div>`);
        else rows.push(`<div class="seatrow empty"><span class="nm">${inUse ? "空位（電腦補）" : "空位"}</span><button type="button" data-seat="${i}">${mySeat >= 0 ? "換來這" : "坐這裡"}</button></div>`);
      }
      return `<div class="team t${t}"><h3>${TEAM_NAMES[t]}</h3>${rows.join("")}</div>`;
    };
    let th = ""; for (let t = 1; t <= room.teams; t++) th += team(t);
    $(".teams").innerHTML = th; $(".teams").dataset.n = room.teams;
    const picks = $(".picks");
    if (!picks.children.length) for (const k of DEF_KEYS) {
      const d = DEFS[k], b = document.createElement("button");
      b.type = "button"; b.className = "pick"; b.dataset.k = k;
      b.innerHTML = `<h3>${d.n}</h3><span class="w">${d.w}</span><span class="fl">${d.flavor}</span>`;
      picks.appendChild(b);
    }
    for (const b of picks.children) { b.setAttribute("aria-pressed", b.dataset.k === pickKey ? "true" : "false"); b.disabled = mySeat < 0; }
    const d = DEFS[pickKey];
    $(".detail").innerHTML = d.sk.map((s, i) => `<div><b>${["主招", "技能", "必殺"][i]}・${s[0]}</b><span>${s[1]}</span></div>`).join("");
    for (const b of wrap.querySelectorAll(".sz button")) { b.setAttribute("aria-pressed", +b.dataset.v === room.size ? "true" : "false"); b.disabled = mySeat < 0; }
    for (const b of wrap.querySelectorAll(".df button")) { b.setAttribute("aria-pressed", +b.dataset.v === room.diff ? "true" : "false"); b.disabled = mySeat < 0; }
    for (const b of wrap.querySelectorAll(".tm button")) { b.setAttribute("aria-pressed", +b.dataset.v === room.teams ? "true" : "false"); b.disabled = mySeat < 0; }
    const mp = $(".mp"); if (!mp.querySelector("button")) mp.insertAdjacentHTML("beforeend", MAP_KEYS.map((k) => `<button type="button" data-m="${k}">${MAPS[k].n}</button>`).join(""));
    for (const b of mp.querySelectorAll("button")) { b.setAttribute("aria-pressed", b.dataset.m === room.map ? "true" : "false"); b.disabled = mySeat < 0; }
    $(".mapd").textContent = MAPS[room.map] ? MAPS[room.map].d : "";
    $(".start").disabled = mySeat < 0;
    $(".lnote").textContent = mySeat < 0 ? "位子坐滿了，你在旁觀。有空位可以按「坐這裡」。" : room.watchers ? `另外有 ${room.watchers} 人在旁觀。` : "";
  }
  wrap.querySelector(".lobby").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return; audio();
    if (b.dataset.seat !== undefined) send({ a: "seat", i: +b.dataset.seat });
    else if (b.classList.contains("pick")) { pickKey = b.dataset.k; send({ a: "char", k: pickKey }); renderLobby(); const p = previews.find((p) => p.key === pickKey); if (p) p.next = 0; }
    else if (b.closest(".sz")) send({ a: "cfg", size: +b.dataset.v });
    else if (b.closest(".df")) send({ a: "cfg", diff: +b.dataset.v });
    else if (b.closest(".tm")) send({ a: "cfg", teams: +b.dataset.v });
    else if (b.closest(".mp")) send({ a: "cfg", map: b.dataset.m });
    else if (b.classList.contains("start")) send({ a: "start" });
  });
  $(".watch").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { audio(); send({ a: "late", team: +b.dataset.t }); } });
  $(".again").onclick = () => { audio(); send({ a: "again" }); };
  $(".pm-back").onclick = () => back();
  function showResult() {
    if (!result) return;
    const pct = result.pct, win = result.win;
    const t = $(".rTitle"); t.textContent = win ? TEAM_WIN[win] : "平手"; t.className = "rTitle t" + win;
    $(".rbar").innerHTML = pct.map((_, i) => `<i class="t${i + 1}"></i>`).join("");
    $(".rpct").innerHTML = pct.map((v, i) => `<span class="t${i + 1}">${TEAM_SHORT[i + 1]} ${v.toFixed(1)}%</span>`).join("");
    const rows = result.stats.slice().sort((x, y) => y.painted - x.painted), mvp = rows[0];
    $(".rTable").innerHTML = "<tr><th>名字</th><th>角色</th><th>塗地（平方步）</th><th>打暈</th><th>被暈</th></tr>" + rows.map((c) =>
      `<tr><td class="t${c.team}">${esc(c.name)}${c.seat >= 0 && c.seat === mySeat ? "（你）" : ""}${c === mvp ? "　✦ 最佳畫手" : ""}</td><td>${DEFS[c.key].n}</td><td>${c.painted}</td><td>${c.kos}</td><td>${c.deaths}</td></tr>`).join("");
    showPhase();
    $(".announce").classList.remove("on"); annT = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => pct.forEach((v, i) => { $(".rbar").children[i].style.width = v + "%"; })));
  }

  // ════════ 輸入 ════════
  const keys = new Set();
  const mouse = { x: 0, y: 0, used: -9, down: false };
  let btnHeld = false;
  const playing = () => room && room.phase === "play" && latest && latest.st === "play" && meChar();
  const onKeyDown = (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase(); keys.add(k);
    if (k === " " && playing()) e.preventDefault();
    if (!playing() || e.repeat) return;
    if (k === "k" || k === "q" || k === "shift") doAct(1, aimPoint());
    if (k === "l" || k === "e") doAct(2, aimPoint());
  };
  const onKeyUp = (e) => keys.delete(e.key.toLowerCase());
  const onBlur = () => { keys.clear(); mouse.down = false; btnHeld = false; };
  addEventListener("keydown", onKeyDown); addEventListener("keyup", onKeyUp); addEventListener("blur", onBlur);
  const stick = { on: false, id: -1, ox: 0, oy: 0, x: 0, y: 0 };
  const rel = (e) => { const r = wrap.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    audio();
    const [x, y] = rel(e);
    if (e.pointerType === "mouse") { mouse.x = x; mouse.y = y; mouse.used = clock; if (e.button === 0) mouse.down = true; if (e.button === 2 && playing()) doAct(1, aimPoint()); return; }
    if (stick.on) return;
    stick.on = true; stick.id = e.pointerId; stick.ox = x; stick.oy = y; stick.x = stick.y = 0;
    const s = $(".stick"); s.style.display = "block"; s.style.left = x + "px"; s.style.top = y + "px"; s.firstElementChild.style.transform = "";
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  const onPointerUp = (e) => { if (e.pointerType === "mouse" && e.button === 0) mouse.down = false; };
  addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = rel(e);
    if (e.pointerType === "mouse") { mouse.x = x; mouse.y = y; mouse.used = clock; return; }
    if (!stick.on || e.pointerId !== stick.id) return;
    let dx = x - stick.ox, dy = y - stick.oy; const L = Math.hypot(dx, dy), R = 48;
    if (L > R) { dx *= R / L; dy *= R / L; }
    stick.x = dx / R; stick.y = dy / R; $(".stick").firstElementChild.style.transform = `translate(${dx}px,${dy}px)`;
  });
  const endStick = (e) => { if (e.pointerId === stick.id) { stick.on = false; stick.x = stick.y = 0; $(".stick").style.display = "none"; } };
  canvas.addEventListener("pointerup", endStick); canvas.addEventListener("pointercancel", endStick);
  const bP = $(".bP");
  bP.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); audio(); btnHeld = true; try { bP.setPointerCapture(e.pointerId); } catch {} });
  for (const evn of ["pointerup", "pointercancel", "lostpointercapture"]) bP.addEventListener(evn, () => { btnHeld = false; });
  $(".bS").addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); audio(); if (playing()) doAct(1, aimPoint(true)); });
  $(".bU").addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); audio(); if (playing()) doAct(2, aimPoint(true)); });
  function doAct(w, [ax, az]) { const me = meChar(); if (me) { me.face = Math.atan2(ax - pred.x, az - pred.z); me.faceHold = .3; } send({ a: "act", w, ax: +ax.toFixed(2), az: +az.toFixed(2) }); }

  const RC = new T.Raycaster(), NDC = new T.Vector2(), PLANE = new T.Plane(new T.Vector3(0, 1, 0), 0), HIT = new T.Vector3();
  function aimPoint(fromButton) {
    const c = meChar(); if (!c) return [0, 0];
    const R = c.def.range + 1, cx = pred.x, cz = pred.z;
    const clampR = (x, z) => { const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz); return d > R ? [cx + dx / d * R, cz + dz / d * R] : [x, z]; };
    if (!fromButton && clock - mouse.used < 2.5) {
      NDC.set(mouse.x / VW * 2 - 1, -(mouse.y / VH) * 2 + 1); RC.setFromCamera(NDC, camera);
      if (RC.ray.intersectPlane(PLANE, HIT)) return clampR(HIT.x, HIT.z);
    }
    let best = null, bd = 1e9;
    for (const o of chars) if (o.team !== c.team && !o.dead) {
      const dx = o.x - cx, dz = o.z - cz, d = Math.hypot(dx, dz);
      const da = Math.abs(((Math.atan2(dx, dz) - c.face + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (d < R && da < 1.3 && d < bd) { bd = d; best = o; }
    }
    if (best) return [best.x, best.z];
    const r = Math.min(9, c.def.range * .8);
    return [cx + Math.sin(c.face) * r, cz + Math.cos(c.face) * r];
  }
  let sendT = 0, curMx = 0, curMz = 0;
  function readMove() {
    let mx = 0, mz = 0;
    if (keys.has("a") || keys.has("arrowleft")) mx--;
    if (keys.has("d") || keys.has("arrowright")) mx++;
    if (keys.has("w") || keys.has("arrowup")) mz--;
    if (keys.has("s") || keys.has("arrowdown")) mz++;
    if (stick.on) { mx += stick.x; mz += stick.y; }
    const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    return [mx, mz];
  }

  // ════════ 標題畫面（大廳）的四個角色 ════════
  const previews = DEF_KEYS.map((key, i) => {
    const b = makeModel(key, 1);
    const halo = new T.Mesh(new T.RingGeometry(1.0, 1.3, 36).rotateX(-Math.PI / 2), mat({ tone: 0, stroke: 0 })); halo.position.y = .06; b.g.add(halo);
    return { b, key, halo, x: (i - 1.5) * 4.2, z: -48, face: 0, moving: 0, ph: i * 1.7, ak: "", ap: 0, at: 0, ad: 0, fl: 0, next: 1 + i * .5 };
  });
  function syncPreviews(dt, show) {
    for (const p of previews) {
      p.b.g.visible = show; if (!show) continue;
      const sel = p.key === pickKey;
      p.halo.visible = sel; p.b.g.position.set(p.x, 0, p.z);
      p.face += ((sel ? Math.sin(clock * .8) * .35 : 0) - p.face) * Math.min(1, dt * 4);
      p.b.g.rotation.y = p.face;
      if (p.ak) { p.at += dt; p.ap = Math.min(1, p.at / p.ad); if (p.at >= p.ad) p.ak = ""; }
      p.fl = p.ak === "s" && p.key === "umbrella" ? F.shield : 0;
      if (sel) { p.next -= dt; if (p.next <= 0) { p.next = 2.2; p.ak = Math.random() < .6 ? "p" : "s"; p.at = 0; p.ad = p.key === "seal" ? .55 : p.ak === "s" && p.key === "umbrella" ? 1.2 : .4; } }
      POSES[p.key](p, p.b, dt);
    }
  }

  // ════════ 每一格 ════════
  const PV = new T.Vector3();
  const miniCtx = $(".mini").getContext("2d"), miniImg = miniCtx.createImageData(128, 128);
  let miniT = 0;
  function drawMini() {
    const d = miniImg.data;
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
      const o = owner[(j * 2) * TS + i * 2], p = (j * 128 + i) * 4;
      const c = o === 1 ? [36, 33, 30] : o === 2 ? [179, 38, 30] : o === 3 ? [36, 90, 122] : o === 255 ? [170, 160, 140] : [239, 232, 216];
      d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
    }
    miniCtx.putImageData(miniImg, 0, 0);
    miniCtx.save(); miniCtx.setLineDash([3, 2]); miniCtx.lineWidth = 1.5;
    for (const t in M.bases) {
      const b = M.bases[t], x = (b.x + A) / (2 * A) * 128, y = (b.z + A) / (2 * A) * 128;
      miniCtx.beginPath(); miniCtx.arc(x, y, BASE_R / (2 * A) * 128 + 1, 0, 6.3); miniCtx.strokeStyle = "#f6efe2"; miniCtx.stroke();
    }
    miniCtx.restore();
    for (const c of chars) {
      if (c.dead) continue;
      const x = (c.x + A) / (2 * A) * 128, y = (c.z + A) / (2 * A) * 128;
      miniCtx.beginPath(); miniCtx.arc(x, y, c.me ? 5 : 3.5, 0, 6.3);
      miniCtx.fillStyle = c.me ? "#f6efe2" : ["", "#5b554b", "#e8a59f", "#9cc3d8"][c.team]; miniCtx.fill();
      miniCtx.lineWidth = 1.5; miniCtx.strokeStyle = ["", "#1d1b18", "#7a1610", "#173f57"][c.team]; miniCtx.stroke();
    }
  }
  const lerpA = (a, b, k) => { let d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI; return a + d * k; };
  function interpChars(now, dt) {
    if (!snaps.length) return;
    const rt = now - 110;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = 0; i < snaps.length - 1; i++) if (snaps[i].rt <= rt && snaps[i + 1].rt >= rt) { a = snaps[i]; b = snaps[i + 1]; break; }
    const k = b.rt > a.rt ? Math.max(0, Math.min(1, (rt - a.rt) / (b.rt - a.rt))) : 1;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i], sa = a.cs[i], sb = b.cs[i]; if (!sa || !sb) continue;
      if (c.me) continue;
      if (c.snapNext || Math.hypot(sb[0] - sa[0], sb[1] - sa[1]) > 4) { c.x = sb[0]; c.z = sb[1]; c.snapNext = false; }
      else { c.x = sa[0] + (sb[0] - sa[0]) * k; c.z = sa[1] + (sb[1] - sa[1]) * k; }
      c.face = lerpA(sa[2], sb[2], k);
    }
    // 自己：本地預測＋慢慢對齊伺服器
    const me = meChar();
    if (me) {
      const live = latest && latest.st === "play" && !me.dead && !(me.fl & F.stun);
      const [mx, mz] = live ? [curMx, curMz] : [0, 0];
      if (live && !(me.fl & F.dash)) { const sp = speedAt(me, pred.x, pred.z); [pred.x, pred.z] = collide(pred.x + mx * sp * dt, pred.z + mz * sp * dt); }
      const kk = Math.min(1, dt * 10); pred.x += pred.corrX * kk; pred.z += pred.corrZ * kk; pred.corrX *= 1 - kk; pred.corrZ *= 1 - kk;
      me.x = pred.x; me.z = pred.z;
      me.faceHold = Math.max(0, (me.faceHold || 0) - dt);
      if (me.faceHold <= 0) { if (Math.hypot(mx, mz) > .1 && !me.ak) me.face = Math.atan2(mx, mz); else if (me.ak || me.fl & F.dash) me.face = latest.cs[chars.indexOf(me)][2]; }
      me.moving = Math.max(me.moving * .9, Math.min(1, Math.hypot(mx, mz)));
    }
  }
  function stepEffects(dt) {
    const E = effects;
    for (const b of E.balls) { b.t += dt; const k = Math.min(1, b.t / b.T); b.x = b.sx + (b.tx - b.sx) * k; b.z = b.sz + (b.tz - b.sz) * k; b.y = 1.5 + Math.sin(k * Math.PI) * (2 + b.T * 2.2) - k * 1.2; if (k >= 1) b.done = 1; }
    E.balls = E.balls.filter((b) => !b.done);
    for (const s of E.slashes) { s.x += s.vx * dt; s.z += s.vz * dt; s.life -= dt; for (const so of solids) if (so.r > 1 && !so.pond && Math.hypot(s.x - so.x, s.z - so.z) < so.r) s.life = 0; }
    E.slashes = E.slashes.filter((s) => s.life > 0);
    for (const p of E.sprays) { if (!p.rain) p.vy -= 20 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y <= .05) p.done = 1; }
    E.sprays = E.sprays.filter((p) => !p.done);
    for (const d of E.drops) { d.vy -= 26 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; if (d.y <= .05) d.done = 1; }
    E.drops = E.drops.filter((d) => !d.done);
    for (const f of E.fallers) { if (f.delay > 0) { f.delay -= dt; continue; } f.vy += (f.kind === "seal" ? -70 : 0) * dt; f.y += f.vy * dt; if (f.y <= (f.kind === "seal" ? .8 : 1.2)) f.done = 1; }
    E.fallers = E.fallers.filter((f) => !f.done);
    for (const w of E.waves) w.t += dt;
    E.waves = E.waves.filter((w) => w.t < w.dur + .4);
    for (const s of E.stamps) s.t += dt;
    E.stamps = E.stamps.filter((s) => s.t < 1.4);
  }
  function sync(dt) {
    const lobbyView = !room || room.phase === "lobby" || !chars.length;
    syncPreviews(dt, lobbyView);
    let si = 0;
    for (const c of chars) {
      const b = c.b, vis = !lobbyView && !c.dead && !((c.fl & F.inv) && Math.floor(clock * 12) % 2);
      b.g.visible = vis; b.g.position.set(c.x, 0, c.z); b.g.rotation.y = c.face;
      POSES[c.key](c, b, dt);
      if (c.fl & F.stun) b.rig.rotation.z = Math.sin(clock * 20) * .15;
      { const fl = !!(c.fl & F.flash), u = b.robe.uniforms;      // 被打中閃白
        u.uTone.value = fl ? 0 : b.robeTone; u.uAccent.value = fl ? 0 : b.robeAcc[0]; u.uAccent2.value = fl ? 0 : b.robeAcc[1]; }
      if (vis && si < 8) shUniform[si++].set(c.x, c.z, 1.15);
      if (lobbyView) { c.tag.style.display = "none"; continue; }
      c.tag.style.display = "";
      PV.set(c.x, 4.1, c.z).project(camera);
      c.tag.style.transform = `translate(${(PV.x * .5 + .5) * VW}px,${(-PV.y * .5 + .5) * VH}px) translate(-50%,-100%)`;
      const nm = c.me ? "你" : c.name;
      c.tagName.textContent = c.dead ? `${nm} ${c.dead.toFixed(1)}` : c.fl & F.stun ? `${nm}（暈）` : nm + (c.fl & F.big ? "・大筆" : "") + (c.fl & F.fast ? "・疾風" : "");
      c.tagHp.style.width = (c.hp / c.max * 100) + "%";
      c.tag.style.opacity = c.dead ? .7 : 1;
    }
    // 出生點的牌子：自己的寫「我方出生點」，別人的寫「塗不掉」，免得一直想去清
    const myTeam = lobbyView ? 0 : meChar()?.team || 0;
    for (const d of baseTags) {
      const team = +d.dataset.team, b = M.bases[team];
      if (lobbyView || !b) { d.style.display = "none"; continue; }
      const meC = meChar();
      if (team === myTeam && meC && Math.hypot(meC.x - b.x, meC.z - b.z) < BASE_R + 3) { d.style.display = "none"; continue; }   // 人就站在自己家，不用再標
      PV.set(b.x, 6.2, b.z).project(camera);
      if (PV.z > 1 || Math.abs(PV.x) > .95 || Math.abs(PV.y) > .9) { d.style.display = "none"; continue; }
      d.style.display = "";
      const txt = team === myTeam ? "我方出生點" : `${TEAM_NAMES[team]}出生點・塗不掉`;
      if (d.textContent !== txt) d.textContent = txt;
      d.style.transform = `translate(${(PV.x * .5 + .5) * VW}px,${(-PV.y * .5 + .5) * VH}px) translate(-50%,-100%)`;
    }
    const E = effects, bi = { 1: 0, 2: 0, 3: 0 }, di = { 1: 0, 2: 0, 3: 0 }, ci = { 1: 0, 2: 0, 3: 0 }, ki = { 1: 0, 2: 0, 3: 0 };
    for (const b of E.balls) { if (si < 10) shUniform[si++].set(b.x, b.z, .6); setM(ballsM[b.team], bi[b.team]++, b.x, b.y, b.z, clock * 5, b.big ? 1.4 : 1, b.big ? 1.25 : .9, b.big ? 1.4 : 1); }
    for (const d of E.drops) if (di[d.team] < 700) setM(dropsM[d.team], di[d.team]++, d.x, d.y, d.z, 0, 1, 1.4, 1);
    for (const p of E.sprays) if (di[p.team] < 700) setM(dropsM[p.team], di[p.team]++, p.x, p.y, p.z, 0, p.rain ? .8 : 1.3, p.rain ? 1.8 : 1.3, p.rain ? .8 : 1.3);
    for (const s of E.slashes) setM(crescM[s.team], ci[s.team]++, s.x, 1.1, s.z, s.a, s.big ? 1.5 : 1.1, 1, s.big ? 1.5 : 1.1);
    for (const f of E.fallers) {
      if (f.kind === "sword") setM(swordsM[f.team], ki[f.team]++, f.x, f.y + 1.3, f.z, f.a, 1, 1, 1);
      else if (si < 10) shUniform[si++].set(f.x, f.z, f.delay > 0 ? 5.5 * (1 - f.delay / .75) + 1 : 6.5);
    }
    groundMat.uniforms.uShN.value = si;
    for (; si < 10; si++) shUniform[si].set(0, 0, 0);
    for (const t of [1, 2, 3]) {
      for (const [m, n] of [[ballsM, bi], [dropsM, di], [crescM, ci], [swordsM, ki]]) { m[t].count = n[t]; m[t].visible = n[t] > 0; if (n[t]) m[t].instanceMatrix.needsUpdate = true; }
      for (const r of ringPool[t]) r.visible = false;
      for (const s of stampPool[t]) s.g.visible = false;
    }
    const used = { 1: 0, 2: 0, 3: 0 };
    for (const w of E.waves) {
      const ring = ringPool[w.team][used[w.team]++]; if (!ring) continue;
      const k = Math.min(1, w.t / w.dur), r = Math.max(.1, w.R * (1 - Math.pow(1 - k, 3)));
      ring.visible = true; ring.position.x = w.x; ring.position.z = w.z; ring.scale.set(r, 1, r);
      ring.material.uniforms.uFade.value = 1 - Math.max(0, (w.t - w.dur) / .4);
    }
    const su = { 1: 0, 2: 0, 3: 0 };
    const showStamp = (team, x, y, z, a, size) => { const s = stampPool[team][su[team]++]; if (!s) return null; s.g.visible = true; s.g.position.set(x, y, z); s.g.rotation.y = a; s.g.scale.set(size, size * .55, size); return s; };
    for (const s of E.stamps) {
      const y = .25 + Math.max(0, .12 - s.t) * 8, fade = 1 - Math.max(0, (s.t - .8) / .6);
      const p = showStamp(s.team, s.x, y * (s.size > 5 ? 2 : 1), s.z, s.a, s.size); if (p) for (const m of p.mats) m.uniforms.uFade.value = fade;
    }
    for (const f of E.fallers) if (f.kind === "seal" && f.delay <= 0) { const p = showStamp(f.team, f.x, f.y, f.z, f.a, 9.2); if (p) for (const m of p.mats) m.uniforms.uFade.value = 1; }
    const pk = !lobbyView && latest ? latest.pk : "";
    for (const k in pickupMeshes) pickupMeshes[k].visible = pk === k;
    if (pk) { pickupHolder.position.set(0, 1.7 + Math.sin(clock * 2.5) * .25, 0); pickupHolder.rotation.y = clock * 1.4; }
    for (const f of flags) f.uniforms.uWave.value = clock * 4;
    if (paintDirty) { paintTex.needsUpdate = true; paintDirty = false; }
    // 鏡頭
    const s = shake; shake = Math.max(0, shake - dt);
    const portrait = camera.fov > 45;
    if (lobbyView) {
      const dist = portrait ? 27 : 16;
      camera.position.set(Math.sin(clock * .15) * 1.2, portrait ? 7.5 : 5.2, -48 + dist); camera.lookAt(0, portrait ? -5 : -1.1, -48);
    } else {
      const [fx, fz] = focusPos(), cx = Math.max(-A + 6, Math.min(A - 6, fx)), cz = Math.max(-A + 2, Math.min(A + 2, fz));
      const V = VIEWS[viewI], h = (portrait ? V[3] : V[1]) * zoom, back = (portrait ? V[4] : V[2]) * zoom;
      camera.position.set(cx + rand(-s, s), h + rand(-s, s), cz + back);
      camera.lookAt(cx, V[5], cz - V[6]);
    }
    cullUpdate(false);
  }
  function hud(dt) {
    if (!latest) return;
    const left = latest.tl, m = Math.floor(Math.ceil(left) / 60), s = Math.ceil(left) % 60;
    $(".clock").textContent = latest.st === "count" ? "2:00" : `${m}:${String(s).padStart(2, "0")}`;
    $(".clock").classList.toggle("hurry", latest.st === "play" && left <= 10);
    const nt = latest.cnt.length - 1, tot = latest.cnt[nt];
    if ($(".terr").childElementCount !== nt) {
      $(".terr").innerHTML = Array.from({ length: nt }, (_, i) => `<i class="t${i + 1}"></i>`).join("");
      $(".pct").innerHTML = Array.from({ length: nt }, (_, i) => `<span class="t${i + 1}"></span>`).join("");
    }
    for (let t = 1; t <= nt; t++) { const v = latest.cnt[t - 1] / tot * 100; $(".terr").children[t - 1].style.width = v + "%"; $(".pct").children[t - 1].textContent = `${TEAM_SHORT[t]} ${v.toFixed(0)}%`; }
    const me = meChar();
    if (me) {
      const d = me.def;
      $(".hpb").style.width = (me.hp / me.max * 100) + "%"; $(".inkb").style.width = me.ink + "%";
      $(".ultf").style.setProperty("--f", me.ult + "%"); $(".bU").classList.toggle("ready", me.ult >= 100);
      $(".bP").classList.toggle("cool", me.ink < d.costs[0] || !!me.dead);
      $(".bS").classList.toggle("cool", me.ink < d.costs[1] || !!(me.fl & F.cdS) || !!me.dead);
    }
    for (const f of feedLines) { f.t += dt; if (f.t > 5) f.d.style.opacity = 0; }
    miniT -= dt; if (miniT <= 0) { miniT = .2; drawMini(); }
  }

  let raf = 0, last = performance.now();
  // 自動畫質：每 1.5 秒看一次平均幀時間，太慢就降解析度，一直很順就慢慢升回來
  let tuneAcc = 0, tuneN = 0, goodRuns = 0;
  function autoTune(ms) {
    if (ms > 250) return;
    tuneAcc += ms; tuneN++;
    if (tuneAcc < 1500) return;
    const avg = tuneAcc / tuneN; tuneAcc = tuneN = 0;
    fpsNow = Math.round(1000 / avg); applyQuality();
    if (qualI !== 0) return;
    if (avg > 21 && autoScale > minScale) { autoScale = Math.max(minScale, Math.round((autoScale - .1) * 100) / 100); goodRuns = 0; resize(); }
    else if (avg < 14.5 && autoScale < 1) { if (++goodRuns >= 3) { autoScale = Math.min(1, Math.round((autoScale + .1) * 100) / 100); goodRuns = 0; resize(); } }
    else goodRuns = 0;
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    autoTune(now - last);
    const dt = Math.min(.05, (now - last) / 1000); last = now; clock += dt;
    // 輸入：每 50ms 送一次
    if (playing()) {
      [curMx, curMz] = readMove();
      sendT -= dt;
      if (sendT <= 0) {
        sendT = .05; seq = (seq + 1) & 0xffff;
        const fire = keys.has("j") || keys.has(" ") || mouse.down || btnHeld;
        const [ax, az] = fire ? aimPoint(btnHeld) : [pred.x, pred.z];
        send({ a: "in", s: seq, mx: +curMx.toFixed(2), mz: +curMz.toFixed(2), f: fire ? 1 : 0, ax: +ax.toFixed(2), az: +az.toFixed(2) });
        pending.push({ s: seq, mx: curMx, mz: curMz }); if (pending.length > 30) pending.shift();
        if (fire) { const me = meChar(); if (me) { me.face = Math.atan2(ax - pred.x, az - pred.z); me.faceHold = .15; } }
      }
    } else { curMx = curMz = 0; }
    interpChars(now, dt);
    stepEffects(dt);
    if (room && room.phase !== "lobby") hud(dt);
    if (annT > 0) { annT -= dt; if (annT <= 0) $(".announce").classList.remove("on"); }
    sync(dt);
    postMat.uniforms.uBoil.value = Math.floor(clock * 6) % 97; postMat.uniforms.uTime.value = clock;
    const tR = window.__pm ? performance.now() : 0;
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(postScene, postCam);
    if (window.__pm) { const P = window.__pm, t2 = performance.now(); P.js = (P.js || 0) * .95 + (tR - now) * .05; P.rd = (P.rd || 0) * .95 + (t2 - tR) * .05; }
  }
  demoPaint();
  showPhase();
  if (new URLSearchParams(location.search).has("pmprof")) window.__pm = { renderer, scene, camera, rt, postScene, postCam, postMat, T };
  raf = requestAnimationFrame(frame);
  connect();

  return () => {
    closed = true;
    cancelAnimationFrame(raf);
    try { ws && ws.close(); } catch {}
    removeEventListener("keydown", onKeyDown); removeEventListener("keyup", onKeyUp); removeEventListener("blur", onBlur); removeEventListener("pointerup", onPointerUp);
    ro.disconnect();
    try { AC && AC.close(); } catch {}
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    paintTex.dispose(); rt.dispose(); postMat.dispose(); renderer.dispose(); try { renderer.forceContextLoss(); } catch {}
  };
}
