const https = require('https');

// Únicos destinos permitidos: exactamente las llamadas que hace la app.
// Para usar una ruta nueva hay que agregarla aquí.
const SERVICES = {
  udio: {
    base: 'https://udioapi.pro',
    routes: {
      '/api/v2/generate':   { method: 'POST', params: [] },
      '/api/v2/extend':     { method: 'POST', params: [] },
      '/api/v2/replace-section':       { method: 'POST', params: [] },
      '/api/v2/upload-cover/generate': { method: 'POST', params: [] },
      '/api/v2/upload-cover/status':   { method: 'GET',  params: ['task_id'] },
      '/api/feed':          { method: 'GET',  params: ['workId'] },
      '/api/v2/feed':       { method: 'GET',  params: ['workId'] },
      '/api/v2/credits':    { method: 'GET',  params: [] },
      '/api/query-credits': { method: 'GET',  params: [] },
    },
  },
  // Separa las segundas voces. No deja que el navegador la llame directo.
  //   https://mvsep.com/full_api
  mvsep: {
    base: 'https://mvsep.com',
    routes: {
      '/api/separation/create': { method: 'POST', params: [], form: true }, // lleva la canción y la clave
      '/api/separation/get':    { method: 'GET',  params: ['hash'] },
    },
  },
  anthropic: {
    base: 'https://api.anthropic.com',
    routes: {
      '/v1/messages': { method: 'POST', params: [] },
    },
  },
};

// Audio de Suno y resultados de MVSEP: solo estos servidores, sin claves y solo si es audio.
const AUDIO_HOSTS = ['tempfile.aiquickdraw.com', 'cdn1.suno.ai', 'cdn2.suno.ai'];
const isMvsepFile = u => /^https:\/\/([a-z0-9-]+\.)?mvsep\.com$/.test(u.origin) && u.pathname.startsWith('/storage/');
const AUDIO_IDLE_MS = 25000;

function sendAudio(req, res, address) {
  let target = null;
  try { target = new URL(address); } catch (e) { /* se rechaza abajo */ }
  if (!target || !(AUDIO_HOSTS.some(h => target.origin === 'https://' + h) || isMvsepFile(target)) || target.username || target.password)
    return reject(res, 403, 'Path not allowed');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return reject(res, 405, 'Method not allowed'); }

  const upstream = https.request({ hostname: target.hostname, port: 443, path: target.pathname + target.search, method: 'GET', headers: { accept: 'audio/*' } }, uRes => {
    const type = String(uRes.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    // Nunca se reenvía otra cosa (por ejemplo HTML), porque saldría desde nuestro dominio.
    const ok = uRes.statusCode === 200 && (/^audio\/[\w.+-]+$/.test(type) || type === 'application/octet-stream' || type === 'binary/octet-stream');
    if (!ok) { uRes.destroy(); return reject(res, 502, 'Audio not available (' + uRes.statusCode + ')'); }
    res.statusCode = 200;
    res.setHeader('content-type', type.startsWith('audio/') ? type : 'audio/mpeg');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'private, no-store');
    // Se transmite por partes: Vercel limita a 4,5 MB las respuestas que no lo hacen.
    uRes.on('error', () => res.destroy());
    uRes.pipe(res);
  });
  upstream.setTimeout(AUDIO_IDLE_MS, () => upstream.destroy(new Error('timeout')));
  upstream.on('error', () => { if (res.headersSent) res.destroy(); else reject(res, 502, 'Audio not available'); });
  res.on('close', () => upstream.destroy());
  upstream.end();
}

const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);

function hostOf(value) {
  try { return new URL(value).host; } catch (e) { return null; }
}

// Solo acepta peticiones hechas desde el mismo sitio que sirve este archivo
// (producción, vistas previas de Vercel o un dominio propio futuro).
// Los navegadores no mandan Origin en los GET del mismo sitio, por eso
// también se revisan Sec-Fetch-Site y, en navegadores viejos, Referer.
function isSameSite(h) {
  if (!h.host) return false;
  if (h.origin) return hostOf(h.origin) === h.host;
  if (h['sec-fetch-site']) return h['sec-fetch-site'] === 'same-origin';
  return hostOf(h.referer) === h.host;
}

function reject(res, status, message) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: message }));
}

module.exports = function handler(req, res) {
  const h = req.headers || {};
  if (!isSameSite(h)) return reject(res, 403, 'Origin not allowed');

  const query   = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  if (query.service === 'audio') return sendAudio(req, res, query.path);
  const service = typeof query.service === 'string' ? own(SERVICES, query.service) : undefined;
  if (!service) return reject(res, 400, 'Unknown service');

  // Se interpreta la dirección completa y se compara ya normalizada, para que
  // trucos como "@otro.com" o "//otro.com" no cambien el servidor de destino.
  let target = null;
  if (typeof query.path === 'string' && query.path.startsWith('/')) {
    try { target = new URL(service.base + query.path); } catch (e) { /* se rechaza abajo */ }
  }
  const route = target && target.origin === service.base ? own(service.routes, target.pathname) : undefined;
  if (!route || [...target.searchParams.keys()].some(k => !route.params.includes(k))) {
    return reject(res, 403, 'Path not allowed');
  }
  if (req.method !== route.method) {
    res.setHeader('Allow', route.method);
    return reject(res, 405, 'Method not allowed');
  }

  const form = route.form && /^multipart\/form-data;/i.test(h['content-type'] || '');
  const reqHeaders = { 'content-type': form ? h['content-type'] : 'application/json' };
  if (h['authorization'])     reqHeaders['authorization']     = h['authorization'];
  if (h['x-api-key'])         reqHeaders['x-api-key']         = h['x-api-key'];
  if (h['anthropic-version']) reqHeaders['anthropic-version'] = h['anthropic-version'];
  if (h['anthropic-dangerous-direct-browser-access'])
    reqHeaders['anthropic-dangerous-direct-browser-access'] = h['anthropic-dangerous-direct-browser-access'];

  const chunks = []; // sin pasar a texto: el audio se estropearía
  req.on('data', chunk => { chunks.push(Buffer.from(chunk)); });
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (body.length) reqHeaders['content-length'] = body.length;

    const opts = {
      hostname: target.hostname,
      port:     443,
      path:     target.pathname + target.search,
      method:   req.method,
      headers:  reqHeaders,
    };

    const upstream = https.request(opts, uRes => {
      res.statusCode = uRes.statusCode;
      res.setHeader('content-type', uRes.headers['content-type'] || 'application/json');
      uRes.pipe(res);
    });
    upstream.on('error', e => { res.statusCode = 502; res.end(JSON.stringify({error: e.message})); });
    if (body.length) upstream.write(body);
    upstream.end();
  });
};
module.exports.isSameSite = isSameSite;
