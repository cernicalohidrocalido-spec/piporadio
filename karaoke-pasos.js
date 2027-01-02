'use strict';
// Karaoke, por pasos: Audio, Letra, Aspecto y Video. Se ve uno a la vez y se puede saltar entre ellos.
// El paso vive en kar.step y no se guarda con la canción.
// Cómo sacar las pistas en Suno, con los nombres de https://help.suno.com/en/articles/13925185
const sunoGuide = (title = 'Cómo sacar las pistas en Suno sin perder los coros', last = 'Sube aquí ese ZIP sin abrirlo. ' + APP_NAME + ' quita la voz principal y deja los coros, que vienen en <b>Backing Vocals</b>.') => `<details class="card kar-card kar-fold kar-suno"><summary>${title}</summary><ol>
  <li>En tu Biblioteca de Suno, abre el menú <b>⋯</b> de la canción (More Actions).</li>
  <li>Elige <b>Get Stems</b> y después <b>Auto Split</b>, que separa hasta 12 pistas. Pulsa <b>Extract</b>.</li>
  <li>Cuando termine, descarga <b>todas</b> las pistas juntas, en un ZIP.</li>
  <li>${last}</li></ol>
  <div class="opt-note">Auto Split cuesta 50 créditos de Suno por canción y pide plan Pro o Premier. «Split from Mix» cuesta menos, pero puede dejarte sin los coros. Suno cambia a veces estos nombres y precios: <a href="https://help.suno.com/en/articles/13925185" target="_blank" rel="noopener">ver su ayuda</a>.</div></details>`;
const karSteps = {
  // [id, nombre, icono, explicación de la portada]
  list: [['audio', 'Audio', 'music', 'Sube el ZIP de Suno o tu canción'], ['letra', 'Letra', 'align-left', 'Pégala y se acomoda a la música'], ['aspecto', 'Aspecto', 'palette', 'Fondo, colores y tu logo'], ['video', 'Video', 'film', 'Descárgalo listo para YouTube']],
  get html() { return `<nav class="kar-steps" id="karSteps" aria-label="Pasos del karaoke">${this.list.map(([id, t], i) => `<button data-v="${id}"><i>${i + 1}</i><span><b>${t}</b><small></small></span></button>`).join('')}</nav>`; },
  // El primer paso al que le falta algo; con la letra lista, el aspecto, y si ya hubo video, el video.
  first: k => !k.inst ? 'audio' : !k.set.lines?.length ? 'letra' : k.set.made ? 'video' : 'aspecto',
  state(k) {
    const n = k.set.lines?.length || 0;
    return { audio: k.inst ? [true, 'Lista'] : [false, 'Falta la pista'], letra: n ? [true, n === 1 ? '1 renglón' : n + ' renglones'] : [false, 'Falta la letra'],
      aspecto: [!!k.set.made, k.image ? 'Mi imagen' : KAR.THEMES[k.set.theme]?.name || ''], video: k.set.made ? [true, 'Creado'] : [false, k.inst && n ? 'Listo para crear' : 'Al final'] };
  },
  // Al abrir una canción todavía no se sabe si tiene pista (ready); mientras, se supone por la letra.
  open(k, step, ready) {
    if (ready && k.moved) return; // ya eligió otro paso mientras cargaba
    k.step = ready && !k.inst ? 'audio' : step || (ready || !k.set.lines?.length ? this.first(k) : k.set.made ? 'video' : 'aspecto');
    if (!ready) $('karChoirBox').open = $('karGuideFold').open = false; else if (k.cor) $('karChoirBox').open = true;
  },
  go(step) {
    const k = kar; if (!k || k.step === step) return;
    if (k.tap) karTapEnd();
    k.step = step; k.moved = true; karSync(); this.top();
  },
  top() { $('page-karaoke').scrollIntoView({ block: 'start' }); },
  sync() {
    const k = kar, ids = this.list.map(x => x[0]), at = ids.indexOf(k.step ||= this.first(k)), all = this.state(k), next = this.list[at + 1];
    $('karWork').dataset.step = k.step;
    for (const s of document.querySelectorAll('#karWork [data-step]')) s.hidden = s.dataset.step !== k.step;
    for (const b of $('karSteps').children) {
      const [done, text] = all[b.dataset.v], on = b.dataset.v === k.step;
      b.classList.toggle('on', on); b.classList.toggle('done', done); if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      b.querySelector('small').textContent = text;
    }
    // El botón amarillo es uno por paso: lo que falta hacer o, si ya está, seguir.
    $('karNext').hidden = !next || !!k.tap; $('karNext').className = k.step === 'aspecto' || all[k.step][0] ? 'btn-pri' : 'btn';
    if (next) $('karNext').innerHTML = 'Siguiente: ' + next[1] + ' <i class="fas fa-arrow-right"></i>';
  },
  start() {
    $('karSteps').addEventListener('click', e => { const b = e.target.closest('button'); if (b) this.go(b.dataset.v); });
    $('karNext').addEventListener('click', () => this.go(this.list[this.list.findIndex(x => x[0] === kar.step) + 1][0]));
  },
};
