const { send, readJson } = require('./_blob.js');
const { isSameSite } = require('./proxy.js');
const c = require('./_clientes.js');
const k = require('./_cobro.js');

// Lo que hace un cliente con su suscripción. Siempre sobre el correo de su sesión.
//   POST suscribir → la página de pago de Stripe
//   POST manejar   → la página de Stripe para cancelar, cambiar la tarjeta o ver recibos
//   POST revisar   → al volver de pagar, sin esperar el aviso de Stripe
const BACK = k.SITE + '/herramientas';
const portal = async (s, customer) => ({ url: (await k.stripe().billingPortal.sessions.create({ customer, configuration: s.cobro.portal, return_url: BACK + '?pago=revisar', locale: 'es-419' })).url });

const OPS = {
  async suscribir({ mail, s, p }) {
    const customer = await k.customer(mail, p);
    if (await k.refresh(customer)) return portal(s, customer); // ya tiene una: nunca dos
    for (const old of (await k.stripe().checkout.sessions.list({ customer, status: 'open', limit: 20 })).data) await k.stripe().checkout.sessions.expire(old.id).catch(() => {});
    const precio = k.offer(s), metadata = { app: k.APP, correo: mail, precio };
    const { url } = await k.stripe().checkout.sessions.create({
      mode: 'subscription', customer, locale: 'es-419', line_items: [{ price: s.cobro[precio], quantity: 1 }], allowed_payment_method_types: ['card'],
      subscription_data: { metadata }, metadata, expires_at: c.now() + 31 * 60, // el precio de fundador no se aparta más de media hora
      custom_text: { submit: { message: `Se cobra cada mes hasta que canceles. Puedes cancelar cuando quieras desde Ajustes. Al suscribirte aceptas las [condiciones](${k.SITE}/canta/condiciones.html).` } },
      success_url: BACK + '?pago=listo', cancel_url: BACK + '?pago=cancelado',
    });
    return { url };
  },
  async manejar({ s, p }) {
    if (!k.mine(p)?.cus) throw c.fail(404, 'Todavía no tienes una suscripción.');
    return portal(s, k.mine(p).cus);
  },
  async revisar({ mail, p }) { await k.refresh(await k.customer(mail, p)); return { ok: true }; },
};

module.exports = async function handler(req, res) {
  if (!isSameSite(req.headers || {})) return send(res, 403, { error: 'Origin not allowed' });
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed' }); }
  try {
    let body; try { body = await readJson(req, 1000); } catch (e) { /* se rechaza abajo */ }
    if (!body || typeof body !== 'object' || !Object.hasOwn(OPS, body.op)) return send(res, 400, { error: 'Bad request' });
    const me = await c.who(req); if (!me) throw c.fail(401, 'Tu sesión terminó. Entra otra vez.');
    const p = c.person(me.s, me.mail); if (!k.open(me.s, p)) throw c.fail(503, 'Las suscripciones todavía no están abiertas.');
    return send(res, 200, await OPS[body.op]({ ...me, p }));
  } catch (e) {
    if (e.show) return send(res, e.status, { error: e.message });
    console.error('api/pago:', e.message);
    return send(res, 502, { error: 'No se pudo conectar con la página de pago. No se te cobró nada en este paso. Prueba en un momento.' });
  }
};
