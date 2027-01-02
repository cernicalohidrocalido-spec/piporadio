const { send, readJson } = require('./_blob.js');
const { isSameSite } = require('./proxy.js');
const c = require('./_clientes.js');

// Permiso para crear los videos de una canción. Los videos se hacen en el navegador de cada
// quien; aquí se decide si su plan lo incluye y cuál fue su canción gratis.
//   POST { id } → { ok }, o 402 si hace falta suscribirse
module.exports = async function handler(req, res) {
  if (!isSameSite(req.headers || {})) return send(res, 403, { error: 'Origin not allowed' });
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed' }); }
  try {
    let body; try { body = await readJson(req, 1000); } catch (e) { /* se rechaza abajo */ }
    if (typeof body?.id !== 'string' || !/^[\w-]{8,64}$/.test(body.id)) return send(res, 400, { error: 'Bad request' });
    const me = await c.who(req); if (!me) throw c.fail(401, 'Tu sesión terminó. Entra otra vez.');
    const key = c.songKey(body.id); let p = c.person(me.s, me.mail);
    if (!c.hasSong(p, key)) { // la copia puede ser vieja si acaba de pagar: se mira otra vez antes de negarlo
      if (p.libre) p = c.person(await c.load(0), me.mail) || p;
      if (!c.hasSong(p, key)) { if (p.libre) throw c.needPay(); p = await c.change('sync', s => { const x = c.person(s, me.mail); if (!x) throw c.fail(401, 'Entra otra vez.'); c.mark(x, key); return x; }); }
    }
    return send(res, 200, { ok: true, quedan: c.plan(p).quedan });
  } catch (e) {
    if (e.show) return send(res, e.status, { error: e.message, pagar: e.pagar });
    console.error('api/cancion:', e.message);
    return send(res, 503, { error: 'No pudimos revisar tu cuenta. Prueba en un momento.' });
  }
};
