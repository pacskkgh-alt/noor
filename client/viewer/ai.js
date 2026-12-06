/* تجهيز الدراسة للتحليل الذكي داخل المتصفح:
 * من كل سلسلة مقاطع موزّعة على طولها بنوافذ تباين مناسبة + هندسة الفحص الحقيقية
 * (الاتجاه، السماكة، المسافة بين المقاطع، حجم البكسل، مجال الرؤية، التغطية).
 * لا يُرسل أي اسم أو هوية: فقط العمر والجنس من بيانات المريض. */
import { imageLoader, metaData } from '@cornerstonejs/core';

// نوافذ التباين لـ CT بوحدة HU: [المركز، العرض]
const WIN = {
  brain: [40, 80], stroke: [35, 40], subdural: [75, 215], bone: [500, 2000],
  lung: [-600, 1500], mediastinum: [40, 400], soft: [50, 400], liver: [60, 160],
};
const first = v => (Array.isArray(v) ? v[0] : v);
const num = v => (Number.isFinite(+first(v)) ? +first(v) : null);

function orientationOf(plane) {
  const r = plane?.rowCosines, c = plane?.columnCosines;
  if (!r || !c || r.length < 3) return 'unknown';
  const n = [r[1] * c[2] - r[2] * c[1], r[2] * c[0] - r[0] * c[2], r[0] * c[1] - r[1] * c[0]].map(Math.abs);
  const m = Math.max(...n);
  return m === n[2] ? 'axial' : m === n[1] ? 'coronal' : 'sagittal';
}

// نوافذ CT حسب المنطقة: الرأس (دماغ + عظم)، الصدر (رئة + منصف)، غيرها (أنسجة + عظم)
function ctWindows(desc) {
  const d = (desc || '').toLowerCase();
  if (/head|brain|skull|cranial|رأس|دماغ/.test(d)) return ['brain', 'bone'];
  if (/chest|thorax|lung|pulmo|صدر|رئة/.test(d)) return ['lung', 'mediastinum'];
  if (/abd|liver|pelvis|kub|بطن|حوض/.test(d)) return ['soft', 'bone'];
  if (/spine|neck|cervical|lumbar|thoracic spine|عمود|رقبة/.test(d)) return ['bone', 'soft'];
  return ['soft', 'bone'];
}

const pickIndices = (n, k) => {
  if (k >= n) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / Math.max(1, k - 1)));
};

// تحويل الصورة إلى JPEG بنافذة تباين محددة (أو تلقائية لغير CT)
function renderJpeg(image, win, maxSide = 512) {
  const w = image.columns, h = image.rows;
  const px = image.getPixelData();
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const src = document.createElement('canvas');
  src.width = w; src.height = h;
  const ctx = src.getContext('2d');
  const out = ctx.createImageData(w, h);
  if (image.color) {
    const step = px.length / (w * h);
    for (let i = 0, j = 0; i < w * h; i++, j += step) {
      out.data[i * 4] = px[j]; out.data[i * 4 + 1] = px[j + 1]; out.data[i * 4 + 2] = px[j + 2]; out.data[i * 4 + 3] = 255;
    }
  } else {
    const slope = image.slope ?? 1, intercept = image.intercept ?? 0;
    let lo, hi;
    if (win) { lo = win[0] - win[1] / 2; hi = win[0] + win[1] / 2; }
    else {
      // تلقائي: من 1% إلى 99% من القيم (MRI والأشعة العادية)
      const sample = [];
      for (let i = 0; i < px.length; i += Math.max(1, Math.floor(px.length / 20000))) sample.push(px[i] * slope + intercept);
      sample.sort((a, b) => a - b);
      lo = sample[Math.floor(sample.length * 0.01)]; hi = sample[Math.floor(sample.length * 0.99)];
      if (hi <= lo) hi = lo + 1;
    }
    const invert = image.photometricInterpretation === 'MONOCHROME1';
    for (let i = 0; i < w * h; i++) {
      let v = ((px[i] * slope + intercept - lo) / (hi - lo)) * 255;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      if (invert) v = 255 - v;
      out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  const dst = document.createElement('canvas');
  dst.width = Math.round(w * scale); dst.height = Math.round(h * scale);
  dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height);
  return dst.toDataURL('image/jpeg', 0.85).split(',')[1];
}

/**
 * @param series [{ title, imageIds }]  (سلاسل الدراسة الحالية فقط)
 * @returns { patient: {age, sex}, study: {...}, series: [{ index, title, geometry, images: [{ slice, z, window, data }] }] }
 */
export async function buildAiPayload(series, { maxImages = 90, perSeries = 16, onProgress } = {}) {
  // توزيع الصور على السلاسل: سلسلة المقطع الواحد صورة واحدة، والباقي بالتساوي حتى الحد الأقصى
  const plans = series.map(s => ({ s, n: s.imageIds.length }));
  const multi = plans.filter(p => p.n > 1).length || 1;
  const single = plans.length - plans.filter(p => p.n > 1).length;
  const per = Math.max(4, Math.min(perSeries, Math.floor((maxImages - single) / multi / 2) * 2));
  const out = { patient: {}, study: {}, series: [] };
  let done = 0;
  const total = plans.reduce((a, p) => a + Math.min(p.n, p.n > 1 ? per : 1), 0);

  for (let si = 0; si < plans.length; si++) {
    const { s, n } = plans[si];
    const ids = s.imageIds;
    await imageLoader.loadAndCacheImage(ids[0]);
    const lastId = ids[n - 1];
    if (n > 1) await imageLoader.loadAndCacheImage(lastId);
    const plane0 = metaData.get('imagePlaneModule', ids[0]) || {};
    const planeN = metaData.get('imagePlaneModule', lastId) || {};
    const gs = metaData.get('generalSeriesModule', ids[0]) || {};
    const pix = metaData.get('imagePixelModule', ids[0]) || {};
    if (si === 0) {
      const pt = metaData.get('patientStudyModule', ids[0]) || {};
      const pm = metaData.get('patientModule', ids[0]) || {};
      const st = metaData.get('generalStudyModule', ids[0]) || {};
      out.patient = { age: pt.patientAge || null, sex: pm.patientSex || pt.patientSex || null };
      out.study = { description: st.studyDescription || null, date: st.studyDate || null };
    }
    const modality = gs.modality || 'OT';
    const p0 = plane0.imagePositionPatient, pN = planeN.imagePositionPatient;
    const orientation = orientationOf(plane0);
    const axis = orientation === 'axial' ? 2 : orientation === 'coronal' ? 1 : 0;
    const coverage = p0 && pN ? Math.abs(pN[axis] - p0[axis]) : null;
    const spacingBetween = coverage != null && n > 1 ? coverage / (n - 1) : null;
    const desc = [s.title, gs.seriesDescription, gs.bodyPartExamined].filter(Boolean).join(' ');
    const geometry = {
      modality, orientation, description: gs.seriesDescription || s.title || null, bodyPart: gs.bodyPartExamined || null,
      slices: n, rows: pix.rows || null, columns: pix.columns || null,
      pixelSpacingMm: plane0.rowPixelSpacing && !plane0.usingDefaultValues ? [+plane0.rowPixelSpacing, +plane0.columnPixelSpacing] : null,
      sliceThicknessMm: num(plane0.sliceThickness),
      spacingBetweenSlicesMm: spacingBetween != null ? +spacingBetween.toFixed(2) : null,
      coverageMm: coverage != null ? +coverage.toFixed(1) : null,
      fieldOfViewMm: plane0.columnPixelSpacing && pix.columns && !plane0.usingDefaultValues ? [+(pix.columns * plane0.columnPixelSpacing).toFixed(0), +(pix.rows * plane0.rowPixelSpacing).toFixed(0)] : null,
    };
    const windows = modality === 'CT' ? ctWindows(desc) : [null];
    const k = n > 1 ? Math.min(n, per) : 1;
    const images = [];
    // في CT نبدّل النافذتين بين المقاطع (كل مقطع بنافذة) لتغطية الطول كاملاً ضمن الحد
    const chosen = pickIndices(n, k);
    for (let j = 0; j < chosen.length; j++) {
      const i = chosen[j];
      const img = await imageLoader.loadAndCacheImage(ids[i]);
      const winName = windows[j % windows.length];
      const plane = metaData.get('imagePlaneModule', ids[i]) || {};
      images.push({
        slice: i + 1,
        z: plane.imagePositionPatient ? +(+plane.imagePositionPatient[axis]).toFixed(1) : null,
        window: winName || 'auto',
        data: renderJpeg(img, winName ? WIN[winName] : null),
      });
      onProgress?.(++done, total);
    }
    out.series.push({ index: si, title: s.title, geometry, images });
  }
  return out;
}
