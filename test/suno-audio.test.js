// Ejecutar con: node --test test/suno-audio.test.js
// Comprueba cuándo se da por terminada una canción de Suno, sin red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ console, AbortSignal });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../suno-audio.js'), 'utf8'), ctx);
const read = (tracks, type = 'SUCCESS') => ctx.readSunoFeed({ code: 200, data: { type, response_data: tracks } });
const LIVE = 'https://audiopipe.suno.ai/?item_id=x', FILE = 'https://cdn1.suno.ai/x.mp3';
const first = { audio_url: FILE, duration: 186, status: 'first', extra_message: 'First audio generated successfully.' };

test('no descarga mientras el audio sigue en directo', () => {
  const t = { audio_url: 'https://tempfile.aiquickdraw.com/r/x', duration: '', status: 'text', extra_message: 'Text generated successfully.' };
  const r = read([t, t]);
  assert.deepEqual([r.complete, r.failed, r.tracks.some(x => x.done)], [false, false, false]);
});
test('espera a la segunda versión', () => {
  const r = read([first, { audio_url: LIVE, duration: '', status: 'first', extra_message: '' }]);
  assert.deepEqual([r.complete, r.tracks.map(t => t.done).join()], [false, 'true,false']);
});
test('terminada', () => {
  assert.equal(read([first, { audio_url: FILE, duration: '', status: 'first', extra_message: 'All generated successfully.' }]).complete, true);
  assert.equal(read([{ audio_url: FILE, title: 'sin más datos' }]).complete, true);
});
test('sin resultados todavía', () => {
  for (const pd of [null, {}, { data: { type: 'IN_PROGRESS' } }, { data: { type: 'SUCCESS', response_data: [] } }]) {
    const r = ctx.readSunoFeed(pd); assert.deepEqual([r.complete, r.failed], [false, false]);
  }
});
test('rechazada, aunque diga SUCCESS', () => {
  const bad = { audio_url: '', status: 'first', fail_message: 'Does Not Meet Guidelines' };
  const r = read([bad, bad]);
  assert.deepEqual([r.failed, r.error], [true, 'Does Not Meet Guidelines']);
  assert.equal(read([], 'FAILED').failed, true);
});
