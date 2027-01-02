'use strict';
// Limpiar la pista: suaviza los restos de la voz y los pitidos agudos que deja la separación con IA.
// El trabajo lo hace cleanTrack (mastering-engine.js), en segundo plano y sin servicios de pago.
// set.clean: 0 o nada, como venía; 1, suave; 2, fuerte. Lo guardado y k.inst no se tocan: lo limpio se guarda aparte, en memoria.
const LIMPIA = { FORCE: [0, 0.35, 1], done: new WeakMap() };
const karCleaned = (buf, level) => LIMPIA.done.get(buf)?.[level];
async function karCleanRun(buf, voice, level, tell) {
  const old = karCleaned(buf, level); if (old) return old;
  const r = await masterJob('clean', buf, { voice: voice && voice.sampleRate === buf.sampleRate ? toMono(voice) : null, force: LIMPIA.FORCE[level] }, tell);
  const out = new AudioBuffer({ numberOfChannels: r.channels.length, length: buf.length, sampleRate: buf.sampleRate }); r.channels.forEach((c, i) => out.copyToChannel(c, i));
  const got = { buf: out, cut: r.cut }; LIMPIA.done.set(buf, { ...LIMPIA.done.get(buf), [level]: got }); return got;
}
// La pista que toca: limpia si se pidió y ya está hecha.
const karInst = k => k.set.clean && k.inst && karCleaned(k.inst, k.set.clean)?.buf || k.inst;
const karCleanTodo = k => !!(k.set.clean && k.inst && !karCleaned(k.inst, k.set.clean));
async function karCleanUp(k, say, signal) {
  if (!karCleanTodo(k)) return;
  say('Limpiando la pista');
  await karCleanRun(k.inst, k.voc, k.set.clean, p => say('Limpiando la pista, ' + Math.floor(p) + '%')); signal?.throwIfAborted();
}
const karClean = {
  html: `<div class="kar-opt kar-clean"><span>Limpiar la pista</span><div class="seg" id="karClean" role="group" aria-label="Limpiar la pista"><button data-v="0">Como venía</button><button data-v="1">Suave</button><button data-v="2">Fuerte</button></div></div><div class="opt-note" id="karCleanNote"></div>`,
  sync() {
    const k = kar, level = k.set.clean || 0, cut = k.inst && karCleaned(k.inst, level)?.cut, no = !!k.busy || !k.inst || !!k.tap;
    markSeg('karClean', String(level)); for (const b of $('karClean').children) b.disabled = no;
    $('karCleanNote').textContent = level && cut !== undefined && cut < 0.02 ? 'Casi no había restos que quitar: la pista queda prácticamente igual.'
      : 'Suaviza restos de la voz y pitidos agudos.' + (k.inst && !k.voc ? ' Con la voz principal subida, funciona mejor.' : '') + ' Cambia de opción mientras suena para comparar. No arregla instrumentos que ya vienen deformados.';
  },
  set(level) {
    const k = kar; if (!k || k.busy || k.tap || level === (k.set.clean || 0)) return;
    k.set.clean = level || undefined; karSave(); karSync();
    if (!k.src) return;
    const { solo, until, back } = k; karStop(); Object.assign(k, { solo, until, back }); karPlay(); cutSync(); // sigue en el mismo punto
  },
  start() { $('karClean').addEventListener('click', e => { const b = e.target.closest('button'); if (b) karClean.set(+b.dataset.v); }); },
};
