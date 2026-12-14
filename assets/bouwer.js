// Floor plan builder: rebuild a venue (walls, floors, rooms, doors) and furnish it per event
// (stands, horeca, activities, decor, AI-designed elements). Works in 2D, isometric and 3D.
import { esc, icon, fetchJSON, store, DRAFT_KEY, VENUE_DRAFT_KEY, slugify, fmt, toMin } from './core.js';
import { Plan, CATALOG, KINDS, center, rectCorners, isRect, snapToWall } from './plan.js';
import { PlanView } from './scene3d.js';
import { designElement, KEY_STORE } from './ai.js';

const $ = (s, r = document) => r.querySelector(s);
const UNDERLAY_KEY = id => `hvz-underlay:${id}`;

const TOOLS = [
  { group: 'Gebouw', items: [
    ['select', 'Selecteer', 'locate'], ['wall', 'Muur', 'edit'], ['floor', 'Vloer', 'grid'], ['room', 'Zaal', 'workshop'],
    ['door', 'Deur', 'door'], ['block', 'Blok', 'info'], ['facility', 'Voorziening', 'wc'],
  ] },
  { group: 'Inrichting', items: [
    ['stand', 'Stand', 'star'], ['horeca', 'Horeca', 'coffee'], ['activity', 'Activiteit', 'camera'],
    ['decor', 'Decor', 'heart'], ['ai', 'AI-ontwerp', 'edit'],
  ] },
];

const HINTS = {
  select: 'Tik op iets om het te kiezen. Sleep een gekozen element om het te verplaatsen, of de blauwe hoekjes om de maat te wijzigen.',
  wall: 'Tik punten na elkaar om een muur te tekenen. Klaar? Tik op ‘Klaar’ of dubbeltik.',
  floor: 'Tik de hoekpunten van de vloer. Tik op het eerste punt of ‘Klaar’ om te sluiten.',
  room: 'Tik waar de zaal moet komen. Daarna maat, naam en workshops aanpassen.',
  door: 'Tik op een muur of zaalwand om er een deur in te maken.',
  block: 'Tik om een balie, podium, trap of obstakel te plaatsen.',
  facility: 'Tik om een voorziening te plaatsen (toilet, garderobe, ingang…).',
  stand: 'Tik om stands te plaatsen. Het nummer loopt vanzelf op.',
  horeca: 'Tik om een bar, catering of koffiepunt te plaatsen.',
  activity: 'Tik om een activiteit te plaatsen (fotobooth, escaperoom…).',
  decor: 'Tik om planten, statafels of banners te plaatsen.',
  ai: 'Beschrijf rechts wat je wilt, dan ontwerpt AI het element.',
};

const COLORS = ['#e89090', '#00513b', '#f5a524', '#3d9a6e', '#2f80ed', '#8e5cc4', '#6b7570', '#ffffff'];

let index = [], E, V, P, view;
let tool = 'select', sel = null, drawing = [], hist = [], fut = [], snapStep = 0.25, gridOn = true;
let aiBusy = false, aiStatus = '', lastAiPrompt = '';

const snap = v => (snapStep ? Math.round(v / snapStep) * snapStep : Math.round(v * 100) / 100);

init();

async function init() {
  $('#btn-undo').innerHTML = icon('rotate', { cls: 'flip' });
  $('#btn-redo').innerHTML = icon('rotate');
  index = await fetchJSON('data/events/index.json');
  const drafts = Object.keys(localStorage).filter(k => k.startsWith('hvz-draft:')).map(k => k.slice(10));
  for (const id of drafts) if (!index.some(e => e.id === id)) {
    const d = store.get(DRAFT_KEY(id));
    if (d) index.push({ id, name: d.name, city: d.city, draftOnly: true });
  }
  const sel = $('#ev-select');
  const want = new URLSearchParams(location.search).get('e') || store.get('hvz-ed:event', index[0]?.id);
  sel.innerHTML = index.map(e => `<option value="${e.id}">${esc(e.name)} ${esc(e.city || '')}${e.draftOnly ? ' (concept)' : ''}</option>`).join('');
  sel.value = index.some(e => e.id === want) ? want : index[0].id;
  sel.onchange = () => load(sel.value);

  view = new PlanView($('#viewport'), { editable: true, mode: store.get('hvz-bw:view', '2d'), onTap });
  view.pointerDown = pointerDown; view.pointerMove = pointerMove; view.pointerUp = pointerUp;
  setupViewControls();
  renderTools();
  $('#btn-menu').innerHTML = icon('list');
  $('#btn-menu').onclick = () => { if (sel) select(null); document.body.classList.toggle('show-props'); };
  $('#btn-undo').onclick = undo; $('#btn-redo').onclick = redo;
  $('#btn-preview').onclick = () => window.open(`event.html?e=${encodeURIComponent(E.id)}&draft=1#kaart`, '_blank');
  document.addEventListener('keydown', onKey);
  await load(sel.value);
}

async function load(id) {
  store.set('hvz-ed:event', id);
  const draft = store.get(DRAFT_KEY(id));
  E = draft || await fetchJSON(`data/events/${id}.json`);
  E.layout ||= [];
  const vd = store.get(VENUE_DRAFT_KEY(E.venue));
  V = vd || await fetchJSON(`data/venues/${E.venue}.json`).catch(() => newVenue(E.venue));
  V.elements ||= [];
  hist = []; fut = []; sel = null; drawing = [];
  P = new Plan(E, V);
  view.setPlan(P);
  view.setGrid(gridOn);
  view.setUnderlay(store.get(UNDERLAY_KEY(V.id)));
  setStatus(draft || vd ? 'Concept uit deze browser geladen' : 'Gepubliceerde versie geladen');
  setTool('select');
}

function newVenue(id) {
  return { id, name: id, version: 2, elements: [
    { id: 'vloer', type: 'floor', points: [[0, 0], [30, 0], [30, 20], [0, 20]], name: 'Hal' },
    { id: 'buitenmuur', type: 'wall', points: [[0, 0], [30, 0], [30, 20], [0, 20], [0, 0]], thickness: 0.3 },
  ] };
}

function setStatus(t) { $('#status').textContent = `${E ? `${E.name} ${E.city || ''} · ` : ''}${t}`; }

// ---------------------------------------------------------------- data helpers
const listFor = el => (CATALOG[el.type]?.group === 'venue' ? V.elements : E.layout);
const findEl = id => P.byId.get(id);
const uid = (base) => { let i = 1, id = slugify(base) || 'element'; const taken = new Set(P.elements.map(e => e.id)); while (taken.has(id)) id = `${slugify(base)}-${++i}`; return id; };

function refresh() { P = new Plan(E, V); view.plan = P; }

function snapshot() { return JSON.stringify({ v: V.elements, l: E.layout, p: E.partners, r: E.rooms, s: E.sessions, a: E.activities }); }
function remember() { hist.push(snapshot()); if (hist.length > 80) hist.shift(); fut = []; }
function restore(json) {
  const d = JSON.parse(json);
  V.elements = d.v; E.layout = d.l; E.partners = d.p; E.rooms = d.r; E.sessions = d.s; E.activities = d.a;
  refresh(); view.rebuild();
  if (sel && !findEl(sel)) sel = null;
  view.setSelection(sel);
  save(false); renderProps();
}
function undo() { if (!hist.length) return; fut.push(snapshot()); restore(hist.pop()); setStatus('Ongedaan gemaakt'); }
function redo() { if (!fut.length) return; hist.push(snapshot()); restore(fut.pop()); setStatus('Opnieuw gedaan'); }

let saveTimer = null;
function save(withStatus = true) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    store.set(DRAFT_KEY(E.id), E);
    store.set(VENUE_DRAFT_KEY(V.id), V);
    if (withStatus) setStatus(`Concept bewaard om ${new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })} · alleen in deze browser`);
  }, 250);
}

function changed(el, { structural = false } = {}) {
  if (structural) { refresh(); view.rebuild(); } else { refresh(); view.updateElement(el); }
  save();
}

// ---------------------------------------------------------------- view controls
function setupViewControls() {
  const vs = $('#view-switch');
  vs.innerHTML = [['2d', '2D'], ['iso', 'Iso'], ['3d', '3D'], ['fly', 'Vlucht']]
    .map(([v, l]) => `<button type="button" data-view="${v}" aria-pressed="false">${l}</button>`).join('');
  view.onModeChange = m => {
    for (const b of vs.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === m));
    
  };
  vs.onclick = e => {
    const v = e.target.closest('[data-view]')?.dataset.view;
    if (!v) return;
    if (v === 'fly') { view.flying ? view.stopFlyover() : view.flyover(); return; }
    store.set('hvz-bw:view', v); view.setMode(v);
  };
  const ctrl = $('.map-ctrl');
  for (const [k, i] of [['in', 'plus'], ['out', 'minus'], ['left', 'rotate'], ['rotate', 'rotate'], ['reset', 'home']]) ctrl.querySelector(`[data-zoom="${k}"]`).innerHTML = icon(i, { cls: k === 'left' ? 'flip' : '' });
  ctrl.onclick = e => {
    const z = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (z === 'in') view.zoomBy(1.5); else if (z === 'out') view.zoomBy(1 / 1.5);
    else if (z === 'rotate') view.rotateBy(45);
    else if (z === 'left') view.rotateBy(-45); else if (z === 'reset') view.home();
  };
}

function renderTools() {
  $('#tools').innerHTML = TOOLS.map(g => `<div class="bw-group"><span class="bw-group-label">${g.group}</span>
    ${g.items.map(([id, label, ic]) => `<button type="button" data-tool="${id}" aria-pressed="${tool === id}" title="${label}">${icon(ic, { size: 20 })}<span>${label}</span></button>`).join('')}</div>`).join('');
  $('#tools').onclick = e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); };
}

function setTool(t) {
  tool = t;
  drawing = [];
  view.setPreview(null);
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  const hint = $('#hint');
  hint.innerHTML = `<span>${HINTS[t] || ''}</span>${t === 'wall' || t === 'floor' ? `<button type="button" class="btn primary" data-finish>Klaar</button><button type="button" class="btn" data-cancel>Stop</button>` : ''}`;
  hint.hidden = !HINTS[t];
  hint.onclick = e => { if (e.target.closest('[data-finish]')) finishDrawing(); else if (e.target.closest('[data-cancel]')) setTool('select'); };
  if (t === 'ai') { sel = null; view.setSelection(null); document.body.classList.remove('has-sel'); }
  document.body.classList.toggle('tool-ai', t === 'ai');
  renderProps();
}

function select(id) {
  sel = id;
  view.setSelection(id);
  renderProps();
  document.body.classList.toggle('has-sel', !!id);
}

// ---------------------------------------------------------------- pointer: drag, resize, vertices
let drag = null;

function pointerDown(e) {
  if (tool !== 'select' || !sel || e.button > 0) return;
  const el = findEl(sel);
  if (!el) return;
  const g = view.groundAt(e.clientX, e.clientY);
  if (!g) return;
  const px = worldPx();
  // vertices of walls / floors / polygon blocks
  if (el.points) {
    const i = el.points.findIndex(([x, y]) => Math.hypot(x - g.x, y - g.y) < 14 * px);
    if (i >= 0) return startDrag(e, { kind: 'vertex', el, i });
  }
  // corners of rectangles -> resize
  if (isRect(el) && el.type !== 'door') {
    const cs = rectCorners(el, 0.15);
    const i = cs.findIndex(([x, y]) => Math.hypot(x - g.x, y - g.y) < 14 * px);
    if (i >= 0) return startDrag(e, { kind: 'resize', el, i });
  }
  const hit = view.pickAt(e.clientX, e.clientY, { all: true });
  if (hit === sel) startDrag(e, { kind: 'move', el, start: g, orig: JSON.parse(JSON.stringify(el)) });
}

function startDrag(e, d) {
  remember();
  drag = { ...d, moved: false, pointer: e.pointerId };
  view.controls.enabled = false;
}

let raf = 0;
function pointerMove(e) {
  if (!drag || e.pointerId !== drag.pointer) {
    if (tool === 'wall' || tool === 'floor') {
      const g = view.groundAt(e.clientX, e.clientY);
      if (g && drawing.length) view.setPreview([...drawing, [snap(g.x), snap(g.y)]], { closed: tool === 'floor' });
    }
    return;
  }
  const g = view.groundAt(e.clientX, e.clientY);
  if (!g) return;
  const el = drag.el;
  drag.moved = true;
  if (drag.kind === 'move') {
    const dx = snap(g.x - drag.start.x), dy = snap(g.y - drag.start.y);
    if (el.points) el.points = drag.orig.points.map(([x, y]) => [x + dx, y + dy]);
    else {
      el.x = +(drag.orig.x + dx).toFixed(2); el.y = +(drag.orig.y + dy).toFixed(2);
      if (el.type === 'door') { const s = snapToWall(P.elements, el.x, el.y, 1.2); if (s) { el.x = +s.x.toFixed(2); el.y = +s.y.toFixed(2); el.rot = Math.round(s.rot); } }
    }
  } else if (drag.kind === 'vertex') {
    el.points[drag.i] = [snap(g.x), snap(g.y)];
  } else if (drag.kind === 'resize') {
    // keep the opposite corner in place, work in the element's own frame
    const a = (el.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const opp = rectCorners(el)[(drag.i + 2) % 4];
    const lx = (g.x - opp[0]) * c + (g.y - opp[1]) * s, ly = -(g.x - opp[0]) * s + (g.y - opp[1]) * c;
    const w = Math.max(0.5, snap(Math.abs(lx))), d = Math.max(0.5, snap(Math.abs(ly)));
    const sx = Math.sign(lx) || 1, sy = Math.sign(ly) || 1;
    const mx = sx * w / 2, my = sy * d / 2;
    el.w = w; el.d = d;
    el.x = +(opp[0] + mx * c - my * s).toFixed(2); el.y = +(opp[1] + mx * s + my * c).toFixed(2);
  }
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); view.updateElement(el); });
}

function pointerUp(e) {
  if (!drag || e.pointerId !== drag.pointer) return;
  const d = drag; drag = null;
  view.controls.enabled = true;
  if (!d.moved) { hist.pop(); return; }
  refresh(); view.updateElement(d.el);
  save(); renderProps();
  suppressTap = true; setTimeout(() => { suppressTap = false; }, 50);
}
let suppressTap = false;

// meters per screen pixel (approx.), for hit tolerances
function worldPx() {
  const a = view.groundAt(innerWidth / 2, innerHeight / 2), b = view.groundAt(innerWidth / 2 + 50, innerHeight / 2);
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) / 50 : 0.05;
}

// ---------------------------------------------------------------- taps per tool
function onTap(g, id) {
  if (suppressTap) return false;
  if (!g) return false;
  const x = snap(g.x), y = snap(g.y);
  if (tool === 'select') { select(id || null); return false; }
  if (tool === 'wall' || tool === 'floor') { addPoint(x, y); return false; }
  if (tool === 'ai') return false;
  place(tool, x, y);
  return false;
}

let lastTap = 0;
function addPoint(x, y) {
  const now = performance.now();
  const dbl = now - lastTap < 350; lastTap = now;
  if (dbl && drawing.length >= 2) { finishDrawing(); return; }
  if (tool === 'floor' && drawing.length >= 3 && Math.hypot(drawing[0][0] - x, drawing[0][1] - y) < 0.6) { finishDrawing(); return; }
  drawing.push([x, y]);
  view.setPreview(drawing, { closed: tool === 'floor' });
}

function finishDrawing() {
  const pts = drawing.filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
  if (tool === 'wall' && pts.length >= 2) add({ id: uid('muur'), type: 'wall', points: pts, thickness: 0.2, h: 3 });
  else if (tool === 'floor' && pts.length >= 3) add({ id: uid('vloer'), type: 'floor', points: pts, name: '' });
  drawing = [];
  view.setPreview(null);
  setTool('select');
}

function nextStandLabel() {
  const nums = P.stands.map(s => +s.label).filter(Number.isFinite);
  return String(nums.length ? Math.max(...nums) + 1 : 1);
}

function place(type, x, y) {
  let el;
  if (type === 'stand') {
    const prev = findEl(sel);
    const base = prev?.type === 'stand' ? prev : null;
    el = { id: '', type: 'stand', label: nextStandLabel(), style: base?.style || 'booth', x, y, w: base?.w || 3, d: base?.d || 2.5, rot: base?.rot || 0, color: base?.color || '#00513b' };
    el.id = uid(`stand-${el.label}`);
  } else if (type === 'room') el = { id: uid('zaal'), type: 'room', kind: 'zaal', name: 'Nieuwe zaal', x, y, w: 8, d: 6, rot: 0, walls: true };
  else if (type === 'door') {
    const s = snapToWall(P.elements, x, y, 2);
    if (!s) { flashHint('Tik dichter bij een muur of zaalwand.'); return; }
    el = { id: uid('deur'), type: 'door', x: +s.x.toFixed(2), y: +s.y.toFixed(2), w: 1.8, rot: Math.round(s.rot) };
  }
  else if (type === 'block') el = { id: uid('blok'), type: 'block', kind: 'balie', name: '', x, y, w: 3, d: 1, h: 1.1, rot: 0 };
  else if (type === 'facility') el = { id: uid('voorziening'), type: 'facility', kind: 'wc', name: 'Toiletten', x, y };
  else if (type === 'horeca') el = { id: uid('horeca'), type: 'horeca', kind: 'koffie', name: 'Koffie & thee', x, y, w: 4, d: 1.5, rot: 0, text: '' };
  else if (type === 'activity') {
    const free = (E.activities || []).find(a => !P.activityElement(a.id));
    el = { id: uid('activiteit'), type: 'activity', ref: free?.id || '', x, y };
  }
  else if (type === 'decor') el = { id: uid('decor'), type: 'decor', kind: 'plant', x, y };
  if (!el) return;
  add(el);
  if (!['stand', 'decor'].includes(type)) setTool('select');
}

function add(el) {
  remember();
  listFor(el).push(el);
  refresh();
  if (['wall', 'room', 'door'].includes(el.type)) view.rebuild(); else view.updateElement(el);
  save();
  select(el.id);
}

function remove(el) {
  remember();
  const list = listFor(el);
  list.splice(list.indexOf(el), 1);
  refresh(); view.removeElement(el.id);
  if (el.type === 'room' || el.type === 'wall') view.rebuild();
  save();
  select(null);
}

function duplicate(el) {
  const c = JSON.parse(JSON.stringify(el));
  c.id = uid(el.type === 'stand' ? `stand-${nextStandLabel()}` : el.id);
  if (el.type === 'stand') c.label = nextStandLabel();
  if (c.points) c.points = c.points.map(([x, y]) => [x + 1, y + 1]);
  else { const a = (el.rot || 0) * Math.PI / 180, step = (el.w || 1) + 0.1; c.x = +(el.x + Math.cos(a) * step).toFixed(2); c.y = +(el.y + Math.sin(a) * step).toFixed(2); }
  add(c);
}

function flashHint(t) {
  const h = $('#hint'); const old = h.innerHTML; h.hidden = false;
  h.innerHTML = `<span class="warn-txt">${esc(t)}</span>`;
  setTimeout(() => { if (h.innerHTML.includes(t)) setTool(tool); }, 2200);
  void old;
}

function onKey(e) {
  if (e.target.closest('input, textarea, select')) return;
  const el = findEl(sel);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (el && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(el); }
  else if (el && e.key.toLowerCase() === 'r' && isRect(el)) { remember(); el.rot = ((el.rot || 0) + 90) % 360; changed(el); renderProps(); }
  else if (el && e.key.toLowerCase() === 'd' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); duplicate(el); }
  else if (e.key === 'Escape') { if (drawing.length) { drawing = []; view.setPreview(null); } else select(null); }
  else if (el && e.key.startsWith('Arrow') && !el.points) {
    e.preventDefault(); remember();
    const st = e.shiftKey ? 1 : snapStep || 0.1;
    if (e.key === 'ArrowLeft') el.x -= st; if (e.key === 'ArrowRight') el.x += st;
    if (e.key === 'ArrowUp') el.y -= st; if (e.key === 'ArrowDown') el.y += st;
    el.x = +el.x.toFixed(2); el.y = +el.y.toFixed(2);
    changed(el); renderProps();
  }
}

// ---------------------------------------------------------------- properties panel
const fld = (label, k, v, { type = 'text', step, attrs = '', hint = '' } = {}) => `<label class="fld"><span>${label}</span>${type === 'textarea'
  ? `<textarea data-k="${k}" rows="3" ${attrs}>${esc(v ?? '')}</textarea>`
  : `<input type="${type}" data-k="${k}" value="${esc(v ?? '')}" ${step ? `step="${step}"` : ''} ${attrs}>`}${hint ? `<small>${hint}</small>` : ''}</label>`;
const sel_ = (label, k, v, opts) => `<label class="fld"><span>${label}</span><select data-k="${k}">${Object.entries(opts).map(([o, l]) => `<option value="${esc(o)}" ${String(v) === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const colors = (v) => `<div class="fld"><span>Kleur</span><div class="swatches">${COLORS.map(c => `<button type="button" class="sw ${v === c ? 'on' : ''}" style="--c:${c}" data-color="${c}" aria-label="Kleur ${c}"></button>`).join('')}<input type="color" data-k="color" value="${esc(v || '#00513b')}" aria-label="Eigen kleur"></div></div>`;
const sizeRow = el => `<div class="fld-row">${fld('Breedte (m)', 'w', el.w, { type: 'number', step: 0.1 })}${fld('Diepte (m)', 'd', el.d, { type: 'number', step: 0.1 })}</div>`;
const rotRow = el => `<div class="fld-row rot-row">${fld('Draaiing (°)', 'rot', el.rot || 0, { type: 'number', step: 15 })}<div class="btn-pair"><button type="button" class="btn" data-rot="-90">↺ 90°</button><button type="button" class="btn" data-rot="90">↻ 90°</button></div></div>`;

function renderProps() {
  const box = $('#props');
  const el = findEl(sel);
  box.innerHTML = tool === 'ai' ? aiPanel() : el ? elementPanel(el) : overviewPanel();
  box.oninput = onPropInput;
  box.onchange = onPropChange;
  box.onclick = onPropClick;
  box.onfocusin = e => { if (e.target.matches('[data-k],[data-s],[data-p],[data-a]')) remember(); };
}

function elementPanel(el) {
  const cat = CATALOG[el.type];
  const where = cat.group === 'venue' ? 'Hoort bij de locatie (alle festivals)' : `Hoort bij ${esc(E.name)}`;
  let body = '';
  switch (el.type) {
    case 'stand': body = standPanel(el); break;
    case 'room': body = roomPanel(el); break;
    case 'facility': body = `${sel_('Soort', 'kind', el.kind, KINDS.facility)}${fld('Naam', 'name', el.name)}${fld('Informatie in pop-up', 'text', el.text, { type: 'textarea' })}
      <div class="fld"><span>Leidt naar zalen</span>${E.rooms.map(r => `<label class="chk"><input type="checkbox" data-leads="${r.id}" ${el.leadsTo?.includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('') || '<small>Nog geen zalen in het programma.</small>'}</div>`; break;
    case 'horeca': body = `${sel_('Soort', 'kind', el.kind, KINDS.horeca)}${fld('Naam', 'name', el.name)}${fld('Informatie in pop-up', 'text', el.text, { type: 'textarea' })}${sizeRow(el)}${rotRow(el)}${colors(el.color || '#f5a524')}`; break;
    case 'activity': {
      const a = E.activities?.find(x => x.id === el.ref);
      body = `${sel_('Activiteit', 'ref', el.ref, { '': '— kies —', ...Object.fromEntries((E.activities || []).map(x => [x.id, x.name])) })}
        ${a ? `${`<label class="fld"><span>Naam</span><input data-a="name" value="${esc(a.name)}"></label>`}<label class="fld"><span>Tekst in pop-up</span><textarea data-a="text" rows="4">${esc(a.text)}</textarea></label>` : ''}
        <button type="button" class="btn" data-new-activity>${icon('plus', { size: 16 })} Nieuwe activiteit</button>`;
      break;
    }
    case 'decor': body = `${sel_('Soort', 'kind', el.kind, KINDS.decor)}${['bank', 'banner', 'scherm'].includes(el.kind) ? `${fld('Breedte (m)', 'w', el.w ?? (el.kind === 'bank' ? 2 : 1), { type: 'number', step: 0.1 })}${fld('Draaiing (°)', 'rot', el.rot || 0, { type: 'number', step: 15 })}${colors(el.color)}` : ''}`; break;
    case 'block': body = `${sel_('Soort', 'kind', el.kind, KINDS.block)}${fld('Naam', 'name', el.name)}${fld('Informatie in pop-up', 'text', el.text, { type: 'textarea' })}${fld('Hoogte (m)', 'h', el.h, { type: 'number', step: 0.1 })}${el.points ? '' : sizeRow(el) + rotRow(el)}${colors(el.color)}`; break;
    case 'door': body = `${fld('Breedte (m)', 'w', el.w, { type: 'number', step: 0.1 })}<p class="muted">Sleep de deur langs de muur om hem te verplaatsen.</p>`; break;
    case 'wall': body = `${fld('Dikte (m)', 'thickness', el.thickness ?? 0.2, { type: 'number', step: 0.05 })}${fld('Hoogte (m)', 'h', el.h ?? 3, { type: 'number', step: 0.1 })}<p class="muted">${el.points.length} punten. Sleep de blauwe punten om de muur te vormen.</p>`; break;
    case 'floor': body = `${fld('Naam', 'name', el.name)}${colors(el.color || '#faf7f1')}<p class="muted">Sleep de blauwe hoekpunten om de vorm aan te passen.</p>`; break;
    case 'custom': body = customPanel(el); break;
  }
  return `<div class="bw-props-head"><div><p class="eyebrow">${esc(cat.label)}</p><h2>${esc(P.label(el) || cat.label)}</h2></div>
      <button type="button" class="icon-btn" data-deselect aria-label="Sluiten">${icon('x', { size: 18 })}</button></div>
    <p class="muted small">${where}</p>
    <div class="bw-form">${body}
      ${!el.points && el.type !== 'door' ? `<details class="bw-pos"><summary>Positie</summary><div class="fld-row">${fld('X (m)', 'x', el.x, { type: 'number', step: 0.25 })}${fld('Y (m)', 'y', el.y, { type: 'number', step: 0.25 })}</div></details>` : ''}
    </div>
    <div class="actions">
      <button type="button" class="btn" data-dup>${icon('plus', { size: 16 })} Dupliceer</button>
      <button type="button" class="btn danger" data-del>${icon('trash', { size: 16 })} Verwijder</button>
    </div>`;
}

function standPanel(el) {
  const ps = P.partnersAt(el);
  const others = E.partners.filter(p => !ps.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
  const p = ps[0];
  return `${fld('Standnummer', 'label', el.label)}
    <div class="fld"><span>Standhouder</span>
      ${ps.length ? ps.map(x => `<div class="pill-row"><b>${esc(x.name)}</b><button type="button" class="link" data-unlink="${x.id}">ontkoppel</button></div>`).join('') : '<small>Nog niemand op dit nummer.</small>'}
      <select data-link><option value="">+ Koppel een standhouder…</option>${others.map(x => `<option value="${x.id}">${esc(x.name)}${x.stand ? ` (nu ${esc(x.stand)})` : ''}</option>`).join('')}</select>
      <div class="inline-add"><input id="new-partner" placeholder="Of typ een nieuwe naam"><button type="button" class="btn" data-new-partner>Voeg toe</button></div>
    </div>
    ${p ? `<details class="bw-pos" open><summary>Informatie in de pop-up</summary>
      <label class="fld"><span>Website</span><input data-p="website" value="${esc(p.website || '')}" placeholder="https://"></label>
      <label class="fld"><span>Omschrijving</span><textarea data-p="description" rows="4">${esc(p.description || '')}</textarea></label>
      <label class="chk"><input type="checkbox" data-p="main" ${p.main ? 'checked' : ''}> Hoofdpartner</label></details>` : ''}
    ${sel_('Type stand', 'style', el.style || 'booth', KINDS.stand)}
    ${sizeRow(el)}${rotRow(el)}${colors(el.color)}`;
}

function roomPanel(el) {
  const progRooms = { '': '— geen workshopzaal —', ...Object.fromEntries(E.rooms.map(r => [r.id, r.name])) };
  const ss = el.programRoom ? E.sessions.filter(s => s.room === el.programRoom).sort((a, b) => toMin(a.start) - toMin(b.start)) : [];
  const partners = E.partners.slice().sort((a, b) => a.name.localeCompare(b.name));
  return `${fld('Naam', 'name', el.name)}
    ${sel_('Soort', 'kind', el.kind || 'ruimte', KINDS.room)}
    ${sel_('Workshopzaal in het programma', 'programRoom', el.programRoom || '', progRooms)}
    ${el.kind === 'zaal' && !el.programRoom ? `<button type="button" class="btn" data-new-progroom>${icon('plus', { size: 16 })} Maak er een programmazaal van</button>` : ''}
    ${el.programRoom ? `<h3 class="sub">Workshops in ${esc(E.rooms.find(r => r.id === el.programRoom)?.name || '')}</h3>
      <ul class="bw-sessions">${ss.map(s => `<li data-sid="${s.id}">
        <div class="fld-row"><input type="time" data-s="start" value="${esc(s.start)}" aria-label="Begin"><input type="time" data-s="end" value="${esc(s.end)}" aria-label="Eind">
          <button type="button" class="icon-btn" data-del-session="${s.id}" aria-label="Verwijder workshop">${icon('trash', { size: 16 })}</button></div>
        <input data-s="title" value="${esc(s.title)}" placeholder="Titel van de workshop">
        <select data-s="partner"><option value="">Organisatie / spreker…</option>${partners.map(p => `<option value="${p.id}" ${s.partner === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      </li>`).join('')}</ul>
      <button type="button" class="btn" data-add-session>${icon('plus', { size: 16 })} Workshop toevoegen</button>` : ''}
    <label class="chk"><input type="checkbox" data-walls ${el.walls !== false ? 'checked' : ''}> Wanden tekenen</label>
    <label class="chk"><input type="checkbox" data-walkable ${el.walkable !== false ? 'checked' : ''}> Toegankelijk voor looproutes</label>
    ${sizeRow(el)}${rotRow(el)}${colors(el.color)}`;
}

function customPanel(el) {
  return `${fld('Naam', 'name', el.name)}${fld('Informatie in pop-up', 'text', el.text, { type: 'textarea' })}${sizeRow(el)}${rotRow(el)}
    <div class="fld"><span>Aanpassen met AI</span><textarea id="ai-revise" rows="2" placeholder="Bijv. maak het hart groter en zet er een bankje voor"></textarea></div>
    <button type="button" class="btn primary" data-ai-revise ${aiBusy ? 'disabled' : ''}>${icon('edit', { size: 16 })} Pas aan</button>
    ${aiStatus ? `<p class="muted">${esc(aiStatus)}</p>` : ''}
    <p class="muted small">${el.model?.parts?.length || 0} bouwdelen${el.prompt ? ` · “${esc(el.prompt)}”` : ''}</p>`;
}

function aiPanel() {
  const key = store.get(KEY_STORE, '');
  return `<div class="bw-props-head"><div><p class="eyebrow">Ontwerpen met AI</p><h2>Nieuw element</h2></div></div>
    <p class="muted">Beschrijf wat er op de plattegrond moet komen. Claude ontwerpt een 3D-model en een icoon voor de 2D-kaart. Het element komt in het midden van je beeld.</p>
    <label class="fld"><span>Omschrijving</span><textarea id="ai-prompt" rows="4" placeholder="Bijv. een fotobooth met roze gordijn en een groot hart erboven">${esc(lastAiPrompt)}</textarea></label>
    <div class="ai-examples">${['Fotobooth met groot hart', 'Bloemenwand in Hart voor Zorg-kleuren', 'Loungehoek met zitzakken', 'Infopaal met scherm', 'Ambulance op de beursvloer'].map(x => `<button type="button" class="chip" data-example="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    ${sel_('Wat wil je?', 'ai-mode', store.get('hvz-ai-mode', 'beide'), { beide: '3D-model en 2D-icoon', '3d': 'Alleen 3D-model', icon: 'Alleen 2D-icoon' })}
    <div class="fld-row"><label class="fld"><span>Ruimte (breedte m)</span><input type="number" id="ai-w" value="3" step="0.5"></label><label class="fld"><span>Diepte (m)</span><input type="number" id="ai-d" value="3" step="0.5"></label></div>
    <details class="bw-pos" ${key ? '' : 'open'}><summary>API-sleutel ${key ? '(bewaard op dit apparaat)' : ''}</summary>
      <label class="fld"><span>Anthropic API-sleutel</span><input type="password" id="ai-key" value="${esc(key)}" autocomplete="off" placeholder="sk-ant-…">
      <small>De sleutel blijft in deze browser en gaat alleen naar api.anthropic.com. Maak er een aan op console.anthropic.com.</small></label>
    </details>
    <button type="button" class="btn primary" data-ai-go ${aiBusy ? 'disabled' : ''}>${icon('star', { size: 16 })} ${aiBusy ? 'Bezig…' : 'Ontwerp met AI'}</button>
    ${aiStatus ? `<p class="ai-status ${aiStatus.startsWith('Mislukt') ? 'warn-txt' : ''}">${esc(aiStatus)}</p>` : ''}
    <h3 class="sub">Zonder AI</h3>
    <p class="muted small">Een AI-element is een gewoon element: je kunt het verslepen, draaien, schalen en een pop-uptekst geven. Bewaarde ontwerpen staan in de JSON van het festival.</p>`;
}

function overviewPanel() {
  const unplaced = E.partners.filter(p => !P.standsOf(p).length);
  const empty = P.stands.filter(s => !P.partnersAt(s).length);
  const rooms = E.rooms.map(r => ({ r, el: P.roomElement(r.id), via: P.placeOf('zaal', r.id) }));
  const u = store.get(UNDERLAY_KEY(V.id));
  return `<div class="bw-props-head"><div><p class="eyebrow">Overzicht</p><h2>${esc(E.name)} ${esc(E.city || '')}</h2></div>
      <button type="button" class="icon-btn mobile-close" data-deselect aria-label="Sluiten">${icon('x', { size: 18 })}</button></div>
    <p class="muted small">Locatie: <b>${esc(V.name || V.id)}</b> · ${V.elements.length} vaste onderdelen · ${E.layout.length} onderdelen voor dit festival</p>
    <h3 class="sub">Standhouders zonder plek <small>(${unplaced.length})</small></h3>
    ${unplaced.length ? `<ul class="ed-mini">${unplaced.map(p => `<li><b>${esc(p.stand || '–')}</b> ${esc(p.name)}</li>`).join('')}</ul><p class="muted small">Kies het gereedschap Stand en tik op de vloer; geef de stand daarna het juiste nummer.</p>` : '<p class="muted">Iedereen staat op de kaart.</p>'}
    ${empty.length ? `<h3 class="sub">Stands zonder standhouder <small>(${empty.length})</small></h3><p class="ed-chips">${empty.map(s => `<button type="button" class="chip" data-pick="${s.id}">${esc(s.label)}</button>`).join('')}</p>` : ''}
    <h3 class="sub">Workshopzalen</h3>
    <ul class="ed-mini">${rooms.map(({ r, el, via }) => `<li>${el ? `<button type="button" class="link" data-pick="${el.id}">${esc(r.name)}</button>` : esc(r.name)} <small>${el ? 'op de kaart' : via ? `via ${esc(P.label(P.byId.get(via.ids[0])))}` : '<span class="warn-txt">niet op de kaart</span>'} · ${E.sessions.filter(s => s.room === r.id).length} workshops</small></li>`).join('')}</ul>
    <h3 class="sub">Tekenhulp</h3>
    <label class="chk"><input type="checkbox" data-grid ${gridOn ? 'checked' : ''}> Raster tonen (1 m)</label>
    <label class="fld"><span>Uitlijnen op</span><select data-snap>${[[0.25, '25 cm'], [0.5, '50 cm'], [1, '1 m'], [0, 'uit']].map(([v, l]) => `<option value="${v}" ${snapStep === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="fld"><span>Onderlegger (bijv. plattegrond uit het boekje)</span>
      <input type="file" id="underlay-file" accept="image/*">
      ${u ? `<div class="fld-row">${['x', 'y', 'w'].map(k => `<label class="fld"><span>${{ x: 'X (m)', y: 'Y (m)', w: 'Breedte (m)' }[k]}</span><input type="number" step="0.5" data-u="${k}" value="${u[k]}"></label>`).join('')}</div>
        <label class="fld"><span>Doorzichtigheid</span><input type="range" min="0.1" max="1" step="0.05" data-u="opacity" value="${u.opacity}"></label>
        <button type="button" class="btn" data-underlay-off>Onderlegger weghalen</button>` : '<small>Leg een foto of afbeelding van de plattegrond eronder en teken hem over.</small>'}
    </div>
    <h3 class="sub">Opslaan en publiceren</h3>
    <p class="muted small">Alles wordt automatisch als concept in deze browser bewaard. Om te publiceren download je de twee bestanden en zet je ze in de website (<code>data/venues/</code> en <code>data/events/</code>).</p>
    <div class="actions stack">
      <button type="button" class="btn" data-export="venue">${icon('download', { size: 16 })} Locatie (${esc(V.id)}.json)</button>
      <button type="button" class="btn" data-export="event">${icon('download', { size: 16 })} Festival (${esc(E.id)}.json)</button>
      <button type="button" class="btn" data-import>${icon('upload', { size: 16 })} Locatie importeren</button>
      <input type="file" id="venue-file" accept=".json,application/json" hidden>
      <button type="button" class="btn" data-new-venue>Nieuwe lege locatie</button>
      <button type="button" class="btn danger" data-reset-venue>Concept van locatie weggooien</button>
    </div>`;
}

// ---------------------------------------------------------------- props events
const NUM = new Set(['w', 'd', 'h', 'x', 'y', 'rot', 'thickness']);

function onPropInput(e) {
  const t = e.target;
  const el = findEl(sel);
  if (t.dataset.k && el && t.type !== 'checkbox') {
    const k = t.dataset.k;
    if (k === 'ai-mode') return;
    let v = t.value;
    if (NUM.has(k)) { v = parseFloat(v); if (!Number.isFinite(v)) return; if (['w', 'd', 'h', 'thickness'].includes(k)) v = Math.max(0.05, v); }
    if (k === 'label') { v = v.trim(); if (!v) return; }
    el[k] = v;
    changed(el, { structural: k === 'programRoom' || (['w', 'd', 'x', 'y', 'rot'].includes(k) && el.type === 'room') });
    if (k === 'name' || k === 'label') $('.bw-props-head h2').textContent = P.label(el);
  } else if (t.dataset.p && el) {
    const p = P.partnersAt(el)[0];
    if (!p) return;
    p[t.dataset.p] = t.type === 'checkbox' ? t.checked : t.value;
    save();
  } else if (t.dataset.a && el) {
    const a = E.activities.find(x => x.id === el.ref);
    if (a) { a[t.dataset.a] = t.value; save(); }
  } else if (t.dataset.s) {
    const s = E.sessions.find(x => x.id === t.closest('[data-sid]').dataset.sid);
    if (s) { s[t.dataset.s] = t.value; save(); }
  } else if (t.dataset.u) {
    const u = store.get(UNDERLAY_KEY(V.id));
    if (!u) return;
    u[t.dataset.u] = parseFloat(t.value);
    store.set(UNDERLAY_KEY(V.id), u);
    clearTimeout(onPropInput.ut); onPropInput.ut = setTimeout(() => view.setUnderlay(u), 120);
  }
}

function onPropChange(e) {
  const t = e.target;
  const el = findEl(sel);
  if (t.matches('[data-k="kind"], [data-k="style"], [data-k="ref"], [data-k="programRoom"]')) { renderProps(); return; }
  if (t.matches('[data-k="ai-mode"]')) { store.set('hvz-ai-mode', t.value); return; }
  if (t.matches('[data-link]') && el && t.value) {
    remember();
    const p = E.partners.find(x => x.id === t.value);
    p.stand = el.label; delete el.partner;
    changed(el); renderProps(); return;
  }
  if (t.matches('[data-leads]') && el) {
    remember();
    const set = new Set(el.leadsTo || []);
    t.checked ? set.add(t.dataset.leads) : set.delete(t.dataset.leads);
    el.leadsTo = [...set]; changed(el); return;
  }
  if (t.matches('[data-walls]') && el) { remember(); el.walls = t.checked; changed(el, { structural: true }); return; }
  if (t.matches('[data-walkable]') && el) { remember(); el.walkable = t.checked; changed(el); return; }
  if (t.matches('[data-grid]')) { gridOn = t.checked; view.setGrid(gridOn); return; }
  if (t.matches('[data-snap]')) { snapStep = parseFloat(t.value); return; }
  if (t.id === 'underlay-file' && t.files[0]) { loadUnderlay(t.files[0]); return; }
  if (t.id === 'venue-file' && t.files[0]) { importVenue(t.files[0]); return; }
  if (t.dataset.s === 'start') {
    // keep the duration when the start time moves
    const s = E.sessions.find(x => x.id === t.closest('[data-sid]').dataset.sid);
    const r = E.rounds.find(x => x.start === s.start);
    void r;
  }
  if (t.dataset.s || t.dataset.p || t.dataset.a) { renderProps(); }
}

function onPropClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const el = findEl(sel), d = b.dataset;
  if (d.deselect != null) { select(null); document.body.classList.remove('show-props'); }
  else if (d.del != null && el) remove(el);
  else if (d.dup != null && el) duplicate(el);
  else if (d.rot && el) { remember(); el.rot = (((el.rot || 0) + +d.rot) % 360 + 360) % 360; changed(el, { structural: el.type === 'room' }); renderProps(); }
  else if (d.color && el) { remember(); el.color = d.color; changed(el); renderProps(); }
  else if (d.pick) { setTool('select'); select(d.pick); const p = findEl(d.pick); if (p) view.focus([center(p)], { maxZoom: 3 }); }
  else if (d.unlink && el) { remember(); const p = E.partners.find(x => x.id === d.unlink); if (p) p.stand = ''; changed(el); renderProps(); }
  else if (d.newPartner != null && el) {
    const name = $('#new-partner').value.trim();
    if (!name) return;
    remember();
    let id = slugify(name); while (E.partners.some(p => p.id === id)) id += '-2';
    E.partners.push({ id, name, stand: el.label, website: '', description: '', main: false });
    changed(el); renderProps();
  }
  else if (d.newActivity != null && el) {
    remember();
    const a = { id: uid('activiteit'), name: 'Nieuwe activiteit', icon: 'star', text: '' };
    (E.activities ||= []).push(a);
    el.ref = a.id; changed(el); renderProps();
  }
  else if (d.newProgroom != null && el) {
    remember();
    let id = slugify(el.name || 'zaal'); while (E.rooms.some(r => r.id === id)) id += '-2';
    E.rooms.push({ id, name: el.name || 'Zaal', location: '' });
    el.programRoom = id; changed(el, { structural: true }); renderProps();
  }
  else if (d.addSession != null && el?.programRoom) {
    remember();
    const used = new Set(E.sessions.filter(s => s.room === el.programRoom).map(s => s.start));
    const round = E.rounds.find(r => !used.has(r.start)) || E.rounds[E.rounds.length - 1] || { start: '10:00', end: '10:45' };
    let id = `${el.programRoom}-${E.sessions.length + 1}`; while (E.sessions.some(s => s.id === id)) id += 'b';
    E.sessions.push({ id, room: el.programRoom, start: round.start, end: round.end, title: '', speaker: '', partner: '', description: '' });
    save(); renderProps();
    $(`[data-sid="${id}"] [data-s="title"]`)?.focus();
  }
  else if (d.delSession) { remember(); E.sessions = E.sessions.filter(s => s.id !== d.delSession); save(); renderProps(); }
  else if (d.example) { $('#ai-prompt').value = d.example; }
  else if (d.aiGo != null) runAI();
  else if (d.aiRevise != null && el) runAI(el);
  else if (d.export) exportJSON(d.export);
  else if (d.import != null) $('#venue-file').click();
  else if (d.newVenue != null) {
    remember();
    const id = `locatie-${Date.now().toString(36).slice(-4)}`;
    V = newVenue(id); E.venue = id; E.layout = [];
    refresh(); view.setPlan(P); save(); renderProps();
    setStatus('Nieuwe lege locatie: teken de vloer en muren');
  }
  else if (d.resetVenue != null) {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Zeker weten? Klik nogmaals'; return; }
    localStorage.removeItem(VENUE_DRAFT_KEY(V.id));
    load(E.id);
  }
  else if (d.underlayOff != null) { localStorage.removeItem(UNDERLAY_KEY(V.id)); view.setUnderlay(null); renderProps(); }
}

// ---------------------------------------------------------------- AI
async function runAI(existing) {
  const key = ($('#ai-key')?.value || store.get(KEY_STORE, '')).trim();
  if ($('#ai-key')) store.set(KEY_STORE, key);
  const prompt = existing ? $('#ai-revise').value.trim() : $('#ai-prompt').value.trim();
  if (!prompt) { aiStatus = 'Schrijf eerst wat je wilt.'; renderProps(); return; }
  if (!key) { aiStatus = 'Mislukt: vul eerst een API-sleutel in (zie “API-sleutel”).'; if (existing) { tool = 'ai'; } renderProps(); return; }
  if (!existing) lastAiPrompt = prompt;
  const mode = existing ? (existing.model?.parts?.length ? 'beide' : 'icon') : store.get('hvz-ai-mode', 'beide');
  const size = existing ? { w: existing.w, d: existing.d } : { w: +$('#ai-w').value || 3, d: +$('#ai-d').value || 3 };
  aiBusy = true; aiStatus = 'Bezig…'; renderProps();
  try {
    const m = await designElement({
      apiKey: key, prompt, mode, size,
      previous: existing ? { name: existing.name, description: existing.text, w: existing.model?.w, d: existing.model?.d, h: existing.h, parts: existing.model?.parts, icon: existing.icon } : null,
      onStatus: s => { aiStatus = s; const st = $('.ai-status, #props .muted:last-of-type'); if (st) st.textContent = s; },
    });
    remember();
    if (existing) {
      Object.assign(existing, { name: m.name, text: m.description, h: m.h, model: { w: m.w, d: m.d, parts: m.parts }, icon: m.icon, prompt: `${existing.prompt || ''} → ${prompt}`.slice(-200) });
      changed(existing);
      aiStatus = 'Aangepast.';
    } else {
      const t = view.controls.target;
      const el = { id: uid(m.name), type: 'custom', name: m.name, text: m.description, x: snap(t.x), y: snap(t.z), w: m.w, d: m.d, h: m.h, rot: 0,
        model: { w: m.w, d: m.d, parts: m.parts }, icon: m.icon, prompt };
      aiStatus = '';
      tool = 'select';
      for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === 'select'));
      add(el);
      view.focus([{ x: el.x, y: el.y }], { maxZoom: 3, pad: 4 });
    }
  } catch (err) {
    aiStatus = `Mislukt: ${err.status === 401 ? 'de API-sleutel klopt niet.' : err.message}`;
  }
  aiBusy = false;
  renderProps();
}

// ---------------------------------------------------------------- files
function exportJSON(which) {
  const data = which === 'venue' ? V : E;
  const name = which === 'venue' ? `${V.id}.json` : `${E.id}.json`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1) + '\n'], { type: 'application/json' }));
  a.download = name;
  a.click();
  setStatus(`${name} gedownload · zet het in data/${which === 'venue' ? 'venues' : 'events'}/ om te publiceren`);
}

async function importVenue(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.elements)) throw new Error('Dit is geen locatiebestand (versie 2).');
    remember();
    V = d; E.venue = d.id;
    refresh(); view.setPlan(P); save(); renderProps();
    setStatus(`Locatie ${d.name || d.id} geïmporteerd`);
  } catch (err) { setStatus(`Importeren mislukt: ${err.message}`); }
}

function loadUnderlay(file) {
  const r = new FileReader();
  r.onload = () => {
    const img = new Image();
    img.onload = () => {
      // shrink big photos so they fit in browser storage
      const max = 2000, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const b = view.box;
      const u = { src: c.toDataURL('image/jpeg', 0.82), x: +b.x0.toFixed(1), y: +b.y0.toFixed(1), w: +(b.x1 - b.x0).toFixed(1), opacity: 0.5 };
      store.set(UNDERLAY_KEY(V.id), u);
      if (!store.get(UNDERLAY_KEY(V.id))) setStatus('De afbeelding is te groot om te bewaren; hij staat er tot je de pagina sluit.');
      view.setUnderlay(u);
      renderProps();
    };
    img.src = r.result;
  };
  r.readAsDataURL(file);
}

void fmt;
