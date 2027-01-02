// Ejecutar con: node --test test/mezclar.test.js
// Comprueba los nombres de las pistas y el reparto de volúmenes, que no necesitan navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, sunoGuide: () => '' });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'mezclar.js'), 'utf8') + ';globalThis.MEZ = MEZ;', ctx);
const { MEZ } = ctx, label = n => MEZ.kind(n).label;

test('nombra las pistas de Suno en español', () => {
  assert.deepEqual(['(Vocals)', 'Backing Vocals', 'Drums', 'Bass', 'Guitar 2', 'Keyboard', 'FX', 'Other', 'Percussion', 'instrumental', 'voz', 'coros'].map(label),
    ['Voz', 'Coros', 'Batería', 'Bajo', 'Guitarra 2', 'Teclado', 'Efectos', 'Otros', 'Percusión', 'Música', 'Voz', 'Coros']);
  assert.equal(label('tololoche'), 'Tololoche');
});
test('emparejar acerca cada pista a su sitio y no pasa de 6 dB', () => {
  const same = MEZ.balance([{ lufs: -18, aim: 0 }, { lufs: -22, aim: -4 }, { lufs: -26, aim: -8 }]);
  assert.deepEqual([...same], [100, 100, 100]);
  const v = MEZ.balance([{ lufs: -18, aim: 0 }, { lufs: -60, aim: -4 }, { lufs: -5, aim: -8 }, { lufs: -70, aim: 0 }]);
  assert.ok(v[1] > 150 && v[2] < 60); assert.equal(v[3], 100);
  assert.ok(v.every(x => x >= 50 && x <= 200));
});
test('los ajustes guardados se leen sin confiar en ellos', () => {
  const s = MEZ.clean({ vol: 50, pan: 'x', mute: true, otro: 1 });
  assert.deepEqual({ ...s }, { vol: 50, pan: 0, low: 0, high: 0, eco: 0, rep: 0, clean: 0, mute: true });
  assert.ok(MEZ.isFlat(MEZ.clean(undefined)));
});
