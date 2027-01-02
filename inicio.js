'use strict';
// Inicio, Librería, menú del celular, avisos y preguntas de toda la app.
// Se carga después de studio.js y karaoke.js.

// ════════════════════════════════════════════
// AVISOS Y PREGUNTAS
// ════════════════════════════════════════════
// Los avisos empiezan con un emoji que dice de qué tipo son: se cambia por un icono.
function toastParts(msg) {
  const m = /^(\p{Extended_Pictographic}\uFE0F?)\s*(.*)$/su.exec(String(msg)) || [0, '', String(msg)];
  const kind = /^[⚠❌]/u.test(m[1]) ? 'warn' : m[1].startsWith('✅') ? 'ok' : 'info';
  return { kind, text: m[2] };
}
function toast(msg, ms = 3200) {
  const el = $('toast'), { kind, text } = toastParts(msg);
  el.innerHTML = '<i class="fas fa-' + { ok: 'circle-check', warn: 'triangle-exclamation', info: 'circle-info' }[kind] + '"></i><span></span>';
  el.lastChild.textContent = text; el.className = 'toast on ' + kind;
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), ms);
}

// Sustituyen a confirm() y prompt(). ask devuelve true o false; askText, el texto o null.
let asking = null;
function askOpen(title, { text = '', ok = 'Aceptar', danger = false, value = null }) {
  asking?.(null);
  return new Promise(done => {
    const box = $('askModal'), from = document.activeElement, input = $('askInput');
    $('askTitle').textContent = title; $('askText').textContent = text; $('askText').hidden = !text;
    input.hidden = value === null; input.value = value || ''; input.setAttribute('aria-label', title);
    $('askOk').textContent = ok; $('askOk').classList.toggle('danger', danger);
    box.classList.add('on'); (value === null ? $(danger ? 'askNo' : 'askOk') : input).focus(); if (value) input.select();
    asking = yes => { asking = null; box.classList.remove('on'); from?.focus?.(); done(yes ? (value === null ? true : input.value.trim()) : null); };
  });
}
const ask = async (title, opts = {}) => !!await askOpen(title, opts);
const askText = (title, value = '', ok = 'Guardar') => askOpen(title, { value, ok });

// ════════════════════════════════════════════
// TARJETAS DE CANCIONES
// ════════════════════════════════════════════
const songLacksAudio = s => audioListReady && !audioSizes.has(s.id) && !s.buffer && !s.audioBlob && !(typeof cloudHas === 'function' && cloudHas(s.id, 'audio'));
function cardHTML(s) {
  const name = esc(s.name || 'Sin título'), sub = [s.genre && s.genre !== 'Audio' ? s.genre : modelName(s), s.duration && fmtT(s.duration)].filter(Boolean).join(' · ');
  return `<article class="scard ${S.songs[S.currentIdx] === s ? 'playing' : ''}" data-id="${s.id}">
    <button class="sart" data-act="play" aria-label="Reproducir ${name}"><canvas width="180" height="180"></canvas><span class="sart-ov"><span class="splay"><i class="fas fa-play"></i></span></span></button>
    <div class="sinfo"><div><div class="stitle" title="${name}">${name}</div><div class="smeta"><span>${esc(sub)}</span>${s.karaoke ? '<em>Karaoke</em>' : ''}${songLacksAudio(s) ? '<em class="warn" title="El audio de esta canción no está guardado en este navegador">Sin audio</em>' : ''}</div></div>
      <button class="st-ic sm" data-act="menu" aria-haspopup="menu" aria-label="Opciones de ${name}"><i class="fas fa-ellipsis-vertical"></i></button></div></article>`;
}
function fillGrid(box, songs, none) {
  box.innerHTML = songs.length ? songs.map(cardHTML).join('') : `<div class="empty"><i class="fas fa-music"></i><p>${none}</p></div>`;
  box.querySelectorAll('article').forEach(a => { const s = songById(+a.dataset.id); drawArt(a.querySelector('canvas'), s.artSeed || s.id % 9999); });
}

// ════════════════════════════════════════════
// INICIO
// ════════════════════════════════════════════
// Qué falta para terminar un karaoke. has: tiene guardada la pista sin voz.
function karStep(k, has) {
  return !has ? 'Falta la pista sin voz' : !k.lines?.length ? 'Falta sincronizar la letra' : k.made ? 'Video creado' : 'Listo para crear el video';
}
// La portada de un karaoke: un momento de su letra, con su propio aspecto.
async function karCover(canvas, s, pic) {
  const image = pic ? await karGet(s.id + '/fondo').then(b => b && createImageBitmap(b)).catch(() => null) : null;
  const look = { title: s.name, artist: '', theme: 'noche', ...s.karaoke, image };
  await karFontReady(look);
  const big = document.createElement('canvas'); big.width = KAR.W; big.height = KAR.H; // se dibuja a tamaño real y se encoge
  const g = big.getContext('2d'), scene = karScene(g, s.karaoke.lines || [], look), row = scene.rows[1] || scene.rows[0];
  karDraw(g, scene, row ? (row.a + row.b) / 2 : 0, s.duration || 200);
  canvas.getContext('2d').drawImage(big, 0, 0, canvas.width, canvas.height);
}
let homeRun = 0;
async function renderHome() {
  const run = ++homeRun, recent = S.songs.slice(0, 6);
  $('homeSongs').hidden = !S.songs.length; $('homeFirst').hidden = !!S.songs.length;
  fillGrid($('homeGrid'), recent, '');
  const list = S.songs.filter(s => s.karaoke).sort((a, b) => (b.karaoke.at || 0) - (a.karaoke.at || 0)).slice(0, 3);
  $('homeKar').hidden = !list.length; if (!list.length) { $('homeKarList').innerHTML = ''; return; }
  await karReady;
  const keys = new Set(karDB ? await idbRun(karDB, 'cosas', 'readonly', st => st.getAllKeys()).catch(() => []) : []);
  if (run !== homeRun) return;
  $('homeKarList').innerHTML = list.map(s => `<button class="hk" data-id="${s.id}"><canvas width="640" height="360"></canvas><b>${esc(s.karaoke.title || s.name)}</b><small>${karStep(s.karaoke, keys.has(s.id + '/pistas') || (typeof cloudHas === 'function' && cloudHas(s.id, 'pistas')))}</small></button>`).join('');
  for (const s of list) {
    const c = $('homeKarList').querySelector(`[data-id="${s.id}"] canvas`);
    if (c) await karCover(c, s, keys.has(s.id + '/fondo'));
    if (run !== homeRun) return;
  }
}

// En Masterizar, antes de elegir un archivo: las últimas canciones.
function renderMasterPick() {
  const list = S.songs.filter(s => !songLacksAudio(s) && s.source !== 'master').slice(0, 12), loaded = $('masterWaveWrap').style.display !== 'none';
  $('masterPick').hidden = loaded || !list.length;
  if (!loaded) fillGrid($('masterGrid'), list, '');
}

// ════════════════════════════════════════════
// LIBRERÍA
// ════════════════════════════════════════════
const LIB_KINDS = { all: () => true, karaoke: s => !!s.karaoke, suno: s => s.source === 'suno', upload: s => s.source === 'upload', master: s => s.source === 'master', like: s => s.vote === 1 };
function libFilter(songs, { q = '', kind = 'all', sort = 'new' }) {
  const plain = t => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), words = plain(q).split(/\s+/).filter(Boolean);
  const list = songs.filter(s => { const t = plain([s.name, s.genre, s.prompt, s.lyrics, s.karaoke?.artist].join(' ')); return LIB_KINDS[kind](s) && words.every(w => t.includes(w)); });
  return list.sort((a, b) => sort === 'name' ? (a.name || '').localeCompare(b.name || '', 'es') : sort === 'old' ? a.id - b.id : b.id - a.id);
}
function renderLibrary() {
  const kind = $('libKinds').dataset.v || 'all', list = libFilter(S.songs, { q: val('libQ'), kind, sort: $('libSort').value });
  $('libKinds').querySelectorAll('button').forEach(b => { b.hidden = b.dataset.v !== 'all' && b.dataset.v !== kind && !S.songs.some(LIB_KINDS[b.dataset.v]); });
  fillGrid($('libGrid'), list, S.songs.length ? 'Ninguna canción coincide con lo que buscas' : 'Aquí aparecerán las canciones que crees o subas');
}

// Todas las canciones en un ZIP, con su formato original.
const ZIP_MAX = 3.5e9; // el formato ZIP de karZip llega a 4 GB
function zipNames(names) { // sin nombres repetidos
  const used = new Set();
  return names.map(n => { const [, base, ext] = /^(.*?)(\.\w+)?$/s.exec(n); let x = n; for (let i = 2; used.has(x.toLowerCase()); i++) x = `${base} (${i})${ext || ''}`; used.add(x.toLowerCase()); return x; });
}
async function exportAllLibrary() {
  if (!S.songs.length) { toast('⚠️ Tu Librería está vacía'); return; }
  const files = []; let lost = 0, size = 0;
  for (const [i, s] of S.songs.entries()) {
    toast('📦 Reuniendo las canciones, ' + (i + 1) + ' de ' + S.songs.length, 60000);
    const f = songLacksAudio(s) ? null : await songFile(s).catch(() => null);
    if (!f) { lost++; continue; }
    if ((size += f.size) > ZIP_MAX) { toast('⚠️ Tus canciones ocupan demasiado para un solo ZIP. Descárgalas desde el menú de cada una', 9000); return; }
    files.push(f);
  }
  if (!files.length) { toast('⚠️ Ninguna canción tiene audio guardado'); return; }
  try {
    const names = zipNames(files.map(f => f.name));
    triggerDownload(await karZip(files.map((blob, i) => ({ name: names[i], blob }))), APP_NAME + ', mis canciones.zip');
    toast(lost ? '⚠️ ZIP descargado. ' + (lost === 1 ? 'Una canción no tiene' : lost + ' canciones no tienen') + ' audio guardado y quedó fuera' : '✅ ZIP descargado con ' + files.length + (files.length === 1 ? ' canción' : ' canciones'), 7000);
  } catch (e) { console.error('ZIP:', e); toast('⚠️ No se pudo crear el ZIP: ' + e.message, 9000); }
}

// ════════════════════════════════════════════
// AL CAMBIAR DE PANTALLA O DE CANCIÓN
// ════════════════════════════════════════════
const PAGES = { home: 'Inicio', generate: 'Crear canción', ocasion: 'Canción para regalar', voiceseed: 'Mi voz', mixer: 'Mezclar', master: 'Masterizar', karaoke: 'Karaoke', cantar: 'Cantar', library: 'Librería', clientes: 'Clientes', settings: 'Ajustes' };
function pageShown(p) {
  document.body.dataset.page = p; document.title = (PAGES[p] ? PAGES[p] + ' · ' : '') + APP_NAME;
  if (p !== 'karaoke' && kar) { if (kar.tap) karTapEnd(); karStop(); }
  mezcla.shown(p === 'mixer');
  cantShown(p === 'cantar');
  if (p === 'ocasion') ocaSync(); // la clave de Claude pudo cambiar en Ajustes
  document.querySelectorAll('.nav-item[aria-current],.tabbar [aria-current]').forEach(b => b.removeAttribute('aria-current'));
  document.querySelector('.nav-item.active')?.setAttribute('aria-current', 'page');
  (document.querySelector(`.tabbar [data-p="${p}"]`) || $('tabMore')).setAttribute('aria-current', 'page');
  if (p === 'clientes') clientes.shown();
  if (p === 'home') renderHome(); else if (p === 'library') renderLibrary(); else if (p === 'master') renderMasterPick();
}
// Sin canción elegida, el reproductor no ocupa sitio.
function syncPlayer() { document.body.classList.toggle('no-song', S.currentIdx < 0); }

document.addEventListener('DOMContentLoaded', () => {
  const box = document.createElement('div'); box.className = 'modal-bg'; box.id = 'askModal';
  box.innerHTML = `<form class="modal" role="alertdialog" aria-modal="true" aria-labelledby="askTitle" aria-describedby="askText"><div class="modal-title" id="askTitle"></div><p class="modal-sub" id="askText"></p>
    <input class="inp" id="askInput" maxlength="120" autocomplete="off"><div class="ask-b"><button type="button" class="btn" id="askNo">Cancelar</button><button class="btn-pri" id="askOk"></button></div></form>`;
  document.body.append(box);
  box.firstChild.addEventListener('submit', e => { e.preventDefault(); asking?.(true); });
  $('askNo').addEventListener('click', () => asking?.(null));
  box.addEventListener('pointerdown', e => { if (e.target === box) asking?.(null); });
  document.addEventListener('keydown', e => {
    if (!asking) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); asking(null); }
    else if (e.key === 'Tab') { // el foco no sale de la ventana
      const all = [...box.querySelectorAll('input,button')].filter(x => !x.hidden), i = all.indexOf(document.activeElement);
      e.preventDefault(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    }
  }, true);

  for (const id of ['homeGrid', 'libGrid']) $(id).addEventListener('click', songAction);
  $('masterGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'), s = b && songById(+b.closest('[data-id]').dataset.id); if (!s) return;
    if (b.dataset.act === 'menu') return songAction(e);
    SONG_ACTIONS.master[2](s);
  });
  $('homeKarList').addEventListener('click', e => { const s = songById(+e.target.closest('[data-id]')?.dataset.id); if (s) openKaraoke(s); });
  $('libQ').addEventListener('input', renderLibrary); $('libSort').addEventListener('change', renderLibrary);
  $('libKinds').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { markSeg('libKinds', b.dataset.v); renderLibrary(); } });
  $('libMore').addEventListener('click', e => { e.stopPropagation(); popMenu($('libMore'), [['fa-file-zipper', 'Descargar todo en un ZIP', exportAllLibrary], ['fa-trash', 'Vaciar la Librería', clearLib]]); });
  document.querySelector('.tabbar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.p) return nav(b.dataset.p);
    e.stopPropagation();
    popMenu(b, [['fa-microphone-lines', 'Cantar', () => nav('cantar')], ...(CLIENT ? [] : [['fa-gift', 'Para una ocasión', () => nav('ocasion')], ['fa-dna', 'Mi voz', () => nav('voiceseed')], ['fa-user', 'Clientes', () => nav('clientes')]]), ['fa-sliders', 'Mezclar', () => nav('mixer')], ['fa-compact-disc', 'Masterizar', () => nav('master')], ['fa-gear', 'Ajustes', () => nav('settings')], ['fa-circle-half-stroke', isDark() ? 'Fondo claro' : 'Fondo oscuro', toggleTheme]]);
  });
  markSeg('libKinds', 'all'); pageShown('home'); syncPlayer();
});
