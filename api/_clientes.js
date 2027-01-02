const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const blob = require('@vercel/blob');
const { ready } = require('./_blob.js');

// Los clientes de Canta Tu Canción: quién puede entrar y cuánto ha usado. Todo vive en un
// solo archivo del almacén privado, aparte de los proyectos de Felipe (indice.json):
//   { v, secret, open, people: { correo: { at, via, login, sends: {d,n,last}, sync: {m,n,ids}, libre, gratis, veces, video, pago } },
//   pago lo escribe api/_cobro.js con lo que dice Stripe.
//     gone: { sha256: 1 }, signs: {d,n}, free: {m,n}, ops: {m,n} }
// via «google»: se registró sin invitación. open: registro abierto, lo enciende Felipe en Clientes.
// La clave que firma las entradas es propia y al azar: los clientes nunca reciben nada
// derivado de la contraseña de Piporadio. Quitar a alguien, o quitarlo y volver a
// agregarlo, anula sus sesiones, códigos e invitaciones, porque la firma incluye «at».
const FILE = 'clientes.json', COOKIE = '__Host-ctc_sesion', DAY = 86400;
const SESSION = 30 * DAY, INVITE = 7 * DAY, LINK = 20 * 60, STEP = 10 * 60;
const MAX_PEOPLE = 3000, SONGS = 20, SENDS = 5;
// Quien se registra por su cuenta tiene una canción gratis. Lo que se regala al mes entre
// todos, y cuántos se registran al día, tiene tope: sale del saldo de Felipe.
const TRIAL = 1, TRIALS = 300, SIGNUPS = 60;
// La nube de Felipe (api/cloud.js) se detiene en 1700 de las 2000 escrituras gratis del mes.
// Aquí se usan como mucho 280, y siempre quedan algunas para entrar y para agregar gente.
// Con el registro abierto hace falta Vercel Pro, que cobra 5 USD por millón: ahí sobra con otro tope.
const LIMIT = { sync: 180, login: 230, pago: 265, admin: 280 }, LIMIT_OPEN = { sync: 20000, login: 25000, pago: 30000, admin: 30000 };
// Lecturas del almacén que se pueden pedir sin haber entrado, por día y por servidor.
const STRANGER_READS = 200;

const now = () => Math.floor(Date.now() / 1000);
const month = () => new Date().toISOString().slice(0, 7), day = () => new Date().toISOString().slice(0, 10);
const normMail = x => typeof x === 'string' ? x.trim().toLowerCase() : '';
const isMail = x => x.length <= 120 && /^[a-z0-9._%+'-]+@([a-z0-9-]+\.)+[a-z]{2,}$/.test(x);
const person = (s, mail) => s && Object.hasOwn(s.people, mail) ? s.people[mail] : null;
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fail = (status, error) => Object.assign(new Error(error), { status, show: true });

// ── Archivo ──
let copy = null, strangers = { d: '', n: 0 };
async function read() {
  const r = await blob.get(FILE, { access: 'private', useCache: false });
  if (!r) return { state: null, etag: null };
  const state = JSON.parse(await new Response(r.stream).text());
  if (state?.v !== 1 || !state.secret || !state.people) throw new Error('clientes.json ilegible');
  return { state, etag: r.blob.etag.replace(/^W\//, '') };
}
// La copia en memoria evita una lectura por visita. age: segundos que puede tener.
async function load(age = 60) {
  if (!ready()) return null;
  if (!copy || now() - copy.at > age) copy = { at: now(), state: (await read()).state };
  return copy.state;
}
// Para quien aún no ha entrado: si su correo no está en la copia se vuelve a mirar, con un tope.
async function find(mail) {
  const s = copy?.state || null;
  if (s && person(s, mail) && now() - copy.at < 60) return s;
  if (strangers.d !== day()) strangers = { d: day(), n: 0 };
  if (strangers.n >= (s?.open ? 25 : 1) * STRANGER_READS) return s;
  if (copy && now() - copy.at < 5) return s;
  strangers.n++;
  return load(0);
}
// Para la página de entrada, sin gastar lecturas: lo que se sepa de hace 10 minutos o menos.
const glance = () => copy && now() - copy.at < 600 ? copy.state : find('');
const used = s => s.ops?.m === month() ? s.ops.n : 0;
// Lee, cambia y guarda. Si otro servidor guardó entre medias, se repite.
async function change(kind, fn) {
  for (let i = 0; ; i++) {
    const { state, etag } = await read(), s = state || { v: 1, secret: randomBytes(32).toString('hex'), people: {} };
    if (used(s) + 1 > (s.open ? LIMIT_OPEN : LIMIT)[kind]) throw fail(429, 'Se alcanzó el límite gratis de este mes.');
    const out = fn(s);
    s.ops = { m: month(), n: used(s) + 1 };
    try {
      await blob.put(FILE, JSON.stringify(s), { access: 'private', addRandomSuffix: false, contentType: 'application/octet-stream', cacheControlMaxAge: 60,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }) });
      copy = { at: now(), state: s };
      return out;
    } catch (e) {
      if ((etag && !(e instanceof blob.BlobPreconditionFailedError)) || i >= 4) throw e;
      await new Promise(r => setTimeout(r, 100 + Math.random() * 300));
    }
  }
}

// ── Firmas ──
const mac = (s, ...parts) => createHmac('sha256', Buffer.from(s.secret, 'hex')).update(JSON.stringify(parts)).digest();
// kind: «sesion» (cookie) o «enlace» (invitación y botón del correo). Uno no sirve como el otro.
function ticket(s, kind, mail, seconds) {
  const exp = now() + seconds;
  return Buffer.from(mail).toString('base64url') + '.' + exp + '.' + mac(s, kind, mail, s.people[mail].at, exp).toString('hex');
}
const parse = t => { const m = typeof t === 'string' && /^([\w-]{1,170})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(t); return m ? { mail: Buffer.from(m[1], 'base64url').toString(), exp: +m[2], mac: m[3] } : null; };
function valid(s, kind, t) {
  const p = s && person(s, t.mail);
  return !!p && t.exp > now() && same(t.mac, mac(s, kind, t.mail, p.at, t.exp).toString('hex'));
}
// El código del correo: 8 signos de 31 (unos 850 mil millones), así que no se puede adivinar
// probando. Vale entre 10 y 20 minutos y no hace falta guardarlo.
const SIGNS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function code(s, mail, back = 0) {
  const step = Math.floor(now() / STEP) - back, n = mac(s, 'codigo', mail, s.people[mail].at, step).readBigUInt64BE();
  let out = ''; for (let i = 0, x = n; i < 8; i++, x /= 31n) out += SIGNS[Number(x % 31n)];
  return out;
}
const isCode = (s, mail, text) => { const t = String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); return t.length === 8 && [0, 1].some(b => same(t, code(s, mail, b))); };

// ── Sesión ──
const setCookie = (value, age) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const sessionCookie = (s, mail) => setCookie(ticket(s, 'sesion', mail, SESSION), SESSION);
// El correo de quien pide, o null. Se revisa siempre contra la lista, no solo la firma.
async function who(req) {
  const t = parse(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(req.headers?.cookie || '')?.[1]);
  if (!t || !isMail(t.mail) || t.exp < now()) return null;
  let s = await load();
  if (!person(s, t.mail)) s = await find(t.mail); // recién registrado por otro servidor
  return valid(s, 'sesion', t) ? { mail: t.mail, s } : null;
}

// ── Canciones ──
// Una canción se cuenta la primera vez que se sincroniza y puede repetirse TRIES veces sin gastar
// otra. El navegador manda su identificador; aquí se guarda una huella corta.
const TRIES = 4;
const songKey = id => createHash('sha256').update(typeof id === 'string' && /^[\w-]{8,64}$/.test(id) ? id : randomBytes(16)).digest('base64url').slice(0, 12);
// Lo pagado en el modo de prueba de Stripe deja de valer en cuanto se cobra de verdad.
const liveMode = () => /^(sk|rk)_live_/.test((process.env.STRIPE_SECRET_KEY || '').trim());
const paid = p => p.pago?.hasta > now() && (p.pago.vivo !== false || !liveMode());
// El mes de quien paga empieza el día de su cobro; el de los invitados, el día 1.
const period = p => paid(p) && p.pago.desde ? 'p' + p.pago.desde : month();
const songs = p => p.sync?.m === period(p) ? p.sync.n : 0;

// ── Plan ──
// «invitado» lo agregó Felipe; «pago» mientras pago.hasta (segundos) sea futuro; si no, «gratis».
function plan(p) {
  const tipo = paid(p) ? 'pago' : p.via === 'google' ? 'gratis' : 'invitado', total = tipo === 'gratis' ? TRIAL : SONGS;
  return { tipo, total, quedan: Math.max(0, total - (tipo === 'gratis' ? p.libre || 0 : songs(p))) };
}
const USED = 'Ya usaste tu canción gratis.', AGAIN = 'Esta canción ya se sincronizó ' + TRIES + ' veces. Puedes corregirla con «Marcar a mano».';
const needPay = () => Object.assign(fail(402, USED + ' Suscríbete para hacer más.'), { pagar: true });
// Apunta una canción sincronizada (n = 1) o la devuelve si falló (n = -1, con el tipo que se cobró).
function spend(s, p, n, tipo = plan(p).tipo, key = songKey()) {
  if (tipo === 'gratis') {
    const all = s.free?.m === month() ? s.free.n : 0, mine = p.gratis === key;
    if (n > 0 && p.libre && !mine) throw needPay();
    if (n > 0 && mine && p.veces >= TRIES) throw fail(429, AGAIN);
    if (n > 0 && all >= TRIALS) throw fail(429, 'Este mes ya se acabaron las canciones gratis. Puedes usar «Marcar a mano».');
    s.free = { m: month(), n: Math.max(0, all + n) };
    if (n > 0) Object.assign(p, { libre: 1, gratis: key, veces: (mine && p.veces || 0) + 1 });
    else if (mine) { p.veces = Math.max(0, p.veces - 1); if (!p.veces && !p.video) { p.libre = 0; delete p.gratis; } }
    return tipo;
  }
  const m = n > 0 ? period(p) : p.sync?.m, ids = p.sync?.m === m && p.sync.ids || {}, had = Object.hasOwn(ids, key) ? ids[key] : 0, count = n > 0 ? songs(p) : p.sync?.n || 0;
  if (n > 0 && !had && count >= SONGS) throw fail(429, 'Ya sincronizaste tus ' + SONGS + ' canciones de este mes. Puedes seguir con «Marcar a mano».');
  if (had >= TRIES && n > 0) throw fail(429, AGAIN);
  if (n < 0 && !had) return tipo; // el mes cambió entre medias
  ids[key] = had + n; if (!ids[key]) delete ids[key];
  p.sync = { m, n: count + (n > 0 ? +!had : had === 1 ? -1 : 0), ids };
  return tipo;
}
// Crear los videos de una canción: sin suscripción, solo los de la gratis y las ya sincronizadas.
// Devuelve si ya se podía; si no, mark la deja apuntada como la canción gratis.
const hasSong = (p, key) => plan(p).tipo !== 'gratis' || p.gratis === key || Object.hasOwn(p.sync?.ids || {}, key);
function mark(p, key) { if (hasSong(p, key)) return; if (p.libre) throw needPay(); Object.assign(p, { libre: 1, gratis: key, veces: 0, video: 1 }); }
// A quien Felipe quita no se le deja volver a registrarse; se guarda solo una huella de su correo.
const trace = mail => createHash('sha256').update(mail).digest('hex');
// Registro sin invitación. Devuelve false si está cerrado para esa persona.
function signUp(s, mail) {
  if (person(s, mail)) return true;
  if (!s.open || s.gone?.[trace(mail)]) return false;
  const n = s.signs?.d === day() ? s.signs.n : 0;
  if (n >= SIGNUPS || Object.keys(s.people).length >= MAX_PEOPLE) throw fail(429, 'Hoy ya se registró mucha gente. Prueba mañana o escríbenos.');
  s.signs = { d: day(), n: n + 1 }; s.people[mail] = { at: Date.now(), via: 'google' };
  return true;
}

module.exports = { SONGS, TRIAL, SENDS, MAX_PEOPLE, INVITE, LINK, normMail, isMail, person, fail, load, find, change, ticket, parse, valid, code, isCode, setCookie, sessionCookie, who, songs, plan, spend, songKey, hasSong, mark, needPay, liveMode, paid, trace, signUp, glance, month, day, now, forget() { copy = null; strangers = { d: '', n: 0 }; } };
