// AI designer: asks Claude for a small 3D model (boxes, cylinders, spheres, cones) and/or a 2D icon.
// Runs in the browser with the user's own API key (kept in localStorage on this device only).

const MODEL = 'claude-opus-5-5';
export const KEY_STORE = 'hvz-ai-key';

const PART = {
  type: 'object', additionalProperties: false,
  required: ['shape', 'x', 'y', 'z', 'sx', 'sy', 'sz', 'rotY', 'color'],
  properties: {
    shape: { type: 'string', enum: ['box', 'cylinder', 'sphere', 'cone'] },
    x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
    sx: { type: 'number' }, sy: { type: 'number' }, sz: { type: 'number' },
    rotY: { type: 'number' },
    color: { type: 'string' },
  },
};

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'description', 'w', 'd', 'h', 'parts', 'icon'],
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    w: { type: 'number' }, d: { type: 'number' }, h: { type: 'number' },
    parts: { type: 'array', items: PART },
    icon: {
      type: 'object', additionalProperties: false, required: ['paths', 'bg'],
      properties: { paths: { type: 'array', items: { type: 'string' } }, bg: { type: 'string' } },
    },
  },
};

const SYSTEM = `You design simple objects for an interactive 3D floor plan of a Dutch healthcare job fair (Hart voor Zorg festivals: V&V, GHZ & GGZ, NURSE.). Visitors view the plan on their phones in 2D, isometric and 3D.

Coordinate system for "parts" (meters):
- The object stands on the floor; its footprint is centred on x = 0, z = 0. y is up; the floor is y = 0.
- x runs from -w/2 to w/2 (width), z from -d/2 to d/2 (depth). The front (where visitors walk up) is +z.
- For box, cylinder and cone, y is the bottom of the part. For sphere, y is its centre.
- sx, sy, sz are the full size: box = width, height, depth. Cylinder and cone: sx = diameter (sz must equal sx), sy = height. Sphere: sx, sy, sz are the diameters.
- rotY is the rotation around the vertical axis in degrees.
- color is a hex colour like "#00513b".

Guidelines:
- Use 4 to 40 parts. Keep it readable from above and at small size: clear silhouettes, no tiny details under 0.1 m.
- Realistic sizes: a table is 0.75 m high, a counter 1.1 m, a stand back wall 2.4 m, a person 1.75 m.
- Fit inside the requested footprint. Report the real overall size in w, d, h.
- House style colours you may use: green #00513b, pink #e89090, orange #f5a524, light green #3d9a6e, white #ffffff, paper #f6f3ec, dark #1d2a25. Use others when the object needs them.
- "icon": an icon for the 2D map on a 24×24 grid, drawn with stroked lines (stroke width 2, round caps, no fill), like Lucide/Feather icons. Give 1 to 6 SVG path "d" strings using only absolute or relative M, L, H, V, C, S, Q, T, A, Z commands, staying inside 2..22. "bg" is the badge colour behind the white icon.
- When only an icon is requested, return an empty parts array.
- "name": short Dutch name (max 4 words) shown in the popup. "description": one or two friendly Dutch sentences for visitors.`;

const num = (v, lo, hi, d = 0) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const color = c => (/^#[0-9a-f]{6}$/i.test(c) ? c : /^#[0-9a-f]{3}$/i.test(c) ? c : '#999999');
const cleanPath = p => String(p).replace(/[^MmLlHhVvCcSsQqTtAaZz0-9 .,\-]/g, '').slice(0, 600);

// Validate and clamp whatever came back so it is always safe to render.
export function sanitize(m) {
  const parts = (m.parts || []).slice(0, 60).map(p => ({
    shape: ['box', 'cylinder', 'sphere', 'cone'].includes(p.shape) ? p.shape : 'box',
    x: num(p.x, -10, 10), y: num(p.y, 0, 10), z: num(p.z, -10, 10),
    sx: num(p.sx, 0.02, 20, 0.5), sy: num(p.sy, 0.02, 10, 0.5), sz: num(p.sz, 0.02, 20, 0.5),
    rotY: num(p.rotY, -360, 360), color: color(p.color),
  }));
  return {
    name: String(m.name || 'AI-element').slice(0, 60),
    description: String(m.description || '').slice(0, 400),
    w: num(m.w, 0.2, 30, 2), d: num(m.d, 0.2, 30, 2), h: num(m.h, 0.05, 10, 2),
    parts,
    icon: { paths: (m.icon?.paths || []).slice(0, 8).map(cleanPath).filter(Boolean), bg: color(m.icon?.bg || '#00513b') },
  };
}

// mode: '3d' | 'icon' | 'beide'
export async function designElement({ apiKey, prompt, mode = 'beide', size, previous, onStatus }) {
  if (!apiKey) throw new Error('Vul eerst een API-sleutel in.');
  onStatus?.('AI-module laden…');
  const { default: Anthropic } = await import('./vendor/anthropic-sdk.js');
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const want = mode === 'icon' ? 'Only a 2D icon (parts must be an empty array).' : mode === '3d' ? 'A 3D model; also include a matching icon.' : 'A 3D model and a matching 2D icon.';
  const content = [
    `Design: ${prompt}`,
    want,
    size ? `Footprint available: about ${size.w} m wide and ${size.d} m deep.` : '',
    previous ? `This is a revision. The current design is below; change it as asked and keep what was not mentioned.\n${JSON.stringify(previous)}` : '',
  ].filter(Boolean).join('\n\n');
  onStatus?.('Claude ontwerpt het element…');
  // Server-side fallback is on: if the request is declined, the API retries it on a fallback model.
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content }],
  });
  if (res.stop_reason === 'refusal') throw new Error('Dit verzoek kon niet worden uitgevoerd. Probeer een andere omschrijving.');
  if (res.stop_reason === 'max_tokens') throw new Error('Het ontwerp werd te groot. Probeer een eenvoudiger omschrijving.');
  const text = res.content.find(b => b.type === 'text')?.text;
  if (!text) throw new Error('Geen ontwerp ontvangen.');
  return sanitize(JSON.parse(text));
}
