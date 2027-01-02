'use strict';
// Karaoke, varias canciones: se suben juntas, se sincronizan seguidas, se revisan una a una y de
// cada una sale un paquete con sus videos, la miniatura y los textos para YouTube.
// Cada canción es un karaoke normal de la Librería. Aquí solo se guarda la lista (pr_kar_lote):
//   { id, on (marcada), seen (letra revisada), resync (la letra cambió), done (fecha del paquete) }
// Se trabaja de una en una y se suelta el audio al terminar: abierto, cada canción ocupa cientos de MB.

// ── Qué archivos forman cada canción (sin página: se prueba en test/karaoke.test.js) ──
const LOTE_TAG = /^(.*?)([\s_\-–([]+)(?:(?:lead|main|backing|backup|background)[\s_-]*)?(?:vocals?|voice|voz(?:[\s_-]*principal)?|coros?|segundas[\s_-]*voces|instrumental|sin[\s_-]*voz|no[\s_-]*vocals?|karaoke|stems?|pistas?|drums?|bass|guitars?|keyboards?|piano|strings|brass|woodwinds?|percussion|synths?|fx|other|letra|lyrics)[\s_)\]]*$/i;
const loteBase = name => name.split('/').pop().replace(/\.[^.]+$/, '');
function loteTail(name) { // «Amor (Vocals)» → Amor, y si la marca es clara o solo un espacio la separa
  const base = loteBase(name), m = LOTE_TAG.exec(base);
  return m && m[1].trim() ? { bare: karPlain(m[1]), sure: /[([_]|[-–]\s/.test(m[2]), raw: karPlain(base) } : { bare: karPlain(base), sure: false, raw: karPlain(base), whole: true };
}
// [{ zip } | { whole, stems }] y las letras sueltas, cada una con los nombres con los que se la puede reconocer.
function loteGroups(files) {
  const of = re => files.filter(f => re.test(f.name)), zips = of(/\.zip$/i), texts = of(/\.(txt|lrc)$/i), audio = files.filter(f => !zips.includes(f) && !texts.includes(f));
  const tails = new Map(files.map(f => [f, loteTail(f.name)])), groups = new Map(), songs = zips.map(f => ({ zip: f, keys: [tails.get(f).raw, tails.get(f).bare] }));
  for (const f of audio) {
    const t = tails.get(f), pair = !t.whole && (t.sure || audio.some(o => o !== f && (tails.get(o).bare === t.bare || tails.get(o).raw === t.bare))); // «Mi voz.mp3» sola es una canción
    const key = pair ? t.bare : t.raw, g = groups.get(key) || { stems: [], keys: [key] };
    if (pair) g.stems.push(f); else if (g.whole) { songs.push({ whole: f, stems: [], keys: [] }); continue; } else g.whole = f;
    groups.set(key, g);
  }
  // La canción entera que ya viene con sus pistas en un ZIP no se repite.
  for (const [key, g] of groups) if (g.stems.length || !songs.some(s => s.zip && s.keys.includes(key))) songs.push(g);
  return { songs, texts: texts.map(f => ({ file: f, keys: [tails.get(f).raw, tails.get(f).bare] })) };
}
// Letra de un archivo: sin las marcas de tiempo de los .lrc.
const loteLyrics = text => text.replace(/^\uFEFF/, '').replace(/^\[(?:ar|ti|al|by|offset|length|re|ve):.*\]\s*$/gim, '').replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, '').replace(/\r/g, '').trim();
// Los textos de todos los videos de una canción, en un solo archivo. files: [{ form, guide, name }]
function lotePosts(info, files, thumb) {
  const part = (form, head) => {
    const mine = files.filter(f => f.form === form); if (!mine.length) return [];
    const post = guide => karPostText({ ...info, form, guide });
    return [head, ...mine.flatMap(f => ['', 'Archivo: ' + f.name, 'Título: ' + post(f.guide).title]),
      ...(form === 'wide' && thumb ? ['', 'Miniatura: ' + thumb] : []), '', 'Descripción:', post(false).desc, '', 'Etiquetas:', post(false).tags, '', ''];
  };
  return [...part('wide', 'VIDEOS HORIZONTALES (YouTube)'), ...part('tall', 'VIDEOS VERTICALES (Shorts, TikTok y Reels)'), ...part('square', 'VIDEOS CUADRADOS (Instagram y Facebook)')].join('\n').trim().replace(/\n/g, '\r\n') + '\r\n';
}

const LOTE_LOOK = ['font', 'size', 'sung', 'sung2', 'motion', 'theme', 'artist'];
const loteClean = s => s.replace(/[\\/:*?"<>|]/g, '_').replace(/[\s.]+$/, '') || 'Karaoke';

const lote = {
  many: false, busy: null, now: null, list: null, pick: null, info: new Map(), rows: new Map(), errs: new Map(), zips: new Map(), saving: new Map(), run: 0,
  load() {
    if (this.list) return;
    const s = store.get('pr_kar_lote', {}); this.list = (Array.isArray(s.list) ? s.list : []).filter(x => Number.isFinite(x?.id));
    this.pick = { no: true, low: true, high: false, full: false, wide: true, tall: true, square: false, clean: false, clip: 'part', to: 'zip', ...s.pick };
    if (!window.showDirectoryPicker) this.pick.to = 'zip';
  },
  save() { store.set('pr_kar_lote', { list: this.list, pick: this.pick }); },
  song: it => S.songs.find(s => s.id === it.id),
  items() { return this.list.filter(it => this.song(it)); }, // las borradas de la Librería no salen
  set: song => kar?.song === song ? kar.set : song.karaoke || {},
  // Cambia el karaoke de una canción, esté o no abierta en la otra vista.
  write(song, change) {
    if (kar?.song === song) {
      Object.assign(kar.set, change); karSave();
      for (const [id, k] of [['karTitle', 'title'], ['karArtist', 'artist'], ['karLyrics', 'lyrics']]) if (k in change) $(id).value = change[k];
      if ('lines' in change) karRows(); karRefresh(); return;
    }
    song.karaoke = { ...karNewSet(song), ...change, at: Date.now() }; song.karaoke.uid ||= crypto.randomUUID();
    clearTimeout(this.saving.get(song)); this.saving.set(song, setTimeout(() => { this.saving.delete(song); if (isKept(song)) saveMeta(song); }, 400));
  },
  flush() { for (const [song, t] of this.saving) { clearTimeout(t); saveMeta(song); } this.saving.clear(); },
  // Deja de tener en memoria el audio de una canción que ya está guardada.
  free(song) { if (audioSizes.has(song.id) && S.songs[S.currentIdx] !== song && kar?.song !== song) song.buffer = null; },
  add(song, more = {}) {
    if (this.list.some(x => x.id === song.id)) return;
    this.write(song, {}); this.list.push({ id: song.id, on: true, ...more }); this.save();
  },

  // ── Estado de cada canción ──
  stale(it, set) { return !!it.resync && karLyrics(set.lyrics).join(' ') !== (set.lines || []).map(l => l.w.map(w => w[0]).join(' ')).join(' '); },
  // need: qué le falta ('track', 'lyrics', 'sync') o nada
  state(it) {
    const song = this.song(it), set = this.set(song), has = this.info.get(it.id) || {}, odd = (set.lines || []).filter(karOdd).length;
    const need = !has.track ? 'track' : set.lines?.length && !this.stale(it, set) ? '' : karLyrics(set.lyrics).length ? 'sync' : 'lyrics';
    const text = need ? { track: has.ready === undefined ? '' : 'Falta la pista sin voz', lyrics: 'Falta la letra', sync: set.lines?.length ? 'La letra cambió: falta sincronizarla' : 'Falta sincronizar la letra' }[need]
      : it.done ? 'Paquete creado' : it.seen ? 'Lista' : odd ? 'Revisa ' + (odd === 1 ? 'un renglón' : odd + ' renglones') : 'Falta que revises la letra';
    return { song, set, has, need, text };
  },
  async look() { // qué pistas hay guardadas
    const run = ++this.run;
    for (const it of this.items()) {
      const [files, cor] = await Promise.all([karGet(it.id + '/pistas'), karGet(it.id + '/coros')]);
      this.info.set(it.id, { ready: true, track: !!files?.length, voc: !!files?.some(f => isVocalStem(f.name)), cor: !!cor });
    }
    if (run === this.run) this.paint();
  },

  // ── Un trabajo largo cada vez ──
  async work(text, fn) {
    if (this.busy) { toast('⏳ Espera a que termine lo que está en marcha'); return; }
    const t0 = Date.now(), ctl = this.busy = new AbortController(); let step = text, awake = null;
    const show = () => { $('loteMsg').textContent = step + ' · ' + fmtT((Date.now() - t0) / 1000); };
    show(); this.paint(); const clock = setInterval(show, 1000);
    navigator.wakeLock?.request('screen').then(w => { if (this.busy === ctl) awake = w; else w.release(); }).catch(() => {}); // que la computadora no se duerma a la mitad
    try { await fn(s => { step = s; show(); }, ctl.signal); }
    catch (e) { if (ctl.signal.aborted) toast('Cancelado. Lo que ya estaba hecho se conserva', 5000); else { console.error('Varias canciones:', e); toast('⚠️ ' + e.message, 10000); } }
    clearInterval(clock); awake?.release().catch(() => {}); this.busy = this.now = null; this.save(); await this.look();
  },
  // Hace lo mismo con cada canción. Si una falla, queda anotado en ella y se sigue con la siguiente.
  async each(list, signal, fn) {
    let bad = 0;
    for (const [i, it] of list.entries()) {
      const song = this.song(it); if (!song) continue;
      this.now = { id: it.id, text: '' }; this.errs.delete(it.id); this.paint();
      try { await fn(it, song, i); }
      catch (e) { signal.throwIfAborted(); if (e.stop) throw e; console.error('«' + song.name + '»:', e); this.errs.set(it.id, e.message); bad++; }
      finally { this.free(song); }
    }
    this.now = null; return bad;
  },

  // ── 1. Subir ──
  async upload(files) {
    if (!files.length) return;
    const { songs, texts } = loteGroups(files), lost = []; let made = 0;
    await this.work('Leyendo los archivos', async (say, signal) => {
      for (const [i, g] of songs.entries()) {
        const name = loteBase((g.zip || g.whole || g.stems[0]).name); signal.throwIfAborted();
        say('Leyendo ' + (songs.length > 1 ? (i + 1) + ' de ' + songs.length + ': ' : '') + '«' + name + '»');
        try {
          const { song, kept, note } = await this.take(g); g.song = song; this.add(song); made++;
          if (note) this.errs.set(song.id, note);
          if (!kept) throw Object.assign(new Error('No hay más espacio en el navegador. Borra canciones que no uses y vuelve a subir las que faltan, desde «' + name + '»'), { stop: true });
          this.free(song); await this.look();
        } catch (e) { if (e.stop) throw e; console.error('«' + name + '»:', e); lost.push('«' + name + '»: ' + e.message); }
      }
      const all = [...songs.filter(g => g.song), ...this.items().map(it => ({ song: this.song(it), keys: [] }))];
      for (const { file, keys } of texts) {
        const g = all.find(g => [...g.keys, karPlain(g.song.name), karPlain(this.set(g.song).title || '')].some(k => k && keys.includes(k))), text = loteLyrics(await file.text());
        if (!g) lost.push('«' + file.name + '»: no supe de qué canción es. Ponle el mismo nombre que a la canción'); else if (text) this.lyrics(this.list.find(x => x.id === g.song.id), text, true);
      }
    });
    $('loteLost').hidden = !lost.length; $('loteLost').textContent = lost.length ? 'No se pudo usar: ' + lost.join('. ') : '';
    if (made) toast('✅ ' + (made === 1 ? 'Canción lista' : made + ' canciones listas') + '. Ahora pega las letras que falten', 6000);
  },
  async take({ zip, whole, stems }) { // crea la canción de un grupo de archivos
    if (zip) return await karIsBackup(zip) ? karUnpack(zip) : karSongFrom([zip]);
    if (!whole) { if (stems.length < 2) throw new Error('es una sola pista. Sube también la canción o la otra pista'); return karSongFrom(stems); }
    const buffer = await decode(whole).catch(() => { throw new Error('no se pudo leer el audio. Prueba con MP3 o WAV'); }), song = audioSong(whole, buffer);
    addSong(song); const kept = await saveDB(song) === 'ok';
    if (!stems.length || !kept) return { song, kept };
    try {
      if (stems.every(f => isVocalStem(f.name))) throw new Error('Falta la pista sin voz');
      const list = await karImport(stems), inst = await decode(list[0].blob), { lag, r } = karOffset(toMono(buffer), toMono(inst), inst.sampleRate);
      if (r > 0.995) throw new Error('La pista es igual que la canción con voz. Sube la que no tiene voz');
      const shift = r >= 0.2 && Math.abs(lag) >= 0.02 ? lag : 0;
      const ok = await karPut(song.id + '/pistas', list.slice()) && (!list.coros || await karPut(song.id + '/coros', { blob: list.coros, zip: true, shift }));
      this.write(song, { shift });
      return { song, kept: ok, note: r < 0.2 ? 'No pude comprobar que la pista sea de la misma versión. Escúchala en «Revisar»' : '' };
    } catch (e) { return { song, kept: true, note: e.message }; }
  },
  lyrics(it, text, show) {
    const song = this.song(it), set = this.set(song);
    if (set.lines?.length) it.resync = true;
    it.done = 0; this.errs.delete(it.id); this.write(song, { lyrics: text }); this.save();
    if (show) { const e = this.rows.get(it.id)?.querySelector('textarea'); if (e) e.value = text; }
  },

  // ── 2. Preparar: quitar la voz donde haga falta y sincronizar ──
  todo() {
    const on = this.items().filter(it => it.on).map(it => ({ it, ...this.state(it) }));
    return { split: on.filter(x => x.need === 'track' && x.has.ready), sync: on.filter(x => x.need === 'sync') };
  },
  // remove: quitar la voz a las que no traen pista. Va aparte porque suena peor que las pistas de Suno.
  async prepare(remove) {
    const todo = this.todo(), split = remove ? todo.split : [], sync = remove ? todo.split.filter(x => karLyrics(x.set.lyrics).length && !x.set.lines?.length) : todo.sync, list = (remove ? split : sync).map(x => x.it); if (!list.length || this.busy) return;
    if (!canSync()) { toast('🔑 Guarda primero tu clave de ElevenLabs. Sin ella, abre cada canción con «Revisar» y marca la letra a mano, que es gratis', 9000); return; }
    if (S.singing) { toast('⏳ Espera a que termine «' + S.singing.name + '»'); return; }
    if (split.length && !await ask(split.length === 1 ? '¿Quitar la voz a una canción?' : '¿Quitar la voz a ' + split.length + ' canciones?', { text: split.slice(0, 5).map(x => '«' + x.song.name + '»').join(', ') + (split.length > 5 ? ' y otras' : '') + (split.length === 1 ? ' no trae' : ' no traen') + ' la pista sin voz. Al sacarla de la mezcla pueden quedar ruidos donde iba la voz. Con el ZIP de pistas de Suno suena mejor. Esto usa tu saldo de ElevenLabs.', ok: 'Quitarla de todos modos' })) return;
    return this.work('Preparando', async (say, signal) => {
      let bad; const head = i => list.length > 1 ? (i + 1) + ' de ' + list.length + ': ' : '';
      try {
        bad = await this.each(list, signal, async (it, song, i) => {
          if (kar?.song === song && kar.busy) throw new Error('La tienes abierta y trabajando. Vuelve a intentarlo cuando termine');
          const tell = text => { say(head(i) + '«' + song.name + '», ' + text.charAt(0).toLowerCase() + text.slice(1)); this.now.text = text; this.paint(); };
          if (split.some(x => x.it === it)) {
            tell('Separando la voz'); S.singing = { name: song.name + ' (karaoke)', text: 'Separando la voz', ctl: this.busy }; renderStudio();
            try {
              const files = await stemFiles(song, () => {}, signal); if (!files) throw new Error('No tiene audio guardado');
              if (!await karPut(song.id + '/pistas', files)) throw Object.assign(new Error('No hay espacio para guardar la pista de «' + song.name + '»'), { stop: true });
              this.write(song, { shift: 0 }); if (kar?.song === song) { await karLoad(kar, files); karSync(); }
            } finally { S.singing = null; renderStudio(); }
            this.info.set(it.id, { ...this.info.get(it.id), ready: true, track: true, voc: true });
          }
          if (!sync.some(x => x.it === it)) return;
          tell('Preparando el audio'); const k = karBlank(song); k.set = { ...k.set, ...this.set(song) }; await karFill(k);
          const text = k.set.lyrics, lines = await karAlignSong(k, karLyrics(text), tell, signal);
          this.write(song, { lines }); it.resync = this.set(song).lyrics !== text; it.seen = false; it.done = 0; this.save();
          const box = this.rows.get(it.id); if (box && !it.resync) this.unfold(box, false); // ya no hace falta tenerla abierta
        });
      } finally { if (S.singing?.ctl === this.busy) S.singing = null; }
      toast(bad ? '⚠️ ' + (bad === 1 ? 'Una canción no se pudo preparar' : bad + ' canciones no se pudieron preparar') + '. El motivo está en la lista' : remove ? '✅ Voz separada. Escucha cada pista antes de crear los paquetes' : '✅ Letras sincronizadas. Revísalas antes de crear los paquetes', 8000);
    });
  },

  // ── 3. Crear los paquetes ──
  voices(has) { return KAR_VOICES.filter(([v, , g]) => this.pick[v] && (!g || has.voc)); },
  formats() { return Object.keys(KAR_FORM).filter(f => this.pick[f]); },
  sec(it) { // lo que duran juntos todos los videos de una canción
    const song = this.song(it), set = this.set(song), all = song.duration || 180, r = this.pick.clip === 'part' && set.lines?.length ? karClipTimes(set.lines, karChorus(set.lines, set.lyrics)) : [0, all];
    return this.voices(this.info.get(it.id) || {}).length * this.formats().reduce((n, f) => n + (f !== 'wide' ? r[1] - r[0] : all), 0);
  },
  ready() { return this.items().filter(it => it.on && !this.state(it).need); },
  async go() {
    const list = this.ready(), { pick } = this; if (!list.length || this.busy) return;
    const unseen = list.filter(it => !it.seen);
    if (unseen.length && !await ask(unseen.length === 1 ? 'Hay una letra sin revisar' : 'Hay ' + unseen.length + ' letras sin revisar', { text: unseen.slice(0, 5).map(it => '«' + this.song(it).name + '»').join(', ') + (unseen.length > 5 ? ' y otras' : '') + '. Si algún renglón va a destiempo, saldrá así en los videos.', ok: 'Crear de todos modos' })) return;
    let dir = null;
    if (pick.to === 'dir') {
      try { dir = await showDirectoryPicker({ id: 'karaokes', mode: 'readwrite', startIn: 'videos' }); }
      catch (e) { if (e.name !== 'AbortError') toast('⚠️ No se pudo abrir la carpeta: ' + e.message, 8000); return; }
    }
    return this.work('Preparando los paquetes', async (say, signal) => {
      const long = it => this.song(it)?.duration || 180, all = list.reduce((n, it) => n + long(it), 0), used = new Set(), t0 = Date.now(); let before = 0, n = 0;
      try {
        const bad = await this.each(list, signal, async (it, song, i) => {
          const head = (list.length > 1 ? 'Canción ' + (i + 1) + ' de ' + list.length + ', ' : '') + '«' + song.name + '»'; let name = loteClean(this.set(song).title || song.name);
          for (let j = 2, base = name; used.has(name.toLowerCase()); j++) name = base + ' (' + j + ')'; // dos canciones con el mismo título
          used.add(name.toLowerCase());
          try {
            await this.pack(it, song, name, dir, { signal,
              say: text => { say(head + ': ' + text.charAt(0).toLowerCase() + text.slice(1)); this.now.text = text; this.paint(); },
              step: part => { const done = (before + long(it) * part) / all; say(head + ', ' + Math.floor(part * 100) + '%' + karLeft(t0, done)); this.now.text = 'Creando, ' + Math.floor(part * 100) + '%'; document.title = Math.floor(done * 100) + '% · Piporadio'; this.paint(); } });
            it.done = Date.now(); it.on = false; n++; this.save();
          } finally { before += long(it); }
        });
        toast((bad ? '⚠️ ' : '🎬 ') + (n === 1 ? 'Un paquete listo' : n + ' paquetes listos') + (dir ? ' en la carpeta «' + dir.name + '»' : '') + (bad ? '. ' + (bad === 1 ? 'Una canción falló' : bad + ' canciones fallaron') + ': el motivo está en la lista' : ''), 10000);
      } finally { const at = PAGES[document.body.dataset.page]; document.title = (at ? at + ' · ' : '') + APP_NAME; }
    });
  },
  // Un paquete: videos, miniatura y textos, en una carpeta o en un ZIP.
  async pack(it, song, name, dir, { say, step, signal }) {
    if (kar?.song === song) karFlush();
    const { pick } = this, k = karBlank(song); say('Abriendo el audio'); karUid(k); await pago.allow(k.set); await karFill(k); signal.throwIfAborted();
    if (!k.inst) throw new Error('Falta la pista sin voz');
    if (pick.clean) k.set.clean ||= 1; // solo para este paquete: la canción conserva su ajuste
    if (pick.clip === 'all') k.part = null; // sin valor, el vertical y el cuadrado llevan el coro
    const voices = this.voices({ voc: !!k.voc }); if (!voices.length) throw new Error('No tiene voz de guía. Marca también «Sin voz», o súbela en «Revisar»');
    const folder = dir && await dir.getDirectoryHandle(name, { create: true }), files = [], videos = [];
    const put = async (file, blob) => {
      if (!folder) { files.push({ name: file, blob }); return; }
      try { const h = await folder.getFileHandle(file, { create: true }), w = await h.createWritable(); await w.write(blob); await w.close(); }
      catch (e) { console.warn('Carpeta:', e); throw Object.assign(new Error(e.name === 'QuotaExceededError' ? 'No queda espacio en el disco' : 'No se pudo escribir en la carpeta. Elígela otra vez'), { stop: true }); }
    };
    await karBatch.make(k, this.formats().map(form => ({ form, voices })), { say, signal, start() {}, step: (form, part, done) => step(done),
      file: async (form, id, blob, file) => { videos.push({ form, guide: id === 'full' ? 'full' : id !== 'no', name: loteClean(file) }); await put(loteClean(file), blob); } });
    say('Guardando el paquete'); k.out = null;
    const thumb = name + ' (miniatura).jpg', pic = await new Promise(ok => karThumb(karLook(k)).toBlob(ok, 'image/jpeg', 0.92)); if (!pic) throw new Error('No se pudo crear la miniatura');
    await put(thumb, pic);
    await put(name + ' (textos para YouTube).txt', new Blob([lotePosts({ ...k.set, title: k.set.title || song.name, genre: song.genre }, videos, thumb)], { type: 'text/plain' }));
    signal.throwIfAborted();
    if (!folder && files.reduce((n, f) => n + f.blob.size, 0) > 3.9e9) { // un ZIP no llega a tanto: se entregan sueltos
      for (const f of files) { triggerDownload(f.blob, f.name); await new Promise(r => setTimeout(r, 400)); }
    } else if (!folder) {
      const zip = await karZip(files); this.keep(it.id, zip, name + ' (karaoke).zip'); triggerDownload(zip, name + ' (karaoke).zip');
      await new Promise(r => setTimeout(r, 400)); // seguidas, el navegador puede saltarse alguna
    }
    if (kar?.song === song) { kar.set.made = Date.now(); karSave(); } else this.write(song, { made: Date.now() });
  },
  // Los últimos ZIP quedan a mano por si el navegador no los bajó, sin pasar de unos 2 GB.
  keep(id, blob, name) {
    this.zips.delete(id); this.zips.set(id, { blob, name }); let size = [...this.zips.values()].reduce((n, z) => n + z.blob.size, 0);
    for (const [old, z] of this.zips) { if (size <= 2e9 || old === id) break; this.zips.delete(old); size -= z.blob.size; }
  },

  // ── Revisar: se abre en la vista de una canción ──
  opened(song) {
    this.load(); this.many = false; const it = this.list.find(x => x.id === song.id);
    if (it && this.set(song).lines?.length) { it.seen = true; this.save(); }
  },
  async open(it) { await openKaraoke(this.song(it), 'letra'); if (this.errs.has(it.id)) toast('⚠️ ' + this.errs.get(it.id), 8000); },
  next() { const list = this.items(), at = list.findIndex(x => x.id === kar?.song.id); return [...list.slice(at + 1), ...list.slice(0, Math.max(0, at))].find(it => !it.seen && !this.state(it).need); },
  async lookAll() { // el aspecto de la canción abierta, en todas las de la lista
    const k = kar, rest = this.items().filter(it => it.id !== k.song.id);
    if (!await ask('¿Usar este aspecto en todas?', { text: 'Las otras canciones de la lista tendrán este artista y esta letra, colores y fondo. Sus títulos no cambian.', ok: 'Usar en todas' })) return;
    const pic = await karGet(k.song.id + '/fondo'), change = Object.fromEntries(LOTE_LOOK.map(x => [x, k.set[x]])); let ok = true;
    for (const it of rest) { this.write(this.song(it), change); it.done = 0; ok = await karPut(it.id + '/fondo', pic || undefined) && ok; }
    this.save(); toast(ok ? '✅ Todas tienen el mismo aspecto' : '⚠️ El fondo no se pudo guardar en todas', 5000);
  },
  mode(many) { karStop(); if (kar?.tap) karTapEnd(); this.many = many; karSync(); if (many) this.look(); },

  // ── Página ──
  get html() {
    const box = (k, t) => `<label class="vc-check"><input type="checkbox" data-pick="${k}"> <span>${t}</span></label>`;
    return `<div id="loteBox" hidden>
  <div class="card kar-card lote-up" id="loteDrop"><div class="kar-h"><b>1. Canciones</b><span id="loteN"></span></div>
    <div class="ed-tools"><label class="btn-pri st-up" id="loteUpBtn"><i class="fas fa-arrow-up-from-bracket"></i> Subir varias canciones<input type="file" id="loteUp" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.zip,application/zip,.txt,.lrc,text/plain"></label><select class="inp" id="loteLib" aria-label="Añadir de tu Librería"></select></div>
    <div class="opt-note">Elige o arrastra un ZIP de Suno por canción. El de Auto split trae también los coros. Si subes la letra en un archivo .txt con el mismo nombre que la canción, se acomoda sola.</div>
    ${sunoGuide()}
    <div class="opt-note lote-bad" id="loteLost" role="status" hidden></div>
    <div id="loteRows" role="list" aria-label="Canciones"></div>
    <div id="lotePrepBox"><button class="btn-pri" id="lotePrep"><i class="fas fa-wand-magic-sparkles"></i> <span id="lotePrepTxt"></span></button><span class="opt-note">Usa ElevenLabs y cuesta unos 2 centavos de dólar por canción.</span></div>
    <div class="opt-note" id="loteSplitBox"><span id="loteSplitTxt"></span> Lo mejor es subir su ZIP de pistas de Suno. <button class="st-link" id="loteSplit">Quitar la voz aquí</button></div></div>
  <div class="card kar-card" id="loteMake"><div class="kar-h"><b>2. Qué lleva cada paquete</b></div>
    <div class="kar-opt"><span>Voz principal</span>${KAR_VOICES.map(([k, t]) => box(k, t)).join('')}</div>
    <div class="kar-opt"><span>Formato</span>${Object.entries(KAR_FORM).map(([v, [t]]) => box(v, t)).join('')}<div class="seg" id="loteClip" role="group" aria-label="Duración del vertical y del cuadrado"><button data-v="part">Solo el coro</button><button data-v="all">Canción completa</button></div></div>
    <div class="kar-opt"><span>Pista</span>${box('clean', 'Limpiar restos de voz y pitidos')}</div>
    <div class="kar-opt"><span>Artista o canal</span><input class="inp" id="loteArtist" maxlength="80" placeholder="Para todas las canciones"></div>
    <div class="kar-opt"><span>Logo</span><canvas id="loteLogo" width="160" height="80" hidden></canvas><label class="btn st-up"><i class="fas fa-image"></i> <span id="loteLogoTxt"></span><input type="file" id="loteLogoUp" accept="image/*"></label></div>
    <div class="kar-opt" id="loteToBox"><span>Entregar en</span><div class="seg" id="loteTo" role="group" aria-label="Entregar en"><button data-v="zip">Un ZIP por canción</button><button data-v="dir">Una carpeta</button></div></div>
    ${karRes.html('loteRes')}
    <div class="opt-note" id="loteSum"></div>
    <button class="btn-pri" id="loteGo"><i class="fas fa-film"></i> <span id="loteGoTxt"></span></button></div></div>`;
  },
  strip: `<div class="card lote-strip" id="loteStrip" hidden><button class="st-chip" id="loteBack"><i class="fas fa-chevron-left"></i> Volver a la lista</button><span id="loteWhere"></span><button class="st-chip" id="loteLook">Usar este aspecto en todas</button><button class="btn-pri" id="loteNext">Siguiente por revisar</button></div>`,
  bar: '<div class="kar-busy" id="loteBusy" hidden><i class="fas fa-spinner fa-spin"></i><span id="loteMsg" role="status"></span><button class="btn" id="loteStop">Cancelar</button></div>',
  row(it) {
    const box = document.createElement('div'); box.className = 'lote-row'; box.dataset.id = it.id; box.setAttribute('role', 'listitem');
    const { song, set } = this.state(it);
    box.innerHTML = `<div class="lote-top"><input type="checkbox" data-k="on" aria-label="Incluir «${esc(song.name)}»"><div class="lote-name"><input class="inp" data-k="title" maxlength="80" value="${esc(set.title || song.name)}" aria-label="Título"><small data-k="info"></small></div>
      <span class="lote-state" data-k="state"></span><div class="lote-acts"><button class="st-chip sm" data-k="text" aria-expanded="false"><i class="fas fa-align-left"></i> Letra</button><button class="st-chip sm" data-k="open"></button><button class="st-chip sm" data-k="zip" hidden><i class="fas fa-download"></i> ZIP</button><button class="st-ic sm" data-k="del" title="Quitar de la lista" aria-label="Quitar «${esc(song.name)}» de la lista"><i class="fas fa-xmark"></i></button></div></div>
      <textarea class="inp textarea" data-k="lyrics" rows="6" placeholder="Pega aquí la letra tal como se canta, un renglón por frase" aria-label="Letra de «${esc(song.name)}»" hidden></textarea>`;
    box.querySelector('textarea').value = set.lyrics || '';
    if (!set.lyrics && !set.lines?.length) this.unfold(box, true);
    return box;
  },
  unfold(box, on) { box.querySelector('textarea').hidden = !on; box.querySelector('[data-k=text]').setAttribute('aria-expanded', on); },
  sync() { // al cambiar algo en Karaoke
    if (!$('loteBox')) return;
    this.load(); markSeg('karMode', this.many ? 'many' : 'one'); $('loteBox').hidden = !this.many; $('karOne').hidden = this.many;
    const list = this.items(), at = list.findIndex(x => x.id === kar?.song.id), next = this.next(); $('loteStrip').hidden = at < 0;
    if (at >= 0) { $('loteWhere').textContent = (at + 1) + ' de ' + list.length + ' de tu lista'; $('loteLook').hidden = list.length < 2; $('loteNext').hidden = !next; }
    this.paint();
  },
  paint() {
    $('loteBusy').hidden = !this.busy; if (!this.many) return;
    const { pick, busy, now } = this, list = this.items(), put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
    for (const [id, box] of this.rows) if (!list.some(x => x.id === id)) { box.remove(); this.rows.delete(id); }
    for (const it of list) {
      let box = this.rows.get(it.id); if (!box) { box = this.row(it); this.rows.set(it.id, box); $('loteRows').append(box); }
      const { song, set, has, need, text } = this.state(it), err = this.errs.get(it.id), mine = now?.id === it.id, q = k => box.querySelector(`[data-k="${k}"]`), area = q('lyrics');
      q('on').checked = it.on; q('on').disabled = !!busy;
      if (q('title') !== document.activeElement) q('title').value = set.title || song.name;
      if (area !== document.activeElement && area.value !== (set.lyrics || '')) area.value = set.lyrics || '';
      put(q('info'), [fmtT(song.duration), has.track && (has.cor ? 'con coros' : 'sin coros'), has.track && !has.voc && 'sin voz de guía'].filter(Boolean).join(' · '));
      const state = q('state'); put(state, mine ? now.text || 'En marcha' : err || text); state.className = 'lote-state ' + (mine ? 'now' : err ? 'bad' : need ? 'need' : it.done || it.seen ? 'ok' : 'see');
      put(q('open'), need === 'track' ? 'Subir la pista' : need ? 'Abrir' : 'Revisar'); q('zip').hidden = !this.zips.has(it.id); q('del').disabled = mine;
    }
    put($('loteN'), list.length ? list.length + (list.length === 1 ? ' canción' : ' canciones') : ''); $('loteMake').hidden = !list.length;
    const { split, sync } = this.todo(); $('lotePrepBox').hidden = !sync.length; $('loteSplitBox').hidden = !split.length; $('loteSplit').disabled = !!busy; put($('loteSplitTxt'), split.length === 1 ? 'A una canción le falta la pista sin voz.' : 'A ' + split.length + ' canciones les falta la pista sin voz.'); $('lotePrep').disabled = !!busy;
    put($('lotePrepTxt'), 'Sincronizar ' + sync.length + (sync.length === 1 ? ' letra' : ' letras'));
    for (const e of document.querySelectorAll('#loteMake [data-pick]')) { e.checked = pick[e.dataset.pick]; e.disabled = !!busy; }
    for (const e of document.querySelectorAll('#loteClip button,#loteTo button')) e.disabled = !!busy;
    for (const id of ['loteUp', 'loteLib', 'loteArtist', 'loteLogoUp']) $(id).disabled = !!busy; $('loteUpBtn').classList.toggle('off', !!busy);
    markSeg('loteClip', pick.clip); markSeg('loteTo', pick.to); $('loteClip').hidden = !pick.tall && !pick.square; $('loteToBox').hidden = !window.showDirectoryPicker;
    if ($('loteArtist') !== document.activeElement) $('loteArtist').value = store.get('pr_kar_artist', '');
    const logo = karBrand.now?.logo; put($('loteLogoTxt'), logo ? 'Cambiar logo' : 'Subir mi logo'); $('loteLogo').hidden = !logo;
    if (logo) { const g = $('loteLogo').getContext('2d'); g.clearRect(0, 0, 160, 80); karLogo(g, logo, 8, 8, 144, 64, 0.5, 0.5); }
    const ok = this.ready(), forms = this.formats().length, videos = ok.reduce((n, it) => n + this.voices(this.info.get(it.id) || {}).length * forms, 0), wait = list.filter(it => it.on).length - ok.length, mute = (pick.low || pick.high || pick.full) && ok.some(it => !this.info.get(it.id)?.voc);
    const sec = ok.map(it => this.sec(it)); karRes.paint('loteRes', sec.reduce((a, b) => a + b, 0), !!busy || !!kar?.busy, this.formats()[0]);
    put($('loteSum'), (ok.length && videos ? 'En total, ' + videos + (videos === 1 ? ' video' : ' videos') + ' (' + karRes.about(sec.reduce((a, b) => a + b, 0)) + '), más la miniatura y los textos para YouTube de cada canción. ' : 'Cada paquete lleva además la miniatura y los textos para YouTube. ')
      + (wait ? (wait === 1 ? 'A una canción marcada' : 'A ' + wait + ' canciones marcadas') + ' todavía le' + (wait === 1 ? '' : 's') + ' falta algo y no entra' + (wait === 1 ? '' : 'n') + '. ' : '') + (mute ? 'Las que no tienen voz de guía salen solo sin voz. ' : '')
      + 'Puedes dejarlo trabajando en otra pestaña, sin cerrar esta.' + (pick.to === 'zip' ? ' Si el navegador pregunta, permite descargar varios archivos.' : ' Chrome no deja elegir «Descargas» entera: crea una carpeta dentro.'));
    put($('loteGoTxt'), ok.length === 1 ? 'Crear 1 paquete' : 'Crear ' + ok.length + ' paquetes'); $('loteGo').disabled = !!busy || !videos;
    const html = this.options(); if ($('loteLib').dataset.html !== html) { $('loteLib').innerHTML = html; $('loteLib').dataset.html = html; }
  },
  options() {
    const rest = S.songs.filter(s => !this.list.some(x => x.id === s.id) && (!s.instrumental || s.karaoke)), opt = s => `<option value="${s.id}">${esc(s.karaoke?.title || s.name)}</option>`, mine = rest.filter(s => s.karaoke), other = rest.filter(s => !s.karaoke);
    return '<option value="">Añadir de tu Librería</option>' + (mine.length > 1 ? `<option value="all">Todos mis karaokes (${mine.length})</option>` : '') + (mine.length ? `<optgroup label="Mis karaokes">${mine.map(opt).join('')}</optgroup>` : '') + (other.length ? `<optgroup label="Otras canciones">${other.map(opt).join('')}</optgroup>` : '');
  },
  start() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn), item = e => this.list.find(x => x.id === +e.target.closest('.lote-row')?.dataset.id), pick = change => { Object.assign(this.pick, change); this.save(); this.paint(); };
    on('karMode', 'click', e => { const b = e.target.closest('button'); if (b) this.mode(b.dataset.v === 'many'); });
    on('loteUp', 'change', e => { const files = [...e.target.files]; e.target.value = ''; this.upload(files); });
    for (const ev of ['dragover', 'dragleave', 'drop']) on('loteDrop', ev, e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); $('loteDrop').classList.toggle('over', ev === 'dragover'); if (ev === 'drop') this.upload([...e.dataTransfer.files].filter(f => /\.(mp3|wav|m4a|flac|ogg|zip|txt|lrc)$/i.test(f.name))); });
    on('loteLib', 'change', e => { const v = e.target.value; e.target.value = ''; for (const s of v === 'all' ? S.songs.filter(s => s.karaoke) : [songById(+v)].filter(Boolean)) this.add(s, { seen: !!s.karaoke?.made }); this.look(); });
    on('loteRows', 'input', e => { const it = item(e), k = e.target.dataset.k; if (k === 'lyrics') this.lyrics(it, e.target.value); if (k === 'title') { it.done = 0; this.write(this.song(it), { title: e.target.value.trim() }); } this.paint(); });
    on('loteRows', 'change', e => { if (e.target.dataset.k === 'on') { item(e).on = e.target.checked; this.save(); this.paint(); } });
    on('loteRows', 'click', e => {
      const b = e.target.closest('button'), it = b && item(e), k = b?.dataset.k; if (!it) return;
      if (k === 'text') { const box = b.closest('.lote-row'), open = box.querySelector('textarea').hidden; this.unfold(box, open); if (open) box.querySelector('textarea').focus(); }
      if (k === 'open') this.open(it);
      if (k === 'zip') { const z = this.zips.get(it.id); if (z) triggerDownload(z.blob, z.name); }
      if (k === 'del') { this.list.splice(this.list.indexOf(it), 1); this.zips.delete(it.id); this.errs.delete(it.id); this.save(); this.paint(); toast('Quitada de la lista. Sigue en tu Librería'); }
    });
    on('lotePrep', 'click', () => this.prepare(false)); on('loteSplit', 'click', () => this.prepare(true)); on('loteGo', 'click', () => this.go()); on('loteStop', 'click', () => this.busy?.abort());
    on('loteMake', 'change', e => { const k = e.target.dataset.pick; if (k) pick({ [k]: e.target.checked }); });
    on('loteClip', 'click', e => { const v = e.target.closest('button')?.dataset.v; if (v) pick({ clip: v }); }); on('loteTo', 'click', e => { const v = e.target.closest('button')?.dataset.v; if (v) pick({ to: v }); });
    on('loteArtist', 'change', e => { const artist = e.target.value.trim(); store.set('pr_kar_artist', artist); for (const it of this.items()) this.write(this.song(it), { artist }); });
    on('loteLogoUp', 'change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) { await karBrand.pick(f); this.paint(); } });
    on('loteBack', 'click', () => this.mode(true)); on('loteNext', 'click', () => { const it = this.next(); if (it) { this.open(it); karSteps.top(); } }); on('loteLook', 'click', () => this.lookAll());
    addEventListener('beforeunload', e => { this.flush(); if (this.busy) e.preventDefault(); });
  },
};
