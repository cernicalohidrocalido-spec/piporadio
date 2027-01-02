// Ejecutar con: node --test test/cantar.test.js
// Enlaces, búsqueda de YouTube y cola: lo que no necesita navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const calls = []; let answer;
const ctx = vm.createContext({ document: { addEventListener() {} }, console, URLSearchParams, getAPIKey: () => 'clave', store: { set() {}, get: (k, d) => d }, fetch: async (url, o) => { calls.push([url, o]); return answer(url); } });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'cantar.js'), 'utf8'), ctx);
const plain = x => JSON.parse(JSON.stringify(x));
const ID = 'M7lc1UVf-VE';

test('reconoce los enlaces de YouTube y rechaza lo demás', () => {
  for (const u of [`https://www.youtube.com/watch?v=${ID}`, `https://youtu.be/${ID}?si=abc&t=3`, `youtube.com/watch?list=PL1&v=${ID}#x`, `https://m.youtube.com/shorts/${ID}`, `https://www.youtube.com/embed/${ID}?rel=0`, `https://music.youtube.com/watch?v=${ID}`, ` https://youtube.com/live/${ID} `]) assert.equal(ctx.ytId(u), ID, u);
  for (const u of ['', 'Sweet Caroline', `https://otro.com/watch?v=${ID}`, `https://notyoutube.com/watch?v=${ID}`, 'https://www.youtube.com/playlist?list=PL1234567890', 'https://youtu.be/corto', `https://youtube.com.otro.com/watch?v=${ID}`, 'https://youtu.be/"><script>x']) assert.equal(ctx.ytId(u), '', u);
});
test('la búsqueda añade «karaoke», limpia los títulos y no se repite', async () => {
  answer = url => ({ ok: true, json: async () => url.includes('/search?') ? { items: [{ id: { videoId: ID }, snippet: { title: 'Rock &amp; Roll &#39;78', channelTitle: 'Canal' } }, { id: { videoId: '"><img' } }] } : { items: [{ id: ID, contentDetails: { duration: 'PT3M58S' } }] } });
  const list = plain(await ctx.ytSearch('Querida'));
  assert.deepEqual(list.map(({ at, ...x }) => x), [{ t: 'y', id: ID, title: "Rock & Roll '78", by: 'Canal', sec: 238 }]);
  assert.match(calls[0][0], /q=Querida\+karaoke/); assert.ok(!calls[0][0].includes('clave'));
  await ctx.ytSearch('querida KARAOKE'); assert.equal(calls.length, 2);
});
test('explica los fallos de la clave', () => {
  const err = (reason, status = 403) => ctx.ytWhy(status, { error: { errors: [{ reason }] } });
  assert.match(err('quotaExceeded'), /100 al día/); assert.match(err('accessNotConfigured'), /activar/); assert.match(err('otra', 500), /500/);
  assert.match(ctx.ytWhy(400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }), /no reconoce/);
  assert.match(ctx.ytWhy(502, null), /502/);
});
test('los datos de YouTube no se guardan más de 30 días', () => {
  const day = 864e5, list = [{ t: 'y', id: ID, title: 'Nuevo', at: 90 * day }, { t: 'y', id: ID, title: 'Viejo', by: 'x', sec: 3, at: 50 * day }, { t: 'k', id: 5 }];
  assert.equal(ctx.ytStale(list, 100 * day).length, 1); assert.deepEqual(plain(list[1]), { t: 'y', id: ID, at: 50 * day });
});
test('la cola guardada descarta lo que no entiende', () => {
  assert.deepEqual(plain(ctx.cantClean([{ t: 'k', id: 3 }, { t: 'y', id: ID }, { t: 'y', id: 'x' }, null, { t: 'z' }])), [{ t: 'k', id: 3 }, { t: 'y', id: ID }]);
  assert.deepEqual(plain(ctx.cantClean({})), []);
});
test('no choca con el nombre YT que declara el script de YouTube', () => assert.doesNotThrow(() => vm.runInContext("if (!window['YT']) var YT = { loading: 0 };", Object.assign(ctx, { window: {} }))));
test('las búsquedas guardadas caducan a los 30 días y se limpian al leerlas', () => {
  const day = 864e5, list = [{ t: 'y', id: ID }], now = 100 * day;
  assert.deepEqual(plain(ctx.ytLoad([{ q: 'nueva', at: 90 * day, list }, { q: 'vieja', at: 60 * day, list }, { q: 'rota', at: 99 * day, list: [{ t: 'y', id: '<' }] }, null, { q: 5 }], now)).map(x => x.q), ['nueva']);
  assert.deepEqual(plain(ctx.ytLoad('x', now)), []);
});
