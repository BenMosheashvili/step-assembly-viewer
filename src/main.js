import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { STR, MATERIALS } from './i18n.js';
import './style.css';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const ACCENT = new THREE.Color(0xe8251a);
const PALETTE = [0x8a96a3, 0xc8553d, 0x3d7cc8, 0xd9a441, 0x5a9e6f, 0x7b6cc4, 0xb0b8bf, 0x4a5560, 0xc77d9a, 0x3aa0a8];

// ---------- state ----------
const S = {
  lang: 'en', parts: [], root: null, selected: new Set(), hover: null,
  edges: true, xray: false, section: false, measure: false,
  explode: 0, explodeMode: 'radial', up: 'y', grid: true,
  secAxis: 'x', secT: 0.5, secFlip: false,
  buffer: null, fileName: '', measures: [], pending: null,
  modelBox: new THREE.Box3(), modelCenter: new THREE.Vector3(), radius: 100,
};
{
  const nav = (navigator.language || '').startsWith('he') ? 'he' : 'en';
  try { S.lang = localStorage.getItem('sav-lang') || nav; } catch { S.lang = nav; }
}
const t = (k, ...a) => { const v = STR[S.lang][k] ?? STR.en[k] ?? k; return typeof v === 'function' ? v(...a) : v; };

// ---------- three setup ----------
const viewport = $('#viewport');
const canvas = $('#c3d');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;

const labelRenderer = new CSS2DRenderer({ element: $('#labels') });
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.85;
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 0.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.3);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
camera.position.set(300, 240, 360);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.screenSpacePanning = true;
controls.addEventListener('change', () => (dirty = true));

const modelRoot = new THREE.Group();
scene.add(modelRoot);
let grid = null;

const edgeMat = new THREE.LineBasicMaterial({ color: 0x0e1012, transparent: true, opacity: 0.8 });
const sectionPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
const cutUniform = { value: 0 };
const markerMat = new THREE.MeshBasicMaterial({ color: ACCENT, depthTest: false, transparent: true });
const lineMat = new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true });
const hoverDot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.9 }));
hoverDot.renderOrder = 999; hoverDot.visible = false; scene.add(hoverDot);

let dirty = true;
function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  dirty = true;
}
const ro = new ResizeObserver(resize);
ro.observe(viewport);

// ---------- materials ----------
function makeMaterial(color) {
  const m = new THREE.MeshStandardMaterial({
    color, metalness: 0.35, roughness: 0.48, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCut = cutUniform;
    sh.fragmentShader = 'uniform float uCut;\n' + sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\nif (!gl_FrontFacing && uCut > 0.5) { gl_FragColor = vec4(mix(diffuseColor.rgb, vec3(0.91, 0.15, 0.10), 0.6), diffuseColor.a); }'
    );
  };
  return m;
}

// ---------- geometry stats ----------
function stats(pos, idx) {
  let vol = 0, area = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
    a.set(pos[i0], pos[i0 + 1], pos[i0 + 2]);
    b.set(pos[i1], pos[i1 + 1], pos[i1 + 2]);
    c.set(pos[i2], pos[i2 + 1], pos[i2 + 2]);
    vol += a.dot(ab.copy(b).cross(c)) / 6;
    area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
  }
  return { volume: Math.abs(vol), area };
}

// ---------- loading ----------
let worker = null;
function getWorker() {
  if (!worker) worker = new Worker(new URL('step-worker.js', document.baseURI));
  return worker;
}

function showLoading(stage, frac) {
  $('#loading').hidden = false;
  $('#loadStage').textContent = stage;
  const bar = $('#loadBar').parentElement;
  bar.classList.toggle('indet', frac == null);
  if (frac != null) $('#loadBar').style.width = Math.round(frac * 100) + '%';
}
let loadTimer = null;
function startElapsed() {
  const t0 = performance.now();
  clearInterval(loadTimer);
  loadTimer = setInterval(() => { $('#loadInfo').textContent = t('elapsed', ((performance.now() - t0) / 1000).toFixed(0)); }, 500);
}
function stopLoading() { clearInterval(loadTimer); $('#loading').hidden = true; $('#loadInfo').textContent = ''; }

function readFile(file) {
  S.fileName = file.name;
  showLoading(t('stRead'), 0);
  const fr = new FileReader();
  fr.onprogress = (e) => e.lengthComputable && showLoading(t('stRead'), e.loaded / e.total);
  fr.onload = () => parseBuffer(fr.result, file.name);
  fr.onerror = () => { stopLoading(); toast(t('errParse')); };
  fr.readAsArrayBuffer(file);
}

async function loadSample() {
  S.fileName = 'shaft-drive.step';
  showLoading(t('stRead'), 0);
  try {
    const res = await fetch(new URL('samples/shaft-drive.step', document.baseURI));
    if (!res.ok || !res.body) throw new Error('fetch');
    const total = +res.headers.get('content-length') || 0;
    const reader = res.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      showLoading(t('stRead'), total ? got / total : null);
      $('#loadInfo').textContent = (got / 1048576).toFixed(1) + ' MB';
    }
    const buf = new Uint8Array(got); let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    S.up = 'z';
    parseBuffer(buf.buffer, S.fileName);
  } catch { stopLoading(); toast(t('errParse')); }
}

function parseBuffer(buffer, name) {
  S.buffer = buffer;
  const t0 = performance.now();
  showLoading(t('stEngine'), null);
  startElapsed();
  const w = getWorker();
  w.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'stage') showLoading(m.stage === 'engine' ? t('stEngine') : t('stParse'), null);
    else if (m.type === 'error') { stopLoading(); toast(t('errParse')); }
    else if (m.type === 'done') {
      showLoading(t('stBuild'), null);
      requestAnimationFrame(() => {
        try { buildModel(m.root, m.meshes, name); toast(t('loaded', S.parts.length, performance.now() - t0)); }
        catch (err) { console.error(err); toast(t('errParse')); }
        stopLoading();
      });
    }
  };
  w.onerror = (e) => { console.error(e); stopLoading(); toast(t('errEngine')); };
  const copy = buffer.slice(0);
  w.postMessage({ buffer: copy, name, quality: $('#quality').value }, [copy]);
}

// ---------- model ----------
function clearModel() {
  clearMeasures();
  for (const p of S.parts) {
    p.mesh.geometry.disposeBoundsTree?.();
    p.mesh.geometry.dispose();
    p.mat.dispose();
    if (p.edges) p.edges.geometry.dispose();
  }
  modelRoot.clear();
  S.parts = []; S.root = null; S.selected.clear(); S.hover = null;
}

function buildModel(rawRoot, meshes, fileName) {
  clearModel();
  let colorIdx = 0;
  const totalTris = meshes.reduce((s, m) => s + m.idx.length / 3, 0);
  const mkPart = (mi, name, node) => {
    const m = meshes[mi];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    if (m.nrm && m.nrm.length === m.pos.length) g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
    g.setIndex(new THREE.BufferAttribute(m.idx, 1));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.computeBoundingBox(); g.computeBoundingSphere();
    g.computeBoundsTree();
    const color = m.color ? new THREE.Color().setRGB(m.color[0], m.color[1], m.color[2]) : new THREE.Color(PALETTE[colorIdx++ % PALETTE.length]);
    const mat = makeMaterial(color);
    const mesh = new THREE.Mesh(g, mat);
    const st = stats(m.pos, m.idx);
    const part = {
      id: S.parts.length, name: name || m.name || 'Part ' + (S.parts.length + 1), mesh, mat, node, edges: null,
      bbox: g.boundingBox.clone(), center: g.boundingBox.getCenter(new THREE.Vector3()),
      volume: st.volume, area: st.area, tris: m.idx.length / 3, matId: guessMaterial(name || m.name, color),
      color: '#' + color.getHexString(THREE.SRGBColorSpace), offset: new THREE.Vector3(),
    };
    part.sig = `${part.tris}|${part.volume.toFixed(0)}|${part.area.toFixed(0)}`;
    mesh.userData.part = part;
    modelRoot.add(mesh);
    S.parts.push(part);
    return part;
  };
  const build = (n, parent) => {
    const node = { name: n.name || '', children: [], parts: [], parent, open: false };
    const leaf = n.meshes.length === 1 && (!n.children || n.children.length === 0);
    if (leaf) { node.part = mkPart(n.meshes[0], n.name || meshes[n.meshes[0]].name, node); node.parts.push(node.part); }
    else {
      for (const mi of n.meshes) {
        const child = { name: meshes[mi].name || n.name, children: [], parts: [], parent: node };
        child.part = mkPart(mi, child.name, child); child.parts.push(child.part);
        node.children.push(child);
      }
      for (const c of n.children || []) node.children.push(build(c, node));
    }
    return node;
  };
  let root = build(rawRoot, null);
  while (!root.part && root.children.length === 1 && !root.children[0].part) { root = root.children[0]; root.parent = null; }
  if (!root.name) root.name = fileName.replace(/\.[^.]+$/, '');
  const collect = (n) => { n.all = n.part ? [n.part] : n.children.flatMap(collect); return n.all; };
  collect(root);
  root.open = true;
  S.root = root;

  S.modelBox.makeEmpty();
  for (const p of S.parts) S.modelBox.union(p.bbox);
  S.modelBox.getCenter(S.modelCenter);
  S.radius = Math.max(1, S.modelBox.getSize(new THREE.Vector3()).length() / 2);

  S.edges = totalTris < 3e6;
  $('[data-toggle=edges]').classList.toggle('on', S.edges);
  if (S.edges) ensureEdges();

  const mr = S.radius * 0.012;
  hoverDot.scale.setScalar(mr);

  S.explode = 0; $('#explode').value = 0; $('#explodeVal').textContent = '0%';
  setUp(S.up, false);
  $('#fileName').textContent = fileName;
  $('#empty').hidden = true;
  renderTree(); renderBom(); renderProps(); applySection(); applyXray();
  setView('iso', false);
  dirty = true;
}

function guessMaterial(name, color) {
  const n = (name || '').toLowerCase();
  if (/rubber|foot|seal|o-?ring|gasket|גומי/.test(n)) return 'rubber';
  if (/pulley|alu|housing_al|bracket_al/.test(n)) return 'aluminum';
  if (/gear|bronze|brass|bush/.test(n)) return 'brass';
  if (/housing|cast/.test(n)) return 'castiron';
  return 'steel';
}

function ensureEdges() {
  for (const p of S.parts) {
    if (!p.edges) {
      p.edges = new THREE.LineSegments(new THREE.EdgesGeometry(p.mesh.geometry, 28), edgeMat);
      p.edges.raycast = () => {};
      p.mesh.add(p.edges);
    }
    p.edges.visible = S.edges;
  }
  dirty = true;
}

// ---------- up axis, grid, camera ----------
function setUp(up, refit = true) {
  S.up = up;
  modelRoot.rotation.set(up === 'z' ? -Math.PI / 2 : 0, 0, 0);
  modelRoot.updateMatrixWorld(true);
  $$('#upAxis button').forEach((b) => b.classList.toggle('on', b.dataset.u === up));
  updateGrid();
  applySection();
  if (refit) setView('iso');
}

function worldBox(visibleOnly = false) {
  const box = new THREE.Box3();
  modelRoot.updateMatrixWorld(true);
  for (const p of S.parts) {
    if (visibleOnly && !p.mesh.visible) continue;
    box.union(p.bbox.clone().translate(p.mesh.position).applyMatrix4(modelRoot.matrixWorld));
  }
  return box;
}

function updateGrid() {
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
  if (!S.parts.length || !S.grid) { dirty = true; return; }
  const box = worldBox();
  const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.8;
  const step = Math.pow(10, Math.floor(Math.log10(span / 10)));
  const size = Math.ceil(span / step) * step;
  grid = new THREE.GridHelper(size, Math.round(size / step), 0x6c7780, 0x8b959d);
  grid.material.transparent = true; grid.material.opacity = 0.32; grid.material.depthWrite = false;
  const c = box.getCenter(new THREE.Vector3());
  grid.position.set(c.x, box.min.y - S.radius * 0.02, c.z);
  scene.add(grid);
  dirty = true;
}

const VIEWS = { iso: [1, 0.75, 1.15], front: [0, 0, 1], top: [0, 1, 0.0001], right: [1, 0, 0] };
let camAnim = null;
function frameTarget(dir, box = worldBox(true)) {
  if (box.isEmpty()) box = worldBox();
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * camera.aspect));
  const dist = (sphere.radius / Math.sin(fit / 2)) * 1.08;
  camera.near = Math.max(0.01, dist / 500); camera.far = dist * 50; camera.updateProjectionMatrix();
  sun.position.copy(sphere.center).add(new THREE.Vector3(0.6, 1, 0.8).multiplyScalar(dist));
  return { pos: sphere.center.clone().add(dir.clone().normalize().multiplyScalar(dist)), target: sphere.center.clone() };
}
function animateCamera(pos, target, animate = true) {
  if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    camera.position.copy(pos); controls.target.copy(target); controls.update(); dirty = true; return;
  }
  camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), dur: 520 };
}
function setView(name, animate = true) {
  if (!S.parts.length) return;
  const { pos, target } = frameTarget(new THREE.Vector3(...VIEWS[name]));
  animateCamera(pos, target, animate);
}
function fitAll() {
  const dir = camera.position.clone().sub(controls.target);
  const { pos, target } = frameTarget(dir);
  animateCamera(pos, target);
}
function focusParts(parts) {
  if (!parts.length) return;
  const box = new THREE.Box3();
  for (const p of parts) box.union(p.bbox.clone().translate(p.mesh.position).applyMatrix4(modelRoot.matrixWorld));
  const dir = camera.position.clone().sub(controls.target);
  const { pos, target } = frameTarget(dir, box);
  animateCamera(pos, target);
}

// ---------- explode ----------
function applyExplode() {
  const k = S.explode * 1.4;
  const C = S.modelCenter;
  const mask = (v) => {
    if (S.explodeMode === 'x') v.set(v.x, 0, 0);
    else if (S.explodeMode === 'y') v.set(0, v.y, 0);
    else if (S.explodeMode === 'z') v.set(0, 0, v.z);
    return v;
  };
  const groupCenter = new Map();
  for (const p of S.parts) {
    const g = p.node.parent;
    let off;
    if (g && g !== S.root && g.all.length > 1) {
      if (!groupCenter.has(g)) { const b = new THREE.Box3(); g.all.forEach((q) => b.union(q.bbox)); groupCenter.set(g, b.getCenter(new THREE.Vector3())); }
      const gc = groupCenter.get(g);
      off = mask(gc.clone().sub(C)).multiplyScalar(k).add(mask(p.center.clone().sub(gc)).multiplyScalar(k * 1.6));
    } else off = mask(p.center.clone().sub(C)).multiplyScalar(k);
    p.mesh.position.copy(off);
  }
  $('#explodeVal').textContent = Math.round(S.explode * 100) + '%';
  updateGrid();
  dirty = true;
}
let explodeAnim = null;
function playExplode() {
  const to = S.explode > 0.05 ? 0 : 0.7;
  explodeAnim = { from: S.explode, to, start: performance.now(), dur: 1100 };
}

// ---------- section ----------
const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
function applySection() {
  const on = S.section && S.parts.length > 0;
  cutUniform.value = on ? 1 : 0;
  $('#sectionBar').hidden = !on;
  if (on) {
    const n = AX[S.secAxis];
    const lo = S.modelBox.min.dot(n), hi = S.modelBox.max.dot(n);
    const v = lo + (hi - lo) * S.secT;
    const local = new THREE.Plane(n.clone().multiplyScalar(S.secFlip ? 1 : -1), S.secFlip ? -v : v);
    modelRoot.updateMatrixWorld(true);
    sectionPlane.copy(local).applyMatrix4(modelRoot.matrixWorld);
    $('#secVal').textContent = fmt(v, 1) + ' mm';
  }
  const planes = on ? [sectionPlane] : null;
  for (const p of S.parts) {
    if ((p.mat.clippingPlanes ? 1 : 0) !== (planes ? 1 : 0)) { p.mat.clippingPlanes = planes; p.mat.needsUpdate = true; }
  }
  if ((edgeMat.clippingPlanes ? 1 : 0) !== (planes ? 1 : 0)) { edgeMat.clippingPlanes = planes; edgeMat.needsUpdate = true; }
  dirty = true;
}
const clippedAway = (pt) => S.section && sectionPlane.distanceToPoint(pt) < 0;

// ---------- appearance: selection, hover, x-ray ----------
function paint() {
  for (const p of S.parts) {
    const sel = S.selected.has(p), hov = S.hover === p;
    if (sel) { p.mat.emissive.copy(ACCENT); p.mat.emissiveIntensity = 0.5; }
    else if (hov) { p.mat.emissive.set(0xffffff); p.mat.emissiveIntensity = 0.16; }
    else { p.mat.emissive.set(0x000000); p.mat.emissiveIntensity = 0; }
  }
  dirty = true;
}
function applyXray() {
  const any = S.selected.size > 0;
  for (const p of S.parts) {
    const ghost = S.xray && (!any || !S.selected.has(p));
    const op = ghost ? (any ? 0.1 : 0.3) : 1;
    if (p.mat.transparent !== ghost || p.mat.opacity !== op) {
      p.mat.transparent = ghost; p.mat.opacity = op; p.mat.depthWrite = !ghost; p.mat.needsUpdate = true;
    }
    if (p.edges) p.edges.visible = S.edges && (!ghost || !any);
  }
  dirty = true;
}

function select(parts, { toggle = false, fromTree = false } = {}) {
  if (!toggle) S.selected.clear();
  for (const p of parts) { if (toggle && S.selected.has(p)) S.selected.delete(p); else S.selected.add(p); }
  paint(); applyXray(); renderProps(); syncTreeSelection(!fromTree);
}

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const targets = S.parts.filter((p) => p.mesh.visible && !(S.xray && S.selected.size && !S.selected.has(p))).map((p) => p.mesh);
  const hits = raycaster.intersectObjects(targets, false);
  return hits.find((h) => !clippedAway(h.point)) || null;
}
function snapPoint(hit, clientX, clientY) {
  const mesh = hit.object;
  const local = mesh.worldToLocal(hit.point.clone());
  let best = null, bestD = 12;
  if (hit.face) {
    const pos = mesh.geometry.attributes.position;
    const r = canvas.getBoundingClientRect();
    for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i);
      const s = mesh.localToWorld(v.clone()).project(camera);
      const dx = (s.x + 1) / 2 * r.width + r.left - clientX, dy = (1 - s.y) / 2 * r.height + r.top - clientY;
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = v; }
    }
  }
  return { local: best || local, snapped: !!best };
}

const tip = $('#tip');
let pointerDown = null, hoverQueued = null;
canvas.addEventListener('pointerdown', (e) => { pointerDown = { x: e.clientX, y: e.clientY, b: e.button }; tip.hidden = true; });
canvas.addEventListener('pointerup', (e) => {
  if (!pointerDown) return;
  const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  const b = pointerDown.b; pointerDown = null;
  if (moved > 5 || b !== 0 || !S.parts.length) return;
  const hit = pick(e.clientX, e.clientY);
  if (S.measure) { if (hit) addMeasurePoint(hit, e.clientX, e.clientY); return; }
  if (hit) select([hit.object.userData.part], { toggle: e.shiftKey || e.ctrlKey || e.metaKey });
  else select([]);
});
canvas.addEventListener('dblclick', (e) => { const hit = pick(e.clientX, e.clientY); if (hit) focusParts([hit.object.userData.part]); });
canvas.addEventListener('pointermove', (e) => {
  if (pointerDown || !S.parts.length) return;
  hoverQueued = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerleave', () => { hoverQueued = null; tip.hidden = true; if (S.hover) { S.hover = null; paint(); } hoverDot.visible = false; });
function processHover() {
  if (!hoverQueued) return;
  const { x, y } = hoverQueued; hoverQueued = null;
  const hit = pick(x, y);
  const part = hit ? hit.object.userData.part : null;
  if (part !== S.hover) { S.hover = part; paint(); }
  if (part) {
    const r = viewport.getBoundingClientRect();
    tip.textContent = part.name; tip.hidden = false;
    tip.style.left = (x - r.left) + 'px'; tip.style.top = (y - r.top) + 'px';
  } else tip.hidden = true;
  if (S.measure && hit) {
    const sp = snapPoint(hit, x, y);
    hoverDot.position.copy(hit.object.localToWorld(sp.local.clone()));
    hoverDot.material.color.set(sp.snapped ? 0xffd400 : 0xffffff);
    hoverDot.visible = true;
  } else hoverDot.visible = false;
  dirty = true;
}

// ---------- measuring ----------
function makeMarker(part, local) {
  const m = new THREE.Mesh(hoverDot.geometry, markerMat);
  m.renderOrder = 998;
  m.scale.setScalar(S.radius * 0.01);
  m.position.copy(local);
  part.mesh.add(m);
  return m;
}
function addMeasurePoint(hit, x, y) {
  const part = hit.object.userData.part;
  const { local } = snapPoint(hit, x, y);
  const marker = makeMarker(part, local);
  if (!S.pending) { S.pending = { part, local, marker }; dirty = true; return; }
  const a = S.pending; S.pending = null;
  const b = { part, local, marker };
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const line = new THREE.Line(geo, lineMat); line.renderOrder = 997; line.frustumCulled = false;
  scene.add(line);
  const el = document.createElement('div'); el.className = 'mlabel';
  const label = new CSS2DObject(el); scene.add(label);
  const d = b.local.clone().sub(a.local);
  const meas = { a, b, line, label, el, d, dist: d.length() };
  el.textContent = fmt(meas.dist, 2) + ' mm';
  S.measures.push(meas);
  renderMeasures();
  dirty = true;
}
function updateMeasureGeometry() {
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  for (const m of S.measures) {
    m.a.marker.getWorldPosition(pa); m.b.marker.getWorldPosition(pb);
    const arr = m.line.geometry.attributes.position;
    arr.setXYZ(0, pa.x, pa.y, pa.z); arr.setXYZ(1, pb.x, pb.y, pb.z); arr.needsUpdate = true;
    m.label.position.copy(pa).lerp(pb, 0.5);
  }
}
function removeMeasure(m) {
  m.a.marker.removeFromParent(); m.b.marker.removeFromParent();
  scene.remove(m.line); m.line.geometry.dispose(); scene.remove(m.label); m.el.remove();
  S.measures.splice(S.measures.indexOf(m), 1);
  renderMeasures(); dirty = true;
}
function clearMeasures() {
  while (S.measures.length) removeMeasure(S.measures[0]);
  if (S.pending) { S.pending.marker.removeFromParent(); S.pending = null; }
  dirty = true;
}
function renderMeasures() {
  const ol = $('#measList'); ol.textContent = '';
  $('#measEmpty').hidden = S.measures.length > 0;
  S.measures.forEach((m) => {
    const li = document.createElement('li');
    const b = document.createElement('b'); b.className = 'num'; b.textContent = fmt(m.dist, 2) + ' mm';
    const x = document.createElement('button'); x.textContent = '×'; x.setAttribute('aria-label', t('clear')); x.onclick = () => removeMeasure(m);
    const d = document.createElement('span'); d.className = 'd'; d.dir = 'ltr';
    d.textContent = `Δx ${fmt(m.d.x, 2)} · Δy ${fmt(m.d.y, 2)} · Δz ${fmt(m.d.z, 2)}`;
    const names = document.createElement('span'); names.className = 'd';
    names.textContent = m.a.part === m.b.part ? m.a.part.name : `${m.a.part.name} → ${m.b.part.name}`;
    li.append(b, x, d, names); ol.append(li);
  });
}

// ---------- tree ----------
const ICON_EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.2 6.2A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4.3-1"/></svg>';
const ICON_TW = '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
function renderTree() {
  const tree = $('#tree'); tree.textContent = '';
  if (!S.root) return;
  const walk = (n, depth, parentEl) => {
    const row = document.createElement('div'); row.className = 'node'; row.setAttribute('role', 'treeitem');
    row.style.paddingInlineStart = depth * 14 + 'px';
    const tw = document.createElement('button'); tw.className = 'tw'; tw.tabIndex = -1;
    if (n.children.length) { tw.innerHTML = ICON_TW; tw.classList.toggle('open', !!n.open); } else tw.style.visibility = 'hidden';
    const sw = document.createElement('span'); sw.className = 'sw';
    sw.style.background = n.part ? n.part.color : 'transparent';
    if (!n.part) sw.style.border = '0';
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = n.name || '—';
    const ct = document.createElement('span'); ct.className = 'ct'; ct.textContent = n.part ? '' : String(n.all.length);
    const eye = document.createElement('button'); eye.className = 'eye'; eye.innerHTML = ICON_EYE; eye.setAttribute('aria-label', t('hide'));
    row.append(tw, sw, nm, ct, eye);
    parentEl.append(row);
    n.el = row; n.eye = eye;
    let kids = null;
    if (n.children.length) {
      kids = document.createElement('div'); kids.className = 'kids'; kids.hidden = !n.open; parentEl.append(kids);
      n.kidsEl = kids; n.tw = tw;
      for (const c of n.children) walk(c, depth + 1, kids);
    }
    tw.onclick = (e) => { e.stopPropagation(); setOpen(n, !n.open); };
    eye.onclick = (e) => { e.stopPropagation(); const vis = !n.all.every((p) => p.mesh.visible); setVisible(n.all, vis); };
    row.onclick = (e) => select(n.all, { toggle: e.shiftKey || e.ctrlKey || e.metaKey, fromTree: true });
    row.ondblclick = () => focusParts(n.all);
  };
  walk(S.root, 0, tree);
  refreshTreeVisibility();
}
function setOpen(n, open) { n.open = open; if (n.kidsEl) n.kidsEl.hidden = !open; if (n.tw) n.tw.classList.toggle('open', open); }
function eachNode(fn, n = S.root) { if (!n) return; fn(n); n.children.forEach((c) => eachNode(fn, c)); }
function refreshTreeVisibility() {
  eachNode((n) => {
    if (!n.el) return;
    const allOff = n.all.every((p) => !p.mesh.visible);
    n.el.classList.toggle('off', allOff);
    n.eye.innerHTML = allOff ? ICON_EYE_OFF : ICON_EYE;
    n.eye.setAttribute('aria-label', allOff ? t('show') : t('hide'));
  });
}
function syncTreeSelection(reveal) {
  let first = null;
  eachNode((n) => {
    if (!n.el) return;
    const sel = n.all.length > 0 && n.all.every((p) => S.selected.has(p)) && (n.part || n.all.length === S.selected.size);
    n.el.classList.toggle('sel', !!sel);
    if (sel && !first) first = n;
  });
  if (reveal && first) {
    for (let p = first.parent; p; p = p.parent) setOpen(p, true);
    first.el.scrollIntoView({ block: 'nearest' });
  }
}
function setVisible(parts, vis) {
  for (const p of parts) p.mesh.visible = vis;
  refreshTreeVisibility(); dirty = true;
}
$('#search').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  const test = (n) => {
    const self = (n.name || '').toLowerCase().includes(q);
    let any = false;
    for (const c of n.children) any = test(c) || any;
    const show = !q || self || any;
    n.el.hidden = !show;
    if (n.kidsEl) { if (q && any) n.kidsEl.hidden = false; else if (!q) n.kidsEl.hidden = !n.open; }
    return self || any;
  };
  if (S.root) test(S.root);
});

// ---------- bill of materials ----------
function bomGroups() {
  const map = new Map();
  for (const p of S.parts) { if (!map.has(p.sig)) map.set(p.sig, []); map.get(p.sig).push(p); }
  return [...map.values()].map((ps) => {
    const tok = (n) => n.split(/[_\-\s.:<>]+/).filter((x) => x && !/^\d+$/.test(x));
    let name = ps[0].name;
    if (ps.length > 1 && !ps.every((p) => p.name === name)) {
      const others = ps.slice(1).map((p) => tok(p.name));
      const common = tok(name).filter((x) => others.every((o) => o.includes(x)));
      if (common.length) name = common.join('_');
    }
    return { name, parts: ps, qty: ps.length, mass: massOf(ps[0]) };
  }).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}
function renderBom() {
  const tb = $('#bom tbody'); tb.textContent = '';
  for (const g of bomGroups()) {
    const tr = document.createElement('tr');
    for (const v of [String(g.qty), g.name, fmtMass(g.mass)]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    tr.onclick = () => select(g.parts);
    tb.append(tr);
  }
}
$('#btnCopyBom').onclick = async () => {
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const rows = [['qty', 'part', 'material', 'mass_each_g', 'volume_each_cm3'].join(',')];
  for (const g of bomGroups()) rows.push([g.qty, q(g.name), q(matName(g.parts[0].matId)), g.mass.toFixed(2), (g.parts[0].volume / 1000).toFixed(3)].join(','));
  try { await navigator.clipboard.writeText(rows.join('\n')); toast(t('copied')); } catch { toast(t('copyFail')); }
};

// ---------- properties ----------
const matById = Object.fromEntries(MATERIALS.map((m) => [m.id, m]));
const matName = (id) => (matById[id] ? matById[id][S.lang] : id);
const massOf = (p) => (p.volume / 1000) * (matById[p.matId]?.rho ?? 7.85); // grams
const nf = (d) => new Intl.NumberFormat(S.lang === 'he' ? 'he-IL' : 'en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const fmt = (v, d = 1) => nf(d).format(Math.abs(v) < 1e-9 ? 0 : v);
const fmtMass = (g) => (g >= 1000 ? fmt(g / 1000, 3) + ' kg' : fmt(g, 1) + ' g');
const fmtVol = (mm3) => (mm3 >= 1000 ? fmt(mm3 / 1000, 2) + ' cm³' : fmt(mm3, 1) + ' mm³');
const fmtArea = (mm2) => (mm2 >= 100 ? fmt(mm2 / 100, 2) + ' cm²' : fmt(mm2, 1) + ' mm²');

function renderProps() {
  const sel = [...S.selected];
  const parts = sel.length ? sel : S.parts;
  const dl = $('#props'); dl.textContent = '';
  $('#partActions').hidden = !sel.length;
  $('#matRow').hidden = !S.parts.length;
  if (!S.parts.length) { $('#propsTitle').textContent = t('assembly'); $('#propsSub').textContent = t('noFile'); return; }
  const box = new THREE.Box3(); parts.forEach((p) => box.union(p.bbox));
  const size = box.getSize(new THREE.Vector3());
  const mass = parts.reduce((s, p) => s + massOf(p), 0);
  const vol = parts.reduce((s, p) => s + p.volume, 0);
  const area = parts.reduce((s, p) => s + p.area, 0);
  const tris = parts.reduce((s, p) => s + p.tris, 0);
  if (sel.length === 1) {
    $('#propsTitle').textContent = sel[0].name;
    const par = sel[0].node.parent;
    $('#propsSub').textContent = par ? t('partOf', par.name) : '';
  } else if (sel.length > 1) {
    $('#propsTitle').textContent = t('nSelected', sel.length); $('#propsSub').textContent = '';
  } else {
    $('#propsTitle').textContent = S.root.name; $('#propsSub').textContent = t('nParts', S.parts.length);
  }
  const rows = [
    [t('fMass'), fmtMass(mass), 'big'],
    [t('fSize'), `${fmt(size.x)} × ${fmt(size.y)} × ${fmt(size.z)}`],
    [t('fVolume'), fmtVol(vol)],
    [t('fArea'), fmtArea(area)],
  ];
  if (sel.length === 1) { const c = sel[0].center; rows.push([t('fCenter'), `${fmt(c.x)}, ${fmt(c.y)}, ${fmt(c.z)}`]); }
  if (sel.length !== 1) rows.unshift([t('fParts'), String(parts.length)]);
  rows.push([t('fTris'), fmt(tris, 0)]);
  for (const [k, v, cls] of rows) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v; if (cls) dd.className = cls;
    dl.append(dt, dd);
  }
  const ids = new Set(parts.map((p) => p.matId));
  const msel = $('#material');
  msel.textContent = '';
  if (ids.size > 1) { const o = new Option(t('mixed'), ''); o.disabled = true; msel.append(o); }
  for (const m of MATERIALS) msel.append(new Option(`${m[S.lang]} · ${m.rho} g/cm³`, m.id));
  msel.value = ids.size === 1 ? [...ids][0] : '';
}
$('#material').addEventListener('change', (e) => {
  const id = e.target.value; if (!id) return;
  const parts = S.selected.size ? [...S.selected] : S.parts;
  parts.forEach((p) => (p.matId = id));
  renderProps(); renderBom();
});

// ---------- gizmo ----------
const gz = $('#gizmo'), gctx = gz.getContext('2d');
function drawGizmo() {
  const dpr = Math.min(devicePixelRatio, 2), w = gz.clientWidth, h = gz.clientHeight;
  if (gz.width !== w * dpr) { gz.width = w * dpr; gz.height = h * dpr; }
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gctx.clearRect(0, 0, w, h);
  const q = camera.quaternion.clone().invert();
  const axes = [['X', AX.x, '#e8251a'], ['Y', AX.y, '#2fa84f'], ['Z', AX.z, '#2f6fe0']].map(([l, v, c]) => {
    const p = v.clone().applyQuaternion(modelRoot.quaternion).applyQuaternion(q);
    return { l, c, p };
  }).sort((a, b) => a.p.z - b.p.z);
  const cx = w / 2, cy = h / 2, R = w * 0.34;
  gctx.lineWidth = 2.5; gctx.lineCap = 'round';
  gctx.font = `700 ${Math.round(w * 0.14)}px Inter, sans-serif`; gctx.textAlign = 'center'; gctx.textBaseline = 'middle';
  for (const a of axes) {
    const x = cx + a.p.x * R, y = cy - a.p.y * R;
    gctx.strokeStyle = a.c; gctx.globalAlpha = a.p.z < -0.2 ? 0.45 : 1;
    gctx.beginPath(); gctx.moveTo(cx, cy); gctx.lineTo(x, y); gctx.stroke();
    gctx.fillStyle = a.c; gctx.beginPath(); gctx.arc(x, y, w * 0.095, 0, Math.PI * 2); gctx.fill();
    gctx.fillStyle = '#fff'; gctx.fillText(a.l, x, y + 0.5);
  }
  gctx.globalAlpha = 1;
}

// ---------- loop ----------
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
function loop(now) {
  requestAnimationFrame(loop);
  if (camAnim) {
    const k = Math.min(1, (now - camAnim.start) / camAnim.dur), e = ease(k);
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
    controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    if (k >= 1) camAnim = null;
    dirty = true;
  }
  if (explodeAnim) {
    const k = Math.min(1, (now - explodeAnim.start) / explodeAnim.dur);
    S.explode = explodeAnim.from + (explodeAnim.to - explodeAnim.from) * ease(k);
    $('#explode').value = Math.round(S.explode * 100);
    applyExplode();
    if (k >= 1) { if (explodeAnim.to > 0) fitAll(); explodeAnim = null; }
  }
  processHover();
  if (controls.update()) dirty = true;
  if (!dirty) return;
  dirty = false;
  if (S.measures.length) updateMeasureGeometry();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  drawGizmo();
}
requestAnimationFrame(loop);

// ---------- UI wiring ----------
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3200);
}
$('#fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) { S.up = 'y'; readFile(f); } e.target.value = ''; });
$('#btnSample').onclick = loadSample; $('#btnSample2').onclick = loadSample;
$('#quality').addEventListener('change', () => { if (S.buffer) parseBuffer(S.buffer, S.fileName); });

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#dropOverlay').hidden = false; });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; } });
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('#dropOverlay').hidden = true;
  const f = e.dataTransfer.files[0]; if (f) { S.up = 'y'; readFile(f); }
});

$$('#toolbar [data-view]').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
$('[data-cmd=fit]').onclick = fitAll;
function faceCutToCamera() {
  const camLocal = modelRoot.worldToLocal(camera.position.clone());
  const n = AX[S.secAxis];
  S.secFlip = camLocal.dot(n) < S.modelCenter.dot(n);
}
function toggle(name, value = !S[name]) {
  S[name] = value;
  if (name === 'section' && value) faceCutToCamera();
  $(`[data-toggle=${name}]`).classList.toggle('on', value);
  if (name === 'edges') { if (value) ensureEdges(); applyXray(); }
  if (name === 'xray') applyXray();
  if (name === 'section') applySection();
  if (name === 'measure') {
    $('#measureHint').hidden = !value; hoverDot.visible = false;
    if (!value && S.pending) { S.pending.marker.removeFromParent(); S.pending = null; }
    canvas.style.cursor = value ? 'crosshair' : '';
  }
  dirty = true;
}
$$('#toolbar [data-toggle]').forEach((b) => (b.onclick = () => toggle(b.dataset.toggle)));

$('#explode').addEventListener('input', (e) => { explodeAnim = null; S.explode = e.target.value / 100; applyExplode(); });
$('#explodeMode').addEventListener('change', (e) => { S.explodeMode = e.target.value; applyExplode(); });
$('#btnPlay').onclick = playExplode;
$$('#secAxis button').forEach((b) => (b.onclick = () => { S.secAxis = b.dataset.a; faceCutToCamera(); $$('#secAxis button').forEach((x) => x.classList.toggle('on', x === b)); applySection(); }));
$('#secPos').addEventListener('input', (e) => { S.secT = e.target.value / 1000; applySection(); });
$('#secFlip').onclick = () => { S.secFlip = !S.secFlip; applySection(); };
$$('#upAxis button').forEach((b) => (b.onclick = () => S.parts.length && setUp(b.dataset.u)));
$('#chkGrid').addEventListener('change', (e) => { S.grid = e.target.checked; updateGrid(); });
$('#btnClearMeas').onclick = () => { clearMeasures(); renderMeasures(); };
$('#btnShowAll').onclick = () => setVisible(S.parts, true);
$('#btnFocus').onclick = () => focusParts([...S.selected]);
$('#btnIsolate').onclick = () => { if (!S.selected.size) return; S.parts.forEach((p) => (p.mesh.visible = S.selected.has(p))); refreshTreeVisibility(); dirty = true; };
$('#btnHide').onclick = () => { setVisible([...S.selected], false); select([]); };
$$('.tab').forEach((b) => (b.onclick = () => {
  $$('.tab').forEach((x) => x.classList.toggle('on', x === b));
  $('#tabTree').hidden = b.dataset.tab !== 'tree'; $('#tabBom').hidden = b.dataset.tab !== 'bom';
}));
$('#btnHelp').onclick = () => $('#help').showModal();
$('#btnLeft').onclick = () => { $('#left').classList.toggle('open'); $('#right').classList.remove('open'); };
$('#btnRight').onclick = () => { $('#right').classList.toggle('open'); $('#left').classList.remove('open'); };
viewport.addEventListener('pointerdown', () => { $('#left').classList.remove('open'); $('#right').classList.remove('open'); });

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'f') fitAll();
  else if (k === '1') setView('iso'); else if (k === '2') setView('front'); else if (k === '3') setView('top'); else if (k === '4') setView('right');
  else if (k === 'e') toggle('edges'); else if (k === 'x') toggle('xray'); else if (k === 's') toggle('section'); else if (k === 'm') toggle('measure');
  else if (k === 'h' && S.selected.size) $('#btnHide').click();
  else if (k === 'i' && S.selected.size) $('#btnIsolate').click();
  else if (k === 'escape') { if (S.measure) toggle('measure', false); else select([]); }
  else if (k === '?') $('#help').showModal();
});

// ---------- language ----------
function applyLang(lang) {
  S.lang = lang;
  try { localStorage.setItem('sav-lang', lang); } catch {}
  const html = document.documentElement;
  html.lang = lang; html.dir = lang === 'he' ? 'rtl' : 'ltr';
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', t(el.dataset.i18nTitle)); });
  $$('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $('#btnLang').textContent = lang === 'he' ? 'English' : 'עברית';
  document.title = t('title');
  if (S.fileName && S.parts.length) $('#fileName').textContent = S.fileName;
  renderProps(); renderBom(); renderMeasures(); refreshTreeVisibility();
}
$('#btnLang').onclick = () => applyLang(S.lang === 'he' ? 'en' : 'he');
applyLang(S.lang);
resize();

// open the sample straight away when the page is opened with #sample
if (location.hash === '#sample') loadSample();
window.__viewer = { S, renderer, scene, camera, modelRoot, THREE };
