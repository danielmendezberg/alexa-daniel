import { read, write, COLLS } from './_store.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const noStore = () => !process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID;

export async function GET(request) {
  if (noStore()) return json({ error: 'storage-missing' }, 503);
  try { return json(await read(new URL(request.url).searchParams.get('v') || '')); }
  catch (e) { console.error(e); return json({ error: 'Could not read the records.', detail: String(e?.message || e).slice(0, 200) }, 500); }
}

export async function POST(request) {
  if (noStore()) return json({ error: 'storage-missing' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const ops = body?.ops;
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) return json({ error: 'Bad request.' }, 400);
  for (const o of ops) {
    const okRec = o.op === 'delete' || ((o.op === 'set' || o.op === 'merge') && o.rec && typeof o.rec === 'object' && !Array.isArray(o.rec));
    if (!COLLS.includes(o.coll) || !ID.test(o.id || '') || !okRec) return json({ error: 'Bad request.' }, 400);
    if (o.coll === 'settings' && o.id !== 'main' && o.id !== 'applied') return json({ error: 'Bad request.' }, 400);
  }
  if (JSON.stringify(ops).length > 400_000) return json({ error: 'That change is too large.' }, 413);
  try { return json(await write(ops)); }
  catch (e) { console.error(e); return json({ error: 'Could not save.' }, 500); }
}
