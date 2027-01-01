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
- 🎚️ **Mixer Pro multitrack** — faders, mute/solo, VU meters, panorámica, cadena master
- 💿 **Masterización** — equilibrio tonal por género, compresor de 3 bandas, imagen estéreo, limitador true peak y volumen medido en LUFS (ITU-R BS.1770); exporta WAV 24-bit y MP3 320 kbps ([LAME](https://lame.sourceforge.net) vía lamejs, LGPL)
- 🎛️ **Auto-Mix** — optimización automática de mezcla por género
- 📦 **Export WAV/ZIP** — stems individuales o mezcla final lossless
- 🎤 **Cover, rehacer un tramo y alargar** (`remix.js`) — cambia la letra, el estilo o la voz de una canción con Suno
- ✂️ **Cortar, fundir, velocidad e invertir** (`editor.js`) — en el navegador y siempre sobre una copia
- 🔌 **Backend-ready** — hooks para FastAPI + librosa + Demucs + Dolby.io

### 🎵 Plantillas de artista incluidas
Los Acosta · Los Temerarios · Liberación · Samuray · Tropicalisimo Apache · Los Chucos de Aguascalientes · Alejandro Fernández · Luis Miguel · Bachata · Cumbia · Ranchera · Pop · Lo-Fi

---

## 🔒 Entrada con usuario y contraseña

En Vercel, `middleware.js` pide usuario y contraseña antes de servir la app, sus archivos y `/api/proxy`. Las credenciales se definen en **Vercel → Settings → Environment Variables** y nunca en el código:

- `PIPORADIO_USER`
- `PIPORADIO_PASSWORD` (mínimo 12 caracteres)

Después de crearlas o cambiarlas hay que volver a publicar (**Redeploy**). Cambiarlas cierra todas las sesiones abiertas; si faltan, nadie puede entrar. La copia de GitHub Pages no puede pedir contraseña, así que redirige al sitio de Vercel.

---

## ☁️ Nube: tus proyectos en cualquier computadora

Con un almacén **privado** de Vercel Blob, las canciones y los karaokes se guardan solos y aparecen en cualquier computadora donde entres con tu usuario y contraseña (`cloud.js`, `api/cloud.js`). Se activa una vez en **Vercel → Storage → Create Storage → Blob → Private**, conectado al proyecto, y después **Redeploy**. El mismo almacén sirve para la copia temporal que necesitan los covers de canciones subidas.

- Los audios WAV y FLAC van en MP3 de 256 kbps; el original se queda en el navegador donde se creó.
- Las claves de Suno, ElevenLabs y Anthropic no se suben.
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

Configúralas en **Ajustes & API** dentro de la app:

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
- Uso: en Voice Seed elige o crea tu voz; después, menú «…» de una canción → «Cantar con mi voz». Separa la voz, la cambia por la tuya y vuelve a mezclar
- Permisos de la clave: Voice Changer, Música y Voces
- Pega tu key en Ajustes → ElevenLabs API Key

### 4. Moises.ai — Separación de stems real (Demucs en la nube)
- Registro: [moises.ai/api](https://moises.ai/es/api/)
- Uso: Separa vocals, drums, bass, other de cualquier canción con IA
- Pega tu key en Ajustes → Moises.ai API Key

---

## 🖥️ Backend FastAPI (para análisis musical real)

Si quieres análisis real con `librosa` en vez de la estimación del navegador:

### Instalación rápida

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### En la app
Ajustes → Arquitectura Backend → URL: `http://localhost:8000` → Probar conexión

### Deploy gratuito del backend
- **Railway.app** — [railway.app](https://railway.app) — gratis hasta 500h/mes
- **Render.com** — [render.com](https://render.com) — gratis con sleep
- **Fly.io** — [fly.io](https://fly.io) — gratis tier disponible

---

## 📁 Estructura del repositorio

```
piporadio/
├── docs/
│   └── index.html          ← La app completa (single-file)
├── backend/
│   ├── main.py             ← FastAPI server
│   ├── requirements.txt    ← Dependencias Python
│   └── README.md           ← Instrucciones del backend
├── _config.yml             ← Config de GitHub Pages
└── README.md               ← Este archivo
```

---

## 🛠️ Desarrollo local

No necesitas servidor — abre `docs/index.html` directamente en Chrome/Edge.

> ⚠️ **Importante:** Algunas APIs (ElevenLabs, Suno) requieren HTTPS. Para desarrollo local con HTTPS usa:
> ```bash
> npx serve docs --ssl-cert cert.pem --ssl-key key.pem
> ```
> O simplemente despliega en GitHub Pages donde ya tienes HTTPS.

---

## 📜 Licencia

MIT — úsalo, modifícalo y distribúyelo libremente.

---

*Hecho con ❤️ en Aguascalientes, México 🇲🇽*
