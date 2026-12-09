// Cloudflare Worker لمنصة نور: يوجّه كل الطلبات إلى حاوية واحدة تشغّل الخادم،
// ويعطي الحاوية وصولاً مباشراً إلى مخزن R2 عبر العنوان الداخلي http://noor.r2 (بدون مفاتيح داخل الحاوية).
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';

const PORT = 8080;
// تنام الحاوية بعد 20 دقيقة بلا زيارات (تقليل التكلفة)، وتعود تلقائياً مع أول زيارة (بضع ثوانٍ)
const IDLE_MS = 20 * 60 * 1000;
// حجم الحاوية: basic = ذاكرة 1GB وقرص 4GB (يمكن تغييره بمتغير INSTANCE_TYPE)
const DEFAULT_INSTANCE = 'basic';
const ALLOWED = /^(uploads|data|backups)\//;

// بوابة R2: قراءة (مع Range) وكتابة وحذف
export class R2Gateway extends WorkerEntrypoint {
  async fetch(request) {
    const key = decodeURIComponent(new URL(request.url).pathname.slice(1));
    if (!ALLOWED.test(key)) return new Response('forbidden', { status: 403 });
    const bucket = this.env.FILES;
    if (request.method === 'GET' || request.method === 'HEAD') {
      const wantsRange = request.headers.has('range');
      const obj = wantsRange ? await bucket.get(key, { range: request.headers }) : await bucket.get(key);
      if (!obj) return new Response(null, { status: 404 });
      const headers = new Headers({ etag: obj.httpEtag });
      let status = 200, length = obj.size;
      if (wantsRange && obj.range) {
        const r = obj.range;
        const offset = 'suffix' in r ? obj.size - r.suffix : (r.offset || 0);
        length = 'suffix' in r ? r.suffix : (r.length ?? obj.size - offset);
        headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
        status = 206;
      }
      headers.set('content-length', String(length));
      return new Response(request.method === 'HEAD' ? null : obj.body, { status, headers });
    }
    if (request.method === 'PUT') {
      const len = Number(request.headers.get('content-length'));
      let body = request.body;
      if (body && Number.isFinite(len) && len >= 0) {
        const fixed = new FixedLengthStream(len);
        request.body.pipeTo(fixed.writable);
        body = fixed.readable;
      }
      await bucket.put(key, body);
      return new Response('ok');
    }
    if (request.method === 'DELETE') {
      await bucket.delete(key);
      return new Response('ok');
    }
    return new Response('method not allowed', { status: 405 });
  }
}

export class NoorContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    if (ctx.container?.running) void ctx.blockConcurrencyWhile(() => ctx.container.setInactivityTimeout(IDLE_MS));
  }

  async fetch(request) {
    this.starting ??= this.start().finally(() => { this.starting = undefined; });
    await this.starting;
    const url = new URL(request.url);
    const host = url.host;
    url.protocol = 'http:';
    url.host = 'container';
    const forwarded = new Request(url, request);
    forwarded.headers.set('x-forwarded-host', host);
    forwarded.headers.set('x-forwarded-proto', 'https');
    forwarded.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') || '');
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async start() {
    const c = this.ctx.container;
    const env = {
      NOOR_STORAGE: 'r2',
      NOOR_R2_URL: 'http://noor.r2',
      NOOR_DEMO: '0',
      NOOR_ADMIN_PASSWORD: this.env.NOOR_ADMIN_PASSWORD || '',
      AUTHENTICA_API_KEY: this.env.AUTHENTICA_API_KEY || '',
      NOOR_ALLOW_VIDEO: this.env.NOOR_ALLOW_VIDEO || '',
      NOOR_INSTANCE: this.env.INSTANCE_TYPE || DEFAULT_INSTANCE,
    };
    // بصمة الإعدادات: إذا تغيّرت الأسرار أو نسخة البرنامج نعيد تشغيل الحاوية لتقرأ الجديد
    const raw = new TextEncoder().encode(JSON.stringify([env, c.images?.base ?? null]));
    const sig = [...new Uint8Array(await crypto.subtle.digest('SHA-256', raw))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (c.running && (await this.ctx.storage.get('sig')) !== sig) {
      // إيقاف هادئ: الخادم يحفظ قاعدة البيانات في R2 عند SIGTERM
      c.signal(15);
      await Promise.race([c.monitor().catch(() => {}), scheduler.wait(20000)]);
      if (c.running) await c.destroy('config changed');
    }
    if (!c.running) {
      await c.interceptOutboundHttp('noor.r2', this.ctx.exports.R2Gateway({ props: {} }));
      c.start({
        image: c.images.base,
        instance: env.NOOR_INSTANCE,
        enableInternet: true, // لرسائل التحقق عبر Authentica
        env,
      });
      await this.ctx.storage.put('sig', sig);
      this.ctx.waitUntil(c.monitor().catch(e => console.error('container exited', e)));
    }
    await c.setInactivityTimeout(IDLE_MS);
    const port = c.getTcpPort(PORT);
    for (let i = 0; i < 300; i++) {
      try {
        const r = await port.fetch('http://container/health', { signal: AbortSignal.timeout(1000) });
        await r.body?.cancel();
        if (r.ok) return;
      } catch {}
      await scheduler.wait(300);
    }
    throw new Error('Noor container did not become ready');
  }
}

const WAKE_PAGE = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="4"><title>نور</title>
<body style="margin:0;font-family:system-ui,sans-serif;background:#F5F8FC;color:#0D2547;display:grid;place-items:center;min-height:100vh;text-align:center">
<div><img src="/logo.svg" width="64" height="64" alt="نور" onerror="this.remove()"><h2 style="margin:16px 0 6px">لحظات ويفتح نور…</h2>
<p style="color:#5B7083;margin:0">Noor is starting, one moment…</p>
<div style="width:36px;height:36px;margin:22px auto 0;border:4px solid #D3E3F8;border-top-color:#1E6FD9;border-radius:50%;animation:s 1s linear infinite"></div></div>
<style>@keyframes s{to{transform:rotate(360deg)}}</style></body></html>`;

// ملف ثابت لا يتغير محتواه: ملفات /build/ أو ملف واجهة يحمل رقم النسخة ?v=
function isStaticAsset(url) {
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/s/') || url.pathname.startsWith('/m/')) return false;
  if (url.pathname.startsWith('/build/')) return true;
  return url.searchParams.has('v') && /\.(js|css|svg|png|woff2?|wasm)$/.test(url.pathname);
}

async function cachedAsset(request, url, stub, ctx) {
  const cache = caches.default;
  const key = new Request(url.toString(), { method: 'GET' }); // بلا كوكيز أو ترويسات المستخدم
  const hit = await cache.match(key);
  if (hit) return hit;
  // نطلب نسخة غير مضغوطة لنحفظها؛ Cloudflare يضغطها للزائر تلقائياً
  const res = await stub.fetch(new Request(url.toString(), { method: 'GET', headers: { 'accept-encoding': 'identity' } }));
  const cc = res.headers.get('cache-control') || '';
  if (res.status !== 200 || !/immutable/.test(cc)) return res;
  const out = new Response(res.body, res);
  out.headers.delete('set-cookie');
  ctx.waitUntil(cache.put(key, out.clone()));
  return out;
}

export default {
  async fetch(request, env, ctx) {
    // www.noorpacs.com → noorpacs.com (تحويل دائم مع الحفاظ على المسار)
    const url = new URL(request.url);
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    const stub = env.NOOR.get(env.NOOR.idFromName('main'));
    // ملفات الواجهة الثابتة (العارض والملفات ذات رقم النسخة) تُحفظ في شبكة Cloudflare القريبة من الزائر
    if (request.method === 'GET' && isStaticAsset(url)) {
      try { return await cachedAsset(request, url, stub, ctx); } catch (e) { console.error('edge cache', e); }
    }
    try {
      return await stub.fetch(request);
    } catch (e) {
      console.error(e);
      // صفحة انتظار تعيد المحاولة تلقائياً كل 4 ثوانٍ (لطلبات الصفحات فقط)
      const accept = request.headers.get('accept') || '';
      if (!accept.includes('text/html')) return Response.json({ error: 'starting' }, { status: 503, headers: { 'retry-after': '5' } });
      return new Response(WAKE_PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '5', 'cache-control': 'no-store' } });
    }
  },
};
