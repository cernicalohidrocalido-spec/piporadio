const { ready, send, readJson, allowed } = require('./_blob.js');
const c = require('./_clientes.js');
const google = require('./_google.js');

// La lista de clientes, solo para la sesión de Felipe en Piporadio. El dominio público
// no llega aquí: middleware.js no deja pasar esta ruta.
const SITE = 'https://www.cantatucancion.com';
const view = s => ({ ready: true, open: !!s?.open, google: !!google.id(), trial: c.TRIAL, mail: !!(process.env.GMAIL_APP_PASSWORD || '').trim(), sync: !!process.env.ELEVENLABS_API_KEY, songs: c.SONGS,
  people: Object.entries(s?.people || {}).map(([mail, p]) => ({ mail, at: p.at, login: p.login || null, via: p.via || null, ...c.plan(p) })).sort((a, b) => b.at - a.at) });

const OPS = {
  async list() { return view(await c.load(0)); },
  async add({ mails }) {
    const list = [...new Set((Array.isArray(mails) ? mails : []).map(c.normMail).filter(Boolean))], bad = list.filter(m => !c.isMail(m));
    if (!list.length || list.length > c.MAX_PEOPLE) throw c.fail(400, 'Escribe al menos un correo.');
    if (bad.length) throw c.fail(400, 'Revisa este correo: ' + bad[0].slice(0, 120));
    return c.change('admin', s => {
      for (const m of list) {
        if (!c.person(s, m)) s.people[m] = { at: Date.now() };
        delete s.people[m].via; if (s.gone) delete s.gone[c.trace(m)]; // agregarlo a mano lo vuelve invitado
      }
      if (Object.keys(s.people).length > c.MAX_PEOPLE) throw c.fail(400, 'Por ahora caben ' + c.MAX_PEOPLE + ' clientes.');
      return view(s);
    });
  },
  async remove({ mail }) { return c.change('admin', s => {
    const pago = c.person(s, mail)?.pago; // borrarlo aquí no detiene el cobro
    if (pago?.vivo && !['canceled', 'incomplete_expired', 'incomplete'].includes(pago.estado)) throw c.fail(409, 'Tiene una suscripción vigente y se le seguiría cobrando. Cancélala primero en Stripe, en Clientes.');
    if (c.person(s, mail)) { delete s.people[mail]; (s.gone ||= {})[c.trace(mail)] = 1; } return view(s); }); },
  async open({ on }) {
    if (on && !google.id()) throw c.fail(400, 'Primero conecta la entrada con Google.');
    return c.change('admin', s => { s.open = on === true; return view(s); });
  },
  async invite({ mail }) {
    const s = await c.load(0); if (!c.person(s, mail)) throw c.fail(404, 'Ese correo ya no está en la lista.');
    return { link: SITE + '/entrar#e=' + c.ticket(s, 'enlace', mail, c.INVITE), days: c.INVITE / 86400 };
  },
};

module.exports = async function handler(req, res) {
  if (!allowed(req, res, ['POST'])) return;
  if (!ready()) return send(res, 200, { ready: false });
  let body; try { body = await readJson(req, 50000); } catch (e) { /* se rechaza abajo */ }
  if (!body || typeof body !== 'object' || !Object.hasOwn(OPS, body.op)) return send(res, 400, { error: 'Bad request' });
  try { return send(res, 200, await OPS[body.op](body)); }
  catch (e) {
    if (e.show) return send(res, e.status, { error: e.message });
    console.error('api/clientes:', e.message);
    return send(res, 502, { error: 'El almacén de Vercel no responde. Prueba en un momento.' });
  }
};
