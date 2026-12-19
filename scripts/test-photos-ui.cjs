/** تجربة محلية مع شاشة وأربعة جوالات محاكاة. --slow لإبطاء المعالج و--compat لاختبار بدائل الرسم والترميز. */
const { chromium } = require('playwright-core');
const { clippedText } = require('./ui-server.cjs');
const { fork } = require('node:child_process');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

const root = resolve(__dirname, '..');
const slow = process.argv.includes('--slow');
const compat = process.argv.includes('--compat');
const errors = [];
const button = (p, name) => p.getByRole('button', { name, exact: true });
let browser, base;

// صفحات الاختبار على الجهاز نفسه. نسجّل من داخل الصفحة لتجنّب تأخّر أحداث Playwright.
function traceFrames(tv) {
  const now = () => performance.timeOrigin + performance.now();
  const frames = window.pictureTimings = [];
  const record = data => {
    if (typeof data !== 'string' || !data.startsWith('{"t":"pictureFrame"')) return;
    const at = now();
    const { mode, n, since, src } = JSON.parse(data);
    frames.push({ mode, n, since, src, at });
  };
  if (tv) {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      record(data);
      return send.call(this, data);
    };
    return;
  }
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', e => record(e.data));
    }
  };
  document.addEventListener('load', event => {
    const img = event.target;
    if (!img.matches('#photosPhone img.ds-phone-picture')) return;
    const frame = frames[frames.length - 1];
    if (!frame || frame.src !== img.currentSrc) return;
    // بعد التحميل وفرصة رسم واحدة على الأقل، مع بقاء اللقطة نفسها على الجوال.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (img.isConnected && img.currentSrc === frame.src && img.getClientRects().length) frame.shown = now();
    }));
  }, true);
}

async function delivery(tv, phones, mode) {
  const read = p => p.evaluate(mode => window.pictureTimings.filter(x => x.mode === mode), mode);
  const [sent, ...received] = await Promise.all([tv, ...phones].map(read));
  const same = (a, b) => a?.n === b.n && a.since === b.since && a.src === b.src;
  // الخادم لا يعيد إرسال مصغّرة مطابقة، وقد يشترك جوال متأخراً في أول لقطة.
  const unique = sent.filter((x, i) => !same(sent[i - 1], x));
  assert.ok(unique.length >= 2, 'نحتاج لقطة كشف ولقطة جرس');
  return received.map((log, i) => {
    const label = `${mode} · جوال ${i + 1}`;
    assert.equal(log.length, unique.length, `${label}: عدد اللقطات الواصلة`);
    let receiveMs = 0, displayMs = 0, displayed = 0;
    log.forEach((x, j) => {
      const start = unique[j];
      assert.ok(same(x, start), `${label}: اختلف ترتيب أو محتوى اللقطة ${j}`);
      assert.ok(x.at >= start.at - 1, `${label}: سبق الجوال إرسال التلفاز`);
      receiveMs = Math.max(receiveMs, Math.round(x.at - start.at));
      if (x.shown) {
        displayed++;
        displayMs = Math.max(displayMs, Math.round(x.shown - start.at));
      }
    });
    assert.ok(log.at(-1).shown && displayed >= 2, `${label}: لم تظهر لقطة الكشف أو الجرس`);
    return { received: log.length, displayed, maxReceiveMs: receiveMs, maxDisplayMs: displayMs };
  });
}

async function page(path, tv = false) {
  const p = await browser.newPage({ viewport: tv ? { width: 1280, height: 720 } : { width: 320, height: 568 }, hasTouch: !tv });
  p.setDefaultTimeout(10000);
  await p.addInitScript(traceFrames, tv);
  p.on('pageerror', e => errors.push(e.message));
  await require('./ui-server.cjs').localPage(p, base);
  if (slow) {
    const session = await p.context().newCDPSession(p);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  if (tv && compat) await p.addInitScript(() => {
    delete CanvasRenderingContext2D.prototype.filter;
    const encode = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
      return encode.call(this, type === 'image/webp' ? 'image/png' : type, quality);
    };
  });
  p.framesLog = [];
  p.on('websocket', ws => ws.on(tv ? 'framesent' : 'framereceived', ({ payload }) => {
    if (typeof payload === 'string' && payload.includes('"pictureFrame"')) p.framesLog.push(Buffer.byteLength(payload));
  }));
  p.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
    if (typeof payload === 'string' && payload.startsWith('{"t":"state"')) p.latest = JSON.parse(payload).state;
  }));
  await p.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return p;
}

async function checkPainting(tv) {
  // نمط حادّ كي لا تخفي صورة شبه موحّدة فشل التغبيش، ونفس الملف بترتيبين مختلفين للقطع.
  const stats = await tv.evaluate(async () => {
    const { createPhotoCanvas } = await import('/js/photos-picture.js');
    const src = document.createElement('canvas');
    src.width = src.height = 120;
    const c = src.getContext('2d');
    c.fillStyle = 'white';
    c.fillRect(0, 0, 120, 120);
    c.fillStyle = 'black';
    for (let i = 0; i < 120; i += 4) c.fillRect(i, 0, 2, 120);
    const pic = createPhotoCanvas({ size: 120 });
    const g = { mode: 'blur', phase: 'reveal', config: { blur: 5, piece: 1 }, tiles: [], photo: { src: src.toDataURL() }, elapsed: 0, since: 1 };
    pic.paint(g, 1);
    const deadline = performance.now() + 5000;
    while (!pic.ready()) {
      if (performance.now() >= deadline) throw new Error('لم يكتمل رسم لقطة التغبيش الأولى');
      await new Promise(requestAnimationFrame);
    }
    const pixel = (x, y) => pic.canvas.getContext('2d').getImageData(x, y, 1, 1).data;
    const contrast = () => Math.abs(pixel(60, 60)[0] - pixel(62, 60)[0]);
    const start = contrast();
    pic.paint(g, 5001);
    const end = contrast();
    g.mode = 'pieces';
    g.tiles = [0, 1, 2, 3];
    pic.paint(g, 1);
    const first = [pixel(15, 15)[3], pixel(90, 90)[3]];
    g.tiles.reverse();
    pic.paint(g, 1);
    return { start, end, first, second: [pixel(15, 15)[3], pixel(90, 90)[3]] };
  });
  console.log('تباين أول وآخر لقطة ومواضع القطع:', stats);
  assert.ok(stats.start < 40 && stats.end > 230, 'ظهر الأصل قبل انتهاء التغبيش');
  assert.deepEqual(stats.first, [255, 0]);
  assert.deepEqual(stats.second, [0, 255], 'بقيت القطعة القديمة لنفس الملف');
}

// إجابات طويلة وحقوق الصورة على شاشة عرض منفصلة؛ لا نغيّر الكتالوج أو قرعة المباراة.
async function checkPhotoLayout(bank) {
  const p = await browser.newPage({ reducedMotion: 'reduce' });
  p.on('pageerror', e => errors.push(e.message));
  await require('./ui-server.cjs').localPage(p, base);
  await p.route(base + '/js/screen.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await p.goto(base + '/screen');
  await p.evaluate(async () => {
    const { fitScale } = await import('/js/ds.js');
    const { initPhotosScreen, renderPhotosScreen } = await import('/js/screen-photos.js');
    const { createPhotoGame } = await import('/shared/photos.js');
    fitScale(document.querySelector('#tvStage'));
    document.body.dataset.game = 'photoBlur';
    document.querySelector('#photosScreen').hidden = false;
    const name = 'عبد الرحمن محمد السالم';
    document.querySelector('#connBadgeText').textContent = `المضيف: ${name}`;
    const g = createPhotoGame('blur');
    const st = { game: 'photoBlur', photos: { blur: g }, teams: { a: { name: 'الفريق الأول' }, b: { name: 'الفريق الثاني' } } };
    Object.assign(g, { phase: 'result', played: 10, total: 10, participants: ['one'], score: { a: 9, b: 7 },
      last: { kind: 'right', team: 'b', name }, nextAt: Date.now() + 60000 });
    initPhotosScreen({ getState: () => st, now: Date.now, sfx: { play() {} } });
    window.showResult = photo => {
      g.n++;
      g.photo = { ...photo, src: document.createElement('canvas').toDataURL() };
      renderPhotosScreen(st);
    };
  });
  const credits = bank.flatMap(({ answer, prompt, variants }) => variants.map(({ author = '', license = '' }) => ({ answer, prompt, author, license })));
  const longest = key => credits.reduce((a, b) => a[key].length >= b[key].length ? a : b);
  const photo = longest('author');
  const samples = [photo, longest('answer'), { ...photo, answer: 'A'.repeat(160), prompt: 'سؤال عن العمل الفني '.repeat(6) }];
  for (const [width, height] of [[1024, 576], [1280, 720], [1920, 1080]]) {
    await p.setViewportSize({ width, height });
    for (const sample of samples) {
      await p.evaluate(async s => { window.showResult(s); await document.fonts.ready; }, sample);
      const text = await p.locator('#photosScreen').textContent();
      assert.ok(text.includes(sample.answer) && text.includes(sample.author) && text.includes('الوقت المتبقي'));
      assert.deepEqual(await clippedText(p, '#photosScreen'), [], `نتيجة ${width} · ${sample.answer.length} حرفاً`);
    }
  }
  await p.close();
  console.log('✓ وضوح الجواب والعداد وحقوق الصورة بجوار شارة المضيف على ثلاث دقات');
}

async function run() {
  const { photoAnswers } = await import('../server/photos-bank.js');
  const { answerIndex, answerKey, correctForms, matchAnswer } = await import('../shared/answers.js');
  const bank = photoAnswers(), index = answerIndex(bank);
  // بيانات الاختبار تبقى في Node. الجوال لا يتلقى الملف ولا البدائل قبل الكشف.
  function sampleAnswer(g) {
    const card = bank.find(a => a.variants.some(v => `/photos/${encodeURIComponent(v.file)}` === g.photo.src));
    const candidates = [...(card.near || []), ...correctForms(card).flatMap(s => [s.slice(0, -1), s + 'ز', s + 'زز', s + 'ززز'])];
    const near = candidates.find(s => s.length <= 160 && matchAnswer(card, s, { index }).status === 'near');
    assert.ok(near, `لا توجد محاولة قريبة لاختبار ${card.answer}`);
    return { near, answer: card.answer };
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await checkPhotoLayout(bank);
  if (process.argv.includes('--layout')) return assert.deepEqual(errors, []);
  const tv = await page('/screen', true);
  await tv.waitForFunction(() => /^\d{6}$/.test(document.querySelector('#lobbyPairCode').textContent));
  await checkPainting(tv);
  const h = await page('/referee#code=' + await tv.locator('#lobbyPairCode').textContent());
  await h.locator('#chooseHost').click();
  const phones = [h];
  for (let i = 0; i < 4; i++) {
    if (i) phones.push(await page('/play'));
    const p = phones[i];
    await p.locator('#joinName').fill(`مشارك ${i + 1}`);
    await p.locator('#joinTeams button').nth(i % 2).click();
    await p.locator('#joinForm button[type=submit]').click();
    await p.locator('#joinView').waitFor({ state: 'hidden' });
  }
  const pressAll = label => Promise.all(phones.map(p => button(p, label).click()));
  const start = async (title, spoken = false) => {
    const game = h.locator('#hostTools button').filter({ hasText: title }).first();
    await game.click();
    await h.locator('#hostTools button[aria-pressed=true]').filter({ hasText: title }).waitFor();
    const change = async (slot, value) => {
      const field = h.locator('#hostTools select').nth(slot);
      if (await field.inputValue() === value) return;
      const old = await field.elementHandle();
      await field.selectOption(value);
      await h.waitForFunction(el => !el.isConnected, old);
    };
    if (title === 'سمّيها') await change(1, '15');
    if (spoken || title !== 'سمّيها') await change(0, spoken ? 'spoken' : '1');
    await button(h, 'الانتقال إلى الاستعداد').click();
    await pressAll('مستعد');
    await tv.locator('#photosScreen canvas').waitFor();
    assert.deepEqual(await clippedText(tv, '#photosScreen'), [], `بداية ${title}`);
  };
  const sample = () => tv.evaluate(async () => {
    const gaps = [];
    let prev = performance.now();
    const start = prev;
    while (prev - start < 2200) {
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      gaps.push(now - prev);
      prev = now;
    }
    gaps.sort((a, b) => a - b);
    return { fps: Math.round(gaps.length * 1000 / (prev - start)), p95ms: Math.round(gaps[Math.floor(gaps.length * 0.95)]) };
  });
  const typeUnderPicture = async (writer, text = 'تجربة كتابة') => {
    const field = writer.getByPlaceholder('اكتب إجابتك');
    await field.tap();
    await writer.setViewportSize({ width: 320, height: 275 });
    await field.fill(text);
    await writer.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const el of [writer.locator('#photosPhone img'), field, button(writer, 'إرسال')]) {
      const rect = await el.boundingBox();
      assert.ok(rect.y >= 0 && rect.y + rect.height <= 275 && rect.x >= 0 && rect.x + rect.width <= 320,
        `تعذّرت الكتابة تحت الصورة: ${el} ${JSON.stringify(rect)}`);
    }
    await button(writer, 'إرسال').tap();
  };
  for (const title of ['مين شافها أول؟', 'قطعة قطعة']) {
    const mode = title === 'قطعة قطعة' ? 'pieces' : 'blur';
    const night = tv.latest.night;
    tv.framesLog.length = 0;
    await start(title);
    const onlyTV = await sample();
    assert.equal(tv.framesLog.length, 0);
    await pressAll('إظهار الصورة على جوالي');
    const loaded = () => Promise.all(phones.map(p => p.waitForFunction(() => document.querySelector('#photosPhone img')?.naturalWidth === 320)));
    await loaded();
    tv.framesLog.length = 0;
    const withPhones = await sample();
    const frames = tv.framesLog.length, bytes = tv.framesLog.reduce((a, b) => a + b, 0);
    assert.ok(tv.framesLog.length >= 1 && tv.framesLog.length <= 10);
    for (const p of phones) {
      if (p === h) await p.setViewportSize({ width: 320, height: 460 });
      const bell = await button(p, 'جرس الفريق').boundingBox();
      const img = await p.locator('#photosPhone img').boundingBox();
      assert.ok(img.y >= 0 && img.y + img.height <= bell.y && bell.height >= 100 && bell.y + bell.height <= p.viewportSize().height,
        `الصورة والجرس دون تمرير: ${JSON.stringify({ img, bell })}`);
      if (p === h) await p.setViewportSize({ width: 320, height: 568 });
    }
    // الجرس يتنفس باستمرار؛ المس مركزه الظاهر دون انتظار سكون الحركة أو تمرير الصفحة.
    const target = await button(phones[1], 'جرس الفريق').boundingBox();
    await phones[1].touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
    await phones[1].getByPlaceholder('اكتب إجابتك').waitFor();
    await tv.getByText(/مشارك 2 يكتب الإجابة/).waitFor();
    assert.deepEqual(await clippedText(tv, '#photosScreen'), [], `جرس ${title}`);
    await loaded();
    const frozen = await phones[1].locator('#photosPhone img').getAttribute('src');
    assert.match(frozen, compat ? /^data:image\/jpeg;/ : /^data:image\/webp;/);
    await Promise.all(phones.map(p => p.waitForFunction(s => document.querySelector('#photosPhone img')?.src === s, frozen)));
    const counts = [tv, ...phones].map(p => p.framesLog.length);
    await tv.waitForTimeout(850);
    assert.deepEqual([tv, ...phones].map(p => p.framesLog.length), counts, 'تكرار الإطار الثابت');
    const timings = await delivery(tv, phones, mode);
    console.log(title, { onlyTV, withPhones, frames, bytes });
    console.table(timings);
    const writer = phones[1];
    const { near, answer } = sampleAnswer(tv.latest.photos[mode]);
    const deadline = tv.latest.photos[mode].until;
    await typeUnderPicture(writer, near);
    const notice = writer.locator('#photosPhone output').filter({ hasText: 'اقتربت' });
    await notice.waitFor();
    const reply = await notice.boundingBox();
    assert.ok(reply.y >= 0 && reply.y + reply.height <= 275, `ردّ الاقتراب خارج الشاشة: ${JSON.stringify(reply)}`);
    assert.equal(writer.latest.photos[mode].until, deadline);
    for (const p of [tv, h, phones[2], phones[3]]) assert.equal(p.latest.photos[mode].feedback, null);
    assert.equal(await writer.locator('#photosPhone img').getAttribute('src'), frozen);
    assert.ok(await writer.getByPlaceholder('اكتب إجابتك').evaluate(el => el === document.activeElement));
    await writer.keyboard.insertText(near);
    await button(writer, 'إرسال').tap();
    await Promise.all([writer, phones[3]].map(p => p.getByText('جرس فريقك مقفول', { exact: false }).waitFor()));
    await tv.locator('#photosScreen').getByText(/جرس مقفول/).waitFor();
    assert.deepEqual(await clippedText(tv, '#photosScreen'), [], `قفل جرس ${title}`);
    await writer.setViewportSize({ width: 320, height: 568 });
    const bell = await button(h, 'جرس الفريق').boundingBox();
    await h.touchscreen.tap(bell.x + bell.width / 2, bell.y + bell.height / 2);
    await loaded();
    await typeUnderPicture(h, answer);
    await h.setViewportSize({ width: 320, height: 568 });
    await tv.locator('#photosScreen .ds-answer').waitFor();
    assert.deepEqual(await clippedText(tv, '#photosScreen'), [], `نتيجة ${title}`);
    assert.deepEqual(tv.latest.photos[mode].score, { a: 1, b: 0 });
    assert.deepEqual(tv.latest.night, night);
    await button(writer, `مراجعة إجابتي: ${near.trim()}`).tap();
    await tv.locator('#reviewPanel img').waitFor();
    assert.equal(tv.latest.session.review.text, near.trim());
    assert.equal(tv.latest.session.review.answer, answer);
    const accept = mode === 'blur';
    if (accept) await pressAll('أوافق على التصحيح');
    else await button(h, 'أُبقي النتيجة').tap(); // صوت واحد من اثنين يمنع الأغلبية في الفريق
    await tv.locator('#photosScreen .ds-winner').waitFor();
    const winner = accept ? 'b' : 'a';
    assert.equal(tv.latest.photos[mode].winner, winner);
    assert.deepEqual(tv.latest.photos[mode].score, accept ? { a: 0, b: 1 } : { a: 1, b: 0 });
    assert.deepEqual(tv.latest.night, { ...night, [winner]: night[winner] + 1 });
    await h.locator('#hostOpen').tap();
    await button(h, 'العودة إلى قائمة الألعاب').tap();
    await h.locator('#hostTools select').first().waitFor();
    console.log(`✓ ${title}: اقتراب خاص وإعادة واحدة وقفل الفريق ثم ${accept ? 'نقل النقطة' : 'تثبيت النقطة'} بالتصويت وفوز واحد`);
  }

  await tv.setViewportSize({ width: 1024, height: 576 });
  const byId = new Map();
  for (const p of phones) byId.set(await p.evaluate(() => localStorage.getItem('horoof-player-id')), p);
  const result = async () => {
    await tv.locator('#photosScreen').getByText(/انتهى الدور/).waitFor({ timeout: 18000 });
    assert.deepEqual(await clippedText(tv, '#photosScreen'), []);
    assert.equal(tv.latest.photos.rapid.photo, null);
  };
  const handoff = async spoken => {
    await tv.locator('#photosScreen').getByText('دور الفريق الثاني', { exact: true }).waitFor();
    const r = tv.latest.session.readiness;
    const required = [...byId.keys()].filter(id => tv.latest.players[id].team === 'b');
    if (spoken) {
      assert.equal(tv.latest.players[r.corrector].team, 'a');
      required.push(r.corrector);
    }
    assert.deepEqual(r.waiting.slice().sort(), required.sort());
    assert.deepEqual(await clippedText(tv, '#photosScreen'), []);
    await Promise.all(required.map(id => button(byId.get(id), 'مستعد').tap()));
    await tv.locator('#photosScreen canvas').waitFor();
    assert.equal(tv.latest.photos.rapid.turn, 'b');
    return byId.get(r.corrector);
  };
  const rapidWin = async (night, score) => {
    await result();
    assert.deepEqual(tv.latest.photos.rapid.score, score);
    assert.deepEqual(tv.latest.night, night);
    await tv.locator('#photosScreen .ds-winner').waitFor();
    assert.equal(tv.latest.photos.rapid.winner, 'a');
    assert.deepEqual(tv.latest.night, { a: night.a + 1, b: night.b });
    assert.deepEqual(await clippedText(tv, '#photosScreen'), []);
  };
  const typedNight = tv.latest.night;
  await start('سمّيها');
  await button(h, 'إظهار الصورة على جوالي').tap();
  await h.waitForFunction(() => document.querySelector('#photosPhone img')?.naturalWidth);
  await typeUnderPicture(h);
  await h.locator('#photosPhone output').filter({ hasText: 'غير صحيحة' }).waitFor();
  const field = h.getByPlaceholder('اكتب إجابتك');
  assert.equal(await field.inputValue(), '');
  assert.ok(await field.evaluate(el => el === document.activeElement), 'فُقد التركيز بعد محاولة خاطئة');
  await field.blur();
  await h.setViewportSize({ width: 320, height: 568 });
  const firstPhoto = tv.latest.photos.rapid.photo.src;
  await button(h, 'تخطَّ الصورة').tap();
  await h.waitForFunction(src => {
    const img = document.querySelector('#photosPhone img');
    return img?.naturalWidth && img.getAttribute('src') !== src;
  }, firstPhoto);
  await typeUnderPicture(h, sampleAnswer(tv.latest.photos.rapid).answer);
  await h.setViewportSize({ width: 320, height: 568 });
  await result();
  assert.deepEqual(tv.latest.photos.rapid.score, { a: 1, b: 0 });
  const review = 'مراجعة إجابتي: تجربة كتابة';
  for (const p of phones.slice(1)) assert.equal(await button(p, review).count(), 0);
  await button(h, review).tap();
  await tv.locator('#reviewPanel img').waitFor();
  assert.equal(tv.latest.session.review.src, firstPhoto);
  await pressAll('أوافق على التصحيح');
  await handoff(false);
  await rapidWin(typedNight, { a: 2, b: 0 });
  await h.locator('#hostOpen').tap();
  await button(h, 'العودة إلى قائمة الألعاب').tap();
  await h.locator('#hostTools select').first().waitFor();
  console.log('✓ سمّيها الكتابية: تخطٍّ وإجابة صحيحة ومراجعة محاولة الصورة الأولى بعد الدور ثم الفوز ٢–٠');

  let release;
  const hold = new Promise(r => { release = r; });
  await tv.route('**/photos/*', async r => { await hold; await r.continue(); }, { times: 1 });
  const spokenNight = tv.latest.night;
  await start('سمّيها', true);
  const judge = await Promise.any([phones[1], phones[3]].map(async p => {
    await p.locator('.ds-photo-judge').waitFor();
    return p;
  }));
  const right = button(judge, 'صحيحة');
  const skip = button(judge, 'تخطّي');
  assert.ok(await right.isDisabled() && await skip.isDisabled());
  assert.equal(await judge.locator('.ds-photo-judge img').getAttribute('src'), null);
  const longNames = () => judge.locator('.ds-photo-judge').evaluate(box => {
    box.querySelector('strong').textContent = 'العنوان الأصلي للوحة '.repeat(8).slice(0, 160);
    box.querySelector('.ds-text').textContent = 'الاسم البديل، '.repeat(120);
  });
  let previous, y;
  const buttonsAt = async label => {
    const boxes = await Promise.all([right.boundingBox(), skip.boundingBox()]);
    for (const box of boxes) {
      assert.ok(box && box.y >= 0 && box.y + box.height <= 568 && box.x >= 0 && box.x + box.width <= 320,
        `${label}: زر خارج الجوال ${JSON.stringify(box)}`);
      if (y != null) assert.ok(Math.abs(y - box.y) < 1, `${label}: تحرّك الزر من ${y} إلى ${box.y}`);
      y = box.y;
    }
  };
  await buttonsAt('انتظار التلفاز');
  const witnessed = new Set();
  release();
  for (let i = 0; i < 5; i++) {
    await judge.waitForFunction(old => {
      const img = document.querySelector('.ds-photo-judge img');
      return img?.naturalWidth && img.src !== old;
    }, previous);
    previous = await judge.locator('.ds-photo-judge img').evaluate(img => img.src);
    const key = answerKey(judge.latest.photos.rapid.photo.answer);
    assert.ok(key && !witnessed.has(key));
    witnessed.add(key);
    assert.deepEqual(await clippedText(tv, '#photosScreen'), []);
    await buttonsAt(`الصورة ${i + 1}`);
    if (i === 0) {
      await longNames();
      await buttonsAt('عنوان وبدائل طويلة');
    }
    if (i === 1) {
      await h.locator('#hostOpen').click();
      await button(h, 'طلب إعادة المباراة من البداية').click();
      await button(judge, 'أرفض').waitFor();
      await buttonsAt('أثناء طلب الإعادة');
      await button(judge, 'أرفض').tap();
      await judge.locator('#matchRequest').waitFor({ state: 'hidden' });
    }
    if (i === 2) {
      await h.locator('#hostOpen').click();
      h.once('dialog', d => d.accept());
      const row = h.locator('#hostTools .ds-cluster--between').filter({ hasText: `مشارك ${phones.indexOf(judge) + 1}` });
      await button(row, 'نقل الاستضافة').click();
      await judge.locator('#hostOpen').waitFor();
      await buttonsAt('بعد نقل الإدارة للمصحح');
    }
    if (i === 3) {
      await judge.locator('#hostOpen').tap();
      await button(judge, 'طلب إيقاف فوري').tap();
      await button(judge, 'أرفض').waitFor();
      await buttonsAt('المصحح مضيف مع طلب إيقاف');
      // شريطا المتصفح على جوال صغير قد يستهلكان جزءاً من الارتفاع.
      await judge.setViewportSize({ width: 320, height: 460 });
      const before = await right.boundingBox();
      await longNames();
      const areas = await judge.locator('.ds-photo-judge img, .ds-photo-judge button, #matchRequest button').evaluateAll(nodes => nodes.map(node => {
        const { top, bottom, height } = node.getBoundingClientRect();
        return { top, bottom, height };
      }));
      assert.ok(areas.length === 5 && areas.every(r => r.top >= 0 && r.bottom <= 460 && r.height >= 36),
        `ضاق العرض مع شريط المتصفح والتصويت: ${JSON.stringify(areas)}`);
      assert.ok(Math.abs(before.y - (await right.boundingBox()).y) < 1, 'تحرك زر التصحيح عند تغيير العنوان مع التصويت');
      await judge.setViewportSize({ width: 320, height: 568 });
      await button(judge, 'أرفض').tap();
      await judge.locator('#matchRequest').waitFor({ state: 'hidden' });
    }
    if (i < 4) await (i % 2 ? skip : right).tap();
  }
  console.log('✓ ثبات زرّي المصحح عند انتظار التلفاز وخمس صور وبدائل طويلة وتصويت ونقل الاستضافة، حتى على ٣٢٠×٤٦٠');
  await result();
  const skipped = judge.getByRole('button', { name: /^مراجعة .* · بلا نقطة$/ }).first();
  await skipped.tap();
  await tv.locator('#reviewPanel img').waitFor();
  assert.equal(tv.latest.session.review.question, 'الصورة 2');
  await pressAll('أوافق على التصحيح');
  const second = await handoff(true);
  assert.notEqual(judge, second);
  await second.waitForFunction(() => document.querySelector('.ds-photo-judge img')?.naturalWidth);
  assert.ok(!witnessed.has(answerKey(second.latest.photos.rapid.photo.answer)));
  assert.equal(judge.latest.photos.rapid.photo.answer, '');
  await button(second, 'صحيحة').tap();
  await rapidWin(spokenNight, { a: 3, b: 1 });
  assert.deepEqual(errors, []);
  console.log('✓ سمّيها الشفهية: مراجعة قرار التخطّي بعد الدور وتبديل المصحّح دون تكرار الجواب ثم الفوز ٣–١');
}

async function main() {
  const server = fork(resolve(root, 'server/index.js'), ['--host', '127.0.0.1', '--port', '38598', '--no-save', '--no-tunnel', '--no-port-file', '--read-only-banks'], { cwd: root, silent: true });
  server.stderr.pipe(process.stderr);
  try {
    base = await require('./ui-server.cjs')(server);
    await run();
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch(err => { console.error(err, errors); process.exitCode = 1; });
