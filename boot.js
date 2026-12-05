// نقطة البداية: على Cloudflare ننزّل قاعدة البيانات ومفتاح التوقيع من R2 قبل تشغيل الخادم
// (قرص الحاوية مؤقت، والنسخة الدائمة في R2). على Render وجهاز التطوير يعمل الخادم مباشرة.
const fs = require('fs');
const path = require('path');

async function main() {
  if (process.env.NOOR_STORAGE === 'r2') {
    process.env.NOOR_DATA = process.env.NOOR_DATA || '/data';
    fs.mkdirSync(path.join(process.env.NOOR_DATA, 'uploads'), { recursive: true });
    const blob = require('./lib/blob');
    for (const name of ['db.json', 'secret.key', 'created-at.txt']) {
      let buf = null, loaded = false;
      for (let attempt = 0; attempt < 8 && !loaded; attempt++) {
        try { buf = await blob.getBuffer('data/' + name); loaded = true; } // null = غير موجود بعد (أول تشغيل)
        catch (e) { console.error('R2 not ready, retrying', e.message); await new Promise(r => setTimeout(r, 2000)); }
      }
      // أمان: لا نبدأ بقاعدة بيانات فارغة إذا تعذّر الوصول إلى R2 (حتى لا تُستبدل البيانات الحقيقية)
      if (!loaded) throw new Error('Cannot reach R2 to load ' + name);
      if (buf) fs.writeFileSync(path.join(process.env.NOOR_DATA, name), buf);
    }
    console.log('تم تحميل البيانات من Cloudflare R2');
  }
  require('./server');
}
main().catch(e => { console.error(e); process.exit(1); });
