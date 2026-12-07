// Event Registration + QR Check-in MVP
// Run: npm start  ->  http://localhost:3000
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const QRCode = require('qrcode');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || 'admin123';
const STAFF_PIN = process.env.STAFF_PIN || 'staff123';
const EVENT_NAME = process.env.EVENT_NAME || 'Horizon Summit Dubai 2027';

// ---------- Database ----------
const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'event.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  company TEXT,
  designation TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  token TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  approved_at TEXT
);
CREATE TABLE IF NOT EXISTS scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER,
  token TEXT,
  valid INTEGER NOT NULL,
  scanned_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER,
  to_email TEXT, subject TEXT, html TEXT,
  delivered INTEGER, info TEXT,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);

try { db.exec('ALTER TABLE scans ADD COLUMN scanned_by TEXT'); } catch { /* column exists */ }

// ---------- Email ----------
// Set SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/MAIL_FROM to send real email.
// Without them, emails are stored in the "Outbox" tab in the admin panel (demo mode).
const smtpOn = !!process.env.SMTP_HOST;
const transporter = smtpOn
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: +(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_PORT === '465',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  : null;

async function sendQrEmail(reg) {
  const png = await QRCode.toBuffer(reg.token, { width: 320, margin: 2 });
  const subject = `Your QR pass for ${EVENT_NAME}`;
  const html = `
  <div style="background:#f6f3ee;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#141a2e">
   <div style="max-width:520px;margin:auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e8e3da">
    <div style="background:#0b1226;padding:28px 28px 24px;text-align:center">
      <div style="color:#e9cf8b;font-size:11px;letter-spacing:3px;text-transform:uppercase">Your entry pass</div>
      <div style="color:#ffffff;font-size:24px;font-weight:bold;margin-top:8px;font-family:Georgia,serif">${EVENT_NAME}</div>
      <div style="color:#c9c9d6;font-size:13px;margin-top:6px">18 – 19 February 2027 · Grand Ballroom, Downtown Dubai</div>
    </div>
    <div style="padding:28px">
      <p style="font-size:16px;margin:0 0 10px">Hi <b>${esc(reg.full_name)}</b>,</p>
      <p style="line-height:1.6;margin:0 0 18px">Great news! Your registration has been <b style="color:#12805c">approved</b>. Below is your personal QR pass. Please show it at the entrance on the event day.</p>
      <div style="text-align:center;padding:18px;border:2px dashed #c9a24a;border-radius:14px">
        <img src="cid:qr" alt="Your QR pass" width="220" style="display:block;margin:auto"/>
        <div style="font-size:12px;color:#6b7086;margin-top:8px">${esc(reg.full_name)}</div>
      </div>
      <table style="width:100%;margin:20px 0;font-size:14px;border-collapse:collapse">
        <tr><td style="padding:6px 0;color:#6b7086">Date</td><td style="text-align:right"><b>18 – 19 Feb 2027</b></td></tr>
        <tr><td style="padding:6px 0;color:#6b7086">Doors open</td><td style="text-align:right"><b>8:30 AM (GST)</b></td></tr>
        <tr><td style="padding:6px 0;color:#6b7086">Venue</td><td style="text-align:right"><b>Grand Ballroom, Downtown Dubai</b></td></tr>
      </table>
      <p style="font-size:13px;color:#6b7086;line-height:1.6;margin:0">Please bring your Emirates ID or passport. This pass is personal and non-transferable, and you can re-enter with the same QR.</p>
      <p style="margin:22px 0 0">We look forward to seeing you in Dubai!<br/><b>The Horizon Summit Team</b></p>
    </div>
   </div>
  </div>`;
  let delivered = 0, info = 'Demo mode: SMTP not configured, stored in outbox';
  if (transporter) {
    try {
      const r = await transporter.sendMail({
        from: process.env.MAIL_FROM || process.env.SMTP_USER,
        to: reg.email, subject, html,
        attachments: [{ filename: 'qr.png', content: png, cid: 'qr' }],
      });
      delivered = 1; info = r.messageId;
    } catch (e) { info = 'Send failed: ' + e.message; }
  }
  const previewHtml = html.replace('cid:qr', 'data:image/png;base64,' + png.toString('base64'));
  db.prepare('INSERT INTO emails (registration_id,to_email,subject,html,delivered,info) VALUES (?,?,?,?,?,?)')
    .run(reg.id, reg.email, subject, previewHtml, delivered, info);
  return { delivered, info };
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Validation ----------
function validate(b) {
  const e = {};
  const name = (b.full_name || '').trim();
  const email = (b.email || '').trim().toLowerCase();
  const phone = (b.phone || '').trim();
  if (name.length < 2 || name.length > 80 || !/^[\p{L} .'-]+$/u.test(name)) e.full_name = 'Enter a valid full name (letters only, 2–80 chars).';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) e.email = 'Enter a valid email address.';
  if (!/^\+?[0-9 ()-]{7,20}$/.test(phone)) e.phone = 'Enter a valid phone number.';
  if ((b.company || '').length > 100) e.company = 'Too long.';
  if ((b.designation || '').length > 100) e.designation = 'Too long.';
  if (!b.consent) e.consent = 'You must accept to register.';
  return { e, data: { full_name: name, email, phone, company: (b.company || '').trim(), designation: (b.designation || '').trim() } };
}

// ---------- App ----------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Public: register
app.post('/api/register', (req, res) => {
  const { e, data } = validate(req.body || {});
  if (Object.keys(e).length) return res.status(400).json({ errors: e });
  if (db.prepare('SELECT 1 FROM registrations WHERE email=?').get(data.email))
    return res.status(409).json({ errors: { email: 'This email is already registered.' } });
  const r = db.prepare('INSERT INTO registrations (full_name,email,phone,company,designation) VALUES (?,?,?,?,?)')
    .run(data.full_name, data.email, data.phone, data.company, data.designation);
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});

// Scan / verify a QR code. Every scan is logged (valid or not). Used by staff and admin.
function doScan(req, res) {
  const token = String(req.body?.token || '').trim();
  const reg = token ? db.prepare('SELECT * FROM registrations WHERE token=?').get(token) : null;
  const valid = !!(reg && reg.status === 'approved');
  db.prepare('INSERT INTO scans (registration_id, token, valid, scanned_by) VALUES (?,?,?,?)')
    .run(reg?.id ?? null, token, valid ? 1 : 0, req.role);
  if (!valid) return res.json({ valid: false, reason: reg ? `Registration is ${reg.status}` : 'Unknown QR code' });
  const history = db.prepare('SELECT scanned_at FROM scans WHERE registration_id=? AND valid=1 ORDER BY id DESC').all(reg.id);
  const { full_name, email, phone, company, designation } = reg;
  res.json({ valid: true, attendee: { full_name, email, phone, company, designation }, scanCount: history.length, history });
}

// Staff: can only scan and see recent check-ins (no registrations, no approve/reject)
app.use('/api/staff', (req, res, next) => {
  const pin = req.get('x-pin');
  if (pin === STAFF_PIN) req.role = 'staff';
  else if (pin === ADMIN_PIN) req.role = 'admin';
  else return res.status(401).json({ error: 'Invalid staff PIN' });
  next();
});
app.get('/api/staff/ping', (req, res) => res.json({ ok: true, role: req.role }));
app.post('/api/staff/scan', doScan);
app.get('/api/staff/checkins', (req, res) => {
  res.json(db.prepare(`SELECT s.scanned_at, s.valid, r.full_name, r.company FROM scans s
    LEFT JOIN registrations r ON r.id=s.registration_id ORDER BY s.id DESC LIMIT 100`).all());
});

// Admin auth (simple PIN for demo)
app.use('/api/admin', (req, res, next) =>
  req.get('x-admin-pin') === ADMIN_PIN ? (req.role = 'admin', next()) : res.status(401).json({ error: 'Invalid admin PIN' }));

app.get('/api/admin/stats', (req, res) => {
  const c = s => db.prepare('SELECT COUNT(*) n FROM registrations WHERE status=?').get(s).n;
  res.json({
    total: db.prepare('SELECT COUNT(*) n FROM registrations').get().n,
    pending: c('pending'), approved: c('approved'), rejected: c('rejected'),
    checkedIn: db.prepare('SELECT COUNT(DISTINCT registration_id) n FROM scans WHERE valid=1').get().n,
    totalScans: db.prepare('SELECT COUNT(*) n FROM scans WHERE valid=1').get().n,
    smtp: smtpOn,
  });
});

app.get('/api/admin/registrations', (req, res) => {
  res.json(db.prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM scans s WHERE s.registration_id=r.id AND s.valid=1) scan_count,
           (SELECT MAX(scanned_at) FROM scans s WHERE s.registration_id=r.id AND s.valid=1) last_scan
    FROM registrations r ORDER BY r.id DESC`).all());
});

app.post('/api/admin/registrations/:id/approve', async (req, res) => {
  const reg = db.prepare('SELECT * FROM registrations WHERE id=?').get(req.params.id);
  if (!reg) return res.status(404).json({ error: 'Not found' });
  const token = reg.token || 'EVT-' + crypto.randomBytes(12).toString('hex');
  db.prepare("UPDATE registrations SET status='approved', token=?, approved_at=datetime('now') WHERE id=?").run(token, reg.id);
  const mail = await sendQrEmail({ ...reg, token });
  res.json({ ok: true, mail });
});

app.post('/api/admin/registrations/:id/reject', (req, res) => {
  db.prepare("UPDATE registrations SET status='rejected' WHERE id=?").run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/registrations/:id/qr', async (req, res) => {
  const reg = db.prepare('SELECT token FROM registrations WHERE id=?').get(req.params.id);
  if (!reg?.token) return res.status(404).json({ error: 'No QR' });
  res.json({ dataUrl: await QRCode.toDataURL(reg.token, { width: 300 }) });
});

app.get('/api/admin/registrations/:id/scans', (req, res) => {
  res.json(db.prepare('SELECT * FROM scans WHERE registration_id=? ORDER BY id DESC').all(req.params.id));
});

app.post('/api/admin/scan', doScan);

app.get('/api/admin/scans', (req, res) => {
  res.json(db.prepare(`SELECT s.*, r.full_name, r.email FROM scans s
    LEFT JOIN registrations r ON r.id=s.registration_id ORDER BY s.id DESC LIMIT 500`).all());
});

app.get('/api/admin/emails', (req, res) => {
  res.json(db.prepare('SELECT * FROM emails ORDER BY id DESC').all());
});

app.get('/api/admin/export.csv', (req, res) => {
  const rows = db.prepare(`SELECT r.id,r.full_name,r.email,r.phone,r.company,r.designation,r.status,r.created_at,r.approved_at,
    (SELECT COUNT(*) FROM scans s WHERE s.registration_id=r.id AND s.valid=1) scan_count FROM registrations r`).all();
  const head = Object.keys(rows[0] || { id: '' });
  const csv = [head.join(','), ...rows.map(r => head.map(h => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  res.type('text/csv').attachment('registrations.csv').send(csv);
});

app.listen(PORT, () => console.log(`Event app running on http://localhost:${PORT}  (admin PIN: ${ADMIN_PIN}, staff PIN: ${STAFF_PIN}, SMTP: ${smtpOn ? 'on' : 'demo outbox'})`));

// HTTPS (needed for phone cameras on the local network). Create certs with: npm run certs
const keyFile = path.join(__dirname, 'certs/key.pem'), certFile = path.join(__dirname, 'certs/cert.pem');
if (fs.existsSync(keyFile) && fs.existsSync(certFile)) {
  const HTTPS_PORT = process.env.HTTPS_PORT || 3443;
  require('https').createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, app)
    .listen(HTTPS_PORT, () => {
      const ips = Object.values(require('os').networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
      console.log(`HTTPS for phones: ${ips.map(ip => `https://${ip}:${HTTPS_PORT}`).join('  ') || `https://localhost:${HTTPS_PORT}`}`);
    });
}
