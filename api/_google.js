const { createPublicKey, verify: check } = require('node:crypto');

// Entrar con Google: el botón da una ficha firmada por Google y aquí se comprueba.
//   https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
// GOOGLE_CLIENT_ID no es secreto (viaja en la página); sin él, el botón no aparece.
const KEYS = 'https://www.googleapis.com/oauth2/v3/certs';
const id = () => { const x = (process.env.GOOGLE_CLIENT_ID || '').trim(); return /^[\w-]+\.apps\.googleusercontent\.com$/.test(x) ? x : null; };

let keys = { at: 0, tried: 0, list: [] };
async function keyFor(kid) {
  const now = Date.now(), find = () => keys.list.find(k => k.kid === kid);
  // Google las cambia cada pocos días. Una desconocida se vuelve a buscar, como mucho una vez por minuto.
  if ((now - keys.at > 36e5 || !find()) && now - keys.tried > 6e4) {
    keys.tried = now;
    const r = await fetch(KEYS, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('claves de Google: ' + r.status);
    keys = { at: now, tried: now, list: (await r.json()).keys };
  }
  return find();
}
const read = part => JSON.parse(Buffer.from(part, 'base64url').toString());

// Devuelve el correo confirmado, en minúsculas, o null si la ficha no vale.
async function verify(token) {
  const client = id(), m = typeof token === 'string' && /^([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(token);
  if (!client || !m) return null;
  let head, data; try { head = read(m[1]); data = read(m[2]); } catch (e) { return null; }
  if (head?.alg !== 'RS256' || typeof head.kid !== 'string') return null;
  const jwk = await keyFor(head.kid); if (!jwk) return null;
  if (!check('RSA-SHA256', Buffer.from(m[1] + '.' + m[2]), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(m[3], 'base64url'))) return null;
  const now = Date.now() / 1000;
  if (data.aud !== client || !['accounts.google.com', 'https://accounts.google.com'].includes(data.iss) || !(data.exp > now) || !(data.iat < now + 300)) return null;
  return data.email_verified === true && typeof data.email === 'string' ? data.email.trim().toLowerCase() : null;
}
module.exports = { id, verify, forget() { keys = { at: 0, tried: 0, list: [] }; } };
