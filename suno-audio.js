// ════════════════════════════════════════════
// SUNO: esperar la canción, bajar el audio y recuperar las que quedaron a medias
// ════════════════════════════════════════════
const SUNO_POLL_MS = 8000, SUNO_MAX_MS = 12 * 60000;
const SUNO_GRACE_MS = 4 * 60000;  // espera a las demás versiones cuando ya hay una lista
const AUDIO_IDLE_MS = 20000;      // sin recibir datos
const AUDIO_TOTAL_MS = 4 * 60000;

// ── Pedidos pagados cuyo audio aún no se ha guardado ──
const sunoPending = {
  list() { const l = store.get('pr_suno_pending', []); return Array.isArray(l) ? l : []; },
  // tmp: copia pública temporal del audio (solo en covers); se borra con el pedido
  add(id, base, tmp) { store.set('pr_suno_pending', [...this.list().filter(p => p.id !== id), { id, at: Date.now(), base, tmp }].slice(-20)); },
  remove(id) { dropTempAudio(this.list().find(p => p.id === id)?.tmp); store.set('pr_suno_pending', this.list().filter(p => p.id !== id)); },
};

// Lee una consulta de estado: https://udioapi.pro/docs/v2-feed
// Mientras Suno trabaja, audio_url puede ser una emisión en directo que no termina:
// una versión solo está lista cuando trae duración o lo dice extra_message.
function readSunoFeed(pd) {
  const d = pd?.data, type = d?.type || pd?.type || '';
  const raw = [d?.response_data, d?.clips, d?.songs, d?.tracks, d?.outputs, d].find(a => Array.isArray(a) && a.length)
    || (d?.audio_url || d?.url ? [d] : []);
  const text = t => String(t?.extra_message || '');
  const tracks = raw.map((t, i) => ({
    i, id: t?.id || '', url: t?.audio_url || t?.audioUrl || t?.url || t?.mp3_url || '', title: t?.title || t?.name || '', duration: +t?.duration || 0,
    done: +t?.duration > 0 || /audio generated|all generated/i.test(text(t)) || !(t?.extra_message || t?.status),
  })).filter(t => /^https:\/\//.test(t.url)).map(t => ({ ...t, done: t.done && !/^https:\/\/audiopipe\./.test(t.url) }));
  const fails = raw.map(t => t?.error_message || t?.fail_message).filter(Boolean);
  const failed = /^(ERROR|FAILED|CANCELLED)$/.test(type) || (raw.length > 0 && !tracks.length && fails.length === raw.length);
  return { failed, error: fails[0] || d?.error_message || type, tracks,
    complete: tracks.length > 0 && (tracks.every(t => t.done) || raw.some(t => /all generated/i.test(text(t)))) };
}

// Cada tipo de pedido se consulta en su ruta: https://udioapi.pro/docs/v2-upload-cover
function sunoStatusPath(workId, job) {
  const id = encodeURIComponent(workId);
  if (job === 'cover' || (!job && /^upcov/.test(workId))) return '/api/v2/upload-cover/status?task_id=' + id;
  return (job ? '/api/v2/feed' : '/api/feed') + '?workId=' + id;
}
// Envía un pedido y devuelve su WorkId.
async function submitSuno(path, body, log) {
  const res = await fetch(sunoUrl(path), {
    method: 'POST', headers: { Authorization: 'Bearer ' + getAPIKey('suno'), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await res.text();
  log('📥 HTTP ' + res.status + ': ' + text.substring(0, 120));
  let d = null; try { d = JSON.parse(text); } catch (e) { /* se avisa abajo */ }
  const code = res.ok && d?.code && d.code !== 200 ? +d.code : res.ok ? 200 : res.status;
  if (code === 402) throw new Error('SIN_CREDITOS');
  if (code === 401) throw new Error('API key inválida — ve a Ajustes');
  if (code !== 200) throw new Error('Error ' + code + ': ' + String(d?.message || d?.error || text).substring(0, 160));
  if (!d) throw new Error('Respuesta inválida: ' + text.substring(0, 80));
  const workId = d.workId || d.work_id || d.id || d.taskId || d.task_id || d.data?.workId || d.data?.task_id || d.data?.id;
  if (!workId) throw new Error('Sin workId en respuesta de udioapi.pro');
  return workId;
}

// Espera a que el pedido termine y devuelve sus versiones.
async function waitSuno(workId, log, maxMisses = 10, job = '') {
  const start = Date.now(); let firstUrl = 0, misses = 0, n = 0;
  while (Date.now() - start < SUNO_MAX_MS) {
    const secs = Math.round((Date.now() - start) / 1000);
    let pd = null;
    try {
      const res = await fetch(sunoUrl(sunoStatusPath(workId, job)),
        { headers: { Authorization: 'Bearer ' + getAPIKey('suno') }, signal: AbortSignal.timeout(30000) });
      if (res.status === 401) throw Object.assign(new Error('API key inválida — ve a Ajustes'), { final: true });
      pd = await res.json().catch(() => null);
      if (!res.ok || (pd?.code && pd.code !== 200)) {
        log('⚠️ Consulta ' + (pd?.code || res.status) + ': ' + (pd?.message || 'sin respuesta'));
        // «No existe» repetido no se arregla esperando; los fallos del servicio (5xx, 429) sí.
        const code = pd?.code || res.status;
        if ((code === 400 || code === 404) && ++misses >= maxMisses)
          throw Object.assign(new Error('udioapi.pro no encuentra el pedido ' + workId), { final: true });
        pd = null;
      } else misses = 0;
    } catch (e) {
      if (e.final) throw e;
      log('⚠️ No se pudo consultar: ' + e.message);
    }
    if (pd) {
      const r = readSunoFeed(pd);
      if (r.failed) throw Object.assign(new Error('Suno no pudo crear la canción: ' + r.error), { final: true, failed: true });
      if (r.complete) return r.tracks;
      if (r.tracks.length) {
        firstUrl = firstUrl || Date.now();
        if (Date.now() - firstUrl > SUNO_GRACE_MS) { const ok = r.tracks.filter(t => t.done); return ok.length ? ok : r.tracks; }
      }
      if (n++ % 3 === 0) log('⏳ ' + secs + 's — ' + (r.tracks.length ? 'Suno está terminando el audio...' : 'Suno procesando...'));
    }
    await sleep(SUNO_POLL_MS);
  }
  throw new Error('Suno tardó más de 12 minutos. Recupérala luego desde la lista de canciones, sin volver a pagar');
}

// ── Descarga ──
async function fetchAudio(url, options) {
  const ctl = new AbortController(), t0 = Date.now();
  let timer; const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), AUDIO_IDLE_MS); };
  alive();
  try {
    const res = await fetch(url, { ...options, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const reader = res.body.getReader(), parts = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); alive();
      if (Date.now() - t0 > AUDIO_TOTAL_MS) { ctl.abort(); throw new Error('la descarga no termina'); }
    }
    const type = res.headers.get('content-type') || '';
    const blob = new Blob(parts, { type: type.startsWith('audio/') ? type : 'audio/mpeg' });
    if (blob.size < 1000) throw new Error('llegó un archivo vacío');
    return blob;
  } catch (e) {
    throw ctl.signal.aborted ? new Error('el servidor dejó de responder') : e;
  } finally { clearTimeout(timer); }
}
const hasAudioProxy = () => location.hostname.includes('vercel.app');
// Baja el audio. Si el navegador no puede hacerlo directamente, lo pide a través de Piporadio.
async function downloadSuno(url, log) {
  const ways = [['directa', url]];
  if (hasAudioProxy()) ways.push(['por Piporadio', '/api/proxy?service=audio&path=' + encodeURIComponent(url)]);
  let last;
  for (const [name, u] of ways) {
    log('📥 Descarga ' + name + '...');
    try { const b = await fetchAudio(u); log('✅ ' + Math.round(b.size / 1024) + ' KB recibidos'); return b; }
    catch (e) { last = e; log('⚠️ Descarga ' + name + ': ' + e.message); }
  }
  throw last;
}

// Añade a la librería las versiones de un pedido. Si una no se puede bajar, queda con su
// enlace (suena mientras dure) y el pedido sigue pendiente para recuperarla después.
async function deliverSuno(workId, tracks, base, log, onFirst) {
  let main = null, missing = 0;
  for (const [n, t] of tracks.entries()) {
    let song = [...S.songs, ...S.trash].find(s => s.workId === workId && s.track === t.i && !s.voiceOf);
    if (song && audioSizes.has(song.id)) { main = main || song; continue; }
    let blob = null, buffer = null;
    try { blob = await downloadSuno(t.url, log); } catch (e) { missing++; }
    if (blob) try { buffer = await getCtx().decodeAudioData(await blob.arrayBuffer()); } catch (e) { /* lo toca el reproductor nativo */ }
    const audio = { buffer, audioBlob: blob, audioUrl: t.url, duration: Math.round(buffer?.duration || t.duration || base.duration || 0) };
    if (song) Object.assign(song, audio);
    else {
      const name = base.name || t.title || genName();
      song = { ...base, ...audio, id: main ? main.id - n : Date.now(), name: n ? name + ' (' + (n + 1) + ')' : name, workId, track: t.i, audioId: t.id,
        stemBuffers: null, artSeed: Math.random() * 10000 | 0, createdAt: new Date().toISOString(), source: 'suno' };
      addSong(song);
      const at = main ? S.songs.indexOf(main) : -1;
      if (at > 0) { // detrás de la principal, que es la que se escucha primero
        const cur = S.songs[S.currentIdx];
        S.songs.splice(at, 0, S.songs.shift());
        if (cur) S.currentIdx = S.songs.indexOf(cur);
        refreshUI();
      }
    }
    const first = !main; main = main || song;
    const saving = blob ? saveAndTell(song, '🎵 «' + song.name + '» está lista')
      : saveDB(song).then(() => { toast('⚠️ «' + song.name + '» se puede escuchar, pero falta guardar su audio. Usa «Recuperar» en la lista', 9000); return 'sin-audio'; });
    if (first) onFirst?.(song, saving);
    const saved = await saving;
    if (blob && saved !== 'ok') missing++;
  }
  if (!missing) sunoPending.remove(workId);
  return main;
}

// ── Recuperar un pedido ya pagado (no gasta créditos) ──
async function recoverSuno(id) {
  const workId = String(id || '').trim();
  if (!/^[\w-]{6,100}$/.test(workId)) { toast('✍️ Escribe el WorkId de la canción'); return; }
  if ($('genBtn').disabled) { toast('⏳ Espera a que termine la canción que se está creando'); return; }
  if (!getAPIKey('suno')) { toast('🔑 Guarda primero tu clave de udioapi.pro'); return; }
  const saved = sunoPending.list().find(p => p.id === workId);
  const base = saved?.base || { genre: 'Suno', orchStyle: '', bpm: 120, key: 'C maj', prompt: '', lyrics: '', duration: 0 };
  const box = $('genLog'), log = msg => { box.innerHTML += '> ' + esc(msg) + '<br>'; box.scrollTop = box.scrollHeight; console.log('[SUNO]', msg); };
  nav('generate'); setCreateBusy(base.name || 'Canción recuperada');
  $('genProg').classList.add('on'); box.innerHTML = '';
  log('🔄 Recuperando el pedido ' + workId);
  try {
    if (!saved) sunoPending.add(workId, base);
    await deliverSuno(workId, await waitSuno(workId, log, 2, base.job), base, log);
  } catch (e) {
    if (e.failed || !saved) sunoPending.remove(workId);
    log('⚠️ ' + e.message); toast('⚠️ ' + e.message, 9000);
  } finally { setCreateBusy(null); }
}
async function forgetSuno(id) {
  if (!await ask('¿Quitar este aviso?', { text: 'La canción ya no se podrá recuperar desde aquí.', ok: 'Quitar', danger: true })) return;
  sunoPending.remove(id); renderStudio();
}
const pendingHTML = () => sunoPending.list().map(p => `<div class="st-row pend" data-work="${esc(p.id)}"><span class="st-art"><i class="fas fa-clock-rotate-left"></i></span>
  <div class="st-info"><div class="st-name"><b>${esc(p.base?.name || 'Canción de Suno')}</b></div><div class="st-desc">Ya pagada, falta su audio</div></div>
  <button class="btn" data-act="recover">Recuperar</button><button class="st-ic sm" data-act="forget" title="Quitar aviso" aria-label="Quitar aviso"><i class="fas fa-xmark"></i></button></div>`).join('');
