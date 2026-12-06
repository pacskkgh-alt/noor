// معالجة الوسائط: التعرف على نوع الملف، قراءة بيانات DICOM، ضغط الصور والفيديو، وإنشاء ملفات ZIP
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const sharp = require('sharp');
const dicomParser = require('dicom-parser');

// ذاكرة الخادم: على الخوادم الصغيرة (مثل 512MB في Render) نوقف ضغط الفيديو لأن ffmpeg يستهلك ذاكرة كبيرة
function memoryLimit() {
  for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try { const v = fs.readFileSync(f, 'utf8').trim(); if (/^\d+$/.test(v) && +v < 1e15) return +v; } catch {}
  }
  return require('os').totalmem();
}
const MEM_LIMIT = memoryLimit();
const LOW_MEMORY = process.env.NOOR_VIDEO_COMPRESSION !== '1' && MEM_LIMIT < 1.5 * 1024 ** 3;
// sharp: بلا ذاكرة مؤقتة وصورة واحدة في كل مرة
sharp.cache(false);
sharp.concurrency(1);
let ffmpegPath = null;
try { ffmpegPath = require('ffmpeg-static'); if (!fs.existsSync(ffmpegPath)) ffmpegPath = null; } catch {}
if (LOW_MEMORY) ffmpegPath = null;
console.log(`ذاكرة الخادم: ${Math.round(MEM_LIMIT / 1048576)} MB — ضغط الفيديو ${ffmpegPath ? 'مفعّل' : 'متوقف'}`);

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const VIDEO_EXT = ['.mp4', '.webm', '.mov', '.m4v'];
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.pdf': 'application/pdf', '.dcm': 'application/dicom', '.nii': 'application/octet-stream', '.gz': 'application/gzip',
};

function hasDicomMagic(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(4);
    const n = fs.readSync(fd, b, 0, 4, 128);
    fs.closeSync(fd);
    return n === 4 && b.toString('latin1') === 'DICM';
  } catch { return false; }
}

// ملفات بعض الأقراص القديمة تبدأ مباشرة ببيانات DICOM بلا مقدمة ولا "DICM" (المجموعة 0008 أولاً)
function looksLikeRawDicom(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(8);
    const n = fs.readSync(fd, b, 0, 8, 0);
    fs.closeSync(fd);
    return n === 8 && b.readUInt16LE(0) === 0x0008 && b.readUInt16LE(2) < 0x0100;
  } catch { return false; }
}

function startsWith(filePath, sig) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(sig.length);
    const n = fs.readSync(fd, b, 0, sig.length, 0);
    fs.closeSync(fd);
    return n === sig.length && b.toString('latin1') === sig;
  } catch { return false; }
}

// يحدد نوع الملف من محتواه أولاً ثم من امتداده:
// بعض أقراص المستشفيات تسمّي صور الأشعة بامتدادات مضللة (مثل HELPRU.PDF)
// NIfTI: ترويسة بحجم 348 (NIfTI-1) أو 540 (NIfTI-2)، أو ملف مضغوط gzip باسم .nii.gz
function looksLikeNifti(filePath, name) {
  const n = name.toLowerCase();
  if (n.endsWith('.nii.gz')) return startsWith(filePath, '\x1f\x8b');
  if (!n.endsWith('.nii')) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(4);
    const r = fs.readSync(fd, b, 0, 4, 0);
    fs.closeSync(fd);
    return r === 4 && [348, 540].some(v => b.readInt32LE(0) === v || b.readInt32BE(0) === v);
  } catch { return false; }
}

function detectKind(filePath, name) {
  if (path.basename(name).toUpperCase() === 'DICOMDIR') return null;
  if (looksLikeNifti(filePath, name)) return 'nifti';
  if (hasDicomMagic(filePath)) return 'dicom';
  const ext = path.extname(name).toLowerCase();
  if (ext === '.pdf') return startsWith(filePath, '%PDF') ? 'pdf' : (looksLikeRawDicom(filePath) ? 'dicom' : null);
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (['.dcm', '.dicom'].includes(ext)) return 'dicom';
  if (looksLikeRawDicom(filePath)) return 'dicom';
  return null;
}

// يحوّل ملفاً بلا ترويسة إلى ملف DICOM قياسي (Part 10) حتى يقرأه العارض
function wrapPart10(filePath, bytes, ds, ts) {
  const str = (v, pad) => { let b = Buffer.from(v || '', 'latin1'); if (b.length % 2) b = Buffer.concat([b, Buffer.from(pad)]); return b; };
  const el = (e, vr, val) => {
    const long = vr === 'OB';
    const h = Buffer.alloc(long ? 12 : 8);
    h.writeUInt16LE(2, 0); h.writeUInt16LE(e, 2); h.write(vr, 4, 'latin1');
    if (long) h.writeUInt32LE(val.length, 8); else h.writeUInt16LE(val.length, 6);
    return Buffer.concat([h, val]);
  };
  const body = Buffer.concat([
    el(1, 'OB', Buffer.from([0, 1])),
    el(2, 'UI', str(ds.string('x00080016') || '1.2.840.10008.5.1.4.1.1.7', '\0')),
    el(3, 'UI', str(ds.string('x00080018') || '1.2.826.0.1.3680043.10.999.' + Date.now(), '\0')),
    el(0x10, 'UI', str(ts, '\0')),
  ]);
  const len = Buffer.alloc(4); len.writeUInt32LE(body.length);
  const group = Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from('UL', 'latin1'), Buffer.from([4, 0]), len]);
  fs.writeFileSync(filePath, Buffer.concat([Buffer.alloc(128), Buffer.from('DICM', 'latin1'), group, body, bytes]));
}

// يقرأ بيانات التجميع والترتيب من ملف DICOM (يرجع null إذا لم يكن صورة)
function readDicomMeta(filePath) {
  try {
    const bytes = fs.readFileSync(filePath);
    const u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
    let ds;
    try { ds = dicomParser.parseDicom(u8); }
    catch {
      if (!looksLikeRawDicom(filePath)) return null;
      // بلا ترويسة: نحدد إن كانت صيغة القيم صريحة (حرفان بعد الوسم) أو ضمنية
      const explicit = /^[A-Z]{2}$/.test(bytes.toString('latin1', 4, 6));
      const ts = explicit ? '1.2.840.10008.1.2.1' : '1.2.840.10008.1.2';
      ds = dicomParser.parseDicom(u8, { TransferSyntaxUID: ts });
      if (!ds.elements.x7fe00010) return null;
      wrapPart10(filePath, bytes, ds, ts);
    }
    if (!ds.elements.x7fe00010) return null; // ليس صورة (مثل DICOMDIR أو تقرير منظم)
    const ipp = (ds.string('x00200032') || '').split('\\').map(Number);
    const clean = v => (v || '').replace(/\^/g, ' ').trim();
    return {
      studyUID: ds.string('x0020000d') || '',
      seriesUID: ds.string('x0020000e') || 'series',
      sopUID: ds.string('x00080018') || '',
      seriesNumber: parseInt(ds.string('x00200011') || '', 10),
      seriesDescription: clean(ds.string('x0008103e')),
      studyDescription: clean(ds.string('x00081030')),
      bodyPart: clean(ds.string('x00180015')),
      institution: clean(ds.string('x00080080')),
      modality: (ds.string('x00080060') || '').trim(),
      studyDate: ds.string('x00080020') || '',
      frames: parseInt(ds.string('x00280008') || '1', 10) || 1,
      instance: parseInt(ds.string('x00200013') || '', 10),
      position: ipp.length === 3 && ipp.every(Number.isFinite) ? ipp[2] : parseFloat(ds.string('x00201041') || 'NaN'),
    };
  } catch { return null; }
}

function sortSlices(items) {
  return items.sort((a, b) => {
    const ai = a.meta.instance, bi = b.meta.instance;
    if (Number.isFinite(ai) && Number.isFinite(bi) && ai !== bi) return ai - bi;
    const ap = a.meta.position, bp = b.meta.position;
    if (Number.isFinite(ap) && Number.isFinite(bp) && ap !== bp) return bp - ap;
    return a.name.localeCompare(b.name, 'en', { numeric: true });
  });
}

// ضغط الصورة بجودة عالية مع الحفاظ على أبعادها، ولا يُحفظ الناتج إلا إذا كان أصغر بوضوح
async function compressImage(dir, storedName, originalName) {
  const input = path.join(dir, storedName);
  const ext = path.extname(storedName).toLowerCase();
  const originalSize = fs.statSync(input).size;
  if (ext === '.gif') return null;
  const base = () => sharp(input, { failOn: 'none' }).rotate();
  const candidates = [];
  if (ext === '.jpg' || ext === '.jpeg') {
    candidates.push({ ext, buf: await base().jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer() });
  } else if (ext === '.png') {
    candidates.push({ ext, buf: await base().png({ compressionLevel: 9, effort: 10 }).toBuffer() });
    candidates.push({ ext: '.webp', buf: await base().webp({ nearLossless: true, quality: 80, effort: 5 }).toBuffer() });
  } else if (ext === '.webp') {
    candidates.push({ ext, buf: await base().webp({ quality: 90, effort: 5 }).toBuffer() });
  }
  const best = candidates.sort((a, b) => a.buf.length - b.buf.length)[0];
  if (!best || best.buf.length > originalSize * 0.95) return null;
  const newName = crypto.randomBytes(16).toString('hex') + best.ext;
  fs.writeFileSync(path.join(dir, newName), best.buf);
  fs.unlinkSync(input);
  return {
    storedName: newName, size: best.buf.length, originalSize, mime: MIME[best.ext],
    originalName: best.ext === ext ? originalName : originalName.replace(/\.[^.]+$/, '') + best.ext,
  };
}

// ضغط الفيديو بصيغة H.264 مع الحفاظ على الدقة الأصلية
function compressVideo(dir, storedName) {
  return new Promise(resolve => {
    if (!ffmpegPath) return resolve(null);
    const input = path.join(dir, storedName);
    const originalSize = fs.statSync(input).size;
    const outName = crypto.randomBytes(16).toString('hex') + '.mp4';
    const output = path.join(dir, outName);
    const p = spawn(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-threads', '1', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; if (err.length > 4000) err = err.slice(-4000); });
    const timer = setTimeout(() => p.kill('SIGKILL'), 60 * 60 * 1000);
    p.on('close', code => {
      clearTimeout(timer);
      const ok = code === 0 && fs.existsSync(output);
      const size = ok ? fs.statSync(output).size : 0;
      if (!ok || size > originalSize * 0.95) {
        if (!ok) console.error('ffmpeg failed:', err.trim().slice(-500));
        try { fs.unlinkSync(output); } catch {}
        return resolve(null);
      }
      resolve({ storedName: outName, size, originalSize, mime: 'video/mp4' });
    });
  });
}

// ---- ZIP بدون ضغط (لتحميل دراسة أشعة كاملة) ----
const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
// ملف ZIP بدون ضغط يُرسل ملفاً ملفاً مع انتظار المتصفح (backpressure)، فلا تُحمَّل الدراسة كاملة في الذاكرة
async function sendZip(res, entries, zipName) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  const write = buf => (res.write(buf) ? null : new Promise(r => { res.once('drain', r); res.once('close', r); }));
  const central = [];
  let offset = 0, count = 0;
  for (const e of entries) {
    if (res.destroyed || res.writableEnded) return; // أغلق المستخدم التحميل
    let data;
    try { data = e.read ? await e.read() : await fs.promises.readFile(e.path); } catch { continue; }
    if (!data) continue;
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10); c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + data.length;
    count++;
    const p = write(Buffer.concat([h, name, data]));
    if (p) await p;
  }
  if (res.destroyed) return;
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  res.end(Buffer.concat([cd, end]));
}

module.exports = { hasDicomMagic, looksLikeRawDicom, detectKind, readDicomMeta, sortSlices, compressImage, compressVideo, sendZip, MIME, hasFfmpeg: !!ffmpegPath };
