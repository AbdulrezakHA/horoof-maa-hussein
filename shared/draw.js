/**
 * لعبة «خربشة» — منطق خالص (pure) مشترك بين الخادم والمتصفح.
 *
 * القواعد المعتمدة (التفصيل في خطة-خربشة.md):
 *  - فريقان يتناوبان. في كل دور رسّام واحد (بالتناوب داخل الفريق) وكلمة واحدة.
 *  - الرسّام يختار من ثلاث كلمات: سهلة ٢ · متوسطة ٣ · صعبة ٤. عشر ثوانٍ وإلا تُختار المتوسطة.
 *    وللفريق تبديل واحد للكلمات الثلاث طوال اللعبة.
 *  - انتهى وقت الرسم أو وقعت مخالفة: للفريق الآخر جواب واحد قيمته نقطة.
 *  - التلميحات يطلبها زميل الرسّام: الموضوع ← عدد الحروف ← حرف عشوائي. كل تلميح ينقص نقطة
 *    (ولا تنزل الكلمة عن ١)، وتُفتح بعد ربع المدة ثم نصفها ثم ثلاثة أرباعها.
 *  - الإجابة بالصوت (الحكم يحكم) أو بالكتابة (مطابقة تلقائية، وللحكم قبول صيغة أخرى).
 *  - يفوز من يبلغ حدّ الفوز وهو الأعلى بعد تساوي عدد الأدوار، والتعادل يمدّد دوراً لكل فريق.
 *
 * العشوائية (الكلمات، الرسّام، المجيب، موضع الحرف) يجهّزها الخادم ويمرّرها في payload.
 */
import { cleanText, stripPrefixes, toBaseLetter } from "./letters.js";
import { matchAnswer, limitedAttempt, DRAW_ANSWER_LENGTH } from "./answers.js";

export const DRAW_LEVELS = { 1: { name: "سهلة", points: 2 }, 2: { name: "متوسطة", points: 3 }, 3: { name: "صعبة", points: 4 } };
export const DRAW_HINTS = ["topic", "count", "letter"];
export const DRAW_HINT_NAMES = { topic: "الموضوع", count: "عدد الحروف", letter: "حرف من الكلمة" };
export const DRAW_CHOOSE_SECONDS = 10;
export const DRAW_STEAL_SECONDS = 15;
export const DRAW_STEAL_POINTS = 1;
export const DRAW_FOULS = {
  talk: "تكلّم الرسّام",
  gesture: "إشارة أو تمثيل",
  letters: "كتب حروفاً أو أرقاماً",
  show: "عرض الجوال",
  other: "مخالفة للقوانين",
};
export const DRAW_RULES = [
  "الرسّام لا يتكلّم ولا يصدر أي صوت",
  "ممنوع الإشارات والتمثيل",
  "ممنوع كتابة الحروف أو الأرقام على الورقة",
  "ممنوع عرض الجوال على أي أحد",
  "للفريق الآخر جواب واحد فقط بعد انتهاء الوقت",
  "كل تلميح ينقص نقطة من قيمة الكلمة",
];
/** المراحل التي تكون فيها الكلمة سرّية والفرق مقفلة. */
export const DRAW_ACTIVE = ["choose", "turn", "paused", "steal"];

const IDLE = { running: false, total: 0, endsAt: 0, remaining: 0 };
const GUESS_KEEP = 40;

export function createDraw() {
  return {
    phase: "setup", // setup | rules | ready | choose | turn | paused | steal | turnEnd | over
    target: 20,
    drawSeconds: 90,
    mode: "voice", // voice | typing
    participants: null, nextAt: 0, retried: false,
    hintsOn: true,
    packs: [], // المواضيع المفعّلة (فارغة = الكل)
    score: { a: 0, b: 0 },
    turns: { a: 0, b: 0 }, // الأدوار المنتهية لكل فريق
    swapUsed: { a: false, b: false },
    startTeam: null,
    turnTeam: null,
    drawer: null, // { id, name, team }
    drawn: { a: [], b: [] }, // من رسم في هذه الدورة
    answerer: null, // مجيب الفريق الآخر (وضع الكتابة)
    answered: { a: [], b: [] },
    choices: [], // ثلاث كلمات: { id, word, level, topic, alts }
    card: null, // الكلمة المختارة
    hints: [], // التلميحات المكشوفة
    guesses: [], // [{ playerId, name, team, text, stage: 'turn'|'steal', ok }]
    foul: null, // { reason, label }
    result: null, // { team, points, how: 'draw'|'steal'|'none', word, level }
    pausedFrom: null,
    stealOver: false, // انتهت مهلة الخصم وننتظر الحكم (وضع الصوت)
    timer: { ...IDLE },
    turn: 0, // رقم الدور (تتبعه الجوالات، وبه تُصفَّر الرسمة)
    tiebreak: false,
    winner: null,
  };
}

export function cloneDraw(d) {
  const x = d || createDraw();
  const copy = (o) => (o ? { ...o } : null);
  const card = (c) => (c ? { ...c, alts: [...(c.alts || [])] } : null);
  const lists = (o) => ({ a: [...(o?.a || [])], b: [...(o?.b || [])] });
  return {
    ...x,
    packs: [...(x.packs || [])],
    score: { ...x.score },
    turns: { ...x.turns },
    swapUsed: { ...x.swapUsed },
    drawer: copy(x.drawer),
    drawn: lists(x.drawn),
    answerer: copy(x.answerer),
    answered: lists(x.answered),
    choices: (x.choices || []).map(card),
    card: card(x.card),
    hints: (x.hints || []).map((h) => ({ ...h })),
    guesses: (x.guesses || []).map((g) => ({ ...g })),
    foul: copy(x.foul),
    result: copy(x.result),
    timer: { ...x.timer },
  };
}

const other = (t) => (t === "a" ? "b" : "a");

/* ---------------- الكلمات والحروف ---------------- */

/** كلمات الجواب بلا «ال»، كل كلمة مصفوفة محارف (للخانات والعدّ). */
export function drawWordLetters(word) {
  return cleanText(word)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => [...stripPrefixes(w)]);
}

/** مفتاح مطابقة الجواب: بلا تشكيل ولا «ال» ولا مسافات ولا علامات، وأشكال الحرف الواحد موحّدة. */
export function drawAnswerKey(text) {
  return cleanText(String(text || "").toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => [...stripPrefixes(w)].map((ch) => toBaseLetter(ch) || ch).join(""))
    .join("");
}

export function drawMatches(card, text) {
  const key = drawAnswerKey(text);
  return !!key && !!card && [card.word, ...(card.alts || [])].some((w) => drawAnswerKey(w) === key);
}

/** قيمة الكلمة لفريق الرسّام بعد خصم التلميحات. */
export function drawPoints(card, hints = []) {
  if (!card) return 0;
  return Math.max(1, (DRAW_LEVELS[card.level]?.points || 2) - hints.length);
}

/**
 * حال التلميح التالي: { kind, max, taken, unlockIn } — unlockIn ثوانٍ حتى يُفتح (٠ = متاح).
 * يعيد null إن لم يبقَ تلميح أو عُطّلت التلميحات أو لا دور جارياً.
 */
export function drawNextHint(d, now = Date.now()) {
  const level = d?.card?.level;
  if (!d?.hintsOn || !level || (d.phase !== "turn" && !(d.phase === "paused" && d.pausedFrom === "turn"))) return null;
  const max = Math.min(level, DRAW_HINTS.length);
  const taken = d.hints.length;
  if (taken >= max) return null;
  const total = d.timer.total;
  const left = d.timer.running ? Math.max(0, d.timer.endsAt - now) / 1000 : d.timer.remaining / 1000;
  const unlockIn = Math.max(0, Math.ceil((total * (taken + 1)) / 4 - (total - left) - 0.001));
  return { kind: DRAW_HINTS[taken], max, taken, unlockIn };
}

function makeHint(d, kind, rand) {
  if (kind === "topic") return { kind, topic: d.card.topic || "منوّعات" };
  const words = drawWordLetters(d.card.word);
  if (kind === "count") return { kind, counts: words.map((w) => w.length) };
  const spots = words.flatMap((w, wi) => w.map((ch, i) => ({ w: wi, i, ch })));
  const r = Number.isFinite(rand) ? Math.min(0.999999, Math.max(0, rand)) : 0;
  return { kind, ...spots[Math.floor(r * spots.length)] };
}

/* ---------------- المؤقّت والمراحل ---------------- */

function startTimer(secs) {
  const total = Math.max(1, Number(secs) || 1);
  return { running: true, total, endsAt: Date.now() + total * 1000, remaining: 0 };
}

/** المرحلة الفعلية (الإيقاف المؤقّت لا يغيّرها). */
export const drawStage = (d) => (d.phase === "paused" ? d.pausedFrom : d.phase);

function setPerson(d, p, listKey, field) {
  if (!p?.id) {
    d[field] = null;
    return;
  }
  const team = p.team === "b" ? "b" : "a";
  if (p.resetUsed) d[listKey][team] = [];
  d[field] = { id: p.id, name: p.name || "لاعب", team };
  if (!d[listKey][team].includes(p.id)) d[listKey][team].push(p.id);
}

const validChoices = (list) =>
  Array.isArray(list) && list.length === 3 && [1, 2, 3].every((l) => list.some((c) => c?.level === l && c.word));

function clearTurn(d) {
  d.nextAt = 0;
  d.retried = false;
  d.choices = [];
  d.card = null;
  d.hints = [];
  d.guesses = [];
  d.foul = null;
  d.result = null;
  d.answerer = null;
  d.pausedFrom = null;
  d.stealOver = false;
  d.timer = { ...IDLE };
}

function beginDrawing(d, level) {
  const card = d.choices.find((c) => c.level === level);
  if (!card) return false;
  d.card = card;
  d.choices = [];
  d.timer = startTimer(d.drawSeconds);
  d.pausedFrom = null;
  d.phase = "turn";
  return true;
}

function beginSteal(d, answerer, foul = null) {
  d.foul = foul;
  d.pausedFrom = null;
  d.stealOver = false;
  if (d.mode === "typing") setPerson(d, answerer, "answered", "answerer");
  d.timer = startTimer(DRAW_STEAL_SECONDS);
  d.phase = "steal";
  if (d.participants) {
    d.timer = { ...IDLE, total: DRAW_STEAL_SECONDS, remaining: DRAW_STEAL_SECONDS * 1000 };
    d.phase = "paused";
    d.pausedFrom = "steal";
  }
}

/** يعلن الفائز إن تساوت الأدوار وبلغ الأعلى حدّ الفوز؛ والتعادل عند الحدّ يمدّد. */
function checkWin(d) {
  const { a, b } = d.score;
  const reached = Math.max(a, b) >= d.target;
  if (!reached || d.turns.a !== d.turns.b) return null;
  if (a === b) {
    d.tiebreak = true;
    return null;
  }
  d.winner = a > b ? "a" : "b";
  d.phase = "over";
  d.timer = { ...IDLE };
  return d.winner;
}

function award(d, team, points, how) {
  if (team) d.score[team] += points;
  d.result = { team, points: team ? points : 0, how, word: d.card?.word || "", level: d.card?.level || 0 };
}

/** ينهي الدور مع نتيجته، ويعيد سجلّه. */
function endTurn(d, name, team, points, how) {
  award(d, team, points, how);
  d.turns[d.turnTeam] += 1;
  d.timer = { ...IDLE };
  d.pausedFrom = null;
  d.stealOver = false;
  d.phase = "turnEnd";
  if (d.participants) d.nextAt = Date.now() + 6000;
  if (!d.participants && checkWin(d)) return { text: `${name(d.winner)} فاز بـ «خربشة»!`, tone: "win", icon: "trophy" };
  if (!team) return { text: "انتهى الدور بلا نقاط", tone: "info", icon: "timer" };
  return { text: `${name(team)} +${points} — «${d.result.word}»`, tone: team, icon: "check" };
}

/**
 * يطبّق إجراء «خربشة» على حالة السهرة `st` (يعدّلها مباشرة — الاستنساخ يتم قبلها).
 * يعيد سجلّاً اختيارياً { text, tone, icon } أو null.
 */
export function applyDraw(st, type, p = {}) {
  if (!st.draw) st.draw = createDraw();
  const d = st.draw;
  const name = (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");
  const stage = drawStage(d);

  switch (type) {
    case "drawConfig": {
      const num = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v))));
      if (Number.isFinite(Number(p.target))) d.target = num(p.target, 5, 100);
      if (Number.isFinite(Number(p.drawSeconds))) d.drawSeconds = num(p.drawSeconds, 30, 180);
      // طريقة الإجابة لا تتغيّر والدور جارٍ
      if ((p.mode === "voice" || p.mode === "typing") && !DRAW_ACTIVE.includes(d.phase)) d.mode = p.mode;
      if (typeof p.hintsOn === "boolean") d.hintsOn = p.hintsOn;
      if (Array.isArray(p.packs)) d.packs = p.packs.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
      return null;
    }

    case "drawNew": {
      const keep = { target: d.target, drawSeconds: d.drawSeconds, mode: d.mode, hintsOn: d.hintsOn, packs: d.packs };
      // رقم الدور لا يرجع للوراء: به تعرف الأجهزة أن الورقة جديدة
      const fresh = { ...createDraw(), ...keep, turn: d.turn };
      fresh.startTeam = p.startTeam === "b" ? "b" : "a";
      fresh.phase = "rules";
      st.draw = fresh;
      return { text: `لعبة «خربشة» جديدة — يبدأ ${name(fresh.startTeam)}`, tone: "info", icon: "brush" };
    }

    case "drawBegin": {
      if (d.phase !== "rules") return null;
      d.participants = p.participants || null;
      d.turnTeam = d.startTeam || "a";
      clearTurn(d);
      setPerson(d, p.drawer, "drawn", "drawer");
      d.phase = "ready";
      return null;
    }

    case "drawPick": {
      if (d.phase !== "ready") return null;
      setPerson(d, p.drawer, "drawn", "drawer");
      return d.drawer ? { text: `الرسّام: ${d.drawer.name}`, tone: d.drawer.team, icon: "dice" } : null;
    }

    case "drawStartTurn": {
      if (d.phase !== "ready" || !d.drawer || !validChoices(p.choices)) return null;
      clearTurn(d);
      d.choices = p.choices;
      d.turn += 1;
      d.timer = startTimer(DRAW_CHOOSE_SECONDS);
      d.phase = "choose";
      return { text: `${d.drawer.name} يرسم لـ ${name(d.turnTeam)}`, tone: d.turnTeam, icon: "play" };
    }

    case "drawSwap": {
      if (d.phase !== "choose" || d.swapUsed[d.turnTeam] || !validChoices(p.choices)) return null;
      d.swapUsed[d.turnTeam] = true;
      d.choices = p.choices;
      d.timer = startTimer(DRAW_CHOOSE_SECONDS);
      return { text: `${name(d.turnTeam)} بدّل الكلمات الثلاث`, tone: "warn", icon: "swap" };
    }

    case "drawChoose": {
      if (d.phase !== "choose") return null;
      beginDrawing(d, Number(p.level));
      return null;
    }

    case "drawHint": {
      if (d.phase !== "turn") return null;
      // من الجوال: زميل الرسّام وحده. بلا playerId = الحكم
      if (p.playerId && (st.players?.[p.playerId]?.team !== d.turnTeam || p.playerId === d.drawer?.id)) return null;
      const next = drawNextHint(d, p.now);
      // رقم التلميح يمنع ضغطتين متزامنتين من زميلين من خصم تلميحين
      if (!next || next.unlockIn > 0 || (p.index != null && Number(p.index) !== next.taken)) return null;
      d.hints.push(makeHint(d, next.kind, p.rand));
      return { text: `تلميح: ${DRAW_HINT_NAMES[next.kind]} — الكلمة الآن ${drawPoints(d.card, d.hints)}`, tone: "info", icon: "sparkle" };
    }

    // الحكم: صح (فريق الرسّام أثناء الرسم، أو الخصم في فرصته)
    case "drawRight": {
      if (stage === "turn") return endTurn(d, name, d.turnTeam, drawPoints(d.card, d.hints), "draw");
      if (stage === "steal") return endTurn(d, name, other(d.turnTeam), DRAW_STEAL_POINTS, "steal");
      return null;
    }

    // الحكم: جواب الخصم خطأ
    case "drawWrong": {
      if (stage !== "steal") return null;
      return endTurn(d, name, null, 0, "none");
    }

    case "drawFoul": {
      if (stage !== "turn") return null;
      const reason = DRAW_FOULS[p.reason] ? p.reason : "other";
      beginSteal(d, p.answerer, { reason, label: DRAW_FOULS[reason] });
      return { text: `مخالفة: ${DRAW_FOULS[reason]} — الفرصة لـ ${name(other(d.turnTeam))}`, tone: "warn", icon: "ban" };
    }

    case "drawTimerEnd": {
      if (!d.timer.running) return null;
      if (d.phase === "choose") {
        beginDrawing(d, 2);
        return null;
      }
      if (d.phase === "turn") {
        beginSteal(d, p.answerer);
        return { text: `انتهى وقت الرسم — فرصة ${name(other(d.turnTeam))}`, tone: other(d.turnTeam), icon: "timer" };
      }
      if (d.phase === "steal") {
        if (d.mode === "typing" || d.participants) return endTurn(d, name, null, 0, "none");
        d.timer = { ...IDLE, total: d.timer.total };
        d.stealOver = true;
      }
      return null;
    }

    // وضع الكتابة: تخمين من جوال
    case "drawGuess": {
      if (d.mode !== "typing" || (d.phase !== "turn" && d.phase !== "steal")) return null;
      const pl = st.players?.[p.playerId];
      const raw = String(p.text || "").trim();
      const text = d.participants ? raw : cleanText(raw);
      if (!pl || text.length > DRAW_ANSWER_LENGTH || !drawAnswerKey(text)) return null;
      const steal = d.phase === "steal";
      if (steal ? p.playerId !== d.answerer?.id || pl.team === d.turnTeam : pl.team !== d.turnTeam || p.playerId === d.drawer?.id) return null;
      const status = d.participants ? matchAnswer(d.card, text, { index: p.indexBank }).status : drawMatches(d.card, text) ? "correct" : "wrong";
      const ok = status === "correct";
      d.guesses.push({ playerId: p.playerId, name: pl.name || "لاعب", team: pl.team, text, stage: d.phase, ok, status, at: p.now ?? Date.now(), points: steal ? DRAW_STEAL_POINTS : drawPoints(d.card, d.hints) });
      if (!d.participants && d.guesses.length > GUESS_KEEP) d.guesses.shift();
      if (steal && limitedAttempt(status, d.retried)) { d.retried = true; return null; }
      if (steal) return endTurn(d, name, ok ? pl.team : null, DRAW_STEAL_POINTS, ok ? "steal" : "none");
      return ok ? endTurn(d, name, d.turnTeam, drawPoints(d.card, d.hints), "draw") : null;
    }

    // الحكم يقبل صيغة أخرى لتخمين رفضته المطابقة
    case "drawAccept": {
      const g = d.guesses[Number(p.index)];
      if (!g || g.ok) return null;
      const points = g.stage === "steal" ? DRAW_STEAL_POINTS : drawPoints(d.card, d.hints);
      const how = g.stage === "steal" ? "steal" : "draw";
      if ((stage === "turn" || stage === "steal") && g.stage === "turn") {
        g.ok = true;
        return endTurn(d, name, g.team, points, how);
      }
      // بعد انتهاء دور لم يأخذ نقاطه أحد: تُمنح النقاط والدور محسوب من قبل
      if (d.phase !== "turnEnd" || d.result?.team) return null;
      g.ok = true;
      award(d, g.team, points, how);
      if (checkWin(d)) return { text: `${name(d.winner)} فاز بـ «خربشة»!`, tone: "win", icon: "trophy" };
      return { text: `قبل الحكم «${g.text}» — ${name(g.team)} +${points}`, tone: g.team, icon: "check" };
    }

    // الحكم يعيّن مجيباً آخر للخصم (انقطع جواله مثلاً)
    case "drawAnswerer": {
      if (stage !== "steal" || d.mode !== "typing") return null;
      setPerson(d, p.answerer, "answered", "answerer");
      return d.answerer ? { text: `المجيب: ${d.answerer.name}`, tone: d.answerer.team, icon: "dice" } : null;
    }

    case "drawPause": {
      if (!["choose", "turn", "steal"].includes(d.phase) || !d.timer.running) return null;
      d.timer = { ...IDLE, total: d.timer.total, remaining: Math.max(0, d.timer.endsAt - Date.now()) };
      d.pausedFrom = d.phase;
      d.phase = "paused";
      return null;
    }

    case "drawResume": {
      if (d.phase !== "paused" || !d.pausedFrom) return null;
      const ms = d.participants ? d.timer.remaining : Math.max(1000, d.timer.remaining || 1000);
      d.timer = { running: true, total: d.timer.total, endsAt: Date.now() + ms, remaining: 0 };
      d.phase = d.pausedFrom;
      d.pausedFrom = null;
      return null;
    }

    case "drawNextTurn": {
      if (d.phase !== "turnEnd") return null;
      if (d.participants && checkWin(d)) {
        d.nextAt = 0;
        return { text: `${name(d.winner)} فاز بـ «خربشة»!`, tone: "win", icon: "trophy" };
      }
      d.turnTeam = other(d.turnTeam || d.startTeam || "a");
      clearTurn(d);
      setPerson(d, p.drawer, "drawn", "drawer");
      d.phase = "ready";
      return null;
    }

    case "drawAdjust": {
      const team = p.team === "b" ? "b" : "a";
      const delta = Number(p.delta) > 0 ? 1 : -1;
      d.score[team] = Math.max(0, d.score[team] + delta);
      // بعد الفوز: إن تغيّرت النتيجة فلم يعد الفائز متقدّماً أو بالغاً الهدف، تُلغى ويعود للعب
      if (d.phase === "over" && d.winner) {
        const w = d.winner;
        if (d.score[w] < d.target || d.score[w] <= d.score[w === "a" ? "b" : "a"]) {
          d.winner = null;
          d.phase = "turnEnd";
        }
      }
      if (d.phase === "turnEnd") checkWin(d);
      return { text: `تعديل يدوي: ${name(team)} ${delta > 0 ? "+1" : "⁦-1⁩"}`, tone: "warn", icon: "pen" };
    }

    default:
      return null;
  }
}

/** اختيار بالتناوب: من لم يأتِ دوره بعد بين متصلي الفريق، عشوائياً، دون تكرار حتى يدور الجميع. */
export function pickDrawPlayer(st, team, online, listKey = "drawn", rng = Math.random) {
  const on = new Set(online || []);
  const pool = Object.values(st.players || {}).filter((pl) => !pl.pseudo && pl.team === team && on.has(pl.id));
  if (!pool.length) return null;
  const used = new Set(st.draw?.[listKey]?.[team] || []);
  let fresh = pool.filter((pl) => !used.has(pl.id));
  let resetUsed = false;
  if (!fresh.length) {
    resetUsed = true;
    fresh = pool;
  }
  const cur = (listKey === "drawn" ? st.draw?.drawer : st.draw?.answerer)?.id;
  const choices = fresh.length > 1 ? fresh.filter((pl) => pl.id !== cur) : fresh;
  const pick = choices[Math.floor(rng() * choices.length)];
  return { id: pick.id, name: pick.name, team, resetUsed };
}
