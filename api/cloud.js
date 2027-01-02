const blob = require('@vercel/blob');
const { ready, send, readJson, allowed, signPut, signGet } = require('./_blob.js');

// Los proyectos en la nube, para abrirlos desde cualquier computadora.
// - indice.json: un registro por canción { rev, at, meta, files }, o { rev, gone } si se
//   eliminó. El «0» no es una canción: lleva el logo y los videos de YouTube guardados. «rev» sube con cada cambio: quien guarda dice sobre qué versión trabajó, y
//   si ya hay otra se le responde 409 para que no pise nada.
// - archivos/<sha256>: cada audio o imagen, una sola vez. Nunca cambian.
// Pasarse del plan gratis deja el almacén bloqueado 30 días, así que se para antes:
//   https://vercel.com/docs/vercel-blob/usage-and-pricing
const MAX_BYTES = 900e6;       // de 1 GB
const MAX_WRITES = 1700;       // al mes, de 2000
const MAX_FILE = 100e6, MAX_META = 1.5e6;
const INDEX = 'indice.json', DIR = 'archivos/';
const DAY = 864e5;

const ID = /^\d[\w-]{0,39}$/, HASH = /^[0-9a-f]{64}$/;
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const isFile = f => isObj(f) && HASH.test(f.h) && Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_FILE;
const filesOf = item => [item?.files?.audio, ...(item?.files?.pistas || []), ...(item?.files?.mezcla || []), item?.files?.coros, item?.files?.fondo].filter(Boolean);
function validFiles(files) {
  return isObj(files) && Object.keys(files).every(k => ['audio', 'pistas', 'coros', 'fondo', 'mezcla'].includes(k))
    && [files.pistas, files.mezcla].every(l => l === undefined || (Array.isArray(l) && l.length <= 40)) && filesOf({ files }).every(isFile);
}
function stored(index) { // sha256 → bytes
  const all = new Map();
  for (const item of Object.values(index.items)) for (const f of filesOf(item)) all.set(f.h, f.size);
  return all;
}
const sum = map => [...map.values()].reduce((n, v) => n + v, 0);

async function readIndex() {
  const r = await blob.get(INDEX, { access: 'private', useCache: false });
  if (!r) return { index: { v: 1, items: {}, ops: {}, cleaned: Date.now() }, etag: null };
  const index = JSON.parse(await new Response(r.stream).text());
  if (index?.v !== 1 || !isObj(index.items)) throw new Error('índice ilegible'); // nunca se empieza de cero encima
  return { index, etag: r.blob.etag.replace(/^W\//, '') };
}
const month = () => new Date().toISOString().slice(0, 7);
const writes = index => index.ops.m === month() ? index.ops.n : 0;
function count(index, n) { index.ops = { m: month(), n: writes(index) + n }; }

// Lee, cambia y guarda el índice. Si otra computadora guardó entre medias, se repite.
async function change(fn) {
  for (let i = 0; ; i++) {
    const { index, etag } = await readIndex();
    const out = await fn(index);
    if (out.status) return out;
    count(index, 1);
    try {
      await blob.put(INDEX, JSON.stringify(index), { access: 'private', addRandomSuffix: false, contentType: 'application/octet-stream', cacheControlMaxAge: 60,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }) });
      return { ...out, index };
    } catch (e) {
      if ((etag && !(e instanceof blob.BlobPreconditionFailedError)) || i >= 4) throw e; // sin etag: otra computadora lo acaba de crear
      await new Promise(r => setTimeout(r, 100 + Math.random() * 300));
    }
  }
}
// Borra archivos que ya nadie usa. Si falla, los recoge la limpieza semanal.
async function drop(hashes, index) {
  const used = stored(index), old = [...new Set(hashes)].filter(h => !used.has(h));
  if (old.length) await blob.del(old.map(h => DIR + h)).catch(e => console.error('api/cloud: borrar:', e.message));
}
async function clean(index) { // subidas a medias de hace más de un día
  const used = stored(index), old = []; let cursor;
  do {
    const r = await blob.list({ prefix: DIR, cursor });
    for (const b of r.blobs) if (!used.has(b.pathname.slice(DIR.length)) && Date.now() - new Date(b.uploadedAt) > DAY) old.push(b.pathname);
    cursor = r.hasMore ? r.cursor : null;
  } while (cursor);
  if (old.length) await blob.del(old);
}
const usage = index => ({ used: sum(stored(index)), max: MAX_BYTES });

const OPS = {
  // Lo que cambió desde lo que esta computadora ya conoce: { id: rev }
  async sync({ known }) {
    const { index } = await readIndex(), items = {};
    for (const [id, item] of Object.entries(index.items)) if (!isObj(known) || !Object.hasOwn(known, id) || known[id] !== item.rev) items[id] = item;
    const lost = Object.keys(isObj(known) ? known : {}).filter(id => !Object.hasOwn(index.items, id));
    return { ready: true, items, lost, ...usage(index) };
  },
  // Permiso para subir. Lo que ya está no se sube otra vez.
  async upload({ files }) {
    if (!Array.isArray(files) || !files.length || files.length > 25 || !files.every(isFile)) return { status: 400, error: 'Bad files' };
    let fresh;
    const out = await change(index => {
      const have = stored(index); fresh = new Map(files.filter(f => !have.has(f.h)).map(f => [f.h, f.size]));
      if (!fresh.size) return { status: 200, urls: {} };
      if (sum(have) + sum(fresh) > MAX_BYTES) return { status: 507, error: 'full', ...usage(index) };
      if (writes(index) + fresh.size + 2 > MAX_WRITES) return { status: 429, error: 'month' };
      count(index, fresh.size);
      return {};
    });
    if (out.status) return out;
    const urls = {};
    for (const [h, size] of fresh) urls[h] = await signPut(DIR + h, size, { allowOverwrite: true });
    return { urls };
  },
  async save({ id, base, meta, files }) {
    if (typeof id !== 'string' || !ID.test(id) || !isObj(meta) || String(meta.id) !== id || !validFiles(files) || JSON.stringify(meta).length > MAX_META) return { status: 400, error: 'Bad item' };
    let before = [];
    const seen = new Set();
    const out = await change(async index => {
      const now = Object.hasOwn(index.items, id) ? index.items[id] : null;
      if ((now?.rev || 0) !== base) return { status: 409, error: 'conflict', item: now };
      if (writes(index) + 2 > MAX_WRITES) return { status: 429, error: 'month' };
      const have = stored(index), missing = [];
      for (const f of filesOf({ files })) {
        if (have.has(f.h) || seen.has(f.h)) continue;
        const h = await blob.head(DIR + f.h).catch(e => { if (e instanceof blob.BlobNotFoundError) return null; throw e; });
        if (h?.size === f.size) seen.add(f.h); else missing.push(f.h);
      }
      if (missing.length) return { status: 422, error: 'missing', missing };
      before = filesOf(now).map(f => f.h);
      index.items[id] = { rev: base + 1, at: Date.now(), meta, files };
      if (sum(stored(index)) > MAX_BYTES) return { status: 507, error: 'full', ...usage(index) };
      const old = Date.now() - index.cleaned > 7 * DAY;
      if (old) { index.cleaned = Date.now(); count(index, 1); }
      return { rev: base + 1, old };
    });
    if (out.status) return out;
    await drop(before, out.index);
    if (out.old) await clean(out.index).catch(e => console.error('api/cloud: limpiar:', e.message));
    return { rev: out.rev, ...usage(out.index) };
  },
  async remove({ id }) {
    if (typeof id !== 'string' || !ID.test(id)) return { status: 400, error: 'Bad item' };
    let before = [];
    const out = await change(index => {
      const now = Object.hasOwn(index.items, id) ? index.items[id] : null;
      if (!now || now.gone) return { status: 200, rev: now?.rev || 0 };
      before = filesOf(now).map(f => f.h);
      index.items[id] = { rev: now.rev + 1, at: Date.now(), gone: true };
      return { rev: now.rev + 1 };
    });
    if (out.status) return out;
    await drop(before, out.index);
    return { rev: out.rev, ...usage(out.index) };
  },
  async url({ h }) {
    return typeof h === 'string' && HASH.test(h) ? { url: await signGet(DIR + h, 15) } : { status: 400, error: 'Bad file' };
  },
};

// Un trozo de un archivo. Vercel no deja responder más de 4,5 MB de una vez.
const CHUNK = 3e6;
async function chunk({ h, from, len = CHUNK }) {
  const headers = { range: 'bytes=' + from + '-' + (from + len - 1) };
  // Primero la copia rápida; si falla, del original, que es como se lee el índice.
  let r = await blob.get(DIR + h, { access: 'private', headers }).catch(e => { console.error('api/cloud: trozo:', e.message); return null; });
  r ||= await blob.get(DIR + h, { access: 'private', headers, useCache: false });
  if (!r) return null;
  const data = Buffer.from(await new Response(r.stream).arrayBuffer());
  return r.headers.get('content-range') ? data : data.subarray(from, from + len); // el almacén puede ignorar el rango
}

module.exports = async function handler(req, res) {
  if (!allowed(req, res, ['POST'])) return;
  if (!ready()) return send(res, 200, { ready: false });
  let body;
  try { body = await readJson(req, 4e6); } catch (e) { return send(res, 400, { error: 'Bad request' }); }
  if (!isObj(body) || (body.op === 'chunk' ? !HASH.test(body.h) || !Number.isInteger(body.from) || body.from < 0 || body.from >= MAX_FILE || (body.len !== undefined && !(Number.isInteger(body.len) && body.len > 0 && body.len <= CHUNK)) : !Object.hasOwn(OPS, body.op))) return send(res, 400, { error: 'Bad request' });
  try {
    if (body.op === 'chunk') { // si el navegador no puede bajarlo directo del almacén
      const part = await chunk(body);
      if (!part) return send(res, 404, { error: 'missing', detail: 'no está en el almacén' });
      res.statusCode = 200; res.setHeader('content-type', 'application/octet-stream'); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('cache-control', 'no-store');
      return res.end(part);
    }
    const { status = 200, index, ...data } = await OPS[body.op](body);
    return send(res, status, data);
  } catch (e) {
    console.error('api/cloud:', body.op, e.message);
    return send(res, 502, { error: e instanceof blob.BlobStoreSuspendedError ? 'suspended' : 'storage', detail: String(e.message).slice(0, 200) });
  }
};
