'use strict';
// La app como la ven los clientes en cantatucancion.com/herramientas: karaoke, masterizar,
// mezclar y cantar. Sus canciones se quedan en su navegador: no hay nube ni claves que pegar.
// Lo que no es para ellos lleva la clase «pipo» en index.html, o se oculta en cliente.css.
const CLIENT_PAGES = ['home', 'library', 'cantar', 'karaoke', 'master', 'mixer', 'settings'];
const cliente = { me: null };
const clientCanSync = () => !!cliente.me?.sincronizar;
// «Sincronizar sola»: lo hace api/sincronizar.js con la clave del servidor.
async function clientSync(form, signal, uid) {
  let res; try { res = await fetch('/api/sincronizar', { method: 'POST', body: form, signal, headers: uid ? { 'x-cancion': uid } : {} }); }
  catch (e) { signal?.throwIfAborted(); throw new Error('Se cortó la conexión. Revisa tu internet'); }
  const d = await res.json().catch(() => null);
  if (res.status === 413) throw new Error('La canción es demasiado larga para sincronizarla sola. Usa «Marcar a mano»');
  if (d?.pagar) pago.offer();
  if (!res.ok || !d) throw Object.assign(new Error(d?.error || 'No se pudo sincronizar. Usa «Marcar a mano»'), { stop: [401, 402, 429].includes(res.status) });
  cliente.me.quedan = d.quedan; clientPaint(); return d;
}
async function clientLoad() {
  let res; try { res = await fetch('/api/cuenta', { cache: 'no-store' }); } catch (e) { return; } // sin conexión se puede seguir trabajando
  if (res.status === 401) { location.replace('/entrar'); return; }
  if (res.ok) { cliente.me = await res.json(); clientPaint(); }
}
const clientLeft = ({ plan, quedan, total } = cliente.me) => plan === 'gratis' ? (quedan ? 'Tienes una canción gratis, con la letra sincronizada sola y todos sus videos.' : 'Ya usaste tu canción gratis. Puedes repetir sus videos cuando quieras.') : `Te quedan ${quedan} de ${total} canciones para sincronizar solas este mes.`;
const clientHand = () => cliente.me?.plan === 'gratis' ? '' : ' Marcar a mano no tiene límite.';
function clientPaint() {
  const { me } = cliente; document.documentElement.toggleAttribute('data-sync', clientCanSync());
  $('clienteCard').innerHTML = `<div class="card"><div class="set-h"><span class="hi"><i class="fas fa-user"></i></span><div><b>${esc(me?.correo || 'Tu cuenta')}</b><small>${clientCanSync() ? clientLeft() + clientHand() : 'Tu acceso está activo.'}</small></div></div></div>${pago.html()}
    <div class="card"><div class="set-h" style="margin:0"><span class="hi"><i class="fas fa-floppy-disk"></i></span><div><b>Tus canciones se quedan en este navegador</b><small>No las guardamos nosotros, así que no aparecen en otro dispositivo y se pierden si borras los datos del navegador. ${clientCanSync() ? '«Sincronizar sola» manda la voz y la letra a ElevenLabs para buscar cada palabra. ' : ''} En Karaoke, «Copia» descarga un ZIP que puedes volver a abrir donde quieras.</small></div></div></div>`;
  for (const e of document.querySelectorAll('.cli-left')) e.textContent = !clientCanSync() && e.closest('#lotePrepBox') ? 'Abre cada canción y usa «Marcar a mano» para acomodar su letra.' : clientCanSync() ? `«Sincronizar sola» acomoda cada palabra a la música. ${clientLeft()}${clientHand()}` : 'Suena la canción y pulsas un botón cuando empieza cada renglón.';
}
if (CLIENT) {
  cloud.on = false;
  for (const k of ['cover', 'replace', 'extend', 'reuse', 'ref', 'sing', 'move']) delete SONG_ACTIONS[k];
  document.querySelector('meta[name="apple-mobile-web-app-title"]').content = APP_NAME; document.querySelector('link[rel="manifest"]').remove();
  document.querySelector('link[rel="icon"]').href = '/canta/icono.svg'; document.querySelector('link[rel="apple-touch-icon"]').href = '/canta/icono-180.png';
  document.querySelector('.logo-mark').innerHTML = '<img src="/canta/icono.svg" alt="">'; document.querySelector('.logo-name').textContent = APP_NAME;
  const acts = document.querySelector('.home-acts');
  acts.innerHTML = [['one', 'closed-captioning', 'Hacer un karaoke', 'Video con letra, listo para YouTube'], ['many', 'layer-group', 'Varias canciones', 'Un paquete completo de cada una'], ['master', 'compact-disc', 'Masterizar', 'Volumen y brillo de estudio'], ['mixer', 'sliders', 'Mezclar', 'El volumen de cada instrumento']]
    .map(([k, icon, t, s], i) => `<button data-go="${k}"${i ? '' : ' class="main-act"'}><span class="hi"><i class="fas fa-${icon}"></i></span><b>${t}</b><small>${s}</small></button>`).join('');
  acts.addEventListener('click', e => { const k = e.target.closest('button')?.dataset.go; if (!k) return; if (k === 'one' || k === 'many') { nav('karaoke'); lote.mode(k === 'many'); } else nav(k); });
  document.addEventListener('DOMContentLoaded', () => {
    store.set('pr_cantar_tab', cant.tab = cant.tab === 'yt' ? 'mine' : cant.tab); document.querySelector('#page-cantar .sec-sub').textContent = 'Tus karaokes, uno tras otro';
    $('karVoiceNote').textContent = 'Sube el ZIP de pistas de Suno tal como se descarga, también el de Auto split con todos los instrumentos, o solo la pista sin voz.';
    $('karChoirNote').textContent = 'Lo mejor es el «Backing Vocals» de Auto split, en Suno: súbelo aquí, o sube arriba el ZIP con todas las pistas y se acomodan solas. Si no lo tienes, se pueden sacar de la canción en tu computadora. Tarda varios minutos y a veces se cuela música o voz.';
    $('karChoirNote').nextElementSibling.remove(); // la nota de MVSEP
    for (const e of [document.querySelector('#karSyncBox>.opt-note:last-child'), document.querySelector('#lotePrepBox .opt-note')]) e.classList.add('cli-left');
    document.querySelector('#page-settings a[href="/salir"]').addEventListener('click', async e => {
      e.preventDefault();
      try { await fetch('/api/cuenta', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"op":"salir"}' }); location.href = '/'; } catch (x) { toast('⚠️ No se pudo cerrar la sesión. Revisa tu internet'); }
    });
    clientPaint(); clientLoad();
  });
}
