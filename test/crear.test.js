// Ejecutar con: node --test test/crear.test.js
// Crear canción: estilos listos, voz según lo elegido, tonalidad, tempo y notas medidas de verdad.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../mastering-engine.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), html = read('index.html');
const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const ctx = vm.createContext({ document: { addEventListener() {} }, hasLyrics: f => f.lyrics.length > 10 });
vm.runInContext(cut('const TEMPLATES = {', '\n};\n') + '\n};\n' + cut('function buildSunoPrompt(form) {', '\n}\n') + '\n}\n' + read('crear.js') + ';Object.assign(globalThis, { TEMPLATES, styleVoice, keyName, noteName });', ctx);
const { TEMPLATES, buildSunoPrompt, keyName, noteName } = ctx;
const form = o => ({ prompt: '', lyrics: '', bpm: 100, key: 'A min', orchKnown: true, orchStyle: 'banda', sendBpm: true, sendKey: true, gender: 'male', instrumental: false, ...o });

test('los estilos no nombran artistas y se adaptan a la voz elegida', () => {
  for (const t of Object.values(TEMPLATES)) {
    assert.doesNotMatch([t.name, t.sub, t.genre, t.prompt].join(), /acosta|temerarios|chucos|fern[aá]ndez|luis miguel|apache/i);
    assert.doesNotMatch(buildSunoPrompt(form({ prompt: t.prompt, orchStyle: t.orchStyle, gender: 'female' })), /masculin|tenor|barítono/i, t.name);
    assert.doesNotMatch(buildSunoPrompt(form({ prompt: t.prompt, orchStyle: t.orchStyle, instrumental: true })), /\bvo(z|ces)\b/i, t.name);
  }
});
test('la descripción llega entera y solo se quitan nombres completos de artistas', () => {
  const own = 'Para Miguel y la liberación de mi pueblo, ' + 'con piano suave '.repeat(50) + 'FIN';
  assert.match(buildSunoPrompt(form({ prompt: own })), /Miguel y la liberación.*FIN$/);
  assert.equal(buildSunoPrompt(form({ prompt: 'Balada estilo Luis Miguel, con piano', orchKnown: false, sendBpm: false, sendKey: false })), 'Balada, con piano');
});
test('nombres de notas y tonalidades', () => {
  assert.deepEqual([keyName('Bb min'), keyName('F# maj'), noteName(60), noteName(45)], ['Si♭ menor', 'Fa♯ mayor', 'Do4', 'La2']);
});

const sr = 22050, hz = m => 440 * 2 ** ((m - 69) / 12);
test('mide tonalidad y tempo, y no los inventa si no hay música', () => {
  const x = new Float32Array(sr * 12), beat = 60 / 96, chords = [[0, 3, 7], [5, 8, 12], [7, 10, 14], [0, 3, 7]];
  for (let i = 0; i < x.length; i++) { const t = i / sr, b = Math.floor(t / beat); for (const c of chords[(b >> 2) % 4]) x[i] += 0.1 * Math.sin(2 * Math.PI * hz(62 + c) * t) * Math.exp(-(t % beat) * 4); }
  const r = M.listen([x], sr);
  assert.equal(r.key, 'D min'); assert.ok(Math.abs(r.bpm - 96) <= 1, r.bpm);
  const noise = Float32Array.from({ length: sr * 6 }, () => Math.random() * 0.2 - 0.1);
  assert.equal(M.estimateKey([noise], sr), null); assert.equal(M.voiceRange([noise], sr), null);
  assert.throws(() => M.listen([new Float32Array(sr * 3)], sr), /silencio/);
});
test('encuentra las notas que da una voz', () => {
  const notes = [45, 52, 57, 64], x = new Float32Array(sr * 8); let ph = 0;
  for (let i = 0; i < x.length; i++) { ph += 2 * Math.PI * hz(notes[Math.floor(i / sr / 2)]) / sr; for (let h = 1; h < 6; h++) x[i] += 0.1 * Math.sin(h * ph) / h; }
  const r = M.voiceRange([x], sr); assert.equal(r.low, 45); assert.equal(r.high, 64); assert.ok(r.sec > 7);
});
