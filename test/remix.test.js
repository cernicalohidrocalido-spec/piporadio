// Ejecutar con: node --test test/remix.test.js
// Pedidos de cover, tramo y alargar, y edición de audio; sin red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, AbortSignal });
for (const f of ['studio.js', 'suno-audio.js', 'remix.js', 'editor.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
const get = name => vm.runInContext(name, ctx), EDIT = get('EDIT'), plain = x => JSON.parse(JSON.stringify(x));

test('el cover manda la letra exacta en modo personalizado', () => {
  const f = { lyrics: '[Coro] Letra nueva', instrumental: false, styleWeight: .7, name: 'Pura Candela', exclude: '', gender: '', weird: null, max: false };
  assert.deepEqual(plain(ctx.coverBody(f, 'chirp-v6-1', '', 'https://x/a.mp3', .8)), { upload_url: 'https://x/a.mp3', model: 'chirp-v6-1', custom_mode: true,
    make_instrumental: false, style_weight: .7, prompt: '[Coro] Letra nueva', title: 'Pura Candela', audio_weight: .8 });
  const i = ctx.coverBody({ ...f, instrumental: true }, 'chirp-v6-1', 'salsa', 'u', null);
  assert.ok(!('prompt' in i) && !('audio_weight' in i) && i.style === 'salsa');
});
test('cada pedido se consulta en su ruta', () => {
  assert.equal(ctx.sunoStatusPath('upcov1', ''), '/api/v2/upload-cover/status?task_id=upcov1');
  assert.equal(ctx.sunoStatusPath('x', 'cover'), '/api/v2/upload-cover/status?task_id=x');
  assert.equal(ctx.sunoStatusPath('x', 'replace'), '/api/v2/feed?workId=x');
  assert.equal(ctx.sunoStatusPath('gen1'), '/api/feed?workId=gen1');
});
test('límites del tramo', () => {
  assert.match(ctx.sectionError(0, 0, 200), /Marca/);
  assert.match(ctx.sectionError(10, 19, 200), /10 segundos/);
  assert.match(ctx.sectionError(10, 120, 200), /mitad/);
  assert.equal(ctx.sectionError(10, 25, 200), '');
});
test('rehacer un tramo solo manda la letra completa si cambió', () => {
  const s = { workId: 'g', lyrics: 'vieja' };
  const b = ctx.replaceBody(s, 'aud', { a: 70, b: 85.123, lyrics: 'nueva', note: '', full: 'vieja' });
  assert.deepEqual([b.origin_task_id, b.audio_id, b.infill_start_s, b.infill_end_s, b.lyrics, 'full_lyrics' in b, b.prompt.length > 0], ['g', 'aud', 70, 85.12, 'nueva', false, true]);
});
test('alargar con y sin letra', () => {
  assert.deepEqual(plain(ctx.extendBody({ workId: 'g', track: 1, name: 'A' }, { at: 90, lyrics: '', style: 'x' })), { origin_task_id: 'g', extend_audio_index: 1, custom_mode: false });
  assert.equal(ctx.extendBody({ workId: 'g', track: 0, name: 'A' }, { at: 90.456, lyrics: 'hola', style: '' }).extensionStartTime, 90.46);
});
test('tiempos escritos a mano', () => {
  assert.deepEqual(['1:23.5', '83,5', '0:05', 'x'].map(ctx.parseTime), [83.5, 83.5, 5, NaN]);
  assert.deepEqual([83.5, 5, 59.97, 125.3].map(ctx.showTime), ['1:23.5', '0:05', '1:00', '2:05.3']);
});

const SR = 8000, sine = (hz, sec) => Float32Array.from({ length: SR * sec }, (_, i) => Math.sin(2 * Math.PI * hz * i / SR));
const pitch = x => { let n = 0; for (let i = 1000; i < x.length - 1000; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return n * SR / (x.length - 2000); };
test('recortar, quitar, fundir e invertir', () => {
  const ch = [sine(200, 4)];
  assert.equal(EDIT.crop(ch, SR, 1, 3)[0].length, 2 * SR);
  assert.ok(Math.abs(EDIT.remove(ch, SR, 1, 3)[0].length - 2 * SR) <= SR * .011);
  const f = EDIT.fade(ch, SR, 1, 1)[0], top = (a, b) => Math.max(...f.slice(a, b).map(Math.abs));
  assert.ok(top(0, 400) < .05 && top(SR * 4 - 400) < .05 && top(SR * 2, SR * 2 + 400) > .99);
  assert.equal(EDIT.reverse(ch)[0][0], ch[0].at(-1)); assert.equal(ch[0][0], 0);
});
test('la velocidad cambia la duración; el tono solo si se pide', () => {
  for (const rate of [.7, .9, 1.25]) {
    const s = EDIT.stretch([sine(440, 4)], SR, rate)[0], r = EDIT.resample([sine(440, 4)], rate)[0];
    assert.ok(Math.abs(s.length - 4 * SR / rate) < 2); assert.ok(Math.abs(r.length - 4 * SR / rate) < 2);
    assert.ok(Math.abs(pitch(s) - 440) < 6, rate + ': ' + pitch(s)); assert.ok(Math.abs(pitch(r) - 440 * rate) < 6);
    assert.ok(Math.max(...s.map(Math.abs)) < 1.15);
  }
});
