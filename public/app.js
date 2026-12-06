/* منصة نور — الواجهة */
(() => {
'use strict';

// ============ أدوات ============
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const state = { user: null, lang: getLS('noor_lang') || 'ar', centers: null };

function getLS(k) { try { return localStorage.getItem(k); } catch { return null; } }
function setLS(k, v) { try { localStorage.setItem(k, v); } catch {} }

function t(key, vars = {}) {
  const dict = window.NOOR_I18N[state.lang] || {};
  let s = dict[key] ?? window.NOOR_I18N.ar[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtDate(d, withTime) {
  if (!d) return '—';
  const date = new Date(d);
  if (isNaN(date)) return esc(d);
  const opts = { calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: 'short', day: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat(state.lang === 'ar' ? 'ar' : 'en-GB', opts).format(date);
}
function fmtSize(b) {
  if (!b) return '0 KB';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i > 1 ? 1 : 0)} ${u[i]}`;
}
function fmtNum(n) { return new Intl.NumberFormat('en').format(n || 0); }
function relDays(d) {
  const days = Math.ceil((new Date(d) - Date.now()) / 864e5);
  return days;
}

async function api(path, opts = {}) {
  const o = { credentials: 'same-origin', ...opts };
  if (o.body && !(o.body instanceof FormData)) {
    o.headers = { 'Content-Type': 'application/json', ...(o.headers || {}) };
    o.body = JSON.stringify(o.body);
  }
  const res = await fetch(path, o);
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth') && !path.startsWith('/api/s/')) {
      state.user = null;
      if (isAdminPath()) render(); else go('/login');
    }
    const e = new Error(data.error || 'server_error'); e.code = data.error; e.data = data; throw e;
  }
  return data;
}
function errMsg(e) {
  const k = 'err.' + (e && e.code || 'server_error');
  const v = t(k);
  return v === k ? t('err.server_error') : v;
}

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `${icon(type === 'ok' ? 'check' : 'alert')}<span>${esc(msg)}</span>`;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3600);
}

// ---- النوافذ المنبثقة ----
function modal(html, { wide = false, onClose } = {}) {
  closeModal();
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  const back = root.firstElementChild;
  back.addEventListener('mousedown', e => { if (e.target === back) closeModal(); });
  $$('[data-close]', root).forEach(b => b.addEventListener('click', closeModal));
  root._onClose = onClose;
  document.body.classList.add('no-scroll');
  return $('.modal', root);
}
function closeModal() {
  const root = $('#modal-root');
  if (root._onClose) { const f = root._onClose; root._onClose = null; f(); }
  root.innerHTML = '';
  document.body.classList.remove('no-scroll');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal-root').innerHTML) closeModal(); });

function confirmBox(message, { danger = true, okText } = {}) {
  return new Promise(resolve => {
    let done = false;
    const m = modal(`
      <div class="modal-body confirm">
        <div class="confirm-icon ${danger ? 'danger' : ''}">${icon(danger ? 'alert' : 'help')}</div>
        <p>${esc(message)}</p>
        <div class="row-end">
          <button class="btn btn-ghost" data-close>${t('cancel')}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="cf-ok">${esc(okText || t('confirm'))}</button>
        </div>
      </div>`, { onClose: () => { if (!done) resolve(false); } });
    $('#cf-ok', m).onclick = () => { done = true; closeModal(); resolve(true); };
  });
}

// ---- أيقونات ----
const ICONS = {
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  dicom: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7v10M8 9.5c1.5 1 2.5 1 4 0M8 13c1.5 1 2.5 1 4 0M16 9.5c-1.5 1-2.5 1-4 0M16 13c-1.5 1-2.5 1-4 0"/>',
  video: '<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  sparkle: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20"/><path d="M8 7h4M8 11h4M8 15h4M10 3v0"/>',
  hospital: '<path d="M3 21V7l9-4 9 4v14M2 21h20"/><path d="M12 8v6M9 11h6M9 21v-4h6v4"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/>',
  whatsapp: '<path d="M3.5 20.5 5 16a8.5 8.5 0 1 1 3 3z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-1.9-1-.9.9c-1-.4-2-1.4-2.4-2.4l.9-.9-1-1.9z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1"/><path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  note: '<path d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M15 21v-6h6M8 8h8M8 12h5"/>',
  cube: '<path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="m3 7 9 5 9-5M12 12v10"/>',
  userx: '<circle cx="10" cy="8" r="4"/><path d="M3 21a7 7 0 0 1 12.5-4.3"/><path d="m17 15 4 4M21 15l-4 4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  stethoscope: '<path d="M6 3v6a5 5 0 0 0 10 0V3"/><path d="M11 14v2a5 5 0 0 0 10 0v-2"/><circle cx="21" cy="12" r="2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4"/>',
  storage: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
};
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ICONS.file}</svg>`;
const logo = (size = 36) => `<img src="/logo.svg" width="${size}" height="${size}" alt="${t('brand')}">`;

const CATS = ['imaging', 'lab', 'report', 'prescription', 'other'];
const kindIcon = k => ({ pdf: 'pdf', image: 'image', dicom: 'dicom', nifti: 'dicom', video: 'video' }[k] || 'file');

// ============ التوجيه ============
function go(path) { if (location.hash !== '#' + path) location.hash = path; else render(); }
window.addEventListener('hashchange', render);

function homeFor(u) { return u.role === 'admin' ? '/overview' : u.role === 'doctor' ? '/app/inbox' : '/app/files'; }
const isAdminPath = () => /^\/admin\/?$/.test(location.pathname);
// الأدمن يعيش على /admin فقط، وبقية المستخدمين على الصفحة الرئيسية
function goHome(u) {
  if (u.role === 'admin') { if (isAdminPath()) go('/overview'); else location.href = '/admin#/overview'; }
  else if (isAdminPath()) location.href = '/#' + homeFor(u);
  else go(homeFor(u));
}
const dashboardHref = u => (u.role === 'admin' ? '/admin#/overview' : '#' + homeFor(u));

function setLang(l) {
  state.lang = l; setLS('noor_lang', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  document.title = l === 'ar' ? 'نور | منصة الفحوصات الطبية' : 'Noor | Medical Records';
  document.dispatchEvent(new Event('noor:lang'));
  render();
}
const langBtn = () => `<button class="btn btn-ghost btn-sm lang-btn" data-lang>${icon('globe')}<span>${state.lang === 'ar' ? 'English' : 'العربية'}</span></button>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-lang]');
  if (b) setLang(state.lang === 'ar' ? 'en' : 'ar');
  const n = e.target.closest('[data-go]');
  if (n) { e.preventDefault(); go(n.dataset.go); document.body.classList.remove('nav-open'); }
});

async function render() {
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
  const m = location.pathname.match(/^\/s\/([\w-]+)/);
  if (m) return renderSharePage(m[1]);
  const mv = location.pathname.match(/^\/m\/view\/([\w-]+)/);
  if (mv) return renderEmbeddedViewer(mv[1]);

  const route = location.hash.slice(1) || '/';
  if (isAdminPath()) {
    if (!state.user || state.user.role !== 'admin') return renderAdminLogin();
    const item = NAV.admin.find(n => n.path === route);
    if (!item) return go('/overview');
    return renderShell(item);
  }
  if (route === '/') return renderLanding();
  if (route === '/terms') return renderTerms();
  if (route === '/cd') return renderLocalCd();
  if (state.user && state.user.role === 'admin') { location.href = '/admin#/overview'; return; }
  if (route === '/login' || route === '/register') {
    if (state.user) return go(homeFor(state.user));
    return renderAuth(route === '/register');
  }
  // عنوان غير موجود: صفحة «غير موجودة» بدل التحويل الصامت
  const known = Object.values(NAV).some(list => list.some(n => n.path === route));
  if (!known) return renderNotFound();
  if (!state.user) return go('/login');
  const item = NAV[state.user.role].find(n => n.path === route);
  if (!item) return go(homeFor(state.user));
  renderShell(item);
}

function renderNotFound() {
  $('#app').innerHTML = `
  <div class="landing">
    ${publicHeader()}
    <main class="share-main"><div class="status-card pending"><div class="status-ic">${icon('search')}</div>
      <h2>${t('nf.title')}</h2><p class="muted">${t('nf.sub')}</p>
      <a class="btn btn-primary" href="${state.user ? dashboardHref(state.user) : '#/'}">${state.user ? t('nav.dashboard') : t('nf.home')}</a></div></main>
  </div>`;
}

// ============ الصفحة الرئيسية ============
function publicHeader() {
  return `<header class="pub-header">
    <a class="brand" href="#/">${logo(38)}<span><b>${t('brand')}</b><small>${t('brand.tag')}</small></span></a>
    <nav class="pub-nav">
      ${langBtn()}
      ${state.user
        ? `<a class="btn btn-primary btn-sm" href="${dashboardHref(state.user)}">${t('nav.dashboard')}</a>`
        : `<button class="btn btn-ghost btn-sm" data-go="/login">${t('auth.login')}</button><button class="btn btn-primary btn-sm" data-go="/register">${t('auth.register')}</button>`}
    </nav>
  </header>`;
}

function renderLanding() {
  $('#app').innerHTML = `
  <div class="landing">
    ${publicHeader()}
    <section class="hero">
      <div class="hero-text">
        <span class="pill">${icon('sparkle')} ${t('land.pill')}</span>
        <h1>${t('land.title')}</h1>
        <p class="lead">${t('land.lead')}</p>
        <div class="hero-cta">
          <button class="btn btn-primary btn-lg" data-go="/register">${t('land.cta')}</button>
          <button class="btn btn-outline btn-lg" data-go="/login">${t('auth.login')}</button>
        </div>
        <button class="cd-cta" data-go="/cd">${icon('dicom')}<span><b>${t('cd.cta')}</b><small>${t('cd.ctaSub')}</small></span></button>
        <div class="hero-trust">${icon('lock')} ${t('land.trust')}</div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="mock-card mock-main">
          <div class="mock-head">${logo(26)}<b>${t('nav.files')}</b></div>
          ${[['dicom', 'land.mock1', 'cat.imaging', 'c-imaging'], ['pdf', 'land.mock2', 'cat.lab', 'c-lab'], ['pdf', 'land.mock3', 'cat.report', 'c-report']].map(([k, ti, c, cls]) => `
            <div class="mock-row"><span class="file-ic ${cls}">${icon(k)}</span><div><b>${t(ti)}</b><small>${t(c)}</small></div>${icon('check', 'ok')}</div>`).join('')}
        </div>
        <div class="mock-card mock-share">
          <div class="mock-row"><span class="file-ic wa">${icon('whatsapp')}</span><div><b>${t('land.mockShare')}</b><small>PIN • ••••</small></div></div>
        </div>
        <div class="glow"></div>
      </div>
    </section>

    <section class="features">
      ${[['upload', 'f1'], ['share', 'f2'], ['dicom', 'f3'], ['cube', 'f7'], ['userx', 'f8'], ['note', 'f9'], ['stethoscope', 'f4'], ['shield', 'f5'], ['activity', 'f6']].map(([i, k]) => `
        <div class="feature"><div class="feature-ic">${icon(i)}</div><h3>${t('land.' + k + 't')}</h3><p>${t('land.' + k + 'd')}</p></div>`).join('')}
    </section>

    <section class="steps">
      <h2>${t('land.howTitle')}</h2>
      <div class="steps-grid">
        ${[1, 2, 3].map(n => `<div class="step"><span class="step-n">${n}</span><h3>${t('land.s' + n + 't')}</h3><p>${t('land.s' + n + 'd')}</p></div>`).join('')}
      </div>
    </section>

    <section class="cta-band">
      <div><h2>${t('land.docTitle')}</h2><p>${t('land.docLead')}</p></div>
      <button class="btn btn-gold btn-lg" data-go="/register">${t('land.docCta')}</button>
    </section>

    <footer class="pub-footer">${logo(24)} <span>© 2026 ${t('brand')} — ${t('land.footer')}</span> <a href="#/terms">${t('terms.link')}</a></footer>
  </div>`;
}

// ============ الدخول والتسجيل ============
function renderAuth(isRegister) {
  $('#app').innerHTML = `
  <div class="auth-page">
    <div class="auth-side">
      <a class="brand light" href="#/">${logo(44)}<span><b>${t('brand')}</b><small>${t('brand.tag')}</small></span></a>
      <h2>${t('auth.sideTitle')}</h2>
      <ul class="auth-points">
        <li>${icon('check')} ${t('auth.p1')}</li>
        <li>${icon('check')} ${t('auth.p2')}</li>
        <li>${icon('check')} ${t('auth.p3')}</li>
      </ul>
    </div>
    <div class="auth-main">
      <div class="auth-top"><a class="brand auth-brand" href="#/">${logo(32)}<b>${t('brand')}</b></a>${langBtn()}</div>
      <div id="auth-slot">
      <form class="auth-card" id="auth-form" novalidate>
        <h1>${isRegister ? t('auth.registerTitle') : t('auth.loginTitle')}</h1>
        <p class="muted">${isRegister ? t('auth.registerSub') : t('auth.loginSub')}</p>
        ${isRegister ? `
          <div class="seg" role="radiogroup" id="role-seg">
            <label><input type="radio" name="role" value="patient" checked><span>${icon('user')} ${t('role.patient')}</span></label>
            <label><input type="radio" name="role" value="doctor"><span>${icon('stethoscope')} ${t('role.doctor')}</span></label>
          </div>
          <label class="field"><span>${t('f.name')}</span><input name="name" required autocomplete="name"></label>` : ''}
        <label class="field"><span>${t('f.email')}</span><input name="email" type="email" required autocomplete="email" dir="ltr"></label>
        ${isRegister ? `<label class="field"><span>${t('f.mobile')}</span><input name="phone" type="tel" inputmode="tel" required dir="ltr" placeholder="05XXXXXXXX" autocomplete="tel"><small class="muted field-hint">${t('otp.phoneHint')}</small></label>` : ''}
        <label class="field"><span>${t('f.password')}</span><input name="password" type="password" required minlength="8" autocomplete="${isRegister ? 'new-password' : 'current-password'}" dir="ltr"></label>
        ${!isRegister ? `<a href="#" class="forgot-link" id="forgot-link">${t('auth.forgot')}</a>` : ''}
        ${isRegister ? `
          <div id="doctor-fields" hidden>
            <div class="info-box">${icon('shield')} ${t('auth.doctorNote')}</div>
            <label class="field"><span>${t('f.specialty')}</span><input name="specialty"></label>
            <label class="field"><span>${t('f.licenseNumber')}</span><input name="licenseNumber" dir="ltr"></label>
            <label class="field"><span>${t('f.licenseFile')}</span><input name="license" type="file" accept=".pdf,.jpg,.jpeg,.png"></label>
          </div>` : ''}
        <div class="form-error" id="auth-err" hidden></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit">${isRegister ? t('auth.register') : t('auth.login')}</button>
        <p class="auth-switch">${isRegister ? t('auth.haveAccount') : t('auth.noAccount')}
          <a href="#${isRegister ? '/login' : '/register'}">${isRegister ? t('auth.login') : t('auth.register')}</a></p>
        ${!isRegister && state.demo ? `
        <div class="demo-box">
          <b>${t('auth.demo')}</b>
          <div class="demo-grid">
            ${['patient', 'doctor'].map(r => `<button type="button" class="demo-btn" data-role="${r}">${t('role.' + r)}</button>`).join('')}
          </div>
        </div>` : ''}
      </form>
      </div>
    </div>
  </div>`;

  const form = $('#auth-form');
  const slot = $('#auth-slot');
  // التسجيل الجديد متوقف مؤقتاً: رسالة بدل النموذج
  if (isRegister && state.registrationOpen === false) {
    slot.innerHTML = `<div class="auth-card"><div class="status-ic">${icon('clock')}</div>
      <h1>${t('reg.closedTitle')}</h1><p class="muted">${t('reg.closedSub')}</p>
      <a class="btn btn-primary btn-block btn-lg" href="#/login">${t('auth.login')}</a>
      <a class="btn btn-ghost btn-block" href="#/cd">${t('cd.cta')}</a></div>`;
    return;
  }
  const fp = $('#forgot-link');
  if (fp) fp.onclick = e => { e.preventDefault(); renderForgot(slot, () => renderAuth(false)); };
  if (isRegister) {
    $$('input[name=role]', form).forEach(r => r.addEventListener('change', () => {
      $('#doctor-fields').hidden = form.role.value !== 'doctor';
    }));
  }
  $$('.demo-btn', form).forEach(b => b.onclick = async () => {
    try { signedIn(await api('/api/auth/demo', { method: 'POST', body: { role: b.dataset.role } })); }
    catch (ex) { const err = $('#auth-err'); err.textContent = errMsg(ex); err.hidden = false; }
  });
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('#auth-err'); err.hidden = true;
    const btn = $('button[type=submit]', form); btn.disabled = true;
    try {
      let data;
      if (isRegister) {
        const fd = new FormData(form);
        if (fd.get('role') !== 'doctor') { fd.delete('license'); fd.delete('specialty'); fd.delete('licenseNumber'); }
        const vid = viewerId(false);
        if (vid) fd.append('viewerId', vid);
        data = await api('/api/auth/register', { method: 'POST', body: fd });
      } else {
        data = await api('/api/auth/login', { method: 'POST', body: { email: form.email.value, password: form.password.value } });
      }
      const back = () => renderAuth(isRegister);
      if (data.needPhone) return renderPhoneStep(slot, data, back);
      if (data.otpRequired) {
        return renderOtpForm(slot, data, {
          title: isRegister ? t('otp.titleRegister') : t('otp.titleLogin'),
          onBack: back, onSuccess: signedIn,
        });
      }
      signedIn(data);
    } catch (ex) {
      err.textContent = errMsg(ex); err.hidden = false;
    } finally { btn.disabled = false; }
  };
}

// ============ فتح قرص الأشعة داخل المتصفح (بدون حساب وبدون رفع) ============
let pendingCd = null; // ملفات قرص فُتح محلياً وينتظر الحفظ بعد التسجيل

function renderLocalCd() {
  const app = $('#app');
  window.NoorProViewer?.dispose?.();
  app.innerHTML = `<div class="landing cd-page">
    ${publicHeader()}
    <main class="cd-main">
      <h1>${icon('dicom')} ${t('cd.title')}</h1>
      <p class="lead">${t('cd.lead')}</p>
      <div class="cd-pick">
        <label class="dropzone" id="cd-dz">
          <input type="file" id="cd-folder" webkitdirectory multiple>
          <div class="dz-ic">${icon('dicom')}</div>
          <b>${t('cd.pickFolder')}</b>
          <small class="muted">${t('cd.pickFolderSub')}</small>
        </label>
        <label class="folder-pick">
          <input type="file" id="cd-files" multiple>
          ${icon('file')} <span><b>${t('cd.pickFiles')}</b><small class="muted">${t('cd.pickFilesSub')}</small></span>
        </label>
      </div>
      <div class="info-box">${icon('lock')} ${t('cd.private')}</div>
      <div class="form-error" id="cd-err" hidden></div>
      ${state.user ? '' : `<section class="cd-why">
        <h2>${t('mk.whyTitle')}</h2>
        <div class="cd-why-grid">
          ${[['share', 'mk.b1'], ['storage', 'mk.b2'], ['stethoscope', 'mk.b3'], ['globe', 'mk.b4']].map(([i, k]) => `
            <div class="cd-why-item"><span class="feature-ic">${icon(i)}</span><div><b>${t(k + 't')}</b><small>${t(k + 'd')}</small></div></div>`).join('')}
        </div>
        <button class="btn btn-primary btn-lg" data-go="/register">${t('land.cta')}</button>
      </section>`}
    </main>
    <footer class="pub-footer">${logo(24)} <span>© 2026 ${t('brand')}</span></footer>
  </div>`;
  const open = async (list, folder) => {
    const files = [...list];
    if (!files.length) return;
    const err = $('#cd-err', app); err.hidden = true;
    const main = $('.cd-main', app);
    main.insertAdjacentHTML('beforeend', `<div class="loading" id="cd-loading"><span class="spinner"></span> <span id="cd-prog">${t('cd.reading')}</span></div>`);
    const pro = await loadProViewer();
    if (!pro || !pro.openLocal) { $('#cd-loading', app)?.remove(); err.textContent = t('cd.noViewer'); err.hidden = false; return; }
    let res;
    try { res = await pro.openLocal(files, { onProgress: (d, n) => { const p = $('#cd-prog', app); if (p) p.textContent = t('cd.readingN', { d, n }); } }); }
    catch (e) { console.error(e); res = { series: [] }; }
    $('#cd-loading', app)?.remove();
    if (!res.series.length) { err.textContent = t('cd.none'); err.hidden = false; return; }
    showLocalViewer(files, folder, res);
  };
  $('#cd-folder', app).onchange = e => open(e.target.files, true);
  $('#cd-files', app).onchange = e => open(e.target.files, false);
  const dz = $('#cd-dz', app);
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', async e => { const r = await filesFromDrop(e.dataTransfer); open(r.files, r.folder); });
}

function showLocalViewer(files, folder, res) {
  const app = $('#app');
  const total = res.series.reduce((a, s) => a + Math.max(s.sliceCount || 1, s.frames || 1), 0);
  app.innerHTML = `<div class="cd-viewer">
    <header class="cd-bar">
      <a class="brand" href="#/">${logo(30)}</a>
      <div class="cd-bar-title"><b>${esc(res.patient || t('cd.title'))}</b><small class="muted">${t('cd.summary', { s: res.series.length, n: total })}${res.skipped ? ' • ' + t('cd.skipped', { n: res.skipped }) : ''}</small></div>
      <span class="badge cd-local">${icon('lock')} ${t('cd.localBadge')}</span>
      <div class="row-gap">
        <button class="btn btn-primary btn-sm" id="cd-save">${icon('upload')} <span class="hide-sm">${t('cd.save')}</span></button>
        <button class="btn btn-ghost btn-sm" id="cd-close">${icon('x')} <span class="hide-sm">${t('cd.close')}</span></button>
      </div>
    </header>
    ${state.user ? '' : `<div class="mk-strip" id="mk-strip">${icon('sparkle')}<span id="mk-text">${t('mk.m1')}</span>
      <button class="btn btn-gold btn-sm" id="mk-reg">${t('mk.registerFree')}</button>
      <button class="icon-btn" id="mk-x" title="${t('cd.close')}">${icon('x')}</button></div>`}
    <div class="viewer-stage cd-stage" id="cd-stage"></div>
  </div>`;
  const stage = $('#cd-stage', app);
  // إحصاء الاستخدام: رقم جهاز عشوائي فقط
  const vid = viewerId(true);
  if (vid) api('/api/viewer/visit', { method: 'POST', body: { vid } }).catch(() => {});
  if (!state.user) startPromo(app, () => $('#cd-save', app).click());
  const main = res.series.reduce((best, s, i) => (Math.max(s.sliceCount, s.frames) > Math.max(res.series[best].sliceCount, res.series[best].frames) ? i : best), 0);
  window.NoorProViewer.mount(stage, { t, mode: 'full', series: res.series, index: main, stripCount: res.series.length })
    .catch(e => { console.error(e); stage.innerHTML = `<div class="viewer-msg">${t('cd.none')}</div>`; });
  const close = () => { window.NoorProViewer.dispose(); window.NoorProViewer.disposeLocal?.(); };
  $('#cd-close', app).onclick = () => { close(); renderLocalCd(); };
  $('#cd-save', app).onclick = async () => {
    // الحفظ في الحساب يتطلب التسجيل في المنصة
    if (state.user && state.user.role === 'patient') {
      openUploadModal(() => {}, { files, folder: true });
      return;
    }
    if (state.user) { toast(t('cd.patientOnly'), 'err'); return; }
    if (!(await confirmBox(t('cd.needAccount'), { danger: false, okText: t('auth.register') }))) return;
    pendingCd = { files, folder: true };
    close();
    go('/register');
  };
}

// رقم جهاز عشوائي لإحصاء مستخدمي العارض المجاني (لا يحتوي أي بيانات شخصية)
function viewerId(create) {
  try {
    let v = localStorage.getItem('noor_vid');
    if (!v && create) { v = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('noor_vid', v); }
    return v || null;
  } catch { return null; }
}

// رسائل تشجيع على التسجيل داخل العارض المجاني: شريط متبدّل + بطاقة بعد دقيقة (مرة واحدة)
function startPromo(app, onSave) {
  const strip = $('#mk-strip', app);
  if (!strip) return;
  const msgs = ['mk.m1', 'mk.m2', 'mk.m3', 'mk.m4', 'mk.m5'];
  let i = 0;
  const timer = setInterval(() => {
    const el = $('#mk-text', app);
    if (!el || !el.isConnected) return clearInterval(timer);
    i = (i + 1) % msgs.length;
    el.classList.add('fade');
    setTimeout(() => { el.textContent = t(msgs[i]); el.classList.remove('fade'); }, 250);
  }, 6000);
  $('#mk-reg', app).onclick = onSave;
  $('#mk-x', app).onclick = () => { strip.remove(); clearInterval(timer); setTimeout(() => window.NoorProViewer?.dispose && window.dispatchEvent(new Event('resize')), 50); };
  let shown = false;
  try { shown = sessionStorage.getItem('noor_promo') === '1'; } catch {}
  if (shown) return;
  setTimeout(() => {
    if (!$('#cd-stage', app) || !$('#cd-stage', app).isConnected || state.user || $('#modal-root').children.length) return;
    try { sessionStorage.setItem('noor_promo', '1'); } catch {}
    const m = modal(`
      <div class="modal-head"><h2>${icon('sparkle')} ${t('mk.cardTitle')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body mk-card">
        <p class="muted">${t('mk.cardLead')}</p>
        <ul class="mk-list">${['mk.b1', 'mk.b2', 'mk.b3', 'mk.b4'].map(k => `<li>${icon('check')} <span><b>${t(k + 't')}</b> — ${t(k + 'd')}</span></li>`).join('')}</ul>
        <div class="row-end"><button class="btn btn-ghost" data-close>${t('mk.later')}</button><button class="btn btn-primary" id="mk-save">${icon('upload')} ${t('cd.save')}</button></div>
        <p class="muted small center">${t('mk.free')}</p>
      </div>`);
    $('#mk-save', m).onclick = () => { closeModal(); onSave(); };
  }, 60000);
}

function signedIn(data) {
  state.user = data.user;
  toast(t('auth.welcome', { name: data.user.name }));
  goHome(data.user);
}

// ---- إدخال رمز التحقق المرسل للجوال ----
function renderOtpForm(host, ch, { title, onSuccess, onBack, withPassword = false, submitText, card = true }) {
  host.innerHTML = `
    <form class="${card ? 'auth-card ' : ''}otp-card" novalidate>
      <div class="otp-ic">${icon('lock')}</div>
      <h1>${esc(title)}</h1>
      <p class="muted">${ch.phoneMasked ? t('otp.sentTo', { phone: `<b dir="ltr">${esc(ch.phoneMasked)}</b>` }) : t('otp.sentGeneric')}</p>
      <div class="dev-code" ${ch.devCode ? '' : 'hidden'}>${icon('alert')} <span>${t('otp.devMode')}</span> <b dir="ltr">${esc(ch.devCode || '')}</b></div>
      <label class="field"><span>${t('otp.code')}</span>
        <input name="code" class="otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" dir="ltr" required placeholder="••••••"></label>
      ${withPassword ? `<label class="field"><span>${t('pf.new')}</span><input name="newPassword" type="password" minlength="8" required dir="ltr" autocomplete="new-password"><small class="muted field-hint">${t('otp.pwHint')}</small></label>` : ''}
      <div class="form-error" hidden></div>
      <button class="btn btn-primary btn-block btn-lg" type="submit">${esc(submitText || t('otp.verify'))}</button>
      <div class="otp-actions">
        <button type="button" class="link-btn" data-resend disabled></button>
        ${onBack ? `<button type="button" class="link-btn" data-back>${t('otp.back')}</button>` : ''}
      </div>
    </form>`;
  const form = $('form', host), err = $('.form-error', form), code = form.code, resend = $('[data-resend]', form);
  let left = ch.resendIn || 0;
  const tick = () => {
    if (!form.isConnected) return clearInterval(timer);
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? t('otp.resendIn', { s: left }) : t('otp.resend');
    left = Math.max(0, left - 1);
  };
  const timer = setInterval(tick, 1000); tick();
  const showErr = m => { err.innerHTML = m; err.hidden = false; };
  code.focus();
  code.oninput = () => {
    code.value = code.value.replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g, '').slice(0, 6);
    if (code.value.length === 6 && !withPassword) form.requestSubmit();
  };
  if (onBack) $('[data-back]', form).onclick = onBack;
  resend.onclick = async () => {
    err.hidden = true; resend.disabled = true;
    try {
      const d = await api('/api/auth/otp/resend', { method: 'POST', body: { challengeId: ch.challengeId } });
      left = d.resendIn; toast(t('otp.resent'));
      const dc = $('.dev-code', form); dc.hidden = !d.devCode; $('b', dc).textContent = d.devCode || '';
      code.value = ''; code.focus();
    } catch (ex) { if (ex.data?.wait) left = ex.data.wait; showErr(otpErr(ex)); }
    tick();
  };
  let sending = false;
  form.onsubmit = async e => {
    e.preventDefault();
    if (sending) return;
    if (code.value.length !== 6) return showErr(t('otp.enter6'));
    if (withPassword && form.newPassword.value.length < 8) return showErr(t('err.weak_password'));
    err.hidden = true; sending = true;
    const btn = $('button[type=submit]', form); btn.disabled = true;
    try {
      const d = await api('/api/auth/otp/verify', { method: 'POST', body: { challengeId: ch.challengeId, code: code.value, newPassword: withPassword ? form.newPassword.value : undefined } });
      clearInterval(timer);
      onSuccess(d);
    } catch (ex) {
      showErr(otpErr(ex)); code.value = ''; code.focus();
      if (['otp_too_many', 'otp_expired'].includes(ex.code)) left = 0;
    } finally { sending = false; btn.disabled = false; }
  };
}
function otpErr(ex) {
  if (ex.code === 'otp_invalid' && ex.data && ex.data.remaining != null) return t('otp.invalidLeft', { n: ex.data.remaining });
  if (ex.code === 'otp_wait') return t('err.otp_wait', { s: ex.data?.wait || 60 });
  return errMsg(ex);
}

// ---- حساب قديم بلا رقم: إضافة الجوال أثناء الدخول ----
function renderPhoneStep(host, data, onBack) {
  host.innerHTML = `
    <form class="auth-card otp-card" novalidate>
      <div class="otp-ic">${icon('user')}</div>
      <h1>${t('otp.addPhoneTitle')}</h1>
      <p class="muted">${t('otp.addPhoneSub')}</p>
      <label class="field"><span>${t('f.mobile')}</span><input name="phone" type="tel" inputmode="tel" required dir="ltr" placeholder="05XXXXXXXX" value="${esc(data.phone || '')}" autocomplete="tel"></label>
      <div class="form-error" hidden></div>
      <button class="btn btn-primary btn-block btn-lg" type="submit">${t('otp.sendCode')}</button>
      <div class="otp-actions"><button type="button" class="link-btn" data-back>${t('otp.back')}</button></div>
    </form>`;
  const form = $('form', host);
  $('[data-back]', form).onclick = onBack;
  form.phone.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('.form-error', form); err.hidden = true;
    try {
      const ch = await api('/api/auth/otp/phone', { method: 'POST', body: { challengeId: data.challengeId, phone: form.phone.value } });
      renderOtpForm(host, ch, { title: t('otp.titleLogin'), onBack, onSuccess: signedIn });
    } catch (ex) { err.textContent = otpErr(ex); err.hidden = false; }
  };
}

// ---- نسيت كلمة المرور ----
function renderForgot(host, onBack) {
  host.innerHTML = `
    <form class="auth-card otp-card" novalidate>
      <div class="otp-ic">${icon('help')}</div>
      <h1>${t('forgot.title')}</h1>
      <p class="muted">${t('forgot.sub')}</p>
      <label class="field"><span>${t('forgot.identifier')}</span><input name="identifier" required dir="ltr" autocomplete="username"></label>
      <div class="form-error" hidden></div>
      <button class="btn btn-primary btn-block btn-lg" type="submit">${t('otp.sendCode')}</button>
      <div class="otp-actions"><button type="button" class="link-btn" data-back>${t('otp.back')}</button></div>
    </form>`;
  const form = $('form', host);
  $('[data-back]', form).onclick = onBack;
  form.identifier.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('.form-error', form); err.hidden = true;
    if (!form.identifier.value.trim()) { err.textContent = t('err.missing_fields'); err.hidden = false; return; }
    try {
      const ch = await api('/api/auth/forgot', { method: 'POST', body: { identifier: form.identifier.value } });
      renderOtpForm(host, ch, {
        title: t('forgot.title'), withPassword: true, submitText: t('forgot.submit'), onBack,
        onSuccess: d => { toast(t('forgot.done')); signedIn(d); },
      });
    } catch (ex) { err.textContent = otpErr(ex); err.hidden = false; }
  };
}

// ============ دخول الأدمن (رابط مستقل /admin) ============
function renderAdminLogin() {
  document.title = t('adminLogin.docTitle');
  $('#app').innerHTML = `
  <div class="admin-login">
    <div class="admin-login-top">${langBtn()}</div>
    <form class="admin-card" id="adm-form" novalidate>
      <div class="admin-badge">${logo(48)}<span class="lock-chip">${icon('lock')}</span></div>
      <h1>${t('adminLogin.title')}</h1>
      <p>${t('adminLogin.sub')}</p>
      <label class="field"><span>${t('f.email')}</span><input name="email" type="email" required autocomplete="username" dir="ltr"></label>
      <label class="field"><span>${t('adminLogin.password')}</span><input name="password" type="password" required autocomplete="current-password" dir="ltr"></label>
      <div class="form-error" id="adm-err" hidden></div>
      <button class="btn btn-gold btn-block btn-lg" type="submit">${icon('shield')} ${t('adminLogin.submit')}</button>
      ${state.demo ? `<button type="button" class="admin-demo" id="adm-demo">${t('adminLogin.demo')}</button>` : ''}
      <a class="admin-back" href="/">${t('adminLogin.back')}</a>
    </form>
  </div>`;
  const form = $('#adm-form');
  const demoBtn = $('#adm-demo');
  if (demoBtn) demoBtn.onclick = async () => {
    try { const { user } = await api('/api/auth/demo', { method: 'POST', body: { role: 'admin' } }); state.user = user; toast(t('auth.welcome', { name: user.name })); go('/overview'); }
    catch (ex) { const err = $('#adm-err'); err.textContent = errMsg(ex); err.hidden = false; }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('#adm-err'); err.hidden = true;
    const btn = $('button[type=submit]', form); btn.disabled = true;
    try {
      const data = await api('/api/admin/login', { method: 'POST', body: { email: form.email.value, password: form.password.value } });
      state.user = data.user;
      toast(t('auth.welcome', { name: data.user.name }));
      document.title = state.lang === 'ar' ? 'نور | لوحة الإدارة' : 'Noor | Admin';
      go('/overview');
    } catch (ex) { err.textContent = errMsg(ex); err.hidden = false; }
    finally { btn.disabled = false; }
  };
}

// ============ الشروط وسياسة الخصوصية ============
function renderTerms() {
  $('#app').innerHTML = `
  <div class="landing">
    ${publicHeader()}
    <article class="terms card">
      <h1>${t('terms.title')}</h1>
      <p class="muted small">${t('terms.updated')}</p>
      ${t('terms.body')}
    </article>
    <footer class="pub-footer">${logo(24)} <span>© 2026 ${t('brand')}</span></footer>
  </div>`;
  window.scrollTo(0, 0);
}

// ============ الهيكل العام ============
const NAV = {
  patient: [
    { path: '/app/files', view: 'files', icon: 'file', key: 'nav.files' },
    { path: '/app/shares', view: 'shares', icon: 'share', key: 'nav.shares' },
    { path: '/app/opinions', view: 'opinions', icon: 'stethoscope', key: 'nav.opinions' },
    { path: '/app/profile', view: 'profile', icon: 'user', key: 'nav.profile' },
  ],
  doctor: [
    { path: '/app/inbox', view: 'inbox', icon: 'inbox', key: 'nav.inbox' },
    { path: '/app/opinions', view: 'opinions', icon: 'note', key: 'nav.opinionsDoc' },
    { path: '/app/profile', view: 'profile', icon: 'user', key: 'nav.profile' },
  ],
  // لوحة الأدمن على الرابط المستقل /admin
  admin: [
    { path: '/overview', view: 'admin', icon: 'chart', key: 'nav.overview' },
    { path: '/users', view: 'admin/users', icon: 'users', key: 'nav.users' },
    { path: '/doctors', view: 'admin/doctors', icon: 'shield', key: 'nav.verify' },
    { path: '/centers', view: 'admin/centers', icon: 'hospital', key: 'nav.centers' },
    { path: '/billing', view: 'admin/billing', icon: 'storage', key: 'nav.billing' },
    { path: '/trash', view: 'admin/trash', icon: 'trash', key: 'nav.trash' },
    { path: '/activity', view: 'admin/activity', icon: 'activity', key: 'nav.activity' },
    { path: '/profile', view: 'profile', icon: 'user', key: 'nav.profile' },
  ],
};

function renderShell(item) {
  const u = state.user;
  const current = item.path, page = item.view;
  $('#app').innerHTML = `
  <div class="shell ${u.role === 'admin' ? 'shell-admin' : ''}">
    <aside class="sidebar">
      <a class="brand" href="${u.role === 'admin' ? '#/overview' : '#/'}">${logo(36)}<span><b>${t('brand')}</b><small>${t('role.' + u.role)}</small></span></a>
      <nav class="side-nav">
        ${NAV[u.role].map(n => `<a href="#${n.path}" class="${current === n.path ? 'active' : ''}" data-go="${n.path}">${icon(n.icon)}<span>${t(n.key)}</span>
          ${n.path === '/doctors' ? '<em class="nav-badge" id="pending-badge" hidden></em>' : ''}${n.path === '/trash' ? '<em class="nav-badge muted-badge" id="trash-badge" hidden></em>' : ''}</a>`).join('')}
      </nav>
      <div class="side-foot">
        <div class="me"><span class="avatar">${esc(u.name.replace(/^د\.\s*/, '').trim()[0] || '?')}</span><div><b>${esc(u.name)}</b><small dir="ltr">${esc(u.email)}</small></div></div>
        <button class="btn btn-ghost btn-sm btn-block" id="logout">${icon('logout')} ${t('auth.logout')}</button>
      </div>
    </aside>
    <div class="nav-scrim" id="nav-scrim"></div>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn menu-btn" id="menu-btn" aria-label="menu">${icon('menu')}</button>
        <div class="topbar-title" id="page-title"></div>
        <div class="topbar-actions">${langBtn()}</div>
      </header>
      <main class="content" id="view"><div class="loading"><span class="spinner"></span></div></main>
    </div>
  </div>`;
  $('#logout').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    if (isAdminPath()) { history.replaceState(null, '', '/admin'); render(); } else go('/');
  };
  $('#menu-btn').onclick = () => document.body.classList.toggle('nav-open');
  $('#nav-scrim').onclick = () => document.body.classList.remove('nav-open');

  const views = {
    'files': viewFiles, 'shares': viewShares, 'profile': viewProfile, 'inbox': viewInbox,
    'admin': viewAdminOverview, 'admin/users': viewAdminUsers, 'admin/doctors': viewAdminDoctors,
    'admin/centers': viewAdminCenters, 'admin/activity': viewAdminActivity, 'admin/trash': viewAdminTrash,
    'opinions': viewOpinions, 'admin/billing': viewAdminBilling,
  };
  $('#page-title').textContent = t(item.key);
  if (u.role === 'admin') api('/api/admin/stats').then(s => {
    const b = $('#pending-badge'); if (b && s.pendingDoctors) { b.textContent = s.pendingDoctors; b.hidden = false; }
    const tb = $('#trash-badge'), n = s.trash ? s.trash.files + s.trash.users : 0; if (tb && n) { tb.textContent = n; tb.hidden = false; }
  }).catch(() => {});
  const viewEl = $('#view');
  (views[page] || viewFiles)(viewEl).catch(e => {
    if (viewEl.isConnected) viewEl.innerHTML = `<div class="empty">${icon('alert')}<p>${esc(errMsg(e))}</p></div>`;
  });
}

function pageHead(title, sub, actions = '') {
  return `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div><div class="page-actions">${actions}</div></div>`;
}
function emptyState(ic, title, sub, action = '') {
  return `<div class="empty"><div class="empty-ic">${icon(ic)}</div><h3>${title}</h3><p class="muted">${sub}</p>${action}</div>`;
}

// ============ المريض: الملفات ============
async function getCenters() {
  if (!state.centers) state.centers = (await api('/api/centers')).centers;
  return state.centers;
}

async function viewFiles(el) {
  const { files } = await api('/api/files');
  const ui = { q: '', cat: 'all', selected: new Set() };

  el.innerHTML = `
    ${pageHead(t('files.title'), t('files.sub'), `<button class="btn btn-primary" id="upload-btn">${icon('upload')} ${t('files.upload')}</button>`)}
    ${planBanner()}
    <div class="stat-row small" id="file-stats"></div>
    <div class="toolbar">
      <div class="search">${icon('search')}<input id="q" placeholder="${t('files.search')}"></div>
      <div class="chips" id="cats">
        <button class="chip active" data-cat="all">${t('cat.all')}</button>
        ${CATS.map(c => `<button class="chip" data-cat="${c}"><i class="dot c-${c}"></i>${t('cat.' + c)}</button>`).join('')}
      </div>
    </div>
    <div class="select-bar" id="select-bar" hidden>
      <span id="sel-count"></span>
      <div class="row-gap"><button class="btn btn-ghost btn-sm" id="sel-clear">${t('cancel')}</button><button class="btn btn-primary btn-sm" id="sel-share">${icon('share')} ${t('files.shareSelected')}</button></div>
    </div>
    <div id="file-grid" class="file-grid"></div>`;

  const grid = $('#file-grid', el);
  function drawStats() {
    $('#file-stats', el).innerHTML = `
      <div class="mini-stat"><b>${files.length}</b><span>${t('files.count')}</span></div>
      <div class="mini-stat"><b>${files.filter(f => f.kind === 'dicom').length}</b><span>${t('kind.dicom')}</span></div>
      <div class="mini-stat"><b>${fmtSize(files.reduce((a, f) => a + f.size, 0))}</b><span>${t('files.storage')}</span></div>
      <div class="mini-stat"><b>${files.reduce((a, f) => a + f.notesCount, 0)}</b><span>${t('files.doctorNotes')}</span></div>`;
  }
  function draw() {
    drawStats();
    const q = ui.q.trim().toLowerCase();
    const list = files.filter(f => (ui.cat === 'all' || f.category === ui.cat) &&
      (!q || [f.title, f.center, f.originalName, f.notes, ...(f.series || []).map(x => x.description), ...(f.modalities || [])].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => (b.examDate || b.createdAt).localeCompare(a.examDate || a.createdAt));
    if (!files.length) {
      grid.innerHTML = emptyState('upload', t('files.emptyTitle'), t('files.emptySub'), `<button class="btn btn-primary" id="empty-up">${icon('upload')} ${t('files.upload')}</button>`);
      $('#empty-up', grid).onclick = () => openUpload();
      return;
    }
    if (!list.length) { grid.innerHTML = emptyState('search', t('files.noResults'), ''); return; }
    grid.innerHTML = list.map(f => `
      <article class="file-card ${ui.selected.has(f.id) ? 'selected' : ''}" data-id="${f.id}">
        <label class="file-check" title="${t('select')}"><input type="checkbox" ${ui.selected.has(f.id) ? 'checked' : ''}><span></span></label>
        <button class="file-thumb c-${f.category}" data-act="view">${icon(kindIcon(f.kind))}<small>${f.kind === 'dicom' && f.series ? studyLabel(f) : t('kind.' + f.kind)}</small></button>
        ${f.processing ? `<span class="proc-badge"><span class="spinner sm"></span> ${t('files.compressing')}</span>` : ''}
        <div class="file-body">
          <h3 title="${esc(f.title)}">${esc(f.title)}</h3>
          <div class="file-meta">
            <span class="badge c-${f.category}">${t('cat.' + f.category)}</span>
            <span>${icon('clock')} ${fmtDate(f.examDate || f.createdAt)}</span>
          </div>
          ${f.center ? `<div class="file-center">${icon('hospital')} ${esc(f.center)}</div>` : ''}
          ${savedLine(f)}
          ${f.notesCount ? `<button class="note-flag" data-act="view">${icon('note')} ${t('files.notesFrom', { n: f.notesCount })}</button>` : ''}
        </div>
        <div class="file-actions">
          <button class="icon-btn" data-act="view" title="${t('view')}">${icon('eye')}</button>
          <button class="icon-btn" data-act="share" title="${t('share')}">${icon('share')}</button>
          ${f.category === 'imaging' || f.kind === 'dicom' || f.kind === 'nifti' ? `<button class="icon-btn" data-act="opinion" title="${t('op.request')}">${icon('stethoscope')}</button>` : ''}
          <button class="icon-btn" data-act="edit" title="${t('edit')}">${icon('edit')}</button>
          <button class="icon-btn danger" data-act="delete" title="${t('delete')}">${icon('trash')}</button>
        </div>
      </article>`).join('');
  }
  function drawSel() {
    $('#select-bar', el).hidden = !ui.selected.size;
    $('#sel-count', el).textContent = t('files.selected', { n: ui.selected.size });
  }
  draw();

  // متابعة الفيديوهات التي يجري ضغطها على الخادم
  const poll = setInterval(async () => {
    if (!el.isConnected) return clearInterval(poll);
    if (!files.some(f => f.processing)) return;
    try {
      const fresh = (await api('/api/files')).files;
      let changed = false;
      for (const f of files) {
        const n = fresh.find(x => x.id === f.id);
        if (n && f.processing && !n.processing) { Object.assign(f, n); changed = true; toast(t('files.videoReady', { title: f.title })); }
      }
      if (changed && el.isConnected) draw();
    } catch {}
  }, 5000);

  $('#q', el).oninput = e => { ui.q = e.target.value; draw(); };
  $('#cats', el).onclick = e => {
    const c = e.target.closest('[data-cat]'); if (!c) return;
    ui.cat = c.dataset.cat; $$('.chip', el).forEach(x => x.classList.toggle('active', x === c)); draw();
  };
  $('#upload-btn', el).onclick = () => openUpload();
  $$('[data-plans]', el).forEach(b => { b.onclick = () => openPlans({ files }); });
  // قرص فُتح محلياً قبل التسجيل: نعرض رفعه مباشرة بعد الدخول
  if (pendingCd && state.user.role === 'patient') {
    const p = pendingCd; pendingCd = null;
    setTimeout(() => openUploadModal(created => { for (const c of created) { const i = files.findIndex(x => x.id === c.id); if (i >= 0) files[i] = c; else files.push(c); } draw(); }, p), 300);
  }
  $('#sel-clear', el).onclick = () => { ui.selected.clear(); draw(); drawSel(); };
  $('#sel-share', el).onclick = () => openShare(files, [...ui.selected]);

  grid.onchange = e => {
    const card = e.target.closest('.file-card'); if (!card) return;
    e.target.checked ? ui.selected.add(card.dataset.id) : ui.selected.delete(card.dataset.id);
    card.classList.toggle('selected', e.target.checked); drawSel();
  };
  grid.onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const f = files.find(x => x.id === b.closest('.file-card').dataset.id);
    const act = b.dataset.act;
    if (act === 'view') openFileViewer(f, {
      url: `/api/files/${f.id}/content`, canDownload: true, notes: true, viewerMode: 'simple',
      dicomList: files.filter(x => x.kind === 'dicom').map(x => ({ file: x, url: `/api/files/${x.id}/content` })),
    });
    if (act === 'share') openShare(files, [f.id]);
    if (act === 'opinion') openOpinionRequest(f);
    if (act === 'edit') openEditFile(f, () => draw());
    if (act === 'delete' && await confirmBox(t('files.confirmDelete', { title: f.title }))) {
      try {
        await api('/api/files/' + f.id, { method: 'DELETE' });
        files.splice(files.indexOf(f), 1); ui.selected.delete(f.id); draw(); drawSel();
        toast(t('files.deleted'));
      } catch (ex) { toast(errMsg(ex), 'err'); }
    }
  };

  function openUpload() {
    openUploadModal(created => {
      // الدراسة التي أُضيفت لها صور تُستبدل ببطاقتها المحدثة بدل تكرارها
      for (const c of created) { const i = files.findIndex(x => x.id === c.id); if (i >= 0) files[i] = c; else files.push(c); }
      draw();
      if (created.some(f => f.processing)) toast(t('up.videoProcessing'));
    });
  }
}

function studyLabel(f) {
  const mod = (f.modalities || []).join('/') || 'DICOM';
  return f.seriesCount > 1 ? t('files.studyLabel', { mod, s: f.seriesCount, n: f.imageCount }) : t('files.studyLabel1', { mod, n: f.imageCount });
}

function savedLine(f) {
  if (!f.originalSize || f.originalSize <= f.size || f.processing) return '';
  const pct = Math.round((1 - f.size / f.originalSize) * 100);
  return `<div class="saved-line" title="${fmtSize(f.originalSize)} → ${fmtSize(f.size)}">${icon('storage')} ${t('files.saved', { pct })}</div>`;
}

// ---- نافذة الرفع: اختيار ← مراجعة وموافقة ← رفع مع حالة لكل ملف ----
const UP_EXT = {
  pdf: 'pdf', jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', dcm: 'dicom', dicom: 'dicom', nii: 'nifti',
};
async function detectClientKind(file) {
  const name = file.name || '';
  if (name.toUpperCase() === 'DICOMDIR') return 'ignore';
  if (/\.nii\.gz$/i.test(name)) return 'nifti';
  // المحتوى أولاً: بعض الأقراص تسمّي صور الأشعة بامتدادات مضللة (مثل HELPRU.PDF)
  if (file.size > 132) {
    try { if (await file.slice(128, 132).text() === 'DICM') return 'dicom'; } catch {}
  }
  let rawDicom = false;
  try {
    const b = new DataView(await file.slice(0, 4).arrayBuffer());
    rawDicom = file.size > 132 && b.getUint16(0, true) === 0x0008 && b.getUint16(2, true) < 0x0100;
  } catch {}
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (ext === 'pdf') {
    try { if (await file.slice(0, 4).text() === '%PDF') return 'pdf'; } catch {}
    return rawDicom ? 'dicom' : null;
  }
  if (UP_EXT[ext]) return UP_EXT[ext];
  return rawDicom ? 'dicom' : null;
}

// قراءة مجلد مسحوب إلى منطقة الإفلات (مع المجلدات الفرعية)
async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!entries.some(e => e.isDirectory)) return { files: [...dt.files], folder: false };
  const out = [];
  const walk = async entry => {
    if (entry.isFile) { out.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) await walk(e);
    }
  };
  for (const e of entries) await walk(e);
  return { files: out, folder: true };
}

// تقسيم ملفات الأشعة إلى دفعات (عدد وحجم محدودان) حتى لا يتعطل رفع الأقراص الكبيرة
function makeBatches(files, maxCount = 40, maxBytes = 40 * 1024 * 1024) {
  const batches = [];
  let cur = [], bytes = 0;
  for (const f of files) {
    if (cur.length && (cur.length >= maxCount || bytes + f.size > maxBytes)) { batches.push(cur); cur = []; bytes = 0; }
    cur.push(f); bytes += f.size;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

async function openUploadModal(onDone, initial = null) {
  const centers = await getCenters().catch(() => []);
  const needTerms = !state.user.termsAcceptedAt;
  const items = []; // { id, kind, files[], attachments[], ignored, name, size, url, state: 'ready'|'skip'|'uploading'|'done'|'error', note }
  const urls = [];
  let busy = false, finished = false, seq = 0;
  const created = new Map(); // id -> آخر نسخة من البطاقة (الدفعات تعيد نفس الدراسة)

  const m = modal(`
    <div class="modal-head"><h2>${icon('upload')} ${t('up.title')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body" id="up-form">
      <div class="up-pickers" id="pickers">
        <label class="dropzone" id="dz">
          <input type="file" id="up-input" multiple>
          <div class="dz-ic">${icon('upload')}</div>
          <b>${t('up.drop')}</b>
          <small class="muted">${t('up.types')}</small>
        </label>
        <label class="folder-pick">
          <input type="file" id="up-folder" webkitdirectory multiple>
          ${icon('dicom')} <span><b>${t('up.folder')}</b><small class="muted">${t('up.folderSub')}</small></span>
        </label>
      </div>
      <section id="review" hidden>
        <div class="review-head"><h4>${icon('eye')} ${t('up.review')}</h4><span class="muted small" id="review-count"></span></div>
        <ul class="review-list" id="review-list"></ul>
      </section>
      <div id="meta">
        <label class="anon-toggle" id="anon-box" hidden>
          <input type="checkbox" id="anon" checked>
          <span><b>${icon('shield')} ${t('anon.toggle')}</b><small>${t('anon.sub')}</small><small class="anon-pdf" id="anon-pdf" hidden>${icon('alert')} ${t('anon.pdfNote')}</small></span>
        </label>
        <div class="grid-2">
          <label class="field"><span>${t('f.title')}</span><input name="title" placeholder="${t('up.titlePh')}"></label>
          <label class="field"><span>${t('f.category')}</span><select name="category">${CATS.map(c => `<option value="${c}">${t('cat.' + c)}</option>`).join('')}</select></label>
          <label class="field"><span>${t('f.examDate')}</span><input name="examDate" type="date"></label>
          <label class="field"><span>${t('f.center')}</span><input name="center" list="centers-dl" placeholder="${t('up.centerPh')}"></label>
        </div>
        <datalist id="centers-dl">${centers.map(c => `<option value="${esc(state.lang === 'en' && c.nameEn ? c.nameEn : c.name)}">`).join('')}</datalist>
        <label class="field"><span>${t('f.notes')} <small class="muted">(${t('f.optional')})</small></span><textarea name="notes" rows="2"></textarea></label>
        ${needTerms ? `<label class="terms-check"><input type="checkbox" id="terms"><span>${t('up.terms', { link: `<a href="/#/terms" target="_blank" rel="noopener">${t('up.termsLink')}</a>` })}</span></label>` : ''}
      </div>
      <div class="up-summary" id="summary" hidden></div>
      <div class="form-error" id="up-err" hidden></div>
      <div class="row-end">
        <button type="button" class="btn btn-ghost" data-close id="up-cancel">${t('cancel')}</button>
        <button class="btn btn-primary" type="submit" id="up-submit" disabled>${icon('check')} ${t('up.approve')}</button>
      </div>
    </form>`, { wide: true, onClose: () => { urls.forEach(u => URL.revokeObjectURL(u)); if (created.size) onDone([...created.values()]); } });

  const list = $('#review-list', m), submit = $('#up-submit', m), form = $('#up-form', m);
  const termsBox = $('#terms', m);
  const anonBox = $('#anon', m);
  anonBox.onchange = () => drawList();
  const validItems = () => items.filter(i => i.state !== 'skip');

  function thumb(it) {
    if (it.kind === 'image') return `<img src="${it.url}" alt="">`;
    if (it.kind === 'video') return `<video src="${it.url}#t=0.5" muted preload="metadata" playsinline></video>`;
    return icon(kindIcon(it.kind));
  }
  function statusHtml(it) {
    if (it.state === 'skip') return `<span class="st-icon bad" title="${esc(it.note)}">${icon('x')}</span>`;
    if (it.state === 'ready') return busy || finished ? '' : `<button type="button" class="icon-btn danger" data-remove="${it.id}" title="${t('up.remove')}">${icon('trash')}</button>`;
    if (it.state === 'uploading') return `<span class="st-icon"><span class="spinner sm"></span></span>`;
    if (it.state === 'done') return `<span class="st-icon ok">${icon('check')}</span>`;
    return `<span class="st-icon bad">${icon('x')}</span>`;
  }
  function drawList() {
    $('#review', m).hidden = !items.length;
    const v = validItems();
    $('#review-count', m).textContent = t('up.reviewCount', { n: v.length });
    list.innerHTML = items.map(it => `
      <li class="rv rv-${it.state}" data-id="${it.id}">
        <span class="rv-thumb c-${it.kind === 'dicom' ? 'imaging' : it.kind === 'pdf' ? 'report' : 'other'}">${thumb(it)}</span>
        <div class="rv-text">
          <b title="${esc(it.name)}">${esc(it.name)}</b>
          <small>${it.kind && it.kind !== 'ignore' ? t('kind.' + it.kind) + ' • ' : ''}${it.files.length > 1 ? t('up.nFiles', { n: it.files.length }) + ' • ' : ''}${fmtSize(it.size)}</small>
          ${it.state === 'uploading' ? `<div class="progress sm"><i style="width:${it.pct || 0}%"></i></div><small class="rv-pct muted">${esc(it.progressText || '')}</small>` : ''}
          ${it.note ? `<small class="rv-note ${it.state === 'done' ? 'ok' : it.state === 'skip' || it.state === 'error' ? 'bad' : ''}">${it.note}</small>` : ''}
        </div>
        <div class="rv-status">${statusHtml(it)}</div>
      </li>`).join('');
    submit.disabled = busy || !v.length || (termsBox && !termsBox.checked && !state.user.termsAcceptedAt);
    const hasDicom = v.some(i => i.kind === 'dicom');
    $('#anon-box', m).hidden = !hasDicom;
    $('#anon-pdf', m).hidden = !(anonBox.checked && v.some(i => i.kind === 'pdf' || i.kind === 'image' || (i.attachments && i.attachments.length)));
  }

  function dicomItem() {
    let study = items.find(i => i.kind === 'dicom' && i.state === 'ready');
    if (!study) { study = { id: ++seq, kind: 'dicom', files: [], attachments: [], ignored: 0, size: 0, state: 'ready' }; items.push(study); }
    return study;
  }
  function studyNote(st) {
    const parts = [];
    if (st.attachments.length) parts.push(t('up.withReport', { n: st.attachments.length }));
    if (st.ignored) parts.push(t('up.ignoredCd', { n: st.ignored }));
    st.note = parts.join(' • ');
  }

  async function addFiles(fileList, inFolder = false) {
    if (busy || finished) return;
    const classified = [];
    for (const f of [...fileList]) classified.push({ f, kind: await detectClientKind(f) });
    // مجلد قرص أشعة: نأخذ الأشعة وتقارير PDF فقط، ونتجاهل الصور المصدّرة والبرامج
    const isCd = inFolder && classified.some(x => x.kind === 'dicom');
    for (const { f, kind } of classified) {
      if (kind === 'ignore') continue;
      if (kind === 'dicom') {
        const st = dicomItem();
        st.files.push(f); st.size += f.size;
        st.name = st.files.length > 1 ? t('up.dicomStudy') : f.name;
        continue;
      }
      if (isCd) {
        const st = dicomItem();
        // تقارير الأشعة فقط: نتجاهل أدلة برنامج العرض المرفق بالقرص (Manual, Help, License...)
        const where = (f.webkitRelativePath || f.relPath || f.name || '').toLowerCase();
        const manual = /manual|help|licen[cs]e|readme|guide|eula|install|handbuch|viewer|instruction|copyright|third.?party/.test(where);
        if (kind === 'pdf' && !manual) { st.attachments.push(f); st.size += f.size; } else st.ignored++;
        continue;
      }
      // رفع الفيديو غير متاح: يظهر الملف مع رسالة واضحة ولا يُرفع
      const blocked = kind === 'video' && !state.allowVideo;
      const it = { id: ++seq, kind, files: [f], name: f.name, size: f.size, state: kind && !blocked ? 'ready' : 'skip', note: blocked ? t('up.videoBlocked') : kind ? '' : t('up.unsupported') };
      if (kind === 'image' || kind === 'video') { it.url = URL.createObjectURL(f); urls.push(it.url); }
      items.push(it);
    }
    items.filter(i => i.kind === 'dicom' && i.state === 'ready').forEach(studyNote);
    // الأشعة تُصنَّف تلقائياً، ولا نغيّر تصنيف بقية الملفات
    if (items.length && items.every(i => i.kind === 'dicom' || i.state === 'skip')) m.querySelector('[name=category]').value = 'imaging';
    drawList();
  }

  if (initial && initial.files && initial.files.length) addFiles(initial.files, !!initial.folder);
  $('#up-input', m).onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  $('#up-folder', m).onchange = e => { addFiles(e.target.files, true); e.target.value = ''; };
  const dz = $('#dz', m);
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', async e => { const r = await filesFromDrop(e.dataTransfer); addFiles(r.files, r.folder); });
  list.onclick = e => {
    const b = e.target.closest('[data-remove]'); if (!b) return;
    items.splice(items.findIndex(i => i.id === +b.dataset.remove), 1);
    drawList();
  };
  if (termsBox) termsBox.onchange = drawList;

  function post(files, attachments, meta, onProgress) {
    return new Promise(resolve => {
      const fd = new FormData();
      Object.entries(meta).forEach(([k, v]) => fd.append(k, v));
      files.forEach(f => fd.append('files', f));
      (attachments || []).forEach(f => fd.append('attachments', f));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/files');
      xhr.upload.onprogress = ev => { if (ev.lengthComputable) onProgress(ev.loaded, ev.total); };
      xhr.onload = () => { let d = {}; try { d = JSON.parse(xhr.responseText); } catch {} resolve({ ok: xhr.status === 200, status: xhr.status, data: d }); };
      xhr.onerror = () => resolve({ ok: false, status: 0, data: { error: 'server_error' } });
      xhr.send(fd);
    });
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function setPct(it, pct) {
    it.pct = pct;
    const bar = list.querySelector(`[data-id="${it.id}"] .progress i`);
    if (bar) bar.style.width = pct + '%';
    const lbl = list.querySelector(`[data-id="${it.id}"] .rv-pct`);
    if (lbl) lbl.textContent = it.progressText || '';
  }
  const bytesOf = arr => (arr || []).reduce((a, f) => a + f.size, 0);

  // إخفاء الهوية داخل الجهاز: ملف تعذّر تنظيفه لا يُرفع (حماية الخصوصية)
  async function anonBatch(it, files) {
    const out = [];
    for (const f of files) {
      if (f._anon) { out.push(f); continue; }
      try {
        const r = await window.NoorAnon.anonymizeFile(f);
        r.file._anon = true;
        it.anonOk = (it.anonOk || 0) + 1;
        if (r.burnedIn) it.burnedIn = (it.burnedIn || 0) + 1;
        out.push(r.file);
      } catch (e) { console.warn('anonymize failed', f.name, e.message); it.anonFailed = (it.anonFailed || 0) + 1; }
    }
    return out;
  }

  // يرفع عنصراً (ملف عادي = طلب واحد، دراسة أشعة = دفعات متتالية مع إعادة المحاولة عند انقطاع الاتصال)
  async function send(it, meta) {
    const batches = it.kind === 'dicom' ? makeBatches(it.files) : [it.files];
    // تقارير القرص تُوزَّع على الدفعات (10 في كل طلب) بدل إرسالها كلها مع أول دفعة
    const attChunks = [];
    for (let i = 0; i < (it.attachments || []).length; i += 10) attChunks.push(it.attachments.slice(i, i + 10));
    const steps = Math.max(batches.length, attChunks.length);
    const total = bytesOf(it.files) + bytesOf(it.attachments) || 1;
    let sentBytes = 0, sentFiles = 0;
    const results = [], skipped = [];
    for (let b = 0; b < steps; b++) {
      let files = batches[b] || [];
      const att = attChunks[b] || [];
      if (meta.anonymized === '1' && it.kind === 'dicom' && files.length) {
        it.progressText = t('anon.working'); setPct(it, it.pct);
        files = await anonBatch(it, files);
        batches[b] = files;
        if (!files.length && !att.length) continue;
      }
      // طلب فيه تقارير فقط: نرفقها بالدراسة التي أُنشئت في الدفعات السابقة
      const m2 = files.length || !it.studyId ? meta : { ...meta, studyId: it.studyId };
      const batchBytes = bytesOf(files) + bytesOf(att);
      let r;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) { it.progressText = t('up.retrying', { n: attempt }); setPct(it, it.pct); await sleep(2000 * 2 ** (attempt - 1)); }
        r = await post(files, att, m2, (loaded, tot) => {
          it.progressText = batches.length > 1 ? t('up.batchProgress', { done: sentFiles + Math.round(files.length * loaded / tot), total: it.files.length }) : '';
          setPct(it, Math.min(100, Math.round((sentBytes + batchBytes * loaded / tot) / total * 100)));
        });
        if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) break; // أخطاء البيانات لا تُعاد
      }
      if (!r.ok) {
        it.remaining = batches.slice(b).flat();
        it.remainingAttachments = attChunks.slice(b).flat();
        if (r.data && r.data.detail) console.warn('upload rejected:', r.data.detail);
        return { ok: false, data: r.data, results, skipped, uploadedFiles: sentFiles };
      }
      sentBytes += batchBytes;
      sentFiles += files.length;
      const study = (r.data.files || []).find(x => x.kind === 'dicom');
      if (study && !it.studyId) it.studyId = study.id;
      results.push(...(r.data.files || []));
      skipped.push(...(r.data.skipped || []));
      if (!state.user.termsAcceptedAt) state.user.termsAcceptedAt = new Date().toISOString();
    }
    it.remaining = null;
    return { ok: true, results, skipped };
  }

  form.onsubmit = async e => {
    e.preventDefault();
    if (finished) return closeModal();
    const err = $('#up-err', m); err.hidden = true;
    // إعادة المحاولة: ما بقي من الدفعات التي لم تُرفع
    items.filter(i => i.state === 'error' && ((i.remaining && i.remaining.length) || (i.remainingAttachments && i.remainingAttachments.length))).forEach(i => {
      i.files = i.remaining; i.attachments = i.remainingAttachments || []; i.state = 'ready'; i.note = '';
    });
    const todo = validItems().filter(i => i.state === 'ready');
    if (!todo.length) return;
    if (termsBox && !termsBox.checked && !state.user.termsAcceptedAt) { err.textContent = t('err.terms_required'); err.hidden = false; return; }
    busy = true;
    $('#pickers', m).hidden = true; $('#meta', m).hidden = true; $('#up-cancel', m).hidden = true; $('#summary', m).hidden = true;
    submit.innerHTML = `<span class="spinner sm light"></span> ${t('up.uploading')}`;
    const fdv = new FormData(form);
    const title = (fdv.get('title') || '').trim();
    for (const it of todo) {
      it.state = 'uploading'; it.pct = 0; it.progressText = ''; drawList();
      const meta = {
        title: title && todo.length > 1 ? (it.kind === 'dicom' ? title : `${title} — ${it.name}`) : title,
        category: it.kind === 'dicom' || it.kind === 'nifti' ? 'imaging' : fdv.get('category'),
        examDate: fdv.get('examDate') || '', center: fdv.get('center') || '', notes: fdv.get('notes') || '',
        acceptTerms: termsBox && termsBox.checked ? '1' : '',
        anonymized: it.kind === 'dicom' && anonBox.checked ? '1' : '',
      };
      const r = await send(it, meta);
      // نسخة أحدث من نفس البطاقة تحل محل السابقة (الدفعات تعيد الدراسة نفسها)
      const mine = new Map();
      r.results.forEach(f => { created.set(f.id, f); mine.set(f.id, f); });
      const dups = r.skipped.filter(x => x.reason === 'duplicate').reduce((a, x) => a + (+x.name || 1), 0);
      const notImg = r.skipped.filter(x => x.reason !== 'duplicate').length;
      const notes = [...mine.values()].map(f => {
        if (f.processing) return t('up.noteVideo');
        if (f.kind === 'dicom') return t('up.noteStudy', { title: esc(f.title), s: f.seriesCount, n: f.imageCount }) + (f.attachments && f.attachments.length ? ' • ' + t('up.withReport', { n: f.attachments.length }) : '');
        if (f.originalSize > f.size) return t('up.noteSaved', { from: fmtSize(f.originalSize), to: fmtSize(f.size), pct: Math.round((1 - f.size / f.originalSize) * 100) });
        return t('up.noteDone');
      });
      if (it.anonOk) notes.push(icon('shield') + ' ' + t('anon.done', { n: it.anonOk }));
      if (it.anonFailed) notes.push(t('anon.failed', { n: it.anonFailed }));
      if (it.burnedIn) notes.push(t('anon.burnedIn', { n: it.burnedIn }));
      if (dups) notes.push(t('up.noteDuplicates', { n: dups }));
      if (notImg) notes.push(t('up.noteSkipped', { n: notImg }));
      if (r.ok && (mine.size || dups)) {
        it.state = 'done';
      } else {
        it.state = 'error';
        if (it.remaining && it.remaining.length && r.uploadedFiles) notes.unshift(t('up.partial', { done: r.uploadedFiles, total: r.uploadedFiles + it.remaining.length }));
        notes.push(esc(r.ok ? t('up.unsupported') : errMsg({ code: r.data && r.data.error })));
      }
      it.note = notes.join('<br>');
      it.progressText = '';
      drawList();
    }
    busy = false;
    const ok = todo.filter(i => i.state === 'done').length;
    const canRetry = todo.some(i => i.state === 'error' && ((i.remaining && i.remaining.length) || (i.remainingAttachments && i.remainingAttachments.length)));
    finished = !canRetry;
    const summary = $('#summary', m);
    summary.hidden = false;
    summary.className = 'up-summary ' + (ok === todo.length ? 'ok' : 'warn');
    summary.innerHTML = `${icon(ok === todo.length ? 'check' : 'alert')} ${t('up.summary', { ok, total: todo.length })}`;
    submit.disabled = false;
    submit.innerHTML = canRetry ? `${icon('refresh')} ${t('up.retry')}` : `${icon('check')} ${t('up.finish')}`;
    drawList();
  };
}

function openEditFile(f, onSaved) {
  const m = modal(`
    <div class="modal-head"><h2>${icon('edit')} ${t('edit')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body" id="ed-form">
      <label class="field"><span>${t('f.title')}</span><input name="title" value="${esc(f.title)}" required></label>
      <div class="grid-2">
        <label class="field"><span>${t('f.category')}</span><select name="category">${CATS.map(c => `<option value="${c}" ${c === f.category ? 'selected' : ''}>${t('cat.' + c)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('f.examDate')}</span><input name="examDate" type="date" value="${esc(f.examDate)}"></label>
      </div>
      <label class="field"><span>${t('f.center')}</span><input name="center" value="${esc(f.center)}"></label>
      <label class="field"><span>${t('f.notes')}</span><textarea name="notes" rows="2">${esc(f.notes)}</textarea></label>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${t('save')}</button></div>
    </form>`);
  $('#ed-form', m).onsubmit = async e => {
    e.preventDefault();
    try {
      const { file } = await api('/api/files/' + f.id, { method: 'PATCH', body: Object.fromEntries(new FormData(e.target)) });
      Object.assign(f, file); closeModal(); onSaved(); toast(t('saved'));
    } catch (ex) { toast(errMsg(ex), 'err'); }
  };
}

// ---- عارض الملفات ----
// يحمّل عارض الأشعة الاحترافي عند أول حاجة إليه (ملف كبير، لا يُحمَّل مع الصفحة)
function loadProViewer() {
  if (window.NoorProViewer) return Promise.resolve(window.NoorProViewer);
  if (!loadProViewer.p) {
    loadProViewer.p = (async () => {
      const link = document.createElement('link');
      link.rel = 'stylesheet'; link.href = '/build/viewer-pro.css?v=' + (window.NOOR_BUILD || '');
      document.head.appendChild(link);
      await import('/build/viewer-pro.js?v=' + (window.NOOR_BUILD || ''));
      return window.NoorProViewer || null;
    })().catch(e => { console.warn('pro viewer unavailable, using basic viewer', e); loadProViewer.p = null; return null; });
  }
  return loadProViewer.p;
}

// dicomList: ملفات أشعة أخرى للمريض نفسه لتقسيم الشاشة [{ file, url }]
// viewerMode: 'full' للطبيب ورابط المشاركة، 'simple' للمريض
function openFileViewer(f, { url, canDownload = true, notes = false, doctorMode = false, dicomList = null, viewerMode = 'full' } = {}) {
  const dl = url + (url.includes('?') ? '&' : '?') + 'download=1';
  const m = modal(`
    <div class="modal-head viewer-head">
      <div class="vh-title"><span class="file-ic c-${f.category || 'other'}">${icon(kindIcon(f.kind))}</span><div><h2>${esc(f.title)}</h2>
        <small class="muted">${[f.category ? t('cat.' + f.category) : '', f.examDate ? fmtDate(f.examDate) : '', esc(f.center || '')].filter(Boolean).join(' • ')}</small></div></div>
      <div class="row-gap">
        ${(f.attachments || []).map(a => `<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="${url}${url.includes('?') ? '&' : '?'}attachment=${encodeURIComponent(a.id)}" title="${esc(a.originalName)}">${icon('pdf')} <span class="hide-sm">${t('viewer.report')}</span></a>`).join('')}
        ${f.kind === 'dicom' && f.series && state.user ? `<button class="btn btn-ghost btn-sm ai-btn" id="ai-btn" ${state.aiEnabled ? '' : 'disabled'} title="${t('ai.title')}">${icon('sparkle')} <span class="hide-sm">${t('ai.button')}</span>${state.aiEnabled ? '' : ` <em class="soon-badge">${t('ai.soon')}</em>`}</button>` : ''}
        ${canDownload ? `<a class="btn btn-ghost btn-sm" href="${dl}">${icon('download')} <span class="hide-sm">${t('download')}</span></a>` : ''}
        <button class="icon-btn" data-close>${icon('x')}</button>
      </div>
    </div>
    <div class="viewer-wrap ${notes ? 'with-notes' : ''}">
      <div class="viewer-stage" id="stage"></div>
      ${notes ? `<aside class="notes-panel" id="notes"><div class="loading"><span class="spinner"></span></div></aside>` : ''}
    </div>`, { wide: true, onClose: () => { window.NoorViewer.dispose(); window.NoorProViewer?.dispose(); } });
  m.classList.add('modal-viewer');
  const aiBtn = $('#ai-btn', m);
  if (aiBtn && state.aiEnabled) aiBtn.onclick = () => openAiPanel(m, f, url);
  const stage = $('#stage', m);
  if (f.kind === 'dicom') {
    stage.innerHTML = `<div class="viewer-msg"><span class="spinner"></span> ${t('viewer.loading')}</div>`;
    loadProViewer().then(pro => {
      if (!stage.isConnected) return;
      const list = (dicomList && dicomList.length ? dicomList : [{ file: f, url }]);
      const self = list.find(x => x.file.id === f.id) || { file: f, url };
      const ordered = [self, ...list.filter(x => x.file.id !== f.id)];
      const sep = u => (u.includes('?') ? '&' : '?');
      // سلاسل الدراسة الحالية أولاً (تظهر في الشريط)، ثم سلاسل دراسات المريض الأخرى للمقارنة
      const seriesOf = x => (x.file.series || [{ idx: 0, count: 1, frames: 1, description: '', modality: '' }]).map(sr => ({
        id: x.file.id + ':' + sr.idx, studyId: x.file.id,
        title: sr.description || [sr.modality, sr.number != null ? '#' + sr.number : ''].filter(Boolean).join(' ') || x.file.title,
        modality: sr.modality, sliceCount: sr.count || 1, frames: sr.frames || 1,
        group: x.file.title + (x.file.examDate ? ' — ' + fmtDate(x.file.examDate) : ''),
        urlFor: i => x.url + sep(x.url) + 'series=' + sr.idx + '&slice=' + i,
      }));
      const own = seriesOf(self);
      const series = [...own, ...ordered.slice(1).flatMap(seriesOf)];
      // نبدأ بالسلسلة الرئيسية (الأكثر صوراً) بدل الصورة الاستكشافية
      const main = own.reduce((best, sr, i) => (Math.max(sr.sliceCount, sr.frames) > Math.max(own[best].sliceCount, own[best].frames) ? i : best), 0);
      const basic = () => window.NoorViewer.mount(stage, { url: own[main].urlFor(0).replace(/&slice=0$/, ''), kind: f.kind, t, sliceCount: own[main].sliceCount });
      if (!pro) return basic();
      pro.mount(stage, { t, mode: viewerMode, series, index: main, stripCount: own.length })
        .catch(e => { console.error(e); basic(); });
    });
  } else if (f.kind === 'nifti') {
    stage.innerHTML = `<div class="viewer-msg"><span class="spinner"></span> ${t('viewer.loading')}</div>`;
    loadProViewer().then(async pro => {
      if (!stage.isConnected) return;
      if (!pro) { stage.innerHTML = `<div class="viewer-msg">${t('cd.noViewer')}</div>`; return; }
      try {
        const s = await pro.openNiftiUrl(url, f.title);
        if (!stage.isConnected) return;
        await pro.mount(stage, { t, mode: viewerMode, series: [s], index: 0, stripCount: 1 });
      } catch (e) { console.error(e); stage.innerHTML = `<div class="viewer-msg">${t('cd.niftiFailed')}</div>`; }
    });
  } else {
    window.NoorViewer.mount(stage, { url, kind: f.kind, t, sliceCount: f.sliceCount || 1 });
  }
  if (notes) loadNotes();

  async function loadNotes() {
    const panel = $('#notes', m);
    try {
      const { notes: list } = await api(`/api/files/${f.id}/notes`);
      panel.innerHTML = `
        <h3>${icon('note')} ${t('notes.title')}</h3>
        ${list.length ? list.map(n => `<div class="note"><div class="note-head"><b>${esc(n.doctorName)}</b><small>${esc(n.specialty)}</small></div><p>${esc(n.text)}</p><small class="muted">${fmtDate(n.createdAt, true)}</small></div>`).join('')
          : `<p class="muted small">${doctorMode ? t('notes.emptyDoc') : t('notes.empty')}</p>`}
        ${doctorMode ? `<form id="note-form" class="note-form"><textarea name="text" rows="4" required placeholder="${t('notes.ph')}"></textarea><button class="btn btn-primary btn-block">${t('notes.add')}</button></form>` : ''}`;
      const nf = $('#note-form', panel);
      if (nf) nf.onsubmit = async e => {
        e.preventDefault();
        try { await api(`/api/files/${f.id}/notes`, { method: 'POST', body: { text: nf.text.value } }); toast(t('notes.added')); loadNotes(); }
        catch (ex) { toast(errMsg(ex), 'err'); }
      };
    } catch (e) { panel.innerHTML = `<p class="muted">${esc(errMsg(e))}</p>`; }
  }
}

// ============ المشاركة ============
async function openShare(files, preselected = []) {
  const [{ doctors }, centers] = await Promise.all([api('/api/doctors'), getCenters()]);
  const sel = new Set(preselected);
  const s = { type: 'doctor', method: 'whatsapp', doctorId: null, centerId: null };

  const m = modal(`
    <div class="modal-head"><h2>${icon('share')} ${t('sh.title')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body share-form" id="sh-form">
      <section>
        <h4>1. ${t('sh.files')}</h4>
        <div class="pick-list files-pick">
          ${files.map(f => `<label class="pick"><input type="checkbox" name="fid" value="${f.id}" ${sel.has(f.id) ? 'checked' : ''}>
            <span class="file-ic sm c-${f.category}">${icon(kindIcon(f.kind))}</span><span class="pick-text"><b>${esc(f.title)}</b><small>${t('cat.' + f.category)} • ${fmtDate(f.examDate || f.createdAt)}</small></span></label>`).join('')}
        </div>
      </section>
      <section>
        <h4>2. ${t('sh.to')}</h4>
        <div class="seg seg-3" id="type-seg">
          <label><input type="radio" name="type" value="doctor" checked><span>${icon('stethoscope')} ${t('sh.doctor')}</span></label>
          <label><input type="radio" name="type" value="center"><span>${icon('hospital')} ${t('sh.center')}</span></label>
          <label><input type="radio" name="type" value="person"><span>${icon('user')} ${t('sh.person')}</span></label>
        </div>
        <div id="to-doctor">
          <div class="search sm">${icon('search')}<input id="doc-q" placeholder="${t('sh.searchDoc')}"></div>
          <div class="pick-list" id="doc-list"></div>
        </div>
        <div id="to-center" hidden><div class="pick-list">
          ${centers.length ? centers.map(c => `<label class="pick"><input type="radio" name="centerId" value="${c.id}"><span class="file-ic sm c-report">${icon('hospital')}</span><span class="pick-text"><b>${esc(state.lang === 'en' && c.nameEn ? c.nameEn : c.name)}</b><small>${esc(c.city)} • ${t('ctype.' + (c.type || 'hospital'))}</small></span></label>`).join('') : `<p class="muted small">${t('sh.noCenters')}</p>`}
        </div></div>
        <div id="to-person" hidden>
          <label class="field"><span>${t('f.recipientName')}</span><input name="recipientName"></label>
        </div>
      </section>
      <section>
        <h4>3. ${t('sh.via')}</h4>
        <div class="seg seg-3" id="method-seg">
          <label><input type="radio" name="method" value="whatsapp" checked><span class="wa-c">${icon('whatsapp')} ${t('sh.whatsapp')}</span></label>
          <label><input type="radio" name="method" value="email"><span>${icon('mail')} ${t('sh.email')}</span></label>
          <label><input type="radio" name="method" value="link"><span>${icon('link')} ${t('sh.link')}</span></label>
        </div>
        <div class="grid-2">
          <label class="field" id="phone-field"><span>${t('f.whatsapp')}</span><input name="recipientPhone" type="tel" dir="ltr" placeholder="9665XXXXXXXX"></label>
          <label class="field" id="email-field" hidden><span>${t('f.email')}</span><input name="recipientEmail" type="email" dir="ltr"></label>
          <label class="field"><span>${t('sh.expiry')}</span><select name="days">
            ${[1, 3, 7, 14, 30].map(d => `<option value="${d}" ${d === 7 ? 'selected' : ''}>${t('sh.days', { n: d })}</option>`).join('')}
          </select></label>
        </div>
        <label class="field"><span>${t('f.message')} <small class="muted">(${t('f.optional')})</small></span><textarea name="message" rows="2" placeholder="${t('sh.msgPh')}"></textarea></label>
      </section>
      <div class="info-box">${icon('lock')} ${t('sh.secureNote')}</div>
      <div class="form-error" id="sh-err" hidden></div>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary" id="sh-submit">${icon('share')} ${t('sh.create')}</button></div>
    </form>`, { wide: true });

  const form = $('#sh-form', m);
  const drawDocs = () => {
    const q = $('#doc-q', m).value.trim().toLowerCase();
    const list = doctors.filter(d => !q || (d.name + d.specialty).toLowerCase().includes(q));
    $('#doc-list', m).innerHTML = list.length ? list.map(d => `<label class="pick"><input type="radio" name="doctorId" value="${d.id}" ${s.doctorId === d.id ? 'checked' : ''}>
      <span class="avatar sm">${esc(d.name.replace(/^د\.\s*/, '')[0])}</span><span class="pick-text"><b>${esc(d.name)} <i class="verified" title="${t('verified')}">${icon('check')}</i></b><small>${esc(d.specialty)}</small></span></label>`).join('')
      : `<p class="muted small">${t('sh.noDoctors')}</p>`;
  };
  drawDocs();
  $('#doc-q', m).oninput = drawDocs;
  const fillContact = (phone, email) => { form.recipientPhone.value = phone || ''; form.recipientEmail.value = email || ''; };
  form.onchange = e => {
    if (e.target.name === 'type') {
      s.type = e.target.value;
      ['doctor', 'center', 'person'].forEach(x => $('#to-' + x, m).hidden = x !== s.type);
      if (s.type === 'person') fillContact('', '');
    }
    if (e.target.name === 'doctorId') { s.doctorId = e.target.value; const d = doctors.find(x => x.id === s.doctorId); fillContact(d.phone, d.email); }
    if (e.target.name === 'centerId') { s.centerId = e.target.value; const c = centers.find(x => x.id === s.centerId); fillContact(c.whatsapp, c.email); }
    if (e.target.name === 'method') {
      s.method = e.target.value;
      $('#phone-field', m).hidden = s.method !== 'whatsapp';
      $('#email-field', m).hidden = s.method !== 'email';
    }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('#sh-err', m); err.hidden = true;
    const fileIds = $$('input[name=fid]:checked', m).map(x => x.value);
    const fail = k => { err.textContent = t(k); err.hidden = false; };
    if (!fileIds.length) return fail('sh.errFiles');
    if (s.type === 'doctor' && !s.doctorId) return fail('sh.errDoctor');
    if (s.type === 'center' && !s.centerId) return fail('sh.errCenter');
    if (s.type === 'person' && !form.recipientName.value.trim()) return fail('sh.errName');
    if (s.method === 'whatsapp' && !form.recipientPhone.value.replace(/\D/g, '')) return fail('sh.errPhone');
    if (s.method === 'email' && !/^\S+@\S+\.\S+$/.test(form.recipientEmail.value)) return fail('sh.errEmail');
    try {
      const { share } = await api('/api/shares', {
        method: 'POST', body: {
          fileIds, recipientType: s.type, doctorId: s.doctorId, centerId: s.centerId,
          recipientName: form.recipientName.value, recipientPhone: form.recipientPhone.value.replace(/\D/g, ''),
          recipientEmail: form.recipientEmail.value, method: s.method, days: form.days.value, message: form.message.value,
        },
      });
      showShareResult(share);
    } catch (ex) {
      if (['plan_required', 'plan_expired', 'plan_single_study'].includes(ex.code)) return openPlans({ files, reason: ex.code, fileIds });
      err.textContent = errMsg(ex); err.hidden = false;
    }
  };
}

function shareUrl(s) { return `${location.origin}/s/${s.token}`; }
function shareMessage(s) {
  return t('sh.msgTemplate', {
    name: s.recipientName, patient: state.user.name, n: s.files.length,
    url: shareUrl(s), pin: s.pin, date: fmtDate(s.expiresAt),
    note: s.message ? '\n\n' + s.message : '',
  });
}

function showShareResult(share, { fresh = true } = {}) {
  const url = shareUrl(share), msg = shareMessage(share);
  const wa = `https://wa.me/${(share.recipientPhone || '').replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
  const mail = `mailto:${encodeURIComponent(share.recipientEmail || '')}?subject=${encodeURIComponent(t('sh.mailSubject', { patient: state.user.name }))}&body=${encodeURIComponent(msg)}`;
  const m = modal(`
    <div class="modal-head"><h2>${fresh ? icon('check') + ' ' + t('sh.ready') : icon('share') + ' ' + t('sh.resend')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body share-result">
      ${fresh ? `<div class="success-burst">${icon('check')}</div><p class="center">${t('sh.readySub', { name: esc(share.recipientName) })}</p>` : ''}
      <div class="result-grid">
        <div class="result-box"><small>${t('sh.linkLabel')}</small><div class="copy-row"><input readonly value="${esc(url)}" dir="ltr"><button class="icon-btn" data-copy="${esc(url)}">${icon('copy')}</button></div></div>
        <div class="result-box pin-box"><small>${t('sh.pin')}</small><div class="pin" dir="ltr">${esc(share.pin)}</div></div>
      </div>
      <p class="muted small center">${icon('clock')} ${t('sh.validUntil', { date: fmtDate(share.expiresAt, true) })}</p>
      <div class="send-buttons">
        ${share.recipientPhone ? `<a class="btn btn-wa btn-lg" href="${wa}" target="_blank" rel="noopener">${icon('whatsapp')} ${t('sh.sendWa')}</a>` : ''}
        ${share.recipientEmail ? `<a class="btn btn-outline btn-lg" href="${mail}">${icon('mail')} ${t('sh.sendMail')}</a>` : ''}
        <button class="btn btn-ghost btn-lg" data-copy="${esc(msg)}">${icon('copy')} ${t('sh.copyMsg')}</button>
      </div>
      <div class="info-box subtle">${icon('shield')} ${t('sh.tip')}</div>
    </div>`, { onClose: () => { if (location.hash === '#/app/shares') render(); } });
  $$('[data-copy]', m).forEach(b => b.onclick = () => copyText(b.dataset.copy));
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch {} ta.remove();
  }
  toast(t('copied'));
}

// ============ المريض: المشاركات ============
async function viewShares(el) {
  const { shares } = await api('/api/shares');
  shares.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const typeIcon = { doctor: 'stethoscope', center: 'hospital', person: 'user' };
  const methodIcon = { whatsapp: 'whatsapp', email: 'mail', link: 'link' };
  const status = s => s.revoked ? ['revoked', 'st-off'] : !s.active ? ['expired', 'st-warn'] : s.lockedMinutes ? ['locked', 'st-warn'] : ['active', 'st-on'];

  el.innerHTML = `
    ${pageHead(t('shares.title'), t('shares.sub'), `<button class="btn btn-primary" data-go="/app/files">${icon('plus')} ${t('shares.new')}</button>`)}
    <div class="stat-row small">
      <div class="mini-stat"><b>${shares.filter(s => s.active).length}</b><span>${t('shares.activeCount')}</span></div>
      <div class="mini-stat"><b>${shares.reduce((a, s) => a + s.views, 0)}</b><span>${t('shares.totalViews')}</span></div>
      <div class="mini-stat"><b>${shares.length}</b><span>${t('shares.total')}</span></div>
    </div>
    <div class="share-list">
      ${shares.length ? shares.map(s => {
        const [st, cls] = status(s);
        const left = relDays(s.expiresAt);
        return `<article class="share-card" data-id="${s.id}">
          <div class="share-who"><span class="file-ic c-${s.recipientType === 'doctor' ? 'imaging' : s.recipientType === 'center' ? 'report' : 'other'}">${icon(typeIcon[s.recipientType])}</span>
            <div><b>${esc(s.recipientName)}</b><small>${t('sh.' + s.recipientType)} • ${icon(methodIcon[s.method])} ${t('sh.' + s.method)}</small></div></div>
          <div class="share-files">${s.files.map(f => `<span class="tag">${icon(kindIcon(f.kind))} ${esc(f.title)}</span>`).join('') || `<span class="muted small">${t('shares.noFiles')}</span>`}</div>
          <div class="share-meta">
            <span class="status ${cls}">${t('st.' + st, { n: s.lockedMinutes })}</span>
            <span class="muted small">${s.active ? t('shares.daysLeft', { n: left }) : fmtDate(s.expiresAt)}</span>
            <span class="muted small">${icon('eye')} ${t('shares.views', { n: s.views })}</span>
          </div>
          <div class="share-actions">
            ${s.active ? `<button class="btn btn-ghost btn-sm" data-act="resend">${icon('share')} ${t('sh.resend')}</button>` : `<button class="btn btn-ghost btn-sm" data-act="extend">${icon('refresh')} ${t('shares.reactivate')}</button>`}
            <button class="btn btn-ghost btn-sm" data-act="log">${icon('activity')} ${t('shares.log')}</button>
            ${s.active ? `<button class="btn btn-ghost btn-sm danger" data-act="revoke">${icon('x')} ${t('shares.revoke')}</button>` : ''}
          </div>
        </article>`;
      }).join('') : emptyState('share', t('shares.emptyTitle'), t('shares.emptySub'), `<button class="btn btn-primary" data-go="/app/files">${t('shares.new')}</button>`)}
    </div>`;

  el.querySelector('.share-list').onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const s = shares.find(x => x.id === b.closest('.share-card').dataset.id);
    if (b.dataset.act === 'resend') showShareResult(s, { fresh: false });
    if (b.dataset.act === 'log') {
      const files = Object.fromEntries(s.files.map(f => [f.id, f.title]));
      modal(`<div class="modal-head"><h2>${icon('activity')} ${t('shares.log')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
        <div class="modal-body">
          <p class="muted">${t('shares.logSub', { name: esc(s.recipientName) })}</p>
          ${s.accessLog.length ? `<ul class="timeline">${[...s.accessLog].reverse().map(a => `<li><i class="tl-dot ${a.action}"></i><div><b>${t('log.' + a.action)}</b>${a.fileId ? ` — ${esc(files[a.fileId] || a.title || '')}` : ''}<small class="muted">${fmtDate(a.at, true)} • <span dir="ltr">${esc(a.ip || '')}</span></small></div></li>`).join('')}</ul>`
            : emptyState('eye', t('shares.noViews'), '')}
        </div>`);
    }
    if (b.dataset.act === 'revoke' && await confirmBox(t('shares.confirmRevoke', { name: s.recipientName }))) {
      await api(`/api/shares/${s.id}/revoke`, { method: 'POST' }); toast(t('shares.revoked')); render();
    }
    if (b.dataset.act === 'extend') {
      await api(`/api/shares/${s.id}/extend`, { method: 'POST', body: { days: 7 } }); toast(t('shares.extended')); render();
    }
  };
}

// ============ الطبيب ============
async function viewInbox(el) {
  const data = await api('/api/doctor/inbox');
  if (data.pending) {
    const st = data.status;
    el.innerHTML = `<div class="status-card ${st}">
      <div class="status-ic">${icon(st === 'rejected' ? 'x' : 'clock')}</div>
      <h2>${t('doc.' + st + 'Title')}</h2><p class="muted">${t('doc.' + st + 'Sub')}</p></div>`;
    return;
  }
  const { shares } = data;
  el.innerHTML = `
    ${pageHead(t('inbox.title'), t('inbox.sub'))}
    <div class="verified-banner">${icon('shield')} ${t('inbox.verified')}</div>
    ${shares.length ? `<div class="inbox-list">${shares.map(s => `
      <article class="inbox-card">
        <header><span class="avatar">${esc(s.patientName[0])}</span><div><b>${esc(s.patientName)}</b><small class="muted">${t('inbox.sharedOn', { date: fmtDate(s.createdAt) })} • ${t('shares.daysLeft', { n: relDays(s.expiresAt) })}</small></div></header>
        ${s.message ? `<blockquote>${esc(s.message)}</blockquote>` : ''}
        <div class="inbox-files">${s.files.map(f => `
          <button class="inbox-file" data-sid="${s.id}" data-fid="${f.id}">
            <span class="file-ic c-${f.category}">${icon(kindIcon(f.kind))}</span>
            <span class="pick-text"><b>${esc(f.title)}</b><small>${t('cat.' + f.category)} • ${fmtDate(f.examDate || f.createdAt)}</small></span>
            ${f.myNotes ? `<span class="badge c-lab">${icon('check')} ${t('inbox.noted')}</span>` : `<span class="badge">${t('inbox.new')}</span>`}
          </button>`).join('')}</div>
      </article>`).join('')}</div>`
      : emptyState('inbox', t('inbox.emptyTitle'), t('inbox.emptySub'))}`;
  el.onclick = e => {
    const b = e.target.closest('.inbox-file'); if (!b) return;
    const f = shares.find(s => s.id === b.dataset.sid).files.find(x => x.id === b.dataset.fid);
    const owner = shares.find(s => s.id === b.dataset.sid);
    const sameFiles = shares.filter(s => s.patientEmail === owner.patientEmail).flatMap(s => s.files)
      .filter((x, i, a) => x.kind === 'dicom' && a.findIndex(y => y.id === x.id) === i);
    openFileViewer(f, {
      url: `/api/files/${f.id}/content`, notes: true, doctorMode: true, viewerMode: 'full',
      dicomList: sameFiles.map(x => ({ file: x, url: `/api/files/${x.id}/content` })),
    });
  };
}

// ============ الملف الشخصي ============
async function viewProfile(el) {
  const u = state.user;
  el.innerHTML = `
    ${pageHead(t('nav.profile'), '')}
    <div class="grid-2 cards-2">
      <form class="card" id="pf-form">
        <h3>${t('pf.info')}</h3>
        <label class="field"><span>${t('f.name')}</span><input name="name" value="${esc(u.name)}" required></label>
        <label class="field"><span>${t('f.email')}</span><input value="${esc(u.email)}" disabled dir="ltr"></label>
        <div class="field"><span>${t('f.mobile')}</span>
          <div class="phone-row"><input value="${esc(u.phone || '')}" disabled dir="ltr">
            ${u.phone && u.phoneVerified ? `<span class="status st-on">${t('otp.verified')}</span>` : ''}
            <button type="button" class="btn btn-ghost btn-sm" id="change-phone">${u.phone ? t('otp.changePhone') : t('otp.addPhone')}</button></div></div>
        ${u.doctor ? `<div class="kv"><span>${t('f.specialty')}</span><b>${esc(u.doctor.specialty)}</b></div><div class="kv"><span>${t('f.licenseNumber')}</span><b dir="ltr">${esc(u.doctor.licenseNumber)}</b></div><div class="kv"><span>${t('pf.verification')}</span><span class="status ${u.doctor.verification === 'approved' ? 'st-on' : u.doctor.verification === 'rejected' ? 'st-off' : 'st-warn'}">${t('vs.' + u.doctor.verification)}</span></div>` : ''}
        <button class="btn btn-primary">${t('save')}</button>
      </form>
      <form class="card" id="pw-form">
        <h3>${t('pf.password')}</h3>
        <label class="field"><span>${t('pf.current')}</span><input name="currentPassword" type="password" required dir="ltr"></label>
        <label class="field"><span>${t('pf.new')}</span><input name="newPassword" type="password" minlength="8" required dir="ltr"></label>
        <button class="btn btn-outline">${t('pf.change')}</button>
      </form>
    </div>
    ${u.role === 'patient' ? planCardHtml(u.planStatus) : ''}`;
  $$('[data-plans]', el).forEach(b => { b.onclick = async () => { const { files } = await api('/api/files'); openPlans({ files }); }; });
  $('#pf-form', el).onsubmit = async e => {
    e.preventDefault();
    try { const { user } = await api('/api/auth/me', { method: 'PATCH', body: { name: e.target.name.value } }); state.user = user; toast(t('saved')); render(); }
    catch (ex) { toast(errMsg(ex), 'err'); }
  };
  $('#change-phone', el).onclick = () => {
    const m = modal(`
      <div class="modal-head"><h2>${icon('user')} ${t('otp.changePhone')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body" id="ph-body">
        <form id="ph-form" novalidate>
          ${u.role !== 'admin' ? `<p class="muted" style="margin-bottom:14px">${t('otp.changeSub')}</p>` : ''}
          <label class="field"><span>${t('f.mobile')}</span><input name="phone" type="tel" inputmode="tel" required dir="ltr" placeholder="05XXXXXXXX"></label>
          <div class="form-error" hidden></div>
          <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${u.role === 'admin' ? t('save') : t('otp.sendCode')}</button></div>
        </form>
      </div>`);
    const f = $('#ph-form', m);
    f.phone.focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const err = $('.form-error', f); err.hidden = true;
      try {
        const d = await api('/api/auth/phone', { method: 'POST', body: { phone: f.phone.value } });
        const done = r => { state.user = r.user; closeModal(); toast(t('otp.phoneChanged')); render(); };
        if (d.user) return done(d);
        renderOtpForm($('#ph-body', m), d, { title: t('otp.titlePhone'), card: false, onSuccess: done });
      } catch (ex) { err.textContent = otpErr(ex); err.hidden = false; }
    };
  };
  $('#pw-form', el).onsubmit = async e => {
    e.preventDefault();
    try { await api('/api/auth/me', { method: 'PATCH', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast(t('pf.changed')); }
    catch (ex) { toast(errMsg(ex), 'err'); }
  };
}

// ============ الأدمن ============
async function viewAdminOverview(el) {
  const s = await api('/api/admin/stats');
  el.onclick = async e => {
    if (!e.target.closest('#reg-toggle')) return;
    const open = !s.registrationOpen;
    if (!await confirmBox(open ? t('reg.confirmOpen') : t('reg.confirmClose'), { okText: open ? t('reg.openBtn') : t('reg.closeBtn'), danger: !open })) return;
    try { await api('/api/admin/registration', { method: 'POST', body: { open } }); toast(open ? t('reg.open') : t('reg.closed')); render(); } catch (ex) { toast(errMsg(ex), 'err'); }
  };
  const max = Math.max(1, ...s.days.map(d => Math.max(d.uploads, d.shares)));
  const catTotal = Math.max(1, Object.values(s.byCat).reduce((a, b) => a + b, 0));
  el.innerHTML = `
    ${pageHead(t('adm.overview'), t('adm.overviewSub'))}
    <div class="card reg-card"><div><b>${t('reg.title')}</b> <span class="status ${s.registrationOpen ? 'st-on' : 'st-warn'}">${s.registrationOpen ? t('reg.open') : t('reg.closed')}</span><p class="muted small">${t('reg.note')}</p></div>
      <button class="btn ${s.registrationOpen ? 'btn-ghost' : 'btn-primary'}" id="reg-toggle">${s.registrationOpen ? t('reg.closeBtn') : t('reg.openBtn')}</button></div>
    ${s.maintenance ? `<div class="maint-card">${icon('alert')}<div><b>${t('mt.adminTitle')}</b><p>${t('mt.adminSub')}</p></div></div>` : ''}
    ${s.pendingDoctors ? `<button class="alert-banner" data-go="/doctors">${icon('shield')} ${t('adm.pendingAlert', { n: s.pendingDoctors })} <span>←</span></button>` : ''}
    <div class="stat-grid">
      ${[['users', s.users, 'adm.users', t('adm.usersSub', { p: s.patients, d: s.doctors })],
        ['file', fmtNum(s.files), 'adm.files', ''],
        ['storage', fmtSize(s.storage), 'adm.storage', ''],
        ['share', fmtNum(s.activeShares), 'adm.activeShares', t('adm.ofTotal', { n: s.shares })],
        ['eye', fmtNum(s.shareViews), 'adm.views', ''],
        ['hospital', s.centers, 'adm.centers', '']].map(([ic, v, k, sub]) => `
        <div class="stat"><span class="stat-ic">${icon(ic)}</span><div><b>${v}</b><span>${t(k)}</span>${sub ? `<small>${sub}</small>` : ''}</div></div>`).join('')}
    </div>
    ${s.viewer ? viewerStatsCard(s.viewer) : ''}
    ${storageCard(s)}
    ${s.storageInfo && s.storageInfo.cost ? costCard(s.storageInfo.cost) : ''}
    ${s.storageInfo && s.storageInfo.provider === 'r2' ? importCard() : ''}
    ${s.trash && (s.trash.files || s.trash.users) ? `<button class="alert-banner subtle-banner" data-go="/trash">${icon('trash')} ${t('tr.stat', { f: s.trash.files, u: s.trash.users, size: fmtSize(s.trash.size) })} <span>←</span></button>` : ''}
    <div class="grid-2 cards-2">
      <div class="card">
        <div class="card-head"><h3>${t('adm.activity14')}</h3><div class="legend"><span><i class="lg-up"></i>${t('adm.uploads')}</span><span><i class="lg-sh"></i>${t('adm.sharesL')}</span></div></div>
        <div class="bars" dir="ltr">
          ${s.days.map(d => `<div class="bar-col" title="${d.date}: ${d.uploads} / ${d.shares}">
            <div class="bar-pair"><i class="b-up" style="height:${d.uploads / max * 100}%"></i><i class="b-sh" style="height:${d.shares / max * 100}%"></i></div>
            <small>${d.date.slice(8)}</small></div>`).join('')}
        </div>
      </div>
      <div class="card">
        <h3>${t('adm.byCat')}</h3>
        <div class="hbars">
          ${CATS.map(c => `<div class="hbar"><span>${t('cat.' + c)}</span><div class="hbar-track"><i class="c-${c}" style="width:${(s.byCat[c] || 0) / catTotal * 100}%"></i></div><b>${s.byCat[c] || 0}</b></div>`).join('')}
        </div>
        <h3 class="mt">${t('adm.byKind')}</h3>
        <div class="kind-tags">${['pdf', 'image', 'dicom', 'video'].map(k => `<span class="tag">${icon(kindIcon(k))} ${t('kind.' + k)}: <b>${s.byKind[k] || 0}</b></span>`).join('')}</div>
      </div>
    </div>`;
}

// تكلفة Cloudflare التقديرية لهذا الشهر
function costCard(c) {
  const usd = n => '$' + Number(n).toFixed(2);
  const row = (label, sub, value) => `<div class="cost-row"><div><b>${label}</b><small class="muted">${sub}</small></div><span>${value}</span></div>`;
  return `<div class="card cost-card">
    <div class="storage-head"><span class="stat-ic">${icon('chart')}</span>
      <div><b>${t('cost.title')}</b><small class="muted">${t('cost.sub', { month: c.month })}</small></div></div>
    ${row(t('cost.plan'), t('cost.planSub'), usd(c.plan))}
    ${row(t('cost.storage'), t('cost.storageSub', { gb: c.storageGb, free: c.freeStorageGb }), usd(c.storageCost))}
    ${row(t('cost.container'), t('cost.containerSub', { hours: c.hours, free: c.freeHours, mem: c.memGb, starts: c.starts }), usd(c.containerSoFar))}
    <div class="cost-total">
      <div><span>${t('cost.soFar')}</span><b>${usd(c.totalSoFar)}</b></div>
      <div><span>${t('cost.projected', { hours: c.projectedHours })}</span><b>${usd(c.totalProjected)}</b></div>
    </div>
    <p class="muted small">${t('cost.note')} <a href="https://dash.cloudflare.com/?to=/:account/billing" target="_blank" rel="noopener">${t('cost.billing')}</a></p>
  </div>`;
}

// نقل البيانات من الخادم القديم (يظهر فقط على Cloudflare)
function importCard() {
  setTimeout(setupImport, 0);
  return `<div class="card import-card" id="import-card">
    <div class="storage-head"><span class="stat-ic">${icon('upload')}</span>
      <div><b>${t('imp.title')}</b><small class="muted">${t('imp.sub')}</small></div></div>
    <form id="imp-form" class="imp-form">
      <label class="field"><span>${t('imp.url')}</span><input name="sourceUrl" dir="ltr" value="https://noor-yzbg.onrender.com"></label>
      <label class="field"><span>${t('imp.email')}</span><input name="email" type="email" dir="ltr" value="admin@noor.app"></label>
      <label class="field"><span>${t('imp.password')}</span><input name="password" type="password" dir="ltr" autocomplete="off"></label>
      <div class="form-error" id="imp-err" hidden></div>
      <button class="btn btn-primary" type="submit">${icon('upload')} ${t('imp.start')}</button>
    </form>
    <div id="imp-status" hidden></div>
  </div>`;
}
function setupImport() {
  const card = $('#import-card'); if (!card) return;
  const form = $('#imp-form', card), st = $('#imp-status', card), err = $('#imp-err', card);
  const paint = j => {
    if (!j || j.state === 'idle') return;
    form.hidden = j.state === 'running';
    st.hidden = false;
    const pct = j.total ? Math.round(j.done / j.total * 100) : 0;
    st.innerHTML = `<div class="storage-bar"><i style="width:${pct}%"></i></div>
      <p><b>${t(j.state === 'failed' ? 'imp.failed_state' : 'imp.' + j.state)}</b> — ${t('imp.progress', { done: j.done, total: j.total, size: fmtSize(j.bytes) })}</p>
      ${j.failed && j.failed.length ? `<p class="bad">${t('imp.failed', { n: j.failed.length })}</p>` : ''}
      ${j.state.startsWith('done') ? `<p>${t('imp.after', { users: j.users, files: j.records })}</p>` : ''}`;
    if (j.state === 'running') setTimeout(poll, 3000);
  };
  const poll = () => api('/api/admin/import/status').then(paint).catch(() => setTimeout(poll, 5000));
  poll();
  form.onsubmit = async e => {
    e.preventDefault(); err.hidden = true;
    const body = { sourceUrl: form.sourceUrl.value, email: form.email.value, password: form.password.value };
    try { paint(await api('/api/admin/import', { method: 'POST', body })); }
    catch (ex) {
      if (ex.code === 'import_has_data' && await confirmBox(t('imp.overwrite', { n: ex.data.users }))) {
        try { paint(await api('/api/admin/import', { method: 'POST', body: { ...body, force: true } })); } catch (e2) { err.textContent = errMsg(e2); err.hidden = false; }
      } else { err.textContent = errMsg(ex); err.hidden = false; }
    }
  };
}

// حالة التخزين: دائم أم مؤقت، والمساحة المستخدمة والمتاحة
function storageCard(s) {
  const st = s.storageInfo || {};
  const used = st.total ? st.total - st.free : 0;
  const pct = st.total ? Math.round(used / st.total * 100) : 0;
  return `<div class="card storage-card ${st.persistent ? 'ok' : 'warn'}">
    <div class="storage-head">
      <span class="stat-ic">${icon(st.persistent ? 'shield' : 'alert')}</span>
      <div><b>${st.persistent ? t('adm.storagePersistent') : t('adm.storageTemp')}</b>
        <small class="muted">${st.provider === 'r2' ? t('adm.storageR2', { date: fmtDate(st.since, true) }) : st.persistent ? t('adm.storageSince', { date: fmtDate(st.since, true) }) : t('adm.storageTempSub')}</small></div>
    </div>
    ${st.total ? `<div class="storage-bar"><i style="width:${pct}%"></i></div>
      <div class="storage-nums"><span>${t('adm.diskUsed', { used: fmtSize(used), total: fmtSize(st.total) })}</span><span>${t('adm.diskFree', { free: fmtSize(st.free) })}</span></div>` : ''}
  </div>`;
}

async function viewAdminUsers(el) {
  const { users } = await api('/api/admin/users');
  const ui = { q: '', role: 'all' };
  el.innerHTML = `
    ${pageHead(t('nav.users'), t('adm.usersPageSub', { n: users.length }))}
    <div class="toolbar">
      <div class="search">${icon('search')}<input id="q" placeholder="${t('adm.searchUsers')}"></div>
      <div class="chips" id="roles">${['all', 'patient', 'doctor', 'admin'].map(r => `<button class="chip ${r === 'all' ? 'active' : ''}" data-role="${r}">${r === 'all' ? t('cat.all') : t('role.' + r)}</button>`).join('')}</div>
    </div>
    <div class="table-wrap"><table class="table"><thead><tr>
      <th>${t('f.name')}</th><th>${t('adm.role')}</th><th>${t('adm.status')}</th><th>${t('adm.files')}</th><th>${t('adm.storage')}</th><th>${t('adm.joined')}</th><th></th>
    </tr></thead><tbody id="tb"></tbody></table></div>`;
  const draw = () => {
    const q = ui.q.toLowerCase();
    $('#tb', el).innerHTML = users.filter(u => (ui.role === 'all' || u.role === ui.role) && (!q || (u.name + u.email).toLowerCase().includes(q))).map(u => `
      <tr data-id="${u.id}">
        <td><div class="cell-user"><span class="avatar sm">${esc(u.name.replace(/^د\.\s*/, '')[0])}</span><div><b>${esc(u.name)}</b><small dir="ltr">${esc(u.email)}</small>${u.phone ? `<small dir="ltr" class="phone-line">${esc(u.phone)} ${u.phoneVerified ? '<span class="ok-tick" title="' + t('otp.verified') + '">✓</span>' : ''}</small>` : ''}</div></div></td>
        <td><span class="badge role-${u.role}">${t('role.' + u.role)}</span>${u.doctor ? ` <span class="status sm ${u.doctor.verification === 'approved' ? 'st-on' : u.doctor.verification === 'rejected' ? 'st-off' : 'st-warn'}">${t('vs.' + u.doctor.verification)}</span>` : ''}</td>
        <td><span class="status ${u.status === 'active' ? 'st-on' : 'st-off'}">${t('us.' + u.status)}</span></td>
        <td>${u.filesCount}</td><td>${fmtSize(u.storage)}</td><td>${fmtDate(u.createdAt)}</td>
        <td class="actions">${u.id === state.user.id ? `<span class="muted small">${t('adm.you')}</span>` : `
          ${u.role !== 'admin' ? `<button class="btn btn-ghost btn-sm" data-act="files" title="${t('adm.userFiles')}">${icon('file')} <span class="hide-sm">${t('adm.userFiles')}</span></button>` : ''}
          ${u.role === 'patient' ? `<button class="btn btn-ghost btn-sm" data-act="plan" title="${t('bl.grant')}">${icon('storage')} <span class="hide-sm">${planShort(u.planStatus)}</span></button>` : ''}
          <button class="btn btn-ghost btn-sm" data-act="toggle">${u.status === 'active' ? t('adm.suspend') : t('adm.activate')}</button>
          <button class="icon-btn danger" data-act="delete" title="${t('delete')}">${icon('trash')}</button>`}</td>
      </tr>`).join('') || `<tr><td colspan="7" class="muted center">${t('files.noResults')}</td></tr>`;
  };
  draw();
  $('#q', el).oninput = e => { ui.q = e.target.value; draw(); };
  $('#roles', el).onclick = e => { const c = e.target.closest('[data-role]'); if (!c) return; ui.role = c.dataset.role; $$('#roles .chip', el).forEach(x => x.classList.toggle('active', x === c)); draw(); };
  $('#tb', el).onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const u = users.find(x => x.id === b.closest('tr').dataset.id);
    try {
      if (b.dataset.act === 'files') return openUserFiles(u);
      if (b.dataset.act === 'plan') return openGrantPlan(u, p => { u.planStatus = p; draw(); });
      if (b.dataset.act === 'toggle') {
        const next = u.status === 'active' ? 'suspended' : 'active';
        if (next === 'suspended' && !await confirmBox(t('adm.confirmSuspend', { name: u.name }), { okText: t('adm.suspend') })) return;
        const { user } = await api('/api/admin/users/' + u.id, { method: 'PATCH', body: { status: next } });
        Object.assign(u, user); draw(); toast(t('saved'));
      }
      if (b.dataset.act === 'delete' && await confirmBox(t('adm.confirmDelete', { name: u.name }))) {
        await api('/api/admin/users/' + u.id, { method: 'DELETE' });
        users.splice(users.indexOf(u), 1); draw(); toast(t('adm.movedToTrash'));
      }
    } catch (ex) { toast(errMsg(ex), 'err'); }
  };
}

// ============ الخطط (التخزين والمشاركة) ============
const sar = n => t('bl.price', { n });
function planShort(p) {
  if (!p || !p.type) return t('bl.noPlan');
  if (!p.active) return t('bl.expiredShort');
  return p.source === 'founder' ? t('bl.founder') : t('bl.type.' + p.type);
}
function planBanner() {
  const p = state.user && state.user.planStatus;
  if (!p || !p.type) return '';
  if (p.active && p.expiringSoon) return `<div class="plan-banner warn">${icon('clock')} <span>${t('bl.expiringSoon', { n: p.daysLeft })}</span><button class="btn btn-sm btn-primary" data-plans>${t('bl.renew')}</button></div>`;
  if (!p.active) return `<div class="plan-banner bad">${icon('alert')} <span>${t('bl.expiredBanner')}</span><button class="btn btn-sm btn-primary" data-plans>${t('bl.renewUpgrade')}</button></div>`;
  return '';
}
function planCardHtml(p) {
  const b = state.billing || { prices: {} };
  const desc = !p || !p.type ? t('bl.noPlanDesc')
    : !p.active ? t('bl.expiredDesc')
    : p.source === 'founder' ? t('bl.founderDesc')
    : p.type === 'perm' ? t('bl.permDesc')
    : t('bl.tempDesc', { n: p.daysLeft, date: fmtDate(p.expiresAt) });
  return `<div class="card plan-card">
    <div class="plan-card-head"><h3>${icon('storage')} ${t('bl.myPlan')}</h3><span class="status ${p && p.active ? 'st-on' : 'st-warn'}">${planShort(p)}</span></div>
    <p class="muted">${desc}</p>
    ${!b.enforce ? `<div class="info-box">${icon('sparkle')} ${t('bl.freeNow')}</div>` : ''}
    ${!(p && p.active && p.type === 'perm') ? `<div class="row-end"><button class="btn btn-primary" data-plans>${t('bl.seePlans')}</button></div>` : ''}
  </div>`;
}
function openPlans({ files = [], reason = null, fileIds = [] } = {}) {
  const b = state.billing || { prices: { temp: 99, perm: 199 }, tempDays: 90 };
  const studiesList = files.filter(f => f.category === 'imaging' || f.kind === 'dicom' || f.kind === 'nifti');
  const pre = fileIds.length === 1 ? fileIds[0] : (studiesList[0] && studiesList[0].id);
  const m = modal(`
    <div class="modal-head"><h2>${icon('storage')} ${t('bl.choose')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      ${reason ? `<div class="info-box warn">${icon('lock')} ${t('err.' + reason)}</div>` : `<p class="muted">${t('bl.chooseSub')}</p>`}
      <div class="plans">
        <label class="plan-opt"><input type="radio" name="plan" value="temp" checked>
          <div><b>${t('bl.type.temp')}</b><div class="plan-price">${sar(b.prices.temp)}</div>
          <ul><li>${t('bl.tempF1')}</li><li>${t('bl.tempF2', { n: Math.round((b.tempDays || 90) / 30) })}</li><li>${t('bl.tempF3')}</li></ul></div></label>
        <label class="plan-opt best"><input type="radio" name="plan" value="perm">
          <div><b>${t('bl.type.perm')}</b> <span class="badge">${t('bl.best')}</span><div class="plan-price">${sar(b.prices.perm)}</div>
          <ul><li>${t('bl.permF1')}</li><li>${t('bl.permF2')}</li><li>${t('bl.permF3')}</li></ul></div></label>
      </div>
      <label class="field" id="plan-study"><span>${t('bl.whichStudy')}</span>
        <select name="fileId">${studiesList.map(f => `<option value="${f.id}" ${f.id === pre ? 'selected' : ''}>${esc(f.title)}</option>`).join('') || `<option value="">${t('bl.noStudies')}</option>`}</select></label>
      <div class="form-error" id="plan-err" hidden></div>
      <div class="row-end"><button class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary" id="plan-pay">${icon('lock')} ${t('bl.pay')}</button></div>
      <p class="muted small center">${t('bl.payNote')}</p>
    </div>`);
  const sync = () => { $('#plan-study', m).hidden = $('input[name=plan]:checked', m).value !== 'temp'; };
  $$('input[name=plan]', m).forEach(r => { r.onchange = sync; });
  sync();
  $('#plan-pay', m).onclick = async () => {
    const err = $('#plan-err', m); err.hidden = true;
    const plan = $('input[name=plan]:checked', m).value;
    try { await api('/api/billing/checkout', { method: 'POST', body: { plan, fileId: $('select[name=fileId]', m).value } }); }
    catch (ex) { err.textContent = errMsg(ex); err.hidden = false; }
  };
}
function openGrantPlan(u, onDone) {
  const p = u.planStatus || {};
  const m = modal(`
    <div class="modal-head"><h2>${icon('storage')} ${t('bl.grantFor', { name: esc(u.name) })}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body" id="gp-form">
      <p class="muted">${t('bl.current')}: <b>${planShort(p)}</b>${p.expiresAt ? ' — ' + t('bl.until', { date: fmtDate(p.expiresAt) }) : ''}</p>
      <label class="field"><span>${t('bl.plan')}</span><select name="type">
        <option value="perm">${t('bl.type.perm')}</option><option value="temp">${t('bl.type.temp')}</option><option value="">${t('bl.remove')}</option></select></label>
      <label class="field" id="gp-file"><span>${t('bl.whichStudy')}</span><select name="fileId"><option value="">…</option></select></label>
      <label class="field"><span>${t('bl.days')} <small class="muted">(${t('bl.daysHint')})</small></span><input name="days" type="number" min="1" max="3650" dir="ltr"></label>
      <div class="form-error" hidden></div>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${t('save')}</button></div>
    </form>`);
  const f = $('#gp-form', m);
  api('/api/admin/users/' + u.id + '/files').then(({ files }) => {
    f.fileId.innerHTML = files.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('') || `<option value="">${t('bl.noStudies')}</option>`;
  }).catch(() => {});
  const sync = () => { $('#gp-file', m).hidden = f.type.value !== 'temp'; };
  f.type.onchange = sync; sync();
  f.onsubmit = async e => {
    e.preventDefault();
    const er = $('.form-error', m); er.hidden = true;
    try {
      const { plan } = await api('/api/admin/users/' + u.id + '/plan', { method: 'POST', body: { type: f.type.value, fileId: f.fileId.value, days: f.days.value } });
      closeModal(); toast(t('saved')); onDone(plan);
    } catch (ex) { er.textContent = errMsg(ex); er.hidden = false; }
  };
}

function viewerStatsCard(v) {
  const items = [
    ['eye', fmtNum(v.visitors), 'vw.visitors', t('vw.last30', { n: fmtNum(v.visitors30) })],
    ['users', fmtNum(v.registered), 'vw.registered', t('vw.last30', { n: fmtNum(v.registered30) })],
    ['chart', v.rate + '%', 'vw.rate', t('vw.rateSub')],
    ['user', fmtNum(v.totalUsers), 'vw.totalUsers', t('vw.last30', { n: fmtNum(v.newUsers30) })],
  ];
  return `<div class="card vw-card">
    <div class="card-head"><h3>${icon('dicom')} ${t('vw.title')}</h3><small class="muted">${t('vw.opens', { n: fmtNum(v.opens) })}</small></div>
    <div class="stat-grid">${items.map(([ic, val, k, sub]) => `<div class="stat"><span class="stat-ic">${icon(ic)}</span><div><b>${val}</b><span>${t(k)}</span><small>${sub}</small></div></div>`).join('')}</div>
    <p class="muted small">${t('vw.note')}</p>
  </div>`;
}

async function viewAdminBilling(el) {
  const d = await api('/api/admin/billing');
  const s = d.settings, c = d.counts;
  el.innerHTML = `
    ${pageHead(t('nav.billing'), t('bl.adminSub'))}
    <div class="stat-row">
      ${[['users', c.patients, 'bl.patients'], ['shield', c.founders, 'bl.founders'], ['storage', c.perm, 'bl.type.perm'], ['clock', c.temp, 'bl.type.temp'], ['alert', c.expired, 'bl.expiredShort']].map(([i, n, k]) => `
        <div class="stat"><div class="stat-ic">${icon(i)}</div><div><b>${n}</b><small>${t(k)}</small></div></div>`).join('')}
    </div>
    <div class="grid-2 cards-2">
      <form class="card" id="bl-form">
        <h3>${t('bl.prices')}</h3>
        <div class="grid-2">
          <label class="field"><span>${t('bl.type.temp')} (${s.currency})</span><input name="temp" type="number" min="0" value="${s.prices.temp}" dir="ltr"></label>
          <label class="field"><span>${t('bl.type.perm')} (${s.currency})</span><input name="perm" type="number" min="0" value="${s.prices.perm}" dir="ltr"></label>
          <label class="field"><span>${t('op.title')} (${s.currency})</span><input name="opinion" type="number" min="0" value="${s.prices.opinion}" dir="ltr"></label>
          <label class="field"><span>${t('bl.tempDays')}</span><input name="tempDays" type="number" min="1" value="${s.tempDays}" dir="ltr"></label>
        </div>
        <button class="btn btn-primary">${t('save')}</button>
      </form>
      <div class="card">
        <h3>${t('bl.enforceTitle')}</h3>
        <p><span class="status ${s.enforce ? 'st-on' : 'st-warn'}">${s.enforce ? t('bl.enforceOn') : t('bl.enforceOff')}</span></p>
        <p class="muted small">${t('bl.enforceNote')}</p>
        <label class="check"><input type="checkbox" id="bl-enforce" ${s.enforce ? 'checked' : ''} ${s.gatewayReady ? '' : 'disabled'}> <span>${t('bl.enforceToggle')}</span></label>
        ${s.foundersGrantedAt ? `<p class="muted small">${t('bl.foundersAt', { date: fmtDate(s.foundersGrantedAt), n: c.founders })}</p>` : ''}
      </div>
    </div>
    <div class="card">
      <h3>${t('bl.subscribers')}</h3>
      <div class="table-wrap"><table class="table"><thead><tr><th>${t('f.name')}</th><th>${t('bl.plan')}</th><th>${t('bl.source')}</th><th>${t('bl.expires')}</th></tr></thead><tbody>
        ${d.subscribers.map(x => `<tr><td><b>${esc(x.name)}</b><small class="muted" dir="ltr"> ${esc(x.email || x.phone || '')}</small></td>
          <td><span class="status ${x.plan.active ? 'st-on' : 'st-off'}">${t('bl.type.' + x.plan.type)}</span>${x.fileTitle ? `<small class="muted"> — ${esc(x.fileTitle)}</small>` : ''}</td>
          <td>${t('bl.src.' + (x.plan.source || 'admin'))}</td><td>${x.plan.expiresAt ? fmtDate(x.plan.expiresAt) : t('bl.forever')}</td></tr>`).join('') || `<tr><td colspan="4" class="muted center">—</td></tr>`}
      </tbody></table></div>
      <p class="muted small">${t('bl.grantHint')}</p>
    </div>
    <div class="card">
      <h3>${t('op.title')}</h3>
      <div class="table-wrap"><table class="table"><thead><tr><th>${t('op.patient')}</th><th>${t('op.doctor')}</th><th>${t('op.study')}</th><th>${t('op.status')}</th><th>${t('op.deadline')}</th></tr></thead><tbody>
        ${d.opinions.map(o => `<tr><td>${esc(o.patientName)}</td><td>${esc(o.doctorName)}</td><td>${esc(o.fileTitle)}</td>
          <td><span class="status ${opStatusClass(o.status)}">${t('op.st.' + o.status)}</span>${o.overdue ? ` <span class="status st-off">${t('op.overdue')}</span>` : ''}</td><td>${fmtDate(o.deadline, true)}</td></tr>`).join('') || `<tr><td colspan="5" class="muted center">—</td></tr>`}
      </tbody></table></div>
    </div>`;
  $('#bl-form', el).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    try { await api('/api/admin/billing', { method: 'PATCH', body: { prices: { temp: f.temp.value, perm: f.perm.value, opinion: f.opinion.value }, tempDays: f.tempDays.value } }); toast(t('saved')); }
    catch (ex) { toast(errMsg(ex), 'err'); }
  };
  $('#bl-enforce', el).onchange = async e => {
    try { await api('/api/admin/billing', { method: 'PATCH', body: { enforce: e.target.checked } }); toast(t('saved')); }
    catch (ex) { e.target.checked = !e.target.checked; toast(errMsg(ex), 'err'); }
  };
}

// ============ الرأي الثاني ============
const opStatusClass = s => ({ done: 'st-on', in_progress: 'st-warn', requested: 'st-warn', pending_payment: 'st-warn', declined: 'st-off', cancelled: 'st-off' }[s] || '');
async function openOpinionRequest(f) {
  const [{ doctors }, info] = await Promise.all([api('/api/doctors'), api('/api/opinions')]);
  const m = modal(`
    <div class="modal-head"><h2>${icon('stethoscope')} ${t('op.request')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body" id="op-form">
      <p class="muted">${t('op.intro')}</p>
      <div class="kv"><span>${t('op.study')}</span><b>${esc(f.title)}</b></div>
      <label class="field"><span>${t('op.doctor')}</span><select name="doctorId" required>
        <option value="">${t('op.pickDoctor')}</option>${doctors.map(d => `<option value="${d.id}">${esc(d.name)} — ${esc(d.specialty || '')}</option>`).join('')}</select></label>
      <label class="field"><span>${t('op.deadline')}</span><select name="hours">${[24, 48, 72, 120].map(h => `<option value="${h}" ${h === 72 ? 'selected' : ''}>${t('op.hours', { n: h })}</option>`).join('')}</select></label>
      <label class="field"><span>${t('op.question')}</span><textarea name="question" rows="4" placeholder="${t('op.questionPh')}"></textarea></label>
      <div class="info-box">${icon('lock')} ${info.enforce ? t('op.priceLine', { n: info.price }) : t('op.freeNow', { n: info.price })}</div>
      <div class="form-error" hidden></div>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${t('op.send')}</button></div>
    </form>`);
  const form = $('#op-form', m);
  form.onsubmit = async e => {
    e.preventDefault();
    const er = $('.form-error', m); er.hidden = true;
    if (!form.doctorId.value) { er.textContent = t('sh.errDoctor'); er.hidden = false; return; }
    try {
      await api('/api/opinions', { method: 'POST', body: { fileId: f.id, doctorId: form.doctorId.value, hours: form.hours.value, question: form.question.value } });
      closeModal(); toast(t('op.sent')); go('/app/opinions');
    } catch (ex) { er.textContent = errMsg(ex); er.hidden = false; }
  };
}

function opinionReportHtml(r) {
  if (!r) return '';
  const sec = (k, v) => v ? `<h4>${t('op.r.' + k)}</h4><p class="pre">${esc(v)}</p>` : '';
  return `<div class="op-report">${sec('technique', r.technique)}${sec('findings', r.findings)}${sec('impression', r.impression)}${sec('recommendations', r.recommendations)}
    <p class="muted small">${t('op.signed', { name: esc(r.signedBy), sp: esc(r.specialty || ''), date: fmtDate(r.at, true) })}</p></div>`;
}

async function viewOpinions(el) {
  const doctor = state.user.role === 'doctor';
  const draw = async () => {
    const { opinions } = await api('/api/opinions');
    el.innerHTML = `
      ${pageHead(t(doctor ? 'nav.opinionsDoc' : 'nav.opinions'), t(doctor ? 'op.subDoc' : 'op.sub'))}
      ${opinions.length ? `<div class="op-list">${opinions.map(o => `
        <article class="card op-card" data-id="${o.id}">
          <div class="op-head">
            <div><b>${esc(o.file ? o.file.title : '—')}</b>
              <small class="muted">${doctor ? t('op.from', { name: esc(o.patientName) }) : t('op.to', { name: esc(o.doctorName), sp: esc(o.doctorSpecialty) })} • ${fmtDate(o.createdAt, true)}</small></div>
            <div class="row-gap"><span class="status ${opStatusClass(o.status)}">${t('op.st.' + o.status)}</span>${o.overdue ? `<span class="status st-off">${t('op.overdue')}</span>` : ''}</div>
          </div>
          ${['requested', 'in_progress'].includes(o.status) ? `<small class="muted">${icon('clock')} ${t('op.dueBy', { date: fmtDate(o.deadline, true) })}</small>` : ''}
          ${o.question ? `<div class="op-q"><small class="muted">${t('op.question')}</small><p class="pre">${esc(o.question)}</p></div>` : ''}
          ${o.status === 'declined' && o.declineReason ? `<p class="muted">${t('op.declinedWhy')}: ${esc(o.declineReason)}</p>` : ''}
          ${o.status === 'done' ? opinionReportHtml(o.report) : ''}
          <div class="row-end">
            ${o.file ? `<button class="btn btn-ghost btn-sm" data-op="view">${icon('eye')} ${t('view')}</button>` : ''}
            ${!doctor && ['pending_payment', 'requested'].includes(o.status) ? `<button class="btn btn-ghost btn-sm" data-op="cancel">${t('op.cancel')}</button>` : ''}
            ${doctor && o.status === 'requested' ? `<button class="btn btn-ghost btn-sm" data-op="decline">${t('op.decline')}</button><button class="btn btn-primary btn-sm" data-op="accept">${t('op.accept')}</button>` : ''}
            ${doctor && o.status === 'in_progress' ? `<button class="btn btn-ghost btn-sm" data-op="decline">${t('op.decline')}</button><button class="btn btn-primary btn-sm" data-op="report">${icon('edit')} ${t('op.writeReport')}</button>` : ''}
          </div>
        </article>`).join('')}</div>`
      : emptyState('stethoscope', t(doctor ? 'op.emptyDoc' : 'op.empty'), t(doctor ? 'op.emptyDocSub' : 'op.emptySub'))}`;
    el.onclick = async e => {
      const b = e.target.closest('[data-op]'); if (!b) return;
      const o = opinions.find(x => x.id === b.closest('.op-card').dataset.id);
      try {
        if (b.dataset.op === 'view') return openFileViewer(o.file, { url: `/api/files/${o.file.id}/content`, canDownload: !doctor, notes: false, viewerMode: doctor ? 'full' : 'simple' });
        if (b.dataset.op === 'cancel' && await confirmBox(t('op.confirmCancel'))) { await api(`/api/opinions/${o.id}/cancel`, { method: 'POST' }); draw(); }
        if (b.dataset.op === 'accept') { await api(`/api/opinions/${o.id}/accept`, { method: 'POST' }); toast(t('op.accepted')); draw(); }
        if (b.dataset.op === 'decline') {
          const reason = prompt(t('op.declinePrompt'));
          if (reason === null) return;
          await api(`/api/opinions/${o.id}/decline`, { method: 'POST', body: { reason } }); draw();
        }
        if (b.dataset.op === 'report') openOpinionReport(o, draw);
      } catch (ex) { toast(errMsg(ex), 'err'); }
    };
  };
  await draw();
}

function openOpinionReport(o, onDone) {
  const m = modal(`
    <div class="modal-head"><h2>${icon('edit')} ${t('op.writeReport')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <form class="modal-body" id="or-form">
      <div class="kv"><span>${t('op.study')}</span><b>${esc(o.file ? o.file.title : '—')}</b></div>
      ${o.question ? `<div class="info-box">${icon('help')} ${esc(o.question)}</div>` : ''}
      ${['technique', 'findings', 'impression', 'recommendations'].map(k => `
        <label class="field"><span>${t('op.r.' + k)}${k === 'findings' || k === 'impression' ? ' *' : ` <small class="muted">(${t('f.optional')})</small>`}</span>
        <textarea name="${k}" rows="${k === 'findings' ? 6 : 3}" ${k === 'findings' || k === 'impression' ? 'required' : ''}></textarea></label>`).join('')}
      <div class="form-error" hidden></div>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${icon('check')} ${t('op.submitReport')}</button></div>
    </form>`, { wide: true });
  const f = $('#or-form', m);
  f.onsubmit = async e => {
    e.preventDefault();
    const er = $('.form-error', m); er.hidden = true;
    try {
      await api(`/api/opinions/${o.id}/report`, { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      closeModal(); toast(t('op.reportSent')); onDone();
    } catch (ex) { er.textContent = errMsg(ex); er.hidden = false; }
  };
}

// ملفات مستخدم (للأدمن): عرض وتحميل، بدون إشعار للمستخدم ومع تسجيل داخلي في سجل النشاط
async function openUserFiles(u) {
  const { files } = await api('/api/admin/users/' + u.id + '/files');
  const url = f => '/api/admin/files/' + f.id + '/content';
  const m = modal(`
    <div class="modal-head"><h2>${icon('file')} ${esc(t('adm.filesOf', { name: u.name }))}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="info-box subtle">${icon('shield')} ${t('adm.filesNote')}</div>
      ${files.length ? `<div class="trash-list">${files.map(f => `
        <article class="card trash-item" data-id="${f.id}">
          <span class="file-ic c-${f.category}">${icon(kindIcon(f.kind))}</span>
          <div class="trash-text">
            <b>${esc(f.title)}</b>
            <small>${t('cat.' + f.category)} • ${fmtSize(f.size)}${f.imageCount ? ' • ' + t('viewer.images', { n: f.imageCount }) : ''}</small>
            <small>${fmtDate(f.examDate || f.createdAt)}${f.center ? ' • ' + esc(f.center) : ''}</small>
          </div>
          <div class="row-gap trash-actions">
            <button class="btn btn-ghost btn-sm" data-act="view">${icon('eye')} <span class="hide-sm">${t('view')}</span></button>
            <a class="btn btn-ghost btn-sm" href="${url(f)}?download=1">${icon('download')} <span class="hide-sm">${t('download')}</span></a>
          </div>
        </article>`).join('')}</div>` : `<div class="empty">${icon('file')}<p>${t('adm.noFiles')}</p></div>`}
    </div>`, { wide: true });
  m.onclick = e => {
    const b = e.target.closest('[data-act=view]'); if (!b) return;
    const f = files.find(x => x.id === b.closest('.trash-item').dataset.id);
    openFileViewer(f, {
      url: url(f), canDownload: true, viewerMode: 'full',
      dicomList: files.filter(x => x.kind === 'dicom').map(x => ({ file: x, url: url(x) })),
    });
  };
}

async function viewAdminDoctors(el) {
  const { users } = await api('/api/admin/users');
  const docs = users.filter(u => u.role === 'doctor');
  let tab = docs.some(d => d.doctor.verification === 'pending') ? 'pending' : 'approved';
  el.innerHTML = `
    ${pageHead(t('nav.verify'), t('adm.verifySub'))}
    <div class="tabs" id="tabs">${['pending', 'approved', 'rejected'].map(s => `<button class="tab" data-tab="${s}">${t('vs.' + s)} <em>${docs.filter(d => d.doctor.verification === s).length}</em></button>`).join('')}</div>
    <div id="doc-grid" class="doc-grid"></div>`;
  const draw = () => {
    $$('.tab', el).forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
    const list = docs.filter(d => d.doctor.verification === tab);
    $('#doc-grid', el).innerHTML = list.length ? list.map(d => `
      <article class="card doc-card" data-id="${d.id}">
        <header><span class="avatar">${esc(d.name.replace(/^د\.\s*/, '')[0])}</span><div><b>${esc(d.name)}</b><small class="muted">${esc(d.doctor.specialty)}</small></div></header>
        <div class="kv"><span>${t('f.licenseNumber')}</span><b dir="ltr">${esc(d.doctor.licenseNumber)}</b></div>
        <div class="kv"><span>${t('f.email')}</span><span dir="ltr">${esc(d.email)}</span></div>
        <div class="kv"><span>${t('f.phone')}</span><span dir="ltr">${esc(d.phone || '—')}</span></div>
        <div class="kv"><span>${t('adm.joined')}</span><span>${fmtDate(d.createdAt)}</span></div>
        ${d.doctor.reviewNote ? `<div class="kv"><span>${t('adm.reviewNote')}</span><span>${esc(d.doctor.reviewNote)}</span></div>` : ''}
        <button class="btn btn-ghost btn-sm btn-block" data-act="license">${icon('eye')} ${t('adm.viewLicense')}</button>
        <div class="row-gap">
          ${tab !== 'approved' ? `<button class="btn btn-primary btn-sm grow" data-act="approved">${icon('check')} ${t('adm.approve')}</button>` : ''}
          ${tab !== 'rejected' ? `<button class="btn btn-danger-soft btn-sm grow" data-act="rejected">${icon('x')} ${tab === 'approved' ? t('adm.revokeVerify') : t('adm.reject')}</button>` : ''}
        </div>
      </article>`).join('') : emptyState('shield', t('adm.noDocs'), '');
  };
  draw();
  $('#tabs', el).onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; draw(); } };
  $('#doc-grid', el).onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const d = docs.find(x => x.id === b.closest('.doc-card').dataset.id);
    if (b.dataset.act === 'license') {
      return openFileViewer({ title: t('adm.licenseOf', { name: d.name }), kind: d.doctor.licenseFile?.kind || 'pdf', category: 'report' }, { url: `/api/admin/doctors/${d.id}/license`, canDownload: true });
    }
    let note = '';
    if (b.dataset.act === 'rejected') {
      note = await promptBox(t('adm.rejectReason'));
      if (note === null) return;
    }
    try {
      const { user } = await api(`/api/admin/doctors/${d.id}/verify`, { method: 'POST', body: { decision: b.dataset.act, note } });
      Object.assign(d, user);
      toast(b.dataset.act === 'approved' ? t('adm.approvedMsg', { name: d.name }) : t('adm.rejectedMsg'));
      viewAdminDoctors(el);
      const badge = $('#pending-badge'); const p = docs.filter(x => x.doctor.verification === 'pending').length;
      if (badge) { badge.textContent = p; badge.hidden = !p; }
    } catch (ex) { toast(errMsg(ex), 'err'); }
  };
}

function promptBox(label) {
  return new Promise(resolve => {
    let done = false;
    const m = modal(`<form class="modal-body" id="pb"><label class="field"><span>${esc(label)}</span><textarea name="v" rows="3"></textarea></label>
      <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${t('confirm')}</button></div></form>`,
      { onClose: () => { if (!done) resolve(null); } });
    $('#pb', m).onsubmit = e => { e.preventDefault(); done = true; const v = e.target.v.value; closeModal(); resolve(v); };
  });
}

async function viewAdminCenters(el) {
  const { centers } = await api('/api/centers');
  state.centers = centers;
  const TYPES = ['hospital', 'clinic', 'lab', 'radiology'];
  el.innerHTML = `
    ${pageHead(t('nav.centers'), t('adm.centersSub'), `<button class="btn btn-primary" id="add-c">${icon('plus')} ${t('adm.addCenter')}</button>`)}
    <div class="table-wrap"><table class="table"><thead><tr><th>${t('f.centerName')}</th><th>${t('f.city')}</th><th>${t('f.type')}</th><th>${t('f.email')}</th><th>${t('f.whatsapp')}</th><th></th></tr></thead><tbody id="tb"></tbody></table></div>`;
  const draw = () => {
    $('#tb', el).innerHTML = centers.map(c => `<tr data-id="${c.id}">
      <td><div class="cell-user"><span class="file-ic sm c-report">${icon('hospital')}</span><div><b>${esc(c.name)}</b><small>${esc(c.nameEn)}</small></div></div></td>
      <td>${esc(c.city)}</td><td><span class="badge">${t('ctype.' + (c.type || 'hospital'))}</span></td>
      <td dir="ltr">${esc(c.email)}</td><td dir="ltr">${esc(c.whatsapp)}</td>
      <td class="actions"><button class="icon-btn" data-act="edit">${icon('edit')}</button><button class="icon-btn danger" data-act="delete">${icon('trash')}</button></td></tr>`).join('')
      || `<tr><td colspan="6" class="muted center">${t('sh.noCenters')}</td></tr>`;
  };
  draw();
  const form = (c = {}) => {
    const m = modal(`
      <div class="modal-head"><h2>${icon('hospital')} ${c.id ? t('edit') : t('adm.addCenter')}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
      <form class="modal-body" id="cf">
        <div class="grid-2">
          <label class="field"><span>${t('f.centerName')} (عربي)</span><input name="name" value="${esc(c.name)}" required></label>
          <label class="field"><span>${t('f.centerName')} (English)</span><input name="nameEn" value="${esc(c.nameEn)}" dir="ltr"></label>
          <label class="field"><span>${t('f.city')}</span><input name="city" value="${esc(c.city)}"></label>
          <label class="field"><span>${t('f.type')}</span><select name="type">${TYPES.map(x => `<option value="${x}" ${c.type === x ? 'selected' : ''}>${t('ctype.' + x)}</option>`).join('')}</select></label>
          <label class="field"><span>${t('f.email')}</span><input name="email" type="email" value="${esc(c.email)}" dir="ltr"></label>
          <label class="field"><span>${t('f.whatsapp')}</span><input name="whatsapp" value="${esc(c.whatsapp)}" dir="ltr" placeholder="9665XXXXXXXX"></label>
        </div>
        <div class="row-end"><button type="button" class="btn btn-ghost" data-close>${t('cancel')}</button><button class="btn btn-primary">${t('save')}</button></div>
      </form>`, { wide: true });
    $('#cf', m).onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      try {
        if (c.id) { const { center } = await api('/api/admin/centers/' + c.id, { method: 'PATCH', body }); Object.assign(c, center); }
        else { const { center } = await api('/api/admin/centers', { method: 'POST', body }); centers.push(center); }
        closeModal(); draw(); toast(t('saved'));
      } catch (ex) { toast(errMsg(ex), 'err'); }
    };
  };
  $('#add-c', el).onclick = () => form();
  $('#tb', el).onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const c = centers.find(x => x.id === b.closest('tr').dataset.id);
    if (b.dataset.act === 'edit') form(c);
    if (b.dataset.act === 'delete' && await confirmBox(t('adm.confirmDeleteCenter', { name: c.name }))) {
      await api('/api/admin/centers/' + c.id, { method: 'DELETE' }); centers.splice(centers.indexOf(c), 1); draw(); toast(t('adm.deleted'));
    }
  };
}

async function viewAdminActivity(el) {
  const { activity } = await api('/api/admin/activity');
  const actions = [...new Set(activity.map(a => a.action))];
  const ui = { q: '', action: 'all' };
  el.innerHTML = `
    ${pageHead(t('nav.activity'), t('adm.activitySub'))}
    <div class="toolbar">
      <div class="search">${icon('search')}<input id="q" placeholder="${t('adm.searchActivity')}"></div>
      <select id="act-f" class="select"><option value="all">${t('adm.allActions')}</option>${actions.map(a => `<option value="${a}">${t('act.' + a)}</option>`).join('')}</select>
    </div>
    <div class="table-wrap"><table class="table"><thead><tr><th>${t('adm.time')}</th><th>${t('adm.actor')}</th><th>${t('adm.action')}</th><th>${t('adm.details')}</th><th>IP</th></tr></thead><tbody id="tb"></tbody></table></div>`;
  const describe = a => {
    const d = a.details || {};
    const parts = [];
    if (d.title) parts.push(`«${esc(d.title)}»`);
    if (d.recipient) parts.push(`${t('adm.to')} ${esc(d.recipient)}`);
    if (d.target) parts.push(esc(d.target));
    if (a.ownerName) parts.push(`${t('adm.patient')}: ${esc(a.ownerName)}`);
    if (d.email && (a.action === 'login_failed' || a.action === 'login_locked')) parts.push(`<span dir="ltr">${esc(d.email)}</span>`);
    if (d.role) parts.push(t('role.' + d.role));
    if (d.purpose) parts.push(t('otpp.' + d.purpose));
    if (d.phone) parts.push(`<span dir="ltr">${esc(d.phone)}</span>`);
    return parts.join(' • ') || '—';
  };
  const draw = () => {
    const q = ui.q.toLowerCase();
    const list = activity.filter(a => (ui.action === 'all' || a.action === ui.action) &&
      (!q || JSON.stringify([a.userName, a.details, a.ownerName]).toLowerCase().includes(q))).slice(0, 300);
    $('#tb', el).innerHTML = list.map(a => `<tr>
      <td class="nowrap">${fmtDate(a.at, true)}</td>
      <td>${a.userName ? `<b>${esc(a.userName)}</b> <small class="muted">${t('role.' + a.userRole)}</small>` : `<span class="muted">${t('adm.visitor')}</span>`}</td>
      <td><span class="act-badge act-${a.action.split('_')[0]}">${t('act.' + a.action)}</span></td>
      <td>${describe(a)}</td><td dir="ltr" class="muted small">${esc(a.ip || '')}</td></tr>`).join('')
      || `<tr><td colspan="5" class="muted center">${t('files.noResults')}</td></tr>`;
  };
  draw();
  $('#q', el).oninput = e => { ui.q = e.target.value; draw(); };
  $('#act-f', el).onchange = e => { ui.action = e.target.value; draw(); };
}


// ============ سلة المحذوفات ============
// تأكيد الحذف النهائي: يكتب الأدمن كلمة «حذف»
function purgeConfirm(message) {
  return new Promise(resolve => {
    let done = false;
    const word = t('tr.word');
    const m = modal(`
      <div class="modal-body confirm">
        <div class="confirm-icon danger">${icon('alert')}</div>
        <h3>${t('tr.purgeTitle')}</h3>
        <p>${esc(message)}</p>
        <label class="field"><span>${esc(t('tr.typeWord', { word }))}</span><input id="pg-word" autocomplete="off"></label>
        <div class="row-end">
          <button class="btn btn-ghost" data-close>${t('cancel')}</button>
          <button class="btn btn-danger" id="pg-ok" disabled>${t('tr.purge')}</button>
        </div>
      </div>`, { onClose: () => { if (!done) resolve(false); } });
    const inp = $('#pg-word', m), ok = $('#pg-ok', m);
    inp.oninput = () => { ok.disabled = inp.value.trim().toLowerCase() !== word.toLowerCase(); };
    inp.focus();
    ok.onclick = () => { done = true; closeModal(); resolve(true); };
  });
}

async function viewAdminTrash(el) {
  const data = await api('/api/admin/trash');
  const ui = { tab: 'files' };
  const by = f => `<small class="muted">${t('tr.deletedBy')}: ${esc(f.deletedByName)} • ${fmtDate(f.deletedAt, true)}</small>`;
  const draw = () => {
    const files = data.files, users = data.users;
    el.innerHTML = `
      ${pageHead(t('nav.trash'), t('tr.sub'))}
      <div class="chips" id="tr-tabs">
        <button class="chip ${ui.tab === 'files' ? 'active' : ''}" data-tab="files">${icon('file')} ${t('tr.files')} (${files.length})</button>
        <button class="chip ${ui.tab === 'users' ? 'active' : ''}" data-tab="users">${icon('users')} ${t('tr.users')} (${users.length})</button>
      </div>
      <div class="trash-list">
      ${ui.tab === 'files'
        ? (files.map(f => `
          <article class="card trash-item" data-id="${f.id}">
            <span class="file-ic c-${f.category}">${icon(kindIcon(f.kind))}</span>
            <div class="trash-text">
              <b>${esc(f.title)}</b>
              <small>${t('cat.' + f.category)} • ${fmtSize(f.size)}${f.imageCount ? ' • ' + t('viewer.images', { n: f.imageCount }) : ''}</small>
              <small>${t('tr.owner')}: <b>${esc(f.ownerName)}</b> <span dir="ltr">${esc(f.ownerEmail)}</span>${f.ownerDeleted ? ` <span class="status sm st-off">${t('tr.ownerDeleted')}</span>` : ''}</small>
              ${by(f)}
            </div>
            <div class="row-gap trash-actions">
              <button class="btn btn-ghost btn-sm" data-act="view">${icon('eye')} <span class="hide-sm">${t('view')}</span></button>
              <button class="btn btn-ghost btn-sm" data-act="restore" ${f.ownerDeleted ? 'disabled title="' + t('err.owner_deleted') + '"' : ''}>${icon('refresh')} ${t('tr.restore')}</button>
              <button class="btn btn-danger-soft btn-sm" data-act="purge">${icon('trash')} <span class="hide-sm">${t('tr.purge')}</span></button>
            </div>
          </article>`).join('') || `<div class="empty">${icon('trash')}<p>${t('tr.empty')}</p></div>`)
        : (users.map(u => `
          <article class="card trash-item" data-uid="${u.id}">
            <span class="avatar">${esc(u.name.replace(/^د\.\s*/, '').trim()[0] || '?')}</span>
            <div class="trash-text">
              <div class="trash-name"><b>${esc(u.name)}</b> <span class="badge role-${u.role}">${t('role.' + u.role)}</span></div>
              <small dir="ltr" class="ltr-line">${esc(u.email)}${u.phone ? ' • ' + esc(u.phone) : ''}</small>
              <small>${t('tr.filesN', { n: u.filesCount })} • ${fmtSize(u.storage)}</small>
              ${by(u)}
            </div>
            <div class="row-gap trash-actions">
              <button class="btn btn-ghost btn-sm" data-act="restore-user">${icon('refresh')} ${t('tr.restore')}</button>
              <button class="btn btn-danger-soft btn-sm" data-act="purge-user">${icon('trash')} <span class="hide-sm">${t('tr.purge')}</span></button>
            </div>
          </article>`).join('') || `<div class="empty">${icon('users')}<p>${t('tr.emptyUsers')}</p></div>`)}
      </div>`;
  };
  draw();
  const reload = async () => { Object.assign(data, await api('/api/admin/trash')); draw(); };
  el.onclick = async e => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { ui.tab = tab.dataset.tab; return draw(); }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('.trash-item');
    const f = data.files.find(x => x.id === row.dataset.id);
    const u = data.users.find(x => x.id === row.dataset.uid);
    try {
      if (b.dataset.act === 'view') {
        const url = '/api/admin/trash/files/' + f.id + '/content';
        return openFileViewer(f, { url, canDownload: true, viewerMode: 'full' });
      }
      if (b.dataset.act === 'restore') {
        if (!await confirmBox(t('tr.confirmRestore', { title: f.title, name: f.ownerName }), { danger: false, okText: t('tr.restore') })) return;
        await api('/api/admin/trash/files/' + f.id + '/restore', { method: 'POST' });
      }
      if (b.dataset.act === 'purge') {
        if (!await purgeConfirm(t('tr.purgeFile', { title: f.title }))) return;
        await api('/api/admin/trash/files/' + f.id, { method: 'DELETE' });
      }
      if (b.dataset.act === 'restore-user') {
        if (!await confirmBox(t('tr.confirmRestoreUser', { name: u.name }), { danger: false, okText: t('tr.restore') })) return;
        await api('/api/admin/trash/users/' + u.id + '/restore', { method: 'POST' });
      }
      if (b.dataset.act === 'purge-user') {
        if (!await purgeConfirm(t('tr.purgeUser', { name: u.name, n: u.filesCount }))) return;
        await api('/api/admin/trash/users/' + u.id, { method: 'DELETE' });
      }
      toast(t(b.dataset.act.startsWith('purge') ? 'tr.purged' : 'tr.restored'));
      await reload();
    } catch (ex) { toast(errMsg(ex), 'err'); }
  };
}

// ============ التحليل الذكي (قراءة سلسلة بسلسلة) ============
function aiReportHtml(r) {
  const res = r.result || {};
  const list = (title, items) => items && items.length ? `<h4>${title}</h4><ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  return `
    <div class="ai-report">
      <div class="ai-badges">
        <span class="badge ai-urg-${res.urgency}">${t('ai.urgency.' + (res.urgency || 'routine'))}</span>
        <span class="badge">${t('ai.confidence')}: ${t('ai.conf.' + (res.confidence || 'low'))}</span>
        <small class="muted">${fmtDate(r.createdAt, true)}</small>
      </div>
      ${res.plain_summary ? `<div class="ai-plain">${esc(res.plain_summary)}</div>` : ''}
      ${res.study_overview ? `<p>${esc(res.study_overview)}</p>` : ''}
      ${(res.series || []).map(s => `
        <div class="ai-series"><b>${esc(s.title || ('#' + s.index))}</b>
          <small class="muted">${esc(s.technique || '')}</small>
          ${s.findings && s.findings.length ? `<ul>${s.findings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        </div>`).join('')}
      ${list(t('ai.impression'), res.impression)}
      ${list(t('ai.recommendations'), res.recommendations)}
      ${list(t('ai.limitations'), res.limitations)}
      <div class="info-box">${icon('alert')} ${t('ai.disclaimer')}</div>
    </div>`;
}
async function openAiPanel(m, f, url) {
  const sep = url.includes('?') ? '&' : '?';
  const panel = document.createElement('div');
  panel.className = 'ai-overlay';
  m.appendChild(panel);
  const close = () => panel.remove();
  const frame = body => {
    panel.innerHTML = `<div class="ai-card"><div class="modal-head"><h2>${icon('sparkle')} ${t('ai.title')}</h2><button class="icon-btn" data-ai-close>${icon('x')}</button></div><div class="modal-body">${body}</div></div>`;
    panel.querySelector('[data-ai-close]').onclick = close;
  };
  frame(`<div class="loading"><span class="spinner"></span></div>`);
  let reports = [];
  try { reports = (await api('/api/files/' + f.id + '/ai-analysis')).reports || []; } catch {}
  const start = () => {
    frame(`
      <p>${t('ai.intro', { n: f.seriesCount || (f.series || []).length })}</p>
      <div class="info-box">${icon('shield')} ${t('ai.privacy')}</div>
      <label class="check"><input type="checkbox" id="ai-consent"> <span>${t('ai.consent')}</span></label>
      <div class="form-error" id="ai-err" hidden></div>
      <div class="row-end"><button class="btn btn-primary" id="ai-go" disabled>${icon('sparkle')} ${t('ai.start')}</button></div>`);
    const go = panel.querySelector('#ai-go'), err = panel.querySelector('#ai-err');
    panel.querySelector('#ai-consent').onchange = e => { go.disabled = !e.target.checked; };
    go.onclick = async () => {
      go.disabled = true; err.hidden = true;
      try {
        await loadProViewer();
        const series = (f.series || []).map(sr => ({
          title: sr.description || sr.modality || '', sliceCount: sr.count || 1, frames: sr.frames || 1,
          urlFor: i => url + sep + 'series=' + sr.idx + '&slice=' + i,
        }));
        const payload = await window.NoorProViewer.aiPayload(series, { onProgress: (d, n) => { go.textContent = t('ai.preparing', { d, n }); } });
        go.textContent = t('ai.analyzing');
        const { report } = await api('/api/files/' + f.id + '/ai-analysis', { method: 'POST', body: { consent: true, lang: state.lang, payload } });
        frame(aiReportHtml(report));
      } catch (ex) { err.textContent = errMsg(ex); err.hidden = false; go.disabled = false; go.innerHTML = `${icon('sparkle')} ${t('ai.start')}`; }
    };
  };
  if (reports.length) {
    frame(aiReportHtml(reports[0]) + `<div class="row-end"><button class="btn btn-ghost" id="ai-new">${icon('refresh')} ${t('ai.again')}</button></div>`);
    panel.querySelector('#ai-new').onclick = start;
  } else start();
}

// ============ العارض داخل تطبيق الجوال (WebView) ============
async function renderEmbeddedViewer(id) {
  document.body.classList.add('embedded');
  $('#app').innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
  const back = () => { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('close'); else history.back(); };
  try {
    const { file, own } = await api('/api/files/' + id);
    $('#app').innerHTML = '';
    openFileViewer(file, { url: `/api/files/${id}/content`, notes: !own || file.notesCount > 0, canDownload: false, doctorMode: !own,
      viewerMode: own ? 'simple' : 'full' });
    const root = $('#modal-root');
    root._onClose = back;
  } catch (e) {
    $('#app').innerHTML = `<div class="empty">${icon('alert')}<p>${esc(errMsg(e))}</p></div>`;
  }
}

// ============ صفحة المشاركة العامة ============
async function renderSharePage(token) {
  const app = $('#app');
  const shell = inner => {
    app.innerHTML = `<div class="share-page">
      <header class="pub-header"><a class="brand" href="/">${logo(36)}<span><b>${t('brand')}</b><small>${t('brand.tag')}</small></span></a>${langBtn()}</header>
      <main class="share-main">${inner}</main>
      <footer class="pub-footer">${icon('lock')} <span>${t('pub.footer')}</span></footer></div>`;
  };
  let info;
  try { info = await api('/api/s/' + token); }
  catch { info = { status: 'not_found' }; }
  if (info.status !== 'ok') {
    shell(`<div class="status-card ${info.status === 'locked' ? 'rejected' : 'pending'}"><div class="status-ic">${icon(info.status === 'locked' ? 'lock' : 'clock')}</div>
      <h2>${t('pub.' + info.status)}</h2><p class="muted">${t('pub.' + info.status + 'Sub', { n: info.minutes || 15 })}</p></div>`);
    return;
  }
  let saved = null;
  try { saved = sessionStorage.getItem('noor_share_' + token); } catch {}
  if (saved) { try { return showFiles(JSON.parse(saved)); } catch {} }

  shell(`<form class="card unlock-card" id="unlock">
      <div class="lock-ic">${icon('lock')}</div>
      <h1>${t('pub.title', { patient: esc(info.patientName) })}</h1>
      <p class="muted">${t('pub.sub', { n: info.filesCount, name: esc(info.recipientName) })}</p>
      ${info.message ? `<blockquote>${esc(info.message)}</blockquote>` : ''}
      <label class="field"><span>${t('pub.enterPin')}</span><input name="pin" class="pin-input" inputmode="numeric" maxlength="4" autocomplete="one-time-code" dir="ltr" required></label>
      <div class="form-error" id="pin-err" hidden></div>
      <button class="btn btn-primary btn-block btn-lg">${t('pub.open')}</button>
      <p class="muted small center">${icon('clock')} ${t('sh.validUntil', { date: fmtDate(info.expiresAt, true) })}</p>
    </form>`);
  const form = $('#unlock');
  form.pin.focus();
  form.pin.oninput = () => { form.pin.value = form.pin.value.replace(/\D/g, ''); };
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      const data = await api(`/api/s/${token}/unlock`, { method: 'POST', body: { pin: form.pin.value } });
      try { sessionStorage.setItem('noor_share_' + token, JSON.stringify(data)); } catch {}
      showFiles(data);
    } catch (ex) {
      const err = $('#pin-err');
      err.textContent = ex.code === 'wrong_pin' ? t('pub.wrongPin', { n: ex.data.remaining }) : ex.code === 'locked' ? t('pub.lockedSub', { n: ex.data.minutes || 15 }) : errMsg(ex);
      err.hidden = false; form.pin.value = ''; form.pin.focus();
      if (ex.code === 'locked') setTimeout(() => renderSharePage(token), 2500);
    }
  };

  function showFiles(data) {
    shell(`
      <div class="share-files-head"><div><h1>${t('pub.filesOf', { patient: esc(data.patientName) })}</h1><p class="muted">${icon('clock')} ${t('sh.validUntil', { date: fmtDate(data.expiresAt, true) })}</p></div></div>
      <div class="pub-files">${data.files.map(f => `
        <article class="pub-file" data-id="${f.id}">
          <span class="file-ic c-${f.category}">${icon(kindIcon(f.kind))}</span>
          <div class="pick-text"><b>${esc(f.title)}</b><small>${t('cat.' + f.category)} • ${fmtDate(f.examDate)}${f.center ? ' • ' + esc(f.center) : ''} • ${fmtSize(f.size)}</small></div>
          <div class="row-gap">
            <button class="btn btn-primary btn-sm" data-act="view">${icon('eye')} <span class="hide-sm">${t('view')}</span></button>
            <a class="btn btn-ghost btn-sm" href="/api/s/${token}/files/${f.id}?k=${data.key}&download=1">${icon('download')}</a>
          </div>
        </article>`).join('')}</div>
      <div class="info-box subtle">${icon('shield')} ${t('pub.privacy')}</div>`);
    $('.pub-files').onclick = e => {
      const b = e.target.closest('[data-act=view]'); if (!b) return;
      const f = data.files.find(x => x.id === b.closest('.pub-file').dataset.id);
      openFileViewer(f, {
        url: `/api/s/${token}/files/${f.id}?k=${data.key}`, viewerMode: 'full',
        dicomList: data.files.filter(x => x.kind === 'dicom').map(x => ({ file: x, url: `/api/s/${token}/files/${x.id}?k=${data.key}` })),
      });
    };
  }
}

// ============ البدء ============
(async () => {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user; state.demo = !!me.demo; state.allowVideo = !!me.allowVideo; state.aiEnabled = !!me.aiEnabled; state.billing = me.billing || null; state.registrationOpen = me.registrationOpen !== false;
    // قفل الأمان: شريط ظاهر للجميع عندما تكون المنصة في وضع الصيانة
    if (me.maintenance) {
      const bar = document.createElement('div');
      bar.className = 'maint-bar'; bar.id = 'maint-bar';
      document.body.prepend(bar);
      const paint = () => { bar.innerHTML = `${icon('alert')} <span>${esc(t('mt.banner'))}</span>`; };
      paint(); document.addEventListener('noor:lang', paint);
    }
  } catch {}
  setLang(state.lang);
})();

})();
