/**
 * «الجواب المخادع» — منطق اللعبة (نقيّ، بلا واجهة)
 * ==================================================
 * كل سؤال يمرّ بأربع مراحل: كتابة جواب مزيف ← اختيار الجواب الصحيح ← كشف ← ترتيب.
 *
 * القواعد:
 *  - من يكتب الجواب الصحيح تخبره اللعبة فيكتب غيره (بلا نقطة على ذلك).
 *  - الأجوبة المتطابقة تظهر مرة واحدة، وتضيف اللعبة جواباً مزيفاً من عندها بدل كل نسخة مكرّرة،
 *    وكل كاتب يأخذ نقطة كاملة عن كل من انخدع بالجواب.
 *  - من يختار الصحيح يأخذ نقطة. من يختار مزيف لاعب يمنح كاتبه نقطة.
 *    من يختار جوابه هو (أو جواباً شارك في كتابته) لا يمنح أحداً شيئاً.
 *    في الفرق لا يكسب الزميل من زميله. مزيف اللعبة لا يكسب منه أحد.
 *  - السؤال المضاعف (من الأسئلة الصعبة) يضاعف كل نقاطه.
 *
 * العشوائية (السؤال، ترتيب الأجوبة، المضاعف) يجهّزها الخادم أو تُمرَّر عبر rng.
 */

export const FIB_ANSWER_MAX = 30; // أطول جواب يُكتب
export const FIB_MIN_OPTIONS = 5; // إن قلّ اللاعبون تُكمل اللعبة الأجوبة إلى هذا العدد
export const FIB_GRACE = 3; // مهلة بعد آخر تسليم أو تصويت (ثوانٍ)
export const FIB_INTRO = 4; // إعلان السؤال المضاعف (ثوانٍ)
export const FIB_LAST_DOUBLE = 0.5; // احتمال المضاعف في الدور الأخير

/** حدود الإعدادات: [الأدنى، الأعلى، الافتراضي]. */
export const FIB_LIMITS = {
  target: [3, 200, 15],
  rounds: [1, 50, 8],
  writeSecs: [20, 300, 60],
  voteSecs: [10, 180, 30],
  revealSecs: [5, 90, 15],
  scoreSecs: [5, 60, 10],
  doubleChance: [0, 30, 10], // بالمئة
  doubleMax: [0, 10, 2],
};

export const FIB_PHASE_LABEL = {
  setup: "الإعداد",
  intro: "سؤال مضاعف",
  write: "كتابة الأجوبة",
  review: "مراجعة الأجوبة",
  vote: "اختيار الجواب",
  reveal: "الكشف",
  score: "الترتيب",
  over: "نهاية اللعبة",
};

/** المراحل التي تكون فيها جولة جارية. */
export const FIB_ACTIVE = ["intro", "write", "review", "vote", "reveal", "score"];

const IDLE = { running: false, total: 0, endsAt: 0, remaining: 0 };

export function createFib() {
  return {
    mode: "ffa", // ffa | teams
    winMode: "points", // points | rounds
    ...Object.fromEntries(Object.entries(FIB_LIMITS).map(([k, v]) => [k, v[2]])),
    review: false, // مراجعة الحكم للأجوبة قبل التصويت
    packs: [], // مجموعات الأسئلة المفعّلة (فارغة = الكل)
    phase: "setup",
    n: 0, // رقم السؤال
    question: null, // { id, text, answer, alts, fakes, hard, pack } — سرّي
    isDouble: false,
    doublesUsed: 0,
    writes: {}, // { playerId: { text, at } } — المُقدَّمة فقط
    found: {}, // { playerId: true } — من كتب الجواب الصحيح
    rejected: {}, // آخر صيغة صحيحة مرفوضة لكل كاتب، حتى يقدّم جواباً مزيفاً
    options: [], // [{ id, text, kind: right|player|trap, authors: [] }]
    votes: {}, // { playerId: optionId }
    scores: {}, // { playerId: نقاط }
    gains: {}, // نقاط هذا السؤال
    timer: { ...IDLE },
    grace: null, // { remaining } أثناء مهلة النهاية
    paused: false,
    extra: false, // السؤال القادم لحسم تعادل
    winners: [], // معرّفات لاعبين، أو فرق في وضع الفرق
    used: [], // معرّفات الأسئلة التي ظهرت
  };
}

export function cloneFib(f) {
  const src = { ...createFib(), ...(f || {}) };
  return {
    ...src,
    packs: [...src.packs],
    question: src.question ? { ...src.question } : null,
    writes: Object.fromEntries(Object.entries(src.writes).map(([k, v]) => [k, { ...v }])),
    found: { ...src.found },
    rejected: { ...src.rejected },
    options: src.options.map((o) => ({ ...o, authors: [...(o.authors || [])] })),
    votes: { ...src.votes },
    scores: { ...src.scores },
    gains: { ...src.gains },
    timer: { ...src.timer },
    grace: src.grace ? { ...src.grace } : null,
    winners: [...src.winners],
    used: [...src.used],
  };
}

/**
 * يوحّد الجواب للمقارنة: «ال» لا تُحسب، ولا الهمزات ولا التشكيل ولا المسافات ولا الترقيم.
 */
export function fibNormalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .split(/[^\p{L}\p{N}]+/u)
    .map((w) => (w.startsWith("ال") && w.length > 3 ? w.slice(2) : w))
    .join("");
}

export function fibCleanAnswer(text) {
  return typeof text === "string" && text.length <= FIB_ANSWER_MAX ? text.replace(/\s+/g, " ").trim() : "";
}

export function fibLengthIssue({ text, answer, alts = [], fakes = [] }) {
  if (text.trim().length > 200) return "الحد الأقصى للسؤال 200 حرف";
  if ([answer, ...alts, ...fakes].some(s => s.trim().length > FIB_ANSWER_MAX)) {
    return `الحد الأقصى لكل جواب أو صيغة ${FIB_ANSWER_MAX} حرفاً`;
  }
  return "";
}

export function fibIsCorrect(question, text) {
  const key = fibNormalize(text);
  if (!key || !question) return false;
  return [question.answer, ...(question.alts || [])].some((a) => fibNormalize(a) === key);
}

/** اللاعبون الحقيقيون (بلا أجراس الفرق القديمة). */
export const fibPlayers = (st) => Object.values(st.players || {}).filter((p) => !p.pseudo && (!st.fib?.participants || st.fib.participants.includes(p.id)));

/** المتنافسون ونقاطهم، الأعلى أولاً: لاعبون، أو الفريقان في وضع الفرق. */
export function fibStandings(st) {
  const f = st.fib;
  const players = fibPlayers(st);
  const list =
    f.mode === "teams"
      ? ["a", "b"].map((t) => ({
          id: t,
          score: players.filter((p) => p.team === t).reduce((sum, p) => sum + (f.scores[p.id] || 0), 0),
        }))
      : players.map((p) => ({ id: p.id, score: f.scores[p.id] || 0 }));
  return list.sort((a, b) => b.score - a.score);
}

/** هل السؤال القادم هو الدور الأخير (فيرتفع احتمال المضاعف)؟ */
export function fibIsLastRound(st) {
  const f = st.fib;
  if (f.extra) return true;
  if (f.winMode === "rounds") return f.n + 1 >= f.rounds;
  // الفوز بالنقاط: أحدهم صار قريباً من الهدف
  const players = fibPlayers(st).length;
  const reach = Math.max(2, Math.ceil(players / 2)) * (f.mode === "teams" ? 2 : 1);
  return (fibStandings(st)[0]?.score || 0) >= f.target - reach;
}

/** احتمال أن يكون السؤال القادم مضاعفاً (٠ إلى ١). */
export function fibDoubleOdds(st) {
  const f = st.fib;
  if (f.doubleChance <= 0 || f.doublesUsed >= f.doubleMax) return 0;
  return fibIsLastRound(st) ? FIB_LAST_DOUBLE : f.doubleChance / 100;
}

function shuffled(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** أجوبة اللعبة المزيفة المتاحة: لا تطابق الصحيح ولا جواباً معروضاً. */
function spareTraps(question, options) {
  const taken = new Set(options.map((o) => fibNormalize(o.text)));
  for (const a of [question.answer, ...(question.alts || [])]) taken.add(fibNormalize(a));
  return (question.fakes || []).filter((t) => {
    const key = fibNormalize(t);
    if (!key || taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

/** يجمع الأجوبة: الصحيح + أجوبة اللاعبين (المتطابقة معاً) + مزيفات اللعبة، بترتيب عشوائي. */
export function fibBuildOptions(question, writes, rng = Math.random) {
  const groups = new Map();
  for (const [pid, w] of Object.entries(writes).sort((a, b) => a[1].at - b[1].at)) {
    const key = fibNormalize(w.text);
    if (!key || fibIsCorrect(question, w.text)) continue;
    if (!groups.has(key)) groups.set(key, { text: w.text, kind: "player", authors: [] });
    groups.get(key).authors.push(pid);
  }
  const options = [{ text: question.answer, kind: "right", authors: [] }, ...groups.values()];
  const doubled = [...groups.values()].reduce((sum, g) => sum + g.authors.length - 1, 0);
  const wanted = Math.max(doubled, FIB_MIN_OPTIONS - options.length);
  for (const text of shuffled(spareTraps(question, options), rng).slice(0, wanted)) {
    options.push({ text, kind: "trap", authors: [] });
  }
  return shuffled(options, rng).map((o, i) => ({ id: `o${i + 1}`, ...o }));
}

/** نقاط السؤال: { playerId: نقاط } */
export function fibScore(st) {
  const f = st.fib;
  const gains = {};
  const add = (id) => (gains[id] = (gains[id] || 0) + (f.isDouble ? 2 : 1));
  for (const [voter, optionId] of Object.entries(f.votes)) {
    const option = f.options.find((o) => o.id === optionId);
    if (!option || !st.players?.[voter]) continue;
    if (option.kind === "right") add(voter);
    if (option.kind !== "player" || option.authors.includes(voter)) continue;
    for (const author of option.authors) {
      if (!st.players[author]) continue;
      if (f.mode === "teams" && st.players[author].team === st.players[voter].team) continue;
      add(author);
    }
  }
  return gains;
}

/* ------------------------------- المؤقّت ------------------------------- */

function run(f, secs, now) {
  const ms = Math.max(1, secs) * 1000;
  f.timer = { running: !f.paused, total: ms, endsAt: f.paused ? 0 : now + ms, remaining: f.paused ? ms : 0 };
  f.grace = null;
}

const stop = (f) => {
  f.timer = { ...IDLE };
  f.grace = null;
};

const timeLeft = (f, now) => (f.timer.running ? Math.max(0, f.timer.endsAt - now) : f.timer.remaining);

/** بعد أن يُنهي الجميع: مهلة قصيرة ثم تنتهي المرحلة. */
function startGrace(f, now) {
  if (f.grace) return;
  const remaining = timeLeft(f, now);
  // اقفل الكتابة حتى عند بقاء أقل من مهلة كاملة. في التصويت لا توجد
  // مهلة يعيدها الحكم عند إلغاء صوت إلا إن اختُصر الوقت فعلاً.
  if (remaining > FIB_GRACE * 1000) run(f, FIB_GRACE, now);
  else if (f.phase !== "write") return;
  f.grace = { remaining };
}

const everyone = (st, online, done) => {
  const present = (online || []).filter((id) => st.players?.[id] && !st.players[id].pseudo && (!st.fib.participants || st.fib.participants.includes(id)));
  return present.length > 0 && present.every((id) => done[id]);
};

/* ------------------------------- المراحل ------------------------------- */

function startQuestion(st, p, now) {
  const f = st.fib;
  if (!p.question) return null;
  f.n += 1;
  f.question = { ...p.question };
  f.isDouble = !!p.isDouble;
  if (f.isDouble) f.doublesUsed += 1;
  f.used = p.used ? [...p.used] : [...f.used, p.question.id];
  f.writes = {};
  f.found = {};
  f.rejected = {};
  f.options = [];
  f.votes = {};
  f.gains = {};
  f.winners = [];
  f.extra = false;
  f.paused = false;
  if (f.isDouble) {
    f.phase = "intro";
    run(f, FIB_INTRO, now);
    return { text: `السؤال ${f.n}: مضاعف!`, tone: "warn", icon: "bolt" };
  }
  return startWrite(f, now);
}

function startWrite(f, now) {
  f.phase = "write";
  run(f, f.writeSecs, now);
  return { text: `السؤال ${f.n}: اكتبوا الأجوبة`, tone: "info", icon: "pen" };
}

function startVote(f, now) {
  f.phase = "vote";
  run(f, f.voteSecs, now);
  return { text: "بدأ اختيار الجواب", tone: "info", icon: "hand" };
}

function endWrite(st, p, now) {
  const f = st.fib;
  f.rejected = {};
  f.options = fibBuildOptions(f.question, f.writes, p.rng || Math.random);
  if (f.review) {
    f.phase = "review";
    stop(f);
    return { text: "الأجوبة بانتظار مراجعة الحكم", tone: "info", icon: "eye" };
  }
  return startVote(f, now);
}

function startReveal(st, now) {
  const f = st.fib;
  f.gains = fibScore(st);
  for (const [id, gain] of Object.entries(f.gains)) f.scores[id] = (f.scores[id] || 0) + gain;
  f.phase = "reveal";
  run(f, f.revealSecs, now);
  return { text: "كُشف الجواب الصحيح", tone: "success", icon: "eye" };
}

function startScore(st, now) {
  const f = st.fib;
  f.phase = "score";
  // هل حُسمت اللعبة بعد هذا السؤال؟
  const table = fibStandings(st);
  const best = table[0]?.score || 0;
  const reached = f.winMode === "points" ? best >= f.target : f.n >= f.rounds;
  const leaders = table.filter((c) => c.score === best).map((c) => c.id);
  f.extra = reached && leaders.length > 1;
  f.winners = reached && leaders.length === 1 ? leaders : [];
  run(f, f.scoreSecs, now);
  return f.extra ? { text: "تعادل! سؤال إضافي للحسم", tone: "warn", icon: "bolt" } : null;
}

function finish(st) {
  const f = st.fib;
  if (!f.winners.length) {
    const table = fibStandings(st);
    const best = table[0]?.score || 0;
    f.winners = best > 0 ? table.filter((c) => c.score === best).map((c) => c.id) : [];
  }
  f.phase = "over";
  f.extra = false;
  f.paused = false;
  stop(f);
  const names = f.winners.map((id) => (f.mode === "teams" ? st.teams[id].name : st.players[id]?.name)).filter(Boolean);
  return { text: names.length ? `انتهت اللعبة — الفائز: ${names.join(" و")}` : "انتهت اللعبة", tone: "success", icon: "trophy" };
}

/** ينتقل من المرحلة الحالية إلى التالية (انتهى الوقت أو قرّر الحكم). */
function advance(st, p, now) {
  const f = st.fib;
  if (f.phase === "intro") return startWrite(f, now);
  if (f.phase === "write") return endWrite(st, p, now);
  if (f.phase === "review") return startVote(f, now);
  if (f.phase === "vote") return startReveal(st, now);
  if (f.phase === "reveal") return startScore(st, now);
  if (f.phase === "score") return f.winners.length ? finish(st) : startQuestion(st, p, now);
  return null;
}

/**
 * يطبّق إجراءً على st.fib (يعدّل مباشرةً على نسخة أعدّها المحرك).
 * يعيد سطر سجلّ أو null.
 */
export function applyFib(st, type, p = {}) {
  const f = st.fib;
  const now = Number(p.now) || Date.now();
  const player = st.players?.[p.playerId];
  const active = FIB_ACTIVE.includes(f.phase);

  switch (type) {
    case "fibSettings": {
      for (const [key, [min, max]] of Object.entries(FIB_LIMITS)) {
        const v = Number(p[key]);
        if (p[key] != null && Number.isFinite(v)) f[key] = Math.min(max, Math.max(min, Math.round(v)));
      }
      if (typeof p.review === "boolean") f.review = p.review;
      if (Array.isArray(p.packs)) f.packs = p.packs.filter((x) => typeof x === "string").slice(0, 200);
      if (p.winMode === "points" || p.winMode === "rounds") f.winMode = p.winMode;
      // النمط لا يتبدّل أثناء لعبة جارية
      if ((p.mode === "ffa" || p.mode === "teams") && !active) f.mode = p.mode;
      return null;
    }

    case "fibStart": {
      if (active || !p.question) return null;
      f.participants = Array.isArray(p.participants) ? [...p.participants] : null;
      f.n = 0;
      f.scores = {};
      f.doublesUsed = 0;
      f.winners = [];
      f.extra = false;
      return startQuestion(st, p, now);
    }

    case "fibAdvance": {
      if (!active) return null;
      f.paused = false;
      return advance(st, p, now);
    }

    case "fibTimerEnd": {
      if (!active || !f.timer.running || now < f.timer.endsAt - 250) return null;
      return advance(st, p, now);
    }

    case "fibSwapQuestion": {
      if (!["intro", "write"].includes(f.phase) || !p.question) return null;
      f.question = { ...p.question };
      f.used = p.used ? [...p.used] : [...f.used, p.question.id];
      f.writes = {};
      f.found = {};
      f.rejected = {};
      f.paused = false;
      startWrite(f, now);
      return { text: "بُدّل السؤال", tone: "warn", icon: "swap" };
    }

    case "fibPause": {
      if (!active || f.paused) return null;
      f.paused = true;
      if (f.timer.running) f.timer = { running: false, total: f.timer.total, endsAt: 0, remaining: timeLeft(f, now) };
      return { text: "أُوقفت اللعبة مؤقتاً", tone: "warn", icon: "pause" };
    }

    case "fibResume": {
      if (!active || !f.paused) return null;
      f.paused = false;
      if (f.timer.total) f.timer = { running: true, total: f.timer.total, endsAt: now + Math.max(f.participants ? 0 : 1000, f.timer.remaining), remaining: 0 };
      return { text: "استؤنفت اللعبة", tone: "info", icon: "play" };
    }

    case "fibSubmit": {
      if (f.phase !== "write" || f.paused || f.grace || !player || f.writes[p.playerId]) return null;
      const text = fibCleanAnswer(p.text);
      if (!fibNormalize(text)) return null;
      if (fibIsCorrect(f.question, text)) {
        f.found[p.playerId] = true;
        f.rejected[p.playerId] = text;
        return { text: `${player.name} كتب الجواب الصحيح — يكتب غيره`, tone: "info", icon: "star" };
      }
      delete f.rejected[p.playerId];
      f.writes[p.playerId] = { text, at: now };
      if (everyone(st, p.online, f.writes)) startGrace(f, now);
      return null;
    }

    case "fibUnsubmit": {
      if (f.phase !== "write" || f.paused || f.grace || !f.writes[p.playerId]) return null;
      delete f.writes[p.playerId];
      return null;
    }

    case "fibVote": {
      if (f.phase !== "vote" || f.paused || !player || f.votes[p.playerId]) return null;
      if (!f.options.some((o) => o.id === p.optionId)) return null;
      f.votes[p.playerId] = p.optionId;
      if (everyone(st, p.online, f.votes)) startGrace(f, now);
      return null;
    }

    // الحكم يلغي اختيار لاعب طلب تغييره
    case "fibUnvote": {
      if (f.phase !== "vote" || !f.votes[p.playerId]) return null;
      delete f.votes[p.playerId];
      if (f.grace) {
        const ms = Math.max(8000, f.grace.remaining);
        f.timer = { running: !f.paused, total: f.timer.total > ms ? f.timer.total : f.voteSecs * 1000, endsAt: f.paused ? 0 : now + ms, remaining: f.paused ? ms : 0 };
        f.grace = null;
      }
      return { text: `أُلغي اختيار ${player?.name || "لاعب"}`, tone: "warn", icon: "undo" };
    }

    // المراجعة: دمج جوابين بالمعنى نفسه (ويضاف مزيف من اللعبة بدل المحذوف)
    case "fibMerge": {
      if (f.phase !== "review") return null;
      const from = f.options.find((o) => o.id === p.from);
      const to = f.options.find((o) => o.id === p.to);
      if (!from || !to || from === to || from.kind !== "player" || to.kind === "trap") return null;
      if (to.kind === "right") {
        // جواب صحيح بصيغة أخرى: يُحذف، وكاتبه يختار كغيره
        for (const id of from.authors) f.found[id] = true;
      } else {
        to.authors.push(...from.authors);
      }
      const at = f.options.indexOf(from);
      const rest = f.options.filter((o) => o !== from);
      const spare = spareTraps(f.question, [...rest, from])[0];
      const needed = to.kind !== "right" || rest.length < FIB_MIN_OPTIONS;
      if (spare && needed) rest.splice(at, 0, { id: from.id, text: spare, kind: "trap", authors: [] });
      f.options = rest;
      return { text: to.kind === "right" ? `«${from.text}» هو الجواب الصحيح — حُذف` : `دُمج «${from.text}» مع «${to.text}»`, tone: "info", icon: "swap" };
    }

    case "fibEnd": {
      if (!active) return null;
      f.winners = [];
      return finish(st);
    }

    case "fibReset": {
      const fresh = createFib();
      for (const key of ["mode", "winMode", "review", "packs", ...Object.keys(FIB_LIMITS)]) fresh[key] = f[key];
      fresh.used = f.used;
      st.fib = fresh;
      return { text: "لعبة جديدة من البداية", tone: "warn", icon: "undo" };
    }

    default:
      return null;
  }
}
