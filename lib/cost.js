// تقدير تكلفة Cloudflare الشهرية (بأسعار Cloudflare الرسمية — ديسمبر 2026)
// R2: أول 10 GB-شهر مجاناً ثم 0.015$ لكل GB-شهر. العمليات (Class A/B) ضمن الحصة المجانية لحجم نور.
// Containers (ضمن خطة Workers Paid 5$): الذاكرة 25 GiB-ساعة مجاناً ثم 0.0000025$ لكل GiB-ثانية،
// القرص 200 GB-ساعة مجاناً ثم 0.00000007$ لكل GB-ثانية، والمعالج يُحسب عند العمل الفعلي فقط (375 دقيقة مجاناً).
const INSTANCES = {
  lite: { mem: 0.25, disk: 2 }, basic: { mem: 1, disk: 4 }, 'standard-1': { mem: 4, disk: 8 },
  'standard-2': { mem: 6, disk: 12 }, 'standard-3': { mem: 8, disk: 16 }, 'standard-4': { mem: 12, disk: 20 },
};
const PRICE = {
  plan: 5,
  r2FreeGb: 10, r2PerGb: 0.015,
  memFreeGibHours: 25, memPerGibSecond: 0.0000025,
  diskFreeGbHours: 200, diskPerGbSecond: 0.00000007,
};

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

// ساعات تشغيل الحاوية: الخادم يعمل = الحاوية تعمل، فنعدّ الدقائق ونحفظها في قاعدة البيانات
function startUsageTracking(db, save) {
  const started = Date.now();
  let pending = 0, last = Date.now();
  const tick = () => {
    const now = Date.now();
    pending += (now - last) / 1000; last = now;
  };
  const flush = () => {
    tick();
    if (pending < 1) return;
    db.usage = db.usage || {};
    const k = monthKey();
    db.usage[k] = db.usage[k] || { seconds: 0, starts: 0 };
    db.usage[k].seconds = Math.round(db.usage[k].seconds + pending);
    pending = 0;
  };
  db.usage = db.usage || {};
  const k = monthKey();
  db.usage[k] = db.usage[k] || { seconds: 0, starts: 0 };
  db.usage[k].starts++;
  setInterval(tick, 60e3).unref();
  setInterval(() => { flush(); save(); }, 10 * 60e3).unref(); // حفظ كل 10 دقائق
  return { flush, started };
}

function estimate({ storageBytes, usage, instance = 'basic', now = new Date() }) {
  const spec = INSTANCES[instance] || INSTANCES.basic;
  const k = monthKey(now);
  const seconds = usage?.[k]?.seconds || 0;
  const hours = seconds / 3600;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const fraction = Math.max(0.02, (now - start) / (end - start));
  const cost = h => {
    const mem = Math.max(0, h * spec.mem - PRICE.memFreeGibHours) * 3600 * PRICE.memPerGibSecond;
    const disk = Math.max(0, h * spec.disk - PRICE.diskFreeGbHours) * 3600 * PRICE.diskPerGbSecond;
    return mem + disk;
  };
  const gb = storageBytes / 1024 ** 3;
  const storage = Math.max(0, Math.ceil(gb) - PRICE.r2FreeGb) * PRICE.r2PerGb;
  const projectedHours = Math.min(hours / fraction, (end - start) / 3600e3); // لا يتجاوز ساعات الشهر
  const containerSoFar = cost(hours), containerProjected = cost(projectedHours);
  const round = x => Math.round(x * 100) / 100;
  return {
    instance, memGb: spec.mem, diskGb: spec.disk,
    storageGb: Math.round(gb * 100) / 100, freeStorageGb: PRICE.r2FreeGb, storageCost: round(storage),
    hours: Math.round(hours * 10) / 10, projectedHours: Math.round(projectedHours), freeHours: Math.round(PRICE.memFreeGibHours / spec.mem),
    containerSoFar: round(containerSoFar), containerProjected: round(containerProjected),
    plan: PRICE.plan,
    totalSoFar: round(PRICE.plan + storage + containerSoFar),
    totalProjected: round(PRICE.plan + storage + containerProjected),
    starts: usage?.[k]?.starts || 0, month: k,
  };
}

module.exports = { startUsageTracking, estimate, INSTANCES, PRICE };
