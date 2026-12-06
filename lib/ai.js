// التحليل الذكي لدراسات الأشعة (Claude): قراءة سلسلة بسلسلة مع هندسة الفحص الحقيقية.
// مُعطّل افتراضياً (يظهر «قريباً»)؛ يُفعَّل بـ NOOR_AI_ENABLED=1 مع ANTHROPIC_API_KEY.
// NOOR_AI_DRYRUN=1 للاختبار: يتحقق من الطلب ويرجع ملخصه بدون الاتصال بـ Claude.
const MODEL = process.env.NOOR_AI_MODEL || 'claude-opus-5-5';
const ENABLED = process.env.NOOR_AI_ENABLED === '1' && (!!process.env.ANTHROPIC_API_KEY || process.env.NOOR_AI_DRYRUN === '1');
const DRYRUN = process.env.NOOR_AI_DRYRUN === '1';
const MAX_IMAGES = 100;

const SYSTEM = `You are an experienced radiologist assisting with a preliminary, educational read of a medical imaging study for the Noor platform.
The study is presented series by series. For every series you receive its real acquisition geometry (modality, plane, slice thickness, spacing between slices, pixel spacing, field of view, coverage) and a set of slices sampled along its full length, each labelled with its slice number, its position along the scan axis in mm, and the display window used.

How to read:
- Read each series on its own first, using its geometry: judge what the sampling and slice thickness can and cannot show, use pixel spacing for any size you estimate, and say when a size is approximate.
- Then correlate across series (for example a lesion seen on two planes or two windows) before giving the overall impression.
- Only describe what is visible. Never invent findings, measurements or history. If image quality, sampling gaps, missing contrast or the number of slices limit the read, say so explicitly in the limitations.
- Flag anything that may need urgent attention (for example haemorrhage, pneumothorax, large mass effect) by setting urgency to "urgent" and stating it first.
- This is not a diagnosis and does not replace the treating radiologist's report; do not give treatment instructions.
Write every text field in the requested language, in clear wording a patient can follow, keeping standard medical terms with a short plain explanation the first time they appear.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['study_overview', 'series', 'impression', 'recommendations', 'urgency', 'confidence', 'limitations', 'plain_summary'],
  properties: {
    study_overview: { type: 'string', description: 'What kind of study this is and which body region and series were reviewed' },
    series: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'title', 'technique', 'findings'],
        properties: {
          index: { type: 'integer' },
          title: { type: 'string' },
          technique: { type: 'string', description: 'Plane, thickness, coverage and what this series is suited to show' },
          findings: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    impression: { type: 'array', items: { type: 'string' }, description: 'Overall impression, most important first' },
    recommendations: { type: 'array', items: { type: 'string' } },
    urgency: { type: 'string', enum: ['routine', 'soon', 'urgent'] },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    limitations: { type: 'array', items: { type: 'string' } },
    plain_summary: { type: 'string', description: 'Two to four sentences for the patient in plain language' },
  },
};

function validatePayload(p) {
  if (!p || !Array.isArray(p.series) || !p.series.length) return 'no_series';
  const images = p.series.reduce((a, s) => a + (Array.isArray(s.images) ? s.images.length : 0), 0);
  if (!images) return 'no_images';
  if (images > MAX_IMAGES) return 'too_many_images';
  for (const s of p.series) for (const im of s.images || []) if (typeof im.data !== 'string' || im.data.length > 3e6) return 'bad_image';
  return null;
}

// يبني محتوى الرسالة: لكل سلسلة نص الهندسة ثم صورها مرقّمة
function buildContent(p, lang) {
  const content = [{
    type: 'text',
    text: `Study: ${p.study?.description || 'unknown'}. Patient age: ${p.patient?.age || 'unknown'}, sex: ${p.patient?.sex || 'unknown'}.\n`
      + `Series in this study: ${p.series.length}. Answer language: ${lang === 'en' ? 'English' : 'Arabic'}.`,
  }];
  for (const s of p.series) {
    const g = s.geometry || {};
    content.push({ type: 'text', text: `\n=== Series ${s.index}: ${s.title || g.description || ''} ===\nGeometry: ${JSON.stringify(g)}\nSampled slices: ${s.images.length} of ${g.slices || '?'}` });
    for (const im of s.images) {
      content.push({ type: 'text', text: `Series ${s.index} · slice ${im.slice}${im.z != null ? ` · position ${im.z} mm` : ''} · window ${im.window}` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: im.data } });
    }
  }
  content.push({ type: 'text', text: 'Read the study series by series as instructed and return the structured report.' });
  return content;
}

async function analyze(payload, { lang = 'ar' } = {}) {
  const err = validatePayload(payload);
  if (err) { const e = new Error(err); e.code = err; throw e; }
  const images = payload.series.reduce((a, s) => a + s.images.length, 0);
  if (DRYRUN) {
    return {
      model: 'dry-run', usage: null,
      result: {
        study_overview: `DRY RUN: ${payload.series.length} series, ${images} images received.`,
        series: payload.series.map(s => ({ index: s.index, title: s.title || '', technique: JSON.stringify(s.geometry), findings: [] })),
        impression: [], recommendations: [], urgency: 'routine', confidence: 'low', limitations: ['Dry run: no model was called.'], plain_summary: '',
      },
    };
  }
  const Anthropic = require('@anthropic-ai/sdk').default;
  const client = new Anthropic();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: buildContent(payload, lang) }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') { const e = new Error('ai_refused'); e.code = 'ai_refused'; throw e; }
  if (msg.stop_reason === 'max_tokens') { const e = new Error('ai_incomplete'); e.code = 'ai_incomplete'; throw e; }
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let result;
  try { result = JSON.parse(text); } catch { const e = new Error('ai_bad_output'); e.code = 'ai_bad_output'; throw e; }
  return { model: msg.model, usage: msg.usage, result };
}

module.exports = { ENABLED, DRYRUN, MODEL, analyze, validatePayload };
