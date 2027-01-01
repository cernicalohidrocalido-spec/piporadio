// Ejecutar con: node --test test/studio.test.js
// Comprueba lo que se envía a Suno, sin red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../studio.js'), 'utf8'), ctx);

const base = { name: '', lyrics: '', instrumental: false, gender: '', exclude: '', weird: null, styleWeight: .7, duration: 200, autoDuration: false, max: true };
const body = f => ctx.sunoBody({ ...base, ...f }, 'chirp-v6-1', 'cumbia');

test('con letra manda duración y Modo Máx', () => {
  const b = body({ lyrics: '[Coro] Pura candela', exclude: 'rock', weird: 0, gender: 'female' });
  assert.deepEqual([b.prompt, b.style, b.duration, b.max_mode, b.tags, b.weirdness_constraint, b.gender],
    ['[Coro] Pura candela', 'cumbia', 200, true, 'rock', 0, 'female']);
});
test('sin letra no manda lo que Suno ignora', () => {
  const b = body({});
  assert.equal(b.gpt_description_prompt, 'cumbia');
  for (const k of ['prompt', 'duration', 'max_mode', 'gender', 'title', 'weirdness_constraint']) assert.ok(!(k in b), k);
});
test('en automático la duración la decide Suno', () => {
  assert.ok(!('duration' in body({ lyrics: '[Coro] Pura candela', autoDuration: true })));
});
test('orquestación automática según la descripción', () => {
  for (const [txt, want] of [['Cumbia sonidera', 'cumbia'], ['corrido norteño', 'norteno'], ['balada grupera', 'temerarios'], ['algo bonito', null]])
    assert.equal(ctx.detectOrch(txt), want);
});
test('cuenta el género que la descripción menciona primero', () => {
  for (const [txt, want] of [['Cumbia urbana moderna con toques de quebradita', 'cumbia'], ['Balada con guitarra acústica', ''], ['Balada grupera con banda', 'temerarios']])
    assert.equal(ctx.detectOrch(txt), want, txt);
});
test('la descripción manda, salvo que el género se elija a mano', () => {
  assert.equal(ctx.pickOrch('Cumbia urbana', 'samuray', false), 'cumbia');
  assert.equal(ctx.pickOrch('Cumbia urbana', 'samuray', true), 'samuray');
  assert.equal(ctx.pickOrch('algo bonito', 'samuray', false), 'samuray');
  assert.equal(ctx.pickOrch('algo bonito', 'auto', true), '');
  assert.equal(ctx.pickOrch('Balada íntima', 'samuray', false), '');
});
test('BPM escrito en la descripción', () => {
  for (const [txt, want] of [['Cumbia a 96 BPM, alegre', 96], ['BPM: 72', 72], ['120bpm', 120], ['sin número', 0], ['a 999 bpm', 0]])
    assert.equal(ctx.saidBpm(txt), want, txt);
});
