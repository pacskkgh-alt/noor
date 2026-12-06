/* فتح قرص أشعة (أو ملفات) داخل المتصفح بدون رفع: قراءة ترويسة كل ملف وتجميعه في سلاسل مرتبة.
 * الصور تبقى في جهاز المستخدم وتُقرأ عبر روابط blob محلية. */
import dicomParser from 'dicom-parser';
import { loadNifti } from './nifti.js';

const HEAD = 512 * 1024;
const urls = [];

async function readHeader(file) {
  for (const len of [Math.min(file.size, HEAD), file.size]) {
    const buf = new Uint8Array(await file.slice(0, len).arrayBuffer());
    try { return dicomParser.parseDicom(buf, { untilTag: 'x7fe00010' }); }
    catch (e) { if (len >= file.size) throw e; }
  }
  return null;
}

const isNifti = f => /\.nii(\.gz)?$/i.test(f.name || '');

/**
 * @param files File[]
 * @returns { series: [...], skipped: n, studies: n }
 */
export async function localSeries(files, { onProgress } = {}) {
  disposeLocal();
  const groups = new Map(), series = [];
  let skipped = 0, done = 0;
  for (const f of files) {
    onProgress?.(++done, files.length);
    if ((f.name || '').toUpperCase() === 'DICOMDIR') continue;
    if (isNifti(f)) {
      try { series.push({ ...(await loadNifti(f, { name: f.name.replace(/\.nii(\.gz)?$/i, '') })), group: 'NIfTI' }); }
      catch (e) { console.warn('nifti', f.name, e.message); skipped++; }
      continue;
    }
    let ds = null;
    try { ds = await readHeader(f); } catch { ds = null; }
    if (!ds || !ds.elements.x7fe00010 && !ds.string('x00280010')) { skipped++; continue; }
    const s = k => (ds.string(k) || '').trim();
    const seriesUid = s('x0020000e') || 'nouid-' + f.name;
    const pos = (s('x00200032') || '').split('\\').map(Number);
    const ori = (s('x00200037') || '').split('\\').map(Number);
    let z = null;
    if (pos.length === 3 && ori.length === 6 && ori.every(Number.isFinite)) {
      const n = [ori[1] * ori[5] - ori[2] * ori[4], ori[2] * ori[3] - ori[0] * ori[5], ori[0] * ori[4] - ori[1] * ori[3]];
      z = pos[0] * n[0] + pos[1] * n[1] + pos[2] * n[2];
    }
    if (!groups.has(seriesUid)) {
      groups.set(seriesUid, {
        uid: seriesUid, studyUid: s('x0020000d'), items: [],
        title: s('x0008103e') || [s('x00080060'), s('x00200011') ? '#' + s('x00200011') : ''].filter(Boolean).join(' ') || f.name,
        modality: s('x00080060'), number: +s('x00200011') || 0,
        study: [s('x00081030'), s('x00080020').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')].filter(Boolean).join(' — '),
        studyDate: s('x00080020'), patientName: s('x00100010').replace(/\^/g, ' ').trim(),
      });
    }
    groups.get(seriesUid).items.push({ f, inst: +s('x00200013') || 0, z, frames: parseInt(s('x00280008') || '1', 10) || 1 });
  }
  for (const g of groups.values()) {
    const multi = g.items.filter(x => x.frames > 1);
    const singles = g.items.filter(x => x.frames <= 1);
    // صور متعددة الإطارات (موجات صوتية، أنجيو): كل ملف سلسلة مستقلة
    multi.forEach((x, i) => {
      const u = URL.createObjectURL(x.f); urls.push(u);
      series.push({
        id: g.uid + ':m' + i, title: g.title, modality: g.modality, sliceCount: 1, frames: x.frames, group: g.study,
        imageIds: Array.from({ length: x.frames }, (_, k) => `wadouri:${u}?frame=${k + 1}`), _n: g.number, _date: g.studyDate,
      });
    });
    if (!singles.length) continue;
    const useZ = singles.every(x => x.z != null) && new Set(singles.map(x => x.z)).size === singles.length;
    singles.sort((a, b) => (useZ ? a.z - b.z : a.inst - b.inst) || a.inst - b.inst);
    const ids = singles.map(x => { const u = URL.createObjectURL(x.f); urls.push(u); return 'wadouri:' + u; });
    series.push({ id: g.uid, title: g.title, modality: g.modality, sliceCount: ids.length, frames: 1, group: g.study, imageIds: ids, _n: g.number, _date: g.studyDate });
  }
  // الأحدث أولاً ثم رقم السلسلة
  series.sort((a, b) => String(b._date || '').localeCompare(String(a._date || '')) || (a._n || 0) - (b._n || 0));
  const studies = new Set([...groups.values()].map(g => g.studyUid)).size;
  const patient = [...groups.values()].map(g => g.patientName).find(Boolean) || '';
  return { series, skipped, studies, patient };
}

export function disposeLocal() {
  urls.splice(0).forEach(u => URL.revokeObjectURL(u));
}
