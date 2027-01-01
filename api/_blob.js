const { createHmac, timingSafeEqual } = require('node:crypto');
const blob = require('@vercel/blob');
const { isSameSite } = require('./proxy.js');

// Lo común de /api/audio y /api/cloud. El guion bajo evita que Vercel lo publique.
// El almacén es un Vercel Blob privado: nada se lee ni se escribe sin un enlace
// firmado aquí, que sirve para un solo archivo y caduca en minutos.
//   https://vercel.com/docs/vercel-blob/vercel-signed-urls
const ready = () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
}
async function readJson(req, max) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  const parts = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > max) throw new Error('too long'); parts.push(Buffer.from(chunk)); }
  return JSON.parse(Buffer.concat(parts).toString());
}

// La misma sesión que firma middleware.js. Se vuelve a comprobar aquí para que los
// archivos sigan cerrados aunque esa puerta fallara algún día.
function hasSession(req) {
  const user = (process.env.PIPORADIO_USER || '').trim().toLowerCase(), password = (process.env.PIPORADIO_PASSWORD || '').trim();
  const found = /(?:^|;\s*)__Host-pr_sesion=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers?.cookie || '');
  if (!user || password.length < 12 || !found || +found[1] < Date.now() / 1000) return false;
  const mac = createHmac('sha256', JSON.stringify(['sesion', user, password])).update(found[1]).digest();
  return timingSafeEqual(mac, Buffer.from(found[2], 'hex'));
}

// Las puertas de siempre. Devuelve true si la petición puede seguir.
function allowed(req, res, methods) {
  if (!isSameSite(req.headers || {})) send(res, 403, { error: 'Origin not allowed' });
  else if (!hasSession(req)) send(res, 401, { error: 'Tu sesión terminó. Recarga la página para entrar.' });
  else if (!methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); send(res, 405, { error: 'Method not allowed' }); }
  else return true;
  return false;
}

async function signPut(pathname, size, options) {
  const validUntil = Date.now() + 30 * 60000;
  const token = await blob.issueSignedToken({ pathname, operations: ['put'], maximumSizeInBytes: size, validUntil });
  return (await blob.presignUrl(token, { operation: 'put', pathname, access: 'private', maximumSizeInBytes: size, addRandomSuffix: false, validUntil, ...options })).presignedUrl;
}
async function signGet(pathname, minutes) {
  const validUntil = Date.now() + minutes * 60000;
  const token = await blob.issueSignedToken({ pathname, operations: ['get'], validUntil });
  return (await blob.presignUrl(token, { operation: 'get', pathname, access: 'private', validUntil })).presignedUrl;
}

module.exports = { ready, send, readJson, hasSession, allowed, signPut, signGet };
