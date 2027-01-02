'use strict';
// Pantalla de creación: formulario a la izquierda, canciones a la derecha.
// También: tema claro/oscuro, espacios, papelera y opciones de Suno.
// Se carga antes que el código de index.html, así que aquí arriba solo hay
// funciones; lo que necesita la página ya lista va en DOMContentLoaded.

const $ = id => document.getElementById(id);
const val = id => ($(id)?.value || '').trim();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('No se pudo guardar', k, e); } },
};

// ════════════════════════════════════════════
// TEMA Y MENÚ
// ════════════════════════════════════════════
function setTheme(name) {
  const dark = name === 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('pr_theme', dark ? 'dark' : 'light'); } catch (e) { /* sin almacenamiento */ }
  syncTheme();
  if ($('page-mixer')?.classList.contains('active')) { initMixer(); startVisualizers(); }
}
function toggleTheme() { setTheme(isDark() ? 'light' : 'dark'); }
function syncTheme() {
  document.querySelector('meta[name=theme-color]').content = isDark() ? '#15171b' : '#ffffff';
  $('themeLbl').textContent = isDark() ? 'Fondo claro' : 'Fondo oscuro';
  markSeg('themeSeg', isDark() ? 'dark' : 'light');
}
function toggleSidebar(on) {
  const mini = document.body.classList.toggle('mini', on);
  store.set('pr_mini', mini);
}

// ════════════════════════════════════════════
// FORMULARIO
// ════════════════════════════════════════════
function markSeg(id, v) {
  const box = $(id); if (!box) return;
  box.dataset.v = v;
  box.querySelectorAll('button').forEach(b => {
    b.classList.toggle('on', b.dataset.v === v);
    b.setAttribute('aria-pressed', b.dataset.v === v);
  });
}
function setSeg(btn) { markSeg(btn.parentElement.id, btn.dataset.v); syncCreate(); }

function setCreateMode(mode) {
  S.createMode = mode;
  $('stCreate').dataset.mode = mode;
  markSeg('stMode', mode);
  store.set('pr_mode', mode);
  syncCreate();
}

const sunoOn = () => SUNO_MODE && !!getAPIKey('suno');

// Elegir motor: «local» apaga Suno; un modelo lo enciende (si hay clave).
function pickModel(v) {
  if (v === 'local') SUNO_MODE = false;
  else {
    $('sunoModel').value = v;
    store.set('pr_model', v);
    if (getAPIKey('suno')) SUNO_MODE = true;
    else { toast('🔑 Para usar Suno, guarda primero tu clave de udioapi.pro'); nav('settings'); $('sunoKey').focus(); }
  }
  localStorage.setItem('suno_mode', SUNO_MODE);
  $('sw-suno')?.classList.toggle('on', SUNO_MODE);
  syncCreate();
}

// Controles deslizantes: data-auto="1" significa «lo decide Suno».
function touchOpt(el) { if ('auto' in el.dataset) el.dataset.auto = '0'; syncCreate(); }
function resetOpt(id) {
  const el = $(id); el.value = el.dataset.def;
  if ('auto' in el.dataset) el.dataset.auto = '1';
  syncCreate();
}

// Créditos por canción según https://udioapi.pro/docs/v2-generate (Modo Máx cuesta el doble)
function sunoCost(model, max) { return (model === 'chirp-v6-mini' ? 10 : 12) * (max ? 2 : 1); }

// Deja la pantalla de acuerdo con el estado: motor, modo, coste y avisos.
function syncCreate() {
  if (!$('stCreate') || !S.ready) return;
  const suno = sunoOn();
  $('stModel').value = suno ? $('sunoModel').value : 'local';
  $('stCreate').classList.toggle('local', !suno);
  document.querySelectorAll('.suno-only input,.suno-only button').forEach(e => { e.disabled = !suno; });
  markSeg('stInstr', S.lyricsMode === 'none' ? '1' : '');

  const dur = $('songDur');
  dur.max = suno ? 360 : 90; // la síntesis local se hace en el navegador y no aguanta más
  const auto = suno && dur.dataset.auto === '1';
  $('songDurV').textContent = auto ? 'Auto' : fmtT(+dur.value);
  $('optWeirdV').textContent = $('optWeird').dataset.auto === '1' ? 'Auto' : $('optWeird').value + '%';
  $('optStyleWV').textContent = $('optStyleW').value + '%';
  document.querySelectorAll('.tick').forEach(e => e.style.setProperty('--p', (e.value - e.min) / (e.max - e.min)));

  const form = createForm(), withLyrics = hasLyrics(form);
  $('optLocalNote').style.display = suno ? 'none' : '';
  $('optLyricNote').style.display = suno && !withLyrics && (!auto || form.max) ? '' : 'none';
  const sel = $('orchStyle').value, diff = [];
  if (sel !== 'auto' && !form.orchKnown) diff.push('sin el género de la lista');
  else if (sel !== 'auto' && form.orchStyle !== sel) diff.push('género ' + orchToGenre(form.orchStyle));
  if (form.bpm !== +$('bpmInput').value) diff.push(form.bpm + ' BPM');
  $('optSaidNote').textContent = 'Se usará lo que dice tu descripción: ' + diff.join(' y ') + '.';
  $('optSaidNote').style.display = form.tab === 'compose' && !form.simple && diff.length ? '' : 'none';
  syncVoice(); syncCover();
  const btn = $('genBtn');
  if (!btn.disabled) {
    btn.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i> Crear' + (S.cover ? ' cover' : '') +
      (suno ? '<small>' + sunoCost($('sunoModel').value, form.max && withLyrics) + ' créditos</small>' : '');
  }
}

// Género que nombra la descripción: cuenta el que se menciona primero. Si dos empiezan
// en el mismo punto («balada grupera» y «balada»), el que está antes en esta lista.
const ORCH_HINTS = [
  ['temerarios', /balada grupera|temerarios/], ['banda', /\bbanda\b|sinaloense|tambora/], ['samuray', /quebradita/],
  ['norteno', /norte[ñn]o|norte[ñn]a|corrido/], ['ranchera', /ranchera|mariachi/], ['grupero', /gruper/],
  ['cumbia', /cumbia|vallenat|sonider/], ['tropicalisimo', /tropical/], ['bachata', /bachata|merengue/],
  ['salsa', /salsa|son cubano/], ['bolero', /bolero/], ['reggaeton', /reg+aet[oó]n|urbano|trap|dembow/],
  ['lofi', /lo-?fi|hip[- ]?hop|\brap\b/], ['jazz', /jazz|blues/], ['cinematic', /cinematogr|[ée]pic|orquest|sinf[oó]nic/],
  ['electronic', /electr[oó]nic|synth|techno|house|edm/], ['rock', /rock|metal|punk/], ['folk', /folk|ac[uú]stic/], ['pop', /\bpop\b/],
  ['', /balada/], // a secas no dice con qué instrumentos: que lo decida Suno
];
function detectOrch(text) {
  const t = (text || '').toLowerCase();
  let best = null, at = Infinity; // null: no nombra ninguno
  for (const [name, re] of ORCH_HINTS) { const i = t.search(re); if (i >= 0 && i < at) { best = name; at = i; } }
  return best;
}
// BPM que dice un texto («a 96 BPM», «BPM: 96»), o 0
function saidBpm(text) {
  const m = (text || '').match(/(\d{2,3})\s*bpm\b|\bbpm\s*:?\s*(\d{2,3})\b/i), n = +(m?.[1] || m?.[2] || 0);
  return n >= 50 && n <= 250 ? n : 0;
}
// La descripción manda sobre el género que pusieron una plantilla, una referencia o una canción
// reutilizada. Solo cede ante el que la persona eligió a mano en la lista.
function pickOrch(text, selected, chosenByHand) {
  return selected !== 'auto' && chosenByHand ? selected : detectOrch(text) ?? (selected === 'auto' ? '' : selected);
}
const orchByHand = () => $('orchStyle').dataset.hand === $('orchStyle').value;
function currentOrch() {
  return $('orchStyle') ? pickOrch(val('songPrompt'), $('orchStyle').value, orchByHand()) || 'pop' : 'pop';
}

// Todo lo que se pide al crear, según la pestaña y el modo que se ven.
function createForm() {
  const tab = S.createTab || 'compose', simple = tab === 'compose' && S.createMode === 'simple';
  const f = {
    tab, simple, prompt: val('songPrompt'), key: $('keyInput').value, bpm: parseInt($('bpmInput').value) || 120,
    name: val('songName'), ws: $('songWs').value, lyrics: simple ? '' : val('songLyrics'),
    instrumental: S.lyricsMode === 'none',
    duration: +$('songDur').value, autoDuration: $('songDur').dataset.auto === '1',
    exclude: val('optExclude'), gender: $('optGender').dataset.v, max: $('optMax').dataset.v === '1',
    myVoice: $('optVoice').dataset.v === '1',
    weird: $('optWeird').dataset.auto === '1' ? null : $('optWeird').value / 100,
    styleWeight: $('optStyleW').value / 100,
    sendBpm: true, sendKey: true,
  };
  let orch = $('orchStyle').value;
  if (simple) { // en Simple solo cuenta lo que se ve: descripción, plantilla e instrumental
    Object.assign(f, { exclude: '', gender: '', max: false, weird: null, styleWeight: .7, autoDuration: true });
    f.sendBpm = f.bpm !== 120;
    f.sendKey = f.key !== 'C maj';
  } else if (tab === 'instrumental') {
    const s = $('insStyle');
    f.prompt = [val('insDesc'), s.selectedOptions[0].text].filter(Boolean).join('. ');
    f.bpm = parseInt($('insBpm').value) || 90;
    f.instrumental = true;
    orch = s.value;
  } else if (tab === 'custom') {
    const vocal = val('cusVocal'), ref = val('cusRef');
    f.prompt = [val('cusTags'), vocal && 'voz: ' + vocal, ref && 'inspiración: ' + ref].filter(Boolean).join(', ') || f.prompt;
    if (vocal) f.gender = ''; // manda lo que se escribió
  }
  if (f.instrumental) { f.lyrics = ''; f.gender = ''; f.myVoice = false; }
  const said = saidBpm(f.prompt);
  if (said) { f.bpm = said; f.sendBpm = false; } // ya va escrito en la descripción
  const found = tab === 'instrumental' ? orch : pickOrch(f.prompt, orch, orchByHand());
  f.orchKnown = !!found;
  f.orchStyle = found || (f.prompt ? 'pop' : 'grupero');
  return f;
}
const hasLyrics = f => f.lyrics.length > 10;
const songGenre = f => f.orchKnown ? orchToGenre(f.orchStyle) : 'Suno';
const formMeta = f => ({
  ws: f.ws, instrumental: f.instrumental,
  opts: { orch: f.orchKnown ? f.orchStyle : 'auto', exclude: f.exclude, gender: f.gender, max: f.max, weird: f.weird,
    styleWeight: f.styleWeight, duration: f.autoDuration ? null : f.duration },
});

// Petición a udioapi.pro. Con letra usa el modo personalizado; sin letra, el de inspiración,
// que ignora la duración y el Modo Máx. Parámetros: https://udioapi.pro/docs/v2-generate
function sunoBody(f, model, style) {
  const body = {
    model, make_instrumental: f.instrumental,
    wait_audio: false, // devuelve el pedido al momento y luego se consulta
    style_weight: f.styleWeight,
  };
  if (f.gender) body.gender = f.gender;
  if (f.name) body.title = f.name.substring(0, 80);
  if (f.exclude) body.tags = f.exclude; // en esta API, «tags» son los estilos a evitar
  if (f.weird !== null) body.weirdness_constraint = f.weird;
  if (hasLyrics(f)) {
    body.prompt = f.lyrics.substring(0, 5000);
    body.style = style.substring(0, 1000);
    if (!f.autoDuration) body.duration = f.duration;
    if (f.max) body.max_mode = true;
  } else {
    body.gpt_description_prompt = style.substring(0, 1500);
  }
  return body;
}

function sunoUrl(path) {
  const own = localStorage.getItem('pr_proxy') || '', h = location.hostname;
  if (own) return own.replace(/\/+$/, '') + path;
  if (h.includes('vercel.app') || h.includes('github.io')) return '/api/proxy?service=udio&path=' + encodeURIComponent(path);
  return 'https://udioapi.pro' + path;
}

async function loadCredits() {
  const show = (txt, left, pct) => {
    document.querySelectorAll('.suno-credits').forEach(e => { e.textContent = left; });
    $('creditsN').textContent = txt;
    $('creditsFill').style.width = pct + '%';
  };
  const key = getAPIKey('suno');
  if (!key) return show('Sin conectar', '—', 0);
  try {
    let data = null;
    for (const path of ['/api/v2/credits', '/api/query-credits']) { // la segunda es la ruta anterior
      const res = await fetch(sunoUrl(path), { headers: { Authorization: 'Bearer ' + key } });
      if (res.ok) { data = await res.json(); break; }
      if (res.status === 401) break;
    }
    const d = data?.data || data, left = d?.credits ?? d?.balance;
    if (left == null) return show('No disponible', '—', 0);
    const used = +d.used_credits || 0;
    show(left + ' disponibles', left, +left + used ? left / (+left + used) * 100 : 0);
  } catch (e) { show('No disponible', '—', 0); }
}

function setCreateBusy(name) {
  const btn = $('genBtn');
  S.generating = name;
  btn.disabled = !!name;
  if (name) { btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Creando...'; studioView('songs'); if (S.inTrash) toggleTrash(); }
  else syncCreate();
  renderStudio();
}

async function clearCreate() {
  if (!await ask('¿Vaciar el formulario?', { ok: 'Vaciar' })) return;
  S.cover = null;
  ['songPrompt', 'songLyrics', 'songName', 'optExclude', 'insDesc', 'cusVocal', 'cusTags', 'cusRef'].forEach(id => { $(id).value = ''; });
  $('orchStyle').value = 'auto'; $('bpmInput').value = 120; $('keyInput').selectedIndex = 0; $('insBpm').value = 90; $('insStyle').selectedIndex = 0;
  ['songDur', 'optWeird', 'optStyleW'].forEach(resetOpt);
  markSeg('optGender', 'male'); markSeg('optMax', ''); markSeg('optVoice', '');
  document.querySelectorAll('#promptTags .on,.tpl-card.sel').forEach(e => e.classList.remove('on', 'sel'));
  $('tplActiveInfo').style.display = 'none';
  clearAPB(); dismissLyrics(); setLM('manual'); lyCount($('songLyrics'));
  if (S_DNA.ref) clearRef();
  updateFusionBar();
}

// ── Mejorar la descripción con Claude ──
async function askBetterPrompt(text) {
  const data = await callClaude(claudeKey(), { max_tokens: 2000, messages: [{ role: 'user', content:
    'Eres un experto en producción musical. Mejora esta descripción de una canción para un generador de música: hazla más específica (género, instrumentos, voz, ambiente, tempo) sin cambiar la idea ni nombrar artistas. Máximo 600 caracteres. Responde solo con la descripción mejorada.\n\n' + text }] });
  return claudeText(data);
}
async function improvePrompt() {
  const ta = $('songPrompt'), before = ta.value.trim(), btn = $('stImprove');
  if (!before) { toast('✍️ Escribe primero una idea y la IA la mejora'); ta.focus(); return; }
  btn.disabled = true; btn.classList.add('busy');
  try {
    const better = await askBetterPrompt(before);
    if (ta.value.trim() === before) { ta.value = better; updateFusionBar(); syncCreate(); toast('✨ Descripción mejorada'); }
  } catch (e) { toast('⚠️ ' + e.message, 6000); }
  btn.disabled = false; btn.classList.remove('busy');
}

// ════════════════════════════════════════════
// CANCIONES: añadir, votar, papelera
// ════════════════════════════════════════════
function addSong(song) {
  while (S.songs.some(s => s.id === song.id) || S.trash.some(s => s.id === song.id)) song.id++;
  S.songs.unshift(song);
  if (S.currentIdx >= 0) S.currentIdx++; // la que suena baja un puesto
  refreshUI();
}
const songById = id => S.songs.find(s => s.id === id) || S.trash.find(s => s.id === id);
async function saveMeta(song) { // solo datos; el audio ya está guardado aparte
  saveLS();
  if (db) await idbRun(db, 'songs', 'readwrite', st => st.put(songRecord(song))).catch(e => console.warn('No se pudo guardar:', e));
  cloudTouch();
}
function voteSong(id, v) {
  const s = songById(id); if (!s) return;
  s.vote = s.vote === v ? 0 : v;
  saveMeta(s); renderStudio(); renderPlayerVotes();
}
function voteHTML(s) {
  const b = (v, icon, txt) => `<button class="st-ic sm ${s.vote === v ? 'on' : ''}" data-act="${v > 0 ? 'like' : 'dislike'}" aria-pressed="${s.vote === v}" title="${txt}" aria-label="${txt}"><i class="fas ${icon}"></i></button>`;
  return b(1, 'fa-thumbs-up', 'Me gusta') + b(-1, 'fa-thumbs-down', 'No me gusta');
}
function renderPlayerVotes() {
  const s = S.songs[S.currentIdx], box = $('ptVotes'); syncPlayer();
  box.dataset.id = s ? s.id : '';
  box.innerHTML = s ? voteHTML(s) + '<button class="st-ic sm" data-act="menu" title="Más acciones" aria-label="Más acciones" aria-haspopup="menu"><i class="fas fa-ellipsis-vertical"></i></button>' : '';
}

function trashSong(id) {
  const i = S.songs.findIndex(s => s.id === id); if (i < 0) return;
  if (i === S.currentIdx) { playRequest++; stopPlayback(); updatePP(); S.currentIdx = -1; S.buffer = null; }
  else if (i < S.currentIdx) S.currentIdx--;
  const [s] = S.songs.splice(i, 1);
  s.trashed = Date.now(); S.trash.push(s);
  saveMeta(s); refreshUI(); renderPlayerVotes();
  toast('🗑️ «' + s.name + '» está en la papelera');
}
function restoreSong(id) {
  const i = S.trash.findIndex(s => s.id === id); if (i < 0) return;
  const [s] = S.trash.splice(i, 1); delete s.trashed;
  const cur = S.songs[S.currentIdx];
  S.songs.push(s); S.songs.sort((a, b) => b.id - a.id);
  if (cur) S.currentIdx = S.songs.indexOf(cur);
  saveMeta(s); refreshUI(); toast('✅ «' + s.name + '» recuperada');
}
async function purgeSongs(list) {
  const txt = list.length === 1 ? '«' + list[0].name + '»' : 'las ' + list.length + ' canciones de la papelera';
  if (!list.length || !await ask('¿Eliminar para siempre ' + txt + '?', { text: 'No se puede deshacer.', ok: 'Eliminar', danger: true })) return;
  list = list.map(s => S.trash.find(t => t.id === s.id)).filter(Boolean); // la nube pudo cambiar la papelera con la pregunta abierta
  cloudRemove(list.map(s => s.id));
  for (const s of list) {
    S.trash.splice(S.trash.indexOf(s), 1);
    if (s.blobUrl) URL.revokeObjectURL(s.blobUrl);
    if (db) db.transaction('songs', 'readwrite').objectStore('songs').delete(s.id);
    deleteSongAudio(s.id);
  }
  saveLS(); refreshUI(); toast('🗑️ Eliminado para siempre');
}
function toggleTrash() {
  S.inTrash = !S.inTrash;
  $('stTrash').classList.toggle('on', S.inTrash);
  $('stTrash').setAttribute('aria-pressed', S.inTrash);
  renderStudio();
}

async function uploadAudio(input) {
  const files = [...input.files]; input.value = '';
  for (const file of files) {
    try {
      const buffer = await getCtx().decodeAudioData(await file.arrayBuffer());
      const song = { id: Date.now(), name: file.name.replace(/\.[^.]+$/, ''), genre: 'Audio', orchStyle: 'pop', bpm: null, key: '—',
        duration: Math.round(buffer.duration), prompt: '', lyrics: '', artSeed: Math.random() * 10000 | 0, ws: $('songWs').value,
        buffer, audioBlob: file, createdAt: new Date().toISOString(), source: 'upload' };
      addSong(song);
      await saveAndTell(song, '✅ «' + song.name + '» añadida');
    } catch (e) { console.warn(e); toast('⚠️ No se pudo leer «' + file.name + '». Prueba con MP3 o WAV.', 6000); }
  }
}

// Archivo de audio de una canción: el original si existe, o un WAV.
async function songFile(s) {
  await audioReady;
  let blob = s.audioBlob;
  if (!blob && audioDB) blob = (await idbRun(audioDB, 'audio', 'readonly', st => st.get(s.id)).catch(() => null))?.blob;
  if (!blob && !s.buffer) blob = await cloudAudio(s.id);
  if (!blob && s.buffer && !s.approx) blob = await bufferToWAV(s.buffer);
  if (!blob) { toast('⚠️ «' + s.name + '» no tiene audio guardado'); return null; }
  const ext = /wav/.test(blob.type) ? 'wav' : /ogg/.test(blob.type) ? 'ogg' : /flac/.test(blob.type) ? 'flac' : /mp4|m4a|aac/.test(blob.type) ? 'm4a' : 'mp3';
  return new File([blob], (s.name || 'cancion').replace(/[\\/:*?"<>|]/g, '_') + '.' + ext, { type: blob.type || 'audio/mpeg' });
}
async function shareSong(s) {
  const file = await songFile(s); if (!file) return;
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: s.name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  triggerDownload(file, file.name);
  toast('⬇️ Archivo descargado, listo para compartir');
}
function reuseSong(s) {
  S.cover = null;
  const o = s.opts || {}, set = (id, v) => { if (v != null) $(id).value = v; };
  switchTab('t', 'compose'); document.querySelector('.st-tabs .tab').classList.add('on');
  if (S.createMode !== 'advanced') setCreateMode('advanced');
  set('songPrompt', s.prompt || ''); set('songLyrics', s.lyrics || ''); set('songName', s.name);
  set('orchStyle', o.orch || s.orchStyle); set('bpmInput', s.bpm); set('keyInput', s.key); set('optExclude', o.exclude || '');
  if (!$('orchStyle').value) $('orchStyle').value = 'auto';
  if (!$('keyInput').value) $('keyInput').selectedIndex = 0;
  markSeg('optGender', o.gender ?? 'male'); markSeg('optMax', o.max ? '1' : '');
  [['songDur', o.duration], ['optWeird', o.weird == null ? null : o.weird * 100], ['optStyleW', o.styleWeight == null ? null : o.styleWeight * 100]]
    .forEach(([id, v]) => { resetOpt(id); if (v != null) { $(id).value = Math.round(v); if ('auto' in $(id).dataset) $(id).dataset.auto = '0'; } });
  setLM(s.instrumental ? 'none' : 'manual'); lyCount($('songLyrics')); updateFusionBar();
  nav('generate'); studioView('create');
  toast('♻️ Ajustes de «' + s.name + '» cargados');
}
async function renameSong(s) {
  const n = await askText('Cambiar nombre', s.name); if (!n) return;
  s.name = n; saveMeta(s); refreshUI();
  if (S.songs[S.currentIdx] === s) $('ptName').textContent = n;
}
async function mixSong(s) {
  if (!await loadSongAudio(s) || !s.buffer) { toast('⚠️ «' + s.name + '» no tiene audio para mezclar'); return; }
  if (S.songs[S.currentIdx] !== s) {
    playRequest++; stopPlayback(); updatePP();
    S.currentIdx = S.songs.indexOf(s); S.buffer = s.buffer; S.duration = s.buffer.duration;
    updatePlayerUI(s); updateCards();
  }
  nav('mixer');
}

// ── Menú de cada canción ──
const SONG_ACTIONS = {
  cover: ['fa-compact-disc', 'Cover: cambiar letra o estilo', s => startCover(s)],
  replace: ['fa-eraser', 'Rehacer un tramo', s => openReplace(s)],
  extend: ['fa-arrow-right-long', 'Alargar', s => openExtend(s)],
  edit: ['fa-scissors', 'Cortar, fundir y velocidad', s => openEditor(s)],
  details: ['fa-align-left', 'Letra y detalles', s => showDetails(s)],
  reuse: ['fa-recycle', 'Reutilizar ajustes', s => reuseSong(s)],
  ref: ['fa-fingerprint', 'Usar como referencia', async s => { const f = await songFile(s); if (f) { nav('generate'); setCreateMode('advanced'); studioView('create'); $('dropZone').closest('details').open = true; analyzeRef(f); } }],
  sing: ['fa-microphone', 'Cantar con mi voz', s => openSing(s)],
  mix: ['fa-sliders', 'Mezclar', s => mixSong(s)],
  master: ['fa-gauge-high', 'Masterizar', async s => { const f = await songFile(s); if (f) { nav('master'); masterLoadFile(f); } }],
  karaoke: ['fa-closed-captioning', 'Hacer karaoke', s => openKaraoke(s)],
  rename: ['fa-pen', 'Cambiar nombre', s => renameSong(s)],
  move: ['fa-folder', 'Mover a otro espacio', s => openMove(s)],
  save: ['fa-floppy-disk', 'Guardar audio', s => saveSong(S.songs.indexOf(s))],
  share: ['fa-share', 'Compartir', s => shareSong(s)],
  download: ['fa-download', 'Descargar', s => exportSong(S.songs.indexOf(s))],
  trash: ['fa-trash', 'Enviar a la papelera', s => trashSong(s.id)],
};
function popMenu(anchor, items) { // items: [icono, texto, función]
  const m = $('songMenu');
  m.innerHTML = items.map(([icon, txt], i) => `<button role="menuitem" data-i="${i}"><i class="fas ${icon}"></i> <span>${esc(txt)}</span></button>`).join('');
  m._items = items; m._from = anchor; m.classList.add('on');
  const r = anchor.getBoundingClientRect(), h = m.offsetHeight, w = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  m.style.top = Math.max(8, r.bottom + h + 8 > innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px';
  m.querySelector('button')?.focus({ preventScroll: true });
}
function closeMenu(refocus) {
  const m = $('songMenu'); if (!m?.classList.contains('on')) return;
  m.classList.remove('on'); if (refocus) m._from?.focus?.();
}
function openSongMenu(s, anchor) { popMenu(anchor, Object.values(SONG_ACTIONS).map(([i, t, f]) => [i, t, () => f(s)])); S.menuAt = anchor; }
function openMove(s) {
  const to = [{ id: '', name: 'Mi espacio' }, ...workspaces()].filter(w => w.id !== wsOf(s));
  if (!to.length) { toast('📁 Crea antes otro espacio con «Nuevo espacio»'); return; }
  popMenu(S.menuAt, to.map(w => ['fa-folder', w.name, () => { s.ws = w.id; saveMeta(s); renderStudio(); toast('📁 Movida a «' + w.name + '»'); }]));
}
function showDetails(s) {
  $('dtName').textContent = s.name;
  $('dtMeta').textContent = [s.genre, modelName(s), s.bpm && s.bpm + ' BPM', s.key, fmtT(s.duration)].filter(x => x && x !== '—').join(' · ');
  $('dtPrompt').textContent = s.prompt || 'Sin descripción';
  $('dtLyrics').textContent = s.lyrics || (s.instrumental ? 'Instrumental, sin letra' : 'Sin letra');
  $('detailsModal').classList.add('on');
}

// ════════════════════════════════════════════
// ESPACIOS DE TRABAJO
// ════════════════════════════════════════════
const workspaces = () => store.get('pr_ws', []);
const wsOf = s => workspaces().some(w => w.id === s.ws) ? s.ws : '';
function setWs(id) {
  store.set('pr_ws_cur', id); renderWs();
  if (id !== '*') $('songWs').value = id; // lo nuevo se guarda donde se está mirando
  renderStudio();
}
async function newWs() {
  const name = await askText('Nombre del espacio', '', 'Crear'); if (!name) return;
  const w = { id: 'w' + Date.now(), name: name.slice(0, 40) };
  store.set('pr_ws', [...workspaces(), w]); setWs(w.id);
}
async function deleteWs() {
  const cur = store.get('pr_ws_cur', '*'), w = workspaces().find(x => x.id === cur); if (!w) return;
  if (!await ask('¿Borrar el espacio «' + w.name + '»?', { text: 'Sus canciones pasan a «Mi espacio».', ok: 'Borrar', danger: true })) return;
  store.set('pr_ws', workspaces().filter(x => x !== w && x.id !== w.id)); setWs('*');
}
function renderWs() {
  const list = [{ id: '', name: 'Mi espacio' }, ...workspaces()], keep = $('songWs').value;
  const opts = list.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
  $('wsView').innerHTML = '<option value="*">Todas las canciones</option>' + opts;
  $('songWs').innerHTML = opts;
  let cur = store.get('pr_ws_cur', '*');
  if (cur !== '*' && !list.some(w => w.id === cur)) cur = '*';
  $('wsView').value = cur;
  $('songWs').value = list.some(w => w.id === keep) ? keep : '';
  $('wsDel').style.display = cur && cur !== '*' ? '' : 'none';
}

// ════════════════════════════════════════════
// LISTA DE CANCIONES
// ════════════════════════════════════════════
function studioView(v) { // en pantallas estrechas se ve un panel cada vez
  $('page-generate').dataset.view = v;
  document.querySelectorAll('.st-switch button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
}
function setLayout(v) { store.set('pr_layout', v); markSeg('stLayout', v); renderStudio(); }

function modelName(s) {
  if (s.source === 'upload') return 'Subida';
  if (s.source === 'master') return 'Máster';
  if (s.source === 'edit') return 'Editada';
  const m = s.model?.match(/^chirp-v(\d+)(?:-(\d+))?(?:-(\w+))?$/);
  if (m) return 'V' + m[1] + (m[2] ? '.' + m[2] : '') + (m[3] ? ' ' + m[3] : '');
  return s.source === 'suno' ? 'Suno' : 'Local';
}
function dayName(s) {
  const d = new Date(s.createdAt || s.id), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (isNaN(days)) return 'Sin fecha';
  return days <= 0 ? 'Hoy' : days === 1 ? 'Ayer' : d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
}
function visibleSongs() {
  const q = val('stQ').toLowerCase(), f = $('stFilter').value, ws = $('wsView').value, sort = $('stSort').value;
  const ok = { like: s => s.vote === 1, suno: s => s.source === 'suno', lyrics: s => !!s.lyrics, upload: s => s.source === 'upload' }[f];
  const list = (S.inTrash ? S.trash : S.songs).filter(s => (S.inTrash || ws === '*' || wsOf(s) === ws) && (!ok || ok(s)) &&
    (!q || [s.name, s.genre, s.prompt, s.lyrics].join(' ').toLowerCase().includes(q)));
  return sort === 'name' ? list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es'))
    : list.sort((a, b) => sort === 'old' ? a.id - b.id : b.id - a.id);
}
function rowHTML(s) {
  const cur = S.songs[S.currentIdx] === s, noAudio = audioListReady && !audioSizes.has(s.id) && !s.buffer && !s.audioBlob && !cloudHas(s.id, 'audio');
  const acts = S.inTrash
    ? '<button class="st-chip" data-act="restore"><i class="fas fa-rotate-left"></i> Recuperar</button><button class="st-chip danger" data-act="purge">Eliminar para siempre</button>'
    : `<span class="st-tag">${esc(s.genre || 'Pop')}${s.bpm ? ' · ' + s.bpm + ' BPM' : ''}</span>${voteHTML(s)}<button class="st-chip sm" data-act="cover"><i class="fas fa-compact-disc"></i> Cover</button><button class="st-chip sm" data-act="share"><i class="fas fa-share"></i> Compartir</button>`;
  return `<article class="st-row ${cur ? 'cur' : ''}" data-id="${s.id}">
    <button class="st-art" data-act="${S.inTrash ? '' : 'play'}" ${S.inTrash ? 'disabled' : ''} aria-label="${cur && S.playing ? 'Pausar' : 'Reproducir'} ${esc(s.name)}"><canvas width="96" height="96"></canvas>
      <span class="st-play"><i class="fas fa-${cur && S.playing ? 'pause' : 'play'}"></i></span><span class="st-dur">${fmtT(s.duration)}</span></button>
    <div class="st-info">
      <div class="st-name"><b>${esc(s.name || 'Sin título')}</b> <em>${esc(modelName(s))}</em>${s.voiceOf ? '<em title="Cantada con la voz «' + esc(s.voiceOf) + '»">mi voz</em>' : ''}${JOB_TAGS[s.job] ? '<em>' + JOB_TAGS[s.job] + '</em>' : ''}${noAudio ? '<em class="warn" title="El audio de esta canción no está guardado en este navegador">sin audio</em>' : ''}</div>
      <div class="st-desc">${esc(s.prompt || s.lyrics?.replace(/\s+/g, ' ') || '')}</div>
      <div class="st-acts">${acts}</div>
    </div>
    ${S.inTrash ? '' : '<button class="st-ic" data-act="menu" title="Más acciones" aria-label="Más acciones" aria-haspopup="menu"><i class="fas fa-ellipsis"></i></button>'}
  </article>`;
}
function renderStudio() {
  const box = $('stList'); if (!box || !S.ready) return;
  const list = visibleSongs(), grid = store.get('pr_layout', 'list') === 'grid', byDate = $('stSort').value !== 'name' && !S.inTrash;
  let html = '', day = null;
  if (S.inTrash) html += `<div class="st-day">Papelera${S.trash.length ? ' <button class="st-link" data-act="empty">Vaciar</button>' : ''}</div>`;
  if (S.generating && !S.inTrash) html += `<div class="st-row wait"><span class="st-art"><i class="fas fa-circle-notch fa-spin"></i></span><div class="st-info"><div class="st-name"><b>${esc(S.generating)}</b></div><div class="st-desc">Creando tu canción…</div></div></div>`;
  if (!S.generating && !S.inTrash) html += pendingHTML();
  if (S.singing && !S.inTrash) html += `<div class="st-row wait"><span class="st-art"><i class="fas fa-circle-notch fa-spin"></i></span><div class="st-info"><div class="st-name"><b>${esc(S.singing.name)}</b></div><div class="st-desc" id="singState" role="status">${esc(S.singing.text)}</div><div class="st-acts"><button class="st-chip sm" onclick="cancelSing()">Cancelar</button></div></div></div>`;
  for (const s of list) {
    if (byDate && dayName(s) !== day) html += `<div class="st-day">${day = dayName(s)}</div>`;
    html += rowHTML(s);
  }
  if (!list.length && !S.generating && !S.singing) {
    html += `<div class="empty"><i class="fas fa-${S.inTrash ? 'trash' : 'music'}"></i><p>${S.inTrash ? 'La papelera está vacía'
      : S.songs.length ? 'Ninguna canción coincide con lo que buscas' : 'Aquí aparecerán tus canciones. Describe una y pulsa «Crear».'}</p></div>`;
  }
  box.className = 'st-list' + (grid ? ' grid-v' : '');
  box.innerHTML = html;
  box.querySelectorAll('article').forEach(a => { const s = songById(+a.dataset.id); drawArt(a.querySelector('canvas'), s.artSeed || s.id % 9999); });
}
function syncPlayIcon() {
  const i = document.querySelector('#stList .cur .st-play');
  if (i) i.innerHTML = '<i class="fas fa-' + (S.playing ? 'pause' : 'play') + '"></i>';
}
function songAction(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'empty') return purgeSongs([...S.trash]);
  if (act === 'recover') return recoverSuno(b.closest('[data-work]').dataset.work);
  if (act === 'forget') return forgetSuno(b.closest('[data-work]').dataset.work);
  const s = songById(+b.closest('[data-id]').dataset.id); if (!s) return;
  const i = S.songs.indexOf(s);
  if (act === 'play') { if (i === S.currentIdx && (S.buffer || S._externalAudio)) togglePlay(); else playSong(i); }
  else if (act === 'like') voteSong(s.id, 1);
  else if (act === 'dislike') voteSong(s.id, -1);
  else if (act === 'cover') startCover(s);
  else if (act === 'share') shareSong(s);
  else if (act === 'restore') restoreSong(s.id);
  else if (act === 'purge') purgeSongs([s]);
  else if (act === 'menu') { e.stopPropagation(); openSongMenu(s, b); }
}

// ── Volumen ──
const volume = () => S.muted ? 0 : $('volSl').value / 100;
function setVolume() {
  S.muted = false; applyVolume();
}
function toggleMute() { S.muted = !S.muted; applyVolume(); }
function applyVolume() {
  if (S.gain) S.gain.gain.value = volume();
  if (S._externalAudio) S._externalAudio.volume = volume();
  $('muteBtn').innerHTML = '<i class="fas fa-volume-' + (volume() ? 'high' : 'xmark') + '"></i>';
}

document.addEventListener('DOMContentLoaded', () => {
  const pop = document.createElement('div');
  pop.innerHTML = `<div class="st-menu" id="songMenu" role="menu"></div>
  <div class="modal-bg" id="detailsModal"><div class="modal" style="max-width:560px" role="dialog" aria-modal="true" aria-labelledby="dtName">
    <div class="modal-title" id="dtName"></div><div class="modal-sub" id="dtMeta"></div>
    <div class="lbl">Descripción</div><div class="st-text" id="dtPrompt"></div>
    <div class="lbl">Letra</div><div class="st-text" id="dtLyrics"></div>
    <button class="btn" id="dtClose">Cerrar</button></div></div>`;
  document.body.append(...pop.children);
  S.ready = true;

  const saved = store.get('pr_model', '');
  if ([...$('sunoModel').options].some(o => o.value === saved)) $('sunoModel').value = saved;
  toggleSidebar(!!store.get('pr_mini', false));
  markSeg('stLayout', store.get('pr_layout', 'list'));
  renderWs();
  const ws = $('wsView').value; if (ws !== '*') $('songWs').value = ws;
  setCreateMode(store.get('pr_mode', 'advanced') === 'simple' ? 'simple' : 'advanced');
  syncTheme(); renderStudio();

  $('stList').addEventListener('click', songAction);
  $('ptVotes').addEventListener('click', songAction);
  $('orchStyle').addEventListener('change', e => { e.target.dataset.hand = e.target.value; syncCreate(); });
  $('stCreate').addEventListener('input', e => { if (e.target.type !== 'range') syncCreate(); });
  $('songMenu').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation(); const run = $('songMenu')._items[b.dataset.i][2]; closeMenu(); run();
  });
  const closeDetails = () => $('detailsModal').classList.remove('on');
  $('dtClose').addEventListener('click', closeDetails);
  $('detailsModal').addEventListener('click', e => { if (e.target.id === 'detailsModal') closeDetails(); });
  document.addEventListener('click', () => closeMenu());
  addEventListener('resize', () => closeMenu());
  $('stList').addEventListener('scroll', () => closeMenu());
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeMenu(true); closeDetails(); }
    const m = $('songMenu');
    if (m.classList.contains('on') && /^Arrow(Up|Down)$/.test(e.key)) {
      e.preventDefault(); const b = [...m.children];
      b[(b.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus();
    }
  });
});
