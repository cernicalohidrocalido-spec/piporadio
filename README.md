# 🎙️ PipoRadio — AI Music Studio Pro

Estación de trabajo musical con IA. Genera canciones con calidad de estudio, procesa tu voz, separa stems y mezcla todo en el navegador — sin instalaciones.

🌐 **Demo en vivo:** [https://TU-USUARIO.github.io/piporadio](https://TU-USUARIO.github.io/piporadio)

---

## ✨ Características

- 🎼 **Pantalla de creación** (`studio.js`, `studio.css`) — formulario simple o avanzado a la izquierda y canciones a la derecha, con espacios, búsqueda, me gusta y papelera
- 🌗 **Fondo claro u oscuro** — el claro es el predeterminado
- 🎸 **Síntesis instrumental** — additive synthesis con perfiles harmónicos por instrumento (acordeón, tololoche, trompeta, piano, violines, bajo 808, etc.)
- 🥁 **Batería con physical modeling** — kick con pitch-drop físico, snare con noise burst, hi-hats, congas, clave
- 🎤 **Vocal Chain profesional** — 12 etapas: HPF → De-esser × 2 → Compresor dual → EQ 4 bandas → Harmonic Exciter → Plate Reverb → Limiter
- 🧬 **DNA de estilo** — sube una canción de referencia y el sistema detecta BPM, tonalidad, género y produce un prompt preciso
- 🧹 **Limpiar la pista** (`karaoke-limpiar.js`, `cleanTrack` en `mastering-engine.js`) — suaviza restos de la voz y pitidos agudos de las pistas separadas con IA, en Karaoke y en Mezclar; funciona mejor con la voz aparte
- 🎚️ **Mezclar** (`mezclar.js`) — las pistas del ZIP de Suno, cada una con volumen, silenciar, oír sola, lado, graves, agudos, eco y repetición; empareja volúmenes midiendo cada pista, y guarda, descarga o pasa a Masterizar el resultado
- 💿 **Masterización** — equilibrio tonal por género, compresor de 3 bandas, imagen estéreo, limitador true peak y volumen medido en LUFS (ITU-R BS.1770); exporta WAV 24-bit y MP3 320 kbps ([LAME](https://lame.sourceforge.net) vía lamejs, LGPL)
- 📦 **Export WAV/ZIP** — stems individuales o mezcla final lossless
- 🎁 **Canciones por ocasión** (`ocasion.js`, `ocasion.css`) — con un nombre y una anécdota prepara letra, título y estilo para pegar en Suno o crear en la app; la letra la escribe Claude con la clave del usuario
- 🎤 **Cover, rehacer un tramo y alargar** (`remix.js`) — cambia la letra, el estilo o la voz de una canción con Suno
- ✂️ **Cortar, fundir, velocidad e invertir** (`editor.js`) — en el navegador y siempre sobre una copia
- 🎤 **Karaoke** (`karaoke.js`, `karaoke-estilo.js`, `karaoke-pasos.js`) — en cuatro pasos (audio, letra, aspecto y video): letra sincronizada y video de 1080p con seis letras, colores, duetos, cambio de tono, video vertical o cuadrado (entero o de un tramo), tamaño de 720p a 4K, varios videos de una vez, textos para YouTube, logo, mensaje de cierre y miniatura para YouTube
- 📦 **Karaoke de varias canciones** (`karaoke-lote.js`) — se suben juntas y cada una sale con sus videos (con y sin guía, horizontal, vertical y cuadrado), la miniatura y los textos para YouTube, en un ZIP o en una carpeta
- 🎙️ **Cantar** (`cantar.js`, `cantar.css`) — reproductor con cola para tus karaokes y los de YouTube, con su reproductor oficial; se busca con una clave gratis de YouTube Data API v3 o se pegan enlaces
- 🗂️ **Librería** (`inicio.js`) — búsqueda, filtros y descarga de todas las canciones en un ZIP

### 🎵 Plantillas de artista incluidas
Los Acosta · Los Temerarios · Liberación · Samuray · Tropicalisimo Apache · Los Chucos de Aguascalientes · Alejandro Fernández · Luis Miguel · Bachata · Cumbia · Ranchera · Pop · Lo-Fi

---

## 👥 Accesos por correo para clientes

En `cantatucancion.com/herramientas` se abre esta misma app en su versión para clientes: karaoke, varias canciones, masterizar, mezclar y cantar. Solo entran los correos que se agregan en **Piporadio → Clientes**. Cada quien guarda sus canciones en su navegador; nada de ese dominio llega a la nube de Piporadio, al intermediario ni a la lista de clientes.

La lista vive en el almacén privado de Vercel Blob (`clientes.json`). Cuatro variables opcionales de Vercel, que piden **Redeploy**:

- `STRIPE_SECRET_KEY`: enciende los cobros (ver abajo). Con una clave de prueba, `sk_test_`, nada cobra.
- `GOOGLE_CLIENT_ID`: enciende el botón «Continuar con Google» (`api/_google.js`). No es secreto. Con él aparece en Clientes el interruptor **Registro abierto**, apagado de entrada: deja entrar a cualquiera con Google y sincronizar una canción gratis. Pide Vercel Pro.
- `GMAIL_APP_PASSWORD`: contraseña de aplicación de cantatucancion.app@gmail.com, para mandar los códigos de entrada. Sin ella se entra con la invitación que se copia en Clientes.
- `ELEVENLABS_API_KEY`: para que funcione «Sincronizar sola», hasta 20 canciones al mes por persona. Sin ella marcan la letra a mano. La clave nunca llega al navegador.

Un archivo nuevo que use la app se agrega también a `CLIENT_FILES` en `middleware.js`. Lo que no sea para clientes lleva la clase `pipo`.

## 🔒 Entrada con usuario y contraseña

En Vercel, `middleware.js` pide usuario y contraseña antes de servir la app, sus archivos y `/api/proxy`. Las credenciales se definen en **Vercel → Settings → Environment Variables** y nunca en el código:

- `PIPORADIO_USER`
- `PIPORADIO_PASSWORD` (mínimo 12 caracteres)

Después de crearlas o cambiarlas hay que volver a publicar (**Redeploy**). Cambiarlas cierra todas las sesiones abiertas; si faltan, nadie puede entrar. La copia de GitHub Pages no puede pedir contraseña, así que redirige al sitio de Vercel.

---

## ☁️ Nube: tus proyectos en cualquier computadora

Con un almacén **privado** de Vercel Blob, las canciones y los karaokes se guardan solos y aparecen en cualquier computadora donde entres con tu usuario y contraseña (`cloud.js`, `api/cloud.js`). Se activa una vez en **Vercel → Storage → Create Storage → Blob → Private**, conectado al proyecto, y después **Redeploy**. El mismo almacén sirve para la copia temporal que necesitan los covers de canciones subidas.

- Los audios WAV y FLAC van en MP3 de 256 kbps; el original se queda en el navegador donde se creó.
- Viajan también las mezclas, el logo y el cierre de los videos, y los videos de YouTube guardados. La lista de «Varias canciones» y la cola de Cantar se quedan en cada computadora.
- Las claves no se suben.
- Si cambias la letra o el karaoke en dos computadoras a la vez, se conservan las dos versiones.
- La app se detiene en 900 MB y 1700 escrituras al mes, antes del [límite gratis](https://vercel.com/docs/vercel-blob/usage-and-pricing).

---

## 🚀 Deploy en GitHub Pages (gratis, en 5 minutos)

### Paso 1 — Crear el repositorio

1. Ve a [github.com/new](https://github.com/new)
2. Nombre: `piporadio`
3. Marca **"Public"**
4. **NO** inicialices con README (ya tienes uno)
5. Clic en **"Create repository"**

### Paso 2 — Subir los archivos

**Opción A — Desde GitHub.com (sin instalar nada):**
1. En tu repositorio vacío, haz clic en **"uploading an existing file"**
2. Arrastra toda la carpeta `docs/` (o sube `index.html` directamente)
3. También sube `README.md`, `_config.yml` y `backend/`
4. Commit: `"Initial commit — PipoRadio v3"`

**Opción B — Con Git en terminal:**
```bash
cd piporadio-repo
git init
git add .
git commit -m "Initial commit — PipoRadio v3"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/piporadio.git
git push -u origin main
```

### Paso 3 — Activar GitHub Pages

1. En tu repo → **Settings** → **Pages** (menú izquierdo)
2. Source: **"Deploy from a branch"**
3. Branch: `main` / Folder: `/docs`
4. Clic en **Save**
5. En ~2 minutos tu app estará en: `https://TU-USUARIO.github.io/piporadio`

---

## 🔑 APIs de terceros (opcionales pero recomendadas)

Configúralas en **Ajustes** dentro de la app:

### 1. Anthropic Claude — Generación de letras con IA
- Registro: [console.anthropic.com](https://console.anthropic.com)
- Plan: Free tier ($5 de crédito gratuito al registrarse)
- Uso: Generación de letras contextualizadas al género y mood
- Pega tu `sk-ant-...` key en Ajustes → Anthropic API Key

### 2. Suno AI — Generación de música real (el siguiente nivel)
- Registro: [suno.com](https://suno.com)
- API: [suno.com/api](https://suno.com/api) (lista de espera / Pro plan)
- Uso: En lugar de síntesis local, envía el prompt generado a Suno y recibe audio de calidad profesional real
- Cuando tengas acceso, pega tu key en Ajustes → Suno API Key

### 3. ElevenLabs — Clonación de voz real
- Registro: [elevenlabs.io](https://elevenlabs.io)
- Plan: Starter o superior para clonar tu voz
- Uso: en Mi voz elige o crea tu voz; después, menú «…» de una canción → «Cantar con mi voz». Separa la voz, la cambia por la tuya y vuelve a mezclar
- Permisos de la clave: Voice Changer, Música y Voces
- Pega tu key en Ajustes → ElevenLabs API Key

---

## 📁 Estructura

- `index.html`: las pantallas y la masterización
- `studio.js`, `suno-audio.js`, `remix.js`, `crear.js`: crear canciones y covers
- `voice.js`: voz clonada y separación de la voz
- `karaoke.js`, `karaoke-estilo.js`, `karaoke-tono.js`, `tono-worker.js`, `karaoke-publicar.js`, `karaoke-lote.js`, `choir-edit.js`, `coros.mjs`: karaoke y videos
- `inicio.js`, `inicio.css`: Inicio, Librería, menú del celular, avisos y preguntas
- `editor.js`, `mastering-engine.js`: edición y masterización
- `cloud.js`, `api/cloud.js`: proyectos en la nube
- `canta/`: página pública de Canta Tu Canción. Se sirve sin contraseña en cantatucancion.com y en `/canta/`; cada archivo nuevo se agrega a `PUBLIC_FILES` en `middleware.js`
- `api/`, `middleware.js`: intermediario y entrada con contraseña en Vercel
- `clientes.js`, `cliente.js`, `cliente.css`: accesos por correo y versión de la app para clientes
- `main.py`, `requirements.txt`: servidor de Python opcional para una computadora propia; `.vercelignore` evita que Vercel lo instale
- `lib/`: bibliotecas, iconos y letras con sus licencias
- `test/`, `tests/`: pruebas (`npm test`)

Para verlo en tu computadora: `npx serve .`

---

## 📜 Licencia

MIT — úsalo, modifícalo y distribúyelo libremente.

---

*Hecho con ❤️ en Aguascalientes, México 🇲🇽*

## Suscripción de Canta Tu Canción

Con Stripe y su página de pago: la tarjeta nunca pasa por este sitio. Con la clave puesta, **Clientes > Cobros** crea en Stripe los precios, la página para cancelar y los avisos (`api/cobro.js`), y guarda la firma de esos avisos en `clientes.json`.

- `api/pago.js` abre la página de pago o la de cancelar. `api/stripe.js` recibe los avisos firmados. El acceso se calcula siempre de la suscripción leída en Stripe (`api/_cobro.js`).
- Una canción se cuenta la primera vez que se sincroniza sola; repetirla, hasta 4 veces, no gasta otra. Con suscripción son 20 por mes pagado, y a mano no hay tope. Gratis es una sola, también para crear videos (`api/cancion.js`). Los videos se crean en el navegador, así que ese permiso evita el uso normal, no a quien modifique el código.
- Si falla un cobro quedan 3 días de acceso. Al cancelar se conserva el mes pagado.
- Lo pagado en modo de prueba deja de valer al poner la clave real.
