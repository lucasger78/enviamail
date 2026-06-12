# Email Automation — Guía de instalación

App React para enviar emails automáticos desde una planilla Excel.

---

## Paso 1 — Configurar EmailJS (gratis)

1. Entrá a https://www.emailjs.com y creá una cuenta
2. En **"Email Services"** → Add New Service → elegí **Gmail**
   - Conectá con `lucasgconti@gmail.com`
   - Anotá el **Service ID** (ej: `service_abc123`)
3. En **"Email Templates"** → Create New Template
   - Usá estas variables en el template:
     ```
     Para: {{to_email}}
     Asunto: {{subject}}
     Mensaje: {{message}}
     ```
   - Anotá el **Template ID** (ej: `template_xyz789`)
4. En **"Account" → "General"** copiá tu **Public Key**

---

## Paso 2 — Configurar el proyecto localmente

1. Instalá dependencias:
   ```bash
   npm install
   ```

2. Copiá `.env` y completá con tus credenciales:
   ```
   REACT_APP_EMAILJS_PUBLIC_KEY=tu_public_key
   REACT_APP_EMAILJS_SERVICE_ID=service_xxxxxxx
   REACT_APP_EMAILJS_TEMPLATE_ID=template_xxxxxxx
   ```

3. Iniciá en modo desarrollo:
   ```bash
   npm start
   ```

---

## Paso 3 — Subir a Netlify

### Opción A — Drag & Drop (la más fácil, sin GitHub)

1. Ejecutá el build:
   ```bash
   npm run build
   ```
2. Entrá a https://app.netlify.com
3. En el dashboard, arrastrá la carpeta `build/` al área que dice **"drag and drop"**
4. ¡Listo! Te da una URL pública al instante

### Opción B — Conectar con GitHub (recomendado)

1. Subí el proyecto a un repo de GitHub (sin el `.env`)
2. En Netlify → **"Add new site"** → **"Import from Git"**
3. Elegí el repo
4. En **"Environment variables"** agregá:
   - `REACT_APP_EMAILJS_PUBLIC_KEY`
   - `REACT_APP_EMAILJS_SERVICE_ID`
   - `REACT_APP_EMAILJS_TEMPLATE_ID`
5. Build command: `npm run build`
6. Publish directory: `build`

---

## Límites del plan gratuito

| Servicio | Límite |
|----------|--------|
| EmailJS  | 200 emails/mes |
| Netlify  | Hosting ilimitado |

---

## Cómo usar la app

1. **Datos** — Cargá tu Excel o CSV. Detecta emails automáticamente.
2. **Template** — Escribí el asunto y cuerpo del email.
3. **Configuración** — Pegá tus credenciales de EmailJS y elegí el intervalo.
4. **Enviar** — Iniciá los envíos automáticos. Cada N minutos envía un email.
