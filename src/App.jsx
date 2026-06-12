import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import emailjs from '@emailjs/browser';
import './App.css';

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const STEPS = ['Datos', 'Template', 'Configuración', 'Enviar'];

function extractEmails(data) {
  const text = JSON.stringify(data);
  const found = text.match(EMAIL_REGEX) || [];
  return [...new Set(found)];
}

export default function App() {
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState('');
  const [emails, setEmails] = useState([]);
  const [subject, setSubject] = useState('Información importante para vos');
  const [body, setBody] = useState(
    'Hola,\n\nTe escribimos desde nuestro equipo para contarte sobre nuestros servicios.\n\nPodés responder este email si tenés alguna consulta.\n\nSaludos,\nLucas'
  );
  const [publicKey, setPublicKey] = useState(process.env.REACT_APP_EMAILJS_PUBLIC_KEY || '');
  const [serviceId, setServiceId] = useState(process.env.REACT_APP_EMAILJS_SERVICE_ID || '');
  const [templateId, setTemplateId] = useState(process.env.REACT_APP_EMAILJS_TEMPLATE_ID || '');
  const [intervalMin, setIntervalMin] = useState(3);
  const [queue, setQueue] = useState([]);
  const [running, setRunning] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [log, setLog] = useState([]);

  const timerRef = useRef(null);
  const countdownRef = useRef(null);
  const queueRef = useRef([]);
  const runningRef = useRef(false);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const wb = XLSX.read(ev.target.result, { type: 'binary' });
      const allData = [];
      wb.SheetNames.forEach((name) => {
        const ws = wb.Sheets[name];
        const json = XLSX.utils.sheet_to_json(ws, { header: 1 });
        allData.push(...json);
      });
      const found = extractEmails(allData);
      setEmails(found);
      setQueue(found.map((em) => ({ email: em, status: 'pending' })));
    };
    reader.readAsBinaryString(file);
  }

  function handleCSV(e) {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const found = extractEmails(ev.target.result);
      setEmails(found);
      setQueue(found.map((em) => ({ email: em, status: 'pending' })));
    };
    reader.readAsText(file);
  }

  function onFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (file.name.endsWith('.csv')) handleCSV(e);
    else handleFile(e);
    e.target.value = '';
  }

  function addLog(msg, type = 'info') {
    const time = new Date().toLocaleTimeString('es-AR');
    setLog((prev) => [{ time, msg, type }, ...prev].slice(0, 50));
  }

  async function sendEmail(item) {
    setQueue((prev) =>
      prev.map((q) => (q.email === item.email ? { ...q, status: 'sending' } : q))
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
        prev.map((q) => (q.email === item.email ? { ...q, status: 'sent' } : q))
      );
      addLog(`✓ Enviado a ${item.email}`, 'success');
    } catch (err) {
      setQueue((prev) =>
        prev.map((q) => (q.email === item.email ? { ...q, status: 'error' } : q))
      );
      addLog(`✗ Error enviando a ${item.email}: ${err?.text || err?.message || 'Error desconocido'}`, 'error');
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

  function startSending() {
    if (!publicKey || !serviceId || !templateId) {
      alert('Completá las credenciales de EmailJS en el paso 3.');
      return;
    }
    const pending = queueRef.current.find((q) => q.status === 'pending');
    if (!pending) {
      alert('No hay emails pendientes en la cola.');
      return;
    }
    setRunning(true);
    addLog('▶ Envíos iniciados', 'info');
    const intervalMs = intervalMin * 60 * 1000;

    const next = queueRef.current.find((q) => q.status === 'pending');
    if (next) {
      sendEmail(next);
      startCountdown(intervalMin * 60);
    }

    timerRef.current = setInterval(() => {
      const nextItem = queueRef.current.find((q) => q.status === 'pending');
      if (!nextItem) {
        stopSending();
        addLog('✓ Cola completada', 'success');
        return;
      }
      sendEmail(nextItem);
      startCountdown(intervalMin * 60);
    }, intervalMs);
  }

  function stopSending() {
    clearInterval(timerRef.current);
    clearInterval(countdownRef.current);
    setRunning(false);
    setCountdown(0);
    addLog('■ Envíos detenidos', 'info');
  }

  function resetQueue() {
    stopSending();
    setQueue(emails.map((em) => ({ email: em, status: 'pending' })));
    setLog([]);
    addLog('↺ Cola reiniciada', 'info');
  }

  const sent = queue.filter((q) => q.status === 'sent').length;
  const pending = queue.filter((q) => q.status === 'pending').length;
  const errors = queue.filter((q) => q.status === 'error').length;
  const progress = queue.length > 0 ? Math.round((sent / queue.length) * 100) : 0;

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
          <span className="logo-text">Email<br />Automation</span>
        </div>
        <nav className="nav">
          {STEPS.map((s, i) => (
            <button
              key={i}
              className={`nav-item ${step === i ? 'active' : ''} ${i > 0 && emails.length === 0 ? 'disabled' : ''}`}
              onClick={() => emails.length > 0 || i === 0 ? setStep(i) : null}
            >
              <span className="nav-num">{i + 1}</span>
              <span>{s}</span>
            </button>
          ))}
        </nav>
        {queue.length > 0 && (
          <div className="sidebar-stats">
            <div className="stat"><span className="stat-val">{queue.length}</span><span className="stat-lbl">Total</span></div>
            <div className="stat"><span className="stat-val success">{sent}</span><span className="stat-lbl">Enviados</span></div>
            <div className="stat"><span className="stat-val warn">{pending}</span><span className="stat-lbl">Pendientes</span></div>
          </div>
        )}
      </aside>

      <main className="main">

        {step === 0 && (
          <div className="panel">
            <h2 className="panel-title">Cargar planilla</h2>
            <p className="panel-desc">Subí tu archivo Excel o CSV. La app va a detectar automáticamente todos los emails.</p>

            <label className="upload-area">
              <input type="file" accept=".xlsx,.xls,.csv" onChange={onFileChange} style={{ display: 'none' }} />
              <div className="upload-icon">📂</div>
              <div className="upload-main">{fileName || 'Hacé click para cargar un archivo'}</div>
              <div className="upload-sub">Formatos soportados: .xlsx, .xls, .csv</div>
            </label>

            {emails.length > 0 && (
              <div className="found-box">
                <div className="found-header">
                  <span className="found-count">{emails.length} emails detectados</span>
                  <span className="found-file">en {fileName}</span>
                </div>
                <div className="chips">
                  {emails.slice(0, 30).map((em) => (
                    <span key={em} className="chip">{em}</span>
                  ))}
                  {emails.length > 30 && (
                    <span className="chip chip-more">+{emails.length - 30} más</span>
                  )}
                </div>
              </div>
            )}

            {emails.length > 0 && (
              <button className="btn-primary" onClick={() => setStep(1)}>
                Siguiente: Armar template →
              </button>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="panel">
            <h2 className="panel-title">Template de email</h2>
            <p className="panel-desc">Escribí el asunto y el cuerpo. Podés usar <code>{'{{email}}'}</code> para insertar el email del destinatario.</p>

            <div className="field">
              <label className="field-label">Asunto del email</label>
              <input
                className="field-input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Asunto del email"
              />
            </div>

            <div className="field">
              <label className="field-label">Cuerpo del mensaje</label>
              <textarea
                className="field-textarea"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={10}
                placeholder="Escribí tu mensaje..."
              />
            </div>

            <div className="preview-box">
              <div className="preview-label">Vista previa</div>
              <div className="preview-subject"><strong>Asunto:</strong> {subject}</div>
              <div className="preview-body">{body.replace(/\{\{email\}\}/g, emails[0] || 'ejemplo@gmail.com')}</div>
            </div>

            <div className="btn-row">
              <button className="btn-secondary" onClick={() => setStep(0)}>← Atrás</button>
              <button className="btn-primary" onClick={() => setStep(2)}>Siguiente: Configuración →</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="panel">
            <h2 className="panel-title">Configuración</h2>

            <div className="info-box">
              <strong>¿Cómo obtener las credenciales?</strong>
              <ol className="steps-list">
                <li>Entrá a <a href="https://www.emailjs.com" target="_blank" rel="noreferrer">emailjs.com</a> y creá una cuenta gratis</li>
                <li>En "Email Services" conectá tu Gmail (<code>lucasgconti@gmail.com</code>)</li>
                <li>En "Email Templates" creá un template con las variables: <code>{'{{to_email}}'}</code>, <code>{'{{subject}}'}</code>, <code>{'{{message}}'}</code></li>
                <li>Copiá tu Public Key desde "Account" → "General"</li>
              </ol>
            </div>

            <div className="field">
              <label className="field-label">Public Key</label>
              <input className="field-input" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="Ej: aBcDeFgH1234567890" />
            </div>
            <div className="field">
              <label className="field-label">Service ID</label>
              <input className="field-input" value={serviceId} onChange={(e) => setServiceId(e.target.value)} placeholder="Ej: service_abc123" />
            </div>
            <div className="field">
              <label className="field-label">Template ID</label>
              <input className="field-input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="Ej: template_xyz789" />
            </div>

            <div className="field">
              <label className="field-label">Intervalo entre emails: <strong>{intervalMin} minuto{intervalMin !== 1 ? 's' : ''}</strong></label>
              <input
                type="range"
                min="1"
                max="10"
                value={intervalMin}
                onChange={(e) => setIntervalMin(Number(e.target.value))}
                className="slider"
              />
              <div className="slider-labels"><span>1 min</span><span>10 min</span></div>
            </div>

            <div className="btn-row">
              <button className="btn-secondary" onClick={() => setStep(1)}>← Atrás</button>
              <button className="btn-primary" onClick={() => setStep(3)}>Siguiente: Enviar →</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="panel">
            <h2 className="panel-title">Envíos automáticos</h2>

            <div className="metrics-row">
              <div className="metric"><div className="metric-val">{queue.length}</div><div className="metric-lbl">Total</div></div>
              <div className="metric"><div className="metric-val" style={{ color: '#22c55e' }}>{sent}</div><div className="metric-lbl">Enviados</div></div>
              <div className="metric"><div className="metric-val" style={{ color: '#f59e0b' }}>{pending}</div><div className="metric-lbl">Pendientes</div></div>
              <div className="metric"><div className="metric-val" style={{ color: '#ef4444' }}>{errors}</div><div className="metric-lbl">Errores</div></div>
            </div>

            <div className="progress-wrap">
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
              <span className="progress-pct">{progress}%</span>
            </div>

            {running && countdown > 0 && (
              <div className="timer-box">
                <span>⏱ Próximo envío en</span>
                <strong className="countdown">{formatCountdown(countdown)}</strong>
              </div>
            )}

            <div className="controls">
              {!running ? (
                <button className="btn-start" onClick={startSending} disabled={pending === 0}>
                  ▶ Iniciar envíos automáticos
                </button>
              ) : (
                <button className="btn-stop" onClick={stopSending}>
                  ■ Detener
                </button>
              )}
              <button className="btn-secondary" onClick={resetQueue}>↺ Reiniciar cola</button>
            </div>

            <div className="queue-section">
              <div className="queue-header">
                <span>Cola de emails</span>
                <span className="queue-count">{queue.length} emails</span>
              </div>
              <div className="queue-list">
                {queue.map((item) => (
                  <div key={item.email} className={`queue-item status-${item.status}`}>
                    <span className="queue-email">{item.email}</span>
                    <span className={`badge badge-${item.status}`}>
                      {item.status === 'pending' && 'Pendiente'}
                      {item.status === 'sending' && 'Enviando...'}
                      {item.status === 'sent' && '✓ Enviado'}
                      {item.status === 'error' && '✗ Error'}
                    </span>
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
