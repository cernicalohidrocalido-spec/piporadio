'use strict';
// «Cantar con mi voz»: separa la voz de una canción, la cambia por la voz clonada
// de la persona en ElevenLabs (la melodía y la letra no cambian) y vuelve a mezclar.
// Usa $, val, esc, store y markSeg de studio.js. Aquí arriba solo hay funciones;
// lo que necesita la página ya lista va en DOMContentLoaded.
// El navegador llama directo a ElevenLabs: el audio no cabe por api/proxy.js.
//   https://elevenlabs.io/docs/api-reference/music/separate-stems
//   https://elevenlabs.io/docs/api-reference/speech-to-speech/convert
//   https://elevenlabs.io/docs/api-reference/voices/ivc/create

const ELEVEN = 'https://api.elevenlabs.io';
const VOICE_MODEL = 'eleven_voice_changer_v2';
const VOICE_USD_MIN = 0.12;  // cambiador de voz por API, https://elevenlabs.io/pricing/api
const VOICE_MAX_SEC = 285;   // ElevenLabs acepta 5 minutos por envío
const isMyVoice = v => v.category !== 'premade';

// ════════════════════════════════════════════
// ELEVENLABS
// ════════════════════════════════════════════
function elevenError(status, text) {
  let d; try { d = JSON.parse(text).detail; } catch (e) { /* no es JSON */ }
  const code = [d?.status, d?.code, d?.type].filter(Boolean).join(' '), msg = typeof d === 'string' ? d : d?.message || '';
  const all = (code + ' ' + msg).toLowerCase();
  const err = m => Object.assign(new Error(m), { status, all });
  if (/quota|credit/.test(all)) return err('No te quedan créditos en ElevenLabs, o la clave llegó a su límite de créditos');
  if (/permission/.test(all)) {
    const p = all.match(/speech_to_speech|music_generation|voices_read|create_instant_voice_clone|voices_write/)?.[0];
    const name = { speech_to_speech: 'Voice Changer', music_generation: 'Música', voices_read: 'Voces (lectura)', voices_write: 'Voces (escritura)', create_instant_voice_clone: 'crear clones de voz' }[p];
    return err('A tu clave de ElevenLabs le falta un permiso' + (name ? ': ' + name : '') + (!name && msg ? ' (' + msg.slice(0, 120) + ')' : ''));
  }
  if (status === 401) return err('ElevenLabs no acepta la clave. Revísala en Ajustes');
  if (status === 429) return err('ElevenLabs está ocupado. Prueba en un minuto');
  return err('ElevenLabs respondió con un error ' + status + (msg ? ': ' + msg.slice(0, 160) : ''));
}
async function elevenCall(path, body) {
  const key = getAPIKey('eleven');
  if (!key) throw new Error('Falta tu clave de ElevenLabs. Pégala en Ajustes');
  for (let i = 0; ; i++) {
    let res;
    try { res = await fetch(ELEVEN + path, { method: body ? 'POST' : 'GET', headers: { 'xi-api-key': key }, body }); }
    catch (e) { throw new Error('No se pudo conectar con ElevenLabs. Revisa tu conexión'); }
    if (res.ok) return res;
    if (res.status === 429 && i < 2) { await sleep(5000 * (i + 1)); continue; } // solo se repite lo que no se cobró
    throw elevenError(res.status, await res.text().catch(() => ''));
  }
}
// MP3 a 192 kbps pide plan Creator; con planes menores se baja a 128.
async function elevenAudio(path, form) {
  const go = q => elevenCall(path + '?output_format=mp3_44100_' + q, form);
  try { return await go(192); }
  catch (e) { if (e.status < 500 && /output_format|192|tier|subscription/.test(e.all || '')) return go(128); throw e; }
}

// ── Lector de ZIP (ElevenLabs entrega las pistas en uno) ──
async function unzip(ab) {
  const v = new DataView(ab), files = [];
  let end = ab.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('ElevenLabs no devolvió las pistas separadas');
  for (let n = v.getUint16(end + 10, true), p = v.getUint32(end + 16, true); n--;) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(ab, p + 46, nameLen));
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    let data = ab.slice(from, from + size);
    if (method === 8) data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    if (data.byteLength) files.push({ name, data });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}
function isVocalStem(name) { return /voc|voz|voice/i.test(name) && !/no[_ -]?voc|non[_ -]?voc|without|instr|accomp|backing[_ -]?track/i.test(name); }

// ════════════════════════════════════════════
// AUDIO
// ════════════════════════════════════════════
function toMono(buf) {
  const n = buf.numberOfChannels, out = new Float32Array(buf.length);
  for (let c = 0; c < n; c++) { const d = buf.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / n; }
  return out;
}
// Volumen cada 5 ms.
function envelope(x, sr) {
  const hop = Math.round(sr / 200), out = new Float32Array(Math.floor(x.length / hop));
  for (let i = 0; i < out.length; i++) { let s = 0; for (let j = i * hop; j < (i + 1) * hop; j++) s += x[j] * x[j]; out[i] = Math.sqrt(s / hop); }
  return out;
}
// Trozos [inicio, fin) que se envían: sin el silencio de los extremos, que también
// se cobra, y cortados en el punto más callado si no caben en un solo envío.
function vocalSpans(env, maxSec = VOICE_MAX_SEC) {
  const R = 200, top = env.reduce((a, b) => Math.max(a, b), 0);
  if (top < 0.005) return [];
  let a = 0, b = env.length;
  while (env[a] < top * 0.03) a++;
  while (env[b - 1] < top * 0.03) b--;
  a = Math.max(0, a - R / 2); b = Math.min(env.length, b + R / 2);
  const spans = [], max = maxSec * R, win = 40; // ventana de 0,2 s
  while (b - a > max) {
    let cut = a + max, low = Infinity;
    for (let i = a + Math.floor(max * 0.7); i + win <= a + max; i += 10) {
      let s = 0; for (let j = i; j < i + win; j++) s += env[j];
      if (s <= low) { low = s; cut = i + win / 2; }
    }
    spans.push([a / R, cut / R]); a = cut;
  }
  spans.push([a / R, b / R]);
  return spans;
}
// Cuánto se retrasó la voz nueva respecto a la original, en segundos (máx. 0,25).
function findLag(orig, conv) {
  let best = 0, top = 0;
  const n = Math.min(orig.length, conv.length), mean = e => { let s = 0; for (let i = 0; i < n; i++) s += e[i]; return s / n; };
  const mo = mean(orig), mc = mean(conv);
  for (let lag = -50; lag <= 50; lag++) {
    let s = 0, so = 0, sc = 0;
    for (let i = Math.max(0, -lag); i < Math.min(n, n - lag); i++) { const o = orig[i] - mo, c = conv[i + lag] - mc; s += o * c; so += o * o; sc += c * c; }
    const r = s / (Math.sqrt(so * sc) || 1);
    if (r > top) { top = r; best = lag; }
  }
  return top > 0.5 ? best / 200 : 0; // si no se parecen, mejor no mover nada
}
// Volumen medio de las partes cantadas.
function sungLevel(env) {
  const gate = env.reduce((a, b) => Math.max(a, b), 0) * 0.1;
  let s = 0, n = 0; for (const e of env) if (e > gate) { s += e * e; n++; }
  return n ? Math.sqrt(s / n) : 0;
}
const decode = async blob => getCtx().decodeAudioData(await blob.arrayBuffer());

async function splitSong(file, say) {
  say('Separando la voz de la música…');
  const form = new FormData(); form.append('file', file, file.name);
  form.append('stem_variation_id', 'two_stems_v1');
  const files = await unzip(await (await elevenAudio('/v1/music/stem-separation', form)).arrayBuffer());
  const voc = files.filter(f => isVocalStem(f.name)), rest = files.filter(f => !isVocalStem(f.name));
  if (voc.length !== 1 || !rest.length) throw new Error('No reconozco las pistas que devolvió ElevenLabs: ' + files.map(f => f.name).join(', '));
  const [vocal, ...inst] = await Promise.all([...voc, ...rest].map(f => getCtx().decodeAudioData(f.data)));
  return { vocal, inst };
}
// Devuelve la voz nueva en piezas: { buffer, at (s), skip (s), gain }.
async function convertVocal(vocal, voiceId, octave, say) {
  const sr = vocal.sampleRate, mono = toMono(vocal), spans = vocalSpans(envelope(mono, sr)), parts = [];
  if (!spans.length) throw new Error('Esta canción no tiene voz que cambiar');
  for (const [i, [a, b]] of spans.entries()) {
    say('Cantando con tu voz' + (spans.length > 1 ? ' (' + (i + 1) + ' de ' + spans.length + ')' : '') + '…');
    const x = mono.subarray(Math.round(a * sr), Math.round(b * sr));
    const piece = getCtx().createBuffer(1, x.length, sr); piece.copyToChannel(x, 0);
    const form = new FormData();
    form.append('audio', await bufferToWAV(piece), 'voz.wav');
    form.append('model_id', VOICE_MODEL);
    form.append('voice_changer_mode', 'singing');
    if (octave) form.append('pitch_shift_semitones', String(octave));
    const buffer = await decode(await (await elevenAudio('/v1/speech-to-speech/' + encodeURIComponent(voiceId), form)).blob());
    const eo = envelope(x, sr), ec = envelope(toMono(buffer), sr), lag = findLag(eo, ec);
    if (Math.abs(buffer.duration - x.length / sr) > 0.5) console.warn('La voz nueva no dura lo mismo:', buffer.duration, x.length / sr);
    parts.push({ buffer, at: a + Math.max(0, -lag), skip: Math.max(0, lag), gain: Math.min(4, Math.max(0.25, sungLevel(eo) / (sungLevel(ec) || 1))) });
  }
  return parts;
}
async function mixVoice(inst, parts, volume) {
  const ctx = new OfflineAudioContext(2, Math.max(...inst.map(b => b.length)), inst[0].sampleRate);
  const add = (buffer, gain, at = 0, skip = 0) => {
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = buffer; g.gain.value = gain; s.connect(g).connect(ctx.destination); s.start(at, skip);
  };
  inst.forEach(b => add(b, 1));
  parts.forEach(p => add(p.buffer, p.gain * volume, p.at, p.skip));
  const out = await ctx.startRendering();
  let peak = 0;
  for (const c of [0, 1]) for (const v of out.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.98) for (const c of [0, 1]) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= 0.98 / peak; }
  return out;
}

// ════════════════════════════════════════════
// CANTAR CON MI VOZ
// ════════════════════════════════════════════
const myVoice = () => store.get('pr_voice', null);
const voiceCost = s => '$' + (VOICE_USD_MIN * (s.duration || 180) / 60).toFixed(2);
// Lo último que se pagó, para cambiar el volumen o de voz sin volver a pagar lo ya hecho.
let voiceCache = null;

async function singWithMyVoice(song, { volume = 1, octave = 0 } = {}) {
  const voice = myVoice();
  if (S.singing) { toast('⏳ Espera a que termine «' + S.singing.name + '»'); return; }
  if (!getAPIKey('eleven') || !voice) { toast('🎤 Elige primero la voz con la que quieres cantar'); nav('voiceseed'); return; }
  const say = text => { S.singing = { name: song.name + ' (mi voz)', text }; renderStudio(); };
  say('Preparando la canción…');
  try {
    if (voiceCache?.id !== song.id) {
      const file = await songFile(song); if (!file) return;
      voiceCache = { id: song.id, takes: {}, ...await splitSong(file, say) };
    }
    const c = voiceCache, take = voice.id + octave;
    c.takes[take] = c.takes[take] || await convertVocal(c.vocal, voice.id, octave, say);
    say('Mezclando…');
    const buffer = await mixVoice(c.inst, c.takes[take], volume);
    const { audioUrl, blobUrl, audioBlob, stems, stemBuffers, vote, trashed, approx, sunoClipId, ...rest } = song;
    const fresh = { ...rest, id: Date.now(), name: song.name + ' (mi voz)', createdAt: new Date().toISOString(), buffer,
      duration: Math.round(buffer.duration), voiceOf: voice.name,
      // En MP3 ocupa unas cinco veces menos; si falla, saveDB guarda un WAV.
      audioBlob: await masterJob('mp3', buffer).then(p => new Blob(p, { type: 'audio/mpeg' })).catch(e => { console.warn('MP3:', e); return null; }) };
    addSong(fresh);
    await saveAndTell(fresh, '🎤 «' + fresh.name + '» está lista');
  } catch (e) {
    console.error('Cantar con mi voz:', e);
    toast('⚠️ ' + e.message, 9000);
  } finally { S.singing = null; renderStudio(); }
}

function openSing(song) {
  if (song.instrumental) { toast('🎸 «' + song.name + '» es instrumental: no hay voz que cambiar'); return; }
  const v = myVoice();
  if (!getAPIKey('eleven') || !v) { toast('🎤 Elige primero la voz con la que quieres cantar'); nav('voiceseed'); return; }
  $('singModal')._song = song;
  $('singName').textContent = song.name;
  $('singVoice').textContent = v.name;
  const paid = voiceCache?.id === song.id;
  $('singCost').textContent = paid
    ? 'La voz ya está separada. Si solo cambias el volumen, no se gasta nada más.'
    : 'Cambiar la voz cuesta hasta ' + voiceCost(song) + ' de tu saldo de ElevenLabs. Separar la voz de la música se cobra aparte.';
  $('singModal').classList.add('on');
  $('singGo').focus();
}

// ── Elegir o crear la voz ──
function renderVoices() {
  const list = window._elevenVoices || [], cur = myVoice(), sel = $('myVoiceSel');
  const group = (label, vs) => vs.length ? `<optgroup label="${label}">` + vs.map(v => `<option value="${esc(v.voice_id)}">${esc(v.name)}</option>`).join('') + '</optgroup>' : '';
  sel.innerHTML = '<option value="">Elige una voz</option>' + group('Mis voces', list.filter(isMyVoice)) + group('Voces de ElevenLabs', list.filter(v => !isMyVoice(v)));
  if (cur && !list.some(v => v.voice_id === cur.id)) sel.add(new Option(cur.name, cur.id));
  sel.value = cur?.id || '';
  $('myVoiceNote').textContent = cur ? 'Tus canciones se cantarán con «' + cur.name + '».'
    : !getAPIKey('eleven') ? 'Guarda primero tu clave de ElevenLabs en Ajustes.'
    : list.length && !list.some(isMyVoice) ? 'Tu cuenta aún no tiene una voz clonada. Créala aquí abajo.' : 'Aún no has elegido una voz.';
}
function pickVoice(id) {
  const v = (window._elevenVoices || []).find(x => x.voice_id === id);
  store.set('pr_voice', v ? { id: v.voice_id, name: v.name } : null);
  if (!v) markSeg('optVoice', '');
  renderVoices(); syncCreate();
}
async function loadVoices(quiet) {
  if (!getAPIKey('eleven')) { renderVoices(); if (!quiet) { toast('🔑 Guarda primero tu clave de ElevenLabs'); nav('settings'); $('elevenKey').focus(); } return; }
  try {
    window._elevenVoices = (await (await elevenCall('/v1/voices')).json()).voices || [];
    const mine = window._elevenVoices.filter(v => v.category === 'cloned' || v.category === 'professional');
    if (!myVoice() && mine.length === 1) return pickVoice(mine[0].voice_id); // solo hay una: es esa
  } catch (e) { if (!quiet) toast('⚠️ ' + e.message, 7000); }
  renderVoices();
}
async function createClone() {
  const name = val('cloneName'), files = [...$('cloneFiles').files], btn = $('cloneBtn');
  if (!files.length && vsRecBlob) files.push(new File([vsRecBlob], 'muestra.webm', { type: 'audio/webm' }));
  if (!getAPIKey('eleven')) { toast('🔑 Guarda primero tu clave de ElevenLabs'); nav('settings'); return; }
  if (!files.length) { toast('🎙️ Graba tu voz o elige un audio donde cantes tú solo'); return; }
  if (!name) { toast('✍️ Ponle un nombre a tu voz'); $('cloneName').focus(); return; }
  if (!$('cloneOk').checked) { toast('☑️ Confirma que la voz es tuya'); $('cloneOk').focus(); return; }
  btn.disabled = true;
  try {
    await addClone(name, files);
    $('cloneName').value = ''; $('cloneFiles').value = ''; $('cloneOk').checked = false;
  } catch (e) { toast('⚠️ ' + e.message, 9000); }
  btn.disabled = false;
}
async function addClone(name, files, clean) {
  const form = new FormData(); form.append('name', name);
  if (clean) form.append('remove_background_noise', 'true');
  for (let f of files) {
    if (f.size > 10e6) { // un WAV largo pesa demasiado para subirlo: se pasa a MP3
      try { f = new File(await masterJob('mp3', await decode(f)), 'voz.mp3', { type: 'audio/mpeg' }); }
      catch (e) { console.warn('No se pudo reducir el audio:', e); }
    }
    form.append('files', f, f.name);
  }
  const r = await (await elevenCall('/v1/voices/add', form)).json();
  (window._elevenVoices = window._elevenVoices || []).push({ voice_id: r.voice_id, name, category: 'cloned' });
  pickVoice(r.voice_id);
  toast(r.requires_verification ? '⚠️ Voz creada, pero ElevenLabs pide verificarla en su página antes de usarla' : '✅ Voz «' + name + '» creada y elegida', 7000);
}

// ════════════════════════════════════════════
// MI VOZ EN LA PANTALLA DE CREACIÓN
// ════════════════════════════════════════════
const VC_MAX = 180; // segundos; ElevenLabs recomienda 1 o 2 minutos
let vcTake = null;  // audios aún sin convertir en voz
let vcMic = null;   // grabación en marcha

function syncVoice() {
  const v = myVoice(), on = $('optVoice').dataset.v === '1' && !!v, key = !!getAPIKey('eleven');
  $('vcOn').hidden = !on;
  if (on) $('vcVoice').textContent = v.name;
  $('vcRec').hidden = !vcMic;
  $('vcDraft').hidden = !vcTake;
  $('vcKey').hidden = key;
  $('vcNote').textContent = !key ? 'Para cantar con tu voz falta tu clave de ElevenLabs.'
    : vcMic ? 'Canta tú solo, sin música. Con 1 o 2 minutos queda mejor.'
    : vcTake ? 'ElevenLabs creará una voz con este audio. Solo hace falta una vez.'
    : !on ? 'Añade tu voz para que cante esta canción.'
    : !sunoOn() ? 'Tu voz solo se usa con Suno. Ahora está elegida la síntesis local.'
    : S.lyricsMode === 'none' ? 'Esta canción es instrumental, así que no usará tu voz.'
    : 'Cuando Suno termine, ElevenLabs hará una copia cantada con esta voz. Gasta saldo de ElevenLabs.';
}
function vcUse(on) { markSeg('optVoice', on ? '1' : ''); syncCreate(); }
function vcRemove() { vcUse(false); }
function vcSetTake(files, label) {
  if (vcTake) URL.revokeObjectURL(vcTake.url);
  vcTake = files && { files, url: URL.createObjectURL(files[0]) };
  if (vcTake) {
    $('vcFile').textContent = label; $('vcPlay').src = vcTake.url;
    $('vcName').value = $('vcName').value || 'Mi voz'; $('vcClean').checked = false; $('vcOk').checked = false;
  } else { $('vcPlay').removeAttribute('src'); $('vcPlay').load(); $('vcName').value = ''; }
  syncVoice();
}
function vcDiscard() { vcSetTake(null); }
function vcUpload(input) {
  const files = [...input.files]; input.value = '';
  if (!files.length) return;
  vcStop(true);
  vcSetTake(files, files[0].name + (files.length > 1 ? ' y ' + (files.length - 1) + ' más' : ''));
}
async function vcRecord() {
  if (vcMic) return vcStop();
  let stream;
  // Sin filtros del navegador: están pensados para llamadas y estropean el canto.
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (e) { toast(e.name === 'NotAllowedError' ? '⚠️ Permite usar el micrófono en el candado de la barra de direcciones' : '⚠️ No se encontró un micrófono', 7000); return; }
  if (vcMic) { stream.getTracks().forEach(t => t.stop()); return; } // doble clic
  vcSetTake(null);
  const rec = new MediaRecorder(stream), chunks = [], t0 = Date.now(), an = getCtx().createAnalyser(), data = new Float32Array(8192);
  const src = getCtx().createMediaStreamSource(stream); src.connect(an); an.fftSize = 8192; // 170 ms: cubre todo lo que suena entre dos lecturas
  const mic = vcMic = { rec };
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const tick = setInterval(() => {
    const sec = (Date.now() - t0) / 1000;
    an.getFloatTimeDomainData(data);
    $('vcTime').textContent = fmtT(sec);
    $('vcLevel').style.width = Math.min(100, Math.max(...data.map(Math.abs)) * 130) + '%';
    if (sec >= VC_MAX) vcStop();
  }, 100);
  rec.onstop = () => {
    clearInterval(tick); src.disconnect(); stream.getTracks().forEach(t => t.stop());
    const sec = Math.round((Date.now() - t0) / 1000), type = rec.mimeType || 'audio/webm';
    if (vcMic === mic) vcMic = null;
    if (mic.drop) return syncVoice();
    vcSetTake([new File(chunks, 'grabacion.' + (/mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm'), { type })], 'Grabación de ' + fmtT(sec));
    if (sec < 30) toast('🎙️ La grabación es corta. Con 1 o 2 minutos tu voz se parecerá más', 6000);
  };
  rec.start(500);
  $('vcTime').textContent = '0:00';
  syncVoice();
}
function vcStop(drop) {
  if (!vcMic) return;
  vcMic.drop = drop === true;
  if (vcMic.rec.state !== 'inactive') vcMic.rec.stop();
}
function vcPick(e) {
  e.stopPropagation(); // el clic cerraría el menú que abre
  const at = e.currentTarget;
  if (!getAPIKey('eleven')) { toast('🔑 Guarda primero tu clave de ElevenLabs'); return; }
  const list = (window._elevenVoices || []).filter(isMyVoice), cur = myVoice();
  if (cur && !list.some(v => v.voice_id === cur.id)) list.unshift({ voice_id: cur.id, name: cur.name });
  popMenu(at, [...list.map(v => ['fa-microphone-lines', v.name, () => { if (v.voice_id !== cur?.id) pickVoice(v.voice_id); vcUse(true); }]),
    ['fa-gear', list.length ? 'Administrar voces' : 'Aún no tienes voces. Abrir Voice Seed', () => nav('voiceseed')]]);
}
async function vcCreate() {
  const name = val('vcName'), take = vcTake, btn = $('vcGo'), label = btn.innerHTML;
  if (!getAPIKey('eleven')) { toast('🔑 Guarda primero tu clave de ElevenLabs. Tu audio seguirá aquí si no recargas la página', 7000); nav('settings'); $('elevenKey').focus(); return; }
  if (!name) { toast('✍️ Ponle un nombre a tu voz'); $('vcName').focus(); return; }
  if (!$('vcOk').checked) { toast('☑️ Confirma que la voz es tuya'); $('vcOk').focus(); return; }
  btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Creando tu voz…';
  try {
    await addClone(name, take.files, $('vcClean').checked);
    if (vcTake === take) vcSetTake(null);
    vcUse(true);
  } catch (e) { toast('⚠️ ' + e.message, 9000); }
  btn.disabled = false; btn.innerHTML = label;
}

// Interruptor de la pantalla de creación
function setAutoVoice(btn) {
  if (btn.dataset.v && (!getAPIKey('eleven') || !myVoice())) { toast('🎤 Elige primero la voz con la que quieres cantar'); nav('voiceseed'); return; }
  setSeg(btn);
}

document.addEventListener('DOMContentLoaded', () => {
  const pop = document.createElement('div');
  pop.innerHTML = `<div class="modal-bg" id="singModal"><div class="modal" style="max-width:460px" role="dialog" aria-modal="true" aria-labelledby="singTitle">
    <div class="modal-title" id="singTitle">Cantar con mi voz</div><div class="modal-sub" id="singName"></div>
    <div class="opt"><div class="opt-l">Voz</div><span id="singVoice" style="margin-left:auto;font-weight:600"></span><button class="st-chip sm" id="singOther" style="margin-left:0">Cambiar</button></div>
    <div class="opt"><label class="opt-l" for="singOct">Altura</label><select class="st-chip" id="singOct" style="min-width:0"><option value="0">Igual que la canción</option><option value="-12">Una octava más grave</option><option value="12">Una octava más aguda</option></select></div>
    <div class="opt"><label class="opt-l" for="singVol">Volumen de la voz</label><input type="range" class="tick" id="singVol" min="50" max="150" step="5" value="100"><output class="opt-v" id="singVolV">100%</output></div>
    <div class="opt-note" id="singCost"></div>
    <div class="opt-note">Se crea una copia y la canción original no cambia. Los coros también quedan con tu voz.</div>
    <div style="display:flex;gap:8px"><button class="btn" id="singNo">Cancelar</button><button class="btn-pri" id="singGo" style="flex:1;justify-content:center"><i class="fas fa-microphone"></i> Cantar con mi voz</button></div></div></div>`;
  document.body.append(...pop.children);
  const close = () => $('singModal').classList.remove('on');
  const vol = () => { const e = $('singVol'); $('singVolV').textContent = e.value + '%'; e.style.setProperty('--p', (e.value - e.min) / (e.max - e.min)); };
  vol();
  $('singVol').addEventListener('input', vol);
  $('singNo').addEventListener('click', close);
  $('singOther').addEventListener('click', () => { close(); nav('voiceseed'); });
  $('singModal').addEventListener('click', e => { if (e.target.id === 'singModal') close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  $('singGo').addEventListener('click', () => { close(); singWithMyVoice($('singModal')._song, { volume: $('singVol').value / 100, octave: +$('singOct').value }); });
  renderVoices();
  loadVoices(true);
});
