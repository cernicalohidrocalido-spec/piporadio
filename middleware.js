// Puerta de entrada: Vercel ejecuta este archivo antes de servir cualquier
// página, archivo o función (/api/proxy incluido).
//
// El usuario y la contraseña NO van aquí (el repositorio es público). Se leen
// de las variables de entorno PIPORADIO_USER y PIPORADIO_PASSWORD de Vercel.
// Si faltan, nadie entra: se muestra un aviso en lugar de la app.
//
// La excepción es Canta Tu Canción (carpeta canta/ y dominio cantatucancion.com):
// - PUBLIC_FILES se entrega sin contraseña en cualquier dirección.
// - En el dominio público, /herramientas abre la app en su versión para clientes, solo a
//   quien entró con un correo autorizado (api/cuenta.js). Los archivos de CLIENT_FILES son
//   código sin datos de nadie. Nada de ese dominio llega a la nube, al intermediario ni a
//   la lista de clientes: esas rutas siguen pidiendo la sesión de Piporadio.

export const config = { runtime: 'nodejs' };

const COOKIE = '__Host-pr_sesion';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MIN_PASSWORD = 12; // no hay bloqueo por intentos, así que debe ser larga
const FAIL_DELAY_MS = 1000;

// Rutas exactas, nunca un prefijo: lo que no esté aquí sigue pidiendo contraseña.
const PUBLIC_HOSTS = new Set(['cantatucancion.com', 'www.cantatucancion.com']);
const PUBLIC_FILES = new Set(['/canta', '/canta/', ...['index.html', 'logo.svg', 'icono.svg', 'icono-180.png', 'favicon.ico', 'compartir.png', 'tono.png', 'muestra-original.mp4', 'muestra-karaoke.mp4', 'muestra.jpg', 'muestra-original-vertical.mp4', 'muestra-karaoke-vertical.mp4', 'muestra-vertical.jpg', 'entrar.html', 'privacidad.html', 'condiciones.html', 'pantalla-letra.jpg', 'pantalla-aspecto.jpg', 'pantalla-varias.jpg'].map(f => '/canta/' + f)]);

const CLIENT_API = new Set(['/api/cuenta', '/api/sincronizar', '/api/cancion', '/api/pago', '/api/stripe']);
const CLIENT_FILES = new Set([
  'studio.css', 'inicio.css', 'cantar.css', 'ocasion.css', 'cliente.css',
  'studio.js', 'suno-audio.js', 'voice.js', 'remix.js', 'editor.js', 'choir-edit.js', 'karaoke-estilo.js', 'karaoke-tono.js', 'karaoke-limpiar.js',
  'karaoke-publicar.js', 'karaoke-lote.js', 'karaoke-pasos.js', 'karaoke.js', 'cloud.js', 'mezclar.js', 'crear.js', 'inicio.js', 'cantar.js', 'ocasion.js', 'clientes.js', 'cliente.js', 'pago.js',
  'mastering-engine.js', 'tono-worker.js', 'coros.mjs',
  ...['iconos.min.js', 'wavesurfer.min.js', 'lame.min.js', 'mediabunny.min.js', 'signalsmith-stretch.js', 'coros.onnx', 'voces.onnx', 'ort.wasm.min.mjs', 'ort.webgpu.min.mjs',
    'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm',
    ...['anton', 'fredoka', 'lobster', 'montserrat', 'playfair'].map(f => 'fuentes/' + f + '.woff2')].map(f => 'lib/' + f),
].map(f => '/' + f));

const enc = new TextEncoder();

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
  return [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Compara sin revelar por el tiempo de respuesta cuántos caracteres coinciden.
function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const normUser = value => value.trim().toLowerCase();

// La firma depende del usuario y la contraseña: al cambiarlos en Vercel se
// cierran todas las sesiones abiertas.
const sessionSecret = creds => JSON.stringify(['sesion', creds.user, creds.password]);

async function newCookie(creds) {
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const value = expires + '.' + await sign(sessionSecret(creds), expires);
  return `${COOKIE}=${value}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

async function hasSession(request, creds) {
  const found = (request.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  if (!found) return false;
  const [expires, mac = ''] = found.slice(COOKIE.length + 1).split('.');
  if (!/^\d+$/.test(expires) || Number(expires) < Date.now() / 1000) return false;
  return equal(mac, await sign(sessionSecret(creds), expires));
}

async function validLogin(request, creds) {
  let form;
  try { form = await request.formData(); } catch (e) { return false; }
  const user = form.get('usuario'), password = form.get('contrasena');
  if (typeof user !== 'string' || typeof password !== 'string') return false;
  const expected = await sign('entrada', JSON.stringify([creds.user, creds.password]));
  return equal(expected, await sign('entrada', JSON.stringify([normUser(user), password.trim()])));
}

function page(status, content) {
  return new Response(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f5f6f8">
<meta name="robots" content="noindex">
<title>Entrar a PipoRadio</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700&family=Figtree:wght@400;500;600&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
body{min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#f5f6f8;color:#161a22;font:16px/1.5 'Figtree',system-ui,sans-serif}
main{width:100%;max-width:380px;background:#fff;border:1px solid #e3e6eb;border-radius:14px;padding:32px 28px;box-shadow:0 1px 2px rgba(22,26,34,.05)}
h1{font:700 28px/1.15 'Bricolage Grotesque','Figtree',system-ui,sans-serif;letter-spacing:-.02em;margin-bottom:22px}
label{display:block;font-size:14px;font-weight:600;color:#4a5160;margin-bottom:6px}
input{width:100%;font:inherit;color:inherit;background:#fff;border:1px solid #8a92a0;border-radius:9px;padding:11px 13px;margin-bottom:18px}
button{width:100%;font:inherit;font-weight:600;color:#161a22;background:#ffb81c;border:0;border-radius:9px;padding:12px;cursor:pointer}
button:hover{background:#f5a900}
:focus-visible{outline:2px solid #955800;outline-offset:2px}
.error{color:#b42020;font-weight:500;margin-bottom:18px}
code{font-size:14px;overflow-wrap:anywhere}
</style>
</head>
<body><main><h1>PipoRadio</h1>${content}</main></body>
</html>`, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
    },
  });
}

const loginPage = (status, error = '') => page(status, `
<form method="post" action="/entrar">
${error && `<p class="error" role="alert">${error}</p>`}
<label for="u">Usuario</label>
<input id="u" name="usuario" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required autofocus>
<label for="p">Contraseña</label>
<input id="p" name="contrasena" type="password" autocomplete="current-password" required>
<button>Entrar</button>
</form>`);

const redirect = (path, cookie) => new Response(null, {
  status: 303,
  headers: { location: path, 'cache-control': 'no-store', ...(cookie && { 'set-cookie': cookie }) },
});

// Señal de Vercel para continuar hacia lo que se pidió.
const proceed = headers => new Response(null, { headers: { 'x-middleware-next': '1', ...headers } });

// Señal de Vercel para servir otro archivo sin cambiar la dirección.
const rewrite = (request, path) => new Response(null, { headers: { 'x-middleware-rewrite': new URL(path, request.url).href } });

// ¿Tiene acceso este cliente? Lo decide api/cuenta.js con la lista al día. null: no se pudo saber.
async function clientAllowed(request) {
  try {
    const res = await fetch(new URL('/api/cuenta', request.url), { headers: { cookie: request.headers.get('cookie') || '' }, redirect: 'manual', signal: AbortSignal.timeout(10000) });
    return res.status === 200 ? true : res.status === 401 ? false : null;
  } catch (e) { return null; }
}

async function publicPage(request) {
  const { pathname, hostname } = new URL(request.url);
  const reads = request.method === 'GET' || request.method === 'HEAD';
  if (reads && PUBLIC_FILES.has(pathname)) return proceed();
  if (!PUBLIC_HOSTS.has(hostname)) return null;
  // En el dominio público no existe Piporadio, ni con su sesión abierta.
  if (CLIENT_API.has(pathname)) return proceed(); // cada una revisa la sesión del cliente, o la firma de Stripe
  if (reads && pathname === '/') return rewrite(request, '/canta/index.html');
  if (reads && pathname === '/entrar') return rewrite(request, '/canta/entrar.html');
  if (reads && pathname === '/herramientas') {
    const ok = await clientAllowed(request);
    if (ok) return rewrite(request, '/index.html');
    return redirect(ok === false ? '/entrar' : '/entrar#error');
  }
  if (reads && CLIENT_FILES.has(pathname)) return proceed();
  if (reads && pathname === '/favicon.ico') return rewrite(request, '/canta/favicon.ico');
  return redirect('/');
}

export default async function middleware(request) {
  const open = await publicPage(request);
  if (open) return open;

  const { pathname } = new URL(request.url);
  const isApi = pathname.startsWith('/api/');
  const creds = {
    user: normUser(process.env.PIPORADIO_USER || ''),
    password: (process.env.PIPORADIO_PASSWORD || '').trim(),
  };

  if (!creds.user || creds.password.length < MIN_PASSWORD) {
    if (isApi) return Response.json({ error: 'Acceso sin configurar' }, { status: 503 });
    return page(503, `<p>Falta configurar el acceso. En Vercel, define <code>PIPORADIO_USER</code> y <code>PIPORADIO_PASSWORD</code> (mínimo ${MIN_PASSWORD} caracteres) y vuelve a publicar.</p>`);
  }

  if (pathname === '/salir') {
    return redirect('/', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  }

  if (pathname === '/entrar' && request.method === 'POST') {
    if (await validLogin(request, creds)) return redirect('/', await newCookie(creds));
    await new Promise(r => setTimeout(r, FAIL_DELAY_MS));
    return loginPage(401, 'El usuario o la contraseña no coinciden.');
  }

  if (await hasSession(request, creds)) {
    if (pathname === '/entrar') return redirect('/');
    // Abrir la app renueva los 30 días.
    return pathname === '/' ? proceed({ 'set-cookie': await newCookie(creds) }) : proceed();
  }

  if (isApi) return Response.json({ error: 'Tu sesión terminó. Recarga la página para entrar.' }, { status: 401 });
  return loginPage(401);
}
