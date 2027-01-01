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
// La voz se envía en partes cortas: una canción entera en un solo envío tardaba más
// de 5 minutos sin dar señales, y si fallaba se perdía todo lo cobrado.
const VOICE_PART_SEC = 30;
const VOICE_AT_ONCE = 3;
let voiceTimeout = { part: 180e3, split: 420e3 }; // milisegundos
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
  if (/copyright/.test(all)) return err('ElevenLabs cree que esta canción tiene derechos de autor y no quiere cambiar la voz');
  if (/permission/.test(all)) {
    const p = all.match(/speech_to_speech|music_generation|voices_read|create_instant_voice_clone|voices_write/)?.[0];
    const name = { speech_to_speech: 'Voice Changer', music_generation: 'Música', voices_read: 'Voces (lectura)', voices_write: 'Voces (escritura)', create_instant_voice_clone: 'crear clones de voz' }[p];
    return err('A tu clave de ElevenLabs le falta un permiso' + (name ? ': ' + name : '') + (!name && msg ? ' (' + msg.slice(0, 120) + ')' : ''));
  }
  if (status === 401) return err('ElevenLabs no acepta la clave. Revísala en Ajustes');
  if (status === 429) return err('ElevenLabs está ocupado. Prueba en un minuto');
  return err('ElevenLabs respondió con un error ' + status + (msg ? ': ' + msg.slice(0, 160) : ''));
}
async function elevenCall(path, body, { timeout = 60e3, signal } = {}) {
  const key = getAPIKey('eleven');
  if (!key) throw new Error('Falta tu clave de ElevenLabs. Pégala en Ajustes');
  for (let i = 0; ; i++) {
    signal?.throwIfAborted();
    const ctl = new AbortController(), stop = () => ctl.abort(), timer = setTimeout(stop, timeout);
    signal?.addEventListener('abort', stop);
    let res, text;
    try {
      res = await fetch(ELEVEN + path, { method: body ? 'POST' : 'GET', headers: { 'xi-api-key': key }, body, signal: ctl.signal });
      if (res.ok) return new Response(await res.blob()); // el límite de tiempo incluye la descarga
      text = await res.text();
    } catch (e) {
      signal?.throwIfAborted();
      throw Object.assign(new Error(ctl.signal.aborted ? 'ElevenLabs tardó demasiado en responder' : 'Se cortó la conexión con ElevenLabs. Revisa tu internet'), { retry: true });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
    const e = elevenError(res.status, text);
    if (res.status === 429 && i < 4 && !/quota|credit/.test(e.all)) { await sleep(4000 * (i + 1)); continue; }
    throw Object.assign(e, { retry: res.status >= 500 });
  }
}
// MP3 a 192 kbps pide plan Creator; con planes menores se baja a 128.
async function elevenAudio(path, form, opts) {
  const go = q => elevenCall(path + '?output_format=mp3_44100_' + q, form, opts);
  try { return await go(192); }
  catch (e) { if (e.status < 500 && /output_format|192|tier|subscription/.test(e.all || '')) return go(128); throw e; }
}

// ── Lector de ZIP (ElevenLabs entrega las pistas en uno) ──
// Entiende ZIP64, que usan muchos servidores aunque el archivo sea pequeño: los tamaños
// y posiciones van a 0xFFFFFFFF y el valor real está en un campo aparte.
async function unzip(ab) {
  const v = new DataView(ab), files = [], FULL = 0xFFFFFFFF, big = p => Number(v.getBigUint64(p, true));
  const sig = (p, s) => p >= 0 && p + 4 <= ab.byteLength && v.getUint32(p, true) === s;
  const fail = m => { throw Object.assign(new Error(m), { zip: true }); };
  let end = ab.byteLength - 22;
  while (end >= 0 && !sig(end, 0x06054b50)) end--;
  if (end < 0) fail(sig(0, 0x04034b50) ? 'El ZIP está incompleto: la descarga se cortó. Descárgalo otra vez' : 'El archivo no es un ZIP');
  let count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), dir = v.getUint32(end + 16, true), top = end;
  if (sig(end - 20, 0x07064b50)) {
    let p = big(end - 12); if (!sig(p, 0x06064b50)) p = end - 20 - 56; // con datos delante, está justo antes
    if (sig(p, 0x06064b50)) { count = big(p + 32); size = big(p + 40); dir = big(p + 48); top = p; }
  }
  const shift = top - size - dir; // datos añadidos delante del ZIP
  for (let p = dir + shift; count--;) {
    if (!sig(p, 0x02014b50)) fail('El índice del ZIP está dañado');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true);
    let pack = v.getUint32(p + 20, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(ab, p + 46, nameLen));
    for (let x = p + 46 + nameLen, stop = x + extra; x + 4 <= stop; x += 4 + v.getUint16(x + 2, true)) {
      if (v.getUint16(x, true) !== 1) continue;
      let q = x + 4; // solo trae los valores que no cupieron, en este orden
      if (v.getUint32(p + 24, true) === FULL) q += 8;
      if (pack === FULL) { pack = big(q); q += 8; }
      if (at === FULL) at = big(q);
    }
    p += 46 + nameLen + extra + v.getUint16(p + 32, true);
    if (!pack || name.endsWith('/')) continue;
    at += shift;
    if (flags & 1) fail('El ZIP tiene contraseña');
    if (method !== 0 && method !== 8) fail('El ZIP usa una compresión que el navegador no entiende (tipo ' + method + ')');
    if (!sig(at, 0x04034b50)) fail('El ZIP está dañado en «' + name + '»');
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    if (from + pack > ab.byteLength) fail('El ZIP está incompleto: la descarga se cortó. Descárgalo otra vez');
    let data = ab.slice(from, from + pack);
    if (method === 8) data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().catch(() => fail('El ZIP está dañado en «' + name + '»'));
    if (data.byteLength) files.push({ name, data });
  }
  return files;
}
function isVocalStem(name) { return /voc|voz|voice/i.test(name) && !/no[_ -]?voc|non[_ -]?voc|without|sin[\s_-]*(la[\s_-]*)?vo[cz]|minus|except|remov|complement|karaoke|instr|accomp|backing[_ -]?track/i.test(name); }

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
// Partes [inicio, fin) que se envían, en segundos: sin los silencios largos, que también
// se cobran, y cortadas en el punto más callado para que no se note la unión.
function vocalSpans(env, maxSec = VOICE_PART_SEC) {
  const R = 200, top = env.reduce((a, b) => Math.max(a, b), 0), gate = top * 0.03, pad = R / 2, gap = 4 * R;
  if (top < 0.005) return [];
  const sung = [];
  for (let i = 0; i < env.length; i++) {
    if (env[i] < gate) continue;
    const last = sung[sung.length - 1];
    if (last && i - last[1] < gap) last[1] = i + 1; else sung.push([i, i + 1]);
  }
  const spans = [], max = maxSec * R, win = 40; // ventana de 0,2 s
  for (let [a, b] of sung) {
    a = Math.max(0, a - pad); b = Math.min(env.length, Math.max(b + pad, a + 3 * R)); // nada de menos de 3 s
    while (b - a > max) {
      let cut = a + max, low = Infinity;
      const end = Math.min(a + max, b - 3 * R);
      for (let i = a + Math.floor(max * 0.5); i + win <= end; i += 10) {
        let s = 0; for (let j = i; j < i + win; j++) s += env[j];
        if (s <= low) { low = s; cut = i + win / 2; }
      }
      spans.push([a / R, cut / R]); a = cut;
    }
    spans.push([a / R, b / R]);
  }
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

// ── Lo que ElevenLabs ya cobró ──
// Se guarda al recibirlo, para seguir donde se quedó tras un fallo o una recarga.
// Solo se conserva la última canción. Claves: «id/pistas» e «id/voz/ajustes/parte».
const workMem = new Map();
let workDB = null;
const workReady = new Promise(done => {
  try {
    const q = indexedDB.open('PipoRadioVoz', 1);
    q.onupgradeneeded = e => e.target.result.createObjectStore('partes');
    q.onsuccess = e => { workDB = e.target.result; done(); };
    q.onerror = () => done();
  } catch (e) { done(); }
});
async function workGet(key) {
  if (workMem.has(key)) return workMem.get(key);
  await workReady;
  return workDB ? idbRun(workDB, 'partes', 'readonly', st => st.get(key)).catch(() => null) : null;
}
async function workPut(key, value) {
  workMem.set(key, value); await workReady;
  if (workDB) await idbRun(workDB, 'partes', 'readwrite', st => st.put(value, key)).catch(e => console.warn('No se pudo guardar el avance:', e));
}
async function workKeep(id) {
  const old = k => !String(k).startsWith(id + '/');
  for (const k of [...workMem.keys()]) if (old(k)) workMem.delete(k);
  await workReady; if (!workDB) return;
  const keys = await idbRun(workDB, 'partes', 'readonly', st => st.getAllKeys()).catch(() => []);
  for (const k of keys.filter(old)) await idbRun(workDB, 'partes', 'readwrite', st => st.delete(k)).catch(() => {});
}

// Archivos de las pistas. Si ya se pagaron, aquí o en Karaoke, no se piden otra vez.
async function stemFiles(song, say, signal) {
  const key = song.id + '/pistas';
  let files = await workGet(key) || await karStems(song.id);
  if (!files) {
    const file = await songFile(song); if (!file) return null;
    say('Paso 1 de 3: separando la voz de la música');
    const form = new FormData(); form.append('file', file, file.name);
    form.append('stem_variation_id', 'two_stems_v1');
    const zip = await elevenAudio('/v1/music/stem-separation', form, { timeout: voiceTimeout.split, signal });
    files = (await unzip(await zip.arrayBuffer())).map(f => ({ name: f.name, blob: new Blob([f.data]) }));
    await workKeep(song.id);
    await workPut(key, files);
  }
  return files;
}
async function splitSong(song, say, signal) {
  const files = await stemFiles(song, say, signal); if (!files) return null;
  const voc = files.filter(f => isVocalStem(f.name)), rest = files.filter(f => !isVocalStem(f.name));
  if (voc.length !== 1 || !rest.length) throw new Error('No reconozco las pistas que devolvió ElevenLabs: ' + files.map(f => f.name).join(', '));
  const [vocal, ...inst] = await Promise.all([...voc, ...rest].map(f => decode(f.blob)));
  return { vocal, inst };
}
async function convertPart(x, sr, voiceId, { octave, sim, clean }, signal) {
  const piece = getCtx().createBuffer(1, x.length, sr); piece.copyToChannel(x, 0);
  // En MP3 a 320 pesa menos de la mitad y sube antes.
  const audio = await masterJob('mp3', piece).then(p => new File(p, 'voz.mp3', { type: 'audio/mpeg' }))
    .catch(async () => new File([await bufferToWAV(piece)], 'voz.wav', { type: 'audio/wav' }));
  const form = new FormData();
  form.append('audio', audio);
  form.append('model_id', VOICE_MODEL);
  form.append('voice_changer_mode', 'singing');
  form.append('seed', '7'); // la misma en todas, para que las partes se parezcan
  form.append('voice_settings', JSON.stringify({ stability: 0.5, similarity_boost: sim, style: 0, use_speaker_boost: true }));
  if (clean) form.append('remove_background_noise', 'true');
  if (octave) form.append('pitch_shift_semitones', String(octave));
  for (let i = 0; ; i++) {
    try { return await (await elevenAudio('/v1/speech-to-speech/' + encodeURIComponent(voiceId), form, { timeout: voiceTimeout.part, signal })).blob(); }
    catch (e) {
      if (e.status < 500 && form.has('voice_settings') && /voice_settings|similarity/.test(e.all || '')) { form.delete('voice_settings'); i--; continue; }
      if (!e.retry || i) throw e;
    }
  }
}
// Devuelve la voz nueva en piezas: { buffer, at (s), skip (s), gain }.
// Con «only» convierte solo la parte más cantada, para probar antes de pagar la canción.
async function convertVocal(id, vocal, voiceId, opts, say, signal, only) {
  const sr = vocal.sampleRate, mono = toMono(vocal), env = envelope(mono, sr), parts = [];
  let spans = vocalSpans(env);
  if (!spans.length) throw new Error('Esta canción no tiene voz que cambiar');
  if (only) {
    const sung = ([a, b]) => env.subarray(a * 200, b * 200).reduce((t, v) => t + v, 0);
    spans = [spans.reduce((a, b) => sung(b) > sung(a) ? b : a)];
  }
  let next = 0, ready = 0, failed = null;
  const tell = () => say(only ? 'Cantando la prueba con tu voz' : 'Paso 2 de 3: cantando con tu voz, ' + ready + ' de ' + spans.length + ' partes');
  const worker = async () => {
    while (next < spans.length && !failed) {
      const i = next++, [a, b] = spans[i], key = [id, voiceId, opts.octave, opts.sim, opts.clean ? 1 : 0, a.toFixed(2) + '-' + b.toFixed(2)].join('/');
      try {
        const x = mono.slice(Math.round(a * sr), Math.round(b * sr));
        let blob = await workGet(key);
        if (!blob) { blob = await convertPart(x, sr, voiceId, opts, signal); await workPut(key, blob); }
        const buffer = await decode(blob), eo = envelope(x, sr), ec = envelope(toMono(buffer), sr), lag = findLag(eo, ec);
        if (Math.abs(buffer.duration - x.length / sr) > 0.5) console.warn('La voz nueva no dura lo mismo:', buffer.duration, x.length / sr);
        parts[i] = { buffer, env: ec, at: a + Math.max(0, -lag), skip: Math.max(0, lag), gain: Math.min(4, Math.max(0.25, sungLevel(eo) / (sungLevel(ec) || 1))) };
        ready++; tell();
      } catch (e) { failed = failed || e; }
    }
  };
  tell();
  await Promise.all(Array.from({ length: VOICE_AT_ONCE }, worker)); // tras un fallo, las que ya iban terminan y se guardan
  if (failed) throw Object.assign(failed, { saved: ready, total: spans.length });
  return { parts, room: matchRoom(env, dryEnvelope(parts, env.length)) };
}

// ── Efectos de la voz ──
function dryEnvelope(parts, n) {
  const out = new Float32Array(n);
  for (const p of parts) {
    const from = Math.round(p.at * 200), skip = Math.round(p.skip * 200);
    for (let i = skip; i < p.env.length; i++) { const j = from + i - skip; if (j < n) out[j] = Math.max(out[j], p.env[i] * p.gain); }
  }
  return out;
}
// Cuánta reverb llevaba la voz original: compara lo que sigue sonando en ella justo
// cuando la voz nueva, que llega seca, ya se calló. Devuelve { time (s), mix (0 a 1) }.
function matchRoom(orig, dry) {
  const level = sungLevel(dry), ends = [], mid = a => a.sort((x, y) => x - y)[a.length >> 1];
  const avg = (e, a, b) => { let t = 0; for (let i = a; i < b; i++) t += e[i]; return t / (b - a); };
  for (let i = 40; i + 80 < dry.length; i++) {
    if (dry[i] >= level * 0.05 || dry[i - 1] < level * 0.05) continue;
    let quiet = true; for (let j = i; j < i + 80; j++) if (dry[j] >= level * 0.05) { quiet = false; break; }
    if (quiet && avg(dry, i - 40, i) > level * 0.3) ends.push(i);
  }
  const usual = { time: 1.8, mix: 0.3 };
  if (ends.length < 3) return usual;
  const drop = mid(ends.map(i => 20 * Math.log10((avg(orig, i + 20, i + 40) || 1e-6) / (avg(orig, i + 60, i + 80) || 1e-6))));
  const time = drop > 1 ? Math.min(3.5, Math.max(0.6, 12 / drop)) : usual.time;
  const k = Math.pow(10, -6 / (time * 200)), wet = new Float32Array(dry.length); // energía de una reverb de ese largo
  for (let i = 0, e = 0; i < dry.length; i++) { e = e * k + dry[i] * dry[i] * (1 - k); wet[i] = Math.sqrt(e); }
  return { time, mix: Math.min(1, mid(ends.map(i => avg(orig, i + 20, i + 60) / (avg(wet, i + 20, i + 60) || 1)))) };
}
function roomImpulse(ctx, time) {
  const sr = ctx.sampleRate, buf = ctx.createBuffer(2, Math.ceil(time * sr), sr);
  for (const c of [0, 1]) {
    const d = buf.getChannelData(c); let low = 0, e = 0;
    for (let i = 0; i < d.length; i++) {
      low += 0.45 * (Math.random() * 2 - 1 - low); // agudos suavizados, como en una sala
      d[i] = low * Math.pow(10, -3 * i / d.length); e += d[i] * d[i];
    }
    for (let i = 0; i < d.length; i++) d[i] /= Math.sqrt(e);
  }
  return buf;
}
// fx: { volume, reverb (0 a 1, o null = como la original), echo (0 a 1) }. Con «span» solo mezcla ese tramo.
async function mixVoice(inst, { parts, room }, fx, span) {
  const sr = inst[0].sampleRate, whole = Math.max(...inst.map(b => b.length)), from = span ? span[0] : 0;
  const ctx = new OfflineAudioContext(2, span ? Math.round((Math.min(whole / sr, span[1] + 1) - from) * sr) : whole, sr);
  const voice = ctx.createGain(); voice.gain.value = fx.volume; voice.connect(ctx.destination);
  const reverb = fx.reverb ?? room.mix;
  if (reverb > 0) {
    const pre = ctx.createDelay(1), cut = ctx.createBiquadFilter(), conv = ctx.createConvolver(), wet = ctx.createGain();
    pre.delayTime.value = 0.02; cut.type = 'highpass'; cut.frequency.value = 180;
    conv.normalize = false; conv.buffer = roomImpulse(ctx, room.time); wet.gain.value = reverb;
    voice.connect(pre).connect(cut).connect(conv).connect(wet).connect(ctx.destination);
  }
  if (fx.echo > 0) {
    const d = ctx.createDelay(1), back = ctx.createGain(), dark = ctx.createBiquadFilter(), out = ctx.createGain();
    d.delayTime.value = 0.36; back.gain.value = 0.25 + fx.echo * 0.3; dark.frequency.value = 3500; out.gain.value = fx.echo * 0.6;
    voice.connect(d); d.connect(dark); dark.connect(back).connect(d); dark.connect(out).connect(ctx.destination);
  }
  for (const b of inst) { const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0, from); }
  for (const p of parts) {
    const s = ctx.createBufferSource(), g = ctx.createGain(), at = Math.max(0, p.at - from), end = at + p.buffer.duration - p.skip;
    s.buffer = p.buffer; s.connect(g).connect(voice); s.start(at, p.skip);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(p.gain, at + 0.01); // sin chasquidos en las uniones
    g.gain.setValueAtTime(p.gain, Math.max(at + 0.01, end - 0.01)); g.gain.linearRampToValueAtTime(0, end);
  }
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
const SING_DEF = { octave: 0, sim: 0.9, clean: false, volume: 1, reverb: null, echo: 0 };
// Con «sample» canta solo un trozo y lo devuelve; si no, crea la copia completa.
async function singWithMyVoice(song, options = {}, sample = false) {
  const voice = myVoice(), o = { ...SING_DEF, ...options };
  if (S.singing) { toast('⏳ Espera a que termine «' + S.singing.name + '»'); return; }
  if (!getAPIKey('eleven') || !voice) { toast('🎤 Elige primero la voz con la que quieres cantar'); nav('voiceseed'); return; }
  const ctl = new AbortController(), t0 = Date.now();
  let step = 'Preparando la canción';
  const show = () => { // solo cambia el texto: redibujar la lista cada segundo estorbaría
    S.singing = { name: song.name + (sample ? ' (prueba de voz)' : ' (mi voz)'), text: step + ' · ' + fmtT((Date.now() - t0) / 1000), ctl };
    if ($('singState')) $('singState').textContent = S.singing.text;
    if (sample) $('singMsg').textContent = S.singing.text;
  };
  const say = text => { step = text; show(); };
  show(); renderStudio();
  const clock = setInterval(show, 1000);
  try {
    const split = await splitSong(song, say, ctl.signal); if (!split) return;
    const sung = await convertVocal(song.id, split.vocal, voice.id, o, say, ctl.signal, sample);
    if (sample) return { inst: split.inst, sung };
    say('Paso 3 de 3: mezclando');
    const buffer = await mixVoice(split.inst, sung, o);
    const { audioUrl, blobUrl, audioBlob, stems, stemBuffers, vote, trashed, approx, sunoClipId, ...rest } = song;
    const fresh = { ...rest, id: Date.now(), name: song.name + ' (mi voz)', createdAt: new Date().toISOString(), buffer,
      duration: Math.round(buffer.duration), voiceOf: voice.name, sung: { of: song.id, ...o },
      // En MP3 ocupa unas cinco veces menos; si falla, saveDB guarda un WAV.
      audioBlob: await masterJob('mp3', buffer).then(p => new Blob(p, { type: 'audio/mpeg' })).catch(e => { console.warn('MP3:', e); return null; }) };
    addSong(fresh);
    await saveAndTell(fresh, '🎤 «' + fresh.name + '» está lista');
  } catch (e) {
    const kept = workMem.has(song.id + '/pistas') ? '. Lo que ya se hizo quedó guardado: pulsa otra vez «Cantar con mi voz» para seguir sin volver a pagarlo' : '';
    if (ctl.signal.aborted) toast('Cancelado' + kept, 9000);
    else { console.error('Cantar con mi voz:', e); toast('⚠️ ' + e.message + (e.total ? ' (' + e.saved + ' de ' + e.total + ' partes listas)' : '') + kept, 15000); }
  } finally { clearInterval(clock); S.singing = null; renderStudio(); }
}
function cancelSing() { S.singing?.ctl.abort(); }

// La canción de la que salió una copia «mi voz», para no cambiar la voz dos veces.
function sungFrom(s) {
  return S.songs.find(x => !x.voiceOf && (x.id === s.sung?.of || (!s.sung && s.workId && x.workId === s.workId && x.track === s.track)));
}
function openSing(song) {
  if (song.instrumental) { toast('🎸 «' + song.name + '» es instrumental: no hay voz que cambiar'); return; }
  const saved = song.sung;
  if (song.voiceOf) {
    const from = sungFrom(song);
    if (!from) { toast('⚠️ Abre esta opción desde la canción original, no desde la copia', 6000); return; }
    song = from;
  }
  const v = myVoice();
  if (!getAPIKey('eleven') || !v) { toast('🎤 Elige primero la voz con la que quieres cantar'); nav('voiceseed'); return; }
  const m = $('singModal'), o = { ...SING_DEF, ...saved };
  if (m._song !== song || saved) {
    $('singOct').value = o.octave; $('singSim').value = o.sim * 100; $('singClean').checked = o.clean;
    $('singVol').value = o.volume * 100; $('singEcho').value = o.echo * 100;
    $('singRev').value = (o.reverb ?? 0.3) * 100; $('singRev').dataset.auto = o.reverb == null ? '1' : '0';
  }
  m._song = song;
  $('singName').textContent = song.name;
  $('singVoice').textContent = v.name;
  dropSample(); syncSing();
  $('singCost').textContent = 'La prueba cuesta hasta $0.06 y la canción completa hasta ' + voiceCost(song) + '. La primera vez se cobra además separar la voz de la música.';
  workGet(song.id + '/pistas').then(done => {
    if (done && m._song === song) $('singCost').textContent = 'La voz ya está separada. La prueba cuesta hasta $0.06 y la canción completa hasta ' + voiceCost(song) + '. Lo ya cantado con los mismos ajustes de voz no se vuelve a cobrar.';
  });
  m.classList.add('on');
  $('singTry').focus();
}
const singOptions = () => ({
  octave: +$('singOct').value, sim: $('singSim').value / 100, clean: $('singClean').checked, volume: $('singVol').value / 100,
  reverb: $('singRev').dataset.auto === '1' ? null : $('singRev').value / 100, echo: $('singEcho').value / 100,
});
function syncSing() {
  for (const id of ['singSim', 'singVol', 'singRev', 'singEcho']) {
    const e = $(id); e.style.setProperty('--p', (e.value - e.min) / (e.max - e.min));
    $(id + 'V').textContent = e.dataset.auto === '1' ? 'Original' : e.value + '%';
  }
}
// ── Prueba corta: los efectos se cambian sobre ella sin gastar ──
let singSample = null, singTimer = 0;
function dropSample() {
  clearTimeout(singTimer);
  singSample = null;
  const a = $('singPlay'); a.pause(); a.hidden = true;
  if (a.src) URL.revokeObjectURL(a.src);
  a.removeAttribute('src'); $('singMsg').textContent = '';
}
async function trySing() {
  const song = $('singModal')._song, btns = [$('singTry'), $('singGo')];
  dropSample();
  btns.forEach(b => { b.disabled = true; });
  const got = await singWithMyVoice(song, singOptions(), true);
  btns.forEach(b => { b.disabled = false; });
  $('singMsg').textContent = '';
  if (!got || $('singModal')._song !== song) return;
  singSample = got; await playSample(true);
}
async function playSample(start) {
  const s = singSample; if (!s) return;
  const p = s.sung.parts[0], a = $('singPlay'), at = a.currentTime, on = start || !a.paused;
  const buf = await mixVoice(s.inst, s.sung, singOptions(), [p.at, p.at + p.buffer.duration - p.skip]);
  const wav = await bufferToWAV(buf);
  if (singSample !== s) return;
  if (a.src) URL.revokeObjectURL(a.src);
  a.src = URL.createObjectURL(wav); a.hidden = false; a.currentTime = start ? 0 : at;
  $('singMsg').textContent = 'Mueve volumen, reverb y eco para ajustar esta prueba sin gastar.';
  if (on && $('singModal').classList.contains('on')) a.play().catch(() => {});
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
function cloneFromTake() { // la grabación de Voice Seed ya está lista: solo falta el nombre y el permiso
  $('cloneBox').open = true; $('cloneFiles').value = '';
  $('cloneBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('cloneName').focus({ preventScroll: true });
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
// Deja la muestra como la recomienda ElevenLabs: volumen parejo (unos -20 dB, con picos
// de -3 dB como máximo), sin silencios en los extremos y de 3 minutos como mucho.
async function prepareSample(file) {
  const buf = await decode(file), sr = buf.sampleRate, x = toMono(buf), env = envelope(x, sr), level = sungLevel(env);
  if (!level) throw new Error('El audio está en silencio');
  const a = Math.max(0, env.findIndex(v => v > level * 0.1) - 40), b = env.findLastIndex(v => v > level * 0.1) + 60;
  const y = x.slice(Math.round(a * sr / 200), Math.round(Math.min(b, a + 180 * 200) * sr / 200));
  const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0), gain = Math.min(0.1 / level, 0.7 / peak);
  const out = getCtx().createBuffer(1, y.length, sr); out.copyToChannel(y.map(v => v * gain), 0);
  return new File(await masterJob('mp3', out), 'voz.mp3', { type: 'audio/mpeg' });
}
async function addClone(name, files, clean) {
  const form = new FormData(); form.append('name', name);
  if (clean) form.append('remove_background_noise', 'true');
  for (const f of files) form.append('files', await prepareSample(f).catch(e => { console.warn('Muestra sin preparar:', e); return f; }));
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
    : vcTake ? 'Para que se parezca más: voz sola, sin eco, de 1 a 2 minutos y cantando como en tus canciones.'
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
  pop.innerHTML = `<div class="modal-bg" id="singModal"><div class="modal" style="max-width:480px" role="dialog" aria-modal="true" aria-labelledby="singTitle">
    <div class="modal-title" id="singTitle">Cantar con mi voz</div><div class="modal-sub" id="singName"></div>
    <div class="opt"><div class="opt-l">Voz</div><span id="singVoice" style="margin-left:auto;font-weight:600"></span><button class="st-chip sm" id="singOther" style="margin-left:0">Cambiar</button></div>
    <div class="lbl">Cómo canta <small>(cambiar esto vuelve a gastar saldo)</small></div>
    <div class="opt"><label class="opt-l" for="singSim">Parecido</label><input type="range" class="tick" id="singSim" min="50" max="100" step="5"><output class="opt-v" id="singSimV"></output></div>
    <div class="opt"><label class="opt-l" for="singOct">Altura</label><select class="st-chip" id="singOct" style="min-width:0"><option value="0">Igual que la canción</option><option value="-12">Una octava más grave</option><option value="12">Una octava más aguda</option></select></div>
    <label class="vc-check" style="margin:2px 2px 12px"><input type="checkbox" id="singClean"> <span>Limpiar antes la voz de la canción. Pruébalo si no se parece a ti.</span></label>
    <div class="lbl">Efectos <small>(gratis)</small></div>
    <div class="opt"><label class="opt-l" for="singRev">Reverb</label><button class="opt-r" id="singRevAuto" title="Como la original" aria-label="Reverb como la original"><i class="fas fa-rotate-left"></i></button><input type="range" class="tick" id="singRev" min="0" max="100" step="5"><output class="opt-v" id="singRevV"></output></div>
    <div class="opt"><label class="opt-l" for="singEcho">Eco</label><input type="range" class="tick" id="singEcho" min="0" max="100" step="5"><output class="opt-v" id="singEchoV"></output></div>
    <div class="opt"><label class="opt-l" for="singVol">Volumen</label><input type="range" class="tick" id="singVol" min="50" max="150" step="5"><output class="opt-v" id="singVolV"></output></div>
    <audio id="singPlay" controls hidden></audio>
    <div class="opt-note" id="singMsg" role="status"></div>
    <div class="opt-note" id="singCost"></div>
    <div class="sing-foot"><button class="btn" id="singNo">Cerrar</button><button class="btn" id="singTry"><i class="fas fa-play"></i> Probar 30 segundos</button><button class="btn-pri" id="singGo"><i class="fas fa-microphone"></i> Canción completa</button></div></div></div>`;
  document.body.append(...pop.children);
  const close = () => { $('singModal').classList.remove('on'); $('singPlay').pause(); };
  for (const id of ['singVol', 'singRev', 'singEcho']) $(id).addEventListener('input', e => {
    if (id === 'singRev') e.target.dataset.auto = '0';
    syncSing(); clearTimeout(singTimer); singTimer = setTimeout(playSample, 350);
  });
  $('singRevAuto').addEventListener('click', () => { $('singRev').dataset.auto = '1'; syncSing(); playSample(); });
  $('singSim').addEventListener('input', syncSing);
  for (const id of ['singSim', 'singOct', 'singClean']) $(id).addEventListener('change', dropSample); // la prueba ya no corresponde
  $('singTry').addEventListener('click', trySing);
  $('singNo').addEventListener('click', close);
  $('singOther').addEventListener('click', () => { close(); nav('voiceseed'); });
  $('singModal').addEventListener('click', e => { if (e.target.id === 'singModal') close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  $('singGo').addEventListener('click', () => { close(); singWithMyVoice($('singModal')._song, singOptions()); });
  renderVoices();
  loadVoices(true);
  addEventListener('beforeunload', e => { if (S.singing) e.preventDefault(); });
});
