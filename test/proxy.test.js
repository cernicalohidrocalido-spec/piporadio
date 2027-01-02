// Ejecutar con: node --test test/proxy.test.js
// No sale a internet: la llamada al servicio externo está simulada.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const https = require('node:https');
const { PassThrough } = require('node:stream');
const handler = require('../api/proxy.js');

let sent, server, port, reply;
test.before(async () => {
  https.request = (opts, cb) => {
    const up = new PassThrough();
    up.setTimeout = () => up;
    const call = { ...opts, body: '', bytes: [] };
    sent.push(call);
    up.on('data', c => { call.body += c; call.bytes.push(c); });
    up.on('end', () => {
      const r = new PassThrough();
      r.statusCode = 200; r.headers = { 'content-type': reply || 'application/json' };
      cb(r); r.end('{"ok":true}');
    });
    return up;
  };
  server = http.createServer(handler).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
});
test.after(() => server.close());
test.beforeEach(() => { sent = []; reply = ''; });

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
    ['POST', 'udio', '/api/v2/extend', 'udioapi.pro', '{}'],
    ['POST', 'udio', '/api/v2/replace-section', 'udioapi.pro', '{}'],
    ['POST', 'udio', '/api/v2/upload-cover/generate', 'udioapi.pro', '{}'],
    ['GET', 'udio', '/api/v2/upload-cover/status?task_id=abc', 'udioapi.pro'],
    ['GET', 'udio', '/api/v2/feed?workId=abc-123', 'udioapi.pro'],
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

test('el audio de Suno pasa sin claves y solo si es audio', async () => {
  const song = q('audio', 'https://tempfile.aiquickdraw.com/r/abc.mp3');
  const headers = { ...SAME, authorization: 'Bearer k', 'x-api-key': 'k2' };
  for (const [type, status, out] of [['audio/mpeg', 200, 'audio/mpeg'], ['application/octet-stream', 200, 'audio/mpeg'], ['text/html', 502, 'application/json'], ['audio/x-"><b', 502, 'application/json']]) {
    reply = type;
    const res = await call('GET', song, headers);
    assert.deepEqual([res.statusCode, res.headers['content-type']], [status, out], type);
  }
  assert.deepEqual([sent[0].hostname, sent[0].path], ['tempfile.aiquickdraw.com', '/r/abc.mp3']);
  assert.ok(!('authorization' in sent[0].headers) && !('x-api-key' in sent[0].headers));
});

test('el audio se rechaza desde otros servidores o sitios', async () => {
  for (const url of ['https://otro.example/a.mp3', 'http://cdn1.suno.ai/a.mp3', 'https://cdn1.suno.ai:8443/a.mp3',
    'https://cdn1.suno.ai@otro.example/a.mp3', 'https://u:p@cdn1.suno.ai/a.mp3', 'https://cdn1.suno.ai.otro.example/a', '/a.mp3', ''])
    assert.equal((await call('GET', q('audio', url))).statusCode, 403, url);
  const song = q('audio', 'https://cdn1.suno.ai/a.mp3');
  assert.equal((await call('GET', song, { 'sec-fetch-site': 'none' })).statusCode, 403);
  assert.equal((await call('POST', song)).statusCode, 405);
  assert.equal(sent.length, 0);
});

test('la canción llega entera a MVSEP', async () => {
  const song = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0xc3, 0x28, 0x80, 0xfe]), type = 'multipart/form-data; boundary=x';
  const res = await call('POST', q('mvsep', '/api/separation/create'), { ...SAME, 'content-type': type }, song);
  assert.equal(res.statusCode, 200);
  assert.deepEqual([sent[0].hostname, sent[0].headers['content-type'], sent[0].headers['content-length']], ['mvsep.com', type, song.length]);
  assert.ok(Buffer.concat(sent[0].bytes).equals(song));
  assert.equal((await call('GET', q('mvsep', '/api/separation/get?hash=a-b.mp3'))).statusCode, 200);
  assert.equal((await call('GET', q('mvsep', '/api/app/user?api_token=k'))).statusCode, 403);
});

test('los resultados de MVSEP pasan solo desde sus servidores', async () => {
  reply = 'audio/mpeg';
  for (const [url, status] of [['https://de2.mvsep.com/storage/processed/90/a_vocals-back.mp3', 200], ['https://mvsep.com/storage/a.mp3', 200],
    ['https://de2.mvsep.com/otra/a.mp3', 403], ['https://mvsep.com.otro.example/storage/a.mp3', 403], ['https://otro.example/storage/mvsep.com', 403], ['http://mvsep.com/storage/a.mp3', 403]])
    assert.equal((await call('GET', q('audio', url))).statusCode, status, url);
});
