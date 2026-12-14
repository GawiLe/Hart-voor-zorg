// Floor plan model (v2, meters): element catalogue, geometry, lookups and walking routes.
// Plan coordinates: x to the right, y downwards (as on paper), 1 unit = 1 meter.
// The venue holds the building (floors, walls, rooms, doors, fixed blocks and facilities);
// each event holds its own furnishing in `layout` (stands, horeca, activities, decor, AI elements).

export const CELL = 0.25;          // routing grid in meters
export const WALK_SPEED = 70;      // meters per minute

// Kinds offered in the builder. `group` decides whether an element is stored with the venue or the event.
export const CATALOG = {
  floor:    { label: 'Vloer',          group: 'venue', icon: 'grid' },
  wall:     { label: 'Muur',           group: 'venue', icon: 'edit', h: 3, thickness: 0.2 },
  room:     { label: 'Zaal / ruimte',  group: 'venue', icon: 'workshop', w: 8, d: 6, h: 3 },
  door:     { label: 'Deur',           group: 'venue', icon: 'door', w: 1.8 },
  block:    { label: 'Blok / balie',   group: 'venue', icon: 'info', w: 3, d: 1, h: 1.1 },
  facility: { label: 'Voorziening',    group: 'venue', icon: 'wc' },
  stand:    { label: 'Stand',          group: 'event', icon: 'star', w: 3, d: 2.5, h: 2.5 },
  horeca:   { label: 'Horeca',         group: 'event', icon: 'coffee', w: 4, d: 1.5, h: 1.1 },
  activity: { label: 'Activiteit',     group: 'event', icon: 'camera' },
  decor:    { label: 'Decor',          group: 'event', icon: 'heart' },
  custom:   { label: 'AI-element',     group: 'event', icon: 'star', w: 2, d: 2, h: 2 },
};

export const KINDS = {
  room: { zaal: 'Workshopzaal', ruimte: 'Ruimte / hal', toilet: 'Toiletten', parkeer: 'Parkeren', keuken: 'Keuken / opslag' },
  block: { balie: 'Balie', podium: 'Podium', tribune: 'Tribune', trap: 'Trap', lift: 'Lift', obstakel: 'Obstakel / pilaar' },
  facility: { ingang: 'Ingang', wc: 'Toiletten', garderobe: 'Garderobe', koffie: 'Koffie & thee', info: 'Informatie', trap: 'Trap', lift: 'Lift', ehbo: 'EHBO', nooduitgang: 'Nooduitgang' },
  horeca: { catering: 'Catering', bar: 'Bar', koffie: 'Koffiebar', foodtruck: 'Foodtruck' },
  decor: { plant: 'Plant', statafel: 'Statafel', bank: 'Loungebank', banner: 'Banner', scherm: 'Scherm' },
  stand: { booth: 'Stand met achterwand', island: 'Eilandstand', table: 'Tafel' },
};

export const FACILITY_ICON = { ingang: 'door', wc: 'wc', garderobe: 'coat', koffie: 'coffee', info: 'info', trap: 'stairs', lift: 'stairs', ehbo: 'plus', nooduitgang: 'door' };
export const HORECA_ICON = { catering: 'food', bar: 'coffee', koffie: 'coffee', foodtruck: 'food' };

export const isRect = el => el.w != null && el.d != null && !el.points;

// Corners of a (rotated) rectangle element, clockwise from top-left.
export function rectCorners(el, pad = 0) {
  const hw = el.w / 2 + pad, hd = el.d / 2 + pad;
  const a = (el.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, y]) => [el.x + x * c - y * s, el.y + x * s + y * c]);
}

export function footprint(el, pad = 0) {
  if (el.points) return pad ? offsetBox(el.points, pad) : el.points;
  if (isRect(el)) return rectCorners(el, pad);
  const r = (el.r || 0.6) + pad;
  return [[el.x - r, el.y - r], [el.x + r, el.y - r], [el.x + r, el.y + r], [el.x - r, el.y + r]];
}

// Crude polygon padding: scale around the centroid (good enough for obstacles).
function offsetBox(pts, pad) {
  const c = centroid(pts);
  return pts.map(([x, y]) => { const dx = x - c.x, dy = y - c.y, l = Math.hypot(dx, dy) || 1; return [x + dx / l * pad, y + dy / l * pad]; });
}

export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return { x: x / pts.length, y: y / pts.length };
}

export function center(el) {
  if (el.points) return centroid(el.points);
  return { x: el.x, y: el.y };
}

export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function bounds(elements) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of elements) for (const [x, y] of footprint(el)) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (!isFinite(x0)) return { x0: 0, y0: 0, x1: 20, y1: 20 };
  return { x0, y0, x1, y1 };
}

function distToSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
  return { d: Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy), t, len: Math.sqrt(l2) };
}

// All wall pieces (free walls + room walls), with openings cut out where doors are.
export function wallPieces(elements) {
  const segs = [];
  for (const el of elements) {
    if (el.type === 'wall' && el.points?.length > 1) {
      for (let i = 1; i < el.points.length; i++) segs.push({ a: el.points[i - 1], b: el.points[i], t: el.thickness || 0.2, h: el.h || 3, id: el.id });
    } else if (el.type === 'room' && el.walls !== false) {
      const c = rectCorners(el);
      for (let i = 0; i < 4; i++) segs.push({ a: c[i], b: c[(i + 1) % 4], t: 0.15, h: el.h || 3, id: el.id });
    }
  }
  const doors = elements.filter(e => e.type === 'door');
  const out = [];
  for (const s of segs) {
    const cuts = [];
    for (const d of doors) {
      const r = distToSeg(d.x, d.y, s.a, s.b);
      if (r.d <= s.t / 2 + 0.35 && r.len) {
        const half = (d.w || 1.8) / 2 / r.len;
        cuts.push([r.t - half, r.t + half]);
      }
    }
    cuts.sort((p, q) => p[0] - q[0]);
    let t0 = 0;
    for (const [c0, c1] of cuts) {
      if (c0 > t0) out.push(piece(s, t0, Math.min(c0, 1)));
      t0 = Math.max(t0, c1);
    }
    if (t0 < 1) out.push(piece(s, t0, 1));
  }
  return out.filter(p => Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) > 0.02);
}

function piece(s, t0, t1) {
  const lerp = t => [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t];
  return { ...s, a: lerp(Math.max(0, t0)), b: lerp(t1) };
}

// Snaps a point onto the nearest wall and returns position + angle (for doors).
export function snapToWall(elements, x, y, maxDist = 1.5) {
  let best = null;
  for (const el of elements) {
    const lines = el.type === 'wall' ? el.points.slice(1).map((p, i) => [el.points[i], p])
      : el.type === 'room' && el.walls !== false ? rectCorners(el).map((p, i, c) => [p, c[(i + 1) % 4]]) : [];
    for (const [a, b] of lines) {
      const r = distToSeg(x, y, a, b);
      if (r.d < maxDist && (!best || r.d < best.d)) {
        best = { d: r.d, x: a[0] + (b[0] - a[0]) * r.t, y: a[1] + (b[1] - a[1]) * r.t, rot: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI };
      }
    }
  }
  return best;
}

// --------------------------------------------------------------------------------------------
// Plan: venue + event combined, with lookups used by the visitor app.
export class Plan {
  constructor(event, venue) {
    this.E = event; this.V = venue;
    this.elements = [...(venue.elements || []), ...(event.layout || [])];
    this.byId = new Map(this.elements.map(e => [e.id, e]));
    this._router = null;
  }

  get stands() { return this.elements.filter(e => e.type === 'stand'); }

  partnersAt(el) {
    if (el?.type !== 'stand') return [];
    if (el.partner) { const p = this.E.partners.find(x => x.id === el.partner); if (p) return [p]; }
    return this.E.partners.filter(p => p.stand && String(p.stand) === String(el.label));
  }

  standsOf(partner) {
    return this.stands.filter(s => s.partner === partner.id || (!s.partner && partner.stand && String(s.label) === String(partner.stand)));
  }

  roomElement(roomId) { return this.elements.find(e => e.type === 'room' && e.programRoom === roomId); }

  activityElement(actId) { return this.elements.find(e => e.type === 'activity' && e.ref === actId); }

  facilities() { return this.elements.filter(e => e.type === 'facility'); }

  // Display name and detail target for a tapped element.
  describe(el) {
    const E = this.E;
    switch (el.type) {
      case 'stand': {
        const ps = this.partnersAt(el);
        if (ps.length === 1) return { type: 'partner', id: ps[0].id };
        return { type: 'stand', id: el.id };
      }
      case 'room': return el.programRoom && E.rooms.some(r => r.id === el.programRoom) ? { type: 'zaal', id: el.programRoom } : el.name ? { type: 'plek', id: el.id } : null;
      case 'activity': return E.activities?.some(a => a.id === el.ref) ? { type: 'activiteit', id: el.ref } : null;
      case 'facility': case 'horeca': case 'block': case 'custom': return el.name ? { type: 'plek', id: el.id } : null;
      default: return null;
    }
  }

  label(el) {
    if (!el) return '';
    if (el.type === 'stand') { const ps = this.partnersAt(el); return ps.length ? `${ps.map(p => p.name).join(' & ')} (stand ${el.label})` : `Stand ${el.label}`; }
    if (el.type === 'activity') return this.E.activities?.find(a => a.id === el.ref)?.name || 'Activiteit';
    if (el.type === 'room' && el.programRoom) return this.E.rooms.find(r => r.id === el.programRoom)?.name || el.name;
    return el.name || CATALOG[el.type]?.label || '';
  }

  // Where something is: { point, points, ids, label, note }
  placeOf(type, id) {
    const at = (els, label, note) => els.length ? { point: center(els[0]), points: els.map(center), ids: els.map(e => e.id), label, note } : null;
    if (type === 'partner') {
      const p = this.E.partners.find(x => x.id === id);
      return p ? at(this.standsOf(p), `${p.name} (stand ${p.stand})`) : null;
    }
    if (type === 'stand') { const s = this.byId.get(id); return s ? at([s], `Stand ${s.label}`) : null; }
    if (type === 'activiteit') {
      const a = this.E.activities?.find(x => x.id === id), el = this.activityElement(id);
      return a && el ? at([el], a.name) : null;
    }
    if (type === 'plek') { const el = this.byId.get(id); return el ? at([el], this.label(el), el.text) : null; }
    if (type === 'zaal') {
      const name = this.E.rooms.find(r => r.id === id)?.name || id;
      const el = this.roomElement(id);
      if (el) {
        const door = this.elements.find(d => d.type === 'door' && footprint(el, 0.4).length && pointInPoly(d.x, d.y, footprint(el, 0.4)));
        return { point: door ? { x: door.x, y: door.y } : center(el), points: [center(el)], ids: [el.id], label: name };
      }
      const via = this.elements.find(e => e.type === 'facility' && e.leadsTo?.includes(id));
      return via ? { point: center(via), points: [center(via)], ids: [via.id], label: name, note: via.text || `Via ${via.name}` } : null;
    }
    return null;
  }

  get router() { return this._router ||= new Router(this.elements); }
}

// --------------------------------------------------------------------------------------------
// Grid router: walkable = inside a floor or room, outside walls and furniture. Doors cut the walls.
export class Router {
  constructor(elements) {
    const walk = elements.filter(e => (e.type === 'floor' || e.type === 'room') && e.walkable !== false);
    const b = bounds(walk.length ? walk : elements);
    this.ox = b.x0 - 1; this.oy = b.y0 - 1;
    this.w = Math.ceil((b.x1 - b.x0 + 2) / CELL); this.h = Math.ceil((b.y1 - b.y0 + 2) / CELL);
    const g = this.grid = new Uint8Array(this.w * this.h); // 1 = free
    const polys = walk.map(e => footprint(e));
    const blocked = elements.filter(e => e.type === 'room' && e.walkable === false).map(e => footprint(e));
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      const x = this.ox + (i + 0.5) * CELL, y = this.oy + (j + 0.5) * CELL;
      if (polys.some(p => pointInPoly(x, y, p)) && !blocked.some(p => pointInPoly(x, y, p))) g[j * this.w + i] = 1;
    }
    // furniture
    for (const el of elements) {
      if (!['stand', 'horeca', 'block', 'custom', 'decor'].includes(el.type)) continue;
      if (el.type === 'block' && el.kind === 'tribune') continue;
      this.blockPoly(footprint(el, el.type === 'decor' ? 0.1 : 0.3));
    }
    // walls
    for (const s of wallPieces(elements)) this.blockSeg(s.a, s.b, s.t / 2 + 0.2);
  }

  cellOf(x, y) { return [Math.floor((x - this.ox) / CELL), Math.floor((y - this.oy) / CELL)]; }
  free(i, j) { return i >= 0 && j >= 0 && i < this.w && j < this.h && this.grid[j * this.w + i] === 1; }
  centerOf(i, j) { return { x: this.ox + (i + 0.5) * CELL, y: this.oy + (j + 0.5) * CELL }; }

  blockPoly(pts) {
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const [i0, j0] = this.cellOf(Math.min(...xs), Math.min(...ys)), [i1, j1] = this.cellOf(Math.max(...xs), Math.max(...ys));
    for (let j = Math.max(0, j0); j <= Math.min(this.h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(this.w - 1, i1); i++) {
      const c = this.centerOf(i, j);
      if (pointInPoly(c.x, c.y, pts)) this.grid[j * this.w + i] = 0;
    }
  }

  blockSeg(a, b, r) {
    const [i0, j0] = this.cellOf(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r);
    const [i1, j1] = this.cellOf(Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r);
    for (let j = Math.max(0, j0); j <= Math.min(this.h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(this.w - 1, i1); i++) {
      const c = this.centerOf(i, j);
      if (distToSeg(c.x, c.y, a, b).d < r) this.grid[j * this.w + i] = 0;
    }
  }

  // Free cells closest to a point: the first ring of free cells around it, plus one ring more.
  nearCells(p) {
    const [ci, cj] = this.cellOf(p.x, p.y);
    if (this.free(ci, cj)) return [[ci, cj]];
    const out = [];
    let found = -1;
    for (let r = 1; r < 120; r++) {
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
        if (this.free(i, j)) out.push([i, j]);
      }
      if (out.length && found < 0) found = r;
      if (found >= 0 && r >= found + 2) break;
    }
    return out;
  }

  route(from, to) {
    const starts = this.nearCells(from), goals = this.nearCells(to);
    if (!starts.length || !goals.length) return null;
    const W = this.w, key = (i, j) => j * W + i;
    const goalSet = new Set(goals.map(([i, j]) => key(i, j)));
    const tc = this.cellOf(to.x, to.y);
    const gd = Math.max(0, ...goals.map(([i, j]) => Math.hypot(i - tc[0], j - tc[1]))) ;
    const hf = (i, j) => Math.max(0, Math.hypot(i - tc[0], j - tc[1]) - gd);
    const gScore = new Float64Array(W * this.h).fill(Infinity), closed = new Uint8Array(W * this.h);
    const came = new Int32Array(W * this.h).fill(-1);
    const heap = new MinHeap();
    for (const [i, j] of starts) { gScore[key(i, j)] = 0; heap.push(hf(i, j), key(i, j)); }
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let end = -1;
    while (heap.size) {
      const k = heap.pop();
      if (closed[k]) continue;
      closed[k] = 1;
      if (goalSet.has(k)) { end = k; break; }
      const i = k % W, j = (k - i) / W;
      for (const [di, dj, c] of dirs) {
        const ni = i + di, nj = j + dj;
        if (!this.free(ni, nj)) continue;
        if (di && dj && (!this.free(i + di, j) || !this.free(i, j + dj))) continue;
        const nk = key(ni, nj), ng = gScore[k] + c;
        if (ng < gScore[nk]) { gScore[nk] = ng; came[nk] = k; heap.push(ng + hf(ni, nj), nk); }
      }
    }
    if (end < 0) return null;
    const cells = [];
    for (let k = end; k >= 0; k = came[k]) cells.push([k % W, Math.floor(k / W)]);
    cells.reverse();
    const pts = this.smooth(cells).map(([i, j]) => this.centerOf(i, j));
    pts.unshift({ x: from.x, y: from.y });
    pts.push({ x: to.x, y: to.y });
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return { points: pts, length };
  }

  smooth(cells) {
    if (cells.length < 3) return cells;
    const out = [cells[0]];
    let a = 0;
    while (a < cells.length - 1) {
      let b = a + 1;
      while (b + 1 < cells.length && this.clear(cells[a], cells[b + 1])) b++;
      out.push(cells[b]);
      a = b;
    }
    return out;
  }

  clear([i0, j0], [i1, j1]) {
    const n = Math.ceil(Math.hypot(i1 - i0, j1 - j0) * 2);
    for (let s = 1; s < n; s++) {
      const t = s / n, x = i0 + (i1 - i0) * t, y = j0 + (j1 - j0) * t;
      for (const [dx, dy] of [[0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]]) {
        if (!this.free(Math.round(x + dx), Math.round(y + dy))) return false;
      }
    }
    return true;
  }
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.v.length; }
  push(k, v) {
    const K = this.k, Vv = this.v;
    let i = Vv.length; K.push(k); Vv.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= K[i]) break; [K[p], K[i]] = [K[i], K[p]]; [Vv[p], Vv[i]] = [Vv[i], Vv[p]]; i = p; }
  }
  pop() {
    const K = this.k, Vv = this.v, top = Vv[0], lk = K.pop(), lv = Vv.pop();
    if (Vv.length) {
      K[0] = lk; Vv[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < K.length && K[l] < K[m]) m = l;
        if (r < K.length && K[r] < K[m]) m = r;
        if (m === i) break;
        [K[m], K[i]] = [K[i], K[m]]; [Vv[m], Vv[i]] = [Vv[i], Vv[m]]; i = m;
      }
    }
    return top;
  }
}
