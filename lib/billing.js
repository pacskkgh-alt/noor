// خطط التخزين والمشاركة + الرأي الثاني المدفوع.
// الإلزام بالدفع (enforce) مُطفأ حتى ربط بوابة الدفع (مويسر)؛ حتى ذلك الحين المشاركة والطلبات مجانية،
// والأدمن يستطيع منح الخطط يدوياً. المستخدمون الحاليون (المؤسسون) يحصلون على الخطة الدائمة مجاناً.
const DAY = 864e5;

const DEFAULTS = {
  enforce: false,          // يُفعَّل فقط بعد ربط بوابة الدفع
  gateway: null,           // 'moyasar' لاحقاً
  currency: 'SAR',
  prices: { temp: 99, perm: 199, opinion: 250 },
  tempDays: 90,            // الخطة المؤقتة: دراسة واحدة لمدة 3 أشهر
  remindDays: 7,           // تذكير قبل الانتهاء بأسبوع
};

function settings(db) {
  db.settings = db.settings || {};
  const b = db.settings.billing = db.settings.billing || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (b[k] === undefined) b[k] = typeof v === 'object' && v ? { ...v } : v;
  b.prices = { ...DEFAULTS.prices, ...(b.prices || {}) };
  return b;
}

// حالة خطة المستخدم الآن
function planOf(db, user, now = Date.now()) {
  const p = user && user.plan;
  if (!p || !p.type) return { type: null, active: false };
  const exp = p.expiresAt ? new Date(p.expiresAt).getTime() : null;
  const active = !exp || exp > now;
  const daysLeft = exp ? Math.max(0, Math.ceil((exp - now) / DAY)) : null;
  const remind = settings(db).remindDays;
  return {
    type: p.type, source: p.source || null, fileId: p.fileId || null,
    startedAt: p.startedAt || null, expiresAt: p.expiresAt || null,
    active, daysLeft, expiringSoon: active && exp != null && daysLeft <= remind,
  };
}

function grant(db, user, { type, fileId = null, days = null, source = 'admin', now = Date.now() }) {
  if (!type) { user.plan = null; return null; }
  const s = settings(db);
  const d = type === 'temp' ? (days || s.tempDays) : days;
  user.plan = {
    type, source, fileId: type === 'temp' ? fileId : null,
    startedAt: new Date(now).toISOString(),
    expiresAt: d ? new Date(now + d * DAY).toISOString() : null,
    remindedAt: null,
  };
  return user.plan;
}

// منح الخطة الدائمة لكل المرضى الحاليين مرة واحدة (المؤسسون)
function grantFounders(db) {
  const s = settings(db);
  if (s.foundersGrantedAt) return 0;
  let n = 0;
  for (const u of db.users) {
    if (u.role !== 'patient' || u.plan) continue;
    grant(db, u, { type: 'perm', source: 'founder' });
    n++;
  }
  s.foundersGrantedAt = new Date().toISOString();
  return n;
}

// هل يستطيع المستخدم مشاركة هذه الملفات؟
function canShare(db, user, fileIds) {
  const s = settings(db);
  if (!s.enforce) return { ok: true };
  const p = planOf(db, user);
  if (p.active && p.type === 'perm') return { ok: true };
  if (p.active && p.type === 'temp') {
    if (fileIds.every(id => id === p.fileId)) return { ok: true };
    return { ok: false, reason: 'plan_single_study', plan: p };
  }
  return { ok: false, reason: p.type ? 'plan_expired' : 'plan_required', plan: p };
}

// المشاركات القائمة تتوقف عند انتهاء الخطة (والملفات تبقى)
function shareAllowed(db, share, owner) {
  if (!settings(db).enforce) return true;
  return canShare(db, owner, share.fileIds).ok;
}

// تذكير قبل الانتهاء بأسبوع: يرجع المستخدمين الذين يحتاجون تذكيراً ويعلّمهم
function dueReminders(db, now = Date.now()) {
  const out = [];
  for (const u of db.users) {
    const p = planOf(db, u, now);
    if (p.expiringSoon && u.plan && !u.plan.remindedAt) { u.plan.remindedAt = new Date(now).toISOString(); out.push(u); }
  }
  return out;
}

function publicSettings(db) {
  const s = settings(db);
  return { enforce: !!s.enforce, gatewayReady: !!s.gateway, currency: s.currency, prices: s.prices, tempDays: s.tempDays };
}

module.exports = { DEFAULTS, settings, planOf, grant, grantFounders, canShare, shareAllowed, dueReminders, publicSettings };
