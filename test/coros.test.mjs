import test from 'node:test';
import assert from 'node:assert';
import { fft, spectrum, sound, KINDS, CHUNK } from '../coros.mjs';

for (const [name, cfg] of Object.entries(KINDS)) {
const { N, TRIM, STEP } = cfg;
test(name + ': la transformada coincide con la definición', () => {
  const x = Float64Array.from({ length: N }, (_, i) => Math.sin(i * i % 97)), y = Float64Array.from({ length: N }, (_, i) => Math.cos(i * 7 % 31)), re = x.slice(), im = y.slice();
  fft(re, im);
  for (const k of [0, 1, 777, 1024, N - 1]) {
    let a = 0, b = 0; for (let n = 0; n < N; n++) { const t = -2 * Math.PI * (k * n % N) / N; a += x[n] * Math.cos(t) - y[n] * Math.sin(t); b += x[n] * Math.sin(t) + y[n] * Math.cos(t); }
    assert.ok(Math.abs(re[k] - a) < 1e-7 && Math.abs(im[k] - b) < 1e-7, 'k=' + k);
  }
});
test(name + ': ir al espectro y volver devuelve el mismo sonido en cada canal', () => {
  const tone = f => Float32Array.from({ length: CHUNK }, (_, i) => 0.3 * Math.sin(2 * Math.PI * f * i / 44100)), L = tone(440), R = tone(3000);
  const [l, r] = sound(spectrum(L, R, cfg), { ...cfg, gain: 1 }); let worst = 0;
  for (let i = 0; i < STEP; i++) worst = Math.max(worst, Math.abs(l[i] - L[i + TRIM]), Math.abs(r[i] - R[i + TRIM]));
  assert.ok(worst < 1e-3, 'error ' + worst);
});
}
