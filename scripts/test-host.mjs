/** مباراة كاملة على خادم محلي معزول. node scripts/test-host.mjs */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildTruthDeck } from "../server/truth-statements.js";
import { createHosting } from "../server/hosting.js";
import { createTaboo, applyTaboo } from "../shared/taboo.js";
import { PHOTO_ANSWER_LENGTH, photoDeadline } from "../shared/photos.js";
import { photoAnswers, photoQueue } from "../server/photos-bank.js";
import { buildBankFromPresets, ROOT_DIR } from "../server/presets.js";
import { applyAction, createState } from "../shared/engine.js";
import { newHuroof, runHuroof, unavailable, letterView } from "../server/host-huroof.js";
import { createResultReview } from "../server/result-review.js";

let server;
async function start(file, root = ROOT_DIR, execArgv = [], flags = []) {
  const storage = file ? ["--state-file", file] : ["--no-save"];
  server = fork(join(root, "server/index.js"), ["--host", "127.0.0.1", "--port", "38478", ...storage, "--no-tunnel", "--no-port-file", ...flags], { silent: true, cwd: root, execArgv });
  server.stderr.pipe(process.stderr);
  server.stdout.on('data', data => { if (String(data).includes('[!]')) console.error(String(data)); });
  const startup = new AbortController();
  const timeout = setTimeout(() => startup.abort(new Error("لم يبدأ خادم الاختبار خلال ٣٠ ثانية")), 30000);
  const onExit = (code, signal) => startup.abort(new Error(`توقف خادم الاختبار قبل الجاهزية: ${code ?? signal}`));
  server.once("exit", onExit);
  let port;
  try {
    [{ ready: port }] = await once(server, "message", { signal: startup.signal });
  } finally {
    clearTimeout(timeout);
    server.off("exit", onExit);
  }
  base = `http://127.0.0.1:${port}`;
}

async function stop() {
  sockets.splice(0).forEach(ws => ws.close());
  if (!server || server.exitCode !== null) return;
  const exit = once(server, "exit");
  // هنا نحاكي الانقطاع المفاجئ. الإغلاق العادي قد يعيد كتابة اللقطة المجهّزة لاختبار الاستعادة.
  server.kill("SIGKILL");
  await exit;
  server = null;
}
const sockets = [];
const a = { playerId: "host1111", playerKey: "a".repeat(36) };
const b = { playerId: "other2222", playerKey: "b".repeat(36) };
let base;
const send = (ws, t, fields = {}) => ws.send(JSON.stringify({ t, ...fields }));
const cmd = (ws, op, fields = {}) => send(ws, "hostCommand", { op, ...fields });
const action = (ws, type, payload = {}) => send(ws, "action", { action: { type, payload } });
const ready = ws => {
  const { game, phase, n, recorder, corrector } = ws.state.session.readiness;
  send(ws, "playerReady", { game, n, phase, assigned: [recorder, corrector].includes(ws.playerId) });
};
const answer = (ws, pick) => send(ws, "truthAnswer", { n: ws.state.truth.n, pick });
const shown = (tv, { n, since } = tv.state.photos.rapid) => send(tv, "pictureShown", { n, since });

async function until(ws, check, label, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!check(ws.state, ws)) {
    if (Date.now() > end) throw new Error(`انتهت المهلة: ${label}`);
    await delay(10);
  }
}

// لا تفتح ملف الحالة عشرات المرات أثناء محاولة ويندوز استبداله. اقرأ كل نسخة جديدة مرة واحدة.
async function waitSaved(file, check, label) {
  let last, saved;
  await until({}, () => {
    const info = statSync(file, { throwIfNoEntry: false, bigint: true });
    if (!info || info.mtimeNs === last?.mtimeNs && info.ino === last.ino) return false;
    saved = JSON.parse(readFileSync(file, "utf8"));
    last = info;
    return check(saved);
  }, label);
  return saved;
}

async function open(role, extra = {}, expected = "state") {
  const ws = new WebSocket(base.replace("http:", "ws:") + "/ws?room=main");
  ws.playerId = extra.playerId;
  sockets.push(ws);
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    ws.last[m.t] = m;
    if (m.t === "state") ws.state = m.state;
  };
  ws.last = {};
  await once(ws, "open");
  send(ws, "hello", { role, room: "main", ...extra });
  await until(ws, () => ws.last[expected], expected);
  return ws;
}

// حاجز رسائل: تأكد أن الخادم عالج ما سبق حتى إذا لم ينتج عن الأمر بثّ.
async function sync(ws) {
  delete ws.last.pong;
  send(ws, "ping");
  await until(ws, () => ws.last.pong, "ping");
}

// نقارن الجوال نفسه قبل نقل الإدارة وبعده، حتى لو كان جاسوساً أو مصححاً أو صاحب الجرس.
const compared = new Set();
async function checkSameRole(host, player) {
  const game = host.state.game;
  const devices = [host, player];
  const snapshot = ws => {
    const { serverTime, ...msg } = structuredClone(ws.last.state);
    delete msg.state.session.hostId;
    return msg;
  };
  await Promise.all(devices.map(sync));
  const before = devices.map(snapshot);
  for (const [from, to] of [[host, player], [player, host]]) {
    cmd(from, "transfer", { id: to.playerId });
    await Promise.all(devices.map(ws => until(ws, st => st.session.hostId === to.playerId, `نقل الإدارة: ${game}`)));
    assert.deepEqual(devices.map(snapshot), before, `تغيّرت بيانات اللعب بسبب الاستضافة: ${game}`);
  }
  compared.add(game);
}

// --no-save لا يعزل تعديلات البنوك. شغّل نسخة مؤقتة بمحتوى اصطناعي فقط.
async function contentReadiness(root) {
  const copy = file => writeFileSync(join(root, file), readFileSync(join(ROOT_DIR, file)));
  for (const folder of ["data", "presets", "server", "shared"]) mkdirSync(join(root, folder), { recursive: true });
  for (const folder of ["server", "shared"]) {
    for (const file of readdirSync(join(ROOT_DIR, folder))) if (file.endsWith(".js")) copy(join(folder, file));
  }
  copy("package.json");
  copy("data/board.json");
  writeFileSync(join(root, "data/questions.json"), "{}");
  const portFile = join(root, "data/active-port.txt");
  writeFileSync(portFile, "3123");
  await start(null, root);
  assert.equal(readFileSync(portFile, "utf8"), "3123");
  const tv = await open("screen");
  const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "المضيف");
  const ids = [a, b, ...["c", "d", "e"].map(k => ({ playerId: `person${k}`, playerKey: k.repeat(36) }))];
  const phones = [];
  for (const [i, identity] of ids.entries()) {
    const ws = await open("player", identity);
    send(ws, "join", { name: `لاعب ${i}`, team: i % 2 ? "b" : "a" });
    await until(ws, st => st.players[identity.playerId], "انضمام");
    phones.push(ws);
    if (i === 0) {
      for (const [game, count] of [["fib", 1], ["ghareeb", 2]]) {
        cmd(ws, `${game}Config`, { mode: "ffa" });
        cmd(ws, game);
        for (const viewer of [ws, tv]) {
          await until(viewer, st => st.game === game && st.session.readiness?.issue, `نقص محتوى ولاعبي ${game}`);
          const r = viewer.state.session.readiness;
          assert.equal(r.individualNeed, count);
          assert.deepEqual(r.need, {});
        }
        ready(ws);
        await sync(ws);
        assert.deepEqual(ws.state.session.readiness.waiting, [a.playerId]);
        cmd(ws, "menu");
        await until(tv, st => !st.game, "العودة من الاستعداد الفردي");
      }
      console.log("✓ نقص اللاعبين والمحتوى معاً في المخادع والغريب الفردي");
    }
  }
  const late = ids.at(-1);
  phones.pop().close();
  await until(tv, () => !tv.last.state.peers.players.includes(late.playerId), "الغياب قبل بدء المباراة");
  const all = (check, label, timeout) => Promise.all([tv, ...phones].map(ws => until(ws, check, label, timeout)));
  for (const [game, rows, last, error] of [
    ["truth", "الأولى\tحقيقة\nالثانية\tحقيقة\nالثالثة\tحقيقة", "الرابعة\tحقيقة", /أربع معلومات/],
    ["draw", "قلم\t1\nبيت\t2", "بحر\t3", /للدرجات: 3/],
    ["taboo", "قلم\tحبر\tورق\nقَلَم\tدفتر\tكتابة", "بحر\tماء\tموج", /كلمتين مختلفتين/],
  ]) {
    const edit = async (id, text) => {
      const res = await fetch(`${base}/api/${game}/${text ? "save" : "delete"}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, text }),
      });
      const data = await res.json();
      assert.ok(data.ok, JSON.stringify(data));
    };
    await edit("تجربة", rows);
    if (game === "draw") cmd(phones[0], "drawConfig", { mode: "voice", target: 5 });
    cmd(phones[0], game);
    const blocked = st => st.game === game && st.session.readiness?.issue;
    await all(blocked, `نقص محتوى ${game}`);
    assert.match(tv.state.session.readiness.issue, error);
    assert.deepEqual(tv.state.session.readiness.missing, []);
    phones.forEach(ready);
    await Promise.all(phones.map(sync));
    assert.equal(tv.state.session.readiness.waiting.length, phones.length);
    const fix = async () => {
      await edit("تتمة", last);
      await all(st => st.session.readiness?.shortage === 0 && !st.session.readiness.issue, "زوال النقص دون مغادرة الاستعداد");
    };
    await fix();
    ready(phones[0]);
    await all(st => st.session.readiness.waiting.length === 3, "تسجيل الجاهزية");
    await edit("تتمة");
    await all(blocked, "عودة النقص بعد الحذف");
    await fix();
    assert.equal(tv.state.session.readiness.waiting.length, 4);
    phones.forEach(ready);
    await all(st => st.session.locked, `البدء بعد إصلاح بنك ${game}`);
    console.log(`✓ ${game}: منع البدء لنقص البنك ثم تحديث الاستعداد عند الحفظ والحذف وإعادة الحفظ`);
    if (game === "truth") {
      const watcher = await open("player", late);
      assert.ok(!watcher.state.truth.participants.includes(late.playerId));
      assert.deepEqual(watcher.state.truth.item, tv.state.truth.item);
      answer(watcher, true);
      await sync(watcher);
      assert.equal(watcher.state.truth.played, 1);
      cmd(phones[0], "pauseNow");
      await until(watcher, st => st.session.request, "التصويت للمشاركين");
      assert.equal(watcher.state.session.request.canVote, false);
      const id = watcher.state.session.request.id;
      send(phones[1], "matchVote", { id, agree: false });
      await until(watcher, st => !st.session.request, "رفض الإيقاف");
      phones[0].close(); phones[2].close();
      await until(watcher, st => st.truth.pausedAt, "غياب المشاركين رغم وجود متابع");
      assert.deepEqual(watcher.state.session.readiness.need, { a: 1 });
      for (const i of [0, 2]) phones[i] = await open("player", ids[i]);
      await all(st => st.session.readiness?.waiting.length === 2, "عودة المشاركين");
      ready(phones[0]); ready(phones[2]);
      await all(st => !st.truth.pausedAt, "عودة المعلومة");
      for (const i of [0, 2, 1, 3]) {
        const n = tv.state.truth.n;
        answer(phones[i], i % 2 === 0);
        await all(st => st.truth.n > n, "المعلومة التالية");
        if (i === 2) {
          ready(phones[1]); ready(phones[3]);
          await all(st => st.truth.turn === "b", "الفريق الثاني");
        }
      }
      assert.equal(tv.state.truth.phase, "end");
      assert.deepEqual(tv.state.night, { a: 1, b: 0 });
      watcher.close();
      await until(tv, () => !tv.last.state.peers.players.includes(late.playerId), "خروج المتابع");
      console.log("✓ الحقيقة: غائب عند البداية يتابع فقط، وعودة المشاركين تستأنف اللعب حتى النهاية");
      cmd(phones[0], "menu");
      await all(st => !st.game, "القائمة");
    } else if (game === "taboo") {
      await all(st => st.taboo.phase === "ready", "استعداد الشارح");
      const speakerIndex = phones.findIndex(ws => ws.playerId === tv.state.taboo.describer.id);
      const speaker = phones[speakerIndex];
      const challenger = phones.find(ws => ws !== speaker);
      tv.state.session.readiness.waiting.forEach(id => ready(phones.find(ws => ws.playerId === id)));
      await all(st => st.taboo.phase === "turn", "وقت الشرح");
      const word = () => phones[speakerIndex].state.taboo.card.word.replace(/َ/g, "");
      for (let i = 1; i <= 3; i++) {
        const before = word();
        const card = { turn: 1, cardNo: i };
        send(speaker, "tabooRight", card);
        await all(st => st.taboo.cardNo === i + 1, "بطاقة مختلفة بعد الخلط");
        assert.notEqual(word(), before);
      }
      const before = word();
      send(challenger, "tabooChallenge", { turn: 1, cardNo: 4, reason: "letter" });
      await all(st => st.taboo.phase === "trial", "محاكمة آخر بطاقة في المجموعة");
      const atAppearance = tv.state.taboo.cardTime;
      speaker.close();
      await until(tv, st => st.taboo.phase === "paused", "انتهاء المحاكمة بلا أصوات أثناء غياب الشارح", 23000);
      assert.deepEqual(tv.state.session.readiness.absent, [speaker.playerId]);
      assert.ok(Math.abs(tv.state.taboo.timer.remaining - atAppearance) < 100);
      phones[speakerIndex] = await open("player", ids[speakerIndex]);
      await all(st => st.session.readiness?.waiting.includes(speaker.playerId), "عودة الشارح بعد حسم المحاكمة");
      assert.ok([tv, ...phones].every(ws => !ws.state.taboo.card && !ws.state.taboo.timer.running));
      tv.state.session.readiness.waiting.forEach(id => ready(phones.find(ws => ws.playerId === id)));
      await all(st => st.taboo.phase === "turn", "استئناف الشرح بعد التعادل");
      assert.notEqual(word(), before);
      assert.equal(tv.state.taboo.score[tv.state.taboo.turnTeam], 3);
      assert.deepEqual(tv.state.taboo.skipsUsed, { a: 0, b: 0 });
      assert.equal(challenger.state.taboo.myFailures, 0);
      cmd(phones[0], "cancel");
      await all(st => st.session.request, "طلب الإلغاء");
      phones.forEach(ws => send(ws, "matchVote", { id: tv.state.session.request.id, agree: true }));
      await all(st => !st.game, "القائمة بعد المحاكمة");
      console.log("✓ الممنوعة: تعادل عند نفاد البطاقات وغياب الشارح، حجب البديل واسترداد وقت الظهور بعد الاستعداد");
    } else {
      const first = tv.state.draw.turnTeam;
      for (let i = 0; i < 4; i++) {
        await all(st => st.draw.phase === "ready", "استعداد الرسّام", 8000);
        const { drawer, turnTeam } = tv.state.draw;
        const artist = phones.find(ws => ws.playerId === drawer.id);
        phones.filter(ws => tv.state.session.readiness.waiting.includes(ws.playerId)).forEach(ready);
        await all(st => st.draw.phase === "choose", "اختيار الدرجة");
        const { turn } = tv.state.draw;
        send(artist, "drawChoose", { turn, level: first === turnTeam ? 2 : 1 });
        await all(st => st.draw.phase === "turn", "بداية الرسم");
        send(artist, "drawRight", { turn, phase: "turn" });
        await all(st => st.draw.phase === "turnEnd", "مراجعة الدور");
        assert.deepEqual(tv.state.night, { a: 1, b: 0 });
        if (i === 0) {
          const other = first === "a" ? "b" : "a";
          const away = phones.map((ws, j) => tv.state.players[ws.playerId].team === other ? j : -1).filter(j => j >= 0);
          for (const j of away) phones[j].close();
          await until(tv, st => st.draw.phase === "ready", "انتقال الدور إلى فريق غائب", 8000);
          assert.equal(tv.state.draw.drawer, null);
          assert.deepEqual(tv.state.session.readiness.need, { [other]: 2 });
          for (const j of away) phones[j] = await open("player", ids[j]);
          await all(st => st.session.readiness?.waiting.length === 2 && !st.session.readiness.missing.length, "عودة فريق الرسّام");
          for (const j of away) ready(phones[j]);
          await all(st => st.draw.drawer?.team === other && st.draw.phase === "ready", "قرعة الرسّام بعد العودة");
          assert.ok(phones.every(ws => !ws.state.draw.choices.length && !ws.state.draw.timer.running));
          assert.equal(tv.state.session.readiness.waiting.length, 2);
        }
      }
      await all(st => st.draw.phase === "over", "حسم خربشة", 8000);
      assert.equal(tv.state.draw.winner, first);
      assert.equal(tv.state.night[first], first === "a" ? 2 : 1);
      console.log("✓ خربشة: عودة الفريق قبل قرعة الرسام وأربعة أدوار متساوية حتى الفوز");
      cmd(phones[0], "menu");
      await all(st => !st.game, "القائمة بعد خربشة");
    }
  }
  await all(st => !st.game, "قائمة الصور");
  const title = "العنوان الأصلي للوحة، ".repeat(5) + "١٨٣٦";
  const folder = join(root, "presets", "الصور");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "catalog.json"), JSON.stringify([
    { id: "art", answer: "لوحة", aliases: [title], category: "فن", variants: [{ audience: "general", file: "art.webp" }] },
    { id: "frame", answer: "إطار", category: "فن", variants: [{ audience: "general", file: "frame.webp" }] },
    { id: "copy", answer: "اللَّوحة", category: "فن", variants: [{ audience: "general", file: "copy.webp" }] },
  ]));
  cmd(phones[0], "photoBlurConfig", { rounds: 1 });
  cmd(phones[0], "photoBlur");
  await all(st => st.game === "photoBlur" && st.session.readiness, "الاستعداد للوحة");
  assert.match(tv.state.session.readiness.issue, /لا توجد صور/, "ملف اللقطة غير موجود رغم وجود اسمه في الكتالوج");
  phones.forEach(ready);
  await Promise.all(phones.map(sync));
  assert.equal(tv.state.photos.blur.phase, "setup");
  const image = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
  const res = await fetch(`${base}/api/photos/bank/shot/add`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "art", image }),
  });
  const data = await res.json();
  assert.ok(data.ok, data.error);
  assert.equal(data.answer.variants.length, 2);
  const src = `/photos/${data.answer.variants[1].file}`;
  await all(st => st.session.readiness?.shortage === 0, "إضافة لقطة صالحة من المحرر أثناء الاستعداد");
  cmd(phones[0], "menu");
  await all(st => !st.game, "العودة من الاستعداد");
  cmd(phones[0], "photoName");
  await all(st => st.game === "photoName" && st.session.readiness, "فحص يدي سمّيها");
  assert.match(tv.state.session.readiness.issue, /إجابتين/);
  const packs = async () => (await (await fetch(`${base}/api/photos/packs?mode=rapid`)).json()).packs;
  const file = name => join(folder, "images", `${name}.webp`);
  const catalog = readFileSync(join(folder, "catalog.json"), "utf8");
  const other = Buffer.from("UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAFAJiWkAANwAP79NmgA", "base64");
  writeFileSync(file("art"), other);
  assert.equal((await packs())[0].count, 1, "لقطتان لجواب واحد لا تكفيان ليدين");
  writeFileSync(file("copy"), other);
  await sync(tv);
  assert.match(tv.state.session.readiness.issue, /إجابتين/);
  assert.equal((await packs())[0].count, 1, "جواب مكرر بعد التطبيع بمعرّف مختلف");
  rmSync(file("copy"));
  writeFileSync(file("frame"), other);
  await sync(tv);
  await all(st => !st.session.readiness.issue, "إعادة ملف الإجابة الثانية دون تغيير الكتالوج");
  assert.equal((await packs())[0].count, 2);
  for (const ws of phones.slice(0, -1)) ready(ws);
  await all(st => st.session.readiness.waiting.length === 1, "انتظار آخر لاعب قبل حذف ملف");
  rmSync(file("frame"));
  ready(phones.at(-1));
  await all(st => st.session.readiness?.issue && st.session.readiness.waiting.length === phones.length, "إلغاء الجاهزية إذا فُقدت صورة قبل البدء");
  assert.equal(tv.state.photos.rapid.phase, "setup");
  rmSync(file("art"));
  writeFileSync(file("frame"), other);
  await sync(tv);
  await all(st => st.session.readiness?.shortage === 0 && st.session.readiness.waiting.length === phones.length, "رجوع الملف والاستعداد من جديد");
  phones.forEach(ready);
  const hands = new Set();
  for (const [turn, phone] of [["a", phones[0]], ["b", phones[1]]]) {
    if (turn === "b") {
      await all(st => st.photos.rapid.phase === "handoff", "انتقال سمّيها إلى اليد الثانية", 8000);
      const missingFile = hands.has("لوحة") ? file("frame") : join(folder, "images", data.answer.variants[1].file);
      const bytes = readFileSync(missingFile);
      rmSync(missingFile);
      phones.filter(ws => tv.state.session.readiness.waiting.includes(ws.playerId)).forEach(ready);
      await Promise.all(phones.map(sync));
      await sync(tv);
      assert.match(tv.state.session.readiness.issue, /صورة/, "لا يبدأ الدور الثاني قبل عودة ملف صورته");
      assert.equal(tv.state.session.readiness.waiting.length, 2);
      assert.ok(!tv.state.session.readiness.issue.includes(missingFile.split(/[\\/]/).pop()));
      writeFileSync(missingFile, bytes);
      await sync(tv);
      await all(st => st.session.readiness?.shortage === 0, "عودة ملف الدور الثاني");
      phones.filter(ws => tv.state.session.readiness.waiting.includes(ws.playerId)).forEach(ready);
    }
    await all(st => st.photos.rapid.phase === "rapid" && st.photos.rapid.turn === turn, `يد ${turn}`);
    const g = tv.state.photos.rapid;
    const text = g.photo.src === src ? "لوحة" : "إطار";
    assert.ok([src, "/photos/frame.webp"].includes(g.photo.src));
    hands.add(text);
    send(phone, "photosAttempt", { n: g.n, text });
    await all(st => st.photos.rapid.phase === "result" && st.photos.rapid.score[turn] === 1, `حسم يد ${turn}`);
  }
  assert.equal(hands.size, 2);
  await all(st => st.photos.rapid.phase === "end", "حسم سمّيها بعد استرداد الملف", 8000);
  assert.deepEqual(tv.state.photos.rapid.score, { a: 1, b: 1 });
  rmSync(file("frame"));
  assert.equal(readFileSync(join(folder, "catalog.json"), "utf8"), catalog);
  console.log("✓ سمّيها: إلغاء الجاهزية عند فقد ملف ثم إكمال يدين بجوابين مختلفين بعد إعادته دون تغيير الكتالوج");
  cmd(phones[0], "menu");
  await all(st => !st.game, "القائمة بعد سمّيها");
  cmd(phones[0], "photoBlur");
  await all(st => st.game === "photoBlur" && st.session.readiness, "العودة للوحة");
  phones.forEach(ready);
  await all(st => st.photos.blur.phase === "reveal", "بداية الكشف");
  assert.equal(tv.state.photos.blur.photo.src, src);
  assert.equal((await fetch(base + src)).status, 200);
  console.log("✓ الصور: استبعاد اللقطة المفقودة واستخدام البديلة بعد إضافتها دون حذف بيانات البنك");
  const original = "محاولة طويلة، ".repeat(10).padEnd(PHOTO_ANSWER_LENGTH, "٩");
  send(phones[1], "photosRing", { n: tv.state.photos.blur.n });
  await all(st => st.photos.blur.phase === "answer", "جرس الخصم");
  send(phones[1], "photosAttempt", { n: tv.state.photos.blur.n, text: original + "١" });
  await sync(phones[1]);
  assert.equal(phones[1].state.photos.blur.phase, "answer");
  send(phones[1], "photosAttempt", { n: tv.state.photos.blur.n, text: original });
  await all(st => st.photos.blur.phase === "reveal", "المحاولة بطول الحقل كاملاً");
  send(phones[0], "photosRing", { n: tv.state.photos.blur.n });
  await all(st => st.photos.blur.phase === "answer", "الجرس");
  send(phones[0], "photosAttempt", { n: tv.state.photos.blur.n, text: title });
  await all(st => st.photos.blur.phase === "result" && st.photos.blur.score.a === 1, "وصول العنوان كاملاً");
  const entry = phones[1].state.session.review;
  assert.equal(entry.choices.length, 1);
  send(phones[1], "reviewRequest", { id: entry.id, index: entry.choices[0].index });
  await all(st => st.session.review?.active && st.session.review.text === original, "عرض المحاولة كاملة في المراجعة");
  console.log(`✓ احتُسب عنوان اللوحة بطول ${title.length} حرفاً وظهرت المحاولة الأصلية بطول ${original.length} حرفاً في المراجعة`);
  await stop();
  assert.equal(readFileSync(portFile, "utf8"), "3123");
}

async function match() {
  const screen = await open("screen");
  const pairCode = screen.last.state.pairing.code;
  assert.match(pairCode, /^\d{6}$/);
  const organizer = await open("referee", { pairCode });
  assert.equal(organizer.state.session.mode, null);
  assert.equal(organizer.last.state.peers.referee, 0);
  action(organizer, "setGame", { game: "truth" });
  await sync(organizer);
  assert.equal(organizer.state.game, null);
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(screen, st => st.session.hostId === a.playerId, "اختيار المضيف");
  assert.ok(!screen.last.state.pairing.code);
  const h = await open("player", a);
  send(h, "join", { name: "حسين", team: "a", avatar: "bolt" });
  const p = await open("player", b);
  send(p, "join", { name: "نور", team: "b", avatar: "unknown" });
  await until(h, st => st.players[b.playerId], "الانضمام");
  assert.equal(h.state.players[a.playerId].avatar, "bolt");
  assert.ok(!h.state.players[b.playerId].avatar);
  cmd(p, "truth");
  await sync(p);
  assert.equal(p.state.game, null);
  cmd(h, "truthConfig", { seconds: 30 });
  cmd(h, "truth");
  await until(p, st => st.session.readiness, "الاستعداد");
  assert.equal(p.state.truth.item, null);
  cmd(h, "joinCode", { on: true });
  await until(screen, st => st.session.showJoinCode, "رمز اللاعبين أثناء الاستعداد");
  ready(h);
  ready(h);
  await until(p, st => st.session.readiness?.waiting.length === 1, "استعداد منفصل");
  assert.equal(p.state.truth.phase, "setup");
  ready(p);
  await until(h, st => st.truth.phase === "turn", "بدء الدور");
  await until(p, st => st.truth.phase === "turn", "المتابعة");
  cmd(h, "joinCode", { on: true });
  await sync(h);
  assert.equal(h.state.session.showJoinCode, false);
  assert.equal(h.state.truth.turnMs, 30000);
  assert.deepEqual(p.state.truth, h.state.truth);
  await checkSameRole(h, p);
  assert.deepEqual(Object.keys(h.state.truth.item).sort(), ["level", "text"]);
  assert.deepEqual(h.state.truth.queue, []);
  assert.deepEqual(h.state.truth.second, []);
  assert.equal(h.state.session.canSwitch, false);
  const other = await open("referee", { pairCode }, "openPlayer");
  assert.ok(!other.state);
  assert.equal((await fetch(base + "/api/truth/get")).status, 403);
  action(h, "nightAdjust", { delta: 1 });
  cmd(h, "menu");
  cmd(h, "referee");
  cmd(h, "move", { id: b.playerId, team: "a" });
  send(h, "join", { name: "حسين", team: "b" });
  await sync(h);
  assert.deepEqual(h.state.night, { a: 0, b: 0 });
  assert.equal(h.state.players[a.playerId].team, "a");
  assert.equal(h.state.players[b.playerId].team, "b");
  assert.equal(h.state.game, "truth");
  assert.equal(h.state.session.mode, "host");
  answer(p, true);
  await sync(p);
  assert.equal(p.state.truth.played, 1);
  console.log("✓ اختيار النظام، الصلاحيات، الاستعداد وحجب الإجابات");

  const bank = new Map(buildTruthDeck().map(x => [x.text, x.truth]));
  const correct = ws => {
    const pick = bank.get(ws.state.truth.item.text);
    assert.equal(typeof pick, "boolean");
    return pick;
  };
  cmd(h, "pause", { on: true });
  await sync(h);
  assert.ok(h.state.truth.item && !h.state.truth.pausedAt);
  answer(h, correct(h));
  await until(p, st => st.truth.pausedAt, "الفاصل الآمن");
  assert.equal(p.state.truth.item, null);
  assert.equal(p.state.truth.score.a, 1);
  const remaining = p.state.truth.until - p.state.truth.pausedAt;
  ready(p);
  await sync(p);
  assert.ok(p.state.truth.pausedAt);
  await delay(280);
  ready(h);
  await until(h, st => !st.truth.pausedAt, "الاستئناف");
  // وقت اللقطة يأتي بعد تنفيذ الاستئناف وإعداد البث لباقي الأجهزة.
  const elapsed = remaining - (h.state.truth.until - h.last.state.serverTime);
  assert.ok(elapsed >= 0 && elapsed < 100, `تأخر بث الاستئناف ${elapsed} ملّي ثانية`);
  cmd(h, "transfer", { id: b.playerId });
  await until(p, st => st.session.hostId === b.playerId, "نقل الإدارة");
  cmd(h, "sound", { on: false });
  await sync(h);
  assert.equal(h.state.screen.sound, true);
  p.close();
  await until(h, () => !h.last.state.peers.players.includes(b.playerId), "الانقطاع");
  const back = await open("player", b);
  assert.equal(back.state.session.hostId, b.playerId);
  console.log("✓ إيقاف واستئناف بالوقت نفسه، نقل الإدارة وعودة المضيف");
  for (const ws of [h, back]) {
    while (ws.state.truth.phase === "turn") {
      const n = ws.state.truth.n;
      answer(ws, ws === h ? correct(ws) : !correct(ws));
      await until(ws, st => st.truth.n !== n, "انتقال تلقائي");
    }
    if (ws === h) {
      await until(back, st => st.truth.phase === "handoff", "الاستعداد للدور الثاني");
      assert.deepEqual(back.state.session.readiness.eligible, [b.playerId]);
      ready(h);
      await sync(h);
      assert.equal(h.state.truth.phase, "handoff");
      ready(back);
      await until(back, st => st.truth.turn === "b", "الدور الثاني");
    }
  }
  assert.equal(back.state.truth.phase, "end");
  assert.deepEqual(back.state.night, { a: 1, b: 0 });
  assert.ok(back.state.session.canSwitch);
  console.log("✓ إكمال الدورين ونقطة سهرة واحدة");
  await fibMatch(h, back, screen);
  cmd(back, "referee");
  await until(back, () => back.last.openReferee, "التحويل إلى حكم");
  const ref = await open("referee", { pairCode: back.last.openReferee.code });
  assert.equal(ref.state.players[b.playerId], undefined);
  assert.deepEqual(ref.state.night, { a: 2, b: 0 });
  action(ref, "setGame", { game: "truth" });
  action(ref, "truthConfig", { input: "spoken" });
  action(ref, "truthStart");
  await until(h, st => st.truth.phase === "turn", "مباراة شفهية");
  await sync(ref);
  assert.equal(h.state.truth.item.text, ref.state.truth.item.text);
  assert.equal(h.state.truth.item.truth, undefined);
  answer(h, correct(h));
  await sync(h);
  assert.equal(h.state.truth.played, 1);
  action(ref, "truthAnswer", { pick: ref.state.truth.item.truth, n: ref.state.truth.n });
  await until(h, st => st.truth.score.a === 1, "تسجيل الحكم للاختيار الشفهي");
  console.log("✓ العودة إلى الحكم والإجابة الشفهية");
}

async function fibMatch(player, host, screen) {
  cmd(host, "menu");
  cmd(host, "fibConfig", { mode: "teams", winMode: "rounds", rounds: 1, review: true, revealSecs: 5, scoreSecs: 5 });
  cmd(host, "fib");
  for (const ws of [player, host]) {
    await until(ws, st => st.session.readiness?.game === "fib", "استعداد المخادع");
    ready(ws);
  }
  await until(player, st => st.fib.phase === "write", "كتابة", 6000);
  await sync(host);
  const { n } = host.state.fib;
  assert.ok(!host.state.fib.review && !host.state.fib.question.answer);
  assert.equal(host.state.session.locked, true);
  send(player, "fibSubmit", { n, text: "مخادع١".padEnd(30, "ـ") + "م" });
  await sync(player);
  assert.equal(player.state.fib.myText, "");
  assert.deepEqual(player.state.fib.submitted, []);
  send(player, "fibSubmit", { n, text: "مخادع١" });
  await until(host, st => st.fib.submitted.length === 1, "تسليم سرّي");
  assert.deepEqual(host.state.fib.writes, {});
  await checkSameRole(host, player);
  cmd(host, "pause", { on: true });
  send(host, "fibSubmit", { n, text: "مخادع٢" });
  await until(host, st => st.fib.paused, "توقّف قبل عرض الخيارات", 5500);
  assert.equal(host.state.fib.phase, "vote");
  assert.equal(host.state.fib.question, null);
  assert.deepEqual(host.state.fib.options, []);
  assert.equal(host.state.fib.myText, "");
  ready(player);
  ready(host);
  await until(player, st => st.fib.options.length > 0, "بدء التصويت");
  const options = player.state.fib.options;
  assert.ok(options.every(o => !o.kind && !o.authors));
  const optionId = options.find(o => o.text === "مخادع١").id;
  send(player, "fibVote", { n, optionId });
  await until(host, st => st.fib.voted.length === 1, "تصويت سرّي");
  assert.deepEqual(host.state.fib.votes, {});
  send(host, "fibVote", { n, optionId });
  await until(screen, st => st.fib.phase === "reveal", "الكشف", 5500);
  assert.ok(screen.state.fib.question.answer);
  await until(screen, st => st.fib.phase === "score", "الترتيب", 7000);
  await until(host, st => st.fib.phase === "over", "نهاية المخادع", 7000);
  assert.deepEqual(host.state.night, { a: 2, b: 0 });
  assert.deepEqual(host.state.fib.winners, ["a"]);
  console.log("✓ الجواب المخادع: التسليم والتصويت السرّي والكشف والترتيب والفوز التلقائي");
}

async function gracePeriod() {
  const room = { mode: "host", hostId: "a", state: { players: { a: {}, b: {} } }, playerKeys: new Map([["a", "1"], ["b", "2"]]) };
  let ids = ["b"];
  const host = createHosting(room, { onlineIds: () => ids, publish() {}, grace: 30 });
  host.presence();
  assert.equal(room.hostId, "a");
  await delay(60);
  assert.equal(room.hostId, "b");
  ids = ["a", "b"];
  host.presence();
  assert.equal(room.hostId, "b");
  host.cancel();
  console.log("✓ انتقال تلقائي بعد المهلة، وعودة المضيف السابق لاعباً");
}

async function recovery(file) {
  const c = { playerId: "third3333", playerKey: "c".repeat(36) };
  await start(file);
  const tv = await open("screen");
  const paired = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(paired, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "الاستضافة");
  const host = await open("player", a);
  const other = await open("player", b);
  const mate = await open("player", c);
  send(host, "join", { team: "a", name: "عبد الله" });
  send(other, "join", { team: "b", name: "هناء" });
  send(mate, "join", { team: "a", name: "محمود" });
  await until(host, st => Object.keys(st.players).length === 3, "الفرق");
  const absent = { playerId: "absent4444", playerKey: "d".repeat(36) };
  const watcher = await open("player", absent);
  send(watcher, "join", { team: "b", name: "سالم" });
  await until(tv, st => st.players[absent.playerId], "تسجيل لاعب سيتغيب");
  watcher.close();
  await until(tv, () => !tv.last.state.peers.players.includes(absent.playerId), "انقطاع قبل الاستعداد");
  cmd(host, "truthConfig", { input: "spoken" });
  cmd(host, "truth");
  for (const ws of [host, other, mate]) {
    await until(ws, st => st.session.readiness, "استعداد شفهي");
    ready(ws);
  }
  await until(mate, st => st.truth.item, "بدء الدور الشفهي");
  assert.equal(mate.state.truth.recorder, a.playerId);
  const text = mate.state.truth.item.text;
  answer(mate, true);
  await sync(mate);
  assert.equal(mate.state.truth.item.text, text);
  const vote = (ws, agree, id = ws.state.session.request.id) => send(ws, "matchVote", { id, agree });
  cmd(host, "pauseNow");
  await until(host, st => st.session.request, "طلب الإيقاف");
  const id = host.state.session.request.id;
  vote(host, true);
  vote(host, true);
  await until(other, st => st.session.request, "التصويت");
  vote(other, true);
  await sync(other);
  assert.equal(other.state.truth.pausedAt, 0);
  assert.equal(other.state.session.request.canVote, false);
  assert.ok(!tv.state.session.request.votes);
  vote(mate, true, id);
  await until(host, st => st.truth.pausedAt, "موافقة الفريقين");
  assert.equal(host.state.truth.item, null);
  await until(mate, st => st.truth.pausedAt && st.session.readiness, "استعداد زميل المسجّل");
  ready(host);
  ready(mate);
  await until(host, st => st.truth.item, "الاستئناف");
  assert.equal(host.state.truth.item.text, text);
  host.close();
  await until(mate, st => st.truth.pausedAt && st.session.readiness?.recorder === c.playerId, "بديل مسجّل الاختيار");
  ready(mate);
  await until(mate, st => st.truth.recorder === c.playerId, "استلام الدور");
  assert.equal(mate.state.truth.item.text, text);
  console.log("✓ شفهي المضيف، أغلبية مستقلة لكل فريق، وبديل عند انقطاع صاحب الدور");

  const saved = await waitSaved(file, x => x.state.truth.recorder === c.playerId && !x.state.truth.pausedAt, "الحفظ في مجلد معزول");
  await stop();
  await start(file);
  const screen = await open("screen");
  assert.equal(screen.state.session.mode, "host");
  assert.equal(screen.state.session.hostId, null);
  assert.equal(screen.state.truth.item, null);
  assert.equal(screen.state.truth.pausedAt, saved.savedAt);
  const organizer = await open("referee", { pairCode: screen.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "referee" });
  await sync(organizer);
  assert.equal(organizer.state.session.mode, "host");
  assert.ok(screen.state.players[absent.playerId] && !screen.state.truth.participants.includes(absent.playerId));
  send(organizer, "chooseMode", { mode: "host", ...absent });
  await sync(organizer);
  assert.equal(organizer.state.session.hostId, null);
  assert.equal(organizer.state.truth.item, null);
  send(organizer, "chooseMode", { mode: "host", ...c });
  await until(screen, st => st.session.hostId === c.playerId, "استعادة الاستضافة");
  const h = await open("player", c);
  const p = await open("player", b);
  ready(h);
  await until(h, st => st.truth.item, "استعادة السؤال");
  assert.equal(h.state.truth.item.text, text);
  assert.equal(h.state.truth.until - h.last.state.serverTime <= saved.state.truth.until - saved.savedAt, true);
  cmd(h, "cancel");
  await until(p, st => st.session.request, "طلب الإلغاء");
  vote(p, false);
  await sync(p);
  assert.equal(p.state.session.request, null);
  assert.equal(p.state.game, "truth");
  for (const op of ["restart", "cancel"]) {
    cmd(h, op);
    await until(h, st => st.session.request?.op === op, "طلب موافقة");
    vote(h, true);
    await sync(h);
    assert.equal(h.state.truth.phase, "turn");
    vote(p, true, h.state.session.request.id);
    await until(h, st => !st.session.request, "حسم الطلب");
    assert.deepEqual(h.state.night, { a: 0, b: 0 });
    if (op === "restart") {
      assert.equal(h.state.truth.phase, "setup");
      await until(p, st => st.session.readiness, "استعداد جديد");
      ready(h);
      ready(p);
      await until(h, st => st.truth.item, "مباراة جديدة");
    } else assert.equal(h.state.game, null);
  }
  console.log("✓ استعادة مباراة محفوظة بعد إعادة التشغيل، رفض الإلغاء، وإعادة وإلغاء بموافقة الفريقين");
}

async function roleGames() {
  const tv = await open("screen");
  const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "المضيف");
  const people = {};
  const ids = [a, b, ...["c", "d", "e", "f"].map(k => ({ playerId: `person${k}`, playerKey: k.repeat(36) }))];
  for (const [i, identity] of ids.entries()) {
    const ws = people[identity.playerId] = await open("player", identity);
    send(ws, "join", { name: `لاعب ${i + 1}`, team: i % 2 ? "b" : "a" });
    await until(ws, st => st.players[identity.playerId], "انضمام");
    if (i === 0) {
      for (const [game, count] of Object.entries({ truth: 1, fib: 1, ghareeb: 3, codenames: 2, taboo: 2, draw: 2, photoName: 1, photoBlur: 1, photoPieces: 1, huroof: 1 })) {
        if (["fib", "ghareeb"].includes(game)) cmd(ws, `${game}Config`, { mode: "teams" });
        cmd(ws, game);
        await until(tv, st => st.game === game && st.session.readiness, `النقص في ${game}`);
        await until(ws, st => st.game === game && st.session.readiness, game);
        assert.deepEqual(tv.state.session.readiness.need, count === 1 ? { b: 1 } : { a: count - 1, b: count }, game);
        ready(ws);
        await sync(ws);
        assert.equal(ws.state.session.locked, false);
        assert.ok(ws.state.session.readiness.waiting.includes(a.playerId));
        cmd(ws, "menu");
        await until(tv, st => !st.game, "العودة من الاستعداد");
      }
      console.log("✓ التلفاز يحدد النقص في الألعاب العشر، والاستعداد المنفرد لا يبدأ اللعب");
    }
  }
  let h = people[a.playerId];
  const group = Object.values(people);
  const all = (check, label, timeout) => Promise.all([tv, ...group].map(ws => until(ws, check, label, timeout)));
  async function reconnect(id, hidden) {
    const i = ids.findIndex(x => x.playerId === id);
    group[i].close();
    await until(tv, st => st.session.readiness?.absent.includes(id), `انتظار عودة ${id}`);
    assert.ok(hidden(tv.state));
    const back = group[i] = people[id] = await open("player", ids[i]);
    if (id === a.playerId) h = back;
    await all(st => st.session.readiness?.waiting.includes(id), "عودة صاحب الدور بالهوية نفسها");
    assert.ok(group.every(ws => hidden(ws.state)));
    await prepare();
    return back;
  }
  async function begin(game) {
    cmd(h, game);
    await all(st => st.game === game && st.session.readiness, game);
    group.forEach(ready);
  }
  const prepare = async () => {
    for (const id of tv.state.session.readiness.waiting) ready(people[id]);
    await all(st => !st.session.readiness, "بدء الدور");
  };
  const review = async (ws, agree, index = 0) => {
    const entry = ws.state.session.review;
    const msg = { id: entry.id, index: entry.choices[index].index, text: "ليس نص المحاولة" };
    send(ws, "reviewRequest", msg);
    send(ws, "reviewRequest", msg);
    await all(st => st.session.review?.active, "فتح مراجعة واحدة");
    assert.ok([tv, ...group].every(client => !client.state.session.request));
    cmd(h, "restart");
    await sync(h);
    assert.equal(h.state.session.request, null);
    const vote = (who, yes) => send(group[who], "reviewVote", { id: tv.state.session.review.id, agree: yes });
    assert.ok(!tv.state.session.review.votes && !tv.state.session.review.canVote);
    assert.notEqual(tv.state.session.review.text, msg.text);
    const effect = tv.state.session.review.effect;
    assert.ok(effect && group.every(client => client.state.session.review.effect === effect));
    if (["photoBlur", "photoPieces"].includes(tv.state.game)) {
      assert.ok(effect.includes(`نقطة لـ${tv.state.teams.a.name} بدلًا من ${tv.state.teams.b.name}`));
      assert.ok(effect.includes(tv.state.players[ws.playerId].name));
    }
    if (tv.state.game === "codenames") assert.ok(tv.state.codenames.cards.every(k => k.kind === null));
    vote(0, true); vote(0, true); vote(2, true); vote(4, true); vote(1, agree);
    await sync(group[1]);
    assert.equal(group[1].state.session.review.active, true);
    vote(3, agree);
    await all(st => !st.session.review?.active, "اتفاق مستقل لكل فريق");
    if (tv.state.game !== "codenames") {
      const decision = agree ? `${effect} · وافقت أغلبية كل فريق` : "بقي القرار الأصلي · لم يتحقق اتفاق الفريقين";
      assert.ok([tv, ...group].every(client => client.state.session.review.message === decision));
    }
    send(ws, "reviewRequest", msg);
    await sync(ws);
    assert.ok(!ws.state.session.review?.active);
  };
  cmd(h, "codenamesConfig", { clueMode: "voice", spySeconds: 45 });
  await begin("codenames");
  await all(st => st.codenames.awaiting, "انتظار الجاسوس");
  const c = tv.state.codenames;
  let spy = people[c.spies[c.turnTeam].id];
  assert.ok(!c.cards.length && !spy.state.codenames.timer.running);
  await prepare();
  assert.equal(spy.state.codenames.timer.total, 45);
  const cards = spy.state.codenames.cards;
  spy = await reconnect(c.spies[c.turnTeam].id, st => !st.codenames.cards.length && !st.codenames.timer.running);
  assert.deepEqual(spy.state.codenames.cards, cards);
  await checkSameRole(h, spy === h ? group[1] : spy);
  assert.equal(cards.length, 25);
  assert.ok(tv.state.codenames.cards.every(k => k.kind === null));
  for (const id of c.participants) assert.equal(people[id].state.codenames.cards.every(k => !!k.kind), Object.values(c.spies).some(s => s.id === id));
  const cn = (ws, t, fields) => send(ws, t, { turn: c.turn, n: c.reveals, ...fields });
  cn(spy, "codenamesClue", {});
  await sync(spy);
  assert.equal(spy.state.codenames.phase, "clue");
  cn(spy, "codenamesClue", { count: 2, word: "لا يظهر" });
  await all(st => st.codenames.phase === "guess", "استعداد المخمنين");
  const guessersIds = tv.state.session.readiness.eligible;
  await prepare();
  assert.equal(tv.state.codenames.clue.count, 2);
  assert.equal(tv.state.codenames.clue.word, "");
  // انقطع كل المخمّنين أثناء المراجعة: لا يُعاد كشف الخريطة حتى يستعد أحدهم.
  const dispute = h.state.session.review;
  cmd(h, "cancel");
  await all(st => st.session.request?.op === "cancel", "طلب إداري قبل مراجعة التلميح");
  const oldRequest = tv.state.session.request.id;
  send(h, "matchVote", { id: oldRequest, agree: true });
  send(h, "reviewRequest", { id: dispute.id, index: dispute.choices[0].index });
  await all(st => st.session.review?.active, "مراجعة التلميح الشفهي");
  cmd(h, "restart");
  await sync(h);
  assert.ok([tv, ...group].every(ws => !ws.state.session.request));
  const opposition = group.filter(ws => tv.state.players[ws.playerId].team !== c.turnTeam);
  for (const id of guessersIds) people[id].close();
  await until(tv, (_, screen) => guessersIds.every(id => !screen.last.state.peers.players.includes(id)), "انقطاع المخمّنين");
  assert.ok(tv.state.session.review.active);
  for (const ws of opposition.slice(0, 2)) send(ws, "reviewVote", { id: tv.state.session.review.id, agree: false });
  await until(tv, st => st.codenames.paused && !st.session.review, "التوقف بعد رفض الاعتراض");
  assert.deepEqual(tv.state.session.readiness.absent, guessersIds);
  assert.deepEqual(tv.state.codenames.cards, []);
  for (const id of guessersIds) {
    const i = ids.findIndex(x => x.playerId === id);
    group[i] = people[id] = await open("player", ids[i]);
  }
  h = people[a.playerId];
  await all(st => st.session.readiness?.waiting.length === guessersIds.length, "عودة المخمّنين");
  await prepare();
  assert.deepEqual(spy.state.codenames.cards, cards);
  assert.deepEqual(h.state.session.review.choices, []);
  for (const ws of group) send(ws, "matchVote", { id: oldRequest, agree: true });
  await Promise.all(group.map(ws => sync(ws)));
  assert.equal(tv.state.game, "codenames");
  assert.equal(tv.state.session.request, null);
  const codeGuesser = people[guessersIds[0]];
  console.log("✓ غياب المخمّنين أثناء مراجعة التلميح، انتظار عودتهم وحفظ القرار والخريطة");
  const i = cards.findIndex(k => k.kind === "black");
  cn(codeGuesser, "codenamesVote", { i });
  cn(spy, "codenamesConfirm", { i });
  await sync(spy);
  assert.equal(spy.state.codenames.phase, "guess");
  cn(codeGuesser, "codenamesConfirm", { i });
  await all(st => st.codenames.phase === "over", "كشف الأسود");
  assert.equal(tv.state.night[c.turnTeam === "a" ? "b" : "a"], 1);
  console.log("✓ خريطة سرية للجواسيس، عدد إلزامي في الشفهي، الاستعداد والكشف والفوز");
  cmd(h, "menu");
  cmd(h, "ghareebConfig", { mode: "teams", voteSeconds: 15 });
  await begin("ghareeb");
  const gb = (ws, t, targetId) => {
    const { n, ballotId } = ws.state.ghareeb;
    send(ws, t, { n, ballotId, targetId });
  };
  for (let n = 1; n <= 3; n++) {
    await all(st => st.ghareeb.n === n && st.ghareeb.awaiting, "استعداد الثنائي");
    await prepare();
    const g = tv.state.ghareeb;
    assert.ok(!g.word && !g.myWord && !g.odd.a && !g.odd.b);
    if (n === 1) {
      await checkSameRole(h, group[1]);
      const word = people[g.targetId].state.ghareeb.myWord;
      const back = await reconnect(g.targetId, st => !st.ghareeb.myWord && !st.ghareeb.odd.a && !st.ghareeb.odd.b);
      assert.equal(back.state.ghareeb.myWord, word);
    }
    if (n === 3) break;
    gb(people[g.targetId], "ghareebAnswered");
    await all(st => st.ghareeb.answered, "أجبت");
    gb(people[g.askerId], "ghareebAsked");
  }
  const night = tv.state.night;
  const teams = ["a", "b"].map(team => Object.keys(people).filter(id => tv.state.players[id].team === team));
  const odd = teams.map(ids => ids.find(id => ids.filter(other => people[other].state.ghareeb.myWord === people[id].state.ghareeb.myWord).length === 1));
  assert.ok(odd.every(Boolean));
  gb(h, "ghareebVoteRequest");
  await all(st => st.ghareeb.phase === "vote", "تخطّي التصويت");
  group.forEach(ws => gb(ws, "ghareebVote", ""));
  await all(st => st.ghareeb.n === 4 && st.ghareeb.awaiting, "الدور بعد التخطّي");
  assert.match(tv.state.ghareeb.voteReason, /الأغلبية/);
  assert.deepEqual(tv.state.ghareeb.chances, { a: 2, b: 2 });
  await prepare();
  const pair = tv.state.ghareeb;
  gb(people[pair.targetId], "ghareebAnswered");
  await all(st => st.ghareeb.answered, "الرد بعد التخطّي");
  gb(people[pair.askerId], "ghareebAsked");
  await all(st => st.ghareeb.n === 5 && st.ghareeb.awaiting, "دور بلا اقتراع سابق");
  assert.equal(tv.state.ghareeb.voteReason, "");
  await prepare();
  // اختار فريق بريئاً بالأغلبية وتخطّى الآخر: يُشرح ضياع الفرصة دون كشف الاختيارات.
  gb(h, "ghareebVoteRequest");
  await all(st => st.ghareeb.phase === "vote", "تصويت غير حاسم");
  const innocent = teams[1].find(id => id !== odd[1]);
  for (const [k, ids] of teams.entries()) for (const id of ids) gb(people[id], "ghareebVote", k ? "" : innocent);
  await all(st => st.ghareeb.n === 6 && st.ghareeb.awaiting, "الدور بعد خسارة فرصة");
  for (const ws of [tv, ...group]) {
    const g = ws.state.ghareeb;
    assert.match(g.voteReason, /خسر فرصة/);
    assert.deepEqual(g.chances, { a: 1, b: 2 });
    assert.ok(!g.history.length && !g.myWord && !g.odd.a && !g.odd.b);
    assert.deepEqual(g.ballots, { a: {}, b: {}, all: {} });
  }
  await prepare();
  assert.equal(tv.state.ghareeb.voteReason, "");
  gb(h, "ghareebVoteRequest");
  await all(st => st.ghareeb.phase === "vote", "التصويت");
  gb(h, "ghareebVote", odd[1]);
  await until(tv, st => st.ghareeb.voted.a.length, "صوت أول");
  assert.deepEqual(tv.state.ghareeb.ballots.a, {});
  for (const [k, ids] of teams.entries()) for (const id of ids) gb(people[id], "ghareebVote", odd[1-k]);
  await all(st => st.ghareeb.phase === "p2", "المرحلة الثانية");
  assert.match(tv.state.ghareeb.voteReason, /أصاب الفريقان/);
  assert.equal(tv.state.ghareeb.history.length, 0);
  gb(people[odd[0]], "ghareebP2Vote", "");
  await all(st => st.ghareeb.voted.a.length === 1, "تسجيل صوت قبل الإيقاف");
  cmd(h, "pauseNow");
  await all(st => st.session.request?.op === "pauseNow", "طلب إيقاف التصويت");
  for (const ws of group) send(ws, "matchVote", { id: ws.state.session.request.id, agree: true });
  await all(st => st.ghareeb.paused, "توقّف المرحلة الثانية");
  const voteLeft = tv.state.ghareeb.remaining;
  assert.ok(voteLeft > 0 && !tv.state.ghareeb.until);
  assert.ok([tv, ...group].every(ws => !ws.state.ghareeb.voteReason && !ws.state.ghareeb.myWord));
  await prepare();
  assert.ok(Math.abs(tv.state.ghareeb.until - tv.last.state.serverTime - voteLeft) < 100);
  assert.deepEqual(tv.state.ghareeb.voted.a, [odd[0]]);
  for (const [k, ids] of teams.entries()) for (const id of ids) gb(people[id], "ghareebP2Vote", !k && id !== odd[k] ? odd[k] : "");
  await all(st => st.ghareeb.phase === "over", "نتيجة الغريب");
  assert.deepEqual(tv.state.night, { ...night, a: night.a + 1 });
  assert.equal(tv.state.ghareeb.history.length, 4);
  console.log("✓ الغريب: التخطّي وخسارة الفرصة، إيقاف التصويت واستئنافه بالأصوات نفسها ونقطة واحدة");
  cmd(h, "menu");
  await all(st => !st.game, "القائمة قبل تسجيل المتابعين");
  // سجّل متابعاً في كل فريق قبل القرعة لنختبر خصم الشارح مهما كانت نتيجة القرعة.
  const absent = { a: { playerId: "watchA1", playerKey: "12".repeat(18) }, b: { playerId: "watchB2", playerKey: "34".repeat(18) } };
  async function leave(ws) {
    ws.close();
    await until(tv, (_, screen) => !screen.last.state.peers.players.includes(ws.playerId), "خروج المتابع");
  }
  for (const [team, identity] of Object.entries(absent)) {
    const ws = await open("player", identity);
    send(ws, "join", { name: `متابع ${team}`, team });
    await until(tv, st => st.players[identity.playerId], "تسجيل المتابع");
    await leave(ws);
  }
  cmd(h, "tabooConfig", { target: 3 });
  await begin("taboo");
  await all(st => st.taboo.phase === "ready", "الشارح");
  assert.ok(group.every(ws => !ws.state.taboo.card));
  const opponent = tv.state.taboo.turnTeam === "a" ? "b" : "a";
  const watcher = await open("player", absent[opponent]);
  assert.ok(!watcher.state.taboo.participants.includes(watcher.playerId));
  assert.ok(!watcher.state.session.readiness.eligible.includes(watcher.playerId));
  await prepare();
  const speakerId = tv.state.taboo.describer.id;
  const word = people[speakerId].state.taboo.card.word;
  const speaker = await reconnect(speakerId, st => !st.taboo.card && !st.taboo.timer.running);
  assert.equal(speaker.state.taboo.card.word, word);
  await checkSameRole(h, speaker === h ? group[1] : speaker);
  const voters = group.filter(ws => ws !== speaker);
  const requester = voters[0];
  assert.ok(speaker.state.taboo.card.word && !tv.state.taboo.card.word);
  const tb = (ws, type, fields) => send(ws, type, { turn: ws.state.taboo.turn, cardNo: ws.state.taboo.cardNo, ...fields });
  await until(watcher, st => st.taboo.phase === "turn", "متابعة الدور");
  assert.ok(people[teams[opponent === "a" ? 0 : 1][0]].state.taboo.card.forbidden.length);
  assert.deepEqual(watcher.state.taboo.card, tv.state.taboo.card);
  assert.equal(watcher.state.taboo.canChallenge, false);
  tb(watcher, "tabooChallenge", { reason: "letter" });
  await sync(watcher);
  assert.equal(watcher.state.taboo.phase, "turn");
  for (let n = 1; n <= 3; n++) {
    if (n === 1) {
      cmd(h, "restart");
      await all(st => st.session.request?.op === "restart", "طلب قبل المحاكمة");
    }
    tb(requester, "tabooChallenge", { reason: "letter" });
    await all(st => st.taboo.phase === "trial", "فتح المحاكمة");
    assert.equal(speaker.state.taboo.trial.canVote, false);
    if (n === 1) {
      cmd(h, "cancel");
      await sync(h);
      assert.ok([tv, ...group].every(ws => !ws.state.session.request));
      await until(watcher, st => st.taboo.phase === "trial", "متابعة المحاكمة");
      assert.equal(watcher.state.taboo.trial.canVote, false);
      assert.equal(watcher.state.taboo.trial.total, voters.length);
      tb(watcher, "tabooVote", { foul: true });
      await sync(watcher);
      assert.equal(watcher.state.taboo.trial.count, 0);
    }
    assert.ok(!requester.state.taboo.trial.votes && !speaker.state.taboo.card);
    tb(speaker, "tabooVote", { foul: true });
    for (const voter of voters.slice(0, 3)) tb(voter, "tabooVote", { foul: false });
    await all(st => st.taboo.phase === "turn", "عودة الدور");
    assert.equal(requester.state.taboo.myFailures, n);
    const decision = n === 3 ? "tabooSkip" : "tabooRight";
    tb(speaker, decision);
    tb(speaker, decision);
    await all(st => st.taboo.cardNo === n + 1, "قرار واحد للبطاقة");
  }
  assert.equal(requester.state.taboo.canChallenge, false);
  tb(voters[1], "tabooChallenge", { reason: "word" });
  await all(st => st.taboo.phase === "trial", "اعتراض آخر");
  assert.equal(requester.state.taboo.trial.canVote, true);
  voters.slice(0, 3).forEach(ws => tb(ws, "tabooVote", { foul: true }));
  await all(st => st.taboo.phase === "turnEnd", "ثبوت المخالفة");
  assert.equal(tv.state.taboo.score[tv.state.taboo.turnTeam], 1);
  // يغيب الفريق التالي بأكمله قبل القرعة، ولا يبقى إلا المتابع.
  const nextTeam = teams[opponent === "a" ? 0 : 1];
  for (const id of nextTeam) await leave(people[id]);
  await until(tv, st => st.taboo.phase === "ready", "تبادل الأدوار", 7000);
  assert.equal(tv.state.taboo.describer, null);
  assert.deepEqual(tv.state.session.readiness.need, { [opponent]: 2 });
  assert.ok(!tv.state.session.readiness.eligible.includes(watcher.playerId));
  for (const id of nextTeam) {
    const i = ids.findIndex(x => x.playerId === id);
    group[i] = people[id] = await open("player", ids[i]);
  }
  h = people[a.playerId];
  await all(st => st.session.readiness?.waiting.length === nextTeam.length, "عودة الفريق قبل قرعة الشارح");
  for (const id of nextTeam) ready(people[id]);
  await all(st => nextTeam.includes(st.taboo.describer?.id), "قرعة جديدة للمشاركين الأصليين");
  assert.ok(group.every(ws => !ws.state.taboo.card && !ws.state.taboo.timer.running));
  await leave(watcher);
  console.log("✓ الغائب عند البداية لا يرى الممنوعات ولا يعترض أو يصوّت أو يشارك في الدور التالي");
  await prepare();
  for (let i = 1; i <= 3; i++) {
    tb(people[tv.state.taboo.describer.id], "tabooRight");
    await all(st => st.taboo.score[st.taboo.turnTeam] === i, "نقطة الشارح");
  }
  assert.equal(tv.state.taboo.phase, "over");
  assert.equal(tv.state.night.a + tv.state.night.b, 3);
  console.log("✓ الكلمة الممنوعة: التصويت السري، الحظر الفردي بعد ثلاث مرات، العقوبة، الدور التالي والفوز");
  const cancel = async () => {
    cmd(h, "cancel");
    await all(st => st.session.request, "طلب الإلغاء");
    for (const ws of group) send(ws, "matchVote", { id: ws.state.session.request.id, agree: true });
    await all(st => !st.game, "إلغاء");
  };
  cmd(h, "menu");
  for (const mode of ["typing", "voice"]) {
    cmd(h, "drawConfig", { mode });
    await begin("draw");
    await all(st => st.draw.phase === "ready", "الرسام");
    await prepare();
    const d = tv.state.draw;
    assert.equal(d.phase, "choose");
    const before = people[d.drawer.id].state.draw.choices;
    const artist = await reconnect(d.drawer.id, st => !st.draw.choices.length && !st.draw.card && !st.draw.timer.running);
    assert.deepEqual(artist.state.draw.choices, before);
    await checkSameRole(h, artist === h ? group[1] : artist);
    const mate = people[Object.keys(people).find(id => id !== d.drawer.id && tv.state.players[id].team === d.turnTeam)];
    assert.ok(artist.state.draw.choices.length === 3 && !mate.state.draw.choices.length);
    send(artist, "drawChoose", { turn: d.turn, level: 2 });
    await all(st => st.draw.phase === "turn", "الرسم");
    cmd(h, mode === "voice" ? "pauseNow" : "cancel");
    await all(st => st.session.request, "طلب إداري أثناء الرسم");
    const old = h.state.session.request.id;
    send(h, "matchVote", { id: old, agree: true });
    const fields = { turn: d.turn, phase: "turn" };
    send(mate, "drawRight", fields);
    await sync(mate);
    assert.equal(mate.state.draw.phase, "turn");
    if (mode === "typing") {
      send(mate, "drawWatch");
      await until(mate, () => mate.last.draw?.m.k === "sync", "اشتراك في الرسم");
      send(mate, "drawWatch", { on: false });
      await sync(mate);
      const stroke = { k: "stroke", c: 1, w: 3, pts: [1, 2, 3, 4] };
      send(artist, "draw", { m: { k: "op", op: stroke } });
      await sync(artist);
      await sync(mate);
      assert.deepEqual(mate.last.draw.m.ops, []);
      send(mate, "drawWatch");
      await until(mate, () => mate.last.draw.m.ops?.length, "عودة الورقة عند تجديد الاشتراك");
      assert.deepEqual(mate.last.draw.m.ops, [stroke]);
      // لا تُحسب بداية نص أطول من الحقل جواباً ولا تُستهلك مهلة الإرسال.
      send(mate, "drawGuess", { ...fields, text: artist.state.draw.card.word.padEnd(60, "ـ") + "م" });
      await sync(mate);
      assert.equal(mate.state.draw.guesses.length, 0);
      assert.equal(mate.state.draw.phase, "turn");
      send(mate, "drawGuess", { ...fields, text: "تَخمين غير صحيـح" });
      await until(mate, st => st.draw.guesses.length, "تخمين");
      assert.equal(mate.state.draw.guesses[0].text, "تَخمين غير صحيـح");
      assert.equal(tv.state.draw.guesses.length, 0);
      send(mate, "drawGuess", { ...fields, text: artist.state.draw.card.word });
    } else send(artist, "drawRight", fields);
    await all(st => st.draw.phase === "turnEnd", "نجاح الرسم");
    if (mode === "voice") assert.equal(tv.state.session.request, null);
    assert.ok(tv.state.draw.score[d.turnTeam] > 0);
    if (mode === "voice") {
      await review(h, true);
      assert.equal(tv.state.draw.score[d.turnTeam], 0);
    } else await review(mate, false);
    for (const ws of group) send(ws, "matchVote", { id: old, agree: true });
    await Promise.all(group.map(sync));
    assert.ok(tv.state.draw.nextAt > Date.now() && !tv.state.session.request);
    await cancel();
  }
  console.log("✓ خربشة: سرية الخيارات والتخمينات وتأكيد الرسام في الشفهي");
  const bank = photoAnswers();
  const photoAnswer = g => bank.find(a => a.variants.some(v => `/photos/${encodeURIComponent(v.file)}` === g.photo.src)).answer;
  for (const [game, mode] of [["photoBlur", "blur"], ["photoPieces", "pieces"]]) {
    cmd(h, game + "Config", { rounds: 1, answer: 10 });
    await begin(game);
    await all(st => st.photos[mode].phase === "reveal", "كشف");
    const g = tv.state.photos[mode];
    assert.ok(!h.state.photos[mode].photo.src && !g.photo.answer && !g.queue.length);
    if (mode === "pieces") assert.equal(g.tiles.length, g.timing.grid ** 2);
    for (const ws of group) {
      assert.deepEqual(ws.state.photos[mode].tiles, []);
      assert.equal(photoDeadline(ws.state.photos[mode]), photoDeadline(g));
    }
    const viewer = group[3];
    const frame = (game, since = game.since) => send(tv, "pictureFrame", { mode, n: game.n, since, src: "data:image/webp;base64,YQ==" });
    delete viewer.last.pictureFrame;
    send(viewer, "pictureWatch", { mode, on: true });
    await until(tv, st => st.photos[mode].relay, "اشتراك في اللقطات");
    frame(g);
    await until(viewer, () => viewer.last.pictureFrame?.mode === mode, "لقطة الكشف للمشترك");
    assert.ok(!h.last.pictureFrame);
    delete viewer.last.pictureFrame;
    assert.equal((await fetch(base + "/api/photos/bank")).status, 403);
    send(h, "photosRing", { n: g.n });
    await all(st => st.photos[mode].phase === "answer", "جرس");
    const frozen = tv.state.photos[mode].elapsed;
    await checkSameRole(h, group[1]);
    await reconnect(a.playerId, st => !st.photos[mode].photo && !!st.photos[mode].pausedAt);
    assert.equal(tv.state.photos[mode].elapsed, frozen);
    assert.equal(tv.state.photos[mode].photo.src, g.photo.src);
    const resumed = tv.state.photos[mode];
    assert.deepEqual(resumed.tiles, g.tiles);
    assert.ok(resumed.since > g.since);
    frame(g);
    frame(resumed, g.since);
    await sync(tv);
    await sync(viewer);
    assert.ok(!viewer.last.pictureFrame);
    frame(resumed);
    await until(viewer, () => viewer.last.pictureFrame?.since === resumed.since, "عودة لقطة الجرس بعد الاستئناف");
    delete viewer.last.pictureFrame;
    const lateViewer = group[4];
    delete lateViewer.last.pictureFrame;
    send(lateViewer, "pictureWatch", { mode, on: true });
    await sync(lateViewer);
    assert.deepEqual(lateViewer.last.pictureFrame, { t: "pictureFrame", mode, n: resumed.n, since: resumed.since, src: "data:image/webp;base64,YQ==" });
    frame(resumed);
    await sync(tv);
    await sync(viewer);
    assert.ok(!viewer.last.pictureFrame, "لا تُرسل المصغّرة الثابتة مرتين للمشترك نفسه");
    send(lateViewer, "pictureWatch", { mode, on: false });
    await sync(lateViewer);
    delete lateViewer.last.pictureFrame;
    send(h, "photosAttempt", { n: g.n + 1, text: "لا أعرف 87645" });
    await all(st => st.photos[mode].phase === "reveal", "العودة للكشف");
    assert.equal(tv.state.photos[mode].elapsed, frozen);
    send(lateViewer, "pictureWatch", { mode, on: true });
    await sync(lateViewer);
    assert.ok(!lateViewer.last.pictureFrame, "لا تستعمل لقطة الجرس السابق بعد عودة الكشف");
    send(lateViewer, "pictureWatch", { mode, on: false });
    send(group[2], "photosRing", { n: g.n + 2 });
    await sync(group[2]);
    assert.equal(group[2].state.photos[mode].phase, "reveal");
    send(group[1], "photosRing", { n: g.n + 2 });
    await all(st => st.photos[mode].phase === "answer", "جرس الخصم");
    send(group[1], "photosAttempt", { n: g.n + 3, text: photoAnswer(g) });
    await all(st => st.photos[mode].phase === "result", "صحيح");
    assert.equal(tv.state.photos[mode].score.b, 1);
    assert.ok(group.every(ws => !ws.state.photos[mode].photo.src && ws.state.photos[mode].photo.answer === photoAnswer(g)));
    const result = tv.state.photos[mode];
    frame(result);
    await until(viewer, () => viewer.last.pictureFrame?.n === result.n, "لقطة النتيجة بعد الكشف على الشاشة");
    send(viewer, "pictureWatch", { mode, on: false });
    await until(tv, st => !st.photos[mode].relay, "وقف اللقطات دون مشتركين");
    cmd(h, "restart");
    await all(st => st.session.request?.op === "restart", "طلب إداري قبل مراجعة صورة");
    await review(h, mode === "blur");
    assert.ok(!tv.state.session.request && tv.state.photos[mode].nextAt > Date.now());
    assert.deepEqual(tv.state.photos[mode].score, mode === "blur" ? { a: 1, b: 0 } : { a: 0, b: 1 });
    await until(tv, st => st.photos[mode].phase === "end", "النهاية", 7500);
    cmd(h, "menu");
    await all(st => !st.game, "القائمة");
  }
  console.log("✓ الصور: حجب الأصل عن الجوال، تجميد الكشف وقفل الفريق والفوز التلقائي");
  for (const input of ["spoken", "typing"]) {
    cmd(h, "photoNameConfig", { input, rapid: 15 });
    await begin("photoName");
    await all(st => st.photos.rapid.phase === "rapid", "سمّيها");
    const g = tv.state.photos.rapid;
    const corrector = people[g.corrector];
    send(h, "pictureWatch", { mode: "rapid", on: true });
    await until(tv, st => st.photos.rapid.relay, "طلب عرض الصورة");
    shown(h, g);
    shown(tv, { n: g.n - 1, since: g.since });
    if (corrector) send(corrector, "photosRight", { n: g.n });
    await Promise.all([tv, ...group].map(sync));
    assert.equal(tv.state.photos.rapid.n, g.n);
    assert.ok(group.every(ws => !ws.state.photos.rapid.photo.src && !ws.state.photos.rapid.photo.answer));
    shown(tv);
    await until(h, st => st.photos.rapid.photo.src === g.photo.src, "الصورة بعد عرض التلفاز");
    assert.ok(!group[2].state.photos.rapid.photo.src);
    await checkSameRole(h, corrector || group[1]);
    assert.equal(group.filter(ws => ws.state.photos.rapid.photo.answer).length, Number(input === "spoken"));
    assert.ok(!g.photo.answer && !g.second.length);
    if (corrector) {
      assert.equal(tv.state.players[g.corrector].team, "b");
      send(h, "photosRight", { n: g.n });
      await sync(h);
      assert.equal(h.state.photos.rapid.n, g.n);
      send(corrector, "photosRight", { n: g.n });
      send(corrector, "photosRight", { n: g.n });
    } else send(h, "photosAttempt", { n: g.n, text: photoAnswer(g) });
    await all(st => st.photos.rapid.score.a === 1, "احتساب التسمية");
    assert.equal(tv.state.photos.rapid.n, g.n + 1);
    shown(tv, g);
    await sync(tv);
    assert.ok(tv.state.photos.rapid.relay && !h.state.photos.rapid.photo.src);
    shown(tv);
    await until(h, st => st.photos.rapid.photo.src, "الصورة التالية");
    send(h, "pictureWatch", { mode: "rapid", on: false });
    await until(h, st => !st.photos.rapid.photo.src, "إخفاء الصورة");
    const night = tv.state.night.a;
    await all(st => st.photos.rapid.phase === "result", "انتهاء اليد الأولى", 18000);
    await all(st => st.photos.rapid.phase === "handoff", "استعداد اليد الثانية", 8000);
    await prepare();
    const second = tv.state.photos.rapid;
    assert.equal(second.turn, "b");
    assert.notEqual(photoAnswer(second), photoAnswer(g));
    if (corrector) {
      assert.equal(tv.state.players[second.corrector].team, "a");
      shown(tv);
      await until(people[second.corrector], st => st.photos.rapid.photo.answer, "تأكيد عرض صورة الدور الثاني");
      send(people[second.corrector], "photosSkip", { n: second.n });
    } else send(group[1], "photosSkip", { n: second.n });
    await all(st => st.photos.rapid.n > second.n, "تخطي صورة من اليد الثانية");
    await all(st => st.photos.rapid.phase === "result", "انتهاء اليد الثانية", 18000);
    assert.equal(tv.state.night.a, night);
    await all(st => st.photos.rapid.phase === "end", "حسم سمّيها", 8000);
    assert.equal(tv.state.photos.rapid.winner, "a");
    assert.equal(tv.state.night.a, night + 1);
    cmd(h, "menu");
    await all(st => !st.game, "القائمة");
  }
  console.log("✓ سمّيها: التلفاز أولاً، مصحّح واحد من الخصم والكتابة التلقائية ومنع تكرار القرار");
  const questions = buildBankFromPresets([]);
  cmd(h, "huroofConfig", { ring: 2, first: 3, other: 1, open: 2, result: 1, select: 2 });
  await begin("huroof");
  const phase = p => all(st => st.huroof.phase === p, `حروف: ${p}`);
  await phase("preview");
  for (const ws of [tv, ...group]) assert.deepEqual(Object.keys(ws.state.current.question), ["letter"]);
  await phase("ring");
  const q1 = h.state.current.question;
  assert.ok(q1.text && !q1.answer && !q1.hint && !Object.keys(h.state.cells).length);
  await phase("result");
  assert.ok(h.state.current.question.answer);
  await phase("preview");
  await phase("ring");
  const q2 = h.state.current.question;
  assert.equal(q2.letter, q1.letter);
  assert.notEqual(q2.text, q1.text);
  const letter = (ws, t, extra) => send(ws, t, { n: ws.state.huroof.n, ...extra });
  const correct = () => questions[h.state.current.question.letter].find(q => q.text === h.state.current.question.text).answer;
  letter(h, "huroofRing");
  await phase("first");
  await checkSameRole(h, group[1]);
  await reconnect(a.playerId, st => st.huroof.paused && !st.current.question && !st.current.timer.running);
  assert.deepEqual(h.state.current.question, q2);
  const observer = await open("player", absent.b);
  assert.ok(h.state.huroof.canWrite && !group[1].state.huroof.canWrite);
  letter(h, "huroofAnswer", { text: "خطأ تجريبي 9761" });
  await phase("other");
  await until(observer, st => st.huroof.phase === "other", "متابعة محاولة الخصم");
  assert.equal(observer.state.huroof.canWrite, false);
  assert.ok(!h.state.huroof.canWrite && group[1].state.huroof.canWrite);
  await phase("open");
  cmd(h, "pauseNow");
  await all(st => st.session.request?.op === "pauseNow", "طلب إيقاف قبل الحل");
  letter(group[1], "huroofAnswer", { text: correct() });
  await phase("result");
  assert.equal(tv.state.session.request, null);
  cmd(h, "cancel");
  await all(st => st.session.request?.op === "cancel", "طلب إلغاء قبل مراجعة الخلية");
  assert.equal(tv.state.teams.b.score, 0);
  await until(observer, st => st.huroof.phase === "result", "متابعة الحل");
  assert.deepEqual(observer.state.session.review.choices, []);
  await review(h, false);
  assert.ok(!tv.state.session.request && !tv.state.huroof.paused && tv.state.huroof.until > Date.now());
  await phase("select");
  assert.equal(tv.state.teams.b.score, 1);
  assert.equal(Object.keys(group[3].state.cells).length, 25);
  await until(observer, st => st.huroof.phase === "select", "متابعة اختيار الخلية");
  assert.deepEqual(observer.state.cells, {});
  await leave(observer);
  assert.equal(Object.keys(h.state.cells).length, 0);
  // الفريق ب يربط اليسار باليمين عبر صفّ الخلية الأولى العشوائية.
  const row = Object.values(tv.state.cells).find(c => c.owner === "b").r;
  const nextCell = () => Object.values(tv.state.cells).find(c => c.r === row && !c.owner).id;
  const cellId = nextCell();
  letter(group[3], "huroofCell", { cellId });
  await sync(group[3]);
  assert.equal(group[3].state.huroof.phase, "select");
  letter(group[1], "huroofCell", { cellId });
  await phase("ring");
  assert.equal(tv.state.current.cellId, cellId);
  assert.equal(Object.keys(group[1].state.cells).length, 0);
  const nightB = tv.state.night.b;
  for (let count = 2; count <= 5; count++) {
    letter(group[1], "huroofRing");
    await phase("first");
    letter(group[1], "huroofAnswer", { text: correct() });
    await phase("result");
    assert.equal(tv.state.night.b, nightB);
    if (count === 5) break;
    await phase("select");
    letter(group[1], "huroofCell", { cellId: nextCell() });
    await phase("ring");
  }
  await phase("end");
  assert.equal(tv.state.winner, "b");
  assert.equal(tv.state.night.b, nightB + 1);
  cmd(h, "menu");
  await all(st => !st.game, "القائمة بعد وصل الحافتين");
  cmd(h, "codenamesConfig", { clueMode: "typed", spySeconds: 15 });
  await begin("codenames");
  await all(st => st.codenames.awaiting, "الجاسوس الكاتب");
  await prepare();
  const typed = tv.state.codenames;
  send(people[typed.spies[typed.turnTeam].id], "codenamesClue", { turn: typed.turn, n: typed.reveals, count: 1, word: "تجريبي" });
  await all(st => st.codenames.phase === "guess", "التلميح المكتوب");
  await prepare();
  assert.equal(h.state.codenames.clue.word, "تجريبي");
  await review(h, true);
  assert.equal(tv.state.codenames.turn, typed.turn + 1);
  assert.equal(tv.state.codenames.reveals, typed.reveals);
  assert.equal(tv.state.codenames.turnResult.end, "disputed");
  for (const end of ["neutral", "opponent", "pass", "limit", "timeout"]) {
    await prepare();
    const { turn, reveals, turnTeam: team, spies } = tv.state.codenames;
    const nextSpy = people[spies[team].id];
    let pick = null;
    if (end !== "timeout") {
      send(nextSpy, "codenamesClue", { turn, n: reveals, count: 1, word: "تجريبي" });
      await all(st => st.codenames.phase === "guess" && st.codenames.awaiting, "التخمين التالي");
      assert.ok(!tv.state.codenames.turnResult && !tv.state.codenames.clue);
      const picker = people[tv.state.session.readiness.waiting[0]];
      await prepare();
      const kind = end === "neutral" ? end : end === "opponent" ? (team === "a" ? "b" : "a") : team;
      for (let n = reveals; n <= reveals + Number(end === "limit"); n++) {
        const map = nextSpy.state.codenames.cards;
        const i = map.findIndex(k => !k.open && k.kind === kind);
        pick = { word: map[i].word, kind };
        send(picker, "codenamesVote", { turn, n, i });
        send(picker, "codenamesConfirm", { turn, n, i });
        await all(st => st.codenames.reveals === n + 1, `كشف ${end}`);
      }
      if (end === "pass") {
        send(picker, "codenamesPass", { turn, n: reveals + 1 });
        pick = null;
      }
    }
    await all(st => st.codenames.turn === turn + 1 && st.codenames.awaiting, `الاستعداد بعد ${end}`, end === "timeout" ? 17500 : 4000);
    for (const ws of [tv, ...group]) {
      const c = ws.state.codenames;
      assert.deepEqual(c.turnResult, { team, end: pick ? null : end, pick });
      assert.ok(!c.cards.length && !c.history.length && !c.clue && !c.last && !c.timer.running);
    }
  }
  console.log("✓ إعلان الكشف المحايد والخاطئ والاكتفاء ونفاد التخمينات والوقت دون كشف الخريطة");
  await cancel();
  cmd(h, "ghareebConfig", { mode: "ffa" });
  await begin("ghareeb");
  for (let n = 1; n <= 3; n++) {
    await all(st => st.ghareeb.n === n && st.ghareeb.awaiting, "السؤال الفردي");
    await prepare();
    const g = tv.state.ghareeb;
    if (n === 3) break;
    gb(people[g.targetId], "ghareebAnswered");
    await all(st => st.ghareeb.answered, "الرد الفردي");
    gb(people[g.askerId], "ghareebAsked");
  }
  const innocents = Object.keys(people).filter(id => group.filter(ws => ws.state.ghareeb.myWord === people[id].state.ghareeb.myWord).length > 1);
  assert.equal(innocents.length, 5);
  const common = people[innocents[0]].state.ghareeb.myWord;
  gb(h, "ghareebVoteRequest");
  await all(st => st.ghareeb.phase === "vote", "تصويت فردي");
  cmd(h, "pause", { on: true });
  await all(st => st.session.pausePending, "إيقاف عند فاصل التصويت");
  for (const [id, ws] of Object.entries(people)) gb(ws, "ghareebVote", id === innocents[0] ? "" : innocents[0]);
  await all(st => st.ghareeb.phase === "guess", "تخمين الغريب");
  assert.deepEqual(tv.state.session.readiness.waiting, []);
  const guessers = group.filter(ws => ws.state.session.readiness.waiting.length);
  assert.equal(guessers.length, 1);
  assert.equal(tv.state.ghareeb.until, 0);
  assert.ok(!tv.state.session.pausePending && group.every(ws => !ws.state.ghareeb.canGuess));
  assert.equal(tv.state.ghareeb.remaining, tv.state.ghareeb.voteSeconds * 1000);
  const [guesser] = guessers;
  const { n, ballotId } = tv.state.ghareeb;
  const tryGuess = (data = {}) => send(guesser, "ghareebGuess", { n, ballotId, word: common, ...data });
  tryGuess();
  await sync(guesser);
  assert.equal(guesser.state.ghareeb.awaiting, true);
  ready(guesser);
  await all(st => !st.ghareeb.awaiting, "استعداد الغريب وحده");
  assert.ok(tv.state.ghareeb.until - tv.last.state.serverTime > 14000);
  assert.equal(group.filter(ws => ws.state.ghareeb.canGuess).length, 1);
  assert.ok(!tv.state.ghareeb.word && !tv.state.ghareeb.odd.a);
  send(people[innocents[0]], "ghareebGuess", { n, ballotId, word: common });
  await sync(people[innocents[0]]);
  assert.equal(people[innocents[0]].state.ghareeb.phase, "guess");
  tryGuess({ n: n - 1 });
  tryGuess({ ballotId: ballotId - 1 });
  tryGuess({ word: "...ـــ" });
  tryGuess({ word: common.padEnd(80, "ـ") + "م" });
  await sync(guesser);
  assert.equal(guesser.state.ghareeb.canGuess, true);
  cmd(h, "pauseNow");
  await all(st => st.session.request?.op === "pauseNow", "إيقاف التخمين");
  for (const ws of group) send(ws, "matchVote", { id: ws.state.session.request.id, agree: true });
  await all(st => st.ghareeb.paused, "توقف التخمين");
  tryGuess();
  await sync(guesser);
  assert.ok(guesser.state.ghareeb.paused && !guesser.state.ghareeb.canGuess);
  ready(guesser);
  await until(guesser, st => st.ghareeb.canGuess, "عودة التخمين الخاص");
  tryGuess({ word: common.padEnd(80, "ـ") });
  await all(st => st.ghareeb.phase === "over", "حسم الغريب الفردي");
  assert.ok(tv.state.ghareeb.guessOk);
  console.log("✓ التلميح الكتابي وإلغاؤه دون كشف، والتخمين الفردي السري للغريب");
  const items = (await (await fetch(base + "/api/suggestions")).json()).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].text, "لا أعرف 87645");
  assert.ok(!items[0].playerId && !items[0].name);
  assert.ok(!bank.find(row => row.id === items[0].source).aliases.includes(items[0].text));
  console.log("✓ مراجعة التلميح والإجابة والشفهي: سرية، منع التكرار، نقل النقطة واقتراح محلي بلا أسماء");
  console.log("✓ حروف: الصمت والاستبدال للحرف نفسه، الجرس، الخصم، الفتح، تثبيت النقطة واختيار صاحبها فقط");
}

function tiedTrial() {
  for (const first of [true, false]) {
    const t = createTaboo();
    const st = { taboo: t };
    const act = (type, payload) => applyTaboo(st, type, payload);
    Object.assign(t, { phase: "ready", participants: ["a", "b", "c"], turnTeam: "a", describer: { id: "a" } });
    act("tabooStartTurn", { card: { word: "أولى" } });
    const end = t.timer.endsAt;
    if (!first) act("tabooRight", { now: end - 34000, card: { word: "ثانية" } });
    act("tabooChallenge", { now: end - 10000, id: "b", reason: "word", eligible: ["b", "c"] });
    if (!first) {
      act("tabooVote", { now: end, id: "b", foul: true });
      act("tabooVote", { now: end, id: "c", foul: false });
    }
    act("tabooDecision", { now: end + 10000, card: { word: "بديلة" } });
    assert.equal(t.timer.endsAt - (end + 10000), first ? 60000 : 34000);
    assert.equal(t.score.a, first ? 0 : 1);
    assert.equal(t.skipsUsed.a, 0);
    assert.equal(t.card.word, "بديلة");
    assert.deepEqual(t.failures, {});
  }
  console.log("✓ التعادل والامتناع يعيدان ٣٤ أو ٦٠ ثانية مع الحفاظ على النقاط والرصيد");
}

function timedLetters(board, base, participants) {
  const state = structuredClone(base);
  const [first, rival] = participants;
  state.game = "huroof";
  state.huroof = newHuroof();
  const cell = id => state.cells[id];
  // نترك خانتين فقط في لوحة الاختبار دون صنع مسار فائز.
  for (const c of Object.values(state.cells)) c.owner = "blocked";
  Object.assign(cell("r0c0"), { letter: "ب", owner: null });
  const card = { text: "عاصمة لبنان؟", answer: "بيروت", aliases: ["مدينة بيروت"] };
  const room = { board, state, bank: { ب: [card, { ...card }] } };
  const act = (type, now, fields) => {
    room.state = runHuroof(room, `huroof${type}`, { n: room.state.huroof.n, id: first, ...fields }, now);
    return room.state.huroof;
  };
  const view = playerId => letterView(room.state, { meta: { role: "player", playerId } });
  const check = (h, phase, until) => assert.deepEqual([h.phase, h.until], [phase, until]);
  assert.deepEqual(room.state.huroof.config, { ring: 30, first: 8, other: 15, open: 20, result: 4, select: 15 });
  check(act("Start", 1000, { participants }), "preview", 4000);
  assert.deepEqual(view(first).current.question, { letter: "ب" });
  check(act("Ring", 3999), "preview", 4000);
  check(act("Skip", 3999), "preview", 4000);
  check(act("Tick", 4000), "ring", 34000);
  assert.equal(view(first).current.turn, null);
  const old = room.state.huroof.n;
  check(act("Ring", 5000), "first", 13000);
  assert.equal(room.state.players[first].fastest, 1000);
  assert.equal(view(rival).current.turn, "a");
  check(act("Answer", 5200, { n: old, text: "بيروت" }), "first", 13000);
  check(act("Answer", 5250, { text: "بيروت".padEnd(120, "ـ") + "م" }), "first", 13000);
  assert.equal(room.state.huroof.attempts.length, 0);
  check(act("Answer", 5300, { text: "مدينة بيروت" }), "first", 13000);
  assert.match(view(first).huroof.feedback, /الحرف/);
  assert.equal(view(rival).huroof.feedback, "");
  act("Pause", 6000);
  assert.equal(view(first).current.question, null);
  check(act("Tick", 13000), "first", 13000);
  check(act("Resume", 20000), "first", 27000);
  check(act("Answer", 20100, { text: "مدينة بيروت" }), "other", 35100);
  assert.equal(view(first).current.turn, "b");
  check(act("Answer", 20200, { text: "بيروت" }), "other", 35100);
  check(act("Answer", 35100, { id: rival, text: "بيروت" }), "other", 35100);
  check(act("Tick", 35100), "open", 55100);
  assert.equal(view(rival).current.turn, "open");
  check(act("Tick", 55100), "result", 59100);
  assert.equal(view(first).current.turn, null);
  const failed = structuredClone(room.state);
  check(act("Tick", 59100), "end", 0);
  assert.match(room.state.huroof.note, /نفدت/);
  assert.deepEqual(room.state.night, { a: 0, b: 0 });
  room.state = failed;
  Object.assign(room.state.cells.r1c1, { letter: "ق", owner: null });
  assert.deepEqual(unavailable(room), ["ق"]);
  room.bank = { ...room.bank, ق: [{ text: "أداة للكتابة؟", answer: "قلم" }] };
  check(act("Tick", 59100), "preview", 62100);
  check(act("Tick", 62100), "ring", 92100);
  assert.equal(room.state.current.cellId, "r1c1");
  assert.match(room.state.huroof.note, /لا يوجد بديل/);
  act("Ring", 63000);
  check(act("Tick", 71000), "other", 86000);
  check(act("Answer", 72000, { id: rival, text: "قلم" }), "result", 76000);
  assert.equal(view(first).current.turn, "b");
  assert.equal(room.state.cells.r1c1.owner, null);
  check(act("Tick", 76000), "select", 91000);
  assert.equal(view(rival).current.turn, "b");
  assert.equal(room.state.cells.r1c1.owner, "b");
  assert.equal(Object.keys(view(first).cells).length, 0);
  assert.equal(Object.keys(view(rival).cells).length, 25);
  room.state.players.watcher = { team: "b" };
  assert.equal(Object.keys(view("watcher").cells).length, 0);
  check(act("Tick", 91000), "preview", 94000);
  check(act("Tick", 94000), "ring", 124000);
  assert.equal(room.state.current.cellId, "r0c0");
  act("Skip", 94010, { id: "watcher" });
  act("Skip", 94020, { n: old });
  assert.equal(view(first).huroof.skip.count, 0);
  act("Skip", 94030);
  act("Skip", 94040);
  act("Ring", 94050, { id: rival });
  assert.deepEqual(view(first).huroof.skip, { voted: true, count: 1, total: participants.length });
  assert.equal(view(rival).huroof.skip.voted, false);
  for (const id of participants.slice(1, -1)) check(act("Skip", 94060, { id }), "first", 102050);
  check(act("Skip", 94070, { id: participants.at(-1) }), "result", 98070);
  assert.ok(room.state.huroof.skipped && room.state.current.answerRevealed && !room.state.huroof.correct);
  console.log("✓ مدد حروف الست، رسائل قديمة، اقتراب خاص وإعادة واحدة، توقف، نفاد البديل واختيار تلقائي");
}

async function reviewLimits(base, participants) {
  const state = structuredClone(base);
  state.game = "photoName";
  const g = state.photos.rapid;
  Object.assign(g, { phase: "result", participants, nextAt: Date.now() + 5000,
    decisions: ["قلم", "دفتر", "كتاب"].map(answer => ({ answer, team: "a", right: false, attempts: [] })) });
  g.config.input = "spoken";
  let online = participants.slice(0, 1);
  const r = createResultReview({ mode: "host", state }, { online: () => online, update() {} });
  try {
    r.sync();
    const [id, other] = participants;
    const request = index => ({ id: r.view(id).id, index });
    r.request(id, request(0));
    assert.match(r.view(id).message, /غياب/);
    online = participants;
    const second = request(2);
    r.request(id, request(1));
    r.request(other, second);
    assert.equal(r.view(id).answer, "دفتر");
    assert.equal(r.view().effect, `نقطة لـ${state.teams.a.name}`);
    const saved = r.snapshot();
    assert.ok(saved.ballot.until - Date.now() > 14500);
    r.clear();
    saved.ballot.until = Date.now() + 30;
    r.restore(saved, 0);
    await until({ state }, () => !r.active(), "انتهاء التصويت");
    assert.match(r.view(id).message, /انتهت المهلة/);
    assert.deepEqual(r.view(id).choices.map(x => x.index), [2]);
    assert.equal(g.score.a, 0);
  } finally { r.clear(); }
  console.log("✓ غياب فريق، طلبان متزامنان، انتهاء مهلة التصويت دون تغيير النتيجة");
  state.game = "draw";
  Object.assign(state.draw, { phase: "turnEnd", turnTeam: "a", turn: 1, mode: "voice", participants,
    nextAt: Date.now() + 6000, card: { word: "قلم", level: 1 }, result: { team: "a", points: 2 }, score: { a: 2, b: 0 } });
  try {
    r.sync();
    const first = participants[0];
    r.request(first, { id: r.view(first).id, index: 0 });
    const id = r.view(first).id;
    assert.equal(r.view().effect, `سحب نقطتين من ${state.teams.a.name} في هذا الدور`);
    for (const voter of participants) r.vote(voter, { id, agree: true });
    assert.equal(state.draw.score.a, 0);
    const saved = r.snapshot();
    r.clear();
    r.restore(saved, 0);
    assert.deepEqual(r.view(first).choices, []);
    assert.equal(state.draw.result.team, null);
  } finally { r.clear(); }
  console.log("✓ استعادة قرار خربشة الشفهي الملغى دون فتح مراجعة سرقة جديدة");
  // وصلت المحاولات في الملّي ثانية نفسها. نراجع من الأحدث للأقدم مع إعادة فتح الحفظ بينهما.
  const draw = state.draw;
  Object.assign(draw, { turn: 2, mode: "typing", score: { a: 2, b: 4 }, result: { team: "b", points: 1 },
    nextAt: Date.now() + 6000, guesses: [4, 3, 1].map((points, i) => ({ playerId: participants[i === 2 ? 1 : 0],
      team: i === 2 ? "b" : "a", text: ["قلم حبر", "قلم كتابة", "قلم"][i], points, ok: i === 2, at: 1000 })) });
  const proposed = [];
  const review = createResultReview({ mode: "host", state }, { online: () => online, update() {}, suggest: x => proposed.push(x.text) });
  try {
    review.sync();
    const first = participants[0];
    for (const index of [1, 0]) {
      review.request(first, { id: review.view(first).id, index });
      const { id, effect } = review.view();
      assert.equal(effect, review.view(first).effect);
      assert.ok(effect.includes(state.players[first].name));
      assert.match(effect, index ? /سبقت الإجابة المحتسبة/ : /بقيمة الكلمة وقت/);
      assert.ok(effect.includes(index ? `3 نقاط لـ${state.teams.a.name} وإلغاء نقطة ${state.teams.b.name}` : `4 نقاط لـ${state.teams.a.name} بدلًا من 3`));
      for (const voter of participants) review.vote(voter, { id, agree: true });
      assert.ok(review.view().message.startsWith(effect));
      assert.deepEqual(draw.score, { a: index ? 5 : 6, b: 3 });
      const snapshot = review.snapshot();
      review.clear();
      review.restore(snapshot, 0);
      assert.equal(review.view(first).choices.length, index);
    }
    assert.deepEqual(proposed, ["قلم كتابة", "قلم حبر"]);
  } finally { review.clear(); }
  console.log("✓ أثر التصحيح على التلفاز والجوال: الأسبق قبل التلميح يستعيد قيمة الكلمة دون مضاعفة النقاط");
}

// نبدأ من درجات وأزمنة معروفة ونقرأ الملف الذي كتبه الخادم فعلياً بعد كل قرار.
async function savedRounds(file) {
  const board = JSON.parse(readFileSync(new URL("../data/board.json", import.meta.url)));
  const ids = [a, b, { playerId: "third333", playerKey: "c".repeat(36) }, { playerId: "four4444", playerKey: "d".repeat(36) }];
  const participants = ids.map(x => x.playerId);
  let baseState = createState(board);
  for (const [i, id] of participants.entries()) baseState = applyAction(baseState, board, { type: "playerJoin", payload: { id, team: i % 2 ? "b" : "a", name: `لاعب ${i}` } });
  timedLetters(board, baseState, participants);
  await reviewLimits(baseState, participants);
  const savedAt = Date.now() - 80000;
  const save = (game, state, extra) => writeFileSync(file, JSON.stringify({ savedAt, mode: "host", state: { ...state, game }, ...extra }));
  const read = () => JSON.parse(readFileSync(file));
  let tv, phones;
  async function restart(execArgv) {
    await stop();
    await start(file, ROOT_DIR, execArgv);
    tv = await open("screen");
    const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
    phones = await Promise.all(ids.map(x => open("player", x)));
    assert.ok(!tv.state.session.review);
    send(organizer, "chooseMode", { mode: "host", ...a });
    await Promise.all([tv, ...phones].map(ws => until(ws, st => st.session.hostId === a.playerId, "استعادة الإدارة")));
  }
  const letters = structuredClone(baseState);
  for (let i = 0; i < 4; i++) letters.cells[`r${i}c0`].owner = "a";
  letters.teams.a.score = 4;
  Object.assign(letters.current, { cellId: "r4c0", question: { text: "مدينة؟", answer: "بيروت", letter: "ب" }, revealed: true, answerRevealed: true });
  letters.huroof = { ...newHuroof(), phase: "result", participants, until: savedAt + 1600, correct: participants[3],
    attempts: ["بيروت الكبرى", "بيروت المدينة", "بيروت"].map((text, i) => ({ playerId: participants[i === 2 ? 3 : i], team: i ? "b" : "a", status: i === 2 ? "correct" : "wrong", text })) };
  save("huroof", letters);
  await restart();
  const request = ws => { const r = ws.state.session.review; send(ws, "reviewRequest", { id: r.id, index: r.choices[0].index }); };
  const agree = ws => send(ws, "reviewVote", { id: ws.state.session.review.id, agree: true });
  request(phones[1]);
  await until(phones[0], st => st.session.review.active, "فتح المراجعة");
  agree(phones[0]);
  await until(phones[0], st => !st.session.review.canVote, "تسجيل الصوت");
  const first = await waitSaved(file, x => x.review?.ballot?.votes.length === 1, "حفظ أول صوت");
  first.savedAt -= 80000;
  first.review.ballot.until -= 80000;
  await stop();
  writeFileSync(file, JSON.stringify(first));
  // إغلاق الشاشة بعد تحميل اللقطة وقبل إعادة الاقتران لا يستهلك التصويت أو ينسى الأصوات.
  for (const signal of ["SIGHUP", "SIGTERM", "SIGINT"]) {
    await start(file, ROOT_DIR, ["--require", shutdownClock(dirname(file))]);
    const screen = await open("screen");
    assert.ok(!screen.state.session.hostId && !screen.state.session.review);
    const saved = await closeNormally(file, 90000, signal);
    assert.equal(saved.savedAt, first.savedAt, signal);
    assert.deepEqual(saved.review, first.review, signal);
    assert.deepEqual(saved.state.huroof, first.state.huroof, signal);
  }
  console.log("✓ بقي التصويت والصوت الأول ووقت المراجعة بعد ثلاثة إغلاقات قبل الاقتران");
  // نحاكي قفل ويندوز للحفظ الأساسي، ثم قفل ملف الاسترداد أيضاً قبل الفوز.
  const lock = file + ".lock.cjs";
  const fallback = file + ".pending.tmp";
  const second = file + ".pending2.tmp";
  writeFileSync(lock, `const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(file)} || (to === ${JSON.stringify(fallback)} && fs.existsSync(to))) throw Object.assign(new Error('file busy'), { code: 'EPERM' });
      return rename(from, to);
    };`);
  await restart(["--require", lock]);
  assert.equal(phones[0].state.session.review.canVote, false);
  assert.match(tv.state.session.review.effect, /دون زيادة/);
  assert.ok(tv.state.session.review.effect.includes(letters.players[b.playerId].name));
  assert.equal(tv.state.huroof.correct, participants[3]);
  assert.ok(tv.state.session.review.until - Date.now() > 12000);
  phones.slice(1).forEach(agree);
  // لا ترسل أصوات الاقتراع التالي من جوال ما زال يعرض معرّف الاقتراع السابق.
  await Promise.all([tv, ...phones].map(ws => until(ws, st => st.session.review?.message && !st.session.review.active, "اكتمال التصويت المحفوظ")));
  assert.equal(phones[0].state.huroof.correct, b.playerId);
  request(phones[0]);
  await Promise.all([tv, ...phones].map(ws => until(ws, st => st.session.review?.active && st.session.review.text === "بيروت الكبرى" && (ws === tv || st.session.review.canVote), "أسبقية المحاولة")));
  const transfer = tv.state.session.review.effect;
  assert.ok(transfer.includes(`نقطة لـ${letters.teams.a.name} بدلًا من ${letters.teams.b.name}`));
  assert.ok(phones.every(ws => ws.state.session.review.effect === transfer));
  phones.forEach(agree);
  await until(tv, st => st.huroof.correct === a.playerId, "التصحيح قبل الفوز");
  assert.equal(tv.state.session.review.message, `${transfer} · وافقت أغلبية كل فريق`);
  assert.equal(tv.state.night.a, 0);
  await until(tv, st => st.huroof.phase === "end", "تثبيت الخلية الحاسمة");
  assert.equal(tv.state.cells.r4c0.owner, "a");
  assert.equal(tv.state.teams.a.score, 5);
  assert.deepEqual(participants.map(id => tv.state.players[id].score), [1, 0, 0, 0]);
  assert.deepEqual(tv.state.night, { a: 1, b: 0 });
  await waitSaved(second, x => x.state.winner === "a", "حفظ الفوز مع قفل الملفين");
  assert.notEqual(JSON.parse(readFileSync(fallback)).state.winner, "a");
  assert.equal(read().review.ballot.votes.length, 1);
  await restart();
  assert.deepEqual(tv.state.night, { a: 1, b: 0 });
  await waitSaved(file, x => x.state.winner === "a", "عودة الحفظ للملف الأساسي");
  await until(tv, () => !existsSync(fallback) && !existsSync(second), "تنظيف ملفّي الاسترداد بعد نجاح الحفظ");
  console.log("✓ استعادة الفوز رغم قفل ملف الحالة والاسترداد الأول ثم عودة الحفظ الأساسي");
  await stop();
  console.log("✓ استعادة تصويت جارٍ وأسبقية المحاولة وتصحيح الخلية الحاسمة ونقطة السهرة مرة واحدة");

  const draw = structuredClone(baseState);
  Object.assign(draw.draw, { phase: "turn", turnTeam: "a", mode: "typing", participants, drawer: draw.players[a.playerId], turn: 2,
    timer: { running: true, total: 60, endsAt: savedAt + 750 }, card: { word: "شمس", near: ["قمر"], level: 2, topic: "تجربة" },
    turns: { a: 0, b: 1 }, target: 5, score: { a: 0, b: 4 } });
  const stroke = { k: "stroke", c: 1, w: 3, pts: [1, 2, 3, 4] };
  // الرسم المتواصل أسرع من مهلة تجميع الكتابة للقرص. لا ننتظر رفع القلم الأخير للحفظ.
  const continuous = structuredClone(draw);
  continuous.draw.timer.endsAt = savedAt + 10000;
  save("draw", continuous);
  const histories = ["truth", "photos"].map(game => join(dirname(file), `${game}-seen.json`));
  for (const path of histories) {
    writeFileSync(path, '["previous"]');
    utimesSync(path, 1000000000, 1000000000);
  }
  await restart(["--require", testClock(dirname(file))]);
  ready(phones[0]); ready(phones[2]);
  await until(phones[0], st => st.draw.phase === "turn", "رسم متواصل");
  for (let i = 0; i < 10; i++) {
    send(phones[0], "draw", { m: { k: "op", op: { ...stroke, pts: [i, 2, i, 4] } } });
    await sync(phones[0]);
    await move(null, 100);
  }
  const partial = read();
  assert.ok(partial.drawing?.length >= 7, "تأخر حفظ الورقة أثناء الرسم المتواصل");
  for (const path of histories) assert.equal(statSync(path).mtimeMs, 1000000000000, "أُعيدت كتابة سجلّ لم يتغير أثناء الرسم");
  await restart();
  assert.equal(tv.state.draw.timer.remaining, partial.state.draw.timer.endsAt - partial.savedAt);
  ready(phones[0]); ready(phones[2]);
  await until(tv, st => st.draw.phase === "turn", "استعادة آخر خطوط مكتملة");
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw, "استعادة الورقة أثناء الرسم");
  assert.deepEqual(tv.last.draw.m.ops, partial.drawing);
  // قد يعود الرسّام على اتصال جديد قبل اكتشاف انقطاع القديم. لا تضيع نهاية الخط في المزامنة.
  send(phones[0], "draw", { m: { ...stroke, k: "begin" } });
  await until(tv, () => tv.last.draw.m.k === "begin", "خط لم يُرفع عنه الإصبع");
  const replacement = await open("player", ids[0]);
  send(replacement, "drawWatch");
  await until(replacement, () => replacement.last.draw?.m.k === "sync", "عودة الرسام قبل إغلاق الاتصال السابق");
  const complete = [...partial.drawing, stroke];
  assert.equal(replacement.last.draw.m.live, null, "عاد الرسام قبل تثبيت الخط الجاري");
  assert.deepEqual(replacement.last.draw.m.ops, complete);
  await until(tv, () => tv.last.draw.m.k === "end", "تثبيت الخط على التلفاز");
  await waitSaved(file, x => x.drawing?.length === complete.length, "حفظ الخط عند تجديد الاتصال");
  send(replacement, "draw", { m: { ...stroke, k: "begin", pts: [10, 11] } });
  await until(tv, () => tv.last.draw.m.k === "begin", "أول خط بعد عودة الرسام");
  send(phones[0], "draw", { m: { k: "pts", pts: [99, 99] } });
  await sync(phones[0]);
  phones[0].close();
  await once(phones[0], "close");
  send(replacement, "draw", { m: { k: "pts", pts: [12, 13] } });
  await until(tv, () => tv.last.draw.m.k === "pts", "إغلاق الاتصال القديم لا يقطع الخط الجديد");
  replacement.close();
  await until(tv, () => tv.last.draw.m.k === "end", "تثبيت آخر خط عند انقطاع الرسام");
  const settled = await waitSaved(file, x => x.drawing?.length === complete.length + 1, "حفظ آخر خط عند انقطاع الرسام");
  assert.deepEqual(settled.drawing, [...complete, { ...stroke, pts: [10, 11, 12, 13] }]);
  console.log("✓ حفظ آخر خط عند انقطاع الرسام حتى إذا سبق اتصالُه الجديد إغلاقَ القديم");
  await stop();
  console.log("✓ حفظ دوري أثناء الرسم المتواصل واستعادة آخر خطوط مكتملة مع مهلة الرسم نفسها");
  save("draw", draw, { drawing: [stroke] });
  await restart();
  assert.equal(tv.state.draw.timer.remaining, 750);
  assert.equal(phones[0].state.draw.card, null);
  phones[1].close(); phones[3].close();
  await until(tv, () => tv.last.state.peers.players.length === 2, "غياب الخصم قبل السرقة");
  ready(phones[0]); ready(phones[2]);
  await until(tv, st => st.draw.phase === "turn", "استئناف الرسم");
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw, "استعادة الورقة");
  assert.deepEqual(tv.last.draw.m.ops, [stroke]);
  await until(tv, st => st.draw.pausedFrom === "steal", "مهلة الرسم");
  assert.equal(tv.state.draw.answerer, null);
  assert.deepEqual(tv.state.session.readiness.need, { b: 1 });
  for (const j of [1, 3]) phones[j] = await open("player", ids[j]);
  await Promise.all(phones.map(ws => until(ws, st => st.session.readiness?.waiting.length === 2, "عودة الخصم للسرقة")));
  ready(phones[1]); ready(phones[3]);
  await Promise.all([tv, ...phones].map(ws => until(ws, st => st.draw.answerer?.team === "b", "قرعة مجيب السرقة بعد العودة")));
  assert.ok(phones.every(ws => !ws.state.draw.card && !ws.state.draw.timer.running));
  assert.equal(tv.state.draw.timer.remaining, tv.state.draw.timer.total * 1000);
  assert.deepEqual(tv.state.session.readiness.waiting, [tv.state.draw.answerer.id]);
  const thiefIndex = participants.indexOf(tv.state.draw.answerer.id);
  let thief = phones[thiefIndex];
  await until(thief, st => st.draw.pausedFrom === "steal", "استعداد المجيب");
  ready(thief);
  await until(thief, st => st.draw.phase === "steal", "استئناف السرقة");
  const guess = text => send(thief, "drawGuess", { text, phase: "steal", turn: 2 });
  const deadline = thief.state.draw.timer.endsAt;
  guess("قمر");
  await until(thief, st => st.draw.retried, "اقتربت");
  assert.equal(thief.state.draw.timer.endsAt, deadline);
  assert.deepEqual(tv.state.draw.guesses, []);
  thief.close();
  await until(tv, st => st.session.readiness?.absent.includes(participants[thiefIndex]), "انقطاع مجيب السرقة");
  const left = tv.state.draw.timer.remaining;
  assert.ok(left > 0 && left <= tv.state.draw.timer.total * 1000);
  thief = phones[thiefIndex] = await open("player", ids[thiefIndex]);
  assert.deepEqual(thief.state.session.readiness.waiting, [thief.playerId]);
  assert.equal(thief.state.draw.card, null);
  assert.deepEqual(thief.state.draw.guesses, []);
  ready(thief);
  await until(thief, st => st.draw.phase === "steal", "عودة مجيب السرقة");
  assert.ok(Math.abs(thief.state.draw.timer.endsAt - Date.now() - left) < 500);
  assert.equal(thief.state.draw.retried, true);
  assert.equal(thief.state.draw.guesses[0].text, "قمر");
  guess("شمس");
  await until(tv, st => st.draw.phase === "turnEnd", "نجاح السرقة");
  assert.equal(tv.state.night.b, 0);
  const provisional = await waitSaved(file, x => x.state.draw.phase === "turnEnd", "حفظ النتيجة المؤقتة");
  assert.deepEqual(provisional.drawing, [stroke]);
  await restart();
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw?.m.k === "sync", "ورقة المراجعة");
  assert.deepEqual(tv.last.draw.m.ops, [stroke]);
  await until(tv, st => st.draw.winner === "b", "حسم الرسم بعد المراجعة", 7500);
  assert.equal(tv.state.night.b, 1);
  assert.equal(tv.last.draw.m.k, "reset");
  const finalDraw = await waitSaved(file, x => x.state.draw.phase === "over", "حفظ الفوز دون الورقة");
  assert.ok(!Object.hasOwn(finalDraw, "drawing"));
  await stop();
  // حتى إن احتوت لقطة قديمة على خطوط المباراة المنتهية، تبدأ المزامنة بورقة نظيفة.
  writeFileSync(file, JSON.stringify({ ...finalDraw, drawing: [stroke] }));
  await restart();
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw?.m.k === "sync", "ورقة نظيفة بعد الفوز");
  assert.deepEqual(tv.last.draw.m.ops, []);
  await stop();
  save("draw", baseState, { drawing: [stroke] });
  await restart();
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw?.m.k === "sync", "تجاهل خطوط بلا بطاقة");
  assert.deepEqual(tv.last.draw.m.ops, []);
  await stop();
  console.log("✓ استعادة الرسم ووقت الدور والسرقة والاقتراب الخاص وتأخير الفوز حتى انتهاء المراجعة");

  // المجيب يرسل التصحيح على الاتصال نفسه في آخر ملّي ثانية من وقت السرقة.
  Object.assign(draw.draw, { phase: "steal", answerer: draw.players[b.playerId],
    timer: { running: true, total: 15, endsAt: savedAt + 1000 } });
  save("draw", draw, { drawing: [stroke] });
  await restart(["--require", testClock(dirname(file))]);
  thief = phones[1];
  ready(thief);
  await until(thief, st => st.draw.phase === "steal", "استئناف آخر ثانية");
  const lastMs = thief.state.draw.timer.endsAt - 1;
  await move(lastMs);
  guess("قمر");
  await until(thief, st => st.draw.retried, "اقتراب قبل الصفر");
  assert.equal(thief.state.draw.timer.endsAt, lastMs + 1);
  guess("شمس");
  guess("شمس");
  await sync(thief);
  assert.equal(thief.state.draw.phase, "turnEnd");
  assert.deepEqual(thief.state.draw.guesses.map(x => [x.status, x.at]), [["near", lastMs], ["correct", lastMs]]);
  assert.deepEqual(thief.state.draw.score, { a: 0, b: 5 });
  assert.equal(thief.state.night.b, 0);
  await move(thief.state.draw.nextAt, 0);
  await until(tv, st => st.draw.winner === "b", "فوز بعد التصحيح السريع");
  assert.equal(tv.state.night.b, 1);
  await stop();
  console.log("✓ اقتربت ثم إجابة صحيحة على الاتصال نفسه في آخر ملّي ثانية دون تمديد أو تكرار النقطة");

  const spyGame = structuredClone(baseState);
  const pick = { word: "دفتر", kind: "neutral" };
  Object.assign(spyGame.codenames, { participants, phase: "clue", turn: 2, turnTeam: "b", awaiting: true, spySeconds: 15,
    spies: { a: spyGame.players[a.playerId], b: spyGame.players[b.playerId] },
    history: [{ turn: 1, team: "a", word: "ورق", picks: [pick], end: null }],
    cards: [{ ...pick, open: true }, { word: "شجرة", kind: "black", open: false }] });
  save("codenames", spyGame);
  await restart();
  for (const ws of [tv, ...phones]) {
    const c = ws.state.codenames;
    assert.deepEqual(c.turnResult, { team: "a", pick, end: null });
    assert.ok(!c.timer.running && !c.history.length && !c.cards.length);
  }
  ready(phones[1]);
  await until(tv, st => st.codenames.timer.running, "بدء مؤقت الجاسوس بعد الاستعادة");
  assert.ok(tv.state.codenames.timer.endsAt - tv.last.state.serverTime > 14500);
  assert.equal(tv.state.codenames.cards[1].kind, null);
  await stop();

  const voteGame = structuredClone(baseState);
  Object.assign(voteGame.ghareeb, { participants, mode: "ffa", phase: "vote", n: 3, ballotId: 1, until: savedAt + 900,
    word: "بحر", oddWord: { a: "نهر", b: "" }, odd: { a: a.playerId, b: null },
    ballots: { all: { [b.playerId]: a.playerId }, a: {}, b: {} } });
  save("ghareeb", voteGame);
  await restart();
  assert.equal(tv.state.ghareeb.remaining, 900);
  assert.deepEqual(tv.state.ghareeb.voted.all, [b.playerId]);
  assert.ok(phones.every(p => !p.state.ghareeb.myVote && !p.state.ghareeb.myWord));
  phones.forEach(ready);
  await until(phones[1], st => st.ghareeb.myVote === a.playerId, "عودة صوت صاحبه فقط");
  await until(tv, st => st.ghareeb.n === 4 && st.ghareeb.awaiting, "انتهاء مهلة التصويت المستعاد");
  const reason = tv.state.ghareeb.voteReason;
  assert.match(reason, /الأغلبية/);
  await waitSaved(file, x => x.state.ghareeb.awaiting, "حفظ فاصل التصويت");
  await restart();
  for (const ws of [tv, ...phones]) {
    const g = ws.state.ghareeb;
    assert.equal(g.voteReason, reason);
    assert.ok(!g.odd.a && !g.myWord && !g.history.length && !g.myVote && !g.until);
  }
  await stop();
  console.log("✓ استعادة استعداد الجاسوس ووقت التصويت ونتيجته غير الحاسمة دون كشف الخريطة أو الأصوات");

  Object.assign(voteGame.ghareeb, { phase: "guess", guessOpen: true, finisher: "odd", until: savedAt,
    ballots: { all: {}, a: {}, b: {} } });
  save("ghareeb", voteGame);
  await restart();
  assert.equal(phones[0].state.ghareeb.remaining, 0);
  ready(phones[0]);
  send(phones[0], "ghareebGuess", { n: 3, ballotId: 1, word: "بحر" });
  await until(tv, st => st.ghareeb.phase === "over", "حسم التخمين المنتهي عند الاستعادة");
  assert.equal(tv.state.ghareeb.guessOk, false);
  assert.equal(tv.state.ghareeb.rounds.length, 1);
  await stop();
  console.log("✓ لا يُقبل التخمين عند انتهاء المهلة ولو وصل مباشرة مع استئناف الوقت المحفوظ");

  const taboo = structuredClone(baseState);
  Object.assign(taboo.taboo, { phase: "trial", turn: 1, turnTeam: "a", describer: taboo.players[a.playerId], participants,
    cardNo: 1, card: { word: "بحر", forbidden: ["ماء"] }, cardTime: 34000, timer: { running: false, remaining: 10000 },
    trial: { by: b.playerId, reason: "letter", votes: { [b.playerId]: true, [participants[2]]: false }, eligible: participants.slice(1), until: savedAt + 900 } });
  save("taboo", taboo);
  await restart();
  assert.equal(tv.state.taboo.trial.count, 2);
  assert.equal(phones[1].state.taboo.trial.canVote, false);
  await until(tv, st => st.taboo.phase === "turn", "انتهاء المحاكمة المستعادة");
  assert.ok(tv.state.taboo.timer.endsAt - Date.now() > 32500);
  assert.equal(tv.state.taboo.cardNo, 2);
  await stop();
  console.log("✓ محاكمة محفوظة: بقي التصويت سرياً ثم أعاد التعادل ٣٤ ثانية للبطاقة البديلة");

  const photos = structuredClone(baseState);
  const hands = photoQueue("rapid", []);
  assert.equal(new Set([...hands.queue, ...hands.second]).size, 2 * hands.queue.length);
  const g = photos.photos.rapid;
  g.config.input = "spoken";
  Object.assign(g, { phase: "result", participants, nextAt: savedAt + 1300, n: 3, turnMs: 15000, total: 2, played: 2,
    second: hands.second.slice(0, 2), decisions: ["دفتر", "كتاب"].map((answer, n) => ({ answer, id: hands.queue[n], team: "a", n, right: false, attempts: [] })) });
  save("photoName", photos, { rotation: [[a.playerId, savedAt - 10]] });
  await restart();
  const all = (check, label) => Promise.all([tv, ...phones].map(ws => until(ws, check, label)));
  async function correct(ws, score) {
    request(ws);
    await all(st => st.session.review?.active, "مراجعة قرار المصحّح");
    phones.forEach(agree);
    await all(st => !st.session.review?.active && st.photos.rapid.score.a === score, "تعديل القرار");
    const saved = await waitSaved(file, x => x.review?.done?.length === score, "حفظ القرارات");
    assert.equal(saved.state.photos.rapid.decisions[score - 1].originalRight, false);
    const left = saved.state.photos.rapid.nextAt - saved.savedAt;
    await restart();
    assert.ok(Math.abs(tv.state.photos.rapid.nextAt - Date.now() - left) < 500);
    assert.equal(tv.state.photos.rapid.score.a, score);
    assert.equal(phones[0].state.session.review.choices.length, 2 - score);
  }
  await correct(phones[0], 1);
  assert.equal(phones[0].state.session.review.choices[0].index, 1);
  await correct(phones[1], 2);
  await all(st => st.photos.rapid.phase === "handoff", "دور الفريق الثاني");
  const nextJudge = participants[2];
  assert.equal(tv.state.session.readiness.corrector, nextJudge);
  phones[0].close();
  phones[2].close();
  await until(tv, st => !st.session.readiness?.corrector, "غياب فريق التصحيح قبل الدور الثاني");
  assert.deepEqual(tv.state.session.readiness.need, { a: 1 });
  assert.equal(tv.state.photos.rapid.photo, null);
  phones[0] = await open("player", ids[0]);
  phones[2] = await open("player", ids[2]);
  await all(st => st.session.readiness?.corrector === nextJudge && !st.session.readiness.missing.length, "عودة فريق التصحيح");
  const prepare = () => tv.state.session.readiness.waiting.forEach(id => ready(phones[participants.indexOf(id)]));
  prepare();
  await all(st => st.photos.rapid.phase === "rapid", "بدء التصحيح");
  const before = tv.state.photos.rapid;
  assert.equal(before.corrector, nextJudge);
  shown(tv);
  await until(phones[2], st => st.photos.rapid.photo.answer, "الصورة قبل الانقطاع");
  phones[2].close();
  await until(tv, st => st.photos.rapid.pausedAt, "انقطاع المصحّح");
  const remaining = before.until - tv.state.photos.rapid.pausedAt;
  assert.deepEqual(tv.state.session.readiness.absent, [nextJudge]);
  assert.equal(tv.state.photos.rapid.photo, null);
  phones[2] = await open("player", ids[2]);
  await all(st => st.session.readiness?.waiting.includes(nextJudge), "عودة المصحّح");
  prepare();
  await all(st => !st.photos.rapid.pausedAt, "استئناف الصورة ذاتها");
  assert.ok(Math.abs(tv.state.photos.rapid.until - Date.now() - remaining) < 500);
  assert.equal(tv.state.photos.rapid.photo.src, before.photo.src);
  assert.ok(!phones[2].state.photos.rapid.photo.answer);
  for (const n of [before.n, before.n + 1]) {
    shown(tv);
    await until(phones[2], st => st.photos.rapid.photo.answer, "عودة صورة المصحح بعد العرض");
    send(phones[2], "photosSkip", { n });
    await all(st => st.photos.rapid.n === n + 1, "تخطّي صورة واحدة");
  }
  assert.equal(tv.state.night.a, 0);
  const saved = await waitSaved(file, x => x.state.photos.rapid.turn === "b" && x.state.photos.rapid.phase === "result", "حفظ الدور الثاني");
  assert.ok(new Map(saved.rotation).get(nextJudge) > savedAt);
  assert.deepEqual(JSON.parse(readFileSync(histories[1])), ["previous", ...g.second]);
  assert.deepEqual(JSON.parse(readFileSync(histories[0])), ["previous"]);
  await restart();
  await until(tv, st => st.photos.rapid.winner === "a", "فوز بعد تصحيح قرارين", 7500);
  assert.deepEqual(tv.state.night, { a: 1, b: 0 });
  await stop();
  console.log("✓ سمّيها: استعادة قرارين ومهلتهما، دوران المصحّح وعودته، يدان منفصلتان وفوز واحد");

  // أغلق الحكم البرنامج أثناء محاولة الخصم، ثم بدّل اللعبة وأغلقه مرة أخرى.
  const refState = structuredClone(baseState);
  refState.current.cellId = "r0c0";
  refState.current.timer = { running: true, total: 10, endsAt: savedAt + 4123, stage: "team" };
  Object.assign(refState.current.buzz, { stage: 2, phase: "team", allowed: "b", history: [{ id: a.playerId, result: "wrong" }] });
  Object.assign(refState.draw, { phase: "paused", pausedFrom: "turn", turn: 2, drawer: refState.players[a.playerId],
    turnTeam: "a", timer: { running: false, remaining: 19000, total: 60 }, card: { word: "شمس", level: 2 } });
  save("huroof", refState, { mode: "referee", drawing: [stroke] });
  async function pairRef() {
    await start(file);
    tv = await open("screen");
    const ref = await open("referee", { pairCode: tv.last.state.pairing.code });
    send(ref, "chooseMode", { mode: "referee" });
    await until(ref, st => st.session.mode === "referee", "إعادة اقتران الحكم");
    return ref;
  }
  let ref = await pairRef();
  assert.equal(ref.state.current.timer.remaining, 4123);
  assert.ok(!ref.state.current.timer.running && !ref.state.session.canSwitch);
  action(ref, "screen", { lobby: false });
  await until(ref, st => st.current.timer.running, "عودة الحكم للوحة");
  action(ref, "setGame", { game: "fib" });
  const held = await waitSaved(file, x => x.state.game === "fib", "حفظ لعبتين في الخلفية");
  const teamRemaining = held.state.current.timer.remaining;
  assert.ok(teamRemaining > 0 && teamRemaining <= 4123);
  assert.deepEqual(held.drawing, [stroke]);
  await stop();
  ref = await pairRef();
  assert.equal(ref.state.current.timer.remaining, teamRemaining);
  action(ref, "setGame", { game: "draw" });
  await until(tv, st => st.game === "draw", "فتح الرسم المحفوظ");
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw, "ورقة الحكم الموقوفة");
  assert.deepEqual(tv.last.draw.m.ops, [stroke]);
  action(ref, "setGame", { game: "huroof" });
  await until(ref, st => st.current.timer.running, "عودة محاولة الخصم");
  assert.equal(ref.state.current.buzz.allowed, "b");
  assert.equal(ref.state.current.buzz.history[0].result, "wrong");
  assert.ok(Math.abs(ref.state.current.timer.endsAt - ref.last.state.serverTime - teamRemaining) < 100);
  await until(tv, st => st.current.buzz.phase === "all", "فتح الفرصة بعد نهاية وقت الخصم", 5500);
  action(ref, "setGame", { game: "draw" });
  const painter = await open("player", b);
  action(ref, "drawRight");
  await until(tv, st => st.draw.phase === "turnEnd", "نهاية الرسم");
  action(ref, "drawNextTurn");
  await until(tv, st => st.draw.phase === "ready", "استعداد الرسام التالي");
  assert.equal(tv.last.draw.m.k, "reset");
  action(ref, "drawStartTurn");
  await until(painter, st => st.draw.phase === "choose" && st.draw.turn === 3, "قرعة الدور الجديد");
  send(painter, "drawChoose", { level: 2 });
  await until(tv, st => st.draw.phase === "turn", "فتح الورقة الجديدة");
  send(tv, "drawWatch");
  await until(tv, () => tv.last.draw.m.k === "sync", "مزامنة الورقة الجديدة");
  assert.deepEqual(tv.last.draw.m.ops, []);
  const clean = await waitSaved(file, x => x.state.draw.phase === "turn" && x.state.draw.turn === 3, "حفظ الدور الجديد");
  assert.deepEqual(clean.drawing, []);
  await stop();
  console.log("✓ حفظ دور الخصم وورقة الرسم في الخلفية واستعادتهما بعد إعادة تشغيل خادم الحكم مرتين");
}

// الحكم يستطيع ترك عدة ألعاب في الخلفية. نمنع التحويل إذا كانت إحداها جارية،
// ونبدأ بجولات نظيفة عند اكتمالها حتى لو لم تكن الأخيرة هي المعروضة.
async function switchMode() {
  await start();
  const tv = await open("screen");
  const ref = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(ref, "chooseMode", { mode: "referee" });
  await until(ref, st => st.session.mode === "referee", "لوحة الحكم");
  const set = game => action(ref, "setGame", { game });
  set("huroof");
  const ids = Object.values(tv.state.cells).filter(c => c.c === 0).map(c => c.id);
  for (const cellId of ids) action(ref, "award", { cellId, team: "a" });
  await until(ref, st => st.winner === "a", "فوز حروف قبل التحويل");
  const players = [await open("player", { playerId: "artist01", playerKey: "c".repeat(36) }), await open("player", b)];
  send(players[0], "join", { name: "ريم", team: "a" });
  send(players[1], "join", { name: "سعد", team: "b" });
  await until(ref, st => st.players.artist01 && st.players[b.playerId], "رسام لكل فريق");
  for (const game of ["taboo", "draw"]) {
    set(game);
    const target = game === "taboo" ? 3 : 5;
    action(ref, game + "Config", { target });
    if (game === "draw") {
      for (const turn of ["drawBegin", "drawNextTurn"]) {
        action(ref, turn);
        action(ref, "drawStartTurn");
        action(ref, "drawChoose", { level: 1 });
        action(ref, "drawRight");
      }
      await until(ref, st => st.draw.phase === "turnEnd" && st.draw.turns.a === 1 && st.draw.turns.b === 1, "دور لكل رسام");
    }
    for (let i = game === "draw" ? ref.state.draw.score.b : 0; i < target; i++) action(ref, game + "Adjust", { team: "b", delta: 1 });
    await until(ref, st => st[game].winner === "b", `فوز ${game} قبل التحويل`);
  }
  set("truth");
  action(ref, "truthStart");
  set("fib");
  await until(ref, st => st.game === "fib" && st.truth.pausedAt, "الحقيقة في الخلفية");
  send(ref, "chooseMode", { mode: "host", ...a });
  await sync(ref);
  assert.equal(ref.state.session.mode, "referee");
  assert.ok(!ref.state.session.canSwitch);
  set("truth");
  action(ref, "setGame", { game: null, end: true });
  await until(ref, st => !st.game && st.session.canSwitch, "نهاية آخر مباراة");
  assert.deepEqual(ref.state.night, { a: 1, b: 2 });
  send(ref, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId === a.playerId, "تحويل الحكم إلى مضيف");
  assert.equal(tv.state.winner, null);
  assert.ok(Object.values(tv.state.cells).every(c => !c.owner));
  assert.equal(tv.state.taboo.phase, "setup");
  assert.equal(tv.state.draw.phase, "setup");
  const h = await open("player", a);
  send(h, "join", { name: "علي", team: "a" });
  await until(h, st => st.players[a.playerId], "المضيف بعد التحويل");
  for (const game of ["draw", "taboo", "huroof"]) {
    assert.deepEqual(h.state.cells, {});
    cmd(h, game);
    await until(h, st => st.session.readiness?.game === game, `استعداد ${game} بعد التحويل`);
    assert.deepEqual(h.state.night, { a: 1, b: 2 });
    assert.deepEqual(h.state.cells, {});
    if (game !== "huroof") {
      assert.deepEqual(h.state[game].score, { a: 0, b: 0 });
      assert.equal(h.state[game].target, game === "taboo" ? 3 : 5);
    }
    cmd(h, "menu");
    await until(h, st => !st.game, "القائمة");
  }
  await stop();
  console.log("✓ التحويل إلى مضيف ينتظر نهاية المباريات المتوقفة ويصفّر المنتهية في الخلفية مع بقاء الإعدادات ونقاط السهرة");
}

function shutdownClock(folder) {
  const shutdown = join(folder, "shutdown.cjs");
  writeFileSync(shutdown, `const clock = require('node:test').mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    process.once('message', ({ advance, signal }) => {
      clock.setTime(Date.now() + advance);
      process.emit(signal);
      clock.tick(500); // حتى تأخر تفكيك الاتصالات يجب ألّا يُنقص الوقت المحفوظ
    });`);
  return shutdown;
}

async function closeNormally(file, advance = 0, signal = "SIGINT") {
  const exit = once(server, "exit", { signal: AbortSignal.timeout(5000) });
  server.send({ advance, signal });
  assert.equal((await exit)[0], 0);
  assert.ok(existsSync(file), "ضاعت آخر دفعة قبل إغلاق الخادم");
  await stop();
  return JSON.parse(readFileSync(file));
}

// إغلاق عادي في منتصف دفعة الحفظ، لا قتل للعملية. الساعة ثابتة حتى لا تنقضي الـ٢٥٠ ملّي ثانية.
async function closeDuringSave(dir) {
  const folder = join(dir, "device-test");
  mkdirSync(folder);
  const file = join(folder, "state.json");
  const shutdown = shutdownClock(folder);
  await start(file, ROOT_DIR, ["--require", shutdown], ["--read-only-banks"]);
  const tv = await open("screen");
  const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "اقتران الاختبار الميداني");
  const phone = await open("player", a);
  send(phone, "join", { name: "لاعب التجربة", team: "a" });
  await until(phone, st => st.players[a.playerId], "دخول اللاعب قبل الإغلاق");
  cmd(phone, "truth");
  await until(tv, st => st.session.readiness?.game === "truth", "استعداد قبل الإغلاق");
  assert.equal(existsSync(file), false);
  await closeNormally(file);
  const flags = ["--read-only-banks"];
  await start(file, ROOT_DIR, ["--require", shutdown], flags);
  const restored = await open("screen");
  const duplicate = fork(join(ROOT_DIR, "server/index.js"), ["--host", "127.0.0.1", "--port", new URL(base).port,
    "--fixed-port", "--state-file", file, "--no-tunnel", "--no-port-file", ...flags], { silent: true });
  let warning = "";
  duplicate.stderr.setEncoding("utf8").on("data", text => warning += text);
  try {
    const exit = once(duplicate, "close", { signal: AbortSignal.timeout(5000) });
    duplicate.once("message", () => duplicate.kill("SIGKILL"));
    assert.equal((await exit)[0], 1, "بدأ خادمان بحفظ الاختبار نفسه");
    assert.match(warning, /المنفذ .* مشغول/);
  } finally {
    if (duplicate.exitCode === null && !duplicate.signalCode) duplicate.kill("SIGKILL");
  }
  assert.equal(restored.state.session.readiness?.game, "truth");
  assert.equal(restored.state.players[a.playerId].name, "لاعب التجربة");
  assert.equal(restored.state.truth.item, null);
  assert.equal((await fetch(base + "/api/truth/packs")).status, 200);
  for (const route of ["presets/save", "photos/bank/save", "truth/save", "suggestions"]) {
    const result = await fetch(`${base}/api/${route}`, { method: "POST", body: "{}" });
    assert.equal(result.status, 403);
    assert.match((await result.json()).error, /للقراءة فقط/);
  }
  const paired = await open("referee", { pairCode: restored.last.state.pairing.code });
  send(paired, "chooseMode", { mode: "host", ...a });
  await until(restored, st => st.session.hostId === a.playerId, "متابعة الاختبار");
  const host = await open("player", a);
  const opponent = await open("player", b);
  send(opponent, "join", { name: "الخصم", team: "b" });
  await Promise.all([host, opponent].map(ws => until(ws, st => st.session.readiness?.waiting.length === 2, "اكتمال المشاركين")));
  [host, opponent].forEach(ready);
  await until(restored, st => st.truth.item, "ظهور المعلومة قبل الإغلاق");
  const before = restored.state.truth;
  const saved = await closeNormally(file, 4321);
  assert.equal(saved.state.truth.until - saved.savedAt, before.turnMs - 4321);
  await start(file, ROOT_DIR, ["--require", shutdown], flags);
  const screen = await open("screen");
  assert.equal(screen.state.truth.item, null);
  assert.equal(screen.state.truth.until - screen.state.truth.pausedAt, before.turnMs - 4321);
  const again = await closeNormally(file, 90000);
  assert.equal(again.savedAt, saved.savedAt);
  assert.equal(again.state.truth.until - again.state.truth.pausedAt, before.turnMs - 4321);
  assert.equal(again.state.truth.item.text, before.item.text);
  console.log("✓ حفظ آخر تغيير قبل الإغلاق العادي واستعادة الاستعداد مع بنوك للقراءة فقط");
  console.log("✓ إغلاق أثناء دور مؤقت ثم إغلاق ثانٍ قبل الاقتران: بقيت المعلومة والمهلة نفسها");
}

// نحرّك ساعة خادم الاختبار وحده، ونرسل فعلياً عبر الشبكة قبل تنفيذ مؤقّت الانتقال.
function testClock(dir, heartbeat = false) {
  const clock = join(dir, "clock.cjs");
  writeFileSync(clock, `const clock = require('node:test').mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'${heartbeat ? ", 'setInterval'" : ""}], now: Date.now() });
    process.on('message', async ({ at, tick, silent, resume }) => {
      if (silent) {
        const { getRoom } = await import(require('node:url').pathToFileURL(process.argv[1]).href);
        const phone = [...getRoom().clients].find(c => c.meta.playerId === silent);
        if (resume) phone.socket.resume();
        else phone.socket.pause(); // انقطاع صامت: لا تصل ردود الجوال، ولا يُغلق الاتصال من طرفه
      }
      if (at != null) clock.setTime(at);
      if (tick != null) clock.tick(tick);
      process.send(Date.now());
    });`);
  return clock;
}

async function move(at, tick, silent, resume = false) {
  const reply = once(server, "message", { signal: AbortSignal.timeout(3000) });
  server.send({ at, tick, silent, resume });
  const [now] = await reply;
  if (at != null) assert.equal(now, at + (tick || 0));
}

// قد يستعدّ اللاعب قبل انقطاع زميله ثم يصبح هو المسؤول عن إدخال القرار.
async function changedAssignment() {
  for (const [game, duty] of [["truth", "recorder"], ["photoName", "corrector"]]) {
    await start();
    const tv = await open("screen");
    const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
    send(organizer, "chooseMode", { mode: "host", ...a });
    await until(tv, st => st.session.hostId, "الاقتران");
    const phones = [];
    const team = game === "truth" ? "a" : "b";
    for (const [i, identity] of [a, b, { playerId: "third333", playerKey: "c".repeat(36) }].entries()) {
      const ws = await open("player", identity);
      send(ws, "join", { team: i ? team : team === "a" ? "b" : "a", name: `لاعب ${i}` });
      await until(ws, st => st.players[ws.playerId], "الانضمام");
      phones.push(ws);
    }
    const [host, first, substitute] = phones;
    cmd(host, game + "Config", { input: "spoken" });
    cmd(host, game);
    await Promise.all(phones.map(ws => until(ws, st => st.session.readiness?.[duty] === first.playerId, duty)));
    const { n, phase } = substitute.state.session.readiness;
    ready(substitute);
    await until(tv, st => st.session.readiness.waiting.length === 2, "استعداد الزميل قبل التكليف");
    first.close();
    await Promise.all([tv, host, substitute].map(ws => until(ws, st => st.session.readiness?.[duty] === substitute.playerId, "تعيين البديل")));
    assert.ok(substitute.state.session.readiness.waiting.includes(substitute.playerId), `ورث ${duty} استعداداً سابقاً لتكليفه`);
    ready(host);
    await sync(host);
    send(substitute, "playerReady", { game, n, phase }); // ضغطة متأخّرة من شاشة اللاعب العادي
    await sync(substitute);
    assert.deepEqual(substitute.state.session.readiness?.waiting, [substitute.playerId]);
    const current = st => game === "truth" ? st.truth : st.photos.rapid;
    assert.equal(current(substitute.state).until, 0);
    assert.equal(game === "truth" ? substitute.state.truth.item : substitute.state.photos.rapid.photo, null);
    ready(substitute);
    await until(tv, st => current(st)[duty] === substitute.playerId && current(st).until > 0, "بدء الدور باستعداد البديل");
    await stop();
  }
  console.log("✓ استعداد جديد لمسجّل الحقيقة ومصحّح سمّيها عند تغيّر التكليف قبل البدء");
}

async function silentDisconnect(dir) {
  await start(null, ROOT_DIR, ["--require", testClock(dir, true)]);
  const tv = await open("screen");
  const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "اقتران المضيف");
  let host = await open("player", a);
  const opponent = await open("player", b);
  send(host, "join", { team: "a", name: "صاحب الجرس" });
  send(opponent, "join", { team: "b", name: "المنافس" });
  await until(host, st => Object.keys(st.players).length === 2, "اللاعبان");
  cmd(host, "huroofConfig", { ring: 60 });
  cmd(host, "huroof");
  for (const ws of [host, opponent]) {
    await until(ws, st => st.session.readiness?.game === "huroof", "استعداد حروف");
    ready(ws);
  }
  await until(tv, st => st.huroof.phase === "preview", "استعداد الحرف");
  await move(tv.state.huroof.until, 2);
  await until(tv, st => st.huroof.phase === "ring", "بدء السؤال");
  const question = tv.state.current.question;
  const step = async ms => {
    await move(null, ms);
    await Promise.all([tv, opponent].map(sync));
  };
  const deadline = tv.state.huroof.until;
  // يعود الرد المتأخر قبل إعلان الانقطاع، ثم ينقطع المضيف فعلياً أثناء انتظار الجرس.
  await move(null, 0, a.playerId);
  await step(1500);
  await step(1500);
  await move(null, 0, a.playerId, true);
  await sync(host);
  await step(1500);
  await sync(host);
  assert.ok(tv.last.state.peers.players.includes(a.playerId));
  await move(null, 0, a.playerId);
  for (let i = 0; i < 3; i++) await step(1500);
  assert.deepEqual(tv.last.state.peers.players, [b.playerId]);
  assert.equal(tv.state.session.transferAt - tv.last.state.serverTime, 30000);
  assert.ok(!tv.state.huroof.paused && opponent.state.huroof.phase === "ring");
  for (let i = 0; i < 19; i++) await step(1500);
  await step(1499);
  host = await open("player", a);
  await step(1);
  await step(1500);
  await sync(host);
  assert.equal(host.state.session.hostId, a.playerId);
  assert.equal(tv.state.session.transferAt, 0);
  assert.equal(tv.state.huroof.until, deadline);
  assert.deepEqual(tv.state.current.question, question);
  console.log("✓ تحمّل تأخّر ردّين، واستمرار الجرس وإلغاء نقل الإدارة بعودة المضيف قبل المهلة بملّي ثانية");
  send(host, "huroofRing", { n: tv.state.huroof.n });
  await until(tv, st => st.huroof.phase === "first", "الضغط قبل انقطاع الواي فاي");
  await move(null, 0, a.playerId);
  await step(1500);
  await step(1500);
  assert.ok(!tv.state.huroof.paused, "انقطاع عابر لا يكفي لإيقاف الدور");
  await step(1500);
  assert.ok(tv.state.huroof.paused, "بقي جوال صامت محسوباً ضمن المتصلين حتى ضاعت محاولة الضاغط");
  assert.deepEqual(tv.last.state.peers.players, [b.playerId]);
  assert.equal(tv.state.current.question, null);
  const left = tv.state.huroof.until - tv.state.huroof.paused;
  assert.equal(left, 3500);
  for (let i = 0; i < 19; i++) await step(1500);
  await step(1499);
  assert.equal(tv.state.session.hostId, a.playerId);
  await step(1);
  assert.equal(tv.state.session.hostId, b.playerId);
  assert.equal(tv.state.session.transferAt, 0);
  const returned = await open("player", a);
  assert.equal(returned.state.session.hostId, b.playerId);
  assert.ok(!returned.state.current.question && !returned.state.huroof.canWrite);
  ready(returned);
  ready(opponent);
  await until(returned, st => st.huroof.canWrite, "استعادة دور اللاعب بعد انتقال الاستضافة");
  await until(tv, st => !st.huroof.paused, "عودة السؤال نفسه");
  assert.deepEqual(tv.state.current.question, question);
  assert.equal(tv.state.huroof.until - tv.last.state.serverTime, left);
  await stop();
  console.log("✓ انقطاع صامت لصاحب الجرس: حجب السؤال، نقل الإدارة بعد ٣٠ ثانية، وعودة اللاعب بمهلته المحفوظة");
}

async function deadlines(dir) {
  const storage = join(dir, "deadlines");
  mkdirSync(storage);
  const file = join(storage, "state.json");
  await start(file, ROOT_DIR, ["--require", testClock(storage)]);
  const tv = await open("screen");
  const organizer = await open("referee", { pairCode: tv.last.state.pairing.code });
  send(organizer, "chooseMode", { mode: "host", ...a });
  await until(tv, st => st.session.hostId, "مضيف اختبارات المهلة");
  const phones = [];
  const ids = [a, b, { playerId: "third333", playerKey: "c".repeat(36) }, { playerId: "four4444", playerKey: "d".repeat(36) }];
  for (const [i, identity] of ids.entries()) {
    const ws = await open("player", identity);
    send(ws, "join", { name: `لاعب ${i}`, team: i % 2 ? "b" : "a" });
    await until(ws, st => st.players[ws.playerId], "لاعب اختبارات المهلة");
    phones.push(ws);
  }
  const [host, opponent] = phones;
  const phone = id => phones.find(ws => ws.playerId === id);
  const all = (test, label) => Promise.all([tv, ...phones].map(ws => until(ws, test, label)));
  const play = async (game, settings) => {
    if (tv.state.game) {
      cmd(host, "cancel");
      await all(st => st.session.request, "طلب الإلغاء");
      phones.forEach(ws => send(ws, "matchVote", { id: tv.state.session.request.id, agree: true }));
      await all(st => !st.game, "إنهاء حالة الاختبار");
    }
    if (settings) cmd(host, game + "Config", settings);
    cmd(host, game);
    await all(st => st.session.readiness?.game === game, game);
    phones.forEach(ready);
  };
  const submit = async (ws, type, fields) => {
    send(ws, type, fields);
    await sync(ws);
  };
  const pauseAfter = async () => {
    cmd(host, "pause", { on: true });
    await all(st => st.session.pausePending, `طلب الإيقاف في ${tv.state.game}`);
  };
  const resumeAfterHold = async (eligible, hidden) => {
    const game = tv.state.game;
    const waiting = eligible.map(ws => ws.playerId).sort();
    const check = () => {
      for (const ws of [tv, ...phones]) {
        assert.ok(hidden(ws.state), `ظهرت مادة ${game} أثناء التوقف`);
        assert.equal(ws.state.session.pausePending, false);
        assert.deepEqual([...ws.state.session.readiness.waiting].sort(), waiting);
      }
    };
    check();
    await move(null, 65000);
    await Promise.all([tv, ...phones].map(sync));
    check();
    eligible.forEach(ready);
    await all(st => !st.session.readiness, `استئناف ${game}`);
  };
  await play("truth");
  await all(st => st.truth.phase === "turn", "الحقيقة");
  const truth = tv.state.truth;
  await move(null, 250);
  const dealt = JSON.parse(readFileSync(file)).state.truth;
  const history = game => JSON.parse(readFileSync(join(storage, `${game}-seen.json`)));
  assert.deepEqual(history("truth"), [dealt.item, ...dealt.queue, ...dealt.second].map(x => x.id));
  assert.ok(!existsSync(join(storage, "photos-seen.json")));
  cmd(host, "cancel");
  await all(st => st.session.request, "تصويت إداري");
  const cancel = tv.state.session.request;
  await move(cancel.until - 1);
  for (const ws of phones.slice(1)) await submit(ws, "matchVote", { id: cancel.id, agree: true });
  await move(cancel.until);
  await submit(host, "matchVote", { id: cancel.id, agree: true });
  await move(null, 0);
  await all(st => !st.session.request, "انتهاء الطلب الإداري");
  assert.equal(tv.state.game, "truth");
  assert.equal(tv.state.truth.until, truth.until);
  await move(truth.until - 1);
  for (let i = 0; i < 2; i++) await submit(host, "truthAnswer", { n: truth.n + i, pick: true });
  await move(truth.until);
  await submit(host, "truthAnswer", { n: truth.n + 2, pick: true });
  assert.equal(host.state.truth.n, truth.n + 2);

  await play("fib", { mode: "teams" });
  await all(st => ["intro", "write"].includes(st.fib.phase), "المخادع");
  if (tv.state.fib.phase === "intro") await move(tv.state.fib.timer.endsAt, 60);
  await all(st => st.fib.phase === "write", "الكتابة");
  const f = tv.state.fib;
  await move(null, 250);
  const solution = JSON.parse(readFileSync(file)).state.fib.question.answer;
  await submit(opponent, "fibSubmit", { n: f.n, text: solution });
  assert.equal(opponent.state.fib.myRejected, solution);
  assert.equal(opponent.state.fib.myFound, true);
  await Promise.all([host, tv].map(sync));
  for (const ws of [host, tv]) {
    assert.deepEqual(ws.state.fib.rejected, {});
    assert.equal(ws.state.fib.myRejected, "");
    assert.equal(ws.state.fib.myFound, false);
    assert.deepEqual(ws.state.fib.submitted, []);
  }
  cmd(host, "pauseNow");
  await all(st => st.session.request?.op === "pauseNow", "إيقاف كتابة المخادع");
  for (const ws of phones) send(ws, "matchVote", { id: ws.state.session.request.id, agree: true });
  await all(st => st.fib.paused, "إخفاء ردّ المخادع");
  const writeLeft = tv.state.fib.timer.remaining;
  await resumeAfterHold(phones, st => st.fib.paused && !st.fib.question && !st.fib.myFound && !st.fib.myRejected && !Object.keys(st.fib.rejected).length);
  assert.equal(opponent.state.fib.myRejected, solution);
  assert.ok([tv, ...phones].every(ws => ws === opponent || !ws.state.fib.myRejected));
  const writeUntil = tv.state.fib.timer.endsAt;
  assert.equal(writeUntil - tv.last.state.serverTime, writeLeft);
  await submit(opponent, "fibSubmit", { n: f.n, text: "تجربة تعديل ٩٧٤" });
  await submit(opponent, "fibUnsubmit", { n: f.n });
  assert.equal(opponent.state.fib.myRejected, "");
  assert.equal(opponent.state.fib.myFound, true);
  assert.deepEqual(opponent.state.fib.submitted, []);
  await move(writeUntil - 1);
  await submit(host, "fibSubmit", { n: f.n, text: "تجربة ٩٧٣" });
  await move(writeUntil);
  await submit(host, "fibUnsubmit", { n: f.n });
  await submit(opponent, "fibSubmit", { n: f.n, text: "تجربة ٩٧٤" });
  assert.deepEqual(opponent.state.fib.submitted, [host.playerId]);
  await move(null, 60);
  await all(st => st.fib.phase === "vote", "التصويت");
  const optionId = host.state.fib.options[0].id;
  await move(tv.state.fib.timer.endsAt);
  await submit(opponent, "fibVote", { n: f.n, optionId });
  assert.deepEqual(opponent.state.fib.voted, []);

  // اكتمال الإجابات يغلق التعديل ولو بقي من الوقت أقل من مهلة نهاية المرحلة.
  for (const left of [3000, 1500, 1]) {
    await play("fib");
    await all(st => ["intro", "write"].includes(st.fib.phase), "المخادع قبل انتهاء الوقت");
    if (tv.state.fib.phase === "intro") await move(tv.state.fib.timer.endsAt, 60);
    await all(st => st.fib.phase === "write", "كتابة الجميع");
    const round = tv.state.fib;
    await move(round.timer.endsAt - left);
    for (const [i, ws] of phones.entries()) await submit(ws, "fibSubmit", { n: round.n, text: `تجربة متأخرة ${i}` });
    for (const ws of [host, phones.at(-1)]) {
      await submit(ws, "fibUnsubmit", { n: round.n });
      assert.equal(ws.state.fib.myText, `تجربة متأخرة ${phones.indexOf(ws)}`, `سُحب جواب بعد انتهاء الجميع عند ${left}ms`);
      assert.equal(ws.state.fib.timer.endsAt, round.timer.endsAt);
      assert.ok(ws.state.fib.grace);
    }
    await move(round.timer.endsAt, 60);
    await all(st => st.fib.phase === "vote", "التصويت في الموعد الأصلي");
    for (const i of phones.keys()) assert.ok(tv.state.fib.options.some(o => o.text === `تجربة متأخرة ${i}`));
  }
  console.log("✓ المخادع: حجب الردّ الخاص عند الإيقاف واستعادته، وإغلاق التعديل دون تمديد عند ٣٠٠٠ و١٥٠٠ و١ ملّي ثانية");

  await play("codenames", { clueMode: "voice", spySeconds: 15 });
  await all(st => st.codenames.awaiting, "استعداد الجاسوس");
  const spy = phone(tv.state.session.readiness.waiting[0]);
  ready(spy);
  await all(st => st.codenames.timer.running, "وقت الجاسوس");
  const c = tv.state.codenames;
  await move(c.timer.endsAt);
  await submit(spy, "codenamesClue", { n: c.reveals, turn: c.turn, count: 1 });
  assert.equal(spy.state.codenames.phase, "clue");
  await move(null, 60);
  await all(st => st.codenames.turnResult?.end === "timeout", "انتهاء دور الجاسوس");
  const nextSpy = phone(tv.state.session.readiness.waiting[0]);
  ready(nextSpy);
  await all(st => st.codenames.timer.running, "الجاسوس التالي");
  const map = nextSpy.state.codenames;
  const clue = { n: map.reveals, turn: map.turn };
  await pauseAfter();
  await submit(nextSpy, "codenamesClue", { ...clue, count: 2 });
  await all(st => st.codenames.awaiting, "التوقف قبل التخمين");
  const guesser = phone(tv.state.session.readiness.waiting[0]);
  const noMap = st => !st.codenames.cards.length && !st.codenames.clue && !st.codenames.history.length;
  await resumeAfterHold([guesser], st => st.codenames.awaiting && !st.codenames.paused && noMap(st));
  const i = map.cards.findIndex(x => x.kind === map.turnTeam);
  await pauseAfter();
  await submit(guesser, "codenamesVote", { ...clue, i });
  assert.ok(guesser.state.session.pausePending);
  await submit(guesser, "codenamesConfirm", { ...clue, i });
  await all(st => st.codenames.reveals === clue.n + 1, "الكشف قبل التوقف");
  await resumeAfterHold([guesser], st => st.codenames.paused && noMap(st));
  assert.ok(tv.state.codenames.cards[i].open);
  assert.equal(tv.state.codenames.clue.count, 2);

  await play("ghareeb", { mode: "ffa" });
  for (let i = 1; i <= 3; i++) {
    await all(st => st.ghareeb.n === i && st.ghareeb.awaiting, "دور الغريب");
    tv.state.session.readiness.waiting.forEach(id => ready(phone(id)));
    await all(st => !st.ghareeb.awaiting, "بدء الأسئلة");
    const { n, ballotId, askerId, targetId } = tv.state.ghareeb;
    if (i === 3) await submit(host, "ghareebVoteRequest", { n, ballotId });
    else {
      await submit(phone(targetId), "ghareebAnswered", { n, ballotId });
      await submit(phone(askerId), "ghareebAsked", { n, ballotId });
    }
  }
  await all(st => st.ghareeb.phase === "vote", "وقت التصويت");
  const vote = tv.state.ghareeb;
  const innocent = phones.find(ws => phones.filter(o => o.state.ghareeb.myWord === ws.state.ghareeb.myWord).length > 1);
  const common = innocent.state.ghareeb.myWord;
  const msg = { n: vote.n, ballotId: vote.ballotId, targetId: innocent.playerId };
  await move(vote.until - 1);
  for (const ws of phones) if (ws !== innocent) await submit(ws, "ghareebVote", msg);
  await move(vote.until);
  await submit(innocent, "ghareebVote", { ...msg, targetId: "" });
  assert.equal(innocent.state.ghareeb.voted.all.length, 3);
  await move(null, 0);
  await all(st => st.ghareeb.phase === "guess", "مهلة الغريب");
  const odd = phones.find(ws => ws.state.session.readiness.waiting.length);
  ready(odd);
  await all(st => st.ghareeb.until, "تخمين الغريب");
  await move(tv.state.ghareeb.until);
  await submit(odd, "ghareebGuess", { ...msg, word: common });
  assert.equal(odd.state.ghareeb.phase, "guess");
  await move(null, 0);
  await all(st => st.ghareeb.phase === "over", "نهاية الغريب");
  assert.equal(tv.state.ghareeb.guessOk, false);
  cmd(host, "menu");
  await all(st => !st.game, "القائمة");
  console.log("✓ الحد الزمني للحقيقة وكتابة المخادع وتعديلها والتصويت وتلميح الجاسوس وتصويت الغريب وتخمينه");

  await play("taboo");
  await all(st => st.taboo.phase === "ready", "الشارح");
  tv.state.session.readiness.waiting.forEach(id => ready(phone(id)));
  await all(st => st.taboo.phase === "turn", "وقت الشرح");
  const t = tv.state.taboo;
  const speaker = phone(t.describer.id);
  const voters = phones.filter(ws => ws !== speaker);
  const card = { turn: t.turn, cardNo: t.cardNo };
  await move(t.timer.endsAt - 10000);
  await pauseAfter();
  await submit(voters[0], "tabooChallenge", { ...card, reason: "letter" });
  await all(st => st.taboo.trial, "المحاكمة");
  assert.ok(tv.state.session.pausePending && !tv.state.session.readiness);
  const trial = tv.state.taboo.trial;
  await move(trial.until - 1);
  await submit(voters[1], "tabooVote", { ...card, foul: false });
  await move(trial.until);
  await submit(voters[2], "tabooVote", { ...card, foul: true });
  await move(null, 5);
  await all(st => st.taboo.phase === "paused", "الإيقاف بعد رفض الاعتراض بالصوت الذي وصل في الوقت");
  const teammates = team => phones.filter(ws => tv.state.players[ws.playerId].team === team);
  await resumeAfterHold(teammates(t.turnTeam), st => !st.taboo.card && st.taboo.timer.remaining === 10000);
  assert.equal(tv.state.taboo.timer.endsAt - tv.last.state.serverTime, 10000);
  assert.equal(voters[0].state.taboo.myFailures, 1);
  assert.equal(tv.state.taboo.cardNo, t.cardNo);
  await move(tv.state.taboo.timer.endsAt);
  for (const type of ["tabooRight", "tabooSkip"]) await submit(speaker, type, card);
  assert.equal(speaker.state.taboo.cardNo, t.cardNo);

  for (const mode of ["typing", "voice"]) {
    await play("draw", { mode });
    await all(st => st.draw.phase === "ready", "الرسام");
    tv.state.session.readiness.waiting.forEach(id => ready(phone(id)));
    await all(st => st.draw.phase === "choose", "الخيارات");
    const artist = phone(tv.state.draw.drawer.id);
    const mate = phones.find(ws => ws !== artist && tv.state.players[ws.playerId].team === tv.state.draw.turnTeam);
    const turn = tv.state.draw.turn;
    await pauseAfter();
    await move(tv.state.draw.timer.endsAt);
    await submit(artist, "drawSwap", { turn });
    await submit(artist, "drawChoose", { turn, level: 3 });
    assert.equal(artist.state.draw.phase, "choose");
    assert.ok(!artist.state.draw.swapUsed[tv.state.draw.turnTeam]);
    await move(null, 60);
    await all(st => st.draw.pausedFrom === "turn", "التوقف بعد الاختيار التلقائي");
    await resumeAfterHold([artist, mate], st => !st.draw.card && !st.draw.choices.length && !st.draw.timer.running);
    assert.equal(tv.state.draw.timer.endsAt - tv.last.state.serverTime, tv.state.draw.drawSeconds * 1000);
    const text = artist.state.draw.card.word;
    const stroke = { k: "stroke", c: 1, w: 3, pts: [1, 2, 3, 4] };
    const live = { ...stroke, pts: [7, 8] };
    await pauseAfter();
    await move(tv.state.draw.timer.endsAt - 1);
    await submit(artist, "draw", { m: { k: "op", op: stroke } });
    await submit(artist, "draw", { m: { ...live, k: "begin" } });
    await move(tv.state.draw.timer.endsAt);
    await submit(artist, "draw", { m: { k: "reset" } });
    await move(tv.state.draw.timer.endsAt + 1);
    for (const m of [{ k: "pts", pts: [9, 10] }, { k: "undo" }, { k: "op", op: stroke }]) await submit(artist, "draw", { m });
    await submit(tv, "drawWatch");
    assert.deepEqual(tv.last.draw.m.ops, [stroke]);
    assert.deepEqual(tv.last.draw.m.live, live);
    const fields = { turn, phase: "turn" };
    await submit(mate, "drawHint", fields);
    await submit(mate, "drawGuess", { ...fields, text });
    await submit(artist, "drawRight", fields);
    assert.equal(artist.state.draw.phase, "turn");
    assert.deepEqual(mate.state.draw.guesses, []);
    assert.deepEqual(mate.state.draw.hints, []);
    await move(null, 60);
    await all(st => st.draw.pausedFrom === "steal", "استعداد السرقة");
    const stealers = mode === "typing" ? [phone(tv.state.draw.answerer.id)] : phones.filter(ws => ws !== mate);
    await resumeAfterHold(stealers, st => !st.draw.card && st.draw.timer.remaining === st.draw.timer.total * 1000);
    await all(st => st.draw.phase === "steal", "السرقة");
    await submit(tv, "drawWatch");
    assert.deepEqual(tv.last.draw.m.ops, [stroke, live]);
    assert.equal(tv.last.draw.m.live, null);
    await move(tv.state.draw.timer.endsAt);
    if (mode === "typing") await submit(phone(tv.state.draw.answerer.id), "drawGuess", { turn, phase: "steal", text });
    else for (const type of ["drawWrong", "drawRight"]) await submit(artist, type, { turn, phase: "steal" });
    await sync(tv);
    assert.equal(tv.state.draw.phase, "steal");
    await move(null, 60);
    await all(st => st.draw.phase === "turnEnd", "انتهاء السرقة");
    assert.deepEqual(tv.state.draw.score, { a: 0, b: 0 });
    if (mode === "typing") assert.ok(phones.every(ws => !ws.state.session.review.choices.length));
  }
  console.log("✓ المحاكمة تحسب الأصوات الواردة فقط، وثبات الرسم والخيارات والتلميحات والسرقة عند الصفر");

  const shownPhotos = [];
  for (const input of ["spoken", "typing"]) {
    await play("photoName", { input });
    await all(st => st.photos.rapid.phase === "rapid", "سمّيها");
    const g = tv.state.photos.rapid;
    await move(null, 250);
    shownPhotos.push(JSON.parse(readFileSync(file)).state.photos.rapid.photo.id);
    assert.deepEqual(history("photos"), shownPhotos);
    const ws = g.corrector ? phone(g.corrector) : host;
    shown(tv);
    await sync(tv);
    if (g.corrector) await until(ws, st => st.photos.rapid.photo.answer, "عرض الجواب للمصحّح");
    await move(g.until);
    await submit(ws, input === "spoken" ? "photosRight" : "photosAttempt", { n: g.n, text: "جواب متأخر" });
    await submit(ws, "photosSkip", { n: g.n });
    assert.equal(ws.state.photos.rapid.n, g.n);
    await move(null, 40);
    await all(st => st.photos.rapid.phase === "result", "انتهاء اليد");
    assert.equal(ws.state.session.review.choices.length, Number(input === "spoken"));
    assert.equal(ws.state.photos.rapid.score.a, 0);
  }
  for (const [game, mode] of [["photoBlur", "blur"], ["photoPieces", "pieces"]]) {
    await play(game, { rounds: 1, penalty: 3 });
    await all(st => st.photos[mode].phase === "reveal", "الكشف");
    const g = tv.state.photos[mode];
    await move(null, 250);
    shownPhotos.push(JSON.parse(readFileSync(file)).state.photos[mode].photo.id);
    assert.deepEqual(history("photos"), shownPhotos);
    await move(photoDeadline(g) - 1);
    await submit(host, "photosRing", { n: g.n });
    const frozen = host.state.photos[mode];
    assert.equal(frozen.phase, "answer");
    await move(frozen.until);
    await submit(host, "photosAttempt", { n: frozen.n, text: "متأخر" });
    assert.equal(host.state.photos[mode].phase, "answer");
    await move(null, 40);
    await all(st => st.photos[mode].phase === "reveal", "انتهاء محاولة الإجابة");
    const resumed = tv.state.photos[mode];
    assert.equal(resumed.elapsed, frozen.elapsed);
    assert.equal(resumed.locks.a, frozen.until + 3000);
    await submit(opponent, "photosRing", { n: resumed.n });
    assert.equal(opponent.state.photos[mode].phase, "reveal");
    await move(null, 40);
    await all(st => st.photos[mode].phase === "result", "الصورة بلا إجابة");
    assert.deepEqual(host.state.session.review.choices, []);
  }
  assert.equal(new Set(shownPhotos).size, 4);
  console.log("✓ حُفظت يدا الحقيقة والصور المعروضة وحدها بالترتيب دون تكرار بين الألعاب الثلاث");
  await play("photoName", { input: "spoken" });
  await all(st => st.photos.rapid.phase === "rapid", "يد المصحح");
  const rapid = tv.state.photos.rapid;
  const judge = phone(rapid.corrector);
  shown(tv);
  await until(judge, st => st.photos.rapid.photo.answer, "تأكيد الصورة الأولى");
  await pauseAfter();
  await move(rapid.until - 7500);
  await submit(judge, "photosRight", { n: rapid.n });
  await all(st => st.photos.rapid.played === 2, "الانتقال إلى الصورة الثانية");
  await resumeAfterHold([...teammates(rapid.turn), judge], st => st.photos.rapid.pausedAt && !st.photos.rapid.photo);
  assert.equal(tv.state.photos.rapid.until - tv.last.state.serverTime, 7500);
  assert.equal(tv.state.photos.rapid.score[rapid.turn], 1);
  assert.ok(!judge.state.photos.rapid.photo.answer);
  shown(tv);
  await until(judge, st => st.photos.rapid.photo.answer, "تأكيد جديد للصورة الثانية بعد الاستئناف");
  for (const [game, mode] of [["photoBlur", "blur"], ["photoPieces", "pieces"]]) {
    await play(game, { rounds: 2, penalty: 3 });
    await all(st => st.photos[mode].phase === "reveal", "بدء الكشف");
    const first = tv.state.photos[mode];
    await move(null, 1200);
    await submit(host, "photosRing", { n: first.n });
    await all(st => st.photos[mode].phase === "answer", "فرصة الإجابة");
    const frozen = tv.state.photos[mode];
    await pauseAfter();
    if (mode === "blur") await submit(host, "photosAttempt", { n: frozen.n, text: "تجربة خاطئة ٩٧٣" });
    else await move(frozen.until, 40);
    await all(st => st.photos[mode].phase === "reveal", "نهاية محاولة الجرس");
    const hidden = st => st.photos[mode].pausedAt && !st.photos[mode].photo && !st.photos[mode].tiles.length;
    await resumeAfterHold(phones, hidden);
    const resumed = tv.state.photos[mode];
    assert.equal(resumed.since, tv.last.state.serverTime);
    assert.equal(resumed.elapsed, 1200);
    assert.deepEqual(resumed.tiles, first.tiles);
    assert.equal(resumed.photo.src, first.photo.src);
    assert.equal(resumed.locks.a - resumed.since, 3000);
    await move(resumed.locks.a - 1);
    await submit(phones[2], "photosRing", { n: resumed.n });
    assert.equal(phones[2].state.photos[mode].phase, "reveal");
    await pauseAfter();
    await move(photoDeadline(resumed), 40);
    await all(st => st.photos[mode].phase === "result", "مهلة مراجعة الصورة قبل الإيقاف");
    assert.ok(tv.state.photos[mode].photo.answer && !tv.state.session.readiness);
    await move(tv.state.photos[mode].nextAt, 40);
    await all(st => st.photos[mode].played === 2, "الصورة التالية");
    await resumeAfterHold(phones, hidden);
    assert.equal(tv.state.photos[mode].since, tv.last.state.serverTime);
    assert.equal(tv.state.photos[mode].elapsed, 0);
  }
  console.log("✓ الإيقاف بعد تصحيح سمّيها وخطأ الجرس ومهلته والنتيجة؛ ثبات الكشف والقفل حتى الاستعداد");
  await play("huroof");
  await all(st => st.huroof.phase === "preview", "الاستعداد للحرف");
  await move(tv.state.huroof.until, 2);
  await all(st => st.huroof.phase === "ring", "الجرس");
  await move(tv.state.huroof.until);
  await submit(host, "huroofRing", { n: tv.state.huroof.n });
  assert.equal(host.state.huroof.phase, "ring");
  await move(null, 2);
  await all(st => st.huroof.phase === "result", "الحل");
  const review = host.state.session.review;
  await move(review.until - 1);
  await submit(host, "reviewRequest", { id: review.id, index: review.choices[0].index });
  await all(st => st.session.review?.active, "مراجعة قبل انقضاء المهلة بملّي ثانية");
  const ballot = host.state.session.review;
  await move(ballot.until - 1);
  for (const ws of phones.slice(1)) await submit(ws, "reviewVote", { id: ballot.id, agree: true });
  assert.ok(host.state.session.review.active);
  await move(ballot.until);
  await submit(host, "reviewVote", { id: ballot.id, agree: true });
  assert.match(host.state.session.review.message, /انتهت المهلة/);
  assert.ok(!host.state.huroof.void);
  await move(host.state.huroof.until, 2);
  await all(st => st.huroof.phase === "preview", "الاستعداد للبديل");
  await move(tv.state.huroof.until, 2);
  await all(st => st.huroof.phase === "ring", "السؤال البديل");
  console.log("✓ المهلة في ألعاب الصور وجرس حروف والتصويت الحاسم: قبول قبل الصفر بملّي ثانية ورفض عنده");
  const question = tv.state.current.question;
  await submit(host, "huroofRing", { n: tv.state.huroof.n });
  await all(st => st.huroof.phase === "first", "فرصة صاحب الجرس");
  const firstUntil = tv.state.huroof.until;
  for (const j of [1, 3]) phones[j].close();
  await until(tv, () => tv.last.state.peers.players.length === 2, "غياب الخصم أثناء إجابة الضاغط");
  assert.ok(!tv.state.huroof.paused && tv.state.huroof.until === firstUntil);
  await move(firstUntil, 2);
  await until(tv, st => st.huroof.phase === "other" && st.huroof.paused, "حفظ فرصة الفريق الغائب كاملاً");
  assert.deepEqual(tv.state.session.readiness.need, { b: 1 });
  assert.equal(tv.state.huroof.until - tv.state.huroof.paused, 15000);
  await move(null, 18000);
  for (const j of [1, 3]) phones[j] = await open("player", ids[j]);
  await all(st => st.session.readiness?.waiting.length === 4, "عودة الفريق الغائب");
  assert.ok([tv, ...phones].every(ws => !ws.state.current.question && !ws.state.huroof.canWrite));
  phones.forEach(ready);
  await all(st => st.huroof.phase === "other" && !st.huroof.paused, "عودة السؤال للخصم");
  assert.equal(tv.state.huroof.until - tv.last.state.serverTime, 15000);
  assert.deepEqual(tv.state.current.question, question);
  assert.deepEqual(phones.map(ws => ws.state.huroof.canWrite), [false, true, false, true]);
  await pauseAfter();
  await move(tv.state.huroof.until, 2);
  await all(st => st.huroof.phase === "open", "فتح الفرصة للجميع");
  await resumeAfterHold(phones, st => st.huroof.paused && !st.current.question && !st.huroof.canWrite);
  assert.equal(tv.state.huroof.until - tv.last.state.serverTime, 20000);
  assert.deepEqual(tv.state.current.question, question);
  assert.ok(phones.every(ws => ws.state.huroof.canWrite));
  console.log("✓ حروف: غياب الخصم لا يقطع محاولة الضاغط، وتبقى للخصم ١٥ ثانية كاملة عند عودته");
  await stop();
}

const dir = mkdtempSync(join(tmpdir(), "horoof-host-"));
try {
  const only = process.argv.slice(2);
  for (const flag of only) assert.ok(["--deadlines", "--content", "--saved", "--roles", "--switch", "--network"].includes(flag), `خيار اختبار غير معروف: ${flag}`);
  const run = flag => !only.length || only.includes(flag);
  if (run("--switch")) await switchMode();
  if (run("--network")) {
    await changedAssignment();
    await silentDisconnect(dir);
  }
  if (run("--deadlines")) await deadlines(dir);
  if (run("--content")) await contentReadiness(join(dir, "isolated"));
  if (run("--saved")) {
    await closeDuringSave(dir);
    await savedRounds(join(dir, "rounds.json"));
  }
  if (run("--roles")) {
    tiedTrial();
    await start();
    await roleGames();
    await stop();
  }
  if (!only.length) {
    await recovery(join(dir, "state.json"));
    await stop();
    await start();
    await gracePeriod();
    await match();
    assert.equal(compared.size, 10);
    console.log("✓ تطابقت بيانات اللعب لكل جوال قبل نقل الإدارة وبعده في الألعاب العشر");
  }
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
