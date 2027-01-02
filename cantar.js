'use strict';
// Cantar: reproductor con cola para los karaokes hechos aquí y para videos de YouTube.
// Los propios se dibujan y se oyen desde su proyecto, como en «Ver y oír»: el video no hace falta.
// Los de YouTube usan su reproductor oficial. Sus normas no dejan tapar el video ni hacerlo de menos
// de 200 × 200, y los datos que da su búsqueda se renuevan o se borran a los 30 días:
//   https://developers.google.com/youtube/terms/required-minimum-functionality

// ════════════════════════════════════════════
// YOUTUBE: ENLACES Y BÚSQUEDA
// ════════════════════════════════════════════
// No puede llamarse YT: ese nombre lo declara el script de YouTube y chocarían.
const TUBE = { API: 'https://www.googleapis.com/youtube/v3/', FRESH: 30 * 864e5, found: [] };
const ytOk = id => /^[\w-]{11}$/.test(id || '');
// El video de un enlace, o '' si no es de YouTube. Una lista sin video no sirve.
function ytId(text) {
  const m = /(?:https?:\/\/)?((?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be))\/(\S*)/i.exec(String(text).trim());
  if (!m || /[\w.@-]$/.test(text.trim().slice(0, m.index))) return '';
  const [path, query = ''] = m[2].split('#')[0].split('?');
  const id = /youtu\.be$/i.test(m[1]) ? path.split('/')[0] : /^(?:shorts|embed|live|v)\/([^/]+)/.exec(path)?.[1] || (/^watch\/?$/.test(path) ? new URLSearchParams(query).get('v') : '');
  return ytOk(id) ? id : '';
}
const ytLink = id => 'https://www.youtube.com/watch?v=' + id;
const ytQuery = q => /karaoke/i.test(q) ? q : q + ' karaoke';
const ytSearchLink = q => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(ytQuery(q));
// La búsqueda devuelve los títulos con códigos de HTML.
const ytPlain = t => String(t || '').replace(/&(?:#(\d+)|(amp|lt|gt|quot|apos));/g, (_, n, w) => n ? String.fromCodePoint(Math.min(+n, 0x10FFFF)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[w]);
function ytSeconds(iso) { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso || ''); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; }
function ytWhy(status, body) { // por qué falló, en palabras
  const e = body?.error || {}, why = [e.status, ...(e.errors || []).map(x => x.reason), ...(e.details || []).map(x => x.reason)].join(' ');
  if (/quotaExceeded|dailyLimit|rateLimit|RATE_LIMIT|RESOURCE_EXHAUSTED/i.test(why) || status === 429) return 'Ya usaste las búsquedas de hoy. YouTube da 100 al día y se renuevan cada noche.';
  if (/API_KEY_INVALID|keyInvalid|API_KEY_EXPIRED/.test(why)) return 'YouTube no reconoce tu clave. Cópiala otra vez en Ajustes.';
  if (/accessNotConfigured|SERVICE_DISABLED/.test(why)) return 'Falta activar «YouTube Data API v3» en tu proyecto de Google. Después de activarla puede tardar unos minutos.';
  if (/REFERRER_BLOCKED|API_KEY_SERVICE_BLOCKED|ipRefererBlocked/.test(why)) return 'Tu clave no permite usarse desde esta página. Revisa sus restricciones en Google.';
  return 'YouTube no respondió a la búsqueda (error ' + status + ').';
}
async function ytGet(path, params, key = getAPIKey('youtube')) {
  const r = await fetch(TUBE.API + path + '?' + new URLSearchParams(params), { headers: { 'x-goog-api-key': key } }).catch(() => { throw new Error('No se pudo conectar con YouTube. Revisa tu conexión.'); });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) throw new Error(ytWhy(r.status, body));
  return body;
}
// Últimas búsquedas con sus resultados, la más nueva primero: [{ q, at, list }]. Se guardan en el navegador.
const ytKey = q => ytQuery(q.trim()).toLowerCase();
const ytRecall = (q, now = Date.now()) => TUBE.found.find(x => ytKey(x.q) === ytKey(q) && now - x.at < TUBE.FRESH)?.list;
function ytRemember(q, list) { if (list.length) { TUBE.found = [{ q: q.trim(), at: Date.now(), list }, ...TUBE.found.filter(x => ytKey(x.q) !== ytKey(q))].slice(0, 10); store.set('pr_yt_busq', TUBE.found); } }
function ytLoad(saved, now = Date.now()) { return (Array.isArray(saved) ? saved : []).filter(x => typeof x?.q === 'string' && now - x.at < TUBE.FRESH).map(x => ({ q: x.q, at: x.at, list: cantClean(x.list) })).filter(x => x.list.length); }
async function ytSearch(q) {
  const had = ytRecall(q); if (had) return had; // repetirla gastaría otra de las 100
  const { items = [] } = await ytGet('search', { part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: 20, q: ytQuery(q) });
  const list = items.filter(x => ytOk(x.id?.videoId)).map(x => ({ t: 'y', id: x.id.videoId, title: ytPlain(x.snippet?.title), by: ytPlain(x.snippet?.channelTitle), at: Date.now() }));
  if (list.length) { // la duración va aparte; si falla, la lista sirve igual
    const more = await ytGet('videos', { part: 'contentDetails', id: list.map(x => x.id).join(',') }).catch(() => ({}));
    for (const v of more.items || []) { const x = list.find(y => y.id === v.id); if (x) x.sec = ytSeconds(v.contentDetails?.duration); }
  }
  ytRemember(q, list);
  return list;
}
async function testYouTubeKey() {
  const key = val('youtubeKey'); if (!key) { toast('⚠️ Pega primero tu clave de YouTube'); return; }
  try { await ytGet('videos', { part: 'id', id: 'M7lc1UVf-VE' }, key); toast('✅ La clave de YouTube funciona. Guárdala abajo'); }
  catch (e) { toast('⚠️ ' + e.message, 8000); }
}
// Pone o renueva el título de los videos que no lo tienen o lo tienen de hace más de 30 días.
function ytStale(list, now = Date.now()) {
  const old = list.filter(x => x.t === 'y' && (!x.title || now - x.at > TUBE.FRESH));
  for (const x of old) { delete x.title; delete x.by; delete x.sec; }
  return old;
}
async function ytFill(list) {
  const todo = ytStale(list).filter(x => !x.asked); if (!todo.length) return;
  const put = (id, title, by) => { for (const x of todo) if (x.id === id && title) Object.assign(x, { title, by, at: Date.now() }); };
  const ids = [...new Set(todo.map(x => x.id))].slice(0, 50);
  for (const x of todo) Object.defineProperty(x, 'asked', { value: true, configurable: true }); // una vez por visita; no se guarda
  if (getAPIKey('youtube')) { const r = await ytGet('videos', { part: 'snippet', id: ids.join(',') }).catch(() => ({})); for (const v of r.items || []) put(v.id, v.snippet?.title, v.snippet?.channelTitle); }
  else await Promise.all(ids.map(id => fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(ytLink(id))).then(r => r.ok ? r.json() : null).then(d => d && put(id, d.title, d.author_name)).catch(() => {})));
  cantStore(); cantList(); cantTitle();
}

// ════════════════════════════════════════════
// COLA
// ════════════════════════════════════════════
// Cada elemento: { t: 'k', id } (karaoke de esta Librería) o { t: 'y', id, title, by, sec, at } (YouTube).
const cant = { tab: 'mine', queue: [], saved: [], played: [], cur: null, phase: 'idle', run: 0, k: null, yt: null, q: '', found: null, note: '', covers: new Map(), ready: new Set() };
const cantSame = (a, b) => !!a && !!b && a.t === b.t && a.id === b.id;
function cantClean(list) { return (Array.isArray(list) ? list : []).filter(x => x?.t === 'k' ? Number.isFinite(x.id) : x?.t === 'y' && ytOk(x.id)); }
function cantStore() { store.set('pr_cola', cant.queue); store.set('pr_yt', cant.saved); store.set('pr_yt_vistos', cant.played); }
const cantSong = x => x?.t === 'k' ? songById(x.id) : null;
const cantName = x => x.t === 'k' ? cantSong(x)?.karaoke?.title || cantSong(x)?.name || 'Karaoke' : x.title || 'Video de YouTube';
const cantBy = x => x.t === 'k' ? cantSong(x)?.karaoke?.artist || 'Hecho en ' + APP_NAME : x.by || 'YouTube';
const cantOn = () => $('page-cantar').classList.contains('active');
function cantAdd(x) {
  cant.queue.push({ ...x }); cantStore(); cantSync(); cantList();
  toast('✅ «' + cantName(x) + '» está en la cola');
}
function cantPrune() { // canciones borradas de la Librería
  if (!S.songs.length && !S.trash.length) return; // aún no se ha leído
  const n = cant.queue.length; cant.queue = cant.queue.filter(x => x.t === 'y' || cantSong(x)?.karaoke); if (n !== cant.queue.length) cantStore();
}

// ════════════════════════════════════════════
// REPRODUCIR
// ════════════════════════════════════════════
function cantPhase(p) { cant.phase = p; cantSync(); }
function cantHalt() { // deja todo callado y sin nada a medias
  cant.run++; clearInterval(cant.count); clearTimeout(cant.tail); cant.abort?.abort(); cant.abort = null;
  cantPause(); if (cant.ytReady) { cant.mute = true; cant.yt.stopVideo(); }
  cant.k = null; cant.note = '';
}
async function cantPlay(x) {
  const s = cantSong(x); if (x.t === 'k' && !s?.karaoke) { toast('⚠️ Ese karaoke ya no está en tu Librería'); return; }
  cantHalt(); const run = cant.run; cant.cur = { ...x };
  if (x.t === 'y') { cant.played = [{ ...x }, ...cant.played.filter(y => !cantSame(x, y))].slice(0, 20); cantStore(); }
  if (S.playing) togglePlay();
  getCtx(); // se activa con la pulsación; después de una espera el navegador ya no dejaría
  cantTitle(); cantPhase('load'); cantList();
  try { await (x.t === 'y' ? cantYouTube(run) : cantOwn(s, run)); }
  catch (e) { if (run !== cant.run) return; console.warn('Cantar:', e); cant.note = e.message || 'No se pudo abrir'; cantPhase('bad'); }
}
function cantNext() { // lo siguiente de la cola, o nada
  const x = cant.queue.shift(); if (!x) { cantHalt(); cant.cur = null; cantTitle(); cantPhase('idle'); return cantList(); }
  cantStore(); return cantPlay(x);
}
function cantEnded() { // un respiro para pasar el micrófono
  clearTimeout(cant.tail); cantPrune();
  if (!cant.queue.length || !cantOn()) { if (cant.cur?.t === 'k' && cant.k) cant.k.at = 0; return cantPhase('end'); }
  cantHalt(); let n = 8; const show = () => { $('cantWait').textContent = 'Empieza en ' + n; };
  show(); cantPhase('next'); cantList();
  cant.count = setInterval(() => { if (--n <= 0) { clearInterval(cant.count); cantNext(); } else show(); }, 1000);
}

// ── Karaokes propios ──
async function cantOwn(s, run) {
  karFlush();
  const same = kar?.song === s && kar.inst && !kar.busy && kar; // ya está abierto en Karaoke: no se lee otra vez
  const k = { song: s, cor: null, voc: null, inst: null, ...(same || {}), at: 0, src: null, solo: false, tap: null, until: 0, set: { theme: 'noche', guide: 0, choir: true, choirVol: 1, ...s.karaoke } };
  const late = () => run !== cant.run;
  if (!same) {
    const [files, pic, cor] = await Promise.all(['/pistas', '/fondo', '/coros'].map(x => karGet(s.id + x)));
    if (late()) return;
    if (!files && cloudHas(s.id, 'pistas')) throw new Error('No se pudo bajar la música de la nube. Revisa tu conexión y vuelve a elegir la canción.');
    if (!files) throw new Error('Falta la pista sin voz de este karaoke en este navegador. Ábrelo en Karaoke para subirla.');
    k.image = pic ? await createImageBitmap(pic).catch(() => null) : null;
    if (cor) await karLoadChoir(k, cor).catch(e => console.warn('Segundas voces:', e));
    await karLoad(k, files);
  }
  if (late()) return;
  cant.abort = new AbortController();
  await karTuneUp(k, t => { if (!late()) $('cantMsg').textContent = t; }, cant.abort.signal);
  await karFontReady(k.set);
  if (late()) return;
  k.scene = karScene($('cantCanvas').getContext('2d'), k.set.lines || [], karLook(k));
  cant.k = k; cantPhase('own'); cantStart();
}
const cantLen = () => cant.k.inst.duration;
function cantNow() {
  const k = cant.k; if (!k.src) return k.at;
  const c = getCtx(); return Math.max(0, Math.min(karEndAt(k.scene, cantLen()), k.from + c.currentTime - k.t0 - (c.outputLatency || 0)));
}
function cantStart() {
  const k = cant.k; if (!k || k.src) return;
  if (S.playing) togglePlay();
  const ctx = getCtx(), out = k.vol = ctx.createGain(); out.gain.value = cantVol(); out.connect(ctx.destination);
  if (k.at >= cantLen() - 0.1) k.at = 0;
  k.from = k.at; k.t0 = ctx.currentTime + 0.05; k.gains = {};
  k.src = karTracks(k).map(([b, v, id]) => { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = v; s.connect(g).connect(out); k.gains[id] = g.gain; s.start(k.t0, k.from); return s; });
  k.src[0].onended = () => { cant.tail = setTimeout(() => { if (cant.k === k && k.src) { cantPause(); cantEnded(); } }, (karEndAt(k.scene, cantLen()) - cantLen()) * 1000); }; // el mensaje de cierre puede ir después de la música
  const tick = () => { if (cant.k !== k || !k.src) return; if (S.playing) return cantPause(); cantPaint(); k.raf = requestAnimationFrame(tick); };
  navigator.wakeLock?.request('screen').then(l => { if (k.src) k.lock = l; else l.release(); }).catch(() => {}); // que no se apague la pantalla
  if (cant.phase !== 'own') cantPhase('own');
  cantBar(); tick();
}
function cantPause() {
  const k = cant.k; if (cant.phase === 'yt' && cant.ytReady) cant.yt.pauseVideo();
  if (!k?.src) return;
  clearTimeout(cant.tail); k.at = cantNow(); const all = k.src; k.src = null;
  for (const s of all) { s.onended = null; try { s.stop(); } catch (e) { /* ya paró */ } }
  cancelAnimationFrame(k.raf); k.lock?.release().catch(() => {}); k.lock = null; cantBar();
}
function cantToggle() {
  if (cant.cur?.t === 'k' && cant.k) return cant.k.src ? cantPause() : cantStart();
  if (cant.phase === 'yt' && cant.ytReady) cant.yt.getPlayerState() === 1 ? cant.yt.pauseVideo() : cant.yt.playVideo();
}
function cantSeek(t) { const k = cant.k; if (!k) return; const go = !!k.src; cantPause(); k.at = t; if (go) cantStart(); else cantPaint(); }
function cantPaint() {
  const k = cant.k; if (!k) return; const t = cantNow(), len = cantLen();
  karDraw($('cantCanvas').getContext('2d'), k.scene, t, len);
  $('cantTime').textContent = fmtT(Math.min(t, len)) + ' / ' + fmtT(len);
  if (document.activeElement !== $('cantSeek') || k.src) $('cantSeek').value = t / len * 1000;
  $('cantSeek').style.setProperty('--p', Math.min(1, t / len));
}
const cantVol = () => store.get('pr_cantar_vol', 90) / 100;
function cantGuide() { // la voz principal bajita, para quien no se sabe la canción. No cambia el proyecto
  const k = cant.k; if (!k?.voc) return;
  k.set.guide = k.set.guide ? 0 : 0.4; for (const [, v, id] of karTracks(k)) if (k.gains?.[id]) k.gains[id].value = v;
  cantBar();
}

// ── YouTube ──
const TUBE_ERRORS = { 2: 'El enlace de este video no es válido.', 5: 'Este video no se puede reproducir aquí.', 100: 'Este video ya no existe o es privado.', 101: 'YouTube no deja ver este video aquí. Casi siempre es porque su dueño no lo permite.', 150: 'YouTube no deja ver este video aquí. Casi siempre es porque su dueño no lo permite.', 153: 'YouTube no aceptó abrir el video en esta página.' };
function ytScript() {
  return TUBE.script ||= new Promise((ok, no) => {
    const fail = () => { TUBE.script = null; no(new Error('No se pudo abrir el reproductor de YouTube. Revisa tu conexión o si algo lo bloquea en el navegador.')); };
    const s = document.createElement('script'), late = setTimeout(fail, 15000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(late); ok(); };
    s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { clearTimeout(late); s.remove(); fail(); }; document.head.append(s);
  });
}
async function cantYouTube(run) {
  const { id } = cant.cur;
  await ytScript(); if (run !== cant.run) return;
  cantPhase('yt'); // visible antes de empezar, como piden sus normas
  const go = () => { if (run === cant.run) { cant.mute = false; cant.yt.loadVideoById(id); } };
  if (cant.ytReady) return go();
  cant.onReady = go;
  cant.yt ||= new window.YT.Player('cantYtP', {
    width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0, origin: location.origin },
    events: {
      onReady: () => { cant.ytReady = true; cant.onReady(); },
      onStateChange: ({ data }) => {
        if (cant.mute || cant.phase !== 'yt') return;
        if (data === 1) {
          if (S.playing) togglePlay();
          if (!cantOn()) return cant.yt.pauseVideo();
          cant.note = '';
          const d = cant.yt.getVideoData?.();
          if (d?.title && d.video_id === cant.cur.id) for (const x of [cant.cur, ...cant.queue, ...cant.saved, ...cant.played]) if (cantSame(x, cant.cur) && !x.title) Object.assign(x, { title: d.title, by: d.author || '', at: Date.now() });
          cantStore(); cantTitle(); cantSync(); cantList();
        }
        if (data === 0) cantEnded();
        cantBar();
      },
      onError: ({ data }) => { if (cant.mute || cant.phase !== 'yt') return; cant.note = TUBE_ERRORS[data] || 'YouTube no pudo reproducir este video.'; cantSync(); },
    },
  });
}

// ════════════════════════════════════════════
// PANTALLA
// ════════════════════════════════════════════
function cantTitle() {
  const x = cant.cur; $('cantNow').textContent = x ? cantName(x) : 'Nada en marcha'; $('cantBy').textContent = x ? cantBy(x) : 'Elige un karaoke de la lista';
}
function cantBar() {
  const { phase, k, cur } = cant, own = cur?.t === 'k' && !!k, yt = phase === 'yt' && cant.ytReady, on = own ? !!k.src : yt && cant.yt.getPlayerState?.() === 1;
  $('cantPlay').innerHTML = '<i class="fas fa-' + (on ? 'pause' : 'play') + '"></i>'; $('cantPlay').setAttribute('aria-label', on ? 'Pausa' : 'Reproducir'); $('cantPlay').disabled = !own && !yt;
  for (const id of ['cantSeekBox', 'cantVolBox']) $(id).hidden = !own; // YouTube trae los suyos
  $('cantGuide').hidden = !own || !k.voc; $('cantGuide').classList.toggle('on', !!k?.set.guide); $('cantGuide').setAttribute('aria-pressed', !!k?.set.guide);
  $('cantSkip').disabled = !cant.queue.length;
}
function cantSync() {
  const { phase, queue, cur } = cant, own = cur?.t === 'k' && !!cant.k;
  $('cantCanvas').hidden = !own || !['own', 'end'].includes(phase); $('cantYt').hidden = !(phase === 'yt' || (phase === 'end' && cur?.t === 'y'));
  const card = { idle: queue.length ? 'start' : 'idle', load: 'load', next: 'next', bad: 'bad' }[phase]; $('cantCard').hidden = !card;
  if (card) {
    const x = queue[0];
    $('cantBig').textContent = { idle: 'Listo para cantar', start: cantNameOf(x), load: cantNameOf(cur), next: cantNameOf(x), bad: 'No se pudo abrir' }[card];
    $('cantMsg').textContent = { idle: CLIENT ? 'Elige uno de tus karaokes' : 'Elige uno de tus karaokes o busca una canción en YouTube', start: queue.length === 1 ? 'Hay una canción en la cola' : 'Hay ' + queue.length + ' canciones en la cola', load: 'Abriendo', next: 'Sigue', bad: cant.note }[card];
    $('cantWait').hidden = card !== 'next'; $('cantSpin').hidden = card !== 'load';
    $('cantGo').hidden = !['start', 'next'].includes(card) && !(card === 'bad' && x); $('cantGoTxt').textContent = card === 'bad' ? 'Pasar a la siguiente' : card === 'next' ? 'Empezar ya' : 'Empezar';
    $('cantHold').hidden = card !== 'next';
  }
  $('cantNote').hidden = phase !== 'yt' || !cant.note; $('cantNoteTxt').textContent = cant.note; if (cur?.t === 'y') $('cantOut').href = ytLink(cur.id);
  $('cantN').textContent = queue.length || ''; cantBar();
}
const cantNameOf = x => x ? cantName(x) : '';

function cantRow(x, i, where) {
  const s = cantSong(x), name = esc(cantName(x)), kept = cant.saved.some(y => cantSame(x, y)), todo = x.t === 'k' && where === 'mine' && !cant.ready.has(x.id) ? karStep(s.karaoke, cant.tracks.has(x.id)) : '';
  const btn = (act, icon, label, on) => `<button class="st-ic sm${on ? ' on' : ''}" data-act="${act}" aria-label="${label}: ${name}" title="${label}"><i class="fas fa-${icon}"></i></button>`;
  const pic = x.t === 'k' ? '<canvas width="320" height="180"></canvas>' : `<img src="https://i.ytimg.com/vi/${x.id}/mqdefault.jpg" alt="" loading="lazy">`;
  return `<li class="cn-row${cantSame(x, cant.cur) && where !== 'queue' ? ' on' : ''}" data-i="${i}"><button class="cn-main" data-act="${todo ? 'fix' : 'play'}" aria-label="${todo ? 'Terminar' : 'Cantar'} ${name}"><span class="cn-pic">${pic}${x.sec ? `<em>${fmtT(x.sec)}</em>` : ''}</span><span class="cn-t"><b>${name}</b><small${todo ? ' class="warn"' : ''}>${esc(todo || cantBy(x))}</small></span></button>
    <span class="cn-acts">${where === 'queue' ? (i ? btn('up', 'arrow-up', 'Subir en la cola') : '') + btn('del', 'xmark', 'Quitar de la cola') : (todo ? '' : btn('add', 'plus', 'Añadir a la cola')) + (x.t === 'y' ? btn('keep', 'bookmark', kept ? 'Quitar de guardados' : 'Guardar', kept) : '')}</span></li>`;
}
function cantItems() { return cant.tab === 'queue' ? cant.queue : cant.tab === 'mine' ? cant.mine || [] : cant.found || cantKept(); }
const cantKept = () => [...cant.saved, ...cant.played.filter(x => !cant.saved.some(y => cantSame(x, y)))];
let cantDraw = 0;
async function cantList() {
  if (!cantOn()) return;
  const run = ++cantDraw, { tab } = cant; markSeg('cantTabs', tab); cantPrune(); cantBar(); $('cantN').textContent = cant.queue.length || '';
  $('cantFind').hidden = tab !== 'yt';
  await karReady;
  const keys = new Set(karDB ? await idbRun(karDB, 'cosas', 'readonly', st => st.getAllKeys()).catch(() => []) : []);
  if (run !== cantDraw) return;
  const mine = S.songs.filter(s => s.karaoke).sort((a, b) => (b.karaoke.at || 0) - (a.karaoke.at || 0));
  cant.tracks = new Set(mine.filter(s => keys.has(s.id + '/pistas') || (typeof cloudHas === 'function' && cloudHas(s.id, 'pistas'))).map(s => s.id));
  cant.ready = new Set(mine.filter(s => cant.tracks.has(s.id) && s.karaoke.lines?.length).map(s => s.id));
  cant.mine = mine.map(s => ({ t: 'k', id: s.id })).sort((a, b) => cant.ready.has(b.id) - cant.ready.has(a.id));
  const list = cantItems(), where = tab === 'yt' ? (cant.found ? 'found' : 'saved') : tab;
  const none = { queue: 'La cola está vacía. Añade canciones con el botón +', mine: 'Aquí aparecerán los karaokes que hagas', found: 'YouTube no encontró karaokes con ese nombre', saved: 'Busca una canción, o pega el enlace de un video' }[where];
  const html = list.length ? list.map((x, i) => cantRow(x, i, where)).join('') : `<li class="cn-none">${none}</li>`;
  $('cantHead').hidden = tab !== 'yt' || !list.length; $('cantHeadTxt').textContent = cant.found ? 'Resultados de YouTube' : cant.saved.length ? 'Guardados y vistos hace poco' : 'Vistos hace poco'; $('cantBack').hidden = !cant.found;
  const past = tab === 'yt' && !cant.found && $('cantTell').hidden ? TUBE.found : []; $('cantPast').hidden = !past.length;
  $('cantPastList').innerHTML = past.map((x, i) => `<button class="st-chip sm" data-i="${i}"><i class="fas fa-magnifying-glass"></i> <span>${esc(x.q)}</span></button>`).join('');
  const box = $('cantList'), focus = box.contains(document.activeElement) && [document.activeElement.closest('li').dataset.i, document.activeElement.dataset.act];
  box.innerHTML = html;
  if (focus) (box.querySelector(`[data-i="${Math.min(focus[0], list.length - 1)}"] [data-act="${focus[1]}"]`) || box.querySelector('button'))?.focus({ preventScroll: true });
  ytFill([...cant.queue, ...cant.saved, ...cant.played]);
  for (const [i, x] of list.entries()) if (x.t === 'k') { // las portadas se dibujan una vez por versión
    const s = cantSong(x), had = cant.covers.get(x.id); let c = had?.at === s.karaoke.at && had.c;
    if (!c) { c = document.createElement('canvas'); c.width = 320; c.height = 180; await karCover(c, s, keys.has(x.id + '/fondo')); cant.covers.set(x.id, { at: s.karaoke.at, c }); }
    if (run !== cantDraw) return;
    box.querySelector(`[data-i="${i}"] canvas`)?.getContext('2d').drawImage(c, 0, 0);
  }
}
async function cantSearch(q) {
  const id = ytId(q), say = (html = '') => { $('cantTell').innerHTML = html; $('cantTell').hidden = !html; };
  cant.q = null; store.set('pr_yt_q', q);
  if (!q) { cant.found = null; say(); return cantList(); }
  if (id) { cant.found = [{ t: 'y', id, at: Date.now() }]; say(); cantList(); await ytFill(cant.found); return; }
  if (/^https?:\/\//i.test(q)) return say('Ese enlace no es de un video de YouTube.');
  const out = `<a class="btn" href="${esc(ytSearchLink(q))}" target="_blank" rel="noopener"><i class="fas fa-up-right-from-square"></i> Buscar en YouTube</a>`;
  if (!ytRecall(q) && !getAPIKey('youtube')) return say(`<p>Busca «${esc(q)}» en YouTube, copia el enlace del video y pégalo aquí.</p>${out}<p>Para ver los resultados aquí mismo, pon una clave gratis de Google. <button class="st-link" data-act="key">Ir a Ajustes</button></p>`);
  const run = cant.q = {}; say('<p>Buscando en YouTube…</p>');
  try { const list = await ytSearch(q); if (cant.q !== run) return; cant.found = list; say(); cantList(); }
  catch (e) { if (cant.q === run) say(`<p>${esc(e.message)}</p>${out}`); }
}
function cantAct(e) {
  const b = e.target.closest('[data-act]'), i = +b?.closest('li')?.dataset.i, x = cantItems()[i]; if (!x) return;
  const act = b.dataset.act;
  if (act === 'fix') return openKaraoke(cantSong(x), 'letra');
  if (act === 'add') return cantAdd(x);
  if (act === 'keep') { const at = cant.saved.findIndex(y => cantSame(x, y)); if (at < 0) cant.saved.unshift({ ...x }); else cant.saved.splice(at, 1); cantStore(); cloudTouch(); return cantList(); }
  if (cant.tab === 'queue') {
    cant.queue.splice(i, 1); if (act === 'up') cant.queue.splice(i - 1, 0, x);
    cantStore(); if (act !== 'play') { cantSync(); return cantList(); }
  }
  cantPlay(x);
}
function cantShown(on) { // al entrar o salir de la pantalla
  if (on) { cantTitle(); cantSync(); return cantList(); }
  if (cant.phase === 'next') { clearInterval(cant.count); cant.cur = null; cant.phase = 'idle'; cantTitle(); cantSync(); }
  else if (cant.phase === 'load') { cantHalt(); cant.cur = null; cant.phase = 'idle'; cantTitle(); cantSync(); }
  else cantPause();
}
function cantFull() {
  const box = $('cantBox');
  if (document.fullscreenElement) return document.exitFullscreen();
  if (box.requestFullscreen) return box.requestFullscreen().catch(() => box.classList.toggle('wide'));
  box.classList.toggle('wide'); // el iPhone no tiene pantalla completa para páginas: se llena la ventana
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.createElement('div'); page.className = 'page'; page.id = 'page-cantar';
  page.innerHTML = `<div class="sec-hdr"><div><h1 class="sec-title">Cantar</h1><div class="sec-sub">Tus karaokes y los de YouTube, uno tras otro</div></div></div>
  <div class="cn">
    <div class="cn-box" id="cantBox">
      <div class="cn-screen"><canvas id="cantCanvas" width="${KAR.W}" height="${KAR.H}" role="img" aria-label="Letra del karaoke" hidden></canvas><div id="cantYt" hidden><div id="cantYtP"></div></div>
        <div class="cn-card" id="cantCard"><span id="cantSpin"><i class="fas fa-spinner fa-spin"></i></span><p id="cantMsg" role="status"></p><b id="cantBig"></b><span id="cantWait"></span><div><button class="btn-pri" id="cantGo"><i class="fas fa-play"></i> <span id="cantGoTxt"></span></button><button class="btn" id="cantHold">Esperar</button></div></div></div>
      <div class="cn-note" id="cantNote" role="status" hidden><span id="cantNoteTxt"></span><a class="btn" id="cantOut" target="_blank" rel="noopener"><i class="fas fa-up-right-from-square"></i> Ver en YouTube</a></div>
      <div class="cn-seek" id="cantSeekBox"><input type="range" class="tick" id="cantSeek" min="0" max="1000" value="0" aria-label="Posición"><span id="cantTime"></span></div>
      <div class="cn-bar"><button class="cn-play" id="cantPlay"></button><button class="st-ic" id="cantSkip" aria-label="Siguiente de la cola" title="Siguiente de la cola"><i class="fas fa-forward-step"></i></button>
        <div class="cn-now"><b id="cantNow"></b><small id="cantBy"></small></div>
        <button class="st-chip" id="cantGuide" title="La voz principal, bajita"><i class="fas fa-microphone"></i> Voz guía</button>
        <label class="cn-vol" id="cantVolBox"><i class="fas fa-volume-high"></i><input type="range" class="vol-sl" id="cantVol" min="0" max="100" aria-label="Volumen"></label>
        <button class="st-ic" id="cantFull" aria-label="Pantalla completa" title="Pantalla completa"><i class="fas fa-expand"></i></button></div>
    </div>
    <section class="card cn-side" aria-label="Canciones">
      <div class="seg" id="cantTabs" role="group" aria-label="Mostrar"><button data-v="mine">Mis karaokes</button><button data-v="yt">YouTube</button><button data-v="queue">Cola <span id="cantN"></span></button></div>
      <form class="cn-find" id="cantFind"><label class="st-search"><i class="fas fa-magnifying-glass"></i><input id="cantQ" type="search" placeholder="Canción o enlace de YouTube" aria-label="Canción o enlace de YouTube" autocomplete="off" maxlength="200"></label><button class="btn-pri">Buscar</button></form>
      <div class="cn-tell" id="cantTell" role="status" hidden></div>
      <div class="cn-past" id="cantPast" hidden><div class="cn-head"><b>Búsquedas recientes</b><button class="st-link" id="cantWipe">Borrar</button></div><div id="cantPastList"></div></div>
      <div class="cn-head" id="cantHead" hidden><b id="cantHeadTxt"></b><button class="st-link" id="cantBack">Ver guardados y recientes</button></div>
      <ul id="cantList"></ul>
    </section>
  </div>`;
  $('page-master').after(page);
  cant.queue = cantClean(store.get('pr_cola', [])); cant.saved = cantClean(store.get('pr_yt', [])); cant.played = cantClean(store.get('pr_yt_vistos', []));
  TUBE.found = ytLoad(store.get('pr_yt_busq', [])); store.set('pr_yt_busq', TUBE.found);
  // Al recargar, todo sigue como estaba: la pestaña y la última búsqueda.
  const q = store.get('pr_yt_q', ''), tab = store.get('pr_cantar_tab', 'mine'), had = q && ytRecall(q);
  if (['mine', 'yt', 'queue'].includes(tab)) cant.tab = tab;
  if (had) { cant.found = had; $('cantQ').value = q; }
  $('ytSite').textContent = location.origin + '/*';
  const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
  on('cantTabs', 'click', e => { const v = e.target.closest('button')?.dataset.v; if (v) { cant.tab = v; store.set('pr_cantar_tab', v); $('cantTell').hidden = v !== 'yt' || !$('cantTell').innerHTML; cantList(); } });
  on('cantFind', 'submit', e => { e.preventDefault(); cantSearch(val('cantQ')); });
  on('cantQ', 'input', e => { if (!e.target.value) cantSearch(''); });
  on('cantTell', 'click', e => { if (e.target.closest('[data-act=key]')) { nav('settings'); $('youtubeKey').focus(); } });
  on('cantPastList', 'click', e => { const x = TUBE.found[e.target.closest('button')?.dataset.i]; if (x) { $('cantQ').value = x.q; cantSearch(x.q); } });
  on('cantWipe', 'click', () => { TUBE.found = []; store.set('pr_yt_busq', []); cantList(); });
  on('cantBack', 'click', () => { $('cantQ').value = ''; cantSearch(''); });
  on('cantList', 'click', cantAct);
  on('cantPlay', 'click', cantToggle); on('cantSkip', 'click', cantNext); on('cantGo', 'click', cantNext); on('cantGuide', 'click', cantGuide); on('cantFull', 'click', cantFull);
  on('cantHold', 'click', () => { clearInterval(cant.count); cant.cur = null; cantTitle(); cantPhase('idle'); });
  on('cantSeek', 'input', e => { if (cant.k) cantSeek(e.target.value / 1000 * cantLen()); });
  $('cantVol').value = cantVol() * 100;
  on('cantVol', 'input', e => { store.set('pr_cantar_vol', +e.target.value); if (cant.k?.vol) cant.k.vol.gain.value = cantVol(); });
  document.addEventListener('keydown', e => {
    if (!cantOn() || e.target.closest?.('input,button,a,textarea,select,.modal')) return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) cantToggle(); }
  });
});
