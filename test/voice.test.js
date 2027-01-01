// Ejecutar con: node --test test/voice.test.js
// Comprueba las partes de «Cantar con mi voz» que no necesitan red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, indexedDB: undefined, TextDecoder, Response, Blob, DecompressionStream });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../voice.js'), 'utf8'), ctx);

// Volumen cada 5 ms: canta 3,8 s y calla 0,2 s, entre dos silencios.
const sung = (sec, lead = 0, tail = 0) => Float32Array.from({ length: (lead + sec + tail) * 200 }, (_, i) => {
  const t = i / 200 - lead; return t < 0 || t >= sec || t % 4 > 3.8 ? 0 : 0.2 + 0.1 * Math.sin(t * 7) + 0.05 * Math.sin(t * 1.3);
});

test('no envía los silencios largos', () => {
  const env = new Float32Array(90 * 200); env.set(sung(20), 10 * 200); env.set(sung(20), 50 * 200);
  const spans = ctx.vocalSpans(env);
  assert.equal(spans.length, 2);
  assert.ok(Math.abs(spans[0][0] - 9.5) < 0.1 && Math.abs(spans[0][1] - 30.3) < 0.4, String(spans[0]));
  assert.ok(Math.abs(spans[1][0] - 49.5) < 0.1, String(spans[1]));
});
test('parte la canción en silencios, sin huecos, en trozos de 3 a 30 segundos', () => {
  for (const len of [31, 61, 240]) {
    const spans = ctx.vocalSpans(sung(len));
    spans.forEach(([a, b], i) => {
      assert.ok(b - a <= 30.1 && b - a >= 2.9, len + ': ' + a + '-' + b);
      if (i) { assert.equal(a, spans[i - 1][1]); assert.ok(a % 4 > 3.75 || a % 4 < 0.05, 'corte en ' + a); }
    });
  }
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
test('mide la reverb de la voz original', () => {
  const dry = Float32Array.from({ length: 60 * 200 }, (_, i) => i / 200 % 3 < 2 ? 0.2 : 0);
  for (const [time, mix] of [[1, 0.2], [2, 0.5]]) {
    const k = Math.pow(10, -6 / (time * 200)); let e = 0;
    const orig = dry.map(d => { e = e * k + d * d * (1 - k); return d + mix * Math.sqrt(e); });
    const got = ctx.matchRoom(orig, dry);
    assert.ok(Math.abs(got.time - time) < time * 0.15 && Math.abs(got.mix - mix) < 0.07, JSON.stringify(got));
  }
  assert.ok(ctx.matchRoom(dry, dry).mix < 0.02, 'voz seca');
});
