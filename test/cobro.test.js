// Ejecutar con: node --test test/cobro.test.js (antes, npm install)
// La suscripción de Canta Tu Canción, con el almacén y Stripe simulados. Las firmas son las de verdad.
const test = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');
const { Readable } = require('node:stream');
const real = require('@vercel/blob');

let file = null, tag = 0;
require.cache[require.resolve('@vercel/blob')].exports = { ...real,
  async get() { return file && { stream: new Response(file.data).body, blob: { etag: file.etag } }; },
  async put(p, data, o) { if (file ? o.ifMatch !== file.etag : o.ifMatch) throw new real.BlobPreconditionFailedError(); file = { data, etag: '"' + ++tag + '"' }; },
};
// Un Stripe de mentira, con lo justo.
const Real = require('stripe'), db = {}; let n = 0;
const id = p => p + '_' + ++n, page = data => ({ data });
class Fake {
  constructor() { Object.assign(this, {
    webhooks: new Real('sk_test_x').webhooks,
    products: { retrieve: async i => db.product || (() => { throw Object.assign(new Error(), { code: 'resource_missing' }); })(), create: async x => db.product = x },
    prices: { list: async q => page(db.prices.filter(x => x.lookup_key === q.lookup_keys[0])), create: async x => { const r = { ...x, id: id('price') }; db.prices.push(r); return r; } },
    billingPortal: { configurations: { list: async () => page(db.portals), create: async x => { const r = { ...x, id: id('bpc') }; db.portals.push(r); return r; } }, sessions: { create: async x => ({ url: 'https://billing.stripe.com/' + x.customer }) } },
    webhookEndpoints: { list: async () => page(db.hooks), create: async x => { const r = { ...x, id: id('we'), secret: 'whsec_' + n }; db.hooks.push(r); return r; }, del: async i => { db.hooks = db.hooks.filter(x => x.id !== i); } },
    customers: { list: async q => page(db.customers.filter(x => x.email === q.email)), create: async x => { const r = { ...x, id: id('cus') }; db.customers.push(r); return r; } },
    subscriptions: { list: async q => page(db.subs.filter(x => x.customer === q.customer)), retrieve: async i => db.subs.find(x => x.id === i) },
    checkout: { sessions: { list: async q => page(db.sessions.filter(x => x.customer === q.customer && x.status === 'open')), expire: async i => { db.sessions.find(x => x.id === i).status = 'expired'; }, create: async x => { const r = { ...x, id: id('cs'), status: 'open', url: 'https://checkout.stripe.com/' + n }; db.sessions.push(r); return r; } } },
  }); }
}
require.cache[require.resolve('stripe')].exports = Fake;
const c = require('../api/_clientes.js'), k = require('../api/_cobro.js'), cobro = require('../api/cobro.js'), pago = require('../api/pago.js'), hook = require('../api/stripe.js'), cancion = require('../api/cancion.js'), cuenta = require('../api/cuenta.js'), admin = require('../api/clientes.js'), sync = require('../api/sincronizar.js');

const USER = 'felipe', PASS = 'clave-de-prueba-larga', WWW = 'www.cantatucancion.com', DAY = 86400, ANA = 'ana@gmail.com', NUE = 'nueva@gmail.com';
const owner = () => { const exp = String(c.now() + 600); return '__Host-pr_sesion=' + exp + '.' + createHmac('sha256', JSON.stringify(['sesion', USER, PASS])).update(exp).digest('hex'); };
async function call(fn, { body, cookie = '', host = WWW, method = body ? 'POST' : 'GET', headers = {}, raw } = {}) {
  const res = { h: {}, setHeader(a, v) { this.h[a.toLowerCase()] = v; }, end(t) { this.data = JSON.parse(t); } };
  const req = raw !== undefined ? Object.assign(Readable.from([Buffer.from(raw)]), { method: 'POST' }) : { method, body };
  req.headers = { host, origin: 'https://' + host, cookie, ...headers }; await fn(req, res); return { status: res.statusCode, ...res.data };
}
const own = (fn, body) => call(fn, { body, cookie: owner(), host: 'piporadio.vercel.app' });
const state = () => JSON.parse(file.data), edit = fn => { const s = state(); fn(s); file = { data: JSON.stringify(s), etag: '"' + ++tag + '"' }; c.forget(); };
const cookie = mail => c.sessionCookie(state(), mail).split(';')[0];
const ID = i => 'cancion-numero-' + i;
const go = (mail, i) => call(sync, { cookie: cookie(mail), raw: 'a', headers: { 'content-type': 'multipart/form-data; boundary=x', ...(i !== undefined && { 'x-cancion': ID(i) }) } });
const video = (mail, i) => call(cancion, { cookie: cookie(mail), body: { id: ID(i) } });
const me = mail => call(cuenta, { cookie: cookie(mail) });
const act = (mail, op) => call(pago, { cookie: cookie(mail), body: { op } });
// Alguien termina de pagar en la página de Stripe.
function pays(session = db.sessions.at(-1)) {
  session.status = 'complete'; const t = c.now(), sub = { id: id('sub'), livemode: k.live(), customer: session.customer, status: 'active', metadata: session.subscription_data.metadata, cancel_at_period_end: false, cancel_at: null, ended_at: null, items: { data: [{ current_period_start: t, current_period_end: t + 30 * DAY }] } };
  db.subs.push(sub); return sub;
}
function notice(sub, { type = 'customer.subscription.updated', secret = state().cobro.firma, at = c.now() } = {}) {
  const raw = JSON.stringify({ id: id('evt'), object: 'event', type, data: { object: type.startsWith('checkout') ? { subscription: sub.id, metadata: sub.metadata } : { ...sub, status: 'mentira' } } });
  return call(hook, { raw, headers: { origin: '', 'stripe-signature': `t=${at},v1=` + createHmac('sha256', secret).update(at + '.' + raw).digest('hex') } });
}
const renew = sub => { const i = sub.items.data[0]; i.current_period_start = i.current_period_end; i.current_period_end += 30 * DAY; };

test.beforeEach(async t => {
  Object.assign(db, { product: null, prices: [], portals: [], hooks: [], customers: [], subs: [], sessions: [] }); file = null; c.forget();
  Object.assign(process.env, { PIPORADIO_USER: USER, PIPORADIO_PASSWORD: PASS, BLOB_STORE_ID: 'x', ELEVENLABS_API_KEY: 'k', STRIPE_SECRET_KEY: 'sk_live_1' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-10T12:00:00Z') });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ words: [], characters: [] }));
  await own(admin, { op: 'add', mails: [ANA, NUE] }); edit(s => { s.people[NUE].via = 'google'; s.open = true; });
});

test('solo Felipe prepara Stripe, y repetirlo no duplica nada', async () => {
  for (const ck of ['', cookie(ANA)]) assert.equal((await call(cobro, { body: { op: 'preparar' }, cookie: ck })).status, 401);
  assert.equal((await act(NUE, 'suscribir')).status, 503);
  const r = await own(cobro, { op: 'preparar' }); assert.equal(r.status, 200); assert.ok(r.listo && r.vivo); assert.ok(!JSON.stringify(r).includes('whsec'));
  await own(cobro, { op: 'preparar' });
  assert.deepEqual(db.prices.map(x => [x.unit_amount, x.currency]), [[500, 'usd'], [800, 'usd']]); assert.equal(db.portals.length, 1); assert.equal(db.hooks.length, 1);
  assert.equal(state().cobro.firma, db.hooks[0].secret);
});

test('pagar da 20 canciones y un aviso falso no da nada', async () => {
  await own(cobro, { op: 'preparar' });
  const r = await act(NUE, 'suscribir'); assert.match(r.url, /checkout/); assert.equal(db.sessions[0].line_items[0].price, db.prices[0].id);
  assert.equal((await me(NUE)).plan, 'gratis');
  const sub = pays();
  for (const bad of [{ secret: 'whsec_malo' }, { at: c.now() - 3600 }]) assert.equal((await notice(sub, bad)).status, 400);
  assert.equal((await call(hook, { raw: '{}' })).status, 400); assert.equal((await me(NUE)).plan, 'gratis');
  assert.equal((await notice(sub, { type: 'checkout.session.completed' })).status, 200);
  const m = await me(NUE); assert.deepEqual([m.plan, m.quedan, m.pago.estado, m.pago.precio, m.pago.fecha], ['pago', 20, 'active', 5, sub.items.data[0].current_period_end]);
  const before = tag; await notice(sub); await notice(sub); assert.equal(tag, before); // repetidos no gastan escrituras
  assert.equal(state().fundadores.vivo, 1);
  assert.match((await act(NUE, 'suscribir')).url, /billing/); assert.equal(db.sessions.length, 1); // nunca dos suscripciones
  assert.match((await act(NUE, 'manejar')).url, /billing/); assert.equal((await act(ANA, 'manejar')).status, 404);
});

test('al volver de pagar funciona aunque el aviso no llegue', async () => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); pays();
  assert.equal((await act(NUE, 'revisar')).status, 200); assert.equal((await me(NUE)).plan, 'pago');
  assert.equal((await me(ANA)).plan, 'invitado');
});

test('los primeros 50 pagan 5 y los demás 8; abandonar el pago no gasta lugar', async () => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); await act(NUE, 'suscribir');
  assert.deepEqual(db.sessions.map(x => x.status), ['expired', 'open']); assert.equal(state().fundadores, undefined);
  edit(s => { s.fundadores = { vivo: 50 }; }); assert.equal((await me(NUE)).pago.precio, 8);
  await act(NUE, 'suscribir'); assert.equal(db.sessions.at(-1).line_items[0].price, db.prices[1].id);
});

test('gratis: una canción con todo; la segunda pide suscribirse', async () => {
  await own(cobro, { op: 'preparar' });
  assert.equal((await go(NUE, 1)).status, 200); assert.equal((await go(NUE, 1)).status, 200); assert.equal((await video(NUE, 1)).status, 200);
  for (const r of [await video(NUE, 2), await go(NUE, 2), await go(NUE)]) { assert.equal(r.status, 402); assert.equal(r.pagar, true); }
  await go(NUE, 1); await go(NUE, 1); assert.equal((await go(NUE, 1)).status, 429); // ni repetir sin fin
  assert.equal((await video(ANA, 7)).status, 200);
});

test('a mano también gasta la gratis, y lo que falla al sincronizar se devuelve', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }));
  assert.equal((await go(NUE, 1)).status, 502); assert.equal((await me(NUE)).quedan, 1);
  assert.equal((await go(ANA, 1)).status, 502); assert.equal((await me(ANA)).quedan, 20);
  assert.equal((await video(NUE, 2)).status, 200); assert.equal((await go(NUE, 2)).status, 502); assert.equal((await me(NUE)).quedan, 0);
  assert.equal((await video(NUE, 1)).status, 402); assert.equal((await video(NUE, 2)).status, 200);
  for (const bad of ['', '../x', null, 'x'.repeat(65)]) assert.equal((await call(cancion, { cookie: cookie(NUE), body: { id: bad } })).status, 400);
  assert.equal((await call(cancion, { body: { id: ID(1) } })).status, 401);
});

test('20 por mes de suscripción: repetir no gasta y la renovación da 20 nuevas', async t => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); const sub = pays(); await notice(sub);
  for (let i = 0; i < 20; i++) assert.equal((await go(NUE, i)).quedan, 19 - i);
  assert.equal((await go(NUE, 3)).status, 200); assert.equal((await go(NUE, 30)).status, 429); assert.equal((await video(NUE, 30)).status, 200);
  t.mock.timers.tick(19 * DAY * 1000); assert.equal((await me(NUE)).quedan, 0); // cambió el mes del calendario, no el suyo
  t.mock.timers.tick(11 * DAY * 1000); renew(sub); await notice(sub); assert.equal((await me(NUE)).quedan, 20);
});

test('si falla el cobro hay 3 días, sin canciones nuevas; al pagar vuelve', async t => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); const sub = pays(); await notice(sub); for (let i = 0; i < 20; i++) await go(NUE, i);
  t.mock.timers.tick(30 * DAY * 1000); renew(sub); sub.status = 'past_due'; await notice(sub);
  let m = await me(NUE); assert.deepEqual([m.plan, m.quedan, m.pago.estado], ['pago', 0, 'past_due']);
  t.mock.timers.tick(3 * DAY * 1000 + 1000); m = await me(NUE); assert.equal(m.plan, 'gratis'); assert.equal(m.pago.estado, 'past_due');
  assert.equal((await video(NUE, 3)).status, 200); // lo ya hecho se puede repetir
  sub.status = 'active'; await notice(sub); m = await me(NUE); assert.deepEqual([m.plan, m.quedan], ['pago', 20]);
  sub.status = 'past_due'; renew(sub); t.mock.timers.tick(30 * DAY * 1000); await notice(sub); t.mock.timers.tick(14 * DAY * 1000);
  sub.status = 'canceled'; sub.ended_at = c.now(); await notice(sub); assert.equal((await me(NUE)).plan, 'gratis'); assert.equal((await me(NUE)).pago.estado, undefined);
});

test('cancelar conserva el mes pagado y no más; volver cuesta el precio vigente', async t => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); const sub = pays(), end = sub.items.data[0].current_period_end; await notice(sub);
  sub.cancel_at = end; await notice(sub); let m = await me(NUE); assert.deepEqual([m.plan, m.pago.baja, m.pago.fecha], ['pago', true, end]);
  assert.equal((await own(admin, { op: 'remove', mail: NUE })).status, 409); // se le seguiría cobrando
  t.mock.timers.tick(30 * DAY * 1000 + 1000); assert.equal((await me(NUE)).plan, 'gratis');
  sub.status = 'canceled'; sub.ended_at = end; await notice(sub, { type: 'customer.subscription.deleted' });
  edit(s => { s.fundadores.vivo = 50; }); await act(NUE, 'suscribir'); const two = pays(); await notice(two); await notice(sub); // un aviso viejo no apaga la nueva
  m = await me(NUE); assert.deepEqual([m.plan, m.pago.precio], ['pago', 8]); assert.equal(db.customers.length, 1);
  two.status = 'canceled'; two.ended_at = c.now(); await notice(two); assert.equal((await me(NUE)).plan, 'gratis'); // cancelación inmediata
  assert.equal((await own(admin, { op: 'remove', mail: NUE })).status, 200); assert.equal((await notice(two)).status, 200);
});

test('en modo de prueba solo pagan los invitados y eso no vale al cobrar de verdad', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_1'; await own(cobro, { op: 'preparar' });
  assert.equal((await act(NUE, 'suscribir')).status, 503); assert.equal((await me(NUE)).pago.abierto, false);
  await act(ANA, 'suscribir'); await notice(pays()); assert.equal((await me(ANA)).plan, 'pago'); assert.deepEqual(state().fundadores, { prueba: 1 });
  process.env.STRIPE_SECRET_KEY = 'sk_live_1'; assert.equal((await me(ANA)).plan, 'invitado'); assert.equal((await act(ANA, 'suscribir')).status, 503);
  assert.equal((await own(cobro, { op: 'preparar' })).fundadores, 0);
});

test('suscripciones de otra cosa en la misma cuenta de Stripe no cuentan', async () => {
  await own(cobro, { op: 'preparar' }); await act(NUE, 'suscribir'); const sub = pays(); sub.metadata = { correo: NUE }; assert.equal((await notice(sub)).status, 200); assert.equal((await me(NUE)).plan, 'gratis');
});
