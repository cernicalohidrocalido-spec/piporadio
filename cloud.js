'use strict';
// Tus proyectos en la nube: se guardan solos y se abren en cualquier computadora.
// Cada canción (con su karaoke) es un registro con número de versión en /api/cloud, y sus
// audios se suben directo al almacén privado. Aquí siempre queda una copia: la nube no
// borra nada de este navegador. Las claves de Suno, ElevenLabs y Anthropic no se envían.

const CLOUD_PARTS = ['audio', 'pistas', 'coros', 'fondo', 'mezcla']; // «pistas» y «mezcla» son listas
const CLOUD_WAIT = 8000;
const cloud = { on: null, busy: false, text: '', err: '', used: 0, max: 0, left: 0, last: 0, put: null };

// ════════════════════════════════════════════
// COMPARAR Y UNIR (sin página: se prueban en test/cloud.test.js)
// ════════════════════════════════════════════
// Texto igual para datos iguales, aunque cambie el orden.
function cloudCanon(x) {
  return JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v) ?? '';
}
const cloudSame = (a, b) => cloudCanon(a) === cloudCanon(b);
// Las segundas voces llevan además sus propios datos (zip, shift, voz, full…), que viajan tal cual.
const cloudHash = f => { if (!f) return ''; if (Array.isArray(f)) return f.map(x => x.h + (x.shift || '')).join(); const { h, size, type, ...more } = f; return h + cloudCanon(more); };
// Cambios de dos computadoras sobre la misma versión. Devuelve los datos unidos, o null si
// las dos tocaron la letra, el karaoke o sus pistas: ahí no se adivina, se guardan ambas.
function cloudMerge(base, mine, theirs, baseFiles, myFiles, theirFiles) {
  const edits = (a, b) => !cloudSame(a, b), parts = CLOUD_PARTS.slice(1);
  const project = (m, f) => cloudCanon([m?.karaoke ?? null, m?.lyrics ?? '', m?.mezcla ?? null, ...parts.map(p => cloudHash(f?.[p]))]);
  const b = project(base, baseFiles), m = project(mine, myFiles), t = project(theirs, theirFiles);
  if (m !== t && (!base || (m !== b && t !== b))) return null;
  const meta = {}, files = m === b || m === t ? { ...theirFiles } : { ...myFiles };
  if (theirFiles.audio) files.audio = theirFiles.audio; else if (myFiles.audio) files.audio = myFiles.audio;
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = base && edits(mine[k], base[k]) ? mine[k] : theirs[k];
    if (v !== undefined) meta[k] = v;
  }
  return { meta, files };
}

// ════════════════════════════════════════════
// ESTADO
// ════════════════════════════════════════════
// Por canción: { rev, base (datos de esa versión), files, need (partes que aún no se han
// bajado), dirty (partes que cambiaron aquí), gone (se eliminó), del (falta eliminarla) }
const cloudSt = new Map();
let cloudDB = null, cloudTick = 0;
const cloudReady = new Promise(done => {
  try {
    const q = indexedDB.open('PipoRadioNube', 1);
    q.onupgradeneeded = e => { e.target.result.createObjectStore('estado'); e.target.result.createObjectStore('mp3'); };
    q.onerror = () => done();
    q.onsuccess = async e => {
      cloudDB = e.target.result;
      try {
        const [keys, vals] = await Promise.all(['getAllKeys', 'getAll'].map(f => idbRun(cloudDB, 'estado', 'readonly', st => st[f]())));
        keys.forEach((k, i) => cloudSt.set(k, vals[i]));
      } catch (err) { console.warn('Nube:', err); cloudDB = null; }
      done();
    };
  } catch (e) { done(); }
});
function cloudKeep(id, st) {
  cloudSt.set(id, st);
  return cloudDB ? idbRun(cloudDB, 'estado', 'readwrite', s => s.put(st, id)).catch(e => console.warn('Nube:', e)) : null;
}
function cloudForget(id) { cloudSt.delete(id); if (cloudDB) idbRun(cloudDB, 'estado', 'readwrite', s => s.delete(id)).catch(() => {}); }
const cloudAll = () => Object.fromEntries(CLOUD_PARTS.map(p => [p, ++cloudTick]));
const cloudNew = rev => ({ rev, base: null, files: {}, need: [], dirty: cloudAll() });
const cloudHas = (id, part) => !!cloudSt.get(id)?.need?.includes(part);
// Lo que se sube de una canción: sus datos, sin audio ni nada que no se pueda guardar.
// Va también el nombre de su espacio, que solo vive en este navegador.
function cloudRecord(song) {
  const { buffer, stemBuffers, ...rec } = songRecord(song), ws = workspaces().find(w => w.id === song.ws);
  const out = JSON.parse(JSON.stringify({ ...rec, wsName: ws ? ws.name : rec.wsName }));
  delete out.karaoke?.mvsep; // trabajo a medias de este dispositivo
  return out;
}

// karaoke.js avisa de que guardó o quitó una parte («id/pistas»).
function cloudDirty(key) {
  const [id, part] = [+key.split('/')[0], key.split('/')[1]], st = cloudSt.get(id);
  if (!st || st.del || st.gone) return;
  st.need = st.need.filter(p => p !== part); st.dirty[part] = ++cloudTick;
  cloudKeep(id, st); cloudTouch();
}
function cloudRemove(ids) {
  for (const id of ids) { const st = cloudSt.get(id); if (st && !st.gone) { st.del = true; cloudKeep(id, st); } }
  cloudTouch();
}

// ════════════════════════════════════════════
// RED
// ════════════════════════════════════════════
const CLOUD_ERR = {
  full: 'No cabe más en la nube. Lo que falta sigue guardado en este dispositivo. Elimina canciones de la papelera para hacer sitio.',
  month: 'Se alcanzó el límite gratis de este mes. Tus cambios siguen guardados en este dispositivo y se subirán el mes que viene.',
  suspended: 'Vercel bloqueó el almacén por pasar el límite gratis. Tus cambios siguen guardados en este dispositivo.',
  session: 'Tu sesión terminó. Recarga la página para entrar.',
  storage: 'El almacén de Vercel no responde. Revisa que sea privado (Private) y que esté conectado a piporadio. Se volverá a intentar.',
  down: 'No se pudo bajar el audio de la nube. Revisa tu conexión y vuelve a intentarlo.',
  net: 'Sin conexión con la nube. Tus cambios siguen en este dispositivo y se subirán después.',
};
const cloudFail = code => Object.assign(new Error(CLOUD_ERR[code] || 'Error ' + code), { code });
async function cloudCall(op, data) {
  let res;
  try { res = await fetch('/api/cloud', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, ...data }), signal: AbortSignal.timeout(60000) }); }
  catch (e) { throw cloudFail('net'); }
  const d = await res.json().catch(() => null);
  if (res.status === 401) throw cloudFail('session');
  if (res.ok && d) return d;
  if (res.status === 409 || res.status === 422) return d;
  throw cloudFail(d?.error || res.status);
}
// Sube un archivo directo al almacén con su permiso firmado.
function cloudPut(url, blob, onProgress) {
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest(); let idle;
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => x.abort(), 60000); };
    x.open('PUT', url);
    x.upload.onprogress = e => { alive(); onProgress?.(e.loaded); };
    x.onload = () => x.status < 300 ? ok() : fail(Object.assign(cloudFail('storage'), { status: x.status }));
    x.onerror = x.onabort = () => fail(cloudFail('net')); x.onloadend = () => clearTimeout(idle);
    alive(); x.send(new Blob([blob], { type: blob.type || 'application/octet-stream' }));
  });
}
// Añade a «parts» lo que va llegando, para seguir desde ahí si la conexión se corta. Solo se rinde tras 30 s sin recibir nada.
const cloudSize = parts => parts.reduce((n, p) => n + p.length, 0);
async function cloudStream(url, options, parts, onBytes) {
  const ctl = new AbortController(); let idle;
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), 30000); }; alive();
  try {
    const res = await fetch(url, { ...options, signal: ctl.signal });
    if (res.status === 401 && url.startsWith('/')) throw cloudFail('session');
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + ((await res.json().catch(() => null))?.detail || ''));
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read(); if (done) return;
      parts.push(value); alive(); onBytes(value.length);
    }
  } catch (e) { throw ctl.signal.aborted ? new Error('30 s sin recibir datos') : e; }
  finally { clearTimeout(idle); }
}
// Baja un archivo directo del almacén. Si se corta o el navegador no puede, pide lo que falte a trozos a través de Piporadio.
const CLOUD_CHUNK = 3e6; // igual que en api/cloud.js
let cloudStrikes = 0; // veces seguidas que la vía directa no dio nada: a la segunda se deja hasta recargar
async function cloudGet(f, onBytes = () => {}) {
  const head = []; let why = '', blob;
  if (cloudStrikes < 2) try { await cloudStream((await cloudCall('url', { h: f.h })).url, {}, head, onBytes); cloudStrikes = 0; }
  catch (e) { if (e.code === 'session' || e.code === 'suspended') throw e; why = 'directo: ' + e.message + '; '; cloudStrikes = head.length ? 0 : cloudStrikes + 1; console.warn('Nube, directo:', e); }
  try { blob = new Blob([...head, ...await cloudChunks(f, cloudSize(head), onBytes)]); }
  catch (e) { console.warn('Nube, a trozos:', e); throw Object.assign(cloudFail(e.code === 'session' ? 'session' : 'down'), { why: why + 'a trozos: ' + e.message }); }
  if (await cloudSum(blob) !== f.h) throw new Error('El archivo llegó incompleto. Prueba otra vez');
  return new Blob([blob], { type: f.type || '' });
}
async function cloudChunks(f, from, onBytes) {
  const out = [], one = async at => {
    const parts = [], want = Math.min(CLOUD_CHUNK, f.size - at);
    for (let tries = 0; ; tries++) {
      const got = cloudSize(parts); if (got === want) return parts;
      try {
        await cloudStream('/api/cloud', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'chunk', h: f.h, from: at + got, len: want - got }) }, parts, onBytes);
        if (cloudSize(parts) !== want) throw new Error('llegaron ' + cloudSize(parts) + ' de ' + want + ' bytes');
      } catch (e) { if (tries > 1 || e.code) throw e; await sleep(800 * (tries + 1)); }
    }
  };
  for (let at = from; at < f.size; at += 3 * CLOUD_CHUNK) for (const p of await Promise.all([0, 1, 2].map(i => at + i * CLOUD_CHUNK).filter(x => x < f.size).map(one))) out.push(...p);
  return out;
}
async function cloudSum(blob) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Traer lo que falta, al abrirlo ──
const cloudGets = new Map(), cloudKept = new Map(); // kept: archivos ya bajados de una canción a la que le falló otro
function cloudFetch(key) {
  const [id, part] = [+key.split('/')[0], key.split('/')[1]];
  if (!cloudHas(id, part)) return null;
  if (part === 'coros') key = id + '/pistas'; // la misma bajada
  if (!cloudGets.has(key)) cloudGets.set(key, cloudBring(id, part).catch(e => { console.warn('Nube:', e); toast('⚠️ ' + e.message + (e.why ? ' (' + e.why + ')' : ''), 15000); }).finally(() => cloudGets.delete(key)));
  return cloudGets.get(key);
}
async function cloudBring(id, part) {
  const st = cloudSt.get(id);
  // Pistas y segundas voces van juntas: una nueva con otra vieja sonaría doble o incompleta.
  const parts = part !== 'pistas' && part !== 'coros' ? [part] : ['pistas', 'coros'].filter(p => st.need.includes(p));
  const all = parts.flatMap(p => st.files[p]).reduce((n, f) => n + f.size, 0), name = songById(id)?.name || 'la canción'; let sum = 0, shown = -1;
  const tell = n => {
    const pct = Math.min(99, Math.floor((sum += n) / all * 100)); if (pct === shown) return; shown = pct;
    toast('☁️ Trayendo «' + name + '» de la nube, ' + pct + '%', 60000);
    if (cant.phase === 'load' && cant.cur?.id === id) $('cantMsg').textContent = pct < 99 ? 'Bajando de la nube, ' + pct + '%' : 'Abriendo';
  };
  tell(0);
  const bring = async f => { const b = cloudKept.get(f.h); if (b) tell(f.size); else cloudKept.set(f.h, await cloudGet(f, tell)); return cloudKept.get(f.h); };
  const got = {}, was = parts.map(p => cloudHash(st.files[p])).join();
  for (const p of parts) {
    const f = st.files[p];
    if (Array.isArray(f)) { got[p] = []; for (const x of f) got[p].push({ name: x.name, blob: await bring(x), ...(x.shift ? { shift: x.shift } : {}) }); }
    else if (p === 'coros') { const { h, size, type, ...more } = f; got[p] = { ...more, blob: await bring(f) }; }
    else got[p] = await bring(f);
  }
  cloudKept.clear();
  const now = cloudSt.get(id); // mientras bajaba pudo cambiar o eliminarse
  if (!parts.every(p => now?.need?.includes(p)) || parts.map(p => cloudHash(now.files[p])).join() !== was) return;
  for (const p of parts) {
    if (p === 'audio' ? await cloudStoreAudio(id, got[p]) : await karStore(id + '/' + p, got[p])) now.need = now.need.filter(x => x !== p);
    else { toast('⚠️ No hay espacio en este navegador para guardar el audio', 9000); if (p === 'audio') return got[p]; break; }
  }
  await cloudKeep(id, now);
  toast('✅ Listo', 1500); refreshUI();
}
async function cloudReadAudio(id) {
  await audioReady;
  return audioDB ? (await idbRun(audioDB, 'audio', 'readonly', st => st.get(id)).catch(() => null))?.blob || null : null;
}
async function cloudStoreAudio(id, blob) {
  try { await audioReady; await idbRun(audioDB, 'audio', 'readwrite', st => st.put({ id, blob })); audioSizes.set(id, blob.size); return true; }
  catch (e) { console.warn('Nube:', e); return false; }
}
// El audio de una canción que aquí no está guardado, o null.
async function cloudAudio(id) { const loose = await cloudFetch(id + '/audio'); return loose || cloudReadAudio(id); }

// ════════════════════════════════════════════
// PREPARAR LO QUE SE SUBE
// ════════════════════════════════════════════
// WAV y FLAC ocupan de cinco a diez veces más: a la nube van en MP3 de 256 kbps. El original
// se queda aquí. El codificador atrasa el sonido 1105 muestras (25 ms); se quitan antes para
// que la letra y las pistas sigan a tiempo.
const MP3_DELAY = 1105;
async function cloudSmall(blob, part) {
  if (part === 'fondo') {
    if (blob.size < 1.5e6) return blob;
    const img = await createImageBitmap(blob), k = Math.min(1, 2560 / Math.max(img.width, img.height)), c = new OffscreenCanvas(img.width * k, img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  }
  const head = new DataView(await blob.slice(0, 28).arrayBuffer()), tag = head.byteLength < 28 ? 0 : head.getUint32(0);
  if (tag !== 0x52494646 && tag !== 0x664c6143) return blob; // ni RIFF ni fLaC
  const own = tag === 0x52494646 ? head.getUint32(24, true) : 44100, sr = [32000, 44100, 48000].includes(own) ? own : 48000;
  const raw = await new OfflineAudioContext(2, 1, sr).decodeAudioData(await blob.arrayBuffer());
  if (raw.length < 3 * MP3_DELAY) return blob;
  const cut = new AudioBuffer({ length: raw.length - MP3_DELAY, numberOfChannels: Math.min(2, raw.numberOfChannels), sampleRate: sr });
  for (let c = 0; c < cut.numberOfChannels; c++) cut.copyToChannel(raw.getChannelData(c).subarray(MP3_DELAY), c);
  return new Blob(await masterJob('mp3', cut, { kbps: 256 }), { type: 'audio/mpeg' });
}
// Ficha de un archivo para la nube. Convertir tarda, así que se recuerda a qué dio lugar cada original.
async function cloudFile(blob, part, blobs, fresh) {
  const from = await cloudSum(blob);
  const known = !fresh && cloudDB && await idbRun(cloudDB, 'mp3', 'readonly', s => s.get(from)).catch(() => null);
  if (known) return { ...known, from };
  const small = await cloudSmall(blob, part), f = { h: small === blob ? from : await cloudSum(small), size: small.size, type: small.type || blob.type || '' };
  blobs.set(f.h, small);
  if (cloudDB) await idbRun(cloudDB, 'mp3', 'readwrite', s => s.put(f, from)).catch(() => {});
  return { ...f, from };
}
// Las partes que cambiaron aquí, con su ficha. «blobs» recoge los archivos por si hay que subirlos.
async function cloudLocal(id, st, song, blobs, fresh) {
  const files = { ...st.files };
  const one = async (b, part) => { const { from, ...f } = await cloudFile(b, part, blobs, fresh); if (!blobs.has(f.h)) blobs.set(f.h, null); return f; };
  for (const part of CLOUD_PARTS) {
    if (st.need.includes(part) || !st.dirty[part]) continue;
    const v = part === 'audio' ? song.audioBlob || await cloudReadAudio(id) : await karRead(id + '/' + part);
    delete files[part];
    if (!v) continue;
    if (Array.isArray(v)) { // en la mezcla el nombre identifica los ajustes de cada pista: no se toca
      files[part] = [];
      for (const x of v) { const f = await one(x.blob, part); files[part].push({ ...f, name: part === 'pistas' && f.type === 'audio/mpeg' ? x.name.replace(/\.\w+$/, '.mp3') : x.name, ...(x.shift ? { shift: x.shift } : {}) }); }
    } else if (part === 'coros') { const { blob, ...more } = v; files.coros = { ...JSON.parse(JSON.stringify(more)), ...await one(blob, part) }; }
    else files[part] = await one(v, part);
  }
  return files;
}

// ════════════════════════════════════════════
// SINCRONIZAR
// ════════════════════════════════════════════
function cloudPending(song) {
  const st = cloudSt.get(song.id);
  if (!st || (st.rev === 0 && !st.base)) return !song.trashed;
  if (st.del) return false;
  if (st.gone) return !song.trashed;
  return Object.keys(st.dirty).length > 0 || !cloudSame(cloudRecord(song), st.base);
}
// Se está usando ahora mismo en Karaoke o en Mezclar: se espera para no moverle nada.
// «Varias canciones» abre una tras otra y necesita la memoria: mientras trabaja, no se toca ninguna.
const cloudInUse = song => !!lote.busy || (kar?.song === song && !!(kar.busy || kar.src || kar.tap)) || (mezcla.song === song && !!(mezcla.busy || mezcla.run));

let cloudTimer = 0, cloudAgain = false;
function cloudTouch(ms = CLOUD_WAIT) {
  if (cloud.on === false) return;
  clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudSync, ms);
}
async function cloudSync() {
  clearTimeout(cloudTimer); cloudTimer = 0;
  if (cloud.busy) { cloudAgain = true; return; }
  cloud.busy = true; cloudAgain = false; cloudShow();
  try {
    await cloudReady; await audioReady;
    if (!db || !audioDB || !cloudDB || !hasAudioProxy()) { cloud.on = false; return; }
    for (let i = 0; !audioListReady && i < 50; i++) await sleep(200);
    if (!audioListReady) throw cloudFail('net');
    await cloudPull();
    if (cloud.on) await cloudPush();
    cloud.err = '';
  } catch (e) {
    console.warn('Nube:', e); cloud.err = e.message;
    if (!['full', 'month', 'suspended', 'session'].includes(e.code) && cloud.on !== false) cloudTimer = setTimeout(cloudSync, 90000);
  } finally {
    cloud.busy = false; cloud.text = ''; cloud.last = Date.now();
    cloud.left = cloud.on ? S.songs.filter(cloudPending).length : 0;
    cloudShow();
    if (cloudAgain) cloudTouch();
    else if (cloud.on && !cloudTimer && S.songs.some(s => cloudInUse(s) && cloudPending(s))) cloudTouch(60000);
  }
}
async function cloudPull() {
  const known = Object.fromEntries([...cloudSt].filter(([, st]) => st.rev).map(([id, st]) => [id, st.rev]));
  const r = await cloudCall('sync', { known });
  cloud.on = !!r.ready; if (!cloud.on) return;
  cloud.used = r.used; cloud.max = r.max;
  for (const id of r.lost) { // el almacén se cambió por otro: se vuelve a subir lo que hay aquí
    if (songById(+id)) await cloudKeep(+id, cloudNew(0)); else cloudForget(+id);
  }
  for (const [id, item] of Object.entries(r.items)) await (+id ? cloudTake(+id, item) : cloudSetTake(item));
}
function cloudList(song) { // en su lista, sin perder lo que suena
  const cur = S.songs[S.currentIdx], to = song.trashed ? S.trash : S.songs, from = song.trashed ? S.songs : S.trash;
  if (from.includes(song)) from.splice(from.indexOf(song), 1);
  if (!to.includes(song)) to.push(song);
  S.songs.sort((a, b) => b.id - a.id);
  if (cur) { S.currentIdx = S.songs.indexOf(cur); if (S.currentIdx < 0) { stopPlayback(); S.buffer = null; updatePP(); } }
}
// Una versión que llega de la nube. Devuelve 'later' si ahora no conviene tocar la canción.
async function cloudTake(id, item) {
  let song = songById(id), st = cloudSt.get(id);
  if (st?.del) return;
  if (song && cloudInUse(song)) return 'later';
  if (song && kar?.song === song) karFlush();
  if (item.gone) {
    if (!song) return cloudKeep(id, { rev: item.rev, gone: true });
    const edited = !song.trashed && (!st || (!st.gone && cloudPending(song)));
    if (edited) return cloudKeep(id, { ...cloudNew(item.rev), base: {} }); // aquí cambió: se conserva y vuelve a subir
    await cloudKeep(id, { rev: item.rev, gone: true });
    if (!song.trashed) trashSong(id);
    return;
  }
  const parts = CLOUD_PARTS.filter(p => item.files[p]);
  if (!song) {
    song = { ...structuredClone(item.meta), buffer: null, stemBuffers: null };
    await cloudKeep(id, { rev: item.rev, base: item.meta, files: item.files, need: parts, dirty: {} });
    cloudList(song); await cloudWrite(song); return;
  }
  if (!st || st.gone || !st.rev) st = { ...cloudNew(0), need: [] };
  let meta = item.meta, files = item.files, dirty = {};
  const mine = cloudRecord(song);
  if (!cloudSame(mine, st.base) || Object.keys(st.dirty).length) {
    const local = await cloudLocal(id, st, song, new Map());
    const both = cloudMerge(st.base, mine, item.meta, st.files, local, item.files);
    if (!both) { await cloudFork(song, st); return cloudTake(id, item); }
    meta = both.meta; files = both.files;
    for (const p of CLOUD_PARTS) if (cloudHash(files[p]) !== cloudHash(item.files[p])) dirty[p] = ++cloudTick;
  }
  // Partes que hay que bajar: las que cambiaron allá y las que aquí no están.
  const need = [];
  for (const p of CLOUD_PARTS) {
    if (dirty[p]) continue;
    if (!files[p]) { if (p !== 'audio' && await karRead(id + '/' + p)) await karStore(id + '/' + p); continue; }
    const here = p === 'audio' ? audioSizes.has(id) || !!song.audioBlob : cloudHash(files[p]) === cloudHash(st.files[p]) ? !st.need.includes(p) && !!await karRead(id + '/' + p) : await cloudIsHere(id, p, files[p], st, song);
    if (!here) need.push(p);
  }
  for (const k of Object.keys(mine)) if (!(k in meta)) delete song[k];
  const job = song.karaoke?.mvsep;
  Object.assign(song, structuredClone(meta)); if (job && song.karaoke) song.karaoke.mvsep = job;
  const mixed = mezcla.song === song && mezcla.tracks.length && (!cloudSame(mine.mezcla, meta.mezcla) || need.some(p => ['pistas', 'coros', 'mezcla'].includes(p)));
  await cloudKeep(id, { rev: item.rev, base: item.meta, files: item.files, need, dirty });
  cloudList(song); await cloudWrite(song);
  if (kar?.song === song) { // abierta en Karaoke: se muestra la versión nueva
    if ($('page-karaoke').classList.contains('active')) await openKaraoke(song); else { karStop(); kar = null; karSync(); }
  }
  if (mixed) { // y lo mismo en Mezclar
    mezcla.song = null; mezcla.tracks = [];
    if ($('page-mixer').classList.contains('active')) await mezcla.open(song); else { mezcla.draw(); mezcla.sync(); }
  }
}
// ¿Lo guardado aquí ya es lo que dice la nube?
async function cloudIsHere(id, part, f, st, song) {
  if (st.need.includes(part)) return false;
  const own = await cloudLocal(id, { files: {}, need: [], dirty: { [part]: 1 } }, song, new Map());
  return cloudHash(own[part]) === cloudHash(f);
}
async function cloudWrite(song) {
  if (song.ws && song.wsName && !workspaces().some(w => w.id === song.ws)) { store.set('pr_ws', [...workspaces(), { id: song.ws, name: song.wsName }]); renderWs(); }
  saveLS(); await idbRun(db, 'songs', 'readwrite', s => s.put(songRecord(song)));
  refreshUI(); karHistory();
}
// Las dos computadoras cambiaron lo mismo: lo de aquí pasa a ser otra canción y no se pierde nada.
async function cloudFork(song, st) {
  const old = song.id; let id = Date.now(); while (songById(id) || cloudSt.has(id)) id++;
  const audio = await cloudReadAudio(old); if (audio) await cloudStoreAudio(id, audio);
  for (const p of CLOUD_PARTS.slice(1)) { const v = st.need.includes(p) ? null : await karRead(old + '/' + p); if (v) await karStore(id + '/' + p, v); }
  const fresh = cloudNew(0); fresh.need = st.need.filter(p => st.files[p]); fresh.files = Object.fromEntries(fresh.need.map(p => [p, st.files[p]]));
  for (const p of fresh.need) delete fresh.dirty[p];
  const name = song.name;
  song.id = id; song.name = name + ' (de este dispositivo)';
  if (song.karaoke) { song.karaoke = { ...song.karaoke, uid: crypto.randomUUID(), title: song.karaoke.title }; if (kar?.song === song) kar.set.uid = song.karaoke.uid; }
  await cloudKeep(id, fresh); await cloudWrite(song);
  cloudSt.delete(old);
  toast('⚠️ Cambiaste «' + name + '» en dos dispositivos. Guardé las dos versiones: la de aquí se llama «' + song.name + '»', 12000);
}

// ── Lo que no es de una canción: el logo y el cierre de los videos, y los videos de YouTube guardados ──
// Va en el registro «0». Lo que aquí nunca se ha puesto no cuenta como cambio.
const CLOUD_SET = ['pr_kar_brand', 'pr_yt'];
function cloudSetNow() {
  const now = { id: 0 };
  for (const k of CLOUD_SET) { const v = store.get(k, null); if (v && JSON.stringify(v).length < 1e6) now[k] = v; }
  return now;
}
function cloudSetMerge(base, mine, theirs) {
  const out = { ...theirs };
  for (const k of CLOUD_SET) {
    if (!mine[k] || cloudSame(mine[k], base?.[k])) continue;
    const both = theirs[k] && !cloudSame(theirs[k], base?.[k]);
    if (!both) out[k] = mine[k];
    else if (k === 'pr_yt') out[k] = [...theirs[k], ...mine[k].filter(x => !theirs[k].some(y => y.id === x.id))];
    else if (base) out[k] = mine[k]; // lo último; en una computadora nueva manda lo que ya está en la nube
  }
  return out;
}
async function cloudSetTake(item) {
  const now = cloudSetNow(), next = cloudSetMerge(cloudSt.get(0)?.base, now, item.meta);
  const fresh = k => next[k] && !cloudSame(next[k], now[k]);
  if (fresh('pr_kar_brand')) { store.set('pr_kar_brand', next.pr_kar_brand); await karBrand.load(); karStyle.sync(); karRefresh(); }
  if (fresh('pr_yt')) { store.set('pr_yt', next.pr_yt); cant.saved = cantClean(next.pr_yt); cantList(); }
  await cloudKeep(0, { rev: item.rev, base: item.meta, files: {}, need: [], dirty: {} });
}
async function cloudSetPush() {
  for (let i = 0; i < 3; i++) {
    const st = cloudSt.get(0), meta = { ...st?.base, ...cloudSetNow() };
    if (cloudSame(meta, st?.base || { id: 0 })) return;
    const r = await cloudCall('save', { id: '0', base: st?.rev || 0, meta, files: {} });
    if (r.error === 'conflict') { if (r.item) await cloudSetTake(r.item); else cloudForget(0); continue; }
    return cloudKeep(0, { rev: r.rev, base: meta, files: {}, need: [], dirty: {} });
  }
}

async function cloudPush() {
  await cloudSetPush();
  for (const [id, st] of [...cloudSt]) if (st.del) {
    if (!st.rev) { cloudForget(id); continue; }
    const r = await cloudCall('remove', { id: String(id) });
    await cloudKeep(id, { rev: r.rev, gone: true }); if (r.used !== undefined) cloud.used = r.used;
  }
  // Primero los karaokes, lo último que se tocó delante
  const list = [...S.songs, ...S.trash].filter(cloudPending).sort((a, b) => !!b.karaoke - !!a.karaoke || (b.karaoke?.at || b.id) - (a.karaoke?.at || a.id));
  let full = null, n = 0;
  for (const song of list) {
    cloud.text = 'Guardando «' + song.name + '»' + (list.length > 1 ? ' (' + ++n + ' de ' + list.length + ')' : ''); cloudShow();
    try { await cloudSave(song); }
    catch (e) { if (e.code !== 'full') throw e; full = e; } // las que no suben audio aún caben
  }
  if (full) throw full;
}
async function cloudSave(song) {
  for (let tries = 0, fresh = false; tries < 4; tries++) {
    if (!isKept(song) || cloudInUse(song) || !cloudPending(song)) return;
    const id = song.id; let st = cloudSt.get(id);
    if (!st) await cloudKeep(id, st = cloudNew(0));
    if (st.gone) await cloudKeep(id, st = { ...cloudNew(st.rev), base: {} });
    const mark = { ...st.dirty }, base = st.rev, meta = cloudRecord(song), blobs = new Map();
    const files = await cloudLocal(id, st, song, blobs, fresh);
    if (!await cloudSend(files, blobs)) { fresh = true; continue; } // hay que volver a convertir el original
    if (!isKept(song) || song.id !== id) return;
    const r = await cloudCall('save', { id: String(id), base, meta, files });
    if (r.error === 'conflict') {
      if (!r.item) { await cloudKeep(id, cloudNew(0)); continue; }
      if (await cloudTake(id, r.item) === 'later') return;
      continue;
    }
    if (r.error === 'missing') { // ya no están allá: se suben de nuevo, o se descartan si aquí tampoco están
      for (const p of CLOUD_PARTS) if (r.missing.some(h => cloudHash(files[p]).includes(h))) { if (st.need.includes(p)) { st.need = st.need.filter(x => x !== p); delete st.files[p]; } st.dirty[p] = ++cloudTick; }
      fresh = true; continue;
    }
    const now = cloudSt.get(id); // pudo cambiar mientras subía
    now.rev = r.rev; now.base = meta; now.files = files;
    for (const p of Object.keys(mark)) if (now.dirty[p] === mark[p]) delete now.dirty[p];
    cloud.used = r.used; await cloudKeep(id, now); return;
  }
}
// Sube lo que la nube no tenga. false: hace falta un archivo que solo se recordaba convertido.
async function cloudSend(files, blobs) {
  const all = [files.audio, ...(files.pistas || []), ...(files.mezcla || []), files.coros, files.fondo].filter(f => f && blobs.has(f.h));
  if (!all.length) return true;
  const want = [...new Map(all.map(f => [f.h, { h: f.h, size: f.size }])).values()], urls = {};
  for (let i = 0; i < want.length; i += 25) Object.assign(urls, (await cloudCall('upload', { files: want.slice(i, i + 25) })).urls);
  const todo = Object.entries(urls); if (todo.some(([h]) => !blobs.get(h))) return false;
  const total = todo.reduce((n, [h]) => n + blobs.get(h).size, 0), text = cloud.text; let sent = 0;
  for (const [h, url] of todo) {
    await cloudPut(url, blobs.get(h), n => { cloud.text = text + ', ' + Math.floor((sent + n) / total * 100) + '%'; cloudShow(); });
    sent += blobs.get(h).size;
  }
  cloud.text = text;
  return true;
}

// ════════════════════════════════════════════
// PANTALLA
// ════════════════════════════════════════════
function cloudShow() {
  const card = $('cloudCard'), btn = $('cloudBtn'); if (!card) return;
  const { on, busy, text, err, left, used, max } = cloud, n = left === 1 ? '1 canción sin subir' : left + ' canciones sin subir';
  const word = busy ? text || 'Revisando la nube' : err ? 'Nube: revisar' : left ? n : 'Guardado en la nube';
  const icon = busy ? 'fa-cloud-arrow-up' : err ? 'fa-triangle-exclamation' : 'fa-cloud';
  btn.style.display = on ? '' : 'none'; btn.title = err || word; btn.innerHTML = '<i class="fas ' + icon + '"></i> <span>' + (busy ? 'Guardando en la nube' : word) + '</span>';
  $('karCloud') && ($('karCloud').textContent = on ? 'Se guardan solos en la nube y se abren en cualquier dispositivo.' : 'Se guardan solos en este navegador.');
  card.innerHTML = '<div class="card-title"><i class="fas fa-cloud"></i> Tus proyectos en la nube</div>' + (on
    ? `<div role="status"><b>${esc(word)}</b></div>${err && !busy ? `<div class="opt-note">${esc(err)}</div>` : ''}
      <div class="credits-bar" style="margin:10px 0 6px"><div class="credits-fill" style="width:${Math.min(100, used / max * 100)}%"></div></div>
      <div class="opt-note">${Math.round(used / 1e6)} de ${Math.round(max / 1e6)} MB usados. Entra a Piporadio en otra computadora o en tu celular con tu usuario y contraseña, y ahí estarán tus karaokes y canciones. Tus claves no se suben: ponlas una vez en cada dispositivo.</div>
      <button class="btn" id="cloudNow" ${busy ? 'disabled' : ''}><i class="fas fa-rotate"></i> Sincronizar ahora</button>`
    : on === false ? `<div class="opt-note">Todavía no está activada, así que tus proyectos viven solo en este navegador. Se activa una vez, es gratis y queda privada:</div>
      <ol class="opt-note" style="padding-left:20px"><li>En Vercel abre el proyecto piporadio y entra en <b>Storage</b>.</li><li>Pulsa <b>Create Storage</b>, elige <b>Blob</b> y <b>Continue</b>.</li><li>Elige <b>Private</b> y créalo conectado al proyecto.</li><li>En <b>Deployments</b>, en la última publicación, pulsa <b>⋯</b> y <b>Redeploy</b>.</li></ol>
      <button class="btn" id="cloudNow"><i class="fas fa-rotate"></i> Ya la activé</button>` : `<div class="opt-note">${esc(err || 'Revisando…')}</div>${err ? '<button class="btn" id="cloudNow"><i class="fas fa-rotate"></i> Probar otra vez</button>' : ''}`);
}

document.addEventListener('DOMContentLoaded', () => {
  cloudShow();
  $('cloudBtn').addEventListener('click', () => nav('settings'));
  $('cloudCard').addEventListener('click', e => { if (e.target.closest('#cloudNow')) cloudSync(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (cloudTimer && cloud.on) cloudSync(); } // antes de irse
    else if (cloud.on && Date.now() - cloud.last > 60000) cloudSync();
  });
  addEventListener('online', () => { if (cloud.on !== false) cloudSync(); });
  addEventListener('beforeunload', e => { if (cloud.busy && cloud.text) e.preventDefault(); });
  cloudTouch(500);
});
