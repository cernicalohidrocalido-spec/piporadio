'use strict';
// Karaoke, para publicar: video vertical o cuadrado (entero o de un tramo), varios videos de una vez y textos para YouTube.
// Lo elegido vive en kar (form, part) y no se guarda con la canción: el karaoke guardado no cambia.

// ── Tramo ──
const karPlain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').trim();
// El coro como [primer renglón, último]: por su etiqueta en la letra o por lo que se repite. Si no hay, unos 30 s desde un tercio.
function karChorus(lines, lyrics = '') {
  const fits = (i, j) => j >= i && lines[j].b - lines[i].a <= 58, trim = (i, j) => { while (j > i && !fits(i, j)) j--; return [i, j]; };
  const tags = []; let n = 0;
  for (const raw of lyrics.split('\n')) { const t = raw.trim(), tag = /^[\[(]\s*([^\])]*)[\])]$/.exec(t); if (tag) tags.push([karPlain(tag[1]), n]); else n += karLyrics(t).length; }
  if (n === lines.length) { // solo si la letra sigue siendo la misma que se sincronizó
    const k = tags.findIndex(([t, at], i) => /^(coro|chorus|estribillo|hook)\b/.test(t) && at < (tags[i + 1]?.[1] ?? n));
    if (k >= 0) return trim(tags[k][1], (tags[k + 1]?.[1] ?? n) - 1);
  }
  const text = lines.map(l => karPlain(l.w.map(w => w[0]).join(' '))); let best = null;
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    let k = 0, size = 0; while (i + k < j && j + k < lines.length && text[i + k] && text[i + k] === text[j + k]) size += text[i + k++].length;
    if (k > 1 && (!best || size > best[2])) best = [i, i + k - 1, size];
  }
  if (best) return trim(best[0], best[1]);
  const from = Math.floor(lines.length / 3); let to = from; while (to < lines.length - 1 && lines[to + 1].b - lines[from].a <= 30) to++;
  return [from, to];
}
// De dónde a dónde se corta: un respiro antes y después, sin pisar los renglones vecinos.
function karClipTimes(lines, [i, j]) {
  const a = lines[i].a, b = lines[j].b, prev = lines[i - 1], next = lines[j + 1];
  return [Math.max(0, a - 2, prev ? Math.min(prev.b, a - 0.4) : 0), next ? Math.max(b, Math.min(b + 1, next.a - 0.05)) : b + 1];
}

// Los formatos: [nombre, para qué sirve, nombre de archivo]. El primero es el de siempre.
const KAR_FORM = { wide: ['Horizontal', 'Para YouTube y la tele', ''], tall: ['Vertical', 'Para Shorts, TikTok y Reels', ', vertical'], square: ['Cuadrado', 'Para publicaciones de Instagram y Facebook', ', cuadrado'] };
const karClip = {
  short: k => k.form === 'tall' || k.form === 'square', // los que pueden llevar solo un tramo
  frame(e, k) { e.classList.toggle('tall', k.form === 'tall'); e.classList.toggle('square', k.form === 'square'); },
  on: k => karClip.short(k) && !!k.part && !!k.set.lines?.length,
  pair(k) { const n = k.set.lines.length - 1, i = Math.min(n, k.part[0]); return [i, Math.max(i, Math.min(n, k.part[1]))]; }, // la letra pudo cambiar después
  range(k) { if (!karClip.on(k)) return null; const [a, b] = karClipTimes(k.set.lines, karClip.pair(k)); return [a, k.inst ? Math.min(b, k.inst.duration) : b]; },
  lines(k) { const all = k.set.lines || []; if (!karClip.on(k)) return all; const [i, j] = karClip.pair(k); return all.slice(i, j + 1); },
  tag: k => (KAR_FORM[k.form] || KAR_FORM.wide)[2] + (karClip.on(k) ? ', tramo' : ''),
  // El audio del tramo, con entrada y salida suaves.
  cut(k, buf) {
    const r = karClip.range(k); if (!r) return buf;
    const sr = buf.sampleRate, from = Math.round(r[0] * sr), len = Math.min(buf.length - from, Math.round((r[1] - r[0]) * sr)), out = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
    const up = Math.min(len / 2, 0.15 * sr), down = Math.min(len / 2, 0.5 * sr);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = out.getChannelData(c); d.set(buf.getChannelData(c).subarray(from, from + len));
      if (from) for (let i = 0; i < up; i++) d[i] *= i / up;
      for (let i = 0; i < down; i++) d[len - 1 - i] *= i / down;
    }
    return out;
  },
  html: `<div class="kar-shape"><div class="seg" id="karShape" role="group" aria-label="Formato del video">${Object.entries(KAR_FORM).map(([v, [t]]) => `<button data-v="${v}">${t}</button>`).join('')}</div><span class="opt-note" id="karShapeNote" style="margin:0"></span>
        <div class="kar-clip" id="karClipBox" hidden><div class="seg" id="karClipMode" role="group" aria-label="Duración"><button data-v="part">Un tramo</button><button data-v="all">Canción completa</button></div>
          <div id="karClipPick"><div class="two-col"><div><label class="lbl" for="karClipA">Empieza en</label><select class="inp" id="karClipA"></select></div><div><label class="lbl" for="karClipB">Termina en</label><select class="inp" id="karClipB"></select></div></div></div>
          <div class="opt-note" id="karClipNote"></div></div></div>`,
  set(change) {
    const k = kar; if (!k || k.busy) return;
    karStop(); Object.assign(k, change);
    if (karClip.short(k) && k.part === undefined && k.set.lines?.length) k.part = karChorus(k.set.lines, k.set.lyrics);
    const r = karClip.range(k); if (r) k.at = r[0] + 2.5 < r[1] ? r[0] + 2.5 : r[0];
    karSync(); karRefresh();
  },
  sync() {
    const k = kar, lines = k.set.lines || [], on = karClip.on(k);
    const form = k.form || 'wide'; if (karClip.short(k) && k.part === undefined && lines.length) k.part = karChorus(lines, k.set.lyrics); // se sincronizó ya en vertical
    markSeg('karShape', form); $('karShapeNote').textContent = KAR_FORM[form][1];
    karClip.frame($('karCanvas'), k); $('karClipBox').hidden = !karClip.short(k) || !lines.length; if ($('karClipBox').hidden) return;
    markSeg('karClipMode', on ? 'part' : 'all'); $('karClipPick').hidden = !on;
    const total = karTotal(); let sec = total;
    if (on) {
      const [i, j] = karClip.pair(k), r = karClip.range(k), opt = (l, n) => `<option value="${n}">${fmtT(l.a)} · ${esc(l.w.map(w => w[0]).join(' '))}</option>`; sec = r[1] - r[0];
      $('karClipA').innerHTML = lines.map(opt).join(''); $('karClipA').value = i;
      $('karClipB').innerHTML = lines.map((l, n) => n < i ? '' : opt(l, n)).join(''); $('karClipB').value = j;
    }
    $('karClipNote').textContent = 'Dura ' + fmtT(Math.round(sec)) + '. ' + (sec > 180 ? k.form === 'tall' ? 'YouTube acepta Shorts de hasta 3 minutos. Para eso, elige un tramo.' : '' : on ? '«Ver y oír» toca solo este tramo.' : '');
  },
  start() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on('karShape', 'click', e => { const b = e.target.closest('button'); if (b) karClip.set({ form: b.dataset.v }); });
    on('karClipMode', 'click', e => { const b = e.target.closest('button'); if (b) karClip.set({ part: b.dataset.v === 'part' ? kar.part || undefined : null }); });
    on('karClipA', 'change', e => { const i = +e.target.value; karClip.set({ part: [i, Math.max(i, kar.part[1])] }); });
    on('karClipB', 'change', e => karClip.set({ part: [karClip.pair(kar)[0], +e.target.value] }));
  },
};

// ── Tamaño del video ──
// rate: lo que YouTube recomienda a 30 fotogramas, y menos en los grandes, porque la letra casi no se mueve: https://support.google.com/youtube/answer/1722171
// Uno para todos los videos: se recuerda en este navegador y no viaja con la canción. q: respecto a 1080p.
const karSizeText = b => b < 1e9 ? Math.max(1, b < 1e8 ? Math.round(b / 1e6) : Math.round(b / 1e7) * 10) + ' MB' : (b / 1e9).toFixed(1).replace('.', ',') + ' GB';
const karRes = {
  list: {
    720: { name: '720p', text: 'HD', q: 2 / 3, rate: 5e6, note: 'Pesa poco y se crea antes. Va bien para WhatsApp o una tele pequeña.' },
    1080: { name: '1080p', text: 'Full HD', q: 1, rate: 8e6, note: 'El recomendado para YouTube y para redes sociales.' },
    1440: { name: '1440p', text: '2K', q: 4 / 3, rate: 14e6, code: 'avc1.640032', note: 'Más nítido en pantallas grandes. Tarda más en crearse.' },
    2160: { name: '4K', text: 'Ultra HD', q: 2, rate: 26e6, code: 'avc1.640033', note: 'El más nítido, para teles grandes. Es el que más tarda y más pesa.' },
  },
  off: new Set(), // los que este navegador no puede crear
  id() { const v = store.get('pr_kar_res', 1080); return this.list[v] && !this.off.has(String(v)) ? v : 1080; },
  now() { return this.list[this.id()]; },
  tag() { const id = this.id(); return id === 1080 ? '' : ', ' + this.list[id].name; },
  // Lo que pesa un video, en bytes. El primer cálculo es el máximo; después, según lo que pesó el último.
  ratio: () => store.get('pr_kar_peso', 0),
  size(sec, r = this.now()) { return (r.rate * (this.ratio() || 1) + 192e3) * sec / 8; },
  about(sec, r) { return (this.ratio() ? 'unos ' : 'hasta ') + karSizeText(this.size(sec, r)); },
  learn(r, bytes, sec, sound) { if (sec > 10) store.set('pr_kar_peso', Math.min(1.5, Math.max(0.01, (bytes * 8 / sec - sound) / r.rate))); },
  async probe() { // los grandes, solo si salen en el mismo formato que el normal
    const can = async (codec, { q, rate }) => { try { return (await VideoEncoder.isConfigSupported({ codec, width: 1920 * q, height: 1080 * q, bitrate: rate, framerate: KAR.FPS })).supported; } catch (e) { return false; } };
    if (typeof VideoEncoder === 'undefined') return;
    const avc = await can('avc1.640028', this.list[1080]);
    for (const [id, r] of Object.entries(this.list)) if (r.code && !await can(avc ? r.code : 'vp09.00.51.08', r)) this.off.add(id);
    if (this.off.size) karSync();
  },
  html: id => `<div class="kar-res-box"><div class="kar-h"><b>Tamaño del video</b><span id="${id}Note"></span></div><div class="kar-res" id="${id}" role="group" aria-label="Tamaño del video">${Object.entries(karRes.list).map(([v, r]) => `<button data-v="${v}"><b>${r.name}</b><small>${r.text}</small><small data-mb></small></button>`).join('')}</div><div class="opt-note" id="${id}Tip"></div></div>`,
  // sec: segundos de todos los videos que se van a crear
  paint(id, sec, busy, form) {
    const at = this.id(), { q, note } = this.list[at], { W, H } = karShape({ form }); markSeg(id, String(at));
    for (const b of $(id).children) { const no = this.off.has(b.dataset.v), t = no ? 'No disponible' : sec ? this.about(sec, this.list[b.dataset.v]) : ''; b.disabled = busy || no; const mb = b.querySelector('[data-mb]'); if (mb.textContent !== t) mb.textContent = t; }
    $(id + 'Note').textContent = W * q + ' × ' + H * q; $(id + 'Tip').textContent = note;
  },
  sync() { const k = kar, r = karClip.range(k); this.paint('karRes', r ? r[1] - r[0] : k.inst?.duration || 0, !!k.busy || !!lote.busy, k.form); },
  start() {
    for (const id of ['karRes', 'loteRes']) $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (b) { store.set('pr_kar_res', +b.dataset.v); karSync(); } });
    this.probe();
  },
};

// ── Varios videos de una vez ──
// Cada formato se dibuja una vez y sirve para todas las voces: tres versiones tardan casi lo mismo que una.
const KAR_VOICES = [['no', 'Sin voz', 0, 'sin voz'], ['low', 'Con guía bajita', 0.15, 'guía bajita'], ['high', 'Con guía fuerte', 0.5, 'guía fuerte'], ['full', 'Con la voz completa', 1, 'con voz']];
// Cuánto falta, según lo que ya se hizo desde at.
function karLeft(at, done) { const left = done > 0.03 ? (Date.now() - at) / done * (1 - done) / 1000 : 0; return !left ? '' : left < 60 ? ', falta menos de un minuto' : ', faltan unos ' + Math.ceil(left / 60) + ' min'; }
const karBatch = {
  pick: { no: true, low: true, high: true, wide: true, tall: false, square: false },
  html: `<details class="kar-more" id="karBatch"><summary>Crear varios videos de una vez</summary>
        <div class="kar-opt"><span>Voz principal</span>${KAR_VOICES.map(([k, t]) => `<label class="vc-check"><input type="checkbox" data-pick="${k}"> <span>${t}</span></label>`).join('')}</div>
        <div class="kar-opt"><span>Formato</span>${Object.entries(KAR_FORM).map(([v, [t]]) => `<label class="vc-check"><input type="checkbox" data-pick="${v}"> <span>${t}</span></label>`).join('')}</div>
        <div class="opt-note" id="karBatchNote"></div>
        <button class="btn" id="karBatchGo"><i class="fas fa-film"></i> <span id="karBatchTxt"></span></button>
        <div id="karBatchList" role="list" aria-label="Videos"></div></details>`,
  // Lo que se va a hacer, por formato: [{ form, voices: [...] }]
  plan(k) {
    const voices = KAR_VOICES.filter(([v, , g]) => karBatch.pick[v] && (!g || k.voc));
    return Object.keys(KAR_FORM).filter(f => karBatch.pick[f] && voices.length).map(form => ({ form, voices }));
  },
  sec: (k, plan) => plan.reduce((n, p) => { const r = karClip.range(karBatch.view(k, p.form)); return n + p.voices.length * (r ? r[1] - r[0] : k.inst.duration); }, 0), // lo que duran todos juntos
  // La misma canción vista en otro formato, sin tocar lo que hay en pantalla.
  view(k, form) { const v = Object.assign(Object.create(k), { form, part: k.part }); if (karClip.short(v) && v.part === undefined && k.set.lines?.length) v.part = karChorus(k.set.lines, k.set.lyrics); return v; },
  // Crea los videos de una canción. on: { say, signal, start(formato), step(formato, parte, parte de todo), file(formato, voz, video, nombre) }
  async make(k, plan, { say, signal, start, step, file }) {
    const sound = new Map(), voices = plan[0].voices, sec = plan.map(p => { const r = karClip.range(karBatch.view(k, p.form)); return r ? r[1] - r[0] : k.inst.duration; }), all = sec.reduce((a, b) => a + b, 0);
    for (const [i, [id, text, guide]] of voices.entries()) { sound.set(id, await karAudio(k, () => say('Preparando el audio ' + (i + 1) + ' de ' + voices.length + ' (' + text.toLowerCase() + ')'), signal, guide)); signal.throwIfAborted(); }
    let before = 0;
    for (const [i, { form }] of plan.entries()) {
      const v = karBatch.view(k, form); start(form);
      const { blobs, ext } = await karRender(v, voices.map(([id]) => karClip.cut(v, sound.get(id))), (text, part) => step(form, part, (before + sec[i] * part) / all), signal);
      before += sec[i];
      for (const [n, [id, , , tag]] of voices.entries()) await file(form, id, blobs[n], karFileName(v, ', ' + tag + karClip.tag(v)) + '.' + ext);
    }
  },
  go() {
    const k = kar, plan = karBatch.plan(k); if (!plan.length || k.busy) return;
    k.jobs = plan.flatMap(({ form, voices }) => voices.map(([id, text]) => ({ form, id, text: KAR_FORM[form][0] + ', ' + text.toLowerCase(), state: 'wait' })));
    const started = { at: 0 };
    return karWork('Preparando el audio', async (say, signal) => {
      try {
        karUid(k); await pago.allow(k.set);
        await karBatch.make(k, plan, { say, signal,
          start(form) { k.jobs.forEach(j => { if (j.form === form) j.state = 'now'; }); karBatch.list(); },
          step(form, part, done) {
            started.at ||= Date.now();
            k.jobs.forEach(j => { if (j.form === form) j.part = part; }); karBatch.list(); document.title = Math.floor(done * 100) + '% · ' + APP_NAME;
            say('Creando ' + k.jobs.length + (k.jobs.length === 1 ? ' video, ' : ' videos, ') + Math.floor(done * 100) + '%' + karLeft(started.at, done));
          },
          async file(form, id, blob, name) {
            Object.assign(k.jobs.find(j => j.form === form && j.id === id), { state: 'done', blob, name });
            triggerDownload(blob, name); karBatch.list(); await new Promise(r => setTimeout(r, 400)); // seguidas, el navegador puede saltarse alguna
          } });
        k.set.made = Date.now(); karSave(); toast('🎬 ' + (k.jobs.length === 1 ? 'Tu video está listo' : 'Tus ' + k.jobs.length + ' videos están listos'), 8000);
      } finally { const at = PAGES[document.body.dataset.page]; document.title = (at ? at + ' · ' : '') + APP_NAME; for (const j of k.jobs) if (j.state !== 'done') j.state = 'stop'; karBatch.list(); }
    });
  },
  list() {
    const k = kar, box = $('karBatchList'), jobs = k?.jobs || [];
    const key = jobs.map(j => j.state + Math.floor((j.part || 0) * 100)).join() + (k?.song.id || ''); if (box.dataset.key === key) return; box.dataset.key = key;
    const say = j => ({ wait: 'En espera', now: 'Creando, ' + Math.floor((j.part || 0) * 100) + '%', stop: 'Sin terminar', done: j.blob && Math.max(1, Math.round(j.blob.size / 1e6)) + ' MB' })[j.state];
    box.innerHTML = jobs.map((j, i) => `<div class="kar-job ${j.state}" role="listitem"><i class="fas fa-${{ wait: 'clock', now: 'spinner fa-spin', stop: 'xmark', done: 'circle-check' }[j.state]}"></i><span>${j.text}</span><small>${say(j)}</small>${j.state === 'done' ? `<button class="st-chip sm" data-job="${i}"><i class="fas fa-download"></i> Descargar</button>` : ''}</div>`).join('');
  },
  sync() {
    const k = kar, busy = !!k.busy, n = karBatch.plan(k).reduce((a, p) => a + p.voices.length, 0), ready = k.inst && k.set.lines?.length;
    for (const e of document.querySelectorAll('#karBatch [data-pick]')) { const v = KAR_VOICES.find(x => x[0] === e.dataset.pick), off = !!v?.[2] && !k.voc; e.checked = karBatch.pick[e.dataset.pick] && !off; e.disabled = busy || off; }
    $('karBatchTxt').textContent = n === 1 ? 'Crear 1 video' : 'Crear ' + n + ' videos'; $('karBatchGo').disabled = busy || !n || !ready;
    const cut = ['tall', 'square'].filter(f => karBatch.pick[f]), v = cut.length && ready && karBatch.view(k, cut[0]), r = v && karClip.range(v);
    $('karBatchNote').textContent = (!k.voc ? 'Para las versiones con guía, sube la voz principal. ' : '') + (v ? cut.map(f => KAR_FORM[f][0]).join(' y ') + ': ' + (r ? 'el tramo de ' + fmtT(Math.round(r[1] - r[0])) + '. Cámbialo arriba, en «Formato». ' : 'la canción completa. ') : '') + (n && ready ? 'En ' + karRes.now().name + ', ' + karRes.about(karBatch.sec(k, karBatch.plan(k))) + ' en total. ' : '') + 'Puedes dejarlo trabajando en otra pestaña. Si el navegador pregunta, permite descargar varios archivos.';
    karBatch.list(); for (const b of document.querySelectorAll('#karBatchList button')) b.disabled = false; // lo ya hecho se puede descargar mientras sigue
  },
  start() {
    $('karBatch').addEventListener('change', e => { if (e.target.dataset.pick) { karBatch.pick[e.target.dataset.pick] = e.target.checked; karBatch.sync(); } });
    $('karBatchGo').addEventListener('click', () => karBatch.go());
    $('karBatchList').addEventListener('click', e => { const b = e.target.closest('button'), j = b && kar.jobs?.[b.dataset.job]; if (j?.blob) triggerDownload(j.blob, j.name); });
  },
};

// ── Textos para YouTube ──
// Límites de YouTube: título 100, descripción 5000 (sin < ni >) y etiquetas 500 entre todas.
function karPostText({ title, artist, genre, lyrics, tone = 0, form = 'wide', guide = false }) {
  const clean = s => (s || '').replace(/[<>]/g, '').replace(/[ \t]+/g, ' ').trim(), cap = (s, n) => s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
  const tall = form !== 'wide'; // los cortos llevan textos cortos
  title = clean(title) || 'Karaoke'; artist = clean(artist); genre = genre === 'Audio' ? '' : clean(genre);
  const hash = s => '#' + karWordsCap(s), key = tone ? ', ' + toneText(tone) : '', words = karLyrics(lyrics || '').map(clean);
  const tail = guide === 'full' ? ' (Letra' + key + ')' : ' (Karaoke' + (tall ? '' : ' con letra') + (guide ? (tall ? ' con' : ' y') + ' voz guía' : '') + key + ')', by = artist ? ' - ' + artist : '';
  const head = (title + by + tail).length <= 100 ? title + by + tail : cap(title, 100 - tail.length) + tail;
  const tags = ['#Karaoke', form === 'tall' && '#Shorts', artist && hash(artist), genre && hash(genre)].filter(x => x && x.length > 1);
  const spanish = /[ñ¿¡]|\b(que|los|las|por|para|con|una|mi|tu)\b/i.test(words.join(' '));
  const intro = 'Canta «' + title + '»' + (artist ? ' de ' + artist : '') + ' con la letra en pantalla.' + (tone ? ' Esta versión está ' + toneText(tone) + ' que la original.' : '');
  const foot = '\n\n' + [...new Set(tags)].join(' '); let body = tall ? '' : '\n\nLetra:\n' + words.join('\n');
  if (!words.length) body = '';
  if (intro.length + body.length + foot.length > 5000) body = cap(body, 5000 - intro.length - foot.length);
  const list = []; let size = 0; // YouTube cuenta también las comas y las comillas
  for (const t of ['karaoke', title + ' karaoke', title, title + ' letra', artist && artist + ' karaoke', artist, genre && 'karaoke ' + genre, genre, 'karaoke con letra', spanish && 'karaoke en español', 'pista para cantar', 'instrumental']) {
    const x = t && t.replace(/[,"]/g, '').toLowerCase(); if (!x || x.length > 60 || list.includes(x) || size + x.length + 3 > 490) continue;
    list.push(x); size += x.length + 3;
  }
  return { title: head, desc: intro + body + foot, tags: list.join(', ') };
}
const karWordsCap = s => s.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');

const karPost = {
  html: `<details class="kar-more kar-post" id="karPost"><summary>Textos para YouTube</summary>${[['title', 'Título', 2], ['desc', 'Descripción', 7], ['tags', 'Etiquetas', 3]].map(([k, t, n]) => `<div class="kar-h"><label for="karPost-${k}"><b>${t}</b></label><span></span><span class="st-sp"></span><button class="st-chip sm" data-copy="${k}"><i class="fas fa-copy"></i> Copiar</button></div><textarea class="inp textarea" id="karPost-${k}" rows="${n}"></textarea>`).join('')}
        <div class="ed-row"><button class="st-chip sm" id="karPostAgain"><i class="fas fa-rotate-left"></i> Volver a escribirlos</button></div><div class="opt-note">Puedes cambiarlos antes de copiarlos. Tus cambios no se guardan al cerrar la canción.</div></details>`,
  sync() {
    const k = kar, t = karPostText({ ...k.set, title: k.set.title || k.song.name, genre: k.song.genre, form: k.form }), mine = k.post ||= {};
    for (const f of ['title', 'desc', 'tags']) { const e = $('karPost-' + f); if (e !== document.activeElement) e.value = mine[f] ?? t[f]; }
    $('karPostAgain').hidden = !Object.keys(mine).length;
  },
  start() {
    const box = $('karPost');
    box.addEventListener('input', e => { kar.post[e.target.id.slice(8)] = e.target.value; $('karPostAgain').hidden = false; });
    box.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'karPostAgain') { kar.post = {}; return karPost.sync(); }
      const field = $('karPost-' + b.dataset.copy);
      try { await navigator.clipboard.writeText(field.value); toast('✅ Copiado'); } catch (err) { field.focus(); field.select(); toast('Pulsa Ctrl + C para copiar'); }
    });
  },
};
