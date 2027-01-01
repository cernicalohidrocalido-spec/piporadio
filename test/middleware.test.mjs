// Ejecutar con: node --test test/middleware.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// Sin package.json, Node trataría middleware.js como CommonJS; se carga como módulo.
const src = readFileSync(new URL('../middleware.js', import.meta.url), 'utf8');
const { default: middleware } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

const USER = 'Felipe', PASS = 'una-clave-larga-ñ';
const SITE = 'https://piporadio.vercel.app';
test.beforeEach(() => { process.env.PIPORADIO_USER = USER; process.env.PIPORADIO_PASSWORD = PASS; });

const get = (path, cookie) => middleware(new Request(SITE + path, { headers: cookie ? { cookie } : {} }));
const login = (usuario, contrasena) => middleware(new Request(SITE + '/entrar', {
  method: 'POST', body: new URLSearchParams({ usuario, contrasena }),
}));
const passes = res => res.headers.get('x-middleware-next') === '1';
const session = async () => (await login(USER, PASS)).headers.get('set-cookie').split(';')[0];

test('sin sesión no se entrega nada', async () => {
  for (const path of ['/', '/index.html', '/mastering-engine.js', '/lib/lame.min.js', '/api/proxy?service=udio', '/API/proxy', '//api/proxy']) {
    const res = await get(path);
    assert.equal(res.status, 401, path);
    assert.ok(!passes(res), path);
  }
  assert.match((await get('/api/proxy')).headers.get('content-type'), /json/);
});

test('usuario y contraseña correctos abren la app y el proxy', async () => {
  const res = await login(' felipe', PASS + ' ');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/');
  assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  const cookie = await session();
  for (const path of ['/', '/mastering-engine.js', '/api/proxy?service=udio']) assert.ok(passes(await get(path, 'x=1; ' + cookie)), path);
  assert.ok((await get('/', cookie)).headers.get('set-cookie'));
});

test('datos incorrectos no entran', async () => {
  const bad = await Promise.all([login(USER, 'otra'), login('otro', PASS), login('', ''), login(USER, PASS.toUpperCase())]);
  for (const res of bad) { assert.equal(res.status, 401); assert.equal(res.headers.get('set-cookie'), null); }
  const res = await middleware(new Request(SITE + '/entrar', { method: 'POST', body: '{}' }));
  assert.equal(res.status, 401);
});

test('cookie alterada, vencida o de otra contraseña no sirve', async t => {
  const cookie = await session();
  const [name, value] = cookie.split('=');
  const [exp, mac] = value.split('.');
  for (const v of [`${+exp + 1}.${mac}`, `${exp}.`, exp, '', `${exp}.${'0'.repeat(64)}`]) assert.ok(!passes(await get('/', `${name}=${v}`)), v);
  process.env.PIPORADIO_PASSWORD = 'otra-clave-larga';
  assert.ok(!passes(await get('/', cookie)));
  process.env.PIPORADIO_PASSWORD = PASS;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 864e5 });
  assert.ok(!passes(await get('/', cookie)));
});

test('sin credenciales configuradas, o con contraseña corta, nadie entra', async () => {
  const cookie = await session();
  for (const [u, p] of [['', PASS], [USER, ''], [USER, 'corta']]) {
    process.env.PIPORADIO_USER = u; process.env.PIPORADIO_PASSWORD = p;
    assert.equal((await get('/', cookie)).status, 503);
    assert.equal((await get('/api/proxy', cookie)).status, 503);
    assert.equal((await login(u, p)).status, 503);
  }
});

test('salir borra la sesión', async () => {
  assert.match((await get('/salir', await session())).headers.get('set-cookie'), /Max-Age=0/);
});
