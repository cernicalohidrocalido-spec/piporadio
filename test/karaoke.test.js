// Ejecutar con: node --test test/karaoke.test.js
// Comprueba la letra y los tiempos del karaoke, que no necesitan red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, indexedDB: undefined });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../karaoke.js'), 'utf8'), ctx);
const plain = x => JSON.parse(JSON.stringify(x));
// Respuesta de ElevenLabs con una palabra cada medio segundo
const reply = (text, at = w => w * 0.5) => {
  const words = text.split(/\s+/).map((t, i) => ({ text: t, start: at(i), end: at(i) + 0.4, loss: 0 }));
  return { words, characters: words.flatMap((w, i) => [...(i ? [{ text: ' ', start: w.start, end: w.start }] : []), ...Array.from(w.text).map((c, k, a) => ({ text: c, start: w.start + 0.4 * k / a.length, end: w.start + 0.4 * (k + 1) / a.length }))]) };
};

test('la letra queda sin etiquetas ni renglones vacíos', () => {
  assert.deepEqual(plain(ctx.karLyrics('[Verso 1]\nHola  amor \n\n[Coro: fuerte] Ven aquí\n---\n(ven, ven)')), ['Hola amor', 'Ven aquí', '(ven, ven)']);
});
test('une cada palabra con su tiempo', () => {
  const l = plain(ctx.karAlign(['Corazón mío', '¿dónde estás?'], reply('Corazón mío ¿dónde estás?')));
  assert.equal(l.length, 2);
  assert.ok(Math.abs(l[1].a - 1) < 0.01 && Math.abs(l[1].b - 1.9) < 0.01);
  assert.equal(l[1].w[0][0], '¿dónde');
});
test('aguanta una respuesta con el texto cambiado y rellena lo que falta', () => {
  const r = reply('corazon mio donde estas'); r.characters = []; r.words.splice(1, 1);
  const l = plain(ctx.karAlign(['Corazón mío', '¿Dónde — estás?'], r));
  const all = l.flatMap(x => x.w);
  assert.equal(all.length, 5);
  all.forEach((w, i) => { assert.ok(w[2] >= w[1]); if (i) assert.ok(w[1] >= all[i - 1][1]); });
});
test('avisa si la letra es de otra canción', () => assert.throws(() => ctx.karAlign(['una letra muy distinta'], { characters: [], words: reply('nada que ver aquí').words }), /no coincide/));
test('quita el silencio que quedó dentro de una palabra', () => {
  const env = new Float32Array(20 * 200); env.fill(0.3, 10 * 200, 11 * 200);
  const [l] = plain(ctx.karTidy([{ a: 2, b: 11, w: [['Hola', 2, 11]] }], env));
  assert.deepEqual([l.a, l.b], [10, 11]);
});
test('marcar a mano usa la voz para saber dónde acaba cada renglón', () => {
  const env = new Float32Array(40 * 200); env.fill(0.3, 5 * 200, 8 * 200); env.fill(0.3, 20 * 200, 23 * 200);
  const l = plain(ctx.karFromTaps(['uno dos tres', 'cuatro cinco'], [5, 20], 40, env));
  assert.deepEqual(l.map(x => [x.a, x.b]), [[5, 8], [20, 23]]);
  const sin = plain(ctx.karFromTaps(['uno dos tres', 'cuatro cinco'], [5, 20], 40, null));
  assert.ok(sin[0].b < 9);
});
test('un renglón no cruza a sus vecinos al moverlo', () => {
  const make = () => [ctx.karSpread('a b', 1, 2), ctx.karSpread('c d', 3, 4), ctx.karSpread('e f', 5, 6)];
  assert.equal(ctx.karMove(make(), 1, 9)[1].a, 4.9);
  assert.equal(ctx.karMove(make(), 1, 0)[1].a, 1.1);
  assert.equal(ctx.karShift(make(), -5)[0].a, 0);
});
test('la letra aparece antes de cantarse y se esconde en las pausas largas', () => {
  const s = ctx.karScript([ctx.karSpread('uno dos', 10, 12), ctx.karSpread('tres cuatro', 12.5, 14), ctx.karSpread('cinco seis', 40, 42)]);
  assert.equal(s.blocks.length, 2);
  assert.equal(ctx.karPose(s, 2), null);
  assert.equal(ctx.karPose(s, 8.5).dots, 2);
  assert.equal(ctx.karPose(s, 10.5).pos, 0);
  assert.equal(ctx.karPose(s, 12.5).pos, 1);
  assert.equal(ctx.karPose(s, 25), null);
  assert.equal(ctx.karPose(s, 41).pos, 2);
});
test('parte los renglones largos sin perder palabras', () => {
  const text = 'y aunque pase el tiempo y la distancia nos separe yo te seguiré queriendo igual';
  const rows = ctx.karSplit(ctx.karSpread(text, 0, 8));
  assert.ok(rows.length > 1 && rows.every(r => r.w.map(w => w[0]).join(' ').length <= 45));
  assert.equal(rows.flatMap(r => r.w.map(w => w[0])).join(' '), text);
});
test('mide cuánto se adelanta o atrasa la pista sin voz', () => {
  let n = 7; const rnd = () => (n = n * 16807 % 2147483647) / 2147483647;
  const beat = new Float32Array(60 * 200), voice = new Float32Array(60 * 200);
  for (let i = 0; i < beat.length; i += 40 + Math.floor(rnd() * 60)) for (let j = 0, v = 0.1 + rnd() * 0.2; j < 30 && i + j < beat.length; j++) beat[i + j] += v * Math.exp(-j / 8);
  for (let i = 2000; i < 9000; i++) voice[i] = 0.1 + 0.08 * Math.sin(i / 23);
  const song = beat.map((v, i) => v + voice[i]), late = beat.map((_, i) => beat[i - 50] || 0), early = beat.map((_, i) => beat[i + 90] || 0);
  const a = ctx.karOffset(song, late), b = ctx.karOffset(song, early), same = ctx.karOffset(song, beat), other = ctx.karOffset(song, beat.slice().reverse());
  assert.ok(Math.abs(a.lag - 0.25) < 0.011 && a.r > 0.3, JSON.stringify(a));
  assert.ok(Math.abs(b.lag + 0.45) < 0.011, JSON.stringify(b));
  assert.equal(same.lag, 0);
  assert.ok(other.r < 0.3, JSON.stringify(other));
});
