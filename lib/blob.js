// تخزين الملفات في Cloudflare R2 (عند التشغيل على Cloudflare).
// الحاوية تكلّم R2 عبر عنوان داخلي (NOOR_R2_URL) يوجّهه الـ Worker إلى R2 مباشرة، فلا حاجة لمفاتيح داخل الحاوية.
// على الخادم العادي (Render أو جهاز التطوير) لا يعمل هذا الملف وتبقى الملفات على القرص.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const BASE = (process.env.NOOR_STORAGE === 'r2' && process.env.NOOR_R2_URL || '').replace(/\/$/, '');
const enabled = !!BASE;
const keyOf = name => 'uploads/' + encodeURIComponent(name);

async function req(method, key, { body, headers, timeoutMs = 120000 } = {}) {
  const res = await fetch(`${BASE}/${key}`, { method, body, headers, duplex: body ? 'half' : undefined, signal: AbortSignal.timeout(timeoutMs) });
  return res;
}

// رفع ملف من القرص المؤقت إلى R2 (مع إعادة المحاولة)
async function putFile(localPath, key) {
  const size = fs.statSync(localPath).size;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await req('PUT', key, { body: Readable.toWeb(fs.createReadStream(localPath)), headers: { 'content-length': String(size) }, timeoutMs: 600000 });
      if (res.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
  }
  return false;
}
async function putBuffer(key, buf) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { const res = await req('PUT', key, { body: buf, headers: { 'content-length': String(buf.length) } }); if (res.ok) return true; } catch {}
    await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
  }
  return false;
}
async function getBuffer(key) {
  const res = await req('GET', key);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('r2 get ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}
async function remove(key) {
  try { await req('DELETE', key); } catch {}
}

// يرسل ملفاً للمتصفح: من القرص إن وُجد، وإلا من R2 مع دعم Range (للفيديو وPDF)
async function pipeTo(res, name, reqHeaders) {
  const headers = {};
  if (reqHeaders.range) headers.range = reqHeaders.range;
  const r = await req('GET', keyOf(name), { headers, timeoutMs: 600000 });
  if (r.status === 404) return false;
  res.status(r.status === 206 ? 206 : 200);
  for (const h of ['content-length', 'content-range', 'etag']) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
  res.setHeader('Accept-Ranges', 'bytes');
  if (!r.body) { res.end(); return true; }
  const stream = Readable.fromWeb(r.body);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
  return true;
}

// يقرأ ملفاً كاملاً (لملف ZIP مثلاً): من القرص أو من R2
async function readUpload(uploadsDir, name) {
  const p = path.join(uploadsDir, name);
  try { return await fs.promises.readFile(p); } catch {}
  return enabled ? getBuffer(keyOf(name)) : null;
}

// مزامنة الملفات الجديدة: كل ملف مرفوع ومسجّل في قاعدة البيانات يُنسخ إلى R2 ثم يُحذف من القرص المؤقت
function startSweeper(uploadsDir, referencedNames) {
  if (!enabled) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const refs = referencedNames();
      const now = Date.now();
      for (const name of fs.readdirSync(uploadsDir)) {
        const p = path.join(uploadsDir, name);
        let st; try { st = fs.statSync(p); } catch { continue; }
        if (!st.isFile() || now - st.mtimeMs < 15000) continue; // ما زال قيد المعالجة
        if (refs.has(name)) {
          if (await putFile(p, keyOf(name))) fs.unlinkSync(p);
        } else if (now - st.mtimeMs > 3600e3) {
          fs.unlinkSync(p); // ملف مؤقت لم يُستخدم (رفع فاشل مثلاً)
        }
      }
    } catch (e) { console.error('r2 sweeper', e.message); }
    busy = false;
  };
  setInterval(tick, 20000).unref();
  return tick;
}

module.exports = { enabled, keyOf, putFile, putBuffer, getBuffer, remove, pipeTo, readUpload, startSweeper, BASE };
