'use strict';
// Cambia el tono de un audio en segundo plano, con Signalsmith Stretch (lib/signalsmith-stretch.js).
// La biblioteca viene hecha para sonar en vivo, dentro de un AudioWorklet. Aquí se le da ese entorno a
// mano para que trabaje a toda velocidad, con cada pista en su propio núcleo del procesador.
// Entra { channels, rate, tone, voice }; salen { p } con el avance y, al final, { channels }.
let Stretch = null, heard = () => {};
self.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage: m => heard(m) }; } };
self.registerProcessor = (_, c) => { Stretch = c; };
self.currentTime = 0;

onmessage = async ({ data: { channels, rate, tone, voice } }) => {
  self.sampleRate = rate;
  importScripts('lib/signalsmith-stretch.js');
  const ch = channels.length, len = channels[0].length, N = 2048;
  const node = await new Promise(ok => { const n = new Stretch({ numberOfOutputs: 1, outputChannelCount: [ch] }); heard = m => { if (m[0] === 'ready') ok(n); }; });
  const ask = (method, ...args) => { let r; heard = m => { if (m[0] === 1) r = m[1]; }; node.port.onmessage({ data: [1, method, ...args] }); return r; };
  // Con los 120 ms de fábrica, las notas graves del bajo o la tuba se desafinaban hasta 77 centésimas de medio tono;
  // con 200, hasta 25. La voz lleva menos, para que no pierda claridad.
  ask('configure', { blockMs: voice ? 160 : 200, intervalMs: 40 });
  ask('schedule', { active: true, output: 0, rate: 1, semitones: tone, formantCompensation: voice });
  const late = Math.round(ask('latency') * rate); // lo que tarda en salir: se descuenta para que empiece igual que el original
  const out = channels.map(() => new Float32Array(len)), into = channels.map(() => new Float32Array(N)), part = channels.map(() => new Float32Array(N));
  for (let i = 0, step = 0; i < len + late; i += N) {
    into.forEach((b, c) => { b.fill(0); if (i < len) b.set(channels[c].subarray(i, i + N)); });
    node.process([into], [part]);
    part.forEach((b, c) => { const at = i - late, from = Math.max(0, -at), to = Math.min(N, len - at); if (from < to) out[c].set(b.subarray(from, to), at + from); });
    if (i > step) { postMessage({ p: i / (len + late) }); step += rate * 5; }
  }
  postMessage({ channels: out }, out.map(c => c.buffer));
};
