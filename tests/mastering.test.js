// Pruebas del motor de masterización:  node --test tests/mastering.test.js
const test = require('node:test');
const assert = require('node:assert');
const M = require('../mastering-engine.js');

const SR = 48000;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} esperado ${b} ± ${tol}, obtenido ${a}`);
const sine = (f, amp, sec, sr = SR, ph = 0) => Float32Array.from({ length: sec * sr }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr + ph));

/** Mezcla sintética: bombo, bajo, acordes abiertos en estéreo y platillo. */
const cache = {};
function mix(o = {}) {
  const k = JSON.stringify({ ...o, level: 0 }), g = (o.level || 0.5) / 0.5;
  return (cache[k] = cache[k] || buildMix({ ...o, level: 0.5 })).map(x => x.map(v => v * g));
}
function buildMix({ sec = 10, level = 0.5, treble = 1, bass = 1, sr = SR } = {}) {
  const n = sec * sr, L = new Float32Array(n), R = new Float32Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
  const roots = [110, 87.31, 130.81, 98];
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, b = t % 0.5, h = t % 0.25, r = roots[Math.floor(t / 2) % 4];
    const dyn = t < sec / 2 ? 0.5 : 1;
    const kick = bass * Math.sin(2 * Math.PI * (50 * b + 4 * (1 - Math.exp(-b * 30)))) * Math.exp(-b * 9);
    const low = bass * 0.5 * Math.sin(2 * Math.PI * r / 2 * t);
    let cl = 0, cr = 0;
    for (const m of [1, 1.26, 1.498, 2]) for (let k = 1; k < 9; k++) {
      cl += Math.sin(2 * Math.PI * r * m * k * t) / k ** 1.3 * 0.07;
      cr += Math.sin(2 * Math.PI * r * m * k * t * 1.002 + k) / k ** 1.3 * 0.07;
    }
    const w = rnd(), hat = treble * 0.25 * (w - lp) * Math.exp(-h * 40); lp = w;
    L[i] = level * dyn * (kick * 0.6 + low + cl + hat); R[i] = level * dyn * (kick * 0.6 + low + cr + hat * 0.7);
  }
  return [L, R];
}
const OPTS = { genre: 'general', targetLufs: -14, ceiling: -1, limiter: true, autoEq: 0.6, eq: null, comp: { amount: 0.35, ratio: 2 }, width: 1.1, sat: 0.1 };

test('LUFS: señales de referencia EBU 3341', () => {
  for (const sr of [44100, 48000]) for (const lv of [-23, -33]) {
    const s = sine(1000, 10 ** (lv / 20), 20, sr);
    near(M.analyze([s, s], sr).lufs, lv, 0.1, `sr ${sr}`);
  }
});

test('un archivo mono mide igual que el mismo audio en dos canales', () => {
  const s = sine(1000, 0.1, 5);
  near(M.analyze([s], SR).lufs, M.analyze([s, s], SR).lufs, 0.01);
});

test('true peak detecta picos entre muestras', () => {
  // fs/4 con fase de 45°: las muestras llegan a -3 dB del pico real (EBU 3341).
  near(M.analyze([sine(12000, 0.5, 2, SR, Math.PI / 4)], SR).truePeak, -6.02, 0.3);
});

test('tempo', () => assert.equal(M.estimateTempo(mix(), SR), 120));

for (const [name, target] of [['streaming', -14], ['cd', -9]]) {
  test(`llega al volumen de ${name} sin pasar el techo`, () => {
    for (const level of [0.03, 0.9]) {
      const r = M.master(mix({ level }), SR, { ...OPTS, targetLufs: target });
      near(r.after.lufs, target, 0.3, `nivel de entrada ${level}`);
      assert.ok(r.after.truePeak <= -0.99, `true peak ${r.after.truePeak}`);
    }
  });
}

test('el resultado no depende del volumen del archivo original', () => {
  const a = M.master(mix({ level: 0.02 }), SR, OPTS).channels[0], b = M.master(mix({ level: 0.6 }), SR, OPTS).channels[0];
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  assert.ok(d < 0.01, `diferencia ${d}`);
});

test('no aplasta: con un destino imposible se detiene y lo informa', () => {
  const r = M.master(mix(), SR, { ...OPTS, targetLufs: -3 });
  assert.equal(r.report.reached, false);
  assert.ok(r.report.limiterHeavy <= 6.3, `reducción ${r.report.limiterHeavy}`);
  assert.ok(r.after.truePeak <= -0.99);
});

test('sin limitador tampoco recorta', () => {
  assert.ok(M.master(mix(), SR, { ...OPTS, limiter: false, targetLufs: -6 }).after.truePeak <= -0.99);
});

test('EQ automática: aclara una mezcla apagada y respeta los topes', () => {
  const dull = M.master(mix({ treble: 0.1, bass: 2 }), SR, OPTS).report.tone;
  const normal = M.master(mix(), SR, OPTS).report.tone;
  assert.ok(dull[8] > normal[8], 'más agudos');
  assert.ok(dull[3] < normal[3], 'menos graves');
  for (const g of [...dull, ...normal]) assert.ok(Math.abs(g) <= 4);
  assert.ok(dull[0] <= 0);
});

test('con todo apagado solo cambia el volumen', () => {
  const src = mix({ level: 0.2 });
  const r = M.master(src, SR, { ...OPTS, autoEq: 0, comp: null, width: null, sat: 0, targetLufs: -20 });
  const a = M.octaveSpectrum(src, SR), b = M.octaveSpectrum(r.channels, SR);
  const off = b[5] - a[5];
  for (let i = 1; i < 10; i++) near(b[i] - a[i], off, 0.3, `octava ${i}`);
});

test('el compresor reparte en bandas sin colorear ni bajar el nivel', () => {
  const src = mix({ level: 0.2 }), base = { ...OPTS, autoEq: 0, width: null, sat: 0, targetLufs: -20 };
  const a = M.octaveSpectrum(src, SR), b = M.octaveSpectrum(M.master(src, SR, { ...base, comp: { amount: 0.01, ratio: 1.01 } }).channels, SR);
  const off = b[5] - a[5];
  for (let i = 1; i < 10; i++) near(b[i] - a[i], off, 0.5, `octava ${i}`);
});

test('el ancho estéreo actúa de verdad y deja el audio mono intacto', () => {
  const src = mix(), c = w => M.master(src, SR, { ...OPTS, width: w }).after.corr;
  assert.ok(c(1.5) < c(1) && c(1) < c(0.5));
  assert.equal(M.master([src[0]], SR, OPTS).channels.length, 1);
});

test('saturación moderada: distorsión armónica baja en un tono puro', () => {
  const s = sine(1000, 0.3, 4);
  const out = M.master([s, s], SR, { ...OPTS, autoEq: 0, comp: null, width: null, sat: 0.35 }).channels[0];
  const amp = f => { let c = 0, d = 0; const n = SR; for (let i = 0; i < n; i++) { const w = 2 * Math.PI * f * i / SR; c += out[i + SR] * Math.cos(w); d += out[i + SR] * Math.sin(w); } return Math.hypot(c, d); };
  const thd = amp(3000) / amp(1000);
  assert.ok(thd > 0.0005 && thd < 0.03, `THD ${thd}`);
});

test('referencia: acerca el tono y el volumen a los de la canción elegida', () => {
  const ref = M.profile(mix({ treble: 2, bass: 0.6, level: 0.3 }), SR), src = mix({ treble: 0.3, bass: 1.6, level: 0.2 });
  const r = M.master(src, SR, { ...OPTS, reference: ref, targetLufs: -12 });
  const [a, b] = r.report.toneGap;
  assert.ok(b < a * 0.6, `diferencia de tono ${a} → ${b}`);
  near(r.after.lufs, -12, 0.3);
  assert.ok(r.after.truePeak <= -0.99);
});

test('referencia igual a la canción: casi no toca el tono', () => {
  const src = mix(), r = M.master(src, SR, { ...OPTS, reference: M.profile(src, SR) });
  for (const g of r.report.tone) near(g, 0, 0.3);
});

test('silencio: error claro', () => assert.throws(() => M.master([new Float32Array(SR * 2)], SR, OPTS), /silencio/));

test('limpiar quita lo que se coló de la voz y respeta la música', () => {
  const n = 6 * SR, inst = [0, 1].map(c => sine(220, 0.1, 6, SR, c).map((v, i) => (i / SR) % 3 < 2 ? v : 0)); let ph = 0;
  const voz = Float32Array.from({ length: n }, (_, i) => { ph += 2 * Math.PI * (300 + 60 * Math.sin(i / SR * 3)) / SR; let v = 0; for (let k = 1; k < 20; k++) v += Math.sin(k * ph) / k; return v * 0.1; });
  const pausa = x => { let e = 0; for (let i = 0; i < n; i++) if ((i / SR) % 3 > 2.2 && (i / SR) % 3 < 2.8) e += x[i] ** 2; return 10 * Math.log10(e + 1e-12); };
  const sucia = inst.map(x => x.map((v, i) => v + 0.05 * voz[i]));
  const r = M.cleanTrack(sucia, SR, voz, 0.35);
  assert.ok(pausa(sucia[0]) - pausa(r.channels[0]) > 6, 'el resto baja más de 6 dB');
  const igual = (a, b) => { let e = 0, s = 0; for (let i = 0; i < n; i++) { e += (a[i] - b[i]) ** 2; s += b[i] ** 2; } return 10 * Math.log10(e / s); };
  for (const v of [voz, null]) assert.ok(igual(M.cleanTrack(inst, SR, v, 1).channels[1], inst[1]) < -35, 'una pista limpia queda igual');
  assert.ok(igual(M.cleanTrack(inst, SR, null, 0).channels[0], inst[0]) < -100);
});

test('con el motor de audio del navegador da lo mismo, y si falla sigue sin él', async () => {
  // Imita masterNative (index.html): filtros, convoluciones y la curva de saturación.
  const fir = (x, h, late) => Float32Array.from(x, (_, i) => { let y = 0; for (let m = 0; m < h.length; m++) y += h[m] * (x[i + late - m] || 0); return y; });
  const filter = (x, [b0, b1, b2, a1, a2]) => { let z1 = 0, z2 = 0; return x.map(v => { const y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; return y; }); };
  const native = async ({ chs, lists, firs, sat, late }) => {
    if (lists) return lists.map(l => chs.map(x => l.reduce(filter, x)));
    if (firs) return firs.map(h => chs.map(x => fir(x, h, late)));
    const at = v => { const p = (v / sat.max + 1) * (sat.curve.length - 1) / 2, k = Math.floor(p); return sat.curve[k] + (sat.curve[k + 1] - sat.curve[k]) * (p - k); };
    return [chs.map(x => { const y = fir(fir(x, sat.fir, 16).map(at), sat.fir, 15); return x.map((v, i) => 0.5 * (at(v) + y[i])); })];
  };
  const src = mix(), here = M.master(src, SR, OPTS), dif = (a, b) => { let d = 0, s = 0; a.forEach((v, i) => { d += (v - b[i]) ** 2; s += v * v; }); return 10 * Math.log10(d / s + 1e-20); };
  const there = await M.runWith(M.mastering(src, SR, OPTS), native), broken = await M.runWith(M.mastering(src, SR, OPTS), async () => { throw new Error('no'); });
  assert.ok(dif(here.channels[0], there.channels[0]) < -60); near(there.after.truePeak, here.after.truePeak, 0.05);
  assert.deepEqual(broken.after, here.after);
});
