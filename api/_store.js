// Records live in the project's private Blob store as an append-only log.
//   data/ops/<time>-<id>.json   one small file per save (never overwritten, so two people
//                               saving at the same moment cannot clobber each other)
//   data/snap/<time>-<id>.json  periodic roll-ups of everything up to that save; also the backups
// Current state = newest roll-up + every save after it, applied in time order.
import { get, put, list, del } from '@vercel/blob';

const OPS = 'data/ops/', SNAP = 'data/snap/';
const SETTLE = Number(process.env.SETTLE_MS || 60000); // only roll up saves older than this
const ROLL_AT = 20, KEEP_SNAPS = 15;
export const COLLS = ['settings', 'vendors', 'costs', 'milestones', 'decisions'];
const empty = () => Object.fromEntries(COLLS.map(c => [c, {}]));
const base = p => p.slice(p.lastIndexOf('/') + 1, -5);

async function listAll() {
  const out = []; let cursor;
  do { const r = await list({ prefix: 'data/', cursor, limit: 1000 }); out.push(...r.blobs.map(b => b.pathname)); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
  const by = pre => out.filter(p => p.startsWith(pre)).sort((a, b) => (base(a) < base(b) ? -1 : 1));
  return { ops: by(OPS), snaps: by(SNAP) };
}
async function getJson(path) {
  const r = await get(path, { access: 'private' });
  if (!r || r.statusCode !== 200) throw new Error('unreadable ' + path);
  return JSON.parse(await new Response(r.stream).text());
}
function applyOps(data, ops) {
  for (const o of ops) { if (o.op === 'delete') delete data[o.coll][o.id]; else if (o.op === 'merge') data[o.coll][o.id] = { ...(data[o.coll][o.id] || {}), ...o.rec }; else data[o.coll][o.id] = o.rec; }
  return data;
}
const versionOf = ({ ops, snaps }) => [ops.at(-1), snaps.at(-1)].filter(Boolean).map(base).sort().at(-1) || '';

async function build(files) {
  const snap = files.snaps.at(-1), through = snap ? base(snap) : '';
  const data = snap ? { ...empty(), ...(await getJson(snap)) } : empty();
  const pending = files.ops.filter(p => base(p) > through);
  const batches = await Promise.all(pending.map(getJson));
  return { data, pending, batches };
}

export async function read(have) {
  const files = await listAll(), version = versionOf(files);
  if (have && have === version) return { version, unchanged: true };
  const { data, batches } = await build(files);
  for (const b of batches) applyOps(data, b);
  return { version, data };
}

export async function write(ops) {
  const name = `${String(Date.now()).padStart(13, '0')}-${Math.random().toString(36).slice(2, 8)}`;
  await put(`${OPS}${name}.json`, JSON.stringify(ops), { access: 'private', contentType: 'application/json', addRandomSuffix: false });
  const files = await listAll();
  const { data, pending, batches } = await build(files);
  // Roll up saves that have settled, so page loads stay quick. Best effort; never blocks a save.
  const cutoff = String(Date.now() - SETTLE).padStart(13, '0');
  const settled = pending.filter(p => base(p) < cutoff);
  if (settled.length >= ROLL_AT) {
    try {
      const snapData = structuredClone(data);
      settled.forEach((_, i) => applyOps(snapData, batches[i]));
      const prev = files.snaps.at(-1);
      await put(`${SNAP}${base(settled.at(-1))}.json`, JSON.stringify(snapData), { access: 'private', contentType: 'application/json', addRandomSuffix: false });
      const stale = [...(prev ? files.ops.filter(p => base(p) <= base(prev)) : []), ...files.snaps.slice(0, Math.max(0, files.snaps.length + 1 - KEEP_SNAPS))];
      if (stale.length) await del(stale);
    } catch (e) { console.error('roll-up skipped', e?.message); }
  }
  for (const b of batches) applyOps(data, b);
  return { version: versionOf(files), data };
}
