// One private friends group. It stores each member's name and the few latest numbers they chose to share, nothing else.
// Needs a Redis database (KV_REST_API_URL, KV_REST_API_TOKEN) and OWNER_CODE, a long random secret for the person who runs it
// (or "sha256:" and its hash, so the host never sees the secret).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const MAX_MEMBERS = 30, KEEP_MS = 14 * 86400e3;
const LEVELS = ['PRIME', 'HIGH', 'MODERATE', 'LOW', 'POOR'];
const RANGES = { readiness: [0, 100], sleepScore: [0, 100], sleepSecs: [0, 86400], hrv: [1, 400], rhr: [20, 200], steps: [0, 200000] };

class Refused extends Error { constructor(status, code) { super(code); this.status = status; } }

async function redis(...cmd) {
  const r = await fetch(process.env.KV_REST_API_URL, { method: 'POST', body: JSON.stringify(cmd),
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` } });
  const out = await r.json();
  if (!r.ok || out.error) throw new Error(`database: ${out.error || r.status}`);
  return out.result;
}
async function all(key) {                       // HGETALL arrives as [field, value, field, value]
  const flat = await redis('HGETALL', key) || [], out = {};
  for (let i = 0; i < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
  return out;
}
const sha = text => createHash('sha256').update(String(text)).digest('hex');
const same = (a, b) => !!a && !!b && timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const isOwner = code => {
  const want = process.env.OWNER_CODE || '';
  return !!code && (want.startsWith('sha256:') ? same(sha(code), want.slice(7)) : same(code, want));
};
const secret = n => randomBytes(n).toString('base64url');
const int = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null;

function cleanName(v) {
  const name = String(v ?? '').replace(/[\p{C}\s]+/gu, ' ').trim();
  if (!name || [...name].length > 24) throw new Refused(400, 'bad-name');
  return name;
}
// Only known fields with believable values are kept, whatever a member's computer sends.
function cleanStats(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [k, range] of Object.entries(RANGES)) { const n = int(v[k], range); if (n !== null) out[k] = n; }
  if (LEVELS.includes(v.level) && 'readiness' in out) out.level = v.level;
  if (/^\d{4}-\d\d-\d\d$/.test(v.date)) out.date = v.date;
  if (Array.isArray(v.workouts)) out.workouts = v.workouts.slice(0, 3).map(w => (
    { type: /^[a-z_]{1,40}$/.test(w?.type) ? w.type : 'other', secs: int(w?.secs, [0, 86400]) ?? 0 }));
  const now = Date.now(), at = int(v.at, [now - 90 * 86400e3, now + 600e3]);
  out.at = Math.min(at ?? now, now);
  return out;
}
async function groupCode() {
  let code = await redis('GET', 'code');
  if (!code) { await redis('SET', 'code', secret(16), 'NX'); code = await redis('GET', 'code'); }
  return code;
}
async function view(me) {
  const [members, stats] = await Promise.all([all('members'), all('stats')]);
  return {
    me: me.id, owner: !!me.owner, code: me.owner ? await groupCode() : undefined,
    members: Object.values(members).map(m => {
      const s = stats[m.id];
      return { id: m.id, name: m.name, owner: !!m.owner, stats: s && Date.now() - s.at < KEEP_MS ? s : null };
    }),
  };
}
async function member(token) {
  const [id, key] = String(token ?? '').split('.');
  const raw = id && key ? await redis('HGET', 'members', id) : null, m = raw && JSON.parse(raw);
  if (!m || !same(m.key, sha(key))) throw new Refused(401, 'not-a-member');
  return m;
}

const actions = {
  async join(b) {
    const name = cleanName(b.name), owner = isOwner(b.code);
    if (!owner && !same(b.code, await groupCode())) throw new Refused(403, 'bad-code');
    if (await redis('HLEN', 'members') >= MAX_MEMBERS) throw new Refused(409, 'full');
    const id = secret(6), key = secret(32), m = { id, name, owner, key: sha(key) };
    await redis('HSET', 'members', id, JSON.stringify(m));
    return { token: `${id}.${key}`, ...await view(m) };
  },
  async share(b) {                                // replaces everything this member shared before
    const m = await member(b.token), stats = cleanStats(b.stats);
    if (stats) await redis('HSET', 'stats', m.id, JSON.stringify(stats));
    else await redis('HDEL', 'stats', m.id);
    return view(m);
  },
  async view(b) { return view(await member(b.token)); },
  async leave(b) { await drop((await member(b.token)).id); return {}; },
  async remove(b) {                               // the old code stops working too, or they could walk back in
    const m = await member(b.token);
    if (!m.owner) throw new Refused(403, 'owner-only');
    if (b.id === m.id) throw new Refused(400, 'use-leave');
    await redis('SET', 'code', secret(16));
    await drop(String(b.id));
    return view(m);
  },
  async newcode(b) {
    const m = await member(b.token);
    if (!m.owner) throw new Refused(403, 'owner-only');
    await redis('SET', 'code', secret(16));
    return view(m);
  },
};
async function drop(id) { await redis('HDEL', 'members', id); await redis('HDEL', 'stats', id); }

const reply = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

export async function POST(request) {
  try {
    const text = await request.text();
    if (text.length > 4000) throw new Refused(413, 'too-big');
    let b;
    try { b = JSON.parse(text); } catch { throw new Refused(400, 'bad-request'); }
    if (!b || !Object.hasOwn(actions, b.do)) throw new Refused(400, 'bad-request');
    return reply(200, await actions[b.do](b));
  } catch (e) {
    if (e instanceof Refused) return reply(e.status, { error: e.message });
    console.error(e.message);                     // never the request: it holds health numbers and keys
    return reply(500, { error: 'server' });
  }
}
