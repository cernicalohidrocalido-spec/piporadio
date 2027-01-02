'use strict';
// Ventana con la onda de una canción: cortar, fundir, cambiar la velocidad e invertir
// (todo en el navegador) y elegir el tramo para «Rehacer un tramo» y «Alargar» (remix.js).

// ════════════════════════════════════════════
// AUDIO (canales Float32Array; no modifican lo que reciben)
// ════════════════════════════════════════════
const EDIT = {
  // Une dos trozos con un cruce de 10 ms para que no se oiga un clic
  join(a, b, sr) {
    const x = Math.min(Math.round(sr * 0.01), a.length, b.length), out = new Float32Array(a.length + b.length - x);
    out.set(a); out.set(b.subarray(x), a.length);
    for (let i = 0; i < x; i++) { const g = (i + 1) / (x + 1), p = a.length - x + i; out[p] = a[p] * (1 - g) + b[i] * g; }
    return out;
  },
  crop(ch, sr, from, to) {
    return EDIT.fade(ch.map(c => c.slice(Math.round(from * sr), Math.round(to * sr))), sr, from > 0 ? 0.01 : 0, to * sr < ch[0].length - 1 ? 0.01 : 0);
  },
  remove(ch, sr, from, to) {
    const a = Math.round(from * sr), b = Math.round(to * sr);
    return ch.map(c => EDIT.join(c.subarray(0, a), c.subarray(b), sr));
  },
  fade(ch, sr, inSec, outSec) {
    return ch.map(c => {
      const out = c.slice(), n = out.length, i1 = Math.min(n, Math.round(inSec * sr)), o1 = Math.min(n, Math.round(outSec * sr));
      for (let i = 0; i < i1; i++) out[i] *= Math.sin(i / i1 * Math.PI / 2) ** 2;
      for (let i = 0; i < o1; i++) out[n - 1 - i] *= Math.sin(i / o1 * Math.PI / 2) ** 2;
      return out;
    });
  },
  reverse(ch) { return ch.map(c => c.slice().reverse()); },
  // Como acelerar un disco: cambia también el tono
  resample(ch, rate) {
    return ch.map(c => {
      const out = new Float32Array(Math.floor(c.length / rate));
      for (let i = 0; i < out.length; i++) { const p = i * rate, k = Math.floor(p), f = p - k; out[i] = c[k] + ((c[k + 1] ?? c[k]) - c[k]) * f; }
      return out;
    });
  },
  // Cambia la duración sin cambiar el tono (WSOLA): va copiando ventanas y busca,
  // cerca de donde toca, el punto que mejor continúa la onda anterior.
  stretch(ch, sr, rate) {
    const hop = Math.round(sr * 0.04), N = hop * 2, S = Math.round(sr * 0.012), len = ch[0].length, step = 4;
    if (len < N * 2 + S) return EDIT.resample(ch, rate);
    const mono = new Float32Array(len); for (const c of ch) for (let i = 0; i < len; i++) mono[i] += c[i];
    const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    const total = Math.floor(len / rate), out = ch.map(() => new Float32Array(total + N));
    // Parecido entre la ventana que empieza en p y la continuación natural q
    const score = (p, q, st) => { let s = 0, e = 1e-9; for (let i = 0; i < hop; i += st) { const v = mono[p + i]; s += v * mono[q + i]; e += v * v; } return s / Math.sqrt(e); };
    let pos = 0;
    for (let k = 0; k * hop < total; k++) {
      if (k) {
        const ideal = Math.round(k * hop * rate), q = Math.min(pos + hop, len - N), lo = Math.max(0, ideal - S), hi = Math.min(len - N, ideal + S);
        let best = Math.max(0, Math.min(ideal, len - N)), top = -Infinity;
        for (let p = lo; p <= hi; p += step) { const r = score(p, q, 8); if (r > top) { top = r; best = p; } }
        const mid = best; top = -Infinity;
        for (let p = Math.max(lo, mid - step); p <= Math.min(hi, mid + step); p++) { const r = score(p, q, 2); if (r > top) { top = r; best = p; } }
        pos = best;
      }
      const at = k * hop;
      ch.forEach((c, n) => { const o = out[n]; for (let i = 0; i < N; i++) o[at + i] += c[pos + i] * (k || i >= hop ? win[i] : 1); });
    }
    return out.map(o => o.slice(0, total));
  },
};
function parseTime(t) { // «1:23.5», «83,5» → segundos
  const m = String(t).trim().replace(',', '.').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  return m ? (+m[1] || 0) * 60 + +m[2] : NaN;
}
function showTime(s) { const d = Math.round(s * 10), m = Math.floor(d / 600); return m + ':' + String((d - m * 600) / 10).padStart(2, '0').replace(/^(\d)\./, '0$1.'); }

// ════════════════════════════════════════════
// VENTANA
// ════════════════════════════════════════════
const ED_UNDO = 3; // cada paso guarda el audio completo en memoria
let ed = null;     // { song, mode, buf, undo, a, b, at, src, … }

async function openWave(song, mode, text) {
  toast('🎧 Abriendo «' + song.name + '»...');
  if (!await loadSongAudio(song) || !song.buffer || song.approx) { toast('⚠️ «' + song.name + '» no tiene audio guardado para editar'); return false; }
  if (S.playing) togglePlay();
  const total = song.buffer.duration;
  ed = { song, mode, buf: song.buffer, undo: [], a: 0, b: 0, at: mode === 'extend' ? total : 0 };
  $('edTitle').textContent = text; $('edName').textContent = song.name;
  $('edModal').dataset.mode = mode;
  $('toast').classList.remove('on');
  $('edModal').classList.add('on');
  edPeaks(); edSync(); $('edPlay').focus();
  return true;
}
const openEditor = s => openWave(s, 'edit', 'Cortar, fundir y velocidad');
async function openReplace(s) {
  if (!fromSuno(s) || s.job === 'replace' || s.job === 'cover') {
    toast(s.job === 'replace' ? '⚠️ Suno no deja rehacer otra vez una canción ya corregida. Corrige la original o usa «Cover»'
      : '⚠️ «Rehacer un tramo» solo sirve con canciones creadas aquí con Suno. Para esta usa «Cover»', 8000); return;
  }
  if (!sunoFree()) return;
  $('edLyrics').value = ''; $('edNote').value = ''; $('edFull').value = s.lyrics || '';
  await openWave(s, 'replace', 'Rehacer un tramo');
}
async function openExtend(s) {
  if (!fromSuno(s)) { toast('⚠️ «Alargar» solo sirve con canciones creadas aquí con Suno', 8000); return; }
  if (!sunoFree()) return;
  $('edMore').value = ''; $('edStyle').value = s.prompt || '';
  await openWave(s, 'extend', 'Alargar');
}
async function closeEditor(force) {
  if (!ed || ed.busy) return;
  if (!force && ed.undo.length) { const was = ed; if (!await ask('¿Cerrar sin guardar los cambios?', { ok: 'Cerrar sin guardar', danger: true }) || ed !== was || ed.busy) return; }
  edStop(); ed = null;
  $('edModal').classList.remove('on');
}

// ── Onda ──
function edPeaks() {
  const n = 600, ch = ed.buf.getChannelData(0), step = ch.length / n;
  ed.peaks = Float32Array.from({ length: n }, (_, i) => {
    let m = 0; for (let j = Math.floor(i * step), e = Math.min(ch.length, (i + 1) * step), st = Math.max(1, Math.floor(step / 200)); j < e; j += st) m = Math.max(m, Math.abs(ch[j]));
    return m;
  });
}
function edDraw() {
  const c = $('edWave'), w = c.width = c.clientWidth * devicePixelRatio, h = c.height = c.clientHeight * devicePixelRatio, g = c.getContext('2d');
  if (!w) return;
  const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(), total = ed.buf.duration, x = t => t / total * w;
  if (ed.b > ed.a) { g.fillStyle = col('--accent-soft'); g.fillRect(x(ed.a), 0, x(ed.b) - x(ed.a), h); }
  const n = ed.peaks.length, bar = w / n;
  for (let i = 0; i < n; i++) {
    const t = i / n * total, on = ed.b > ed.a ? t >= ed.a && t < ed.b : ed.mode === 'extend' && t < ed.at, ph = Math.max(devicePixelRatio, ed.peaks[i] * h * 0.92);
    g.fillStyle = on ? col('--gold') : col('--txt3'); g.globalAlpha = on ? 1 : 0.55;
    g.fillRect(i * bar, (h - ph) / 2, Math.max(1, bar * 0.7), ph);
  }
  g.globalAlpha = 1; g.fillStyle = col('--txt');
  g.fillRect(Math.min(w - 2 * devicePixelRatio, x(edNow())), 0, 2 * devicePixelRatio, h);
}
function edSync() {
  const total = ed.buf.duration, sel = ed.b > ed.a, e = document.activeElement;
  if (e !== $('edFrom')) $('edFrom').value = showTime(ed.a);
  if (e !== $('edTo')) $('edTo').value = showTime(ed.b);
  $('edLen').textContent = sel ? 'Tramo de ' + showTime(ed.b - ed.a) : 'Arrastra sobre la onda para marcar un tramo';
  $('edTotal').textContent = showTime(edNow()) + ' / ' + showTime(total);
  $('edPlay').innerHTML = '<i class="fas fa-' + (ed.src ? 'stop' : 'play') + '"></i> ' + (ed.src ? 'Parar' : sel ? 'Oír el tramo' : 'Oír');
  $('edModal').querySelectorAll('[data-sel]').forEach(b => { b.disabled = !sel || !!ed.busy; });
  $('edModal').querySelectorAll('[data-tool]:not([data-sel]),#edSave,#edUndo').forEach(b => { b.disabled = !!ed.busy; });
  $('edUndo').disabled = !ed.undo.length || !!ed.busy; $('edSave').disabled = !ed.undo.length || !!ed.busy;
  const rate = $('edRate').value / 100;
  $('edRateV').textContent = rate.toFixed(2).replace('.', ',') + '×'; $('edFadeV').textContent = $('edFade').value + ' s';
  for (const r of [$('edRate'), $('edFade')]) r.style.setProperty('--p', (r.value - r.min) / (r.max - r.min));
  if (ed.mode === 'replace') {
    const bad = sectionError(ed.a, ed.b, total) || (ed.song.lyrics && !$('edLyrics').value.trim() ? 'Escribe la letra que se cantará en ese tramo.' : '');
    $('edMsg').textContent = bad || 'Suno retoca también unos 10 segundos a cada lado para que no se note la unión.';
    $('edGo').disabled = !!bad; $('edGo').innerHTML = 'Rehacer el tramo <small>' + REPLACE_COST + ' créditos</small>';
  } else if (ed.mode === 'extend') {
    const text = !!$('edMore').value.trim();
    if (e !== $('edAt')) $('edAt').value = showTime(text ? ed.at : total);
    $('edAt').disabled = !text;
    $('edMsg').textContent = text ? 'Todo lo que hay después de ese punto se sustituye por la continuación.' : 'Sin letra nueva, Suno continúa desde el final a su manera.';
    $('edGo').disabled = false; $('edGo').innerHTML = 'Alargar <small>' + sunoCost(ed.song.model) + ' créditos</small>';
  }
  edDraw();
}

// ── Escuchar ──
const edNow = () => ed.src ? Math.min(ed.stopAt, ed.from + getCtx().currentTime - ed.t0) : ed.at;
function edStop(keep) {
  if (!ed?.src) return;
  if (keep) ed.at = edNow();
  ed.src.onended = null; try { ed.src.stop(); } catch (e) { /* ya paró */ }
  ed.src = null; cancelAnimationFrame(ed.raf);
}
function edPlay() {
  if (ed.src) { edStop(true); return edSync(); }
  const sel = ed.b > ed.a, ctx = getCtx(), total = ed.buf.duration;
  ed.from = sel ? ed.a : ed.at >= total - 0.05 ? (ed.mode === 'extend' ? Math.max(0, total - 10) : 0) : ed.at;
  ed.stopAt = sel ? ed.b : total;
  const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = ed.buf; g.gain.value = volume() || 0.8;
  src.connect(g).connect(ctx.destination);
  const back = ed.at;
  src.onended = () => { if (ed?.src !== src) return; ed.src = null; cancelAnimationFrame(ed.raf); ed.at = back; edSync(); };
  ed.src = src; ed.t0 = ctx.currentTime; src.start(0, ed.from, ed.stopAt - ed.from);
  const tick = () => { if (ed?.src !== src) return; edDraw(); $('edTotal').textContent = showTime(edNow()) + ' / ' + showTime(total); ed.raf = requestAnimationFrame(tick); };
  edSync(); tick();
}

// ── Herramientas ──
const edChannels = b => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
async function edApply(tool) {
  if (ed.busy) return;
  const sr = ed.buf.sampleRate, ch = edChannels(ed.buf), { a, b } = ed, total = ed.buf.duration, fade = +$('edFade').value, rate = $('edRate').value / 100;
  if (tool === 'remove' && b - a > total - 1) { toast('⚠️ No puedes quitar la canción entera'); return; }
  if (tool === 'crop' && b - a < 1) { toast('⚠️ El tramo es demasiado corto'); return; }
  if (tool === 'speed' && rate === 1) { toast('🎚️ Mueve primero el control de velocidad'); return; }
  edStop(); const mine = ed; ed.busy = true; $('edLen').textContent = 'Aplicando…'; edSync();
  await sleep(30); // deja que se vea el aviso
  try {
    const out = { crop: () => EDIT.crop(ch, sr, a, b), remove: () => EDIT.remove(ch, sr, a, b), fadein: () => EDIT.fade(ch, sr, fade, 0), fadeout: () => EDIT.fade(ch, sr, 0, fade),
      reverse: () => EDIT.reverse(ch), speed: () => $('edPitch').checked ? EDIT.stretch(ch, sr, rate) : EDIT.resample(ch, rate) }[tool]();
    const buf = getCtx().createBuffer(out.length, out[0].length, sr);
    out.forEach((c, i) => buf.copyToChannel(c, i));
    mine.undo = [...mine.undo, mine.buf].slice(-ED_UNDO);
    Object.assign(mine, { buf, a: 0, b: 0, at: 0 });
    if (tool === 'speed') $('edRate').value = 100;
    edPeaks();
  } catch (e) { console.error(e); toast('⚠️ No se pudo aplicar el cambio: ' + e.message, 7000); }
  mine.busy = false; edSync();
}
function edUndo() {
  if (ed.busy || !ed.undo.length) return;
  edStop(); ed.buf = ed.undo.pop(); Object.assign(ed, { a: 0, b: 0, at: 0 }); edPeaks(); edSync();
}
async function edSave() {
  if (ed.busy) return;
  edStop(); const { song, buf } = ed, btn = $('edSave'), label = btn.innerHTML;
  ed.busy = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando…'; edSync();
  // El audio ya no es el que Suno guarda, así que la copia no conserva su pedido
  const { audioUrl, blobUrl, audioBlob, stems, stemBuffers, vote, trashed, approx, sunoClipId, workId, track, audioId, job, karaoke, ...rest } = song; // los tiempos del karaoke ya no valen
  const audio = await masterJob('mp3', buf).then(p => new Blob(p, { type: 'audio/mpeg' })).catch(e => { console.warn('MP3:', e); return null; }); // si falla, se guarda un WAV
  const fresh = { ...rest, id: Date.now(), name: song.name + ' (editada)', createdAt: new Date().toISOString(), buffer: buf, duration: Math.round(buf.duration), source: 'edit', audioBlob: audio };
  ed.busy = false; btn.innerHTML = label; closeEditor(true);
  addSong(fresh);
  await saveAndTell(fresh, '✂️ «' + fresh.name + '» está lista');
}
function edSend() {
  const { song, mode, a, b, at, buf } = ed;
  if (!sunoFree()) return;
  closeEditor(true);
  if (mode === 'replace') replaceSection(song, { a, b, lyrics: val('edLyrics'), note: val('edNote'), full: val('edFull') });
  else extendSong(song, { at: Math.min(buf.duration - 1, Math.max(1, at)), lyrics: val('edMore'), style: val('edStyle') });
}

document.addEventListener('DOMContentLoaded', () => {
  const pop = document.createElement('div');
  pop.innerHTML = `<div class="modal-bg" id="edModal"><div class="modal ed" role="dialog" aria-modal="true" aria-labelledby="edTitle">
    <div class="ed-head"><div><div class="modal-title" id="edTitle"></div><div id="edName"></div></div><button class="st-ic" id="edClose" title="Cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>
    <canvas id="edWave" aria-hidden="true"></canvas>
    <div class="ed-row"><button class="st-chip" id="edPlay"></button><span id="edTotal"></span><span class="st-sp"></span><span id="edLen" class="ed-sel"></span></div>
    <div class="ed-row ed-sel"><label>Desde <input class="inp" id="edFrom" inputmode="decimal" autocomplete="off"></label><button class="st-chip sm" id="edMarkA">Marcar aquí</button>
      <label>Hasta <input class="inp" id="edTo" inputmode="decimal" autocomplete="off"></label><button class="st-chip sm" id="edMarkB">Marcar aquí</button></div>
    <div data-for="edit">
      <div class="ed-tools"><button class="btn" data-tool="crop" data-sel><i class="fas fa-crop-simple"></i> Dejar solo el tramo</button><button class="btn" data-tool="remove" data-sel><i class="fas fa-scissors"></i> Quitar el tramo</button><button class="btn" data-tool="reverse"><i class="fas fa-backward"></i> Invertir</button></div>
      <div class="opt"><label class="opt-l" for="edFade">Fundido</label><input type="range" class="tick" id="edFade" min="1" max="15" value="4"><output class="opt-v" id="edFadeV"></output></div>
      <div class="ed-tools"><button class="btn" data-tool="fadein"><i class="fas fa-arrow-trend-up"></i> Entrada suave</button><button class="btn" data-tool="fadeout"><i class="fas fa-arrow-trend-down"></i> Final suave</button></div>
      <div class="opt"><label class="opt-l" for="edRate">Velocidad</label><input type="range" class="tick" id="edRate" min="70" max="140" value="100"><output class="opt-v" id="edRateV"></output></div>
      <div class="ed-tools"><label class="vc-check"><input type="checkbox" id="edPitch" checked> <span>Mantener el tono</span></label><button class="btn" data-tool="speed"><i class="fas fa-gauge-high"></i> Aplicar velocidad</button></div>
      <div class="opt-note">Se guarda como una canción nueva y la original no cambia.</div>
      <div class="ed-foot"><button class="btn" id="edUndo"><i class="fas fa-rotate-left"></i> Deshacer</button><button class="btn-pri" id="edSave"><i class="fas fa-check"></i> Guardar copia</button></div>
    </div>
    <div data-for="replace">
      <label class="lbl" for="edLyrics">Letra que se cantará en el tramo</label><textarea class="inp textarea" id="edLyrics" maxlength="5000" placeholder="Escribe todo lo que se canta entre esos dos puntos, con tus cambios"></textarea>
      <label class="lbl" for="edNote">Indicaciones (opcional)</label><input class="inp" id="edNote" maxlength="1000" placeholder="Ej.: voz más suave en esta parte">
      <details class="ed-more"><summary>Letra completa de la canción corregida (opcional)</summary><textarea class="inp textarea" id="edFull" maxlength="5000" aria-label="Letra completa"></textarea></details>
    </div>
    <div data-for="extend">
      <label class="lbl" for="edMore">Letra de la parte nueva (opcional)</label><textarea class="inp textarea" id="edMore" maxlength="5000" placeholder="[Verso 3]&#10;..."></textarea>
      <div class="ed-row"><label>Continuar desde <input class="inp" id="edAt" inputmode="decimal" autocomplete="off"></label></div>
      <label class="lbl" for="edStyle">Estilo</label><input class="inp" id="edStyle" maxlength="1000">
    </div>
    <div class="ed-send"><div class="opt-note" id="edMsg" role="status"></div><div class="ed-foot"><button class="btn" id="edNo">Cancelar</button><button class="btn-pri" id="edGo"></button></div></div>
  </div></div>`;
  document.body.append(...pop.children);
  const wave = $('edWave'), clamp = t => Math.max(0, Math.min(ed.buf.duration, t));
  const timeAt = e => { const r = wave.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width * ed.buf.duration); };
  let from = null, x0 = 0;
  wave.addEventListener('pointerdown', e => { if (ed.busy) return; wave.setPointerCapture(e.pointerId); edStop(); from = timeAt(e); x0 = e.clientX; });
  wave.addEventListener('pointermove', e => {
    if (from === null || ed.mode === 'extend' || Math.abs(e.clientX - x0) < 4) return;
    const t = timeAt(e); ed.a = Math.min(from, t); ed.b = Math.max(from, t); ed.at = ed.a; edSync();
  });
  wave.addEventListener('pointerup', e => {
    if (from === null) return;
    if (ed.mode === 'extend' || Math.abs(e.clientX - x0) < 4) { ed.at = timeAt(e); ed.a = ed.b = 0; } // un toque solo mueve el cursor
    from = null; edSync();
  });
  wave.addEventListener('pointercancel', () => { from = null; });
  const mark = (k, t) => { // un extremo arrastra al otro si se cruzan
    if (isNaN(t)) return edSync();
    ed[k] = clamp(t); if (ed.b < ed.a) { if (k === 'a') ed.b = ed.buf.duration; else ed.a = 0; }
    edSync();
  };
  $('edFrom').addEventListener('change', e => { edStop(); mark('a', parseTime(e.target.value)); ed.at = ed.a; edSync(); });
  $('edTo').addEventListener('change', e => { edStop(); mark('b', parseTime(e.target.value)); });
  $('edMarkA').addEventListener('click', () => mark('a', edNow()));
  $('edMarkB').addEventListener('click', () => mark('b', edNow()));
  $('edAt').addEventListener('change', e => { const t = parseTime(e.target.value); if (!isNaN(t)) { edStop(); ed.at = clamp(t); } edSync(); });
  ['edLyrics', 'edMore', 'edRate', 'edFade'].forEach(id => $(id).addEventListener('input', edSync));
  $('edPlay').addEventListener('click', edPlay);
  $('edUndo').addEventListener('click', edUndo); $('edSave').addEventListener('click', edSave); $('edGo').addEventListener('click', edSend);
  $('edClose').addEventListener('click', () => closeEditor()); $('edNo').addEventListener('click', () => closeEditor());
  $('edModal').addEventListener('click', e => { const t = e.target.closest('[data-tool]'); if (t) edApply(t.dataset.tool); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && ed) closeEditor(); });
  addEventListener('resize', () => { if (ed) edDraw(); });
});
