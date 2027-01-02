// Ejecutar con: node --test test/cloud.test.js (antes, npm install)
// La nube contra un almacén simulado en memoria. No sale a internet.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const real = require('@vercel/blob');

const box = new Map(); let tag = 0, ranges = true;
const fake = { ...real,
  async get(p, { headers } = {}) {
    const b = box.get(p), m = ranges && /bytes=(\d+)-(\d+)/.exec(headers?.range); if (!b) return null;
    return { stream: new Response(m ? b.data.subarray(+m[1], +m[2] + 1) : b.data).body, headers: new Headers(m ? { 'content-range': 'x' } : {}), blob: { etag: 'W/' + b.etag } };
  },
  async head(p) { const b = box.get(p); if (!b) throw new real.BlobNotFoundError(); return { size: b.size }; },
  async put(p, data, o) {
    const b = box.get(p);
    if (b && !o.allowOverwrite) throw new real.BlobError('exists');
    if (o.ifMatch && b?.etag !== o.ifMatch) throw new real.BlobPreconditionFailedError();
    box.set(p, { data, size: data.length, etag: '"' + ++tag + '"', uploadedAt: new Date() });
  },
  async del(list) { for (const p of [].concat(list)) box.delete(p); },
  async list({ prefix }) { return { blobs: [...box].filter(([p]) => p.startsWith(prefix)).map(([pathname, b]) => ({ pathname, ...b })), hasMore: false }; },
  async issueSignedToken(o) { return o; },
  async presignUrl(t, o) { return { presignedUrl: 'https://almacen/' + o.operation + '/' + o.pathname }; },
};
require.cache[require.resolve('@vercel/blob')].exports = fake;
const handler = require('../api/cloud.js'), audio = require('../api/audio.js');

const USER = 'felipe', PASS = 'clave-de-prueba-larga';
Object.assign(process.env, { PIPORADIO_USER: USER, PIPORADIO_PASSWORD: PASS });
const exp = String(Math.floor(Date.now() / 1000) + 600);
const cookie = '__Host-pr_sesion=' + exp + '.' + createHmac('sha256', JSON.stringify(['sesion', USER, PASS])).update(exp).digest('hex');
const H = { host: 'piporadio.vercel.app', origin: 'https://piporadio.vercel.app', cookie };
async function call(body, headers = H, fn = handler, method = 'POST') {
  const res = { setHeader() {}, end(t) { this.data = JSON.parse(t); } };
  await fn({ method, headers, body }, res); return { status: res.statusCode, ...res.data };
}
const h = c => c.repeat(64), file = (c, size = 1000) => ({ h: h(c), size, type: 'audio/mpeg' });
const upload = f => box.set('archivos/' + f.h, { size: f.size, uploadedAt: new Date() });
const save = (id, base, files = {}, meta = {}) => call({ op: 'save', id, base, files, meta: { id: +id, ...meta } });
const index = () => JSON.parse(box.get('indice.json').data);
test.beforeEach(() => { box.clear(); process.env.BLOB_STORE_ID = 'store_x'; });

test('sin sesión, desde otro sitio o sin almacén no hay nada que ver', async () => {
  assert.equal((await call({ op: 'sync' }, { ...H, cookie: '' })).status, 401);
  assert.equal((await call({ op: 'sync' }, { ...H, cookie: cookie.slice(0, -1) + (cookie.endsWith('0') ? '1' : '0') })).status, 401);
  assert.equal((await call({ op: 'sync' }, { ...H, origin: 'https://malo.com' })).status, 403);
  assert.equal((await call({ op: 'constructor' })).status, 400);
  delete process.env.BLOB_STORE_ID;
  assert.equal((await call({ op: 'sync' })).ready, false);
});
test('acepta la sesión que da middleware.js', async () => {
  const mw = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../middleware.js'), 'utf8')));
  const r = await mw.default(new Request('https://piporadio.vercel.app/entrar', { method: 'POST', body: new URLSearchParams({ usuario: USER, contrasena: PASS }) }));
  assert.equal((await call({ op: 'sync' }, { ...H, cookie: r.headers.get('set-cookie').split(';')[0] })).status, 200);
});
test('guarda, entrega solo lo nuevo y no deja pisar otra versión', async () => {
  const a = file('a');
  assert.deepEqual((await save('1', 0, { audio: a })).missing, [a.h]);
  assert.deepEqual(Object.keys((await call({ op: 'upload', files: [a] })).urls), [a.h]); upload(a);
  assert.equal((await save('1', 0, { audio: a }, { name: 'Uno' })).rev, 1);
  assert.deepEqual((await call({ op: 'upload', files: [a] })).urls, {});
  const s = await call({ op: 'sync', known: { 9: 3 } });
  assert.equal(s.items[1].meta.name, 'Uno'); assert.equal(s.used, 1000); assert.deepEqual(s.lost, ['9']);
  assert.deepEqual((await call({ op: 'sync', known: { 1: 1 } })).items, {});
  const clash = await save('1', 0, {}, { name: 'Otra' });
  assert.equal(clash.status, 409); assert.equal(clash.item.meta.name, 'Uno');
});
test('dos computadoras a la vez: ninguna pierde lo suyo', async () => {
  await Promise.all(['1', '2', '3'].map(id => save(id, 0)));
  assert.deepEqual(Object.keys(index().items), ['1', '2', '3']);
});
test('al cambiar o eliminar borra los archivos que ya nadie usa', async () => {
  const a = file('a'), b = file('b'); upload(a); upload(b);
  await save('1', 0, { audio: a, pistas: [{ ...b, name: 'voz.mp3' }] }); await save('2', 0, { audio: a });
  await save('1', 1, { audio: a });
  assert.ok(!box.has('archivos/' + b.h));
  await call({ op: 'remove', id: '1' }); assert.ok(box.has('archivos/' + a.h));
  await call({ op: 'remove', id: '2' }); assert.ok(!box.has('archivos/' + a.h));
  assert.deepEqual([index().items[1].gone, index().items[1].rev], [true, 3]);
});
test('se detiene antes del límite gratis', async () => {
  const big = [...'123456789'].map(c => file(c, 99e6));
  for (const [i, f] of big.entries()) { upload(f); assert.equal((await save(String(i + 1), 0, { audio: f })).status, 200); }
  assert.equal((await call({ op: 'upload', files: [file('0', 20e6)] })).error, 'full');
  const ix = index(); ix.ops.n = 1700; box.get('indice.json').data = JSON.stringify(ix);
  assert.equal((await save('50', 0)).error, 'month');
});
test('si el índice no se puede leer, no lo reemplaza', async () => {
  box.set('indice.json', { data: '{}', etag: '"z"' });
  assert.equal((await save('1', 0)).status, 502); assert.equal(box.get('indice.json').data, '{}');
});
test('limpia las subidas que quedaron a medias', async () => {
  await save('1', 0); const ix = index(); ix.cleaned = 0; box.get('indice.json').data = JSON.stringify(ix);
  box.set('archivos/' + h('c'), { size: 1, uploadedAt: new Date(0) }); upload(file('d'));
  await save('2', 0);
  assert.ok(!box.has('archivos/' + h('c'))); assert.ok(box.has('archivos/' + h('d')));
});
test('las pistas de Mezclar cuentan como de la canción', async () => {
  const a = file('a'), b = file('b'); upload(a); upload(b);
  assert.equal((await save('1', 0, { mezcla: [{ ...a, name: 'Voz', shift: 0.2 }, { ...b, name: 'Bajo' }] })).used, 2000);
  await save('1', 1); assert.ok(!box.has('archivos/' + a.h));
});
test('rechaza datos raros', async () => {
  for (const [id, files] of [['__proto__', {}], ['1', { otro: file('a') }], ['1', { audio: { h: '../x', size: 1 } }], ['1', { pistas: 'x' }]]) assert.equal((await save(id, 0, files)).status, 400);
  assert.equal((await call({ op: 'url', h: '../indice.json' })).status, 400);
  assert.match((await call({ op: 'url', h: h('a') })).url, /get\/archivos\/a+$/);
});
test('entrega un archivo a trozos, respete o no el almacén el rango pedido', async () => {
  const data = Buffer.alloc(7e6, 1).fill(2, 3e6, 6e6).fill(3, 6e6); box.set('archivos/' + h('a'), { data, size: data.length, etag: '"a"' });
  const get = async (from, hash = h('a'), headers = H, len) => { const res = { setHeader() {}, end(t) { this.data = t; } }; await handler({ method: 'POST', headers, body: { op: 'chunk', h: hash, from, len } }, res); return res; };
  for (const on of [true, false]) {
    ranges = on;
    assert.ok(Buffer.concat([(await get(0)).data, (await get(3e6)).data, (await get(6e6)).data]).equals(data));
  }
  assert.equal((await get(0, h('a'), H, 10)).data.length, 10); assert.equal((await get(0, h('a'), H, 5e6)).statusCode, 400);
  assert.equal((await get(0, h('b'))).statusCode, 404); assert.equal((await get(-1)).statusCode, 400); assert.equal((await get(0, '../indice.json')).statusCode, 400);
  assert.equal((await get(0, h('a'), { ...H, cookie: '' })).statusCode, 401);
});
test('copia temporal de los covers', async () => {
  const r = await call({ ext: 'mp3', size: 5 }, H, audio);
  assert.match(r.put, /put\/cover\/[0-9a-f-]{36}\.mp3$/); assert.match(r.url, /get\/cover\//);
  assert.equal((await call({ ext: 'html', size: 5 }, H, audio)).status, 403);
  assert.equal((await call({ path: 'indice.json' }, H, audio, 'DELETE')).status, 403);
  assert.equal((await call({ path: r.path }, H, audio, 'DELETE')).status, 200);
  assert.equal((await call({ ext: 'mp3', size: 5 }, { ...H, cookie: '' }, audio)).status, 401);
});

// ── Unir cambios, en el navegador ──
const ctx = vm.createContext({ document: { addEventListener() {} }, console, indexedDB: undefined });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../cloud.js'), 'utf8'), ctx);
const merge = (...a) => JSON.parse(JSON.stringify(ctx.cloudMerge(...a)));
const base = { name: 'A', vote: 0, lyrics: 'x', karaoke: { at: 1 } }, f0 = { audio: file('a'), fondo: file('b') };
test('une cambios distintos y separa los que chocan', () => {
  assert.deepEqual(merge(base, { ...base, vote: 1 }, { ...base, karaoke: { at: 2 } }, f0, f0, f0).meta, { ...base, vote: 1, karaoke: { at: 2 } });
  assert.equal(merge(base, { ...base, karaoke: { at: 3 } }, { ...base, karaoke: { at: 2 } }, f0, f0, f0), null);
  assert.equal(merge(base, { ...base, lyrics: 'y' }, { ...base, karaoke: { at: 2 } }, f0, f0, f0), null);
  const mine = { audio: f0.audio };
  assert.deepEqual(merge(base, base, { ...base, name: 'B' }, f0, mine, f0), { meta: { ...base, name: 'B' }, files: mine });
  assert.equal(merge(base, base, { ...base, karaoke: { at: 2 } }, f0, mine, f0), null);
  assert.equal(merge(null, { ...base, lyrics: 'y' }, base, {}, f0, f0), null);
  assert.ok(merge(null, { karaoke: { at: 1 }, lyrics: 'x', vote: 0, name: 'A' }, base, {}, f0, f0));
});
test('un choque en la mezcla también se separa', () => {
  const m = v => ({ ...base, mezcla: { Voz: { vol: v } } });
  assert.equal(merge(base, m(50), m(80), f0, f0, f0), null);
  assert.deepEqual(merge(base, m(50), { ...base, vote: 1 }, f0, f0, f0).meta, { ...m(50), vote: 1 });
});
test('el logo y los videos guardados se unen sin perder nada', () => {
  const set = (...a) => JSON.parse(JSON.stringify(ctx.cloudSetMerge(...a))), y = id => ({ t: 'y', id });
  const was = { id: 0, pr_kar_brand: { logo: 'x' }, pr_yt: [y('a')] };
  assert.deepEqual(set(undefined, { id: 0 }, was), was); // computadora nueva
  assert.deepEqual(set(was, { ...was, pr_kar_brand: { logo: '' } }, was).pr_kar_brand, { logo: '' });
  assert.deepEqual(set(was, { ...was, pr_yt: [y('a'), y('b')] }, { ...was, pr_yt: [y('c'), y('a')] }).pr_yt, [y('c'), y('a'), y('b')]);
});
