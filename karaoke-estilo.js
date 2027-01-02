'use strict';
// Tarjeta «3. Video» del Karaoke: letra, colores, dueto, logo, cierre y miniatura.
// Lo que se dibuja está en karaoke.js. Lo de cada canción va en set; el logo y el cierre son
// los mismos para todos los videos y se guardan aparte (pr_kar_brand); la nube también los lleva.

const karBrand = {
  now: null, // { logo (imagen ya abierta), at, end } o null
  saved: () => store.get('pr_kar_brand', {}),
  async load() {
    const b = this.saved(), run = this.run = (this.run || 0) + 1; let logo = null;
    if (b.logo) try { logo = await createImageBitmap(await (await fetch(b.logo)).blob()); } catch (e) { console.warn('Logo:', e); }
    if (run === this.run) this.now = logo || b.end ? { logo, at: b.at || 'tr', end: b.end || '' } : null;
  },
  async save(change) { // false si no cupo
    const b = { ...this.saved(), ...change };
    try { localStorage.setItem('pr_kar_brand', JSON.stringify(b)); } catch (e) { return false; }
    cloudTouch(); await this.load(); karStyle.sync(); karRefresh(); return true;
  },
  // Se guarda a un tamaño que se ve nítido en el video y ocupa poco.
  async pick(file) {
    try {
      const pic = await createImageBitmap(file), k = Math.min(1, 800 / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(pic.width * k)); c.height = Math.max(1, Math.round(pic.height * k)); c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
      if (!await this.save({ logo: c.toDataURL('image/webp', 0.92) })) toast('⚠️ No hay espacio en el navegador para guardar el logo', 7000);
    } catch (e) { console.warn('Logo:', e); toast('⚠️ No se pudo leer la imagen. Prueba con PNG o JPG'); }
  },
};

const karStyle = {
  get html() {
    const seg = (id, label, list) => `<div class="seg" id="${id}" role="group" aria-label="${label}">${list.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>`;
    const colors = (id, label) => `<div class="kar-colors" id="${id}" role="group" aria-label="${label}">${KAR.COLORS.map(c => `<button data-v="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`).join('')}<label title="Otro color"><input type="color" aria-label="Otro color"></label></div>`;
    return `<details class="kar-more"><summary>Letra y colores</summary>
        <div class="kar-fonts" id="karFonts" role="group" aria-label="Tipo de letra">${Object.entries(KAR.FONTS).map(([k, f]) => `<button data-v="${k}" style="font:${f.css ? f.css.replace('PX', 19).replace(/"/g, "'") : `400 ${Math.round(19 * f.k)}px '${f.family}'`}">${f.name}</button>`).join('')}</div>
        <div class="kar-opt"><span>Tamaño</span>${seg('karSize2', 'Tamaño de la letra', [['s', 'Chica'], ['m', 'Mediana'], ['l', 'Grande']])}</div>
        <div class="kar-opt"><span>Color al cantar</span>${colors('karSung', 'Color al cantar')}</div>
        <label class="vc-check"><input type="checkbox" id="karMotion"> <span>Luces en movimiento en el fondo</span></label></details>
      <details class="kar-more"><summary>Dueto <small id="karDuetState"></small></summary>
        <label class="vc-check"><input type="checkbox" id="karDuet"> <span>Dos cantantes, cada uno con su color</span></label>
        <div id="karDuetBox"><div class="two-col"><div><label class="lbl" for="karName0">Primera voz</label><input class="inp" id="karName0" maxlength="30" placeholder="Nombre"></div><div><label class="lbl" for="karName1">Segunda voz</label><input class="inp" id="karName1" maxlength="30" placeholder="Nombre"></div></div>
          <div class="kar-opt"><span>Color de la segunda voz</span>${colors('karSung2', 'Color de la segunda voz')}</div>
          <div class="opt-note">En «Corregir los tiempos», pulsa el nombre de cada renglón para cambiar quién lo canta.</div></div></details>
      <details class="kar-more"><summary>Logo y cierre <small id="karBrandState"></small></summary>
        <div class="kar-opt"><canvas id="karLogoView" width="160" height="80" hidden></canvas><label class="btn st-up"><i class="fas fa-arrow-up-from-bracket"></i> <span id="karLogoTxt"></span><input type="file" id="karLogoUp" accept="image/*"></label><button class="st-link" id="karLogoDel">Quitar</button></div>
        <div class="kar-opt" id="karLogoWhere"><span>Esquina</span>${seg('karLogoAt', 'Esquina del logo', [['tl', 'Arriba izq.'], ['tr', 'Arriba der.'], ['bl', 'Abajo izq.'], ['br', 'Abajo der.']])}</div>
        <label class="lbl" for="karEnd">Mensaje al terminar</label><input class="inp" id="karEnd" maxlength="60" placeholder="Gracias por cantar. Suscríbete">
        <div class="opt-note">Se usan en todos tus videos.</div></details>`;
  },
  set(change) { // cambia algo del aspecto y lo recuerda para el próximo karaoke
    const k = kar; if (!k) return;
    Object.assign(k.set, change); karSave();
    const { font = 'clara', size = 'm', sung = '', sung2 = '', motion = false, theme } = k.set;
    store.set('pr_kar_look', { font, size, sung, sung2, motion, theme }); karSync(); karRefresh();
  },
  sync() {
    const s = kar?.set; if (!s) return;
    const b = karBrand.saved(), logo = karBrand.now?.logo, th = KAR.THEMES[s.theme] || KAR.THEMES.noche;
    markSeg('karFonts', s.font || 'clara'); markSeg('karSize2', s.size || 'm'); markSeg('karLogoAt', b.at || 'tr');
    for (const [id, v] of [['karSung', s.sung || th.sung], ['karSung2', s.sung2 || KAR.SECOND]]) {
      markSeg(id, v); const pick = $(id).querySelector('label'), own = !KAR.COLORS.includes(v);
      pick.classList.toggle('on', own); pick.style.setProperty('--c', own ? v : 'transparent'); pick.firstChild.value = v;
    }
    $('karMotion').checked = !!s.motion; $('karDuet').checked = !!s.duet; $('karDuetBox').hidden = !s.duet; $('karDuetState').textContent = s.duet ? 'Activado' : '';
    [0, 1].forEach(i => { const e = $('karName' + i); if (e !== document.activeElement) e.value = s.names?.[i] || ''; });
    $('karRows').style.setProperty('--v0', s.sung || th.sung); $('karRows').style.setProperty('--v1', s.sung2 || KAR.SECOND);
    $('karBrandState').textContent = [logo && 'Logo', b.end && (logo ? 'cierre' : 'Cierre')].filter(Boolean).join(' y ');
    $('karLogoTxt').textContent = logo ? 'Cambiar logo' : 'Subir mi logo'; $('karLogoDel').hidden = $('karLogoWhere').hidden = $('karLogoView').hidden = !logo;
    if (logo) { const g = $('karLogoView').getContext('2d'); g.clearRect(0, 0, 160, 80); karLogo(g, logo, 8, 8, 144, 64, 0.5, 0.5); }
    if ($('karEnd') !== document.activeElement) $('karEnd').value = b.end || '';
  },
  showEnd() { // se ve el cierre mientras se escribe
    const k = kar; if (!k?.scene?.blocks.length || k.src) return;
    karDraw($('karCanvas').getContext('2d'), k.scene, karLastOut(k.scene) + 1, karTotal());
  },
  thumb() {
    const k = kar; if (!k) return;
    karFontReady(k.set).then(() => karThumb(karLook(k)).toBlob(b => {
      if (!b) return toast('⚠️ No se pudo crear la miniatura');
      triggerDownload(b, (k.set.title || k.song.name).replace(/[\\/:*?"<>|]/g, '_') + ' (miniatura).jpg'); toast('🖼️ Miniatura descargada. Súbela en YouTube junto con el video', 5000);
    }, 'image/jpeg', 0.92));
  },
  start() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn), pick = (id, fn) => on(id, 'click', e => { const b = e.target.closest('button'); if (b) fn(b.dataset.v); });
    pick('karFonts', font => this.set({ font })); pick('karSize2', size => this.set({ size }));
    for (const [id, key] of [['karSung', 'sung'], ['karSung2', 'sung2']]) { pick(id, v => this.set({ [key]: v })); on(id, 'input', e => this.set({ [key]: e.target.value })); }
    on('karMotion', 'change', e => this.set({ motion: e.target.checked }));
    on('karDuet', 'change', e => { this.set({ duet: e.target.checked }); karRows(); });
    [0, 1].forEach(i => on('karName' + i, 'input', e => { const names = [0, 1].map(j => j === i ? e.target.value.trim() : kar.set.names?.[j] || ''); this.set({ names }); karRows(); }));
    on('karLogoUp', 'change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) karBrand.pick(f); });
    on('karLogoDel', 'click', () => karBrand.save({ logo: '' })); pick('karLogoAt', at => karBrand.save({ at }));
    on('karEnd', 'input', async e => { await karBrand.save({ end: e.target.value.trim() }); await karRefresh(); this.showEnd(); });
    on('karThumbGo', 'click', () => this.thumb());
    // Las letras se cargan al abrir el panel, para que cada botón se vea con la suya.
    document.querySelector('.kar-more').addEventListener('toggle', () => { for (const font of Object.keys(KAR.FONTS)) karFontReady({ font }); }, { once: true });
    karBrand.load().then(() => { this.sync(); karRefresh(); });
  },
};
