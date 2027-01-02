'use strict';
// Karaoke, para publicar: video vertical (entero o de un tramo) y textos para YouTube.
// Lo elegido vive en kar (tall, part) y no se guarda con la canción: el karaoke guardado no cambia.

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

const karClip = {
  on: k => !!k.tall && !!k.part && !!k.set.lines?.length,
  pair(k) { const n = k.set.lines.length - 1, i = Math.min(n, k.part[0]); return [i, Math.max(i, Math.min(n, k.part[1]))]; }, // la letra pudo cambiar después
  range(k) { if (!karClip.on(k)) return null; const [a, b] = karClipTimes(k.set.lines, karClip.pair(k)); return [a, k.inst ? Math.min(b, k.inst.duration) : b]; },
  lines(k) { const all = k.set.lines || []; if (!karClip.on(k)) return all; const [i, j] = karClip.pair(k); return all.slice(i, j + 1); },
  tag: k => k.tall ? ', vertical' + (karClip.on(k) ? ', tramo' : '') : '',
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
  html: `<div class="kar-shape"><div class="seg" id="karShape" role="group" aria-label="Formato del video"><button data-v="wide">Horizontal</button><button data-v="tall">Vertical</button></div><span class="opt-note" id="karShapeNote" style="margin:0"></span>
        <div class="kar-clip" id="karClipBox" hidden><div class="seg" id="karClipMode" role="group" aria-label="Duración"><button data-v="part">Un tramo</button><button data-v="all">Canción completa</button></div>
          <div id="karClipPick"><div class="two-col"><div><label class="lbl" for="karClipA">Empieza en</label><select class="inp" id="karClipA"></select></div><div><label class="lbl" for="karClipB">Termina en</label><select class="inp" id="karClipB"></select></div></div></div>
          <div class="opt-note" id="karClipNote"></div></div></div>`,
  set(change) {
    const k = kar; if (!k || k.busy) return;
    karStop(); Object.assign(k, change);
    if (k.tall && k.part === undefined && k.set.lines?.length) k.part = karChorus(k.set.lines, k.set.lyrics);
    const r = karClip.range(k); if (r) k.at = r[0] + 2.5 < r[1] ? r[0] + 2.5 : r[0];
    karSync(); karRefresh();
  },
  sync() {
    const k = kar, lines = k.set.lines || [], on = karClip.on(k);
    if (k.tall && k.part === undefined && lines.length) k.part = karChorus(lines, k.set.lyrics); // se sincronizó ya en vertical
    markSeg('karShape', k.tall ? 'tall' : 'wide'); $('karShapeNote').textContent = k.tall ? 'Para Shorts, TikTok y Reels' : 'Para YouTube y la tele';
    $('karCanvas').classList.toggle('tall', !!k.tall); $('karClipBox').hidden = !k.tall || !lines.length; if ($('karClipBox').hidden) return;
    markSeg('karClipMode', on ? 'part' : 'all'); $('karClipPick').hidden = !on;
    const total = karTotal(); let sec = total;
    if (on) {
      const [i, j] = karClip.pair(k), r = karClip.range(k), opt = (l, n) => `<option value="${n}">${fmtT(l.a)} · ${esc(l.w.map(w => w[0]).join(' '))}</option>`; sec = r[1] - r[0];
      $('karClipA').innerHTML = lines.map(opt).join(''); $('karClipA').value = i;
      $('karClipB').innerHTML = lines.map((l, n) => n < i ? '' : opt(l, n)).join(''); $('karClipB').value = j;
    }
    $('karClipNote').textContent = 'Dura ' + fmtT(Math.round(sec)) + '. ' + (sec > 180 ? 'YouTube acepta Shorts de hasta 3 minutos. Para eso, elige un tramo.' : on ? '«Ver y oír» toca solo este tramo.' : '');
  },
  start() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on('karShape', 'click', e => { const b = e.target.closest('button'); if (b) karClip.set({ tall: b.dataset.v === 'tall' }); });
    on('karClipMode', 'click', e => { const b = e.target.closest('button'); if (b) karClip.set({ part: b.dataset.v === 'part' ? kar.part || undefined : null }); });
    on('karClipA', 'change', e => { const i = +e.target.value; karClip.set({ part: [i, Math.max(i, kar.part[1])] }); });
    on('karClipB', 'change', e => karClip.set({ part: [karClip.pair(kar)[0], +e.target.value] }));
  },
};

// ── Textos para YouTube ──
// Límites de YouTube: título 100, descripción 5000 (sin < ni >) y etiquetas 500 entre todas.
function karPostText({ title, artist, genre, lyrics, tone = 0, tall = false }) {
  const clean = s => (s || '').replace(/[<>]/g, '').replace(/[ \t]+/g, ' ').trim(), cap = (s, n) => s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
  title = clean(title) || 'Karaoke'; artist = clean(artist); genre = genre === 'Audio' ? '' : clean(genre);
  const hash = s => '#' + karWordsCap(s), key = tone ? ', ' + toneText(tone) : '', words = karLyrics(lyrics || '').map(clean);
  const tail = ' (Karaoke' + (tall ? '' : ' con letra') + key + ')', by = artist ? ' - ' + artist : '';
  const head = (title + by + tail).length <= 100 ? title + by + tail : cap(title, 100 - tail.length) + tail;
  const tags = ['#Karaoke', tall && '#Shorts', artist && hash(artist), genre && hash(genre)].filter(x => x && x.length > 1);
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
    const k = kar, t = karPostText({ ...k.set, title: k.set.title || k.song.name, genre: k.song.genre, tall: k.tall }), mine = k.post ||= {};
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
