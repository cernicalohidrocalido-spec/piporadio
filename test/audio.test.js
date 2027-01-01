// Ejecutar con: node --test test/audio.test.js (antes, npm install)
// Permisos para subir el audio temporal de los covers. No sale a internet.
const test = require('node:test');
const assert = require('node:assert');
const { getPayloadFromClientToken } = require('@vercel/blob/client');
const handler = require('../api/audio.js');

const H = { host: 'piporadio.vercel.app', origin: 'https://piporadio.vercel.app' };
async function call(method, body, headers = H) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(t) { this.data = JSON.parse(t); } };
  await handler({ method, headers, body }, res); return res;
}
const ask = pathname => ({ type: 'blob.generate-client-token', payload: { pathname, multipart: false, clientPayload: null } });
test.beforeEach(() => { process.env.BLOB_READ_WRITE_TOKEN = ['vercel', 'blob', 'rw', 'prueba', 'secreto'].join('_'); });

test('avisa si falta el almacén', async () => {
  assert.equal((await call('GET')).data.ready, true);
  delete process.env.BLOB_READ_WRITE_TOKEN;
  assert.equal((await call('GET')).data.ready, false);
  assert.equal((await call('POST', ask('cover/a.mp3'))).statusCode, 503);
});
test('el permiso es solo para audio, caduca y no revela la clave', async () => {
  const r = await call('POST', ask('cover/cancion.mp3')), p = getPayloadFromClientToken(r.data.clientToken);
  assert.equal(r.statusCode, 200);
  assert.deepEqual([p.pathname, p.allowedContentTypes, p.addRandomSuffix, p.ttlDays], ['cover/cancion.mp3', ['audio/*'], true, 1]);
  assert.ok(p.validUntil < Date.now() + 16 * 60000); assert.ok(!JSON.stringify(r.data).includes('secreto'));
});
test('rechaza lo demás', async () => {
  for (const p of ['otro/a.mp3', 'cover/../a.mp3', 'cover/a', undefined]) assert.equal((await call('POST', ask(p))).statusCode, 403);
  assert.equal((await call('POST', { type: 'blob.upload-completed', payload: {} })).statusCode, 403);
  for (const url of ['https://x.com/cover/a.mp3', 'https://a.public.blob.vercel-storage.com/otro/a.mp3', 5]) assert.equal((await call('DELETE', { url })).statusCode, 403);
  assert.equal((await call('POST', ask('cover/a.mp3'), { host: H.host, origin: 'https://malo.com' })).statusCode, 403);
  assert.equal((await call('PUT', {})).statusCode, 405);
});
