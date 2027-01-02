const c = require('./_clientes.js');

// La suscripción de Canta Tu Canción, con Stripe. Los datos de la tarjeta se escriben en las
// páginas de Stripe y nunca pasan por aquí. Con una clave de prueba (sk_test_) nada cobra.
// En clientes.json:
//   cobro: { vivo, fundador, normal, portal, aviso, firma }  lo que se creó en Stripe (api/cobro.js)
//   fundadores: { vivo, prueba }                             cuántos lugares de 5 USD se han usado
//   people[correo].pago: { vivo, cus, sub, estado, desde, hasta, fundador, baja }
// Solo «hasta» da acceso. Se calcula siempre de la suscripción leída en Stripe, no del aviso.
const APP = 'canta-tu-cancion', SITE = 'https://www.cantatucancion.com', MAIL = 'cantatucancion.app@gmail.com';
const PRICE = { fundador: 500, normal: 800 }, FOUNDERS = 50;
const GRACE = 3 * 86400; // días para arreglar un pago fallido, y margen si un aviso se retrasa
const OPEN = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']); // siguen vivas en Stripe

const key = () => (process.env.STRIPE_SECRET_KEY || '').trim();
const live = c.liveMode;
const mode = () => live() ? 'vivo' : 'prueba';
let made = null;
const stripe = () => made?.key === key() ? made.api : (made = { key: key(), api: new (require('stripe'))(key(), { maxNetworkRetries: 2, timeout: 15000 }) }).api;

// Se puede cobrar: hay clave y Felipe preparó Stripe en ese mismo modo.
const ready = s => !!key() && !!s?.cobro?.firma && s.cobro.vivo === live();
// En modo de prueba una tarjeta inventada da acceso, así que solo sirve a quien Felipe invitó.
const open = (s, p) => ready(s) && !!p && (live() || p.via !== 'google');
const founders = s => s?.fundadores?.[mode()] || 0;
const offer = s => founders(s) < FOUNDERS ? 'fundador' : 'normal';
// El pago guardado, si es del modo actual: lo pagado en pruebas no vale al cobrar de verdad.
const mine = p => p?.pago && p.pago.vivo === live() ? p.pago : null;
const subscribed = p => OPEN.has(mine(p)?.estado);

function read(sub, old) {
  const item = sub.items.data[0], end = item.current_period_end, start = item.current_period_start;
  const off = !!sub.cancel_at_period_end || !!sub.cancel_at, same = old?.sub === sub.id ? old : null;
  const pago = { vivo: sub.livemode, cus: typeof sub.customer === 'string' ? sub.customer : sub.customer.id, sub: sub.id, estado: sub.status, desde: start, hasta: 0,
    fundador: sub.metadata.precio === 'fundador', baja: off };
  if (sub.status === 'active' || sub.status === 'trialing') pago.hasta = off ? Math.min(end, sub.cancel_at || end) : end + GRACE;
  // Al fallar la renovación Stripe ya abre el mes nuevo: se dan los días de margen, sin canciones nuevas.
  else if (sub.status === 'past_due') { pago.hasta = start + GRACE; pago.desde = same?.desde ?? start; }
  else if (sub.status === 'canceled') { pago.hasta = Math.min(sub.ended_at || 0, same?.hasta ?? Infinity); pago.desde = same?.desde ?? start; }
  return pago;
}
// Lo que ve el cliente en Ajustes. fecha: cuándo se renueva, o hasta cuándo tiene acceso.
function summary(s, p) {
  const x = mine(p), precio = x && subscribed(p) ? x.fundador ? 'fundador' : 'normal' : offer(s);
  return { abierto: open(s, p), prueba: !live(), precio: PRICE[precio] / 100, normal: PRICE.normal / 100, fundador: precio === 'fundador',
    ...(x && subscribed(p) ? { estado: x.estado, baja: x.baja, fecha: x.estado === 'active' && !x.baja ? x.hasta - GRACE : x.hasta } : {}) };
}
// Apunta cómo está una suscripción recién leída de Stripe. Repetirla no cambia nada.
async function save(sub) {
  if (sub.metadata?.app !== APP || sub.livemode !== live()) return false;
  const mail = c.normMail(sub.metadata.correo), next = s => {
    const p = c.person(s, mail), old = mine(p); if (!p) return null;
    if (old?.sub && old.sub !== sub.id && !(sub.status === 'active' || sub.status === 'trialing')) return null; // un resto de otra anterior
    const pago = read(sub, old); return JSON.stringify(pago) === JSON.stringify(old) ? null : { p, pago, old };
  };
  const now = await c.load(0); if (!c.person(now, mail)) { console.error('cobro: suscripción sin cliente en la lista:', sub.id); return false; }
  if (!next(now)) return true;
  await c.change('pago', s => {
    const x = next(s); if (!x) return;
    if (x.old?.sub !== sub.id && subscribed(x.p)) console.error('cobro: una persona con dos suscripciones:', x.old.sub, sub.id);
    if (x.pago.fundador && x.pago.hasta && x.old?.sub !== sub.id) (s.fundadores ||= {})[mode()] = founders(s) + 1;
    x.p.pago = x.pago;
  });
  return true;
}

// El cliente en Stripe de un correo: el guardado o uno creado antes que no llegó a pagar.
async function customer(mail, p) {
  if (mine(p)?.cus) return mine(p).cus;
  const found = (await stripe().customers.list({ email: mail, limit: 20 })).data.find(x => x.metadata.app === APP);
  return (found || await stripe().customers.create({ email: mail, preferred_locales: ['es-419'], metadata: { app: APP, correo: mail } })).id;
}
// Mira en Stripe cómo está alguien, por si el aviso no ha llegado. Devuelve si tiene una suscripción viva.
async function refresh(cus) {
  const subs = (await stripe().subscriptions.list({ customer: cus, status: 'all', limit: 20 })).data.filter(x => x.metadata.app === APP);
  const sub = subs.find(x => OPEN.has(x.status)) || subs[0];
  if (sub) await save(sub);
  return !!sub && OPEN.has(sub.status);
}

module.exports = { APP, SITE, MAIL, PRICE, FOUNDERS, GRACE, key, live, stripe, ready, open, founders, offer, mine, subscribed, summary, save, customer, refresh };
