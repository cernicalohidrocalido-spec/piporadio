const { send } = require('./_blob.js');
const { isSameSite } = require('./proxy.js');
const c = require('./_clientes.js');

// «Sincronizar sola» para los clientes, con la clave de ElevenLabs de Felipe. La clave vive
// en Vercel (ELEVENLABS_API_KEY) y nunca llega al navegador. Sin ella, marcan la letra a mano.
//   https://elevenlabs.io/docs/api-reference/forced-alignment/create
const MAX = 4.4e6; // Vercel no acepta más de 4,5 MB por petición

async function body(req) {
  const parts = []; let size = 0;
  for await (const x of req) { size += x.length; if (size > MAX) throw c.fail(413, 'La canción es demasiado larga para sincronizarla sola. Usa «Marcar a mano».'); parts.push(Buffer.from(x)); }
  return Buffer.concat(parts);
}
// Se cuenta antes de llamar, para que nadie pase del límite con varias peticiones a la vez.
const count = (mail, n, tipo, key) => c.change(n > 0 ? 'sync' : 'login', s => {
  const p = c.person(s, mail); if (!p) throw c.fail(401, 'Entra otra vez con tu correo.');
  tipo = c.spend(s, p, n, tipo, key); return { tipo, quedan: c.plan(p).quedan };
});

module.exports = async function handler(req, res) {
  if (!isSameSite(req.headers || {})) return send(res, 403, { error: 'Origin not allowed' });
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed' }); }
  let mail = null, tipo; const key = c.songKey(req.headers['x-cancion']);
  try {
    const me = await c.who(req); if (!me) throw c.fail(401, 'Tu sesión terminó. Entra otra vez con tu correo.');
    const secret = (process.env.ELEVENLABS_API_KEY || '').trim(); if (!secret) throw c.fail(503, 'Por ahora la letra se marca a mano.');
    const type = req.headers['content-type'] || ''; if (!/^multipart\/form-data;/i.test(type)) throw c.fail(400, 'Bad request');
    const data = await body(req);
    const left = await count(me.mail, 1, undefined, key); mail = me.mail; tipo = left.tipo;
    const r = await fetch('https://api.elevenlabs.io/v1/forced-alignment', { method: 'POST', headers: { 'xi-api-key': secret, 'content-type': type }, body: data, signal: AbortSignal.timeout(100e3) });
    if (!r.ok) { console.error('api/sincronizar: ElevenLabs', r.status, (await r.text()).slice(0, 300)); throw c.fail(502, 'No se pudo sincronizar. Prueba en un momento o usa «Marcar a mano».'); }
    const { words, characters } = await r.json(); mail = null;
    return send(res, 200, { words, characters, quedan: left.quedan });
  } catch (e) {
    if (mail) await count(mail, -1, tipo, key).catch(x => console.error('api/sincronizar: devolver:', x.message));
    if (e.show) return send(res, e.status, { error: e.message, pagar: e.pagar });
    console.error('api/sincronizar:', e.message);
    return send(res, 502, { error: 'No se pudo sincronizar. Prueba en un momento o usa «Marcar a mano».' });
  }
};
