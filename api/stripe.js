const { send } = require('./_blob.js');
const c = require('./_clientes.js');
const k = require('./_cobro.js');

// Los avisos de Stripe: alguien pagó, se renovó, falló el cobro o canceló. No traen sesión:
// valen por su firma. El aviso solo dice qué suscripción mirar; su estado se lee en Stripe,
// porque los avisos pueden llegar repetidos o en desorden.
//   https://docs.stripe.com/webhooks
const EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];

async function raw(req) { // la firma cubre los bytes exactos: no se puede usar req.body
  const parts = []; let size = 0;
  for await (const x of req) { size += x.length; if (size > 5e5) throw new Error('too long'); parts.push(Buffer.from(x)); }
  return Buffer.concat(parts);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed' }); }
  const sign = req.headers['stripe-signature'];
  if (!sign || !k.key()) return send(res, 400, { error: 'Bad request' });
  let event;
  try {
    const body = await raw(req), s = await c.load();
    if (!k.ready(s)) return send(res, 503, { error: 'Not ready' });
    try { event = k.stripe().webhooks.constructEvent(body, sign, s.cobro.firma); } catch (e) { return send(res, 400, { error: 'Bad signature' }); }
    const x = event.data.object, id = event.type === 'checkout.session.completed' ? x.subscription : x.id;
    if (EVENTS.includes(event.type) && x.metadata?.app === k.APP && id) await k.save(await k.stripe().subscriptions.retrieve(typeof id === 'string' ? id : id.id));
    return send(res, 200, { ok: true });
  } catch (e) { // Stripe lo vuelve a mandar durante varios días
    console.error('api/stripe:', event?.type, e.message);
    return send(res, 500, { error: 'Retry' });
  }
};
module.exports.EVENTS = EVENTS;
