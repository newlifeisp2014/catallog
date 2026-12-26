// جوستك البلي 4 ثلاثي الأبعاد: كل دگمة قطعة وحدها وتتفاعل باللمس.
// الموديل: "DualShock 4 PlayStation Controller" by shaielwolf (Sketchfab), CC BY 4.0، انفصلت دگمه وانضغطت خاماته هنا.
import * as THREE from './three.min.js';

const $ = id => document.getElementById(id);
const HERE = new URL('./', import.meta.url).href;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- البيانات ---------- */
// [الاسم، القطعة الأصلية، عدد النقاط، عدد الفهارس، المركز، القياس، نص الأبعاد] بنفس ترتيب ملف pad.bin
const PARTS = [
  ["front","Front",10944,62538,[0.0,1.0617,1.6322],15.26121,[15.261,8.229,3.022]],
  ["back","Back",6688,36936,[0.0,-0.0331,-2.1904],15.30974,[15.31,9.323,4.737]],
  ["light","Back",657,3744,[0.0,7.3865,0.064],5.14452,[5.145,0.579,0.999]],
  ["touch","Touch_pad",830,4380,[0.0,6.0013,3.0431],5.22986,[5.23,2.946,1.144]],
  ["r3","Joysticks",761,4260,[4.8888,-0.0078,4.2217],2.80628,[2.806,2.806,2.123]],
  ["l3","Joysticks",761,4260,[-4.8888,-0.0078,4.2217],2.80628,[2.806,2.806,2.123]],
  ["up","Buttons",144,780,[-9.608,5.6575,4.3108],1.10991,[0.887,1.11,0.325]],
  ["left","Buttons",144,780,[-11.0326,4.2329,4.3108],1.10991,[1.11,0.887,0.325]],
  ["down","Buttons",144,780,[-9.608,2.8084,4.3108],1.10991,[0.887,1.11,0.325]],
  ["right","Buttons",144,780,[-8.1835,4.2329,4.3108],1.10992,[1.11,0.887,0.325]],
  ["triangle","Buttons",101,540,[9.6123,6.429,4.4282],0.99833,[0.998,0.998,0.214]],
  ["square","Buttons",101,540,[7.4155,4.2322,4.4299],0.99833,[0.998,0.998,0.212]],
  ["circle","Buttons",101,540,[11.8091,4.2322,4.4282],0.99833,[0.998,0.998,0.214]],
  ["ps","Buttons",161,900,[-0.0,-0.1918,3.0211],0.78591,[0.76,0.786,0.512]],
  ["options","Buttons",195,864,[6.248,7.3113,3.9015],0.79276,[0.463,0.793,0.306]],
  ["share","Buttons",195,864,[-6.248,7.3113,3.9014],0.79275,[0.463,0.793,0.306]],
  ["cross","Buttons",101,540,[9.6123,2.0354,4.4282],0.99833,[0.998,0.998,0.214]],
  ["trim","Triggers",804,3984,[0.0,9.3999,0.3998],11.30552,[11.306,0.424,0.518]],
  ["l1","Triggers",570,3024,[-9.3633,9.5128,1.9885],1.99076,[1.991,0.546,1.137]],
  ["l2","Triggers",1324,7260,[-9.3044,8.2088,-1.927],1.85629,[1.786,1.714,1.856]],
  ["r1","Triggers",570,3024,[9.3633,9.5128,1.9885],1.99076,[1.991,0.546,1.137]],
  ["r2","Triggers",1324,7260,[9.3044,8.2088,-1.927],1.85629,[1.786,1.714,1.856]],
  ["headphone_jack","Headphone_jack",1054,5844,[0.0055,-1.8371,1.8252],1.50067,[1.501,0.511,0.525]],
  ["screws_usb","Screws_USB",5725,32808,[-0.0,0.1898,-4.078],12.461,[12.461,6.282,2.783]]
];
// القطعة الأصلية: [ملفات الخامة، بيها نتوءات؟، تتلون؟]
const MATS = {
  Front: ['front', 0, 1], Back: ['back', 1, 1], Touch_pad: ['pad', 0, 1], Joysticks: ['stick', 1, 0],
  Buttons: ['btn', 0, 0], Triggers: ['trig', 1, 0], Headphone_jack: ['jack', 0, 0], Screws_USB: ['screw', 1, 0],
};
// الدگمة: [اسمها، لون ضوّها]
const KEYS = {
  triangle: ['زر المثلث', '#19c9b4'], circle: ['زر الدائرة', '#ff4d57'], cross: ['زر الإكس', '#4d8dff'], square: ['زر المربع', '#f06bd0'],
  up: ['السهم الفوگ', '#ffc21f'], down: ['السهم الجوه', '#ffc21f'], left: ['السهم اليسار', '#ffc21f'], right: ['السهم اليمين', '#ffc21f'],
  l1: ['L1', '#ff8a1f'], r1: ['R1', '#ff8a1f'], l2: ['زناد L2', '#ff8a1f'], r2: ['زناد R2', '#ff8a1f'],
  l3: ['العصا اليسرى', '#9be22d'], r3: ['العصا اليمنى', '#9be22d'],
  share: ['زر Share', '#5fd0ff'], options: ['زر Options', '#5fd0ff'], ps: ['زر PS', '#3f6dff'], touch: ['لوحة اللمس', '#5fd0ff'],
};
// اسم اللون، لون الجوستك (فارغ = الأسود الأصلي)، أرضية الصفحة، الكتابة، كلمة NEWLIFE
const COLORS = [
  ['أسود', '', '#6d33e0', '#ffffff', '#ffc21f'],
  ['أبيض', '#a3a3ab', '#140d2b', '#ffffff', '#f59e0b'],
  ['أحمر', '#84050f', '#ffc2b5', '#3d0309', '#c00d1e'],
  ['أزرق', '#0a2f9a', '#ffbf2e', '#0a1c52', '#0a1c52'],
];
const DOT = ['#1b1b20', '#dcdce2', '#c00d1e', '#1546c8'];

/* ---------- بطاقة الأسعار: قبل كلشي حتى تشتغل لو الجوستك ما طلع ---------- */
let last = null;
const card = on => { $('card').inert = !on; $('card').dataset.open = on ? 1 : 0; if (on) { last = document.activeElement; $('close').focus({ preventScroll: true }); } else last?.focus({ preventScroll: true }); };
$('prices').onclick = () => card(true); $('close').onclick = () => card(false);
addEventListener('keydown', e => { if (e.key === 'Escape' && $('card').dataset.open === '1') card(false); });

/* ---------- المشهد ---------- */
let renderer;
// إذا الجهاز ما يعرض 3D أو الملف ما وصل: صورة ثابتة بدل صفحة فارغة
const say = t => { clearTimeout(window.padTimer); $('msg').textContent = t; $('still').hidden = false; $('still').src = HERE + 'controller.webp'; $('spin').hidden = $('colors').hidden = $('keys').hidden = $('hint').hidden = true; };
try { renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, alpha: true }); }
catch { say('جهازك ما يعرض الجوستك المتحرك، وهاي صورته'); throw new Error('WebGL unavailable'); }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 5, 300);
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(new THREE.RoomEnvironment(), .03).texture;
scene.environmentIntensity = 1.1;
const lamp = (c, i, x, y, z) => { const l = new THREE.DirectionalLight(c, i); l.position.set(x, y, z); scene.add(l); };
lamp('#fff', 1.7, -14, 22, 30); lamp('#fff', 1.1, 22, 14, -18); lamp('#fff', .8, -24, 4, -14);
const pad = new THREE.Group(); scene.add(pad);

const loader = new THREE.TextureLoader(), aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
const tex = (n, srgb) => loader.loadAsync(HERE + n + '.webp').then(t => {
  t.flipY = false; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
});
const tint = { uShell: { value: new THREE.Color('#111') }, uTint: { value: 0 } };
function dye(mat) {       // يصبغ السواد بس، والكتابة والعلامات تبقى مثل ما هي
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, tint);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uShell;uniform float uTint;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nfloat dk=1.-smoothstep(.03,.12,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)));\ndiffuseColor.rgb=mix(diffuseColor.rgb,uShell,dk*uTint);');
  };
}
async function getBin() {
  if (window.PAD_B64) return Uint8Array.from(atob(window.PAD_B64), c => c.charCodeAt(0)).buffer;
  const r = await fetch(HERE + 'pad.bin'); if (!r.ok) throw new Error('pad.bin ' + r.status);
  return r.arrayBuffer();
}

/* ---------- الدگم ---------- */
const keys = {}, solid = [];
const lightMat = new THREE.MeshStandardMaterial({ color: '#05070f', emissive: '#2a4dff', emissiveIntensity: 3.2, roughness: .5 });
const lit = { now: new THREE.Color('#2a4dff'), to: new THREE.Color('#2a4dff') };
// مكان المفصل نسبة لمركز القطعة، وشلون تتحرك من تنضغط (v من 0 إلى 1)
const PIVOT = { l3: [0, 0, -3.4], r3: [0, 0, -3.4], l2: [0, .3, 1.5], r2: [0, .3, 1.5] };
const MOVE = {
  l1: (g, v) => { g.position.y -= .3 * v; g.position.z -= .12 * v; }, l2: (g, v) => { g.rotation.x = -.3 * v; },
  share: (g, v) => { g.position.y -= .06 * v; g.position.z -= .2 * v; }, ps: (g, v) => { g.position.z -= .16 * v; },
  touch: (g, v) => { g.position.z -= .13 * v; g.position.y -= .03 * v; }, l3: (g, v, k) => { g.position.z -= .28 * v; g.rotation.set(-k.ty, k.tx, 0); },
};
MOVE.r1 = MOVE.l1; MOVE.r2 = MOVE.l2; MOVE.r3 = MOVE.l3; MOVE.options = MOVE.share;
const push = (g, v) => { g.position.z -= .24 * v; };

async function build() {
  const names = Object.entries(MATS);
  const [bin, ...sets] = await Promise.all([getBin(), ...names.map(([, [f, n]]) => Promise.all([tex(f + '_c', true), tex(f + '_r'), n ? tex(f + '_n') : null]))]);
  const mats = {};
  names.forEach(([m, [, n, d]], i) => {
    const [map, r, nm] = sets[i];
    const mat = mats[m] = new THREE.MeshStandardMaterial({ map, roughnessMap: r, metalnessMap: r, metalness: 1, roughness: 1 });
    if (nm) { mat.normalMap = nm; mat.normalScale.set(1, -1); }
    if (d) dye(mat);
    if (m === 'Front' || m === 'Back') mat.side = THREE.DoubleSide;   // حتى ما يبين اللي وراه من الفراغ الرفيع حوالين لوحة اللمس
  });
  let o = 0; const pad4 = n => n + 3 & ~3;
  for (const [name, mesh, nv, ni, c, h, d] of PARTS) {
    const g = new THREE.BufferGeometry();
    const q = new Int16Array(bin, o, nv * 3); o += pad4(nv * 6);
    const pos = new Float32Array(nv * 3); for (let i = 0; i < pos.length; i++) pos[i] = q[i] / 32767 * h;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Int16Array(bin, o, nv * 2), 2, true)); o += nv * 4;
    const n4 = new Int8Array(bin, o, nv * 4), nor = new Float32Array(nv * 3); o += nv * 4;
    for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) nor[i * 3 + a] = n4[i * 4 + a] / 127;
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, o, ni), 1)); o += pad4(ni * 2);
    const key = KEYS[name];
    const mat = name === 'light' ? lightMat : key ? mats[mesh].clone() : mats[mesh];
    if (key && MATS[mesh][2]) dye(mat);
    const m = new THREE.Mesh(g, mat); solid.push(m);
    if (!key) { m.position.set(...c); pad.add(m); continue; }
    const p = PIVOT[name] || [0, 0, 0], grp = new THREE.Group();
    m.position.set(-p[0], -p[1], -p[2]); m.userData.key = name; grp.add(m); pad.add(grp);
    mat.emissive.set(key[1]); mat.emissiveIntensity = 0;
    keys[name] = { name, g: grp, mat, home: new THREE.Vector3(c[0] + p[0], c[1] + p[1], c[2] + p[2]), c, d, v: 0, s: 0, on: 0, glow: 0, tx: 0, ty: 0, txTo: 0, tyTo: 0, vx: 0, vy: 0, hold: 0 };
  }
}

/* ظل خفيف جوه الجوستك */
const sc = document.createElement('canvas'); sc.width = sc.height = 128;
{ const g = sc.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,.45)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(34, 16), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, toneMapped: false }));
shadow.rotation.x = -Math.PI / 2; shadow.position.y = -13; scene.add(shadow);

/* ---------- اللمس ---------- */
const fingers = new Map(), ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), P = new THREE.Vector3();
const cv = renderer.domElement;
function hit(e) {
  const b = cv.getBoundingClientRect();
  ndc.set((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2);
  ray.setFromCamera(ndc, camera);
  const h = ray.intersectObjects(solid, false)[0]; if (!h) return null;
  if (h.object.userData.key) return h.object.userData.key;
  // الإصبع أكبر من الدگمة: إذا اللمسة يمها تنحسب عليها
  pad.worldToLocal(P.copy(h.point)); let best = 1.15, who = null;
  for (const k of Object.values(keys)) {
    const q = i => Math.max(Math.abs(P.getComponent(i) - k.c[i]) - k.d[i], 0), d = Math.hypot(q(0), q(1), q(2));
    if (d < best) { best = d; who = k.name; }
  }
  return who;
}
const tried = new Set(), total = Object.keys(KEYS).length;
let still = 0, spinOn = !calm;
function down(name) {
  const k = keys[name]; k.on++; k.hold = performance.now() + 130; k.glow = 1;
  lit.to.set(KEYS[name][1]); still = performance.now() + 6000;
  $('name').textContent = KEYS[name][0]; $('name').style.setProperty('--k', KEYS[name][1]); $('name').dataset.on = 1;
  tried.add(name);
  $('count').textContent = tried.size === total ? 'عفية، جربتهن كلهن' : `جربت ${tried.size} من ${total}`;
  try { navigator.vibrate?.(name === 'l2' || name === 'r2' ? 28 : 14); } catch { /* الجهاز ما بي هزاز */ }
}
function up(name) { const k = keys[name]; k.on = Math.max(0, k.on - 1); if (!k.on) k.txTo = k.tyTo = 0; }
cv.addEventListener('pointerdown', e => {
  if (e.button || !ready) return;
  still = performance.now() + 6000;
  const name = hit(e); if (!name) return;
  fingers.set(e.pointerId, { name, x: e.clientX, y: e.clientY }); down(name);
  if (name === 'l3' || name === 'r3') { e.stopImmediatePropagation(); try { cv.setPointerCapture(e.pointerId); } catch { /* اللمسة خلصت */ } }
});
cv.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse' && !e.buttons && ready) cv.style.cursor = hit(e) ? 'pointer' : 'grab';
  const f = fingers.get(e.pointerId); if (!f) return; still = performance.now() + 6000;
  if (f.name !== 'l3' && f.name !== 'r3') return;
  const k = keys[f.name], dx = (e.clientX - f.x) / 46, dy = (e.clientY - f.y) / 46;
  const l = Math.max(1, Math.hypot(dx, dy)), back = camera.position.z < 0 ? -1 : 1;
  k.txTo = dx / l * .3 * back; k.tyTo = -dy / l * .3;
});
const lift = e => { const f = fingers.get(e.pointerId); if (f) { fingers.delete(e.pointerId); up(f.name); } };
addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
addEventListener('blur', () => { fingers.forEach(f => up(f.name)); fingers.clear(); });

const orbit = new THREE.OrbitControls(camera, cv);
Object.assign(orbit, { enableDamping: true, enablePan: false, autoRotateSpeed: 1.8, minPolarAngle: .35, maxPolarAngle: 2.5 });
let base = 0;
function size() {
  // اللوحة تغطي الصفحة كلها حتى الجوستك ما ينقص من التكبير، ومركزه يبقى بنص المكان الفارغ
  const st = $('stage'), w = innerWidth, H = st.parentElement.clientHeight, h = st.clientHeight, top = st.offsetTop; if (!w || !h) return;
  cv.style.top = -top + 'px'; cv.style.height = H + 'px';
  renderer.setSize(w, H, false); camera.aspect = w / H; camera.setViewOffset(w, H, 0, H / 2 - top - h / 2, w, H);
  const need = Math.max(16.9 / camera.aspect, 16 * H / h) / Math.tan(THREE.MathUtils.degToRad(15)), dir = camera.position.clone();
  if (!base) dir.set(-.22, .3, 1);
  camera.position.copy(dir.setLength(base ? dir.length() * need / base : need)); base = need;
  orbit.minDistance = need * .45; orbit.maxDistance = need * 1.4; camera.far = need * 3; camera.updateProjectionMatrix();
}
size(); new ResizeObserver(size).observe($('stage'));

/* ---------- الأزرار مال الصفحة ---------- */
function spin(on) { spinOn = on; still = 0; $('spin').textContent = on ? 'وكف الدوران' : 'خليه يفتر'; $('spin').setAttribute('aria-pressed', on); }
$('spin').onclick = () => spin(!spinOn); spin(spinOn);
function paint(i) {
  const [, shell, bg, ink, word] = COLORS[i], st = document.documentElement.style;
  tint.uTint.value = shell ? 1 : 0; if (shell) tint.uShell.value.set(shell);
  st.setProperty('--bg', bg); st.setProperty('--ink', ink); st.setProperty('--word', word);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg);
  [...$('colors').children].forEach((b, k) => b.setAttribute('aria-pressed', k === i));
}
COLORS.forEach((c, i) => {
  const b = document.createElement('button'), s = document.createElement('i'); b.type = 'button'; b.setAttribute('aria-label', c[0]); s.style.background = DOT[i];
  b.append(s); b.onclick = () => paint(i); $('colors').append(b);
});
paint(0);
// نفس الدگم للي يستخدم الكيبورد
for (const n in KEYS) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = KEYS[n][0];
  b.onclick = () => { if (ready) { down(n); setTimeout(up, 160, n); } }; $('keys').append(b);
}

/* ---------- الحركة ---------- */
let ready = false;
const timer = new THREE.Timer(); timer.connect(document);
const spring = (x, v, to, dt, k, c) => { v += ((to - x) * k - v * c) * dt; return [x + v * dt, v]; };
function frame() {
  timer.update(); let dt = Math.min(timer.getDelta(), .05); const now = performance.now(), t = timer.getElapsed();
  orbit.autoRotate = spinOn && !fingers.size && now > still && $('card').dataset.open !== '1'; orbit.update(dt);
  pad.position.y = calm ? 0 : Math.sin(t * 1.2) * .3;
  for (const k of Object.values(keys)) {
    const to = k.on || now < k.hold ? 1 : 0;
    if (calm) { k.v = to; k.tx = k.txTo; k.ty = k.tyTo; }
    else for (let i = 0; i < 4; i++) {
      [k.v, k.s] = spring(k.v, k.s, to, dt / 4, 900, 42);
      [k.tx, k.vx] = spring(k.tx, k.vx, k.txTo, dt / 4, 420, 20); [k.ty, k.vy] = spring(k.ty, k.vy, k.tyTo, dt / 4, 420, 20);
    }
    k.glow = to ? 1 : Math.max(0, k.glow - dt * 2.2); k.mat.emissiveIntensity = k.glow * (k.name === 'touch' ? .3 : .55);
    k.g.position.copy(k.home); (MOVE[k.name] || push)(k.g, k.v, k);
  }
  lit.now.lerp(lit.to, calm ? 1 : 1 - Math.exp(-dt * 10)); lightMat.emissive.copy(lit.now);
  renderer.render(scene, camera);
}
build().then(() => {
  ready = true; clearTimeout(window.padTimer); $('msg').hidden = true; renderer.setAnimationLoop(frame);
  window.pad3d = { renderer, scene, camera, orbit, frame, keys, tried, paint, spin, hit, pad, tint };
}).catch(e => { console.error(e); say('ما وصل الجوستك المتحرك، حدّث الصفحة وجرب مرة ثانية'); });
