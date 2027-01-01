// Quita solo la voz principal: quedan la música y las segundas voces. Todo ocurre en la computadora de quien la usa.
// Modelo y créditos: lib/coros.LICENSE. Se usa como Worker; las funciones se exportan para probarlas.
export const N = 5120, HOP = 1024, BINS = 2048, FRAMES = 256;
export const CHUNK = HOP * (FRAMES - 1), TRIM = N / 2, STEP = CHUNK - 2 * TRIM; // de cada trozo sirve el centro
const GAIN = 1.065, M = N / 5;

const TW = new Float64Array(2 * N); for (let i = 0; i < N; i++) { TW[2 * i] = Math.cos(2 * Math.PI * i / N); TW[2 * i + 1] = -Math.sin(2 * Math.PI * i / N); }
const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const REV = new Uint16Array(M); for (let i = 1, j = 0; i < M; i++) { let b = M >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; REV[i] = j; }
// Transformada de 5120 puntos: cinco de 1024 y una combinación.
const sr = new Float64Array(N), si = new Float64Array(N);
export function fft(re, im) {
  for (let r = 0; r < 5; r++) {
    const o = r * M;
    for (let i = 0; i < M; i++) { const j = 5 * REV[i] + r; sr[o + i] = re[j]; si[o + i] = im[j]; }
    for (let len = 2; len <= M; len *= 2) {
      const h = len / 2, t = N / len;
      for (let i = o; i < o + M; i += len) for (let k = 0; k < h; k++) {
        const c = TW[2 * k * t], s = TW[2 * k * t + 1], p = i + k, q = p + h, x = sr[q] * c - si[q] * s, y = sr[q] * s + si[q] * c;
        sr[q] = sr[p] - x; si[q] = si[p] - y; sr[p] += x; si[p] += y;
      }
    }
  }
  for (let k = 0; k < N; k++) {
    let a = 0, b = 0; const m = k % M;
    for (let r = 0; r < 5; r++) { const t = r * k % N, c = TW[2 * t], s = TW[2 * t + 1], x = sr[r * M + m], y = si[r * M + m]; a += x * c - y * s; b += x * s + y * c; }
    re[k] = a; im[k] = b;
  }
}
const at = (i, n) => i < 0 ? -i : i >= n ? 2 * (n - 1) - i : i; // refleja los bordes
// Los dos canales van juntos: izquierdo como parte real y derecho como imaginaria.
export function spectrum(L, R) {
  const x = new Float32Array(4 * BINS * FRAMES), re = new Float64Array(N), im = new Float64Array(N), P = BINS * FRAMES;
  for (let t = 0; t < FRAMES; t++) {
    for (let i = 0; i < N; i++) { const j = at(t * HOP + i - TRIM, CHUNK); re[i] = L[j] * WIN[i]; im[i] = R[j] * WIN[i]; }
    fft(re, im);
    for (let k = 3; k < BINS; k++) { // el modelo no usa los tres primeros
      const m = N - k, o = k * FRAMES + t;
      x[o] = (re[k] + re[m]) / 2; x[P + o] = (im[k] - im[m]) / 2; x[2 * P + o] = (im[k] + im[m]) / 2; x[3 * P + o] = (re[m] - re[k]) / 2;
    }
  }
  return x;
}
export function sound(x, gain = GAIN) { // vuelve a onda y devuelve solo el centro
  const L = new Float32Array(STEP), R = new Float32Array(STEP), W = new Float64Array(STEP), re = new Float64Array(N), im = new Float64Array(N), P = BINS * FRAMES;
  for (let t = 0; t < FRAMES; t++) {
    re.fill(0); im.fill(0);
    for (let k = 0; k < BINS; k++) {
      const o = k * FRAMES + t, a = x[o], b = k ? x[P + o] : 0, c = x[2 * P + o], d = k ? x[3 * P + o] : 0, m = (N - k) % N;
      re[k] = a - d; im[k] = -(b + c); re[m] = a + d; im[m] = -(c - b); // conjugado, para volver con la misma función
    }
    fft(re, im);
    for (let i = 0; i < N; i++) { const j = t * HOP + i - 2 * TRIM; if (j >= 0 && j < STEP) { L[j] += re[i] * WIN[i]; R[j] -= im[i] * WIN[i]; W[j] += WIN[i] * WIN[i]; } }
  }
  for (let j = 0; j < STEP; j++) { const g = gain / (W[j] * N); L[j] *= g; R[j] *= g; }
  return [L, R];
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  let ort, model, gpu;
  self.onmessage = async ({ data }) => {
    try {
      if (data.model) {
        const card = data.gpu && await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
        if (data.gpu && (!card || card.info?.isFallbackAdapter || card.isFallbackAdapter)) throw new Error('sin tarjeta gráfica'); // las simuladas son más lentas que el procesador
        ort = data.gpu ? await import('./lib/ort.webgpu.min.mjs') : await import('./lib/ort.wasm.min.mjs'); gpu = data.gpu;
        ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('./lib/', import.meta.url).href;
        model = await ort.InferenceSession.create(data.model, { executionProviders: [gpu ? 'webgpu' : 'wasm'] });
        return self.postMessage({ ready: true });
      }
      const x = spectrum(data.L, data.R), input = new ort.Tensor('float32', x, [1, 4, BINS, FRAMES]);
      const out = (await model.run({ input })).output, y = await out.getData(), [L, R] = sound(y);
      const sum = v => { let s = 0; for (let i = 0; i < v.length; i += 7) s += v[i] * v[i]; return s; };
      if (gpu && !(sum(y) < 4 * sum(x) + 1)) throw new Error('la tarjeta gráfica dio un resultado imposible'); // también si no es un número
      out.dispose();
      self.postMessage({ i: data.i, L, R }, [L.buffer, R.buffer]);
    } catch (e) { self.postMessage({ error: e.message || String(e) }); }
  };
}
