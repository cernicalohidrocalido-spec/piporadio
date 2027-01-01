const https = require('https');

// Únicos destinos permitidos: exactamente las llamadas que hace la app.
// Para usar una ruta nueva hay que agregarla aquí.
const SERVICES = {
  udio: {
    base: 'https://udioapi.pro',
    routes: {
      '/api/v2/generate':   { method: 'POST', params: [] },
      '/api/feed':          { method: 'GET',  params: ['workId'] },
      '/api/v2/credits':    { method: 'GET',  params: [] },
      '/api/query-credits': { method: 'GET',  params: [] },
    },
  },
  anthropic: {
    base: 'https://api.anthropic.com',
    routes: {
      '/v1/messages': { method: 'POST', params: [] },
    },
  },
};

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

  const reqHeaders = { 'content-type': 'application/json' };
  if (h['authorization'])     reqHeaders['authorization']     = h['authorization'];
  if (h['x-api-key'])         reqHeaders['x-api-key']         = h['x-api-key'];
  if (h['anthropic-version']) reqHeaders['anthropic-version'] = h['anthropic-version'];
  if (h['anthropic-dangerous-direct-browser-access'])
    reqHeaders['anthropic-dangerous-direct-browser-access'] = h['anthropic-dangerous-direct-browser-access'];

  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    if (body) reqHeaders['content-length'] = Buffer.byteLength(body);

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
    if (body) upstream.write(body);
    upstream.end();
  });
};
