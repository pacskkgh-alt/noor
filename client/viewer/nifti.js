/* قراءة ملفات NIfTI (.nii و .nii.gz) داخل المتصفح وتحويل كل مقطع إلى صورة يفهمها العارض
 * (Cornerstone)، مع الهندسة الحقيقية من مصفوفة الملف، فتعمل المقاطع وإعادة البناء الثلاثية والعرض ثلاثي الأبعاد.
 * المعرّف: nifti:<key>/<k> */
import { imageLoader, metaData, utilities as csUtils } from '@cornerstonejs/core';

const volumes = new Map(); // key -> { header, slices: TypedArray[] , meta }
let seq = 0, registered = false;

async function gunzipIfNeeded(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === 'undefined') throw new Error('nifti_gzip_unsupported');
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function parseHeader(buf) {
  let dv = new DataView(buf), le = true;
  let size = dv.getInt32(0, true);
  if (size !== 348 && size !== 540) { le = false; size = dv.getInt32(0, false); }
  if (size === 540) return parseHeader2(dv, le);
  if (size !== 348) throw new Error('not_nifti');
  const i16 = o => dv.getInt16(o, le), f32 = o => dv.getFloat32(o, le);
  const dim = Array.from({ length: 8 }, (_, i) => i16(40 + i * 2));
  const pixdim = Array.from({ length: 8 }, (_, i) => f32(76 + i * 4));
  return {
    le, dim, pixdim, datatype: i16(70), voxOffset: Math.max(352, f32(108)),
    slope: f32(112), inter: f32(116), qformCode: i16(252), sformCode: i16(254),
    quatern: [f32(256), f32(260), f32(264)], qoffset: [f32(268), f32(272), f32(276)],
    srow: [0, 1, 2].map(r => [0, 1, 2, 3].map(c => f32(280 + r * 16 + c * 4))),
    description: new TextDecoder().decode(new Uint8Array(buf, 148, 80)).replace(/\0.*$/s, '').trim(),
  };
}

function parseHeader2(dv, le) {
  const i16 = o => dv.getInt16(o, le), i64 = o => Number(dv.getBigInt64(o, le)), f64 = o => dv.getFloat64(o, le);
  const dim = Array.from({ length: 8 }, (_, i) => i64(16 + i * 8));
  const pixdim = Array.from({ length: 8 }, (_, i) => f64(104 + i * 8));
  return {
    le, dim, pixdim, datatype: i16(12), voxOffset: i64(168), slope: f64(176), inter: f64(184),
    qformCode: dv.getInt32(344, le), sformCode: dv.getInt32(348, le),
    quatern: [f64(352), f64(360), f64(368)], qoffset: [f64(376), f64(384), f64(392)],
    srow: [0, 1, 2].map(r => [0, 1, 2, 3].map(c => f64(400 + r * 32 + c * 8))),
    description: '',
  };
}

// مصفوفة التحويل من فهرس البكسل إلى إحداثيات المريض (RAS في NIfTI)
function affineOf(h) {
  if (h.sformCode > 0) return h.srow;
  const [dx, dy, dz] = [h.pixdim[1] || 1, h.pixdim[2] || 1, h.pixdim[3] || 1];
  if (h.qformCode > 0) {
    const [b, c, d] = h.quatern;
    const a = Math.sqrt(Math.max(0, 1 - (b * b + c * c + d * d)));
    const qfac = h.pixdim[0] < 0 ? -1 : 1;
    const R = [
      [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
      [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
      [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - c * c - b * b],
    ];
    return R.map((row, r) => [row[0] * dx, row[1] * dy, row[2] * dz * qfac, h.qoffset[r]]);
  }
  return [[dx, 0, 0, 0], [0, dy, 0, 0], [0, 0, dz, 0]];
}

const TYPES = { 2: Uint8Array, 4: Int16Array, 8: Int32Array, 16: Float32Array, 64: Float64Array, 256: Int8Array, 512: Uint16Array, 768: Uint32Array };

function registerOnce() {
  if (registered) return;
  registered = true;
  // إن أُفرغت الذاكرة المؤقتة نعيد بناء المقطع من البيانات المحفوظة
  imageLoader.registerImageLoader('nifti', imageId => ({ promise: Promise.resolve(buildImage(imageId)) }));
  metaData.addProvider((type, imageId) => {
    if (typeof imageId !== 'string' || !imageId.startsWith('nifti:')) return undefined;
    const { vol, k } = lookup(imageId) || {};
    if (!vol) return undefined;
    const m = vol.meta;
    if (type === 'imagePlaneModule') {
      const pos = [0, 1, 2].map(r => m.origin[r] + m.dirK[r] * k);
      return {
        frameOfReferenceUID: m.frameUID, rows: m.rows, columns: m.cols,
        imageOrientationPatient: [...m.rowCos, ...m.colCos], rowCosines: m.rowCos, columnCosines: m.colCos,
        imagePositionPatient: pos, pixelSpacing: [m.rowSpacing, m.colSpacing],
        rowPixelSpacing: m.rowSpacing, columnPixelSpacing: m.colSpacing, sliceThickness: m.sliceSpacing,
      };
    }
    if (type === 'imagePixelModule') {
      return { samplesPerPixel: 1, photometricInterpretation: 'MONOCHROME2', rows: m.rows, columns: m.cols, bitsAllocated: 32, bitsStored: 32, highBit: 31, pixelRepresentation: 1 };
    }
    if (type === 'generalSeriesModule') return { modality: m.modality, seriesDescription: m.description, seriesInstanceUID: m.frameUID, seriesNumber: 1 };
    if (type === 'modalityLutModule') return { rescaleSlope: 1, rescaleIntercept: 0 };
    if (type === 'voiLutModule') return { windowCenter: [m.wc], windowWidth: [m.ww] };
    if (type === 'generalImageModule') return { instanceNumber: k + 1 };
    return undefined;
  });
}

function lookup(imageId) {
  const rest = imageId.slice(6);
  const slash = rest.lastIndexOf('/');
  const vol = volumes.get(rest.slice(0, slash));
  return vol ? { vol, k: +rest.slice(slash + 1) } : null;
}

function buildImage(imageId) {
  const { vol, k } = lookup(imageId) || {};
  if (!vol) throw new Error('nifti_missing');
  const m = vol.meta, data = vol.slices[k];
  const voxelManager = csUtils.VoxelManager.createImageVoxelManager({ height: m.rows, width: m.cols, numberOfComponents: 1, scalarData: data, id: imageId });
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < data.length; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; }
  return {
    imageId, intercept: 0, slope: 1, windowCenter: m.wc, windowWidth: m.ww, color: false, numberOfComponents: 1,
    minPixelValue: min, maxPixelValue: max, rows: m.rows, columns: m.cols, height: m.rows, width: m.cols,
    columnPixelSpacing: m.colSpacing, rowPixelSpacing: m.rowSpacing, invert: false, sizeInBytes: data.byteLength,
    getPixelData: () => voxelManager.getScalarData(), voxelManager, dataType: 'Float32Array',
    photometricInterpretation: 'MONOCHROME2', FrameOfReferenceUID: m.frameUID,
  };
}

const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };

/**
 * يقرأ ملف NIfTI ويرجع سلسلة للعارض: { id, title, modality, sliceCount, imageIds }
 * @param source File | Blob | ArrayBuffer
 */
export async function loadNifti(source, { name = '' } = {}) {
  registerOnce();
  const raw = source instanceof ArrayBuffer ? source : await source.arrayBuffer();
  const buf = await gunzipIfNeeded(raw);
  const h = parseHeader(buf);
  const T = TYPES[h.datatype];
  if (!T) throw new Error('nifti_type_unsupported');
  const [nd, nx, ny, nzRaw] = h.dim;
  const nz = nd >= 3 ? Math.max(1, nzRaw) : 1;
  if (!nx || !ny) throw new Error('not_nifti');
  const per = nx * ny, bytes = T.BYTES_PER_ELEMENT;
  const need = h.voxOffset + per * nz * bytes;
  if (buf.byteLength < need) throw new Error('nifti_truncated');
  // البيانات بترتيب الجهاز (little endian) أو نقلبها
  let src;
  if (h.le || bytes === 1) src = new T(buf.slice(h.voxOffset, need));
  else {
    const dv = new DataView(buf, h.voxOffset, per * nz * bytes);
    src = new T(per * nz);
    const get = { 2: 'getInt16', 4: 'getInt32', 8: 'getFloat64' }[bytes];
    const fn = T === Float32Array ? 'getFloat32' : T === Uint16Array ? 'getUint16' : T === Uint32Array ? 'getUint32' : get;
    for (let i = 0; i < src.length; i++) src[i] = dv[fn](i * bytes, false);
  }
  const slope = h.slope && Number.isFinite(h.slope) ? h.slope : 1, inter = Number.isFinite(h.inter) ? h.inter : 0;
  const slices = [];
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < nz; k++) {
    const s = new Float32Array(per);
    const off = k * per;
    for (let i = 0; i < per; i++) { const v = src[off + i] * slope + inter; s[i] = v; }
    slices.push(s);
  }
  // نافذة تباين أولية من 1% إلى 99% (عيّنة)
  const sample = [];
  const step = Math.max(1, Math.floor((per * nz) / 50000));
  for (let i = 0; i < per * nz; i += step) sample.push(slices[(i / per) | 0][i % per]);
  sample.sort((a, b) => a - b);
  lo = sample[Math.floor(sample.length * 0.01)] ?? 0; hi = sample[Math.floor(sample.length * 0.99)] ?? 1;
  if (!(hi > lo)) hi = lo + 1;

  // NIfTI بإحداثيات RAS، و DICOM بإحداثيات LPS: نعكس x و y
  const A = affineOf(h).map((row, r) => (r < 2 ? row.map(v => -v) : row));
  const colI = [A[0][0], A[1][0], A[2][0]], colJ = [A[0][1], A[1][1], A[2][1]], colK = [A[0][2], A[1][2], A[2][2]];
  const isCt = lo < -500 && hi > 300;
  const key = 'n' + (++seq) + '-' + Date.now().toString(36);
  volumes.set(key, {
    header: h, slices,
    meta: {
      rows: ny, cols: nx, rowCos: norm(colI), colCos: norm(colJ), dirK: colK, origin: [A[0][3], A[1][3], A[2][3]],
      colSpacing: Math.hypot(...colI) || 1, rowSpacing: Math.hypot(...colJ) || 1, sliceSpacing: Math.hypot(...colK) || 1,
      wc: (lo + hi) / 2, ww: hi - lo, modality: isCt ? 'CT' : 'MR', description: h.description || name,
      frameUID: '1.2.826.0.1.3680043.10.1001.' + seq,
    },
  });
  return {
    id: key, title: name || h.description || 'NIfTI', modality: isCt ? 'CT' : 'MR',
    sliceCount: nz, frames: 1, startMiddle: true, imageIds: Array.from({ length: nz }, (_, k) => `nifti:${key}/${k}`),
    volumes: nd >= 4 ? Math.max(1, h.dim[4]) : 1,
  };
}

export function disposeNifti() { volumes.clear(); }
