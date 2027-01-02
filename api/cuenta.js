const { send, readJson } = require('./_blob.js');
const { isSameSite } = require('./proxy.js');
const c = require('./_clientes.js');
const google = require('./_google.js');
const cobro = require('./_cobro.js');

// La entrada de los clientes de Canta Tu Canción. Solo entran los correos que Felipe
// agregó en Piporadio (api/clientes.js) y, si él abre el registro, quien entre con Google.
//   GET                    → quién soy y cuánto me queda (renueva los 30 días)
//   POST pedir { correo }  → manda un código a ese correo
//   POST entrar { correo, codigo } o { enlace }
//   POST google { credencial }  → la ficha que da el botón de Google
//   POST salir
const SITE = 'https://www.cantatucancion.com';
const MAIL = 'cantatucancion.app@gmail.com'; // ya es público: sale en la página
const DAILY = 60; // correos al día entre todos; Gmail permite 500
const canMail = () => !!(process.env.GMAIL_APP_PASSWORD || '').trim();

async function mail(to, code, link) {
  const box = require('nodemailer').createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, connectionTimeout: 10000, socketTimeout: 15000,
    auth: { user: MAIL, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s/g, '') } });
  const nice = code.slice(0, 4) + '-' + code.slice(4);
  await box.sendMail({ from: { name: 'Canta Tu Canción', address: MAIL }, to, subject: nice + ' es tu código para entrar',
    text: `Tu código para entrar a Canta Tu Canción es:\n\n${nice}\n\nVale 10 minutos. Si estás en el mismo dispositivo, también puedes entrar con este enlace:\n${link}\n\nSi no lo pediste tú, ignora este correo.`,
    html: `<div style="font:16px/1.5 sans-serif;color:#161a22"><p>Tu código para entrar a Canta Tu Canción es:</p><p style="font:700 30px/1.2 monospace;letter-spacing:3px">${nice}</p><p>Vale 10 minutos. Si estás en el mismo dispositivo, también puedes <a href="${link}">entrar con este enlace</a>.</p><p style="color:#4a5160;font-size:14px">Si no lo pediste tú, ignora este correo.</p></div>` });
}

// Apuntar la última entrada es útil, pero no puede impedir que alguien entre.
const seen = async (s, who) => { if (s.people[who].login !== c.day()) await c.change('login', s => { const p = c.person(s, who); if (p) p.login = c.day(); }).catch(e => console.error('api/cuenta: última entrada:', e.message)); };

const OPS = {
  async pedir({ correo }) {
    const to = c.normMail(correo);
    if (!c.isMail(to)) throw c.fail(400, 'Revisa el correo: parece incompleto.');
    if (!canMail()) throw c.fail(503, 'Todavía no mandamos códigos por correo. Entra con el enlace de tu invitación o escríbenos a ' + MAIL + '.');
    const start = Date.now(), s = await c.find(to);
    if (c.person(s, to)) await c.change('login', s => { // se cuenta antes de mandar, para que nadie llene el buzón de un cliente
      const p = c.person(s, to); if (!p) return;
      const today = c.day(), mine = p.sends?.d === today ? p.sends : { d: today, n: 0, last: 0 }, all = s.sends?.d === today ? s.sends.n : 0;
      if (c.now() - mine.last < 60 || mine.n >= c.SENDS || all >= DAILY) throw c.fail(0, '');
      p.sends = { d: today, n: mine.n + 1, last: c.now() }; s.sends = { d: today, n: all + 1 };
      return { code: c.code(s, to), link: SITE + '/entrar#e=' + c.ticket(s, 'enlace', to, c.LINK) };
    }).then(x => x && mail(to, x.code, x.link)).catch(e => { if (!e.show) console.error('api/cuenta: correo:', e.message); });
    // La respuesta es la misma y tarda parecido si el correo no tiene acceso: no se revela quién es cliente.
    await new Promise(r => setTimeout(r, Math.max(0, 2500 + Math.random() * 500 - (Date.now() - start))));
    return { ok: true };
  },
  async entrar({ correo, codigo, enlace }, res) {
    const t = enlace !== undefined ? c.parse(enlace) : null, who = t ? t.mail : c.normMail(correo);
    const bad = enlace !== undefined ? 'Este enlace ya no sirve. Pide un código con tu correo.' : 'El código no coincide o ya venció. Pide otro.';
    if (!c.isMail(who)) throw c.fail(401, bad);
    const s = await c.find(who);
    if (!c.person(s, who) || !(t ? c.valid(s, 'enlace', t) : c.isCode(s, who, codigo))) throw c.fail(401, bad);
    await seen(s, who);
    res.setHeader('set-cookie', c.sessionCookie(s, who));
    return { ok: true };
  },
  async google({ credencial }, res) {
    const who = await google.verify(credencial);
    if (!who || !c.isMail(who)) throw c.fail(401, 'Google no confirmó tu correo. Inténtalo otra vez.');
    let s = await c.find(who); const p = c.person(s, who);
    if (!p) {
      const no = c.fail(403, who + ' todavía no tiene acceso. Escríbenos a ' + MAIL + ' para pedirlo.');
      if (!s?.open || s.gone?.[c.trace(who)]) throw no; // sin gastar una escritura
      await c.change('login', s => { if (!c.signUp(s, who)) throw no; s.people[who].login = c.day(); });
      s = await c.load();
    } else await seen(s, who);
    res.setHeader('set-cookie', c.sessionCookie(s, who));
    return { ok: true };
  },
  async salir(body, res) { res.setHeader('set-cookie', c.setCookie('', 0)); return { ok: true }; },
};

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const me = await c.who(req);
      if (!me) return send(res, 401, { error: 'Entra con tu correo.', google: google.id(), codigos: canMail(), abierto: !!(await c.glance())?.open });
      res.setHeader('set-cookie', c.sessionCookie(me.s, me.mail));
      const { tipo, total, quedan } = c.plan(me.s.people[me.mail]);
      return send(res, 200, { correo: me.mail, sincronizar: !!process.env.ELEVENLABS_API_KEY, plan: tipo, quedan, total, pago: cobro.summary(me.s, me.s.people[me.mail]) });
    }
    if (!isSameSite(req.headers || {})) return send(res, 403, { error: 'Origin not allowed' });
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { error: 'Method not allowed' }); }
    let body; try { body = await readJson(req, 9000); } catch (e) { /* se rechaza abajo */ }
    if (!body || typeof body !== 'object' || !Object.hasOwn(OPS, body.op)) return send(res, 400, { error: 'Bad request' });
    return send(res, 200, await OPS[body.op](body, res));
  } catch (e) {
    if (e.show) return send(res, e.status, { error: e.message });
    console.error('api/cuenta:', e.message);
    return send(res, 503, { error: 'No pudimos revisar tu acceso. Prueba en un momento.' });
  }
};
