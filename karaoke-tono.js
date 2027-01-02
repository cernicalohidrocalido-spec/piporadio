'use strict';
// Karaoke: subir o bajar el tono sin cambiar la velocidad, para que le quede cómodo a quien canta.
// set.tone: medios tonos (−6 a 6; sin él, tono original). Los audios guardados y k.inst, k.voc y
// k.cor.raw no cambian: con ellos se sincroniza y se alinea. Aquí se hace una copia de cada uno en el
// tono pedido, y karTracks usa esas copias. Empiezan y duran igual que el original, así que la letra,
// los retoques por partes y los ajustes de tiempo siguen valiendo sin calcular nada de nuevo.

const TONE = { MAX: 6, WAIT: 500, done: new WeakMap() }; // done: audio original → { tone, buf }
const toneText = n => {
  if (!n) return 'Original';
  const a = Math.abs(n), w = Math.floor(a / 2);
  return (w || '') + (a % 2 ? '½' : '') + (a > 2 ? ' tonos' : ' tono') + (n > 0 ? ' más alto' : ' más bajo');
};
// Nombre para los archivos: el tono original no se menciona.
const toneTag = k => ' (karaoke' + (k.set.tone ? ', ' + toneText(k.set.tone) : '') + ')';
// La tonalidad de la canción en el tono nuevo: «Am» un tono más alto es «Bm».
function toneKey(key, n) {
  const m = /^([A-G])([#b♯♭]?)(.*)$/.exec(key || ''); if (!m || !n) return key;
  const i = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (!m[2] ? 0 : /[#♯]/.test(m[2]) ? 1 : -1);
  return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][(i + n + 24) % 12] + m[3];
}
// El audio en el tono elegido. Mientras no esté hecho, el original.
function karTuned(k, buf) { const d = k.set.tone && buf && TONE.done.get(buf); return d && d.tone === k.set.tone ? d.buf : buf; }
const karToneTodo = k => !k.set.tone ? [] : [[karInst(k)], [k.voc, true], [k.cor?.raw, true]].filter(([b]) => b && karTuned(k, b) === b);
function karTunedChoir(k) { // las segundas voces, con sus retoques y a su tiempo
  const { raw, rec, buf } = k.cor, now = karTuned(k, raw); if (now === raw) return buf;
  if (k.cor.tuned?.from !== now) k.cor.tuned = { from: now, buf: choirBuild(now, rec) };
  return k.cor.tuned.buf;
}
// Cada pista va en su propio proceso (tono-worker.js), así la página no se detiene y se puede cancelar.
// voice: conserva el timbre, para que la voz no suene a ardilla.
function toneShift(src, tone, voice, tell, signal) {
  const channels = Array.from({ length: src.numberOfChannels }, (_, c) => src.getChannelData(c).slice()), w = new Worker('tono-worker.js');
  return new Promise((ok, no) => {
    signal?.throwIfAborted(); signal?.addEventListener('abort', () => no(signal.reason), { once: true });
    w.onerror = () => no(new Error('No se pudo cambiar el tono. Recarga la página y vuelve a intentarlo'));
    w.onmessage = ({ data }) => {
      if (!data.channels) return tell(data.p);
      const buf = getCtx().createBuffer(data.channels.length, src.length, src.sampleRate);
      data.channels.forEach((d, c) => buf.copyToChannel(d, c)); ok(buf);
    };
    w.postMessage({ channels, rate: src.sampleRate, tone, voice: !!voice }, channels.map(c => c.buffer));
  }).finally(() => w.terminate());
}
async function karTuneUp(k, say, signal) {
  await karCleanUp(k, say, signal);
  const todo = karToneTodo(k), { tone } = k.set; if (!todo.length) return;
  say('Cambiando el tono');
  const at = todo.map(() => 0);
  const one = async ([b, voice], i) => TONE.done.set(b, { tone, buf: await toneShift(b, tone, voice, p => { at[i] = p; say('Cambiando el tono, ' + Math.floor(at.reduce((a, x) => a + x, 0) / at.length * 100) + '%'); }, signal) });
  if (navigator.deviceMemory <= 4) for (let i = 0; i < todo.length; i++) await one(todo[i], i); // con poca memoria, de una en una
  else await Promise.all(todo.map(one));
}
// Para escuchar: prepara el tono y sigue donde estaba.
async function karTunePlay(k) {
  const { solo, until, back } = k;
  await karWork('Preparando el audio', (say, signal) => karTuneUp(k, say, signal));
  const ok = kar === k && !k.busy && !k.src && !karCleanTodo(k) && !karToneTodo(k).length && $('page-karaoke').classList.contains('active');
  Object.assign(k, ok ? { solo, until, back } : { solo: false, until: 0 });
  if (ok) karPlay(); else if (kar === k) cutSync();
}

let toneWait = 0;
const karTone = {
  html: `<div class="kar-tone"><span class="opt-l" id="karToneL">Tono</span><div class="kar-tone-b" role="group" aria-labelledby="karToneL"><button class="st-chip" id="karToneDown" aria-label="Bajar medio tono"><i class="fas fa-minus"></i></button><output id="karToneV" aria-live="polite"></output><button class="st-chip" id="karToneUp" aria-label="Subir medio tono"><i class="fas fa-plus"></i></button></div><button class="st-chip sm" id="karToneZero">Volver al original</button></div>
      <div class="opt-note" id="karToneNote">Súbelo o bájalo para quien va a cantar. La velocidad y la letra no cambian.</div>`,
  set(n) {
    const k = kar; n = Math.max(-TONE.MAX, Math.min(TONE.MAX, n)); if (!k || k.busy || k.tap || n === (k.set.tone || 0)) return;
    k.set.tone = n; karSave(); karSync();
    clearTimeout(toneWait); // si está sonando, cambia cuando se deja de pulsar
    toneWait = setTimeout(() => {
      if (kar !== k || !k.src || k.tap || k.busy || k.played === k.set.tone) return;
      const { solo, until, back } = k; karStop(); Object.assign(k, { solo, until, back }); karPlay(); cutSync();
    }, TONE.WAIT);
  },
  sync() {
    const k = kar, n = k.set.tone || 0, no = !!k.busy || !k.inst || !!k.tap;
    $('karToneV').textContent = toneText(n); $('karToneZero').hidden = !n;
    $('karToneDown').disabled = no || n <= -TONE.MAX; $('karToneUp').disabled = no || n >= TONE.MAX; $('karToneZero').disabled = no;
  },
  start() {
    for (const [id, f] of [['karToneDown', n => n - 1], ['karToneUp', n => n + 1], ['karToneZero', () => 0]]) $(id).addEventListener('click', () => karTone.set(f(kar.set.tone || 0)));
  },
};
