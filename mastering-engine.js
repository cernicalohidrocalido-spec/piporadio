/**
 * PipoRadio — Motor de masterización
 *
 * DSP puro, sin dependencias. El mismo archivo sirve de tres formas:
 *   - <script src>        → window.PipoMaster
 *   - new Worker(src)     → procesa en segundo plano (ver el final del archivo)
 *   - require() en Node   → pruebas (tests/mastering.test.js)
 *
 * Cadena: pasa-altos → EQ automática por género + EQ manual → compresor de
 * 3 bandas → imagen estéreo (M/S) → saturación → volumen → limitador true peak.
 *
 * Medición según ITU-R BS.1770 (LUFS con compuertas, true peak 4x) y EBU 3342 (LRA).
 */
(function (root) {
'use strict';

const dB = x => 20 * Math.log10(Math.max(x, 1e-10));
const lin = d => Math.pow(10, d / 20);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ── Filtros biquad ──────────────────────────────────────────

/** Coeficientes [b0,b1,b2,a1,a2] (fórmulas de R. Bristow-Johnson). */
function biquad(type, sr, f, Q, gain) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.49) / sr;
  const c = Math.cos(w), al = Math.sin(w) / (2 * Q);
  const A = Math.pow(10, (gain || 0) / 40), s = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lp': b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'hp': b1 = -(1 + c); b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'ap': b0 = 1 - al; b1 = -2 * c; b2 = 1 + al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; break;
    case 'lowshelf':
      b0 = A * ((A + 1) - (A - 1) * c + s); b1 = 2 * A * ((A - 1) - (A + 1) * c); b2 = A * ((A + 1) - (A - 1) * c - s);
      a0 = (A + 1) + (A - 1) * c + s; a1 = -2 * ((A - 1) + (A + 1) * c); a2 = (A + 1) + (A - 1) * c - s; break;
    case 'highshelf':
      b0 = A * ((A + 1) + (A - 1) * c + s); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - s);
      a0 = (A + 1) - (A - 1) * c + s; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - s; break;
    default: throw new Error('Filtro desconocido: ' + type);
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function runBiquad(x, k, out) {
  const [b0, b1, b2, a1, a2] = k;
  out = out || x;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y + 1e-25; // inaudible: en silencio evita números tan pequeños que frenan al procesador
    out[i] = y;
  }
  return out;
}

/** Ganancia en dB de un biquad a la frecuencia f. */
function responseDb(k, sr, f) {
  const w = 2 * Math.PI * f / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = k[0] + k[1] * c1 + k[2] * c2, ni = k[1] * s1 + k[2] * s2;
  const dr = 1 + k[3] * c1 + k[4] * c2, di = k[3] * s1 + k[4] * s2;
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

// ── Medición ────────────────────────────────────────────────

/** Los dos filtros de la ponderación K. */
function kFilters(sr) {
  // Coeficientes de BS.1770 recalculados para cualquier frecuencia de muestreo.
  const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  const K = Math.tan(Math.PI * f0 / sr), Vh = lin(G), Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0,
                 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  const f1 = 38.13547087602444, Q1 = 0.5003270373238773, K1 = Math.tan(Math.PI * f1 / sr);
  const d = 1 + K1 / Q1 + K1 * K1;
  const hp = [1, -2, 1, 2 * (K1 * K1 - 1) / d, (1 - K1 / Q1 + K1 * K1) / d];
  return [shelf, hp];
}

/** Potencia, muestra a muestra, sumando canales ya ponderados. */
function powerOf(chs) {
  const n = chs[0].length, p = new Float32Array(n);
  // Un archivo mono suena por los dos altavoces: cuenta como dos canales iguales.
  const weight = chs.length === 1 ? 2 : 1;
  for (const t of chs) for (let i = 0; i < n; i++) p[i] += weight * t[i] * t[i];
  return p;
}
const kPower = (chs, sr) => powerOf(JS.iir(chs, [kFilters(sr)])[0]);

/** LUFS integrado y LRA a partir de la potencia K; gain (opcional) es una curva de ganancia. */
function loudnessFromPower(p, sr, gain) {
  const hop = Math.round(sr * 0.1), sums = [];
  for (let s = 0; s + hop <= p.length; s += hop) {
    let e = 0;
    if (gain) for (let i = s; i < s + hop; i++) e += p[i] * gain[i] * gain[i];
    else for (let i = s; i < s + hop; i++) e += p[i];
    sums.push(e / hop);
  }
  const toL = e => -0.691 + 10 * Math.log10(Math.max(e, 1e-12));
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const windows = len => {
    const r = [];
    for (let i = 0; i + len <= sums.length; i++) { let e = 0; for (let j = 0; j < len; j++) e += sums[i + j]; r.push(e / len); }
    return r;
  };
  const gated = (blocks, rel) => {
    const a = blocks.filter(e => toL(e) > -70);
    if (!a.length) return [];
    const thr = toL(mean(a)) + rel;
    return a.filter(e => toL(e) > thr);
  };
  const m = gated(windows(4), -10), st = gated(windows(30), -20).map(toL).sort((a, b) => a - b);
  const q = f => st[Math.round((st.length - 1) * f)];
  return { lufs: m.length ? toL(mean(m)) : -70, lra: st.length > 1 ? q(0.95) - q(0.10) : 0 };
}

// Interpolador 4x (24 coeficientes por fase, sinc con ventana de Kaiser).
const TP_TAPS = 24;
const TP_PHASES = [1, 2, 3].map(ph => {
  const bessel = x => { let s = 1, t = 1; for (let k = 1; k < 25; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
  const h = new Float64Array(TP_TAPS), half = TP_TAPS / 2;
  let sum = 0;
  for (let i = 0; i < TP_TAPS; i++) {
    const t = (i - half + 1) - ph / 4, r = t / half;
    h[i] = Math.sin(Math.PI * t) / (Math.PI * t) * bessel(5 * Math.sqrt(Math.max(0, 1 - r * r))) / bessel(5);
    sum += h[i];
  }
  return h.map(v => v / sum);
});

/** Pico real (entre muestras) alrededor de cada muestra, máximo entre canales. */
function peakEnvelope(chs) {
  const n = chs[0].length, env = new Float32Array(n), pad = TP_TAPS / 2;
  for (const x of chs) {
    for (let i = 0; i < n; i++) {
      let m = Math.abs(x[i]);
      if (i >= pad && i < n - pad) {
        for (let p = 0; p < 3; p++) {
          const h = TP_PHASES[p], o = i - pad + 1;
          let y = 0;
          for (let j = 0; j < TP_TAPS; j++) y += h[j] * x[o + j];
          if (y < 0) y = -y;
          if (y > m) m = y;
        }
      }
      if (m > env[i]) env[i] = m;
      // El pico interpolado cae entre i e i+1: protege a las dos muestras.
      if (i + 1 < n && m > env[i + 1]) env[i + 1] = m;
    }
  }
  return env;
}

/** Pico real de todo el audio. Solo interpola donde el resultado podría superar lo ya encontrado. */
const TP_BOUND = Math.max(...TP_PHASES.map(h => h.reduce((s, v) => s + Math.abs(v), 0)));
function truePeakOf(chs) {
  const B = 64, pad = TP_TAPS / 2; let top = 0;
  for (const x of chs) { const m = maxAbs(x, 0, x.length); if (m > top) top = m; }
  for (const x of chs) for (let s = pad; s < x.length - pad; s += B) {
    const end = Math.min(s + B, x.length - pad);
    if (maxAbs(x, s - pad, end + pad) * TP_BOUND <= top) continue;
    for (let i = s; i < end; i++) for (const h of TP_PHASES) {
      const o = i - pad + 1; let y = 0;
      for (let j = 0; j < TP_TAPS; j++) y += h[j] * x[o + j];
      if (y < 0) y = -y;
      if (y > top) top = y;
    }
  }
  return top;
}
const maxAbs = (x, a, b) => { let m = 0; for (let i = a; i < b; i++) { const v = x[i]; if (v > m) m = v; else if (-v > m) m = -v; } return m; };

const maxOf = a => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

const WAVES = new Map();
function waves(n) { // cosenos y senos de una FFT, una sola vez por tamaño
  if (!WAVES.has(n)) WAVES.set(n, [Math.cos, Math.sin].map(f => Float64Array.from({ length: n / 2 }, (_, k) => f(-2 * Math.PI * k / n))));
  return WAVES.get(n);
}
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const [C, S] = waves(n);
  for (let len = 2; len <= n; len <<= 1) {
    const d = n / len, h = len >> 1;
    for (let k = 0; k < h; k++) {
      const c = C[k * d], s = S[k * d];
      for (let i = k; i < n; i += len) {
        const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
        re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
      }
    }
  }
}

const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/** Energía media por octava (dB) en las partes fuertes de la canción. */
function octaveSpectrum(chs, sr) {
  const N = 8192, n = chs[0].length, frames = [];
  const count = Math.min(300, Math.max(1, Math.floor(n / N)));
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  for (let f = 0; f < count; f++) {
    const s = count > 1 ? Math.floor((n - N) * f / (count - 1)) : 0;
    // Izquierdo en la parte real y derecho en la imaginaria: una sola FFT da la energía de ambos.
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) { re[i] = (chs[0][s + i] || 0) * win[i]; if (chs[1]) im[i] = (chs[1][s + i] || 0) * win[i]; }
    fft(re, im);
    const e = BANDS.map(c => {
      const a = Math.max(1, Math.ceil(c / Math.SQRT2 * N / sr)), b = Math.min(N / 2 - 1, Math.floor(c * Math.SQRT2 * N / sr));
      let t = 0;
      for (let k = a; k <= b; k++) t += re[k] * re[k] + im[k] * im[k] + re[N - k] * re[N - k] + im[N - k] * im[N - k];
      return t;
    });
    frames.push({ e, t: e.reduce((x, y) => x + y, 0) });
  }
  const top = Math.max(...frames.map(f => f.t)), loud = frames.filter(f => f.t > top * 0.01);
  return BANDS.map((_, i) => 10 * Math.log10(loud.reduce((s, f) => s + f.e[i], 0) / loud.length + 1e-12));
}

/** Tempo por autocorrelación de los ataques. null si no hay un pulso claro. */
function estimateTempo(chs, sr) {
  const hop = Math.round(sr * 0.01), n = Math.min(chs[0].length, sr * 90), on = [];
  let prev = null;
  for (let s = 0; s + hop <= n; s += hop) {
    let e = 0;
    for (const x of chs) for (let i = s; i < s + hop; i++) e += x[i] * x[i];
    const l = Math.log(e / hop + 1e-7);
    if (prev !== null) on.push(Math.max(0, l - prev));
    prev = l;
  }
  if (on.length < 500) return null;
  const mean = on.reduce((a, b) => a + b, 0) / on.length, o = on.map(v => v - mean);
  const ac = lag => { let s = 0; for (let i = lag; i < o.length; i++) s += o[i] * o[i - lag]; return s / (o.length - lag); };
  const zero = ac(0);
  const score = [];
  for (let lag = 30; lag <= 100; lag++) {
    const oct = Math.log2(6000 / lag / 110);
    score[lag] = (ac(lag) + 0.5 * ac(2 * lag)) * Math.exp(-0.5 * (oct / 0.7) ** 2);
  }
  let best = 31;
  for (let lag = 31; lag < 100; lag++) if (score[lag] > score[best]) best = lag;
  if (!(zero > 0) || ac(best) / zero < 0.08) return null;
  // Afinar mirando 4 pulsos más adelante (4 veces más resolución).
  let fine = 4 * best, top = -Infinity;
  for (let l = 4 * best - 3; l <= 4 * best + 3; l++) { const v = ac(l); if (v > top) { top = v; fine = l; } }
  return Math.round(24000 / fine);
}

function* analyzing(chs, sr) {
  const { lufs, lra } = loudnessFromPower(powerOf((yield ['iir', chs, [kFilters(sr)]])[0]), sr);
  const tp = dB(yield ['peak', chs]);
  let clipped = 0, ll = 0, rr = 0, lr = 0;
  for (const x of chs) {
    let run = 0;
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i]) >= 0.999) { if (++run === 3) clipped++; } else run = 0;
    }
  }
  if (chs[1]) {
    const [l, r] = chs;
    for (let i = 0; i < l.length; i++) { ll += l[i] * l[i]; rr += r[i] * r[i]; lr += l[i] * r[i]; }
  }
  const corr = ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1;
  return { lufs, lra, truePeak: tp, plr: tp - lufs, clipped, corr };
}

const analyze = (chs, sr) => runHere(analyzing(chs, sr));

// ── EQ automática ───────────────────────────────────────────

// Curva de referencia por octava. Entre 100 Hz y 4 kHz sigue la caída media de
// unos 5 dB/octava (≈ -2 dB por octava en energía) medida en grabaciones
// comerciales por Pestana, Ma y Reiss (AES 135, 2013). Los extremos y los
// ajustes por género son criterio propio y se mantienen pequeños a propósito.
const TARGET_CURVE = [-9, 0, 0, -2, -4, -6, -8, -10.5, -14.5, -21];
const GENRE_TILT = {
  general:    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  grupero:    [-1, 0, 1, .5, 0, 0, .5, 0, 0, 0],
  banda:      [-2, -1, 1, .5, 0, .5, .5, 0, 0, 0],
  ranchera:   [-4, -3, 0, .5, .5, .5, 0, 0, 0, 0],
  cumbia:     [0, 1, 1, 0, 0, 0, 0, .5, .5, 0],
  pop:        [0, .5, 0, 0, 0, 0, .5, .5, 1, 1],
  rock:       [-2, -1, .5, 0, 0, .5, 1, .5, 0, 0],
  electronic: [3, 2.5, 1, 0, -.5, 0, 0, .5, 1, 1],
  jazz:       [-4, -2.5, 0, .5, .5, 0, -1, -2, -2, -2],
  lofi:       [0, 1, 1, .5, 0, 0, -1, -2.5, -4, -5],
};

const genreCurve = genre => TARGET_CURVE.map((v, i) => v + (GENRE_TILT[genre] || GENRE_TILT.general)[i]);

/** Diferencia media de tono (dB) entre dos curvas, de 63 Hz a 8 kHz y sin contar el volumen. */
function toneDistance(a, b) {
  const d = a.slice(1, 9).map((v, i) => v - b[i + 1]), m = d.reduce((x, y) => x + y, 0) / d.length;
  return d.reduce((s, v) => s + Math.abs(v - m), 0) / d.length;
}

const GENRE_LIMITS = { dead: 1.5, max: 4, sub: 0, air: 2 };      // curva general: con prudencia
const REFERENCE_LIMITS = { dead: 0.5, max: 6, sub: 2, air: 4 };  // canción elegida: seguirla más de cerca

/** Ganancia correctora por octava hacia una curva: solo desviaciones claras, suaves y con tope. */
function autoEq(chs, sr, curve, amount, lim) {
  const spec = octaveSpectrum(chs, sr), diff = spec.map((v, i) => curve[i] - v);
  const mid = diff.slice(1, 9), ref = mid.reduce((a, b) => a + b, 0) / mid.length;
  const want = diff.map((d, i) => {
    d -= ref;
    if (d > 24) return 0;                                   // banda vacía (p. ej. MP3 recortado): no subir ruido
    const g = Math.sign(d) * Math.max(0, Math.abs(d) - lim.dead) * amount;
    return clamp(g, -lim.max, i === 0 ? lim.sub : i === 9 ? lim.air : lim.max);
  });
  // Los filtros vecinos se solapan: ajustar hasta que la suma dé lo pedido.
  const usable = BANDS.map(f => f < sr * 0.45), g = want.map((v, i) => usable[i] ? v : 0);
  const mk = (i, v) => biquad('peak', sr, BANDS[i], 1.1, v);
  for (let it = 0; it < 8; it++) {
    const f = g.map((v, i) => mk(i, v));
    const got = BANDS.map(c => usable[BANDS.indexOf(c)] ? f.reduce((s, k) => s + responseDb(k, sr, c), 0) : 0);
    for (let i = 0; i < g.length; i++) if (usable[i]) g[i] = clamp(g[i] + 0.6 * (want[i] - got[i]), -lim.max - 2, lim.max + 2);
  }
  return { want, filters: g.map((v, i) => Math.abs(v) > 0.1 ? mk(i, v) : null).filter(Boolean) };
}

// ── Compresor multibanda ────────────────────────────────────

const XOVER = [150, 3500];
const BAND_TIMING = [[0.030, 0.200], [0.015, 0.150], [0.006, 0.090]];

/** Divide en 3 bandas Linkwitz-Riley de 4.º orden que suman plano: los filtros de cada una. */
function bandFilters(sr) {
  const k = (type, f) => biquad(type, sr, f, Math.SQRT1_2), two = (type, f) => [k(type, f), k(type, f)];
  return [[...two('lp', XOVER[0]), k('ap', XOVER[1])], [...two('hp', XOVER[0]), ...two('lp', XOVER[1])], [...two('hp', XOVER[0]), ...two('hp', XOVER[1])]];
}

/** Comprime una banda (mismo ajuste en ambos canales) conservando su energía total. */
function compressBand(chs, sr, amount, ratio, [atk, rel]) {
  const HOP = 16, n = chs[0].length, m = Math.ceil(n / HOP), lev = new Float32Array(m);
  const ca = Math.exp(-HOP / (atk * sr)), cr = Math.exp(-HOP / (rel * sr));
  let env = 0;
  for (let b = 0; b < m; b++) {
    let e = 0;
    const end = Math.min(n, (b + 1) * HOP);
    for (const x of chs) for (let i = b * HOP; i < end; i++) e += x[i] * x[i];
    e /= HOP * chs.length;
    const c = e > env ? ca : cr;
    env = c * env + (1 - c) * e;
    lev[b] = 10 * Math.log10(env + 1e-12);
  }
  // El umbral se coloca según el nivel de la propia banda, no en un valor fijo.
  const sorted = Float32Array.from(lev).sort(), p90 = sorted[Math.floor(m * 0.9)];
  if (p90 < -75) return 0;
  const thr = p90 - (1 + 10 * amount), slope = 1 - 1 / ratio, KNEE = 6;
  const g = new Float32Array(m + 1);
  let inE = 0, outE = 0, grSum = 0, grN = 0;
  for (let b = 0; b < m; b++) {
    const o = lev[b] - thr;
    const gr = o <= -KNEE / 2 ? 0 : o >= KNEE / 2 ? slope * o : slope * (o + KNEE / 2) ** 2 / (2 * KNEE);
    g[b] = lin(-gr);
    const e = Math.pow(10, lev[b] / 10);
    inE += e; outE += e * g[b] * g[b];
    if (o > -12) { grSum += gr; grN++; }
  }
  g[m] = g[m - 1];
  const makeup = Math.sqrt(inE / Math.max(outE, 1e-20));
  for (const x of chs) for (let b = 0; b < m; b++) {
    const end = Math.min(n, (b + 1) * HOP), d = (g[b + 1] - g[b]) / HOP;
    for (let i = b * HOP, v = g[b]; i < end; i++, v += d) x[i] *= v * makeup;
  }
  return grN ? grSum / grN : 0;
}

function* multiband(chs, sr, amount, ratio) {
  const bands = yield ['iir', chs, bandFilters(sr)];
  const gr = bands.map((b, i) => compressBand(b, sr, amount, ratio, BAND_TIMING[i]));
  chs.forEach((x, c) => { const [l, m, h] = bands.map(b => b[c]); for (let i = 0; i < x.length; i++) x[i] = l[i] + m[i] + h[i]; });
  return gr;
}

// ── Imagen estéreo y saturación ─────────────────────────────

/** Ancho M/S; los graves (<110 Hz) quedan al centro para no perder fuerza en mono. */
function* stereoImage(chs, sr, width) {
  const [l, r] = chs, n = l.length, s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = (l[i] - r[i]) / 2;
  const hp = (yield ['iir', [s], [[biquad('hp', sr, 110, Math.SQRT1_2)]]])[0][0];
  for (let i = 0; i < n; i++) { const m = (l[i] + r[i]) / 2, v = hp[i] * width; l[i] = m + v; r[i] = m - v; }
}

// Filtro de media banda del oversampling a 2x (solo coeficientes impares).
const HALF_BAND = (() => {
  const H = 31, h = []; let sum = 0;
  for (let k = 1; k <= H; k += 2) {
    const w = 0.42 + 0.5 * Math.cos(Math.PI * k / (H + 1)) + 0.08 * Math.cos(2 * Math.PI * k / (H + 1));
    const v = Math.sin(Math.PI * k / 2) / (Math.PI * k / 2) * w;
    h.push(v); sum += 2 * v;
  }
  return h.map(v => v / sum);
})();

/** Saturación suave (tanh) a 2x para que los armónicos no se plieguen. */
function saturate(x, drive) {
  const h = HALF_BAND, n = x.length, T = h.length, half = new Float32Array(n), sh = v => Math.tanh(drive * v) / drive;
  for (let i = 0; i < n; i++) {                              // muestra intermedia i + 1/2
    let y = 0;
    for (let j = 0; j < T; j++) y += h[j] * ((i - j >= 0 ? x[i - j] : 0) + (i + 1 + j < n ? x[i + 1 + j] : 0));
    half[i] = sh(y);
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {                              // filtrar y volver a 1x
    let y = 0;
    for (let j = 0; j < T; j++) y += h[j] * ((i + j < n ? half[i + j] : 0) + (i - 1 - j >= 0 ? half[i - 1 - j] : 0));
    out[i] = 0.5 * (sh(x[i]) + y);
  }
  return out;
}

// ── Limitador true peak con anticipación ────────────────────

/**
 * Curva de ganancia para que env*gain no pase de ceil. El mínimo anticipado más
 * la media móvil garantizan que la ganancia ya haya bajado cuando llega el pico.
 */
function limiterCurve(env, sr, gain, ceil, out) {
  const n = env.length, L = Math.max(8, Math.round(sr * 0.004)), rel = 1 - Math.exp(-1 / (0.12 * sr));
  const q = new Int32Array(L + 2), Q = q.length, hist = new Float32Array(L + 1).fill(1);
  const need = i => { const p = env[i] * gain; return p > ceil ? ceil / p : 1; };
  let head = 0, size = 0, g = 1, sum = L + 1;
  const push = i => {
    const v = need(i);
    while (size && need(q[(head + size - 1) % Q]) >= v) size--;
    q[(head + size++) % Q] = i;
  };
  for (let i = 0; i < Math.min(L, n); i++) push(i);
  for (let i = 0; i < n; i++) {
    if (i + L < n) push(i + L);
    while (size && q[head] < i) { head = (head + 1) % Q; size--; }
    const t = need(q[head]);
    g = t < g ? t : Math.min(t, g + (1 - g) * rel);
    const k = i % (L + 1);
    sum += g - hist[k]; hist[k] = g;
    out[i] = Math.min(1, sum / (L + 1));
  }
  return out;
}

/** dB de limitación que se superan solo el 5 % del tiempo (bloques de 10 ms). */
function heavyReduction(curve, sr) {
  const H = Math.round(sr * 0.01), b = [];
  for (let s = 0; s + H <= curve.length; s += H) { let m = 0; for (let i = s; i < s + H; i++) m += curve[i]; b.push(m / H); }
  b.sort((x, y) => x - y);
  return b.length ? -dB(b[Math.floor(b.length * 0.05)]) : 0;
}

const MAX_REDUCTION = 6; // dB; más allá el limitador se oye (bombeo y distorsión)

/** Máximo (o media) de cada bloque de B muestras: para buscar el volumen sin recorrer la canción entera cada vez. */
function byBlocks(a, B, top) {
  const out = new Float32Array(Math.ceil(a.length / B));
  for (let b = 0; b < out.length; b++) {
    const end = Math.min(a.length, (b + 1) * B); let v = 0;
    if (top) { for (let i = b * B; i < end; i++) if (a[i] > v) v = a[i]; } else { for (let i = b * B; i < end; i++) v += a[i]; v /= B; }
    out[b] = v;
  }
  return out;
}

// ── Cálculos pesados, aparte ────────────────────────────────

// El proceso pide cada cálculo pesado con «yield [qué, canales, ajuste]». Aquí se resuelven en JavaScript; en la
// página los hace el motor de audio del navegador (masterNative, en index.html), mucho más rápido: hay navegadores
// que frenan el JavaScript (Edge con «seguridad mejorada») y entonces una canción tardaba varios minutos.
//   iir: cada lista de filtros, en cadena → [lista][canal]    sat: saturación → [canal]
//   env: pico real alrededor de cada muestra                 peak: pico real de todo
const JS = {
  iir: (chs, lists) => lists.map(list => chs.map(x => list.reduce((y, k) => runBiquad(y, k, y === x ? new Float32Array(x.length) : y), x))),
  sat: (chs, drive) => chs.map(x => saturate(x, drive)),
  env: chs => peakEnvelope(chs),
  peak: chs => truePeakOf(chs),
};
function runHere(steps) {
  let r = steps.next();
  while (!r.done) { const [what, chs, arg] = r.value; r = steps.next(JS[what](chs, arg)); }
  return r.value;
}

// Lo mismo, en lo que el navegador sabe hacer solo: filtros, convoluciones y una curva.
const PEAK_FIR = TP_PHASES.map(h => Float32Array.from(h).reverse()), SAT_FIR = Float32Array.from([...[...HALF_BAND].reverse(), ...HALF_BAND]), SAT_MAX = 4;
const asNative = {
  iir: (chs, lists) => ({ chs, lists }),
  env: chs => ({ chs, firs: PEAK_FIR, late: TP_TAPS / 2 }),
  sat: (chs, drive) => ({ chs, sat: { fir: SAT_FIR, max: SAT_MAX, curve: Float32Array.from({ length: 65537 }, (_, i) => Math.tanh(drive * SAT_MAX * (i / 32768 - 1)) / drive) }, late: 31 }),
};
asNative.peak = asNative.env;
const fromNative = {
  iir: (chs, got) => got,
  sat: (chs, got) => got[0],
  env(chs, got) {
    const n = chs[0].length, env = new Float32Array(n), pad = TP_TAPS / 2;
    for (let c = 0; c < chs.length; c++) {
      const x = chs[c], [a, b, d] = got.map(g => g[c]);
      for (let i = 0; i < n; i++) {
        let m = Math.abs(x[i]);
        if (i >= pad && i < n - pad) m = Math.max(m, Math.abs(a[i]), Math.abs(b[i]), Math.abs(d[i]));
        if (m > env[i]) env[i] = m;
        if (i + 1 < n && m > env[i + 1]) env[i + 1] = m;
      }
    }
    return env;
  },
  peak: (chs, got) => Math.max(...chs.map(x => maxAbs(x, 0, x.length)), ...got.flat().map(x => maxAbs(x, TP_TAPS / 2, x.length - TP_TAPS / 2))),
};
/** native({chs, ...}) → promesa con [grupo][canal]. Si falla una vez, se sigue todo en JavaScript. */
async function runWith(steps, native) {
  let r = steps.next();
  while (!r.done) {
    const [what, chs, arg] = r.value; let got = null;
    if (native) { try { got = fromNative[what](chs, await native(asNative[what](chs, arg))); } catch (e) { native = null; } }
    r = steps.next(got ?? JS[what](chs, arg));
  }
  return r.value;
}

// ── Proceso completo ────────────────────────────────────────

/**
 * @param {Float32Array[]} input canales (no se modifican)
 * @param {object} o genre, targetLufs, ceiling (dBTP), limiter, autoEq 0..1,
 *   eq [sub, graves, medios, aire] dB o null, comp {amount 0..1, ratio} o null,
 *   width (1 = igual) o null, sat 0..1,
 *   reference {spec} (opcional): curva por octava de una canción a imitar; sustituye a la del género
 */
function* mastering(input, sr, o, progress) {
  const say = progress || (() => {});
  let chs = input.slice(0, 2).map(x => x.slice());
  say(5, 'Midiendo la canción original...');
  const before = yield* analyzing(chs, sr);
  if (before.lufs <= -69) throw new Error('El archivo está en silencio o es demasiado corto');

  say(20, 'Equilibrando el tono...');
  // Nivel de trabajo fijo: el resultado no depende de lo fuerte que venga el archivo.
  const pre = lin(-18 - before.lufs);
  for (const x of chs) for (let i = 0; i < x.length; i++) x[i] *= pre;
  const filters = [biquad('hp', sr, 25, Math.SQRT1_2)];
  let tone = null;
  const specBefore = o.reference ? octaveSpectrum(chs, sr) : null;
  if (o.reference || o.autoEq > 0) {
    const a = o.reference ? autoEq(chs, sr, o.reference.spec, 0.9, REFERENCE_LIMITS)
                          : autoEq(chs, sr, genreCurve(o.genre), o.autoEq, GENRE_LIMITS);
    tone = a.want; filters.push(...a.filters);
  }
  if (o.eq) [['lowshelf', 80, 0.707], ['peak', 200, 1], ['peak', 2000, 0.9], ['highshelf', 10000, 0.707]]
    .forEach(([t, f, q], i) => { if (o.eq[i]) filters.push(biquad(t, sr, f, q, o.eq[i])); });
  chs = (yield ['iir', chs, [filters]])[0];

  say(35, 'Controlando la dinámica por bandas...');
  const compGr = o.comp ? yield* multiband(chs, sr, o.comp.amount, o.comp.ratio) : null;

  say(50, 'Ajustando la imagen estéreo...');
  let width = null;
  if (chs.length === 2 && o.width != null) {
    width = before.corr < 0.25 ? Math.min(1, o.width) : o.width; // ya es muy ancha: no abrirla más
    yield* stereoImage(chs, sr, width);
  }
  if (o.sat > 0) { say(58, 'Añadiendo armónicos...'); chs = yield ['sat', chs, 2.5 * o.sat]; }

  say(68, 'Buscando el volumen de destino...');
  const ceil = lin(o.ceiling), env = yield ['env', chs];
  const B = 16, rate = sr / B, power = byBlocks(powerOf((yield ['iir', chs, [kFilters(sr)]])[0]), B), tops = byBlocks(env, B, true), rough = new Float32Array(tops.length);
  const peak = maxOf(env), base = loudnessFromPower(power, rate).lufs, curve = new Float32Array(env.length).fill(1);
  let gain = lin(o.targetLufs - base), limited = false;
  if (!o.limiter) {
    // Sin limitador, el volumen sube solo hasta donde lo permite el pico.
    if (gain * peak > ceil) { gain = ceil / peak; limited = true; }
  } else {
    let lo = null;
    for (let it = 0; it < 8; it++) {
      limiterCurve(tops, rate, gain, ceil, rough);
      const over = heavyReduction(rough, rate) - MAX_REDUCTION;
      if (over > 0.1) { limited = true; lo = gain; gain *= lin(-Math.max(0.15, over * 0.7)); continue; }
      const err = o.targetLufs - (loudnessFromPower(power, rate, rough).lufs + dB(gain));
      if (Math.abs(err) < 0.05 || (limited && err > 0)) break;
      let next = gain * lin(err > 0 ? err * 1.3 : err);
      if (lo && next >= lo) next = Math.sqrt(gain * lo);
      gain = next;
      if (it === 7) break;
    }
    limiterCurve(env, sr, gain, ceil, curve);
  }

  say(85, 'Limitando picos reales...');
  for (const x of chs) for (let i = 0; i < x.length; i++) x[i] *= gain * curve[i];
  say(93, 'Comprobando el resultado...');
  let after = yield* analyzing(chs, sr);
  const excess = after.truePeak - o.ceiling;
  if (excess > 0) {                                          // garantía final del techo
    const k = lin(-excess - 0.005);
    for (const x of chs) for (let i = 0; i < x.length; i++) x[i] *= k;
    after = { ...after, lufs: after.lufs - excess, truePeak: o.ceiling };
  }
  return {
    channels: chs, before, after,
    report: {
      tone, bands: BANDS, compGr, width,
      toneGap: o.reference ? [toneDistance(specBefore, o.reference.spec), toneDistance(octaveSpectrum(chs, sr), o.reference.spec)] : null,
      limiterMax: o.limiter ? -dB(curve.reduce((a, b) => Math.min(a, b), 1)) : 0,
      limiterHeavy: o.limiter ? heavyReduction(curve, sr) : 0,
      reached: Math.abs(after.lufs - o.targetLufs) <= 0.5,
    },
  };
}

const master = (input, sr, o, progress) => runHere(mastering(input, sr, o, progress));

// ── MP3 (usa lib/lame.min.js) ───────────────────────────────

function encodeMp3(chs, sr, kbps, progress) {
  const enc = new root.lamejs.Mp3Encoder(chs.length, sr, kbps), SZ = 1152, n = chs[0].length, parts = [];
  const pcm = (x, s) => {
    const o = new Int16Array(Math.min(SZ, n - s));
    // Dither triangular: evita distorsión al pasar a 16 bits.
    for (let i = 0; i < o.length; i++) o[i] = clamp(Math.round(x[s + i] * 32767 + Math.random() - Math.random()), -32768, 32767);
    return o;
  };
  for (let s = 0, k = 0; s < n; s += SZ, k++) {
    const b = enc.encodeBuffer(...chs.map(x => pcm(x, s)));
    if (b.length) parts.push(new Uint8Array(b));
    if (progress && k % 500 === 0) progress(100 * s / n);
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return parts;
}

/** Lo que se necesita de una canción de referencia: su tono y su volumen. */
function profile(chs, sr) {
  const { lufs } = loudnessFromPower(kPower(chs, sr), sr);
  if (lufs <= -69) throw new Error('La canción de referencia está en silencio o es demasiado corta');
  return { spec: octaveSpectrum(chs, sr).map(v => Math.round(v * 100) / 100), lufs: Math.round(lufs * 10) / 10 };
}

// ── Limpiar una pista ───────────────────────────────────────

/**
 * Suaviza lo que queda en una pista después de separarla con IA. Devuelve { channels, cut }.
 *  1. Restos de la voz. Con la voz aparte (voice, mono y a la vez que la pista) se mira, trozo a trozo, qué parte
 *     de la pista se mueve igual que la voz (coherencia) y va mucho más baja que ella: eso se coló, y se resta.
 *     Un instrumento que coincide con la voz no se mueve igual, así que se respeta. Si no van a la vez, no hace nada.
 *  2. Pitidos agudos: picos estrechos y muy cortos por encima de 3,5 kHz. Las notas sostenidas y los golpes se respetan.
 * force: 0..1. cut: dB que se quitaron de media por encima de 3,5 kHz.
 */
function cleanTrack(chs, sr, voice, force, progress) {
  const N = 2048, H = N / 4, K = N / 2, n = chs[0].length, T = Math.ceil(n / H) + 3, W = 17, MID = 8, SIDE = 4;
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), hz = sr / N;
  const from = Math.ceil(180 / hz), high = Math.ceil(3500 / hz), re = new Float64Array(N), im = new Float64Array(N);
  const load = (a, b, t) => { const s = (t - 3) * H; for (let i = 0; i < N; i++) { const j = s + i, ok = j >= 0 && j < n; re[i] = ok ? (a[j] || 0) * win[i] : 0; im[i] = ok && b ? (b[j] || 0) * win[i] : 0; } fft(re, im); };
  // Los 17 instantes alrededor del que se trata: M, volumen de la pista; lo demás, para la coherencia.
  const ring = Array.from({ length: W }, () => ({ t: -1, M: new Float32Array(K), P: new Float32Array(K), v: new Float32Array(K), lr: new Float32Array(K), li: new Float32Array(K), rr: new Float32Array(K), ri: new Float32Array(K) }));
  const zero = new Float32Array(K), blank = { M: zero, P: zero, v: zero, lr: zero, li: zero, rr: zero, ri: zero };
  const at = t => { const f = ring[((t % W) + W) % W]; return f.t === t ? f : blank; };
  const read = t => {
    const f = ring[t % W]; f.t = t; load(chs[0], chs[1], t);
    const Lr = new Float32Array(K), Li = new Float32Array(K), Rr = new Float32Array(K), Ri = new Float32Array(K);
    for (let k = 1; k < K; k++) { // los dos canales salen de la misma FFT
      const a = re[k], b = im[k], c = re[N - k], d = im[N - k];
      Lr[k] = (a + c) / 2; Li[k] = (b - d) / 2; Rr[k] = (b + d) / 2; Ri[k] = (c - a) / 2;
      f.P[k] = Lr[k] ** 2 + Li[k] ** 2 + Rr[k] ** 2 + Ri[k] ** 2; f.M[k] = Math.sqrt(f.P[k]);
    }
    if (!voice) return;
    load(voice, null, t);
    for (let k = 1; k < K; k++) { const x = re[k], y = im[k]; f.v[k] = x * x + y * y; f.lr[k] = Lr[k] * x + Li[k] * y; f.li[k] = Li[k] * x - Lr[k] * y; f.rr[k] = Rr[k] * x + Ri[k] * y; f.ri[k] = Ri[k] * x - Rr[k] * y; }
  };
  const KEYS = ['P', 'v', 'lr', 'li', 'rr', 'ri'], sum = Object.fromEntries(KEYS.map(x => [x, new Float64Array(K)]));
  const floor = lin(-8 - 14 * force), chirp = lin(-3 - 9 * force), out = chs.map(() => new Float32Array(n)), norm = 1 / (1.5 * N), g = new Float32Array(K), sm = new Float32Array(K).fill(1), med = new Float32Array(25);
  let inE = 0, outE = 0;
  for (let t = 0; t < Math.min(MID, T); t++) read(t);
  for (let t = 0; t < T; t++) {
    if (t + MID < T) read(t + MID);
    const now = at(t); g.fill(1);
    if (voice) {
      for (const x of KEYS) { const s = sum[x]; s.fill(0); for (let d = -SIDE; d <= SIDE; d++) { const a = at(t + d)[x]; for (let k = from - 2; k < K; k++) s[k] += a[k]; } }
      const box = (s, k) => s[k - 2] + s[k - 1] + s[k] + s[k + 1] + s[k + 2];
      for (let k = from; k < K - 2; k++) {
        const pv = box(sum.v, k), pm = box(sum.P, k); if (!(pv > 1e-9) || !(pm > 1e-12)) continue;
        const c = box(sum.lr, k) ** 2 + box(sum.li, k) ** 2 + box(sum.rr, k) ** 2 + box(sum.ri, k) ** 2;
        const same = Math.min(1, Math.max(0, (c / (pv * pm) - 0.3) / 0.7)), level = Math.sqrt(c) / pv; // level: cuánto más baja que la voz
        if (!same) continue;
        const sure = Math.max(0, Math.min(1, (0.6 - level) / 0.25));
        g[k] = Math.max(floor, Math.pow(1 - same * sure, 0.5 + force));
      }
    }
    if (force > 0) for (let k = high; k < K - 13; k++) {
      const M = now.M, m = M[k]; if (m < M[k - 1] || m < M[k + 1]) continue;
      for (let i = 0; i < 25; i++) med[i] = M[k - 12 + i];
      const base = med.sort()[12] * 3.5; if (m <= base) continue;
      const near = d => { const a = at(t + d).M; return Math.max(a[k - 1], a[k], a[k + 1]); };
      if (Math.max(near(-MID), near(MID)) > m * 0.5) continue; // una nota que sigue sonando
      const c = Math.max(chirp, base / m); for (let i = -2; i <= 2; i++) g[k + i] = Math.min(g[k + i], c);
    }
    // Sin saltos entre frecuencias vecinas ni entre instantes: así no aparecen burbujeos nuevos.
    let p = g[from];
    for (let k = from; k < K; k++) { const a = (p + 2 * g[k] + (k < K - 1 ? g[k + 1] : g[k])) / 4; p = g[k]; sm[k] += (a - sm[k]) * 0.6; }
    load(chs[0], chs[1], t);
    for (let k = from; k < K; k++) { const v = sm[k]; re[k] *= v; im[k] *= v; re[N - k] *= v; im[N - k] *= v; if (k >= high) { inE += now.P[k]; outE += now.P[k] * v * v; } }
    for (let i = 0; i < N; i++) im[i] = -im[i]; // inversa con la misma FFT
    fft(re, im);
    const s = (t - 3) * H;
    for (let i = Math.max(0, -s), e = Math.min(N, n - s); i < e; i++) { out[0][s + i] += re[i] * win[i] * norm; if (out[1]) out[1][s + i] -= im[i] * win[i] * norm; }
    if (progress && !(t % 500)) progress(100 * t / T, 'Limpiando la pista');
  }
  return { channels: out, cut: inE > 0 ? -10 * Math.log10(Math.max(outE, 1e-20) / inE) : 0 };
}

// ── Escuchar una canción o una voz ──────────────────────────

const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEY_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]; // Krumhansl y Kessler (1982)
const KEY_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Tonalidad («A min»), comparando cuánto suena cada nota con la escala de las 24 tonalidades. null si no está clara. */
function estimateKey(chs, sr) {
  const N = 16384, n = chs[0].length, total = new Float64Array(12);
  if (n < N) return null;
  const frames = Math.min(240, Math.floor(n / N * 2)), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  for (let f = 0; f < frames; f++) {
    const s = Math.floor((n - N) * f / Math.max(1, frames - 1)), re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) { re[i] = chs[0][s + i] * win[i]; if (chs[1]) im[i] = chs[1][s + i] * win[i]; }
    fft(re, im);
    const mag = k => Math.sqrt(re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2), c = new Float64Array(12);
    const from = Math.ceil(60 * N / sr), to = Math.min(N / 2 - 2, Math.floor(2000 * N / sr));
    let a = mag(from - 1), b = mag(from);
    for (let k = from; k < to; k++) { // solo los picos: las notas, no el ruido de la batería
      const d = mag(k + 1);
      if (b > a && b >= d) {
        const hz = (k + 0.5 * (a - d) / (a - 2 * b + d || 1)) * sr / N, m = 12 * Math.log2(hz / 440) + 69, r = Math.round(m);
        if (Math.abs(m - r) < 0.35) c[((r % 12) + 12) % 12] += b;
      }
      a = b; b = d;
    }
    const sum = c.reduce((x, y) => x + y, 0);
    if (sum > 1e-3) for (let i = 0; i < 12; i++) total[i] += Math.sqrt(c[i] / sum);
  }
  const fit = (prof, root) => {
    let mx = 0, my = 0, xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < 12; i++) { mx += total[i] / 12; my += prof[i] / 12; }
    for (let i = 0; i < 12; i++) { const x = total[(i + root) % 12] - mx, y = prof[i] - my; xy += x * y; xx += x * x; yy += y * y; }
    return xx > 0 ? xy / Math.sqrt(xx * yy) : 0;
  };
  const all = NOTES.flatMap((k, i) => [[k + ' maj', fit(KEY_MAJ, i)], [k + ' min', fit(KEY_MIN, i)]]).sort((x, y) => y[1] - x[1]);
  return all[0][1] > 0.5 ? all[0][0] : null;
}

/** Lo que se puede medir de una canción: tempo, tonalidad, duración y color. null en lo que no quede claro. */
function listen(chs, sr) {
  const { lufs, corr } = analyze(chs, sr);
  if (lufs <= -69) throw new Error('El audio está en silencio o es demasiado corto');
  // Diferencia con una grabación comercial media (TARGET_CURVE), sin contar el volumen
  const diff = octaveSpectrum(chs, sr).map((v, i) => v - TARGET_CURVE[i]), mid = (diff[3] + diff[4] + diff[5] + diff[6]) / 4;
  return { bpm: estimateTempo(chs, sr), key: estimateKey(chs, sr), sec: chs[0].length / sr, lufs, corr, low: (diff[1] + diff[2]) / 2 - mid, high: (diff[7] + diff[8]) / 2 - mid };
}

/**
 * Notas que da una voz sola, en MIDI: { low, mid, high, sec, lufs }. low y high dejan fuera el 5 % de cada extremo,
 * que suele ser ruido. sec: segundos cantando. null si no hay voz clara. Método YIN (de Cheveigné y Kawahara, 2002).
 */
function voiceRange(chs, sr) {
  const q = Math.max(1, Math.round(sr / 12000)), rate = sr / q, n = Math.floor(Math.min(chs[0].length, sr * 120) / q), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (const c of chs) for (let j = 0; j < q; j++) s += c[i * q + j]; x[i] = s / q / chs.length; }
  const { lufs } = loudnessFromPower(kPower(chs, sr), sr), W = Math.round(rate * 0.04), A = Math.floor(rate / 1000), B = Math.ceil(rate / 65), hop = Math.round(rate * 0.02);
  const d = new Float64Array(B + 2), notes = []; let top = 0; const loud = [];
  for (let s = 0; s + W + B + 2 < n; s += hop) { let e = 0; for (let i = 0; i < W; i++) e += x[s + i] ** 2; loud.push(e); top = Math.max(top, e); }
  let prev = null;
  loud.forEach((e, f) => {
    if (e < top * 0.003 || e < 1e-7 * W) { prev = null; return; }
    const s = f * hop; let run = 0, t = 0;
    for (let l = 1; l <= B + 1; l++) { let v = 0; for (let i = 0; i < W; i++) { const y = x[s + i] - x[s + i + l]; v += y * y; } run += v; d[l] = run ? v * l / run : 1; }
    for (let l = A; l <= B; l++) if (d[l] < 0.15) { while (l < B && d[l + 1] < d[l]) l++; t = l; break; }
    if (!t) { prev = null; return; }
    const a = d[t - 1], b = d[t], c = d[t + 1], m = 12 * Math.log2(rate / (t + 0.5 * (a - c) / (a - 2 * b + c || 1)) / 440) + 69;
    if (prev !== null && Math.abs(m - prev) < 1.5) notes.push(m); // dos seguidas parecidas: una nota, no un ruido
    prev = m;
  });
  if (notes.length < 25) return null;
  notes.sort((a, b) => a - b); const at = p => Math.round(notes[Math.floor(p * (notes.length - 1))]);
  return { low: at(0.05), mid: at(0.5), high: at(0.95), sec: notes.length * 0.02, lufs };
}

const api = { cleanTrack, listen, estimateKey, voiceRange, analyze, profile, toneDistance, estimateTempo, master, analyzing, mastering, runWith, encodeMp3, octaveSpectrum, BANDS, GENRES: Object.keys(GENRE_TILT) };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.PipoMaster = api;

// ── Modo Worker ─────────────────────────────────────────────

if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
  const waiting = new Map(); let last = Promise.resolve(), asked = 0;
  // Lo que pide el proceso lo calcula la página y vuelve aquí.
  const native = id => job => new Promise((ok, fail) => { waiting.set(++asked, { ok, fail }); root.postMessage({ id, ask: asked, job }); });
  const work = async ({ id, op, channels, sr, options }) => {
    const progress = (pct, text) => root.postMessage({ id, progress: pct, text });
    try {
      let result, transfer = [];
      if (op === 'analyze') result = { ...await runWith(analyzing(channels, sr), native(id)), bpm: estimateTempo(channels, sr) };
      else if (op === 'profile') result = profile(channels, sr);
      else if (op === 'listen') result = listen(channels, sr);
      else if (op === 'voice') result = voiceRange(channels, sr);
      else if (op === 'master') { result = await runWith(mastering(channels, sr, options, progress), native(id)); transfer = result.channels.map(c => c.buffer); }
      else if (op === 'clean') { result = cleanTrack(channels, sr, options.voice, options.force, progress); transfer = result.channels.map(c => c.buffer); }
      else if (op === 'mp3') {
        if (!root.lamejs) root.importScripts('lib/lame.min.js');
        result = encodeMp3(channels, sr, options?.kbps || 320, progress);
      }
      root.postMessage({ id, result }, transfer);
    } catch (e) { root.postMessage({ id, error: e.message }); }
  };
  root.onmessage = ({ data }) => {
    const w = waiting.get(data.ask);
    if (w) { waiting.delete(data.ask); if (data.got) w.ok(data.got); else w.fail(new Error('sin motor de audio')); return; }
    last = last.then(() => work(data)); // de uno en uno, para no llenar la memoria
  };
}
})(typeof self !== 'undefined' ? self : globalThis);
