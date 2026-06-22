const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { chromium } = require('playwright');
const { parseExcelOrCSV, parsePDF } = require('./parser');

const app = express();
const PORT = 3001;

// Multer config for file uploads
const upload = multer({ storage: multer.memoryStorage() });

app.use(cors());
app.use(express.json());

// Global Playwright browser session
let browser = null;
let igPage = null;
let igUsername = null;
let igLoggedIn = false;

// ─────────────────────────────────────────────
// File Upload endpoint
// ─────────────────────────────────────────────
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No se subió ningún archivo' });
    }

    const filename = req.file.originalname.toLowerCase();
    let contacts = [];

    if (filename.endsWith('.pdf')) {
      contacts = await parsePDF(req.file.buffer);
    } else if (filename.endsWith('.xlsx') || filename.endsWith('.xls') || filename.endsWith('.csv')) {
      contacts = parseExcelOrCSV(req.file.buffer);
    } else {
      return res.status(400).json({ error: 'Formato de archivo no soportado. Subí un archivo Excel (.xlsx, .xls), CSV (.csv) o PDF (.pdf).' });
    }

    // De-duplicate contacts by email and instagram
    const uniqueContacts = [];
    const seen = new Set();
    contacts.forEach(c => {
      const key = `${c.email || ''}_${c.instagram || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueContacts.push(c);
      }
    });

    console.log(`📂 Archivo "${req.file.originalname}" procesado. ${uniqueContacts.length} contactos encontrados.`);
    res.json({ contacts: uniqueContacts });
  } catch (err) {
    console.error('Error al procesar el archivo:', err);
    res.status(500).json({ error: `Error al procesar el archivo: ${err.message}` });
  }
});

// ─────────────────────────────────────────────
// Instagram: Connect with real browser (Playwright)
// ─────────────────────────────────────────────
app.post('/api/instagram/connect', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Faltan credenciales de Instagram' });
  }

  // Kill previous session
  if (browser) {
    try { await browser.close(); } catch (_) {}
    browser = null;
    igPage = null;
    igLoggedIn = false;
    igUsername = null;
  }

  console.log(`🔐 Abriendo navegador para login de Instagram como @${username}...`);

  try {
    browser = await chromium.launch({
      channel: 'chrome', // use the system Chrome already installed
      headless: false,   // visible window — Instagram won't detect bot
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--start-maximized']
    });

    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      locale: 'es-AR'
    });

    igPage = await context.newPage();

    // Go to Instagram login
    await igPage.goto('https://www.instagram.com/accounts/login/', { waitUntil: 'networkidle' });
    await igPage.waitForTimeout(2000 + Math.random() * 1000);

    // Fill username
    await igPage.fill('input[name="username"]', username);
    await igPage.waitForTimeout(500 + Math.random() * 500);

    // Fill password
    await igPage.fill('input[name="password"]', password);
    await igPage.waitForTimeout(500 + Math.random() * 500);

    // Click login
    await igPage.click('button[type="submit"]');

    // Wait for navigation — up to 15s
    await igPage.waitForTimeout(5000);

    const currentUrl = igPage.url();
    console.log(`📍 URL después del login: ${currentUrl}`);

    // Check if we landed on a checkpoint/challenge
    if (currentUrl.includes('challenge') || currentUrl.includes('checkpoint')) {
      return res.status(400).json({
        error: '⚠️ Instagram pide verificación de seguridad (Checkpoint). El navegador está abierto en tu pantalla — completá la verificación manualmente y luego presioná "Reconectar" aquí.',
        checkpoint: true
      });
    }

    // Check if login failed (still on login page)
    if (currentUrl.includes('login')) {
      return res.status(400).json({ error: 'Error: usuario o contraseña incorrectos.' });
    }

    // ✅ Logged in successfully
    igLoggedIn = true;
    igUsername = username;
    console.log(`✅ Login exitoso en Instagram como @${username}`);

    // Dismiss "Save login info" or notification popups if any
    try {
      const notNow = igPage.locator('text=Ahora no').first();
      if (await notNow.isVisible({ timeout: 3000 })) {
        await notNow.click();
        await igPage.waitForTimeout(1000);
      }
    } catch (_) {}

    try {
      const notNowEn = igPage.locator('text=Not Now').first();
      if (await notNowEn.isVisible({ timeout: 3000 })) {
        await notNowEn.click();
        await igPage.waitForTimeout(1000);
      }
    } catch (_) {}

    res.json({ success: true, message: `Conectado como @${username}` });
  } catch (err) {
    console.error('Error en login de Instagram:', err.message);
    if (browser) {
      try { await browser.close(); } catch (_) {}
      browser = null;
      igPage = null;
    }
    res.status(500).json({ error: `Error inesperado: ${err.message}` });
  }
});

// ─────────────────────────────────────────────
// Instagram: Reconnect after manual checkpoint
// ─────────────────────────────────────────────
app.post('/api/instagram/reconnect', async (req, res) => {
  if (!igPage) {
    return res.status(400).json({ error: 'No hay sesión de navegador activa.' });
  }
  const currentUrl = igPage.url();
  if (currentUrl.includes('challenge') || currentUrl.includes('checkpoint') || currentUrl.includes('login')) {
    return res.status(400).json({ error: 'Todavía estás en la pantalla de verificación. Completala en el navegador y volvé a intentar.' });
  }
  igLoggedIn = true;
  console.log(`✅ Sesión de Instagram reconectada como @${igUsername}`);
  res.json({ success: true, message: `Sesión activa como @${igUsername}` });
});

// ─────────────────────────────────────────────
// Instagram: Send DM via Playwright
// ─────────────────────────────────────────────
app.post('/api/instagram/send', async (req, res) => {
  const { targetUsername, message } = req.body;

  if (!targetUsername || !message) {
    return res.status(400).json({ error: 'Falta destinatario o mensaje' });
  }
  if (!igLoggedIn || !igPage) {
    return res.status(401).json({ error: 'Instagram no está conectado. Iniciá sesión en el paso de Configuración.' });
  }

  const cleanTarget = targetUsername.replace(/^@/, '').trim().toLowerCase();
  console.log(`✉️ Enviando DM de Instagram a @${cleanTarget}...`);

  try {
    // Navigate to the user's profile
    await igPage.goto(`https://www.instagram.com/${cleanTarget}/`, { waitUntil: 'networkidle', timeout: 30000 });
    await igPage.waitForTimeout(2000 + Math.random() * 1000);

    // Check profile exists
    const pageContent = await igPage.content();
    if (pageContent.includes("Sorry, this page") || pageContent.includes("Esta página no está disponible")) {
      return res.status(404).json({ error: `El usuario @${cleanTarget} no existe o tiene la cuenta privada.` });
    }

    // Click "Enviar mensaje" / "Message" button
    const msgBtn = igPage.locator('div[role="button"]:has-text("Enviar mensaje"), div[role="button"]:has-text("Message")').first();
    if (!(await msgBtn.isVisible({ timeout: 5000 }))) {
      return res.status(400).json({ error: `No se pudo encontrar el botón de mensaje para @${cleanTarget}. Puede que sea cuenta privada o no te siga.` });
    }
    await msgBtn.click();
    await igPage.waitForTimeout(3000 + Math.random() * 1500);

    // Type message in the DM input
    const msgInput = igPage.locator('div[aria-label="Mensaje"], div[placeholder*="Escribe"], textarea[placeholder*="Escribe"], div[contenteditable="true"]').last();
    await msgInput.waitFor({ timeout: 8000 });
    await msgInput.click();
    await igPage.waitForTimeout(500);
    await msgInput.type(message, { delay: 30 + Math.random() * 20 });
    await igPage.waitForTimeout(500 + Math.random() * 500);

    // Press Enter to send
    await igPage.keyboard.press('Enter');
    await igPage.waitForTimeout(2000);

    console.log(`✓ DM enviado a @${cleanTarget}`);
    res.json({ success: true, message: `DM enviado a @${cleanTarget}` });
  } catch (err) {
    console.error(`✗ Error enviando DM a @${cleanTarget}:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────
// Instagram: Disconnect
// ─────────────────────────────────────────────
app.post('/api/instagram/disconnect', async (req, res) => {
  if (browser) {
    try { await browser.close(); } catch (_) {}
  }
  browser = null;
  igPage = null;
  igLoggedIn = false;
  igUsername = null;
  console.log('🔓 Instagram desconectado');
  res.json({ success: true, message: 'Instagram desconectado exitosamente' });
});

// ─────────────────────────────────────────────
// Health check
// ─────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    instagramConnected: igLoggedIn,
    instagramUser: igUsername
  });
});

app.listen(PORT, () => {
  console.log(`\n🚀 Servidor de automatización corriendo en http://localhost:${PORT}`);
});
