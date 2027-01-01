const { handleUpload } = require('@vercel/blob/client');
const { del } = require('@vercel/blob');
const { isSameSite } = require('./proxy.js');

// Alojamiento público temporal para hacer covers: Suno necesita bajar la canción
// desde una dirección pública. El navegador sube el audio directo a Vercel Blob
// (una función de Vercel no acepta más de 4,5 MB); aquí solo se da el permiso.
// La app borra el archivo al terminar; si no llega a hacerlo, caduca solo en un día.
//   https://vercel.com/docs/vercel-blob/client-upload
const MAX_BYTES = 80 * 1024 * 1024;
const NAME = /^cover\/[\w-]{1,60}\.\w{2,4}$/;
const STORED = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/cover\/[\w.-]+$/i;

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
}
async function readJson(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > 10000) throw new Error('too long'); }
  return JSON.parse(text);
}

module.exports = async function handler(req, res) {
  // La contraseña ya la pidió middleware.js
  if (!isSameSite(req.headers || {})) return send(res, 403, { error: 'Origin not allowed' });
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (req.method === 'GET') return send(res, 200, { ready: !!token });
  if (req.method !== 'POST' && req.method !== 'DELETE') { res.setHeader('Allow', 'GET, POST, DELETE'); return send(res, 405, { error: 'Method not allowed' }); }
  if (!token) return send(res, 503, { error: 'Storage not configured' });

  let body;
  try { body = await readJson(req); } catch (e) { return send(res, 400, { error: 'Bad request' }); }
  try {
    if (req.method === 'DELETE') {
      if (typeof body?.url !== 'string' || !STORED.test(body.url)) return send(res, 403, { error: 'Path not allowed' });
      await del(body.url, { token });
      return send(res, 200, { ok: true });
    }
    if (body?.type !== 'blob.generate-client-token' || !NAME.test(body.payload?.pathname)) return send(res, 403, { error: 'Path not allowed' });
    return send(res, 200, await handleUpload({
      body, request: req, token,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ['audio/*'], maximumSizeInBytes: MAX_BYTES, addRandomSuffix: true, ttlDays: 1,
        validUntil: Date.now() + 15 * 60000,
      }),
    }));
  } catch (e) {
    console.error('api/audio:', e.message);
    return send(res, 502, { error: 'Storage error' });
  }
};
