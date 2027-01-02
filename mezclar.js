'use strict';
// Mezclar: las pistas de una canción, cada una con su volumen, su lado, graves, agudos, eco y repetición.
// Lo que se oye y lo que se descarga sale de las mismas piezas (MEZ.chain).
// Las pistas subidas aquí van en karPut(id + '/mezcla'); los ajustes, en song.mezcla.
// Usa karOpenFiles, karGet, karPut, karSlide… de karaoke.js y masterJob de index.html.
const MEZ = {
  FLAT: { vol: 100, pan: 0, low: 0, high: 0, eco: 0, rep: 0, clean: 0, mute: false },
  // Cómo se llama cada pista y a qué volumen suele ir respecto a la voz, en LU. Es criterio propio.
  PARTS: [
    [/back(ing|up)[\s_-]*voc|harmony|coros?(?![a-z])|segundas?[\s_-]*vo[cz]|choir/i, 'Coros', 'people-group', '#a855f7', -8],
    [/instrumental|m[uú]sica|karaoke|no[\s_-]?voc|sin[\s_-]*(la[\s_-]*)?vo[cz]/i, 'Música', 'music', '#2563eb', -1.5],
    [/percus/i, 'Percusión', 'drum', '#f97316', -10],
    [/drum|bater[ií]a/i, 'Batería', 'drum', '#f59e0b', -4],
    [/bass|bajo/i, 'Bajo', 'guitar', '#0d9488', -5],
    [/guitar/i, 'Guitarra', 'guitar', '#dc2626', -7],
    [/key|piano|teclad/i, 'Teclado', 'keyboard', '#0284c7', -8],
    [/string|cuerda|violin/i, 'Cuerdas', 'music', '#be185d', -9],
    [/synth|sint/i, 'Sintetizador', 'wave-square', '#4f46e5', -8],
    [/brass|metal|trompet|trumpet/i, 'Metales', 'bullhorn', '#ca8a04', -6],
    [/wood|viento|sax|flaut|flute/i, 'Vientos', 'wind', '#65a30d', -8],
    [/fx|effect|efecto/i, 'Efectos', 'bolt', '#64748b', -14],
    [/accomp|acompa/i, 'Acompañamiento', 'music', '#10b981', -8],
    [/voc|voz|voice|lead/i, 'Voz', 'microphone', '#7c3aed', 0],
    [/^inst/i, 'Instrumentos', 'music', '#2563eb', -3],
  ],
  kind(tail) {
    const p = MEZ.PARTS.find(([re]) => re.test(tail)), n = /(\d+)\D*$/.exec(tail)?.[1];
    const own = tail.replace(/[\s_()\-.]+/g, ' ').trim();
    return p ? { label: p[1] + (n && n !== '1' ? ' ' + n : ''), icon: p[2], color: p[3], aim: p[4] }
      : { label: /^other|^otr/i.test(own) || !/\p{L}/u.test(own) ? 'Otros' + (n && n !== '1' ? ' ' + n : '') : own[0].toUpperCase() + own.slice(1, 40), icon: 'music', color: '#64748b', aim: -8 };
  },
  // Volumen de cada pista (100 = como venía) para que quede a la distancia habitual de las demás, sin pasar de ±6 dB.
  balance(list) { // [{ lufs, aim }]
    const ok = list.filter(x => x.lufs > -69), off = ok.map(x => x.lufs - x.aim).sort((a, b) => a - b), n = off.length;
    const mid = n ? (off[(n - 1) >> 1] + off[n >> 1]) / 2 : 0;
    return list.map(x => x.lufs > -69 ? Math.round(100 * 10 ** (Math.max(-6, Math.min(6, (x.aim + mid - x.lufs) * 0.7)) / 20)) : 100);
  },
  clean(s) { const o = {}; for (const [k, v] of Object.entries(MEZ.FLAT)) o[k] = typeof s?.[k] === typeof v ? s[k] : v; if (![0, 1, 2].includes(o.clean)) o.clean = 0; return o; },
  isFlat: s => Object.entries(MEZ.FLAT).every(([k, v]) => s[k] === v),
  // Sala y repetición, comunes a todas las pistas. El ruido es siempre el mismo: descargar dos veces da el mismo archivo.
  sends(ctx, out) {
    const sr = ctx.sampleRate, ir = ctx.createBuffer(2, Math.round(sr * 1.6), sr); let seed = 1;
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = Math.round(sr * 0.015); i < d.length; i++) { seed = seed * 16807 % 2147483647; d[i] = (seed / 1073741823.5 - 1) * (1 - i / d.length) ** 3; } }
    const room = ctx.createConvolver(); room.buffer = ir; room.connect(out);
    const delay = ctx.createDelay(1), back = ctx.createGain(); delay.delayTime.value = 0.33; back.gain.value = 0.35;
    delay.connect(back).connect(delay); delay.connect(out);
    return { room, delay };
  },
  // Una pista: fuente → graves → agudos → volumen → lado → mezcla, con sus envíos a la sala y a la repetición.
  chain(ctx, buf, out, sends) {
    const src = ctx.createBufferSource(); src.buffer = buf;
    const up = ctx.createGain(), low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createStereoPanner(), eco = ctx.createGain(), rep = ctx.createGain();
    up.channelCount = 2; up.channelCountMode = 'explicit'; // una pista mono suena igual por los dos lados
    low.type = 'lowshelf'; low.frequency.value = 160; high.type = 'highshelf'; high.frequency.value = 4500;
    src.connect(up).connect(low).connect(high).connect(gain).connect(pan).connect(out);
    pan.connect(eco).connect(sends.room); pan.connect(rep).connect(sends.delay);
    return { src, low: low.gain, high: high.gain, gain: gain.gain, pan: pan.pan, eco: eco.gain, rep: rep.gain };
  },
  // Llevarla a un lado junta los dos canales y sonaría 3 dB más fuerte: se compensa.
  values: (s, on) => ({ low: s.low, high: s.high, gain: on ? s.vol / 100 * (1 - 0.293 * Math.abs(s.pan) / 100) : 0, pan: s.pan / 100, eco: s.eco / 100 * 0.7, rep: s.rep / 100 * 0.6 }),
};

const mezcla = {
  song: null, tracks: [], at: 0, run: null, raw: false, trim: 1, busy: null, adding: false, seq: 0,
  dur() { return Math.max(0.1, ...this.tracks.map(t => t.buf.duration)); },
  set: t => mezcla.raw ? MEZ.FLAT : t.set,
  heard(t) { return this.raw || (this.tracks.some(x => x.solo) ? t.solo : !t.set.mute); },

  // ── Abrir ──
  async open(song) {
    nav('mixer');
    if (this.busy) { toast('⏳ Espera a que termine lo que está en marcha'); return; }
    if (this.song === song && this.tracks.length) return;
    this.stop(); this.song = song; this.tracks = []; this.at = 0; this.raw = false; this.trim = 1;
    await this.work('Abriendo las pistas', async say => {
      const list = await this.find(song);
      if (list.length) await this.load(list, say);
    });
  },
  // Las pistas que ya tiene la canción: subidas aquí, las de su karaoke o las que creó la aplicación.
  async find(song) {
    const own = await karGet(song.id + '/mezcla'); if (own?.length) return own;
    const [files, cor] = await Promise.all([karGet(song.id + '/pistas'), karGet(song.id + '/coros')]);
    if (files?.some(f => isVocalStem(f.name)) && files.length > 1) {
      // Las segundas voces solo si no están ya dentro de la voz.
      return [...files, ...(cor && (cor.zip || cor.voz) ? [{ name: 'coros', blob: cor.blob, shift: cor.shift }] : [])];
    }
    return Object.entries(song.stems || {}).filter(([, b]) => b).map(([name, buf]) => ({ name, buf }));
  },
  async load(list, say) {
    const tails = list.length > 1 ? karTails(list.map(x => x.name)) : [list[0].name.replace(/\.[^.]+$/, '')];
    // Doce pistas abiertas ocupan mucho. Si no caben, se oyen con menos calidad; la descarga siempre va completa.
    const room = (navigator.deviceMemory || 8) >= 8 ? 1.6e9 : 5e8;
    let rate = 44100, silent = 0;
    for (const [i, x] of list.entries()) {
      say('Abriendo ' + (i + 1) + ' de ' + list.length);
      const t = { name: tails[i].replace(/^[\s_(-]+|[\s_)-]+$/g, '') || x.name, blob: x.blob, shift: x.shift || 0, full: x.buf, solo: false, ...MEZ.kind(tails[i]) };
      t.buf = x.buf || await this.decode(t, rate);
      if (!i && list.length * t.buf.duration * rate * 8 > room) { rate = 24000; t.buf = x.buf || await this.decode(t, rate); }
      t.peaks = this.peaks(t.buf);
      if (!t.peaks.some(v => v > 0.002)) { silent++; continue; }
      t.set = MEZ.clean(this.song?.mezcla?.[t.name]);
      this.tracks.push(t);
    }
    if (!this.tracks.length) throw new Error('Las pistas vienen en silencio');
    const rank = t => t.label.startsWith('Voz') ? 0 : t.label.startsWith('Coros') ? 1 : 2;
    this.tracks.sort((a, b) => rank(a) - rank(b));
    this.silent = (this.silent || 0) + silent;
  },
  async decode(t, rate) {
    const raw = await new OfflineAudioContext(2, 1, rate).decodeAudioData(await t.blob.arrayBuffer()).catch(() => { throw new Error('No se pudo leer «' + t.name + '». Prueba con MP3 o WAV'); });
    const buf = t.shift ? karSlide(raw, t.shift) : raw;
    if (buf.numberOfChannels < 2) return buf;
    const [l, r] = [0, 1].map(c => buf.getChannelData(c)); // dos lados iguales: con uno basta
    for (let i = 0; i < l.length; i++) if (Math.abs(l[i] - r[i]) > 1e-4) return buf;
    const one = new AudioBuffer({ numberOfChannels: 1, length: buf.length, sampleRate: buf.sampleRate }); one.copyToChannel(l, 0); return one;
  },
  peaks(buf, n = 400) {
    const out = new Float32Array(n), step = buf.length / n;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) for (let j = i * step | 0, e = (i + 1) * step | 0; j < e; j += 4) { const v = Math.abs(d[j]); if (v > out[i]) out[i] = v; } }
    return out;
  },
  async upload(files) {
    if (!files.length || this.busy) return;
    const add = this.tracks.length > 0;
    await this.work('Leyendo los archivos', async say => {
      const list = await karOpenFiles(files);
      if (!add && list.length < 2) throw new Error('Hace falta más de una pista. Sube el ZIP de Suno, o varios audios a la vez');
      if (!add) this.silent = 0;
      await this.load(list, say);
      const seen = new Map(); // dos pistas con el mismo nombre compartirían los ajustes
      for (const t of this.tracks) { const n = seen.get(t.name) || 0; seen.set(t.name, n + 1); if (n) { t.name += ' (' + (n + 1) + ')'; t.label += ' ' + (n + 1); } }
      if (!this.song) await this.birth(files, say);
      say('Guardando las pistas');
      if (!await this.keep()) toast('⚠️ No hay espacio para guardar las pistas en este navegador. Termina la mezcla sin cerrar la página', 9000);
    });
  },
  async keep() {
    const list = []; for (const t of this.tracks) list.push({ name: t.name, blob: t.blob || await bufferToWAV(t.full), shift: t.shift });
    return karPut(this.song.id + '/mezcla', list);
  },
  // Un ZIP sin canción: sus pistas sumadas son la canción.
  async birth(files, say) {
    say('Creando la canción');
    const buffer = await this.render(true);
    const song = { ...this.blank(karTitleOf(files.map(f => f.name))), duration: Math.round(buffer.duration), buffer, audioBlob: await this.mp3(buffer) };
    addSong(song); await saveDB(song); this.song = song;
  },
  blank: name => ({ id: Date.now(), name, genre: 'Audio', orchStyle: 'pop', bpm: null, key: '—', prompt: '', lyrics: '', artSeed: Math.random() * 10000 | 0, ws: $('songWs').value, createdAt: new Date().toISOString(), source: 'upload' }),
  mp3: (buffer, tell) => masterJob('mp3', buffer, null, tell).then(p => new Blob(p, { type: 'audio/mpeg' })),

  async work(text, fn) {
    if (this.busy) return;
    this.stop(); this.busy = text; this.err = ''; this.sync();
    const say = s => { this.busy = s; $('mezMsg').textContent = s + '…'; };
    try { await fn(say); } catch (e) { console.error('Mezclar:', e); this.err = e.message; }
    this.busy = null; this.draw(); this.sync();
  },

  // ── Oír ──
  now() { const r = this.run; return r ? Math.max(0, Math.min(this.dur(), r.from + getCtx().currentTime - r.t0)) : this.at; },
  async play() {
    if (!this.tracks.length || this.busy) return;
    if (this.run) return this.stop();
    if (this.dirty().length) {
      const at = this.at; await this.work('Limpiando', async say => { for (const t of this.dirty()) await this.tidy(t, t.buf, say); });
      if (this.err || this.run || !$('page-mixer').classList.contains('active')) return; this.at = at;
    }
    if (S.playing) togglePlay();
    const ctx = getCtx(); if (this.at >= this.dur() - 0.1) this.at = 0;
    const trim = ctx.createGain(), vol = ctx.createGain(), meter = ctx.createAnalyser(); meter.fftSize = 2048;
    trim.gain.value = this.trim; vol.gain.value = volume() || 0.8;
    trim.connect(meter); trim.connect(vol).connect(ctx.destination);
    const sends = MEZ.sends(ctx, trim), r = this.run = { from: this.at, t0: ctx.currentTime + 0.06, trim, vol, meter, data: new Float32Array(2048), level: 0 };
    r.nodes = this.tracks.map(t => { const n = MEZ.chain(ctx, this.sound(t), trim, sends); this.put(n, t, 0); n.src.start(r.t0, Math.min(r.from, t.buf.duration)); return n; });
    const tick = () => {
      if (this.run !== r) return;
      if (S.playing) return this.stop(); // empezó a sonar el reproductor
      if (this.now() >= this.dur() - 0.02) { this.stop(); this.at = 0; this.head(); return; }
      meter.getFloatTimeDomainData(r.data); let p = 0; for (const v of r.data) { const a = Math.abs(v); if (a > p) p = a; }
      if (p > 0.98 && !this.raw) { this.trim *= 0.98 / p; trim.gain.setTargetAtTime(this.trim, ctx.currentTime, 0.005); } // baja todo un poco, igual que al descargar
      r.level = Math.max(p, r.level * 0.92); vol.gain.value = volume();
      this.head(); r.raf = requestAnimationFrame(tick);
    };
    this.sync(); tick();
  },
  stop() {
    const r = this.run; if (!r) return;
    this.at = this.now(); this.run = null; cancelAnimationFrame(r.raf);
    for (const n of r.nodes) { try { n.src.stop(); } catch (e) { /* ya paró */ } }
    r.vol.disconnect(); this.sync(); this.head();
  },
  seek(t) { const on = !!this.run; this.stop(); this.at = Math.max(0, Math.min(this.dur() - 0.05, t)); if (on) this.play(); else this.head(); },
  put(node, t, glide = 0.02) {
    for (const [k, v] of Object.entries(MEZ.values(this.set(t), this.heard(t)))) glide ? node[k].setTargetAtTime(v, getCtx().currentTime, glide) : node[k].value = v;
  },
  levels(fresh = true) {
    const r = this.run; if (!r) { if (fresh) this.trim = 1; return; }
    if (fresh) { this.trim = 1; r.trim.gain.setTargetAtTime(1, getCtx().currentTime, 0.02); }
    r.nodes.forEach((n, i) => this.put(n, this.tracks[i]));
  },

  // ── Limpiar restos (karaoke-limpiar.js): cada pista, comparada con la voz ──
  voice() { return this.tracks.find(t => t.label.startsWith('Voz')); },
  sound(t, buf = t.buf) { return !this.raw && t.set.clean && karCleaned(buf, t.set.clean)?.buf || buf; },
  dirty() { return this.raw ? [] : this.tracks.filter(t => t.set.clean && this.heard(t) && !karCleaned(t.buf, t.set.clean)); },
  async tidy(t, buf, say) {
    if (!t.set.clean) return buf;
    const v = this.voice(), voz = !v || v === t ? null : v.buf.sampleRate === buf.sampleRate ? v.buf : await this.decode(v, buf.sampleRate);
    return (await karCleanRun(buf, voz, t.set.clean, p => say?.('Limpiando ' + t.label + ', ' + Math.floor(p) + '%'))).buf;
  },
  // Cambiar de sonido con la canción en marcha: se prepara lo que falte y sigue donde iba.
  async again(fn) { const on = !!this.run; this.stop(); fn(); this.store(); this.sync(); if (on) await this.play(); },
  cleanAll() {
    const list = this.tracks.filter(t => !/^(Voz|Coros)/.test(t.label)), on = list.some(t => !t.set.clean);
    return this.again(() => { this.raw = false; for (const t of list) t.set.clean = on ? t.set.clean || 1 : 0; this.draw(); });
  },

  // ── Crear la mezcla: una pista detrás de otra, para no llenar la memoria ──
  async render(flat, say) {
    const sr = 44100, on = this.tracks.filter(t => flat || this.heard(t)); if (!on.length) throw new Error('Todas las pistas están en silencio');
    const wet = !flat && on.some(t => t.set.eco || t.set.rep), len = Math.ceil((Math.max(...on.map(t => t.buf.duration)) + (wet ? 2.5 : 0)) * sr), sum = [new Float32Array(len), new Float32Array(len)];
    for (const [i, t] of on.entries()) {
      say?.('Mezclando ' + (i + 1) + ' de ' + on.length);
      const src = t.full || (t.buf.sampleRate === sr ? t.buf : await this.decode(t, sr)), buf = flat ? src : await this.tidy(t, src, say), ctx = new OfflineAudioContext(2, len, sr);
      const set = flat ? MEZ.FLAT : t.set, n = MEZ.chain(ctx, buf, ctx.destination, MEZ.sends(ctx, ctx.destination));
      for (const [k, v] of Object.entries(MEZ.values(set, true))) n[k].value = v;
      n.src.start(); const out = await ctx.startRendering();
      for (let c = 0; c < 2; c++) { const d = out.getChannelData(c), s = sum[c]; for (let j = 0; j < len; j++) s[j] += d[j]; }
    }
    let top = 0; for (const s of sum) for (const v of s) { const a = Math.abs(v); if (a > top) top = a; }
    const g = top > 0.98 ? 0.98 / top : 1, out = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: sr });
    sum.forEach((s, c) => { if (g < 1) for (let j = 0; j < len; j++) s[j] *= g; out.copyToChannel(s, c); });
    return out;
  },
  file(ext) { return (this.song.name + ' (mezcla)').replace(/[\\/:*?"<>|]/g, '_') + '.' + ext; },
  download(ext) {
    return this.work('Mezclando', async say => {
      const buf = await this.render(false, say); say('Creando el ' + ext.toUpperCase());
      triggerDownload(ext === 'mp3' ? await this.mp3(buf) : await bufferToWAV(buf), this.file(ext)); toast('✅ Mezcla descargada en ' + ext.toUpperCase());
    });
  },
  save() { // siempre una canción nueva: la original no se toca
    return this.work('Mezclando', async say => {
      const buffer = await this.render(false, say), { genre, orchStyle, bpm, key, prompt, lyrics, artSeed, ws } = this.song; say('Guardando');
      const song = { ...this.blank(this.song.name + ' (mezcla)'), genre, orchStyle, bpm, key, prompt, lyrics, artSeed, ws, duration: Math.round(buffer.duration), buffer, audioBlob: await this.mp3(buffer) };
      addSong(song); await saveAndTell(song, '✅ «' + song.name + '» está en tu Librería');
    });
  },
  async master() {
    let file; await this.work('Mezclando', async say => { file = new File([await bufferToWAV(await this.render(false, say))], this.file('wav'), { type: 'audio/wav' }); });
    if (file) { nav('master'); masterLoadFile(file, isKept(this.song) ? this.song : null); }
  },
  auto() {
    return this.work('Midiendo cada pista', async say => {
      const list = [];
      for (const [i, t] of this.tracks.entries()) { say('Midiendo ' + (i + 1) + ' de ' + this.tracks.length); t.lufs ??= (await masterJob('analyze', t.buf)).lufs; list.push(t); }
      const vol = MEZ.balance(list); this.raw = false;
      this.tracks.forEach((t, i) => { t.set.vol = vol[i]; }); this.levels(); this.store();
      const moved = this.tracks.filter(t => Math.abs(t.set.vol - 100) >= 6).map(t => t.label + (t.set.vol > 100 ? ' sube' : ' baja'));
      this.said = moved.length ? 'Listo: ' + moved.slice(0, 6).join(', ') + (moved.length > 6 ? '…' : '') + '. Compáralo con «Como venía».' : 'Los volúmenes ya estaban parejos: casi no hubo cambios.';
    });
  },
  async reset() {
    if (!await ask('¿Volver a como venía?', { text: 'Se quitan todos los cambios de esta mezcla.', ok: 'Volver' })) return;
    this.again(() => { for (const t of this.tracks) { t.set = { ...MEZ.FLAT }; t.solo = false; } this.said = ''; this.trim = 1; this.draw(); });
  },
  async rec() { const b = S.recBuffer; if (b) this.upload([new File([await bufferToWAV(b)], 'Mi voz grabada.wav', { type: 'audio/wav' })]); },
  store() {
    const song = this.song; if (!song) return;
    const own = Object.fromEntries(this.tracks.filter(t => !MEZ.isFlat(t.set)).map(t => [t.name, t.set]));
    song.mezcla = Object.keys(own).length ? own : undefined;
    clearTimeout(this.saving); this.saving = setTimeout(() => { if (isKept(song)) saveMeta(song); }, 500);
  },

  // ── Pantalla ──
  html: `<div class="sec-hdr"><div><h1 class="sec-title">Mezclar</h1><div class="sec-sub">Sube o baja la voz y cada instrumento de tu canción</div></div></div>
  <div class="kar-work card" id="mezBusy" role="status" hidden><i class="fas fa-circle-notch fa-spin"></i> <span id="mezMsg"></span></div>
  <div class="card kar-card lote-bad" id="mezErr" role="alert" hidden></div>
  <div id="mezEmpty">
    <div class="kar-top" id="mezFor" hidden><button class="st-chip" data-do="leave"><i class="fas fa-chevron-left"></i> Otra canción</button><b></b></div>
    <label class="card kar-drop" id="mezDrop"><i class="fas fa-sliders"></i><b id="mezDropT"></b><span>Elígelo o arrástralo aquí. También puedes elegir varios audios a la vez, uno por instrumento.</span><input type="file" id="mezUp" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.zip,application/zip"></label>
    ${sunoGuide('Cómo sacar las pistas en Suno', 'Sube aquí ese ZIP sin abrirlo. Cada instrumento sale con su propio volumen.')}
    <div class="card kar-card" id="mezPick"><label class="lbl" for="mezSong">O elige una canción de tu Librería</label><select class="inp" id="mezSong"></select></div>
  </div>
  <div id="mezWork" hidden>
    <div class="kar-top"><button class="st-chip" data-do="leave"><i class="fas fa-chevron-left"></i> Otra canción</button><b id="mezName"></b></div>
    <div class="card kar-card mez-bar"><button class="btn" id="mezPlay" data-do="play"></button><span id="mezTime"></span><div class="mez-lv" title="Volumen de la mezcla"><i id="mezLv"></i></div>
      <div class="seg" id="mezRaw" role="group" aria-label="Qué se oye"><button data-v="0">Tu mezcla</button><button data-v="1">Como venía</button></div></div>
    <div class="ed-tools mez-tools"><button class="btn" data-do="auto"><i class="fas fa-wand-magic-sparkles"></i> Emparejar volúmenes</button><button class="btn" id="mezClean" data-do="cleanAll" aria-pressed="false"><i class="fas fa-broom"></i> Limpiar restos</button><button class="btn" id="mezReset" data-do="reset"><i class="fas fa-rotate-left"></i> Quitar los cambios</button><label class="btn st-up"><i class="fas fa-plus"></i> Añadir pista<input type="file" id="mezAdd" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg"></label><button class="btn" id="mezRec" data-do="rec"><i class="fas fa-microphone"></i> Añadir mi grabación</button></div>
    <div class="opt-note" id="mezSaid" role="status"></div>
    <div id="mezList" role="list" aria-label="Pistas"></div>
    <div class="opt-note" id="mezQuiet"></div>
    <div class="card kar-card mez-end"><button class="btn-pri" data-do="save"><i class="fas fa-floppy-disk"></i> Guardar en la Librería</button><button class="btn" data-do="mp3"><i class="fas fa-download"></i> MP3</button><button class="btn" data-do="wav"><i class="fas fa-download"></i> WAV</button><button class="btn" data-do="master"><i class="fas fa-compact-disc"></i> Masterizar esta mezcla</button>
      <div class="opt-note">Se guarda como una canción nueva; la original no cambia. Si la mezcla pasa del volumen máximo, baja completa lo justo para que no se distorsione.</div></div>
  </div>`,
  SLIDERS: [['pan', 'Lado', -100, 100, v => v ? (v < 0 ? 'Izq. ' : 'Der. ') + Math.abs(v) + '%' : 'Centro'], ['low', 'Graves', -12, 12, v => (v > 0 ? '+' : '') + v + ' dB'], ['high', 'Agudos', -12, 12, v => (v > 0 ? '+' : '') + v + ' dB'], ['eco', 'Eco de sala', 0, 100, v => v + '%'], ['rep', 'Repetición', 0, 100, v => v + '%']],
  draw() {
    $('mezList').innerHTML = this.tracks.map((t, i) => `<div class="card mez-t" role="listitem" data-i="${i}" style="--c:${t.color}">
      <div class="mez-h"><i class="fas fa-${t.icon}"></i><b title="${esc(t.name)}">${esc(t.label)}</b></div>
      <canvas height="40" role="img" aria-label="Onda de ${esc(t.label)}"></canvas>
      <label class="mez-v"><input type="range" min="0" max="200" data-k="vol" value="${t.set.vol}" aria-label="Volumen de ${esc(t.label)}"><output>${t.set.vol}%</output></label>
      <div class="mez-b"><button class="st-chip sm" data-k="mute" aria-pressed="false">Silenciar</button><button class="st-chip sm" data-k="solo" aria-pressed="false">Oír sola</button><button class="st-chip sm" data-k="more" aria-expanded="${!!t.more}"><i class="fas fa-sliders"></i> Ajustes</button></div>
      <div class="mez-fx"${t.more ? '' : ' hidden'}>${this.SLIDERS.map(([k, n, a, b, f]) => `<label><span>${n} <output>${f(t.set[k])}</output></span><input type="range" min="${a}" max="${b}" data-k="${k}" value="${t.set[k]}"></label>`).join('')}
        ${/^Voz/.test(t.label) ? '' : `<div class="kar-opt mez-cl"><span>Limpiar restos</span><div class="seg" role="group" aria-label="Limpiar restos de ${esc(t.label)}">${['No', 'Suave', 'Fuerte'].map((n, v) => `<button data-k="clean" data-v="${v}" class="${t.set.clean === v ? 'on' : ''}" aria-pressed="${t.set.clean === v}">${n}</button>`).join('')}</div></div>`}
        <div class="ed-tools"><button class="st-link" data-k="get">Descargar esta pista</button></div></div></div>`).join('');
  },
  paint() { // ondas
    if (!this.tracks.length) return;
    const back = getComputedStyle(document.documentElement).getPropertyValue('--border2') || '#ccc', dur = this.dur(), at = this.now() / dur, top = Math.max(0.05, ...this.tracks.map(t => Math.max(...t.peaks)));
    document.querySelectorAll('#mezList .mez-t').forEach((row, i) => {
      const t = this.tracks[i], c = row.querySelector('canvas'), w = c.clientWidth * devicePixelRatio | 0, h = 40 * devicePixelRatio | 0; if (!w || !t) return;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d'), n = t.peaks.length, k = this.heard(t) ? Math.min(1, 0.35 + this.set(t).vol / 160) : 0.15, x = t.buf.duration / dur * w / n; g.clearRect(0, 0, w, h);
      for (let j = 0; j < n; j++) { const y = Math.max(1, Math.sqrt(t.peaks[j] / top) * h * 0.95 * k); g.fillStyle = j * x / w < at && this.heard(t) ? t.color : back; g.fillRect(j * x, (h - y) / 2, Math.max(1, x * 0.7), y); }
    });
  },
  head() {
    if (!this.tracks.length || $('mezWork').hidden) return;
    const r = this.run, t = this.now(), px = Math.round(t / this.dur() * 500);
    $('mezTime').textContent = fmtT(t) + ' / ' + fmtT(this.dur()); $('mezLv').style.width = (r ? Math.min(100, Math.max(0, 100 + 20 * Math.log10(r.level || 1e-5) * 2)) : 0) + '%';
    if (px !== this.px || !r) { this.px = px; this.paint(); }
  },
  sync() {
    const has = this.tracks.length > 0, busy = !!this.busy;
    $('mezBusy').hidden = !busy; if (busy) $('mezMsg').textContent = this.busy + '…';
    $('mezErr').hidden = !this.err; $('mezErr').textContent = this.err || '';
    $('mezEmpty').hidden = has || busy; $('mezWork').hidden = !has;
    for (const b of document.querySelectorAll('#mezWork button, #mezWork input')) b.disabled = busy;
    $('mezFor').hidden = !this.song; $('mezFor').querySelector('b').textContent = this.song?.name || '';
    $('mezDropT').textContent = this.song ? 'Sube las pistas de «' + this.song.name + '»' : 'Sube el ZIP de pistas de Suno';
    $('mezPick').hidden = !!this.song || !S.songs.length;
    $('mezSong').innerHTML = '<option value="">Elegir…</option>' + S.songs.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if (!has) return;
    $('mezRec').hidden = !S.recBuffer;
    $('mezName').textContent = this.song?.name || ''; $('mezPlay').innerHTML = '<i class="fas fa-' + (this.run ? 'pause' : 'play') + '"></i> ' + (this.run ? 'Pausa' : 'Escuchar');
    markSeg('mezRaw', this.raw ? '1' : '0'); $('mezReset').disabled = busy || this.tracks.every(t => MEZ.isFlat(t.set) && !t.solo);
    const all = this.tracks.filter(t => !/^(Voz|Coros)/.test(t.label)), clean = all.length > 0 && all.every(t => t.set.clean);
    $('mezClean').hidden = !all.length; $('mezClean').classList.toggle('on', clean); $('mezClean').setAttribute('aria-pressed', clean);
    $('mezSaid').textContent = this.said || ''; $('mezSaid').hidden = !this.said;
    $('mezQuiet').hidden = !this.silent; $('mezQuiet').textContent = this.silent === 1 ? 'Una pista venía en silencio y no se muestra.' : this.silent + ' pistas venían en silencio y no se muestran.';
    document.querySelectorAll('#mezList .mez-t').forEach((row, i) => {
      const t = this.tracks[i]; if (!t) return; row.classList.toggle('off', !this.heard(t));
      for (const [k, on] of [['mute', t.set.mute], ['solo', t.solo]]) { const b = row.querySelector(`[data-k=${k}]`); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
      row.querySelector('[data-k=more]').classList.toggle('on', t.set.clean || this.SLIDERS.some(([k]) => t.set[k]));
    });
    this.head();
  },
  change(t, k, v) { t.set[k] = v; if (this.raw) this.raw = false; this.levels(); this.store(); this.sync(); },
  shown(on) { if (on) this.sync(); else this.stop(); },
  async act(what) {
    if (what === 'play') return this.play();
    if (what === 'leave') { this.stop(); this.song = null; this.tracks = []; this.err = this.said = ''; this.silent = 0; this.draw(); return this.sync(); }
    if (what === 'mp3' || what === 'wav') return this.download(what);
    this[what]();
  },
  start() {
    const page = $('page-mixer'); page.innerHTML = this.html;
    page.addEventListener('click', e => {
      const b = e.target.closest('[data-do]'); if (b) return this.act(b.dataset.do);
      const row = e.target.closest('.mez-t'), t = row && this.tracks[row.dataset.i]; if (!t) return;
      if (e.target.tagName === 'CANVAS') { const r = e.target.getBoundingClientRect(); return this.seek((e.clientX - r.left) / r.width * this.dur()); }
      const k = e.target.closest('button')?.dataset.k;
      if (k === 'mute') this.change(t, 'mute', !t.set.mute);
      else if (k === 'solo') { t.solo = !t.solo; this.raw = false; this.levels(); this.sync(); }
      else if (k === 'more') { t.more = !t.more; row.querySelector('.mez-fx').hidden = !t.more; e.target.closest('button').setAttribute('aria-expanded', t.more); }
      else if (k === 'clean') { const v = +e.target.closest('button').dataset.v; if (v !== t.set.clean) this.again(() => { this.raw = false; t.set.clean = v; this.draw(); }); }
      else if (k === 'get') (async () => { const ext = t.blob && /mpeg/.test(t.blob.type) ? 'mp3' : 'wav'; triggerDownload(ext === 'mp3' ? t.blob : await bufferToWAV(t.full || await this.decode(t, 44100)), this.song.name.replace(/[\\/:*?"<>|]/g, '_') + ' - ' + t.label + '.' + ext); })();
    });
    page.addEventListener('input', e => {
      const k = e.target.dataset.k, t = this.tracks[e.target.closest('.mez-t')?.dataset.i]; if (!k || !t) return;
      const v = +e.target.value; e.target.closest('label').querySelector('output').textContent = k === 'vol' ? v + '%' : this.SLIDERS.find(s => s[0] === k)[4](v);
      this.change(t, k, v);
    });
    page.addEventListener('dblclick', e => { const k = e.target.dataset.k; if (e.target.type === 'range' && k) { e.target.value = MEZ.FLAT[k]; e.target.dispatchEvent(new Event('input', { bubbles: true })); } });
    $('mezRaw').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v === '1'; if (v === this.raw) return; if (this.tracks.some(t => t.set.clean)) return this.again(() => { this.raw = v; this.trim = 1; }); this.raw = v; this.levels(); this.sync(); });
    for (const id of ['mezUp', 'mezAdd']) $(id).addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; this.upload(f); });
    $('mezSong').addEventListener('change', e => { const s = songById(+e.target.value); if (s) this.open(s); });
    for (const ev of ['dragover', 'dragleave', 'drop']) $('mezDrop').addEventListener(ev, e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); $('mezDrop').classList.toggle('over', ev === 'dragover'); if (ev === 'drop') this.upload([...e.dataTransfer.files]); });
    addEventListener('resize', () => this.paint());
    this.sync();
  },
};
document.addEventListener('DOMContentLoaded', () => mezcla.start());
