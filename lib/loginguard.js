// حماية الدخول من تخمين كلمات المرور.
// - لكل عنوان IP: 10 محاولات خاطئة خلال 15 دقيقة ثم إيقاف 15 دقيقة.
// - لكل حساب: 10 محاولات خاطئة (5 للأدمن) خلال 15 دقيقة ثم إيقاف دخول الحساب بكلمة المرور 15 دقيقة.
// تُحفظ في الذاكرة (خادم واحد)، والدخول الناجح يمسح عدّاد الحساب وعنوان IP.
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const LIMITS = { ip: 10, account: 10, admin: 5 };

const fails = new Map(); // key -> { times: number[], lockedUntil: number }

function entry(key, now) {
  let e = fails.get(key);
  if (!e) { e = { times: [], lockedUntil: 0 }; fails.set(key, e); }
  e.times = e.times.filter(t => now - t < WINDOW_MS);
  return e;
}

function keysFor(ip, email, isAdmin) {
  const out = [['ip:' + ip, LIMITS.ip]];
  if (email) out.push(['acct:' + email, isAdmin ? LIMITS.admin : LIMITS.account]);
  return out;
}

// يرجع عدد الدقائق المتبقية إن كان الدخول موقوفاً، أو 0
function blocked(ip, email, isAdmin, now = Date.now()) {
  let until = 0;
  for (const [k] of keysFor(ip, email, isAdmin)) {
    const e = fails.get(k);
    if (e && e.lockedUntil > now) until = Math.max(until, e.lockedUntil);
  }
  return until ? Math.ceil((until - now) / 60000) : 0;
}

// يسجّل محاولة خاطئة؛ يرجع true إذا أدّت إلى إيقاف جديد
function fail(ip, email, isAdmin, now = Date.now()) {
  let locked = false;
  for (const [k, max] of keysFor(ip, email, isAdmin)) {
    const e = entry(k, now);
    e.times.push(now);
    if (e.times.length >= max && e.lockedUntil <= now) { e.lockedUntil = now + LOCK_MS; e.times = []; locked = true; }
  }
  return locked;
}

function success(ip, email) {
  fails.delete('ip:' + ip);
  if (email) fails.delete('acct:' + email);
}

// تنظيف دوري للذاكرة
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of fails) if (e.lockedUntil <= now && e.times.every(t => now - t >= WINDOW_MS)) fails.delete(k);
}, 10 * 60 * 1000).unref();

module.exports = { blocked, fail, success, LIMITS, WINDOW_MS, LOCK_MS, _reset: () => fails.clear() };
