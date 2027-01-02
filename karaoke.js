'use strict';
// Pantalla Karaoke: quita la voz de una canción, sincroniza la letra y crea un video
// horizontal de 1920 × 1080 para YouTube. Todo se hace en el navegador salvo dos pasos
// de ElevenLabs: separar la voz (stemFiles, en voice.js) y la sincronización automática.
//   https://elevenlabs.io/docs/api-reference/forced-alignment/create
// Una línea sincronizada es { a, b, w: [[palabra, inicio, fin], …] }, en segundos.

const KAR = {
  W: 1920, H: 1080, FPS: 30,
  LEAD: 4,      // cuánto antes aparece la letra
  REST: 8,      // una pausa más larga esconde la letra
  WIDE: 38,     // letras por renglón en la pantalla
  THEMES: {
    noche: { name: 'Noche', bg: ['#2a1a55', '#0b0a1f'], sung: '#ffc647' },
    mar: { name: 'Mar', bg: ['#06496b', '#04131f'], sung: '#5ff0d0' },
    vino: { name: 'Vino', bg: ['#6b1230', '#1a0510'], sung: '#ffd27a' },
    negro: { name: 'Negro', bg: ['#16181d', '#000000'], sung: '#ffb81c' },
    tarde: { name: 'Atardecer', bg: ['#96361c', '#1c0714'], sung: '#ffd166' },
    bosque: { name: 'Bosque', bg: ['#0f4f37', '#04140e'], sung: '#c3f58f' },
    rosa: { name: 'Rosa', bg: ['#86205f', '#170615'], sung: '#ffa8d8' },
  },
  // Letras para el video (licencia libre, en lib/fuentes). k: cuánto se agranda para que todas se vean parejas.
  FONTS: {
    clara: { name: 'Clara', css: '700 PXpx "Bricolage Grotesque","Figtree",sans-serif', k: 1 },
    moderna: { name: 'Moderna', family: 'Kar Montserrat', file: 'montserrat', k: 0.9 },
    fuerte: { name: 'Fuerte', family: 'Kar Anton', file: 'anton', k: 1.08 },
    redonda: { name: 'Redonda', family: 'Kar Fredoka', file: 'fredoka', k: 1.02 },
    elegante: { name: 'Elegante', family: 'Kar Playfair', file: 'playfair', k: 0.98 },
    fiesta: { name: 'Fiesta', family: 'Kar Lobster', file: 'lobster', k: 1.08 },
  },
  SIZES: { s: 0.84, m: 1, l: 1.22 },
  COLORS: ['#ffc647', '#5ff0d0', '#ff8fa3', '#8fc7ff', '#c3f58f', '#ffffff'],
  SECOND: '#8fc7ff', // segunda voz de un dueto
};

// ════════════════════════════════════════════
// LETRA Y TIEMPOS (sin página: se prueban en test/karaoke.test.js)
// ════════════════════════════════════════════
// Renglones que se cantan: fuera las etiquetas [Coro] y los vacíos.
function karLyrics(text) {
  return String(text || '').replace(/\[[^\]\n]*\]/g, ' ').split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(l => /[\p{L}\p{N}]/u.test(l));
}
const karNorm = w => w.normalize('NFD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const karR = t => Math.round(t * 100) / 100;
// v: quién canta en un dueto (1: la segunda voz, 2: las dos). Sin v, la primera.
function karLine(words, v) { return { a: words[0][1], b: words[words.length - 1][2], w: words, ...(v === 1 || v === 2 ? { v } : {}) }; }
// Al sincronizar otra vez, cada renglón conserva quién lo canta.
function karKeepVoices(old, fresh) {
  const text = l => l.w.map(w => w[0]).join(' '), left = [...old || []];
  return fresh.map(l => { const i = left.findIndex(o => text(o) === text(l)); return i < 0 ? l : karLine(l.w, left.splice(0, i + 1)[i].v); });
}

// Une la respuesta de ElevenLabs con nuestros renglones.
function karAlign(texts, res) {
  const ours = texts.flatMap((l, i) => l.split(' ').map(t => ({ t, i })));
  const chars = (res.characters || []).flatMap(c => Array.from(c.text).filter(x => x.trim()).map(x => ({ x, a: c.start, b: c.end })));
  if (chars.length && chars.map(c => c.x).join('') === ours.map(w => w.t).join('')) {
    let p = 0;
    for (const w of ours) { const n = Array.from(w.t).length; w.a = chars[p].a; w.b = chars[p + n - 1].b; p += n; }
  } else { // devolvió el texto algo cambiado: se busca cada palabra un poco más adelante
    const got = (res.words || []).map(w => ({ n: karNorm(w.text), a: w.start, b: w.end })).filter(w => w.n);
    let j = 0;
    for (const w of ours) {
      const n = karNorm(w.t); if (!n) continue;
      const k = got.slice(j, j + 8).findIndex(g => g.n === n);
      if (k >= 0) { w.a = got[j + k].a; w.b = got[j + k].b; j += k + 1; }
    }
  }
  const found = ours.filter(w => w.a !== undefined).length;
  if (found < ours.length * 0.5) throw new Error('La letra no coincide con lo que se canta en la canción');
  // Las que no aparecieron se reparten entre sus vecinas
  for (let i = 0; i < ours.length; i++) {
    if (ours[i].a !== undefined) continue;
    let e = i; while (e < ours.length && ours[e].a === undefined) e++;
    const n = e - i, to = ours[e]?.a ?? ours[i - 1].b + n * 0.35, from = i ? Math.min(to, Math.max(ours[i - 1].b, to - n * 0.6)) : Math.max(0, to - n * 0.35);
    for (let k = i; k < e; k++) { ours[k].a = from + (to - from) * (k - i) / n; ours[k].b = from + (to - from) * (k - i + 1) / n; }
  }
  return texts.map((_, i) => karLine(ours.filter(w => w.i === i).map(w => [w.t, w.a, w.b])));
}

// Ordena los tiempos y, si hay volumen de la voz (cada 5 ms), quita los silencios que
// quedaron dentro de una palabra larga.
function karTidy(lines, env) {
  const gate = env ? env.reduce((m, v) => Math.max(m, v), 0) * 0.05 : 0;
  let last = 0;
  return lines.map(l => karLine(l.w.map(([t, a, b]) => {
    if (env && b - a > 1) {
      let i = Math.round(a * 200), j = Math.min(env.length, Math.round(b * 200));
      while (i < j && env[i] < gate) i++;
      while (j > i && env[j - 1] < gate) j--;
      if (j - i > 20) { a = i / 200; b = j / 200; }
    }
    a = karR(Math.max(a, last)); b = karR(Math.max(b, a + 0.05)); last = b;
    return [t, a, b];
  }), l.v));
}

// Reparte un renglón entre a y b según lo larga que es cada palabra.
function karSpread(text, a, b, v) {
  const ws = text.split(' '), sum = ws.reduce((n, w) => n + w.length + 1, 0);
  let t = a;
  return karLine(ws.map(w => { const from = t; t += (b - a) * (w.length + 1) / sum; return [w, karR(from), karR(t)]; }), v);
}
// De los comienzos marcados a mano a renglones completos.
function karFromTaps(texts, starts, total, env) {
  const gate = env ? env.reduce((m, v) => Math.max(m, v), 0) * 0.05 : 0;
  return texts.map((text, i) => {
    const a = starts[i], next = starts[i + 1] ?? total, guess = a + text.length * 0.12 + 0.6;
    let b = Math.min(next, guess);
    if (env) { // termina en lo último que se canta antes del siguiente
      let j = Math.min(env.length, Math.round(next * 200)); const lo = Math.round(a * 200);
      while (j > lo && env[j - 1] < gate) j--;
      if (j - lo > 60) b = j / 200;
    }
    return karSpread(text, a, Math.max(a + 0.2, b));
  });
}
// Mueve un renglón completo sin cruzarlo con los vecinos.
function karMove(lines, i, a) {
  const l = lines[i], lo = i ? lines[i - 1].a + 0.1 : 0, hi = i < lines.length - 1 ? lines[i + 1].a - 0.1 : Infinity;
  const d = Math.max(lo, Math.min(hi, a)) - l.a;
  lines[i] = karLine(l.w.map(([t, x, y]) => [t, karR(x + d), karR(y + d)]), l.v);
  return lines;
}
function karShift(lines, d) {
  d = Math.max(d, -lines[0].a);
  return lines.map(l => karLine(l.w.map(([t, a, b]) => [t, karR(a + d), karR(b + d)]), l.v));
}
// Transformada rápida de Fourier, en el sitio (largo potencia de 2).
function karFFT(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let v = re[i]; re[i] = re[j]; re[j] = v; v = im[i]; im[i] = im[j]; im[j] = v; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, c = new Float64Array(h), s = new Float64Array(h);
    for (let k = 0; k < h; k++) { c[k] = Math.cos(2 * Math.PI * k / len); s[k] = -Math.sin(2 * Math.PI * k / len); }
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const p = i + k, q = p + h, x = re[q] * c[k] - im[q] * s[k], y = re[q] * s[k] + im[q] * c[k];
      re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
    }
  }
}
// Compara la onda de la canción con la de la pista sin voz, que es parte de ella.
// lag: segundos que la pista va retrasada (máx. 3); r: parecido, de 0 a 1.
function karOffset(song, track, sr) {
  const step = Math.round(sr / 4000), rate = sr / step, max = Math.round(3 * rate);
  const low = x => Float64Array.from({ length: Math.min(Math.floor(x.length / step), 240 * 4000) }, (_, i) => { let s = 0; for (let j = 0; j < step; j++) s += x[i * step + j]; return s / step; });
  const x = low(song), y = low(track); let n = 1024; while (n < Math.max(x.length, y.length) + max) n *= 2;
  const re = new Float64Array(n), im = new Float64Array(n); re.set(y); im.set(x); // las dos en una sola transformada
  karFFT(re, im);
  const a = new Float64Array(n), b = new Float64Array(n);
  for (let k = 0; k < n; k++) { // espectro de y por el conjugado del de x
    const m = (n - k) & (n - 1), yr = (re[k] + re[m]) / 2, yi = (im[k] - im[m]) / 2, xr = (im[k] + im[m]) / 2, xi = (re[m] - re[k]) / 2;
    a[k] = yr * xr + yi * xi; b[k] = -(yi * xr - yr * xi); // conjugado, para volver con la misma función
  }
  karFFT(a, b);
  const sum = v => v.reduce((s, q) => s + q * q, 0), size = Math.sqrt(sum(x) * sum(y)) * n || 1;
  let best = 0, top = 0;
  for (let l = -max; l <= max; l++) { const v = Math.abs(a[(l + n) % n]); if (v > top) { top = v; best = l; } }
  return { lag: best / rate, r: top / size };
}
// Cuáles de estos archivos son de voz, por el nombre (sin lo que tienen en común, que
// suele ser el título). null si los nombres no lo dejan claro.
function karTails(names) {
  const low = names.map(n => n.split('/').pop().replace(/\.[^.]+$/, ''));
  let p = 0; while (low.length > 1 && low.every(n => p < n.length && n[p] === low[0][p])) p++;
  const word = c => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  while (p && word(low[0][p - 1]) && low.some(n => word(n[p]))) p--; // sin partir palabras: «Vocals» y «Voz»
  return low.map(n => n.slice(p));
}
function karVoices(names) {
  const is = karTails(names).map(isVocalStem), k = is.filter(Boolean).length;
  return k && k < names.length ? is : null;
}
// Cuáles son segundas voces («Backing Vocals» en Suno). Van con la música, no con la voz que se quita.
function karChoirs(names) { return karTails(names).map(n => /coros?(?![a-z])|segundas?[\s_-]*vo[cz]|back(ing|up)[\s_-]*voc|harmony[\s_-]*voc|armon[ií]as?[\s_-]*vo[cz]|choir/i.test(n)); }
// Qué instrumento es y qué versión: Suno guarda una versión nueva cada vez que se vuelven a sacar las pistas.
function karPart(tail) {
  const t = tail.toLowerCase().replace(/^[\s\d_.()-]+/, '').replace(/[\s_)]+$/, ''), m = /^(.*?)[\s_()-]*(?:v|ver|versi[oó]n|take)?[\s_.]*(\d+)$/.exec(t);
  return m && m[1] ? { part: m[1].replace(/[\s_()-]+$/, ''), v: +m[2] } : { part: t, v: 1 };
}
// La canción entera entre sus pistas: se llama igual que la canción, sin nada más, o lo dice.
const karWhole = tail => !/[\p{L}]/u.test(tail) || /^[\s\d_.()-]*(full|whole|complete)[\s_-]*(song|mix|track)|canci[oó]n[\s_-]*completa/i.test(tail);
// Un renglón dudoso: se canta demasiado deprisa o demasiado despacio para ser cierto.
function karOdd(l) { const n = l.w.reduce((s, w) => s + w[0].length, 0), sec = l.b - l.a; return sec < n * 0.025 || sec > 3 + n * 0.7; }

// ── Qué se ve en cada momento ──
function karSplit(l, wide = KAR.WIDE) { // parte los renglones largos por el centro
  const len = ws => ws.reduce((n, w) => n + w[0].length + 1, -1);
  if (len(l.w) <= wide || l.w.length < 2) return [l];
  let cut = 1, best = Infinity;
  for (let i = 1; i < l.w.length; i++) { const d = Math.abs(len(l.w.slice(0, i)) - len(l.w.slice(i))); if (d < best) { best = d; cut = i; } }
  return [...karSplit(karLine(l.w.slice(0, cut), l.v), wide), ...karSplit(karLine(l.w.slice(cut), l.v), wide)];
}
// Para el vertical: los menos renglones que se pueda, y parejos.
function karBalance(l, wide) {
  const fill = max => { const out = [[]]; let n = 0; for (const w of l.w) { const c = w[0].length; if (n && n + 1 + c > max) { out.push([]); n = 0; } n += (n ? 1 : 0) + c; out[out.length - 1].push(w); } return out; };
  const few = fill(wide).length; let max = Math.ceil((l.w.reduce((n, w) => n + w[0].length + 1, -1)) / few); while (max < wide && fill(max).length > few) max++;
  return fill(max).map(ws => karLine(ws, l.v));
}
function karScript(lines, wide, split = karSplit) { // renglones de pantalla, en bloques separados por las pausas largas
  const rows = lines.flatMap(l => split(l, wide)), blocks = [];
  rows.forEach((l, i) => {
    const prev = rows[i - 1];
    if (!prev || l.a - prev.b > KAR.REST) blocks.push({ from: i, to: i, a: l.a }); else blocks[blocks.length - 1].to = i;
    l.wait = !prev || l.a - prev.b > 3; // cuenta atrás antes de entrar
  });
  blocks.forEach((b, i) => {
    b.in = Math.max(0, b.a - KAR.LEAD); b.out = rows[b.to].b + 1;
    if (i) b.in = Math.max(b.in, blocks[i - 1].out + 0.5);
  });
  return { rows, blocks };
}
// { block, pos (renglón centrado, con decimales al subir), alpha, dots, top, gone } o null si no hay letra.
// Tras una pausa, el renglón que viene sube antes de la cuenta atrás y lo anterior a él (top) se borra (gone: de 0 a 1),
// para que los puntos tengan el sitio libre.
function karPose({ rows, blocks }, t) {
  const block = blocks.find(b => t >= b.in - 0.001 && t < b.out); if (!block) return null;
  let pos = block.from, dots = 0, top = block.from, gone = 1;
  for (let i = block.from; i <= block.to; i++) {
    const a = rows[i].a;
    if (i > block.from) {
      const k = Math.min(1, Math.max(0, (t - (rows[i].wait ? Math.max(rows[i - 1].b, a - 3.4) : a - 0.4)) / 0.35));
      if (!k) break;
      pos = i - 1 + k * k * (3 - 2 * k);
      if (rows[i].wait) { top = i; gone = k; if (k < 1) break; if (a > t) { if (a - t <= 3) dots = Math.ceil(a - t); break; } }
    } else if (a - t > 0) { if (a - t <= 3) dots = Math.ceil(a - t); break; }
  }
  const alpha = Math.min(1, block.in ? (t - block.in) / 0.5 : 1, (block.out - t) / 0.5);
  return { block, pos, alpha: Math.max(0, alpha), dots, top, gone };
}
function karProgress(w, t) { return t >= w[2] ? 1 : t <= w[1] ? 0 : (t - w[1]) / (w[2] - w[1]); }

// ════════════════════════════════════════════
// DIBUJO
// ════════════════════════════════════════════
// look: lo que se elige del aspecto. Todo es opcional: sin nada, se ve como siempre.
const karFace = look => KAR.FONTS[look?.font] || KAR.FONTS.clara;
function karFont(px, look) { const f = karFace(look), n = Math.round(px * f.k); return f.css ? f.css.replace('PX', n) : '400 ' + n + 'px "' + f.family + '"'; }
async function karFontReady(look) {
  const f = karFace(look);
  try {
    if (f.file && !f.ready) { const face = new FontFace(f.family, 'url(lib/fuentes/' + f.file + '.woff2)'); document.fonts.add(await face.load()); f.ready = true; }
    await document.fonts.load(karFont(100, look), (look.title || '') + 'áñ♪');
  } catch (e) { console.warn('Letra del video:', e); }
}
const karMixColor = (hex, k) => '#' + [1, 3, 5].map(i => Math.round(255 + (parseInt(hex.slice(i, i + 2), 16) - 255) * k).toString(16).padStart(2, '0')).join(''); // k: 0 blanco, 1 el color
// Medidas del video. En el vertical, todo cae donde Shorts, TikTok y Reels no ponen encima sus botones ni su texto.
// px: letra mediana; max: ancho de un renglón; wide: letras por renglón; step: entre renglones; mid: altura del que se canta.
const KAR_WIDE = { W: KAR.W, H: KAR.H, px: 100, max: 1700, wide: KAR.WIDE, step: 165, mid: KAR.H * 0.4, dots: 125, foot: [KAR.H - 78, 38] };
const KAR_TALL = { W: 1080, H: 1920, px: 74, max: 740, wide: 20, step: 118, mid: 640, dots: 100, foot: [1228, 32],
  stack: { end: 1132, push: 50, logo: [284, 300, 100], names: [316, 424], roof: [270, 392], singers: [36, 690], cover: { y: 720, max: 760, logo: [290, 500, 320] } } };
// El cuadrado, para Instagram y Facebook.
const KAR_SQUARE = { W: 1080, H: 1080, px: 80, max: 960, wide: 24, step: 128, mid: 440, dots: 104, foot: [1014, 32],
  stack: { end: 905, push: 15, logo: [44, 280, 92], names: [84, 182], roof: [20, 152], singers: [36, 940], cover: { y: 560, max: 940, logo: [90, 480, 120] } } };
// stack: todo va centrado y apilado. end: hasta dónde llega la letra; push: cuánto baja con logo y nombres; names y roof: sin logo y con logo.
const KAR_FORMS = { wide: KAR_WIDE, tall: KAR_TALL, square: KAR_SQUARE }, karShape = look => KAR_FORMS[look?.form] || KAR_WIDE;
// Un renglón con las medidas de sus palabras, para no medir en cada fotograma.
function karMeasure(g, l, look) {
  const { W, px: base, max } = karShape(look), text = l.w.map(w => w[0]).join(' '), top = Math.round(base * (KAR.SIZES[look.size] || 1));
  g.font = karFont(top, look);
  const px = Math.min(top, Math.floor(top * max / g.measureText(text).width));
  g.font = karFont(px, look);
  const { width, actualBoundingBoxAscent: up } = g.measureText(text), x0 = (W - width) / 2;
  let head = '';
  const words = l.w.map(w => { const x = x0 + g.measureText(head).width; head += w[0] + ' '; return [x, g.measureText(w[0]).width]; });
  return { text, px, x0, width, up, words };
}
function karFit(g, text, px, max, look) { g.font = karFont(px, look); const w = g.measureText(text).width; if (w > max) g.font = karFont(Math.floor(px * max / w), look); }
function karBackground(look) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), { W, H } = karShape(look), q = look.q || 1; c.width = W * q; c.height = H * q; g.scale(q, q); // q: cuánto más grande o más pequeño que 1080p
  const th = KAR.THEMES[look.theme] || KAR.THEMES.noche;
  if (look.image) {
    const { width: w, height: h } = look.image, k = Math.max(W / w, H / h);
    g.drawImage(look.image, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, W, H);
  } else {
    const d = g.createRadialGradient(W / 2, H * 0.2, 0, W / 2, H * 0.4, Math.max(W, H) * 0.75);
    d.addColorStop(0, th.bg[0]); d.addColorStop(1, th.bg[1]); g.fillStyle = d; g.fillRect(0, 0, W, H);
  }
  return c;
}
// Luces suaves que se mueven despacio detrás de la letra. La mancha se dibuja una sola vez.
function karGlow(color) {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 512;
  const d = g.createRadialGradient(256, 256, 0, 256, 256, 256), a = x => color + x;
  d.addColorStop(0, a('55')); d.addColorStop(0.5, a('22')); d.addColorStop(1, a('00')); g.fillStyle = d; g.fillRect(0, 0, 512, 512);
  return c;
}
const KAR_LIGHTS = [[0.15, 0.3, 900, 47, 61], [0.82, 0.22, 760, 59, 43], [0.5, 0.95, 1100, 71, 53], [0.92, 0.8, 640, 37, 67], [0.05, 0.85, 700, 53, 41]];
function karLights(g, s, t) {
  g.save(); g.globalCompositeOperation = 'lighter';
  KAR_LIGHTS.forEach(([x, y, size, px, py], i) => {
    g.globalAlpha = 0.55 + 0.35 * Math.sin(t / 7 + i * 2);
    g.drawImage(s.glow, s.f.W * (x + 0.12 * Math.sin(t * 6.283 / px + i)) - size / 2, s.f.H * (y + 0.16 * Math.cos(t * 6.283 / py + i)) - size / 2, size, size);
  });
  g.restore();
}
// El logo dentro de una caja, sin deformarlo. ax, ay: de qué lado se apoya (0, 0.5 o 1).
function karLogo(g, logo, x, y, w, h, ax, ay) {
  const k = Math.min(w / logo.width, h / logo.height), lw = logo.width * k, lh = logo.height * k;
  g.drawImage(logo, x + (w - lw) * ax, y + (h - lh) * ay, lw, lh);
}
// Prepara todo lo que no cambia entre fotogramas.
function karScene(g, lines, look) {
  const f = karShape(look), size = KAR.SIZES[look.size] || 1, script = karScript(lines, size > 1 || f.stack ? Math.round(f.wide / size) : f.wide, f.stack ? karBalance : karSplit), th = KAR.THEMES[look.theme] || KAR.THEMES.noche;
  const sung = look.sung || th.sung, two = look.sung2 || KAR.SECOND, rows = script.rows.map(r => karMeasure(g, r, look));
  // Colores de cada renglón: antes de cantarse (en un dueto, un tono claro de quien canta) y cantado
  const ink = script.rows.map((r, i) => {
    if (!look.duet) return ['#fff', sung];
    if (r.v === 2) { const d = g.createLinearGradient(rows[i].x0, 0, rows[i].x0 + rows[i].width, 0); d.addColorStop(0.25, sung); d.addColorStop(0.75, two); return ['#fff', d]; }
    const c = r.v === 1 ? two : sung; return [karMixColor(c, 0.38), c];
  });
  return { ...script, look, sung, two, ink, f, blur: 14 * (look.q || 1), step: f.step * size, bg: karBackground(look), glow: look.motion ? karGlow(sung) : null, size: rows };
}
const karMark = s => s.step > 170 ? 96 : 140; // alto del logo arriba: con letra grande queda menos sitio
const karLastOut = s => s.blocks.length ? s.blocks[s.blocks.length - 1].out : 0;
// Con un mensaje de cierre, el video dura lo necesario para leerlo.
const karEndAt = (s, total) => s.look.brand?.end && s.blocks.length ? Math.max(total, karLastOut(s) + 5) : total;
function karDraw(g, s, t, total) {
  const { f, look } = s, { W, H, stack: tall } = f, { title, artist } = look, logo = look.brand?.logo;
  g.globalAlpha = 1; g.drawImage(s.bg, 0, 0, W, H); g.textBaseline = 'middle';
  if (s.glow) karLights(g, s, t);
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = s.blur;
  const p = karPose(s, t), near = Math.min(1, ...s.blocks.map(b => t < b.in ? (b.in - t) / 0.5 : t >= b.out ? (t - b.out) / 0.5 : 1));
  let corner = 1; // en las portadas el logo va grande, no en la esquina
  if (!p) {
    const middle = s.blocks.length && t > s.blocks[0].in && t < karLastOut(s);
    g.textAlign = 'center'; g.globalAlpha = near; g.fillStyle = '#fff';
    if (tall && !middle) { corner = 1 - near; karCoverTall(g, s, t, near); }
    else if (middle) { karFit(g, '♪', 150, W); g.fillStyle = s.sung; g.fillText('♪', W / 2, H / 2); }
    else {
      const end = s.blocks.length && t >= karLastOut(s) ? look.brand?.end : '', big = end || title, small = end ? [title, artist].filter(Boolean).join(' · ') : artist, y = H / 2 + (logo ? 90 : 0);
      if (logo) { corner = 1 - near; g.shadowBlur = 0; karLogo(g, logo, W / 2 - 350, y - 420, 700, 260, 0.5, 1); g.shadowBlur = s.blur; }
      karFit(g, big, 130, 1650, look); g.fillText(big, W / 2, y - (small ? 50 : 0));
      if (small) { karFit(g, small, 64, 1500, look); g.fillStyle = s.sung; g.fillText(small, W / 2, y + 75); }
      if (!end && look.duet && look.names?.some(Boolean)) karSingers(g, s, y + 190, 46);
    }
  } else {
    g.textAlign = 'left';
    const duet = look.duet && look.names?.some(Boolean), mark = logo && (look.brand.at || 'tr'), up = mark && mark[0] === 't', low = tall ? (tall.end - f.mid) / s.step : s.step > 170 ? 1.95 : 2.9; // con letra grande caben menos
    const names = tall ? tall.names[logo ? 1 : 0] : 78, mid = f.mid + (tall && logo && duet ? tall.push : 0);
    // Al subir, un renglón se borra antes de tocar los nombres o el logo.
    const clear = (m, y) => {
      const roof = tall ? (duet ? names + 28 : tall.roof[logo ? 1 : 0]) : up && (mark[1] === 'l' ? m.x0 < 360 : m.x0 + m.width > W - 360) ? 48 + karMark(s) : duet ? 108 : -1e3;
      return Math.min(1, Math.max(0, (y - m.up - roof) / 16));
    };
    for (let i = p.block.from; i <= p.block.to; i++) {
      const off = i - p.pos; if (off < -1.9 || off > low || (i < p.top && p.gone === 1)) continue;
      const m = s.size[i], row = s.rows[i], y = mid + off * s.step, [plain, done] = s.ink[i];
      // Atenuados los de arriba y los que faltan; enteros los del centro
      const show = off < 0 ? Math.max(0, 1 + off * 0.65) * (off < -1 ? Math.max(0, 1.9 + off) / 0.9 : 1) * clear(m, y) : off < 1 ? 1 - off * 0.25 : Math.max(0, Math.min(0.75, (low - off) / 0.9 * 0.75));
      g.font = karFont(m.px, look); g.globalAlpha = p.alpha * show * (i < p.top ? 1 - p.gone : 1);
      g.fillStyle = plain; g.fillText(m.text, m.x0, y);
      if (t < row.a) continue;
      const k = row.w.findIndex(w => t < w[2]), j = k < 0 ? row.w.length - 1 : k, [x, w] = m.words[j];
      g.save(); g.beginPath(); g.rect(0, y - 110, x + w * karProgress(row.w[j], t) + (k < 0 ? 40 : 0), 220); g.clip();
      g.fillStyle = done; g.fillText(m.text, m.x0, y); g.restore();
    }
    g.globalAlpha = p.alpha;
    for (let d = 0; d < p.dots; d++) { g.fillStyle = s.sung; g.beginPath(); g.arc(W / 2 + (d - (p.dots - 1) / 2) * 62, mid - f.dots * (tall ? Math.max(1, s.step / f.step) : 1), 16, 0, 7); g.fill(); }
    const foot = [title, artist].filter(Boolean).join(' · ');
    g.textAlign = 'center'; karFit(g, foot, f.foot[1], tall ? f.max : mark && !up ? 1180 : 1500, look); g.globalAlpha = p.alpha * 0.7; g.fillStyle = '#fff'; g.fillText(foot, W / 2, f.foot[0]);
    if (duet) { g.globalAlpha = p.alpha; karSingers(g, s, names, tall ? tall.singers[0] : 40, tall ? tall.singers[1] : up ? 1180 : 1780); }
  }
  g.shadowBlur = 0;
  if (logo && corner > 0) { const at = look.brand.at || 'tr'; g.globalAlpha = corner * 0.92; if (tall) karLogo(g, logo, (W - tall.logo[1]) / 2, tall.logo[0], tall.logo[1], tall.logo[2], 0.5, 0.5); else karLogo(g, logo, at[1] === 'l' ? 60 : W - 340, at[0] === 't' ? 48 : H - 198, 280, at[0] === 't' ? karMark(s) : 140, at[1] === 'l' ? 0 : 1, at[0] === 't' ? 0 : 1); }
  g.globalAlpha = 0.25; g.fillStyle = '#fff'; g.fillRect(0, H - 10, W, 10);
  g.globalAlpha = 1; g.fillStyle = s.sung; g.fillRect(0, H - 10, W * Math.min(1, look.clip ? Math.max(0, (t - look.clip[0]) / (look.clip[1] - look.clip[0])) : t / total), 10);
}
// Portada y cierre del vertical y del cuadrado: el título en varios renglones, sin salirse de la zona libre.
function karCoverTall(g, s, t, alpha) {
  const { f: { W, stack: { cover } }, look } = s, { title, artist } = look, logo = look.brand?.logo, end = s.blocks.length && t >= karLastOut(s) ? look.brand?.end : '';
  const big = end || title, small = end ? [title, artist].filter(Boolean).join(' · ') : artist, { y, max } = cover;
  let px = 124, rows = null;
  for (; px > 48 && !rows; px -= 4) { g.font = karFont(px, look); rows = karWrap(big.split(/\s+/), x => g.measureText(x).width / max, 4); if (rows) break; }
  if (!rows) { rows = [big]; karFit(g, big, 60, max, look); }
  const tall = (rows.length - 1) * px * 1.2; g.globalAlpha = alpha; g.fillStyle = '#fff';
  rows.forEach((x, i) => g.fillText(x, W / 2, y - tall / 2 + i * px * 1.2));
  if (small) { karFit(g, small, 54, max, look); g.fillStyle = s.sung; g.fillText(small, W / 2, y + tall / 2 + px * 0.6 + 60); }
  if (!end && look.duet && look.names?.some(Boolean)) karSingers(g, s, y + tall / 2 + px * 0.6 + 160, 40, 700);
  if (logo) { g.shadowBlur = 0; karLogo(g, logo, (W - cover.logo[1]) / 2, cover.logo[0], cover.logo[1], Math.max(60, y - tall / 2 - px * 0.7 - cover.logo[2]), 0.5, 0.5); g.shadowBlur = s.blur; }
}
// Los nombres de un dueto, cada uno con su color.
function karSingers(g, s, y, px, max = 1780) {
  const all = s.look.names.filter(Boolean); g.font = karFont(px, s.look);
  px *= Math.min(1, max / (all.reduce((w, n) => w + g.measureText(n).width, 0) + px * (all.length * 1.02 + (all.length - 1) * 1.6)));
  const list = s.look.names.map((n, i) => [n, i ? s.two : s.sung]).filter(x => x[0]), gap = px * 1.6, dot = px * 0.3;
  g.textAlign = 'left'; g.font = karFont(px, s.look);
  const wide = list.map(([n]) => g.measureText(n).width + dot * 3.4); let x = (s.f.W - wide.reduce((a, b) => a + b, gap * (list.length - 1))) / 2;
  list.forEach(([n, c], i) => { g.fillStyle = c; g.beginPath(); g.arc(x + dot, y, dot, 0, 7); g.fill(); g.fillText(n, x + dot * 3.4, y); x += wide[i] + gap; });
  g.textAlign = 'center';
}
// Miniatura para YouTube: 1280 × 720.
function karWrap(words, width, max) { // reparte el título en renglones; null si no cabe
  const rows = ['']; for (const w of words) { const next = (rows[rows.length - 1] + ' ' + w).trim(); if (width(next) <= 1) rows[rows.length - 1] = next; else if (width(w) > 1 || rows.length === max) return null; else rows.push(w); }
  return rows;
}
function karThumb(look) {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'), s = karScene(g, [], { ...look, form: 'wide' });
  g.drawImage(s.bg, 0, 0, 1280, 720);
  if (s.glow) { g.save(); g.scale(2 / 3, 2 / 3); karLights(g, s, 12); g.restore(); }
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.font = '700 46px "Bricolage Grotesque","Figtree",sans-serif'; const tag = 'KARAOKE', tw = g.measureText(tag).width;
  g.fillStyle = s.sung; g.beginPath(); g.roundRect(70, 66, tw + 56, 80, 18); g.fill(); g.fillStyle = '#14161b'; g.fillText(tag, 98, 108);
  const words = (look.title || 'Karaoke').split(/\s+/); let px = 190, rows = null;
  for (; px > 50; px -= 6) { g.font = karFont(px, look); rows = karWrap(words, x => g.measureText(x).width / 1140, 3); if (rows && rows.length * px * 1.08 <= 380) break; rows = null; }
  if (!rows) { rows = [look.title]; karFit(g, look.title, 90, 1140, look); }
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 20; g.fillStyle = '#fff';
  const mid = look.artist ? 360 : 390; rows.forEach((x, i) => g.fillText(x, 70, mid + (i - (rows.length - 1) / 2) * px * 1.08));
  const logo = look.brand?.logo;
  if (look.artist) { karFit(g, look.artist, 62, logo ? 820 : 1140, look); g.fillStyle = s.sung; g.fillText(look.artist, 70, 628); }
  g.shadowBlur = 0; if (logo) karLogo(g, logo, 930, 540, 280, 130, 1, 1);
  return c;
}

// ════════════════════════════════════════════
// PISTAS GUARDADAS
// ════════════════════════════════════════════
// Base aparte: «id/pistas» (archivos sin voz y de voz), «id/coros» (segundas voces) e «id/fondo». Se borran con la canción.
let karDB = null;
const karReady = new Promise(done => {
  try {
    const q = indexedDB.open('PipoRadioKaraoke', 1);
    q.onupgradeneeded = e => e.target.result.createObjectStore('cosas');
    q.onsuccess = e => { karDB = e.target.result; done(); };
    q.onerror = () => done();
  } catch (e) { done(); }
});
// La nube (cloud.js) trae aquí lo que falte y se entera de lo que cambia.
async function karGet(key) { await cloudFetch(key); return karRead(key); }
async function karRead(key) { await karReady; return karDB ? idbRun(karDB, 'cosas', 'readonly', st => st.get(key)).catch(() => null) : null; }
async function karPut(key, value) { const ok = await karStore(key, value); if (ok) cloudDirty(key); return ok; }
async function karStore(key, value) {
  await karReady;
  try { if (!karDB) throw new Error('sin base de datos'); await idbRun(karDB, 'cosas', 'readwrite', st => value ? st.put(value, key) : st.delete(key)); return true; }
  catch (e) { console.warn('Karaoke sin guardar:', e); return false; }
}
// Pistas ya pagadas, para que «Cantar con mi voz» tampoco las cobre otra vez.
async function karStems(id) { const f = await karGet(id + '/pistas'); if (!f?.some(x => isVocalStem(x.name))) return null;
  const c = await karGet(id + '/coros'); return c?.zip ? [...f, { name: 'coros.mp3', blob: c.blob }] : f; } // del mismo ZIP: sin ellas faltaría parte de la canción
function dropKaraoke(id) { for (const x of ['pistas', 'coros', 'fondo', 'mezcla']) karPut(id + '/' + x); }

// ════════════════════════════════════════════
// PANTALLA
// ════════════════════════════════════════════
// { song, set (lo que se guarda en la canción), inst, voc, env, orig, image, scene, src, at, tap, busy }
let kar = null, karSaving = 0;
const karNewSet = song => ({ title: song.name, artist: store.get('pr_kar_artist', ''), theme: 'noche', guide: 0, guideRec: false, choir: true, choirVol: 1, master: true, lyrics: song.lyrics || '', lines: null, ...(song.karaoke || store.get('pr_kar_look', {})) });
const karTotal = () => kar.inst?.duration || kar.orig?.duration || kar.song.duration || 1;

// step: en qué paso abrirlo; sin él, en el que falte.
async function openKaraoke(song, step) {
  if (kar?.busy) { toast('⏳ Espera a que termine lo que está en marcha'); nav('karaoke'); return; }
  if (song.instrumental && !song.karaoke) { toast('🎸 «' + song.name + '» ya es instrumental'); return; }
  karStop(); karFlush();
  const mine = kar = karBlank(song);
  lote.opened(song); karSteps.open(mine, step); nav('karaoke');
  $('karVideo').hidden = true;
  for (const [id, k] of [['karTitle', 'title'], ['karArtist', 'artist'], ['karLyrics', 'lyrics']]) $(id).value = mine.set[k];
  $('karGuide').value = mine.set.guide * 100; $('karMaster').checked = mine.set.master;
  karSync(); karRows(); karRefresh();
  songFile(song).catch(() => null).then(f => { mine.has = !!f; if (kar === mine) karSync(); });
  await karFill(mine);
  if (kar === mine) { karSteps.open(mine, step, true); karSync(); karRefresh(); }
}
const karBlank = song => ({ song, at: 0, inst: null, voc: null, env: null, orig: null, image: null, cor: null, set: karNewSet(song) });
// Lee lo guardado: pistas, segundas voces e imagen de fondo.
async function karFill(mine) {
  const { song } = mine, [files, pic, cor] = await Promise.all(['/pistas', '/fondo', '/coros'].map(x => karGet(song.id + x)));
  // Si se separó antes al cantar con la voz propia, se aprovecha.
  const have = files || await workGet(song.id + '/pistas');
  try {
    if (pic) mine.image = await createImageBitmap(pic);
    if (cor) await karLoadChoir(mine, cor).catch(e => console.warn('Segundas voces:', e));
    if (have) { await karLoad(mine, have); if (!files) karPut(song.id + '/pistas', have); }
  } catch (e) { console.warn('Karaoke:', e); }
}
async function karLoad(k, files) {
  const voc = files.find(f => isVocalStem(f.name)), rest = files.filter(f => f !== voc);
  const bufs = await Promise.all(rest.map(f => decode(f.blob)));
  k.inst = bufs.length === 1 ? bufs[0] : await karMix(bufs.map(b => [b, 1]));
  k.voc = voc ? await decode(voc.blob) : null;
  if (k.set.shift) { k.inst = karSlide(k.inst, k.set.shift); if (k.voc) k.voc = karSlide(k.voc, k.set.shift); }
  k.pair = !!voc && files.length === 2;
  k.env = k.voc ? envelope(toMono(k.voc), k.voc.sampleRate) : null;
  k.out = null;
}
// Segundas voces: rec = { blob, zip, shift, voz, full, cuts }. cuts: retoques por partes (choir-edit.js); zip: junto con la voz guardada forman toda la voz;
// voz: además se sacaron aquí de esa voz (versión anterior), y al quitarlas se le devuelven;
// full: de una versión anterior; traen música y solo valen con la pista que había.
async function karLoadChoir(k, rec) {
  const raw = await decode(rec.blob);
  k.cor = { rec, raw, buf: choirBuild(raw, rec) }; k.out = null; choirPanel.forget(k);
}
async function karGiveBack(k) { // deja la voz como estaba antes de separarla
  if (!k.cor?.rec.voz) return;
  const files = await karGet(k.song.id + '/pistas'), voc = files?.find(f => isVocalStem(f.name)); if (!voc) return;
  const raw = await decode(voc.blob), blob = await bufferToWAV(await karMix([[raw, 1], [k.cor.raw, 1]], raw.length));
  const list = files.map(f => f === voc ? { name: 'voz.wav', blob } : f);
  await karLoad(k, list); await karPut(k.song.id + '/pistas', list);
}
async function karSetChoir(k, rec) { await karLoadChoir(k, rec); return karPut(k.song.id + '/coros', rec); }
// Lo que suena, en el tono elegido (karaoke-tono.js): la pista, las segundas voces, las partes de la voz que se dejaron y, si se quiere, el resto de guía.
function karTracks(k) {
  const { set } = k, tuned = b => k.tap ? b : karTuned(k, b), inst = tuned(k.tap ? k.inst : karInst(k)), cor = k.cor && (k.tap ? k.cor.buf : karTunedChoir(k));
  const still = k.inst ? [[inst, 0, 'inst']] : [];
  if (k.solo === 'cor' && k.cor) return [...still, [cor, 1, 'cor']];
  if (k.solo === 'voc' && k.voc) return [...still, [tuned(k.voc), 1, 'voc']];
  return [[inst, 1, 'inst'], ...(k.cor ? [[cor, set.choir ? set.choirVol : 0, 'cor']] : []), ...(!k.voc ? [] : k.tap ? [[k.voc, 1, 'voc']] : [[voiceParts(k).rest, set.guide, 'voc'], ...(voiceParts(k).kept ? [[voiceParts(k).kept, 1, 'keep']] : [])])];
}
// Adelanta (sec > 0) o atrasa una pista para que empiece a la vez que la canción.
function karSlide(buf, sec) {
  const d = Math.round(sec * buf.sampleRate), out = getCtx().createBuffer(buf.numberOfChannels, buf.length - d, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(d > 0 ? buf.getChannelData(c).subarray(d) : buf.getChannelData(c), c, Math.max(0, -d));
  return out;
}
async function karMix(tracks, len = Math.max(...tracks.map(([b]) => b.length))) {
  const sr = tracks[0][0].sampleRate, ctx = new OfflineAudioContext(2, len, sr);
  for (const [b, v] of tracks) { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = v; s.connect(g).connect(ctx.destination); s.start(); }
  return ctx.startRendering();
}

// Se guarda solo, con los datos de la canción.
function karSave() { clearTimeout(karSaving); const k = kar; karSaving = setTimeout(() => { karSaving = 0; karWrite(k); }, 500); }
function karFlush() { if (karSaving && kar) { clearTimeout(karSaving); karSaving = 0; karWrite(kar); } }
// at: última edición. uid: identifica el karaoke también en otra computadora (song.id es solo de este navegador).
function karWrite(k) { k.set.at = Date.now(); k.set.uid ||= crypto.randomUUID(); k.song.karaoke = { ...k.set }; if (isKept(k.song)) saveMeta(k.song); }

// ── Mis karaokes ──
// Todo lo que tiene algo de karaoke guardado, lo último primero. Se abre tal como quedó.
let karHistWait = 0;
function karHistory() { clearTimeout(karHistWait); karHistWait = setTimeout(karHistoryNow, 150); }
async function karHistoryNow() {
  await karReady;
  const keys = new Set(karDB ? await idbRun(karDB, 'cosas', 'readonly', st => st.getAllKeys()).catch(() => []) : []);
  const list = S.songs.filter(s => s.karaoke).sort((a, b) => (b.karaoke.at || 0) - (a.karaoke.at || 0));
  $('karHist').hidden = !list.length; $('karHistN').textContent = list.length;
  const html = list.map(s => {
    const k = s.karaoke, has = x => keys.has(s.id + '/' + x) || cloudHas(s.id, x), open = kar?.song === s;
    const when = k.at ? dayName({ createdAt: k.at }) + ', ' + new Date(k.at).toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' }) : '';
    const parts = [has('pistas') ? 'pista' : '', has('coros') ? 'segundas voces' : '', k.lines?.length ? 'letra sincronizada' : k.lyrics ? 'letra sin sincronizar' : '', k.made ? 'video creado' : ''].filter(Boolean).join(', ');
    return `<div class="kar-hist${open ? ' on' : ''}" data-id="${s.id}"><div><b>${esc(k.title || s.name)}</b><small>${esc([when, parts].filter(Boolean).join(' · '))}</small></div>
      <button class="st-chip sm" data-k="open"${open ? ' disabled' : ''}>${open ? 'Abierto' : 'Abrir'}</button><button class="st-chip sm" data-k="copy" aria-label="Descargar una copia de ${esc(k.title || s.name)}"><i class="fas fa-download"></i> Copia</button></div>`;
  }).join('');
  if ($('karHistList').dataset.html !== html) { $('karHistList').innerHTML = html; $('karHistList').dataset.html = html; }
}
// ZIP sin comprimir: el audio ya no encoge.
const KAR_CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? n >>> 1 ^ 0xEDB88320 : n >>> 1; return n; });
async function karZip(files) { // [{ name, blob }]
  const out = [], dir = []; let at = 0, size = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()), name = new TextEncoder().encode(f.name);
    let crc = -1; for (let i = 0; i < data.length; i++) crc = crc >>> 8 ^ KAR_CRC[(crc ^ data[i]) & 255];
    const rec = (central) => {
      const v = new DataView(new ArrayBuffer(central ? 46 : 30)), o = central ? 2 : 0;
      v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true); v.setUint16(4, 20, true); if (central) v.setUint16(6, 20, true);
      v.setUint16(6 + o, 0x800, true); v.setUint16(12 + o, 0x21, true); // nombres en UTF-8; fecha mínima válida
      v.setUint32(14 + o, ~crc >>> 0, true); v.setUint32(18 + o, data.length, true); v.setUint32(22 + o, data.length, true); v.setUint16(26 + o, name.length, true);
      if (central) v.setUint32(42, at, true);
      return v;
    };
    out.push(rec(false), name, f.blob); dir.push(rec(true), name);
    at += 30 + name.length + data.length; size += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...out, ...dir, end], { type: 'application/zip' });
}
// Reúne en un ZIP todo lo de un karaoke. karUnpack hace lo contrario. Ninguna de las dos toca la pantalla.
async function karPack(song) {
  if (kar?.song === song) karFlush();
  if (song.karaoke && !song.karaoke.uid) { song.karaoke.uid = crypto.randomUUID(); if (kar?.song === song) kar.set.uid = song.karaoke.uid; await saveMeta(song); }
  const file = await songFile(song); if (!file) throw new Error('«' + song.name + '» no tiene audio guardado');
  const [tracks, cor, pic] = await Promise.all(['/pistas', '/coros', '/fondo'].map(x => karGet(song.id + x)));
  const info = { piporadio: 'karaoke', version: 1, name: song.name, genre: song.genre, set: { ...song.karaoke, mvsep: undefined }, tracks: (tracks || []).map(f => f.name), coros: cor ? { zip: !!cor.zip, voz: !!cor.voz, full: !!cor.full, shift: cor.shift || 0, cuts: cor.cuts || [] } : null };
  return karZip([{ name: 'karaoke.json', blob: new Blob([JSON.stringify(info)], { type: 'application/json' }) }, { name: 'cancion.' + karExt(file.name), blob: file },
    ...(tracks || []).map((f, i) => ({ name: 'pista-' + i, blob: f.blob })), ...(cor ? [{ name: 'coros', blob: cor.blob }] : []), ...(pic ? [{ name: 'fondo', blob: pic }] : [])]);
}
async function karBackup(song) {
  toast('📦 Preparando la copia...', 60000);
  try {
    triggerDownload(await karPack(song), song.name.replace(/[\\/:*?"<>|]/g, '_') + ' (copia de karaoke).zip');
    toast('✅ Copia descargada. Para recuperarla, súbela con «Subir canción o ZIP»', 7000);
  } catch (e) { console.error('Copia:', e); toast('⚠️ No se pudo crear la copia: ' + e.message, 10000); }
}
// Nuestras copias empiezan siempre por karaoke.json.
async function karIsBackup(f) { return new TextDecoder().decode(await f.slice(30, 42).arrayBuffer().catch(() => new ArrayBuffer(0))) === 'karaoke.json'; }
// Lo que llega de un archivo no se da por bueno: se toma solo lo conocido.
function karCleanSet(x) {
  x = x && typeof x === 'object' ? x : {};
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '', num = (v, a, b, d) => Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
  const lines = (Array.isArray(x.lines) ? x.lines : []).slice(0, 2000).map(l => [(Array.isArray(l?.w) ? l.w : []).filter(w => Array.isArray(w) && typeof w[0] === 'string' && w[0] && Number.isFinite(w[1]) && Number.isFinite(w[2])).map(w => [w[0].slice(0, 200), w[1], w[2]]), l?.v]).filter(([w]) => w.length).map(([w, v]) => karLine(w, v));
  const color = v => /^#[\da-f]{6}$/i.test(v) ? v : '';
  return { title: str(x.title, 80), artist: str(x.artist, 80), lyrics: str(x.lyrics, 20000), lines: lines.length ? lines : null, theme: Object.hasOwn(KAR.THEMES, x.theme) ? x.theme : 'noche',
    guide: num(x.guide, 0, 1, 0), guideRec: x.guideRec === true, keep: cutClean(x.keep, 0), choir: x.choir !== false, choirVol: num(x.choirVol, 0, 1.5, 1), master: x.master !== false, shift: num(x.shift, -3, 3, 0), tone: Math.round(num(x.tone, -6, 6, 0)), ...(x.clean === 1 || x.clean === 2 ? { clean: x.clean } : {}),
    font: Object.hasOwn(KAR.FONTS, x.font) ? x.font : 'clara', size: Object.hasOwn(KAR.SIZES, x.size) ? x.size : 'm', sung: color(x.sung), sung2: color(x.sung2), motion: x.motion === true, duet: x.duet === true, names: [0, 1].map(i => str(x.names?.[i], 30)),
    uid: /^[\w-]{8,64}$/.test(x.uid) ? x.uid : crypto.randomUUID(), at: num(x.at, 0, Date.now(), Date.now()), ...(x.made ? { made: num(x.made, 0, Date.now(), 1) } : {}) };
}
// Añade a la Librería un karaoke empaquetado, siempre como canción nueva. kept: false si no cupo todo.
async function karUnpack(blob) {
  const files = await unzip(await blob.arrayBuffer()), get = re => files.find(f => re.test(f.name));
  let info; try { info = JSON.parse(new TextDecoder().decode(get(/^karaoke\.json$/).data)); } catch (e) { throw new Error('La copia está dañada'); }
  const main = get(/^cancion\./); if (!main) throw new Error('La copia está dañada: falta la canción');
  const audioBlob = new Blob([main.data], { type: KAR_TYPES[karExt(main.name)] || 'audio/mpeg' }), buffer = await decode(audioBlob), set = karCleanSet(info.set);
  if ([...S.songs, ...S.trash].some(s => s.karaoke?.uid === set.uid)) set.uid = crypto.randomUUID(); // ya está aquí: entra como copia y no pisa nada
  const name = typeof info.name === 'string' && info.name.slice(0, 120) || 'Canción';
  const song = { id: Date.now(), name, genre: typeof info.genre === 'string' ? info.genre.slice(0, 40) : 'Audio', orchStyle: 'pop', bpm: null, key: '—', duration: Math.round(buffer.duration),
    prompt: '', lyrics: set.lyrics, artSeed: Math.random() * 10000 | 0, ws: $('songWs').value, createdAt: new Date().toISOString(), source: 'upload', buffer, audioBlob, karaoke: set };
  const tracks = (Array.isArray(info.tracks) ? info.tracks : []).map((n, i) => ({ name: String(n).slice(0, 200), data: files.find(f => f.name === 'pista-' + i)?.data })).filter(t => t.data).map(t => ({ name: t.name, blob: new Blob([t.data], { type: KAR_TYPES[karExt(t.name)] || '' }) }));
  const cor = get(/^coros$/), pic = get(/^fondo$/);
  addSong(song);
  const put = (x, v) => karPut(song.id + '/' + x, v);
  const kept = [!tracks.length || await put('pistas', tracks), !cor || await put('coros', { blob: new Blob([cor.data]), zip: !!info.coros?.zip, voz: !!info.coros?.voz, full: !!info.coros?.full, cuts: cutClean(info.coros?.cuts), shift: Number.isFinite(info.coros?.shift) ? Math.min(3, Math.max(-3, info.coros.shift)) : 0 }), !pic || await put('fondo', new Blob([pic.data]))].every(Boolean);
  const res = await saveDB(song);
  return { song, kept: kept && res === 'ok' };
}
async function karRestore(file) {
  if (kar?.busy) { toast('⏳ Espera a que termine lo que está en marcha'); return; }
  toast('📦 Recuperando el karaoke...', 60000);
  try {
    const { song, kept } = await karUnpack(file);
    await openKaraoke(song);
    toast(kept ? '✅ «' + song.name + '» recuperado' : '⚠️ No hay espacio en el navegador para guardar todo. Borra canciones que no uses y vuelve a intentarlo', kept ? 4000 : 10000);
  } catch (e) { console.error('Copia:', e); toast('⚠️ ' + e.message, 10000); }
}

// Un trabajo largo cada vez, con su texto de avance.
async function karWork(text, fn) {
  if (kar.busy) return;
  const mine = kar, t0 = Date.now(), ctl = new AbortController(); let step = text;
  const show = () => { $('karMsg').textContent = step + ' · ' + fmtT((Date.now() - t0) / 1000); };
  mine.busy = ctl; mine.err = ''; karStop(); show(); karSync();
  const clock = setInterval(show, 1000);
  try { await fn(s => { step = s; show(); }, ctl.signal); }
  catch (e) { if (ctl.signal.aborted) toast('Cancelado'); else { console.error('Karaoke:', e); mine.err = e.message; } }
  clearInterval(clock); mine.busy = null; karSync(); karRefresh();
}

// ── 1. Quitar la voz ──
function karRemoveVoice() {
  if (!getAPIKey('eleven')) { toast('🔑 Guarda primero tu clave de ElevenLabs, o sube la pista sin voz que te da Suno', 7000); nav('settings'); $('elevenKey').focus(); return; }
  if (S.singing) { toast('⏳ Espera a que termine «' + S.singing.name + '»'); return; }
  const k = kar;
  return karWork('Separando la voz de la música', async (say, signal) => {
    S.singing = { name: k.song.name + ' (karaoke)', text: 'Separando la voz', ctl: k.busy }; renderStudio(); // evita que otro trabajo de voz borre lo pagado
    try {
      const files = await stemFiles(k.song, () => {}, signal); if (!files) return;
      const kept = await karPut(k.song.id + '/pistas', files);
      k.set.shift = 0; karSave(); await karLoad(k, files);
      toast(kept ? '🎤 La voz ya está separada' : '⚠️ La voz ya está separada, pero no hay espacio para guardarla. Termina el video sin cerrar la página', kept ? 4000 : 10000);
    } finally { S.singing = null; renderStudio(); }
  });
}
// De archivos sueltos o un ZIP de Suno a [pista] o [pista, voz], con nombres fijos.
const KAR_TYPES = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg' };
const karExt = n => /\.(\w+)$/.exec(n)?.[1].toLowerCase();
const karIsZip = f => karExt(f.name) === 'zip' || /zip/.test(f.type);
// Parte de la canción en silencio, de 0 a 1.
function karQuiet(buf) {
  if (!buf) return 0;
  const e = envelope(toMono(buf), buf.sampleRate), gate = e.reduce((m, v) => Math.max(m, v), 0) * 0.03;
  return e.filter(v => v <= gate).length / (e.length || 1);
}
// Los audios de unos archivos sueltos o de un ZIP, sin la canción entera ni versiones repetidas.
async function karOpenFiles(files) {
  const list = [];
  for (const f of files) {
    if (!karIsZip(f)) { list.push({ name: f.name, blob: f }); continue; }
    const data = await f.arrayBuffer().catch(e => { console.warn('ZIP:', e); throw new Error('El navegador no pudo leer el ZIP de tu disco (' + Math.round(f.size / 1e6) + ' MB). Si está en OneDrive, cópialo antes a Descargas'); });
    const inside = await unzip(data).catch(e => { console.warn('ZIP:', e); throw new Error((e.zip ? e.message : 'No se pudo abrir el ZIP (' + e.message + ')') + '. También puedes descomprimirlo y elegir los dos audios a la vez'); });
    const songs = inside.filter(x => KAR_TYPES[karExt(x.name)] && !/(^|\/)(__MACOSX\/|\.)/.test(x.name));
    if (!songs.length) throw new Error('El ZIP no trae audios que el navegador pueda leer. Trae: ' + (inside.map(x => x.name).slice(0, 4).join(', ') || 'nada'));
    list.push(...songs.map(x => ({ name: x.name, blob: new Blob([x.data], { type: KAR_TYPES[karExt(x.name)] }) })));
  }
  return list.length > 2 ? karOnce(list) : list;
}
// Devuelve la pista y la voz; en «coros», las segundas voces si venían.
async function karImport(files) {
  const list = await karOpenFiles(files);
  const ch = list.length > 1 ? karChoirs(list.map(x => x.name)) : [], choirs = list.filter((_, i) => ch[i]);
  if (choirs.length) {
    const rest = list.filter((_, i) => !ch[i]), names = karTails(rest.map(x => x.name));
    if (!rest.length || names.every(isVocalStem)) throw new Error('Falta la pista sin voz. Elige también ese audio');
    const out = rest.length === 1 ? [{ name: 'instrumental.' + (karExt(rest[0].name) || 'mp3'), blob: rest[0].blob }] : await karSort(rest);
    return Object.assign(out, { coros: await karJoin(choirs) });
  }
  return karSort(list);
}
// Con muchas pistas: fuera la canción entera y las versiones repetidas, que sonarían dos veces.
async function karOnce(list) {
  const tails = karTails(list.map(x => x.name)), whole = tails.map(karWhole), kinds = new Map();
  if (whole.filter(Boolean).length === 1) { list = list.filter((_, i) => !whole[i]); tails.splice(whole.indexOf(true), 1); }
  list.forEach((x, i) => { const { part, v } = karPart(tails[i]); if (!kinds.has(part)) kinds.set(part, []); kinds.get(part).push({ x, v }); });
  const out = new Set(list);
  for (const same of kinds.values()) {
    if (same.length < 2) continue;
    same.sort((a, b) => b.v - a.v); // se queda la más nueva, pero «Guitar 1» y «Guitar 2» pueden ser dos guitarras
    const top = await decode(same[0].x.blob), mono = toMono(top);
    for (const { x } of same.slice(1)) { const { lag, r } = karOffset(mono, toMono(await decode(x.blob)), top.sampleRate); if (r > 0.5 && Math.abs(lag) < 0.1) out.delete(x); }
  }
  return list.filter(x => out.has(x));
}
// Suma de una en una: doce pistas de una canción abiertas a la vez ocupan más de 1 GB.
async function karSum(list) {
  let sum = null;
  for (const x of list) { const b = await decode(x.blob); sum = sum ? await karMix([[sum, 1], [b, 1]]) : b; }
  return sum;
}
async function karJoin(list) { return list.length === 1 ? list[0].blob : bufferToWAV(await karSum(list)); }
async function karSort(list) {
  const named = (kind, x) => ({ name: kind + '.' + (karExt(x.name) || 'mp3'), blob: x.blob });
  if (list.length === 1) {
    // El nombre solo no basta para dudar: además tiene que callar tanto como una voz sola.
    if (isVocalStem(list[0].name) && karQuiet(await decode(list[0].blob).catch(() => null)) > 0.15
      && !await ask('¿Seguro que es la pista sin voz?', { text: '«' + list[0].name.split('/').pop() + '» parece ser la voz sola.', ok: 'Sí, usarla' })) throw new Error('Elige la pista sin voz, o las dos a la vez');
    return [named('instrumental', list[0])];
  }
  const bad = () => { throw new Error('No se pudo leer el audio. Prueba con MP3 o WAV'); };
  let is = karVoices(list.map(x => x.name));
  if (!is) {
    if (list.length > 2) throw new Error('No sé cuál de los ' + list.length + ' audios es la voz. Ponle «vocals» o «voz» en el nombre');
    // La voz calla en las partes sin canto; la música casi nunca.
    const quiet = (await Promise.all(list.map(x => decode(x.blob))).catch(bad)).map(karQuiet);
    is = [quiet[0] > quiet[1], quiet[0] <= quiet[1]];
  }
  if (list.length === 2) return [named('instrumental', list[is[0] ? 1 : 0]), named('voz', list[is[0] ? 0 : 1])];
  const join = async v => ({ blob: await karJoin(list.filter((_, i) => is[i] === v)).catch(bad) }); // muchas pistas: se juntan en dos
  return [{ name: 'instrumental.wav', ...await join(false) }, { name: 'voz.wav', ...await join(true) }];
}
// Título de la canción: el nombre del ZIP, o lo que tienen en común los dos audios.
function karTitleOf(names) {
  let t = names[0].replace(/\.[^.]+$/, '');
  if (names.length > 1) { while (t && !names.every(n => n.startsWith(t))) t = t.slice(0, -1); }
  return t.replace(/[ _-]*\(?stems?\)?$/i, '').replace(/[\s_([-]+$/, '') || 'Canción';
}
// El ZIP trae la voz y la música: sumadas son la canción completa. La añade a la Librería y guarda sus pistas.
async function karSongFrom(files) {
  const list = await karImport(files);
  if (list.length < 2) throw new Error(list.coros ? 'Falta la voz principal. Sube primero la canción completa y después estas pistas' : 'El ZIP trae un solo audio. Sube primero la canción con voz y después ese ZIP como pista');
  const buffer = await karMix(await Promise.all([...list.map(x => x.blob), ...(list.coros ? [list.coros] : [])].map(async b => [await decode(b), 1])));
  const song = { id: Date.now(), name: karTitleOf(files.map(f => f.name)), genre: 'Audio', orchStyle: 'pop', bpm: null, key: '—', duration: Math.round(buffer.duration),
    prompt: '', lyrics: '', artSeed: Math.random() * 10000 | 0, ws: $('songWs').value, createdAt: new Date().toISOString(), source: 'upload', buffer,
    audioBlob: slowBrowser() ? null : await masterJob('mp3', buffer).then(p => new Blob(p, { type: 'audio/mpeg' })).catch(e => { console.warn('MP3:', e); return null; }) }; // sin MP3 se guarda en WAV
  addSong(song); // antes de guardar nada: aquí se decide su número definitivo
  const rec = list.coros && { blob: list.coros, zip: true, shift: 0 };
  const kept = await karPut(song.id + '/pistas', list.slice()) && (!rec || await karPut(song.id + '/coros', rec));
  const res = await saveDB(song);
  return { song, list, rec, kept: kept && res === 'ok' };
}
async function karFromZip(files) { // un ZIP, o sus dos audios sueltos
  if (kar?.busy) { toast('⏳ Espera a que termine lo que está en marcha'); return; }
  toast('📦 Abriendo «' + files[0].name + '»...', 60000);
  try {
    const { song, list, rec, kept } = await karSongFrom(files);
    await openKaraoke(song, 'audio'); // recién subida se queda en el audio, por si se quiere ajustar algo
    if (rec && !kar.cor) { await karLoadChoir(kar, rec); karSync(); }
    if (!kar.inst) { await karLoad(kar, list); karSync(); karRefresh(); } // no cupo en el navegador
    karSave();
    toast(kept ? '✅ Tu canción está lista. Ajusta el audio si quieres, o sigue con la letra' : '⚠️ Voz y pista listas, pero no hay espacio para guardarlas. Termina el video sin cerrar la página', kept ? 3500 : 10000);
  } catch (e) { console.error('ZIP:', e); toast('⚠️ ' + e.message, 10000); }
}
function karSwap() {
  const k = kar;
  return karWork('Intercambiando la voz y la pista', async () => {
    const files = await karGet(k.song.id + '/pistas'); if (files?.length !== 2) throw new Error('Las pistas no están guardadas. Súbelas otra vez');
    const list = files.map(f => ({ name: (isVocalStem(f.name) ? 'instrumental.' : 'voz.') + (karExt(f.name) || 'mp3'), blob: f.blob }));
    await karLoad(k, list); await karPut(k.song.id + '/pistas', list);
    toast('🔁 Listo. Escucha si ahora la pista suena sin voz', 5000);
  });
}
function karUploadTrack(input) {
  const files = [...input.files]; input.value = ''; if (!files.length) return;
  const k = kar;
  return karWork(files.some(karIsZip) ? 'Abriendo el ZIP' : 'Leyendo la pista', async () => {
    const list = await karImport(files);
    const before = { inst: k.inst, voc: k.voc, env: k.env, shift: k.set.shift };
    k.set.shift = 0;
    try { await karLoad(k, list); } catch (e) { Object.assign(k, { inst: before.inst, voc: before.voc, env: before.env }); k.set.shift = before.shift; throw new Error('No se pudo leer el audio. Prueba con MP3 o WAV'); }
    let msg = k.voc ? '✅ Voz y pista listas' : '✅ Pista sin voz lista', ms = 3200;
    if (await loadSongAudio(k.song) && k.song.buffer) { // las dos deben empezar a la vez, o la letra iría corrida
      const { lag, r } = karOffset(toMono(k.song.buffer), toMono(k.inst), k.inst.sampleRate);
      if (r > 0.995) { msg = '⚠️ Esa pista parece ser la canción con voz. Comprueba que subiste la que no tiene voz'; ms = 10000; }
      else if (r < 0.2) { msg = '⚠️ No pude comprobar que la pista sea de la misma versión que la canción. Escúchala con la letra antes de crear el video'; ms = 10000; }
      else if (Math.abs(lag) >= 0.02) { k.set.shift = lag; await karLoad(k, list); msg = '✅ Pista lista. Empezaba ' + Math.abs(lag).toFixed(2).replace('.', ',') + ' s ' + (lag > 0 ? 'tarde' : 'antes') + ' y la alineé con la canción'; ms = 6000; }
    }
    const keep = before.voc && !k.voc; // la guía que ya había sigue sirviendo: está a tiempo con la canción
    if (keep) { list.push({ name: 'voz.wav', blob: await bufferToWAV(k.set.shift ? karSlide(before.voc, -k.set.shift) : before.voc) }); k.voc = before.voc; k.env = before.env; k.pair = list.length === 2; }
    karSave();
    let kept = await karPut(k.song.id + '/pistas', list.slice());
    const lost = !list.coros && k.cor?.rec.full;
    if (lost) { k.cor = null; await karPut(k.song.id + '/coros'); }
    if (list.coros) kept = await karSetChoir(k, { blob: list.coros, zip: true, shift: k.set.shift }) && kept;
    else if (k.cor?.rec.zip && !keep) await karSetChoir(k, { ...k.cor.rec, zip: false, voz: false }); // ya no van con estas pistas
    if (!kept) { msg = '⚠️ No hay espacio para guardar la pista. Termina el video sin cerrar la página'; ms = 10000; }
    toast(msg, ms);
  });
}

// La voz principal sola, para oírla bajita al ensayar. Queda junto a la pista, como si vinieran juntas.
function karUploadGuide(input) {
  const f = input.files[0]; input.value = ''; if (!f) return;
  const k = kar;
  return karWork('Leyendo la voz', async () => {
    if (karIsZip(f)) throw new Error('Para la guía elige el audio de la voz sola. El ZIP completo va en «Pista sin voz»');
    let raw; try { raw = await decode(f); } catch (e) { throw new Error('No se pudo leer el audio. Prueba con MP3 o WAV'); }
    if (karOffset(toMono(k.inst), toMono(raw), raw.sampleRate).r > 0.9) throw new Error('Ese audio parece ser la pista sin voz. Elige la voz sola');
    let at = 0, msg = '✅ Voz de guía lista. Ajusta su volumen y pulsa «Ver y oír»', ms = 6000;
    if (await loadSongAudio(k.song) && k.song.buffer) {
      const { lag, r } = karOffset(toMono(k.song.buffer), toMono(raw), raw.sampleRate);
      if (r > 0.995) throw new Error('Ese audio parece ser la canción completa. Elige la voz sola');
      if (r < 0.05) { msg = '⚠️ No pude comprobar que la voz sea de la misma versión que la canción. Escúchala antes de usarla'; ms = 10000; }
      else if (Math.abs(lag) >= 0.02) at = lag;
    }
    const old = (await karGet(k.song.id + '/pistas'))?.filter(x => !isVocalStem(x.name));
    const list = old?.length ? old : [{ name: 'instrumental.wav', blob: await bufferToWAV(k.inst) }]; if (!old?.length) k.set.shift = 0;
    const d = at - k.set.shift; // al abrir, la voz se mueve lo mismo que la pista
    list.push(Math.abs(d) < 0.02 ? { name: 'voz.' + (karExt(f.name) || 'mp3'), blob: f } : { name: 'voz.wav', blob: await bufferToWAV(karSlide(raw, d)) });
    await karLoad(k, list);
    if (k.cor?.rec.voz) { k.cor.rec = { ...k.cor.rec, voz: false }; await karPut(k.song.id + '/coros', k.cor.rec); } // ya no salieron de esta voz
    if (!k.set.guide) k.set.guide = 0.25;
    karSave();
    if (!await karPut(k.song.id + '/pistas', list)) { msg = '⚠️ No hay espacio para guardar la voz de guía. Ensaya sin cerrar la página'; ms = 10000; }
    toast(msg, ms);
  });
}

const karCutsOk = async k => !k.cor?.rec.cuts?.length || ask('¿Reemplazar las segundas voces?', { text: 'Se pierden los cambios que hiciste por partes.', ok: 'Reemplazar', danger: true });
async function karUploadChoir(input) {
  const files = [...input.files]; input.value = ''; if (!files.length) return;
  const k = kar;
  if (!await karCutsOk(k) || kar !== k) return;
  return karWork('Leyendo las segundas voces', async () => {
    if (files.some(karIsZip)) throw new Error('Para las segundas voces elige el audio suelto. El ZIP completo va en «Pista sin voz»');
    let blob, raw;
    try { blob = await karJoin(files.map(f => ({ blob: f }))); raw = await decode(blob); } catch (e) { throw new Error('No se pudo leer el audio. Prueba con MP3 o WAV'); }
    let shift = 0, msg = '✅ Segundas voces listas', ms = 4000;
    if (await loadSongAudio(k.song) && k.song.buffer) {
      const { lag, r } = karOffset(toMono(k.song.buffer), toMono(raw), raw.sampleRate);
      if (r > 0.9) throw new Error('Ese audio parece ser la canción completa, no las segundas voces');
      if (r < 0.05) { msg = '⚠️ No pude alinear las segundas voces con la canción. Escúchalas y, si hace falta, muévelas con «Antes» y «Después»'; ms = 10000; }
      else if (Math.abs(lag) >= 0.02) { shift = lag; msg = '✅ Segundas voces listas y alineadas con la canción'; }
    }
    await karGiveBack(k);
    k.set.choir = true; karSave();
    if (!await karSetChoir(k, { blob, zip: false, shift })) { msg = '⚠️ No hay espacio para guardar las segundas voces. Termina el video sin cerrar la página'; ms = 10000; }
    toast(msg, ms);
  });
}
function karMoveChoir(sec) { // sec > 0: entran antes
  const k = kar, go = !!k.src; karStop();
  const rec = { ...k.cor.rec, shift: karR(k.cor.rec.shift + sec) };
  k.cor = { rec, raw: k.cor.raw, buf: choirBuild(k.cor.raw, rec) }; k.out = null;
  karPut(k.song.id + '/coros', rec); karSave(); karSync(); if (go) karPlay();
}
function karDropChoir() {
  const k = kar;
  return karWork('Quitando las segundas voces', async () => { await karGiveBack(k); k.cor = null; k.out = null; await karPut(k.song.id + '/coros'); karSave(); });
}
// ── Sacar las segundas voces de la voz, en esta computadora (coros.mjs) ──
async function karChoirRun(buf, kind, step, say, signal) {
  const { CHUNK, KINDS } = await import('./coros.mjs'), { TRIM, STEP, file } = KINDS[kind], n = buf.length, L = buf.getChannelData(0), R = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
  const res = await fetch(file, { signal }).catch(e => { signal.throwIfAborted(); throw new Error('No se pudo descargar el separador de voces. Revisa tu internet'); });
  if (!res.ok) throw new Error('No se pudo descargar el separador de voces (error ' + res.status + '). Recarga la página');
  const model = new Uint8Array(await res.arrayBuffer());
  const out = getCtx().createBuffer(2, n, buf.sampleRate), jobs = [];
  for (let from = 0; from < n; from += STEP) { // los trozos en silencio no hacen falta
    let loud = false; for (let i = from; i < Math.min(n, from + STEP) && !loud; i += 3) loud = Math.abs(L[i]) > 1e-3 || Math.abs(R[i]) > 1e-3;
    if (loud) jobs.push(from);
  }
  if (!jobs.length) return out;
  const cut = (x, from) => { const c = new Float32Array(CHUNK), a = Math.max(0, from - TRIM); c.set(x.subarray(a, Math.min(n, from - TRIM + CHUNK)), a - (from - TRIM)); return c; };
  let done = 0; const left = new Set(jobs), total = jobs.length, tell = () => say(step + ', ' + Math.round(done / total * 100) + '%');
  const work = async (size, gpu) => {
    const team = Array.from({ length: Math.min(left.size, size) }, () => new Worker('coros.mjs', { type: 'module' })), queue = [...left]; let slow = 0;
    try {
      await new Promise((ok, fail) => {
        const stop = () => fail(signal.reason); if (signal.aborted) return stop(); signal.addEventListener('abort', stop, { once: true });
        for (const w of team) {
          const give = () => { if (!queue.length) return; const from = queue.shift(), l = cut(L, from), r = cut(R, from); w.postMessage({ i: from, L: l, R: r }, [l.buffer, r.buffer]); if (gpu) { clearTimeout(slow); slow = setTimeout(() => fail(new Error('la tarjeta gráfica tarda demasiado')), 30e3); } };
          w.onerror = e => fail(new Error('El navegador no pudo arrancar el separador de voces' + (e.message ? ': ' + e.message : '')));
          w.onmessage = ({ data: d }) => {
            if (d.error) return fail(new Error(/memory|alloc/i.test(d.error) ? 'No hay memoria suficiente para separar las voces. Cierra otras pestañas y vuelve a intentarlo' : 'El separador de voces falló: ' + d.error));
            if (!d.ready) {
              [d.L, d.R].forEach((x, c) => out.copyToChannel(x.subarray(0, Math.min(STEP, n - d.i)), c, d.i));
              left.delete(d.i); done++; tell(); if (!left.size) return ok();
            }
            give();
          };
          w.postMessage({ model, gpu, kind });
        }
      });
    } finally { clearTimeout(slow); team.forEach(w => w.terminate()); }
  };
  tell();
  // Con la tarjeta gráfica va mucho más rápido. Si no sirve, sigue el procesador desde donde quedó.
  if (navigator.gpu) try { await work(1, true); return out; } catch (e) { signal.throwIfAborted(); console.warn('Sin tarjeta gráfica:', e); }
  const cores = navigator.hardwareConcurrency || 2;
  await work(Math.max(1, Math.min((navigator.deviceMemory || 4) >= 8 ? 4 : 2, Math.floor(cores / 2))), false);
  return out;
}
// Los modelos se entrenaron a 44100 Hz y con canciones a buen volumen; fuera de ahí separan mucho peor.
async function karPrepare(buf) {
  let top = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) top = Math.max(top, Math.abs(d[i])); }
  const gain = top > 1e-4 ? 0.85 / top : 1, wav = await (await bufferToWAV(await karMix([[buf, gain]]))).arrayBuffer();
  return { gain, buf: await new OfflineAudioContext(2, 1, 44100).decodeAudioData(wav) };
}
// Dos pasos: quitar la voz principal de la canción completa y, de lo que queda, sacar solo las voces.
function karFindChoir() {
  const k = kar;
  return karWork('Preparando el separador de voces', async (say, signal) => {
    let rest;
    if (k.cor?.rec.full) rest = await karMix([[k.inst, 1], [choirBuild(k.cor.raw, k.cor.rec, true), 1]], k.inst.length); // de la versión anterior: el primer paso ya está hecho
    else {
      if (!await loadSongAudio(k.song) || !k.song.buffer) throw new Error('«' + k.song.name + '» no tiene audio guardado');
      const song = await karPrepare(k.song.buffer);
      rest = await karMix([[await karChoirRun(song.buf, 'coros', 'Paso 1 de 2: quitando la voz principal', say, signal), 1 / song.gain]]);
    }
    const { buf, gain } = await karPrepare(rest), choir = await karChoirRun(buf, 'voces', k.cor?.rec.full ? 'Quitando la música' : 'Paso 2 de 2: quitando la música', say, signal);
    say('Guardando las segundas voces');
    const blob = await bufferToWAV(await karMix([[choir, 1 / gain]])); signal.throwIfAborted();
    await karGiveBack(k);
    const kept = await karSetChoir(k, { blob, zip: false, shift: 0 }); k.set.choir = true; karSave();
    toast(kept ? '✅ Segundas voces listas. Escúchalas con «Oír solas»' : '⚠️ No hay espacio para guardar las segundas voces. Termina el video sin cerrar la página', kept ? 7000 : 10000);
  });
}

// ── Sacar las segundas voces con MVSEP ──
// Lo hace un modelo mucho mayor que el de coros.mjs. MVSEP no acepta llamadas del navegador:
// todo pasa por api/proxy.js, y Vercel no deja enviar más de 4,5 MB por esa vía.
//   https://mvsep.com/full_api
const MVSEP = { MAX: 4.3e6, MODELS: [8, 6], KEEP: 60 * 3600e3, LIMIT: 90 * 60e3, every: 8000 };
const karKbps = sec => [256, 192, 160, 128, 112, 96].find(k => sec * k * 125 <= MVSEP.MAX);
async function karMvsep(path, body, signal) {
  const res = await fetch('/api/proxy?service=mvsep&path=' + encodeURIComponent(path), { method: body ? 'POST' : 'GET', body, signal });
  const d = await res.json().catch(() => null);
  if (res.ok && d) return d;
  const why = String(d?.data?.message || d?.message || d?.errors?.[0] || '').slice(0, 200);
  if (res.status === 401 && /token/i.test(why)) throw Object.assign(new Error('MVSEP no acepta tu clave. Cópiala otra vez de mvsep.com/user-api y guárdala en Ajustes'), { fatal: true });
  throw Object.assign(new Error('MVSEP respondió con un error' + (why ? ': ' + why : ' ' + res.status)), { status: res.status });
}
async function karMvsepSend(file, signal) {
  let first;
  for (const model of MVSEP.MODELS) { // el mejor modelo tiene menos usos gratis al día: si no deja, va el siguiente
    const form = new FormData();
    for (const [k, v] of Object.entries({ api_token: getAPIKey('mvsep'), sep_type: 49, add_opt1: model, add_opt2: 1, output_format: 0, is_demo: 0 })) form.append(k, v);
    form.append('audiofile', file, 'cancion.mp3'); // sin el título: MVSEP guarda el nombre
    try {
      const d = await karMvsep('/api/separation/create', form, signal);
      if (d.success && d.data?.hash) return d.data.hash;
      throw new Error('MVSEP no aceptó la canción' + (d.data?.message ? ': ' + String(d.data.message).slice(0, 200) : ''));
    } catch (e) { signal.throwIfAborted(); if (e.fatal || e instanceof TypeError || e.status >= 500) throw e; first ||= e; }
  }
  throw first;
}
// Espera el resultado y devuelve la dirección de las segundas voces.
async function karMvsepWait(hash, say, signal) {
  const end = Date.now() + MVSEP.LIMIT, lost = m => Object.assign(new Error(m), { lost: true });
  for (let bad = 0; Date.now() < end;) {
    let d;
    try { d = await karMvsep('/api/separation/get?hash=' + encodeURIComponent(hash), null, signal); bad = 0; }
    catch (e) { signal.throwIfAborted(); if (++bad > 5) throw new Error('Se cortó la conexión con MVSEP. Pulsa «Seguir con MVSEP» para retomarlo'); }
    if (d?.status === 'not_found') throw lost('MVSEP ya no tiene esta canción. Pulsa otra vez para enviarla de nuevo');
    if (d?.status === 'failed') throw lost('MVSEP no pudo separar esta canción. Pulsa otra vez para volver a intentarlo');
    if (d?.status === 'done') {
      const f = d.data?.files?.find(f => /^(vocals back|back vocals)$/i.test(f.type) || /vocals-back\.\w+$/.test(f.url));
      if (!f) throw lost('MVSEP no devolvió las segundas voces');
      return f.url;
    }
    const q = d?.data?.queue_count;
    if (d) say(d.status === 'waiting' ? 'En la cola de MVSEP' + (q > 0 ? ', ' + q + ' en espera' : '') : 'MVSEP está separando las voces');
    await new Promise((ok, fail) => { const t = setTimeout(ok, MVSEP.every); signal.addEventListener('abort', () => { clearTimeout(t); fail(signal.reason); }, { once: true }); });
  }
  throw new Error('MVSEP sigue ocupado. Pulsa más tarde «Seguir con MVSEP» para retomarlo');
}
async function karMvsepChoir() {
  if (!getAPIKey('mvsep')) { toast('🔑 Guarda primero tu clave de MVSEP. La cuenta es gratis', 7000); nav('settings'); $('mvsepKey').focus(); return; }
  const k = kar;
  if (!await karCutsOk(k) || kar !== k) return;
  return karWork('Preparando la canción', async (say, signal) => {
    if (!hasAudioProxy()) throw new Error('MVSEP solo funciona desde piporadio.vercel.app');
    if (!await loadSongAudio(k.song) || !k.song.buffer) throw new Error('«' + k.song.name + '» no tiene audio guardado');
    const song = k.song.buffer, old = k.set.mvsep;
    let hash = old && Date.now() - old.at < MVSEP.KEEP ? old.hash : '';
    if (!hash) {
      const kbps = karKbps(song.duration); if (!kbps) throw new Error('La canción dura demasiado para enviarla a MVSEP desde aquí. Súbela en mvsep.com y trae el resultado con «Subir segundas voces»');
      const file = new Blob(await masterJob('mp3', song, { kbps }), { type: 'audio/mpeg' }); signal.throwIfAborted();
      say('Enviando la canción a MVSEP'); hash = await karMvsepSend(file, signal);
      k.set.mvsep = { hash, at: Date.now() }; karWrite(k); // si se cierra la página, se retoma
    }
    let url; try { url = await karMvsepWait(hash, say, signal); } catch (e) { if (e.lost) { delete k.set.mvsep; karWrite(k); } throw e; }
    say('Trayendo las segundas voces');
    const res = await fetch('/api/proxy?service=audio&path=' + encodeURIComponent(url), { signal });
    if (!res.ok) throw new Error('No se pudieron bajar las segundas voces. Pulsa «Seguir con MVSEP» para retomarlo');
    const blob = new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' }), raw = await decode(blob); signal.throwIfAborted();
    const { lag, r } = karOffset(toMono(song), toMono(raw), raw.sampleRate), shift = r >= 0.05 && Math.abs(lag) >= 0.02 && Math.abs(lag) < 0.3 ? lag : 0;
    await karGiveBack(k);
    const kept = await karSetChoir(k, { blob, zip: false, shift }); k.set.choir = true; delete k.set.mvsep; karWrite(k);
    toast(kept ? '✅ Segundas voces listas. Escúchalas con «Oír solas»' : '⚠️ No hay espacio para guardar las segundas voces. Termina el video sin cerrar la página', kept ? 7000 : 10000);
  });
}

// ── 2. Sincronizar ──
function karTexts() {
  const t = karLyrics($('karLyrics').value);
  if (!t.length) { toast('✍️ Pega primero la letra de la canción'); $('karLyrics').focus(); }
  return t;
}
function karSetLines(lines) { kar.set.lines = lines; karSave(); karRows(); karRefresh(); karSync(); }
// Para buscar las palabras basta un MP3 pequeño (unos 2 MB). El WAV de Suno pesa 50 MB y tarda minutos en subir.
async function karVoiceFile(k) {
  if (!k.voc && (!await loadSongAudio(k.song) || !k.song.buffer)) throw new Error('«' + k.song.name + '» no tiene audio guardado');
  const src = k.voc ? (k.cor?.rec.zip ? await karMix([[k.voc, 1], [choirBuild(k.cor.raw, k.cor.rec, true), 1]]) : k.voc) : k.song.buffer, sr = 24000, off = new OfflineAudioContext(1, Math.ceil(src.duration * sr), sr), n = off.createBufferSource();
  n.buffer = src; n.connect(off.destination); n.start();
  return new File(await masterJob('mp3', await off.startRendering(), { kbps: 64 }), 'voz.mp3', { type: 'audio/mpeg' });
}
// Pide a ElevenLabs el tiempo de cada palabra y devuelve los renglones.
async function karAlignSong(k, texts, say, signal) {
  const file = await karVoiceFile(k); signal.throwIfAborted(); say(CLIENT ? 'Buscando cada palabra' : 'ElevenLabs está buscando cada palabra');
  const form = new FormData(); form.append('file', file, file.name); form.append('text', texts.join('\n'));
  let res;
  try { res = CLIENT ? await clientSync(form, signal) : await (await elevenCall('/v1/forced-alignment', form, { timeout: 300e3, signal })).json(); }
  catch (e) {
    if (/permission/.test(e.all || '')) throw new Error('A tu clave de ElevenLabs le falta el permiso «Alineación forzada». Actívalo en elevenlabs.io, en Claves API, o usa «Marcar a mano», que es gratis');
    throw e;
  }
  return karKeepVoices(k.set.lines, karTidy(karAlign(texts, res), k.cor?.rec.zip ? null : k.env)); // con segundas voces aparte, la voz sola no dice dónde se canta todo
}
// Felipe usa su propia clave; los clientes, la del servidor si está puesta (cliente.js).
const canSync = () => CLIENT ? clientCanSync() : !!getAPIKey('eleven');
function karAuto() {
  const texts = karTexts(), k = kar; if (!texts.length) return;
  if (!canSync()) { toast('🔑 Guarda primero tu clave de ElevenLabs, o marca la letra a mano', 7000); return; }
  return karWork('Preparando el audio', async (say, signal) => {
    karSetLines(await karAlignSong(k, texts, say, signal));
    const odd = k.set.lines.filter(karOdd).length;
    toast(odd ? '✅ Letra sincronizada. Revisa ' + (odd === 1 ? 'el renglón marcado' : 'los ' + odd + ' renglones marcados') : '✅ Letra sincronizada. Escúchala antes de crear el video', 7000);
  });
}
// A mano: suena la canción y se pulsa al empezar cada renglón.
async function karTapStart() {
  const texts = karTexts(), k = kar; if (!texts.length || k.busy) return;
  if (!k.voc) {
    if (!await loadSongAudio(k.song) || !k.song.buffer) { toast('⚠️ «' + k.song.name + '» no tiene audio guardado'); return; }
    k.orig = k.song.buffer;
  }
  if (kar !== k) return;
  karStop(); k.tap = { texts, starts: [] }; k.at = 0;
  karTapShow(); karSync(); $('karTapGo').focus(); karPlay();
}
function karTapShow() {
  const { texts, starts } = kar.tap, i = starts.length;
  $('karTapNow').textContent = texts[i]; $('karTapNext').textContent = texts[i + 1] || '';
  $('karTapN').textContent = 'Renglón ' + (i + 1) + ' de ' + texts.length;
}
function karTapHit() {
  const k = kar, tap = k?.tap; if (!tap || !k.src) return;
  const t = karNow(), prev = tap.starts[tap.starts.length - 1];
  if (prev !== undefined && t - prev < 0.25) return; // doble toque
  tap.starts.push(t);
  if (tap.starts.length < tap.texts.length) return karTapShow();
  const lines = karKeepVoices(k.set.lines, karFromTaps(tap.texts, tap.starts, karTotal(), k.env));
  karTapEnd(); karSetLines(lines); toast('✅ Letra marcada. Escúchala antes de crear el video', 5000);
}
function karTapBack() {
  const k = kar; k.tap.starts.pop();
  const last = k.tap.starts[k.tap.starts.length - 1];
  karStop(); k.at = Math.max(0, last === undefined ? 0 : last + 0.1); karTapShow(); karPlay(); $('karTapGo').focus();
}
function karTapEnd() { karStop(); kar.tap = null; kar.at = 0; karSync(); karPaint(); }

// ── Corregir ──
function karRows() {
  const lines = kar?.set.lines || [], { duet, names } = kar?.set || {}, who = v => v === 2 ? 'Los dos' : names?.[v || 0] || 'Voz ' + ((v || 0) + 1);
  $('karRows').classList.toggle('duet', !!duet);
  $('karRows').innerHTML = lines.map((l, i) => `<div class="kar-row" data-i="${i}">
    <button class="st-ic sm" data-k="play" title="Oír este renglón" aria-label="Oír desde el renglón ${i + 1}"><i class="fas fa-play"></i></button>
    <button class="st-chip sm" data-k="-" aria-label="Antes">−</button><input class="inp" data-k="time" value="${showTime(l.a)}" inputmode="decimal" aria-label="Comienzo del renglón ${i + 1}"><button class="st-chip sm" data-k="+" aria-label="Después">+</button>
    <input class="inp kar-text" data-k="text" value="${esc(l.w.map(w => w[0]).join(' '))}" aria-label="Renglón ${i + 1}">${duet ? `<button class="st-chip sm kar-who" data-k="who" data-v="${l.v || 0}" title="Quién lo canta" aria-label="Lo canta ${esc(who(l.v))}. Cambiar">${esc(who(l.v))}</button>` : ''}${karOdd(l) ? '<em>Revisa</em>' : ''}
    <button class="st-ic sm" data-k="del" title="Quitar" aria-label="Quitar el renglón ${i + 1}"><i class="fas fa-xmark"></i></button></div>`).join('');
}
function karRowAct(i, act, value) {
  const k = kar, lines = [...k.set.lines], l = lines[i]; if (!l || k.busy) return;
  if (act === 'play') { karStop(); k.at = Math.max(0, l.a - 1); if (karClip.range(k)) k.until = Infinity; return karPlay(); /* aunque quede fuera del tramo */ }
  if (act === '+' || act === '-') karMove(lines, i, l.a + (act === '+' ? 0.1 : -0.1));
  if (act === 'time') { const t = parseTime(value); if (!isNaN(t) && showTime(t) !== showTime(l.a)) karMove(lines, i, t); }
  if (act === 'text') {
    const text = value.trim().replace(/\s+/g, ' '); if (!text) return karRows();
    const ws = text.split(' ');
    lines[i] = ws.length === l.w.length ? karLine(l.w.map((w, j) => [ws[j], w[1], w[2]]), l.v) : karSpread(text, l.a, l.b, l.v);
  }
  if (act === 'who') lines[i] = karLine(l.w, ((l.v || 0) + 1) % 3);
  if (act === 'del') lines.splice(i, 1);
  karSetLines(lines.length ? lines : null);
}

// ── Escuchar y ver ──
function karNow() {
  const k = kar; if (!k.src) return k.at;
  const c = getCtx();
  return Math.max(0, Math.min(karTotal(), k.from + c.currentTime - k.t0 - (c.outputLatency || 0))); // lo que se oye ahora mismo
}
function karLevels() { const k = kar; if (k.src && !k.tap) for (const [, v, id] of karTracks(k)) if (k.gains[id]) k.gains[id].value = v; }
function karStop() {
  const k = kar; if (!k?.src) return;
  k.solo = false; k.at = karNow(); const all = k.src; k.src = null;
  if (k.until) { k.until = 0; cutSync(); }
  for (const s of all) { s.onended = null; try { s.stop(); } catch (e) { /* ya paró */ } }
  cancelAnimationFrame(k.raf); karButtons();
}
function karPlay() {
  const k = kar; if (!k) return;
  if (k.src) return karStop();
  const tap = k.tap, tracks = tap && !k.voc ? [[k.orig, 1]] : k.inst || (k.solo === 'cor' && k.cor) ? karTracks(k) : null;
  if (!tracks) { toast('🎤 Sube primero la pista sin voz'); return; }
  if (!tap && (karCleanTodo(k) || karToneTodo(k).length)) return karTunePlay(k);
  if (S.playing) togglePlay();
  k.played = k.set.tone || 0;
  const ctx = getCtx(), out = ctx.createGain(); out.gain.value = volume() || 0.8; out.connect(ctx.destination);
  if (k.at >= karTotal() - 0.1) k.at = 0;
  const clip = !tap && !k.solo && !k.until && karClip.range(k); // con un tramo elegido, suena solo ese tramo
  if (clip) { if (k.at < clip[0] || k.at >= clip[1] - 0.1) k.at = clip[0]; k.until = clip[1]; k.back = clip[0]; }
  k.from = k.at; k.t0 = ctx.currentTime + 0.05;
  k.gains = {}; k.src = tracks.map(([b, v, id]) => { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = v; s.connect(g).connect(out); k.gains[id] = g.gain; s.start(k.t0, k.from); return s; });
  k.src[0].onended = () => { if (kar !== k || !k.src) return; karStop(); if (k.tap) { karTapEnd(); toast('La canción terminó antes de marcar toda la letra. Inténtalo otra vez', 6000); } else k.at = 0; karPaint(); };
  const tick = () => {
    if (kar !== k || !k.src) return;
    if (S.playing) { karStop(); return; } // empezó a sonar el reproductor
    if (k.until && karNow() >= k.until) { karStop(); k.at = k.back; karPaint(); return; }
    karPaint(); k.raf = requestAnimationFrame(tick);
  };
  karButtons(); tick();
}
function karButtons() { $('karPlay').innerHTML = '<i class="fas fa-' + (kar?.src ? 'pause' : 'play') + '"></i> ' + (kar?.src ? 'Pausa' : 'Ver y oír'); }
function karPaint() {
  const k = kar; if (!k?.scene) return;
  const t = karNow(), total = karTotal(), c = $('karCanvas');
  karDraw(c.getContext('2d'), k.scene, t, total);
  $('karTime').textContent = fmtT(t) + ' / ' + fmtT(total);
  if (document.activeElement !== $('karSeek') || k.src) $('karSeek').value = t / total * 1000;
  $('karSeek').style.setProperty('--p', t / total); cutHead();
  const i = (k.set.lines || []).findLastIndex(l => l.a <= t);
  if (i !== k.row) { // sin mover la página: solo se marca
    $('karRows').children[k.row]?.classList.remove('on'); $('karRows').children[i]?.classList.add('on'); k.row = i;
  }
}
// form y clip: formato del video (wide, tall o square) y el tramo elegido (karaoke-publicar.js)
const karLook = k => ({ ...k.set, image: k.image, brand: karBrand.now, form: k.form, clip: karClip.range(k) });
// Vuelve a preparar la escena tras un cambio de letra, título o fondo.
async function karRefresh() {
  const k = kar; if (!k) return;
  await karFontReady(k.set);
  if (kar !== k) return;
  const c = $('karCanvas'), g = c.getContext('2d'), { W, H } = karShape(k);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  k.scene = karScene(g, karClip.lines(k), karLook(k)); k.row = -2;
  karPaint();
}
function karSync() {
  lote.sync();
  const k = kar, busy = !!k?.busy;
  karHistory();
  $('karWork').hidden = !k; $('karEmpty').hidden = !!k;
  const sel = $('karSong'), list = S.songs.filter(s => !s.instrumental || s.karaoke);
  sel.innerHTML = '<option value="">Elige una canción</option>' + list.map(s => `<option value="${s.id}">${esc(s.name)}${list.some(o => o !== s && o.name === s.name) && s.duration ? ' (' + fmtT(s.duration) + ')' : ''}</option>`).join('');
  $('karPick').hidden = !list.length; sel.value = k ? k.song.id : ''; sel.disabled = busy;
  // En una canción generada, «duration» es la que se pidió, no la real.
  const dur = k?.song.buffer?.duration || (k?.song.source === 'upload' && k.song.duration) || 0, off = k?.inst && dur && Math.abs(k.inst.duration - dur) > 5;
  $('karSongState').innerHTML = k?.has ? '<i class="fas fa-circle-check"></i> Lista' + (dur ? ' · ' + fmtT(dur) : '') : k?.has === false ? 'Sin audio guardado' : '';
  if (!k) return;
  $('karName').textContent = k.set.title || k.song.name; $('karLong').hidden = !off; if (off) $('karLong').textContent = 'La pista dura ' + fmtT(k.inst.duration) + ' y la canción ' + fmtT(dur) + '. Revisa que sean de la misma versión.';
  const { set } = k, lines = set.lines?.length || 0;
  $('karWork').querySelectorAll('button,input,textarea').forEach(e => { if (!e.closest('#karSteps,#karNext')) e.disabled = busy; });
  // El motivo de un fallo se queda a la vista hasta cerrarlo o volver a intentarlo.
  $('karBusy').hidden = !busy && !k.err; $('karBusy').classList.toggle('bad', !busy && !!k.err);
  $('karStop').textContent = busy ? 'Cancelar' : 'Cerrar'; if (!busy) $('karMsg').textContent = k.err || '';
  $('karVoiceState').innerHTML = k.inst ? '<i class="fas fa-circle-check"></i> ' + (k.voc ? 'Pista y voz listas' : 'Lista') : 'Pendiente';
  $('karTrackBtn').className = 'st-up ' + (k.inst ? 'btn' : 'btn-pri'); $('karTrackTxt').textContent = k.inst ? 'Cambiar la pista' : 'Subir la pista sin voz';
  $('karSwapBox').hidden = !k.pair || !!k.cor?.rec.zip || !!k.cor?.rec.full; $('karSplit').hidden = !!k.inst; $('karVoiceNote').hidden = !!k.inst; $('karReady').hidden = !k.inst;
  $('karChoirOn').hidden = !k.cor; $('karChoirTxt').textContent = k.cor ? 'Cambiar segundas voces' : 'Subir segundas voces'; $('karChoirNote').hidden = !!k.cor; $('karChoirFind').hidden = !!k.cor && !k.cor.rec.full && !k.cor.rec.voz; $('karChoirFindTxt').textContent = k.cor?.rec.full ? 'Quitar la música' : 'Sacarlas en esta computadora'; $('karChoirMvsepTxt').textContent = set.mvsep ? 'Seguir con MVSEP' : k.cor ? 'Volver a sacarlas con MVSEP' : 'Sacarlas con MVSEP'; $('karChoirFull').hidden = !k.cor?.rec.full; $('karChoirMove').hidden = !!k.cor?.rec.full;
  $('karChoirState').innerHTML = !k.cor ? 'Opcional' : set.choir ? '<i class="fas fa-circle-check"></i> Listas' : 'Apagadas';
  $('karChoir').checked = set.choir; $('karChoirVol').value = set.choirVol * 100; $('karChoirVol').style.setProperty('--p', set.choirVol / 1.5); $('karChoirV').textContent = Math.round(set.choirVol * 100) + '%'; if (!set.choir) $('karChoirVol').disabled = true;
  $('karLineState').textContent = lines ? lines + ' renglones' : 'Pendiente';
  const same = lines && karLyrics($('karLyrics').value).join(' ') === set.lines.map(l => l.w.map(w => w[0]).join(' ')).join(' ');
  $('karStale').hidden = !lines || same;
  $('karAuto').className = lines && same ? 'btn' : 'btn-pri'; $('karFix').hidden = !lines || !!k.tap; $('karTap').hidden = !k.tap; $('karSyncBox').hidden = !!k.tap;
  $('karGuideBox').hidden = !k.voc; $('karGuideV').textContent = set.guide ? Math.round(set.guide * 100) + '%' : 'Sin voz';
  $('karGuide').style.setProperty('--p', set.guide); $('karGuide').value = set.guide * 100; $('karGuideRec').checked = set.guideRec;
  $('karGuideState').textContent = !k.voc ? 'Opcional' : !set.guide ? 'Guía apagada' : set.guideRec ? 'Guía también en el video' : 'Guía solo para ensayar'; $('karGuideTxt').textContent = k.voc ? 'Cambiar la voz' : 'Subir la voz principal';
  $('karGuideUp').disabled = busy || !k.inst; $('karGuideBtn').classList.toggle('off', !k.inst); $('karGuideNote').textContent = !k.inst ? 'Sube primero la pista sin voz.' : 'Sube la voz sola que te da Suno («Vocals»). Sonará bajita mientras ensayas con «Ver y oír», y podrás dejar partes en el karaoke, como lo hablado.'; $('karGuideNote').hidden = !!k.voc;
  $('karGo').disabled = busy || !k.inst || !lines; $('karKeep').disabled = busy || !k.inst; $('karPlay').disabled = busy || !k.inst; $('karSeek').disabled = busy || !k.inst || !!k.tap;
  $('karNeed').textContent = !k.inst ? 'Falta la pista sin voz.' : !lines ? 'Falta sincronizar la letra.' : '';
  document.querySelectorAll('#karThemes button').forEach(b => { const on = b.dataset.v === (k.image ? 'image' : set.theme); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  karSteps.sync(); karStyle.sync(); karTone.sync(); karClean.sync(); karClip.sync(); karPost.sync(); karRes.sync(); karBatch.sync(); cutSync(); karButtons();
}

// ── 3. Audio y video ──
// guide: volumen de la guía para esta vez (varios videos a la vez); sin él, lo que diga la canción.
async function karAudio(k, say, signal, guide) {
  if (guide !== undefined) k = Object.assign(Object.create(k), { out: null, set: { ...k.set, guide, guideRec: guide > 0 } });
  await karTuneUp(k, say, signal);
  // La guía es para ensayar: solo se graba si se pide.
  const tracks = karTracks(k).filter(([, v, id]) => v && (id !== 'voc' || k.set.guideRec)), key = tracks.map(([, v, id]) => id + v).join('/') + '/' + k.set.master + '/' + (k.set.tone || 0) + '/' + (k.set.clean || 0);
  if (k.out?.key === key) return k.out.buffer;
  let buffer = await karMix(tracks, k.inst.length);
  if (k.set.tone && !k.set.master) { // al cambiar el tono los picos crecen un poco: que no se recorten
    const all = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), top = all.reduce((m, d) => d.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
    if (top > 0.98) for (const d of all) for (let i = 0; i < d.length; i++) d[i] *= 0.98 / top;
  }
  if (k.set.master) {
    say('Masterizando el audio');
    let r = null;
    try { r = await masterJob('master', buffer, { genre: 'pop', reference: null, targetLufs: TARGET_LUFS.youtube, autoEq: 0.6, eq: [0, 0, 0, 0], comp: { amount: 0.35, ratio: 2 }, width: 1.05, sat: 0.1, limiter: true, ceiling: -1 }, pct => say('Masterizando el audio, ' + Math.round(pct) + '%'), signal); }
    catch (e) { if (!e?.stalled) throw e; console.error('Masterizar:', e); toast('⚠️ El navegador no pudo masterizar. El audio sale con su volumen original', 9000); k.out = { key: '', buffer }; return buffer; } // mejor sin masterizar que sin karaoke
    const out = getCtx().createBuffer(r.channels.length, r.channels[0].length, buffer.sampleRate);
    r.channels.forEach((c, i) => out.copyToChannel(c, i)); buffer = out;
  }
  k.out = { key, buffer };
  return buffer;
}
const karNew = fresh => ({ fresh, format: fresh() });
async function karFormat(M, buffer, { W, H }, { q, rate }) {
  const v = { width: W * q, height: H * q, bitrate: rate, frameRate: KAR.FPS }, a = { numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate };
  const ok = async (vc, ac, rate) => typeof VideoEncoder !== 'undefined' && await M.canEncodeVideo(vc, v) && await M.canEncodeAudio(ac, { ...a, bitrate: rate });
  if (await ok('avc', 'aac', 192e3)) return { ext: 'mp4', video: 'avc', audio: 'aac', rate: 192e3, ...karNew(() => new M.Mp4OutputFormat({ fastStart: q > 1 ? false : 'in-memory' })) };
  for (const vc of ['vp9', 'vp8']) if (await ok(vc, 'opus', 160e3)) return { ext: 'webm', video: vc, audio: 'opus', rate: 160e3, ...karNew(() => new M.WebMOutputFormat()) };
  throw new Error('Este navegador no puede crear videos. Abre ' + APP_NAME + ' en Chrome o Edge, en una computadora');
}
// buffers: uno o varios audios para la misma imagen. Se dibuja y se comprime una sola vez, y sale un video por audio.
// say(texto, parte hecha de 0 a 1)
// Un video grande no cabe en la memoria: se va guardando por trozos, que el navegador puede dejar en el disco.
function karSink(M) {
  const parts = [], late = []; let size = 0;
  const target = new M.StreamTarget(new WritableStream({ write({ data, position }) {
    if (position === size) { parts.push(new Blob([data])); size += data.length; }
    else if (position + data.length <= size) late.push([position, new Blob([data])]); // al final se corrigen unos pocos datos del principio
    else throw new Error('No se pudo guardar el video');
  } }), { chunked: true, chunkSize: 2 ** 23 });
  return { target, blob(type) { let b = new Blob(parts); for (const [at, x] of late) b = new Blob([b.slice(0, at), x, b.slice(at + x.size)]); return new Blob([b], { type }); } };
}
async function karRender(k, buffers, say, signal) {
  const [buffer] = buffers;
  if (!window.Mediabunny) await masterLoadScript('lib/mediabunny.min.js');
  const M = Mediabunny, shape = karShape(k), res = karRes.now(), { q, rate } = res, f = await karFormat(M, buffer, shape, res), { FPS } = KAR, total = buffer.duration;
  const c = document.createElement('canvas'); c.width = shape.W * q; c.height = shape.H * q;
  const look = { ...karLook(k), q }, start = look.clip ? look.clip[0] : 0; // de un tramo, buffer ya viene recortado
  const g = c.getContext('2d', { alpha: false }), scene = (await karFontReady(k.set), karScene(g, karClip.lines(k), look)), frames = Math.ceil((look.clip ? total : karEndAt(scene, total)) * FPS); g.scale(q, q);
  const queue = [], onEncodedPacket = (packet, meta) => { if (buffers.length > 1) queue.push([packet, meta]); };
  const outs = buffers.map((buf, i) => {
    const sink = q > 1 ? karSink(M) : null, out = new M.Output({ format: i ? f.fresh() : f.format, target: sink?.target || new M.BufferTarget() }), audio = new M.AudioBufferSource({ codec: f.audio, bitrate: f.rate });
    const video = i ? new M.EncodedVideoPacketSource(f.video) : new M.CanvasSource(c, { codec: f.video, bitrate: rate, keyFrameInterval: 2, onEncodedPacket });
    out.addVideoTrack(video, { frameRate: FPS }); out.addAudioTrack(audio); return { out, video, audio, buf, sink };
  });
  const [main, ...rest] = outs, share = async () => { while (queue.length) { const [packet, meta] = queue.shift(); for (const o of rest) await o.video.add(packet, meta); } };
  try {
    for (const o of outs) await o.out.start();
    const sr = buffer.sampleRate;
    for (let n = 0; n < frames; n++) {
      if (n % FPS === 0) { // audio y video avanzan juntos, de segundo en segundo
        signal.throwIfAborted();
        for (const { audio, buf } of outs) {
          const from = n / FPS * sr, len = Math.min(sr, buf.length - from); if (len <= 0) continue;
          const part = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
          for (let ch = 0; ch < buf.numberOfChannels; ch++) part.copyToChannel(buf.getChannelData(ch).subarray(from, from + len), ch);
          await audio.add(part);
        }
        await share();
        say('Creando el video, ' + Math.floor(n / frames * 100) + '%', n / frames);
        await new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); }); // deja responder a la página, también en segundo plano
      }
      karDraw(g, scene, start + n / FPS, total);
      await main.video.add(n / FPS, 1 / FPS);
    }
    say('Terminando el video', 1);
    await main.out.finalize(); await share();
    for (const o of rest) await o.out.finalize();
  } catch (e) { for (const o of outs) await o.out.cancel().catch(() => {}); throw e; }
  const type = 'video/' + f.ext, blobs = outs.map(o => o.sink ? o.sink.blob(type) : new Blob([o.out.target.buffer], { type }));
  karRes.learn(res, blobs[0].size, frames / FPS, f.rate);
  return { blobs, ext: f.ext };
}
const karFileName = (k, tags) => (k.set.title || k.song.name).replace(/[\\/:*?"<>|]/g, '_') + toneTag(k).replace(/\)$/, tags + karRes.tag() + ')');
function karMakeVideo() {
  const k = kar; slowNotice();
  return karWork('Preparando el audio', async (say, signal) => {
    const buffer = karClip.cut(k, await karAudio(k, say, signal)); signal.throwIfAborted();
    const { blobs: [blob], ext } = await karRender(k, [buffer], say, signal);
    const name = karFileName(k, karClip.tag(k)) + '.' + ext, a = $('karPlayer');
    if (a.src) URL.revokeObjectURL(a.src);
    a.src = URL.createObjectURL(blob); $('karVideo').hidden = false; karClip.frame(a, k); $('karSize').textContent = name + ' · ' + (blob.size / 1e6).toFixed(0) + ' MB';
    $('karDown').onclick = () => triggerDownload(blob, name);
    triggerDownload(blob, name); k.set.made = Date.now(); karSave();
    toast('🎬 Video descargado, listo para subir' + (karClip.short(k) ? '' : ' a YouTube'), 6000);
  });
}
// La descarga en la computadora y deja una copia en la Librería, una sola vez mientras no cambie el audio.
function karKeepTrack() {
  const k = kar; slowNotice();
  return karWork('Preparando la pista', async (say, signal) => {
    const buffer = await karAudio(k, say, signal), { song, out } = k, title = song.name + toneTag(k);
    signal.throwIfAborted(); say('Creando el archivo');
    const mp3 = out.mp3 ||= slowBrowser() ? null : await masterJob('mp3', buffer, null, pct => say('Creando el MP3, ' + Math.round(pct) + '%'), signal).then(p => new Blob(p, { type: 'audio/mpeg' })).catch(e => { console.warn('MP3:', e); return null; });
    signal.throwIfAborted();
    const name = title.replace(/[\\/:*?"<>|]/g, '_') + (mp3 ? '.mp3' : '.wav');
    triggerDownload(mp3 || await bufferToWAV(buffer), name);
    if (!S.songs.includes(out.fresh)) {
      const fresh = { id: Date.now(), name: title, genre: song.genre, orchStyle: song.orchStyle, bpm: song.bpm, key: toneKey(song.key, k.set.tone), artSeed: song.artSeed, ws: song.ws, prompt: '', lyrics: '',
        instrumental: true, source: 'karaoke', createdAt: new Date().toISOString(), buffer, duration: Math.round(buffer.duration), audioBlob: mp3 };
      addSong(fresh); out.fresh = fresh;
      if (await saveDB(fresh) !== 'ok') return toast('⚠️ «' + name + '» se descargó en tu computadora, pero no se pudo guardar la copia en la Librería', 9000);
    }
    toast('✅ «' + name + '» se descargó. Búscala en tu carpeta de Descargas', 6000);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.createElement('div');
  page.className = 'page'; page.id = 'page-karaoke';
  page.innerHTML = `
  <div class="sec-hdr"><div><div class="sec-title">Karaoke</div><div class="sec-sub">Quita la voz, sincroniza la letra y crea un video para YouTube</div></div><div class="seg" id="karMode" role="group" aria-label="Cuántas canciones"><button data-v="one">Una canción</button><button data-v="many">Varias canciones</button></div></div>
  ${lote.html}
  <div id="karOne">${lote.strip}
  <div id="karEmpty">
    <label class="card kar-drop" id="karDrop"><i class="fas fa-cloud-arrow-up"></i><b>Sube el ZIP de tu canción</b><span>Elígelo o arrástralo aquí. Te lo da Suno al separar la voz y ya trae todo el audio.<br>También puedes empezar con la canción en MP3 o WAV.</span><input type="file" id="karUp" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.zip,application/zip"></label>
    ${sunoGuide()}
    <div class="kar-how" aria-hidden="true">${karSteps.list.map(([, t, , how], i) => `<div><i>${i + 1}</i><span><b>${t}</b>${how}</span></div>`).join('')}</div>
    <div class="card kar-card" id="karPick"><label class="lbl" for="karSong">O elige una canción de tu Librería</label><select class="inp" id="karSong"></select></div>
    <div class="card kar-card" id="karHist" hidden><div class="kar-h"><b>Mis karaokes</b><span id="karHistN"></span></div><div id="karHistList"></div>
      <div class="opt-note"><span id="karCloud">Se guardan solos en este navegador.</span> «Copia» descarga un ZIP con todo, para guardarlo donde quieras.</div></div></div>
  <div id="karWork" hidden>
    <div class="kar-top"><button class="st-chip" id="karBack"><i class="fas fa-chevron-left"></i> Mis karaokes</button><b id="karName"></b><span id="karSongState"></span></div>
    ${karSteps.html}
    <div class="kar-grid"><div>
      <section data-step="audio"><div class="card kar-card"><div class="kar-h"><b>Pista sin voz</b><span id="karVoiceState"></span></div>
        <div class="ed-tools"><label class="st-up" id="karTrackBtn"><i class="fas fa-arrow-up-from-bracket"></i> <span id="karTrackTxt"></span><input type="file" id="karTrack" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.zip,application/zip"></label><button class="btn" id="karSplit"><i class="fas fa-microphone-slash"></i> No la tengo: quitar la voz</button></div>
        <div class="opt-note" id="karReady">Ya puedes seguir con la letra. Lo demás de este paso es opcional.</div>
        <div class="opt-note" id="karLong" hidden></div>
        <div class="opt-note" id="karSwapBox">¿Se oye la voz en lugar de la música? <button class="st-chip sm" id="karSwap">Intercambiar</button></div>
        <div class="opt-note" id="karVoiceNote">Sube el ZIP de pistas de Suno tal como se descarga, también el de Auto split con todos los instrumentos, o solo la pista sin voz. «Quitar la voz» la saca de la canción con tu saldo de ElevenLabs.</div></div>
        <details class="card kar-card kar-fold" id="karChoirBox"><summary>Segundas voces (coros) <small id="karChoirState"></small></summary>
          <div id="karChoirOn"><label class="vc-check"><input type="checkbox" id="karChoir"> <span>Que suenen en el karaoke</span></label>
            <div class="opt"><label class="opt-l" for="karChoirVol">Volumen</label><input type="range" class="tick" id="karChoirVol" min="0" max="150" step="5"><output class="opt-v" id="karChoirV"></output></div>
            <div class="ed-row"><span id="karChoirMove">Si no van a tiempo <button class="st-chip sm" id="karChoirEarly">Antes</button> <button class="st-chip sm" id="karChoirLate">Después</button></span><span class="st-sp"></span><button class="st-chip sm" id="karChoirSolo"><i class="fas fa-headphones"></i> Oír solas</button><button class="st-chip sm" id="karChoirDel">Quitar</button></div><div class="opt-note" id="karChoirFull">Estas segundas voces traen música. «Quitar la música» las deja limpias sin repetir el paso largo.</div>${choirPanel.html}</div>
          <label class="btn st-up" id="karChoirUpBtn"><i class="fas fa-arrow-up-from-bracket"></i> <span id="karChoirTxt"></span><input type="file" id="karChoirUp" multiple accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg"></label>
          <button class="btn" id="karChoirMvsep"><i class="fas fa-people-group"></i> <span id="karChoirMvsepTxt"></span></button>
          <button class="btn" id="karChoirFind"><i class="fas fa-wand-magic-sparkles"></i> <span id="karChoirFindTxt"></span></button>
          <div class="opt-note" id="karChoirNote">Lo mejor es el «Backing Vocals» de Auto split, en Suno: súbelo aquí, o sube arriba el ZIP con todas las pistas y se acomodan solas. Si Suno no te lo da, puedes sacarlas de la canción con MVSEP, aunque a veces se cuela música o voz.</div>
          <div class="opt-note">MVSEP recibe la canción completa. Según sus normas la borra en unos 2 días y los resultados en unos 4.</div></details>
        <details class="card kar-card kar-fold kar-guide" id="karGuideFold"><summary>Voz principal <small id="karGuideState"></small></summary>
        <div id="karGuideBox"><div class="opt"><label class="opt-l" for="karGuide">Guía para ensayar</label><input type="range" class="tick" id="karGuide" min="0" max="100" step="5"><output class="opt-v" id="karGuideV"></output></div>
          <label class="vc-check"><input type="checkbox" id="karGuideRec"> <span>Grabar también la guía en el video y en la pista guardada</span></label>${voicePanel.html}</div>
        <label class="btn st-up" id="karGuideBtn"><i class="fas fa-microphone"></i> <span id="karGuideTxt"></span><input type="file" id="karGuideUp" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg"></label>
        <div class="opt-note" id="karGuideNote"></div></details>
        <div class="card kar-card">${karClean.html}${karTone.html}
      <label class="vc-check"><input type="checkbox" id="karMaster"> <span>Masterizar: equilibra el tono y lo deja al volumen de YouTube</span></label></div></section>
      <section data-step="letra"><div class="card kar-card"><div class="kar-h"><b>Letra</b><span id="karLineState"></span></div>
        <div id="karSyncBox"><textarea class="inp textarea" id="karLyrics" rows="9" placeholder="Pega aquí la letra tal como se canta, un renglón por frase" aria-label="Letra"></textarea>
          <div class="opt-note" id="karStale" hidden>La letra cambió. Sincronízala otra vez para que el video la use.</div>
          <div class="ed-tools"><button class="btn-pri" id="karAuto"><i class="fas fa-wand-magic-sparkles"></i> Sincronizar sola</button><button class="btn" id="karHand"><i class="fas fa-hand-pointer"></i> Marcar a mano</button></div>
          <div class="opt-note">«Sincronizar sola» usa ElevenLabs y cuesta unos 2 centavos de dólar por canción. «Marcar a mano» es gratis.</div></div>
        <div id="karTap" hidden><div class="opt-note" id="karTapN"></div><div class="kar-now" id="karTapNow"></div><div class="kar-next" id="karTapNext"></div>
          <button class="btn-pri" id="karTapGo">Pulsa cuando empiece este renglón<small>o la barra espaciadora</small></button>
          <div class="ed-tools"><button class="btn" id="karTapBack"><i class="fas fa-rotate-left"></i> Repetir el anterior</button><button class="btn" id="karTapNo">Cancelar</button></div></div>
        <div id="karFix" hidden><div class="ed-row"><b>Corregir los tiempos</b><span class="st-sp"></span>Toda la letra <button class="st-chip sm" id="karEarly">Antes</button><button class="st-chip sm" id="karLate">Después</button></div><div id="karRows"></div></div></div></section>
      <section data-step="aspecto"><div class="card kar-card">
      <div class="two-col"><div><label class="lbl" for="karTitle">Título</label><input class="inp" id="karTitle" maxlength="80"></div><div><label class="lbl" for="karArtist">Artista</label><input class="inp" id="karArtist" maxlength="80"></div></div>
      <div class="lbl kar-bg">Fondo</div><div class="kar-themes" id="karThemes" role="group" aria-label="Fondo">${Object.entries(KAR.THEMES).map(([k, t]) => `<button class="st-chip sm" data-v="${k}"><i style="background:${t.bg[0]}"></i>${t.name}</button>`).join('')}<button class="st-chip sm" data-v="image">Mi imagen</button></div><input type="file" id="karImage" accept="image/*" hidden>
      ${karStyle.html}</div></section>
      <section data-step="video"><div class="card kar-card"><div class="kar-h"><b>Formato</b></div>
      ${karClip.html}
      ${karRes.html('karRes')}
      <div class="ed-tools kar-go"><button class="btn-pri" id="karGo"><i class="fas fa-film"></i> Crear el video</button><button class="btn" id="karThumbGo"><i class="fas fa-image"></i> Miniatura</button><button class="btn" id="karKeep"><i class="fas fa-download"></i> Descargar la pista (MP3)</button></div>
      <div class="opt-note" id="karNeed"></div>
      ${karBatch.html}
      <div id="karVideo" hidden><video id="karPlayer" controls playsinline></video><div class="ed-row"><span id="karSize"></span><span class="st-sp"></span><button class="st-chip sm" id="karDown"><i class="fas fa-download"></i> Descargar</button></div></div>
      ${karPost.html}</div></section>
      <button id="karNext"></button>
    </div>
    <div class="kar-side"><div class="card kar-card"><canvas id="karCanvas" width="${KAR.W}" height="${KAR.H}" role="img" aria-label="Vista previa del video"></canvas>
      <div class="kar-play"><button class="st-chip" id="karPlay"></button><input type="range" class="tick" id="karSeek" min="0" max="1000" value="0" aria-label="Posición"><span id="karTime"></span></div></div></div>
  </div></div></div>
  <div class="kar-bars">${lote.bar}<div class="kar-busy" id="karBusy" hidden><i class="fas fa-spinner fa-spin"></i><span id="karMsg" role="status"></span><button class="btn" id="karStop">Cancelar</button></div></div>`;
  $('page-master').after(page);
  const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
  on('karSong', 'change', e => { const s = songById(+e.target.value); if (s) openKaraoke(s); });
  on('karBack', 'click', () => { if (kar?.tap) karTapEnd(); karStop(); karFlush(); kar = null; karSync(); karSteps.top(); });
  for (const ev of ['dragover', 'dragleave', 'drop']) on('karDrop', ev, e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); $('karDrop').classList.toggle('over', ev === 'dragover'); if (ev === 'drop') { $('karUp').files = e.dataTransfer.files; $('karUp').dispatchEvent(new Event('change')); } });
  on('karUp', 'change', async e => { const files = [...e.target.files], zip = files.find(karIsZip); if (zip && await karIsBackup(zip)) { e.target.value = ''; return karRestore(zip); } if (zip || files.length > 1) { e.target.value = ''; return karFromZip(zip ? [zip] : files); } const had = new Set(S.songs); await uploadAudio(e.target); const s = S.songs.find(x => !had.has(x)); if (s) openKaraoke(s); });
  on('karSplit', 'click', karRemoveVoice); on('karTrack', 'change', e => karUploadTrack(e.target)); on('karSwap', 'click', karSwap);
  on('karAuto', 'click', karAuto); on('karHand', 'click', karTapStart);
  on('karTapGo', 'pointerdown', e => { e.preventDefault(); $('karTapGo').focus(); karTapHit(); });
  on('karTapBack', 'click', karTapBack); on('karTapNo', 'click', karTapEnd);
  document.addEventListener('keydown', e => { // en todo el panel: el foco puede estar en otro botón
    if (!kar?.tap || e.code !== 'Space' || !$('page-karaoke').classList.contains('active')) return;
    e.preventDefault(); if (!e.repeat) karTapHit();
  });
  document.addEventListener('keyup', e => { if (kar?.tap && e.code === 'Space') e.preventDefault(); }); // que no pulse además el botón enfocado
  on('karLyrics', 'input', e => { kar.set.lyrics = e.target.value; karSave(); karSync(); });
  for (const [id, k] of [['karTitle', 'title'], ['karArtist', 'artist']]) on(id, 'input', e => { kar.set[k] = e.target.value.trim(); if (k === 'title') $('karName').textContent = kar.set.title || kar.song.name; if (k === 'artist') store.set('pr_kar_artist', kar.set.artist); karSave(); karRefresh(); });
  on('karEarly', 'click', () => karSetLines(karShift(kar.set.lines, -0.1))); on('karLate', 'click', () => karSetLines(karShift(kar.set.lines, 0.1)));
  const row = e => +e.target.closest('.kar-row')?.dataset.i;
  on('karRows', 'click', e => { const b = e.target.closest('button'); if (b) { const i = row(e), act = b.dataset.k; karRowAct(i, act); if (act !== 'play') $('karRows').children[i]?.querySelector(`[data-k="${act}"]`)?.focus({ preventScroll: true }); } });
  on('karRows', 'change', e => karRowAct(row(e), e.target.dataset.k, e.target.value));
  on('karHistList', 'click', e => { const b = e.target.closest('button'), s = b && songById(+b.closest('.kar-hist').dataset.id); if (s) b.dataset.k === 'open' ? openKaraoke(s) : karBackup(s); });
  on('karPlay', 'click', karPlay);
  on('karSeek', 'input', e => { const go = !!kar.src; karStop(); kar.at = e.target.value / 1000 * karTotal(); if (go) karPlay(); else karPaint(); });
  on('karThemes', 'click', async e => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    if (v === 'image') return $('karImage').click();
    karStyle.set({ theme: v, sung: '' }); if (kar.image) { kar.image = null; karPut(kar.song.id + '/fondo'); }
    karSave(); karSync(); karRefresh();
  });
  on('karImage', 'change', async e => {
    const f = e.target.files[0], k = kar; e.target.value = ''; if (!f) return;
    try { k.image = await createImageBitmap(f); karPut(k.song.id + '/fondo', f); karSave(); } catch (err) { toast('⚠️ No se pudo leer la imagen. Prueba con JPG o PNG'); }
    if (kar === k) { karSync(); karRefresh(); }
  });
  on('karGuideUp', 'change', e => karUploadGuide(e.target)); on('karGuideRec', 'change', e => { kar.set.guideRec = e.target.checked; karSave(); karSync(); });
  on('karGuide', 'input', e => { kar.set.guide = e.target.value / 100; karLevels(); karSave(); karSync(); });
  choirPanel.start(); voicePanel.start(); karSteps.start(); karStyle.start(); karTone.start(); karClean.start(); karClip.start(); karPost.start(); karRes.start(); karBatch.start(); lote.start();
  on('karChoirFind', 'click', karFindChoir);
  on('karChoirMvsep', 'click', karMvsepChoir);
  on('karChoirSolo', 'click', () => { const k = kar, was = k.solo === 'cor'; karStop(); if (!was) { k.solo = 'cor'; karPlay(); } });
  on('karChoirUp', 'change', e => karUploadChoir(e.target));
  on('karChoir', 'change', e => { kar.set.choir = e.target.checked; karLevels(); karSave(); karSync(); });
  on('karChoirVol', 'input', e => { kar.set.choirVol = e.target.value / 100; karLevels(); karSave(); karSync(); });
  on('karChoirEarly', 'click', () => karMoveChoir(0.05)); on('karChoirLate', 'click', () => karMoveChoir(-0.05)); on('karChoirDel', 'click', karDropChoir);
  on('karMaster', 'change', e => { kar.set.master = e.target.checked; karSave(); });
  on('karGo', 'click', karMakeVideo); on('karKeep', 'click', karKeepTrack);
  on('karStop', 'click', () => { if (kar?.busy) kar.busy.abort(); else if (kar) { kar.err = ''; karSync(); } });
  // Al cambiar de pantalla se para el sonido; los trabajos siguen.
  document.addEventListener('click', e => { if (e.target.closest('.nav-item') && kar) { if (kar.tap) karTapEnd(); karStop(); } });
  addEventListener('beforeunload', e => { karFlush(); if (kar?.busy) e.preventDefault(); });
});
