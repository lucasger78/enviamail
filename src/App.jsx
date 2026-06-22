import React, { useState, useRef, useCallback } from 'react';
import emailjs from '@emailjs/browser';
import * as XLSX from 'xlsx';
import './App.css';

// ── Helpers ──────────────────────────────────────────────────────────────────
const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const IG_REGEX = /(?:@|instagram\.com\/)?([a-zA-Z0-9_.]{1,30})/g;
const IG_BLACKLIST = new Set(['com', 'www', 'http', 'https', 'gmail', 'yahoo', 'hotmail', 'outlook']);
const EMAIL_BLACKLIST = new Set(['noreply', 'no-reply', 'donotreply', 'webmaster', 'admin', 'info', 'support']);

// Netlify Function URL (works locally with netlify dev, and in production)
const IG_API = process.env.NODE_ENV === 'development'
  ? 'http://localhost:8888/api/instagram'
  : '/api/instagram';

const STEPS = ['Cargar Archivo', 'Templates', 'Configuración', 'Enviar'];

// Random intervals in minutes - no pattern, truly random
const RANDOM_INTERVALS = [1, 2, 3, 5];

function getRandomInterval() {
  const idx = Math.floor(Math.random() * RANDOM_INTERVALS.length);
  return RANDOM_INTERVALS[idx];
}

export default function App() {
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState('');
  const [contacts, setContacts] = useState([]);
  
  // Email Template State
  const [subject, setSubject] = useState('Información importante para vos');
  const [body, setBody] = useState(
    'Hola,\n\nTe escribimos desde nuestro equipo para contarte sobre nuestros servicios.\n\nPodés responder este email si tenés alguna consulta.\n\nSaludos,\nLucas'
  );
  
  // Instagram Template State
  const [igBody, setIgBody] = useState(
    'Hola @{{instagram}}, ¿cómo estás? Te escribimos para contarte sobre nuestros servicios. Si te interesa, respondénos por acá. ¡Saludos!'
  );

  // EmailJS Credentials
  const [publicKey, setPublicKey] = useState(process.env.REACT_APP_EMAILJS_PUBLIC_KEY || '');
  const [serviceId, setServiceId] = useState(process.env.REACT_APP_EMAILJS_SERVICE_ID || '');
  const [templateId, setTemplateId] = useState(process.env.REACT_APP_EMAILJS_TEMPLATE_ID || '');

  // Instagram Credentials & Session State
  const [igUser, setIgUser] = useState('the_evolutionok');
  const [igPassword, setIgPassword] = useState('');
  const [igConnecting, setIgConnecting] = useState(false);
  const [igConnected, setIgConnected] = useState(false);
  const [igConnectionError, setIgConnectionError] = useState('');
  const [igSessionCookies, setIgSessionCookies] = useState('');
  const [igUserId, setIgUserId] = useState('');

  // Queue & Running State
  const [queue, setQueue] = useState([]);
  const [running, setRunning] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [nextInterval, setNextInterval] = useState(null);
  const [log, setLog] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const timerRef = useRef(null);
  const countdownRef = useRef(null);
  const queueRef = useRef([]);
  const runningRef = useRef(false);

  React.useEffect(() => { queueRef.current = queue; }, [queue]);
  React.useEffect(() => { runningRef.current = running; }, [running]);

  // ── Client-side file parsing (no backend needed) ─────────────────────────
  async function onFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    setFileName(file.name);
    setUploading(true);
    setUploadError('');
    setContacts([]);

    try {
      const filename = file.name.toLowerCase();
      let rawText = '';
      let contacts = [];

      if (filename.endsWith('.xlsx') || filename.endsWith('.xls')) {
        // Excel → read every cell as text and extract emails/instagrams
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const rows = [];
        wb.SheetNames.forEach(name => {
          const ws = wb.Sheets[name];
          const data = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          data.forEach(row => rows.push(row.join(' ')));
        });
        rawText = rows.join('\n');
      } else if (filename.endsWith('.csv')) {
        rawText = await file.text();
      } else if (filename.endsWith('.pdf')) {
        // PDF: read as ArrayBuffer and extract text using basic byte reading
        // We'll use a simple approach — extract readable ASCII strings from the PDF
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let str = '';
        for (let i = 0; i < bytes.length; i++) {
          const c = bytes[i];
          if (c >= 32 && c < 127) str += String.fromCharCode(c);
          else if (c === 10 || c === 13) str += ' ';
        }
        rawText = str;
      } else {
        throw new Error('Formato no soportado. Usá Excel (.xlsx), CSV (.csv) o PDF (.pdf).');
      }

      // Extract emails
      const emailMatches = [...new Set(rawText.match(EMAIL_REGEX) || [])];
      const cleanEmails = emailMatches.filter(em => {
        const local = em.split('@')[0].toLowerCase();
        return !EMAIL_BLACKLIST.has(local);
      });

      // Extract Instagram handles — look for @username patterns
      const igHandles = new Set();
      const igPattern = /@([a-zA-Z0-9_.]{3,30})/g;
      let igMatch;
      while ((igMatch = igPattern.exec(rawText)) !== null) {
        const handle = igMatch[1].toLowerCase();
        if (!IG_BLACKLIST.has(handle)) igHandles.add(handle);
      }

      // Pair emails and instagrams row by row first, then fill remaining
      const lines = rawText.split(/\n|\r/);
      const paired = [];
      const usedEmails = new Set();
      const usedIG = new Set();

      lines.forEach(line => {
        const lineEmails = (line.match(EMAIL_REGEX) || []).filter(em => !EMAIL_BLACKLIST.has(em.split('@')[0].toLowerCase()));
        const lineIG = [];
        let m;
        const lp = /@([a-zA-Z0-9_.]{3,30})/g;
        while ((m = lp.exec(line)) !== null) {
          if (!IG_BLACKLIST.has(m[1].toLowerCase())) lineIG.push(m[1].toLowerCase());
        }
        if (lineEmails.length > 0 || lineIG.length > 0) {
          paired.push({
            email: lineEmails[0] || '',
            instagram: lineIG[0] || '',
          });
          if (lineEmails[0]) usedEmails.add(lineEmails[0]);
          if (lineIG[0]) usedIG.add(lineIG[0]);
        }
      });

      // Add unpaired emails
      cleanEmails.filter(em => !usedEmails.has(em)).forEach(em => paired.push({ email: em, instagram: '' }));
      // Add unpaired instagrams
      [...igHandles].filter(ig => !usedIG.has(ig)).forEach(ig => paired.push({ email: '', instagram: ig }));

      // Deduplicate
      const seen = new Set();
      contacts = paired.filter(c => {
        const key = `${c.email}_${c.instagram}`;
        if (seen.has(key) || (!c.email && !c.instagram)) return false;
        seen.add(key);
        return true;
      });

      if (contacts.length === 0) throw new Error('No se encontraron emails ni usuarios de Instagram en el archivo.');

      setContacts(contacts);
      setQueue(
        contacts.map((c, i) => ({
          id: i,
          email: c.email || '',
          instagram: c.instagram || '',
          emailStatus: c.email ? 'pending' : 'skipped',
          igStatus: c.instagram ? 'pending' : 'skipped',
        }))
      );
      addLog(`📂 Se cargaron ${contacts.length} contactos desde ${file.name}`, 'info');
    } catch (err) {
      setUploadError(err.message || 'Error al procesar el archivo.');
      setFileName('');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  function addLog(msg, type = 'info') {
    const time = new Date().toLocaleTimeString('es-AR');
    setLog((prev) => [{ time, msg, type }, ...prev].slice(0, 50));
  }

  // Send Email JS action
  async function sendEmail(item) {
    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, emailStatus: 'sending' } : q))
    );
    try {
      await emailjs.send(
        serviceId,
        templateId,
        {
          to_email: item.email,
          subject: subject,
          message: body.replace(/\{\{email\}\}/g, item.email),
          from_name: 'Lucas',
          reply_to: 'lucasgconti@gmail.com',
        },
        publicKey
      );
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, emailStatus: 'sent' } : q))
      );
      addLog(`✓ Email enviado a ${item.email}`, 'success');
      return true;
    } catch (err) {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, emailStatus: 'error' } : q))
      );
      addLog(`✗ Error de Email a ${item.email}: ${err?.text || err?.message || 'Error desconocido'}`, 'error');
      return false;
    }
  }

  // ── Send Instagram DM via Netlify Function (stateless) ───────────────────
  async function sendInstagramDM(item) {
    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, igStatus: 'sending' } : q))
    );
    try {
      const formattedMsg = igBody.replace(/\{\{instagram\}\}/g, item.instagram);
      const response = await fetch(IG_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send',
          targetUsername: item.instagram,
          message: formattedMsg,
          sessionCookies: igSessionCookies,
          userId: igUserId,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error desconocido');
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, igStatus: 'sent' } : q))
      );
      addLog(`✓ DM de Instagram enviado a @${item.instagram}`, 'success');
      return true;
    } catch (err) {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, igStatus: 'error' } : q))
      );
      addLog(`✗ Error de Instagram a @${item.instagram}: ${err.message}`, 'error');
      return false;
    }
  }

  function startCountdown(seconds) {
    clearInterval(countdownRef.current);
    setCountdown(seconds);
    let s = seconds;
    countdownRef.current = setInterval(() => {
      s--;
      setCountdown(s);
      if (s <= 0) clearInterval(countdownRef.current);
    }, 1000);
  }

  // Schedule next contact processing using a setTimeout chain with a random interval
  const scheduleNext = useCallback(() => {
    // Find the next contact that has a pending operation (either email or Instagram)
    const nextItem = queueRef.current.find(
      (q) => q.emailStatus === 'pending' || q.igStatus === 'pending'
    );

    if (!nextItem) {
      stopSending();
      addLog('✓ Campaña completada exitosamente', 'success');
      return;
    }

    const randomMin = getRandomInterval();
    setNextInterval(randomMin);
    const delaySec = randomMin * 60;
    addLog(`⏱ Próximo envío en ${randomMin} min (aleatorio)`, 'info');
    startCountdown(delaySec);

    timerRef.current = setTimeout(async () => {
      if (!runningRef.current) return;

      // Process the email if pending
      if (nextItem.emailStatus === 'pending') {
        await sendEmail(nextItem);
      }

      // Process the Instagram DM if pending
      if (nextItem.igStatus === 'pending') {
        await sendInstagramDM(nextItem);
      }

      // Continue to next contact
      scheduleNext();
    }, delaySec * 1000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startSending() {
    const hasPendingEmails = queueRef.current.some((q) => q.emailStatus === 'pending');
    const hasPendingInstagrams = queueRef.current.some((q) => q.igStatus === 'pending');

    if (hasPendingEmails && (!publicKey || !serviceId || !templateId)) {
      alert('Completá las credenciales de EmailJS en el paso 3 para enviar emails.');
      return;
    }

    if (hasPendingInstagrams && !igConnected) {
      alert('Debés conectar tu cuenta de Instagram en el paso 3 de Configuración para enviar DMs.');
      return;
    }

    const first = queueRef.current.find(
      (q) => q.emailStatus === 'pending' || q.igStatus === 'pending'
    );

    if (!first) {
      alert('No hay envíos pendientes en la cola.');
      return;
    }

    setRunning(true);
    addLog('▶ Campaña iniciada (intervalos aleatorios: 1, 2, 3 o 5 min)', 'info');

    // Process the first contact immediately
    if (first.emailStatus === 'pending') {
      await sendEmail(first);
    }
    if (first.igStatus === 'pending') {
      await sendInstagramDM(first);
    }

    // Schedule the next items
    scheduleNext();
  }

  function stopSending() {
    clearTimeout(timerRef.current);
    clearInterval(countdownRef.current);
    setRunning(false);
    setCountdown(0);
    setNextInterval(null);
    addLog('■ Campaña detenida', 'info');
  }

  function resetQueue() {
    stopSending();
    setQueue(
      contacts.map((c, i) => ({
        id: i,
        email: c.email || '',
        instagram: c.instagram || '',
        emailStatus: c.email ? 'pending' : 'skipped',
        igStatus: c.instagram ? 'pending' : 'skipped',
      }))
    );
    setLog([]);
    addLog('↺ Cola de envíos reiniciada', 'info');
  }

  // ── Instagram: Connect via Netlify Function ─────────────────────────────
  async function connectInstagram() {
    if (!igUser.trim() || !igPassword.trim()) {
      setIgConnectionError('Ingresá el usuario y contraseña de Instagram.');
      return;
    }
    setIgConnecting(true);
    setIgConnectionError('');
    try {
      const response = await fetch(IG_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', username: igUser.trim(), password: igPassword.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al conectar con Instagram');
      // Store session cookies client-side (stateless serverless)
      setIgSessionCookies(data.sessionCookies || '');
      setIgUserId(data.userId || '');
      setIgConnected(true);
      addLog(`🔐 Instagram conectado como @${igUser}`, 'success');
    } catch (err) {
      setIgConnected(false);
      setIgConnectionError(err.message);
    } finally {
      setIgConnecting(false);
    }
  }

  function disconnectInstagram() {
    setIgConnected(false);
    setIgSessionCookies('');
    setIgUserId('');
    setIgPassword('');
    addLog('🔓 Instagram desconectado', 'info');
  }

  function removeContact(idToRemove) {
    const filtered = contacts.filter((_, idx) => idx !== idToRemove);
    setContacts(filtered);
    setQueue(
      filtered.map((c, i) => ({
        id: i,
        email: c.email || '',
        instagram: c.instagram || '',
        emailStatus: c.email ? 'pending' : 'skipped',
        igStatus: c.instagram ? 'pending' : 'skipped',
      }))
    );
  }

  // Campaign Metrics
  const emailSentCount = queue.filter((q) => q.emailStatus === 'sent').length;
  const emailPendingCount = queue.filter((q) => q.emailStatus === 'pending').length;
  const emailErrorCount = queue.filter((q) => q.emailStatus === 'error').length;

  const igSentCount = queue.filter((q) => q.igStatus === 'sent').length;
  const igPendingCount = queue.filter((q) => q.igStatus === 'pending').length;
  const igErrorCount = queue.filter((q) => q.igStatus === 'error').length;

  // Global Progress percentage
  const totalOperations = queue.reduce(
    (acc, q) => acc + (q.email ? 1 : 0) + (q.instagram ? 1 : 0),
    0
  );
  const completedOperations = queue.reduce(
    (acc, q) =>
      acc +
      (q.emailStatus === 'sent' || q.emailStatus === 'error' ? 1 : 0) +
      (q.igStatus === 'sent' || q.igStatus === 'error' ? 1 : 0),
    0
  );
  const progressPercent = totalOperations > 0 ? Math.round((completedOperations / totalOperations) * 100) : 0;

  const formatCountdown = (s) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${String(sec).padStart(2, '0')}`;
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="logo">
          <span className="logo-icon">✉</span>
          <span className="logo-text">Email & IG<br />Automation</span>
        </div>
        <nav className="nav">
          {STEPS.map((s, i) => (
            <button
              key={i}
              className={`nav-item ${step === i ? 'active' : ''} ${i > 0 && contacts.length === 0 ? 'disabled' : ''}`}
              onClick={() => contacts.length > 0 || i === 0 ? setStep(i) : null}
            >
              <span className="nav-num">{i + 1}</span>
              <span>{s}</span>
            </button>
          ))}
        </nav>
        {contacts.length > 0 && (
          <div className="sidebar-stats-extended">
            <div className="stat-row">
              <span className="stat-lbl">Contactos:</span>
              <span className="stat-val">{contacts.length}</span>
            </div>
            <div className="stat-row">
              <span className="stat-lbl">Con Email:</span>
              <span className="stat-val success">{contacts.filter(c => c.email).length}</span>
            </div>
            <div className="stat-row">
              <span className="stat-lbl">Con IG:</span>
              <span className="stat-val warn">{contacts.filter(c => c.instagram).length}</span>
            </div>
          </div>
        )}
      </aside>

      <main className="main">
        {step === 0 && (
          <div className="panel">
            <h2 className="panel-title">Cargar Base de Datos</h2>
            <p className="panel-desc">Subí tu archivo Excel (.xlsx, .xls), CSV (.csv) o documento PDF (.pdf). La app detectará automáticamente correos electrónicos y usuarios de Instagram organizándolos fila por fila.</p>

            <label className="upload-area">
              <input type="file" accept=".xlsx,.xls,.csv,.pdf" onChange={onFileChange} style={{ display: 'none' }} />
              <div className="upload-icon">📂</div>
              <div className="upload-main">{fileName || 'Hacé click para cargar tu archivo'}</div>
              <div className="upload-sub">Formatos soportados: Excel, CSV y PDF</div>
            </label>

            {uploading && (
              <div className="upload-progress-box">
                <span className="spinner spinner-blue" /> Procesando y analizando archivo en el servidor...
              </div>
            )}

            {uploadError && <div className="scrape-error">{uploadError}</div>}

            {contacts.length > 0 && (
              <div className="found-box">
                <div className="found-header">
                  <span className="found-count">Se detectaron {contacts.length} contactos únicos</span>
                </div>
                <div className="contacts-table-container">
                  <table className="contacts-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Email Detectado</th>
                        <th>Instagram Detectado</th>
                        <th>Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contacts.slice(0, 50).map((c, i) => (
                        <tr key={i}>
                          <td>{i + 1}</td>
                          <td className={c.email ? 'cell-highlight' : 'cell-empty'}>
                            {c.email || '— No detectado'}
                          </td>
                          <td className={c.instagram ? 'cell-highlight-ig' : 'cell-empty'}>
                            {c.instagram ? `@${c.instagram}` : '— No detectado'}
                          </td>
                          <td>
                            <button className="btn-table-remove" onClick={() => removeContact(i)}>Eliminar</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {contacts.length > 50 && (
                    <div className="table-more-info">Y {contacts.length - 50} contactos más...</div>
                  )}
                </div>
              </div>
            )}

            {contacts.length > 0 && (
              <button className="btn-primary" onClick={() => setStep(1)}>
                Siguiente: Redactar Templates →
              </button>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="panel">
            <h2 className="panel-title">Templates de Campaña</h2>
            <p className="panel-desc">Escribí los mensajes que vamos a mandar. Podés usar tags dinámicos como <code>{`{{email}}`}</code> e <code>{`{{instagram}}`}</code>.</p>

            <div className="templates-container">
              {/* Email Column */}
              <div className="template-column">
                <h3 className="template-sub-title">✉️ Plantilla de Email</h3>
                <div className="field">
                  <label className="field-label">Asunto del email</label>
                  <input
                    className="field-input"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Asunto"
                  />
                </div>
                <div className="field">
                  <label className="field-label">Cuerpo del email</label>
                  <textarea
                    className="field-textarea"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={8}
                    placeholder="Contenido del email"
                  />
                </div>
                <div className="preview-box">
                  <div className="preview-label">Vista Previa Email</div>
                  <div className="preview-subject"><strong>Asunto:</strong> {subject}</div>
                  <div className="preview-body">
                    {body.replace(/\{\{email\}\}/g, contacts.find(c => c.email)?.email || 'ejemplo@gmail.com')}
                  </div>
                </div>
              </div>

              {/* Instagram Column */}
              <div className="template-column">
                <h3 className="template-sub-title">📸 Plantilla de Instagram DM</h3>
                <div className="field">
                  <label className="field-label">Cuerpo del DM</label>
                  <textarea
                    className="field-textarea"
                    value={igBody}
                    onChange={(e) => setIgBody(e.target.value)}
                    rows={11}
                    placeholder="Escribí el DM de Instagram..."
                  />
                </div>
                <div className="preview-box">
                  <div className="preview-label">Vista Previa DM</div>
                  <div className="preview-body italic">
                    {igBody.replace(/\{\{instagram\}\}/g, contacts.find(c => c.instagram)?.instagram || 'inmobiliaria_ejemplo')}
                  </div>
                </div>
              </div>
            </div>

            <div className="btn-row">
              <button className="btn-secondary" onClick={() => setStep(0)}>← Atrás</button>
              <button className="btn-primary" onClick={() => setStep(2)}>Siguiente: Configuración →</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="panel">
            <h2 className="panel-title">Configuración de Cuentas</h2>
            <p className="panel-desc">Configurá las credenciales para el envío masivo de correos y DMs.</p>

            <div className="config-grid">
              {/* EmailJS Services */}
              <div className="config-card">
                <h3 className="config-card-title">✉️ Envío de Emails (EmailJS)</h3>
                <div className="field">
                  <label className="field-label">Public Key</label>
                  <input className="field-input" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="Ej: aBcDeFgH12345678" />
                </div>
                <div className="field">
                  <label className="field-label">Service ID</label>
                  <input className="field-input" value={serviceId} onChange={(e) => setServiceId(e.target.value)} placeholder="Ej: service_abc123" />
                </div>
                <div className="field">
                  <label className="field-label">Template ID</label>
                  <input className="field-input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="Ej: template_xyz789" />
                </div>
              </div>

              {/* Instagram API */}
              <div className="config-card">
                <h3 className="config-card-title">📸 Cuenta de Instagram</h3>
                {igConnected ? (
                  <div className="ig-status-connected">
                    <div className="ig-status-circle active" />
                    <div>
                      <strong>Instagram Conectado</strong>
                      <p>Envío activo desde: <strong>@{igUser}</strong></p>
                      <button className="btn-ig-disconnect" onClick={disconnectInstagram}>Desconectar cuenta</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="field">
                      <label className="field-label">Usuario de Instagram (sin @)</label>
                      <input className="field-input" value={igUser} onChange={(e) => setIgUser(e.target.value)} placeholder="Ej: mi_perfil_comercial" />
                    </div>
                    <div className="field">
                      <label className="field-label">Contraseña</label>
                      <input className="field-input" type="password" value={igPassword} onChange={(e) => setIgPassword(e.target.value)} placeholder="••••••••••••" />
                    </div>
                    <button className="btn-ig-connect" onClick={connectInstagram} disabled={igConnecting}>
                      {igConnecting ? <><span className="spinner" /> Conectando sesión...</> : 'Conectar Instagram'}
                    </button>
                    {igConnectionError && <div className="scrape-error mt-2">{igConnectionError}</div>}
                    <div className="warning-box">
                      ⚠️ <strong>Nota de Seguridad:</strong> El inicio de sesión automatizado en Instagram puede requerir que confirmes un código de seguridad (SMS o Email) en tu celular en el primer intento. Usar con precaución.
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="random-interval-box">
              <div className="random-interval-header">
                <span className="random-interval-icon">🎲</span>
                <div>
                  <strong>Intervalo Aleatorio de Seguridad</strong>
                  <p className="random-interval-desc">Cada envío (sea Email o DM) utilizará un delay aleatorio de <strong>1, 2, 3 o 5 minutos</strong> de forma secuencial y sin patrones para simular comportamiento humano.</p>
                </div>
              </div>
              <div className="random-interval-pills">
                {RANDOM_INTERVALS.map(m => (
                  <span key={m} className="interval-pill">{m} min</span>
                ))}
              </div>
            </div>

            <div className="btn-row">
              <button className="btn-secondary" onClick={() => setStep(1)}>← Atrás</button>
              <button className="btn-primary" onClick={() => setStep(3)}>Siguiente: Panel de Control →</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="panel">
            <h2 className="panel-title">Ejecución de Campaña</h2>

            {/* Campaign metrics summary */}
            <div className="campaign-summary-grid">
              <div className="summary-card">
                <h4>Emails</h4>
                <div className="summary-stats">
                  <div><span className="success">{emailSentCount}</span> Enviados</div>
                  <div><span className="warn">{emailPendingCount}</span> Pendientes</div>
                  <div><span className="danger">{emailErrorCount}</span> Errores</div>
                </div>
              </div>
              <div className="summary-card">
                <h4>Instagram DMs</h4>
                <div className="summary-stats">
                  <div><span className="success">{igSentCount}</span> Enviados</div>
                  <div><span className="warn">{igPendingCount}</span> Pendientes</div>
                  <div><span className="danger">{igErrorCount}</span> Errores</div>
                </div>
              </div>
            </div>

            <div className="progress-wrap">
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${progressPercent}%` }} />
              </div>
              <span className="progress-pct">{progressPercent}%</span>
            </div>

            {running && countdown > 0 && (
              <div className="timer-box">
                <span>⏱ Próximo envío en</span>
                <strong className="countdown">{formatCountdown(countdown)}</strong>
                {nextInterval && <span className="timer-detail">(intervalo: {nextInterval} min)</span>}
              </div>
            )}

            <div className="controls">
              {!running ? (
                <button className="btn-start" onClick={startSending} disabled={completedOperations === totalOperations}>
                  ▶ Iniciar Campaña Automatizada
                </button>
              ) : (
                <button className="btn-stop" onClick={stopSending}>
                  ■ Detener envíos
                </button>
              )}
              <button className="btn-secondary" onClick={resetQueue}>↺ Reiniciar cola</button>
            </div>

            <div className="queue-section">
              <div className="queue-header">
                <span>Cola de envíos</span>
                <span className="queue-count">{queue.length} contactos</span>
              </div>
              <div className="queue-list">
                {queue.map((item) => (
                  <div key={item.id} className="queue-item-complex">
                    <div className="queue-item-info">
                      <strong>Contacto #{item.id + 1}</strong>
                      <div className="queue-channels-details">
                        {item.email && <span className="channel-detail">✉️ {item.email}</span>}
                        {item.instagram && <span className="channel-detail">📸 @{item.instagram}</span>}
                      </div>
                    </div>
                    <div className="queue-status-badges">
                      {item.email && (
                        <span className={`badge badge-${item.emailStatus}`}>
                          Email: {item.emailStatus === 'pending' && 'Pendiente'}
                          {item.emailStatus === 'sending' && 'Enviando...'}
                          {item.emailStatus === 'sent' && '✓ Enviado'}
                          {item.emailStatus === 'error' && '✗ Error'}
                        </span>
                      )}
                      {item.instagram && (
                        <span className={`badge badge-${item.igStatus}`}>
                          IG: {item.igStatus === 'pending' && 'Pendiente'}
                          {item.igStatus === 'sending' && 'Enviando...'}
                          {item.igStatus === 'sent' && '✓ Enviado'}
                          {item.igStatus === 'error' && '✗ Error'}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {log.length > 0 && (
              <div className="log-section">
                <div className="log-header">Registro de actividad</div>
                <div className="log-list">
                  {log.map((l, i) => (
                    <div key={i} className={`log-item log-${l.type}`}>
                      <span className="log-time">{l.time}</span>
                      <span>{l.msg}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
