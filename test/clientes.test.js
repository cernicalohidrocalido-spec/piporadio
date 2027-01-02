// Ejecutar con: node --test test/clientes.test.js (antes, npm install)
// Accesos por correo de Canta Tu Canción, con almacén, correo y ElevenLabs simulados.
const test = require('node:test');
const assert = require('node:assert');
const { createHmac, generateKeyPairSync, sign } = require('node:crypto');
const { Readable } = require('node:stream');
const real = require('@vercel/blob');

let file = null, tag = 0, reads = 0; const sent = [];
require.cache[require.resolve('@vercel/blob')].exports = { ...real,
  async get(p) { assert.equal(p, 'clientes.json'); reads++; return file && { stream: new Response(file.data).body, blob: { etag: 'W/' + file.etag } }; },
  async put(p, data, o) { if (file ? o.ifMatch !== file.etag : o.ifMatch) throw new real.BlobPreconditionFailedError(); file = { data, etag: '"' + ++tag + '"' }; },
};
require('nodemailer').createTransport = () => ({ sendMail: async m => { sent.push(m); } });
const lib = require('../api/_clientes.js'), cuenta = require('../api/cuenta.js'), admin = require('../api/clientes.js'), google = require('../api/_google.js'), sync = require('../api/sincronizar.js');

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
  file = null; sent.length = 0; lib.forget(); google.forget();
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

// ── Google ──
const CLIENT = '123-abc.apps.googleusercontent.com', pair = generateKeyPairSync('rsa', { modulusLength: 2048 }), other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
function card(more = {}, { key = pair.privateKey, head = {} } = {}) {
  const t = Math.floor(Date.now() / 1000), body = b64({ alg: 'RS256', kid: 'k1', ...head }) + '.' + b64({ iss: 'https://accounts.google.com', aud: CLIENT, email: 'Nueva@gmail.com', email_verified: true, iat: t, exp: t + 3600, ...more });
  return body + '.' + sign('RSA-SHA256', Buffer.from(body), key).toString('base64url');
}
const certs = t => { let n = 0; process.env.GOOGLE_CLIENT_ID = CLIENT; t.after(() => { delete process.env.GOOGLE_CLIENT_ID; }); t.mock.method(globalThis, 'fetch', async url => { if (!String(url).includes('googleapis')) return Response.json({ words: [] }); n++; return Response.json({ keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1' }] }); }); return () => n; };
const withGoogle = credencial => call(cuenta, { body: { op: 'google', credencial } });

test('solo vale una ficha firmada por Google, para esta página, vigente y con correo confirmado', async t => {
  const asked = certs(t), past = Math.floor(Date.now() / 1000) - 10;
  assert.equal(await google.verify(card()), 'nueva@gmail.com');
  const none = b64({ alg: 'none', kid: 'k1' }) + '.' + card().split('.')[1] + '.x';
  for (const bad of [card({ aud: 'otra' }), card({ iss: 'https://malo.com' }), card({ exp: past }), card({ email_verified: false }), card({ email_verified: 'true' }), card({}, { key: other.privateKey }), card({}, { head: { alg: 'HS256' } }), card({}, { head: { kid: 'k9' } }), none, '', null, 'a.b.c', {}]) assert.equal(await google.verify(bad), null);
  assert.ok(asked() <= 2);
  delete process.env.GOOGLE_CLIENT_ID; assert.equal(await google.verify(card()), null);
});

test('con el registro cerrado, Google solo deja entrar a los invitados', async t => {
  certs(t); await own({ op: 'add', mails: ['ana@gmail.com'] });
  const ana = await withGoogle(card({ email: 'ana@gmail.com' })); assert.equal(ana.status, 200);
  const me = await call(cuenta, { cookie: ana.cookie }); assert.deepEqual([me.plan, me.quedan], ['invitado', 20]);
  const before = tag, no = await withGoogle(card()); assert.equal(no.status, 403); assert.equal(no.cookie, undefined); assert.equal(tag, before);
  const out = await call(cuenta); assert.equal(out.status, 401); assert.deepEqual([out.google, out.codigos, out.abierto], [CLIENT, true, false]);
});

test('registro abierto: una canción gratis, y a quien se quita no vuelve a entrar', async t => {
  certs(t); await own({ op: 'add', mails: ['ana@gmail.com'] }); assert.equal((await own({ op: 'open', on: true })).open, true);
  const { cookie } = await withGoogle(card()), go = () => call(sync, { cookie, raw: Buffer.from('a'), headers: { 'content-type': 'multipart/form-data; boundary=x' } });
  const me = await call(cuenta, { cookie }); assert.deepEqual([me.plan, me.quedan, me.total], ['gratis', 1, 1]);
  assert.equal((await go()).status, 200); assert.equal((await go()).status, 402);
  await lib.change('pago', s => { s.people['nueva@gmail.com'].pago = { hasta: lib.now() + 100 }; }); assert.equal((await go()).quedan, 19);
  await own({ op: 'remove', mail: 'nueva@gmail.com' }); assert.equal((await withGoogle(card())).status, 403); assert.ok(!file.data.includes('nueva@'));
  await own({ op: 'add', mails: ['nueva@gmail.com'] }); const back = await withGoogle(card()); assert.equal((await call(cuenta, { cookie: back.cookie })).plan, 'invitado');
});

test('lo que se regala y los registros tienen tope', async t => {
  certs(t); await own({ op: 'add', mails: ['ana@gmail.com'] }); await own({ op: 'open', on: true });
  const { cookie } = await withGoogle(card()); let s = state();
  s.free = { m: lib.month(), n: 300 }; s.signs = { d: lib.day(), n: 60 }; file.data = JSON.stringify(s);
  assert.equal((await call(sync, { cookie, raw: Buffer.from('a'), headers: { 'content-type': 'multipart/form-data; boundary=x' } })).status, 429);
  assert.equal((await withGoogle(card({ email: 'otra@gmail.com' }))).status, 429); assert.equal((await withGoogle(card())).status, 200);
  delete process.env.GOOGLE_CLIENT_ID; await own({ op: 'open', on: false }); assert.equal((await own({ op: 'open', on: true })).status, 400);
});
