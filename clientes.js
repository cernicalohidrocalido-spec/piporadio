'use strict';
// Pantalla «Clientes», solo para Felipe: qué correos pueden entrar a cantatucancion.com/herramientas.
// La lista vive en el almacén privado (api/clientes.js).
const clientes = {
  data: null, busy: false,
  async call(op, more) {
    let res; try { res = await fetch('/api/clientes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, ...more }), signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw new Error('No se pudo conectar. Revisa tu internet'); }
    const d = await res.json().catch(() => null);
    if (!res.ok || !d) throw new Error(d?.error || 'Error ' + res.status);
    return d;
  },
  async run(op, more) { // las que devuelven la lista
    if (this.busy) return false; this.busy = true; this.paint();
    let ok = false;
    try { this.data = await this.call(op, more); ok = true; } catch (e) { if (this.data) toast('⚠️ ' + e.message, 7000); else this.data = { error: e.message }; }
    this.busy = false; this.paint(); return ok;
  },
  shown() { if (!this.data || this.data.error) this.data = null; this.run('list'); cobros.load(); },
  paint() {
    const d = this.data, box = $('cliList'); $('cliAdd').disabled = this.busy;
    if (!d) { box.innerHTML = '<p class="opt-note">Revisando la lista…</p>'; return; }
    if (d.error || !d.ready) { $('cliHow').innerHTML = ''; box.innerHTML = `<p class="opt-note">${esc(d.error || 'Falta conectar el almacén privado de Vercel. Se activa en Ajustes, en la tarjeta de la nube.')}</p>`; return; }
    const date = t => new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
    $('cliN').textContent = d.people.length ? d.people.length + (d.people.length === 1 ? ' persona' : ' personas') : '';
    box.innerHTML = d.people.length ? d.people.map(p => `<div class="cli-row" data-mail="${esc(p.mail)}"><div><b>${esc(p.mail)}</b><small>${p.login ? 'Última entrada: ' + date(p.login + 'T12:00') : 'Aún no ha entrado'}${' · ' + (p.tipo === 'gratis' ? 'Se registró con Google' : p.tipo === 'pago' ? 'Suscripción activa' : 'Con invitación')}${d.sync ? ' · ' + (p.total - p.quedan) + ' de ' + p.total + (p.tipo === 'gratis' ? ' gratis' : ' este mes') : ''}</small></div>
      <button class="btn" data-k="invite">Copiar invitación</button><button class="st-ic" data-k="remove" aria-label="Quitar el acceso a ${esc(p.mail)}" title="Quitar el acceso"><i class="fas fa-trash"></i></button></div>`).join('')
      : '<p class="opt-note">Todavía no hay nadie. Agrega el primer correo arriba.</p>';
    const step = (ok, yes, no) => `<li class="${ok ? 'ok' : ''}"><i class="fas fa-${ok ? 'circle-check' : 'circle-info'}"></i><span>${ok ? yes : no}</span></li>`;
    $('cliOpen').hidden = !d.google && !d.open; $('cliSw').classList.toggle('on', d.open); $('cliSw').setAttribute('aria-checked', d.open); $('cliSw').disabled = this.busy;
    $('cliOpenTxt').textContent = d.open ? 'Cualquiera puede entrar con Google y sincronizar una canción gratis.' : 'Solo entran los correos de la lista.';
    $('cliHow').innerHTML = step(d.google, 'La entrada con Google está conectada.', 'Falta conectar la entrada con Google: crea un <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener">cliente web</a> y guarda su ID en Vercel como <code>GOOGLE_CLIENT_ID</code>.')
      + step(d.mail, 'Los códigos de entrada se mandan solos por correo.', 'Los códigos por correo están apagados. Por ahora entran con la invitación que les mandas tú. Para encenderlos, <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">crea una contraseña de aplicación</a> en la cuenta cantatucancion.app@gmail.com y guárdala en Vercel como <code>GMAIL_APP_PASSWORD</code>.')
      + step(d.sync, '«Sincronizar sola» funciona para tus clientes, hasta ' + d.songs + ' canciones al mes cada uno, con tu saldo de ElevenLabs.', 'Tus clientes marcan la letra a mano. Para que se sincronice sola, guarda una clave de ElevenLabs en Vercel como <code>ELEVENLABS_API_KEY</code>.');
  },
  async toggle() {
    const on = !this.data.open;
    if (on && !await ask('¿Abrir el registro?', { text: 'Cualquier persona con cuenta de Google podrá usar las herramientas, y su primera canción se sincroniza con tu saldo de ElevenLabs (hasta 300 al mes entre todos). Antes necesitas Vercel Pro: en el plan gratis se puede bloquear tu almacén 30 días.', ok: 'Ya tengo Vercel Pro, abrir' })) return;
    if (await this.run('open', { on })) toast(on ? '✅ Registro abierto' : '✅ Registro cerrado. Quien ya entró conserva su acceso', 5000);
  },
  async act(mail, k) {
    if (k === 'remove') { if (await ask('¿Quitar el acceso a ' + mail + '?', { text: 'Ya no podrá abrir las herramientas. Lo que tenga guardado en su navegador no se borra.', ok: 'Quitar', danger: true }) && await this.run('remove', { mail })) toast('✅ ' + mail + ' ya no tiene acceso'); return; }
    try {
      const { link, days } = await this.call('invite', { mail }), text = `Ya tienes acceso a Canta Tu Canción. Entra con este enlace, es solo para ti y vale ${days} días:\n${link}`;
      try { await navigator.clipboard.writeText(text); toast('✅ Invitación copiada. Pégala en un correo o en WhatsApp para ' + mail, 6000); }
      catch (e) { await askText('Copia la invitación', text, 'Listo'); }
    } catch (e) { toast('⚠️ ' + e.message, 7000); }
  },
};
if (!CLIENT) document.addEventListener('DOMContentLoaded', () => {
  const page = document.createElement('div'); page.className = 'page'; page.id = 'page-clientes';
  page.innerHTML = `<div class="sec-hdr"><div><h1 class="sec-title">Clientes</h1><div class="sec-sub">Quién puede usar las herramientas en cantatucancion.com</div></div><a class="btn" href="https://www.cantatucancion.com/entrar" target="_blank" rel="noopener">Ver la entrada</a></div>
  <div class="set"><form class="card" id="cliForm"><label class="lbl" for="cliMails">Dar acceso a estos correos</label><textarea class="inp textarea" id="cliMails" rows="2" placeholder="ana@gmail.com, luis@hotmail.com" autocapitalize="none" spellcheck="false"></textarea>
    <div class="ed-tools"><button class="btn-pri" id="cliAdd"><i class="fas fa-user-plus"></i> Dar acceso</button></div></form>
  <div class="card" id="cliOpen" hidden><div class="tog"><div class="tog-lbl"><b>Registro abierto</b><div class="opt-note" id="cliOpenTxt"></div></div><button class="sw" id="cliSw" type="button" role="switch" style="border:none;cursor:pointer" aria-label="Registro abierto"></button></div></div>
  <div class="card"><div class="kar-h"><b>Con acceso</b><span id="cliN"></span></div><div id="cliList" aria-live="polite"></div></div>
  <ul class="card cli-how" id="cliHow"></ul></div>`;
  $('page-settings').before(page);
  $('cliForm').addEventListener('submit', async e => {
    e.preventDefault(); const mails = $('cliMails').value.split(/[\s,;]+/).filter(Boolean);
    if (!mails.length) { $('cliMails').focus(); return; }
    if (await clientes.run('add', { mails })) { $('cliMails').value = ''; toast('✅ Listo. Mándales su invitación', 5000); }
  });
  $('cliSw').addEventListener('click', () => clientes.toggle());
  $('cliList').addEventListener('click', e => { const b = e.target.closest('button'); if (b) clientes.act(b.closest('.cli-row').dataset.mail, b.dataset.k); });
});
