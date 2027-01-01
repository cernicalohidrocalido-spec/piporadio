// Ejecutar con: node --test test/proxy.test.js
// No sale a internet: la llamada al servicio externo está simulada.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const https = require('node:https');
const { PassThrough } = require('node:stream');
const handler = require('../api/proxy.js');

let sent, server, port;
test.before(async () => {
  https.request = (opts, cb) => {
    const up = new PassThrough();
    const call = { ...opts, body: '' };
    sent.push(call);
    up.on('data', c => { call.body += c; });
    up.on('end', () => {
      const r = new PassThrough();
      r.statusCode = 200; r.headers = { 'content-type': 'application/json' };
      cb(r); r.end('{"ok":true}');
    });
    return up;
  };
  server = http.createServer(handler).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
});
test.after(() => server.close());
test.beforeEach(() => { sent = []; });

const HOST = 'piporadio.vercel.app';
const SAME = { origin: 'https://' + HOST };
const q = (service, path) => `?service=${service}&path=${encodeURIComponent(path)}`;
function call(method, query, headers = SAME, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ port, host: '127.0.0.1', method, path: '/api/proxy' + query, headers: { host: HOST, ...headers } }, res => {
      res.resume(); res.on('end', () => resolve(res));
    });
    r.on('error', reject); r.end(body);
  });
}

test('pasan las llamadas que usa la app', async () => {
  const cases = [
    ['POST', 'udio', '/api/v2/generate', 'udioapi.pro', '{"title":"Canción"}'],
    ['GET', 'udio', '/api/feed?workId=abc-123', 'udioapi.pro'],
    ['GET', 'udio', '/api/v2/credits', 'udioapi.pro'],
    ['GET', 'udio', '/api/query-credits', 'udioapi.pro'],
    ['POST', 'anthropic', '/v1/messages', 'api.anthropic.com', '{"max_tokens":10}'],
  ];
  for (const [method, service, path, hostname, body] of cases) {
    sent = [];
    const res = await call(method, q(service, path), { ...SAME, authorization: 'Bearer k', 'x-api-key': 'k2' }, body);
    assert.equal(res.statusCode, 200, path);
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].hostname, sent[0].path, sent[0].method, sent[0].body], [hostname, path, method, body || '']);
    assert.equal(sent[0].headers.authorization, 'Bearer k');
    assert.equal(sent[0].headers['x-api-key'], 'k2');
  }
});

test('un GET del mismo sitio pasa sin Origin', async () => {
  const feed = q('udio', '/api/feed?workId=1');
  assert.equal((await call('GET', feed, { 'sec-fetch-site': 'same-origin' })).statusCode, 200);
  assert.equal((await call('GET', feed, { referer: `https://${HOST}/` })).statusCode, 200);
});

test('se rechazan otros sitios', async () => {
  for (const headers of [
    { origin: 'https://otro.example' },
    { origin: 'null' },
    { origin: `https://${HOST}.otro.example` },
    { origin: 'https://otro.example', 'sec-fetch-site': 'same-origin' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'none' },
    { referer: 'https://otro.example/' },
    {},
  ]) {
    for (const method of ['GET', 'OPTIONS']) {
      const res = await call(method, q('udio', '/api/query-credits'), headers);
      assert.equal(res.statusCode, 403, JSON.stringify(headers));
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }
  }
  assert.equal(sent.length, 0);
});

test('se rechazan otros destinos, rutas y métodos', async () => {
  const cases = [
    [403, 'GET', q('udio', '@otro.example/api/query-credits')],
    [403, 'GET', q('udio', '.otro.example/api/query-credits')],
    [403, 'GET', q('udio', ':8443/api/query-credits')],
    [403, 'GET', q('udio', '//otro.example/api/query-credits')],
    [403, 'GET', q('udio', 'https://otro.example/')],
    [403, 'GET', q('udio', '/api/otra')],
    [403, 'GET', q('udio', '/api/feed?workId=1&x=2')],
    [403, 'GET', q('udio', '/constructor')],
    [403, 'GET', '?service=udio'],
    [403, 'POST', q('anthropic', '/v1/files')],
    [400, 'GET', q('elevenlabs', '/v1/voices')],
    [400, 'GET', q('constructor', '/')],
    [400, 'GET', ''],
    [405, 'DELETE', q('udio', '/api/v2/generate')],
    [405, 'GET', q('anthropic', '/v1/messages')],
  ];
  for (const [status, method, query] of cases) {
    assert.equal((await call(method, query)).statusCode, status, method + ' ' + query);
  }
  assert.equal(sent.length, 0);
});
