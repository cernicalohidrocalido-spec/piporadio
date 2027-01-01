// Ejecutar con: node --test test/voice.test.js
// Comprueba las partes de «Cantar con mi voz» que no necesitan red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, TextDecoder, Response, Blob, DecompressionStream });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../voice.js'), 'utf8'), ctx);

// Volumen cada 5 ms: canta 3,8 s y calla 0,2 s, entre dos silencios.
const sung = (sec, lead = 0, tail = 0) => Float32Array.from({ length: (lead + sec + tail) * 200 }, (_, i) => {
  const t = i / 200 - lead; return t < 0 || t >= sec || t % 4 > 3.8 ? 0 : 0.2 + 0.1 * Math.sin(t * 7) + 0.05 * Math.sin(t * 1.3);
});

test('no envía el silencio de los extremos', () => {
  const [[a, b], ...more] = ctx.vocalSpans(sung(60, 20, 10));
  assert.equal(more.length, 0);
  assert.ok(Math.abs(a - 19.5) < 0.1 && b > 79 && b < 81, a + ' ' + b);
});
test('parte las canciones largas en un silencio, sin huecos ni trozos de más de 5 minutos', () => {
  const spans = ctx.vocalSpans(sung(700));
  assert.equal(spans.length, 3);
  spans.forEach(([a, b], i) => {
    assert.ok(b - a <= 285.1);
    if (i) { assert.equal(a, spans[i - 1][1]); assert.ok(a % 4 > 3.75 || a % 4 < 0.05, 'corte en ' + a); }
  });
});
test('una pista sin voz no se envía', () => assert.equal(ctx.vocalSpans(new Float32Array(2000)).length, 0));
test('mide el retraso de la voz nueva en los dos sentidos', () => {
  const o = sung(30, 1, 1), late = new Float32Array(o.length), early = new Float32Array(o.length);
  for (let i = 0; i < o.length; i++) { late[i] = (o[i - 12] || 0) / 3; early[i] = o[i + 8] || 0; }
  assert.equal(ctx.findLag(o, late), 0.06);
  assert.equal(ctx.findLag(o, early), -0.04);
});
test('reconoce la pista de voz por su nombre', () => {
  for (const n of ['vocals.mp3', 'stems/Vocal.mp3', 'voice.mp3']) assert.ok(ctx.isVocalStem(n), n);
  for (const n of ['no_vocals.mp3', 'instrumental.mp3', 'accompaniment.mp3', 'other.mp3']) assert.ok(!ctx.isVocalStem(n), n);
});
test('explica los errores de ElevenLabs', () => {
  const msg = (s, status, message) => ctx.elevenError(s, JSON.stringify({ detail: { status, message } })).message;
  assert.match(msg(401, 'quota_exceeded', 'This request exceeds your quota'), /créditos/);
  assert.match(msg(401, 'missing_permissions', 'missing the permission speech_to_speech'), /permiso: Voice Changer/);
  assert.match(msg(401, 'invalid_api_key', 'Invalid API key'), /no acepta la clave/);
  assert.match(ctx.elevenError(500, '<html>').message, /error 500/);
});
