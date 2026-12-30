import assert from 'node:assert/strict';
import { start } from './dev.mjs';

const s = await start();
const call = async b => { const r = await fetch(`http://127.0.0.1:${s.port}/api`, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }); return [r.status, await r.json()]; };
const good = { readiness: 81, level: 'HIGH', sleepScore: 88, sleepSecs: 27000, hrv: 65, rhr: 50, steps: 9000, date: '2026-12-29', at: Date.now() - 60000, workouts: [{ type: 'running', secs: 1800 }] };

let [c, a] = await call({ do: 'join', code: 'owner-code-for-testing', name: 'Alex' });
assert.equal(c, 200); assert.ok(a.owner && a.code);
assert.equal((await call({ do: 'join', code: 'wrong', name: 'X' }))[0], 403);
assert.equal((await call({ do: 'join', name: 'X' }))[0], 403);
assert.equal((await call({ do: 'join', code: a.code, name: ' \u0000 ' }))[0], 400);
assert.equal((await call({ do: 'join', code: a.code, name: 'x'.repeat(25) }))[0], 400);
let [, b] = await call({ do: 'join', code: a.code, name: 'Sam\u202e\n' });
assert.ok(!b.owner && b.code === undefined);

// sharing, and turning stats off
let [, v] = await call({ do: 'share', token: b.token, stats: { ...good, extra: 'home address', hrv: '<b>', workouts: [{ type: 'My House Run', secs: 60, name: 'x' }] } });
const sam = v.members.find(m => m.id === b.me);
assert.equal(sam.name, 'Sam'); assert.equal(sam.stats.readiness, 81);
assert.ok(!('extra' in sam.stats) && !('hrv' in sam.stats));
assert.deepEqual(sam.stats.workouts, [{ type: 'other', secs: 60 }]);
[, v] = await call({ do: 'share', token: b.token, stats: { steps: 5, at: Date.now() } });
assert.deepEqual(Object.keys(v.members.find(m => m.id === b.me).stats).sort(), ['at', 'steps']);
assert.ok(!JSON.stringify(v).includes('"key"'), 'keys must never leave the service');
[, v] = await call({ do: 'share', token: b.token, stats: null });
assert.equal(v.members.find(m => m.id === b.me).stats, null);

// only members get in, only the owner manages
for (const t of [undefined, 'x', `${a.me}.wrong`, `${a.me}.`, '__proto__.x', b.token + 'x']) assert.equal((await call({ do: 'view', token: t }))[0], 401);
assert.equal((await call({ do: 'remove', token: b.token, id: a.me }))[0], 403);
assert.equal((await call({ do: 'newcode', token: b.token }))[0], 403);
assert.equal((await call({ do: 'remove', token: a.token, id: a.me }))[0], 400);
for (const x of ['nope', '{"do":"constructor"}', 'null', '{"do":"join"']) assert.equal((await call(x))[0], 400);
assert.equal((await call('x'.repeat(5000)))[0], 413);

// a removed member loses access, their numbers go, and the old code is dead
await call({ do: 'share', token: b.token, stats: good });
[, v] = await call({ do: 'remove', token: a.token, id: b.me });
assert.equal(v.members.length, 1); assert.notEqual(v.code, a.code);
assert.equal(s.db.get('stats').size, 0);
assert.equal((await call({ do: 'view', token: b.token }))[0], 401);
assert.equal((await call({ do: 'join', code: a.code, name: 'Sam' }))[0], 403);

// leaving, old numbers, and a full group
let [, d] = await call({ do: 'join', code: v.code, name: 'Jo' });
await call({ do: 'share', token: d.token, stats: { ...good, at: Date.now() - 20 * 86400e3 } });
[, v] = await call({ do: 'view', token: a.token });
assert.equal(v.members.find(m => m.id === d.me).stats, null);
await call({ do: 'leave', token: d.token });
assert.equal(s.db.get('members').size, 1); assert.equal(s.db.get('stats').size, 0);
for (let i = 0; i < 29; i++) assert.equal((await call({ do: 'join', code: v.code, name: 'F' + i }))[0], 200);
assert.equal((await call({ do: 'join', code: v.code, name: 'Late' }))[0], 409);
// the owner secret can be stored as a hash
const { createHash } = await import('node:crypto');
process.env.OWNER_CODE = 'sha256:' + createHash('sha256').update('hashed').digest('hex');
await call({ do: 'remove', token: a.token, id: (await call({ do: 'view', token: a.token }))[1].members[1].id });
assert.equal((await call({ do: 'join', code: process.env.OWNER_CODE, name: 'X' }))[0], 403);
assert.ok((await call({ do: 'join', code: 'hashed', name: 'X' }))[1].owner);
process.env.OWNER_CODE = '';
for (const code of ['', undefined, null]) assert.equal((await call({ do: 'join', code, name: 'X' }))[0], 403);
s.stop(); console.log('service: all checks passed');
