const { randomUUID } = require('node:crypto');
const { del } = require('@vercel/blob');
const { ready, send, readJson, allowed, signPut, signGet } = require('./_blob.js');

// Copia temporal para hacer covers: Suno necesita bajar la canción desde una dirección
// que pueda abrir sin contraseña. Se sube al mismo almacén privado de los proyectos y
// se le da un enlace firmado que caduca. El navegador sube el audio directo (una función
// de Vercel no acepta más de 4,5 MB); aquí solo se firma.
// La app borra el archivo al terminar; si no llega a hacerlo, se borra solo en un día.
const MAX_BYTES = 80 * 1024 * 1024;
const EXT = /^(mp3|wav|ogg|flac|m4a)$/;
const STORED = /^cover\/[0-9a-f-]{36}\.\w{3,4}$/;

module.exports = async function handler(req, res) {
  if (!allowed(req, res, ['GET', 'POST', 'DELETE'])) return;
  if (req.method === 'GET') return send(res, 200, { ready: ready() });
  if (!ready()) return send(res, 503, { error: 'Storage not configured' });
  let body;
  try { body = await readJson(req, 10000); } catch (e) { return send(res, 400, { error: 'Bad request' }); }
  try {
    if (req.method === 'DELETE') {
      if (typeof body?.path !== 'string' || !STORED.test(body.path)) return send(res, 403, { error: 'Path not allowed' });
      await del(body.path);
      return send(res, 200, { ok: true });
    }
    if (typeof body?.ext !== 'string' || !EXT.test(body.ext) || !(Number.isInteger(body.size) && body.size > 0 && body.size <= MAX_BYTES)) return send(res, 403, { error: 'File not allowed' });
    const path = 'cover/' + randomUUID() + '.' + body.ext;
    return send(res, 200, { path, put: await signPut(path, body.size, { ttlDays: 1 }), url: await signGet(path, 120) });
  } catch (e) {
    console.error('api/audio:', e.message);
    return send(res, 502, { error: 'Storage error' });
  }
};
