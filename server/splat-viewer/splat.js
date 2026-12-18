// Photoreal tour: shows the trained Gaussian splat of a scanned home with Spark (sparkjs.dev), placed in
// the same space as the floor-plan model (feet; x = plan x, y up, z = -d) using house.json's
// source.worldToModel, so rooms, measurements and furniture line up with the photos.
//
// Data comes from ./data/house.json and ./data/scene.splat (the page's own ?key= / ?token= is passed on).
// Test hooks: window.__splat = { camera, renderer, goRoom, ready }.
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';

const $ = (id) => document.getElementById(id);
const q = location.search;
const status = (t) => { $('status').textContent = t; $('status').hidden = !t; };
const EYE = 5.2;

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: !!window.__keepFrame });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x11161c);
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 400);
camera.rotation.order = 'YXZ';
scene.add(new SparkRenderer({ renderer }));
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

/* ── look + walk ── */
let yaw = 0, pitch = 0;
const keys = {};
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  yaw += (e.clientX - drag.x) * 0.004; pitch += (e.clientY - drag.y) * 0.004;
  pitch = Math.max(-1.4, Math.min(1.4, pitch)); drag = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', () => { drag = null; });
const keyOf = { ArrowUp: 'KeyW', ArrowDown: 'KeyS', ArrowLeft: 'KeyA', ArrowRight: 'KeyD' };
addEventListener('keydown', (e) => { if (e.target.tagName !== 'SELECT') keys[keyOf[e.code] || e.code] = true; });
addEventListener('keyup', (e) => { keys[keyOf[e.code] || e.code] = false; });
for (const b of document.querySelectorAll('#pad button')) {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', () => { keys[k] = true; });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { keys[k] = false; });
}

function step(dt) {
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const u = (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0);
  const v = (keys.ShiftLeft ? 9 : 4.5) * dt;
  camera.position.x += (-Math.sin(yaw) * f + Math.cos(yaw) * r) * v;
  camera.position.z += (-Math.cos(yaw) * f - Math.sin(yaw) * r) * v;
  camera.position.y += u * v * 0.6;
  camera.rotation.set(-pitch, -yaw, 0);
}

/* ── data ── */
let house = null;
const levelY = {};
function goRoom(name) {
  const r = house && house.rooms.find((x) => x.name === name);
  if (!r) return;
  camera.position.set(r.at[0], (r.y ?? levelY[r.level] ?? 0) + EYE, -r.at[1]);
  yaw = (r.look || 0) * Math.PI / 180; pitch = 0.08;
}

function planLines(h) {
  const pts = [];
  for (const L of h.levels) {
    for (const w of L.walls) {
      const [ax, ad] = w.a, [bx, bd] = w.b, y0 = L.y, y1 = L.y + (w.h || L.h || 8);
      pts.push(ax, y0, -ad, bx, y0, -bd, ax, y1, -ad, bx, y1, -bd, ax, y0, -ad, ax, y1, -ad);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xe2a93c, depthTest: false, transparent: true, opacity: 0.85 }));
  m.renderOrder = 10; m.visible = false;
  return m;
}

async function load() {
  const res = await fetch('data/house.json' + q, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('This tour is not available.');
  house = await res.json();
  $('title').textContent = house.name || 'Photoreal tour';
  document.title = (house.name || 'Home') + ' photoreal tour';
  for (const L of house.levels) levelY[L.id] = L.y;
  const sel = $('rooms');
  for (const r of house.rooms) { const o = document.createElement('option'); o.textContent = r.name; sel.appendChild(o); }
  sel.addEventListener('change', () => goRoom(sel.value));
  const lines = planLines(house); scene.add(lines);
  $('plan').addEventListener('change', (e) => { lines.visible = e.target.checked; });
  if (house.rooms.length) goRoom(house.rooms[0].name);

  const m = house.source && house.source.worldToModel;
  status('Loading the photoreal scene…');
  const splat = new SplatMesh({
    url: 'data/scene.splat' + q, fileType: 'splat',
    onProgress: (e) => { if (e.total) status(`Loading the photoreal scene… ${Math.round(100 * e.loaded / e.total)}%`); },
  });
  if (m) { splat.matrixAutoUpdate = false; splat.matrix.fromArray(m); splat.matrixWorldNeedsUpdate = true; }
  scene.add(splat);
  await splat.initialized;
  status('');
}

let last = performance.now();
function frame(t) {
  step(Math.min(0.05, (t - last) / 1000)); last = t;
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
const ready = load().catch((e) => { status(e.message || 'Could not load this tour.'); throw e; });
window.__splat = { camera, renderer, scene, goRoom, ready, setView: (y, p) => { yaw = y; pitch = p; } };
