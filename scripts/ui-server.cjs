const { once } = require('node:events');

// قد ينتهي الخادم قبل رسالة الجاهزية (مثلاً عند انشغال المنفذ الثابت).
// مؤقت عادي يبقي الاختبار حياً حتى النجاح أو الإخفاق الصريح.
module.exports = async function uiServer(server) {
  const startup = new AbortController();
  const onExit = (code, signal) => startup.abort(new Error(`توقف خادم الاختبار قبل الجاهزية: ${code ?? signal}`));
  const timer = setTimeout(() => startup.abort(new Error('لم يبدأ خادم الاختبار خلال ٣٠ ثانية')), 30000);
  server.once('exit', onExit);
  try {
    const [{ ready }] = await once(server, 'message', { signal: startup.signal });
    if (!Number.isInteger(ready) || ready < 1) throw new Error('لم يصل منفذ خادم الاختبار');
    return `http://127.0.0.1:${ready}`;
  } finally {
    server.off('exit', onExit);
    clearTimeout(timer);
  }
};

// اعزل صفحات الاختبار عن الإنترنت، وحاكِ غياب ميزات أحدث على الجهازين.
module.exports.localPage = async function localPage(page, base) {
  await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  if (!process.argv.includes('--compat')) return;
  await page.addInitScript(() => {
    delete Array.prototype.at;
    delete Object.hasOwn;
  });
  await page.route(base + '/css/ds.css', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(':has(', ':unsupported(').replace(/\b(\d+)[ds]vh\b/g, '$1unknown');
    await route.fulfill({ response, body });
  });
};

// قِس حدود النص نفسه بعد انتهاء حركات الدخول، لا حدود الحاوية التي قد يفيض منها النص.
module.exports.clippedText = async function clippedText(tv, panel) {
  return tv.locator(panel).evaluate(async el => {
    await Promise.all(el.closest('.ds-tvlayer, #huroofLayer').getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {})));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const overlays = ['#readyCode', '#connBadge'].map(s => document.querySelector(s).getBoundingClientRect());
    const frame = document.querySelector('#tvStage').getBoundingClientRect();
    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const bad = [];
    for (let n; (n = walker.nextNode());) {
      if (!n.data.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width && (r.left < frame.left || r.right > frame.right || r.top < frame.top || r.bottom > frame.bottom ||
            overlays.some(qr => r.left < qr.right && r.right > qr.left && r.top < qr.bottom && r.bottom > qr.top))) bad.push(n.data);
      }
    }
    return bad;
  });
};
