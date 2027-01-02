'use strict';
// Crear canción: estilos listos, etiquetas, ayuda para describir, referencia y pista de voz grabada.
// Nada de esto inventa datos: lo que no se puede medir en el audio, no se muestra.

// ── Notas y tonalidades en español ──
const KEY_ES = { C: 'Do', 'C#': 'Do♯', D: 'Re', Eb: 'Mi♭', E: 'Mi', F: 'Fa', 'F#': 'Fa♯', G: 'Sol', Ab: 'La♭', A: 'La', Bb: 'Si♭', B: 'Si' };
const keyName = k => { const [n, m] = (k || '').split(' '); return KEY_ES[n] ? KEY_ES[n] + (m === 'min' ? ' menor' : ' mayor') : k || ''; };
const noteName = m => Object.values(KEY_ES)[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); // 60: Do4

// ── Estilos listos ──
// Pone descripción, velocidad, tonalidad y género. Nunca pisa lo que escribió la persona.
const isStyleText = t => Object.values(TEMPLATES).some(s => s.prompt === t.trim());
// El texto de un estilo habla de una voz de hombre: se adapta a «Mujer» y a «sin voz». El de la persona no se toca.
function styleVoice(f) {
  const t = f.prompt || ''; if (!isStyleText(t)) return t;
  if (f.instrumental) return t.split(/(?<=\.) /).filter(x => !/^(Voz|Dos voces|Dúo)/.test(x)).join(' ').replace(/, coros a tres voces[^.]*/, '');
  return f.gender !== 'female' ? t : t.replace(/voces masculinas/i, 'voces femeninas').replace(/voces de tenor/i, 'voces femeninas').replace(/masculina( de (tenor|barítono))?/i, 'femenina');
}
function applyTemplate(key) {
  const t = TEMPLATES[key], ta = $('songPrompt'), on = document.querySelector('.tpl-card.sel'), off = on?.dataset.tpl === key;
  markStyle(off ? '' : key);
  if (off) { // segundo toque: se quita
    if (isStyleText(ta.value)) ta.value = '';
    $('orchStyle').value = 'auto'; $('bpmInput').value = 120; $('keyInput').value = 'C maj';
    return syncCreate();
  }
  const own = ta.value.trim() && !isStyleText(ta.value);
  if (!own) ta.value = t.prompt;
  $('bpmInput').value = t.bpm; $('keyInput').value = t.key; $('orchStyle').value = t.orchStyle;
  if (own) $('orchStyle').dataset.hand = t.orchStyle; else delete $('orchStyle').dataset.hand;
  syncCreate();
  toast(own ? '🎵 ' + t.name + ': se conserva tu descripción, con ' + t.bpm + ' BPM y ' + keyName(t.key) : '🎵 ' + t.name + ' · ' + t.bpm + ' BPM · ' + keyName(t.key));
}
function markStyle(key) {
  document.querySelectorAll('.tpl-card').forEach(c => { const on = c.dataset.tpl === key; c.classList.toggle('sel', on); c.setAttribute('aria-pressed', on); });
}

// ── Etiquetas: añadir y quitar de la descripción ──
function addTag(el, text) {
  const ta = $('songPrompt'), on = el.classList.toggle('on'); el.setAttribute('aria-pressed', on);
  if (on) ta.value += (ta.value.trim() ? ', ' : '') + text;
  else ta.value = ta.value.replace(', ' + text, '').replace(new RegExp('^' + text + '(, )?'), '');
  syncCreate();
}
// Si se borra el texto a mano, la etiqueta se apaga
const syncTags = () => document.querySelectorAll('#promptTags .on').forEach(e => { if (!$('songPrompt').value.includes(e.textContent)) { e.classList.remove('on'); e.setAttribute('aria-pressed', false); } });
function addToPrompt(text) { const ta = $('songPrompt'), t = ta.value.trim(); if (!t.includes(text)) ta.value = t ? t.replace(/[.,;]$/, '') + '. ' + text : text; syncCreate(); }

// ── Ayuda para describir ──
function buildAutoPrompt() {
  const v = id => $(id).value.trim(), theme = v('apbTheme');
  const t = [v('apbMood') && 'Ambiente ' + v('apbMood'), v('apbTempo') && 'Ritmo ' + v('apbTempo'), v('apbInstr') && 'Con ' + v('apbInstr'), v('apbVocal'), theme && 'Trata de ' + theme]
    .filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1)).join('. ');
  $('apbGenerated').textContent = t && t + '.'; $('apbGenerated').classList.toggle('on', !!t);
  $('apbActions').style.display = t ? 'flex' : 'none';
}
async function useAutoPrompt() {
  const ta = $('songPrompt');
  if (ta.value.trim() && !isStyleText(ta.value) && !await ask('¿Reemplazar tu descripción?', { text: 'Se cambia por el texto que acabas de armar.', ok: 'Reemplazar' })) return;
  ta.value = $('apbGenerated').textContent; markStyle(''); syncCreate();
  ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); ta.focus({ preventScroll: true });
}
async function buildAutoPromptAI() {
  const el = $('apbGenerated'), before = el.textContent, btn = $('apbAI'), html = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mejorando...';
  try { const t = await askBetterPrompt(before); if (el.textContent === before) el.textContent = t; }
  catch (e) { toast('⚠️ ' + e.message, 6000); }
  btn.disabled = false; btn.innerHTML = html;
}
function clearAPB() { ['apbMood', 'apbTempo', 'apbInstr', 'apbVocal', 'apbTheme'].forEach(id => { $(id).value = ''; }); buildAutoPrompt(); }

// ── Parecida a otra canción ──
// Mide velocidad, tonalidad y color del sonido. El género y los instrumentos no se pueden saber
// midiendo, así que se le preguntan a la persona.
const refSong = {
  file: null, data: null,
  async load(file) {
    if (!file || this.busy) return;
    this.clear(); this.busy = true; $('refDrop').classList.add('busy'); $('refDropT').textContent = 'Escuchando «' + file.name + '»...';
    try {
      const buf = await getCtx().decodeAudioData(await file.arrayBuffer()).catch(() => { throw new Error('No se pudo leer este archivo. Prueba con un MP3 o WAV'); });
      this.data = await masterJob('listen', buf); this.file = file;
      $('refAudio').src = URL.createObjectURL(file); this.show();
    } catch (e) { toast('⚠️ ' + e.message, 6000); }
    this.busy = false; $('refDrop').classList.remove('busy'); $('refDropT').textContent = 'Elige una canción de referencia';
    $('refIn').value = '';
  },
  // Cómo suena frente a una grabación comercial media. Solo se dice lo que se aparta con claridad.
  color(d) {
    const a = [d.low > 3.5 ? 'graves fuertes' : d.low < -6 ? 'graves ligeros' : '', d.high > 3.5 ? 'sonido brillante' : d.high < -6 ? 'sonido apagado' : '', d.corr < 0.45 ? 'sonido muy abierto a los lados' : ''].filter(Boolean);
    return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a.at(-1);
  },
  show() {
    const d = this.data, color = this.color(d), other = d.bpm && (d.bpm < 100 ? d.bpm * 2 : Math.round(d.bpm / 2));
    $('refBox').hidden = !d; $('refDrop').hidden = !!d;
    $('refName').textContent = this.file.name.replace(/\.[^.]+$/, '');
    $('refBpm').textContent = d.bpm ? d.bpm + ' BPM' : 'No está clara';
    $('refOther').hidden = !d.bpm; $('refOther').textContent = d.bpm ? 'Cambiar a ' + other : '';
    $('refKey').textContent = d.key ? keyName(d.key) : 'No está clara';
    $('refDur').textContent = fmtT(d.sec); $('refColor').textContent = color ? color[0].toUpperCase() + color.slice(1) : 'Equilibrado';
  },
  other() { const d = this.data; d.bpm = d.bpm < 100 ? d.bpm * 2 : Math.round(d.bpm / 2); this.show(); },
  use() {
    const d = this.data, color = this.color(d), sel = $('refGenre');
    if (d.bpm) $('bpmInput').value = d.bpm;
    if (d.key) $('keyInput').value = d.key;
    if (sel.value) { $('orchStyle').value = sel.value; $('orchStyle').dataset.hand = sel.value; }
    if (color) addToPrompt('Con ' + color);
    syncCreate();
    const got = [d.bpm && 'velocidad', d.key && 'tonalidad', sel.value && 'género', color && 'color del sonido'].filter(Boolean);
    toast(got.length ? '✅ En tu canción: ' + got.join(', ') : '⚠️ No se pudo medir nada claro. Elige el género y descríbela');
  },
  clear() {
    this.file = this.data = null; const a = $('refAudio'); a.pause(); if (a.src) URL.revokeObjectURL(a.src); a.removeAttribute('src');
    $('refBox').hidden = true; $('refDrop').hidden = false; $('refGenre').value = '';
  },
};

// ── Pista de voz grabada ──
// raw es la toma original. Cada cambio parte de ella, así se puede deshacer y no se acumula.
// Lo que suena aquí es lo mismo que va a los bocetos, a Mezclar y a la exportación (S.recBuffer).
const take = {
  raw: null, blob: null, out: null, tone: 0, fix: false,
  set(buf, blob) { Object.assign(this, { raw: buf, blob, out: blob, tone: 0, fix: false }); S.recBuffer = buf; this.sync(); },
  drop() { this.set(null, null); },
  async apply(change) {
    if (!this.raw || this.busy) return;
    const was = { tone: this.tone, fix: this.fix }, raw = this.raw; Object.assign(this, change); this.busy = true; this.sync(); stopTakes();
    try {
      let b = raw;
      if (this.tone) b = await toneShift(b, this.tone, true, () => {});
      if (this.fix) b = await voiceFix(b);
      const blob = b === raw ? this.blob : await bufferToWAV(b);
      if (this.raw === raw) { S.recBuffer = b; this.out = blob; } // mientras tanto pudo grabar otra
    } catch (e) { Object.assign(this, was); toast('⚠️ ' + e.message, 6000); }
    this.busy = false; this.sync();
  },
  sync() {
    $('recPlay').classList.toggle('on', !!this.raw); if (!this.raw) return;
    $('recDur').textContent = fmtT(this.raw.duration);
    $('takeFix').checked = this.fix; $('takeTone').textContent = this.busy ? 'Preparando...' : toneText(this.tone);
    $('recPlay').querySelectorAll('button,input').forEach(e => { e.disabled = !!this.busy; });
    $('takeDown').disabled ||= this.tone <= -6; $('takeUp').disabled ||= this.tone >= 6;
  },
  step(n) { this.apply({ tone: Math.max(-6, Math.min(6, this.tone + n)) }); },
  async mix() { nav('mixer'); await mezcla.rec(); },
};
// Voz más limpia y pareja: quita retumbos y eses, empareja el volumen y añade presencia y un poco de eco.
async function voiceFix(buf) {
  const sr = buf.sampleRate, o = new OfflineAudioContext(2, buf.length, sr), src = o.createBufferSource(); src.buffer = buf;
  const eq = (type, f, gain = 0, Q = 0.7) => { const n = o.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = Q; n.gain.value = gain; return n; };
  const comp = (threshold, ratio, knee, attack, release) => { const n = o.createDynamicsCompressor(); Object.entries({ threshold, ratio, knee, attack, release }).forEach(([k, v]) => { n[k].value = v; }); return n; };
  const end = [src, eq('highpass', 100), eq('peaking', 6500, -6, 4), eq('lowshelf', 250, -2), eq('peaking', 3000, 3, 1.2), eq('highshelf', 12000, 2), comp(-20, 4, 8, 0.003, 0.12), comp(-10, 2, 12, 0.015, 0.25)].reduce((a, b) => (a.connect(b), b));
  const ir = o.createBuffer(2, Math.ceil(sr * 1.4), sr), dry = Math.ceil(sr * 0.018);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = dry; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.5; }
  const rev = o.createConvolver(), wet = o.createGain(), out = comp(-1.5, 20, 0, 0.001, 0.08); rev.buffer = ir; wet.gain.value = 0.16;
  end.connect(out); end.connect(rev); rev.connect(wet); wet.connect(out); out.connect(o.destination); src.start();
  return o.startRendering();
}

// ── Mi voz: qué notas da ──
const voiceKind = m => m < 52 ? 'grave' : m < 60 ? 'media' : 'aguda'; // por la nota más frecuente al cantar
let voiceInfo = null;
async function analyzeVoiceSeed() {
  if (!vsRecBuffer) return toast('⚠️ Graba primero tu voz');
  const btn = $('vsAnalyzeBtn'), buf = vsRecBuffer; btn.disabled = true;
  try {
    const v = await masterJob('voice', buf); if (buf !== vsRecBuffer) return;
    voiceInfo = v; $('vsMapping').style.display = 'block'; $('vsMapOk').hidden = !v;
    $('vsMapNote').textContent = !v ? 'No se distinguen notas. Canta una estrofa completa, sin música de fondo y más cerca del micrófono.'
      : v.lufs < -35 ? 'La grabación quedó muy bajita. Acércate al micrófono y vuelve a grabar antes de clonar tu voz.'
      : v.sec < 20 ? 'Solo hay ' + Math.round(v.sec) + ' segundos de canto. Con más, la medida es más fiel.' : 'Medido en ' + Math.round(v.sec) + ' segundos de canto.';
    if (v) { $('vsLow').textContent = noteName(v.low); $('vsMid').textContent = noteName(v.mid); $('vsHigh').textContent = noteName(v.high); $('vsKind').textContent = 'Voz ' + voiceKind(v.mid); }
  } catch (e) { toast('⚠️ ' + e.message); }
  finally { btn.disabled = false; }
}
function useVoiceInfo() {
  nav('generate'); addToPrompt('Melodía para una voz ' + voiceKind(voiceInfo.mid) + ', cómoda entre ' + noteName(voiceInfo.low) + ' y ' + noteName(voiceInfo.high));
  toast('✅ Añadido a la descripción de tu canción');
}

document.addEventListener('DOMContentLoaded', () => {
  $('tplGrid').innerHTML = Object.entries(TEMPLATES).map(([k, t]) => `<button class="tpl-card" data-tpl="${k}" aria-pressed="false"><b>${t.name}</b><small>${t.sub}</small></button>`).join('');
  $('tplGrid').addEventListener('click', e => { const b = e.target.closest('.tpl-card'); if (b) applyTemplate(b.dataset.tpl); });
  $('promptTags').addEventListener('click', e => { const b = e.target.closest('.tag'); if (b) addTag(b, b.textContent); });
  $('songPrompt').addEventListener('input', syncTags);
  $('keyInput').innerHTML = ['maj', 'min'].flatMap(m => Object.keys(KEY_ES).map(n => `<option value="${n} ${m}">${keyName(n + ' ' + m)}</option>`)).join('');
  $('refGenre').innerHTML = '<option value="">Elige el género</option>' + [...$('orchStyle').querySelectorAll('optgroup')].map(g => g.outerHTML).join('');
  const drop = $('refDrop');
  ['dragover', 'dragleave', 'drop'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.toggle('over', n === 'dragover'); if (n === 'drop') refSong.load(e.dataTransfer.files[0]); }));
  for (const [id, f] of [['refOther', () => refSong.other()], ['refUse', () => refSong.use()], ['refClear', () => refSong.clear()], ['takeDown', () => take.step(-1)], ['takeUp', () => take.step(1)], ['takeMix', () => take.mix()], ['vsMapUse', useVoiceInfo]]) $(id).addEventListener('click', f);
  $('refIn').addEventListener('change', e => refSong.load(e.target.files[0]));
  $('takeFix').addEventListener('change', e => take.apply({ fix: e.target.checked }));
});
