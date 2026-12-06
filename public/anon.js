/* إخفاء هوية المريض من ملفات الأشعة (DICOM) داخل المتصفح قبل الرفع.
 * يمسح قيم الحقول المعرِّفة في مكانها (بمسافات بنفس الطول) فلا تتغير بنية الملف ولا بيانات الصورة.
 * يبقى: العمر، والجنس، وتاريخ الفحص، ونوع الجهاز، والمنشأة، والمعرّفات التقنية (UIDs) اللازمة لتجميع الدراسة.
 * يُعرض على window.NoorAnon */
(function () {
  // [group, element] للحقول التي تُمسح
  const TAGS = [
    [0x0010, 0x0010], // اسم المريض
    [0x0010, 0x0020], // رقم المريض
    [0x0010, 0x0021], // جهة إصدار رقم المريض
    [0x0010, 0x0030], // تاريخ الميلاد
    [0x0010, 0x0032], // وقت الميلاد
    [0x0010, 0x1000], // أرقام أخرى للمريض
    [0x0010, 0x1001], // أسماء أخرى للمريض
    [0x0010, 0x1005], // اسم الميلاد
    [0x0010, 0x1040], // العنوان
    [0x0010, 0x1060], // اسم الأم
    [0x0010, 0x2154], // الهاتف
    [0x0010, 0x2155], // الهاتف (اتصالات)
    [0x0010, 0x4000], // ملاحظات عن المريض
    [0x0008, 0x0050], // رقم الطلب (Accession)
    [0x0008, 0x0090], // الطبيب المحيل
    [0x0008, 0x0092], // عنوان الطبيب المحيل
    [0x0008, 0x0094], // هاتف الطبيب المحيل
    [0x0008, 0x1048], // أطباء السجل
    [0x0008, 0x1050], // الطبيب المنفّذ
    [0x0008, 0x1060], // الطبيب القارئ
    [0x0008, 0x1070], // فني الجهاز
    [0x0032, 0x1032], // الطبيب الطالب
    [0x0038, 0x0010], // رقم الدخول
    [0x0040, 0xA123], // اسم الشخص (في التقارير المنظمة)
  ];
  const KEY = new Set(TAGS.map(([g, e]) => (g << 16) | e));
  const TEXT_VR = new Set(['PN', 'LO', 'SH', 'DA', 'TM', 'DT', 'LT', 'ST', 'UT', 'CS', 'AS', 'UC']);
  const LONG_VR = new Set(['OB', 'OW', 'OF', 'OD', 'OL', 'OV', 'SQ', 'UC', 'UN', 'UR', 'UT', 'SV', 'UV']);
  const UNDEF = 0xFFFFFFFF;
  const HEAD = 256 * 1024; // نقرأ أول 256KB؛ الحقول المعرِّفة تسبق بيانات الصورة دائماً

  class Need extends Error {} // نحتاج قراءة الملف كاملاً

  function isVr(a, b) { return a >= 65 && a <= 90 && b >= 65 && b <= 90; }

  // يمرّ على عناصر مجموعة بيانات ويمسح الحقول المطلوبة؛ يرجع موضع النهاية
  function walk(u8, dv, pos, end, explicit, ctx, inItem) {
    while (pos + 8 <= end) {
      const group = dv.getUint16(pos, true), elem = dv.getUint16(pos + 2, true);
      const tag = (group << 16) | elem;
      if (group === 0xFFFE) {
        // نهاية عنصر/سلسلة بطول غير محدد
        if (elem === 0xE00D || elem === 0xE0DD) return pos + 8;
      }
      if (tag === 0x7FE00010 && !inItem) { ctx.pixelAt = pos; return pos; } // بيانات الصورة: توقف
      let vr = null, len, hdr;
      if (explicit && isVr(u8[pos + 4], u8[pos + 5])) {
        vr = String.fromCharCode(u8[pos + 4], u8[pos + 5]);
        if (LONG_VR.has(vr)) { if (pos + 12 > end) throw new Need(); len = dv.getUint32(pos + 8, true); hdr = 12; }
        else { len = dv.getUint16(pos + 6, true); hdr = 8; }
      } else { len = dv.getUint32(pos + 4, true); hdr = 8; }
      const start = pos + hdr;
      if (vr === 'SQ' || (len === UNDEF && tag !== 0x7FE00010)) {
        pos = walkSequence(u8, dv, start, len === UNDEF ? null : start + len, end, explicit, ctx);
        continue;
      }
      if (len === UNDEF) throw new Error('unsupported'); // بيانات صورة مضغوطة داخل عنصر (نادر)
      if (start + len > end) throw new Need();
      if (KEY.has(tag) && len > 0 && (vr === null || TEXT_VR.has(vr))) {
        for (let i = start; i < start + len; i++) u8[i] = 0x20;
        ctx.cleared++;
      }
      if (tag === 0x00280301 && len >= 3) { // Burned In Annotation
        const v = String.fromCharCode(...u8.subarray(start, start + len)).trim().toUpperCase();
        if (v === 'YES') ctx.burnedIn = true;
      }
      if (tag === 0x00080060 && len >= 2) ctx.modality = String.fromCharCode(...u8.subarray(start, start + len)).trim().toUpperCase();
      if (tag === 0x00080008 && len > 0) ctx.imageType = String.fromCharCode(...u8.subarray(start, start + len)).toUpperCase();
      pos = start + len;
    }
    if (pos < end) throw new Need();
    return pos;
  }

  function walkSequence(u8, dv, pos, seqEnd, end, explicit, ctx) {
    const limit = seqEnd ?? end;
    while (pos + 8 <= limit) {
      const group = dv.getUint16(pos, true), elem = dv.getUint16(pos + 2, true);
      const len = dv.getUint32(pos + 4, true);
      if (group !== 0xFFFE) throw new Error('bad_sequence');
      if (elem === 0xE0DD) return pos + 8; // نهاية السلسلة
      if (elem !== 0xE000) throw new Error('bad_sequence');
      const s = pos + 8;
      if (len === UNDEF) pos = walk(u8, dv, s, end, explicit, ctx, true);
      else { if (s + len > end) throw new Need(); walk(u8, dv, s, s + len, explicit, ctx, true); pos = s + len; }
    }
    if (seqEnd != null && pos === seqEnd) return pos;
    throw new Need();
  }

  function readMeta(u8, dv) {
    // ملف DICOM قياسي: 128 بايت + "DICM" ثم مجموعة 0002 بترميز صريح
    let pos = 132, ts = null;
    while (pos + 8 <= u8.length && dv.getUint16(pos, true) === 0x0002) {
      const elem = dv.getUint16(pos + 2, true);
      const vr = String.fromCharCode(u8[pos + 4], u8[pos + 5]);
      let len, hdr;
      if (LONG_VR.has(vr)) { len = dv.getUint32(pos + 8, true); hdr = 12; } else { len = dv.getUint16(pos + 6, true); hdr = 8; }
      if (elem === 0x0010) ts = String.fromCharCode(...u8.subarray(pos + hdr, pos + hdr + len)).replace(/[\0 ]+$/, '');
      pos += hdr + len;
    }
    return { pos, ts };
  }

  function process(buf, complete) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let pos = 0, explicit;
    const hasPreamble = u8.length > 132 && u8[128] === 68 && u8[129] === 73 && u8[130] === 67 && u8[131] === 77;
    if (hasPreamble) {
      const m = readMeta(u8, dv);
      pos = m.pos;
      if (m.ts === '1.2.840.10008.1.2.2' || m.ts === '1.2.840.10008.1.2.1.99') throw new Error('unsupported'); // Big endian / مضغوط
      explicit = m.ts !== '1.2.840.10008.1.2';
    } else explicit = isVr(u8[4], u8[5]);
    const ctx = { cleared: 0, burnedIn: false, modality: '', imageType: '', pixelAt: null };
    try { walk(u8, dv, pos, u8.length, explicit, ctx, false); }
    catch (e) { if (e instanceof Need && complete) { if (ctx.pixelAt == null) throw new Error('truncated'); } else throw e; }
    return { u8, ctx };
  }

  // يرجع { file, cleared, burnedIn } أو يرمي خطأ إن تعذّر (فلا يُرفع الملف إلا بموافقة)
  async function anonymizeFile(file) {
    let headLen = Math.min(file.size, HEAD), res;
    for (;;) {
      const buf = await file.slice(0, headLen).arrayBuffer();
      try { res = process(buf, headLen >= file.size); break; }
      catch (e) {
        if (e instanceof Need && headLen < file.size) { headLen = file.size; continue; }
        throw e;
      }
    }
    const { u8, ctx } = res;
    // صور قد تحمل الاسم مكتوباً داخل الصورة نفسها: شاشات محفوظة والموجات الصوتية
    const burnedIn = ctx.burnedIn || ['US', 'SC', 'OT', 'XC', 'ES'].includes(ctx.modality) || /SECONDARY|SCREEN/.test(ctx.imageType);
    const parts = headLen < file.size ? [u8, file.slice(headLen)] : [u8];
    const out = new File(parts, file.name, { type: file.type || 'application/dicom', lastModified: file.lastModified });
    return { file: out, cleared: ctx.cleared, burnedIn };
  }

  window.NoorAnon = { anonymizeFile, TAGS };
})();
