// Ejecutar con: node --test test/middleware.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';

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

const PUBLIC = 'https://cantatucancion.com';
const at = (url, init) => middleware(new Request(url, init));

test('la página pública se abre sin contraseña, también si falta configurarla', async () => {
  const files = readdirSync(new URL('../canta/', import.meta.url));
  delete process.env.PIPORADIO_PASSWORD;
  for (const site of [SITE, PUBLIC]) for (const f of ['', ...files]) assert.ok(passes(await at(`${site}/canta/${f}`)), f);
  for (const site of [PUBLIC, 'https://www.cantatucancion.com']) {
    assert.equal((await at(site + '/?x=1')).headers.get('x-middleware-rewrite'), site + '/canta/index.html');
  }
});

test('la página pública solo pide archivos que son públicos', async () => {
  const html = readFileSync(new URL('../canta/index.html', import.meta.url), 'utf8');
  const used = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map(m => m[1]);
  assert.ok(used.length >= 5);
  for (const path of used) assert.ok(passes(await at(PUBLIC + path)), path);
});

test('por el dominio público no se llega a Piporadio, ni con su sesión', async () => {
  const cookie = await session();
  for (const path of ['/index.html', '/api/proxy?service=udio', '/api/cloud', '/api/audio', '/api/clientes', '/api/cuenta/', '/API/cuenta', '/middleware.js', '/package.json', '/canta/otro.js', '//api/proxy', '/lib/../api/cloud']) {
    for (const headers of [{}, { cookie }]) {
      const res = await at(PUBLIC + path, { headers });
      assert.ok(!passes(res) && !res.headers.get('x-middleware-rewrite'), path);
      assert.equal(res.headers.get('location'), '/', path);
    }
  }
  assert.ok(!passes(await at(PUBLIC + '/canta/', { method: 'POST', body: 'x' })));
});

test('las herramientas solo se abren a quien tiene acceso', async t => {
  const asked = []; let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, o) => { asked.push([url.href, o.headers.cookie]); if (!status) throw new Error('caído'); return new Response('{}', { status }); });
  const open = () => at(PUBLIC + '/herramientas', { headers: { cookie: 'a=1' } });
  assert.equal((await open()).headers.get('x-middleware-rewrite'), PUBLIC + '/index.html');
  assert.deepEqual(asked[0], [PUBLIC + '/api/cuenta', 'a=1']);
  for (const [s, to] of [[401, '/entrar'], [503, '/entrar#error'], [0, '/entrar#error']]) {
    status = s; const res = await open(); assert.equal(res.headers.get('location'), to); assert.ok(!res.headers.get('x-middleware-rewrite'));
  }
  assert.equal((await at(PUBLIC + '/entrar')).headers.get('x-middleware-rewrite'), PUBLIC + '/canta/entrar.html');
  for (const p of ['/api/cuenta', '/api/sincronizar']) assert.ok(passes(await at(PUBLIC + p, { method: 'POST', body: 'x' })));
  assert.equal((await get('/herramientas')).status, 401); // en piporadio.vercel.app sigue haciendo falta su contraseña
  assert.equal((await get('/api/cuenta')).status, 401);
});

test('la versión para clientes encuentra todos sus archivos', async () => {
  const root = new URL('../', import.meta.url), html = readFileSync(new URL('index.html', root), 'utf8');
  const used = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^":]+)"/g)].map(m => m[1]);
  assert.ok(used.length > 20);
  const lib = readdirSync(new URL('lib/', root), { recursive: true }).map(f => 'lib/' + f).filter(f => /\.(m?js|wasm|onnx|woff2)$/.test(f));
  for (const f of [...used, ...lib, 'mastering-engine.js', 'tono-worker.js', 'coros.mjs']) assert.ok(passes(await at(PUBLIC + '/' + f)), f);
});

test('parecerse a la ruta pública no quita la contraseña', async () => {
  for (const path of ['/canta/../index.html', '/canta/%2e%2e/karaoke.js', '/canta/..%2findex.html', '/canta//index.html', '/cantar.js', '/canta.html', '/CANTA/', '/canta/karaoke.js']) {
    assert.equal((await get(path)).status, 401, path);
  }
  for (const host of ['https://app.cantatucancion.com', 'https://cantatucancion.com.evil.test']) assert.equal((await at(host + '/')).status, 401, host);
});
