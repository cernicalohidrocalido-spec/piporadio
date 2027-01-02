const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const blob = require('@vercel/blob');
const { ready } = require('./_blob.js');

// Los clientes de Canta Tu Canción: quién puede entrar y cuánto ha usado. Todo vive en un
// solo archivo del almacén privado, aparte de los proyectos de Felipe (indice.json):
//   { v, secret, people: { correo: { at, login, sends: {d,n,last}, sync: {m,n} } }, ops: {m,n} }
// La clave que firma las entradas es propia y al azar: los clientes nunca reciben nada
// derivado de la contraseña de Piporadio. Quitar a alguien, o quitarlo y volver a
// agregarlo, anula sus sesiones, códigos e invitaciones, porque la firma incluye «at».
const FILE = 'clientes.json', COOKIE = '__Host-ctc_sesion', DAY = 86400;
const SESSION = 30 * DAY, INVITE = 7 * DAY, LINK = 20 * 60, STEP = 10 * 60;
const MAX_PEOPLE = 200, SONGS = 20, SENDS = 5;
// La nube de Felipe (api/cloud.js) se detiene en 1700 de las 2000 escrituras gratis del mes.
// Aquí se usan como mucho 280, y siempre quedan algunas para entrar y para agregar gente.
const LIMIT = { sync: 180, login: 240, admin: 280 };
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
  if (strangers.n >= STRANGER_READS) return s;
  if (copy && now() - copy.at < 5) return s;
  strangers.n++;
  return load(0);
}
const used = s => s.ops?.m === month() ? s.ops.n : 0;
// Lee, cambia y guarda. Si otro servidor guardó entre medias, se repite.
async function change(kind, fn) {
  for (let i = 0; ; i++) {
    const { state, etag } = await read(), s = state || { v: 1, secret: randomBytes(32).toString('hex'), people: {} };
    if (used(s) + 1 > LIMIT[kind]) throw fail(429, 'Se alcanzó el límite gratis de este mes.');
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
  const s = await load();
  return valid(s, 'sesion', t) ? { mail: t.mail, s } : null;
}
const songs = p => p.sync?.m === month() ? p.sync.n : 0;

module.exports = { SONGS, SENDS, MAX_PEOPLE, INVITE, LINK, normMail, isMail, person, fail, load, find, change, ticket, parse, valid, code, isCode, setCookie, sessionCookie, who, songs, month, day, now, forget() { copy = null; strangers = { d: '', n: 0 }; } };
