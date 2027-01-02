// Ejecutar con: node --test test/inicio.test.js
// Librería, avisos, dueto y miniatura: lo que no necesita navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const ctx = vm.createContext({ crypto: globalThis.crypto, document: { addEventListener() {} }, console, indexedDB: undefined });
for (const f of ['studio.js', 'voice.js', 'choir-edit.js', 'karaoke-tono.js', 'karaoke-limpiar.js', 'karaoke-publicar.js', 'karaoke-estilo.js', 'karaoke.js', 'inicio.js', 'cantar.js']) vm.runInContext(read(f), ctx);
const plain = x => JSON.parse(JSON.stringify(x));

test('la Librería busca sin importar acentos ni mayúsculas', () => {
  const songs = [{ id: 1, name: 'Corazón herido', lyrics: 'bajo la luna' }, { id: 2, name: 'Árbol', karaoke: {} }, { id: 3, name: 'Zacatecas', vote: 1 }];
  const ids = o => plain(ctx.libFilter(songs, o)).map(s => s.id);
  assert.deepEqual(ids({ q: 'CORAZON luna' }), [1]);
  assert.deepEqual(ids({ kind: 'karaoke' }), [2]);
  assert.deepEqual(ids({ kind: 'like' }), [3]);
  assert.deepEqual(ids({ sort: 'name' }), [2, 1, 3]);
  assert.deepEqual(ids({}), [3, 2, 1]);
});
test('en el ZIP no se repiten nombres', () => assert.deepEqual(plain(ctx.zipNames(['a.mp3', 'A.mp3', 'a (2).mp3', 'b'])), ['a.mp3', 'A (2).mp3', 'a (2) (2).mp3', 'b']));
test('el emoji de un aviso se cambia por su tipo', () => {
  assert.deepEqual(plain(ctx.toastParts('⚠️ Falta la pista')), { kind: 'warn', text: 'Falta la pista' });
  assert.deepEqual(plain(ctx.toastParts('✅ Lista')), { kind: 'ok', text: 'Lista' });
  assert.deepEqual(plain(ctx.toastParts('Cancelado')), { kind: 'info', text: 'Cancelado' });
});
test('cada renglón conserva quién lo canta al moverlo, partirlo o sincronizar otra vez', () => {
  const lines = [ctx.karSpread('hola amor', 1, 2), ctx.karSpread('adiós amor', 3, 4, 1), ctx.karSpread('los dos juntos', 5, 6, 2)];
  const who = l => plain(l).map(x => x.v || 0);
  assert.deepEqual(who(ctx.karShift(lines, 1)), [0, 1, 2]);
  assert.deepEqual(who(ctx.karMove([...lines], 1, 3.2)), [0, 1, 2]);
  assert.deepEqual(who(ctx.karTidy(lines)), [0, 1, 2]);
  assert.deepEqual(who(ctx.karScript(lines, 8).rows.slice(-2)), [2, 2]);
  const again = [ctx.karSpread('hola amor', 1, 2), ctx.karSpread('renglón nuevo', 2, 3), ctx.karSpread('adiós amor', 3, 4), ctx.karSpread('los dos juntos', 5, 6)];
  assert.deepEqual(who(ctx.karKeepVoices(lines, again)), [0, 0, 1, 2]);
});
test('una copia conserva el aspecto del video y descarta lo ajeno', () => {
  const ok = plain(ctx.karCleanSet({ lines: [{ w: [['a', 1, 2]], v: 1 }, { w: [['b', 3, 4]], v: 9 }], font: 'fiesta', size: 'l', sung: '#ff00aa', duet: true, names: ['Ana', 5], motion: true }));
  assert.deepEqual([ok.font, ok.size, ok.sung, ok.duet, ok.names, ok.motion, ok.lines.map(l => l.v || 0)], ['fiesta', 'l', '#ff00aa', true, ['Ana', ''], true, [1, 0]]);
  const old = plain(ctx.karCleanSet({ font: '__proto__', sung: 'url(x)' }));
  assert.deepEqual([old.font, old.size, old.sung, old.duet, old.motion], ['clara', 'm', '', false, false]);
});
test('el video se alarga solo si el cierre no cabe', () => {
  const endAt = vm.runInContext('karEndAt', ctx);
  const s = end => ({ blocks: [{ out: 100 }], look: { brand: end ? { end } : null } });
  assert.equal(endAt(s('Gracias'), 101), 105);
  assert.equal(endAt(s('Gracias'), 120), 120);
  assert.equal(endAt(s(''), 101), 101);
});
test('todo archivo que pide la página existe', () => {
  for (const [, f] of read('index.html').matchAll(/(?:src|href)="((?!https?:|\/|#|data:)[^"$]+\.\w+)"/g)) assert.ok(fs.existsSync(path.join(root, f)), f);
  for (const f of Object.values(vm.runInContext('KAR.FONTS', ctx))) if (f.file) assert.ok(fs.existsSync(path.join(root, 'lib/fuentes', f.file + '.woff2')), f.file);
});
test('los iconos usados están en la copia local', () => {
  const icons = read('lib/iconos.min.js'), used = new Set();
  for (const f of fs.readdirSync(root).filter(f => /\.(js|html)$/.test(f))) for (const [, n] of read(f).matchAll(/\bfa-([a-z]+(?:-[a-z]+)*)(?=["' <])/g)) used.add(n);
  for (const n of ['spin']) used.delete(n);
  const miss = [...used].filter(n => !icons.includes('"' + n + '"') && !icons.includes('"' + n + '":') && !new RegExp('[{,]"?' + n + '"?:').test(icons));
  assert.deepEqual(miss, []);
});
