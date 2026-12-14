// 3D floor plan viewer: 2D (top), isometric and perspective views, flyover, tap to pick, routes.
// Used by the visitor app (event.html) and the builder (bouwer.html).
import * as THREE from './vendor/three.js';
import { PATHS } from './core.js';
import { CATALOG, FACILITY_ICON, HORECA_ICON, bounds, center, footprint, isRect, wallPieces } from './plan.js';

const ISO_ELEV = Math.atan(1 / Math.SQRT2);           // 35.264°
const DEG = Math.PI / 180;
const FONT = '"Source Sans 3", system-ui, sans-serif';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function theme() {
  return {
    bg: css('--scene-bg') || '#e8e2d6', floor: css('--scene-floor') || '#f7f4ee', wall: css('--scene-wall') || '#ffffff',
    wallTop: css('--scene-wall-top') || '#44524c', room: css('--scene-room') || '#e3efe8', text: css('--scene-text') || '#1d2a25',
    primary: css('--primary') || '#00513b', accent: css('--accent') || '#e89090', sun: css('--sun') || '#f5a524',
    dark: matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' || document.documentElement.dataset.theme === 'dark',
  };
}

// ------------------------------------------------------------------ textures (cached)
const texCache = new Map();

function textTexture(lines, { color = '#1d2a25', bg = null, weight = 700, size = 64, pad = 16, maxW = 1024, radius = 0 } = {}) {
  const key = JSON.stringify([lines, color, bg, weight, size, pad, maxW, radius]);
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const fontFor = (i) => `${i === 0 ? weight : 600} ${i === 0 ? size : Math.round(size * 0.62)}px ${FONT}`;
  let w = 0;
  lines.forEach((l, i) => { g.font = fontFor(i); w = Math.max(w, g.measureText(l).width); });
  w = Math.min(maxW, Math.ceil(w + pad * 2));
  const lh = lines.map((_, i) => (i === 0 ? size : size * 0.62) * 1.18);
  const h = Math.ceil(lh.reduce((a, b) => a + b, 0) + pad * 2);
  c.width = w; c.height = h;
  if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, h, radius); g.fill(); }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color;
  let y = pad;
  lines.forEach((l, i) => { g.font = fontFor(i); g.fillText(l, w / 2, y + lh[i] / 2, w - pad * 2); y += lh[i]; });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const out = { tex, aspect: w / h };
  texCache.set(key, out);
  return out;
}

function iconTexture(name, { bg = '#00513b', fg = '#ffffff', paths = null } = {}) {
  const key = `icon:${name}:${bg}:${fg}:${paths ? paths.join('|') : ''}`;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
  g.lineWidth = 6; g.strokeStyle = '#ffffff'; g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const body = paths ? paths.map(d => `<path d="${d.replace(/"/g, '')}"/>`).join('') : PATHS[name] || PATHS.info;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="${fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const img = new Image();
  img.onload = () => { g.drawImage(img, 28, 28, 72, 72); tex.needsUpdate = true; iconTexture.onload?.(); };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const out = { tex, aspect: 1 };
  texCache.set(key, out);
  return out;
}

function arrowTexture() {
  if (texCache.has('arrow')) return texCache.get('arrow');
  const c = document.createElement('canvas'); c.width = 64; c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#f5a524'; g.fillRect(0, 0, 64, 32);
  g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(20, 8); g.lineTo(36, 16); g.lineTo(20, 24); g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set('arrow', tex);
  return tex;
}

// ------------------------------------------------------------------ geometry helpers
const mats = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats.has(key)) mats.set(key, new THREE.MeshLambertMaterial({ color, ...opts }));
  return mats.get(key);
}

// Plan (x, y) -> world (x, 0, y); shapes are built in XY and laid flat.
function flatShape(pts, y = 0) {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

function extruded(pts, h, y = 0) {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

function box(w, h, d, color, { x = 0, y = 0, z = 0, ry = 0, material } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material || mat(color));
  m.position.set(x, y + h / 2, z);
  m.rotation.y = ry;
  return m;
}

function cyl(rTop, rBot, h, color, { x = 0, y = 0, z = 0, seg = 20 } = {}) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat(color));
  m.position.set(x, y + h / 2, z);
  return m;
}

// Flat text lying on the floor, `w` meters wide (or fitted to maxH).
function floorText(text, { w, maxH = Infinity, color, y = 0.02, rot = 0, sub } = {}) {
  const { tex, aspect } = textTexture(sub ? [text, sub] : [text], { color });
  let ww = w, hh = w / aspect;
  if (hh > maxH) { hh = maxH; ww = hh * aspect; }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = -rot;
  m.position.y = y;
  m.renderOrder = 2;
  return m;
}

function sprite(texInfo, size, y) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: texInfo.tex, depthTest: true, transparent: true }));
  s.scale.set(size * texInfo.aspect, size, 1);
  s.position.y = y;
  s.renderOrder = 3;
  return s;
}

function shade(hex, f) {
  const c = new THREE.Color(hex);
  const hsl = {}; c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l * f)));
  return '#' + c.getHexString();
}

// ------------------------------------------------------------------ viewer
export class PlanView {
  constructor(container, { onPick, onTap, editable = false, mode = 'iso' } = {}) {
    this.container = container;
    this.onPick = onPick; this.onTap = onTap;
    this.editable = editable;
    this.T = theme();
    this.groups = new Map();
    this.anim = new Set();
    this.needsRender = true;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.className = 'plan-canvas';
    r.domElement.style.touchAction = 'none';
    container.appendChild(r.domElement);

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(this.T.bg);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6);
    s.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-30, 60, -20);
    s.add(sun);
    this.root = new THREE.Group(); s.add(this.root);
    this.wallGroup = new THREE.Group(); s.add(this.wallGroup);
    this.overlay = new THREE.Group(); s.add(this.overlay);
    this.marksGroup = new THREE.Group(); s.add(this.marksGroup);
    this.underlay = null;

    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    this.persp = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    this.mode = mode;
    this.box = { x0: 0, y0: 0, x1: 40, y1: 40 };

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.last = performance.now();

    this.bindPointer();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    iconTexture.onload = () => this.render();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', () => this.retheme());
    document.fonts?.ready.then(() => { texCache.clear(); if (this.plan) this.rebuild(); });
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  retheme() {
    this.T = theme();
    this.scene.background = new THREE.Color(this.T.bg);
    texCache.clear(); mats.clear();
    if (this.plan) this.rebuild();
  }

  // ---------------------------------------------------------------- model
  setPlan(plan, { keepView = false } = {}) {
    this.plan = plan;
    const floors = plan.elements.filter(e => e.type === 'floor' || e.type === 'room');
    this.box = bounds(floors.length ? floors : plan.elements);
    this.rebuild();
    if (!keepView) this.setMode(this.mode, { reset: true });
  }

  rebuild() {
    for (const g of this.groups.values()) this.disposeGroup(g);
    this.groups.clear();
    for (const el of this.plan.elements) this.buildElement(el);
    this.buildWalls();
    this.render();
  }

  // Rebuild one element after an edit (walls are recomputed when the building changes).
  updateElement(el) {
    const old = this.groups.get(el.id);
    if (old) { this.disposeGroup(old); this.groups.delete(el.id); }
    if (this.plan.elements.includes(el)) this.buildElement(el);
    if (['wall', 'room', 'door'].includes(el.type)) this.buildWalls();
    if (this.selectedId === el.id) this.setSelection(el.id);
    this.render();
  }

  removeElement(id) {
    const old = this.groups.get(id);
    if (old) { this.disposeGroup(old); this.groups.delete(id); }
    this.buildWalls();
    this.render();
  }

  disposeGroup(g) {
    g.parent?.remove(g);
    g.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }

  pickable(el) {
    if (this.editable) return true;
    return !!this.plan.describe?.(el);
  }

  buildElement(el) {
    const g = new THREE.Group();
    g.userData.id = el.id;
    const T = this.T;
    const b = BUILDERS[el.type];
    if (!b) return;
    try { b.call(this, g, el, T); } catch (err) { console.warn('Element', el.id, err); }
    if (isRect(el) && !['door'].includes(el.type)) {
      g.position.set(el.x, 0, el.y);
      g.rotation.y = -(el.rot || 0) * DEG;
    } else if (!el.points && el.x != null) {
      g.position.set(el.x, 0, el.y);
    }
    g.userData.pickable = this.pickable(el);
    this.root.add(g);
    this.groups.set(el.id, g);
  }

  buildWalls() {
    for (const c of [...this.wallGroup.children]) { this.wallGroup.remove(c); c.geometry?.dispose(); }
    const T = this.T;
    const side = mat(T.wall), top = mat(T.wallTop);
    for (const p of wallPieces(this.plan.elements)) {
      const dx = p.b[0] - p.a[0], dz = p.b[1] - p.a[1], len = Math.hypot(dx, dz);
      const m = new THREE.Mesh(new THREE.BoxGeometry(len + p.t, p.h, p.t), [side, side, top, side, side, side]);
      m.position.set((p.a[0] + p.b[0]) / 2, p.h / 2, (p.a[1] + p.b[1]) / 2);
      m.rotation.y = -Math.atan2(dz, dx);
      m.userData.id = p.id;
      this.wallGroup.add(m);
    }
    this.wallGroup.visible = this.wallsVisible !== false;
  }

  setWallHeightScale(f) { this.wallGroup.scale.y = f; this.render(); }

  // ---------------------------------------------------------------- cameras
  get camera() { return this.mode === '3d' || this.mode === 'fly' ? this.persp : this.ortho; }

  setMode(mode, { reset = false } = {}) {
    if (this.flying && mode !== 'fly') this.stopFlyover();
    const prevTarget = this.controls?.target.clone();
    const prevZoom = this.mode !== '3d' ? this.ortho.zoom : null;
    this.mode = mode === 'fly' ? '3d' : mode;
    const b = this.box, cx = (b.x0 + b.x1) / 2, cz = (b.y0 + b.y1) / 2;
    const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    const target = !reset && prevTarget ? prevTarget : new THREE.Vector3(cx, 0, cz);
    this.controls?.dispose();
    const cam = this.camera;
    const c = this.controls = new THREE.MapControls(cam, this.renderer.domElement);
    c.enableDamping = true; c.dampingFactor = 0.12;
    c.zoomToCursor = true;
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.target.copy(target);
    if (this.mode === '2d') {
      // straight down; turning around the vertical axis is still allowed (two fingers or right mouse)
      cam.up.set(0, 1, 0);
      c.minPolarAngle = c.maxPolarAngle = 0.0005;
      const az = reset ? 0 : (this.az2d ?? 0);
      cam.position.set(target.x + Math.sin(az) * 0.1, 200, target.z + Math.cos(az) * 0.1);
      this.fitOrtho(reset ? 1 : prevZoom || 1, { center: reset });
    } else if (this.mode === 'iso') {
      cam.up.set(0, 1, 0);
      const pol = Math.PI / 2 - ISO_ELEV;
      c.minPolarAngle = c.maxPolarAngle = pol;
      const az = (this.isoAz ?? 45) * DEG;
      cam.position.set(target.x + Math.sin(az) * Math.cos(ISO_ELEV) * 200, Math.sin(ISO_ELEV) * 200, target.z + Math.cos(az) * Math.cos(ISO_ELEV) * 200);
      this.fitOrtho(reset ? 1 : prevZoom || 1, { center: reset });
    } else {
      cam.up.set(0, 1, 0);
      c.maxPolarAngle = 1.38; c.minDistance = 4; c.maxDistance = size * 2.2;
      const d = reset || !prevTarget ? size * 0.85 : Math.max(12, size * 0.6 / (prevZoom || 1));
      const az = 25 * DEG;
      cam.position.set(target.x + Math.sin(az) * d * 0.75, d * 0.62, target.z + Math.cos(az) * d * 0.75);
    }
    cam.lookAt(target);
    c.minZoom = 0.6; c.maxZoom = 14;
    c.addEventListener('change', () => this.render());
    c.addEventListener('start', () => { this.userMoved = true; });
    c.update();
    if (!this.container.clientWidth || !this.container.clientHeight) this.fitPending = true;
    this.resize();
    this.onModeChange?.(this.mode);
  }

  // Fit the orthographic frustum around the plan as seen from the current camera direction.
  fitOrtho(zoom = 1, { center = zoom === 1 } = {}) {
    const b = this.box, el = this.container, cam = this.ortho, c = this.controls;
    const aspect = Math.max(0.2, el.clientWidth / Math.max(1, el.clientHeight));
    cam.lookAt(c.target);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity;
    for (const x of [b.x0, b.x1]) for (const z of [b.y0, b.y1]) for (const y of [0, 3]) {
      const v = new THREE.Vector3(x, y, z).sub(c.target);
      const px = v.dot(right), py = v.dot(up);
      rx0 = Math.min(rx0, px); rx1 = Math.max(rx1, px); ry0 = Math.min(ry0, py); ry1 = Math.max(ry1, py);
    }
    const half = Math.max((ry1 - ry0) / 2, (rx1 - rx0) / 2 / aspect) * 1.06 + 1;
    if (center) {
      const shift = right.multiplyScalar((rx0 + rx1) / 2).add(up.multiplyScalar((ry0 + ry1) / 2));
      shift.y = 0;
      // move along the ground so that the projected centre lines up
      const k = this.mode === 'iso' ? 1 : 1;
      c.target.add(shift.multiplyScalar(k)); cam.position.add(shift);
      cam.lookAt(c.target);
    }
    Object.assign(cam, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom });
    cam.updateProjectionMatrix();
    this.orthoHalf = half;
  }

  // Turn the view around the vertical axis (any mode). deg > 0 turns clockwise.
  rotateBy(deg = 90) {
    if (this.flying) this.stopFlyover();
    const c = this.controls, cam = this.camera;
    const off = cam.position.clone().sub(c.target);
    const from = Math.atan2(off.x, off.z), to = from + deg * DEG, r = Math.hypot(off.x, off.z);
    this.tween(500, t => {
      const a = from + (to - from) * t;
      cam.position.set(c.target.x + Math.sin(a) * r, cam.position.y, c.target.z + Math.cos(a) * r);
    }, () => { if (this.mode === 'iso') this.isoAz = (to / DEG) % 360; if (this.mode === '2d') this.az2d = to; });
  }

  rotateIso(steps = 1) { this.rotateBy(steps * 90); }

  // Tilt the 3D camera up/down.
  tiltBy(deg) {
    if (this.mode !== '3d') return;
    const c = this.controls, cam = this.persp;
    const off = cam.position.clone().sub(c.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    const to = Math.max(0.15, Math.min(c.maxPolarAngle, sph.phi + deg * DEG)), from = sph.phi;
    this.tween(400, t => { sph.phi = from + (to - from) * t; cam.position.copy(c.target).add(new THREE.Vector3().setFromSpherical(sph)); });
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    if (this.fitPending) { this.fitPending = false; this.setMode(this.mode, { reset: true }); return; }
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h; this.persp.updateProjectionMatrix();
    if (this.orthoHalf) {
      const a = w / h, half = this.orthoHalf;
      Object.assign(this.ortho, { left: -half * a, right: half * a });
      this.ortho.updateProjectionMatrix();
    }
    this.render();
  }

  zoomBy(f) {
    if (this.camera.isOrthographicCamera) {
      const z = Math.max(0.6, Math.min(14, this.ortho.zoom * f));
      const z0 = this.ortho.zoom;
      this.tween(250, t => { this.ortho.zoom = z0 + (z - z0) * t; this.ortho.updateProjectionMatrix(); });
    } else {
      const c = this.controls, cam = this.persp;
      const off = cam.position.clone().sub(c.target), from = off.length();
      const to = Math.max(c.minDistance, Math.min(c.maxDistance, from / f));
      this.tween(250, t => { cam.position.copy(c.target).add(off.clone().setLength(from + (to - from) * t)); });
    }
  }

  home() { this.setMode(this.mode, { reset: true }); }

  // Animate the view to fit plan points [{x, y}].
  focus(points, { maxZoom = 3.2, pad = 5 } = {}) {
    if (!points?.length) return;
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    const target = new THREE.Vector3((x0 + x1) / 2, 0, (y0 + y1) / 2);
    const c = this.controls, cam = this.camera;
    const fromT = c.target.clone(), fromP = cam.position.clone();
    const span = Math.max(x1 - x0, y1 - y0);
    if (cam.isOrthographicCamera) {
      const w = this.container.clientWidth, h = this.container.clientHeight, a = w / h;
      const need = Math.max(span / (2 * this.orthoHalf * Math.min(a, 1)), 0.0001);
      const z1 = Math.max(0.8, Math.min(maxZoom, 1 / need * (this.mode === 'iso' ? 0.8 : 1)));
      const z0 = cam.zoom;
      this.tween(700, t => {
        const p = fromT.clone().lerp(target, t);
        cam.position.copy(fromP).add(p.clone().sub(fromT));
        c.target.copy(p);
        cam.zoom = z0 + (z1 - z0) * t; cam.updateProjectionMatrix();
      });
    } else {
      const dir = fromP.clone().sub(fromT).normalize();
      const dist = Math.max(8, span * 1.3);
      const toP = target.clone().add(dir.multiplyScalar(dist));
      this.tween(800, t => {
        c.target.copy(fromT.clone().lerp(target, t));
        cam.position.copy(fromP.clone().lerp(toP, t));
      });
    }
  }

  tween(ms, fn, done) {
    const start = performance.now();
    const step = { update: now => {
      const t = Math.min(1, (now - start) / ms), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      fn(e);
      this.camera.lookAt(this.controls.target);
      if (t >= 1) { this.anim.delete(step); this.controls.update(); done?.(); }
    } };
    this.anim.add(step);
    this.render();
  }

  // ---------------------------------------------------------------- flyover
  flyover() {
    if (this.mode !== '3d') this.setMode('3d');
    const b = this.box, cx = (b.x0 + b.x1) / 2, cz = (b.y0 + b.y1) / 2;
    const rx = (b.x1 - b.x0) / 2, rz = (b.y1 - b.y0) / 2;
    // camera glides around and through the venue; the look point follows a tighter loop
    const n = 10, camPts = [], lookPts = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + Math.PI * 0.25;
      const h = i % 2 ? 7 : 15;
      camPts.push(new THREE.Vector3(cx + Math.cos(a) * rx * 0.95, h, cz + Math.sin(a) * rz * 0.95));
      lookPts.push(new THREE.Vector3(cx + Math.cos(a + 0.9) * rx * 0.35, 0, cz + Math.sin(a + 0.9) * rz * 0.35));
    }
    const camCurve = new THREE.CatmullRomCurve3(camPts, true, 'centripetal');
    const lookCurve = new THREE.CatmullRomCurve3(lookPts, true, 'centripetal');
    const len = camCurve.getLength(), speed = 4.5; // m/s
    this.controls.enabled = false;
    this.flying = true;
    let t = 0, last = performance.now();
    const cam = this.persp, look = new THREE.Vector3();
    const start = cam.position.clone(), startLook = this.controls.target.clone();
    const step = { update: now => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      t = (t + dt * speed / len) % 1;
      const ease = Math.min(1, (now - step.t0) / 2500);
      const p = camCurve.getPointAt(t), l = lookCurve.getPointAt(t);
      cam.position.copy(start.clone().lerp(p, ease));
      look.copy(startLook.clone().lerp(l, ease));
      cam.lookAt(look);
      this.controls.target.copy(look);
    }, t0: performance.now() };
    this.flyStep = step;
    this.anim.add(step);
    this.onModeChange?.('fly');
  }

  stopFlyover() {
    if (!this.flying) return;
    this.flying = false;
    this.anim.delete(this.flyStep);
    this.controls.enabled = true;
    this.controls.update();
    this.onModeChange?.(this.mode);
  }

  // ---------------------------------------------------------------- picking
  bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => {
      if (this.flying) { this.stopFlyover(); return; }
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      this.pointerDown?.(e);
    }, true);
    el.addEventListener('pointermove', e => this.pointerMove?.(e));
    el.addEventListener('pointerup', e => {
      this.pointerUp?.(e);
      if (!down || down.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 600;
      down = null;
      if (moved < 8 && quick) this.handleTap(e);
    });
    el.addEventListener('wheel', () => this.flying && this.stopFlyover(), { passive: true });
  }

  ray(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    return this.raycaster;
  }

  // Element id under the pointer (closest pickable group), or null.
  pickAt(clientX, clientY, { all = false } = {}) {
    const rc = this.ray(clientX, clientY);
    const hits = rc.intersectObjects(this.root.children, true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.id) o = o.parent;
      if (o && (all || o.userData.pickable)) return o.userData.id;
    }
    if (this.editable || all) {
      const wh = rc.intersectObjects(this.wallGroup.children, false)[0];
      if (wh) return wh.object.userData.id;
    }
    return null;
  }

  groundAt(clientX, clientY) {
    const p = new THREE.Vector3();
    return this.ray(clientX, clientY).ray.intersectPlane(this.groundPlane, p) ? { x: p.x, y: p.z } : null;
  }

  handleTap(e) {
    const id = this.pickAt(e.clientX, e.clientY);
    const ground = this.groundAt(e.clientX, e.clientY);
    if (this.onTap?.(ground, id, e) === false) return;
    if (id) this.onPick?.(this.plan.byId?.get(id) || this.plan.elements.find(x => x.id === id), e);
  }

  // ---------------------------------------------------------------- overlays
  clearOverlay(name) {
    for (const c of [...this.overlay.children]) if (!name || c.userData.kind === name) { this.overlay.remove(c); c.traverse(o => o.geometry?.dispose()); }
    if (!name || name === 'route') this.routeTex = null;
    this.render();
  }

  // Bouncing pins above the given elements.
  highlight(ids = [], points = []) {
    this.clearOverlay('pin');
    const targets = [
      ...ids.map(id => this.plan.byId?.get(id)).filter(Boolean).map(el => ({ ...center(el), h: elHeight(el) })),
      ...points.map(p => ({ ...p, h: 0 })),
    ];
    for (const t of targets) {
      const g = new THREE.Group();
      g.userData.kind = 'pin';
      const color = this.T.accent;
      const pinMat = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35 });
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 14), pinMat);
      head.position.y = 1.5;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 20), pinMat);
      tip.rotation.x = Math.PI; tip.position.y = 0.75;
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.2, 16), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      dot.position.set(0, 1.5, 0.56);
      const pin = new THREE.Group(); pin.add(head, tip);
      pin.position.y = t.h + 0.2;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.25, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06;
      g.add(pin, ring);
      g.position.set(t.x, 0, t.y);
      g.userData.pin = pin; g.userData.ring = ring; g.userData.base = t.h + 0.2;
      this.overlay.add(g);
    }
    this.render();
  }

  setRoute(points) {
    this.clearOverlay('route');
    if (!points || points.length < 2) return;
    const g = new THREE.Group(); g.userData.kind = 'route';
    const w = 0.55, y = 0.07;
    const pos = [], uv = [], idx = [];
    let dist = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dz = b.y - a.y, l = Math.hypot(dx, dz);
      if (!l) continue;
      const nx = -dz / l * w / 2, nz = dx / l * w / 2, base = pos.length / 3;
      pos.push(a.x + nx, y, a.y + nz, a.x - nx, y, a.y - nz, b.x + nx, y, b.y + nz, b.x - nx, y, b.y - nz);
      uv.push(dist, 1, dist, 0, dist + l, 1, dist + l, 0);
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      dist += l;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv.map((v, i) => i % 2 ? v : v / 1.1), 2));
    geo.setIndex(idx);
    const tex = arrowTexture();
    const ribbon = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, depthWrite: false }));
    ribbon.renderOrder = 4;
    g.add(ribbon);
    for (const p of points.slice(1, -1)) {
      const j = new THREE.Mesh(new THREE.CircleGeometry(w / 2, 16), new THREE.MeshBasicMaterial({ color: '#f5a524', depthWrite: false }));
      j.rotation.x = -Math.PI / 2; j.position.set(p.x, y - 0.005, p.y); j.renderOrder = 3;
      g.add(j);
    }
    const start = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 24), new THREE.MeshLambertMaterial({ color: this.T.primary }));
    start.position.set(points[0].x, 0.06, points[0].y);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.1, 8, 24), new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    ring.rotation.x = Math.PI / 2; ring.position.set(points[0].x, 0.13, points[0].y);
    g.add(start, ring);
    this.overlay.add(g);
    this.routeTex = tex;
    this.render();
  }

  // Small floating badges: hearts on stands you want to visit, checks on visited ones.
  setMarks(marks = {}) {
    for (const c of [...this.marksGroup.children]) this.marksGroup.remove(c);
    const add = (ids, iconName, bg) => {
      for (const id of ids || []) {
        const el = this.plan.byId?.get(id);
        if (!el) continue;
        const s = sprite(iconTexture(iconName, { bg }), 1.1, elHeight(el) + 1.2);
        const c = center(el);
        s.position.x = c.x; s.position.z = c.y;
        this.marksGroup.add(s);
      }
    };
    add(marks.want, 'heart', this.T.accent);
    add(marks.visited, 'check', '#3d9a6e');
    this.render();
  }

  setSelection(id) {
    this.selectedId = id;
    this.clearOverlay('sel');
    const el = id && this.plan.byId?.get(id);
    if (!el) return;
    const g = new THREE.Group(); g.userData.kind = 'sel';
    const pts = el.type === 'wall' ? el.points : footprint(el, 0.15);
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.09, z)));
    const line = el.type === 'wall' ? new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#2f80ed' })) : new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: '#2f80ed' }));
    g.add(line);
    for (const [x, z] of pts) {
      const h = new THREE.Mesh(new THREE.CircleGeometry(0.18, 12), new THREE.MeshBasicMaterial({ color: '#2f80ed', depthTest: false }));
      h.rotation.x = -Math.PI / 2; h.position.set(x, 0.1, z); h.renderOrder = 9;
      g.add(h);
    }
    this.overlay.add(g);
    this.render();
  }

  // Builder: preview of what is being drawn (points list or rectangle).
  setPreview(pts, { closed = false } = {}) {
    this.clearOverlay('preview');
    if (!pts?.length) return;
    const g = new THREE.Group(); g.userData.kind = 'preview';
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.12, z)));
    const m = new THREE.LineDashedMaterial({ color: '#2f80ed', dashSize: 0.4, gapSize: 0.25, depthTest: false });
    const line = closed ? new THREE.LineLoop(geo, m) : new THREE.Line(geo, m);
    line.computeLineDistances(); line.renderOrder = 10;
    g.add(line);
    for (const [x, z] of pts) {
      const d = new THREE.Mesh(new THREE.CircleGeometry(0.2, 12), new THREE.MeshBasicMaterial({ color: '#2f80ed', depthTest: false }));
      d.rotation.x = -Math.PI / 2; d.position.set(x, 0.12, z); d.renderOrder = 10;
      g.add(d);
    }
    this.overlay.add(g);
    this.render();
  }

  setGrid(on) {
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid = null; }
    if (on) {
      const b = this.box, size = Math.ceil(Math.max(b.x1 - b.x0, b.y1 - b.y0) / 10) * 10 + 20;
      this.grid = new THREE.GridHelper(size, size, this.T.dark ? 0x456058 : 0xb9b1a2, this.T.dark ? 0x26372f : 0xded7ca);
      this.grid.position.set(Math.round((b.x0 + b.x1) / 2), 0.004, Math.round((b.y0 + b.y1) / 2));
      this.grid.material.transparent = true; this.grid.material.opacity = 0.7;
      this.scene.add(this.grid);
    }
    this.render();
  }

  // Reference image under the plan (e.g. the floor plan from the booklet).
  setUnderlay(u) {
    if (this.underlay) { this.scene.remove(this.underlay); this.underlay.geometry.dispose(); this.underlay = null; }
    if (!u?.src) { this.render(); return; }
    new THREE.TextureLoader().load(u.src, tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      const a = tex.image.width / tex.image.height;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(u.w, u.w / a), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: u.opacity ?? 0.5, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(u.x + u.w / 2, 0.015, u.y + u.w / a / 2);
      m.renderOrder = 1;
      if (this.underlay) this.scene.remove(this.underlay);
      this.underlay = m;
      this.scene.add(m);
      this.render();
    });
  }

  // ---------------------------------------------------------------- render loop
  render() { this.needsRender = true; }

  loop(now) {
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (document.hidden) return;
    let active = this.anim.size > 0;
    for (const a of [...this.anim]) a.update(now);
    if (this.routeTex) { this.routeTex.offset.x -= dt * 1.4; active = true; }
    for (const g of this.overlay.children) if (g.userData.pin) {
      const s = Math.sin(now / 260);
      g.userData.pin.position.y = g.userData.base + 0.35 + s * 0.3;
      g.userData.ring.scale.setScalar(1 + (s + 1) * 0.15);
      active = true;
    }
    if (this.controls?.enabled && this.controls.update()) active = true;
    if (active || this.needsRender) {
      this.renderer.render(this.scene, this.camera);
      this.needsRender = false;
    }
  }

  // PNG snapshot (builder thumbnails / sharing).
  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    this.ro.disconnect();
    this.controls?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export function elHeight(el) {
  if (el.type === 'stand') return el.style === 'table' ? 0.9 : el.style === 'island' ? 1.2 : 2.5;
  if (el.type === 'facility' || el.type === 'activity') return 1.8;
  if (el.type === 'room') return 0;
  return el.h ?? CATALOG[el.type]?.h ?? 1;
}

// ------------------------------------------------------------------ element builders
// Rect elements are built around the origin; the group is placed and rotated afterwards.
const BUILDERS = {
  floor(g, el, T) {
    const m = new THREE.Mesh(flatShape(el.points, 0), mat(el.color || T.floor));
    g.add(m);
    if (el.name && this.editable) {
      const c = center(el);
      const t = floorText(el.name, { w: 6, color: T.text, y: 0.015 });
      t.material.opacity = 0.35; t.position.x = c.x; t.position.z = c.y;
      g.add(t);
    }
  },

  room(g, el, T) {
    const colors = { zaal: T.room, toilet: T.dark ? '#1f3340' : '#e3edf4', parkeer: T.dark ? '#2a3230' : '#d8dcdc', keuken: T.dark ? '#33302a' : '#efe7d8' };
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(el.w, el.d), mat(el.color || colors[el.kind] || T.floor));
    plate.rotation.x = -Math.PI / 2; plate.position.y = 0.01;
    g.add(plate);
    const name = this.plan.label(el);
    if (name) {
      const sub = el.kind === 'zaal' ? 'Workshopzaal' : null;
      const long = Math.max(el.w, el.d), rot = el.d > el.w * 1.3 ? -Math.PI / 2 : 0;
      g.add(floorText(name, { w: Math.min(long * 0.8, name.length * 0.9 + 1), maxH: Math.min(el.w, el.d) * 0.5, color: T.text, sub, rot }));
    }
  },

  door(g, el, T) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(el.w || 1.8, 0.5), new THREE.MeshBasicMaterial({ color: T.sun }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = -(el.rot || 0) * DEG; m.position.y = 0.03;
    g.add(m);
    if (this.editable) {
      const hit = new THREE.Mesh(new THREE.BoxGeometry(el.w || 1.8, 2.2, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.rotation.y = -(el.rot || 0) * DEG; hit.position.y = 1.1;
      g.add(hit);
    }
  },

  block(g, el, T) {
    const color = el.color || ({ podium: T.dark ? '#2e3834' : '#6b7570', tribune: T.dark ? '#3a4541' : '#a9b0ab', balie: T.primary, trap: '#c8c2b6', lift: '#8b9590' }[el.kind] || '#a9b0ab');
    const h = el.h ?? 1;
    if (el.points) {
      g.add(new THREE.Mesh(extruded(el.points, h), mat(color)));
    } else if (el.kind === 'trap') {
      const n = 8;
      for (let i = 0; i < n; i++) g.add(box(el.w / n, (i + 1) * (h / n), el.d, shade(color, 1 - i * 0.03), { x: -el.w / 2 + (i + 0.5) * el.w / n }));
    } else if (el.kind === 'balie') {
      g.add(box(el.w, h, el.d, color));
      g.add(box(el.w + 0.1, 0.06, el.d + 0.1, '#ffffff', { y: h }));
    } else {
      g.add(box(el.w, h, el.d, color));
    }
    if (el.name && el.kind !== 'tribune') {
      const s = sprite(textTexture([el.name], { color: '#ffffff', bg: 'rgba(29,42,37,.82)', size: 44, pad: 12, radius: 18 }), 0.9, h + 0.9);
      if (el.points) { const c = center(el); s.position.x = c.x; s.position.z = c.y; }
      g.add(s);
    }
  },

  facility(g, el, T) {
    const color = el.kind === 'nooduitgang' ? '#2e8b57' : el.kind === 'ehbo' ? '#c0392b' : T.primary;
    g.add(cyl(0.05, 0.05, 1.6, '#8b9590'));
    g.add(sprite(iconTexture(FACILITY_ICON[el.kind] || 'info', { bg: color }), 1.4, 2.2));
    const base = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false }));
    base.rotation.x = -Math.PI / 2; base.position.y = 0.04;
    g.add(base);
  },

  stand(g, el, T) {
    const color = el.color || T.primary;
    const label = String(el.label ?? '');
    const partner = this.plan.partnersAt?.(el)?.[0];
    const style = el.style || 'booth';
    if (style === 'table') {
      const r = Math.min(el.w, el.d) / 2;
      g.add(cyl(r, r, 0.04, shade(color, 1.35)));
      g.add(cyl(r * 0.7, r * 0.7, 0.06, color, { y: 0.84 }));
      g.add(cyl(0.06, 0.06, 0.84, '#555'));
      const t = floorText(label, { w: r * 1.1, color: '#1d2a25', y: 0.92 });
      g.add(t);
      return;
    }
    // floor plate with the stand number
    const plate = box(el.w, 0.05, el.d, shade(color, T.dark ? 0.9 : 1.45));
    g.add(plate);
    const num = floorText(label, { w: Math.min(el.w, el.d) * 0.55, maxH: el.d * 0.45, color: shade(color, 0.55), y: 0.06 });
    if (style === 'booth') num.position.z = el.d * 0.12;
    g.add(num);
    if (style === 'booth') {
      const wallH = 2.4, t = 0.08;
      const back = box(el.w, wallH, t, color, { z: -el.d / 2 + t / 2, y: 0.05 });
      g.add(back);
      // name board on the inside of the back wall
      const lines = partner ? [label, partner.name] : [label];
      const tt = textTexture(lines, { color: '#ffffff', size: 60, maxW: 900 });
      const bw = el.w * 0.86, bh = Math.min(wallH * 0.5, bw / tt.aspect);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(bh * tt.aspect, bh), new THREE.MeshBasicMaterial({ map: tt.tex, transparent: true }));
      board.position.set(0, 0.05 + wallH - bh / 2 - 0.15, -el.d / 2 + t + 0.01);
      g.add(board);
      if (el.d > 1.8) g.add(box(Math.min(1.4, el.w * 0.5), 1.0, 0.55, '#ffffff', { z: el.d / 2 - 0.55, y: 0.05 }));
      if (el.w > 3.2) g.add(box(t, 1.2, el.d * 0.5, shade(color, 1.15), { x: -el.w / 2 + t / 2, z: -el.d / 4, y: 0.05 }));
    } else {
      g.add(box(Math.min(1.6, el.w * 0.5), 1.0, Math.min(0.8, el.d * 0.4), '#ffffff', { y: 0.05 }));
      g.add(cyl(0.05, 0.05, 2.6, '#777'));
      const flag = box(1.2, 0.5, 0.04, color, { y: 2.6 });
      g.add(flag);
    }
  },

  horeca(g, el, T) {
    const color = el.color || T.sun;
    const h = el.h ?? 1.1;
    g.add(box(el.w, 0.04, el.d, shade(color, T.dark ? 0.6 : 1.5)));
    if (el.kind === 'foodtruck') {
      g.add(box(el.w, 2.4, el.d, color, { y: 0.4 }));
      for (const x of [-el.w / 3, el.w / 3]) for (const z of [-el.d / 2, el.d / 2]) {
        const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.25, 16), mat('#222'));
        wh.rotation.x = Math.PI / 2; wh.position.set(x, 0.4, z); g.add(wh);
      }
    } else {
      g.add(box(el.w * 0.92, h, Math.min(0.7, el.d * 0.5), color, { z: -el.d / 2 + Math.min(0.7, el.d * 0.5) / 2 + 0.05 }));
      g.add(box(el.w * 0.94, 0.05, Math.min(0.8, el.d * 0.55), '#ffffff', { y: h, z: -el.d / 2 + Math.min(0.7, el.d * 0.5) / 2 + 0.05 }));
    }
    g.add(sprite(iconTexture(HORECA_ICON[el.kind] || 'coffee', { bg: shade(color, 0.75) }), 1.3, h + 1.4));
    if (el.name) g.add(floorText(el.name, { w: Math.min(el.w * 0.8, el.name.length * 0.6), maxH: el.d * 0.35, color: "#1d2a25", y: 0.05 }).translateY(-el.d * 0.22));
  },

  activity(g, el, T) {
    const act = this.plan.E?.activities?.find(a => a.id === el.ref);
    g.add(cyl(1.1, 1.1, 0.05, T.accent));
    g.add(cyl(0.05, 0.05, 1.3, '#8b9590'));
    g.add(sprite(iconTexture(act?.icon || 'star', { bg: shade(T.accent, 0.8) }), 1.5, 2.0));
  },

  decor(g, el, T) {
    switch (el.kind) {
      case 'plant':
        g.add(cyl(0.3, 0.22, 0.5, '#8a6a4a'));
        { const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), mat('#3d9a6e', { flatShading: true })); leaf.position.y = 1.0; g.add(leaf); }
        break;
      case 'statafel':
        g.add(cyl(0.35, 0.35, 0.04, '#ffffff', { y: 1.08 }));
        g.add(cyl(0.04, 0.04, 1.08, '#555'));
        g.add(cyl(0.25, 0.25, 0.03, '#555'));
        break;
      case 'bank':
        g.add(box(el.w || 2, 0.42, el.d || 0.8, el.color || T.primary));
        g.add(box(el.w || 2, 0.45, 0.18, el.color || T.primary, { z: -(el.d || 0.8) / 2 + 0.09, y: 0.42 }));
        break;
      case 'banner':
        g.add(box(el.w || 0.9, 2.1, 0.04, el.color || T.accent));
        g.add(box(0.3, 0.04, 0.3, '#555'));
        break;
      case 'scherm':
        g.add(box(0.08, 1.0, 0.08, '#444'));
        g.add(box(el.w || 1.6, 0.95, 0.06, '#1d2a25', { y: 1.0 }));
        break;
      default:
        g.add(box(0.6, 0.6, 0.6, el.color || '#999'));
    }
  },

  // AI-designed element: parts in local meters, origin at floor centre; or a 2D icon.
  custom(g, el, T) {
    const parts = el.model?.parts || [];
    if (parts.length) {
      const sx = el.w && el.model.w ? el.w / el.model.w : 1, sz = el.d && el.model.d ? el.d / el.model.d : 1;
      const holder = new THREE.Group(); holder.scale.set(sx, (sx + sz) / 2, sz);
      for (const p of parts) {
        const c = p.color || '#999999';
        let m;
        const material = mat(c, p.emissive ? { emissive: c, emissiveIntensity: 0.4 } : {});
        if (p.shape === 'cylinder') m = new THREE.Mesh(new THREE.CylinderGeometry(p.sx / 2, p.sx / 2, p.sy, 24), material);
        else if (p.shape === 'cone') m = new THREE.Mesh(new THREE.ConeGeometry(p.sx / 2, p.sy, 24), material);
        else if (p.shape === 'sphere') { m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), material); m.scale.set(p.sx, p.sy, p.sz); }
        else m = new THREE.Mesh(new THREE.BoxGeometry(p.sx, p.sy, p.sz), material);
        m.position.set(p.x || 0, (p.y || 0) + (p.shape === 'sphere' ? 0 : p.sy / 2), p.z || 0);
        m.rotation.y = (p.rotY || 0) * DEG;
        holder.add(m);
      }
      g.add(holder);
    } else {
      g.add(box(el.w || 1, 0.04, el.d || 1, shade(el.color || T.accent, 1.3)));
    }
    if (el.icon?.paths?.length) g.add(sprite(iconTexture(`ai-${el.id}`, { bg: el.icon.bg || el.color || T.primary, paths: el.icon.paths }), 1.5, elHeight(el) + 1.0));
  },
};
