'use strict';
// La suscripción en la app: lo que ve el cliente (suscribirse, cancelar, cambiar la tarjeta) y
// la tarjeta «Cobros» de la pantalla Clientes, para Felipe. Se paga en la página de Stripe.
const pago = {
  get data() { return cliente.me?.pago; },
  // A los invitados no se les vende nada; en modo de prueba sí, porque solo ellos pueden probar.
  offered: () => !!pago.data?.abierto && !pago.data.estado && (cliente.me.plan === 'gratis' || pago.data.prueba),
  date: t => new Date(t * 1000).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }),
  price: () => pago.data.precio + ' USD al mes',
  terms: () => `${pago.price()}, ${pago.data.fundador ? 'precio de inicio que conservas mientras sigas suscrito' : 'el precio normal'}. Se cobra automáticamente cada mes hasta que canceles, y puedes cancelar cuando quieras desde Ajustes.`,
  async call(op) {
    let res; try { res = await fetch('/api/pago', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }) }); } catch (e) { throw new Error('Se cortó la conexión. Revisa tu internet'); }
    const d = await res.json().catch(() => null); if (!res.ok || !d) throw new Error(d?.error || 'No se pudo conectar con la página de pago'); return d;
  },
  async go(op) {
    if (this.busy) return; this.busy = true; for (const b of document.querySelectorAll('[data-pago]')) b.disabled = true;
    try { location.href = (await this.call(op)).url; toast('Abriendo la página segura de Stripe…', 8000); } catch (e) { toast('⚠️ ' + e.message, 8000); }
    this.busy = false; for (const b of document.querySelectorAll('[data-pago]')) b.disabled = false;
  },
  async offer() { // al llegar al límite gratis
    if (!this.offered()) return;
    if (await ask('Ya usaste tu canción gratis', { text: 'Con la suscripción haces 20 canciones al mes con la letra sincronizada sola, y todas las que quieras marcando la letra a mano. Cuesta ' + this.terms(), ok: 'Suscribirme' })) this.go('suscribir');
  },
  // Pide permiso antes de crear los videos de una canción. Con suscripción o invitación no hace falta.
  async allow(set) {
    if (!CLIENT || (cliente.me && cliente.me.plan !== 'gratis')) return;
    let res; try { res = await fetch('/api/cancion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: set.uid }) }); } catch (e) { throw Object.assign(new Error('Se cortó la conexión. Revisa tu internet'), { stop: true }); }
    const d = await res.json().catch(() => null);
    if (res.ok && d) { if (cliente.me) { cliente.me.quedan = d.quedan; clientPaint(); } return; }
    if (d?.pagar) this.offer();
    throw Object.assign(new Error(d?.error || 'No pudimos revisar tu cuenta. Prueba en un momento'), { stop: true });
  },
  html() {
    const d = this.data; if (!d?.abierto || (!d.estado && !this.offered())) return '';
    const test = d.prueba ? '<p class="opt-note"><b>Modo de prueba.</b> No se cobra nada. Usa la tarjeta 4242 4242 4242 4242 con cualquier fecha futura y cualquier CVC.</p>' : '';
    const late = d.estado && d.estado !== 'active' && d.estado !== 'trialing';
    const [title, text, op, label] = !d.estado ? ['20 canciones al mes', this.terms(), 'suscribir', 'Suscribirme']
      : late ? ['No pudimos cobrar tu suscripción', d.fecha * 1000 > Date.now() ? `Actualiza tu tarjeta antes del ${this.date(d.fecha)} para no perder el acceso.` : 'Tu acceso está en pausa. Actualiza tu tarjeta para recuperarlo.', 'manejar', 'Actualizar mi tarjeta']
      : d.baja ? ['Tu suscripción está cancelada', `No se te vuelve a cobrar. Tienes acceso hasta el ${this.date(d.fecha)}.`, 'manejar', 'Ver mi suscripción']
      : ['Tu suscripción está activa', `${this.price()}. Se renueva el ${this.date(d.fecha)}.`, 'manejar', 'Cancelar o cambiar mi tarjeta'];
    return `<div class="card"><div class="set-h"><span class="hi"><i class="fas fa-${late ? 'circle-info' : 'star'}"></i></span><div><b>${title}</b><small>${text}</small></div></div>${test}
      <div class="ed-tools"><button class="${op === 'suscribir' || late ? 'btn-pri' : 'btn'}" data-pago="${op}">${label}</button><a class="btn" href="/canta/condiciones.html" target="_blank" rel="noopener">Condiciones</a></div></div>`;
  },
  async back() { // de vuelta de Stripe
    const how = new URLSearchParams(location.search).get('pago'); if (!how) return;
    history.replaceState(null, '', location.pathname + location.hash);
    if (how === 'cancelado') { toast('No se hizo ningún cobro', 5000); return; }
    try { await this.call('revisar'); await clientLoad(); } catch (e) { toast('⚠️ ' + e.message, 8000); return; }
    if (how === 'listo') toast(cliente.me?.plan === 'pago' ? '🎉 Tu suscripción está activa' : '⏳ Stripe todavía está confirmando el pago. Recarga la página en un minuto', 8000);
  },
};
// «Cobros», en la pantalla Clientes.
const cobros = {
  data: null,
  async call(op) {
    let res; try { res = await fetch('/api/cobro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }), signal: AbortSignal.timeout(60000) }); } catch (e) { throw new Error('No se pudo conectar. Revisa tu internet'); }
    const d = await res.json().catch(() => null); if (!res.ok || !d) throw new Error(d?.error || 'Error ' + res.status); return d;
  },
  async load() { try { this.data = await this.call('estado'); } catch (e) { this.data = { error: e.message }; } this.paint(); },
  paint() {
    const d = this.data, box = $('cobCard'); if (!d) return;
    const p = d.precios, go = d.clave && !d.error ? `<div class="ed-tools"><button class="${d.listo ? 'btn' : 'btn-pri'}" id="cobGo">${d.listo ? 'Volver a preparar Stripe' : d.vivo ? 'Activar cobros reales' : 'Preparar la prueba'}</button><a class="btn" href="https://dashboard.stripe.com/${d.vivo ? '' : 'test/'}subscriptions" target="_blank" rel="noopener">Ver en Stripe</a></div>` : '';
    const text = d.error ? esc(d.error) : !d.clave ? 'Apagados. Para probarlos, guarda la clave secreta de prueba de <a href="https://dashboard.stripe.com/test/apikeys" target="_blank" rel="noopener">Stripe</a> en Vercel como <code>STRIPE_SECRET_KEY</code> y vuelve a publicar.'
      : !d.listo ? (d.vivo ? 'La clave es de cobros reales. Nadie puede pagar hasta que los actives.' : 'La clave es de prueba. Falta preparar Stripe: se crean los precios y la página para pagar.')
      : (d.vivo ? '<b>Cobros reales activos.</b> ' : '<b>Modo de prueba.</b> No se cobra nada y solo pueden probar tus invitados. ') + `${d.pagando} ${d.pagando === 1 ? 'suscripción activa' : 'suscripciones activas'}. Lugares de ${p.fundador / 100} USD usados: ${d.fundadores} de ${d.lugares}. Después cuesta ${p.normal / 100} USD.`;
    box.innerHTML = `<div class="kar-h"><b>Cobros</b></div><p class="opt-note">${text}</p>${go}`;
  },
  async prepare() {
    if (this.data.vivo && !this.data.listo && !await ask('¿Activar cobros reales?', { text: 'Desde ese momento se cobra de verdad a quien se suscriba. Antes necesitas Vercel Pro, las condiciones revisadas y, en Stripe, el aviso por correo 7 días antes de cada renovación.', ok: 'Activar cobros' })) return;
    $('cobGo').disabled = true;
    try { this.data = await this.call('preparar'); toast('✅ Stripe está listo', 5000); } catch (e) { toast('⚠️ ' + e.message, 9000); }
    this.paint();
  },
};
document.addEventListener('DOMContentLoaded', () => {
  if (CLIENT) { $('clienteCard').addEventListener('click', e => { const op = e.target.closest('[data-pago]')?.dataset.pago; if (op) pago.go(op); }); pago.back(); return; }
  const box = document.createElement('div'); box.className = 'card cli-cob'; box.id = 'cobCard'; $('cliHow').before(box);
  box.addEventListener('click', e => { if (e.target.closest('#cobGo')) cobros.prepare(); });
});
