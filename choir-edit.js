'use strict';
// Karaoke: retocar las segundas voces por partes. Se marca un tramo en la onda y se silencia
// o se le cambia el volumen. El audio guardado no se toca: los cambios van aparte, en
// rec.cuts = [[desde, hasta, volumen], …], en segundos del audio original (así siguen a las
// voces si se mueven con «Antes» y «Después»), ordenados y sin encimarse.
// Usa kar, karSlide, karPut, karStop… de karaoke.js y parseTime/showTime de editor.js.

const CUT = { MAX: 1.5, MIN: 0.03, ZOOM: [1, 2, 4, 8, 16, 32] };
// Pone el volumen v entre a y b; lo que hubiera ahí se reemplaza. v = 1 lo deja como estaba.
function cutSet(cuts, a, b, v) {
  const r = t => Math.round(t * 1000) / 1000, out = [];
  a = r(a); b = r(b);
  for (const [x, y, w] of cuts) {
    if (x < a) out.push([x, Math.min(y, a), w]);
    if (y > b) out.push([Math.max(x, b), y, w]);
  }
  if (v !== 1) out.push([a, b, v]);
  const res = [];
  for (const c of out.filter(([x, y]) => y - x > 0.001).sort((p, q) => p[0] - q[0])) { // tramos pegados e iguales: uno solo
    const last = res[res.length - 1];
    if (last && last[2] === c[2] && c[0] - last[1] < 0.002) last[1] = c[1]; else res.push(c);
  }
  return res;
}
// De un archivo solo se acepta lo que tiene sentido.
function cutClean(x) {
  let out = [];
  for (const c of (Array.isArray(x) ? x : []).slice(0, 2000)) if (Array.isArray(c) && c.slice(0, 3).every(Number.isFinite) && c[0] >= 0 && c[1] > c[0] && c[2] >= 0) out = cutSet(out, c[0], c[1], Math.min(CUT.MAX, c[2]));
  return out;
}
// Cambia el volumen de un canal. Sube y baja en 10 ms para que no se oigan chasquidos.
function cutApply(d, sr, cuts) {
  const step = 1 / (0.01 * sr);
  let g = 1, i = 0;
  const to = (end, v) => { for (end = Math.min(d.length, end); i < end; i++) { if (g !== v) g = g < v ? Math.min(v, g + step) : Math.max(v, g - step); else if (v === 1) { i = end; break; } d[i] *= g; } };
  for (const [a, b, v] of cuts) { to(Math.round(a * sr), 1); to(Math.round(b * sr), v); }
  to(d.length, 1);
}
// Las segundas voces tal como suenan: retocadas y colocadas a tiempo.
function choirBuild(raw, rec, plain) {
  let buf = raw;
  if (!plain && rec.cuts?.length) {
    buf = getCtx().createBuffer(raw.numberOfChannels, raw.length, raw.sampleRate);
    for (let c = 0; c < raw.numberOfChannels; c++) { const d = buf.getChannelData(c); d.set(raw.getChannelData(c)); cutApply(d, raw.sampleRate, rec.cuts); }
  }
  return rec.shift ? karSlide(buf, rec.shift) : buf;
}

// ── Pantalla ──
const cutSel = () => kar?.sel && kar.sel[1] - kar.sel[0] >= CUT.MIN ? kar.sel : null;
const cutTotal = () => Math.max(0.1, kar.cor.raw.duration - kar.cor.rec.shift);
// El tramo marcado, si cae entero en un cambio ya hecho (o en ninguno: 1).
function cutValue() {
  const s = cutSel(), sh = kar.cor.rec.shift; if (!s) return 1;
  const mid = (s[0] + s[1]) / 2 + sh; return (kar.cor.rec.cuts || []).find(c => mid >= c[0] && mid < c[1])?.[2] ?? 1;
}
function cutStore(cuts) {
  const k = kar, go = !!k.src, solo = k.solo; karStop();
  const rec = { ...k.cor.rec, cuts };
  k.cor = { rec, raw: k.cor.raw, buf: choirBuild(k.cor.raw, rec) }; k.out = null;
  karSave(); karSync(); if (go) { k.solo = solo; karPlay(); }
  karPut(k.song.id + '/coros', rec).then(ok => { if (!ok) toast('⚠️ No hay espacio para guardar este cambio. Termina el video sin cerrar la página', 9000); });
}
function cutDo(v) {
  const k = kar, s = cutSel(), sh = k.cor.rec.shift, old = k.cor.rec.cuts || []; if (!s) return;
  const cuts = cutSet(old, Math.max(0, s[0] + sh), s[1] + sh, v);
  if (JSON.stringify(cuts) === JSON.stringify(old)) return;
  (k.cutUndo ||= []).push(old); cutStore(cuts);
}
function cutUndo() { const u = kar.cutUndo; if (u?.length) cutStore(u.pop()); }
function cutReset() { const k = kar; (k.cutUndo ||= []).push(k.cor.rec.cuts || []); cutStore([]); }
function cutHear() {
  const k = kar, s = cutSel(), was = k.until; karStop(); if (was || !s) return;
  k.solo = true; k.at = s[0]; k.until = s[1]; karPlay(); cutSync();
}
function cutZoom(dir) {
  const k = kar, box = $('cutBox'), i = Math.min(CUT.ZOOM.length - 1, Math.max(0, CUT.ZOOM.indexOf(k.zoom || 1) + dir)), s = cutSel();
  const view = [box.scrollLeft, box.scrollLeft + box.clientWidth].map(x => x / box.scrollWidth * cutTotal()), at = s ? (s[0] + s[1]) / 2 : karNow();
  k.zoom = CUT.ZOOM[i]; cutSync(); // se acerca a lo marcado o al cursor; si no se ven, al centro de la vista
  const mid = (s || (at >= view[0] && at <= view[1])) ? at : (view[0] + view[1]) / 2;
  box.scrollLeft = mid / cutTotal() * box.scrollWidth - box.clientWidth / 2;
}
function cutHead() { // en cada cuadro: solo mueve la raya
  const k = kar; if (!k?.cor || !$('cutHead')) return;
  const box = $('cutBox'), x = karNow() / cutTotal() * box.scrollWidth;
  $('cutHead').style.left = Math.min(100, karNow() / cutTotal() * 100) + '%';
  if (k.src && !k.cutDrag && box.scrollWidth > box.clientWidth && (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 20)) box.scrollLeft = x - 40;
}
function cutDraw() {
  const k = kar, c = $('cutWave'), dpr = Math.min(devicePixelRatio, 16000 / Math.max(1, c.clientWidth)), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr); if (!w) return;
  const key = [w, h, document.documentElement.dataset.theme, k.cor.rec.shift].join();
  if (k.drawn?.key === key && k.drawn.buf === k.cor.buf && k.drawn.lines === k.set.lines) return;
  k.drawn = { key, buf: k.cor.buf, lines: k.set.lines };
  c.width = w; c.height = h;
  const g = c.getContext('2d'), css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(), total = cutTotal(), X = t => t / total * w, sh = k.cor.rec.shift;
  for (const [a, b, v] of k.cor.rec.cuts || []) { g.fillStyle = v ? col('--gold') : '#e5484d'; g.globalAlpha = 0.16; g.fillRect(X(a - sh), 0, Math.max(1, X(b - a)), h); }
  const top = 15 * dpr, H = h - top, mid = top + H / 2, px = 2 * dpr, n = Math.floor(w / px);
  // Las segundas voces suelen ir bajitas: la onda se agranda para que se vean.
  const peaks = buf => { const ch = buf.getChannelData(0), step = ch.length / n, out = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.floor(i * step), e = Math.min(ch.length, (i + 1) * step), st = Math.max(1, Math.floor(step / 300)); j < e; j += st) m = Math.max(m, Math.abs(ch[j])); out[i] = m; } return out; };
  const was = peaks(choirBuild(k.cor.raw, k.cor.rec, true)), now = peaks(k.cor.buf), loud = Math.max(0.02, was.reduce((m, x) => Math.max(m, x), 0));
  const bars = (p, color, alpha) => { g.fillStyle = color; g.globalAlpha = alpha; for (let i = 0; i < n; i++) { const y = Math.max(dpr, Math.min(1, p[i] / loud) * H * 0.94); g.fillRect(i * px, mid - y / 2, px * 0.65, y); } };
  bars(was, col('--txt3'), 0.3); bars(now, col('--gold'), 1);
  g.globalAlpha = 1; g.fillStyle = col('--txt2'); g.font = 11 * dpr + 'px Figtree, sans-serif'; g.textBaseline = 'top';
  let free = 0;
  for (const l of k.set.lines || []) { // la letra, para saber qué se canta en cada parte
    const x = X(l.a), room = X(l.b) - x; if (x < free || room < 26 * dpr) continue;
    let t = l.w.map(q => q[0]).join(' '); if (g.measureText(t).width > room) { while (t && g.measureText(t + '…').width > room) t = t.slice(0, -1); t = t.trim() + '…'; }
    g.fillText(t, x, 2 * dpr); free = x + g.measureText(t).width + 6 * dpr;
  }
}
// Lo llama karSync, que ya activó o apagó todos los botones según si hay un trabajo en marcha.
function cutSync() {
  const k = kar, box = $('cutEdit'); if (!box) return;
  box.hidden = !k?.cor; if (!k?.cor) return;
  const s = cutSel(), total = cutTotal(), busy = !!k.busy, cuts = k.cor.rec.cuts || [], e = document.activeElement;
  $('cutIn').style.width = (k.zoom || 1) * 100 + '%';
  $('cutSel').hidden = !s; if (s) { $('cutSel').style.left = s[0] / total * 100 + '%'; $('cutSel').style.width = (s[1] - s[0]) / total * 100 + '%'; }
  if (e !== $('cutFrom')) $('cutFrom').value = s ? showTime(s[0]) : ''; if (e !== $('cutTo')) $('cutTo').value = s ? showTime(s[1]) : '';
  $('cutTools').hidden = !s; $('cutHint').hidden = !!s;
  if (!k.cutDrag) { const v = Math.round(cutValue() * 100); $('cutVol').value = v; cutVolText(v); }
  $('cutHear').innerHTML = '<i class="fas fa-' + (k.until && k.src ? 'stop' : 'headphones') + '"></i> ' + (k.until && k.src ? 'Parar' : 'Oír tramo');
  $('cutUndo').disabled = busy || !k.cutUndo?.length; $('cutReset').disabled = busy || !cuts.length; $('cutKeep').disabled = busy || cutValue() === 1;
  $('cutLess').disabled = (k.zoom || 1) === 1; $('cutMore').disabled = k.zoom === CUT.ZOOM[CUT.ZOOM.length - 1];
  $('cutCount').textContent = cuts.length ? cuts.length + (cuts.length === 1 ? ' tramo cambiado' : ' tramos cambiados') : '';
  cutDraw(); cutHead();
}
function cutVolText(v) { $('cutVolV').textContent = v ? v + '%' : 'Silencio'; $('cutVol').style.setProperty('--p', v / 100 / CUT.MAX); }
const CUT_HTML = `<div id="cutEdit" hidden><div class="kar-h cut-h"><b>Editar por partes</b><span id="cutCount"></span><span class="st-sp"></span>
    <button class="st-chip sm" id="cutLess" aria-label="Alejar"><i class="fas fa-magnifying-glass-minus"></i></button><button class="st-chip sm" id="cutMore" aria-label="Acercar"><i class="fas fa-magnifying-glass-plus"></i></button></div>
  <div id="cutBox"><div id="cutIn"><canvas id="cutWave"></canvas><div id="cutSel" hidden></div><div id="cutHead"></div></div></div>
  <div class="opt-note" id="cutHint">Arrastra sobre la onda para marcar la parte que quieras silenciar o bajar. Con la lupa la ves más grande.</div>
  <div id="cutTools" hidden><div class="ed-row"><label>Desde <input class="inp" id="cutFrom" inputmode="decimal"></label><label>Hasta <input class="inp" id="cutTo" inputmode="decimal"></label><span class="st-sp"></span><button class="st-chip sm" id="cutHear"></button></div>
    <div class="opt"><label class="opt-l" for="cutVol">Volumen del tramo</label><input type="range" class="tick" id="cutVol" min="0" max="150" step="5"><output class="opt-v" id="cutVolV"></output></div>
    <div class="ed-row"><button class="st-chip sm" id="cutMute"><i class="fas fa-volume-xmark"></i> Silenciar</button><button class="st-chip sm" id="cutKeep">Dejar como estaba</button></div></div>
  <div class="ed-row"><button class="st-chip sm" id="cutUndo"><i class="fas fa-rotate-left"></i> Deshacer</button><button class="st-chip sm" id="cutReset">Quitar todos los cambios</button></div></div>`;
function cutStart() { // lo llama karaoke.js cuando ya puso su pantalla
  const on = (id, ev, f) => $(id).addEventListener(ev, f), wave = $('cutWave'), box = $('cutBox');
  const at = e => { const r = wave.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * cutTotal(); };
  const sec = px => px / wave.getBoundingClientRect().width * cutTotal();
  let from = null, x0 = 0, last = null, auto = 0;
  const drag = e => { const t = at(e); kar.sel = [Math.min(from, t), Math.max(from, t)]; cutSync(); };
  const end = () => { from = null; kar.cutDrag = false; clearInterval(auto); };
  on('cutWave', 'pointerdown', e => {
    if (kar.busy || e.button) return;
    wave.setPointerCapture(e.pointerId); karStop(); last = e; x0 = e.clientX; from = at(e); kar.cutDrag = true;
    const s = cutSel(), near = sec(8); // desde un borde se ajusta lo ya marcado
    if (s && Math.abs(from - s[0]) < near) { from = s[1]; x0 = NaN; } else if (s && Math.abs(from - s[1]) < near) { from = s[0]; x0 = NaN; }
    clearInterval(auto); auto = setInterval(() => { // al llegar a la orilla, la vista avanza
      const r = box.getBoundingClientRect(), d = last.clientX > r.right - 12 ? 14 : last.clientX < r.left + 12 ? -14 : 0;
      if (d && !(Math.abs(last.clientX - x0) < 4)) { box.scrollLeft += d; drag(last); }
    }, 30);
  });
  on('cutWave', 'pointermove', e => { if (from === null) return; last = e; if (!(Math.abs(e.clientX - x0) < 4)) { x0 = NaN; drag(e); } });
  on('cutWave', 'pointerup', e => {
    if (from === null) return; const tap = Math.abs(e.clientX - x0) < 4, t = at(e); end();
    if (tap) { // un toque mueve el cursor y, sobre un tramo ya cambiado, lo marca
      const sh = kar.cor.rec.shift, c = (kar.cor.rec.cuts || []).find(c => t + sh >= c[0] && t + sh < c[1]);
      kar.at = Math.min(t, karTotal()); kar.sel = c ? [Math.max(0, c[0] - sh), c[1] - sh] : null; karPaint();
    } else if (cutSel()) { kar.at = kar.sel[0]; karPaint(); }
    cutSync();
  });
  on('cutWave', 'pointercancel', () => { if (from !== null) { end(); cutSync(); } });
  const edge = (i, e) => { const t = parseTime(e.target.value), s = kar.sel.slice(); if (!isNaN(t)) { s[i] = Math.min(t, cutTotal()); if (s[1] - s[0] >= CUT.MIN) { karStop(); kar.sel = s; } else toast('⚠️ «Desde» tiene que ir antes que «Hasta»'); } e.target.blur(); cutSync(); };
  on('cutFrom', 'change', e => edge(0, e)); on('cutTo', 'change', e => edge(1, e));
  on('cutVol', 'input', e => cutVolText(+e.target.value)); on('cutVol', 'change', e => cutDo(e.target.value / 100));
  on('cutMute', 'click', () => cutDo(0)); on('cutKeep', 'click', () => cutDo(1)); on('cutUndo', 'click', cutUndo); on('cutReset', 'click', cutReset);
  on('cutHear', 'click', cutHear); on('cutLess', 'click', () => cutZoom(-1)); on('cutMore', 'click', () => cutZoom(1));
  new ResizeObserver(() => { if (kar?.cor) cutDraw(); }).observe(wave);
}
