// Runs the service on this computer with a throwaway in-memory database, for testing: node dev.mjs
import http from 'node:http';

const db = new Map();
const hash = k => { if (!db.has(k)) db.set(k, new Map()); return db.get(k); };
const run = {
  GET: k => db.get(k) ?? null,
  SET: (k, v, nx) => nx && db.has(k) ? null : (db.set(k, v), 'OK'),
  HGET: (k, f) => hash(k).get(f) ?? null,
  HSET: (k, f, v) => (hash(k).set(f, v), 1),
  HDEL: (k, f) => +hash(k).delete(f),
  HLEN: k => hash(k).size,
  HGETALL: k => [...hash(k)].flat(),
};
const read = async req => { let s = ''; for await (const c of req) s += c; return s; };

export async function start(port = 0, ownerCode = 'owner-code-for-testing') {
  const redis = http.createServer(async (req, res) => {
    const [cmd, ...args] = JSON.parse(await read(req));
    res.end(JSON.stringify({ result: run[cmd](...args) }));
  });
  await new Promise(ok => redis.listen(0, '127.0.0.1', ok));
  process.env.KV_REST_API_URL = `http://127.0.0.1:${redis.address().port}`;
  process.env.KV_REST_API_TOKEN = 'test';
  process.env.OWNER_CODE = ownerCode;
  const { POST } = await import('./api/index.js');
  const web = http.createServer(async (req, res) => {
    const body = await read(req);
    const r = req.method === 'POST' && req.url === '/api' ? await POST(new Request('http://x/api', { method: 'POST', body })) : new Response('', { status: 404 });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text());
  });
  await new Promise(ok => web.listen(port, '127.0.0.1', ok));
  return { port: web.address().port, db, stop: () => { web.close(); redis.close(); } };
}
if (import.meta.url === `file://${encodeURI(process.argv[1])}`) {
  const s = await start(8811);
  console.log(`Owner invite: http://localhost:${s.port}/owner-code-for-testing`);
}
