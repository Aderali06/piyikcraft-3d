/* PiyikCraft — studio video berbasis kode dua mode (standalone, statis):
   3D Sculta + Three.js dan 2D Canvas.
   Sculta WASM membangun model, Three.js menganimasi, Canvas 2D overlay,
   Mediabunny + WebCodecs export. Semua jalan di browser. */
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js?v=20261224';
import { RoomEnvironment } from '../vendor/environments/RoomEnvironment.js?v=20261224';
import { loadSculta } from '../vendor/sculta/edge.mjs?v=20261224';

const $ = (id) => document.getElementById(id);
const els = {
  code: $('code'), log: $('log'), build: $('build'), glb: $('download-glb'),
  engine: $('engine-status'), model: $('model-status'), expStatus: $('export-status'),
  preview: $('preview'), wrap: $('preview-wrap'), play: $('play'), scrub: $('scrub'),
  time: $('time-label'), camera: $('camera'), ratio: $('ratio'), duration: $('duration'),
  turns: $('turns'), background: $('background'), format: $('format'),
  resolution: $('resolution'), fps: $('fps'), zoom: $('zoom'), zoomLabel: $('zoom-label'),
  caption: $('caption'), floorShadow: $('floor-shadow'), warning: $('alpha-warning'),
  exportBtn: $('export'), progress: $('export-progress'),
  codeLabel: $('code-label'), chips3d: $('chips-3d'), chips2d: $('chips-2d'),
  hint2d: $('mode2d-hint'), ratioConfig: $('ratio-config'),
};
const ctx2d = els.preview.getContext('2d', { willReadFrequently: true });

function log(msg) {
  const t = new Date().toLocaleTimeString('id-ID', { hour12: false });
  els.log.textContent += `\n[${t}] ${msg}`;
  els.log.scrollTop = els.log.scrollHeight;
}
function setStatus(el, txt, cls) { el.textContent = txt; el.className = cls || ''; }

/* ---------- Three.js scene ---------- */
const glCanvas = document.createElement('canvas');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
} catch (e) {
  setStatus(els.engine, 'WebGL tidak tersedia di browser ini', 'err');
  log('ERROR WebGL: ' + e.message + ' — coba browser Chrome/Edge terbaru dengan akselerasi GPU aktif.');
  throw e;
}
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;
glCanvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  log('ERROR: konteks WebGL hilang (GPU reset / memori habis). Muat ulang halaman untuk lanjut.');
  setStatus(els.model, 'Model: konteks WebGL hilang, muat ulang halaman', 'err');
});

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 300);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x1a1408, 0.55));
const key = new THREE.DirectionalLight(0xfff1d6, 2.6);
key.position.set(4, 6, 5);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = -4; key.shadow.camera.right = 4;
key.shadow.camera.top = 4; key.shadow.camera.bottom = -4;
key.shadow.bias = -0.0004;
scene.add(key);
const rim = new THREE.DirectionalLight(0x7dd3fc, 1.1);
rim.position.set(-5, 3, -4);
scene.add(rim);
const glow = new THREE.PointLight(0xffa63d, 6, 12, 1.8);
glow.position.set(0, 0.4, 1.6);
scene.add(glow);

/* Bintang latar (hanya mode malam) */
const starGeo = new THREE.BufferGeometry();
{
  const n = 900, pos = new Float32Array(n * 3);
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1), r = 60 + rnd() * 40;
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.9 - 6;
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
}
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
  color: 0xcfe0ff, size: 0.55, sizeAttenuation: true, transparent: true, opacity: 0.85, depthWrite: false,
}));
scene.add(stars);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(14, 48),
  new THREE.ShadowMaterial({ opacity: 0.38 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const modelGroup = new THREE.Group();   /* putaran + melayang */
const modelInner = new THREE.Group();   /* offset ke pusat bbox */
modelGroup.add(modelInner);
scene.add(modelGroup);

let modelRadius = 1.4, modelHalfHeight = 1.2, baseDist = 6.5, glbBytes = null, modelName = 'lentera-ramadan';

function fitDistance() {
  const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
  const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
  const half = Math.min(vHalf, hHalf);
  /* isi ~70% frame: ruang aman untuk push-in dan orbit tanpa terpotong */
  baseDist = modelRadius / (Math.tan(half) * 0.70);
}

/* ---------- Kamera: preset halus, loop seamless, deterministik ---------- */
function cameraAt(p) {
  const w = p * Math.PI * 2;
  const zoom = Number(els.zoom.value) / 100;
  let az = 0, el = 0.16, dist = baseDist, fov = 40, roll = 0;
  switch (els.camera.value) {
    case 'klasik': /* melayang pelan, sapuan ~5,7 derajat */
      az = 0.05 * Math.sin(w); el = 0.16 + 0.02 * Math.sin(w + 1.0); break;
    case 'push-in': /* dolly masuk-keluar, busur tunggal ~4 derajat */
      dist = baseDist * (1 - 0.18 * (0.5 - 0.5 * Math.cos(w)));
      az = 0.035 * Math.sin(w); el = 0.15 + 0.015 * Math.sin(w + 0.6); break;
    case 'orbit-rendah': /* sudut hero rendah, kecepatan sudut konstan, melawan putaran objek */
      az = -w; el = 0.06; dist = baseDist * 1.02; break;
    case 'orbit-360':
      az = -w; el = 0.22; dist = baseDist * 1.02; break;
    case 'crane': /* turun dari tinggi ke sejajar mata, sapuan ~11,5 derajat */
      el = 0.30 + 0.10 * Math.cos(w); az = 0.03 * Math.sin(w); dist = baseDist * 1.03; break;
    case 'zoom-dramatis': /* dolly zoom: FOV 25<->47, ukuran objek hampir tetap */
      fov = 36 - 11 * Math.cos(w);
      dist = baseDist * Math.tan(THREE.MathUtils.degToRad(20)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
      az = 0.02 * Math.sin(w); el = 0.16; break;
    case 'handheld': /* ayunan sangat kecil: simpangan puncak ~4 piksel di 720p */
      az = 0.0028 * Math.sin(w) + 0.0013 * Math.sin(2 * w + 1.3);
      el = 0.16 + 0.0020 * Math.sin(w + 0.7) + 0.0009 * Math.sin(2 * w);
      roll = 0.0016 * Math.sin(w + 2.0); break;
  }
  dist /= zoom;
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(
    dist * Math.cos(el) * Math.sin(az),
    dist * Math.sin(el),
    dist * Math.cos(el) * Math.cos(az)
  );
  camera.lookAt(0, 0, 0);
  if (roll) camera.rotateZ(roll);
}

/* ---------- Caption overlay (kedua mode) ---------- */
function drawCaption(W, H) {
  const cap = els.caption.value.trim();
  if (!cap) return;
  const fs = Math.round(H * 0.045);
  ctx2d.font = `700 ${fs}px system-ui, sans-serif`;
  ctx2d.textAlign = 'center'; ctx2d.textBaseline = 'bottom';
  ctx2d.shadowColor = 'rgba(0,0,0,0.65)'; ctx2d.shadowBlur = fs * 0.25;
  ctx2d.fillStyle = '#ffffff';
  ctx2d.fillText(cap, W / 2, H - H * 0.05, W * 0.92);
  ctx2d.shadowBlur = 0;
}

/* ---------- Render satu frame ke canvas komposit ---------- */
function renderFrame(p) {
  if (mode === '2d') renderFrame2D(p); else renderFrame3D(p);
}
function renderFrame3D(p) {
  const w = p * Math.PI * 2;
  const turns = Number(els.turns.value);
  modelGroup.rotation.y = turns * w;
  modelGroup.position.y = 0.05 * Math.sin(w); /* melayang lembut, periodik */
  glow.intensity = 6 + 0.8 * Math.sin(w * 3 + 1.2) * Math.sin(w * 2);
  const bg = els.background.value;
  stars.visible = bg === 'malam';
  ground.visible = els.floorShadow.checked;
  cameraAt(p);
  renderer.setClearColor(0x000000, 0);
  renderer.render(scene, camera);

  const W = els.preview.width, H = els.preview.height;
  ctx2d.clearRect(0, 0, W, H);
  if (bg === 'malam') {
    const g = ctx2d.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1024'); g.addColorStop(0.55, '#101a36'); g.addColorStop(1, '#1b2440');
    ctx2d.fillStyle = g; ctx2d.fillRect(0, 0, W, H);
  } else if (bg === 'chroma') {
    ctx2d.fillStyle = '#00b140'; ctx2d.fillRect(0, 0, W, H);
  }
  ctx2d.drawImage(glCanvas, 0, 0, W, H);
  if (bg === 'malam') { /* vignette lembut */
    const v = ctx2d.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx2d.fillStyle = v; ctx2d.fillRect(0, 0, W, H);
  }
  drawCaption(W, H);
}

/* ---------- Mode 2D Canvas ---------- */
let mode = '3d';
let code3d = els.code.value, code2d = null, name2d = 'kipas-emas-imlek';
let draw2d = null, config2d = null, draw2dError = false;
const math2d = {
  seededRandom(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); },
  clamp(v, a, b) { return Math.min(b, Math.max(a, v)); },
  lerp(a, b, t) { return a + (b - a) * t; },
};
function renderFrame2D(p) {
  const W = els.preview.width, H = els.preview.height;
  ctx2d.clearRect(0, 0, W, H);
  const bg = els.background.value;
  if (bg === 'chroma') { ctx2d.fillStyle = '#00b140'; ctx2d.fillRect(0, 0, W, H); }
  else if (bg === 'malam') {
    ctx2d.fillStyle = (config2d && config2d.background) || '#101a36';
    ctx2d.fillRect(0, 0, W, H);
  } /* transparan: canvas dibiarkan kosong sebelum kode menggambar */
  if (draw2d && !draw2dError) {
    const dur = Number(els.duration.value), fps = Number(els.fps.value);
    try {
      ctx2d.save();
      /* Gambar selalu di ruang koordinat config (mis. 1920x1080), diskalakan
         ke ukuran canvas saat ini. Tanpa ini sprite berukuran piksel tetap
         di kode (kipas 560px, ornamen 680px) berubah proporsi terhadap
         frame: preview 1280x720 terlihat besar/terpotong, export 1920x1080
         terlihat kecil/kosong. Skala uniform + tengah supaya tidak melar
         bila rasio pilihan beda dari rasio config. */
      const cw = config2d && config2d.width > 0 ? config2d.width : W;
      const ch = config2d && config2d.height > 0 ? config2d.height : H;
      const s = Math.min(W / cw, H / ch);
      ctx2d.translate((W - cw * s) / 2, (H - ch * s) / 2);
      ctx2d.scale(s, s);
      draw2d(ctx2d, {
        time: p * dur, width: cw, height: ch, progress: p,
        frame: Math.round(p * dur * fps), duration: dur, fps, math: math2d,
      });
      ctx2d.restore();
    } catch (e) {
      try { ctx2d.restore(); } catch (_) {}
      draw2dError = true;
      setStatus(els.model, 'Kode 2D: error saat menggambar', 'err');
      log('ERROR draw() kode 2D: ' + e.message + ' — perbaiki kode lalu tekan Jalankan Kode 2D.');
    }
  }
  drawCaption(W, H);
}
function ensureOption(select, value, label) {
  if (![...select.options].some((o) => o.value === String(value))) {
    const o = document.createElement('option');
    o.value = String(value); o.textContent = label;
    select.appendChild(o);
  }
  select.value = String(value);
}
async function loadCode2D() {
  draw2dError = false;
  setStatus(els.model, 'Kode 2D: menjalankan…');
  const url = URL.createObjectURL(new Blob([els.code.value], { type: 'text/javascript' }));
  try {
    const mod = await import(url);
    if (typeof mod.draw !== 'function')
      throw new Error('tidak ada export function draw(ctx, state) di kode ini');
    draw2d = mod.draw;
    config2d = mod.config || {};
    const c = config2d;
    if (c.duration > 0) ensureOption(els.duration, c.duration, c.duration + ' detik');
    if (c.fps > 0) ensureOption(els.fps, c.fps, c.fps + ' fps');
    if (c.width > 0 && c.height > 0) {
      const ar = c.width / c.height;
      if (Math.abs(ar - 16 / 9) < 0.01) els.ratio.value = '16:9';
      else if (Math.abs(ar - 9 / 16) < 0.01) els.ratio.value = '9:16';
      else if (Math.abs(ar - 1) < 0.01) els.ratio.value = '1:1';
      else {
        els.ratioConfig.hidden = false;
        els.ratioConfig.textContent = `Sesuai config (${c.width}x${c.height})`;
        els.ratio.value = 'config';
      }
    }
    applyRatio(); updateTimeLabel(); syncAlphaUI();
    els.exportBtn.disabled = false;
    setStatus(els.model, 'Kode 2D jalan: ' + name2d, 'ok');
    log(`Kode 2D "${name2d}" jalan: durasi ${els.duration.value} dtk, ${els.fps.value} fps, ` +
        `rasio ${els.ratio.value}, latar config ${c.background || '(tidak ada)'}.`);
  } catch (e) {
    draw2d = null;
    setStatus(els.model, 'Kode 2D: gagal dijalankan', 'err');
    log('ERROR menjalankan kode 2D: ' + e.message +
      ' — format kode 2D butuh export const config dan export function draw(ctx, state); import eksternal tidak didukung.');
  } finally { URL.revokeObjectURL(url); }
}

function setSize(W, H) {
  els.preview.width = W; els.preview.height = H;
  glCanvas.width = W; glCanvas.height = H;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  fitDistance();
}
const RATIO_SIZE = { '16:9': [1280, 720], '9:16': [720, 1280], '1:1': [960, 960] };
function applyRatio() {
  let W, H;
  if (els.ratio.value === 'config' && config2d && config2d.width > 0) {
    const scale = 1280 / Math.max(config2d.width, config2d.height);
    W = Math.round(config2d.width * scale); H = Math.round(config2d.height * scale);
  } else [W, H] = RATIO_SIZE[els.ratio.value] || RATIO_SIZE['16:9'];
  setSize(W, H);
  renderFrame(progress);
}

/* ---------- Preview transport: langkah waktu tetap 1/60 ---------- */
let progress = 0, playing = true, lastTs = null, accum = 0;
function tick(ts) {
  requestAnimationFrame(tick);
  if (lastTs == null) lastTs = ts;
  let dt = Math.min(0.25, (ts - lastTs) / 1000);
  lastTs = ts;
  if (playing && !exporting) {
    accum += dt;
    /* sub-langkah 1/240: preview mulus di layar 60 Hz maupun 120 Hz,
       tidak terkuantisasi kasar ke 1/60 yang membuat gerakan 60 fps patah */
    const step = 1 / 240, dur = Number(els.duration.value);
    while (accum >= step) { progress = (progress + step / dur) % 1; accum -= step; }
    els.scrub.value = Math.round(progress * 1000);
    updateTimeLabel();
    renderFrame(progress);
  }
}
function updateTimeLabel() {
  const dur = Number(els.duration.value);
  els.time.textContent = (progress * dur).toFixed(1).replace('.', ',') + ' / ' + dur + ' dtk';
}
els.play.addEventListener('click', () => {
  playing = !playing;
  els.play.textContent = playing ? 'Jeda' : 'Putar';
});
els.scrub.addEventListener('input', () => {
  progress = Number(els.scrub.value) / 1000;
  updateTimeLabel();
  if (!exporting) renderFrame(progress);
});

/* ---------- Mesin Sculta ---------- */
let engine = null, exporting = false;
async function initEngine() {
  try {
    const bytes = await window.__wasmPromise;
    window.__wasmPct = 100;
    if (window.__setEngineStatus) window.__setEngineStatus('Mesin Sculta: mengompilasi…');
    engine = await loadSculta(bytes);
    setStatus(els.engine, 'Mesin Sculta: siap', 'ok');
    if (mode === '3d') els.build.disabled = false;
    log('Mesin Sculta siap.' + (mode === '3d' ? ' Membangun template awal…' : ''));
    if (mode === '3d') await buildModel();
  } catch (e) {
    setStatus(els.engine, 'Mesin Sculta: gagal dimuat', 'err');
    log('ERROR memuat Sculta: ' + e.message + ' — periksa koneksi lalu muat ulang halaman.');
    const ov = $('watchdog'); if (ov && mode === '3d') ov.hidden = false;
  } finally {
    const ov = $('watchdog'); if (ov && engine) ov.hidden = true;
  }
}

const gltfLoader = new GLTFLoader();
async function buildModel() {
  if (!engine || mode !== '3d') return;
  els.build.disabled = true;
  setStatus(els.model, 'Model: membangun…');
  const t0 = performance.now();
  try {
    const session = engine.createSession();
    let obs;
    try {
      obs = session.eval(els.code.value, { strict: true });
      if (!obs.ok) throw new Error((obs.text || 'eval gagal').split('\n').slice(0, 6).join('\n'));
      glbBytes = session.exportSceneBytes('glb');
    } finally { session.free(); }
    const parts = Object.keys(obs.parts || {}).length;
    const gltf = await gltfLoader.parseAsync(
      glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength), '');
    while (modelInner.children.length) {
      const c = modelInner.children.pop();
      c.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    const obj = gltf.scene;
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    const box = new THREE.Box3().setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    obj.position.sub(center);
    modelInner.add(obj);
    modelRadius = Math.max(size.x, size.y, size.z) / 2 * 1.12;
    modelHalfHeight = size.y / 2;
    ground.position.y = -modelHalfHeight - 0.02;
    fitDistance();
    els.glb.disabled = false;
    els.exportBtn.disabled = false;
    setStatus(els.model, `Model jadi: ${parts} part`, 'ok');
    log(`Model "${modelName}" jadi: ${parts} part, GLB ${(glbBytes.length / 1024).toFixed(0)} KB, ` +
        `${Math.round(performance.now() - t0)} ms (eval strict ${obs.elapsed_ms} ms).`);
    (obs.warnings || []).forEach((wn) => log('Peringatan: ' + wn));
    renderFrame(progress);
  } catch (e) {
    setStatus(els.model, 'Model: gagal dibangun', 'err');
    log('ERROR bangun model:\n' + e.message);
  } finally {
    els.build.disabled = false;
  }
}
els.build.addEventListener('click', () => { if (mode === '2d') loadCode2D(); else buildModel(); });
els.glb.addEventListener('click', () => {
  if (!glbBytes) return;
  download(new Blob([glbBytes], { type: 'model/gltf-binary' }), modelName + '.glb');
  log('GLB diunduh: ' + modelName + '.glb');
});
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- Kontrol ---------- */
document.querySelectorAll('[data-template]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('[data-template]').forEach((b) =>
      b.classList.toggle('aktif', b === btn));
    modelName = btn.dataset.template;
    els.code.value = $('tpl-' + modelName).textContent.trim() + '\n';
    log('Template dipilih: ' + btn.textContent);
    if (engine) await buildModel();
  });
});
document.querySelectorAll('[data-template2d]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('[data-template2d]').forEach((b) =>
      b.classList.toggle('aktif', b === btn));
    name2d = btn.dataset.template2d;
    els.code.value = $('tpl2d-' + name2d).textContent.trim() + '\n';
    log('Contoh 2D dipilih: ' + btn.textContent);
    await loadCode2D();
  });
});
async function setMode(next) {
  if (next === mode) return;
  if (mode === '3d') code3d = els.code.value; else code2d = els.code.value;
  mode = next;
  window.__piyikMode = mode;
  document.querySelectorAll('[data-mode]').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('aktif', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const is2d = mode === '2d';
  els.chips3d.hidden = is2d;
  els.chips2d.hidden = !is2d;
  els.hint2d.hidden = !is2d;
  document.querySelectorAll('.only-3d').forEach((el) => { el.hidden = is2d; });
  els.glb.hidden = is2d;
  els.codeLabel.textContent = is2d
    ? 'Kode 2D Canvas (config + draw(ctx, state))' : 'Kode model Sculta-Pipe';
  els.build.textContent = is2d ? 'Jalankan Kode 2D' : 'Bangun Model';
  els.background.options[0].textContent = is2d ? 'Sesuai kode (config.background)' : 'Malam berbintang';
  const ov = $('watchdog'); if (ov && is2d) ov.hidden = true;
  if (is2d) {
    if (code2d == null) code2d = $('tpl2d-' + name2d).textContent.trim() + '\n';
    els.code.value = code2d;
    els.build.disabled = false; /* mode 2D tidak menunggu WASM Sculta */
    log('Mode 2D Canvas aktif. Tempel kode config + draw(ctx, state), lalu Jalankan Kode 2D.');
    await loadCode2D();
  } else {
    els.code.value = code3d;
    els.build.disabled = !engine;
    els.exportBtn.disabled = !glbBytes;
    setStatus(els.model, glbBytes ? 'Model jadi (mode 3D)' : 'Model: belum dibangun', glbBytes ? 'ok' : '');
    log('Mode 3D Sculta aktif.');
    applyRatio(); syncAlphaUI();
    if (engine && !glbBytes) await buildModel();
  }
}
document.querySelectorAll('[data-mode]').forEach((btn) =>
  btn.addEventListener('click', () => setMode(btn.dataset.mode)));
els.ratio.addEventListener('change', applyRatio);
els.duration.addEventListener('change', updateTimeLabel);
els.zoom.addEventListener('input', () => {
  els.zoomLabel.textContent = els.zoom.value + '%';
  if (!exporting) renderFrame(progress);
});
['camera', 'turns', 'background', 'floorShadow', 'caption'].forEach((k) => {
  els[k].addEventListener('input', () => { syncAlphaUI(); if (!exporting) renderFrame(progress); });
});
els.format.addEventListener('change', () => {
  if (els.format.value !== 'mp4') els.background.value = 'transparan';
  syncAlphaUI();
  if (!exporting) renderFrame(progress);
});
function syncAlphaUI() {
  els.wrap.classList.toggle('checker', els.background.value === 'transparan');
  els.warning.hidden = !(els.background.value === 'transparan' && els.format.value === 'mp4');
}

/* ---------- Export ---------- */
function exportDims() {
  const short = Number(els.resolution.value);
  if (els.ratio.value === 'config' && config2d && config2d.width > 0) {
    const ar = config2d.width / config2d.height;
    return ar >= 1 ? [Math.round(short * ar), short] : [short, Math.round(short / ar)];
  }
  if (els.ratio.value === '16:9') return [Math.round(short * 16 / 9), short];
  if (els.ratio.value === '9:16') return [short, Math.round(short * 16 / 9)];
  return [short, short];
}
function exportName(ext) {
  const [W, H] = exportDims();
  const alpha = els.format.value !== 'mp4' ? '-transparan' : '';
  if (mode === '2d')
    return `piyikcraft-2d-${name2d}${alpha}-${W}x${H}-${els.duration.value}s-${els.fps.value}fps.${ext}`;
  const cam = els.camera.options[els.camera.selectedIndex].text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `piyikcraft-${modelName}-${cam}${alpha}-${W}x${H}-${els.duration.value}s-${els.fps.value}fps.${ext}`;
}

els.exportBtn.addEventListener('click', async () => {
  if (exporting || (mode === '3d' && !glbBytes) || (mode === '2d' && !draw2d)) return;
  exporting = true;
  els.exportBtn.disabled = true;
  els.progress.hidden = false; els.progress.value = 0;
  const fps = Number(els.fps.value), dur = Number(els.duration.value);
  const frames = Math.round(fps * dur);
  const [W, H] = exportDims();
  if (els.format.value === 'png-zip' && (W >= 3840 || frames > 300))
    log(`Catatan: PNG sequence ${W}x${H} x ${frames} frame bisa sangat besar (ratusan MB).`);
  log(`Export ${els.format.value} ${W}x${H} ${fps} fps, ${frames} frame (${dur} dtk x ${fps} fps)` +
      (mode === '2d' ? ', mode 2D Canvas…' : `, kamera ${els.camera.value}…`));
  setStatus(els.expStatus, 'Export: merender…');
  const wasPlaying = playing;
  try {
    setSize(W, H);
    let blob, name;
    if (els.format.value === 'png-zip') {
      blob = await exportPngZip(frames, fps);
      name = exportName('zip');
    } else {
      blob = await exportVideo(frames, fps);
      name = exportName(els.format.value === 'mp4' ? 'mp4' : 'webm');
    }
    download(blob, name);
    setStatus(els.expStatus, 'Export selesai: ' + name, 'ok');
    log(`Export selesai: ${name} (${(blob.size / 1048576).toFixed(1)} MB).`);
    if (els.format.value !== 'mp4') await alphaSelfCheck(blob);
  } catch (e) {
    setStatus(els.expStatus, 'Export gagal', 'err');
    log('ERROR export: ' + e.message +
      (els.format.value === 'mp4' ? ' — browser mungkin tidak mendukung encoder H.264 WebCodecs; coba Chrome/Edge terbaru.' : ''));
  } finally {
    applyRatio();
    els.progress.hidden = true;
    els.exportBtn.disabled = false;
    exporting = false;
    playing = wasPlaying;
  }
});

async function exportVideo(frames, fps) {
  const MB = await import('../vendor/mediabunny.min.mjs?v=20261224');
  const isAlpha = els.format.value === 'webm-alpha';
  const [, H] = exportDims();
  const fpsNow = Number(els.fps.value);
  const bitrate = Math.round((H >= 2160 ? 45_000_000 : H >= 1080 ? 16_000_000 : 8_000_000) * (fpsNow > 30 ? 1.6 : 1));
  const output = new MB.Output({
    format: isAlpha ? new MB.WebMOutputFormat() : new MB.Mp4OutputFormat(),
    target: new MB.BufferTarget(),
  });
  const source = new MB.CanvasSource(els.preview, {
    codec: isAlpha ? 'vp9' : 'avc',
    bitrate,
    alpha: isAlpha ? 'keep' : 'discard',
    keyFrameInterval: 2,
  });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  for (let i = 0; i < frames; i++) {
    renderFrame(i / frames);
    await source.add(i / fps, 1 / fps);
    els.progress.value = Math.round((i + 1) / frames * 100);
    if (i % 10 === 9) await new Promise((r) => setTimeout(r, 0)); /* beri napas UI */
  }
  source.close();
  await output.finalize();
  return new Blob([output.target.buffer], { type: isAlpha ? 'video/webm' : 'video/mp4' });
}

/* ZIP store-only (tanpa kompresi) untuk PNG sequence */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ bytes[i]) & 0xff];
  return (c ^ -1) >>> 0;
}
async function exportPngZip(frames, fps) {
  const files = [];
  for (let i = 0; i < frames; i++) {
    renderFrame(i / frames);
    const blob = await new Promise((r) => els.preview.toBlob(r, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    files.push({ name: `frame_${String(i).padStart(4, '0')}.png`, bytes });
    els.progress.value = Math.round((i + 1) / frames * 100);
    if (i === 0) alphaReportFromImageData('PNG frame pertama');
  }
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const nameB = enc.encode(f.name), crc = crc32(f.bytes), size = f.bytes.length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true); /* UTF-8 */
    head.setUint32(14, crc, true); head.setUint32(18, size, true); head.setUint32(22, size, true);
    head.setUint16(26, nameB.length, true);
    chunks.push(new Uint8Array(head.buffer), nameB, f.bytes);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, size, true); cen.setUint32(24, size, true);
    cen.setUint16(28, nameB.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameB);
    offset += 30 + nameB.length + size;
  }
  const cenSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

/* Cek alpha hasil export: sudut harus transparan, objek harus opak */
function alphaReportFromImageData(label) {
  const W = els.preview.width, H = els.preview.height;
  const corner = ctx2d.getImageData(2, 2, 1, 1).data[3];
  const mid = ctx2d.getImageData(W >> 1, H >> 1, 1, 1).data[3];
  log(`Cek alpha (${label}): sudut ${corner}/255, tengah objek ${mid}/255.`);
}
async function alphaSelfCheck(blob) {
  if (els.format.value === 'png-zip') return; /* sudah dicek dari frame pertama */
  try {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true; video.src = url;
    await Promise.race([
      new Promise((res, rej) => { video.onloadeddata = res; video.onerror = rej; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
    ]);
    /* frame harus benar-benar terpresentasi sebelum dibaca alpha-nya */
    video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    await Promise.race([
      new Promise((res) => { video.onseeked = res; }),
      new Promise((res) => setTimeout(res, 3000)),
    ]);
    if (video.requestVideoFrameCallback)
      await Promise.race([
        new Promise((res) => video.requestVideoFrameCallback(res)),
        new Promise((res) => setTimeout(res, 1500)),
      ]);
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(video, 0, 0);
    const corner = cx.getImageData(2, 2, 1, 1).data[3];
    let maxA = 0;
    const img = cx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < img.length; i += 64) if (img[i] > maxA) maxA = img[i];
    log(`Cek alpha (WebM hasil export): sudut ${corner}/255, objek maks ${maxA}/255` +
      (corner < 16 && maxA > 240 ? ' — alpha asli terverifikasi.' : ' — periksa lagi di editor.'));
    URL.revokeObjectURL(url);
  } catch (e) {
    log('Cek alpha otomatis tidak bisa di browser ini (' + e.message + '); verifikasi manual di editor.');
  }
}

/* ---------- Init ---------- */
applyRatio();
syncAlphaUI();
updateTimeLabel();
window.__piyikMode = mode;
window.__piyikReady = true; /* UI + mode 2D bisa dipakai tanpa menunggu WASM */
requestAnimationFrame(tick);
initEngine();
