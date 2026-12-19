/** فحص اختياري بمتصفح Chrome وplaywright-core محلي. لا يتطلب تشغيل اللعبة هذه الأدوات. */
const { chromium } = require('playwright-core');
const { fork } = require('node:child_process');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

const root = resolve(__dirname, '..');
const errors = [];
const button = (p, name) => p.getByRole('button', { name, exact: true });
let browser, base;

async function page(path, tv = false) {
  const p = await browser.newPage({ viewport: tv ? { width: 1280, height: 720 } : { width: 375, height: 710 }, hasTouch: !tv });
  p.setDefaultTimeout(8000);
  p.on('pageerror', err => errors.push(err.message));
  await require('./ui-server.cjs').localPage(p, base);
  await p.addInitScript(() => {
    // أخّر الحالة الأولى بكل ما يليها، مع الحفاظ على ترتيب الرسائل لكل اتصال.
    window.sent = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.socket = this;
        let pending = null;
        this.addEventListener('message', event => {
          const msg = JSON.parse(event.data);
          if (!this.started && msg.t === 'state') {
            this.disabledBeforeState = document.getElementById('teamChip')?.disabled;
            this.started = true;
            pending = [];
            setTimeout(() => {
              for (const e of pending) this.onmessage?.(e);
              pending = null;
            }, 650);
          }
          if (pending) {
            event.stopImmediatePropagation();
            pending.push(event);
          } else if (msg.t === 'draw' && msg.m.k === 'sync' && window.delaySync) {
            event.stopImmediatePropagation();
            window.savedSync = event;
          }
        });
      }
      send(text) {
        const m = JSON.parse(text);
        sent.push(m.t === 'draw' ? m.m.k : m.t);
        super.send(text);
      }
    };
  });
  await p.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return p;
}

async function run() {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const tv = await page('/screen', true);
  await tv.waitForFunction(() => /^\d{6}$/.test(document.querySelector('#lobbyPairCode').textContent));
  assert.equal(await tv.evaluate(() => sent.filter(k => k === 'screenInfo').length), 1);
  const ref = await page('/referee');
  const code = await tv.locator('#lobbyPairCode').textContent();
  const inView = async selector => {
    const el = ref.locator(selector);
    await el.waitFor();
    const box = await el.boundingBox();
    const { width, height } = ref.viewportSize();
    assert.ok(box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width,
      `${selector} خارج مساحة الجوال: ${JSON.stringify(box)}`);
  };
  await ref.setViewportSize({ width: 320, height: 460 });
  const field = ref.locator('#pairCodeInput');
  await field.tap();
  await ref.setViewportSize({ width: 320, height: 275 });
  const arabic = code.replace(/\d/g, n => '٠١٢٣٤٥٦٧٨٩'[n]);
  await ref.keyboard.insertText(arabic.slice(0, 2) + arabic.slice(3));
  await field.evaluate(el => el.setSelectionRange(2, 2));
  await ref.keyboard.insertText(arabic[2]);
  assert.equal(await field.inputValue(), code);
  assert.equal(await field.evaluate(el => el.selectionStart), 3);
  await ref.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  for (const selector of ['#pairCodeInput', '#pairingNote', '#pairingForm button']) await inView(selector);
  await ref.locator('#pairingForm button').tap();
  await ref.setViewportSize({ width: 320, height: 460 });
  await ref.locator('#pairingGate').waitFor({ state: 'hidden' });
  for (const selector of ['#chooseHost', '#chooseReferee', '#refHint']) await inView(selector);
  await ref.locator('#chooseReferee').tap();
  await ref.setViewportSize({ width: 375, height: 710 });
  const players = await Promise.all(Array.from({ length: 4 }, async (_, i) => {
    const p = await page('/play');
    await p.waitForFunction(() => window.socket?.started);
    assert.ok(await p.evaluate(() => socket.disabledBeforeState));
    await p.locator('#joinName').fill(`لاعب ${i + 1}`);
    await p.locator('#joinTeams button').nth(i % 2).click();
    await p.locator('#joinForm button[type=submit]').click();
    await p.locator('#joinView').waitFor({ state: 'hidden' });
    assert.equal(await p.evaluate(() => sent.filter(k => k === 'join').length), 1);
    return p;
  }));
  console.log('✓ اقتران يدوي بالأرقام العربية على ٣٢٠×٢٧٥ واختيار النظام وانضمام أربعة جوالات مع تأخير أول حالة وتقرير ملء الشاشة');
  await players[0].locator('#sfxBtn').click();
  await Promise.all(players.slice(0, 2).map(async (p, i) => {
    const sound = () => p.evaluate(async () => (await import('/js/sfx.js')).sfx.muted);
    const pref = await p.evaluate(() => localStorage.getItem('horoof-sfx-muted'));
    assert.equal(await sound(), !i);
    await p.evaluate(() => socket.close());
    await p.locator('#returning').waitFor();
    assert.ok(await sound());
    await p.locator('#app').waitFor();
    assert.equal(await sound(), !i);
    assert.equal(await p.evaluate(() => localStorage.getItem('horoof-sfx-muted')), pref);
  }));
  console.log('✓ كتم مؤقت واستعادة تفضيل كل جوال');

  await ref.locator('#tabs [data-tab=screen]').click();
  await ref.locator('#lobbyToggleBtn').click();
  await tv.locator('#lobby').waitFor({ state: 'hidden' });
  await ref.locator('#tabs [data-tab=games]').click();
  await ref.locator('#hubGames button').filter({ hasText: 'خربشة' }).press('Enter');
  await button(ref, 'بالكتابة').click();
  await button(ref, 'ابدأ اللعبة').click();
  await button(ref, 'ابدأ الدور').click();
  const drawer = await Promise.any(players.map(async p => {
    await p.locator('#drawPhone .ds-pick').first().waitFor();
    return p;
  }));
  await drawer.locator('#drawPhone .ds-pick').first().click();
  const canvas = p => p.locator(p === tv ? '#drawScreen canvas' : p === ref ? '#drawCard canvas' : '#drawPhone canvas').first();
  const synced = () => drawer.locator('#drawPhone .ds-canvas-note').waitFor({ state: 'hidden' });
  const ink = p => canvas(p).evaluate(c => c.toDataURL());
  const identical = async () => {
    const src = await ink(drawer);
    await Promise.all([tv, ref, ...players.filter(p => p !== drawer)].map(async p => {
      await p.waitForFunction(([c, url]) => c.toDataURL() === url, [await canvas(p).elementHandle(), src], { polling: 100 });
    }));
    return src;
  };
  await canvas(drawer).waitFor();
  await synced();
  const blank = await ink(drawer);
  const cdp = await drawer.context().newCDPSession(drawer);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y, id: 1 }] });
  const startLine = async y => {
    const rect = await canvas(drawer).boundingBox();
    await touch('touchStart', rect.x + 32, rect.y + y);
    for (let i = 1; i < 14; i++) await touch('touchMove', rect.x + 32 + 15 * i, rect.y + y + Math.sin(i) * 18);
  };
  const line = async y => { await startLine(y); await touch('touchEnd'); };
  await line(45);
  const first = await identical();
  assert.ok(first !== blank);
  const mate = await Promise.any(players.filter(p => p !== drawer).map(async p => {
    await p.locator('#drawPhone form input').waitFor();
    return p;
  }));
  const input = mate.locator('#drawPhone form input');
  await input.tap();
  await mate.setViewportSize({ width: 320, height: 275 });
  await input.fill('محاولة');
  await mate.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  for (const item of [canvas(mate), input, mate.locator('#drawPhone form button')]) {
    const rect = await item.boundingBox();
    assert.ok(rect.y >= 0 && rect.y + rect.height <= 275 && rect.x >= 0 && rect.x + rect.width <= 320,
      `خارج مساحة الكتابة مع لوحة المفاتيح: ${item} ${JSON.stringify(rect)}`);
  }
  // عند لمس الزر يخرج التركيز من الحقل قبل اكتمال النقرة؛ لا يجوز أن يهرب الزر تحت الإصبع.
  await mate.locator('#drawPhone form button').tap();
  assert.equal(await mate.evaluate(() => sent.filter(k => k === 'drawGuess').length), 1, 'فقد ضغطة الإرسال عند إغلاق لوحة المفاتيح');
  assert.equal(await input.inputValue(), '');
  await mate.setViewportSize({ width: 375, height: 710 });
  console.log('✓ الرسم والإجابة والإرسال معاً في مساحة ٣٢٠×٢٧٥');
  await button(ref, 'إيقاف').click();
  await drawer.locator('#drawPhone .ds-canvas-note').waitFor();
  await drawer.evaluate(() => { window.delaySync = true; sent.length = 0; });
  await button(ref, 'استئناف').click();
  await drawer.waitForFunction(() => window.savedSync);
  await line(90);
  assert.ok(!await drawer.evaluate(() => sent.includes('begin')));
  await drawer.evaluate(() => { window.delaySync = false; socket.onmessage(savedSync); });
  await synced();
  assert.ok(first === await identical());
  console.log('✓ إيقاف الحكم واستئنافه بانتظار مزامنة الورقة');

  await startLine(100);
  await drawer.waitForFunction(() => sent.includes('pts'));
  await drawer.evaluate(() => socket.close());
  await drawer.locator('#returning').waitFor();
  await touch('touchEnd');
  await canvas(drawer).waitFor();
  await synced();
  const restored = await identical();
  assert.ok(restored !== first);
  await line(155);
  assert.ok(restored !== await identical(), 'فُقدت أول لمسة بعد الاتصال');
  await button(drawer, 'تراجع').click();
  assert.ok(restored === await identical());
  console.log('✓ تطابق رسم الحكم والتلفاز والجوالات بعد انقطاع أثناء اللمس ثم رسم وتراجع');

  // تنفصل الورقة بينما الإصبعان عليها. يُستعاد حجم العرض لا إيماءة التكبير القديمة.
  const box = await canvas(drawer).boundingBox();
  const pinch = (type, gap) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [-1, 1].map((sign, i) => ({
    id: i + 1, x: box.x + box.width / 2 + sign * gap, y: box.y + box.height / 2,
  })) });
  await pinch('touchStart', 35);
  await pinch('touchMove', 72);
  const transform = () => canvas(drawer).evaluate(c => c.style.transform);
  await drawer.locator('#drawPhone .ds-canvas-reset').waitFor();
  const zoom = await transform();
  assert.ok(zoom && (await canvas(drawer).boundingBox()).width > box.width * 1.5);
  await drawer.evaluate(() => socket.close());
  await drawer.locator('#returning').waitFor();
  await touch('touchEnd');
  await canvas(drawer).waitFor();
  await synced();
  assert.equal(await transform(), zoom);
  assert.ok(restored === await identical());
  await touch('touchStart', box.x + 100, box.y + 80);
  await touch('touchMove', box.x + 146, box.y + 104);
  await touch('touchEnd');
  assert.equal(await transform(), zoom);
  assert.ok(restored !== await identical(), 'عُدّت أول لمسة استمراراً لتكبير قديم');
  await button(drawer, 'الحجم الأصلي').click();
  assert.equal(await transform(), '');
  await button(drawer, 'تراجع').click();
  assert.ok(restored === await identical());
  assert.ok(!await drawer.evaluate(() => sent.includes('reset')));
  assert.deepEqual(errors, []);
  console.log('✓ احتفظت الورقة بالتكبير بعد انقطاع والإصبعان عليها ثم رسمت أول لمسة في موضعها');
}

async function main() {
  const server = fork(resolve(root, 'server/index.js'), ['--host', '127.0.0.1', '--port', '38597', '--no-save', '--no-tunnel', '--no-port-file', '--read-only-banks'], { cwd: root, silent: true });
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
