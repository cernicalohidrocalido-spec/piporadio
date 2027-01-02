'use strict';
// Karaoke: trabajar las voces por partes, marcando tramos en la onda. El audio guardado no se
// toca: los cambios van aparte como [[desde, hasta, volumen], …], ordenados y sin encimarse.
//  · Segundas voces (rec.cuts): suenan enteras, menos lo que se silencie o se baje. En segundos del
//    audio original, así siguen a las voces si se mueven con «Antes» y «Después».
//  · Voz principal (set.keep): no suena, menos lo que se deje (lo hablado, por ejemplo). En segundos
//    de la canción.
// Usa kar, karSlide, karPut, karStop… de karaoke.js y parseTime/showTime de editor.js.

const CUT = { MAX: 1.5, MIN: 0.03, ZOOM: [1, 2, 4, 8, 16, 32] };
// Pone el volumen v entre a y b; lo que hubiera ahí se reemplaza. base: el volumen de lo que no se ha cambiado.
function cutSet(cuts, a, b, v, base = 1) {
  const r = t => Math.round(t * 1000) / 1000, out = [];
  a = r(a); b = r(b);
  for (const [x, y, w] of cuts) {
    if (x < a) out.push([x, Math.min(y, a), w]);
    if (y > b) out.push([Math.max(x, b), y, w]);
  }
  if (v !== base) out.push([a, b, v]);
  const res = [];
  for (const c of out.filter(([x, y]) => y - x > 0.001).sort((p, q) => p[0] - q[0])) { // tramos pegados e iguales: uno solo
    const last = res[res.length - 1];
    if (last && last[2] === c[2] && c[0] - last[1] < 0.002) last[1] = c[1]; else res.push(c);
  }
  return res;
}
// De un archivo solo se acepta lo que tiene sentido.
function cutClean(x, base = 1) {
  let out = [];
  for (const c of (Array.isArray(x) ? x : []).slice(0, 2000)) if (Array.isArray(c) && c.slice(0, 3).every(Number.isFinite) && c[0] >= 0 && c[1] > c[0] && c[2] >= 0) out = cutSet(out, c[0], c[1], Math.min(CUT.MAX, c[2]), base);
  return out;
}
// Cambia el volumen de un canal. Sube y baja en 10 ms para que no se oigan chasquidos.
function cutApply(d, sr, cuts, base = 1) {
  const step = 1 / (0.01 * sr);
  let g = base, i = 0;
  const to = (end, v) => { for (end = Math.min(d.length, end); i < end; i++) { if (g !== v) g = g < v ? Math.min(v, g + step) : Math.max(v, g - step); else if (v === 1) { i = end; break; } d[i] *= g; } };
  for (const [a, b, v] of cuts) { to(Math.round(a * sr), base); to(Math.round(b * sr), v); }
  to(d.length, base);
}
function cutCopy(src, cuts, base) {
  const buf = getCtx().createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let c = 0; c < src.numberOfChannels; c++) { const d = buf.getChannelData(c); d.set(src.getChannelData(c)); cutApply(d, src.sampleRate, cuts, base); }
  return buf;
}
// La voz principal en dos: lo que se deja en el karaoke y el resto, que solo sirve de guía.
function voiceParts(k) {
  const keep = k.set.keep || [], voc = karTuned(k, k.voc);
  if (k.parts?.voc !== voc || k.parts.keep !== keep) k.parts = keep.length ? { voc, keep, kept: cutCopy(voc, keep, 0), rest: cutCopy(voc, keep.map(([a, b]) => [a, b, 0])) } : { voc, keep, kept: null, rest: voc };
  return k.parts;
}
// Las segundas voces tal como suenan: retocadas y colocadas a tiempo.
function choirBuild(raw, rec, plain) {
  let buf = raw;
  if (!plain && rec.cuts?.length) buf = cutCopy(raw, rec.cuts);
  return rec.shift ? karSlide(buf, rec.shift) : buf;
}

// ── Pantalla ──
// Un panel por voz. pre: principio de los id; base: volumen de lo que no se ha cambiado.
function cutPanel(pre, o) {
  const el = id => $(pre + id);
  const st = k => (k.cut ||= {})[pre] ||= { sel: null, undo: [], zoom: 1 };
  const has = () => !!kar && o.has(kar), total = () => Math.max(0.1, o.total(kar));
  const sel = () => { const s = st(kar).sel; return s && s[1] - s[0] >= CUT.MIN ? s : null; };
  const value = () => { const s = sel(); if (!s) return o.base; const mid = (s[0] + s[1]) / 2 + o.shift(kar); return o.get(kar).find(c => mid >= c[0] && mid < c[1])?.[2] ?? o.base; };
  function store(cuts) {
    const k = kar, go = !!k.src, solo = k.solo; karStop();
    o.set(k, cuts); k.out = null; karSave(); karSync(); if (go) { k.solo = solo; karPlay(); }
  }
  function change(v) {
    const k = kar, s = sel(), sh = o.shift(k), old = o.get(k); if (!s) return;
    const cuts = cutSet(old, Math.max(0, s[0] + sh), s[1] + sh, v, o.base);
    if (JSON.stringify(cuts) === JSON.stringify(old)) return;
    st(k).undo.push(old); store(cuts);
  }
  function hear() {
    const k = kar, s = sel(), was = k.until; karStop(); if (was || !s) return;
    k.solo = o.solo; k.at = k.back = s[0]; k.until = s[1]; karPlay(); sync();
  }
  function zoom(dir) {
    const me = st(kar), box = el('Box'), i = Math.min(CUT.ZOOM.length - 1, Math.max(0, CUT.ZOOM.indexOf(me.zoom) + dir)), s = sel();
    const view = [box.scrollLeft, box.scrollLeft + box.clientWidth].map(x => x / box.scrollWidth * total()), at = s ? (s[0] + s[1]) / 2 : karNow();
    me.zoom = CUT.ZOOM[i]; sync(); // se acerca a lo marcado o al cursor; si no se ven, al centro de la vista
    const mid = (s || (at >= view[0] && at <= view[1])) ? at : (view[0] + view[1]) / 2;
    box.scrollLeft = mid / total() * box.scrollWidth - box.clientWidth / 2;
  }
  function head() { // en cada cuadro: solo mueve la raya
    if (!has() || !el('Head')) return;
    const k = kar, box = el('Box'), x = karNow() / total() * box.scrollWidth;
    el('Head').style.left = Math.min(100, karNow() / total() * 100) + '%';
    if (k.src && !st(k).drag && box.scrollWidth > box.clientWidth && (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 20)) box.scrollLeft = x - 40;
  }
  function draw() {
    const k = kar, me = st(k), c = el('Wave'), dpr = Math.min(devicePixelRatio, 16000 / Math.max(1, c.clientWidth)), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr); if (!w) return;
    const sh = o.shift(k), now = o.now(k), key = [w, h, document.documentElement.dataset.theme, sh].join(), d = me.drawn;
    if (d?.key === key && d.now === now && d.src === o.src(k) && d.lines === k.set.lines) return;
    me.drawn = { key, now, src: o.src(k), lines: k.set.lines };
    c.width = w; c.height = h;
    const g = c.getContext('2d'), css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(), all = total(), X = t => t / all * w;
    for (const [a, b, v] of o.get(k)) { g.fillStyle = v ? col('--gold') : '#e5484d'; g.globalAlpha = 0.16; g.fillRect(X(a - sh), 0, Math.max(1, X(b - a)), h); }
    const top = 15 * dpr, H = h - top, mid = top + H / 2, px = 2 * dpr, n = Math.floor(w / px);
    // Las voces sueltas suelen ir bajitas: la onda se agranda para que se vean.
    const peaks = buf => { const out = new Float32Array(n); if (!buf) return out; const ch = buf.getChannelData(0), step = ch.length / n; for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.floor(i * step), e = Math.min(ch.length, (i + 1) * step), q = Math.max(1, Math.floor(step / 300)); j < e; j += q) m = Math.max(m, Math.abs(ch[j])); out[i] = m; } return out; };
    const was = peaks(o.was(k)), is = peaks(now), loud = Math.max(0.02, was.reduce((m, x) => Math.max(m, x), 0));
    const bars = (p, color, alpha) => { g.fillStyle = color; g.globalAlpha = alpha; for (let i = 0; i < n; i++) { const y = Math.max(dpr, Math.min(1, p[i] / loud) * H * 0.94); g.fillRect(i * px, mid - y / 2, px * 0.65, y); } };
    bars(was, col('--txt3'), o.base ? 0.3 : 0.6); bars(is, col('--gold'), 1);
    g.globalAlpha = 1; g.fillStyle = col('--txt2'); g.font = 11 * dpr + 'px Figtree, sans-serif'; g.textBaseline = 'top';
    let free = 0;
    for (const l of k.set.lines || []) { // la letra, para saber qué se canta en cada parte
      const x = X(l.a), room = X(l.b) - x; if (x < free || room < 26 * dpr) continue;
      let t = l.w.map(q => q[0]).join(' '); if (g.measureText(t).width > room) { while (t && g.measureText(t + '…').width > room) t = t.slice(0, -1); t = t.trim() + '…'; }
      g.fillText(t, x, 2 * dpr); free = x + g.measureText(t).width + 6 * dpr;
    }
  }
  const volText = v => { el('VolV').textContent = v ? v + '%' : o.off; el('Vol').style.setProperty('--p', v / 100 / CUT.MAX); };
  // Lo llama karSync, que ya activó o apagó todos los botones según si hay un trabajo en marcha.
  function sync() {
    const k = kar, box = el('Edit'); if (!box) return;
    box.hidden = !has(); if (!has()) return;
    const me = st(k), s = sel(), all = total(), busy = !!k.busy, cuts = o.get(k), e = document.activeElement, mine = k.until && k.src && k.solo === o.solo;
    el('In').style.width = me.zoom * 100 + '%';
    el('Sel').hidden = !s; if (s) { el('Sel').style.left = s[0] / all * 100 + '%'; el('Sel').style.width = (s[1] - s[0]) / all * 100 + '%'; }
    if (e !== el('From')) el('From').value = s ? showTime(s[0]) : ''; if (e !== el('To')) el('To').value = s ? showTime(s[1]) : '';
    el('Tools').hidden = !s; el('Hint').hidden = !!s;
    if (!me.drag) { const v = Math.round(value() * 100); el('Vol').value = v; volText(v); }
    el('Hear').innerHTML = '<i class="fas fa-' + (mine ? 'stop' : 'headphones') + '"></i> ' + (mine ? 'Parar' : 'Oír tramo');
    el('Undo').disabled = busy || !me.undo.length; el('Reset').disabled = busy || !cuts.length; el('Keep').disabled = busy || value() === o.base;
    el('Less').disabled = me.zoom === 1; el('More').disabled = me.zoom === CUT.ZOOM[CUT.ZOOM.length - 1];
    el('Count').textContent = cuts.length ? cuts.length + ' ' + o.count[cuts.length === 1 ? 0 : 1] : '';
    draw(); head();
  }
  const html = `<div id="${pre}Edit" class="cut-edit" hidden><div class="kar-h cut-h"><b>${o.title}</b><span id="${pre}Count"></span><span class="st-sp"></span>
    <button class="st-chip sm" id="${pre}Less" aria-label="Alejar"><i class="fas fa-magnifying-glass-minus"></i></button><button class="st-chip sm" id="${pre}More" aria-label="Acercar"><i class="fas fa-magnifying-glass-plus"></i></button></div>
  <div id="${pre}Box" class="cut-box"><div id="${pre}In" class="cut-in"><canvas id="${pre}Wave" class="cut-wave"></canvas><div id="${pre}Sel" class="cut-sel" hidden></div><div id="${pre}Head" class="cut-head"></div></div></div>
  <div class="opt-note" id="${pre}Hint">${o.hint} Con la lupa la ves más grande.</div>
  <div id="${pre}Tools" class="cut-tools" hidden><div class="ed-row"><label>Desde <input class="inp" id="${pre}From" inputmode="decimal"></label><label>Hasta <input class="inp" id="${pre}To" inputmode="decimal"></label><span class="st-sp"></span><button class="st-chip sm" id="${pre}Hear"></button></div>
    <div class="ed-row"><button class="st-chip sm" id="${pre}Act">${o.act[1]}</button><button class="st-chip sm" id="${pre}Keep">${o.undo}</button></div>
    <div class="opt"><label class="opt-l" for="${pre}Vol">Volumen del tramo</label><input type="range" class="tick" id="${pre}Vol" min="0" max="150" step="5"><output class="opt-v" id="${pre}VolV"></output></div></div>
  <div class="ed-row"><button class="st-chip sm" id="${pre}Undo"><i class="fas fa-rotate-left"></i> Deshacer</button><button class="st-chip sm" id="${pre}Reset">${o.reset}</button></div></div>`;
  function start() { // lo llama karaoke.js cuando ya puso su pantalla
    const on = (id, ev, f) => el(id).addEventListener(ev, f), wave = el('Wave'), box = el('Box');
    const at = e => { const r = wave.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * total(); };
    const sec = px => px / wave.getBoundingClientRect().width * total();
    let from = null, x0 = 0, last = null, auto = 0;
    const drag = e => { const t = at(e); st(kar).sel = [Math.min(from, t), Math.max(from, t)]; sync(); };
    const end = () => { from = null; st(kar).drag = false; clearInterval(auto); };
    on('Wave', 'pointerdown', e => {
      if (kar.busy || e.button) return;
      wave.setPointerCapture(e.pointerId); karStop(); last = e; x0 = e.clientX; from = at(e); st(kar).drag = true;
      const s = sel(), near = sec(8); // desde un borde se ajusta lo ya marcado
      if (s && Math.abs(from - s[0]) < near) { from = s[1]; x0 = NaN; } else if (s && Math.abs(from - s[1]) < near) { from = s[0]; x0 = NaN; }
      clearInterval(auto); auto = setInterval(() => { // al llegar a la orilla, la vista avanza
        const r = box.getBoundingClientRect(), d = last.clientX > r.right - 12 ? 14 : last.clientX < r.left + 12 ? -14 : 0;
        if (d && !(Math.abs(last.clientX - x0) < 4)) { box.scrollLeft += d; drag(last); }
      }, 30);
    });
    on('Wave', 'pointermove', e => { if (from === null) return; last = e; if (!(Math.abs(e.clientX - x0) < 4)) { x0 = NaN; drag(e); } });
    on('Wave', 'pointerup', e => {
      if (from === null) return; const tap = Math.abs(e.clientX - x0) < 4, t = at(e); end();
      if (tap) { // un toque mueve el cursor y, sobre un tramo ya cambiado, lo marca
        const sh = o.shift(kar), c = o.get(kar).find(c => t + sh >= c[0] && t + sh < c[1]);
        kar.at = Math.min(t, karTotal()); st(kar).sel = c ? [Math.max(0, c[0] - sh), c[1] - sh] : null; karPaint();
      } else if (sel()) { kar.at = sel()[0]; karPaint(); }
      sync();
    });
    on('Wave', 'pointercancel', () => { if (from !== null) { end(); sync(); } });
    const edge = (i, e) => { const t = parseTime(e.target.value), s = st(kar).sel.slice(); if (!isNaN(t)) { s[i] = Math.min(t, total()); if (s[1] - s[0] >= CUT.MIN) { karStop(); st(kar).sel = s; } else toast('⚠️ «Desde» tiene que ir antes que «Hasta»'); } e.target.blur(); sync(); };
    on('From', 'change', e => edge(0, e)); on('To', 'change', e => edge(1, e));
    on('Vol', 'input', e => volText(+e.target.value)); on('Vol', 'change', e => change(e.target.value / 100));
    on('Act', 'click', () => change(o.act[0])); on('Keep', 'click', () => change(o.base));
    on('Undo', 'click', () => { const u = st(kar).undo; if (u.length) store(u.pop()); });
    on('Reset', 'click', () => { st(kar).undo.push(o.get(kar)); store([]); });
    on('Hear', 'click', hear); on('Less', 'click', () => zoom(-1)); on('More', 'click', () => zoom(1));
    new ResizeObserver(() => { if (has()) draw(); }).observe(wave);
  }
  return { html, start, sync, head, forget: k => { st(k).sel = null; st(k).undo = []; } };
}
const choirPanel = cutPanel('cut', {
  base: 1, solo: 'cor', has: k => !!k.cor, total: k => k.cor.raw.duration - k.cor.rec.shift, shift: k => k.cor.rec.shift,
  src: k => k.cor.raw, was: k => choirBuild(k.cor.raw, k.cor.rec, true), now: k => k.cor.buf, get: k => k.cor.rec.cuts || [],
  set(k, cuts) {
    const rec = { ...k.cor.rec, cuts }; k.cor = { rec, raw: k.cor.raw, buf: choirBuild(k.cor.raw, rec) };
    karPut(k.song.id + '/coros', rec).then(ok => { if (!ok) toast('⚠️ No hay espacio para guardar este cambio. Termina el video sin cerrar la página', 9000); });
  },
  title: 'Editar por partes', hint: 'Arrastra sobre la onda para marcar la parte que quieras silenciar o bajar.', count: ['tramo cambiado', 'tramos cambiados'], off: 'Silencio',
  act: [0, '<i class="fas fa-volume-xmark"></i> Silenciar'], undo: 'Dejar como estaba', reset: 'Quitar todos los cambios',
});
const voicePanel = cutPanel('voz', {
  base: 0, solo: 'voc', has: k => !!k.voc, total: k => k.voc.duration, shift: () => 0,
  src: k => k.voc, was: k => k.voc, now: k => voiceParts(k).kept, get: k => k.set.keep || [], set(k, cuts) { k.set.keep = cuts; },
  title: 'Partes que se quedan en el karaoke', hint: 'Arrastra sobre la onda para marcar lo que quieras dejar, como lo hablado. Sonará en el karaoke y en el video; el resto de la voz, no.', count: ['parte se queda', 'partes se quedan'], off: 'No suena',
  act: [1, '<i class="fas fa-check"></i> Dejar este tramo'], undo: 'No dejarlo', reset: 'Quitar todas las partes',
});
const cutSync = () => { choirPanel.sync(); voicePanel.sync(); }, cutHead = () => { choirPanel.head(); voicePanel.head(); };
