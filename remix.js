'use strict';
// Rehacer canciones con Suno: cover (otra letra, estilo o voz), rehacer un tramo y alargar.
// Usa $, store y toast de studio.js e index.html, y los pedidos de suno-audio.js.
//   https://udioapi.pro/docs/v2-upload-cover
//   https://udioapi.pro/docs/v2-replace-section
//   https://udioapi.pro/docs/v2-extend

const JOB_TAGS = { cover: 'cover', replace: 'corregida', extend: 'alargada' };
const COVER_MAX_SEC = 480;
const REPLACE_COST = 5, REPLACE_MIN = 10, REPLACE_MAX = 480;
// El audio que se escucha es el mismo que Suno tiene guardado
const fromSuno = s => !!s.workId && !s.voiceOf;

// ════════════════════════════════════════════
// PEDIDOS
// ════════════════════════════════════════════
// Avisa y devuelve false si ahora no se puede pedir nada a Suno.
function sunoFree() {
  if (!getAPIKey('suno')) { toast('🔑 Guarda primero tu clave de udioapi.pro'); nav('settings'); $('sunoKey').focus(); return false; }
  if ($('genBtn').disabled) { toast('⏳ Espera a que termine la canción que se está creando'); return false; }
  return true;
}
// prepare(log) devuelve { body, tmp }; base son los datos de la canción nueva, con su «job».
async function runSunoJob(path, base, prepare, onFirst) {
  if (!sunoFree()) return;
  const box = $('genLog'), log = msg => { box.innerHTML += '> ' + esc(msg) + '<br>'; box.scrollTop = box.scrollHeight; console.log('[SUNO]', msg); };
  nav('generate'); setCreateBusy(base.name);
  $('genProg').classList.add('on'); box.innerHTML = '';
  let ok = false, tmp = null;
  try {
    const ready = await prepare(log); tmp = ready.tmp;
    log('📡 Enviando a Suno...');
    const workId = await submitSuno(path, ready.body, log);
    sunoPending.add(workId, base, tmp); tmp = null; // desde aquí está pagada
    log('⏳ WorkId: ' + workId);
    let tracks;
    try { tracks = await waitSuno(workId, log, 10, base.job); }
    catch (e) { if (e.failed) sunoPending.remove(workId); throw e; }
    await deliverSuno(workId, tracks, base, log, (song, saving) => {
      setTimeout(() => playSong(S.songs.indexOf(song)), 300);
      onFirst?.(song, saving);
    });
    ok = true;
  } catch (e) {
    console.error('Suno:', e);
    const msg = e.message === 'SIN_CREDITOS' ? 'No te quedan créditos en udioapi.pro para esto' : e.message;
    log('⚠️ ' + msg); toast('⚠️ ' + msg, 9000);
  } finally {
    dropTempAudio(tmp);
    setCreateBusy(null); loadCredits();
    if (ok) setTimeout(() => { if (!$('genBtn').disabled) $('genProg').classList.remove('on'); }, 4000);
  }
}
// Cómo está ahora en udioapi.pro la versión que corresponde a esta canción.
async function sunoTrack(s) {
  const res = await fetch(sunoUrl(sunoStatusPath(s.workId, s.job)), { headers: { Authorization: 'Bearer ' + getAPIKey('suno') }, signal: AbortSignal.timeout(30000) });
  return readSunoFeed(await res.json()).tracks.find(t => t.i === s.track && t.done) || null;
}

// ════════════════════════════════════════════
// AUDIO EN UNA DIRECCIÓN PÚBLICA
// ════════════════════════════════════════════
async function audioAlive(url) {
  const ways = [url, ...(hasAudioProxy() ? ['/api/proxy?service=audio&path=' + encodeURIComponent(url)] : [])];
  for (const u of ways) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    try { if ((await fetch(u, { signal: ctl.signal })).ok) return true; } catch (e) { /* se prueba la siguiente */ }
    finally { clearTimeout(timer); ctl.abort(); } // basta con saber que responde
  }
  return false;
}
let storeReady = null; // ¿está activado el almacén de Vercel?
async function hasTempStore() {
  if (storeReady) return true;
  try { const r = await fetch('/api/audio'); storeReady = r.ok && !!(await r.json()).ready; } catch (e) { storeReady = false; }
  return storeReady;
}
const NO_STORE = 'Para hacer covers de esta canción falta activar el almacén de archivos en Vercel: Storage → Create Storage → Blob → Public, con la casilla «Add a read-write token», y volver a publicar';
// Devuelve { url, tmp }. tmp solo viene si se subió una copia, que después hay que borrar.
async function publicAudio(s, log) {
  if (fromSuno(s)) {
    const t = await sunoTrack(s).catch(() => null);
    for (const url of new Set([t?.url, s.audioUrl])) if (url && await audioAlive(url)) return { url, tmp: null };
    log('ℹ️ El enlace de Suno ya caducó: se sube la copia guardada');
  }
  if (!await hasTempStore()) throw new Error(NO_STORE);
  let file = await songFile(s);
  if (!file) throw new Error('«' + s.name + '» no tiene audio guardado');
  if (!/mpeg|mp3/.test(file.type) && file.size > 10e6) {
    log('🎚️ Pasando a MP3...');
    file = new Blob([await masterJob('mp3', await decode(file))], { type: 'audio/mpeg' });
  }
  log('☁️ Subiendo una copia temporal (' + (file.size / 1e6).toFixed(1) + ' MB)...');
  if (!window.PipoBlob) await masterLoadScript('lib/blob-client.min.js');
  const ext = /wav/.test(file.type) ? 'wav' : /ogg/.test(file.type) ? 'ogg' : /flac/.test(file.type) ? 'flac' : /mp4|m4a|aac/.test(file.type) ? 'm4a' : 'mp3';
  try {
    const { url } = await PipoBlob.upload('cover/cancion.' + ext, file, { access: 'public', handleUploadUrl: '/api/audio', contentType: /^audio\//.test(file.type) ? file.type : 'audio/mpeg' });
    return { url, tmp: url };
  } catch (e) { console.warn(e); throw new Error('No se pudo subir la copia temporal del audio. Prueba otra vez'); }
}
function dropTempAudio(url) { // si falla, caduca sola en un día
  if (url) fetch('/api/audio', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }).catch(() => {});
}

// ════════════════════════════════════════════
// COVER
// ════════════════════════════════════════════
function startCover(s) {
  if (!getAPIKey('suno')) { sunoFree(); return; }
  if ((s.duration || 0) > COVER_MAX_SEC) { toast('⚠️ Suno solo hace covers de canciones de hasta 8 minutos. Recórtala antes con «Cortar, fundir y velocidad»', 8000); return; }
  if (!SUNO_MODE) pickModel($('sunoModel').value);
  reuseSong(s);
  if (!s.bpm) $('bpmInput').value = 120;
  if (!s.opts) { markSeg('optGender', ''); $('orchStyle').value = 'auto'; } // audio subido: no se sabe quién canta ni el estilo, los toma Suno del original
  updateFusionBar();
  S.cover = { song: s, bpm: $('bpmInput').value, key: $('keyInput').value };
  $('cvName').textContent = s.name;
  resetOpt('cvSame');
  document.querySelector('#stCreate .st-scroll').scrollTop = 0;
  $('cvNote').textContent = s.lyrics ? 'Cambia lo que quieras de la letra y deja el resto igual.' : s.instrumental ? 'Cambia la descripción para darle otro estilo.'
    : 'Pega la letra completa con tus cambios. Lo que no esté escrito no se canta.';
  toast('🎤 Cover de «' + s.name + '»: cambia la letra y pulsa «Crear cover»', 5000);
  if (!fromSuno(s)) hasTempStore().then(ok => { if (!ok && S.cover?.song === s) $('cvNote').textContent = NO_STORE + '.'; });
}
function endCover() { S.cover = null; syncCreate(); }
function syncCover() {
  if (!$('cvBar')) return;
  const on = !!S.cover;
  $('cvBar').hidden = !on;
  $('stCreate').classList.toggle('covering', on);
  $('cvSameV').textContent = $('cvSame').dataset.auto === '1' ? 'Auto' : $('cvSame').value + '%';
}
// El texto de «prompt» es la letra exacta porque custom_mode va activado.
function coverBody(f, model, style, url, same) {
  const body = { upload_url: url, model, custom_mode: true, make_instrumental: f.instrumental, style_weight: f.styleWeight };
  if (!f.instrumental) body.prompt = f.lyrics.substring(0, 5000);
  if (style) body.style = style.substring(0, 1000);
  if (f.name) body.title = f.name.substring(0, 100);
  if (f.exclude) body.tags = f.exclude; // estilos a evitar
  if (f.gender) body.gender = f.gender;
  if (f.weird !== null) body.weirdness_constraint = f.weird;
  if (same !== null) body.audio_weight = same;
  if (f.max) body.max_mode = true;
  return body;
}
function createCover() {
  const { song, bpm, key } = S.cover, f = createForm();
  if (!sunoOn()) { toast('🎵 Elige arriba un modelo de Suno para hacer el cover'); return; }
  if (!f.instrumental && !hasLyrics(f)) { toast('✍️ Escribe la letra del cover, o elige «Sin letra»'); $('songLyrics').focus(); return; }
  f.name = f.name || song.name;
  // El ritmo y el tono salen del audio original; solo se mandan si los cambiaste
  f.sendBpm = $('bpmInput').value !== bpm; f.sendKey = f.key !== key;
  const model = $('sunoModel').value, style = buildSunoPrompt(f), same = $('cvSame').dataset.auto === '1' ? null : $('cvSame').value / 100;
  const base = { name: f.name, genre: f.orchKnown ? songGenre(f) : song.genre, orchStyle: f.orchStyle, bpm: f.sendBpm ? f.bpm : song.bpm, key: f.sendKey ? f.key : song.key,
    duration: song.duration, prompt: f.prompt, lyrics: f.lyrics, ...formMeta(f), model, job: 'cover', madeFrom: song.name };
  return runSunoJob('/api/v2/upload-cover/generate', base, async log => {
    log('🎤 Cover de «' + song.name + '»');
    const { url, tmp } = await publicAudio(song, log);
    return { body: coverBody(f, model, style, url, same), tmp };
  }, (fresh, saving) => { if (f.myVoice) saving.then(() => singWithMyVoice(fresh)); });
}

// ════════════════════════════════════════════
// REHACER UN TRAMO Y ALARGAR (las ventanas están en editor.js)
// ════════════════════════════════════════════
// Datos que hereda la canción nueva
function songBase(s, extra) {
  const { name, genre, orchStyle, bpm, key, duration, prompt, lyrics, ws, instrumental, opts, model } = s;
  return { name, genre, orchStyle, bpm, key, duration, prompt, lyrics, ws, instrumental, opts, model, madeFrom: name, ...extra };
}
function sectionError(a, b, total) {
  if (!(b > a)) return 'Marca en la onda el tramo que quieres rehacer.';
  if (b - a < REPLACE_MIN) return 'El tramo debe durar al menos 10 segundos.';
  if (b - a > Math.min(REPLACE_MAX, total / 2)) return 'El tramo puede ser como mucho la mitad de la canción.';
  return '';
}
function replaceBody(s, audioId, r) {
  const body = { origin_task_id: s.workId, audio_id: audioId, infill_start_s: +r.a.toFixed(2), infill_end_s: +r.b.toFixed(2),
    prompt: (r.note || 'Keep the same singer, melody, rhythm and arrangement').substring(0, 1000) };
  if (r.lyrics) body.lyrics = r.lyrics.substring(0, 5000);
  if (r.full && r.full !== (s.lyrics || '').trim()) body.full_lyrics = r.full.substring(0, 5000);
  return body;
}
function replaceSection(s, r) {
  return runSunoJob('/api/v2/replace-section', songBase(s, { name: s.name + ' (corregida)', lyrics: r.full || s.lyrics, job: 'replace' }), async log => {
    log('🩹 Rehaciendo de ' + fmtT(r.a) + ' a ' + fmtT(r.b));
    const id = s.audioId || (await sunoTrack(s))?.id;
    if (!id) throw new Error('udioapi.pro ya no tiene esta canción. Usa «Cover» para cambiar la letra');
    return { body: replaceBody(s, id, r) };
  });
}
// Sin letra nueva, Suno continúa desde el final con los ajustes originales.
function extendBody(s, r) {
  const body = { origin_task_id: s.workId, extend_audio_index: s.track || 0, custom_mode: !!r.lyrics };
  if (r.lyrics) {
    Object.assign(body, { prompt: r.lyrics.substring(0, 5000), title: (s.name + ' (larga)').substring(0, 80), extensionStartTime: +r.at.toFixed(2) });
    if (r.style) body.style = r.style.substring(0, 1000);
    if (s.opts?.exclude) body.tags = s.opts.exclude;
  }
  return body;
}
function extendSong(s, r) {
  return runSunoJob('/api/v2/extend', songBase(s, { name: s.name + ' (larga)', lyrics: [s.lyrics, r.lyrics].filter(Boolean).join('\n\n'), job: 'extend' }), async log => {
    log('➡️ Alargando «' + s.name + '»');
    return { body: extendBody(s, r) };
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const bar = document.createElement('div');
  bar.id = 'cvBar'; bar.hidden = true;
  bar.innerHTML = `<div class="cv-top"><span class="vc-av"><i class="fas fa-compact-disc"></i></span><div class="cv-t"><small>Cover de</small><b id="cvName"></b></div>
    <button class="st-ic" id="cvEnd" title="Dejar de hacer un cover" aria-label="Dejar de hacer un cover"><i class="fas fa-xmark"></i></button></div>
    <div class="opt-note" id="cvNote"></div>
    <div class="opt"><div class="opt-l">Parecido al original <button class="opt-r" id="cvSameReset" title="Restablecer" aria-label="Restablecer parecido"><i class="fas fa-rotate-left"></i></button></div>
      <input type="range" class="tick" id="cvSame" min="0" max="100" step="5" value="65" data-def="65" data-auto="1" aria-label="Parecido al original"><output class="opt-v" id="cvSameV">Auto</output></div>`;
  $('t-compose').prepend(bar);
  $('cvEnd').addEventListener('click', endCover);
  $('cvSame').addEventListener('input', e => touchOpt(e.target));
  $('cvSameReset').addEventListener('click', () => resetOpt('cvSame'));
  syncCreate();
});
