// Ejecutar con: node --test test/ocasion.test.js
// Lo que se prepara para Claude y para Suno, sin red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ document: { addEventListener() {} }, console, claudeError: (kind, msg) => Object.assign(new Error(msg), { kind }) });
for (const f of ['studio.js', 'ocasion.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
const all = name => vm.runInContext(`Object.keys(${name})`, ctx);
const base = { occ: 'madre', tone: 'emotiva', genre: 'norteno', voice: 'male', name: 'Lupita', rel: 'mi mamá', from: '', story: 'Cantaba al lavar.', occText: '' };

test('el encargo lleva los datos y omite lo que no se escribió', () => {
  const t = ctx.ocaAsk(base);
  for (const x of ['Nombre: Lupita', 'Quién es: mi mamá', 'Cantaba al lavar.']) assert.ok(t.includes(x), x);
  assert.ok(!t.includes('La dedica') && !t.includes('dueto'));
  assert.ok(ctx.ocaAsk({ ...base, voice: '' }).includes('dueto'));
  assert.ok(ctx.ocaAsk({ ...base, occ: 'otra', occText: 'Jubilación' }).includes('Ocasión: Jubilación'));
});
test('cada género llega a Crear con su género y un solo tempo', () => {
  const want = { norteno: 'norteno', tejano: null, banda: 'banda', mariachi: 'ranchera', grupera: 'temerarios', cumbia: 'cumbia', bolero: 'bolero', pop: 'pop' };
  for (const genre of all('OCA_GENEROS')) for (const tone of all('OCA_TONOS')) {
    const s = ctx.ocaStyle({ ...base, genre, tone });
    assert.equal(ctx.detectOrch(s), want[genre], genre);
    assert.ok(ctx.saidBpm(s) > 0 && s.length < 400, s);
  }
});
test('la descripción para Suno nunca pasa de 500 caracteres', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.ocaIdea(base))).cut, false);
  for (const occ of all('OCASIONES')) {
    const d = ctx.ocaIdea({ ...base, occ, occText: 'x'.repeat(80), name: 'n'.repeat(60), rel: 'r'.repeat(80), from: 'f'.repeat(80), story: 'palabra '.repeat(180) });
    assert.ok(d.text.length <= 500 && d.cut, occ);
  }
});
test('respuesta de Claude: completa, sin título o inservible', () => {
  const letra = '[Coro]\n' + 'Lupita, gracias por tu amor\n'.repeat(5);
  assert.equal(ctx.ocaParse(JSON.stringify({ titulo: 'Mi Lupita', estilo: 'Norteño', letra }), base).title, 'Mi Lupita');
  const r = ctx.ocaParse(JSON.stringify({ titulo: '', estilo: '', letra }), base);
  assert.equal(r.title, 'Gracias, Lupita'); assert.equal(r.style, ctx.ocaStyle(base));
  for (const bad of ['no es JSON', '{}', 'null', '{"letra":5}']) assert.throws(() => ctx.ocaParse(bad, base), /letra completa/);
});
test('avisa si la letra no dice el nombre', () => {
  assert.ok(ctx.ocaNamed('María Guadalupe', 'Ay, maria de mi vida'));
  assert.ok(ctx.ocaNamed('Ana y Luis', 'Luis la vio pasar'));
  assert.ok(!ctx.ocaNamed('Ana', 'una mañana temprana'));
  assert.ok(!ctx.ocaNamed('Lupita', 'mamá querida'));
});
