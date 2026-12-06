// منصة نور — الخادم
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const media = require('./lib/media');
const otp = require('./lib/otp');
const studies = require('./lib/studies');
const blob = require('./lib/blob');
const cost = require('./lib/cost');
const ai = require('./lib/ai');
const billing = require('./lib/billing');

const { db, save, uid, UPLOADS } = store;
// خطأ غير متوقع في طلب واحد لا يجب أن يُسقط الخادم كله
process.on('unhandledRejection', e => console.error('unhandledRejection:', e));
const compression = require('compression');
const loginGuard = require('./lib/loginguard');
const app = express();
app.use(compression({ filter: (req, res) => !/^\/api\/(files|s)\//.test(req.path) && compression.filter(req, res) }));
const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 7;

app.set('trust proxy', true);
app.disable('x-powered-by');
// ترويسات حماية عامة
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // يمنع عرض الموقع داخل موقع آخر (خداع النقر)؛ صفحات /m/ تُفتح داخل تطبيق الجوال
  if (!req.path.startsWith('/m/')) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  }
  next();
});
// فحص جاهزية الخادم (تستخدمه Cloudflare قبل توجيه الطلبات)
app.get('/health', (req, res) => res.json({ ok: true }));
// التحليل الذكي يرسل صور الدراسة (حتى 30MB)، وبقية الطلبات صغيرة
const jsonSmall = express.json({ limit: '1mb' }), jsonLarge = express.json({ limit: '30mb' });
app.use((req, res, next) => (/\/ai-analysis$/.test(req.path) ? jsonLarge : jsonSmall)(req, res, next));
// إيقاف التسجيل الجديد مؤقتاً (من لوحة الأدمن). الدخول وبقية المنصة تعمل كالمعتاد
const registrationOpen = () => !(db.settings && db.settings.registrationClosed);
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/auth/register' && !registrationOpen()) {
    return res.status(403).json({ error: 'registration_closed' });
  }
  next();
});
app.use((req, res, next) => {
  if (MAINTENANCE && req.method === 'POST' && /^\/api\/(auth\/register|files$|shares$)/.test(req.path)) {
    return res.status(503).json({ error: 'maintenance' });
  }
  next();
});

// ---------- أدوات مساعدة ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  if (u.role === 'patient') rest.planStatus = billing.planOf(db, u);
  return rest;
}
function log(req, userId, action, details = {}) {
  db.activity.unshift({
    id: uid(), userId, action, details,
    ip: req.ip, at: new Date().toISOString(),
  });
  if (db.activity.length > 5000) db.activity.length = 5000;
}
function shareKey(share) {
  return crypto.createHmac('sha256', store.SECRET).update('share:' + share.id + ':' + share.token).digest('hex').slice(0, 32);
}
function shareActive(s) {
  if (s.revoked || new Date(s.expiresAt) <= new Date()) return false;
  // عند تفعيل الدفع: انتهاء خطة المريض يوقف مشاركاته (والملفات تبقى)
  return billing.shareAllowed(db, s, db.users.find(u => u.id === s.ownerId));
}
function storedPath(name) { return path.join(UPLOADS, name); }
function sendStoredFile(req, res, file, download) {
  if (file.kind === 'dicom' && file.series) return sendStudy(req, res, file, download);
  const type = file.kind === 'pdf' ? 'application/pdf' : (file.mime || 'application/octet-stream');
  sendPath(res, storedPath(file.storedName), type, file.originalName, download);
}
const safeName = v => String(v || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'file';
// دراسة أشعة: ?series=رقم&slice=رقم لصورة، ?attachment=id لمرفق، ?download=1 للدراسة كاملة ZIP (مجلد لكل سلسلة)
function sendStudy(req, res, f, download) {
  if (req.query.attachment) {
    const a = (f.attachments || []).find(x => x.id === req.query.attachment);
    if (!a) return res.status(404).json({ error: 'not_found' });
    return sendPath(res, storedPath(a.storedName), a.mime || 'application/pdf', a.originalName, download);
  }
  if (download) {
    const entries = [];
    f.series.forEach((s, k) => {
      const dir = `${String(Number.isFinite(s.number) ? s.number : k + 1).padStart(2, '0')} ${safeName(s.description || s.modality || 'series')}`;
      const pad = String(s.slices.length).length;
      s.slices.forEach((x, i) => entries.push({ name: `${safeName(f.title)}/${dir}/${String(i + 1).padStart(Math.max(4, pad), '0')}.dcm`, read: () => blob.readUpload(UPLOADS, x.n) }));
    });
    (f.attachments || []).forEach(a => entries.push({ name: `${safeName(f.title)}/${safeName(a.originalName)}`, read: () => blob.readUpload(UPLOADS, a.storedName) }));
    return media.sendZip(res, entries, safeName(f.title) + '.zip').catch(e => { console.error('zip error', e.message); res.destroy(); });
  }
  const s = f.series[Math.min(Math.max(parseInt(req.query.series, 10) || 0, 0), f.series.length - 1)];
  if (!s) return res.status(404).json({ error: 'not_found' });
  const i = Math.min(Math.max(parseInt(req.query.slice, 10) || 0, 0), s.slices.length - 1);
  sendPath(res, storedPath(s.slices[i].n), 'application/dicom', `${i + 1}.dcm`, false);
}
// تسجيل المشاهدة مرة واحدة كل 10 دقائق لكل ملف (العارض يطلب مئات الصور)
const recentViews = new Map();
function shouldLogView(key) {
  const now = Date.now(), last = recentViews.get(key) || 0;
  if (now - last < 600e3) return false;
  recentViews.set(key, now);
  return true;
}
function sendPath(res, p, type, name, download) {
  const exists = fs.existsSync(p);
  if (!exists && !blob.enabled) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  if (exists) return res.sendFile(p, { headers: { 'Content-Type': type } });
  // على Cloudflare: الملف في R2
  res.setHeader('Content-Type', type);
  blob.pipeTo(res, path.basename(p), res.req.headers)
    .then(found => { if (!found && !res.headersSent) { res.removeHeader('Content-Disposition'); res.status(404).json({ error: 'not_found' }); } })
    .catch(() => { if (!res.headersSent) res.status(502).json({ error: 'server_error' }); else res.destroy(); });
}
function removeFileFromDisk(file) {
  for (const n of studies.storedNamesOf(file)) {
    try { fs.unlinkSync(storedPath(n)); } catch {}
    if (blob.enabled) blob.remove(blob.keyOf(n));
  }
}
function unlinkQuiet(p) { try { fs.unlinkSync(p); } catch {} }
// الحذف بقرار الأدمن: ما يحذفه المستخدم يُخفى فقط (سلة المحذوفات) ولا يُمسح إلا بقرار الأدمن
const live = f => f && !f.deletedAt;
const liveFile = id => { const f = db.files.find(x => x.id === id); return live(f) ? f : null; };

// قفل الأمان: على Render بدون قرص دائم لا نقبل بيانات جديدة (ستُمسح مع أول تحديث)
// رفع الفيديو متوقف (يستهلك ذاكرة ومساحة كبيرة). يُعاد تفعيله بـ NOOR_ALLOW_VIDEO=1
const ALLOW_VIDEO = process.env.NOOR_ALLOW_VIDEO === '1';
const MAINTENANCE = !!process.env.RENDER && !store.PERSISTENT && process.env.NOOR_ALLOW_TEMP !== '1';
if (MAINTENANCE) console.warn('🔒 وضع الصيانة: التسجيل والرفع والمشاركة متوقفة حتى يُربط القرص الدائم.');

// ---------- طابور ضغط الفيديو (ملف واحد في كل مرة) ----------
const videoQueue = [];
let videoBusy = false;
function enqueueVideo(id) { videoQueue.push(id); runVideoQueue(); }
async function runVideoQueue() {
  if (videoBusy || !videoQueue.length) return;
  videoBusy = true;
  const id = videoQueue.shift();
  const f = db.files.find(x => x.id === id);
  try {
    if (f && f.processing) {
      const r = await media.compressVideo(UPLOADS, f.storedName);
      const still = db.files.find(x => x.id === f.id);
      if (r && still) {
        unlinkQuiet(storedPath(still.storedName));
        Object.assign(still, { storedName: r.storedName, size: r.size, originalSize: r.originalSize, mime: r.mime, originalName: still.originalName.replace(/\.[^.]+$/, '') + '.mp4' });
      } else if (r) unlinkQuiet(storedPath(r.storedName));
      if (still) still.processing = false;
      save();
    }
  } catch (e) {
    console.error('video compression error', e);
    if (f) { f.processing = false; save(); }
  } finally {
    videoBusy = false;
    runVideoQueue();
  }
}

// ---------- الجلسات ----------
// تطبيق الجوال يرسل الجلسة في ترويسة Authorization: Bearer بدل الكوكي
const sidOf = req => {
  const h = String(req.headers.authorization || '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : parseCookies(req).noor_sid;
};
app.use((req, res, next) => {
  const sid = sidOf(req);
  const s = sid && db.sessions[sid];
  if (s && new Date(s.expires) > new Date()) {
    const u = db.users.find(x => x.id === s.userId);
    if (u && u.status === 'active') req.user = u;
  }
  next();
});
function auth(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'unauthorized' });
    if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    next();
  };
}
function startSession(res, user) {
  const sid = crypto.randomBytes(32).toString('hex');
  db.sessions[sid] = { userId: user.id, expires: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() };
  const secure = res.req && res.req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `noor_sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  // تطبيق الجوال يقرأ رمز الجلسة من الترويسة (المتصفح لا يحتاجه لأن الكوكي HttpOnly)
  if (res.req && res.req.headers['x-noor-client'] === 'app') res.setHeader('X-Noor-Token', sid);
  return sid;
}
// تذكرة قصيرة العمر لفتح صفحة من الموقع داخل التطبيق (مثل عارض الأشعة) بنفس الحساب
const webTickets = new Map();

// رقم النسخة: بصمة ملفات الواجهة، يُضاف لروابطها حتى يحفظها المتصفح ويجلب الجديد فقط بعد التحديث
const BUILD = crypto.createHash('sha1').update(Buffer.concat(
  ['app.js', 'i18n.js', 'styles.css', 'anon.js', 'viewer.js', 'build/viewer-pro.js', 'build/viewer-pro.css']
    .map(f => { try { return fs.readFileSync(path.join(__dirname, 'public', f)); } catch { return Buffer.alloc(0); } }))).digest('hex').slice(0, 12);
const INDEX_HTML = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8')
  .replace(/(src|href)="\/(app\.js|i18n\.js|styles\.css|anon\.js|viewer\.js)"/g, `$1="/$2?v=${BUILD}"`)
  .replace('</head>', `  <script>window.NOOR_BUILD = '${BUILD}';</script>\n</head>`);
function sendIndex(res) {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_HTML);
}

// ---------- رفع الملفات ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, f, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (/\.nii\.gz$/i.test(f.originalname) ? '.nii.gz' : path.extname(f.originalname).toLowerCase())),
  }),
  limits: { fileSize: 500 * 1024 * 1024, files: 3000 },
  fileFilter: (req, f, cb) => {
    // multer يقرأ أسماء الملفات بترميز latin1 — نعيدها إلى UTF-8 حتى تظهر الأسماء العربية
    f.originalname = Buffer.from(f.originalname, 'latin1').toString('utf8');
    cb(null, true); // يُتحقق من النوع بعد الحفظ (بعض ملفات الأشعة بلا امتداد)
  },
});

// ================= المصادقة =================
// التحقق بالجوال (Authentica) للمرضى والأطباء. الأدمن والحسابات التجريبية معفاة.
const needsOtp = u => ['patient', 'doctor'].includes(u.role) && !u.demo;
// الحسابات التجريبية: تعمل فقط على جهاز التطوير (أو إذا فُعّلت صراحة بـ NOOR_DEMO=1). على Render معطّلة تماماً
const DEMO = process.env.NOOR_DEMO === '1' || (!process.env.RENDER && process.env.NOOR_DEMO !== '0');
const phoneTaken = (phone, exceptId) => db.users.some(u => u.phone === phone && u.id !== exceptId);

function otpError(res, e) {
  const status = { otp_wait: 429, otp_rate_limited: 429, otp_send_failed: 502 }[e.code] || 400;
  return res.status(status).json({ error: e.code || 'server_error', wait: e.wait, remaining: e.remaining });
}
async function startOtp(req, res, c, extra = {}) {
  try {
    const devCode = await otp.sendCode(c, req.ip);
    if (!c.fake) log(req, c.userId || null, 'otp_sent', { purpose: c.purpose, phone: otp.maskPhone(c.phone) });
    save();
    res.json({ otpRequired: true, ...otp.publicChallenge(c, devCode), ...extra });
  } catch (e) {
    if (c.purpose === 'register' && e.code !== 'otp_wait') { otp.dropChallenge(c); if (c.onExpire) c.onExpire(); }
    otpError(res, e);
  }
}

app.post('/api/auth/register', upload.single('license'), (req, res) => {
  const { name, email, password, role, phone, specialty, licenseNumber } = req.body;
  const cleanup = () => req.file && fs.unlink(req.file.path, () => {});
  if (!name || !email || !password || !['patient', 'doctor'].includes(role)) {
    cleanup(); return res.status(400).json({ error: 'missing_fields' });
  }
  if (password.length < 8) { cleanup(); return res.status(400).json({ error: 'weak_password' }); }
  const em = String(email).trim().toLowerCase();
  const ph = otp.normalizePhone(phone);
  // الإيميل والجوال يبقيان محجوزين لحساب محذوف (يستطيع الأدمن استرجاعه بملفاته)
  if (db.users.some(u => u.status === 'deleted' && (u.email === em || (ph && u.phone === ph)))) { cleanup(); return res.status(409).json({ error: 'account_deleted' }); }
  if (db.users.some(u => u.email === em)) { cleanup(); return res.status(409).json({ error: 'email_taken' }); }
  if (!ph) { cleanup(); return res.status(400).json({ error: 'invalid_phone' }); }
  if (phoneTaken(ph)) { cleanup(); return res.status(409).json({ error: 'phone_taken' }); }
  const user = {
    id: uid(), name: String(name).trim(), email: em, phone: ph, phoneVerified: false,
    role, status: 'active', passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  // جاء من العارض المجاني؟ (رقم جهاز عشوائي فقط، لحساب نسبة التحويل)
  const vid = String(req.body.viewerId || '');
  if (VID_RE.test(vid) && db.viewerStats?.visitors?.[vid]) user.viaViewer = vid;
  if (role === 'doctor') {
    const lk = req.file && media.detectKind(req.file.path, req.file.originalname);
    if (!specialty || !licenseNumber || !req.file || !['pdf', 'image'].includes(lk)) { cleanup(); return res.status(400).json({ error: 'doctor_fields' }); }
    user.doctor = {
      specialty, licenseNumber, verification: 'pending',
      licenseFile: { storedName: req.file.filename, originalName: req.file.originalname, mime: req.file.mimetype, kind: lk },
    };
  }
  // لا يُنشأ الحساب إلا بعد التحقق من الجوال
  const c = otp.createChallenge('register', { phone: ph, pendingUser: user, onExpire: cleanup });
  startOtp(req, res, c);
});

function handleLogin(adminOnly) {
  return (req, res) => {
    const { email, password } = req.body || {};
    const em = String(email || '').trim().toLowerCase().slice(0, 200);
    // حماية من التخمين: إيقاف مؤقت بعد محاولات خاطئة كثيرة (لعنوان IP أو للحساب)
    const wait = loginGuard.blocked(req.ip, em, adminOnly);
    if (wait) return res.status(429).json({ error: 'too_many_attempts', minutes: wait });
    const u = db.users.find(x => x.email === em);
    // الأدمن يدخل من صفحته الخاصة فقط، ولا يدخل غيره منها
    const wrongDoor = u && (adminOnly ? u.role !== 'admin' : u.role === 'admin');
    if (!u || wrongDoor || (u.demo && !DEMO) || !checkPassword(String(password || ''), u.passwordHash)) {
      const locked = loginGuard.fail(req.ip, em, adminOnly);
      log(req, u ? u.id : null, locked ? 'login_locked' : 'login_failed', { email: em });
      save();
      if (locked) return res.status(429).json({ error: 'too_many_attempts', minutes: loginGuard.LOCK_MS / 60000 });
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    loginGuard.success(req.ip, em);
    if (u.status === 'deleted') return res.status(403).json({ error: 'account_deleted' });
    if (u.status !== 'active') return res.status(403).json({ error: 'account_suspended' });
    if (needsOtp(u)) {
      // حساب قديم بلا رقم موثّق: يضيف رقمه أولاً
      if (!u.phone || !u.phoneVerified) {
        const c = otp.createChallenge('add_phone', { userId: u.id });
        return res.json({ needPhone: true, challengeId: c.id, phone: u.phone || '' });
      }
      return startOtp(req, res, otp.createChallenge('login', { userId: u.id, phone: u.phone }));
    }
    startSession(res, u);
    log(req, u.id, adminOnly ? 'admin_login' : 'login');
    save();
    res.json({ user: publicUser(u) });
  };
}
app.post('/api/auth/login', handleLogin(false));
// دخول العرض التجريبي بضغطة زر (بدون كلمات مرور مكتوبة في الواجهة)
app.post('/api/auth/demo', (req, res) => {
  if (!DEMO) return res.status(404).json({ error: 'not_found' });
  const role = req.body?.role;
  const u = role === 'admin'
    ? db.users.find(x => x.role === 'admin' && x.email === 'admin@noor.app' && x.status === 'active')
    : db.users.find(x => x.demo && x.role === role && x.status === 'active' && (role !== 'doctor' || x.doctor?.verification === 'approved'));
  if (!u) return res.status(404).json({ error: 'not_found' });
  startSession(res, u);
  log(req, u.id, role === 'admin' ? 'admin_login' : 'login', { demo: true });
  save();
  res.json({ user: publicUser(u) });
});
app.post('/api/admin/login', handleLogin(true));

// إضافة رقم جوال لحساب قديم أثناء الدخول
app.post('/api/auth/otp/phone', (req, res) => {
  const c = otp.getChallenge(req.body?.challengeId);
  if (!c || c.purpose !== 'add_phone') return res.status(400).json({ error: 'otp_expired' });
  const ph = otp.normalizePhone(req.body.phone);
  if (!ph) return res.status(400).json({ error: 'invalid_phone' });
  if (phoneTaken(ph, c.userId)) return res.status(409).json({ error: 'phone_taken' });
  if (c.phone !== ph) { c.phone = ph; c.sentAt = 0; }
  startOtp(req, res, c);
});

// نسيت كلمة المرور: بالبريد أو الجوال. الرد واحد دائماً حتى لا يُكشف وجود الحساب
app.post('/api/auth/forgot', (req, res) => {
  const id = String(req.body?.identifier || '').trim();
  const ph = otp.normalizePhone(id);
  const u = db.users.find(x => ph ? x.phone === ph : x.email === id.toLowerCase());
  const valid = u && needsOtp(u) && u.status === 'active' && u.phone && u.phoneVerified;
  const c = otp.createChallenge('reset', valid ? { userId: u.id, phone: u.phone } : { fake: true, phone: ph || 'fake:' + id.toLowerCase().slice(0, 80) });
  log(req, valid ? u.id : null, 'password_reset_requested', { identifier: valid ? undefined : id.slice(0, 60) });
  startOtp(req, res, c);
});

// تغيير رقم الجوال من صفحة الحساب
app.post('/api/auth/phone', auth(), (req, res) => {
  const ph = otp.normalizePhone(req.body?.phone);
  if (!ph) return res.status(400).json({ error: 'invalid_phone' });
  if (phoneTaken(ph, req.user.id)) return res.status(409).json({ error: 'phone_taken' });
  if (req.user.role === 'admin') {
    req.user.phone = ph; save();
    return res.json({ user: publicUser(req.user) });
  }
  startOtp(req, res, otp.createChallenge('phone_change', { userId: req.user.id, phone: ph }));
});

app.post('/api/auth/otp/resend', (req, res) => {
  const c = otp.getChallenge(req.body?.challengeId);
  if (!c || !c.phone) return res.status(400).json({ error: 'otp_expired' });
  startOtp(req, res, c);
});

app.post('/api/auth/otp/verify', (req, res) => {
  const c = otp.getChallenge(req.body?.challengeId);
  if (!c) return res.status(400).json({ error: 'otp_expired' });
  if (c.purpose === 'reset') {
    const pw = String(req.body.newPassword || '');
    if (pw.length < 8) return res.status(400).json({ error: 'weak_password' });
  }
  try { otp.checkCode(c, req.body.code); }
  catch (e) {
    if (!c.fake) log(req, c.userId || null, 'otp_failed', { purpose: c.purpose, phone: otp.maskPhone(c.phone) });
    save();
    return otpError(res, e);
  }
  otp.dropChallenge(c);

  if (c.purpose === 'register') {
    if (!registrationOpen()) return res.status(403).json({ error: 'registration_closed' });
    const user = c.pendingUser;
    if (db.users.some(u => u.email === user.email)) return res.status(409).json({ error: 'email_taken' });
    if (phoneTaken(user.phone)) return res.status(409).json({ error: 'phone_taken' });
    user.phoneVerified = true;
    db.users.push(user);
    log(req, user.id, 'register', { role: user.role });
    startSession(res, user);
    save();
    return res.json({ user: publicUser(user) });
  }

  const u = db.users.find(x => x.id === c.userId);
  if (!u || u.status !== 'active') return res.status(400).json({ error: 'otp_expired' });
  if (c.purpose === 'login' || c.purpose === 'add_phone') {
    if (c.purpose === 'add_phone') {
      if (phoneTaken(c.phone, u.id)) return res.status(409).json({ error: 'phone_taken' });
      u.phone = c.phone; u.phoneVerified = true;
      log(req, u.id, 'phone_changed', { phone: otp.maskPhone(c.phone) });
    }
    startSession(res, u);
    log(req, u.id, 'login', { otp: true });
  } else if (c.purpose === 'reset') {
    u.passwordHash = hashPassword(String(req.body.newPassword));
    for (const [k, s] of Object.entries(db.sessions)) if (s.userId === u.id) delete db.sessions[k];
    startSession(res, u);
    log(req, u.id, 'password_reset');
  } else if (c.purpose === 'phone_change') {
    if (!req.user || req.user.id !== u.id) return res.status(401).json({ error: 'unauthorized' });
    if (phoneTaken(c.phone, u.id)) return res.status(409).json({ error: 'phone_taken' });
    u.phone = c.phone; u.phoneVerified = true;
    log(req, u.id, 'phone_changed', { phone: otp.maskPhone(c.phone) });
  }
  save();
  res.json({ user: publicUser(u) });
});

app.post('/api/auth/web-ticket', auth(), (req, res) => {
  const ticket = crypto.randomBytes(24).toString('base64url');
  webTickets.set(ticket, { userId: req.user.id, exp: Date.now() + 60e3 });
  for (const [k, v] of webTickets) if (v.exp < Date.now()) webTickets.delete(k);
  res.json({ ticket });
});
// يفتح التطبيق: /m/open?ticket=..&to=/m/view/ID — تُستهلك التذكرة مرة واحدة وتُنشأ جلسة كوكي للصفحة
app.get('/m/open', (req, res) => {
  const t = webTickets.get(String(req.query.ticket || ''));
  webTickets.delete(String(req.query.ticket || ''));
  const to = String(req.query.to || '');
  const u = t && t.exp > Date.now() && db.users.find(x => x.id === t.userId && x.status === 'active');
  // مسموح فقط: عارض الأشعة، أو فتح ملف (PDF/فيديو) في متصفح الجوال
  if (!u || !/^\/m\/view\/[\w-]+$|^\/api\/files\/[\w-]+\/content$/.test(to)) return res.status(403).send('Link expired');
  startSession(res, u);
  save();
  res.redirect(to);
});
app.get('/m/view/:id', (req, res) => sendIndex(res));

app.post('/api/auth/logout', (req, res) => {
  const sid = sidOf(req);
  if (sid) delete db.sessions[sid];
  res.setHeader('Set-Cookie', `noor_sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${req.secure ? '; Secure' : ''}`);
  save();
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => res.json({ user: publicUser(req.user), otpDevMode: otp.DEV_MODE, maintenance: MAINTENANCE, registrationOpen: registrationOpen(), demo: DEMO, allowVideo: ALLOW_VIDEO, aiEnabled: ai.ENABLED, billing: billing.publicSettings(db) }));

app.patch('/api/auth/me', auth(), (req, res) => {
  const { name, currentPassword, newPassword } = req.body || {};
  if (name) req.user.name = String(name).trim();
  if (newPassword) {
    if (!checkPassword(String(currentPassword || ''), req.user.passwordHash)) return res.status(400).json({ error: 'wrong_password' });
    if (newPassword.length < 8) return res.status(400).json({ error: 'weak_password' });
    req.user.passwordHash = hashPassword(newPassword);
    log(req, req.user.id, 'password_changed');
  }
  save();
  res.json({ user: publicUser(req.user) });
});

// ================= ملفات المريض =================
function canAccessFile(user, file) {
  if (!user || !live(file)) return false;
  if (file.ownerId === user.id) return true;
  if (user.role === 'doctor' && user.doctor?.verification === 'approved') {
    return db.shares.some(s => s.doctorId === user.id && shareActive(s) && s.fileIds.includes(file.id))
      || (db.opinions || []).some(o => o.doctorId === user.id && o.fileId === file.id && ['requested', 'in_progress', 'done'].includes(o.status));
  }
  return false;
}
function fileWithExtras(f) {
  const { series, attachments, storedName, studyKey, ...rest } = f;
  const extra = f.kind === 'dicom' && series ? studies.publicStudy(f) : {};
  return { ...rest, ...extra, notesCount: db.notes.filter(n => n.fileId === f.id).length };
}

app.get('/api/files', auth('patient'), (req, res) => {
  res.json({ files: db.files.filter(f => f.ownerId === req.user.id && live(f)).map(fileWithExtras) });
});

// الرفع: الملفات العادية بطاقة لكل ملف، وصور الأشعة تُجمع حسب الدراسة (وتُدمج مع الدراسة نفسها إن رُفعت سابقاً)
// الأقراص الكبيرة تُرفع على دفعات؛ كل دفعة تُضاف لنفس الدراسة تلقائياً. حقل attachments: تقارير PDF من القرص تُرفق بالدراسة
app.post('/api/files', auth('patient'), upload.fields([{ name: 'files', maxCount: 3000 }, { name: 'attachments', maxCount: 200 }]), async (req, res, next) => {
  const uploaded = req.files?.files || [];
  const attachFiles = req.files?.attachments || [];
  const all = [...uploaded, ...attachFiles];
  try {
    const { title, category, examDate, center, notes, acceptTerms } = req.body;
    // الموافقة على الشروط مطلوبة قبل أول رفع
    if (!req.user.termsAcceptedAt) {
      if (acceptTerms !== '1') { all.forEach(f => unlinkQuiet(f.path)); return res.status(400).json({ error: 'terms_required' }); }
      req.user.termsAcceptedAt = new Date().toISOString();
      log(req, req.user.id, 'terms_accepted');
    }
    if (!uploaded.length && !attachFiles.length) return res.status(400).json({ error: 'no_files' });

    const skipped = [], singles = [], dicoms = [];
    for (const f of uploaded) {
      const kind = media.detectKind(f.path, f.originalname);
      if (!kind) { unlinkQuiet(f.path); skipped.push({ name: f.originalname, reason: 'unsupported' }); continue; }
      if (kind === 'video' && !ALLOW_VIDEO) { unlinkQuiet(f.path); skipped.push({ name: f.originalname, reason: 'video_blocked' }); continue; }
      if (kind === 'dicom') {
        const meta = media.readDicomMeta(f.path);
        if (!meta) { unlinkQuiet(f.path); skipped.push({ name: f.originalname, reason: 'not_image' }); continue; }
        dicoms.push({ storedName: f.filename, size: fs.statSync(f.path).size, name: f.originalname, meta });
      } else singles.push({ f, kind });
    }

    // من تطبيق الجوال: تقارير PDF المرفوعة مع صور الأشعة في نفس الطلب تُرفق بالدراسة بدل بطاقة منفصلة
    if (req.body.attachPdfToStudy === '1' && dicoms.length) {
      for (const x of singles.filter(x => x.kind === 'pdf')) attachFiles.push(x.f);
      for (let i = singles.length - 1; i >= 0; i--) if (singles[i].kind === 'pdf') singles.splice(i, 1);
    }
    const now = new Date().toISOString();
    const cat = ['imaging', 'lab', 'report', 'prescription', 'other'].includes(category) ? category : 'other';
    const total = singles.length + (dicoms.length ? 1 : 0);
    const nameFor = fallback => (total === 1 && title) ? title : (title ? `${title} — ${fallback}` : fallback);
    const created = [];

    for (const { f, kind } of singles) {
      const file = {
        id: uid(), ownerId: req.user.id, title: nameFor(f.originalname), category: kind === 'nifti' ? 'imaging' : cat,
        examDate: examDate || '', center: center || '', notes: notes || '',
        originalName: f.originalname, storedName: f.filename, mime: media.MIME[path.extname(f.filename)] || f.mimetype,
        size: f.size, originalSize: f.size, kind, createdAt: now,
      };
      if (kind === 'image') {
        try { const r = await media.compressImage(UPLOADS, f.filename, f.originalname); if (r) Object.assign(file, r); }
        catch (e) { console.error('image compression skipped:', e.message); }
      }
      if (kind === 'video') file.processing = media.hasFfmpeg;
      db.files.push(file);
      created.push(file);
      log(req, req.user.id, 'file_uploaded', { fileId: file.id, title: file.title });
      if (file.processing) enqueueVideo(file.id);
    }

    let touched = [];
    if (dicoms.length) {
      const r = studies.ingest(db, req.user.id, dicoms, { title: title || '', examDate: examDate || '', center: center || '', notes: notes || '', now });
      r.duplicates.forEach(n => unlinkQuiet(storedPath(n)));
      if (r.duplicates.length) skipped.push({ name: `${r.duplicates.length}`, reason: 'duplicate' });
      r.created.forEach(st => log(req, req.user.id, 'file_uploaded', { fileId: st.id, title: st.title }));
      touched = r.touched.length ? r.touched : r.created;
      if (req.body.anonymized === '1') touched.forEach(st => { st.anonymized = true; });
    }

    // تقارير PDF من القرص: تُرفق بالدراسة (أو تُرفع كملف عادي إن لم توجد دراسة)
    const target = touched.slice().sort((a, b) => b.size - a.size)[0]
      || (req.body.studyId && db.files.find(x => x.id === req.body.studyId && x.ownerId === req.user.id && x.kind === 'dicom' && live(x)));
    for (const f of attachFiles) {
      if (media.detectKind(f.path, f.originalname) !== 'pdf') { unlinkQuiet(f.path); continue; }
      if (target) {
        target.attachments = target.attachments || [];
        target.attachments.push({ id: uid(), storedName: f.filename, originalName: f.originalname, mime: 'application/pdf', size: f.size, kind: 'pdf' });
        studies.refresh(target);
        if (!touched.includes(target)) touched.push(target);
      } else {
        const file = { id: uid(), ownerId: req.user.id, title: f.originalname, category: 'report', examDate: examDate || '', center: center || '', notes: '', originalName: f.originalname, storedName: f.filename, mime: 'application/pdf', size: f.size, originalSize: f.size, kind: 'pdf', createdAt: now };
        db.files.push(file); created.push(file);
      }
    }
    save();
    res.json({ files: [...created, ...touched.filter(x => !created.includes(x))].map(fileWithExtras), skipped });
  } catch (e) {
    const used = new Set(db.files.flatMap(x => studies.storedNamesOf(x)));
    all.forEach(f => { if (!used.has(f.filename)) unlinkQuiet(f.path); });
    next(e);
  }
});

app.patch('/api/files/:id', auth('patient'), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id && x.ownerId === req.user.id && live(x));
  if (!f) return res.status(404).json({ error: 'not_found' });
  for (const k of ['title', 'category', 'examDate', 'center', 'notes']) {
    if (req.body[k] !== undefined) f[k] = String(req.body[k]);
  }
  save();
  res.json({ file: fileWithExtras(f) });
});

app.delete('/api/files/:id', auth('patient'), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id && x.ownerId === req.user.id && live(x));
  if (!f) return res.status(404).json({ error: 'not_found' });
  // يختفي من حساب المريض ومن روابط المشاركة، ويبقى محفوظاً في سلة المحذوفات (مع ملاحظات الأطباء)
  f.deletedAt = new Date().toISOString(); f.deletedBy = req.user.id;
  db.shares.forEach(s => { s.fileIds = s.fileIds.filter(id => id !== f.id); });
  log(req, req.user.id, 'file_deleted', { fileId: f.id, title: f.title });
  save();
  res.json({ ok: true });
});

app.get('/api/files/:id', auth(), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f)) return res.status(404).json({ error: 'not_found' });
  res.json({ file: fileWithExtras(f), own: f.ownerId === req.user.id });
});

app.get('/api/files/:id/content', auth(), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f)) return res.status(404).json({ error: 'not_found' });
  if (f.ownerId !== req.user.id && shouldLogView(req.user.id + ':' + f.id)) {
    log(req, req.user.id, 'file_viewed_by_doctor', { fileId: f.id, title: f.title, ownerId: f.ownerId });
    save();
  }
  sendStoredFile(req, res, f, req.query.download === '1');
});

// ---------- التحليل الذكي (Claude) — مُعطّل حتى التفعيل، ويظهر «قريباً» ----------
const aiUsage = new Map(); // حد يومي لكل مستخدم
app.get('/api/files/:id/ai-analysis', auth(), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f)) return res.status(404).json({ error: 'not_found' });
  res.json({ enabled: ai.ENABLED, reports: (db.aiReports || []).filter(r => r.fileId === f.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
});
app.post('/api/files/:id/ai-analysis', auth(), async (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f) || f.kind !== 'dicom') return res.status(404).json({ error: 'not_found' });
  if (!ai.ENABLED) return res.status(503).json({ error: 'ai_coming_soon' });
  if (req.body?.consent !== true) return res.status(400).json({ error: 'ai_consent_required' });
  const day = new Date().toISOString().slice(0, 10), key = req.user.id + ':' + day;
  if ((aiUsage.get(key) || 0) >= 5) return res.status(429).json({ error: 'ai_daily_limit' });
  aiUsage.set(key, (aiUsage.get(key) || 0) + 1);
  try {
    const out = await ai.analyze(req.body.payload, { lang: req.body.lang === 'en' ? 'en' : 'ar' });
    const report = { id: uid(), fileId: f.id, userId: req.user.id, createdAt: new Date().toISOString(), model: out.model, result: out.result,
      images: req.body.payload.series.reduce((a, s) => a + s.images.length, 0), usage: out.usage ? { input: out.usage.input_tokens, output: out.usage.output_tokens } : null };
    db.aiReports = db.aiReports || [];
    db.aiReports.push(report);
    log(req, req.user.id, 'ai_analysis', { fileId: f.id, title: f.title, ownerId: f.ownerId });
    save();
    res.json({ report });
  } catch (e) {
    aiUsage.set(key, Math.max(0, (aiUsage.get(key) || 1) - 1));
    console.error('ai analysis failed', e.code || e.message);
    const code = e.code && String(e.code).startsWith('ai_') || ['no_series', 'no_images', 'too_many_images', 'bad_image'].includes(e.code) ? e.code : 'ai_failed';
    res.status(code === 'ai_failed' ? 502 : 400).json({ error: code });
  }
});

app.get('/api/files/:id/notes', auth(), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f)) return res.status(404).json({ error: 'not_found' });
  const notes = db.notes.filter(n => n.fileId === f.id).map(n => {
    const d = db.users.find(u => u.id === n.doctorId);
    return { ...n, doctorName: d ? d.name : '—', specialty: d?.doctor?.specialty || '' };
  });
  res.json({ notes });
});

app.post('/api/files/:id/notes', auth('doctor'), (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!canAccessFile(req.user, f) || f.ownerId === req.user.id) return res.status(404).json({ error: 'not_found' });
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'missing_fields' });
  const note = { id: uid(), fileId: f.id, doctorId: req.user.id, text, createdAt: new Date().toISOString() };
  db.notes.push(note);
  log(req, req.user.id, 'note_added', { fileId: f.id, title: f.title, ownerId: f.ownerId });
  save();
  res.json({ note });
});

// ================= الأطباء والمراكز (للمريض) =================
app.get('/api/doctors', auth(), (req, res) => {
  res.json({
    doctors: db.users
      .filter(u => u.role === 'doctor' && u.status === 'active' && u.doctor?.verification === 'approved')
      .map(u => ({ id: u.id, name: u.name, specialty: u.doctor.specialty, email: u.email, phone: u.phone })),
  });
});
app.get('/api/centers', auth(), (req, res) => res.json({ centers: db.centers }));

// ================= المشاركة =================
const SHARE_MAX_TRIES = 5, SHARE_LOCK_MS = 15 * 60 * 1000;
// دقائق القفل المتبقية لرابط مشاركة (0 = غير مقفل)
const shareLockMinutes = s => (s.lockedUntil && Date.parse(s.lockedUntil) > Date.now()) ? Math.ceil((Date.parse(s.lockedUntil) - Date.now()) / 60000) : 0;
function shareView(s) {
  const files = s.fileIds.map(liveFile).filter(Boolean);
  return {
    ...s, pin: s.pin, lockedMinutes: shareLockMinutes(s),
    files: files.map(f => ({ id: f.id, title: f.title, kind: f.kind, category: f.category })),
    active: shareActive(s),
    views: (s.accessLog || []).length,
  };
}

app.get('/api/shares', auth('patient'), (req, res) => {
  res.json({ shares: db.shares.filter(s => s.ownerId === req.user.id).map(shareView) });
});

app.post('/api/shares', auth('patient'), (req, res) => {
  const { fileIds, recipientType, doctorId, centerId, recipientName, recipientPhone, recipientEmail, method, days, message } = req.body || {};
  const ids = (Array.isArray(fileIds) ? fileIds : []).filter(id => db.files.some(f => f.id === id && f.ownerId === req.user.id));
  if (!ids.length) return res.status(400).json({ error: 'no_files' });
  if (!['doctor', 'center', 'person'].includes(recipientType)) return res.status(400).json({ error: 'missing_fields' });
  // المشاركة تتطلب خطة تخزين (عند تفعيل الدفع فقط)
  const gate = billing.canShare(db, req.user, ids);
  if (!gate.ok) return res.status(402).json({ error: gate.reason, plan: gate.plan });

  let name = recipientName, phone = recipientPhone || '', email = recipientEmail || '';
  if (recipientType === 'doctor') {
    const d = db.users.find(u => u.id === doctorId && u.role === 'doctor' && u.doctor?.verification === 'approved');
    if (!d) return res.status(400).json({ error: 'doctor_not_found' });
    name = d.name; phone = phone || d.phone; email = email || d.email;
  } else if (recipientType === 'center') {
    const c = db.centers.find(x => x.id === centerId);
    if (!c) return res.status(400).json({ error: 'center_not_found' });
    name = c.name; phone = phone || c.whatsapp; email = email || c.email;
  }
  if (!name) return res.status(400).json({ error: 'missing_fields' });

  const d = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
  const share = {
    id: uid(), ownerId: req.user.id, fileIds: ids,
    recipientType, doctorId: recipientType === 'doctor' ? doctorId : null,
    centerId: recipientType === 'center' ? centerId : null,
    recipientName: String(name), recipientPhone: String(phone), recipientEmail: String(email),
    method: ['whatsapp', 'email', 'link'].includes(method) ? method : 'link',
    message: String(message || '').slice(0, 500),
    token: crypto.randomBytes(18).toString('base64url'),
    pin: String(crypto.randomInt(0, 10000)).padStart(4, '0'),
    expiresAt: new Date(Date.now() + d * 864e5).toISOString(),
    revoked: false, failedAttempts: 0, accessLog: [],
    createdAt: new Date().toISOString(),
  };
  db.shares.push(share);
  log(req, req.user.id, 'share_created', { shareId: share.id, recipient: share.recipientName, recipientType, files: ids.length });
  save();
  res.json({ share: shareView(share) });
});

app.post('/api/shares/:id/revoke', auth('patient'), (req, res) => {
  const s = db.shares.find(x => x.id === req.params.id && x.ownerId === req.user.id);
  if (!s) return res.status(404).json({ error: 'not_found' });
  s.revoked = true;
  log(req, req.user.id, 'share_revoked', { shareId: s.id, recipient: s.recipientName });
  save();
  res.json({ share: shareView(s) });
});

app.post('/api/shares/:id/extend', auth('patient'), (req, res) => {
  const s = db.shares.find(x => x.id === req.params.id && x.ownerId === req.user.id);
  if (!s) return res.status(404).json({ error: 'not_found' });
  const d = Math.min(Math.max(parseInt(req.body.days, 10) || 7, 1), 90);
  s.expiresAt = new Date(Date.now() + d * 864e5).toISOString();
  s.revoked = false; s.failedAttempts = 0; s.lockedUntil = null;
  save();
  res.json({ share: shareView(s) });
});

// ---- رابط المشاركة العام (بدون حساب) ----
function findShare(req) {
  return db.shares.find(s => s.token === req.params.token);
}
app.get('/api/s/:token', (req, res) => {
  const s = findShare(req);
  if (!s) return res.status(404).json({ error: 'not_found' });
  const owner = db.users.find(u => u.id === s.ownerId);
  const status = s.revoked ? 'revoked' : !shareActive(s) ? 'expired' : shareLockMinutes(s) ? 'locked' : 'ok';
  res.json({ status, minutes: shareLockMinutes(s), patientName: owner?.name || '', recipientName: s.recipientName, expiresAt: s.expiresAt, filesCount: s.fileIds.filter(liveFile).length, message: s.message });
});

app.post('/api/s/:token/unlock', (req, res) => {
  const s = findShare(req);
  if (!s || !shareActive(s)) return res.status(404).json({ error: 'not_found' });
  // بعد 5 محاولات خاطئة يُقفل الرابط 15 دقيقة ثم يعود تلقائياً بنفس الرمز
  if (shareLockMinutes(s)) return res.status(423).json({ error: 'locked', minutes: shareLockMinutes(s) });
  if (String(req.body.pin || '') !== s.pin) {
    s.failedAttempts = (s.failedAttempts || 0) + 1;
    if (s.failedAttempts >= SHARE_MAX_TRIES) {
      s.failedAttempts = 0;
      s.lockedUntil = new Date(Date.now() + SHARE_LOCK_MS).toISOString();
      log(req, null, 'share_locked', { shareId: s.id, ownerId: s.ownerId, recipient: s.recipientName });
      save();
      return res.status(423).json({ error: 'locked', minutes: SHARE_LOCK_MS / 60000 });
    }
    log(req, null, 'share_pin_failed', { shareId: s.id, ownerId: s.ownerId });
    save();
    return res.status(401).json({ error: 'wrong_pin', remaining: SHARE_MAX_TRIES - s.failedAttempts });
  }
  s.failedAttempts = 0;
  s.accessLog.push({ at: new Date().toISOString(), ip: req.ip, ua: String(req.headers['user-agent'] || '').slice(0, 160), action: 'opened' });
  log(req, null, 'share_opened', { shareId: s.id, ownerId: s.ownerId, recipient: s.recipientName });
  save();
  const owner = db.users.find(u => u.id === s.ownerId);
  const files = s.fileIds.map(liveFile).filter(Boolean)
    .map(f => ({ id: f.id, title: f.title, kind: f.kind, category: f.category, examDate: f.examDate, center: f.center, size: f.size, originalName: f.originalName,
      ...(f.kind === 'dicom' && f.series ? studies.publicStudy(f) : {}) }));
  res.json({ key: shareKey(s), patientName: owner?.name, files, expiresAt: s.expiresAt });
});

app.get('/api/s/:token/files/:fid', (req, res) => {
  const s = findShare(req);
  if (!s || !shareActive(s) || req.query.k !== shareKey(s) || !s.fileIds.includes(req.params.fid)) {
    return res.status(404).json({ error: 'not_found' });
  }
  const f = liveFile(req.params.fid);
  if (!f) return res.status(404).json({ error: 'not_found' });
  const firstRequest = (!req.headers.range || req.headers.range.startsWith('bytes=0-'))
    && (req.query.download === '1' || shouldLogView(s.id + ':' + f.id + ':' + (req.query.attachment || '')));
  if (firstRequest) {
    s.accessLog.push({ at: new Date().toISOString(), ip: req.ip, action: req.query.download === '1' ? 'downloaded' : 'viewed', fileId: f.id, title: f.title });
    save();
  }
  sendStoredFile(req, res, f, req.query.download === '1');
});

// ================= الطبيب =================
app.get('/api/doctor/inbox', auth('doctor'), (req, res) => {
  if (req.user.doctor?.verification !== 'approved') return res.json({ shares: [], pending: true, status: req.user.doctor?.verification });
  const shares = db.shares.filter(s => s.doctorId === req.user.id && shareActive(s)).map(s => {
    const owner = db.users.find(u => u.id === s.ownerId);
    const files = s.fileIds.map(liveFile).filter(Boolean)
      .map(f => ({ ...fileWithExtras(f), myNotes: db.notes.filter(n => n.fileId === f.id && n.doctorId === req.user.id).length }));
    return { id: s.id, patientName: owner?.name || '—', patientEmail: owner?.email, message: s.message, createdAt: s.createdAt, expiresAt: s.expiresAt, files };
  }).filter(s => s.files.length); // مشاركة حُذفت كل ملفاتها لا تظهر للطبيب
  res.json({ shares });
});

// ================= إحصاءات العارض المجاني (بدون أسماء أو ملفات) =================
const VID_RE = /^[a-z0-9]{16,40}$/i;
app.post('/api/viewer/visit', (req, res) => {
  const vid = String(req.body?.vid || '');
  if (!VID_RE.test(vid)) return res.status(400).json({ error: 'bad_request' });
  db.viewerStats = db.viewerStats || { visitors: {} };
  const v = db.viewerStats.visitors;
  const now = new Date().toISOString();
  if (!v[vid]) {
    if (Object.keys(v).length >= 500000) return res.json({ ok: true }); // حد أمان
    v[vid] = { first: now, last: now, opens: 0 };
  }
  v[vid].last = now; v[vid].opens++;
  save();
  res.json({ ok: true });
});
function viewerStats() {
  const v = db.viewerStats?.visitors || {};
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const list = Object.values(v);
  const regs = db.users.filter(u => u.viaViewer && v[u.viaViewer] && u.status !== 'deleted');
  const visitors = list.length, registered = regs.length;
  return {
    visitors, visitors30: list.filter(x => x.first >= since).length,
    opens: list.reduce((a, x) => a + (x.opens || 0), 0),
    registered, registered30: regs.filter(u => u.createdAt >= since).length,
    rate: visitors ? Math.round((registered / visitors) * 1000) / 10 : 0,
    totalUsers: db.users.filter(u => u.status !== 'deleted' && u.role !== 'admin').length,
    newUsers30: db.users.filter(u => u.status !== 'deleted' && u.role !== 'admin' && u.createdAt >= since).length,
  };
}

// ================= الخطط (التخزين والمشاركة) =================
app.get('/api/billing', auth('patient'), (req, res) => {
  res.json({ settings: billing.publicSettings(db), plan: billing.planOf(db, req.user) });
});
// الدفع: يُربط لاحقاً ببوابة مويسر. حتى ذلك الحين يرجع «قريباً»
app.post('/api/billing/checkout', auth('patient'), (req, res) => {
  const { plan, fileId } = req.body || {};
  if (!['temp', 'perm'].includes(plan)) return res.status(400).json({ error: 'missing_fields' });
  if (plan === 'temp' && !db.files.some(f => f.id === fileId && f.ownerId === req.user.id && live(f))) return res.status(400).json({ error: 'no_files' });
  log(req, req.user.id, 'checkout_requested', { plan });
  save();
  return res.status(503).json({ error: 'payment_coming_soon' });
});

// ================= الرأي الثاني =================
db.opinions = db.opinions || [];
const OPINION_HOURS = [24, 48, 72, 120];
function opinionView(o, forDoctor) {
  const f = db.files.find(x => x.id === o.fileId);
  const p = db.users.find(u => u.id === o.patientId), d = db.users.find(u => u.id === o.doctorId);
  return {
    ...o, file: f && live(f) ? fileWithExtras(f) : null,
    patientName: p ? p.name : '—', doctorName: d ? d.name : '—', doctorSpecialty: d?.doctor?.specialty || '',
    overdue: ['requested', 'in_progress'].includes(o.status) && new Date(o.deadline) < new Date(),
  };
}
app.get('/api/opinions', auth(), (req, res) => {
  let list = [];
  if (req.user.role === 'patient') list = db.opinions.filter(o => o.patientId === req.user.id);
  else if (req.user.role === 'doctor') list = db.opinions.filter(o => o.doctorId === req.user.id && o.status !== 'pending_payment' && o.status !== 'cancelled');
  res.json({ opinions: list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(o => opinionView(o, req.user.role === 'doctor')), price: billing.settings(db).prices.opinion, enforce: billing.settings(db).enforce });
});
app.post('/api/opinions', auth('patient'), (req, res) => {
  const { fileId, doctorId, hours, question } = req.body || {};
  const f = db.files.find(x => x.id === fileId && x.ownerId === req.user.id && live(x));
  if (!f) return res.status(400).json({ error: 'no_files' });
  const d = db.users.find(u => u.id === doctorId && u.role === 'doctor' && u.status === 'active' && u.doctor?.verification === 'approved');
  if (!d) return res.status(400).json({ error: 'doctor_not_found' });
  const h = OPINION_HOURS.includes(+hours) ? +hours : 72;
  const s = billing.settings(db);
  const now = new Date();
  const o = {
    id: uid(), patientId: req.user.id, doctorId: d.id, fileId: f.id,
    question: String(question || '').trim().slice(0, 2000), hours: h,
    deadline: new Date(now.getTime() + h * 36e5).toISOString(),
    price: s.prices.opinion, currency: s.currency,
    // بدون بوابة دفع: الطلب يصل للطبيب مباشرة (مجاني مؤقتاً)
    status: s.enforce ? 'pending_payment' : 'requested', paid: false,
    report: null, createdAt: now.toISOString(),
  };
  db.opinions.push(o);
  log(req, req.user.id, 'opinion_requested', { opinionId: o.id, fileId: f.id, title: f.title, doctor: d.name });
  save();
  res.json({ opinion: opinionView(o) });
});
function myOpinion(req, role) {
  return db.opinions.find(o => o.id === req.params.id && (role === 'doctor' ? o.doctorId === req.user.id : o.patientId === req.user.id));
}
app.post('/api/opinions/:id/cancel', auth('patient'), (req, res) => {
  const o = myOpinion(req, 'patient');
  if (!o) return res.status(404).json({ error: 'not_found' });
  if (!['pending_payment', 'requested'].includes(o.status)) return res.status(400).json({ error: 'opinion_started' });
  o.status = 'cancelled'; o.updatedAt = new Date().toISOString();
  log(req, req.user.id, 'opinion_cancelled', { opinionId: o.id });
  save();
  res.json({ opinion: opinionView(o) });
});
app.post('/api/opinions/:id/accept', auth('doctor'), (req, res) => {
  const o = myOpinion(req, 'doctor');
  if (!o || o.status !== 'requested') return res.status(404).json({ error: 'not_found' });
  o.status = 'in_progress'; o.acceptedAt = new Date().toISOString();
  log(req, req.user.id, 'opinion_accepted', { opinionId: o.id, ownerId: o.patientId });
  save();
  res.json({ opinion: opinionView(o, true) });
});
app.post('/api/opinions/:id/decline', auth('doctor'), (req, res) => {
  const o = myOpinion(req, 'doctor');
  if (!o || !['requested', 'in_progress'].includes(o.status)) return res.status(404).json({ error: 'not_found' });
  o.status = 'declined'; o.declineReason = String(req.body.reason || '').slice(0, 500); o.updatedAt = new Date().toISOString();
  log(req, req.user.id, 'opinion_declined', { opinionId: o.id, ownerId: o.patientId });
  save();
  res.json({ opinion: opinionView(o, true) });
});
app.post('/api/opinions/:id/report', auth('doctor'), (req, res) => {
  const o = myOpinion(req, 'doctor');
  if (!o || !['requested', 'in_progress'].includes(o.status)) return res.status(404).json({ error: 'not_found' });
  const clip = (v, n = 6000) => String(v || '').trim().slice(0, n);
  const r = { technique: clip(req.body.technique, 2000), findings: clip(req.body.findings), impression: clip(req.body.impression, 3000), recommendations: clip(req.body.recommendations, 3000) };
  if (!r.findings || !r.impression) return res.status(400).json({ error: 'missing_fields' });
  o.report = { ...r, signedBy: req.user.name, specialty: req.user.doctor?.specialty || '', at: new Date().toISOString() };
  o.status = 'done'; o.completedAt = o.report.at;
  log(req, req.user.id, 'opinion_completed', { opinionId: o.id, ownerId: o.patientId });
  save();
  res.json({ opinion: opinionView(o, true) });
});

// ================= الأدمن =================
const admin = auth('admin');

app.get('/api/admin/billing', admin, (req, res) => {
  const subs = db.users.filter(u => u.role === 'patient' && u.plan && u.plan.type).map(u => ({
    id: u.id, name: u.name, email: u.email, phone: u.phone, plan: billing.planOf(db, u),
    fileTitle: u.plan.fileId ? (db.files.find(f => f.id === u.plan.fileId)?.title || '—') : null,
  }));
  const s = billing.settings(db);
  res.json({
    settings: { ...billing.publicSettings(db), remindDays: s.remindDays, foundersGrantedAt: s.foundersGrantedAt },
    subscribers: subs,
    counts: {
      founders: subs.filter(x => x.plan.source === 'founder').length,
      perm: subs.filter(x => x.plan.type === 'perm' && x.plan.active).length,
      temp: subs.filter(x => x.plan.type === 'temp' && x.plan.active).length,
      expired: subs.filter(x => !x.plan.active).length,
      patients: db.users.filter(u => u.role === 'patient' && live(u)).length,
    },
    opinions: db.opinions.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200).map(o => {
      const v = opinionView(o); return { id: v.id, status: v.status, patientName: v.patientName, doctorName: v.doctorName, fileTitle: v.file?.title || '—', price: v.price, deadline: v.deadline, overdue: v.overdue, createdAt: v.createdAt };
    }),
  });
});
app.post('/api/admin/registration', admin, (req, res) => {
  db.settings = db.settings || {};
  db.settings.registrationClosed = !req.body?.open;
  log(req, req.user.id, db.settings.registrationClosed ? 'registration_closed' : 'registration_opened');
  save();
  res.json({ registrationOpen: registrationOpen() });
});
app.patch('/api/admin/billing', admin, (req, res) => {
  const s = billing.settings(db);
  const { prices, tempDays, enforce } = req.body || {};
  if (prices) for (const k of ['temp', 'perm', 'opinion']) {
    const v = Number(prices[k]);
    if (prices[k] !== undefined && Number.isFinite(v) && v >= 0 && v <= 100000) s.prices[k] = Math.round(v);
  }
  if (tempDays !== undefined) { const d = parseInt(tempDays, 10); if (d >= 1 && d <= 730) s.tempDays = d; }
  // لا يُفعَّل الإلزام بالدفع قبل ربط بوابة الدفع (وإلا لن يستطيع أحد المشاركة)
  if (enforce !== undefined) {
    if (enforce && !s.gateway) return res.status(400).json({ error: 'gateway_required' });
    s.enforce = !!enforce;
  }
  log(req, req.user.id, 'billing_updated', { prices: s.prices, tempDays: s.tempDays });
  save();
  res.json({ settings: billing.publicSettings(db) });
});
app.post('/api/admin/users/:id/plan', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id && x.role === 'patient');
  if (!u) return res.status(404).json({ error: 'not_found' });
  const { type, fileId, days } = req.body || {};
  if (type && !['temp', 'perm'].includes(type)) return res.status(400).json({ error: 'missing_fields' });
  if (type === 'temp' && !db.files.some(f => f.id === fileId && f.ownerId === u.id && live(f))) return res.status(400).json({ error: 'no_files' });
  billing.grant(db, u, { type: type || null, fileId, days: days ? Math.min(Math.max(parseInt(days, 10) || 0, 1), 3650) : null, source: 'admin' });
  log(req, req.user.id, type ? 'plan_granted' : 'plan_removed', { userId: u.id, name: u.name, type: type || null });
  save();
  res.json({ plan: billing.planOf(db, u) });
});

function diskInfo() {
  if (blob.enabled) {
    // تقدير تكلفة Cloudflare: حجم الملفات في R2 (مع سلة المحذوفات) وساعات تشغيل الحاوية هذا الشهر
    const storageBytes = db.files.reduce((a, f) => a + (f.size || 0), 0)
      + db.users.reduce((a, u) => a + (u.doctor?.licenseFile?.size || 0), 0);
    if (usageTracker) usageTracker.flush();
    return { provider: 'r2', cost: cost.estimate({ storageBytes, usage: db.usage, instance: process.env.NOOR_INSTANCE || 'basic' }) };
  }
  try {
    const st = fs.statfsSync(store.DATA);
    return { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
  } catch { return {}; }
}

app.get('/api/admin/stats', admin, (req, res) => {
  const users = db.users.filter(u => u.status !== 'deleted');
  const files = db.files.filter(live);
  const trashed = db.files.filter(f => !live(f));
  const byRole = r => users.filter(u => u.role === r).length;
  const byCat = {};
  files.forEach(f => { byCat[f.category] = (byCat[f.category] || 0) + 1; });
  const byKind = {};
  files.forEach(f => { byKind[f.kind] = (byKind[f.kind] || 0) + 1; });
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    days.push({
      date: d,
      uploads: files.filter(f => f.createdAt.slice(0, 10) === d).length,
      shares: db.shares.filter(s => s.createdAt.slice(0, 10) === d).length,
    });
  }
  res.json({
    users: users.length, patients: byRole('patient'), doctors: byRole('doctor'),
    pendingDoctors: users.filter(u => u.role === 'doctor' && u.doctor?.verification === 'pending').length,
    suspended: users.filter(u => u.status !== 'active').length,
    files: files.length, storage: files.reduce((a, f) => a + (f.size || 0), 0),
    trash: { files: trashed.length, users: db.users.length - users.length, size: trashed.reduce((a, f) => a + (f.size || 0), 0) },
    maintenance: MAINTENANCE, registrationOpen: registrationOpen(),
    shares: db.shares.length, activeShares: db.shares.filter(shareActive).length,
    shareViews: db.shares.reduce((a, s) => a + (s.accessLog || []).length, 0),
    centers: db.centers.length, byCat, byKind, days, viewer: viewerStats(),
    storageInfo: { persistent: store.PERSISTENT, since: store.DATA_SINCE, ...diskInfo() },
  });
});

app.get('/api/admin/users', admin, (req, res) => {
  res.json({
    users: db.users.filter(u => u.status !== 'deleted').map(u => ({
      ...publicUser(u),
      filesCount: db.files.filter(f => f.ownerId === u.id && live(f)).length,
      storage: db.files.filter(f => f.ownerId === u.id && live(f)).reduce((a, f) => a + f.size, 0),
      sharesCount: db.shares.filter(s => s.ownerId === u.id).length,
    })),
  });
});

app.patch('/api/admin/users/:id', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id && x.status !== 'deleted');
  if (!u) return res.status(404).json({ error: 'not_found' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'self_action' });
  if (['active', 'suspended'].includes(req.body.status)) {
    u.status = req.body.status;
    if (u.status === 'suspended') for (const [k, s] of Object.entries(db.sessions)) if (s.userId === u.id) delete db.sessions[k];
    log(req, req.user.id, u.status === 'active' ? 'user_activated' : 'user_suspended', { targetId: u.id, target: u.name });
  }
  save();
  res.json({ user: publicUser(u) });
});

// حذف الحساب: يُعطَّل ويُخفى، وتبقى ملفاته محفوظة حتى يقرر الأدمن (سلة المحذوفات)
app.delete('/api/admin/users/:id', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id && x.status !== 'deleted');
  if (!u) return res.status(404).json({ error: 'not_found' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'self_action' });
  u.prevStatus = u.status; u.status = 'deleted';
  u.deletedAt = new Date().toISOString(); u.deletedBy = req.user.id;
  // روابط المشاركة التي أنشأها تتوقف فوراً
  db.shares.forEach(s => { if (s.ownerId === u.id && !s.revoked) { s.revoked = true; s.revokedByDeletion = true; } });
  for (const [k, s] of Object.entries(db.sessions)) if (s.userId === u.id) delete db.sessions[k];
  log(req, req.user.id, 'user_deleted', { targetId: u.id, target: u.name, email: u.email });
  save();
  res.json({ ok: true });
});

// ---------- سلة المحذوفات ----------
const nameOf = id => db.users.find(u => u.id === id)?.name || '—';
app.get('/api/admin/trash', admin, (req, res) => {
  const owners = Object.fromEntries(db.users.map(u => [u.id, u]));
  const files = db.files.filter(f => !live(f)).map(f => ({
    ...fileWithExtras(f),
    ownerName: owners[f.ownerId]?.name || '—', ownerEmail: owners[f.ownerId]?.email || '',
    ownerDeleted: owners[f.ownerId]?.status === 'deleted', deletedByName: nameOf(f.deletedBy),
  }));
  const users = db.users.filter(u => u.status === 'deleted').map(u => {
    const own = db.files.filter(f => f.ownerId === u.id);
    return { ...publicUser(u), filesCount: own.length, storage: own.reduce((a, f) => a + (f.size || 0), 0), deletedByName: nameOf(u.deletedBy) };
  });
  files.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  users.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  res.json({ files, users });
});
// ---------- نقل البيانات بين الخوادم (من Render إلى Cloudflare) ----------
// الخادم القديم: قائمة كاملة بالبيانات وأسماء الملفات، وتنزيل كل ملف (للأدمن فقط)
app.get('/api/admin/export/manifest', admin, (req, res) => {
  const names = new Set([...db.files.flatMap(f => studies.storedNamesOf(f)), ...db.users.map(u => u.doctor?.licenseFile?.storedName).filter(Boolean)]);
  log(req, req.user.id, 'data_exported', { files: names.size });
  res.json({ version: 1, db, secret: store.SECRET, since: store.DATA_SINCE, files: [...names] });
});
app.get('/api/admin/export/file/:name', admin, (req, res) => {
  const name = req.params.name;
  if (!/^[\w.-]+$/.test(name)) return res.status(400).json({ error: 'not_found' });
  sendPath(res, storedPath(name), 'application/octet-stream', name, true);
});

// الخادم الجديد: يسحب كل البيانات والملفات من الخادم القديم إلى R2
const importJob = { state: 'idle' };
let usageTracker = null;
app.get('/api/admin/import/status', admin, (req, res) => res.json(importJob));
app.post('/api/admin/import', admin, async (req, res) => {
  if (importJob.state === 'running') return res.status(409).json({ error: 'import_running' });
  const source = String(req.body?.sourceUrl || '').trim().replace(/\/$/, '');
  const { email, password } = req.body || {};
  if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(source) || !email || !password) return res.status(400).json({ error: 'missing_fields' });
  // حماية: لا نستبدل بيانات حقيقية على الخادم الجديد إلا بتأكيد صريح
  const realUsers = db.users.filter(u => u.role !== 'admin' && !u.demo).length;
  if (realUsers && req.body.force !== true) return res.status(409).json({ error: 'import_has_data', users: realUsers });
  let token, manifest;
  try {
    const r = await fetch(source + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-noor-client': 'app' }, body: JSON.stringify({ email, password }) });
    token = r.headers.get('x-noor-token');
    if (!r.ok || !token) return res.status(401).json({ error: 'import_login_failed' });
    const m = await fetch(source + '/api/admin/export/manifest', { headers: { authorization: 'Bearer ' + token } });
    if (!m.ok) return res.status(502).json({ error: 'import_source_error' });
    manifest = await m.json();
  } catch { return res.status(502).json({ error: 'import_source_error' }); }
  Object.assign(importJob, { state: 'running', total: manifest.files.length, done: 0, bytes: 0, failed: [], startedAt: new Date().toISOString(), finishedAt: null, users: manifest.db.users.length, records: manifest.db.files.length });
  log(req, req.user.id, 'data_import_started', { target: source, files: manifest.files.length });
  save();
  res.json(importJob);

  (async () => {
    const queue = [...manifest.files];
    const worker = async () => {
      while (queue.length) {
        const name = queue.shift();
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          try {
            const r = await fetch(source + '/api/admin/export/file/' + encodeURIComponent(name), { headers: { authorization: 'Bearer ' + token } });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const buf = Buffer.from(await r.arrayBuffer());
            if (blob.enabled) ok = await blob.putBuffer(blob.keyOf(name), buf);
            else { fs.writeFileSync(storedPath(name), buf); ok = true; }
            if (ok) importJob.bytes += buf.length;
          } catch (e) { if (attempt === 2) console.error('import file failed', name, e.message); }
        }
        if (!ok) importJob.failed.push(name);
        importJob.done++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    // استبدال قاعدة البيانات ومفتاح التوقيع (روابط المشاركة القديمة تبقى صالحة)
    for (const k of Object.keys(db)) delete db[k];
    Object.assign(db, manifest.db);
    fs.writeFileSync(path.join(store.DATA, 'secret.key'), manifest.secret);
    fs.writeFileSync(path.join(store.DATA, 'created-at.txt'), manifest.since);
    if (blob.enabled) {
      await blob.putBuffer('data/secret.key', Buffer.from(manifest.secret));
      await blob.putBuffer('data/created-at.txt', Buffer.from(manifest.since));
    }
    log({ ip: req.ip }, null, 'data_import_finished', { target: source, files: importJob.done, failed: importJob.failed.length });
    store.writeNow();
    await store.flushRemote(60000);
    Object.assign(importJob, { state: importJob.failed.length ? 'done_with_errors' : 'done', finishedAt: new Date().toISOString() });
    console.log(`✅ اكتمل نقل البيانات: ${importJob.done} ملف، فشل ${importJob.failed.length}. إعادة التشغيل لتحميل المفتاح الجديد…`);
    // إعادة تشغيل الخادم ليقرأ مفتاح التوقيع الجديد (الحاوية تعود تلقائياً مع أول طلب)
    setTimeout(() => process.exit(0), 3000);
  })().catch(e => { console.error('import failed', e); Object.assign(importJob, { state: 'failed', error: e.message }); });
});

// ---------- ملفات المستخدمين (للأدمن) ----------
// لا يصل للمستخدم أي إشعار؛ كل اطلاع يُسجَّل في سجل النشاط الذي لا يراه إلا الأدمن
app.get('/api/admin/users/:id/files', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'not_found' });
  const files = db.files.filter(f => f.ownerId === u.id && live(f)).map(fileWithExtras)
    .sort((a, b) => (b.examDate || b.createdAt).localeCompare(a.examDate || a.createdAt));
  res.json({ user: { id: u.id, name: u.name, email: u.email }, files });
});
app.get('/api/admin/files/:id/content', admin, (req, res) => {
  const f = liveFile(req.params.id);
  if (!f) return res.status(404).json({ error: 'not_found' });
  const download = req.query.download === '1';
  // العارض يطلب مئات الصور: نسجّل الاطلاع مرة كل 10 دقائق لكل ملف، والتحميل كل مرة
  if (download || shouldLogView('admin:' + req.user.id + ':' + f.id)) {
    log(req, req.user.id, download ? 'admin_file_downloaded' : 'admin_file_viewed', { fileId: f.id, title: f.title, ownerId: f.ownerId });
    save();
  }
  sendStoredFile(req, res, f, download);
});

const trashedFile = req => db.files.find(f => f.id === req.params.id && !live(f));
// الأدمن يعرض الملف المحذوف قبل أن يقرر
app.get('/api/admin/trash/files/:id/content', admin, (req, res) => {
  const f = trashedFile(req);
  if (!f) return res.status(404).json({ error: 'not_found' });
  sendStoredFile(req, res, f, req.query.download === '1');
});
app.post('/api/admin/trash/files/:id/restore', admin, (req, res) => {
  const f = trashedFile(req);
  if (!f) return res.status(404).json({ error: 'not_found' });
  if (db.users.find(u => u.id === f.ownerId)?.status === 'deleted') return res.status(400).json({ error: 'owner_deleted' });
  // نفس الدراسة رُفعت من جديد بعد الحذف؟ ندمج الصور فيها بدل بطاقتين
  const twin = f.kind === 'dicom' && f.studyKey && db.files.find(x => x !== f && live(x) && x.ownerId === f.ownerId && x.studyKey === f.studyKey);
  delete f.deletedAt; delete f.deletedBy;
  if (twin) {
    const before = [...studies.storedNamesOf(f), ...studies.storedNamesOf(twin)];
    studies.migrate(db, () => null);
    // الصور المكررة (نفس الصورة في النسختين) تُمسح لأنها لم تعد مستخدمة
    const used = new Set(db.files.flatMap(x => studies.storedNamesOf(x)));
    before.filter(n => !used.has(n)).forEach(n => unlinkQuiet(storedPath(n)));
  }
  log(req, req.user.id, 'file_restored', { fileId: f.id, title: f.title, ownerId: f.ownerId });
  save();
  res.json({ ok: true });
});
app.delete('/api/admin/trash/files/:id', admin, (req, res) => {
  const f = trashedFile(req);
  if (!f) return res.status(404).json({ error: 'not_found' });
  removeFileFromDisk(f);
  db.files = db.files.filter(x => x !== f);
  db.notes = db.notes.filter(n => n.fileId !== f.id);
  log(req, req.user.id, 'file_purged', { title: f.title, ownerId: f.ownerId });
  save();
  res.json({ ok: true });
});
const trashedUser = req => db.users.find(u => u.id === req.params.id && u.status === 'deleted');
app.post('/api/admin/trash/users/:id/restore', admin, (req, res) => {
  const u = trashedUser(req);
  if (!u) return res.status(404).json({ error: 'not_found' });
  u.status = u.prevStatus === 'suspended' ? 'suspended' : 'active';
  delete u.prevStatus; delete u.deletedAt; delete u.deletedBy;
  log(req, req.user.id, 'user_restored', { targetId: u.id, target: u.name });
  save();
  res.json({ ok: true });
});
// الحذف النهائي للحساب: يمسح الحساب وكل ملفاته من القرص (لا يمكن التراجع)
app.delete('/api/admin/trash/users/:id', admin, (req, res) => {
  const u = trashedUser(req);
  if (!u) return res.status(404).json({ error: 'not_found' });
  const own = db.files.filter(f => f.ownerId === u.id);
  own.forEach(removeFileFromDisk);
  const fileIds = new Set(own.map(f => f.id));
  db.files = db.files.filter(f => f.ownerId !== u.id);
  db.notes = db.notes.filter(n => !fileIds.has(n.fileId) && n.doctorId !== u.id);
  db.shares = db.shares.filter(s => s.ownerId !== u.id);
  db.shares.forEach(s => { if (s.doctorId === u.id) s.revoked = true; });
  if (u.doctor?.licenseFile) removeFileFromDisk(u.doctor.licenseFile);
  db.users = db.users.filter(x => x.id !== u.id);
  log(req, req.user.id, 'user_purged', { target: u.name, email: u.email });
  save();
  res.json({ ok: true });
});

app.post('/api/admin/doctors/:id/verify', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id && x.role === 'doctor');
  if (!u) return res.status(404).json({ error: 'not_found' });
  const decision = req.body.decision;
  if (!['approved', 'rejected', 'pending'].includes(decision)) return res.status(400).json({ error: 'missing_fields' });
  u.doctor.verification = decision;
  u.doctor.reviewNote = String(req.body.note || '');
  u.doctor.reviewedAt = new Date().toISOString();
  log(req, req.user.id, decision === 'approved' ? 'doctor_approved' : 'doctor_rejected', { targetId: u.id, target: u.name });
  save();
  res.json({ user: publicUser(u) });
});

app.get('/api/admin/doctors/:id/license', admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id && x.role === 'doctor');
  if (!u?.doctor?.licenseFile) return res.status(404).json({ error: 'not_found' });
  sendStoredFile(req, res, u.doctor.licenseFile, false);
});

app.post('/api/admin/centers', admin, (req, res) => {
  const { name, nameEn, city, type, email, whatsapp } = req.body || {};
  if (!name) return res.status(400).json({ error: 'missing_fields' });
  const c = { id: uid(), name, nameEn: nameEn || '', city: city || '', type: type || 'hospital', email: email || '', whatsapp: whatsapp || '', createdAt: new Date().toISOString() };
  db.centers.push(c);
  log(req, req.user.id, 'center_added', { target: c.name });
  save();
  res.json({ center: c });
});
app.patch('/api/admin/centers/:id', admin, (req, res) => {
  const c = db.centers.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  for (const k of ['name', 'nameEn', 'city', 'type', 'email', 'whatsapp']) if (req.body[k] !== undefined) c[k] = String(req.body[k]);
  log(req, req.user.id, 'center_updated', { target: c.name });
  save();
  res.json({ center: c });
});
app.delete('/api/admin/centers/:id', admin, (req, res) => {
  const c = db.centers.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  db.centers = db.centers.filter(x => x.id !== c.id);
  log(req, req.user.id, 'center_deleted', { target: c.name });
  save();
  res.json({ ok: true });
});

app.get('/api/admin/activity', admin, (req, res) => {
  const names = Object.fromEntries(db.users.map(u => [u.id, { name: u.name, role: u.role }]));
  res.json({
    activity: db.activity.slice(0, 1000).map(a => ({
      ...a,
      userName: a.userId ? names[a.userId]?.name || '—' : null,
      userRole: a.userId ? names[a.userId]?.role : null,
      ownerName: a.details?.ownerId ? names[a.details.ownerId]?.name : undefined,
    })),
  });
});

// ================= الواجهة =================
app.use('/vendor/dicomParser.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/dicom-parser/dist/dicomParser.min.js')));
// الملفات التي تحمل رقم النسخة (?v=) تُحفظ في المتصفح سنة كاملة، ورقم النسخة يتغير مع كل تحديث
const LONG_CACHE = 'public, max-age=31536000, immutable';
app.use('/build', express.static(path.join(__dirname, 'public/build'), {
  setHeaders: (res, p) => {
    if (p.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
    res.setHeader('Cache-Control', /assets|chunks/.test(p) || res.req.query.v ? LONG_CACHE : 'no-cache');
  },
}));
app.get('/favicon.ico', (req, res) => { res.setHeader('Cache-Control', 'public, max-age=86400'); res.type('png').sendFile(path.join(__dirname, 'public/icons/icon-48.png')); });
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  setHeaders: (res, p) => { if (res.req.query.v) res.setHeader('Cache-Control', LONG_CACHE); else if (/icons|logo\.svg|manifest/.test(p)) res.setHeader('Cache-Control', 'public, max-age=86400'); },
}));
app.get(['/s/:token', '/', '/admin', '/admin/'], (req, res) => sendIndex(res));
// من يكتب عنواناً مثل noorpacs.com/login يُحوَّل إلى صفحته داخل الموقع
app.get(/^\/(?!api\/|build\/|m\/|s\/|vendor\/)[^.]*$/, (req, res, next) => {
  if (!req.accepts('html')) return next();
  const p = req.path.replace(/\/+$/, '');
  if (p.startsWith('/admin/')) return res.redirect('/admin#' + p.slice(6));
  res.redirect('/#' + p);
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    console.warn('upload rejected:', err.code, err.field || '');
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'upload_error', detail: err.code });
  }
  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

store.ensureSeed(hashPassword);
const dropSessionsOf = ids => {
  let n = 0;
  for (const k of Object.keys(db.sessions)) if (ids.has(db.sessions[k].userId)) { Reflect.deleteProperty(db.sessions, k); n++; }
  return n;
};
// المرضى الحاليون (المؤسسون): الخطة الدائمة مجاناً، مرة واحدة
{
  const n = billing.grantFounders(db);
  if (n) { console.log(`🎁 منح الخطة الدائمة لـ ${n} مستخدم مؤسس`); store.save(); }
}
// إيقاف التسجيل الجديد عند أول تشغيل لهذه الميزة (بطلب صاحب المنصة)، ثم يتحكم به الأدمن من لوحته
{
  db.settings = db.settings || {};
  if (!db.settings.registrationSwitchAt) {
    db.settings.registrationSwitchAt = new Date().toISOString();
    db.settings.registrationClosed = true;
    store.save(); console.log('⏸️ التسجيل الجديد متوقف مؤقتاً (يُفتح من لوحة الأدمن).');
  }
}
// تذكير انتهاء الخطة المؤقتة قبل أسبوع (يظهر داخل الحساب)
setInterval(() => {
  const due = billing.dueReminders(db);
  if (due.length) {
    due.forEach(u => db.activity.unshift({ id: uid(), userId: u.id, action: 'plan_expiry_reminder', details: { expiresAt: u.plan.expiresAt }, at: new Date().toISOString() }));
    save();
  }
}, 6 * 3600e3).unref();

// كلمة مرور الأدمن من إعدادات Render (NOOR_ADMIN_PASSWORD): تُطبَّق عند كل تشغيل إذا تغيّرت
if (process.env.NOOR_ADMIN_PASSWORD) {
  const a = db.users.find(u => u.role === 'admin' && u.email === (process.env.NOOR_ADMIN_EMAIL || 'admin@noor.app').toLowerCase());
  if (a && !checkPassword(process.env.NOOR_ADMIN_PASSWORD, a.passwordHash)) {
    a.passwordHash = hashPassword(process.env.NOOR_ADMIN_PASSWORD);
    dropSessionsOf(new Set([a.id]));
    save(); console.log('🔑 تم تحديث كلمة مرور الأدمن من الإعدادات.');
  }
}
// الحسابات التجريبية معطّلة على الخادم الحقيقي: نُخرج من كان داخلاً بها
if (!DEMO && dropSessionsOf(new Set(db.users.filter(u => u.demo).map(u => u.id)))) save();
// تحويل الأشعة المحفوظة بالشكل القديم (بطاقة لكل سلسلة) إلى دراسات
if (studies.migrate(db, n => media.readDicomMeta(storedPath(n)))) { save(); console.log('تم تجميع الأشعة السابقة في دراسات.'); }
{
  const moved = studies.repairMisdetected(db, {
    isDicom: n => media.hasDicomMagic(storedPath(n)) || media.looksLikeRawDicom(storedPath(n)),
    readMeta: n => media.readDicomMeta(storedPath(n)),
    unlink: n => unlinkQuiet(storedPath(n)),
  });
  if (moved) { save(); console.log(`تم نقل ${moved} صورة أشعة كانت مسجّلة كملفات عادية إلى دراساتها.`); }
}
// إكمال ضغط الفيديوهات التي توقفت بسبب إعادة تشغيل الخادم
// حماية من حلقة توقف: فيديو تسبب في إسقاط الخادم أثناء ضغطه لا يُعاد ضغطه أكثر من مرتين
db.files.filter(f => f.processing).forEach(f => {
  f.videoTries = (f.videoTries || 0) + 1;
  if (!media.hasFfmpeg || f.videoTries > 2) { f.processing = false; console.warn('video compression skipped after repeated restarts:', f.id); }
});
store.writeNow ? store.writeNow() : save();
db.files.filter(f => f.processing).forEach(f => enqueueVideo(f.id));
console.log(`عدد الملفات: ${db.files.length}، الذاكرة المستخدمة: ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
app.listen(PORT, () => console.log(`✨ منصة نور تعمل على http://localhost:${PORT}`));
// على Cloudflare: تسجيل ساعات تشغيل الحاوية لتقدير التكلفة
usageTracker = blob.enabled ? cost.startUsageTracking(db, save) : null;
if (usageTracker) store.exitHooks.push(() => usageTracker.flush());
// على Cloudflare: الملفات الجديدة تُنسخ إلى R2 ثم تُحذف من القرص المؤقت للحاوية
blob.startSweeper(UPLOADS, () => new Set([
  ...db.files.flatMap(f => studies.storedNamesOf(f)),
  ...db.users.map(u => u.doctor?.licenseFile?.storedName).filter(Boolean),
]));
