// Ejecutar con: node --test test/karaoke.test.js
// Comprueba la letra y los tiempos del karaoke, que no necesitan red ni navegador.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ctx = vm.createContext({ crypto: globalThis.crypto, TextDecoder, TextEncoder, Blob, Response, DecompressionStream, document: { addEventListener() {} }, console, indexedDB: undefined });
for (const f of ['voice.js', 'choir-edit.js', 'karaoke-tono.js', 'karaoke-limpiar.js', 'karaoke-publicar.js', 'karaoke-lote.js', 'karaoke-pasos.js', 'karaoke.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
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
test('la cuenta atrás no cae sobre el renglón anterior', () => {
  const s = ctx.karScript([ctx.karSpread('uno', 10, 12), ctx.karSpread('dos', 12.3, 14), ctx.karSpread('tres', 18, 20), ctx.karSpread('cuatro', 20.2, 22)]);
  assert.equal(ctx.karPose(s, 12.1).top, 0); assert.equal(ctx.karPose(s, 14.3).dots, 0);
  for (let t = 10; t < 22; t += 0.05) { const p = ctx.karPose(s, t); if (p.dots) assert.deepEqual([p.pos, p.top, p.gone], [2, 2, 1]); }
  assert.deepEqual([15.1, 16.5, 17.5, 18.1].map(t => ctx.karPose(s, t).dots), [3, 2, 1, 0]);
  assert.equal(ctx.karPose(s, 20.5).pos, 3);
});
test('parte los renglones largos sin perder palabras', () => {
  const text = 'y aunque pase el tiempo y la distancia nos separe yo te seguiré queriendo igual';
  const rows = ctx.karSplit(ctx.karSpread(text, 0, 8));
  assert.ok(rows.length > 1 && rows.every(r => r.w.map(w => w[0]).join(' ').length <= 45));
  assert.equal(rows.flatMap(r => r.w.map(w => w[0])).join(' '), text);
});
test('mide cuánto se adelanta o atrasa la pista sin voz, aunque el ritmo sea parejo', () => {
  let n = 7; const sr = 8000, rnd = () => (n = n * 16807 % 2147483647) / 2147483647 - 0.5;
  const beat = Float32Array.from({ length: 30 * sr }, (_, i) => rnd() * Math.exp(-18 * (i / sr % 0.5)) + 0.1 * Math.sin(2 * Math.PI * 110 * i / sr));
  const song = beat.map((v, i) => v + (i > 6 * sr && i < 20 * sr ? 0.3 * Math.sin(2 * Math.PI * 330 * i / sr) : 0));
  const move = d => beat.map((_, i) => beat[i - Math.round(d * sr)] || 0);
  for (const d of [0.3, -0.45, 0]) { const o = ctx.karOffset(song, move(d), sr); assert.ok(Math.abs(o.lag - d) < 0.001 && o.r > 0.3, d + ': ' + JSON.stringify(o)); }
  assert.ok(ctx.karOffset(song, Float32Array.from(beat, rnd), sr).r < 0.2);
  assert.ok(ctx.karOffset(song, song, sr).r > 0.995);
});
test('reconoce la voz dentro del ZIP por el nombre', () => {
  const v = (...n) => plain(ctx.karVoices(n));
  assert.deepEqual(v('Pura Candela (Vocals).wav', 'Pura Candela (Instrumental).wav'), [true, false]);
  assert.deepEqual(v('Mi voz - Other.wav', 'Mi voz - Vocals.wav'), [false, true]);
  assert.deepEqual(v('x/No Vocals.wav', 'x/Vocals.wav'), [false, true]);
  assert.deepEqual(v('Drums.mp3', 'Backing Vocals.mp3', 'Vocals.mp3', 'Bass.mp3'), [false, true, true, false]);
  assert.equal(v('1.wav', '2.wav'), null);
});
test('distingue las segundas voces de la voz principal', () => {
  const c = (...n) => plain(ctx.karChoirs(n));
  assert.deepEqual(c('Drums.wav', 'Backing Vocals.wav', 'Vocals.wav'), [false, true, false]);
  assert.deepEqual(c('Mi coro (Backing_Vocals).wav', 'Mi coro (Instrumental).wav'), [true, false]);
  assert.deepEqual(c('Coros.mp3', 'Voz.mp3', 'Pista.mp3'), [true, false, false]);
  assert.deepEqual(c('Corona - Backing Track.wav', 'Armonica.wav', 'segundas voces.wav'), [false, false, true]);
});
test('saca el título del ZIP o de los dos audios', () => {
  assert.equal(ctx.karTitleOf(['Pura Candela Stems.zip']), 'Pura Candela');
  assert.equal(ctx.karTitleOf(['Dale dale (Vocals).wav', 'Dale dale (Instrumental).wav']), 'Dale dale');
  assert.equal(ctx.karTitleOf(['Vocals.wav', 'Other.wav']), 'Canción');
});
test('la copia es un ZIP válido y lo ajeno se limpia al recuperarla', async () => {
  const zip = await ctx.karZip([{ name: 'karaoke.json', blob: new Blob(['{"a":1}']) }, { name: 'canción.mp3', blob: new Blob(['abc']) }]);
  assert.equal(await ctx.karIsBackup(zip), true);
  assert.equal(await ctx.karIsBackup(new Blob(['x'])), false);
  const back = await ctx.unzip(await zip.arrayBuffer());
  assert.deepEqual(back.map(f => [f.name, Buffer.from(f.data).toString()]), [['karaoke.json', '{"a":1}'], ['canción.mp3', 'abc']]);
  const c = plain(ctx.karCleanSet({ title: 5, theme: 'constructor', guide: 9, lines: [{ w: [['hola', 1, 2], ['x', 'y', 3]] }, { w: 'no' }, null], extra: 1 }));
  assert.equal(c.title, ''); assert.equal(c.theme, 'noche'); assert.equal(c.guide, 1); assert.equal(c.guideRec, false); assert.equal(c.extra, undefined);
  assert.deepEqual(c.lines, [{ a: 1, b: 2, w: [['hola', 1, 2]] }]);
  assert.equal(plain(ctx.karCleanSet(null)).lines, null);
});

// ── Segundas voces por partes ──
test('los tramos no se enciman: manda el último cambio', () => {
  const set = (...a) => plain(ctx.cutSet(...a));
  const a = set([], 2, 6, 0);
  assert.deepEqual(a, [[2, 6, 0]]);
  assert.deepEqual(set(a, 3, 4, 0.5), [[2, 3, 0], [3, 4, 0.5], [4, 6, 0]]);
  assert.deepEqual(set(a, 3, 4, 1), [[2, 3, 0], [4, 6, 0]]);
  assert.deepEqual(set(a, 6, 8, 0), [[2, 8, 0]]);
  assert.deepEqual(set(a, 1, 9, 1), []);
});
test('solo cambia el volumen de los tramos, sin saltos bruscos', () => {
  const sr = 1000, d = new Float32Array(10 * sr).fill(1);
  ctx.cutApply(d, sr, [[2, 4, 0], [4, 5, 0.5], [7, 8, 1.5]]);
  const near = (t, v) => assert.ok(Math.abs(d[t * sr] - v) < 1e-6, t + ': ' + d[t * sr]);
  [[1, 1], [1.99, 1], [2.02, 0], [3.9, 0], [4.5, 0.5], [5.1, 1], [7.5, 1.5], [9, 1]].forEach(x => near(...x));
  for (let i = 1; i < d.length; i++) assert.ok(Math.abs(d[i] - d[i - 1]) < 0.11, 'salto en ' + i);
});
test('de una copia solo entran tramos con sentido', () => {
  assert.deepEqual(plain(ctx.cutClean([[1, 2, 0], [3, 2, 0], 'x', [4, 5, 9], [NaN, 1, 1], [-1, 2, 0]])), [[1, 2, 0], [4, 5, 1.5]]);
  assert.deepEqual(plain(ctx.cutClean(null)), []);
});

// ── Auto split de Suno ──
test('reconoce las pistas aunque el título lleve «voz» y venga la canción entera', () => {
  const T = 'Todo se acabo mvoz', names = [T + '.wav', ...['Vocals', 'Backing Vocals', 'Drums', 'Bass'].map(x => T + ' (' + x + ').wav')];
  const tails = plain(ctx.karTails(names));
  assert.equal(tails[0], ''); assert.ok(!/mvoz/.test(tails.join()));
  assert.deepEqual(tails.map(x => vm.runInContext('karWhole', ctx)(x)), [true, false, false, false, false]);
  assert.deepEqual(plain(ctx.karChoirs(names)), [false, false, true, false, false]);
});
test('distingue instrumento y versión', () => {
  const p = x => plain(ctx.karPart(x));
  for (const [x, part, v] of [['(Backing Vocals)', 'backing vocals', 1], ['Backing Vocals V2', 'backing vocals', 2], ['(Drums) (2)', 'drums', 2], ['3 Bass', 'bass', 1], ['(Synth_v10)', 'synth', 10], ['FX', 'fx', 1]])
    assert.deepEqual(p(x), { part, v }, x);
});

test('de la voz principal solo queda lo que se deja', () => {
  const sr = 1000, d = new Float32Array(10 * sr).fill(1), g = d.slice(), keep = plain(ctx.cutSet(plain(ctx.cutSet([], 2, 6, 1, 0)), 3, 4, 0, 0));
  assert.deepEqual(keep, [[2, 3, 1], [4, 6, 1]]);
  ctx.cutApply(d, sr, keep, 0); ctx.cutApply(g, sr, keep.map(([a, b]) => [a, b, 0]));
  assert.deepEqual([1, 2.5, 3.5, 5, 8].map(t => d[t * sr]), [0, 1, 0, 1, 0]);
  for (let i = 0; i < d.length; i++) assert.ok(Math.abs(d[i] + g[i] - 1) < 1e-5); // la guía y lo que se queda suman la voz
  assert.deepEqual(plain(ctx.cutClean([[1, 2, 1], [3, 4, 0]], 0)), [[1, 2, 1]]);
});

test('tono: textos, tonalidad y límites al abrir una copia', () => {
  const run = (code) => vm.runInContext(code, ctx);
  assert.deepEqual(plain(run('[0, 1, -2, 3, -4, 5].map(toneText)')), ['Original', '½ tono más alto', '1 tono más bajo', '1½ tonos más alto', '2 tonos más bajo', '2½ tonos más alto']);
  assert.deepEqual(plain(run("[toneKey('Am', 2), toneKey('C maj', -1), toneKey('Bb', 1), toneKey('—', 3), toneKey(undefined, 1) ?? null, toneKey('Eb', 0)]")), ['Bm', 'B maj', 'B', '—', null, 'Eb']);
  assert.deepEqual([3, -2.4, 40, '3', undefined].map(tone => ctx.karCleanSet({ tone }).tone), [3, -2, 6, 0, 0]);
});

test('tono: todas las pistas cambian juntas y sin tono suenan los originales', () => {
  ctx.inst = { id: 'inst' }; ctx.voz = { id: 'voz' }; ctx.cor = { id: 'cor' };
  ctx.k = { inst: ctx.inst, voc: ctx.voz, cor: { raw: ctx.cor, rec: { shift: 0 }, buf: ctx.cor }, set: { guide: 0.3, choir: true, choirVol: 1 } };
  const run = (code) => vm.runInContext(code, ctx), ids = () => plain(run('karTracks(k).map(([b, v, id]) => id + ":" + b.id)'));
  const normal = ['inst:inst', 'cor:cor', 'voc:voz'];
  assert.deepEqual(ids(), normal); assert.equal(run('karToneTodo(k).length'), 0);
  run('k.set.tone = 2'); assert.equal(run('karToneTodo(k).length'), 3);
  run("for (const b of [inst, voz, cor]) TONE.done.set(b, { tone: 2, buf: { id: b.id + '+2' } })");
  assert.equal(run('karToneTodo(k).length'), 0); assert.deepEqual(ids(), ['inst:inst+2', 'cor:cor+2', 'voc:voz+2']);
  run('k.tap = {}'); assert.deepEqual(ids(), normal); // marcar a mano usa los originales
  run('k.tap = null; k.set.tone = -1'); assert.equal(run('karToneTodo(k).length'), 3); // otro tono: hay que volver a hacerlas
  run('k.set.tone = 0'); assert.deepEqual(ids(), normal);
});

test('tramo: encuentra el coro y corta sin pisar los renglones vecinos', () => {
  const mk = texts => { const l = texts.map((t, i) => ctx.karSpread(t, 10 + i * 4, 13 + i * 4)); return l; };
  const song = ['uno de la estrofa', 'dos de la estrofa', 'este es el coro', 'que se repite', 'otra estrofa más', 'Este es el coro,', 'que se repite'];
  assert.deepEqual(plain(ctx.karChorus(mk(song))), [2, 3]);
  const tagged = '[Verse]\nuno\ndos\n[Coro x2]\ntres\ncuatro\ncinco\n[Outro]\nseis';
  assert.deepEqual(plain(ctx.karChorus(mk(['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis']), tagged)), [2, 4]);
  assert.deepEqual(plain(ctx.karChorus(mk(['solo uno']))), [0, 0]);
  const long = mk(Array.from({ length: 60 }, (_, i) => 'renglón ' + 'abcdefghij'[i % 10] + i)), [i, j] = ctx.karChorus(long); assert.ok(long[j].b - long[i].a <= 58);
  const l = mk(song); assert.deepEqual(plain(ctx.karClipTimes(l, [2, 3])), [17, 22.0 - 0.05 + 3].map((x, n) => n ? 25.95 : x));
  assert.deepEqual(plain(ctx.karClipTimes(l, [0, 6])), [8, 38]);
});
test('vertical: reparte cada renglón en partes parejas sin perder palabras', () => {
  const l = ctx.karSpread('y aunque pase el tiempo te seguiré queriendo igual', 1, 9, 1), r = ctx.karBalance(l, 17);
  assert.equal(r.map(x => x.w.map(w => w[0]).join(' ')).join(' '), 'y aunque pase el tiempo te seguiré queriendo igual');
  assert.ok(r.every(x => x.v === 1 && x.w.map(w => w[0]).join(' ').length <= 17)); assert.ok(r.length <= 4);
  assert.equal(ctx.karBalance(ctx.karSpread('Supercalifragilísticoespialidoso sí', 1, 2), 17).length, 2);
});
test('textos para YouTube: dentro de los límites y sin signos que no acepta', () => {
  const t = plain(ctx.karPostText({ title: 'Mi vida eres tú', artist: 'Pipo Román', genre: 'Banda', lyrics: '[Coro]\nCuraste cada herida\ncon la fuerza de tu amor', tone: -2 }));
  assert.equal(t.title, 'Mi vida eres tú - Pipo Román (Karaoke con letra, 1 tono más bajo)');
  assert.match(t.desc, /Curaste cada herida\ncon la fuerza/); assert.ok(!t.desc.includes('[Coro]')); assert.match(t.desc, /#Karaoke #PipoRomán #Banda$/);
  const big = plain(ctx.karPostText({ title: 'T<b>' + 'x'.repeat(200), artist: 'A'.repeat(80), lyrics: 'canta conmigo esta canción\n'.repeat(400), genre: 'Audio' }));
  assert.ok(big.title.length <= 100 && big.title.endsWith('(Karaoke con letra)')); assert.ok(big.desc.length <= 5000 && big.desc.endsWith('#' + 'A'.repeat(80))); assert.ok(big.tags.length <= 500); assert.ok(!/[<>]/.test(big.title + big.desc));
  assert.equal(plain(ctx.karPostText({})).title, 'Karaoke (Karaoke con letra)');
});
test('varios videos: cada formato con sus voces, y sin la voz principal no hay versiones con guía', () => {
  const plan = code => plain(vm.runInContext(code, ctx)).map(p => [p.form, p.voices.map(v => v[0]).join()]);
  assert.deepEqual(plan('karBatch.plan({ voc: {} })'), [['wide', 'no,low,high']]);
  assert.deepEqual(plan('karBatch.pick.tall = true; karBatch.plan({ voc: null })'), [['wide', 'no'], ['tall', 'no']]);
  assert.deepEqual(plan('karBatch.pick.no = false; karBatch.plan({ voc: null })'), []);
  // La vista vertical no cambia la canción abierta y propone el coro si aún no se eligió tramo
  ctx.song = { set: { lines: ['uno', 'dos', 'tres'].map((t, i) => ctx.karSpread(t, i * 4, i * 4 + 3)), lyrics: 'uno\n[Coro]\ndos\ntres' } };
  assert.deepEqual(plain(vm.runInContext('(() => { const v = karBatch.view(song, "tall"); return [v.form, v.part, song.form ?? null, song.part ?? null]; })()', ctx)), ['tall', [1, 2], null, null]);
});

test('reparte los archivos subidos entre sus canciones', () => {
  const of = (...names) => { ctx.names = names.map(name => ({ name })); return plain(vm.runInContext('loteGroups(names)', ctx)); };
  const show = g => g.zip ? 'zip ' + g.zip.name : (g.whole?.name || '-') + ' + ' + g.stems.map(f => f.name).join(', ');
  const { songs, texts } = of('Amor Stems.zip', 'Amor.mp3', 'Amor.txt', 'Río (Vocals).wav', 'Río (Instrumental).wav', 'Luna.mp3', 'Luna - Instrumental.mp3', 'Mi voz.mp3', 'Sol.mp3', 'Sol (Remix).mp3', 'Luna letra.txt');
  assert.deepEqual(songs.map(show), ['zip Amor Stems.zip', '- + Río (Vocals).wav, Río (Instrumental).wav', 'Luna.mp3 + Luna - Instrumental.mp3', 'Mi voz.mp3 + ', 'Sol.mp3 + ', 'Sol (Remix).mp3 + ']);
  assert.ok(songs[0].keys.includes(texts[0].keys[0])); assert.ok(texts[1].keys.includes(songs[2].keys[0]));
  assert.equal(of('Luna Vocals.mp3', 'Luna Instrumental.mp3').songs.length, 1);
  assert.equal(of('uno.mp3', 'uno.wav').songs.length, 2);
});
test('la letra de un .lrc queda sin tiempos', () => assert.equal(vm.runInContext('loteLyrics("\uFEFF[ti:Amor]\\r\\n[00:12.50]Hola amor\\r\\n[Coro]\\r\\n[00:15.00]Ven")', ctx), 'Hola amor\n[Coro]\nVen'));
test('los textos del paquete nombran cada video y avisan de la guía', () => {
  ctx.files = [{ form: 'wide', guide: false, name: 'a.mp4' }, { form: 'wide', guide: true, name: 'b.mp4' }, { form: 'tall', guide: false, name: 'c.mp4' }, { form: 'square', guide: false, name: 'e.mp4' }, { form: 'wide', guide: 'full', name: 'd.mp4' }];
  const t = vm.runInContext('lotePosts({ title: "Amor", artist: "Pipo", lyrics: "hola\\namor" }, files, "m.jpg")', ctx);
  for (const x of ['Archivo: a.mp4\r\nTítulo: Amor - Pipo (Karaoke con letra)', 'Archivo: b.mp4\r\nTítulo: Amor - Pipo (Karaoke con letra y voz guía)', 'Archivo: d.mp4\r\nTítulo: Amor - Pipo (Letra)', 'Miniatura: m.jpg', 'Archivo: c.mp4', '#Shorts', 'VIDEOS CUADRADOS (Instagram y Facebook)\r\n\r\nArchivo: e.mp4\r\nTítulo: Amor - Pipo (Karaoke)']) assert.ok(t.includes(x), x);
});
test('tamaño del video: medidas exactas, peso aproximado y nombre', () => {
  const run = code => plain(vm.runInContext(code, ctx));
  assert.deepEqual(run('Object.values(karRes.list).map(r => [1920 * r.q, 1080 * r.q])'), [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]]);
  ctx.saved = {}; ctx.store = { get: (k, d) => ctx.saved[k] ?? d, set: (k, v) => { ctx.saved[k] = v; } };
  assert.deepEqual(run('[karRes.id(), karRes.tag(), karRes.about(240)]'), [1080, '', 'hasta 250 MB']);
  ctx.saved.pr_kar_res = 2160;
  assert.deepEqual(run('[karRes.tag(), karRes.about(240)]'), [', 4K', 'hasta 790 MB']);
  run('karRes.learn(karRes.now(), (13e6 + 192e3) * 30 / 8, 30, 192e3); 0'); // pesó la mitad de lo previsto
  assert.equal(run('karRes.about(240)'), 'unos 400 MB');
  run('karRes.off.add("2160")'); assert.equal(run('karRes.id()'), 1080); // si el navegador no puede, el normal
});
test('pasos: se abre en el primero al que le falta algo', () => {
  const first = (inst, lines, made) => { ctx.k = { inst, set: { lines, made, theme: 'noche' }, song: {} }; return vm.runInContext('karSteps.first(k)', ctx); };
  assert.deepEqual([first(null, [1]), first({}, null), first({}, [1]), first({}, [1], 5)], ['audio', 'letra', 'aspecto', 'video']);
  assert.deepEqual(plain(vm.runInContext('Object.values(karSteps.state(k))', ctx)), [[true, 'Lista'], [true, '1 renglón'], [true, 'Noche'], [true, 'Creado']]);
  // Al abrir: la pista manda sobre el paso pedido, y no se mueve a quien ya eligió otro
  const open = k => { ctx.k = { set: {}, ...k }; vm.runInContext("$ = () => ({}); karSteps.open(k, 'letra', true)", ctx); return ctx.k.step; };
  assert.deepEqual([open({}), open({ inst: {} }), open({ moved: true, step: 'video' })], ['audio', 'letra', 'video']);
});
