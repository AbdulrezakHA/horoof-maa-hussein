/**
 * اختبار تكاملي للعبة عبر WebSocket (يحاكي الشاشة + الحكم).
 *   node scripts/test-game.mjs [port]
 */
import { shuffleBoardLetters, normalizeBoardLetters, randomBoardLetters, createState, applyAction, teamsLocked } from "../shared/engine.js";
import { fibDoubleOdds } from "../shared/fib.js";
import { drawWordLetters, drawMatches, drawNextHint, pickDrawPlayer, drawAnswerKey } from "../shared/draw.js";
import { createDrawDealer, loadDrawWords, parseDrawWords, serializeDraw, listDrawPacks } from "../server/draw-words.js";
import { createLog, applyDraw, packSpans, unpackSpans, LIMITS } from "../shared/draw-log.js";
import { createDrawChannel } from "../server/draw-channel.js";
import { parseFib } from "../server/fib-questions.js";
import { letterOfAnswer } from "../shared/letters.js";
import { readFileSync, readdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { parseTaboo } from "../server/taboo-packs.js";
import { loadCodenamesWords, parseCodenamesWords, serializeCodenames, dealCodenames } from "../server/codenames-words.js";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { photoAnswers, photoPacks, photoPool, photoQueue, photoPick, photoSelection, PHOTO_PACK_MIN, PHOTOS_IMAGES } from "../server/photos-bank.js";
import { photoTiles } from "../shared/photos.js";
import { createPhotosAdmin } from "../server/photos-admin.js";
import os from "node:os";
import { listTruthPacks, parseTruth, serializeTruth, truthHands, truthLevels, buildTruthDeck } from "../server/truth-statements.js";
import { applyTruth, createTruth } from "../shared/truth.js";

const PORT = process.argv[2] || 3111;
const BASE = `http://127.0.0.1:${PORT}`;

const log = (...a) => console.log(...a);
let failures = 0;

function check(label, cond, extra = "") {
  if (cond) {
    log(`  \x1b[32m✓\x1b[0m ${label}${extra ? " — " + extra : ""}`);
  } else {
    failures++;
    log(`  \x1b[31m✗ ${label}${extra ? " — " + extra : ""}\x1b[0m`);
  }
}

function connect(role, room = "main", pairCode = "", extra = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=${room}`);
    ws.states = [];
    ws.onmessage = (e) => ws.states.push(JSON.parse(e.data));
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: "hello", role, room, pairCode, ...extra }));
      if (role === "referee") ws.send(JSON.stringify({ t: "chooseMode", mode: "referee" }));
      resolve(ws);
    };
    ws.onerror = reject;
    setTimeout(() => reject(new Error("timeout connecting " + role)), 4000);
  });
}

const last = (ws) => ws.states[ws.states.length - 1];
/** آخر رسالة من نوع معيّن (لأن رسائل الحالة تتخلّل ردود الخادم) */
const lastOf = (ws, t) => [...ws.states].reverse().find((m) => m.t === t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitState(ws, check = () => true) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const message = lastOf(ws, "state");
    if (message && check(message.state)) return message;
    await sleep(20);
  }
  throw new Error("لم تصل حالة اللعبة المنتظرة خلال خمس ثوانٍ");
}

/** اختبارات منطق خالصة (بلا خادم): الفرق، «في بينا غريب»، وقاعدة «ال». */
function unitTests() {
  log("\n\x1b[36m— توزيع الفرق و«في بينا غريب» —\x1b[0m");
  const board = JSON.parse(readFileSync(new URL("../data/board.json", import.meta.url), "utf8"));
  const run = (st, type, payload = {}) => applyAction(st, board, { type, payload });

  const letters = run(createState(board), "setGame", { game: "huroof" });
  const open = run(letters, "buzzOpen");
  const away = (s, now) => run(s, "setGame", { game: "fib", now });
  const back = (s, now) => run(s, "setGame", { game: "huroof", now });
  const hidden = away(open, open.current.buzz.openedAt + 550);
  const again = back(hidden, 90000);
  check("لا جرس خلف لعبة أخرى ولا يُحسب غياب حروف من سرعة الضغطة", !hidden.current.buzz.open && again.current.buzz.open && again.current.buzz.openedAt === 89450);
  const pressed = run(again, "playerBuzz", { id: "team:a", at: 90200 });
  const held = away(pressed, pressed.current.timer.endsAt - 1440);
  const resumed = back(away(held, 50000), 91000);
  check("التبديل مرتين يحفظ صاحب الجرس و١٤٤٠ مللي ثانية من محاولته", !held.current.timer.running && resumed.current.timer.running &&
    resumed.current.timer.endsAt === 92440 && resumed.current.timer.stage === "answer" && resumed.current.buzz.player?.id === "team:a");
  const teamTurn = run(resumed, "buzzWrong");
  const teamBack = back(away(teamTurn, teamTurn.current.timer.endsAt - 837), 110000);
  const lastTry = back(away(teamBack, 110800), 150000);
  check("التبديل المتكرر يحفظ دور الخصم حتى آخر ٣٧ مللي ثانية", lastTry.current.timer.endsAt === 150037 &&
    lastTry.current.buzz.allowed === "b" && lastTry.current.timer.stage === "team" && run(lastTry, "timerEnd").current.buzz.phase === "all");

  let st = createState(board);
  for (const [i, name] of ["أحمد", "بدر", "تالا", "ثامر", "جود"].entries()) {
    st = run(st, "playerJoin", { id: `p${i}`, name, team: "a" });
  }
  st = run(st, "playersShuffle", { online: ["p0", "p1", "p2", "p3"] });
  const size = (t) => Object.values(st.players).filter((p) => p.team === t).length;
  check("التوزيع العشوائي متوازن", Math.abs(size("a") - size("b")) === 1, `${size("a")}/${size("b")}`);
  check("المتصلون موزّعون بالتساوي", ["p0", "p1", "p2", "p3"].filter((id) => st.players[id].team === "a").length === 2);

  st = createState(board);
  for (const [id, team] of [["a1", "a"], ["a2", "a"], ["b1", "b"], ["b2", "b"]]) st = run(st, "playerJoin", { id, name: id, team });
  st = run(st, "setGame", { game: "ghareeb" });
  st = run(st, "ghareebNew", { mode: "teams" });
  st = run(st, "ghareebDeal", { word: "كنافة", oddWordA: "قطايف", oddWordB: "بقلاوة", oddA: "a1", oddB: "b1" });
  st = run(st, "ghareebBegin", { team: "a", askerId: "a1", targetId: "b1" });
  check("الفرق مقفلة أثناء الجولة", Object.values(run(st, "playersShuffle").players).map((p) => p.team).join("") === "aabb");
  check("«أجبت» للمسؤول وحده", run(st, "ghareebAnswered", { playerId: "a1" }).ghareeb.answered === false);
  st = run(st, "ghareebAnswered", { playerId: "b1" });
  check("المسؤول أجاب", st.ghareeb.answered === true);
  st = run(st, "ghareebNextTurn", { team: "b", askerId: "b2", targetId: "a2" });
  st = run(st, "ghareebNextTurn", { team: "a", askerId: "a2", targetId: "b2" });
  check("الدور التالي يصفّر «أجبت»", st.ghareeb.n === 3 && st.ghareeb.answered === false);

  st = run(st, "ghareebVoteRequest", { playerId: "a2" });
  check("طالب التصويت محفوظ", st.ghareeb.calledBy?.id === "a2");
  for (const [id, target] of [["a1", "b2"], ["a2", "b2"], ["b1", "a2"]]) st = run(st, "ghareebVote", { playerId: id, targetId: target });
  check("التصويت مفتوح حتى يصوّت الجميع", st.ghareeb.phase === "vote");
  st = run(st, "ghareebVote", { playerId: "b2", targetId: "a2" });
  check("يُغلق وحده بعد آخر صوت", st.ghareeb.phase === "turn" && st.ghareeb.history.length === 1, st.ghareeb.phase);
  check("السجل يحفظ الطالب والمصوّتين", st.ghareeb.history[0].calledBy?.id === "a2" && st.ghareeb.history[0].voters.length === 4);

  st = run(st, "ghareebVoteRequest", { playerId: "b2" });
  for (const [id, target] of [["a1", "b1"], ["a2", "b1"], ["b1", "a2"], ["b2", ""]]) st = run(st, "ghareebVote", { playerId: id, targetId: target });
  check("كشف الغريب يحسم الجولة", st.ghareeb.phase === "result" && st.ghareeb.lastResult.winner === "a", st.ghareeb.phase);
  check("السبب باسم الفريق", st.ghareeb.lastResult.reason.includes(st.teams.a.name), st.ghareeb.lastResult.reason);
  check("تصويتا الجولة برقم جولة واحد", st.ghareeb.history.every((h) => h.round === st.ghareeb.lastResult.n));

  log("\n\x1b[36m— قاعدة «ال» —\x1b[0m");
  const cases = [["الزهايمر", "ز"], ["التهاب", "ت"], ["باليه", "ب"], ["والت ديزني", "و"], ["كالسيوم", "ك"], ["أمعاء", "ا"]];
  for (const [word, letter] of cases) check(`«${word}» = ${letter}`, letterOfAnswer(word) === letter, letterOfAnswer(word));
  // أسماء تبدأ بـ«أل» وتُنطق كأداة التعريف لا تُحفظ تحت الألف
  const bad = [];
  const dir = new URL("../presets/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".tsv"))) {
    for (const line of readFileSync(new URL(encodeURIComponent(file), dir), "utf8").split(/\r?\n/)) {
      const answer = line.split("\t")[1] || "";
      if (/^(ألزه|ألبو|ألكس|ألبر|ألما)/.test(answer)) bad.push(answer);
    }
  }
  check("لا أجوبة معروفة تبدأ بـ«أل» في المجموعات", bad.length === 0, bad.join("، "));
}

/** منطق «الجواب المخادع»: الأجوبة المتطابقة، النقاط، المضاعف، التعادل. */
function fibUnitTests() {
  log("\n\x1b[36m— «الجواب المخادع» —\x1b[0m");
  const board = JSON.parse(readFileSync(new URL("../data/board.json", import.meta.url), "utf8"));
  const run = (st, type, payload = {}) => applyAction(st, board, { type, payload: { now: 1000, rng: () => 0.3, ...payload } });
  const question = { id: "q1", text: "ما عاصمة أستراليا؟", answer: "كانبرا", alts: ["كانبيرا"], fakes: ["سيدني", "ملبورن", "بيرث", "بريزبن", "داروين", "أديلايد"] };
  const ids = ["p1", "p2", "p3", "p4"];
  const join = (mode = "ffa") => {
    let st = createState(board);
    for (const [i, id] of ids.entries()) st = run(st, "playerJoin", { id, name: id, team: i < 2 ? "a" : "b" });
    st = run(st, "setGame", { game: "fib" });
    return run(st, "fibSettings", { mode, winMode: "rounds", rounds: 1, doubleChance: 0 });
  };
  const opt = (st, kind, author) => st.fib.options.find((o) => o.kind === kind && (!author || o.authors.includes(author)));
  const write = (st, id, text) => run(st, "fibSubmit", { playerId: id, text, online: ids });
  const vote = (st, id, option) => run(st, "fibVote", { playerId: id, optionId: option.id, online: ids });

  let st = run(join(), "fibStart", { question });
  check("تبدأ بمرحلة الكتابة", st.fib.phase === "write" && st.fib.timer.total === 60000);
  st = write(st, "p1", "الكانبيرا");
  check("الجواب الصحيح (ولو بـ«ال» وصيغة أخرى) لا يُقدَّم", st.fib.found.p1 === true && !st.fib.writes.p1);
  st = write(st, "p1", "جدة");
  st = run(st, "fibUnsubmit", { playerId: "p1" });
  check("يمكن سحب الجواب لتعديله", !st.fib.writes.p1);
  st = write(write(write(st, "p1", "سيدني"), "p2", "السيدني"), "p3", "ملبورن");
  check("لا مهلة نهاية قبل تقديم الجميع", !st.fib.grace);
  st = write(st, "p4", "الرياض");
  check("بعد آخر جواب: مهلة قصيرة", st.fib.grace && st.fib.timer.total === 3000);
  st = run(st, "fibAdvance");
  const shared = opt(st, "player", "p1");
  check("الجوابان المتطابقان خيار واحد لكاتبيه", shared.authors.join() === "p1,p2", shared.authors.join());
  check("تضيف اللعبة مزيفاً بدل المكرّر وتكمل خمسة", st.fib.options.length === 5 && st.fib.options.filter((o) => o.kind === "trap").length === 1, String(st.fib.options.length));
  check("مزيف اللعبة لا يطابق جواباً معروضاً", new Set(st.fib.options.map((o) => o.text)).size === 5);
  st = vote(st, "p3", shared);
  st = vote(st, "p4", shared);
  st = vote(st, "p1", shared); // جوابه هو
  const late = st.fib.timer.endsAt - 1;
  const lastVote = run(st, "fibVote", { playerId: "p2", optionId: opt(st, "right").id, online: ids, now: late });
  const undone = run(lastVote, "fibUnvote", { playerId: "p2", now: late });
  check("إلغاء آخر صوت دون اختصار مسبق لا يمدّد التصويت", lastVote.fib.votes.p2 && !undone.fib.votes.p2 && undone.fib.timer.endsAt === st.fib.timer.endsAt);
  st = vote(st, "p2", opt(st, "right"));
  check("لا يغيّر اللاعب اختياره", vote(st, "p2", shared).fib.votes.p2 === opt(st, "right").id);
  check("الحكم يلغي اختياراً فتعود المدة", (() => { const u = run(st, "fibUnvote", { playerId: "p2" }); return !u.fib.votes.p2 && !u.fib.grace && u.fib.timer.endsAt - 1000 >= 8000; })());
  st = run(st, "fibAdvance");
  check("كل كاتب ينال نقطة كاملة عن كل مخدوع، ولا شيء لمن اختار جوابه", st.fib.gains.p1 === 2 && st.fib.gains.p2 === 3 && !st.fib.gains.p3, JSON.stringify(st.fib.gains));
  st = run(st, "fibAdvance");
  check("آخر سؤال يحدد الفائز", st.fib.phase === "score" && st.fib.winners.join() === "p2", st.fib.winners.join());
  st = run(st, "fibAdvance");
  check("ثم تنتهي اللعبة", st.fib.phase === "over");

  st = run(join("teams"), "fibStart", { question, isDouble: true });
  check("المضاعف يبدأ بإعلان", st.fib.phase === "intro");
  check("الفرق مقفلة أثناء اللعبة", Object.values(run(st, "playersShuffle").players).map((p) => p.team).join("") === "aabb");
  st = write(run(st, "fibAdvance"), "p1", "سيدني");
  st = run(st, "fibAdvance");
  const mine = opt(st, "player", "p1");
  st = vote(vote(st, "p2", mine), "p3", mine);
  st = run(st, "fibAdvance");
  check("الزميل لا يكسب من زميله، والمضاعف يضاعف", st.fib.gains.p1 === 2, JSON.stringify(st.fib.gains));
  st = run(run(st, "fibAdvance"), "fibAdvance");
  check("الفائز فريق، ونقطة في نقاط السهرة", st.fib.winners.join() === "a" && st.night.a === 1, JSON.stringify(st.night));

  st = run(join(), "fibStart", { question });
  st = run(run(run(run(st, "fibAdvance"), "fibAdvance"), "fibAdvance"), "fibAdvance", { question: { ...question, id: "q2" } });
  check("بلا نقاط: تعادل فسؤال إضافي", st.fib.phase === "write" && st.fib.n === 2, `${st.fib.phase} ${st.fib.n}`);

  st = run(join(), "fibSettings", { review: true });
  st = run(st, "fibStart", { question });
  st = write(write(st, "p1", "العاصمة كانبرا"), "p2", "سيدني الكبرى");
  st = run(write(st, "p3", "سيدني"), "fibAdvance");
  check("المراجعة تتوقف قبل الاختيار", st.fib.phase === "review" && !st.fib.timer.running);
  st = run(st, "fibMerge", { from: opt(st, "player", "p2").id, to: opt(st, "player", "p3").id });
  st = run(st, "fibMerge", { from: opt(st, "player", "p1").id, to: opt(st, "right").id });
  check("الدمج يجمع الكاتبين ويحذف المطابق للصحيح", opt(st, "player", "p3").authors.length === 2 && !opt(st, "player", "p1") && st.fib.options.length >= 5);

  const odds = (patch) => fibDoubleOdds({ ...join(), fib: { ...createState(board).fib, ...patch } });
  check("احتمال المضاعف: صفر يبقى صفراً، ويرتفع للنصف في الدور الأخير",
    odds({ doubleChance: 0, winMode: "rounds", rounds: 1 }) === 0 && odds({ doubleChance: 10, winMode: "rounds", rounds: 5 }) === 0.1 && odds({ doubleChance: 10, winMode: "rounds", rounds: 5, n: 4 }) === 0.5);

  const dir = new URL("../presets/" + encodeURIComponent("الجواب_المخادع") + "/", import.meta.url);
  const packs = readdirSync(dir).map((f) => parseFib(readFileSync(new URL(encodeURIComponent(f), dir), "utf8")));
  const all = packs.flatMap((p) => p.questions);
  check("أسئلة البداية سليمة ولكل منها ستة مزيفات", all.length >= 45 && packs.every((p) => !p.warnings.length) && all.every((q) => q.fakes.length === 6), `${all.length} سؤالاً، ${all.filter((q) => q.hard).length} صعباً`);
}

/** سجل الرسم («خربشة»): الترتيب والتحقق والحدود. */
function drawUnitTests() {
  log("\n\x1b[36m— سجل الرسم —\x1b[0m");
  const g = createLog();
  applyDraw(g, { k: "begin", c: 1, w: 10, pts: [1, 2] });
  applyDraw(g, { k: "pts", pts: [3, 4, 5, 6] });
  check("الخط الجاري ليس من الرسمة قبل رفع الإصبع", g.ops.length === 0 && g.live.pts.length === 6);
  applyDraw(g, { k: "end" });
  applyDraw(g, { k: "begin", c: 2, w: 10, pts: [1, 1] });
  applyDraw(g, { k: "cancel" });
  check("الإنهاء يثبّت الخط، والإلغاء يرميه", g.ops.length === 1 && g.live === null);
  applyDraw(g, { k: "preview", op: { k: "shape", s: "rect", c: "#a1b2c3", w: 4, a: [0, 0, 9, 9] } });
  applyDraw(g, { k: "op", op: { k: "shape", s: "rect", c: "#a1b2c3", w: 4, a: [0, 0, 50, 50], extra: 1 } });
  check("معاينة الشكل تحلّ محلّها العملية، بلا حقول زائدة", g.ops.length === 2 && g.live === null && !("extra" in g.ops[1]));
  const spans = [0, 0, 1600, 1199, 1500, 100];
  check("أسطر التعبئة تُضغط وتُفكّ كما هي", unpackSpans(packSpans(spans)).join() === spans.join());
  const bad = [
    { k: "begin", c: 12, w: 10, pts: [1, 2] },
    { k: "begin", c: "red", w: 10, pts: [1, 2] },
    { k: "begin", c: 1, w: 500, pts: [1, 2] },
    { k: "begin", c: 1, w: 10, pts: [1] },
    { k: "begin", c: 1, w: 10, pts: [1, null] },
    { k: "begin", c: 1, w: 10, pts: new Array(LIMITS.batch + 2).fill(1) },
    { k: "pts", pts: [1, 2] },
    { k: "op", op: { k: "fill", c: 1, s: packSpans([1200, 0, 5]) } },
    { k: "op", op: { k: "fill", c: 1, s: packSpans([0, 1599, 5]) } },
    { k: "op", op: { k: "fill", c: 1, s: "%%%" } },
    { k: "op", op: { k: "shape", s: "star", c: 1, w: 4, a: [0, 0, 1, 1] } },
    { k: "sync", ops: [] },
    null,
  ];
  check("الرسائل التالفة تُرفض ولا تغيّر السجل", bad.every((m) => applyDraw(g, m) === null) && g.ops.length === 2);
  while (applyDraw(g, { k: "op", op: { k: "clear" } }));
  check("عدد العمليات محدود", g.ops.length === LIMITS.ops);
  applyDraw(g, { k: "reset" });
  check("إعادة الضبط تفرغ السجل", g.ops.length === 0);
}

/** القناة المباشرة على الخادم المشغَّل: رسّام ومشاهدان. */
/** منطق «خربشة»: الأدوار، الكلمات، التلميحات، المخالفة، فرصة الخصم، الإجابة بالكتابة، الفوز. */
function drawGameUnitTests() {
  log("\n\x1b[36m— «خربشة»: القواعد —\x1b[0m");
  const board = JSON.parse(readFileSync(new URL("../data/board.json", import.meta.url), "utf8"));
  const run = (st, type, payload = {}) => applyAction(st, board, { type, payload });
  const cards = (n = "") => [
    { id: "e" + n, word: "تفاحة", level: 1, topic: "طعام", alts: ["تفاح"] },
    { id: "m" + n, word: "عصير البرتقال", level: 2, topic: "طعام", alts: [] },
    { id: "h" + n, word: "انتقال إلى بيت جديد", level: 3, topic: "حياة", alts: [] },
  ];
  const who = (id, team) => ({ id, name: id, team });
  let base = createState(board);
  for (const id of ["a1", "a2", "b1", "b2"]) base = run(base, "playerJoin", { id, name: id, team: id[0] });
  base = run(base, "setGame", { game: "draw", startTeam: "a" });
  check("اختيار اللعبة يعرض القوانين", base.draw.phase === "rules" && base.draw.target === 20 && base.draw.drawSeconds === 90);
  const ready = run(base, "drawBegin", { drawer: who("a1", "a") });
  const choosing = run(ready, "drawStartTurn", { choices: cards() });
  check("ثلاث كلمات ومهلة ١٠ ثوانٍ", choosing.draw.phase === "choose" && choosing.draw.choices.length === 3 && choosing.draw.timer.total === 10);
  check("خلط الفرق مقفل أثناء الدور", run(choosing, "playersShuffle", { online: ["b1", "b2"] }).log.length === choosing.log.length && teamsLocked(choosing) && !teamsLocked(ready));
  let st = run(choosing, "drawSwap", { choices: cards("2") });
  check("تبديل الكلمات مرة", st.draw.choices[0].id === "e2" && st.draw.swapUsed.a);
  check("ولا تبديل ثانياً", run(st, "drawSwap", { choices: cards("3") }).draw.choices[0].id === "e2");
  check("انتهاء مهلة الاختيار يختار المتوسطة", run(choosing, "drawTimerEnd").draw.card.level === 2);

  // التلميحات
  const turn = run(choosing, "drawChoose", { level: 3 });
  const t0 = turn.draw.timer.endsAt - 90000;
  const hint = (s, sec, extra = {}) => run(s, "drawHint", { playerId: "a2", now: t0 + sec * 1000, ...extra });
  check("الرسم ٩٠ ثانية", turn.draw.phase === "turn" && turn.draw.timer.total === 90);
  check("لا تلميح قبل ربع المدة", hint(turn, 22).draw.hints.length === 0);
  check("الرسّام والخصم لا يطلبان تلميحاً", hint(turn, 30, { playerId: "a1" }).draw.hints.length === 0 && hint(turn, 30, { playerId: "b1" }).draw.hints.length === 0);
  st = hint(turn, 23);
  check("الأول: الموضوع", st.draw.hints[0]?.kind === "topic" && st.draw.hints[0].topic === "حياة");
  check("الثاني بعد نصف المدة", hint(st, 44).draw.hints.length === 1);
  st = hint(st, 45);
  check("ضغطتان متزامنتان لا تخصمان تلميحين", hint(st, 89, { index: 1 }).draw.hints.length === 2);
  st = hint(st, 68, { rand: 0 });
  check("الثاني: عدد الحروف، والثالث: حرف", st.draw.hints[1].counts?.join() === "6,3,3,4" && st.draw.hints[2].ch === "ا", JSON.stringify(st.draw.hints.slice(1)));
  check("الصعبة بثلاثة تلميحات تساوي ١", run(st, "drawRight").draw.score.a === 1);
  const easy = run(choosing, "drawChoose", { level: 1 });
  const easyOne = hint(easy, 30);
  check("السهلة تلميح واحد وقيمتها ١ بعده", drawNextHint(easyOne.draw) === null && run(easyOne, "drawRight").draw.score.a === 1);
  check("الحكم يعطّل التلميحات", hint(run(turn, "drawConfig", { hintsOn: false }), 80).draw.hints.length === 0);
  check("«ال» لا تُعدّ في الحروف", drawWordLetters("عصير البرتقال").map((w) => w.length).join() === "4,6");

  // النقاط والمخالفة وفرصة الخصم
  st = run(turn, "drawRight");
  check("صح: قيمة الكلمة لفريق الرسّام", st.draw.score.a === 4 && st.draw.phase === "turnEnd" && st.draw.turns.a === 1);
  check("«خطأ» أثناء الرسم لا يفعل شيئاً", run(turn, "drawWrong").draw.phase === "turn");
  const steal = run(turn, "drawTimerEnd");
  check("انتهاء الرسم: فرصة الخصم ١٥ ثانية", steal.draw.phase === "steal" && steal.draw.timer.total === 15);
  check("جواب الخصم الصحيح بنقطة واحدة", run(steal, "drawRight").draw.score.b === 1);
  st = run(steal, "drawWrong");
  check("جوابه الخطأ ينهي الدور", st.draw.phase === "turnEnd" && !st.draw.score.a && !st.draw.score.b);
  st = run(steal, "drawTimerEnd");
  check("بالصوت: انتهاء المهلة ينتظر الحكم", st.draw.phase === "steal" && st.draw.stealOver && run(st, "drawRight").draw.score.b === 1);
  st = run(turn, "drawFoul", { reason: "letters" });
  check("المخالفة توقف الرسم وتنقل الفرصة", st.draw.phase === "steal" && st.draw.foul.reason === "letters");
  st = run(turn, "drawPause");
  check("الإيقاف المؤقت ثم الاستئناف", st.draw.phase === "paused" && run(st, "drawResume").draw.phase === "turn");
  check("مغادرة اللعبة توقف الدور", run(turn, "setGame", { game: "huroof" }).draw.phase === "paused");
  check("«جولة جديدة» في حروف لا تمسّ «خربشة»", run(turn, "reset").draw.card.id === "h");
  st = run(run(steal, "drawWrong"), "drawNextTurn", { drawer: who("b1", "b") });
  check("الدور التالي للفريق الآخر", st.draw.phase === "ready" && st.draw.turnTeam === "b" && !st.draw.card && !st.draw.foul);

  // الرسّام بالتناوب
  const seen = new Set();
  let rot = ready;
  for (let i = 0; i < 2; i++) {
    const p = pickDrawPlayer(rot, "a", ["a1", "a2"]);
    seen.add(p.id);
    rot = run(rot, "drawPick", { drawer: p });
  }
  check("الرسّام يدور على أعضاء الفريق", seen.size === 2);

  // الإجابة بالكتابة
  check("المطابقة تتجاهل «ال» والهمزة والتشكيل", drawMatches(cards()[1], "العَصير برتقال") && drawMatches(cards()[2], "انتقال الى البيت الجديد") && drawMatches(cards()[0], "التفاح"));
  const typing = run(run(run(run(base, "drawConfig", { mode: "typing" }), "drawBegin", { drawer: who("a1", "a") }), "drawStartTurn", { choices: cards() }), "drawChoose", { level: 2 });
  check("طريقة الإجابة لا تتغيّر أثناء الدور", run(typing, "drawConfig", { mode: "voice" }).draw.mode === "typing");
  const guess = (s, playerId, text) => run(s, "drawGuess", { playerId, text });
  check("الرسّام والخصم لا يخمّنان أثناء الرسم", !guess(typing, "a1", "برتقال").draw.guesses.length && !guess(typing, "b1", "برتقال").draw.guesses.length);
  st = guess(guess(typing, "a2", "ليمون"), "a2", "برتقالة");
  check("التخمينات الخاطئة بلا حدّ وتُحفظ", st.draw.phase === "turn" && st.draw.guesses.length === 2);
  check("الصحيح يُحسب تلقائياً", guess(st, "a2", "عصير برتقال").draw.score.a === 3);
  check("الحكم يقبل صيغة أخرى", run(st, "drawAccept", { index: 1 }).draw.score.a === 3);
  const over = run(st, "drawTimerEnd", { answerer: who("b2", "b") });
  check("للخصم مجيب واحد", over.draw.answerer.id === "b2" && !guess(over, "b1", "عصير برتقال").draw.score.b);
  check("جوابه الصحيح بنقطة", guess(over, "b2", "عصير البرتقال").draw.score.b === 1);
  st = guess(over, "b2", "شراب");
  check("جواب واحد فقط", st.draw.phase === "turnEnd" && !guess(st, "b2", "عصير برتقال").draw.score.b);
  check("قبول جوابه بعد انتهاء الدور", run(st, "drawAccept", { index: 2 }).draw.score.b === 1);
  check("وتخمين فريق الرسّام يُقبل بعد انتهاء بلا نقاط", run(st, "drawAccept", { index: 1 }).draw.score.a === 3);
  check("بالكتابة: انتهاء المهلة ينهي الدور", run(over, "drawTimerEnd").draw.phase === "turnEnd");

  // الفوز: بعد تساوي الأدوار، والتعادل بدور إضافي
  const playTurn = (s, level) => {
    let x = s.draw.phase === "rules" ? run(s, "drawBegin", { drawer: who("a1", "a") }) : run(s, "drawNextTurn", { drawer: who("b1", "b") });
    x = run(run(x, "drawStartTurn", { choices: cards() }), "drawChoose", { level: level || 1 });
    return level ? run(x, "drawRight") : run(run(x, "drawTimerEnd"), "drawWrong");
  };
  const short = run(base, "drawConfig", { target: 5 });
  st = playTurn(playTurn(playTurn(short, 3), 0), 1);
  check("بلوغ الحدّ لا ينهي اللعبة قبل تساوي الأدوار", st.draw.score.a === 6 && st.draw.phase === "turnEnd");
  const won = playTurn(st, 0);
  check("يفوز بعد تساوي الأدوار، ونقطة للسهرة", won.draw.phase === "over" && won.draw.winner === "a" && won.night.a === 1);
  st = playTurn(playTurn(playTurn(playTurn(short, 3), 3), 1), 1);
  check("التعادل عند الحدّ يمدّد", st.draw.phase === "turnEnd" && st.draw.tiebreak && st.draw.score.a === 6 && st.draw.score.b === 6);
  st = playTurn(playTurn(st, 1), 2);
  check("ويُحسم بعد دور لكل فريق", st.draw.winner === "b", `${st.draw.score.a}-${st.draw.score.b}`);

  // بنك الكلمات والموزّع
  const parsed = parseDrawWords("# تعليق\nقطة\t١\tهرة،قط\nالقطة\t2\nبلا درجة\n");
  check("قراءة ملف الكلمات", parsed.cards.length === 1 && parsed.cards[0].alts.length === 2 && parsed.warnings.length === 2);
  const words = loadDrawWords();
  const per = [1, 2, 3].map((l) => words.filter((w) => w.level === l).length);
  check("البنك: ٢٠٠ كلمة على الأقل في كل درجة", per.every((n) => n >= 200), per.join(" / "));
  const packs = listDrawPacks();
  check("كل ملفات الكلمات سليمة", packs.length >= 10 && packs.every((p) => !p.warnings && p.icon && p.levels.every((n) => n >= 10)), packs.map((p) => `${p.name}:${p.total}`).join("، "));
  check("لا كلمة مكررة بين المواضيع", words.length === packs.reduce((n, p) => n + p.total, 0));
  const card = { word: "زحمة السير", level: 3, alts: ["أزمة سير", "ازدحام مروري"] };
  const round = parseDrawWords(serializeDraw({ icon: "paw", cards: [card] }));
  check("حفظ موضوع وقراءته", round.icon === "paw" && JSON.stringify(round.cards[0]) === JSON.stringify(card), JSON.stringify(round));
  const pool = [1, 2, 3].flatMap((level) => ["x", "y"].map((k) => ({ id: k + level, word: k + level, level, alts: [] })));
  const dealer = createDrawDealer({ load: () => pool });
  const first = dealer.deal();
  first.forEach((c) => dealer.markUsed(c.id));
  const second = dealer.deal();
  check("المرسومة لا تعود حتى تنفد درجتها", second.every((c, i) => c.level === i + 1 && c.id !== first[i].id));
  second.forEach((c) => dealer.markUsed(c.id));
  check("وإذا نفدت عادت", dealer.deal()?.length === 3);
}

/** «خربشة» على خادم محلي مستقل: سرّية الكلمة، المؤقّتات، ومن يحقّ له الرسم. */
async function drawServerTests() {
  log("\n\x1b[36m— «خربشة»: الخادم —\x1b[0m");
  const port = Number(PORT) + 41;
  const server = spawn(process.execPath, [fileURLToPath(new URL("../server/index.js", import.meta.url)), "--port", String(port), "--host", "127.0.0.1", "--no-tunnel", "--no-save", "--no-port-file"], { stdio: "ignore" });
  const sockets = [];
  const open = async (hello) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=main`);
    ws.states = [];
    ws.onmessage = (e) => ws.states.push(JSON.parse(e.data));
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    sockets.push(ws);
    ws.send(JSON.stringify({ t: "hello", room: "main", ...hello }));
    if (hello.role === "referee") ws.send(JSON.stringify({ t: "chooseMode", mode: "referee" }));
    await waitState(ws, st => hello.role !== "referee" || st.session.mode === "referee");
    return ws;
  };
  const send = async (ws, msg) => { ws.send(JSON.stringify(msg)); await sleep(150); };
  const view = (ws) => lastOf(ws, "state").state.draw;
  const strokes = (ws) => ws.states.filter((x) => x.t === "draw" && x.m.k === "begin").length;
  const begin = { t: "draw", m: { k: "begin", c: 1, w: 10, pts: [5, 5] } };

  try {
    for (let i = 0; i < 40; i++) {
      try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch { await sleep(200); }
    }
    const tv = await open({ role: "screen" });
    const ref = await open({ role: "referee", pairCode: lastOf(tv, "state").pairing.code });
    const act = (type, payload = {}) => send(ref, { t: "action", action: { type, payload } });
    const players = {};
    for (const [key, team] of [["a1", "a"], ["a2", "a"], ["b1", "b"], ["b2", "b"]]) {
      const ws = await open({ role: "player", playerId: `draw${key}xx` });
      await send(ws, { t: "join", name: key, team });
      await send(ws, { t: "drawWatch" });
      players[`draw${key}xx`] = ws;
    }
    await send(tv, { t: "drawWatch" });
    const api = async (path, body) => (await fetch(`http://127.0.0.1:${port}/api/draw${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();
    check("صفحة كلمات «خربشة»", (await (await fetch(`http://127.0.0.1:${port}/draw-words`)).text()).includes("initWordPacks"));
    const saved = await api("/save", { id: "__test__", icon: "paw", cards: [{ word: "قنديل", level: 2, alts: ["لمبة كاز"] }] });
    const got = await api("/get?id=__test__");
    const listed = (await api("/packs")).packs.find((p) => p.id === "__test__");
    await api("/delete", { id: "__test__" });
    check("واجهة الكلمات: حفظ وقراءة وحذف", saved.ok && got.cards[0]?.alts[0] === "لمبة كاز" && listed?.levels.join() === "0,1,0" && !(await api("/packs")).packs.some((p) => p.id === "__test__"));
    await act("setGame", { game: "draw" });
    await act("drawConfig", { drawSeconds: 30 });
    await act("drawBegin", { drawer: { id: "hacker", team: "a" } });
    const drawerId = view(ref).drawer.id;
    const team = view(ref).turnTeam;
    const drawer = players[drawerId];
    const mate = Object.entries(players).find(([id]) => id !== drawerId && id[4] === team)[1];
    const foe = Object.entries(players).find(([id]) => id[4] !== team)[1];
    check("الخادم يختار الرسّام من الفريق البادئ", drawerId[4] === team);
    await act("drawStartTurn");
    check("الكلمات الثلاث للرسّام والحكم", view(drawer).choices.length === 3 && view(ref).choices.length === 3);
    check("ولا تصل لغيرهما", [tv, mate, foe].every((ws) => view(ws).choices.length === 0 && !view(ws).card));
    const before = view(drawer).choices.map((c) => c.id).join();
    await send(mate, { t: "drawSwap" });
    check("الزميل لا يبدّل", view(drawer).choices.map((c) => c.id).join() === before);
    await send(drawer, { t: "drawSwap" });
    check("الرسّام يبدّل من جواله", view(drawer).choices.map((c) => c.id).join() !== before);
    await send(drawer, begin);
    check("لا رسم قبل اختيار الكلمة", strokes(tv) === 0);
    await sleep(10200);
    check("بعد ١٠ ثوانٍ تُختار المتوسطة من الخادم", view(ref).phase === "turn" && view(ref).card.level === 2, view(ref).phase);
    check("غير الرسّام يرى الدرجة فقط", JSON.stringify(view(mate).card) === '{"level":2}' && !!view(drawer).card.word);
    await send(mate, begin);
    await send(foe, begin);
    await send(drawer, begin);
    check("الرسم من الرسّام وحده ويصل التلفاز", strokes(tv) === 1 && strokes(mate) === 1);
    await send(mate, { t: "drawHint", index: 0 });
    check("التلميح مقفل أولاً", view(ref).hints.length === 0);
    await sleep(7600);
    await send(mate, { t: "drawHint", index: 0, now: 9e15 });
    check("تلميح الزميل يظهر على التلفاز", view(tv).hints[0]?.kind === "topic");
    await act("drawFoul", { reason: "talk" });
    check("المخالفة تثبّت الخط الجاري", tv.states.some((x) => x.t === "draw" && x.m.k === "end") && view(tv).phase === "steal" && !view(tv).card.word);
    await send(drawer, begin);
    check("لا رسم بعد انتهاء الوقت", strokes(tv) === 1);
    await act("drawWrong");
    check("بعد انتهاء الدور تُكشف الكلمة", !!view(tv).card.word && view(tv).phase === "turnEnd");
    await act("undo");
    check("التراجع يعيد فرصة الخصم موقوفة", view(ref).phase === "paused" && view(ref).pausedFrom === "steal" && !view(tv).card.word);
    await act("drawWrong");
    await act("drawNextTurn");
    await act("drawStartTurn");
    check("الدور الجديد بورقة بيضاء", tv.states.filter((x) => x.t === "draw").at(-1).m.k === "reset" && view(ref).turn === 2);
  } finally {
    sockets.forEach((ws) => ws.close());
    server.kill();
  }
}

function drawChannelTests() {
  log("\n\x1b[36m▸ قناة الرسم المباشر\x1b[0m");
  const channel = createDrawChannel();
  const conn = () => ({
    open: true,
    got: [],
    send(text) { this.got.push(JSON.parse(text).m); },
    close() { this.open = false; },
  });
  const kinds = (c) => c.got.map((m) => m.k).join();
  const tv = conn();
  const artist = conn();
  channel.join(tv);
  channel.join(artist, true);
  channel.handle(artist, { k: "reset" });
  channel.handle(artist, { k: "begin", c: 4, w: 10, pts: [10, 10] });
  channel.handle(artist, { k: "pts", pts: [20, 20] });
  check("الرسم يصل المشاهد وهو يُرسم", kinds(tv) === "sync,reset,begin,pts", kinds(tv));
  const late = conn();
  channel.join(late);
  check("من يتصل متأخراً يستلم الرسمة والخط الجاري", late.got[0]?.k === "sync" && late.got[0].live?.pts.length === 4);
  check("المشاهد لا يرسم", channel.handle(tv, { k: "reset" }) === false && !kinds(late).includes("reset"));
  check("لا يعود للرسّام ما أرسله", kinds(artist) === "sync");
  channel.leave(artist);
  check("انقطاع الرسّام يثبّت ما رسمه", kinds(tv).endsWith("end") && channel.log.ops.length === 1 && !channel.log.live);
  const replacement = conn();
  const line = { k: "begin", c: 1, w: 10, pts: [10, 20] };
  channel.join(artist, true);
  channel.write(artist, line);
  channel.join(replacement, true);
  channel.write(replacement, line);
  channel.leave(replacement);
  check("بعد خروج البديل لا تعيد دفعة متأخرة القلم للاتصال الأقدم",
    !channel.write(artist, { k: "undo" }) && !channel.write(artist, line) && channel.log.ops.length === 3 && !channel.log.live);
  channel.join(artist, true);
  check("يمكن استئناف الرسم بعد مزامنة الورقة", artist.got.at(-1).ops.length === 3 && channel.write(artist, line));
  channel.leave(artist);
  channel.clear();
  check("يُقبل أول خط لرسام الدور التالي قبل الاشتراك", channel.write(late, line) && !channel.log.ops.length);
  channel.leave(late);
  const flood = conn();
  channel.join(flood, true);
  for (let i = 0; i < 1700 && flood.open; i++) channel.handle(flood, { k: "pts", pts: [1, 1] }, 20);
  check("من يغرق القناة يُفصل", !flood.open);
}

/** وضع الأونلاين: خادم مستقل — غرف معزولة، ولا سرّ يصل لغير صاحبه. */
async function onlineTests() {
  log("\n\x1b[36m— الأونلاين: الغرف والحماية —\x1b[0m");
  const port = Number(PORT) + 40;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.execPath,
    [fileURLToPath(new URL("../server/index.js", import.meta.url)), "--online", "--port", String(port), "--no-save", "--no-port-file"],
    { stdio: "ignore", env: { ...process.env, ADMIN_PASSWORD: "test-admin-pass" } },
  );
  const sockets = [];
  const open = async (room, hello) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?room=${room}`);
    ws.states = [];
    ws.onmessage = (e) => ws.states.push(JSON.parse(e.data));
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    sockets.push(ws);
    ws.send(JSON.stringify({ t: "hello", room, ...hello }));
    if (hello.role === "referee") ws.send(JSON.stringify({ t: "chooseMode", mode: "referee" }));
    await sleep(200);
    return ws;
  };
  const send = async (ws, msg) => { ws.send(JSON.stringify(msg)); await sleep(150); };
  const act = (ws, type, payload = {}) => send(ws, { t: "action", action: { type, payload } });

  try {
    for (let i = 0; i < 40; i++) {
      try { await fetch(`${base}/api/health`); break; } catch { await sleep(200); }
    }
    const create = async () => (await fetch(`${base}/api/rooms`, { method: "POST" })).json();
    const one = await create();
    const two = await create();
    check("إنشاء غرفتين برمزين مختلفين", one.ok && two.ok && one.room !== two.room && /^\d{5}$/.test(one.room));
    check("رمز غرفة غير موجود → 404", (await fetch(`${base}/api/rooms/00000`)).status === 404);
    const none = await open("main", { role: "screen" });
    check("لا غرفة مشتركة «main» أونلاين", lastOf(none, "noroom") && !lastOf(none, "state"));

    const host = await open(one.room, { role: "screen", hostKey: one.hostKey });
    const watcher = await open(one.room, { role: "screen" });
    const code = lastOf(host, "state").pairing.code;
    check("رمز الحكم يظهر لشاشة المنشئ وحدها", /^\d{6}$/.test(code) && !lastOf(watcher, "state").pairing.code);
    const thief = await open(one.room, { role: "screen", hostKey: two.hostKey });
    check("مفتاح غرفة أخرى لا يكشف الرمز", !lastOf(thief, "state").pairing.code);

    const intruder = await open(one.room, { role: "referee", pairCode: "000000x" });
    await act(intruder, "setGame", { game: "taboo" });
    check("حكم برمز خاطئ لا يتحكّم", lastOf(host, "state").state.game !== "taboo");
    const turncoat = await open(one.room, { role: "screen" });
    await send(turncoat, { t: "hello", role: "referee", room: one.room, pairCode: "111111x" });
    await act(turncoat, "setGame", { game: "taboo" });
    check("التحوّل من شاشة إلى حكم لا يرث التحقّق", lastOf(host, "state").state.game !== "taboo");

    const ref = await open(one.room, { role: "referee", pairCode: code });
    const ref2 = await open(two.room, { role: "referee", hostKey: two.hostKey });
    check("الحكم يدخل بالرمز، والمنشئ يدخل بمفتاحه", lastOf(ref, "state") && lastOf(ref2, "state"));
    await act(ref, "setGame", { game: "huroof" });
    const cellId = Object.keys(lastOf(ref, "state").state.cells)[0];
    await act(ref, "select", { cellId });
    const question = lastOf(ref, "state").state.current.question;
    const hidden = lastOf(host, "state").state.current.question;
    check("الحكم يرى الجواب", Boolean(question?.answer), question?.letter);
    check("الشاشة لا تستلم الجواب ولا السؤال قبل كشفهما", hidden && !hidden.answer && !hidden.text);
    const api = await (await fetch(`${base}/api/state?room=${one.room}`)).json();
    check("‏/api/state لا يكشف الجواب ولا الرمز", !api.state.current.question?.answer && !api.pairing.code);
    check("غرفتان معاً بلا تداخل", lastOf(ref2, "state").state.current.cellId === null);

    const player = await open(one.room, { role: "player", playerId: "playerAAAA", playerKey: "secret-a" });
    await send(player, { t: "join", name: "سامي", team: "a" });
    const fake = await open(one.room, { role: "player", playerId: "playerAAAA", playerKey: "wrong" });
    check("لا يُنتحل لاعب بمعرّفه", !lastOf(fake, "state"));
    await create();
    const health = await (await fetch(`${base}/api/health`)).json();
    check("‏/api/health يعدّ الغرف التي فيها متصلون", health.rooms === 3 && health.active === 2, `${health.active}/${health.rooms}`);

    check("ملف حالة اللعبة والأسئلة لا يُقدَّمان",
      (await fetch(`${base}/data/state.json`)).status === 404 && (await fetch(`${base}/data/questions.json`)).status === 404);
    const auth = (pass) => ({ headers: { Authorization: `Basic ${Buffer.from(`admin:${pass}`).toString("base64")}` } });
    const exportUrl = `${base}/api/presets/get?id=x`;
    check("محتوى المجموعات يحتاج كلمة سر", (await fetch(exportUrl)).status === 401 && (await fetch(exportUrl, auth("no"))).status === 401);
    check("الحذف بلا كلمة سر مرفوض", (await fetch(`${base}/api/taboo/delete`, { method: "POST", body: "{}" })).status === 401);
    check("حفظ كلمات خربشة يحتاج كلمة سر", (await fetch(`${base}/api/draw/save`, { method: "POST", body: "{}" })).status === 401);
    check("كلمة السر الصحيحة تفتح الإدارة", (await fetch(`${base}/api/ghareeb/get?id=x`, auth("test-admin-pass"))).status === 200);
    check("قائمة المجموعات للحكم بلا كلمة سر", (await fetch(`${base}/api/presets?room=${one.room}`)).status === 200);
    const net = await (await fetch(`${base}/api/network`)).json();
    check("لا عناوين شبكة محلية أونلاين", net.online === true && net.addresses.length === 0);

    log("\n\x1b[36m— «الجواب المخادع» عبر الخادم —\x1b[0m");
    const second = await open(one.room, { role: "player", playerId: "playerBBBB", playerKey: "secret-b" });
    await send(second, { t: "join", name: "ليلى", team: "b" });
    const fib = (ws) => lastOf(ws, "state").state.fib;
    await act(ref, "setGame", { game: "fib" });
    await act(ref, "fibSettings", { doubleChance: 0 });
    await act(ref, "fibStart", { question: { text: "مدسوس", answer: "x" } });
    // تحميل البنك الأول قد يستغرق أكثر من مهلة إرسال الأمر على جهاز مشغول.
    await Promise.all([ref, host, player, second].map(ws => waitState(ws, st => st.fib.phase === "write" && st.fib.question)));
    const q = fib(ref).question;
    check("السؤال يختاره الخادم لا العميل", fib(ref).phase === "write" && q.text !== "مدسوس" && Boolean(q.answer), q.text);
    check("الشاشة والجوال بلا جواب أثناء الكتابة", [host, player].every((ws) => fib(ws).question.text === q.text && !fib(ws).question.answer && !fib(ws).question.fakes));
    await send(player, { t: "fibSubmit", text: q.answer });
    check("من كتب الصحيح يُخبَر وحده", fib(player).myFound === true && fib(second).myFound === false && !Object.keys(fib(host).found).length);
    check("رد الصيغة الصحيحة خاص بالكاتب", fib(player).myRejected === q.answer && [host, second].every(ws => !fib(ws).myRejected && !Object.keys(fib(ws).rejected).length));
    await send(player, { t: "fibSubmit", text: "كذبة أولى" });
    check("التسليم يمحو تنبيه الرفض ويبقي معرفة الحل", !fib(player).myRejected && fib(player).myFound);
    check("جواب غيره لا يراه إلا صاحبه والحكم", fib(player).myText === "كذبة أولى" && !JSON.stringify(fib(second)).includes("كذبة أولى") && !JSON.stringify(fib(host)).includes("كذبة أولى") && JSON.stringify(fib(ref)).includes("كذبة أولى"));
    await send(second, { t: "fibSubmit", text: "كذبة ثانية" });
    await sleep(3400);
    check("بعد تقديم الجميع ينتقل وحده للاختيار", fib(host).phase === "vote" && fib(host).options.length >= 5, fib(host).phase);
    check("الخيارات بلا كاتب ولا نوع قبل الكشف", [host, player].every((ws) => fib(ws).options.every((o) => !o.kind && !o.authors) && !fib(ws).question.answer));
    const lie = fib(host).options.find((o) => o.text === "كذبة أولى");
    const truth = fib(ref).options.find((o) => o.kind === "right");
    await send(second, { t: "fibVote", optionId: lie.id });
    check("اختيار غيرك مخفيّ", !Object.keys(fib(host).votes).length && fib(host).voted.length === 1 && fib(second).myVote === lie.id && fib(player).myVote === "");
    await send(player, { t: "fibVote", optionId: truth.id });
    await sleep(3400);
    check("الكشف يظهر الصحيح والكتّاب والنقاط", fib(host).phase === "reveal" && fib(host).question.answer === q.answer && fib(host).gains.playerAAAA === 2, JSON.stringify(fib(host).gains));
    const anon = await (await fetch(`${base}/api/state?room=${one.room}`)).json();
    check("‏/api/state لا يكشف مجموعات الأسئلة المستعملة", !anon.state.fib.used.length);
    check("أسئلة اللعبة تحتاج كلمة سر", (await fetch(`${base}/api/fib/get?id=x`)).status === 401);
  } finally {
    sockets.forEach((ws) => ws.close());
    server.kill();
  }
}

async function main() {
  unitTests();
  fibUnitTests();
  drawUnitTests();
  drawGameUnitTests();
  drawChannelTests();
  await drawServerTests();
  await onlineTests();
  log("\n\x1b[35m▸ اختبار حروف مع حسين\x1b[0m\n");

  // --- الصفحات والملفات الثابتة ---
  // قواعد نظام التصميم (DESIGN.md): لا إيموجي، لا ألوان/خطوط مكتوبة، لا مكوّنات خارج المكتبة
  log("\x1b[36m▸ نظام التصميم\x1b[0m");
  {
    const run = (script, args = []) =>
      spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { encoding: "utf8" });
    const ds = run("./check-ds.mjs");
    check("قواعد نظام التصميم: لا مخالفات خارج الشاشات القديمة", ds.status === 0, (ds.stdout || "").trim().split("\n").slice(-3).join(" | "));
    const th = run("./gen-ds-theme.mjs", ["--check"]);
    check("ألوان ds.css تطابق محرّك الثيم (shared/ds-theme.js)", th.status === 0, (th.stdout + th.stderr).trim());
  }

  log("\x1b[36m▸ الصفحات\x1b[0m");
  for (const [path, needle] of [
    ["/", "<html"],
    ["/screen", "<html"],
    ["/referee", "<html"],
    ["/fib-questions", "<html"],
    ["/js/phone-fib.js", "fibSubmit"],
    ["/buzzer?team=a", "buzzer"],
    ["/buzzer?team=b", "buzzer"],
    ["/css/ds.css", "--team"],
    ["/js/buzzer.js", "Transport"],
    ["/js/qr.js", "getBuzzerUrls"],
    ["/js/phone-draw.js", "drawGuess"],
    ["/js/screen-draw.js", "createDrawFeed"],
    ["/js/referee-draw.js", "drawNextTurn"],
    ["/draw-words", "initWordPacks"],
  ]) {
    let ok = false;
    let status = 0;
    try {
      const res = await fetch(BASE + path);
      status = res.status;
      const body = await res.text();
      ok = res.ok && body.includes(needle);
    } catch {
      ok = false;
    }
    check(`تقديم ${path}`, ok, ok ? "" : `status=${status}`);
  }

  // --- معلومات الشبكة (تُبنى عليها رموز QR) ---
  log("\x1b[36m▸ معلومات الشبكة\x1b[0m");
  {
    const info = await (await fetch(BASE + "/api/network")).json();
    check("/api/network يعيد المنفذ الفعلي للخادم", info.port === Number(PORT),
      `أعاد ${info.port} والمتوقع ${PORT}`);
    check("/api/network يعيد عناوين الشبكة", Array.isArray(info.addresses));
    check("/api/network يعيد اسم المضيف", typeof info.host === "string" && info.host.length > 0);
    const qrUrl = `http://127.0.0.1:${info.port}/buzzer?room=main&team=a`;
    let qrStatus = 0;
    try { qrStatus = (await fetch(qrUrl)).status; } catch { /* ignore */ }
    check("الرابط المُرمَّز في QR يفتح بنجاح (لا 404)", qrStatus === 200, `${qrUrl} → ${qrStatus}`);
  }

  // --- الاتصال ---
  const screen = await connect("screen");
  const pairCode = (await waitState(screen)).pairing.code;
  {
    // شاشة من غير كمبيوتر المشغِّل (رابط الإنترنت، أو صفحة موقع آخر) لا ترى رمز الحكم
    const from = async (headers) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=main`, { headers });
      ws.states = [];
      ws.onmessage = (e) => ws.states.push(JSON.parse(e.data));
      await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
      ws.send(JSON.stringify({ t: "hello", role: "screen", room: "main" }));
      await waitState(ws);
      ws.close();
      return lastOf(ws, "state").pairing;
    };
    const tunnel = await from({ "cf-connecting-ip": "203.0.113.9" });
    check("شاشة رابط الإنترنت مشاهدة بلا رمز الحكم", tunnel.spectator === true && !tunnel.code);
    const foreign = await from({ origin: "https://example.com" });
    check("صفحة موقع آخر لا تحصل على رمز الحكم", !foreign.code);
    const own = await from({ origin: `http://127.0.0.1:${PORT}` });
    check("شاشة كمبيوتر المشغِّل ترى رمز الحكم", own.code === pairCode);
    check("الرابط القصير /tv يفتح الشاشة", (await fetch(`${BASE}/tv`)).ok);
  }
  const ref = await connect("referee", "main", pairCode);
  await waitState(ref, st => st.session.mode === "referee");

  async function resetBoard(ws) {
    const rev = lastOf(ws, "state").state.rev;
    ws.send(JSON.stringify({ t: "action", action: { type: "reset" } }));
    await Promise.all([ws, screen].map(client => waitState(client, st => st.rev > rev)));
  }

  // جولة نظيفة (الخادم قد يكون مستخدماً من تشغيل سابق)
  await resetBoard(ref);

  check("الشاشة استلمت لقطة الحالة", last(screen).t === "state");
  check("الحكم استلم لقطة الحالة", last(ref).t === "state");
  check("عدد الوصلات (شاشة + حكم)", last(ref).peers.screen >= 1 && last(ref).peers.referee >= 1,
    `screen=${last(ref).peers.screen} referee=${last(ref).peers.referee}`);

  // --- التحقق من بيانات اللوحة ---
  const board = last(ref).board;
  check("اللوحة فيها 25 خلية", board.cells.length === 25);
  check("الحواف معرّفة", !!board.edges.top && !!board.edges.left);
  check("الفريق أ: أعلى وأسفل", JSON.stringify(board.teams.a.goals) === '[["top"],["bottom"]]');
  check("الفريق ب: يمين ويسار", JSON.stringify(board.teams.b.goals) === '[["left"],["right"]]');

  // --- خلط الحروف: عشوائي في كل جولة ---
  const ALPHA = "abcdefghijklmnopqrstuvwxy";
  const makeCells = () => ALPHA.split("").map((letter, i) => ({ id: `c${i}`, letter }));
  const fakeBoard = { cells: makeCells() };
  const shuffled = shuffleBoardLetters(fakeBoard);

  check("الخلط يحافظ على 25 خلية", shuffled.cells.length === 25);
  check("الخلط يحافظ على نفس المعرّفات والترتيب",
    shuffled.cells.every((c, i) => c.id === fakeBoard.cells[i].id));
  check("الخلط يحافظ على مجموعة الحروف نفسها",
    [...shuffled.cells].map((c) => c.letter).sort().join("") ===
      [...fakeBoard.cells].map((c) => c.letter).sort().join(""));
  check("الخلط لا يعدّل اللوحة الأصلية",
    fakeBoard.cells.map((c) => c.letter).join("") === ALPHA);

  let differs = 0;
  for (let i = 0; i < 20; i++) {
    if (shuffleBoardLetters(fakeBoard).cells.map((c) => c.letter).join("") !== ALPHA) differs++;
  }
  check("الخلط يعطي ترتيباً مختلفاً عن الأصل", differs >= 18, `${differs}/20`);

  // ترتيب حروف الغرفة يتغيّر مع كل «إعادة الجولة»
  // (اللوحة تعرض الحروف من الحالة state.cells، لا من board.cells الثابتة)
  const orderFrom = (msg) => msg.board.cells.map((c) => msg.state.cells[c.id]?.letter ?? "").join("");
  const liveOrder = orderFrom(last(ref));
  await resetBoard(ref);
  const liveOrder2 = orderFrom(last(ref));
  check("لوحة الشاشة مبنية من الحالة (25 حرفاً)", liveOrder.length === 25 && liveOrder2.length === 25);
  check("إعادة الجولة تخلط الحروف من جديد", liveOrder !== liveOrder2);

  // كل جولة تُسحب ٢٥ حرفاً بالقرعة من الـ٢٨ في مواقع جديدة
  const samePositions = board.cells.every((c) => last(ref).state.cells[c.id].letter === c.letter);
  check("لوحة الجولة ليست نسخة حرفية من قالب اللوحة (سحب عشوائي)", !samePositions,
    board.cells.map((c) => last(ref).state.cells[c.id].letter).join(""));

  // الدوران: مع عدّة جولات يجب أن تظهر حروف كانت خارج الشبكة في جولة سابقة
  const seenLetters = new Set(board.cells.map((c) => last(ref).state.cells[c.id].letter));
  for (let round = 0; round < 4; round++) {
    await resetBoard(ref);
    for (const c of board.cells) seenLetters.add(last(ref).state.cells[c.id].letter);
  }
  check("الحروف تدور بين الجولات (تظهر حروف كانت مستبعدة)", seenLetters.size > 25,
    `ظهر ${seenLetters.size} حرفاً مختلفاً في ٥ جولات`);

  // --- الحروف الأساسية فقط، وبلا تكرار في الشبكة ---
  const GRID_BASE = [..."ابتثجحخدذرزسشصضطظعغفقكلمنهوي"];
  const gridLetters = board.cells.map((c) => last(ref).state.cells[c.id].letter);
  const nonBase = gridLetters.filter((l) => !GRID_BASE.includes(l));
  check("كل حروف الشبكة من الحروف الأساسية (٢٨ حرفاً)", nonBase.length === 0,
    nonBase.length ? "وجدنا: " + nonBase.join(" ") : `مثال: ${gridLetters.join("")}`);
  check("لا يوجد حرف مكرّر في الشبكة", new Set(gridLetters).size === gridLetters.length,
    `${new Set(gridLetters).size} حرفاً مختلفاً في ${gridLetters.length} خلية`);
  check("كل خلية لها حرف", gridLetters.every((l) => !!l));

  // تطبيع لوحة قديمة فيها ؤ/أ/ى/ة/ئ وتكرار
  const legacyBoard = {
    cells: [
      { id: "x1", letter: "ؤ" },
      { id: "x2", letter: "أ" },
      { id: "x3", letter: "ى" },
      { id: "x4", letter: "ة" },
      { id: "x5", letter: "ئ" },
      { id: "x6", letter: "ب" },
      { id: "x7", letter: "ب" },
      { id: "x8", letter: "ب" },
      { id: "x9", letter: "ي" },
      { id: "x10", letter: "و" },
    ],
  };
  const fixed = normalizeBoardLetters(legacyBoard);
  check("التطبيع يحافظ على عدد الخلايا والمعرّفات",
    fixed.cells.length === 10 && fixed.cells.every((c, i) => c.id === legacyBoard.cells[i].id));
  check("التطبيع يحوّل ؤ ← و / أ ← ا / ى ← ي / ة ← ه",
    fixed.cells[0].letter === "و" && fixed.cells[1].letter === "ا" &&
      fixed.cells[2].letter === "ي" && fixed.cells[3].letter === "ه",
    fixed.cells.map((c) => c.letter).join(""));
  check("التكرار بعد التطبيع يُستبدل بحرف أساسي حرّ (ئ ← ي مكرّر)",
    fixed.cells[4].letter !== "ي" && GRID_BASE.includes(fixed.cells[4].letter) &&
      fixed.cells[5].letter === "ب" && fixed.cells[8].letter !== "ي",
    fixed.cells.map((c) => c.letter).join(""));
  check("التطبيع يجعل كل حروف اللوحة أساسية",
    fixed.cells.every((c) => GRID_BASE.includes(c.letter)), fixed.cells.map((c) => c.letter).join(""));
  check("التطبيع يزيل التكرار تماماً",
    new Set(fixed.cells.map((c) => c.letter)).size === fixed.cells.length,
    fixed.cells.map((c) => c.letter).join(""));
  check("التطبيع لا يعدّل اللوحة الأصلية",
    legacyBoard.cells.map((c) => c.letter).join("") === "ؤأىةئبببيو");

  // توزيع الحروف العشوائي: ٢٥ حرفاً بالقرعة من الـ٢٨، بلا تكرار، والحروف المستبعدة تتغيّر
  const beforeLetters = board.cells.map((c) => c.letter).join("");
  const seeded = (seed) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const drawA = randomBoardLetters(board, seeded(7));
  const drawB = randomBoardLetters(board, seeded(99));
  const lettersOf = (b) => new Set(b.cells.map((c) => c.letter));
  check("السحب العشوائي يعطي ٢٥ حرفاً أساسياً بلا تكرار",
    drawA.cells.length === 25 &&
      new Set(drawA.cells.map((c) => c.letter)).size === 25 &&
      drawA.cells.every((c) => GRID_BASE.includes(c.letter)),
    drawA.cells.map((c) => c.letter).join(""));
  check("كل جولة تستبعد ٣ حروف فقط من الـ٢٨",
    GRID_BASE.filter((l) => !lettersOf(drawA).has(l)).length === 3,
    "المستبعد: " + GRID_BASE.filter((l) => !lettersOf(drawA).has(l)).join(" "));
  check("السحب يحافظ على معرّفات الخلايا ولا يعدّل لوحة المصدر",
    drawA.cells.every((c, i) => c.id === board.cells[i].id) &&
      board.cells.map((c) => c.letter).join("") === beforeLetters);
  check("سحبتان مختلفتان تُستبعد فيهما حروف مختلفة",
    GRID_BASE.filter((l) => !lettersOf(drawA).has(l)).join("") !==
      GRID_BASE.filter((l) => !lettersOf(drawB).has(l)).join(""),
    `${GRID_BASE.filter((l) => !lettersOf(drawA).has(l)).join("")} | ${GRID_BASE.filter((l) => !lettersOf(drawB).has(l)).join("")}`);

  // تغيير حرف من الحكم: يُردّ دائماً إلى الحرف الأساسي
  const targetCell = board.cells.find((c) => last(ref).state.cells[c.id].letter === "ص")?.id || "r1c2";
  ref.send(JSON.stringify({ t: "action", action: { type: "setLetter", payload: { cellId: targetCell, letter: "ؤ" } } }));
  await sleep(250);
  check("تغيير حرف إلى «ؤ» يُحسب «و»", last(ref).state.cells[targetCell].letter === "و",
    `أصبح ${last(ref).state.cells[targetCell].letter}`);
  await resetBoard(ref);
  check("بعد إعادة الجولة تعود الحروف أساسية وبلا تكرار", (() => {
    const g = board.cells.map((c) => last(ref).state.cells[c.id].letter);
    return g.every((l) => GRID_BASE.includes(l)) && new Set(g).size === g.length;
  })());

  // --- الشاشة لا تستطيع الإرسال أوامر ---
  const before = last(ref).state.rev;
  screen.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: "r0c0", team: "a" } } }));
  await sleep(250);
  check("الشاشة لا تستطيع تعديل الحالة", last(ref).state.rev === before,
    `rev ${before} → ${last(ref).state.rev}`);

  // --- اختيار خلية ---
  ref.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r2c2" } } }));
  await sleep(250);
  let st = last(ref).state;
  check("تم اختيار الخلية r2c2", st.current.cellId === "r2c2");
  check("السؤال جاهز للحكم", !!st.current.question, st.current.question?.question?.answer);
  check("السؤال لم يظهر بعد على الشاشة", st.current.revealed === false);
  check("السؤال يطابق حرف الخلية", st.current.question?.letter === st.cells.r2c2.letter,
    `${st.current.question?.letter} / ${st.cells.r2c2.letter}`);
  check("الشاشة رأت نفس الخلية بلا سؤال ولا جواب",
    last(screen).state.current.question?.letter === st.current.question?.letter &&
      !last(screen).state.current.question?.answer && !last(screen).state.current.question?.text);

  // --- إظهار السؤال ---
  ref.send(JSON.stringify({ t: "action", action: { type: "reveal" } }));
  await sleep(250);
  check("السؤال ظاهر الآن", last(ref).state.current.revealed === true);
  check("الشركة صارت مرئية على الشاشة أيضاً", last(screen).state.current.revealed === true);

  // --- تغيير السؤال ---
  const firstAnswer = last(ref).state.current.question.answer;
  ref.send(JSON.stringify({ t: "action", action: { type: "newQuestion" } }));
  await sleep(250);
  const secondAnswer = last(ref).state.current.question.answer;
  check("سؤال مختلف لنفس الحرف", firstAnswer !== secondAnswer, `${firstAnswer} → ${secondAnswer}`);
  check("الحرف لم يتغيّر", last(ref).state.current.cellId === "r2c2");
  check("السؤال أُخفي مجدداً", last(ref).state.current.revealed === false);

  // ---award ---
  ref.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: "r2c2", team: "a" } } }));
  await sleep(250);
  st = last(ref).state;
  check("الخلية صارت ملكاً للفريق أ", st.cells.r2c2.owner === "a");
  check("نقاط الفريق أ = 1", st.teams.a.score === 1);
  check("الشاشة يرى نفس الملكية", last(screen).state.cells.r2c2.owner === "a");

  // --- award لنفس الفريق لا يضاعف النقاط ---
  ref.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: "r2c2", team: "a" } } }));
  await sleep(250);
  check("تكرار النقاط لا يضاعفها", last(ref).state.teams.a.score === 1);

  // --- نقل الملكية ---
  ref.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: "r2c2", team: "b" } } }));
  await sleep(250);
  st = last(ref).state;
  check("نقل الخلية للفريق ب", st.cells.r2c2.owner === "b");
  check("النقاط انتقلت (أ=0، ب=1)", st.teams.a.score === 0 && st.teams.b.score === 1,
    `أ=${st.teams.a.score} ب=${st.teams.b.score}`);

  // --- إزالة ---
  ref.send(JSON.stringify({ t: "action", action: { type: "unclaim", payload: { cellId: "r2c2" } } }));
  await sleep(250);
  st = last(ref).state;
  check("الإزالة تعيد الخلية للحرة", st.cells.r2c2.owner === null);
  check("النقاط عادت لصفر", st.teams.b.score === 0);

  // --- المؤقّت ---
  ref.send(JSON.stringify({ t: "action", action: { type: "setTurn", payload: { turn: "a" } } }));
  ref.send(JSON.stringify({ t: "action", action: { type: "startTimer", payload: { seconds: 3 } } }));
  await sleep(250);
  st = last(ref).state;
  check("المؤقّت يعمل", st.current.timer.running === true && st.current.timer.total === 3);
  check("الوقت المتبقي محسوب", st.current.timer.endsAt > Date.now());
  await sleep(3200);
  check("المؤقّت توقّف تلقائياً بعد انتهائه", last(ref).state.current.timer.running === false,
    `phase=${last(ref).state.phase}`);

  // --- ربط طرفي الفريق أ (أعلى وأسفل) = الفوز ---
  // العمود r2c2 فوق r1c2 فوق r0c2 (أعلى) وبجوار r3c2 ثم r4c2 (أسفل)
  const chain = ["r0c2", "r1c2", "r2c2", "r3c2", "r4c2"];
  for (const id of chain) {
    ref.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: id, team: "a" } } }));
  }
  await sleep(400);
  st = last(ref).state;
  check("الفريق أ ربط الأعلى بالأسفل", st.winner === "a", `winner=${st.winner}`);
  check("الشاشة ترى الفوز", last(screen).state.winner === "a");
  check("لعبة انتهت", st.phase === "over");

  // --- إعادة الجولة ---
  await resetBoard(ref);
  st = last(ref).state;
  check("الجولة الجديدة تفرّغ اللوحة", Object.values(st.cells).every((c) => c.owner === null));
  check("النقاط صفر", st.teams.a.score === 0 && st.teams.b.score === 0);
  check("لا يوجد فائز", st.winner === null);

  // --- ربط طرفي الفريق ب (يمين ويسار) = الفوز ---
  const row2 = ["r2c0", "r2c1", "r2c2", "r2c3", "r2c4"];
  for (const id of row2) {
    ref.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: id, team: "b" } } }));
  }
  await sleep(400);
  check("الفريق ب ربط اليمين باليسار", last(ref).state.winner === "b");

  // --- إعادة الاتصال ---
  ref.close();
  await sleep(400);
  const ref2 = await connect("referee", "main", pairCode);
  await waitState(ref2, st => st.session.mode === "referee");
  check("الحكم استعاد الحالة بعد إعادة الاتصال", ref2.states.length >= 1 && last(ref2).t === "state");
  check("الحالة المستعادة مطابقة", last(ref2).state.winner === "b");

  /* ---------------- أجراس الجوال (buzzers) ---------------- */
  log("\n\x1b[36m▸ أجراس اللاعبين\x1b[0m");

  await resetBoard(ref2);

  const buzzA = await connect("buzzer", "main", "", { team: "a" });
  const buzzB = await connect("buzzer", "main", "", { team: "b" });
  await sleep(250);

  check("الحكم يرى جرسي الفريقين متّصلين",
    last(ref2).peers.buzzerA >= 1 && last(ref2).peers.buzzerB >= 1,
    `a=${last(ref2).peers.buzzerA} b=${last(ref2).peers.buzzerB}`);

  check("الأجراس مفعّلة افتراضياً (تجربة تلقائية)", last(ref2).state.current.buzz.enabled === true);
  check("مؤقّت الضاغط الأول الافتراضي 3 ثوانٍ",
    last(ref2).state.current.buzz.seconds === 3, String(last(ref2).state.current.buzz.seconds));
  check("مؤقّت اللاعب الثاني الافتراضي 10 ثوانٍ",
    last(ref2).state.current.buzz.otherSeconds === 10, String(last(ref2).state.current.buzz.otherSeconds));

  // إيقاف الأجراس يدوياً ثم الضغط → مرفوضة
  ref2.send(JSON.stringify({
    t: "action",
    action: { type: "buzzConfig", payload: { enabled: false } },
  }));
  await sleep(200);
  check("يمكن إيقاف الأجراس يدوياً", last(ref2).state.current.buzz.enabled === false);
  buzzA.send(JSON.stringify({ t: "buzz" }));
  await sleep(200);
  check("الضغط والأجراس متوقفة يُرفض",
    lastOf(buzzA, "buzzed")?.ok === false && lastOf(buzzA, "buzzed")?.reason === "disabled",
    lastOf(buzzA, "buzzed")?.reason);
  check("لا فائز من ضغطة مرفوضة", last(ref2).state.current.buzz.winner === null);

  // تفعيل الأجراس + ضبط مؤقّتي اللاعبين
  ref2.send(JSON.stringify({
    t: "action",
    action: { type: "buzzConfig", payload: { enabled: true, autoArm: true, seconds: 5, otherSeconds: 5 } },
  }));
  await sleep(200);
  st = last(ref2).state;
  check("تم تفعيل الأجراس", st.current.buzz.enabled === true && st.current.buzz.autoArm === true);
  check("مدة مؤقّت الجرس = 5", st.current.buzz.seconds === 5, String(st.current.buzz.seconds));
  check("مدة مؤقّت اللاعب الثاني = 5", st.current.buzz.otherSeconds === 5, String(st.current.buzz.otherSeconds));

  // اختيار خلية + كشف السؤال → تُفتح الأجراس تلقائياً
  const roundBefore = last(ref2).state.current.round;
  ref2.send(JSON.stringify({
    t: "action",
    action: { type: "select", payload: { cellId: "r1c1", question: { letter: "أ", text: "سؤال تجريبي", answer: "الجواب" } } },
  }));
  await sleep(200);
  st = last(ref2).state;
  check("اختيار خلية يغلق الأجراس", st.current.buzz.open === false);
  check("اختيار خلية يزيد عدّاد الجولة (تصفير تلقائي)",
    st.current.round > roundBefore, `${roundBefore} → ${st.current.round}`);
  check("اختيار خلية يصفّر المؤقّت والدور والنقطة",
    st.current.timer.running === false && st.current.turn === null && st.current.verdict === null);

  ref2.send(JSON.stringify({ t: "action", action: { type: "reveal" } }));
  await sleep(200);
  st = last(ref2).state;
  check("كشف السؤال يفتح الأجراس تلقائياً", st.current.buzz.open === true);
  check("لا يصل نص الإجابة إلى جوال اللاعب",
    last(buzzA).state.current.question?.answer === undefined,
    JSON.stringify(last(buzzA).state.current.question));
  check("نص السؤال يصل إلى جوال اللاعب",
    last(buzzA).state.current.question?.text === last(ref2).state.current.question?.text);
  check("الحكم يرى الإجابة كاملة",
    typeof last(ref2).state.current.question?.answer === "string" &&
      last(ref2).state.current.question.answer.length > 0);

  // ضغطتان في الوقت نفسه → أول ضغطة فقط
  buzzA.send(JSON.stringify({ t: "buzz" }));
  buzzB.send(JSON.stringify({ t: "buzz" }));
  await sleep(350);
  st = last(ref2).state;
  const buzzWinner = st.current.buzz.winner;
  const buzzLoser = buzzWinner === "a" ? "b" : "a";
  const buzzWinWs = buzzWinner === "a" ? buzzA : buzzB;
  const buzzLoseWs = buzzWinner === "a" ? buzzB : buzzA;
  check("أول ضغطة تُثبّت فائزاً", buzzWinner === "a" || buzzWinner === "b", `winner=${buzzWinner}`);
  check("الفائز استلم تأكيد ok", lastOf(buzzWinWs, "buzzed")?.ok === true);
  check("الخاسر استلم رفضاً (taken)",
    lastOf(buzzLoseWs, "buzzed")?.ok === false && lastOf(buzzLoseWs, "buzzed")?.reason === "taken",
    lastOf(buzzLoseWs, "buzzed")?.reason);
  check("الأجراس أُغلقت بعد الفوز", st.current.buzz.open === false);
  check("الدور انتقل للفائز", st.current.turn === buzzWinner, `turn=${st.current.turn}`);
  check("المؤقّت انطلق تلقائياً بمدّة الجرس",
    st.current.timer.running === true && st.current.timer.total === 5,
    `${st.current.timer.running}/${st.current.timer.total}`);
  check("المؤقّت مؤقّت إجابة (answer) في الجولة ١",
    st.current.timer.stage === "answer" && st.current.buzz.stage === 1,
    `${st.current.timer.stage}/${st.current.buzz.stage}`);
  check("الشاشة ترى فائز الجرس", last(screen).state.current.buzz.winner === buzzWinner);
  check("الحكم يرى المؤقّت يعمل", last(ref2).state.current.timer.running === true);

  // ضغطات إضافية تُتجاهل
  const atBefore = st.current.buzz.at;
  buzzA.send(JSON.stringify({ t: "buzz" }));
  buzzB.send(JSON.stringify({ t: "buzz" }));
  await sleep(250);
  check("الضغطات اللاحقة لا تغيّر الفائز",
    last(ref2).state.current.buzz.winner === buzzWinner &&
    last(ref2).state.current.buzz.at === atBefore);

  // انتهاء وقت أول ضاغط → الجولة ٢: دور الفريق الآخر (يجيبون بصوت عالٍ) لمدة otherSeconds
  ref2.send(JSON.stringify({ t: "action", action: { type: "timerEnd" } }));
  await sleep(250);
  st = last(ref2).state;
  check("انتهاء وقت أول ضاغط يبدأ دور الفريق الآخر (الجولة ٢)",
    st.current.buzz.stage === 2 && st.current.buzz.phase === "team" &&
    st.current.buzz.allowed === buzzLoser && st.current.turn === buzzLoser,
    `stage=${st.current.buzz.stage} phase=${st.current.buzz.phase} allowed=${st.current.buzz.allowed}`);
  check("مؤقّت الجولة ٢ يعمل بمدة otherSeconds",
    st.current.timer.stage === "team" && st.current.timer.running === true && st.current.timer.total === 5,
    `${st.current.timer.stage}/${st.current.timer.running}/${st.current.timer.total}`);
  check("أول ضاغط سُجّل «انتهى الوقت» في التاريخ",
    st.current.buzz.history[0]?.team === buzzWinner && st.current.buzz.history[0]?.result === "timeout");
  check("الشاشة ترى دور الفريق الآخر", last(screen).state.current.turn === buzzLoser);

  // لا أجراس في الجولة ٢ (الفريق يجيب بصوت عالٍ)
  buzzLoseWs.send(JSON.stringify({ t: "buzz" }));
  await sleep(200);
  check("الأجراس لا تعمل في الجولة ٢",
    last(ref2).state.current.buzz.phase === "team" && lastOf(buzzLoseWs, "buzzed")?.ok === false);

  // ❌ لا يُنهي الجولة ٢ مبكراً
  ref2.send(JSON.stringify({ t: "action", action: { type: "buzzWrong" } }));
  await sleep(200);
  check("❌ لا يُنهي دور الفريق الآخر مبكراً", last(ref2).state.current.buzz.phase === "team");

  // انتهى وقت الفريق الآخر → الجولة ٣ مفتوحة للجميع بلا وقت
  ref2.send(JSON.stringify({ t: "action", action: { type: "timerEnd" } }));
  await sleep(250);
  st = last(ref2).state;
  check("انتهاء الجولة ٢ يفتح الجولة ٣ للجميع بلا وقت",
    st.current.buzz.stage === 3 && st.current.buzz.phase === "all" && st.current.timer.running === false,
    `stage=${st.current.buzz.stage} phase=${st.current.buzz.phase} timer=${st.current.timer.running}`);

  // إعلان النقطة يُسجّل verdict (يُظهر الاحتفال على جوال الفائز)
  ref2.send(JSON.stringify({ t: "action", action: { type: "award", payload: { cellId: "r1c1", team: buzzWinner } } }));
  await sleep(250);
  st = last(ref2).state;
  check("إعلان النقطة يسجّل verdict للفريق الصحيح",
    st.current.verdict?.team === buzzWinner, JSON.stringify(st.current.verdict));
  check("الشاشة ترى النقطة المُعلنة", last(screen).state.current.verdict?.team === buzzWinner);

  // منح النقطة يكشف الجواب على الشاشة تلقائياً (ليعرف الجميع الجواب الصحيح)
  check("منح النقطة يكشف السؤال والجواب على الشاشة",
    st.current.revealed === true && st.current.answerRevealed === true,
    `${st.current.revealed}/${st.current.answerRevealed}`);
  check("منح النقطة يوقف المؤقّت ويغلق الأجراس",
    st.current.timer.running === false && st.current.buzz.open === false);
  const bzAfterAward = last(buzzA).state.current.question;
  check("جوال اللاعب يرى الجواب بعد كشفه على الشاشة",
    !!bzAfterAward?.answer && bzAfterAward.answer === st.current.question.answer,
    JSON.stringify(bzAfterAward));

  // «لم يُجب أحد»: يكشف الجواب بلا نقطة لأحد، وتبقى الخلية حرّة
  {
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r2c2" } } }));
    await sleep(250);
    const bzQ = last(buzzA).state.current.question;
    check("جوال اللاعب لا يرى الجواب قبل كشفه", bzQ && bzQ.answer === undefined, JSON.stringify(bzQ));
    const before = last(ref2).state;
    const scoreSum = before.teams.a.score + before.teams.b.score;
    ref2.send(JSON.stringify({ t: "action", action: { type: "noPoint", payload: { cellId: "r2c2" } } }));
    await sleep(250);
    const s2 = last(ref2).state;
    check("«لم يُجب أحد» يكشف الجواب على الشاشة",
      s2.current.revealed === true && s2.current.answerRevealed === true);
    check("«لم يُجب أحد» يسجّل missed ولا يسجّل نقطة",
      s2.current.missed?.cellId === "r2c2" && s2.current.verdict === null &&
      s2.teams.a.score + s2.teams.b.score === scoreSum);
    check("«لم يُجب أحد» يُبقي الخلية حرّة ويلغي تحديدها",
      s2.cells.r2c2.owner === null && s2.current.cellId === null);
    check("جوال اللاعب يرى الجواب بعد «لم يُجب أحد»", !!last(buzzA).state.current.question?.answer);
  }

  // نظام اللاعبين: QR واحد، اسم + فريق، الجولات الثلاث، ✅/❌، التراجع
  {
    let pageOk = false;
    try {
      const r = await fetch(BASE + "/play");
      pageOk = r.ok && (await r.text()).includes("joinView");
    } catch {}
    check("صفحة اللاعبين /play تعمل وفيها شاشة الانضمام", pageOk);

    // نوقف أجراس الفرق القديمة حتى لا تدخل في حساب «من متصل»
    buzzA.close();
    buzzB.close();
    const p1 = await connect("player", "main", "", { playerId: "testP1xx" });
    const p2 = await connect("player", "main", "", { playerId: "testP2xx" });
    const p3 = await connect("player", "main", "", { playerId: "testP3xx" });
    await sleep(200);
    p1.send(JSON.stringify({ t: "join", name: "أحمد", team: "a" }));
    p2.send(JSON.stringify({ t: "join", name: "سارة", team: "a" }));
    p3.send(JSON.stringify({ t: "join", name: "أحمد", team: "b" }));
    await sleep(300);
    let s3 = last(ref2).state;
    check("ثلاثة لاعبين انضمّوا بأسمائهم وفرقهم",
      s3.players.testP1xx?.team === "a" && s3.players.testP2xx?.team === "a" && s3.players.testP3xx?.team === "b");
    check("الاسم المكرّر يُميَّز تلقائياً", s3.players.testP3xx?.name === "أحمد 2", s3.players.testP3xx?.name);
    check("الحكم يرى اللاعبين المتصلين",
      ["testP1xx", "testP2xx", "testP3xx"].every((id) => (last(ref2).peers?.players || []).includes(id)));

    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzConfig", payload: { enabled: true, autoArm: true, seconds: 5, otherSeconds: 8 } } }));
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r0c0" } } }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "reveal" } }));
    await sleep(250);
    check("جوال اللاعب لا يرى الجواب قبل كشفه", last(p1).state.current.question && last(p1).state.current.question.answer === undefined);
    check("كشف السؤال يفتح الجولة ١ للجميع",
      last(ref2).state.current.buzz.stage === 1 && last(ref2).state.current.buzz.phase === "open");

    p3.send(JSON.stringify({ t: "buzz" }));
    await sleep(250);
    s3 = last(ref2).state;
    check("أول ضاغط يجيب ويظهر اسمه", s3.current.buzz.player?.id === "testP3xx" && s3.current.buzz.player?.name === "أحمد 2");
    check("أسرع ضغطة تُسجَّل للاعب", s3.players.testP3xx.buzzes === 1 && s3.players.testP3xx.fastest != null);

    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzWrong" } }));
    await sleep(250);
    s3 = last(ref2).state;
    check("❌ خطأ في الجولة ١ يبدأ دور الفريق الآخر",
      s3.current.buzz.stage === 2 && s3.current.buzz.phase === "team" && s3.current.buzz.allowed === "a");

    p2.send(JSON.stringify({ t: "buzz" }));
    await sleep(200);
    check("لا أجراس في الجولة ٢", lastOf(p2, "buzzed")?.ok === false);

    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzCorrect" } }));
    await sleep(250);
    s3 = last(ref2).state;
    check("✅ في الجولة ٢: الخلية للفريق صاحب الدور بلا نقطة لاعب",
      s3.cells.r0c0.owner === "a" && s3.current.verdict?.playerId === null &&
      s3.players.testP1xx.score === 0 && s3.players.testP2xx.score === 0);
    check("✅ صح يكشف الجواب على الشاشة", s3.current.answerRevealed === true);

    // الجولة ١ صح → نقطة للاعب نفسه
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r0c1" } } }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "reveal" } }));
    await sleep(200);
    p1.send(JSON.stringify({ t: "buzz" }));
    await sleep(250);
    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzCorrect" } }));
    await sleep(250);
    s3 = last(ref2).state;
    check("✅ في الجولة ١: الخلية للفريق ونقطة للاعب الذي ضغط",
      s3.cells.r0c1.owner === "a" && s3.players.testP1xx.score === 1 && s3.current.verdict?.playerId === "testP1xx");

    // الجولة ٣: الحكم يختار الفريق
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r0c2" } } }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "reveal" } }));
    await sleep(200);
    p1.send(JSON.stringify({ t: "buzz" }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzWrong" } }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "timerEnd" } }));
    await sleep(200);
    check("الجولة ٣ مفتوحة للجميع", last(ref2).state.current.buzz.phase === "all");
    ref2.send(JSON.stringify({ t: "action", action: { type: "buzzCorrect", payload: { team: "b" } } }));
    await sleep(250);
    s3 = last(ref2).state;
    check("✅ في الجولة ٣: الحكم يختار الفريق بلا نقطة لاعب",
      s3.cells.r0c2.owner === "b" && s3.players.testP3xx.score === 0 && s3.current.verdict?.team === "b");

    // تراجع عن آخر قرار
    ref2.send(JSON.stringify({ t: "action", action: { type: "undo" } }));
    await sleep(250);
    s3 = last(ref2).state;
    check("التراجع يعيد الخلية حرّة", s3.cells.r0c2.owner === null, String(s3.cells.r0c2.owner));
    check("التراجع يُبقي اللاعبين المسجّلين", !!s3.players.testP1xx && !!s3.players.testP3xx);

    // الحكم ينقل لاعباً ويخرج آخر
    ref2.send(JSON.stringify({ t: "action", action: { type: "playerSetTeam", payload: { id: "testP1xx", team: "b" } } }));
    ref2.send(JSON.stringify({ t: "action", action: { type: "playerRemove", payload: { id: "testP3xx" } } }));
    await sleep(300);
    s3 = last(ref2).state;
    check("الحكم ينقل لاعباً للفريق الآخر", s3.players.testP1xx?.team === "b");
    check("الحكم يخرج لاعباً", !s3.players.testP3xx);
    check("جوال اللاعب المُخرج يُبلَّغ", p3.states.some((m) => m.t === "kicked"));

    // 🔀 خلط الحروف الحرّة لا يمسّ النقاط
    const before = last(ref2).state;
    ref2.send(JSON.stringify({ t: "action", action: { type: "shuffle" } }));
    await sleep(250);
    const after = last(ref2).state;
    const ownedSame = Object.values(before.cells).filter((c) => c.owner).every((c) => after.cells[c.id].letter === c.letter && after.cells[c.id].owner === c.owner);
    check("🔀 الخلط يُبقي الخلايا المملوكة والنقاط",
      ownedSame && after.teams.a.score === before.teams.a.score && after.teams.b.score === before.teams.b.score);
    check("🔀 الخلط لا يكرّر الحروف", new Set(Object.values(after.cells).map((c) => c.letter)).size === Object.keys(after.cells).length);

    p1.close(); p2.close(); p3.close();
    await sleep(150);
  }

  // ================= السهرة: قائمة الألعاب + «الكلمة الممنوعة» =================
  {
    log("\x1b[36m▸ قائمة الألعاب والكلمة الممنوعة\x1b[0m");
    {
      const hdr = parseTaboo("الكلمة\tممنوع١\tممنوع٢\nمطار\tطائرة\tسفر\tحقيبة");
      check("سطر عناوين حقيقي (أول سطر وبالصيغة) يُتجاهل", hdr.cards.length === 1 && hdr.cards[0].word === "مطار");
      const real = parseTaboo("كلمة\tأ\tب\tج\nثانية\tد\tهـ\tو");
      check("بطاقة كلمتها «كلمة» ليست سطر عناوين", real.cards.length === 2 && real.cards[0].word === "كلمة");
      const late = parseTaboo("مطار\tطائرة\tسفر\tحقيبة\nالكلمة\tممنوع١\tممنوع٢");
      check("«الكلمة» ليست أول سطر → بطاقة عادية", late.cards.length === 2);
    }
    const packsRes = await (await fetch(BASE + "/api/taboo/packs")).json();
    const totalCards = (packsRes.packs || []).reduce((n, p) => n + p.total, 0);
    check("مواضيع الكلمة الممنوعة: ١٠ مواضيع على الأقل", (packsRes.packs || []).length >= 10, String(packsRes.packs?.length));
    check("٥٠٠ بطاقة على الأقل", totalCards >= 500, String(totalCards));
    check("كل موضوع فيه ٥٠ بطاقة على الأقل", (packsRes.packs || []).every((p) => p.total >= 50));
    let pageOk = false;
    try {
      const r = await fetch(BASE + "/taboo-packs");
      pageOk = r.ok && (await r.text()).includes("الكلمة الممنوعة");
    } catch {}
    check("صفحة إدارة المواضيع /taboo-packs تعمل", pageOk);

    const send = (type, payload = {}) => ref2.send(JSON.stringify({ t: "action", action: { type, payload } }));
    const st = () => last(ref2).state;

    // لاعبان في كل فريق
    const pa1 = await connect("player", "main", "", { playerId: "tabooA1x" });
    const pa2 = await connect("player", "main", "", { playerId: "tabooA2x" });
    const pb1 = await connect("player", "main", "", { playerId: "tabooB1x" });
    const pb2 = await connect("player", "main", "", { playerId: "tabooB2x" });
    await sleep(200);
    pa1.send(JSON.stringify({ t: "join", name: "عمر", team: "a" }));
    pa2.send(JSON.stringify({ t: "join", name: "هند", team: "a" }));
    pb1.send(JSON.stringify({ t: "join", name: "زياد", team: "b" }));
    pb2.send(JSON.stringify({ t: "join", name: "رنا", team: "b" }));
    await sleep(300);
    const phones = { tabooA1x: pa1, tabooA2x: pa2, tabooB1x: pb1, tabooB2x: pb2 };

    send("setGame", { game: null });
    await sleep(200);
    check("قائمة الألعاب: لا لعبة مختارة", st().game === null);
    check("نقاط السهرة موجودة", typeof st().night?.a === "number" && typeof st().night?.b === "number");
    const nightBefore = { ...st().night };

    // ثيم نظام التصميم: مفتاح ds صالح يُحفظ، وغير الصالح يُتجاهل
    check("الثيم الافتراضي ds = hussein", st().theme.ds === "hussein", String(st().theme.ds));
    send("setTheme", { ds: "ramadan" });
    await sleep(150);
    check("setTheme {ds:'ramadan'} يحفظ الثيم", st().theme.ds === "ramadan", String(st().theme.ds));
    send("setTheme", { ds: "bogus" });
    await sleep(150);
    check("setTheme {ds:'bogus'} يُتجاهل", st().theme.ds === "ramadan", String(st().theme.ds));
    send("setTheme", { ds: "hussein" });
    await sleep(150);

    send("tabooConfig", { target: 3, turnSeconds: 60 });
    send("setGame", { game: "taboo" });
    await sleep(250);
    check("اختيار «الكلمة الممنوعة» ينقل الجميع إليها", st().game === "taboo" && last(screen).state.game === "taboo" && last(pa1).state.game === "taboo");
    check("لعبة جديدة تبدأ بشاشة القوانين وقرعة الفريق البادئ",
      st().taboo.phase === "rules" && ["a", "b"].includes(st().taboo.startTeam), st().taboo.phase);
    check("لكل فريق تخطّيان", st().taboo.skips.a === 2 && st().taboo.skips.b === 2);

    send("tabooBegin");
    await sleep(250);
    let t = st().taboo;
    const T = t.turnTeam;
    const O = T === "a" ? "b" : "a";
    check("الدور الأول للفريق البادئ مع شارح من الفريق نفسه",
      t.phase === "ready" && T === t.startTeam && t.describer && st().players[t.describer.id]?.team === T);

    // الحكم يرى بطاقة الدور القادم قبل البدء، ولا يراها غيره
    const preview1 = last(ref2).state.taboo.card;
    check("الحكم يرى أول كلمة قبل بدء الدور", !!preview1?.word && preview1.forbidden?.length > 0);
    check("🔒 قبل الدور: الشاشة والجوالات لا تصلها البطاقة",
      !last(screen).state.taboo.card && Object.values(phones).every((ws) => !last(ws).state.taboo.card));
    send("tabooSwap");
    await sleep(250);
    const preview2 = last(ref2).state.taboo.card;
    check("الحكم يبدّل الكلمة قبل الدور", preview2?.word && preview2.word !== preview1.word, `${preview1.word} → ${preview2?.word}`);

    send("tabooStartTurn");
    await sleep(300);
    t = st().taboo;
    check("الدور يبدأ بالكلمة التي اختارها الحكم", t.card?.word === preview2.word);
    check("بدء الدور: بطاقة فيها كلمة وكلمات ممنوعة والعدّاد يعمل",
      t.phase === "turn" && !!t.card?.word && t.card.forbidden.length >= 3 && t.timer.running === true);

    // السرّية: كل جهاز يرى ما يحقّ له فقط
    const descId = t.describer.id;
    const mate = Object.keys(phones).find((id) => id !== descId && st().players[id].team === T);
    const rival = Object.keys(phones).find((id) => st().players[id].team === O);
    const cardOf = (ws) => last(ws).state.taboo.card || {};
    check("🔒 الشارح يرى الكلمة والممنوعة", cardOf(phones[descId]).word === t.card.word && cardOf(phones[descId]).forbidden?.length > 0);
    check("🔒 زميل الشارح لا يرى الكلمة ولا الممنوعة", !cardOf(phones[mate]).word && !cardOf(phones[mate]).forbidden);
    check("🔒 الفريق الآخر يرى الممنوعة فقط بلا الكلمة", !cardOf(phones[rival]).word && cardOf(phones[rival]).forbidden?.length > 0);
    check("🔒 التلفاز لا يرى الكلمة ولا الممنوعة", !cardOf(screen).word && !cardOf(screen).forbidden && !!cardOf(screen).topic);
    check("🔒 الحكم يرى كل شيء", last(ref2).state.taboo.card.word === t.card.word);

    send("setGame", { game: "huroof" });
    const paused = (await waitState(ref2, s => s.game === "huroof")).state.taboo;
    send("setGame", { game: "taboo" });
    await waitState(ref2, s => s.game === "taboo");
    check("التبديل يوقف دور الشارح على البطاقة نفسها", !paused.timer.running && paused.phase === "paused" && paused.timer.remaining > 0 && st().taboo.card.word === t.card.word);
    send("tabooResume");
    const resumed = await waitState(ref2, s => s.taboo.timer.running);
    check("الحكم يستأنف وقت الشارح المتبقي", Math.abs(resumed.state.taboo.timer.endsAt - resumed.serverTime - paused.timer.remaining) < 250);

    // ✅ صح → +1 وبطاقة جديدة
    const firstWord = t.card.word;
    send("tabooRight");
    await sleep(250);
    t = st().taboo;
    check("✅ صح: +1 وتظهر الكلمة التالية فوراً", t.score[T] === 1 && t.card?.word && t.card.word !== firstWord && t.phase === "turn");

    // ⏭ التخطّي من جوال الشارح فقط
    phones[mate].send(JSON.stringify({ t: "tabooSkip" }));
    await sleep(200);
    check("⏭ غير الشارح لا يستطيع التخطّي", st().taboo.skips[T] === 2);
    phones[descId].send(JSON.stringify({ t: "tabooSkip" }));
    await sleep(250);
    check("⏭ الشارح يتخطّى من جواله (بقي واحد)", st().taboo.skips[T] === 1);

    // تبديل مجاني من الحكم: كلمة جديدة ولا يُحسب على الفريق
    const beforePass = st().taboo.card.word;
    send("tabooPass");
    await sleep(250);
    check("التبديل المجاني يغيّر الكلمة ولا ينقص التخطّيات",
      st().taboo.card.word !== beforePass && st().taboo.skips[T] === 1 &&
      st().taboo.turnLog.some((l) => l.result === "pass" && l.word === beforePass));

    // 🚫 مخالفة → ‎-1 وينتهي الدور
    send("tabooFoul", { reason: "letter" });
    await sleep(250);
    t = st().taboo;
    check("🚫 مخالفة: ‎-1 وينتهي الدور فوراً مع السبب",
      t.score[T] === 0 && t.phase === "turnEnd" && t.foul?.reason === "letter");
    check("بعد انتهاء الدور تُكشف كلماته للجميع", last(screen).state.taboo.turnLog.length >= 3);

    // الدور التالي للفريق الآخر
    send("tabooNextTurn");
    await sleep(250);
    t = st().taboo;
    check("الدور التالي للفريق الآخر مع شارح منه", t.phase === "ready" && t.turnTeam === O && st().players[t.describer?.id]?.team === O);

    send("tabooStartTurn");
    await sleep(200);
    send("tabooFoul", { reason: "word" });
    await sleep(250);
    check("النتيجة لا تنزل تحت الصفر", st().taboo.score[O] === 0);

    // الوصول لحدّ الفوز
    send("tabooNextTurn");
    await sleep(200);
    send("tabooStartTurn");
    await sleep(200);
    for (let i = 0; i < 3; i++) {
      send("tabooRight");
      await sleep(150);
    }
    await sleep(200);
    t = st().taboo;
    check("أول فريق يصل حدّ الفوز يفوز", t.phase === "over" && t.winner === T && t.score[T] === 3);
    check("الفوز يضيف +1 لنقاط السهرة", st().night[T] === nightBefore[T] + 1);

    // التبديل بين الألعاب يحفظ الحالة
    send("setGame", { game: "huroof" });
    await sleep(200);
    send("setGame", { game: "taboo" });
    await sleep(200);
    check("التبديل بين الألعاب يحفظ حالة كل لعبة", st().taboo.phase === "over" && st().taboo.winner === T);

    send("tabooNew");
    await sleep(200);
    check("لعبة جديدة: النقاط صفر والتخطّيات تتجدّد ونقاط السهرة تبقى",
      st().taboo.score.a === 0 && st().taboo.score.b === 0 && st().taboo.skips[T] === 2 && st().night[T] === nightBefore[T] + 1);

    // ⏭ عدد التخطّيات يحدّده الحكم (٠–١٠ أو بلا حدّ)
    send("tabooConfig", { skipsPerGame: 5 });
    await sleep(150);
    check("⏭ الحكم يغيّر عدد التخطّيات إلى ٥", st().taboo.skipsPerGame === 5 && st().taboo.skips.a === 5 && st().taboo.skips.b === 5);
    send("tabooConfig", { skipsPerGame: -1 });
    await sleep(150);
    check("⏭ خيار «بلا حدّ»", st().taboo.skipsPerGame === -1 && st().taboo.skips.a === -1);
    send("tabooBegin");
    await sleep(200);
    send("tabooStartTurn");
    await sleep(200);
    const T2 = st().taboo.turnTeam;
    for (let i = 0; i < 4; i++) {
      send("tabooSkip");
      await sleep(120);
    }
    check("⏭ بلا حدّ: التخطّي يعمل مراراً", st().taboo.turnLog.filter((l) => l.result === "skip").length === 4 && st().taboo.phase === "turn");
    send("tabooConfig", { skipsPerGame: 6 });
    await sleep(150);
    check("⏭ تغيير العدد أثناء اللعبة يحتسب ما استُهلك", st().taboo.skips[T2] === 2 && st().taboo.skips[T2 === "a" ? "b" : "a"] === 6,
      JSON.stringify(st().taboo.skips));
    send("tabooConfig", { skipsPerGame: 2 });
    await sleep(150);
    check("⏭ لا يصبح المتبقّي سالباً", st().taboo.skips[T2] === 0);
    send("tabooConfig", { skipsPerGame: 2 });
    send("tabooNew");
    await sleep(200);

    send("setGame", { game: "huroof" });
    await sleep(200);
    pa1.close(); pa2.close(); pb1.close(); pb2.close();
    await sleep(150);
  }

  // ================= «الأسماء السرّية» =================
  {
    log("\x1b[36m▸ الأسماء السرّية\x1b[0m");
    const send = (type, payload = {}) => ref2.send(JSON.stringify({ t: "action", action: { type, payload } }));
    const st = () => last(ref2).state;
    const packs = (await (await fetch(BASE + "/api/codenames/packs")).json()).packs || [];
    check("مجموعات الأسماء السرّية: ٢٥ كلمة على الأقل", packs.reduce((n, p) => n + p.total, 0) >= 25);
    const page = await fetch(BASE + "/codenames-words");
    check("صفحة كلمات الأسماء السرّية تعمل", page.ok && (await page.text()).includes("الأسماء السرّية"));
    {
      const pool = loadCodenamesWords([]);
      check("بنك الأسماء السرّية: أكثر من ١٠٠٠ كلمة", pool.length >= 1000, pool.length);
      const parsed = parseCodenamesWords("# أيقونة: lock\nنسر\tطيور، سماء\tجوارح\nقمر\tسماء\n");
      check("الصيغة: كلمة وموضوعات وعائلة", parsed.entries[0].family === "جوارح" && parsed.entries[0].themes.join() === "طيور,سماء" && parsed.entries[1].themes.join() === "سماء");
      check("الحفظ يحفظ الموضوعات والعائلة", parseCodenamesWords(serializeCodenames({ entries: parsed.entries })).entries[0].family === "جوارح");
      const info = new Map(pool.map((e) => [e.word, e]));
      const seen = new Set();
      const words = [];
      let famOk = true;
      let linkedOk = true;
      for (let g = 0; g < 10; g++) {
        const d = dealCodenames([], { seen });
        words.push(...d.cards.map((k) => k.word));
        const fams = d.cards.map((k) => info.get(k.word).family).filter(Boolean);
        if (new Set(fams).size !== fams.length) famOk = false;
        const th = (kind) => new Set(d.cards.filter((k) => k.kind === kind).flatMap((k) => info.get(k.word).themes));
        const A = th("a");
        if (![...th("b")].some((t) => A.has(t))) linkedOk = false;
      }
      check("١٠ خرائط بلا كلمة مكررة", new Set(words).size === 250);
      check("لا كلمتان من عائلة واحدة في خريطة", famOk);
      check("المترابطة: موضوع مشترك بين الفريقين في كل خريطة", linkedOk);
      const pairsOf = (d, kind) => {
        const w = d.cards.filter((k) => k.kind === kind).map((k) => info.get(k.word).themes);
        let n = 0;
        for (let x = 0; x < w.length; x++) for (let y = x + 1; y < w.length; y++) if (w[x].some((t) => w[y].includes(t))) n++;
        return n;
      };
      let gapMax = 0;
      for (let i = 0; i < 30; i++) {
        const d = dealCodenames([]);
        gapMax = Math.max(gapMax, Math.abs(pairsOf(d, "a") - pairsOf(d, "b")));
      }
      check("العدل: الكلمات المتشابهة متقاربة بين الفريقين", gapMax <= 1, gapMax);
      const small = Array.from({ length: 30 }, (_, i) => ({ word: `ك${i}`, themes: [], family: "" }));
      const s2 = new Set();
      dealCodenames([], { seen: s2, load: () => small });
      const again = dealCodenames([], { seen: s2, load: () => small });
      check("إذا نفدت الكلمات تبدأ الدورة من جديد", again?.cards.length === 25);
      const plain = dealCodenames([], { linked: false });
      check("العشوائية تعطي خريطة كاملة", plain.cards.length === 25 && plain.cards.filter((k) => k.kind === "black").length === 1);
    }

    const ids = { cnA1xyz: "a", cnA2xyz: "a", cnB1xyz: "b", cnB2xyz: "b" };
    const ph = {};
    for (const id of Object.keys(ids)) ph[id] = await connect("player", "main", "", { playerId: id });
    await sleep(200);
    for (const [id, team] of Object.entries(ids)) ph[id].send(JSON.stringify({ t: "join", name: id, team }));
    await sleep(300);

    send("setGame", { game: "codenames" });
    send("codenamesConfig", { linked: false });
    await sleep(150);
    check("مفتاح «كلمات مترابطة» يُحفظ", last(ref2).state.codenames.linked === false);
    send("codenamesConfig", { clueMode: "typed", spySeconds: 60, packs: [], linked: true });
    send("codenamesNew");
    await sleep(250);
    check("لا خريطة قبل تعيين الجاسوسين", st().codenames.phase === "setup");
    send("codenamesSpy", { team: "a", spy: { id: "cnA1xyz" } });
    send("codenamesSpy", { team: "b", random: true });
    await sleep(250);
    check("الجاسوس يدوياً وبالقرعة", st().codenames.spies.a?.id === "cnA1xyz" && ["cnB1xyz", "cnB2xyz"].includes(st().codenames.spies.b?.id));
    send("codenamesSpy", { team: "b", spy: { id: "cnB1xyz" } });
    const night0 = { ...st().night };
    send("codenamesNew", { cards: [{ word: "x", kind: "black" }], startTeam: "a" });
    await sleep(300);
    const c = st().codenames;
    check("خريطة جديدة: ٢٥ بطاقة ومؤقّت الجاسوس", c.phase === "clue" && c.cards.length === 25 && c.timer.running);
    check("الخادم لا يقبل خريطة من المرسل", c.cards[0].word !== "x");
    const T = c.turnTeam;
    const spy = T === "a" ? "cnA1xyz" : "cnB1xyz";
    const guesser = T === "a" ? "cnA2xyz" : "cnB2xyz";
    const rivalSpy = T === "a" ? "cnB1xyz" : "cnA1xyz";
    const kindsOf = (ws) => last(ws).state.codenames.cards.filter((k) => k.kind).length;
    check("🔒 الشاشة لا ترى المفتاح", kindsOf(screen) === 0);
    check("🔒 لاعبو التخمين لا يرون المفتاح", kindsOf(ph.cnA2xyz) === 0 && kindsOf(ph.cnB2xyz) === 0);
    check("🔒 الجاسوسان والحكم يرون المفتاح", kindsOf(ph.cnA1xyz) === 25 && kindsOf(ph.cnB1xyz) === 25 && kindsOf(ref2) === 25);
    check("الفرق مقفلة أثناء اللعب", teamsLocked(st()));

    // قد تسحب القرعة «سماء» ضمن الشبكة، وعندئذ يجب رفضها حتى من الجاسوس الصحيح.
    const grid = new Set(c.cards.map(card => drawAnswerKey(card.word)));
    const clue = ["سماء", "غيمة", "أفق", "مجرة", "تلميحتجريبي"].find(word => !grid.has(drawAnswerKey(word)));
    ph[guesser].send(JSON.stringify({ t: "codenamesClue", word: clue, count: 2 }));
    ph[rivalSpy].send(JSON.stringify({ t: "codenamesClue", word: clue, count: 2 }));
    await sleep(250);
    check("التلميح لجاسوس الدور وحده", st().codenames.phase === "clue");
    ph[spy].send(JSON.stringify({ t: "codenamesClue", word: clue, count: 2 }));
    await sleep(250);
    check("الجاسوس يرسل التلميح من جواله", st().codenames.phase === "guess" && st().codenames.clue?.word === clue && !st().codenames.timer.running);

    const key = st().codenames.cards;
    const mine = key.map((k, i) => (k.kind === T ? i : -1)).filter((i) => i >= 0);
    const neutral = key.findIndex((k) => k.kind === "neutral");
    ph[spy].send(JSON.stringify({ t: "codenamesVote", i: mine[0] }));
    await sleep(200);
    check("الجاسوس لا يرشّح", !Object.keys(st().codenames.votes).length);
    ph[guesser].send(JSON.stringify({ t: "codenamesVote", i: mine[0] }));
    await sleep(200);
    check("الترشيح يصل التلفاز", last(screen).state.codenames.votes[guesser] === mine[0]);
    ph[guesser].send(JSON.stringify({ t: "codenamesConfirm", i: mine[0], n: st().codenames.reveals }));
    await sleep(250);
    const l1 = last(screen).state.codenames;
    check("كشف صحيح يظهر للجميع بنوعه", l1.cards[mine[0]].open && l1.cards[mine[0]].kind === T && l1.last?.ok === true);
    check("🔒 المكشوفة فقط تظهر على الشاشة", kindsOf(screen) === 1);
    ph[guesser].send(JSON.stringify({ t: "codenamesVote", i: neutral }));
    await sleep(200);
    ph[guesser].send(JSON.stringify({ t: "codenamesConfirm", i: neutral, n: st().codenames.reveals }));
    await sleep(250);
    check("المحايدة تنهي الدور وتُعلَّم خطأ", st().codenames.turnTeam !== T && st().codenames.phase === "clue" && st().codenames.last?.ok === false);
    const hist = last(screen).state.codenames.history;
    check("سجل الأدوار: التلميح وعدده والكلمات بألوانها للجميع", hist.length === 1 && hist[0].team === T && hist[0].word === clue && hist[0].count === 2 && hist[0].picks.length === 2 && hist[0].picks[0].kind === T && hist[0].picks[1].kind === "neutral", JSON.stringify(hist));

    send("undo");
    await sleep(250);
    check("تراجع يعيد البطاقة المحايدة", !st().codenames.cards[neutral].open && st().codenames.turnTeam === T && st().codenames.history[0].picks.length === 1);

    const black = st().codenames.cards.findIndex((k) => k.kind === "black");
    send("codenamesConfirm", { i: black });
    await sleep(250);
    const O = T === "a" ? "b" : "a";
    check("السوداء خسارة فورية ونقطة سهرة للخصم", st().codenames.winner === O && st().night[O] === night0[O] + 1);
    check("بعد النهاية يُكشف المفتاح للجميع", kindsOf(screen) === 25);

    send("codenamesReset");
    send("setGame", { game: "huroof" });
    await sleep(200);
    for (const ws of Object.values(ph)) ws.close();
    await sleep(150);
  }

  // ================= «كذبة ولا حقيقة؟» =================
  {
    log("\x1b[36m▸ كذبة ولا حقيقة؟\x1b[0m");
    {
      // وحدات: البنك والأيدي والمنطق
      const packs = listTruthPacks();
      const deck = buildTruthDeck([]);
      check("بنك المعلومات: ٣٠٠ معلومة فأكثر في ٨ أقسام", deck.length >= 300 && packs.length >= 8, `${deck.length}/${packs.length}`);
      check("أغلب المعلومات سهلة", deck.filter((x) => x.level === "easy").length > deck.length / 2 - 10);
      check("لا تنبيهات في ملفات البنك", packs.every((p) => !p.warnings), JSON.stringify(packs.filter((p) => p.warnings).map((p) => p.id)));
      check("كل معلومة لها سبب", deck.every((x) => x.why));
      check("لا معلومة مكرّرة بين الأقسام", new Set(deck.map((x) => x.text)).size === deck.length);
      const round = parseTruth(serializeTruth({ icon: "ball", items: [{ text: "س", truth: false, level: "hard", why: "ل" }] }));
      check("الحفظ والقراءة متطابقان", round.icon === "ball" && round.items[0].truth === false && round.items[0].level === "hard");
      const lv = truthLevels(30);
      check("الخليط ٦/٣/١ وأول خانتين سهلتان", lv.filter((x) => x === "easy").length === 18 && lv.filter((x) => x === "hard").length === 3 && lv[0] === "easy" && lv[1] === "easy", lv.join());
      const seen = new Set();
      const h = truthHands({ packs: [], level: "mix", seconds: 60, seen });
      const lvOf = new Map(deck.map((x) => [x.id, x.level]));
      check("يدان متساويتان بلا تكرار", h.queue.length === 30 && h.second.length === 30 && new Set([...h.queue, ...h.second].map((x) => x.id)).size === 60);
      check("المعلومة N عند الفريقين بالمستوى نفسه", h.queue.every((x, i) => lvOf.get(x.id) === lvOf.get(h.second[i].id)));
      for (const x of [...h.queue, ...h.second]) seen.add(x.id);
      const h2 = truthHands({ packs: [], level: "easy", seconds: 60, seen });
      check("المباراة التالية بمعلومات لم تُعرض", [...h2.queue, ...h2.second].every((x) => !h.queue.concat(h.second).some((y) => y.id === x.id)));
      check("مستوى «سهل» يعطي سهلاً فقط", [...h2.queue, ...h2.second].every((x) => x.level === "easy"));

      const st = { teams: { a: { name: "أ" }, b: { name: "ب" } }, players: { a1: { name: "أ", team: "a" }, b1: { name: "ب", team: "b" } }, truth: createTruth() };
      const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `معلومة ${i}`, truth: i % 2 === 0, why: "سبب", level: "easy" }));
      applyTruth(st, "truthStart", { queue: mk(3), second: mk(3).map((x) => ({ ...x, id: x.id + "b" })), now: 1000 });
      const t = () => st.truth;
      check("البداية: دور الفريق الأول", t().phase === "turn" && t().turn === "a" && t().played === 1);
      check("لاعب الفريق الآخر لا يجيب", !applyTruth(st, "truthAnswer", { playerId: "b1", pick: true, n: t().n, now: 1100 }) && t().score.a === 0);
      check("رقم معلومة قديم يُرفض", !applyTruth(st, "truthAnswer", { playerId: "a1", pick: true, n: t().n - 1, now: 1100 }));
      applyTruth(st, "truthAnswer", { playerId: "a1", pick: true, n: t().n, now: 1200 });
      check("صح = +1 والسبب محفوظ", t().score.a === 1 && t().last.kind === "right" && t().last.why === "سبب");
      applyTruth(st, "truthAnswer", { playerId: "a1", pick: true, n: t().n, now: 1300 });
      check("خطأ = −1", t().score.a === 0 && t().last.kind === "wrong");
      applyTruth(st, "truthAnswer", { playerId: "a1", pick: false, n: t().n, now: 1400 });
      applyTruth(st, "truthAnswer", { playerId: "a1", pick: false, n: t().n, now: 1400 });
      check("نفاد اليد ينهي الدور", t().phase === "handoff", t().phase);
      applyTruth(st, "truthNext", { now: 2000 });
      check("الفريق الثاني بمعلومات يده", t().turn === "b" && t().item.id === "q0b");
      applyTruth(st, "truthAnswer", { playerId: "b1", pick: false, n: t().n, now: 2100 });
      check("النقاط لا تنزل تحت الصفر", t().score.b === 0 && t().last.kind === "wrong" && t().last.delta === 0);
      check("الجواب بعد الوقت مرفوض", !applyTruth(st, "truthAnswer", { playerId: "b1", pick: true, n: t().n, now: 2000 + 61000 }));
      applyTruth(st, "truthTick", { now: 2000 + 61000 });
      check("انتهاء الوقت ينهي المباراة (تعادل 0/0)", t().phase === "end" && t().winner === null, JSON.stringify(t().score));
      check("التعديل اليدوي لا ينزل تحت الصفر", !applyTruth(st, "truthAdjust", { team: "b", delta: -1 }) && t().score.b === 0);
      applyTruth(st, "truthAdjust", { team: "b", delta: 1 });
      check("التعديل بعد النهاية يعيد الفائز", t().winner === "b");
    }

    const send = (type, payload = {}) => ref2.send(JSON.stringify({ t: "action", action: { type, payload } }));
    const st = () => last(ref2).state;
    const ids = { trA1xyz: "a", trB1xyz: "b" };
    const ph = {};
    for (const id of Object.keys(ids)) ph[id] = await connect("player", "main", "", { playerId: id });
    await sleep(200);
    for (const [id, team] of Object.entries(ids)) ph[id].send(JSON.stringify({ t: "join", name: id, team }));
    await sleep(300);
    const night0 = { ...st().night };
    send("setGame", { game: "truth" });
    send("truthConfig", { seconds: 30, level: "mix", packs: [] });
    await sleep(200);
    send("truthStart", { queue: [{ text: "غش", truth: true }], second: [{ text: "غش", truth: true }] });
    await sleep(300);
    let t = st().truth;
    check("بدأت اللعبة بيدين من الخادم", t.phase === "turn" && t.total >= 12 && t.item && t.item.text !== "غش", `${t.total}`);
    const scr = lastOf(screen, "state").state.truth;
    const phs = lastOf(ph.trA1xyz, "state").state.truth;
    check("🔒 الشاشة والجوال لا يريان الجواب ولا اليد", scr.item && scr.item.truth === undefined && !scr.item.why && !scr.queue.length && !phs.second.length && phs.item.truth === undefined);
    check("🔒 الحكم يرى الجواب", typeof t.item.truth === "boolean");
    const ans = (id, pick) => ph[id].send(JSON.stringify({ t: "truthAnswer", pick, n: st().truth.n }));
    ans("trB1xyz", true);
    await sleep(300);
    check("جوال الفريق الآخر مرفوض", st().truth.score.a === 0 && st().truth.played === 1);
    ans("trA1xyz", t.item.truth);
    await sleep(300);
    check("جواب صحيح من الجوال = +1", st().truth.score.a === 1 && st().truth.played === 2);
    check("الشاشة ترى الحكم وسببه بعد الجواب", lastOf(screen, "state").state.truth.last?.why);
    send("undo");
    await sleep(300);
    check("التراجع يعيد المعلومة والنقطة موقوفة", st().truth.score.a === 0 && st().truth.played === 1 && !!st().truth.pausedAt);
    send("truthResume");
    await sleep(200);
    t = st().truth;
    ph.trA1xyz.send(JSON.stringify({ t: "truthAnswer", pick: !t.item.truth, n: t.n }));
    await sleep(300);
    check("جواب خاطئ من صفر يبقى صفراً", st().truth.score.a === 0 && st().truth.last.kind === "wrong");
    const packs = await (await fetch(BASE + "/api/truth/packs")).json();
    check("واجهة الأقسام تعمل", packs.ok && packs.packs.length >= 8);
    const page = await fetch(BASE + "/truth-statements");
    check("صفحة المعلومات تُخدم", page.ok);
    send("truthReset");
    send("setGame", { game: "huroof" });
    await sleep(200);
    check("الخروج بلا نقطة سهرة", st().night.a === night0.a && st().night.b === night0.b);
    for (const ws of Object.values(ph)) ws.close();
    await sleep(150);
  }

  // ================= ألعاب الصور =================
  {
    log("\x1b[36m▸ ألعاب الصور\x1b[0m");
    const send = (type, payload = {}) => ref2.send(JSON.stringify({ t: "action", action: { type, payload } }));
    const st = () => last(ref2).state;
    {
      // وحدات: البنك والأقسام
      const all = photoPacks("blur");
      const general = all.filter((p) => p.audience === "general");
      const enth = all.filter((p) => p.audience === "enthusiast");
      check("بنك الصور: أكثر من ٨٠٠ جواب", photoAnswers().length >= 800, photoAnswers().length);
      check("الحزم بالمجموعتين في قائمة واحدة", general.length > 0 && enth.length > 0 && all.every((p) => p.id.startsWith(`${p.audience}|`)));
      check("كل قسم ظاهر فيه الحد الأدنى من الصور (داخل المجموعة نفسها)", all.every((p) => p.mixed || p.count >= PHOTO_PACK_MIN), JSON.stringify(all.map((p) => [p.id, p.count])));
      check("لا جواب يضيع بين الأقسام", general.reduce((n, p) => n + p.count, 0) === photoPool("blur", []).length);
      const art = photoPool("blur", []).filter((a) => a.category === "لوحات مشهورة").length;
      check("الأقسام الصغيرة تظهر مستقلة (لوحات مشهورة)", general.some((p) => p.name === "لوحات مشهورة" && p.count === art) && art > 0);
      check("حزمة محفوظة لم تعد موجودة تُتجاهل (يرجع للافتراضي)", photoPool("blur", ["general|family:شخصيات حقيقية"]).length === photoPool("blur", []).length);
      const mixed = photoPool("blur", [general[0].id, enth[0].id]);
      const both = new Set([...general[0].ids, ...enth[0].ids]);
      check("خلط حزمة عادية ومتمرسة: كل أجوبتهما بلا تكرار", mixed.length === both.size && mixed.every((a) => both.has(a.id)));
      const sel = photoSelection("blur", [enth[0].id]);
      const someId = enth[0].ids[0];
      check("حزمة متمرسة تعطي لقطات متمرسة فقط", photoAnswers().find((a) => a.id === someId).variants.filter((v) => v.audience === "enthusiast").some((v) => photoPick(someId, sel.get(someId), new Map())?.src === `/photos/${v.file}`));
      check("الاختيار القديم (بلا مجموعة) ما زال يعمل", photoPool("blur", [general[0].id.split("|")[1]]).length === general[0].count);
      const files = photoAnswers().flatMap((a) => a.variants.map((v) => v.file));
      check("كل الصور موجودة مضغوطة", files.every((f) => fs.existsSync(path.join(PHOTOS_IMAGES, f))));
      const seen = new Set();
      const q1 = photoQueue("rapid", [], { seen });
      check("سمّيها: يدان متساويتان بلا تكرار", q1.queue.length === q1.second.length && new Set([...q1.queue, ...q1.second]).size === q1.queue.length * 2);
      const lv = new Map(photoAnswers().map((a) => [a.id, a.difficulty]));
      const same = q1.queue.filter((id, i) => lv.get(id) === lv.get(q1.second[i])).length;
      check("سمّيها: الصورة N عند الفريقين بالصعوبة نفسها (تقريباً)", same >= q1.queue.length - 1, `${same}/${q1.queue.length}`);
      const s3 = new Set();
      const h1 = photoQueue("rapid", [], { seen: s3 });
      for (const id of [...h1.queue.slice(0, 20), ...h1.second.slice(0, 20)]) s3.add(id);
      const h2 = photoQueue("rapid", [], { seen: s3 });
      const shown1 = new Set([...h1.queue.slice(0, 20), ...h1.second.slice(0, 20)]);
      check("سمّيها: المباراة التالية تبدأ بصور لم تُعرض", [...h2.queue.slice(0, 20), ...h2.second.slice(0, 20)].every((id) => !shown1.has(id)));
      check("سمّيها: ترتيب مختلف بين مباراتين", h1.queue.slice(0, 10).join() !== photoQueue("rapid", [], { seen: new Set() }).queue.slice(0, 10).join());
      const q2 = photoQueue("blur", [], { rounds: 5, seen: new Set(q1.queue) });
      check("الطابور يقدّم ما لم يُعرض في السهرة", q2.queue.length === 5 && q2.queue.every((id) => !q1.queue.includes(id)));
      const t = photoTiles(0, 4, [15, 0, 3]);
      check("قطعة قطعة: القطعة الأهم أولاً", t[0] === 0 && t.length === 3 && new Set(t).size === 3);
    }

    const ids = { phA1xyz: "a", phB1xyz: "b" };
    const ph = {};
    for (const id of Object.keys(ids)) ph[id] = await connect("player", "main", "", { playerId: id });
    await sleep(200);
    for (const [id, team] of Object.entries(ids)) ph[id].send(JSON.stringify({ t: "join", name: id, team }));
    await sleep(300);
    const ring = (id) => ph[id].send(JSON.stringify({ t: "photosRing" }));

    // «مين شافها أول؟»
    send("setGame", { game: "photoBlur" });
    send("photosConfig", { mode: "blur", rounds: 2, answer: 3, penalty: 2, blur: 5, final: 3, poolSize: 999 });
    await sleep(200);
    const night0 = { ...st().night };
    send("photosStart", { mode: "blur", queue: ["x"], photo: { id: "x", answer: "غش", src: "/x" } });
    await sleep(300);
    let g = st().photos.blur;
    check("بدأت «مين شافها أول؟» بصورتين من الخادم", g.phase === "reveal" && g.total === 2 && g.photo?.src?.startsWith("/photos/") && g.photo.answer !== "غش");
    const img = await fetch(BASE + g.photo.src);
    const mime = { ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" }[path.extname(g.photo.src).toLowerCase()];
    check("الصورة تُخدم من /photos/", img.ok && !!mime && img.headers.get("content-type")?.split(";")[0] === mime, g.photo.src);
    check("🔒 الشاشة والجوال لا يريان الجواب قبل الكشف", !lastOf(screen, "state").state.photos.blur.photo.answer && !lastOf(ph.phA1xyz, "state").state.photos.blur.photo.answer && !lastOf(screen, "state").state.photos.blur.queue.length);
    check("🔒 الحكم يرى الجواب", !!g.photo.answer);
    check("الفرق مقفلة أثناء اللعب", teamsLocked(st()));
    ring("phA1xyz");
    ring("phB1xyz");
    await sleep(250);
    g = st().photos.blur;
    check("أول جرس يُقبل وحده", g.phase === "answer" && g.buzz?.id === "phA1xyz");
    send("photosWrong", { mode: "blur", n: g.n });
    await sleep(200);
    g = st().photos.blur;
    check("الخطأ يقفل جرس الفريق ويستأنف الكشف", g.phase === "reveal" && g.locks.a > Date.now() && !g.buzz);
    ring("phA1xyz");
    await sleep(300);
    check("الفريق المقفول لا يضغط", st().photos.blur.phase === "reveal");
    send("undo");
    await sleep(200);
    check("تراجع يعيد الإجابة للاعب موقوفة (يقرّر الحكم بلا عجلة)", st().photos.blur.phase === "answer" && st().photos.blur.buzz?.id === "phA1xyz" && st().photos.blur.pausedAt > 0);
    send("photosResume", { mode: "blur" });
    await sleep(3300);
    g = st().photos.blur;
    check("انتهاء مهلة الإجابة يقفل الفريق (الخادم)", g.phase === "reveal" && g.last?.kind === "timeout" && g.locks.a > 0);
    ring("phB1xyz");
    await sleep(250);
    g = st().photos.blur;
    send("photosRight", { mode: "blur", n: g.n });
    send("photosRight", { mode: "blur", n: g.n }); // ضغطة مكررة
    await sleep(250);
    g = st().photos.blur;
    check("صح: نقطة واحدة والجواب يظهر للجميع", g.phase === "result" && g.score.b === 1 && lastOf(screen, "state").state.photos.blur.photo.answer === g.photo.answer);
    send("photosNext", { mode: "blur", n: g.n });
    await sleep(250);
    g = st().photos.blur;
    check("الصورة التالية", g.phase === "reveal" && g.played === 2);
    send("photosPause", { mode: "blur" });
    await sleep(200);
    check("إيقاف مؤقت يمنع الجرس", (ring("phA1xyz"), await sleep(250), st().photos.blur.phase === "reveal" && !!st().photos.blur.pausedAt));
    send("photosResume", { mode: "blur" });
    await sleep(8300); // ٥ ث تغبيش + ٣ ث فرصة أخيرة
    g = st().photos.blur;
    check("اكتمال الصورة بلا جرس يكشفها بلا نقطة", g.phase === "result" && g.last?.kind === "none" && g.score.a === 0);
    send("photosNext", { mode: "blur", n: g.n });
    await sleep(250);
    g = st().photos.blur;
    check("آخر صورة: الفائز ونقطة سهرة", g.phase === "end" && g.winner === "b" && st().night.b === night0.b + 1);
    send("photosAdjust", { mode: "blur", team: "a", delta: 1 });
    send("photosAdjust", { mode: "blur", team: "a", delta: 1 });
    await sleep(250);
    g = st().photos.blur;
    check("تعديل الحكم بعد النهاية يقلب الفائز ونقطة السهرة", g.score.a === 2 && g.winner === "a" && st().night.a === night0.a + 1 && st().night.b === night0.b);
    send("photosAdjust", { mode: "blur", team: "a", delta: -1 });
    send("photosAdjust", { mode: "blur", team: "a", delta: -1 });
    send("photosAdjust", { mode: "blur", team: "a", delta: -1 }); // لا تنزل تحت الصفر
    await sleep(250);
    g = st().photos.blur;
    check("وإعادته ترجع النتيجة كما كانت", g.score.a === 0 && g.winner === "b" && st().night.a === night0.a && st().night.b === night0.b + 1);
    send("nightAdjust", { team: "a", delta: 1 });
    await sleep(150);
    check("تصحيح يدوي لنقاط السهرة", st().night.a === night0.a + 1);
    send("undo");
    await sleep(150);
    check("والتراجع عنه", st().night.a === night0.a);

    // «قطعة قطعة»
    send("setGame", { game: "photoPieces" });
    send("photosConfig", { mode: "pieces", rounds: 1, grid: 3, poolSize: 999 });
    await sleep(150);
    send("photosStart", { mode: "pieces" });
    await sleep(250);
    g = st().photos.pieces;
    check("قطعة قطعة: ٩ قطع والأولى قطعة التركيز", g.phase === "reveal" && g.tiles.length === 9 && g.tiles[0] === photoTiles(g.photo.focus, 3, [])[0]);
    check("blur متوقفة في الخلفية", !!st().photos.blur.pausedAt === false && st().photos.blur.phase === "end");
    send("photosReveal", { mode: "pieces", n: g.n });
    await sleep(200);
    send("photosNext", { mode: "pieces", n: st().photos.pieces.n });
    await sleep(200);
    check("تعادل بلا نقطة سهرة", st().photos.pieces.phase === "end" && st().photos.pieces.winner === null && st().night.b === night0.b + 1);

    // تخطّي الصورة والإعدادات أثناء لعبتي الجرس
    send("photosConfig", { mode: "pieces", rounds: 3, poolSize: 999 });
    await sleep(150);
    send("photosStart", { mode: "pieces" });
    await sleep(250);
    g = st().photos.pieces;
    const firstId = g.photo.id;
    send("photosSkip", { mode: "pieces", n: g.n });
    await sleep(250);
    g = st().photos.pieces;
    check("الحكم يتخطّى الصورة أثناء الكشف إلى التالية", g.phase === "reveal" && g.played === 2 && g.photo.id !== firstId && g.last?.kind === "skip" && g.score.a + g.score.b === 0);
    ring("phA1xyz");
    await sleep(200);
    send("photosSkip", { mode: "pieces", n: st().photos.pieces.n });
    await sleep(250);
    g = st().photos.pieces;
    check("وتخطّيها أثناء الإجابة", g.phase === "reveal" && g.played === 3 && !g.buzz);
    send("photosConfig", { mode: "pieces", rounds: 5, piece: 4, prompts: false, poolSize: 999 });
    await sleep(250);
    g = st().photos.pieces;
    check("الإعدادات تتغيّر أثناء اللعب (العدد والوقت والسؤال)", g.config.rounds === 5 && g.total === 5 && g.queue.length === 2 && g.config.piece === 4 && g.config.prompts === false && g.phase === "reveal");
    check("الطابور الجديد بلا تكرار ما عُرض", !g.queue.includes(firstId) && !g.queue.includes(g.photo.id));
    send("photosConfig", { mode: "pieces", rounds: 3, poolSize: 999 });
    await sleep(250);
    send("photosSkip", { mode: "pieces", n: st().photos.pieces.n });
    await sleep(250);
    check("تخطّي آخر صورة ينهي المباراة", st().photos.pieces.phase === "end" && st().photos.pieces.played === 3);
    send("photosConfig", { mode: "pieces", prompts: true });
    await sleep(100);
    send("photosConfig", { mode: "rapid", prompts: true, rapid: 30 });
    await sleep(100);

    // «سمّيها»
    send("setGame", { game: "photoName" });
    send("photosConfig", { mode: "rapid", rapid: 15 });
    await sleep(150);
    send("photosStart", { mode: "rapid" });
    await sleep(250);
    g = st().photos.rapid;
    check("سمّيها: دور الفريق الأول بلا جرس", g.phase === "rapid" && g.turn === "a" && g.until > Date.now());
    ring("phA1xyz");
    await sleep(250);
    check("لا جرس في سمّيها", st().photos.rapid.phase === "rapid");
    send("photosRight", { mode: "rapid", n: st().photos.rapid.n });
    await sleep(200);
    send("photosSkip", { mode: "rapid", n: st().photos.rapid.n });
    await sleep(200);
    g = st().photos.rapid;
    check("صح وتخطٍّ", g.score.a === 1 && g.played === 3);
    ph.phB1xyz.send(JSON.stringify({ t: "photosSkip", n: g.n }));
    await sleep(250);
    check("سمّيها: لاعب الفريق الآخر لا يتخطّى", st().photos.rapid.played === 3);
    ph.phA1xyz.send(JSON.stringify({ t: "photosSkip", n: g.n }));
    ph.phA1xyz.send(JSON.stringify({ t: "photosSkip", n: g.n })); // ضغطة مكررة
    await sleep(300);
    g = st().photos.rapid;
    check("سمّيها: لاعب فريق الدور يتخطّى الصورة (مرة واحدة)", g.played === 4 && g.score.a === 1 && g.last?.kind === "skip");
    send("photosAdjust", { mode: "rapid", team: "a", delta: 1 });
    await sleep(150);
    check("تعديل الحكم أثناء الدور", st().photos.rapid.score.a === 2);
    send("photosAdjust", { mode: "rapid", team: "a", delta: -1 });
    await sleep(150);
    send("photosPause", { mode: "rapid" });
    await sleep(200);
    send("setGame", { game: "none" });
    await sleep(150);
    send("setGame", { game: "photoName" });
    await sleep(200);
    check("الخروج والعودة لا يفقدان الدور", st().photos.rapid.phase === "rapid" && st().photos.rapid.pausedAt > 0);
    send("photosResume", { mode: "rapid" });
    await sleep(200);
    send("photosConfig", { mode: "rapid", rapid: 90, packs: ["x"] });
    await sleep(150);
    check("سمّيها: المدة والأقسام مقفلة أثناء اللعب", st().photos.rapid.config.rapid === 15 && st().photos.rapid.config.packs.length === 0);
    // «إنهاء اللعبة» ثم فتحها: تبدأ من أولها بإعداداتها
    send("setGame", { game: null, end: true });
    await sleep(200);
    check("إنهاء اللعبة يصفّرها", st().game === null && st().photos.rapid.phase === "setup" && st().photos.rapid.config.rapid === 15 && st().photos.rapid.score.a === 0);
    send("undo");
    await sleep(200);
    check("التراجع عن الإنهاء يعيد المباراة", st().game === "photoName" && st().photos.rapid.phase === "rapid" && st().photos.rapid.score.a === 1);
    send("setGame", { game: null, end: true });
    await sleep(150);
    send("setGame", { game: "photoName" });
    await sleep(200);
    check("فتحها بعد الإنهاء = لعبة جديدة", st().photos.rapid.phase === "setup" && st().photos.rapid.played === 0);
    send("setGame", { game: "photoBlur" });
    await sleep(200);
    check("مباراة صور منتهية تُفتح على الإعداد", st().photos.blur.phase === "setup" && st().photos.blur.config.rounds === 2);
    send("setGame", { game: "photoName" });
    await sleep(150);
    send("photosReset", { mode: "rapid" });
    await sleep(150);
    check("العودة للإعداد", st().photos.rapid.phase === "setup" && st().photos.rapid.config.rapid === 15);

    const credits = await (await fetch(BASE + "/api/photos/credits")).json();
    check("صفحة حقوق الصور", credits.length >= 1000 && (await fetch(BASE + "/photo-credits")).ok);

    // صفحة بنك الصور: تعمل على نسخة مؤقتة من الكتالوج، فلا تمسّ البنك الحقيقي
    const bank = await (await fetch(BASE + "/api/photos/bank")).json();
    check("بنك الصور: الصفحة والقائمة", (await fetch(BASE + "/photos-bank")).ok && bank.ok && bank.answers.length === photoAnswers().length);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "photos-bank-"));
    try {
      fs.mkdirSync(path.join(tmp, "images"));
      const sample = photoAnswers().slice(0, 3).map((a) => ({ ...a, variants: a.variants.slice(0, 1) }));
      fs.writeFileSync(path.join(tmp, "catalog.json"), JSON.stringify(sample, null, 1));
      for (const a of sample) fs.copyFileSync(path.join(PHOTOS_IMAGES, a.variants[0].file), path.join(tmp, "images", a.variants[0].file));
      const admin = createPhotosAdmin(tmp);
      const throws = (fn) => { try { fn(); return false; } catch { return true; } };
      check("بنك الصور: جواب مكرر مرفوض", throws(() => admin.save({ answer: sample[0].answer, category: "س" })));
      const made = admin.save({ answer: "جواب اختبار البنك", category: sample[0].category, aliases: "اسم آخر، جواب اختبار البنك" });
      check("بنك الصور: جواب جديد بلا صور", made.variants.length === 0 && made.aliases.length === 1 && made.family === sample[0].family);
      const webp = fs.readFileSync(path.join(PHOTOS_IMAGES, sample[0].variants[0].file));
      check("بنك الصور: غير WebP مرفوض", throws(() => admin.addShot(made.id, { image: Buffer.from("not an image").toString("base64") })));
      check("بنك الصور: صورة WebP صحيحة تُقبل", throws(() => admin.addShot(made.id, { image: webp.toString("base64"), sha1: "a".repeat(40) })) === false);
      const shot = admin.list().answers.find((a) => a.id === made.id).variants[0];
      check("بنك الصور: إضافة صورة بأهم قطعة ومجموعة", shot && shot.focus === 5 && shot.audience === "general" && fs.existsSync(path.join(tmp, "images", shot.file)));
      check("بنك الصور: نفس الأصل مرة ثانية مرفوض", throws(() => admin.addShot(made.id, { image: webp.toString("base64"), sha1: "a".repeat(40) })));
      const upd = admin.updateShot(made.id, shot.file, { audience: "enthusiast", focus: 15 });
      check("بنك الصور: تعديل الصورة", upd.variants[0].audience === "enthusiast" && upd.variants[0].focus === 15);
      check("بنك الصور: قيم خاطئة مرفوضة", throws(() => admin.updateShot(made.id, shot.file, { focus: 16 })) && throws(() => admin.updateShot(made.id, shot.file, { audience: "x" })));
      admin.removeShot(made.id, shot.file);
      const left = admin.list().answers.find((a) => a.id === made.id);
      const hashes = JSON.parse(fs.readFileSync(path.join(tmp, ".hashes.json"), "utf8"));
      check("بنك الصور: حذف آخر صورة يُبقي الجواب وينقلها للسلة", left && left.variants.length === 0 && !fs.existsSync(path.join(tmp, "images", shot.file)) && fs.readdirSync(path.join(tmp, ".trash")).length === 1 && hashes.length === 0);
      admin.remove(sample[1].id);
      check("بنك الصور: حذف جواب كامل", admin.list().answers.length === 3 && !admin.list().answers.some((a) => a.id === sample[1].id) && fs.readdirSync(path.join(tmp, ".trash")).length === 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    check("بنك الصور: الجواب بلا صور لا يدخل أي حزمة", photoPacks("blur").every((p) => p.ids.every((id) => photoAnswers().find((a) => a.id === id)?.variants.length)));

    send("setGame", { game: "huroof" });
    await sleep(200);
    for (const ws of Object.values(ph)) ws.close();
    await sleep(150);
  }

  // التحكم بالشاشة الكبيرة من جوال الحكم
  {
    check("قائمة البداية ظاهرة افتراضياً", last(screen).state.screen?.lobby === true);
    ref2.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { lobby: false } } }));
    await sleep(200);
    check("الحكم يُخفي قائمة البداية من جواله", last(screen).state.screen.lobby === false);
    ref2.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { sound: false } } }));
    await sleep(200);
    check("الحكم يكتم صوت الشاشة دون تغيير القائمة",
      last(screen).state.screen.sound === false && last(screen).state.screen.lobby === false);
    ref2.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { qr: "net" } } }));
    await sleep(200);
    check("🔗 الحكم يختار رموز الإنترنت فقط على التلفاز", last(screen).state.screen.qr === "net");
    ref2.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { qr: "both" } } }));
    await sleep(150);
    // الشاشة لا تستطيع إرسال أوامر (للعرض فقط)
    screen.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { lobby: true, sound: true } } }));
    await sleep(200);
    check("الشاشة نفسها لا تستطيع تغيير إعداداتها", last(ref2).state.screen.lobby === false);
    ref2.send(JSON.stringify({ t: "action", action: { type: "screen", payload: { lobby: true, sound: true } } }));
    await sleep(200);
  }

  // إعادة الأجراس يدوياً
  ref2.send(JSON.stringify({ t: "action", action: { type: "buzzReset" } }));
  await sleep(200);
  check("زر إعادة الأجراس يفرّغ الفائز", last(ref2).state.current.buzz.winner === null);
  check("زر إعادة الأجراس يوقف المؤقّت", last(ref2).state.current.timer.running === false);

  // اختيار حرف آخر يصفّر الأجراس والمؤقّت ويمسح النقطة
  ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: "r3c3" } } }));
  await sleep(250);
  st = last(ref2).state;
  check("اختيار حرف جديد يصفّر الأجراس والمؤقّت",
    st.current.buzz.winner === null && st.current.buzz.open === false && st.current.timer.running === false);
  check("اختيار حرف جديد يمسح النقطة السابقة", st.current.verdict === null);

  // الحكم يفتح الإجابة يدوياً بدون كشف السؤال
  ref2.send(JSON.stringify({ t: "action", action: { type: "buzzOpen" } }));
  await sleep(200);
  st = last(ref2).state;
  check("زر «افتح الإجابة» يفتح الأجراس بدون كشف السؤال",
    st.current.buzz.open === true && st.current.revealed === false);
  check("الشاشة تُظهر شارة «اضغط الآن»",
    last(screen).state.current.buzz.open === true && last(screen).state.current.revealed === false);

  // إيقاف الأجراس يصفّرها
  ref2.send(JSON.stringify({
    t: "action",
    action: { type: "buzzConfig", payload: { enabled: false } },
  }));
  await sleep(200);
  st = last(ref2).state;
  check("إيقاف الأجراس يغلقها ويصفّر الفائز",
    st.current.buzz.enabled === false && st.current.buzz.open === false && st.current.buzz.winner === null);

  buzzA.close();
  buzzB.close();
  await sleep(200);
  check("مغادرة الأجراس تُحدّث العدّاد",
    last(ref2).peers.buzzerA === 0 && last(ref2).peers.buzzerB === 0,
    `a=${last(ref2).peers.buzzerA} b=${last(ref2).peers.buzzerB}`);


  // --- غرف منفصلة ---
  const otherScreen = await connect("screen", "room2");
  const other = await connect("referee", "room2", (await waitState(otherScreen)).pairing.code);
  await sleep(250);
  check("الغرفة الأخرى معزولة", last(other).state.teams.b.score === 0 && last(other).state.winner === null);

  // ================= مجموعات الأسئلة (Presets) =================
  log("\n\x1b[36m— مجموعات الأسئلة —\x1b[0m");

  const apiGet = (p) => fetch(`${BASE}${p}`).then((r) => r.json());
  const apiPost = (p, body) =>
    fetch(`${BASE}${p}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => r.json());

  // تنظيف بقايا تشغيل سابق
  await apiPost("/api/presets/delete", { id: "__test__" }).catch(() => {});

  const list1 = await apiGet("/api/presets");
  check("واجهة المجموعات تستجيب", list1.ok === true && Array.isArray(list1.presets));

  const pageRes = await fetch(`${BASE}/presets`);
  check("صفحة إدارة المجموعات تُخدم", pageRes.ok === true);
  const cssRes = await fetch(`${BASE}/css/ds.css`);
  check("تنسيق نظام التصميم يُخدم", cssRes.ok === true);
  const jsRes = await fetch(`${BASE}/js/presets.js`);
  check("سكربت المجموعات يُخدم", jsRes.ok === true);
  const unitRes = await fetch(`${BASE}/shared/letters.js`);
  const unitTxt = await unitRes.text();
  check("وحدة تطبيع الحروف تُخدم للمتصفّح", unitRes.ok && unitTxt.includes("letterOfAnswer"));
  check("الأسئلة القديمة رُحِّلت إلى مجموعة", list1.presets.length >= 1,
    list1.presets.map((p) => `${p.name}:${p.total}`).join(", "));
  const migratedPreset = list1.presets.find((p) => p.id !== "__test__");
  check("المجموعة المرحّلة فيها أسئلة", (migratedPreset?.total || 0) > 0, String(migratedPreset?.total));

  // استنتاج الحرف تلقائياً من الجواب
  const sheet = [
    "سؤال\tجواب",
    "ما عاصمة فرنسا؟\tباريس",
    "من كتب المقدمة؟\tابن خلدون",
    "ما أكبر كوكب؟\tالمشتري",
    "سؤال بلا جواب\t",
  ].join("\n");
  const parsed = await apiPost("/api/presets/parse", { text: sheet });
  check("تحليل جدول ملصوق يعطي ٣ صفوف صالحة", parsed.ok === true && parsed.total === 3, String(parsed.total));
  const rowOf = (t) => (parsed.rows || []).find((r) => r.text === t);
  check("حرف «باريس» = ب", rowOf("ما عاصمة فرنسا؟")?.letter === "ب", rowOf("ما عاصمة فرنسا؟")?.letter);
  check("«ابن خلدون» = ا (لا يُنزع منتصف الكلمة)", rowOf("من كتب المقدمة؟")?.letter === "ا",
    rowOf("من كتب المقدمة؟")?.letter);
  check("«المشتري» = م (نُزعت «ال»)", rowOf("ما أكبر كوكب؟")?.letter === "م",
    rowOf("ما أكبر كوكب؟")?.letter);
  check("تنبيه على صف بلا جواب", (parsed.warnings || []).some((w) => w.type === "missing"));

  // تشكيل وتنوين لا يؤثّران
  const tashkeel = await apiPost("/api/presets/parse", { text: "سؤال\tمُحَمَّد" });
  check("التشكيل يُنزع قبل استنتاج الحرف", tashkeel.rows?.[0]?.letter === "م", tashkeel.rows?.[0]?.letter);

  // إنشاء → حفظ → قراءة → حذف
  const created = await apiPost("/api/presets/create", { name: "__test__" });
  check("إنشاء مجموعة جديدة", created.ok === true && created.id === "__test__", created.id);
  const saved = await apiPost("/api/presets/save", {
    id: "__test__",
    rows: [
      { text: "كم عدد أيام الأسبوع؟", answer: "سبعة" },
      { text: "حرف مخصّص يدوياً", answer: "كرة القدم", letter: "ط" },
    ],
  });
  check("حفظ الأسئلة في المجموعة", saved.ok === true && saved.total === 2, String(saved.total));

  const got = await apiGet("/api/presets/get?id=__test__");
  check("قراءة الأسئلة المحفوظة", got.ok === true && got.rows.length === 2);
  check("الحرف يُستنتج ويُحفظ", got.rows[0].letter === "س", got.rows[0].letter);
  check("تخصيص الحرف يدوياً يُحفظ", got.rows[1].letter === "ط", got.rows[1].letter);

  // تفعيل مجموعة واحدة فقط ← البنك يصير من أسئلتها
  ref2.send(JSON.stringify({ t: "action", action: { type: "presets", payload: { active: ["__test__"] } } }));
  await sleep(300);
  check("الحكم يستطيع اختيار مجموعات مفعّلة",
    JSON.stringify(last(ref2).state.presets?.active) === '["__test__"]',
    JSON.stringify(last(ref2).state.presets?.active));
  const letters1 = await apiGet("/api/letters");
  const sum1 = letters1.reduce((n, x) => n + x.count, 0);
  check("البنك يستخدم المجموعة المفعّلة فقط", sum1 === 2, String(sum1));

  // اختيار خلية من حرف موجود في المجموعة يعطي سؤالها
  const cellsRaw = last(ref2).state.cells;
  const cellsA = Array.isArray(cellsRaw) ? cellsRaw : Object.values(cellsRaw || {});
  const cellS = cellsA.find((c) => c.letter === "س") || cellsA.find((c) => c.letter === "ط");
  if (cellS) {
    // إعادة اختيار الخلية الحالية تُبقي سؤالها القديم (اللوحة عشوائية فقد تكون هي نفسها): ننتقل لغيرها أولاً
    const other = cellsA.find((c) => c.id !== cellS.id);
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: other.id } } }));
    await sleep(200);
    ref2.send(JSON.stringify({ t: "action", action: { type: "select", payload: { cellId: cellS.id } } }));
    await sleep(250);
    const ans = last(ref2).state.current.question?.answer;
    check("السؤال يأتي من المجموعة المفعّلة",
      ans === "سبعة" || ans === "كرة القدم",
      `${cellS.letter} → ${ans}`);
  }

  // رجوع إلى «كل المجموعات»
  ref2.send(JSON.stringify({ t: "action", action: { type: "presets", payload: { active: [] } } }));
  await sleep(300);
  const lettersAll = await apiGet("/api/letters");
  const sumAll = lettersAll.reduce((n, x) => n + x.count, 0);
  check("قائمة فارغة = كل المجموعات", sumAll > 2, String(sumAll));

  // تصدير
  const expRes = await fetch(`${BASE}/api/presets/export?id=__test__`);
  const expText = await expRes.text();
  check("التصدير يعطي ملف TSV", expRes.ok && expText.includes("\t") && expText.includes("سبعة"));

  // حذف
  const del = await apiPost("/api/presets/delete", { id: "__test__" });
  check("حذف المجموعة", del.ok === true);
  const after = await apiGet("/api/presets");
  check("المجموعة المحذوفة لم تعد موجودة", !after.presets.some((p) => p.id === "__test__"));
  check("الاختيار المفعّل نُظِّف بعد الحذف", !(after.active || []).includes("__test__"),
    JSON.stringify(after.active));

  screen.close(); ref2.close(); other.close(); otherScreen.close();
  await sleep(200);

  log("");
  if (failures === 0) {
    log("\x1b[32m✔ كل الاختبارات نجحت\x1b[0m\n");
    process.exit(0);
  } else {
    log(`\x1b[31m✖ فشل ${failures} اختبار\x1b[0m\n`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\x1b[31mخطأ:\x1b[0m", err);
  process.exit(1);
});
