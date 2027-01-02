const { ready, send, readJson, allowed } = require('./_blob.js');
const c = require('./_clientes.js');
const k = require('./_cobro.js');
const { EVENTS } = require('./stripe.js');

// Preparar y vigilar los cobros, solo para la sesión de Felipe en Piporadio. Con la clave de
// Stripe guardada en Vercel, «preparar» crea allí los precios, la página para cancelar y los avisos.
const HOOK = k.SITE + '/api/stripe', PRODUCT = 'canta_tu_cancion_mensual';
const view = s => ({
  clave: !!k.key(), vivo: k.live(), listo: k.ready(s), fundadores: k.founders(s), lugares: k.FOUNDERS, precios: k.PRICE,
  pagando: Object.values(s?.people || {}).filter(p => k.mine(p)?.estado === 'active').length,
});

async function prices(api) {
  const product = await api.products.retrieve(PRODUCT).catch(e => { if (e.code !== 'resource_missing') throw e; return api.products.create({ id: PRODUCT, name: 'Canta Tu Canción', description: '20 canciones al mes con la letra sincronizada sola', metadata: { app: k.APP } }); });
  const out = {};
  for (const [name, cents] of Object.entries(k.PRICE)) {
    const lookup_key = 'canta_tu_cancion_' + name + '_' + cents, had = (await api.prices.list({ lookup_keys: [lookup_key], active: true })).data[0];
    out[name] = (had || await api.prices.create({ product: product.id, currency: 'usd', unit_amount: cents, recurring: { interval: 'month' }, lookup_key, nickname: name === 'fundador' ? 'Primeros 50' : 'Mensual', metadata: { app: k.APP } })).id;
  }
  return out;
}
async function portal(api) {
  const had = (await api.billingPortal.configurations.list({ active: true, limit: 100 })).data.find(x => x.metadata?.app === k.APP);
  return (had || await api.billingPortal.configurations.create({
    metadata: { app: k.APP }, default_return_url: k.SITE + '/herramientas',
    business_profile: { headline: 'Canta Tu Canción', privacy_policy_url: k.SITE + '/canta/privacidad.html', terms_of_service_url: k.SITE + '/canta/condiciones.html' },
    features: { subscription_cancel: { enabled: true, mode: 'at_period_end' }, payment_method_update: { enabled: true }, invoice_history: { enabled: true } },
  })).id;
}

const OPS = {
  async estado() { return view(await c.load(0)); },
  async preparar() {
    if (!k.key()) throw c.fail(400, 'Falta guardar la clave de Stripe en Vercel como STRIPE_SECRET_KEY.');
    const api = k.stripe(), vivo = k.live(), precio = await prices(api), config = await portal(api);
    const old = (await api.webhookEndpoints.list({ limit: 100 })).data.filter(x => x.url === HOOK), hook = await api.webhookEndpoints.create({ url: HOOK, enabled_events: EVENTS, description: 'Canta Tu Canción', metadata: { app: k.APP } });
    // La firma solo se puede leer ahora. Si no se guarda, el aviso nuevo se quita.
    const out = await c.change('admin', s => { s.cobro = { vivo, ...precio, portal: config, aviso: hook.id, firma: hook.secret }; return view(s); })
      .catch(async e => { await api.webhookEndpoints.del(hook.id).catch(() => {}); throw e; });
    for (const x of old) await api.webhookEndpoints.del(x.id).catch(e => console.error('api/cobro: aviso viejo:', e.message));
    return out;
  },
};

module.exports = async function handler(req, res) {
  if (!allowed(req, res, ['POST'])) return;
  if (!ready()) return send(res, 200, { clave: false, listo: false });
  let body; try { body = await readJson(req, 1000); } catch (e) { /* se rechaza abajo */ }
  if (!body || typeof body !== 'object' || !Object.hasOwn(OPS, body.op)) return send(res, 400, { error: 'Bad request' });
  try { return send(res, 200, await OPS[body.op](body)); }
  catch (e) {
    if (e.show) return send(res, e.status, { error: e.message });
    console.error('api/cobro:', e.message);
    const bad = e.type === 'StripeAuthenticationError' || e.type === 'StripePermissionError';
    return send(res, 502, { error: bad ? 'Stripe no acepta la clave guardada en Vercel. Revisa que la copiaste completa.' : 'Stripe o el almacén no responden. Prueba en un momento.' });
  }
};
