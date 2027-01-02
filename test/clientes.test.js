// Ejecutar con: node --test test/clientes.test.js (antes, npm install)
// Accesos por correo de Canta Tu Canción, con almacén, correo y ElevenLabs simulados.
const test = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');
const { Readable } = require('node:stream');
const real = require('@vercel/blob');

let file = null, tag = 0, reads = 0; const sent = [];
require.cache[require.resolve('@vercel/blob')].exports = { ...real,
  async get(p) { assert.equal(p, 'clientes.json'); reads++; return file && { stream: new Response(file.data).body, blob: { etag: 'W/' + file.etag } }; },
  async put(p, data, o) { if (file ? o.ifMatch !== file.etag : o.ifMatch) throw new real.BlobPreconditionFailedError(); file = { data, etag: '"' + ++tag + '"' }; },
};
require('nodemailer').createTransport = () => ({ sendMail: async m => { sent.push(m); } });
const lib = require('../api/_clientes.js'), cuenta = require('../api/cuenta.js'), admin = require('../api/clientes.js'), sync = require('../api/sincronizar.js');

const USER = 'felipe', PASS = 'clave-de-prueba-larga', WWW = 'www.cantatucancion.com';
const exp = String(Math.floor(Date.now() / 1000) + 600);
const owner = '__Host-pr_sesion=' + exp + '.' + createHmac('sha256', JSON.stringify(['sesion', USER, PASS])).update(exp).digest('hex');
async function call(fn, { body, cookie = '', host = WWW, method = body ? 'POST' : 'GET', headers = {}, raw } = {}) {
  const res = { h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(t) { this.data = JSON.parse(t); } };
  const req = raw ? Object.assign(Readable.from([raw]), { method: 'POST' }) : { method, body };
  req.headers = { host, origin: 'https://' + host, cookie, ...headers };
  await fn(req, res); return { status: res.statusCode, cookie: res.h['set-cookie']?.split(';')[0], ...res.data };
}
const own = body => call(admin, { body, cookie: owner, host: 'piporadio.vercel.app' });
const state = () => JSON.parse(file.data), token = link => link.split('#e=')[1];
const enter = async mail => (await call(cuenta, { body: { op: 'entrar', enlace: token((await own({ op: 'invite', mail })).link) } })).cookie;
const ask = async (t, correo) => { const p = call(cuenta, { body: { op: 'pedir', correo } }); for (let i = 0; i < 20; i++) { await new Promise(r => setImmediate(r)); t.mock.timers.tick(4000); } return p; };
test.beforeEach(() => {
  file = null; sent.length = 0; lib.forget();
  Object.assign(process.env, { PIPORADIO_USER: USER, PIPORADIO_PASSWORD: PASS, BLOB_STORE_ID: 'x', GMAIL_APP_PASSWORD: 'abcd efgh', ELEVENLABS_API_KEY: 'k-secreta' });
});

test('la lista solo la maneja la sesión de Piporadio', async () => {
  await own({ op: 'add', mails: ['Ana@Gmail.com '] });
  const ana = await enter('ana@gmail.com');
  for (const cookie of ['', ana, ana.replace('__Host-ctc_sesion', '__Host-pr_sesion')]) assert.equal((await call(admin, { body: { op: 'list' }, cookie })).status, 401);
  const r = await own({ op: 'add', mails: ['luis@hotmail.com', 'ana@gmail.com'] });
  assert.deepEqual(r.people.map(p => p.mail).sort(), ['ana@gmail.com', 'luis@hotmail.com']);
  assert.equal((await own({ op: 'add', mails: ['mal correo'] })).status, 400);
  assert.equal((await own({ op: 'add', mails: ['__proto__'] })).status, 400);
  assert.ok(!JSON.stringify(r).includes(state().secret));
});

test('la invitación abre la sesión; alterada, de otro uso o de alguien quitado, no', async () => {
  await own({ op: 'add', mails: ['ana@gmail.com', 'luis@hotmail.com'] });
  const link = token((await own({ op: 'invite', mail: 'ana@gmail.com' })).link), cookie = await enter('ana@gmail.com');
  const me = await call(cuenta, { cookie });
  assert.equal(me.status, 200); assert.equal(me.correo, 'ana@gmail.com'); assert.equal(me.quedan, 20); assert.ok(me.cookie);
  const [, e, m] = link.split('.'), luis = Buffer.from('luis@hotmail.com').toString('base64url');
  for (const bad of [`${luis}.${e}.${m}`, link.replace(e, +e + 9), cookie.split('=')[1], '', null, {}, 'x']) assert.equal((await call(cuenta, { body: { op: 'entrar', enlace: bad } })).status, 401);
  assert.equal((await call(cuenta, { cookie: '__Host-ctc_sesion=' + link })).status, 401);
  await own({ op: 'remove', mail: 'ana@gmail.com' });
  assert.equal((await call(cuenta, { cookie })).status, 401);
  await new Promise(r => setTimeout(r, 5)); await own({ op: 'add', mails: ['ana@gmail.com'] }); // volver a agregarla no revive lo anterior
  assert.equal((await call(cuenta, { cookie })).status, 401);
  assert.equal((await call(cuenta, { body: { op: 'entrar', enlace: link } })).status, 401);
});

test('el código llega por correo, entra y vence', async t => {
  await own({ op: 'add', mails: ['ana@gmail.com', 'luis@hotmail.com'] });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  assert.equal((await ask(t, ' ANA@gmail.com')).status, 200);
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'ana@gmail.com');
  const codigo = sent[0].subject.slice(0, 9), go = (correo, codigo) => call(cuenta, { body: { op: 'entrar', correo, codigo } });
  assert.match(codigo, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  assert.equal((await go('luis@hotmail.com', codigo)).status, 401);
  for (const bad of ['', null, 'AAAA-AAAA', [codigo, 1]]) assert.equal((await go('ana@gmail.com', bad)).status, 401);
  const r = await go('ana@gmail.com', codigo.toLowerCase().replace('-', ' ')); assert.equal(r.status, 200);
  assert.equal((await call(cuenta, { cookie: r.cookie })).correo, 'ana@gmail.com');
  t.mock.timers.tick(21 * 60000); assert.equal((await go('ana@gmail.com', codigo)).status, 401);
  t.mock.timers.tick(31 * 864e5); assert.equal((await call(cuenta, { cookie: r.cookie })).status, 401);
});

test('no se revela quién tiene acceso ni se puede llenar un buzón', async t => {
  await own({ op: 'add', mails: ['ana@gmail.com'] });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2027-02-10T12:00:00Z') });
  const no = await ask(t, 'nadie@gmail.com'), yes = await ask(t, 'ana@gmail.com');
  assert.deepEqual(no, yes); assert.equal(sent.length, 1);
  for (let i = 0; i < 8; i++) { t.mock.timers.tick(61000); assert.deepEqual(await ask(t, 'ana@gmail.com'), yes); }
  assert.equal(sent.length, 5);
});

test('los desconocidos no gastan el almacén', async t => {
  await own({ op: 'add', mails: ['ana@gmail.com'] });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-10T00:00:00Z') });
  reads = 0;
  for (let i = 0; i < 500; i++) { t.mock.timers.tick(10000); await call(cuenta, { body: { op: 'entrar', correo: 'x' + i + '@gmail.com', codigo: 'AAAAAAAA' } }); }
  assert.ok(reads <= 200, String(reads));
});

test('sincronizar usa la clave del servidor y respeta el límite de cada persona', async t => {
  await own({ op: 'add', mails: ['ana@gmail.com', 'luis@hotmail.com'] });
  const ana = await enter('ana@gmail.com'), luis = await enter('luis@hotmail.com'); let ok = true, seen;
  t.mock.method(globalThis, 'fetch', async (url, o) => { seen = { url, ...o }; return ok ? Response.json({ words: [{ text: 'hola', start: 0, end: 1 }], characters: [], loss: 1 }) : new Response('k-secreta', { status: 500 }); });
  const go = (cookie, raw = Buffer.from('audio'), headers = { 'content-type': 'multipart/form-data; boundary=x' }) => call(sync, { cookie, raw, headers });
  assert.equal((await go('')).status, 401); assert.equal((await go(owner)).status, 401); assert.equal(seen, undefined);
  assert.equal((await go(ana, Buffer.alloc(4.5e6))).status, 413); assert.equal((await go(ana, Buffer.from('x'), { origin: 'https://malo.com' })).status, 403);
  const r = await go(ana); assert.equal(r.status, 200); assert.equal(r.quedan, 19); assert.equal(r.words.length, 1);
  assert.equal(seen.url, 'https://api.elevenlabs.io/v1/forced-alignment'); assert.equal(seen.headers['xi-api-key'], 'k-secreta');
  ok = false; const bad = await go(ana); assert.equal(bad.status, 502); assert.ok(!JSON.stringify(bad).includes('secreta'));
  assert.equal(lib.songs(state().people['ana@gmail.com']), 1); // lo que falla no cuenta
  ok = true; const all = await Promise.all(Array.from({ length: 4 }, () => go(ana))); assert.ok(all.every(x => x.status === 200));
  for (let i = 0; i < 15; i++) await go(ana);
  assert.equal((await go(ana)).status, 429); assert.equal((await go(luis)).quedan, 19);
  delete process.env.ELEVENLABS_API_KEY; assert.equal((await go(luis)).status, 503);
});

test('el límite del mes deja sitio para entrar y para agregar gente', async () => {
  await own({ op: 'add', mails: ['ana@gmail.com'] }); const ana = await enter('ana@gmail.com'), s = state();
  s.ops.n = 200; file.data = JSON.stringify(s);
  const r = await call(sync, { cookie: ana, raw: Buffer.from('a'), headers: { 'content-type': 'multipart/form-data; boundary=x' } }); assert.equal(r.status, 429);
  assert.equal((await own({ op: 'add', mails: ['luis@hotmail.com'] })).people.length, 2);
});
