const XLSX = require('xlsx');
const pdfParse = require('pdf-parse');

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const FORBIDDEN_WORDS = [
  'jquery', 'bootstrap', 'swiper', 'fontawesome', 'npm', 'yarn', 'git',
  'analytics', 'sentry', 'webpack', 'react', 'vue', 'angular', 'node_modules',
  'placeholder', 'template', 'example', 'domain', 'test', 'correo', 'email',
  'yourdomain', 'tudominio', 'ejemplo', 'soporte', 'feedback', 'abuse',
  'donotreply', 'noreply', 'no-reply', 'mailer-daemon', 'postmaster', 'webmaster'
];

const FORBIDDEN_DOMAINS = [
  'wix.com', 'wixpress.com', 'sentry.io', 'cloudflare.com', 'example.com',
  'test.com', 'domain.com', 'gmail.con', 'hotmail.con', 'yahoo.con',
  'schema.org', 'google.com', 'facebook.com', 'instagram.com', 'youtube.com',
  'linkedin.com', 'twitter.com', 'pinterest.com', 'wikipedia.org',
  'tripadvisor.com', 'yelp.com', 'remax.com.ar', 'github.com'
];

const FORBIDDEN_TLDS = [
  'js', 'css', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'woff', 'woff2',
  'ttf', 'eot', 'mp3', 'mp4', 'webm', 'ico', 'json', 'map', 'zip', 'pdf',
  'tar', 'gz', 'exe', 'xml', 'html', 'php', 'aspx', 'txt', 'min', 'less', 'scss'
];

function isValidEmail(email) {
  if (!email || email.length < 6 || email.length > 80) return false;
  email = email.toLowerCase().trim();
  
  if (!EMAIL_REGEX.test(email)) return false;
  EMAIL_REGEX.lastIndex = 0;
  
  const [localPart, domainPart] = email.split('@');
  if (!localPart || !domainPart) return false;
  
  const parts = domainPart.split('.');
  const tld = parts.pop();
  if (parts.length === 0 || !tld) return false;
  if (FORBIDDEN_TLDS.includes(tld)) return false;
  
  if (/^[0-9.]+$/.test(domainPart)) return false;
  if (/\b\d+\.\d+\b/.test(domainPart)) return false;
  
  if (FORBIDDEN_DOMAINS.some(d => domainPart === d || domainPart.endsWith('.' + d))) return false;
  if (FORBIDDEN_WORDS.some(w => email.includes(w))) return false;
  if (localPart.length <= 1 || parts[0].length <= 1) return false;
  if (!/[a-z]/.test(domainPart)) return false;
  if (/^(.)\1+$/.test(localPart)) return false;
  if (/^(abc|123|qwer)/.test(localPart)) return false;
  
  return true;
}

function cleanIgHandle(val, isIgHeader = false) {
  if (!val) return null;
  val = String(val).trim();
  
  if (val.includes('instagram.com/')) {
    const match = val.match(/instagram\.com\/([a-zA-Z0-9._]{1,30})/i);
    if (match && match[1]) {
      return match[1].toLowerCase();
    }
  }
  
  if (val.startsWith('@')) {
    const username = val.substring(1);
    if (/^[a-zA-Z0-9._]{1,30}$/.test(username)) {
      if (['gmail', 'hotmail', 'yahoo', 'outlook', 'live', 'icloud', 'domain'].includes(username.toLowerCase())) {
        return null;
      }
      return username.toLowerCase();
    }
  }
  
  if (isIgHeader && /^[a-zA-Z0-9._]{3,30}$/.test(val)) {
    if (['gmail', 'hotmail', 'yahoo', 'outlook', 'live', 'icloud', 'domain'].includes(val.toLowerCase())) {
      return null;
    }
    return val.toLowerCase();
  }
  
  return null;
}

function cleanIgHandleInLine(line) {
  if (line.includes('instagram.com/')) {
    const match = line.match(/instagram\.com\/([a-zA-Z0-9._]{1,30})/i);
    if (match && match[1]) {
      return match[1].toLowerCase();
    }
  }
  
  const matches = line.match(/@([a-zA-Z0-9._]{1,30})/g);
  if (matches) {
    for (const match of matches) {
      const username = match.substring(1);
      if (!['gmail', 'hotmail', 'yahoo', 'outlook', 'live', 'icloud', 'domain', 'example', 'sentry'].includes(username.toLowerCase())) {
        return username.toLowerCase();
      }
    }
  }
  return null;
}

// Parse Excel or CSV
function parseExcelOrCSV(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const contacts = [];
  
  wb.SheetNames.forEach(name => {
    const ws = wb.Sheets[name];
    // Convert to JSON with headers to try to map columns
    const rows = XLSX.utils.sheet_to_json(ws, { header: 0, defval: '' });
    
    rows.forEach(row => {
      let email = null;
      let instagram = null;
      
      // Try using header keys first
      Object.keys(row).forEach(key => {
        const val = row[key];
        const k = key.toLowerCase();
        if (k.includes('mail') || k.includes('correo')) {
          const str = String(val).trim();
          if (isValidEmail(str)) {
            email = str.toLowerCase();
          }
        }
        if (k.includes('ig') || k.includes('instagram') || k.includes('user') || k.includes('perfil') || k.includes('handle')) {
          const cleaned = cleanIgHandle(val, true);
          if (cleaned) instagram = cleaned;
        }
      });
      
      // Fallback: search values without headers
      if (!email || !instagram) {
        Object.values(row).forEach(val => {
          const str = String(val).trim();
          if (!email && isValidEmail(str)) {
            email = str.toLowerCase();
          }
          if (!instagram) {
            const cleaned = cleanIgHandle(str, false);
            if (cleaned) instagram = cleaned;
          }
        });
      }
      
      if (email || instagram) {
        contacts.push({ email, instagram });
      }
    });
  });
  
  return contacts;
}

// Parse PDF
async function parsePDF(buffer) {
  const data = await pdfParse(buffer);
  const contacts = [];
  const lines = data.text.split('\n');
  
  lines.forEach(line => {
    let email = null;
    let instagram = null;
    
    // Find email in line
    const emails = line.match(EMAIL_REGEX) || [];
    if (emails.length > 0) {
      const firstEmail = emails[0].trim().toLowerCase();
      if (isValidEmail(firstEmail)) {
        email = firstEmail;
      }
    }
    
    // Find Instagram handle in line
    const cleaned = cleanIgHandleInLine(line);
    if (cleaned) {
      instagram = cleaned;
    }
    
    if (email || instagram) {
      contacts.push({ email, instagram });
    }
  });
  
  return contacts;
}

module.exports = {
  parseExcelOrCSV,
  parsePDF
};
