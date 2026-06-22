/**
 * Netlify Serverless Function — Instagram DM sender
 * Uses Instagram's private mobile API (same as the official app)
 * Native fetch (Node 18+) — no extra dependencies needed
 */

// ── Helpers ──────────────────────────────────────────────────────────────────


function generateDeviceId(seed) {
  // Simple deterministic hash from seed string (no crypto needed)
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i);
    hash |= 0;
  }
  return 'android-' + Math.abs(hash).toString(16).padStart(16, '0').substring(0, 16);
}

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

function generatePhoneId() { return generateUUID(); }

function sign(data) {
  // Instagram's older API versions accept unsigned requests too
  // We use a simple format that works for login
  return `ig_sig_key_version=4&signed_body=SIGNATURE.${encodeURIComponent(data)}`;
}

// ── Session store (in-memory per function invocation — Netlify is stateless)
// We persist session via cookies returned to the client, client sends them back
// ─────────────────────────────────────────────────────────────────────────────

const BASE_URL = 'https://i.instagram.com/api/v1';
const APP_VERSION = '269.0.0.18.75';
const USER_AGENT = `Instagram ${APP_VERSION} Android (28/9; 411dpi; 1080x2220; samsung; SM-G955F; dream2lte; samsungexynos8895; es_AR; 301840360)`;

// ── Handler ──────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'JSON inválido' }) };
  }

  const { action, username, password, targetUsername, message, sessionCookies } = body;

  // ── ACTION: login ──────────────────────────────────────────────────────────
  if (action === 'login') {
    if (!username || !password) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Faltan usuario o contraseña' }) };
    }

    const deviceId = generateDeviceId(username + password);
    const phoneId = generatePhoneId();
    const uuid = generateUUID();

    const loginPayload = JSON.stringify({
      jazoest: '21975',
      country_codes: '[{"country_code":"54","source":["default"]}]',
      phone_id: phoneId,
      enc_password: `#PWD_INSTAGRAM:0:${Math.floor(Date.now() / 1000)}:${password}`,
      username,
      adid: generateUUID(),
      guid: uuid,
      device_id: deviceId,
      google_tokens: '[]',
      login_attempt_count: '0',
    });

    try {
      const resp = await fetch(`${BASE_URL}/accounts/login/`, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-IG-App-ID': '567067343352427',
          'X-IG-Capabilities': '3brTvw==',
          'X-IG-Connection-Type': 'WIFI',
          'Accept-Language': 'es-AR',
          'Accept-Encoding': 'gzip, deflate',
        },
        body: sign(loginPayload),
      });

      const setCookie = resp.headers.raw()['set-cookie'] || [];
      const cookieStr = setCookie.map(c => c.split(';')[0]).join('; ');

      const data = await resp.json();

      if (data.status === 'ok' && data.logged_in_user) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            message: `Conectado como @${username}`,
            sessionCookies: cookieStr,
            userId: data.logged_in_user.pk,
          }),
        };
      }

      if (data.two_factor_required) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Tu cuenta tiene verificación de dos pasos (2FA) activa. Desactivala temporalmente en la app de Instagram.' }) };
      }

      if (data.challenge) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: '⚠️ Instagram pide verificación. Abrí la app de Instagram en tu celular, completá la verificación y volvé a intentar.' }) };
      }

      const errMsg = data.message || data.error_type || 'Error desconocido';
      return { statusCode: 400, headers, body: JSON.stringify({ error: `Login fallido: ${errMsg}` }) };

    } catch (err) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: `Error de red: ${err.message}` }) };
    }
  }

  // ── ACTION: send DM ────────────────────────────────────────────────────────
  if (action === 'send') {
    if (!sessionCookies || !targetUsername || !message) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Sesión, destinatario o mensaje faltante' }) };
    }

    const cleanTarget = targetUsername.replace(/^@/, '').trim().toLowerCase();

    try {
      // 1. Get user ID from username
      const searchResp = await fetch(`${BASE_URL}/users/search/?query=${cleanTarget}`, {
        headers: {
          'User-Agent': USER_AGENT,
          'Cookie': sessionCookies,
          'X-IG-App-ID': '567067343352427',
          'Accept-Language': 'es-AR',
        },
      });
      const searchData = await searchResp.json();

      if (!searchData.users || searchData.users.length === 0) {
        return { statusCode: 404, headers, body: JSON.stringify({ error: `No se encontró el usuario @${cleanTarget}` }) };
      }

      const targetUser = searchData.users.find(u => u.username === cleanTarget) || searchData.users[0];
      const recipientId = targetUser.pk.toString();

      // 2. Send DM
      const threadPayload = new URLSearchParams({
        recipient_users: `[[${recipientId}]]`,
        client_context: generateUUID(),
        text: message,
        is_shh_mode: '0',
      });

      const sendResp = await fetch(`${BASE_URL}/direct_v2/threads/broadcast/text/`, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Cookie': sessionCookies,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-IG-App-ID': '567067343352427',
          'Accept-Language': 'es-AR',
        },
        body: threadPayload.toString(),
      });

      const sendData = await sendResp.json();

      if (sendData.status === 'ok') {
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: `DM enviado a @${cleanTarget}` }) };
      }

      return { statusCode: 400, headers, body: JSON.stringify({ error: sendData.message || 'Error al enviar DM' }) };

    } catch (err) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
  }

  return { statusCode: 400, headers, body: JSON.stringify({ error: 'Acción no reconocida' }) };
};
