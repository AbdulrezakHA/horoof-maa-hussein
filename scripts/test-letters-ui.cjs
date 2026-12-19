/** تلفاز محلي وجوالات باللمس: الاستعداد، الحقيقة، المخادع، حروف ومراجعة خلية. */
const { chromium } = require('playwright-core');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { resolve } = require('node:path');
const { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');
const { clippedText } = require('./ui-server.cjs');
const root = resolve(__dirname, '..');
const button = (p, name) => p.getByRole('button', { name, exact: true });
const errors = [];
const nearRound = process.argv.includes('--near');
const checkReady = process.argv.includes('--readiness');
const checkRoles = process.argv.includes('--roles');
const checkDraw = process.argv.includes('--draw');
const checkFib = process.argv.includes('--fib');
const longFact = 'نص معلومة طويلة للتأكد من وضوح القراءة والقدرة على تسجيل الإجابة على الجوال. '.repeat(3).slice(0, 220);
const longWhy = 'تفسير المعلومة السابقة يظهر بعد تسجيل القرار، ويبقى مقروءاً عند انتقال الدور إلى الفريق التالي. '.repeat(3).slice(0, 220).trimEnd().padEnd(220, '…');
const fibSample = {
  text: 'معلومة طويلة للتأكد من إمكان قراءة السؤال وكتابة الجواب دون فقدان الوقت. '.repeat(3).slice(0, 200),
  answer: 'إجابة السؤال التجريبي', alts: ['الرد الصحيح'],
  fakes: ['السفر', 'الصيف', 'المطر', 'السباحة', 'الثلج', 'الشتاء'], hard: true,
};
let browser, base;

async function page(path, tv = false) {
  const p = await browser.newPage({ viewport: tv ? { width: 1280, height: 720 } : { width: 320, height: 460 }, hasTouch: !tv });
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
    if (typeof payload !== 'string' || !payload.startsWith('{')) return;
    const msg = JSON.parse(payload);
    if (msg.t === 'state') p.latest = msg.state;
  }));
  if (tv && process.argv.includes('--compat')) await p.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (...args) => args[0] !== 'scale' && supports(...args);
  });
  await require('./ui-server.cjs').localPage(p, base);
  await p.goto(base + path);
  return p;
}

async function visible(p, selector) {
  const el = p.locator(selector);
  await el.waitFor();
  const box = await el.boundingBox();
  const { width, height } = p.viewportSize();
  if (box.y < 0 || box.y + box.height > height) console.error(await el.evaluate(e => Array.from(e.parentElement.children, child => {
    const { y, height } = child.getBoundingClientRect();
    return [child.className, y, height];
  })));
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
    `${selector} خارج ${width}×${height}: ${JSON.stringify(box)}`);
  return box;
}

async function setting(h, index, value) {
  const option = h.locator('#hostTools select').nth(index);
  if (await option.inputValue() === value) return;
  const old = await option.elementHandle();
  await option.selectOption(value);
  await h.waitForFunction(el => !el.isConnected, old);
}

async function individual(tv, h, dir) {
  for (const [name, panel, count, folder] of [['الجواب المخادع', '#fibScreen', 1, 'الجواب_المخادع'], ['في بينا غريب', '#ghareebScreen', 2, 'في_بينا_غريب']]) {
    await button(h, name).tap();
    await setting(h, 0, 'ffa');
    await button(h, 'الانتقال إلى الاستعداد').tap();
    await tv.locator(panel).waitFor();
    await h.locator('#hostSheet').waitFor({ state: 'hidden' });
    const r = tv.latest.session.readiness;
    assert.equal(r.individualNeed, count);
    assert.equal(!!r.issue, nearRound);
    for (const [p, sel] of [[tv, panel], [h, '#app']]) {
      const text = await p.locator(sel).innerText();
      assert.ok(text.includes(`ينقصنا ${count} للبدء`) && text.includes(r.issue), text);
      assert.equal(await button(p, 'مستعد').count(), 0);
    }
    await h.locator('#hostOpen').tap();
    await button(h, 'العودة إلى قائمة الألعاب').tap();
    await tv.locator('#hubScreen').waitFor();
    if (nearRound) {
      if (panel === '#fibScreen') await fibBank(dir);
      else copyFolder(dir, `presets/${folder}`);
    }
  }
  console.log(`✓ الاستعداد الفردي في المخادع والغريب${nearRound ? ' مع نقص المحتوى في الوقت نفسه' : ''}`);
}

async function readiness(tv, h, full) {
  const failures = [];
  const screens = [
    ['حروف مع حسين', '#buzzBannerText', 1], ['كذبة ولا حقيقة؟', '#truthScreen', 1],
    ['الجواب المخادع', '#fibScreen', 1], ['في بينا غريب', '#ghareebScreen', 3],
    ['الأسماء السرّية', '#codenamesScreen', 2], ['الكلمة الممنوعة', '#tabooScreen', 2],
    ['خربشة', '#drawScreen', 2], ['سمّيها', '#photosScreen', 1],
    ['مين شافها أول؟', '#photosScreen', 1], ['قطعة قطعة', '#photosScreen', 1],
  ];
  for (const [title, panel, count] of screens) {
    await button(h, title).tap();
    if (panel === '#fibScreen' || panel === '#ghareebScreen') await setting(h, 0, 'teams');
    await button(h, 'الانتقال إلى الاستعداد').tap();
    await tv.locator(panel).waitFor();
    await h.locator('#hostSheet').waitFor({ state: 'hidden' });
    assert.equal(await button(h, 'مستعد').count(), Number(full), title);
    await h.locator('#hostOpen').tap();
    await button(h, 'عرض رمز الدخول على التلفاز').tap();
    await visible(tv, '#readyCode');
    assert.equal(await tv.locator('#lobbyPairCode').isVisible(), false);
    const r = tv.latest.session.readiness;
    assert.deepEqual(r.need, full ? {} : count === 1 ? { b: 1 } : { a: count - 1, b: count }, title);
    assert.equal(r.waiting.length, full ? 6 : 1, title);
    assert.equal(r.issue, '', title);
    assert.equal(await tv.locator('#timerOverlay:visible, .ds-timebar:visible, #qText:not(:empty):visible, .ds-qpanel-text:not(:empty):visible').count(), 0, title);
    const url = await tv.locator('#readyCodeImage').getAttribute('data-url');
    if (url) {
      const dest = new URL(url);
      assert.deepEqual([dest.pathname, dest.search, dest.hash], ['/play', '?room=main', '']);
      await visible(tv, '#readyCodeImage');
    } else assert.equal(await tv.locator('#readyCodeRoute').textContent(), 'لا يوجد رابط متاح حالياً');
    for (const [p, sel] of [[tv, panel], [h, '#app']]) {
      const text = await p.locator(sel).innerText();
      if (full) {
        if (p === tv && ['عبد الرحمن', 'سالم', 'السالم 0', 'السالم 1', 'السالم 2', 'السالم 3', 'الجوال'].some(s => !text.includes(s))) failures.push(`${title} · ${sel}: ${text.slice(-140)}`);
        continue;
      }
      for (const [team, need] of [['الأول', count - 1], ['الثاني', count]]) {
        if (need && !text.includes(`الفريق ${team} · ينقصه ${need}`)) failures.push(`${title} · ${sel}: ${text.slice(-125)}`);
      }
    }
    const clipped = await clippedText(tv, panel);
    if (clipped.length) failures.push(`${title} · نص محجوب: ${clipped.join(' / ')}`);
    if (full) {
      await h.locator('#hostClose').tap();
      await button(h, 'مستعد').tap();
      await tv.waitForFunction(s => !document.querySelector(s).innerText.includes('عبد الرحمن'), panel);
      assert.equal(tv.latest.session.readiness.waiting.length, 5, title);
      assert.equal(await tv.locator('#readyCode').isVisible(), true);
      await h.locator('#hostOpen').tap();
    }
    await button(h, 'العودة إلى قائمة الألعاب').tap();
    await tv.locator('#hubScreen').waitFor();
    assert.equal(await tv.locator('#readyCode').isVisible(), false);
  }
  assert.deepEqual(failures, []);
  console.log(`✓ ${full ? 'انتظار استعداد ستة لاعبين' : 'النقص'} على التلفاز وجوال المضيف مع رمز دخول اللاعبين في الألعاب العشر`);
}

async function reassignment(tv, phones) {
  const [h] = phones;
  const pages = new Map(await Promise.all(phones.map(async p => [await p.evaluate(() => localStorage.getItem('horoof-player-id')), p])));
  for (const [title, field, option, panel, role, message] of [
    ['كذبة ولا حقيقة؟', 2, 'phone', '#truthScreen', 'recorder', 'أنت تسجّل ما يقوله فريقك'],
    ['سمّيها', 0, 'typing', '#photosScreen', 'corrector', 'أنت المصحّح'],
  ]) {
    await button(h, title).tap();
    await setting(h, field, 'spoken');
    await button(h, 'الانتقال إلى الاستعداد').tap();
    await tv.locator(panel).waitFor();
    await h.locator('#hostOpen').tap();
    await button(h, 'عرض رمز الدخول على التلفاز').tap();
    await h.locator('#hostClose').tap();
    await visible(tv, '#readyCode');
    const id = tv.latest.session.readiness[role];
    const original = pages.get(id);
    await original.getByText(message, { exact: false }).waitFor();
    assert.deepEqual(await clippedText(tv, panel), []);
    const mates = [...pages].filter(([other]) => other !== id && tv.latest.players[other].team === tv.latest.players[id].team);
    for (const [, p] of mates) {
      await button(p, 'مستعد').tap();
      await button(p, 'مستعد').waitFor({ state: 'hidden' });
    }
    const duty = role === 'recorder' ? 'يسجّل الاختيار: ' : 'المصحّح: ';
    const label = duty + tv.latest.players[id].name;
    await tv.locator(panel).getByText(label, { exact: false }).waitFor();
    await original.goto('about:blank');
    await tv.locator(panel).getByText(label, { exact: false }).waitFor({ state: 'hidden' });
    const r = tv.latest.session.readiness;
    const replacement = pages.get(r[role]);
    assert.ok(mates.some(([, p]) => p === replacement));
    assert.equal(r.waiting.length, 4);
    await replacement.getByText(message, { exact: false }).waitFor();
    assert.deepEqual(await clippedText(tv, panel), []);
    await button(replacement, 'مستعد').tap();
    await button(replacement, 'مستعد').waitFor({ state: 'hidden' });
    assert.equal(replacement.latest.session.readiness.waiting.length, 3);
    await original.goto(base + '/play');
    await original.getByText(message, { exact: false }).waitFor();
    await button(replacement, 'مستعد').waitFor();
    assert.equal(replacement.latest.session.readiness.waiting.length, 5);
    assert.equal(replacement.latest.truth.item, null);
    assert.equal(replacement.latest.photos.rapid.photo, null);
    await h.locator('#hostOpen').tap();
    await button(h, 'العودة إلى قائمة الألعاب').tap();
    await tv.locator('#hubScreen').waitFor();
    await button(h, title).tap();
    await setting(h, field, option);
    console.log(`✓ ${title}: عودة زرّ الاستعداد بعد انتقال الدور للبديل ثم عودة صاحبه، مع رمز الدخول وستة أسماء`);
  }
}

async function fibBank(dir) {
  if (!checkFib) return copyFolder(dir, 'presets/الجواب_المخادع');
  const { serializeFib } = await import('../server/fib-questions.js');
  const folder = resolve(dir, 'presets/الجواب_المخادع');
  mkdirSync(folder, { recursive: true });
  writeFileSync(resolve(folder, 'اختبار.tsv'), serializeFib({ questions: [fibSample] }));
}

async function fibMatch(tv, h, b) {
  const { buildFibDeck } = await import('../server/fib-questions.js');
  await button(h, 'الجواب المخادع').tap();
  await setting(h, 0, 'ffa');
  await setting(h, 1, 'rounds');
  await setting(h, 2, '1');
  await button(h, 'الانتقال إلى الاستعداد').tap();
  await Promise.all([h, b].map(p => button(p, 'مستعد').tap()));
  const input = p => p.locator('#fibPhone input');
  await input(h).waitFor();
  assert.deepEqual(await clippedText(tv, '#fibScreen'), []);
  const text = await tv.locator('#fibScreen .ds-qpanel-text').textContent();
  const { answer } = nearRound ? fibSample : buildFibDeck().find(q => q.text === text);
  if (nearRound) assert.equal(text, fibSample.text);
  const write = async (p, value) => {
    assert.equal(await p.locator('#fibPhone .ds-qpanel-text').textContent(), text);
    if (!await input(p).evaluate(el => el === document.activeElement)) await input(p).tap();
    await p.setViewportSize({ width: 320, height: 275 });
    await input(p).fill(value);
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const sel of ['input', 'button:text-is("قدّم الجواب")', '.ds-qpanel-text', '.ds-cluster--timer']) await visible(p, '#fibPhone ' + sel);
    await button(p, 'قدّم الجواب').tap();
  };
  await write(h, nearRound ? fibSample.alts[0] : answer);
  await h.getByText('هذا هو الجواب الصحيح!', { exact: true }).waitFor();
  for (const viewer of [tv, b]) {
    assert.equal(viewer.latest.fib.myFound, false);
    assert.deepEqual(viewer.latest.fib.rejected, {});
    assert.equal(viewer.latest.fib.myRejected, '');
    assert.ok(!viewer.latest.fib.question.answer);
    if (nearRound) assert.ok(!JSON.stringify(viewer.latest.fib).includes(fibSample.alts[0]));
  }
  const first = 'جواب قبل التعديل';
  await input(h).fill(first);
  const hint = h.getByText('هذا هو الجواب الصحيح!', { exact: true });
  assert.equal(await hint.isVisible(), false, 'يختفي الردّ فور تغيير المسودة');
  await h.setViewportSize({ width: 320, height: 460 });
  await h.locator('#hostOpen').tap();
  await button(h, 'طلب إيقاف فوري').tap();
  await Promise.all([h, b].map(p => button(p, 'أوافق').tap()));
  await Promise.all([h, b].map(p => button(p, 'مستعد للاستئناف').waitFor()));
  for (const p of [h, b]) assert.equal(await p.locator('#fibPhone input, #fibPhone .ds-qpanel-text').count(), 0);
  await Promise.all([h, b].map(p => button(p, 'مستعد للاستئناف').tap()));
  assert.equal(await input(h).inputValue(), first, 'الاستئناف يحفظ المسودة دون إرجاع الجواب المرفوض');
  assert.equal(await hint.isVisible(), false, 'عند الاستئناف لا يظهر ردّ النص السابق فوق المسودة');
  assert.equal(await input(b).inputValue(), '');
  await write(h, first);
  await button(h, 'تعديل الجواب').tap();
  assert.equal(await input(h).inputValue(), first);
  assert.equal(await h.getByText('هذا هو الجواب الصحيح!', { exact: true }).count(), 0, 'لا تصف المسودة المزيفة بأنها صحيحة');
  if (nearRound) {
    await write(h, answer);
    await h.getByText('هذا هو الجواب الصحيح!', { exact: true }).waitFor();
    assert.equal(await input(h).inputValue(), answer);
  }
  const fake = 'جواب للتجربة من المضيف';
  await write(h, fake);
  await h.getByText(`وصل جوابك: «${fake}»`).waitFor();
  for (const viewer of [tv, b]) assert.ok(!(await viewer.locator('body').innerText()).includes(fake));
  await write(b, 'تجربة أخرى للخصم');
  await Promise.all([h, b].map(p => p.getByText('انتهى الجميع — لا تعديل الآن.', { exact: true }).waitFor()));
  for (const p of [h, b]) assert.ok(await button(p, 'تعديل الجواب').isDisabled());
  await Promise.all([h, b].map(p => p.setViewportSize({ width: 320, height: 460 })));
  await button(h, answer).tap();
  assert.ok(!tv.latest.fib.options.some(o => o.text === first));
  await button(b, fake).tap();
  await tv.locator('#fibScreen .ds-option.is-right').waitFor();
  assert.deepEqual(await clippedText(tv, '#fibScreen'), []);
  assert.equal(await tv.locator('#fibScreen .ds-option.is-right .ds-option-text').textContent(), answer);
  await tv.locator('#fibScreen .ds-rank').waitFor({ timeout: 20000 });
  await tv.locator('#fibScreen .ds-winner').waitFor({ timeout: 15000 });
  assert.match(await tv.locator('#fibScreen .ds-winner').innerText(), /عبد الرحمن/);
  assert.equal(await tv.locator('#fibScreen .ds-cluster--timer').count(), 0);
  await h.locator('#hostOpen').tap();
  await button(h, 'العودة إلى قائمة الألعاب').tap();
  console.log(`✓ المخادع: ردّ خاص، استعادة المسودة، قفل التعديل بعد اكتمال الجميع، سؤال من ${text.length} حرفاً وتصويت وكشف وترتيب وفوز تلقائي`);
}

async function drawMatch(tv, phones) {
  const { loadDrawWords } = await import('../server/draw-words.js');
  const { answerIndex, correctForms, matchAnswer } = await import('../shared/answers.js');
  const index = answerIndex(loadDrawWords());
  const [h] = phones;
  const byId = new Map();
  for (const p of phones) byId.set(await p.evaluate(() => localStorage.getItem('horoof-player-id')), p);
  const ready = ids => Promise.all(ids.map(id => button(byId.get(id), 'مستعد').tap()));
  const night = tv.latest.night;
  await button(h, 'خربشة').tap();
  await setting(h, 0, 'typing');
  await setting(h, 1, '5');
  await setting(h, 2, '30');
  await button(h, 'الانتقال إلى الاستعداد').tap();
  await ready([...byId.keys()]);
  async function turn() {
    await tv.locator('#drawScreen').getByText(/الرسام:/).waitFor();
    const d = tv.latest.draw;
    const artist = byId.get(d.drawer.id);
    const team = [...byId.keys()].filter(id => tv.latest.players[id].team === d.turnTeam);
    assert.deepEqual(tv.latest.session.readiness.waiting.sort(), team.sort());
    assert.ok([tv, ...phones].every(p => !p.latest.draw.choices.length && !p.latest.draw.card));
    await ready(team);
    const pick = artist.locator('#drawPhone .ds-pick--hard');
    await pick.waitFor();
    assert.equal(artist.latest.draw.choices.length, 3);
    assert.ok([tv, ...phones].every(p => p === artist || !p.latest.draw.choices.length));
    await pick.tap();
    await artist.locator('#drawPhone canvas').first().waitFor();
    await artist.locator('#drawPhone .ds-canvas-note').waitFor({ state: 'hidden' });
    await tv.locator('#drawScreen canvas').waitFor();
    assert.deepEqual(await clippedText(tv, '#drawScreen'), []);
    assert.ok([tv, ...phones].every(p => p === artist || !p.latest.draw.card?.word));
    const card = artist.latest.draw.card;
    const near = [...(card.near || []), ...correctForms(card).flatMap(s => [s.slice(0,-1), s + 'ز', s + 'زز', s + 'ززز'])]
      .find(s => matchAnswer(card, s, { index }).status === 'near');
    assert.ok(near, card.word);
    return { artist, mate: byId.get(team.find(id => id !== d.drawer.id)), near, word: card.word };
  }
  const write = async (p, text) => {
    const field = p.locator('#drawPhone form input');
    await field.tap();
    await p.setViewportSize({ width: 320, height: 275 });
    await field.fill(text);
    await p.locator('#drawPhone form button').tap();
  };
  const closeGuess = async (p, text) => {
    const until = tv.latest.draw.timer.endsAt;
    await write(p, text);
    await p.locator('#drawPhone output').filter({ hasText: 'اقتربت' }).waitFor();
    for (const item of ['canvas', 'form input', 'form button', 'output']) await visible(p, '#drawPhone ' + item);
    assert.ok(await p.locator('#drawPhone input').evaluate(el => el === document.activeElement));
    assert.equal(p.latest.draw.timer.endsAt, until);
    assert.ok([tv, ...phones].every(other => other === p || !other.latest.draw.guesses.some(g => g.stage === p.latest.draw.phase)));
  };
  const restore = p => p.setViewportSize({ width: 320, height: 460 });
  const { artist, mate, near, word } = await turn();
  await closeGuess(mate, near);
  const canvas = mate.locator('#drawPhone canvas');
  const blank = await canvas.evaluate(c => c.toDataURL());
  await artist.locator('#drawPhone canvas').first().tap();
  await mate.waitForFunction(src => document.querySelector('#drawPhone canvas').toDataURL() !== src, blank);
  await visible(mate, '#drawPhone canvas');
  await restore(mate);
  const hint = mate.locator('#drawPhone button').filter({ hasText: /تلميح:/ });
  await hint.tap({ timeout: 12000 });
  await mate.locator('#drawPhone button').filter({ hasText: /للتأكيد/ }).tap();
  await tv.locator('#drawScreen .ds-chip').waitFor();
  assert.equal(tv.latest.draw.hints.length, 1);
  assert.deepEqual(await clippedText(tv, '#drawScreen'), []);
  await tv.locator('#drawScreen').getByText(/فرصة السرقة/).waitFor({ timeout: 32000 });
  const id = tv.latest.draw.answerer.id;
  const thief = byId.get(id);
  const team = tv.latest.players[id].team;
  assert.deepEqual(tv.latest.session.readiness.waiting, [id]);
  assert.equal(tv.latest.draw.timer.remaining, 15000);
  assert.equal(await tv.locator('#drawScreen canvas').isVisible(), false);
  await ready([id]);
  await thief.getByPlaceholder('جوابكم').waitFor();
  assert.deepEqual(await clippedText(tv, '#drawScreen'), []);
  await thief.waitForFunction(src => document.querySelector('#drawPhone canvas').toDataURL() !== src, blank);
  await closeGuess(thief, near);
  assert.equal(thief.latest.draw.retried, true);
  await thief.keyboard.insertText(word);
  await button(thief, 'أرسل الجواب').tap();
  await restore(thief);
  await tv.locator('#drawScreen .ds-word').waitFor();
  assert.equal(tv.latest.draw.score[team], 1);
  assert.equal(tv.latest.draw.result.how, 'steal');
  assert.deepEqual(await clippedText(tv, '#drawScreen'), []);
  const next = await turn();
  await write(next.mate, next.word);
  await restore(next.mate);
  await tv.locator('#drawScreen .ds-word').waitFor();
  assert.equal(tv.latest.draw.score[team], 5);
  assert.deepEqual(tv.latest.night, night);
  await tv.locator('#drawScreen .ds-winner').waitFor();
  assert.equal(tv.latest.draw.winner, team);
  assert.deepEqual(tv.latest.night, { ...night, [team]: night[team] + 1 });
  await h.locator('#hostOpen').tap();
  await button(h, 'العودة إلى قائمة الألعاب').tap();
  await tv.locator('#hubScreen').waitFor();
  console.log('✓ خربشة: رسم حي أثناء الكتابة، تلميح ثم استعداد السرقة وإعادة ضمن وقتها، وفوز بعد الدور الثاني');
}

async function roleMatches(tv, phones) {
  const [h] = phones;
  const byId = new Map();
  for (const p of phones) byId.set(await p.evaluate(() => localStorage.getItem('horoof-player-id')), p);
  assert.equal(byId.size, phones.length);
  const ready = ids => Promise.all(ids.map(id => button(byId.get(id), 'مستعد').tap()));
  const start = async (title, mode) => {
    await button(h, title).tap();
    await setting(h, 0, mode);
    await button(h, 'الانتقال إلى الاستعداد').tap();
    await ready([...byId.keys()]);
  };
  const menu = async () => {
    await h.locator('#hostOpen').tap();
    await button(h, 'العودة إلى قائمة الألعاب').tap();
    await tv.locator('#hubScreen').waitFor();
  };
  const keyboard = async (p, selector, value) => {
    await p.locator(selector).tap();
    await p.setViewportSize({ width: 320, height: 275 });
    await p.locator(selector).fill(value);
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await visible(p, selector);
  };
  const restoreSize = p => p.setViewportSize({ width: 320, height: 460 });
  await start('الكلمة الممنوعة', '3');
  await tv.locator('#tabooScreen').getByText(/الشارح:/).waitFor();
  assert.ok([tv, ...phones].every(p => !p.latest.taboo.card));
  await ready(tv.latest.session.readiness.waiting);
  await tv.locator('#tsRing').waitFor();
  const { describer, turnTeam } = tv.latest.taboo;
  const speaker = byId.get(describer.id);
  const voters = phones.filter(p => p !== speaker);
  const opponent = [...byId].find(([id]) => tv.latest.players[id].team !== turnTeam)[1];
  const transfer = async (from, to) => {
    if (from === to) return;
    const id = [...byId].find(([, p]) => p === to)[0];
    await from.locator('#hostOpen').tap();
    const player = tv.latest.players[id];
    const row = from.locator('#hostTools .ds-cluster--between').filter({
      has: from.getByText(`${player.name} · ${tv.latest.teams[player.team].name}`, { exact: true }),
    });
    from.once('dialog', d => d.accept());
    await button(row, 'نقل الاستضافة').tap();
    await to.locator('#hostOpen').waitFor();
    await from.locator('#hostSheet').waitFor({ state: 'hidden' });
  };
  const checkCard = async () => {
    await visible(speaker, '#tabooPhone .ds-word');
    await visible(speaker, '#tabooPhone button:text-is("إجابة صحيحة")');
    await visible(speaker, '#tabooPhone .ds-duo button:last-child');
    await visible(speaker, '#tpClock');
    assert.deepEqual(await clippedText(tv, '#tabooScreen'), []);
  };
  await transfer(h, speaker);
  await checkCard();
  const current = speaker.latest.taboo.card;
  assert.ok(current.word && current.forbidden.length);
  for (const [id, p] of [[null, tv], ...byId]) {
    if (p === speaker) continue;
    if (id) await p.locator('#tpClock').waitFor();
    const { card } = p.latest.taboo;
    assert.ok(!card.word);
    if (id && tv.latest.players[id].team !== turnTeam) assert.deepEqual(card.forbidden, current.forbidden);
    else assert.ok(!card.forbidden);
  }
  await transfer(speaker, opponent);
  await visible(opponent, '#tabooPhone select');
  await visible(opponent, '#tabooPhone button:text-is("اعتراض")');
  await opponent.locator('#tabooPhone select').selectOption('letter');
  const originalDeadline = speaker.latest.taboo.timer.endsAt;
  await button(opponent, 'اعتراض').tap();
  for (const p of [tv, ...phones]) {
    const panel = p === tv ? '#tabooScreen' : '#tabooPhone';
    await p.locator(panel).getByText('ذكر حرفاً من الكلمة').waitFor();
    await visible(p, panel + ' .ds-pill--sun');
    const { trial, card, timer } = p.latest.taboo;
    assert.equal(card, null);
    assert.equal(timer.running, false);
    assert.equal(trial.total, voters.length);
    assert.ok(!trial.votes);
    if (p === speaker || p === tv) assert.equal(await p.locator(panel + ' button').count(), 0);
    else for (const label of ['ثبتت المخالفة', 'لا توجد مخالفة']) await visible(p, `${panel} button:text-is("${label}")`);
  }
  assert.deepEqual(await clippedText(tv, '#tabooScreen'), []);
  const frozen = tv.latest.taboo.timer.remaining;
  assert.ok(frozen > 0 && frozen <= tv.latest.taboo.turnSeconds * 1000);
  await transfer(opponent, speaker);
  const majority = Math.floor(voters.length / 2) + 1;
  for (const p of voters.slice(0, majority)) await button(p, 'لا توجد مخالفة').tap();
  await tv.locator('#tabooScreen').getByText(/رُفض الاعتراض/).waitFor();
  await checkCard();
  assert.deepEqual(speaker.latest.taboo.card, current);
  assert.ok(tv.latest.taboo.timer.endsAt > originalDeadline);
  for (const p of phones) {
    assert.equal(p.latest.taboo.myFailures, Number(p === opponent));
    assert.equal(p.latest.taboo.canChallenge, false);
  }
  await transfer(speaker, h);
  for (let n = 1; n <= 3; n++) {
    await button(speaker, 'إجابة صحيحة').tap();
    await tv.locator(`#tabooScreen .ds-team-${turnTeam} .ds-score:text-is("${n}")`).waitFor();
  }
  await tv.locator('#tabooScreen .ds-winner').waitFor();
  assert.equal(tv.latest.taboo.winner, turnTeam);
  await menu();
  console.log('✓ الممنوعة: نقل الاستضافة للشارح والمعترض، سرية المحاكمة، رفض الاعتراض وعودة البطاقة ثم الفوز');

  await start('الأسماء السرّية', 'typed');
  await tv.locator('#codenamesScreen').getByText(/التلميح ·/).waitFor();
  const c = tv.latest.codenames;
  const spyId = c.spies[c.turnTeam].id;
  const spy = byId.get(spyId);
  assert.equal(c.cards.length, 0);
  await ready([spyId]);
  await spy.locator('#cnPhoneClue').waitFor();
  for (const p of [tv, ...phones]) {
    await p.locator('.ds-spycard:visible').first().waitFor();
    const hasKey = p.latest.codenames.cards.every(k => k.kind);
    assert.equal(hasKey, Object.values(c.spies).some(s => byId.get(s.id) === p));
    assert.equal(await p.locator('.ds-spycard--black:visible').count(), Number(hasKey));
  }
  await keyboard(spy, '#cnPhoneClue', 'كلمة ثانية');
  await visible(spy, '#codenamesPhone .ds-hint:text-is("التلميح كلمة واحدة فقط")');
  for (const sel of ['.ds-stepper', 'button:text-is("أرسل التلميح")', '.ds-pill--dark']) await visible(spy, '#codenamesPhone ' + sel);
  const clue = 'تجريبي'.padEnd(32, 'م');
  await spy.locator('#cnPhoneClue').fill(clue);
  await button(spy, 'أكثر').tap();
  assert.ok(await spy.locator('#cnPhoneClue').evaluate(el => el === document.activeElement));
  await button(spy, 'أرسل التلميح').tap();
  await restoreSize(spy);
  await tv.locator('#codenamesScreen').getByText(/التخمين ·/).waitFor();
  assert.equal(tv.latest.codenames.clue, null);
  await ready(tv.latest.session.readiness.waiting);
  await tv.locator('#codenamesScreen .ds-clue-word').waitFor();
  assert.equal(tv.latest.codenames.clue.word, clue);
  assert.deepEqual(await clippedText(tv, '#codenamesScreen'), []);
  assert.equal(tv.latest.codenames.clue.count, 2);
  const picker = byId.get(c.participants.find(id => id !== spyId && tv.latest.players[id].team === c.turnTeam));
  const black = spy.latest.codenames.cards.findIndex(k => k.kind === 'black');
  await picker.locator('#codenamesPhone .ds-spycard').nth(black).tap();
  await picker.getByRole('button', { name: /^اكشف/ }).tap();
  await tv.locator('#codenamesScreen').getByText('الخصم كشف البطاقة السوداء').waitFor();
  assert.equal(tv.latest.codenames.winReason, 'black');
  await menu();
  console.log('✓ مفتاح الجاسوسين وحدهما، التلميح وتغيير العدد باللمس ثم الترشيح والكشف ونهاية الخريطة');

  await start('في بينا غريب', 'ffa');
  for (let n = 1; n <= 3; n++) {
    await tv.locator('#ghareebScreen h2').filter({ hasText: /يسأل/ }).waitFor();
    const g = tv.latest.ghareeb;
    assert.equal(g.n, n);
    await ready([g.askerId, g.targetId]);
    await button(byId.get(g.targetId), 'أجبت').waitFor();
    if (n < 3) {
      await button(byId.get(g.targetId), 'أجبت').tap();
      await button(byId.get(g.askerId), 'سألت').tap();
    }
  }
  for (const p of phones) await p.locator('.ds-dock:visible').waitFor();
  const odd = phones.find(p => phones.every(other => p === other || other.latest.ghareeb.myWord !== p.latest.ghareeb.myWord));
  const innocent = [...byId].find(([,p]) => p !== odd);
  const common = innocent[1].latest.ghareeb.myWord;
  assert.ok(odd && common);
  const victim = tv.latest.players[innocent[0]].name;
  await h.locator('.ds-dock:visible').click({ delay: 1650 });
  await tv.locator('#ghareebScreen').getByText('التصويت مفتوح').waitFor();
  await Promise.all(phones.map(p => button(p, p === innocent[1] ? 'تخطّي' : victim).tap()));
  await tv.locator('#ghareebScreen').getByText(/بانتظار استعداد الغريب/).waitFor();
  assert.equal(tv.latest.ghareeb.until, 0);
  for (const p of [tv, ...phones]) {
    if (p === odd) continue;
    if (p !== tv) await p.locator('#ghareebPhone').getByText(/بانتظار استعداد الغريب/).waitFor();
    assert.deepEqual(p.latest.session.readiness.waiting, []);
    assert.ok(!p.latest.ghareeb.odd.a && !p.latest.ghareeb.word);
    assert.deepEqual(p.latest.ghareeb.ballots.all, {});
    assert.equal(await button(p, 'مستعد').count(), 0);
  }
  await button(odd, 'مستعد').tap();
  await keyboard(odd, '#ghareebPhone input', common.padEnd(80, 'ـ'));
  for (const sel of ['.ds-banner', 'button:text-is("أرسل التخمين")', '.ds-pill--sun']) await visible(odd, '#ghareebPhone ' + sel);
  await button(odd, 'أرسل التخمين').tap();
  await restoreSize(odd);
  await tv.locator('#ghareebScreen').getByText(/الغريب عرف الكلمة/).waitFor();
  assert.deepEqual(await clippedText(tv, '#ghareebScreen'), []);
  assert.equal(tv.latest.ghareeb.phase, 'over');
  assert.equal(tv.latest.ghareeb.guessOk, true);
  await menu();
  console.log('✓ أدوار الغريب، تصويت سري، استعداد خاص وتخمين من ٨٠ حرفاً باللمس ثم كشف النتيجة');
}

function copyFolder(dir, name) {
  mkdirSync(resolve(dir, name), { recursive: true });
  for (const f of readdirSync(resolve(root, name), { withFileTypes: true })) {
    const file = `${name}/${f.name}`;
    if (f.isDirectory()) copyFolder(dir, file);
    else if (f.isFile()) writeFileSync(resolve(dir, file), readFileSync(resolve(root, file)));
  }
}

// سؤالان لكل حرف ليمكن إلغاء أحدهما بالتصويت دون تغيير قرعة الخادم.
async function prepare(dir, bank) {
  const { serializeSheet } = await import('../server/presets.js');
  const { correctForms } = await import('../shared/answers.js');
  const { letterOfAnswer } = await import('../shared/letters.js');
  const rows = Object.entries(bank).flatMap(([letter, list]) => {
    const pair = list.filter(q => correctForms(q).some(s => letterOfAnswer(s) === letter) &&
      correctForms(q).some(s => letterOfAnswer(s) !== letter)).sort((a,b) => b.text.length - a.text.length).slice(0, 2);
    assert.equal(pair.length, 2, `يلزم بديل بحرف مختلف لسؤالين بحرف ${letter}`);
    return pair.map(row => ({ ...row, letter }));
  });
  const copy = name => writeFileSync(resolve(dir, name), readFileSync(resolve(root, name)));
  for (const name of ['server', 'shared', 'public']) copyFolder(dir, name);
  const { serializeTruth } = await import('../server/truth-statements.js');
  const facts = resolve(dir, 'presets/كذبة_ولا_حقيقة');
  mkdirSync(facts, { recursive: true });
  const items = [1, 2, 3, 4].map(i => ({ text: longFact.slice(0, 218) + ' ' + i, why: longWhy, truth: true, level: 'easy' }));
  writeFileSync(resolve(facts, 'معلومات طويلة.tsv'), serializeTruth({ items }));
  if (checkReady || checkRoles) copyFolder(dir, 'presets/الأسماء_السرية');
  if (checkRoles) {
    const { buildTabooDeck, serializeTaboo } = await import('../server/taboo-packs.js');
    const cards = buildTabooDeck().sort((a,b) => b.word.length - a.word.length).slice(0, 4);
    const folder = resolve(dir, 'presets/الكلمة_الممنوعة');
    mkdirSync(folder, { recursive: true });
    writeFileSync(resolve(folder, 'بطاقات متعددة الكلمات.tsv'), serializeTaboo({ cards }));
  } else if (checkReady) copyFolder(dir, 'presets/الكلمة_الممنوعة');
  if (checkReady) {
    for (const name of ['الصور', 'خربشة']) copyFolder(dir, `presets/${name}`);
  } else {
    if (checkDraw) copyFolder(dir, 'presets/خربشة');
    await fibBank(dir);
    if (checkRoles) copyFolder(dir, 'presets/في_بينا_غريب');
  }
  mkdirSync(resolve(dir, 'data'));
  for (const name of ['package.json', 'data/board.json', 'data/questions.json']) copy(name);
  writeFileSync(resolve(dir, 'presets/بدائل.tsv'), serializeSheet(rows));
}

// يبدأ من شاشة الفوز بحروف. يبقى جوال الخصم متصلاً طوال تغيير النظامين.
async function switchModes(tv, h, b) {
  const { night, players, session: { hostId } } = tv.latest;
  const opponent = await b.evaluate(() => localStorage.getItem('horoof-player-id'));
  const team = players[opponent].team;
  await h.locator('#hostOpen').tap();
  h.once('dialog', d => d.accept());
  await button(h, 'الانتقال إلى نظام الحكم').tap();
  await h.locator('#hubGames button').first().waitFor();
  await h.locator('#pairingGate').waitFor({ state: 'hidden' });
  assert.equal(h.latest.session.mode, 'referee');
  assert.ok(!h.latest.players[hostId] && !h.latest.session.hostId);
  assert.deepEqual(h.latest.night, night);
  assert.equal(h.latest.players[opponent].team, team);
  assert.equal(await h.locator('#nightBoardHub button').count(), 4);
  // بطاقات قائمة الحكم تتمايل باستمرار؛ المس المركز دون انتظار انتهاء الحركة.
  const tile = h.locator('#hubGames button').filter({ hasText: 'كذبة ولا حقيقة؟' });
  await tile.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = await tile.boundingBox();
  await h.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await button(h, 'ابدأ «كذبة ولا حقيقة؟»').tap();
  const card = h.locator('#truthCard');
  const answer = card.locator('.ds-answer');
  await answer.waitFor();
  assert.equal(h.latest.truth.config.input, 'spoken');
  assert.equal(h.latest.truth.item.truth, true);
  const fact = b.locator('#truthPhone .ds-qpanel-text');
  await fact.waitFor();
  assert.equal(await fact.textContent(), h.latest.truth.item.text);
  assert.equal(b.latest.truth.item.truth, undefined);
  await button(h, 'إيقاف مؤقت').tap();
  await button(h, 'استئناف').waitFor();
  await h.locator('#changeGameBtn').tap();
  await h.locator('#changeMode').tap();
  await h.locator('#chooseHost').waitFor();
  assert.ok(await h.locator('#chooseHost').isDisabled());
  assert.match(await h.locator('#hostHint').textContent(), /أنهوا المباريات/);
  await h.locator('#cancelMode').tap();
  await h.locator('#continueBtn').tap();
  await button(h, 'استئناف').tap();
  for (const [i, pick] of ['حقيقة', 'حقيقة', 'كذبة', 'حقيقة'].entries()) {
    if (i === 2) await button(h, `ابدأ دور ${h.latest.teams.b.name}`).tap();
    await answer.waitFor();
    const old = await answer.elementHandle();
    await b.waitForFunction(text => document.querySelector('#truthPhone .ds-qpanel-text')?.textContent === text, h.latest.truth.item.text);
    assert.equal(await b.locator('#truthPhone button').count(), 0);
    await button(h, pick).tap();
    await h.waitForFunction(el => !el.isConnected, old);
  }
  await tv.locator('#truthScreen .ds-winner').waitFor();
  assert.deepEqual(tv.latest.truth.score, { a: 2, b: 1 });
  const updated = { a: night.a + 1, b: night.b };
  assert.deepEqual(tv.latest.night, updated);
  await h.locator('#changeGameBtn').tap();
  await h.locator('#changeMode').tap();
  await h.locator('#chooseHost').tap();
  await h.locator('#joinName').waitFor();
  assert.equal(await h.locator('#joinName').inputValue(), players[hostId].name);
  assert.equal(await h.locator('#joinIcons [aria-pressed=true]').getAttribute('value'), 'bolt');
  await h.locator('#joinTeams .ds-team-a').tap();
  await h.locator('#joinForm button[type=submit]').tap();
  await h.locator('#hostTools select').first().waitFor();
  assert.equal(h.latest.session.hostId, hostId);
  assert.equal(h.latest.session.mode, 'host');
  assert.equal(h.latest.players[opponent].team, team);
  assert.deepEqual(h.latest.night, updated);
  assert.ok(!h.latest.game && !h.latest.winner && !h.latest.truth.item && !h.latest.truth.last);
  assert.deepEqual(h.latest.truth.score, { a: 0, b: 0 });
  assert.equal(h.latest.truth.config.input, 'spoken');
  assert.equal(await h.locator('#nightBoardHub').count(), 0);
  console.log('✓ من فوز المضيف إلى مباراة الحكم الشفهية: منع التبديل عند التوقف، ثم العودة بعد الحسم بنفس الهوية ونقاط السهرة');
}

async function run(bank, dir) {
  const { correctForms } = await import('../shared/answers.js');
  const { letterOfAnswer } = await import('../shared/letters.js');
  const questions = Object.values(bank).flat().map(q => q.text).sort((a, b) => b.length - a.length);
  const longest = questions[0];
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const tv = await page('/screen', true);
  await tv.waitForFunction(() => /^\d{6}$/.test(document.querySelector('#lobbyPairCode').textContent));
  for (const selector of ['#qrCardRef', '#qrCardPlay', '#lobbyPairCode', '#lobbyStatus']) await visible(tv, selector);
  const h = await page('/referee#code=' + await tv.locator('#lobbyPairCode').textContent());
  await h.locator('#chooseHost').click();
  const b = await page('/play');
  for (const [i, p] of [h, b].entries()) {
    await p.locator('#joinName').fill(i ? 'سالم' : 'عبد الرحمن محمد العبدالله'.slice(0, 24));
    const icons = p.locator('#joinIcons button');
    assert.equal(await icons.count(), 7);
    assert.equal(await icons.first().textContent(), i ? 'س' : 'ع');
    if (!i) await button(p, 'برق').tap();
    await p.locator('#joinTeams button').nth(i).tap();
    assert.equal(await p.locator('#joinIcons [aria-pressed=true]').getAttribute('value'), i ? '' : 'bolt');
    await p.locator('#joinForm button[type=submit]').tap();
    await p.locator('#joinView').waitFor({ state: 'hidden' });
    if (!i) {
      await tv.locator('#lobbyPlayersA .ds-avatar use[href="/icons.svg#bolt"]').waitFor({ state: 'attached' });
      assert.equal(await p.locator('#teamChip use').getAttribute('href'), '/icons.svg#bolt');
      assert.equal(await p.evaluate(() => localStorage.getItem('horoof-player-icon')), 'bolt');
    }
    if (!i && checkReady) {
      await individual(tv, h, dir);
      await readiness(tv, h, false);
      await button(h, 'كذبة ولا حقيقة؟').tap();
      await button(h, 'الانتقال إلى الاستعداد').tap();
      await tv.locator('#truthScreen').getByText(/ينقصه 1/).waitFor();
      await h.locator('#hostOpen').tap();
      await button(h, 'عرض رمز الدخول على التلفاز').tap();
      await h.locator('#hostClose').tap();
      await visible(tv, '#readyCode');
    }
  }
  if (checkReady) {
    await tv.locator('#truthScreen').getByText(/عبد الرحمن.*سالم/).waitFor();
    await button(h, 'مستعد').tap();
    await tv.waitForFunction(() => !document.querySelector('#truthScreen').innerText.includes('عبد الرحمن'));
    assert.equal(tv.latest.truth.item, null);
    assert.equal(tv.latest.truth.until, 0);
    assert.equal(await tv.locator('#readyCode').isVisible(), true);
    await button(b, 'مستعد').tap();
    await visible(tv, '#truthScreen .ds-timebar');
    assert.equal(await tv.locator('#readyCode').isVisible(), false);
    assert.equal(await tv.locator('[data-join-code]').count(), 0);
    await h.locator('#hostOpen').tap();
    await button(h, 'طلب إلغاء المباراة').tap();
    await Promise.all([h, b].map(p => button(p, 'أوافق').tap()));
    console.log('✓ انضمام آخر لاعب أثناء الاستعداد واختفاء الرمز عند بدء الوقت والمعلومة');
  }
  if (checkReady || checkRoles || checkDraw) {
    const extras = await Promise.all((checkReady ? [0, 1, 2, 3] : [0, 1]).map(async i => {
      const p = await page('/play');
      await p.locator('#joinName').fill(`المشارك عبدالله السالم ${i}`);
      await p.locator('#joinTeams button').nth(i % 2).tap();
      await p.locator('#joinForm button[type=submit]').tap();
      await p.locator('#joinView').waitFor({ state: 'hidden' });
      return p;
    }));
    await tv.setViewportSize({ width: 1024, height: 576 });
    if (checkReady) {
      await readiness(tv, h, true);
      await reassignment(tv, [h, b, ...extras]);
    }
    if (checkDraw) await drawMatch(tv, [h, b, ...extras]);
    if (checkRoles) await roleMatches(tv, [h, b, ...extras]);
    await Promise.all(extras.map(p => p.close()));
    await tv.setViewportSize({ width: 1280, height: 720 });
    await h.waitForFunction(() => document.querySelectorAll('#hostTools .ds-pill--team').length === 2);
  }
  if (checkFib) await fibMatch(tv, h, b);
  const both = name => Promise.all([h, b].map(p => button(p, name).tap()));
  const fact = p => p.locator('#truthPhone .ds-qpanel-text');
  for (const spoken of [false, true]) {
    await button(h, 'كذبة ولا حقيقة؟').tap();
    if (spoken) {
      const mode = h.locator('#hostTools select').last();
      const old = await mode.elementHandle();
      await mode.selectOption('spoken');
      await h.waitForFunction(el => !el.isConnected, old);
    }
    await button(h, 'الانتقال إلى الاستعداد').tap();
    await both('مستعد');
    await visible(tv, '#truthScreen .ds-timebar');
    const original = await tv.locator('#truthScreen .ds-qpanel-text').textContent();
    for (const p of [h, b]) assert.equal(await fact(p).textContent(), original);
    assert.equal(await b.locator('#truthPhone button').count(), 0);
    if (spoken) await h.getByText('سجّل ما قاله فريقك').waitFor();
    if (nearRound) assert.equal(original.length, 220);
    else await fact(h).evaluate((el, s) => { el.textContent = s; }, longFact);
    await visible(h, '#truthPhone .ds-qpanel-text');
    for (const label of ['حقيقة', 'كذبة']) await visible(h, `#truthPhone button:text-is("${label}")`);
    if (!nearRound) await fact(h).evaluate((el, s) => { el.textContent = s; }, original);
    await button(h, 'حقيقة').tap();
    await h.waitForFunction(s => document.querySelector('#truthPhone .ds-qpanel-text')?.textContent !== s, original);
    await visible(h, '#truthPhone button:text-is("كذبة")');
    await tv.locator('#truthScreen .ds-answer').waitFor();
    if (nearRound) await tv.locator('#truthScreen').getByText(longWhy).waitFor();
    else await tv.locator('#truthScreen .ds-fit').evaluate((fit, text) => {
      fit.querySelector('.ds-qpanel-text').textContent = text;
      const why = document.createElement('p');
      why.className = 'ds-text ds-text--dim';
      why.textContent = 'ممممممم '.repeat(28).slice(0, 220);
      const last = fit.lastElementChild;
      last.querySelector('p')?.remove();
      last.append(why);
    }, longFact);
    for (const width of [1024, 1280]) {
      await tv.setViewportSize({ width, height: width * 9 / 16 });
      assert.deepEqual(await clippedText(tv, '#truthScreen'), []);
    }
    if (nearRound) {
      const before = tv.latest.night.a;
      await tv.setViewportSize({ width: 1024, height: 576 });
      await button(h, 'حقيقة').tap();
      await button(b, 'مستعد').waitFor();
      assert.equal(await button(h, 'مستعد').count(), 0);
      await h.locator('#hostOpen').tap();
      await button(h, 'عرض رمز الدخول على التلفاز').tap();
      await h.locator('#hostClose').tap();
      await visible(tv, '#readyCode');
      assert.equal(tv.latest.truth.phase, 'handoff');
      assert.equal(tv.latest.truth.item, null);
      assert.equal(tv.latest.truth.last.why, longWhy);
      assert.deepEqual(await clippedText(tv, '#truthScreen'), [], 'تسليم الدور مع تفسير طويل');
      await button(b, 'مستعد').tap();
      await visible(tv, '#truthScreen .ds-timebar');
      assert.equal(await tv.locator('#readyCode').isVisible(), false);
      if (spoken) await b.getByText('سجّل ما قاله فريقك').waitFor();
      assert.equal(await h.locator('#truthPhone button').count(), 0);
      for (const pick of ['كذبة', 'حقيقة']) {
        await visible(b, `#truthPhone button:text-is("${pick}")`);
        const old = await fact(b).elementHandle();
        await button(b, pick).tap();
        await b.waitForFunction(el => !el.isConnected, old);
      }
      await tv.locator('#truthScreen .ds-winner').waitFor();
      assert.deepEqual(tv.latest.truth.score, { a: 2, b: 1 });
      assert.equal(tv.latest.night.a, before + 1);
      await tv.locator('#truthScreen').getByText(longWhy).waitFor();
      assert.deepEqual(await clippedText(tv, '#truthScreen'), [], 'الفوز مع تفسير طويل');
      await tv.setViewportSize({ width: 1280, height: 720 });
      await h.locator('#hostOpen').tap();
      await button(h, 'العودة إلى قائمة الألعاب').tap();
      await tv.locator('#hubScreen').waitFor();
      console.log(`✓ الحقيقة ${spoken ? 'بالشفهي' : 'بالجوال'}: تسليم الدور مع الرمز وتفسير من ٢٢٠ حرفاً حتى الفوز ونقطة السهرة`);
    } else {
      await h.locator('#hostOpen').tap();
      await button(h, 'طلب إلغاء المباراة').tap();
      await both('أوافق');
    }
  }
  console.log('✓ معلومة الفريقين وزرّا الحقيقة بالجوال والشفهي وشريط الوقت على التلفاز');
  assert.equal(await tv.locator('#hubScreen [data-minimum]').count(), 10);
  assert.equal(await button(h, 'حروف مع حسين').locator('small').textContent(), 'لاعبان أو أكثر');
  assert.match(await button(h, 'خربشة').locator('small').textContent(), /4/);
  assert.deepEqual(await clippedText(tv, '#hubScreen'), []);
  await button(h, 'حروف مع حسين').tap();
  if (nearRound) {
    const other = h.locator('#hostTools select').nth(2);
    const old = await other.elementHandle();
    await other.selectOption('5');
    await h.waitForFunction(el => !el.isConnected, old);
  }
  await button(h, 'الانتقال إلى الاستعداد').tap();
  await both('مستعد');
  const preview = async () => {
    await h.locator('#hostLetters strong').waitFor();
    await visible(tv, '#timerNum');
    assert.equal(tv.latest.huroof.phase, 'preview');
    assert.equal(tv.latest.current.timer.total, 3);
    assert.equal(await tv.locator('#qText').textContent(), '');
    for (const p of [h, b]) {
      await visible(p, '#hostLetters strong');
      assert.deepEqual(Object.keys(p.latest.current.question), ['letter']);
      assert.equal(await p.locator('#hostLetters .ds-buzzer').count(), 0);
    }
  };
  await preview();
  await h.locator('#hostLetters [data-skip]').tap();
  await b.locator('#hostLetters [data-skip]').filter({ hasText: '1/2' }).waitFor();
  assert.ok(await h.locator('#hostLetters [data-skip]').isDisabled());
  const skipped = b.latest.current.question;
  const skipBell = await visible(b, '#hostLetters .ds-buzzer');
  await b.touchscreen.tap(skipBell.x + skipBell.width / 2, skipBell.y + skipBell.height / 2);
  await b.locator('#hostLetters input').waitFor();
  await b.locator('#hostLetters [data-skip]').tap();
  await tv.locator('#qAnswerValue').waitFor();
  assert.ok(tv.latest.huroof.skipped && !tv.latest.session.review && tv.latest.current.question.answer);
  await preview();
  await h.locator('#hostLetters .ds-buzzer').waitFor();
  assert.equal(h.latest.current.question.letter, skipped.letter);
  assert.notEqual(h.latest.current.question.text, skipped.text);
  assert.equal(h.latest.huroof.skip.count, 0);
  console.log('✓ الحرف وحده ثم الجرس، إجماع التخطي عبر مرحلتين ثم الحل والعد والبديل');
  await visible(tv, '#qText');
  const text = await tv.locator('#qText').textContent();
  for (const p of [h, b]) {
    const q = p.locator('#hostLetters > p');
    await q.waitFor();
    assert.equal(await q.textContent(), text);
    // اختبر أسوأ طول متاح في البنك نفسه، دون تغيير السؤال في الخادم.
    for (const height of [568, 460]) {
      await p.setViewportSize({ width: 320, height });
      for (const sample of [questions[Math.floor(questions.length / 10)], longest]) {
        await q.evaluate((el, s) => { el.textContent = s; }, sample);
        await visible(p, '#hostLetters > p');
        const bell = await visible(p, '#hostLetters .ds-buzzer');
        assert.ok(bell.height >= 100 && Math.abs(bell.x + bell.width / 2 - 160) < 2, 'الجرس غير متوسط');
      }
    }
    await q.evaluate((el, s) => { el.textContent = s; }, text);
  }
  console.log(`✓ الاقتران على التلفاز وظهور جرس حروف مع سؤال من ${longest.length} حرفاً على ٣٢٠×٤٦٠`);
  const box = await visible(h, '#hostLetters .ds-buzzer');
  await h.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  const field = p => p.locator('#hostLetters input');
  await field(h).waitFor();
  const letter = (await field(h).getAttribute('placeholder')).split(' ').at(-1);
  const question = bank[letter].find(q => q.text === text);
  const answer = correctForms(question).find(form => letterOfAnswer(form) === letter);
  assert.ok(answer);
  const attempt = letter + 'تجربةمراجعة';
  const write = async (p, value) => {
    await p.locator('#hostLetters > p').evaluate((el, s) => { el.textContent = s; }, longest);
    await field(p).tap();
    await p.setViewportSize({ width: 320, height: 275 });
    await field(p).fill(value);
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await visible(p, '#hostLetters > .ds-cluster');
    await visible(p, '#hostLetters > p');
    await visible(p, '#hostLetters input');
    await visible(p, '#hostLetters form button');
    await button(p, 'إرسال الإجابة').tap();
  };
  const near = correctForms(question).find(form => letterOfAnswer(form) !== letter);
  async function feedback(p, other, value) {
    await p.locator('#hostLetters output').filter({ hasText: value }).waitFor();
    await visible(p, '#hostLetters output');
    await visible(p, '#hostLetters > .ds-cluster');
    await visible(p, '#hostLetters form button');
    assert.ok(await field(p).evaluate(el => el === document.activeElement && !el.value), 'فُقد تركيز الحقل أو لم يُفرغ');
    for (const viewer of [tv, other]) assert.ok(!(await viewer.locator('body').innerText()).includes(value));
  }
  if (nearRound) {
    assert.ok(near);
    const deadline = tv.latest.huroof.until;
    await write(h, near);
    await feedback(h, b, 'اقتربت · راعِ الحرف المطلوب');
    assert.equal(tv.latest.huroof.until, deadline);
    await h.keyboard.insertText(attempt);
    await button(h, 'إرسال الإجابة').tap();
  } else await write(h, attempt);
  await field(b).waitFor();
  await h.setViewportSize({ width: 320, height: 460 });
  await write(b, letter + 'تجربةأخرى');
  await feedback(b, h, 'إجابة غير صحيحة');
  if (nearRound) {
    await b.keyboard.insertText(near);
    await button(b, 'إرسال الإجابة').tap();
    await feedback(b, h, 'اقتربت · راعِ الحرف المطلوب');
    await field(h).waitFor();
    await write(b, near);
    await feedback(b, h, 'اقتربت · راعِ الحرف المطلوب');
    console.log('✓ اقتربت للكاتب وحده وإعادة الضاغط ومحاولات الخصم والجميع على ٣٢٠×٢٧٥');
  }
  await b.keyboard.insertText(answer);
  await h.locator('#hostLetters [data-skip]').tap();
  await b.locator('#hostLetters [data-skip]').filter({ hasText: '1/2' }).waitFor();
  assert.equal(await field(b).inputValue(), answer);
  await button(b, 'إرسال الإجابة').tap();
  await b.setViewportSize({ width: 320, height: 460 });
  await b.locator('#hostLetters .ds-banner--success').waitFor();
  await tv.locator('#buzzBannerText').filter({ hasText: 'أجاب صح' }).waitFor();
  assert.equal(tv.latest.huroof.phase, 'result');
  assert.equal(tv.latest.teams.b.score, 0);
  await button(h, `مراجعة إجابتي: ${attempt}`).tap();
  await visible(tv, '#reviewPanel .ds-card');
  assert.ok((await tv.locator('#reviewPanel').textContent()).includes(attempt));
  await both('أوافق على التصحيح');
  await visible(h, '#hostLetters .ds-board');
  assert.equal(await h.locator('#hostLetters button.ds-hex').count(), 25);
  assert.equal(await h.locator('#hostLetters button.ds-hex.is-a:disabled').count(), 1);
  assert.equal(await b.locator('#hostLetters .ds-board').count(), 0);
  console.log('✓ كتابة الضاغط ومحاولتان متتاليتان للخصم، ثم تصحيح بالتصويت واختيار الخلية من جوال صاحب الإجابة');
  if (!nearRound) {
    await h.locator('#hostLetters .ds-board button:enabled').first().tap();
    await visible(h, '#hostLetters .ds-buzzer');
  } else {
    const night = tv.latest.night;
    const won = Object.values(h.latest.cells).filter(c => c.owner === 'a');
    assert.equal(won.length, 1);
    const path = Object.values(h.latest.cells).filter(c => c.c === won[0].c && !c.owner);
    assert.equal(path.length, 4);
    await tv.setViewportSize({ width: 1024, height: 576 });
    for (const [index, cell] of path.entries()) {
      await h.locator('#hostLetters .ds-board').getByRole('button', { name: cell.letter, exact: true }).tap();
      const solve = async () => {
        const bell = await visible(h, '#hostLetters .ds-buzzer');
        const q = h.latest.current.question;
        assert.equal(q.letter, cell.letter);
        assert.ok(!q.answer && !q.hint);
        assert.equal(await h.locator('#hostLetters .ds-board').count(), 0);
        await h.touchscreen.tap(bell.x + bell.width / 2, bell.y + bell.height / 2);
        const card = bank[q.letter].find(row => row.text === q.text);
        const correct = correctForms(card).find(s => letterOfAnswer(s) === q.letter);
        await field(h).fill(correct);
        await button(h, 'إرسال الإجابة').tap();
        await tv.locator('#qAnswerValue').waitFor();
        assert.equal(tv.latest.current.cellId, cell.id);
        assert.equal(tv.latest.huroof.phase, 'result');
        assert.ok(!tv.latest.cells[cell.id].owner && !tv.latest.winner);
        assert.equal(tv.latest.teams.a.score, index + 1);
        assert.deepEqual(tv.latest.night, night);
        return q.text;
      };
      const original = await solve();
      if (index === path.length - 1) {
        await button(b, 'الاعتراض على السؤال').tap();
        await tv.locator('#reviewPanel').getByText(/استبدال السؤال للحرف نفسه دون نقطة/).waitFor();
        await both('أوافق على التصحيح');
        await tv.locator('#reviewPanel').getByText(/وافقت أغلبية كل فريق/).waitFor();
        assert.ok(tv.latest.huroof.void && !tv.latest.huroof.correct);
        assert.notEqual(await solve(), original);
      } else await h.locator('#hostLetters .ds-board').waitFor();
    }
    await tv.locator('#winnerOverlay').waitFor();
    assert.equal(tv.latest.winner, 'a');
    assert.equal(tv.latest.teams.a.score, 5);
    assert.deepEqual(tv.latest.night, { a: night.a + 1, b: night.b });
    assert.match(await tv.locator('#winnerStats').textContent(), /أفضل لاعب: عبد الرحمن.*5 نقاط/);
    assert.deepEqual(await clippedText(tv, '#winnerOverlay'), []);
    console.log('✓ حروف: إلغاء السؤال الحاسم باتفاق الفريقين، ثم بديل للحرف نفسه ووصل الحافتين بخمس خلايا ونقطة سهرة واحدة');
    await switchModes(tv, h, b);
  }
  assert.deepEqual(errors, []);
}

async function main() {
  const { buildBankFromPresets } = await import('../server/presets.js');
  const bank = buildBankFromPresets([]);
  const dir = nearRound ? mkdtempSync(resolve(tmpdir(), 'huroof-near-')) : root;
  let server;
  try {
    if (nearRound) await prepare(dir, bank);
    server = fork(resolve(dir, 'server/index.js'), ['--host', '127.0.0.1', '--port', nearRound ? '38600' : '38599', '--fixed-port', '--no-save', '--no-tunnel', '--no-port-file', '--read-only-banks'], { cwd: dir, silent: true });
    server.stderr.pipe(process.stderr);
    base = await require('./ui-server.cjs')(server);
    await run(bank, dir);
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && !server.signalCode) {
      const closed = once(server, 'exit');
      server.kill();
      await closed;
    }
    if (nearRound) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(err => { console.error(err, errors); process.exitCode = 1; });
