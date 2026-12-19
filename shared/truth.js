/**
 * «كذبة ولا حقيقة؟» — منطق خالص (pure) مشترك بين الخادم والمتصفح.
 *
 *  - لكل فريق دور بوقت واحد. تظهر معلومة، وأي لاعب من فريق الدور يختار من جواله: حقيقة أم كذبة.
 *  - اللعبة تحكم فوراً: صح = +1، خطأ = −1 (لا تنزل النقاط تحت الصفر)، ولا تخطّي.
 *  - يد الفريق الثاني مختلفة بالعدد نفسه، والمعلومة رقم N عند الفريقين بالمستوى نفسه.
 *  - الأعلى بعد الدورين يأخذ نقطة السهرة. التعادل ممكن.
 *
 * الطابوران والوقت `now` يجهّزها الخادم ويمرّرها في payload.
 */

export const TRUTH_LEVELS = { easy: "سهل", medium: "متوسط", hard: "صعب" };
/** الخليط الافتراضي: من كل عشر معلومات ستّ سهلة وثلاث متوسطة وواحدة صعبة. */
export const TRUTH_MIX = { easy: 6, medium: 3, hard: 1 };
export const TRUTH_LIMITS = { seconds: [30, 180, 15] };

/** المراحل التي تكون فيها المباراة جارية والفرق مقفلة. */
export const TRUTH_ACTIVE = ["turn", "handoff"];

export const TRUTH_RULES = [
  "لكل فريق دور بالوقت نفسه",
  "تظهر معلومة: حقيقة أم كذبة؟",
  "أي لاعب من فريق الدور يجيب من جواله",
  "صح = +1، خطأ = −1 (لا تنزل تحت الصفر)، ولا تخطّي",
  "الأكثر نقاطاً يفوز",
];

export function truthRules(t, hosted = false) {
  if (t.config.input !== "spoken") return TRUTH_RULES;
  const who = hosted ? "لاعب من فريقه" : "الحكم";
  return TRUTH_RULES.map((rule, i) => i === 2 ? `فريق الدور يجيب شفهياً، ويسجّل ${who} اختياره` : rule);
}

const other = (t) => (t === "a" ? "b" : "a");
const LEVEL_KEYS = Object.keys(TRUTH_LEVELS);

export function createTruth() {
  return {
    config: { seconds: 60, level: "mix", packs: [], input: "phone" }, // packs فارغة = كل الأقسام
    phase: "setup", // setup | turn | handoff | end
    score: { a: 0, b: 0 },
    stats: { a: { right: 0, wrong: 0 }, b: { right: 0, wrong: 0 } },
    turn: "a",
    participants: null, // تُثبّت عند بدء مباراة المضيف فقط، لا عند تسليم الدور أو استئنافه
    recorder: null, // يسجّل اختيار فريقه الشفهي فقط، من دون الاطّلاع على الحل
    queue: [], // معلومات الفريق الحالي الباقية (للحكم فقط): { id, text, truth, why, level }
    second: [], // يد الفريق الثاني
    total: 0, // طول يد كل فريق
    played: 0, // كم معلومة ظهرت للفريق الحالي
    item: null, // المعلومة الحالية (الجواب والسبب للحكم وحده)
    until: 0, // نهاية الدور
    turnMs: 0,
    pausedAt: 0, // متوقفة مؤقتاً منذ (0 = تجري)
    autoPause: false, // أوقفها الخروج منها (لا الحكم): تُستأنف وحدها عند العودة
    n: 0, // يزيد مع كل معلومة (يمنع جوابين على معلومة واحدة)
    last: null, // آخر جواب: { kind: right|wrong, team, name, text, truth, why, n }
    winner: null,
  };
}

const cloneItem = (x) => (x ? { ...x } : null);

export function cloneTruth(t) {
  const x = t || createTruth();
  const base = createTruth();
  return {
    ...base,
    ...x,
    config: { ...base.config, ...(x.config || {}), packs: [...(x.config?.packs || [])] },
    score: { a: 0, b: 0, ...(x.score || {}) },
    stats: { a: { right: 0, wrong: 0, ...(x.stats?.a || {}) }, b: { right: 0, wrong: 0, ...(x.stats?.b || {}) } },
    queue: (x.queue || []).map(cloneItem),
    second: (x.second || []).map(cloneItem),
    item: cloneItem(x.item),
    last: x.last ? { ...x.last } : null,
  };
}

/** موعد نهاية الدور الذي يحتاج تدخّل الخادم (0 = لا شيء). */
export function truthDeadline(t) {
  return t.phase === "turn" && !t.pausedAt ? t.until : 0;
}

/** كم بقي من الدور (ms) عند `now`. */
export function truthLeft(t, now) {
  if (t.phase !== "turn") return 0;
  return Math.max(0, t.until - (t.pausedAt || now));
}

/** يزيح وقت الدور (بعد إيقاف مؤقت أو تراجع) كي لا يضيع الوقت المتبقّي. */
export function shiftTruth(t, delta) {
  if (!delta || !t.until) return t;
  return { ...t, until: t.until + delta };
}

const validItem = (x) => !!x && typeof x.text === "string" && x.text && typeof x.truth === "boolean";
const readItem = (x) => ({
  id: String(x.id || x.text),
  text: String(x.text).slice(0, 220),
  truth: !!x.truth,
  why: String(x.why || "").slice(0, 220),
  level: LEVEL_KEYS.includes(x.level) ? x.level : "easy",
});

function showNext(t) {
  t.item = t.queue.shift() || null;
  if (t.item) t.played += 1;
  t.n += 1;
}

function finish(t) {
  t.recorder = null;
  t.phase = "end";
  t.item = null;
  t.pausedAt = 0;
  t.autoPause = false;
  t.n += 1;
  t.winner = t.score.a === t.score.b ? null : t.score.a > t.score.b ? "a" : "b";
}

/** نهاية دور فريق: الوقت انتهى أو نفدت يده. */
function turnDone(t) {
  t.recorder = null;
  t.item = null;
  t.n += 1;
  if (t.turn === "a") {
    t.phase = "handoff";
    t.pausedAt = 0;
    t.autoPause = false;
  } else finish(t);
}

function matchResult(t, name) {
  return t.winner
    ? { text: `${name(t.winner)} فاز بـ «كذبة ولا حقيقة؟» ${t.score[t.winner]}–${t.score[other(t.winner)]}`, tone: "win", icon: "trophy" }
    : { text: `«كذبة ولا حقيقة؟»: تعادل ${t.score.a}–${t.score.b}`, tone: "info", icon: "trophy" };
}

/**
 * يطبّق إجراء اللعبة على حالة السهرة `st` (يعدّلها مباشرة — الاستنساخ يتم قبلها).
 * p.now وقت الخادم. بلا playerId = الحكم (أو الخادم).
 * يعيد سجلّاً اختيارياً { text, tone, icon } أو null.
 */
export function applyTruth(st, type, p = {}) {
  if (!st.truth) st.truth = createTruth();
  const t = st.truth;
  const now = Number(p.now) || 0;
  const name = (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

  switch (type) {
    case "truthConfig": {
      // أثناء المباراة: الإعدادات ثابتة كي يتساوى الفريقان
      if (t.phase !== "setup" && t.phase !== "end") return null;
      if (Array.isArray(p.packs)) t.config.packs = p.packs.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
      if (p.level === "mix" || LEVEL_KEYS.includes(p.level)) t.config.level = p.level;
      if (["phone", "spoken"].includes(p.input)) t.config.input = p.input;
      if (p.seconds != null && Number.isFinite(Number(p.seconds))) {
        const [min, max, step] = TRUTH_LIMITS.seconds;
        t.config.seconds = Math.max(min, Math.min(max, Math.round(Number(p.seconds) / step) * step));
      }
      return null;
    }

    // بداية المباراة: اليدان من الخادم
    case "truthStart": {
      if (t.phase !== "setup" && t.phase !== "end") return null;
      const queue = Array.isArray(p.queue) ? p.queue.filter(validItem).map(readItem) : [];
      const second = Array.isArray(p.second) ? p.second.filter(validItem).map(readItem) : [];
      if (!queue.length || second.length !== queue.length) return null;
      st.truth = { ...createTruth(), config: t.config, n: t.n };
      const x = st.truth;
      x.queue = queue;
      x.second = second;
      x.total = queue.length;
      x.phase = "turn";
      x.participants = p.participants || null;
      x.recorder = p.recorder || null;
      x.turnMs = x.config.seconds * 1000;
      x.until = now + x.turnMs;
      showNext(x);
      return { text: `«كذبة ولا حقيقة؟»: دور ${name("a")}`, tone: "a", icon: "play" };
    }

    // جواب من جوال لاعب في فريق الدور (أو من الحكم بلا playerId)
    case "truthAnswer": {
      if (t.phase !== "turn" || t.pausedAt || !t.item) return null;
      if (p.n == null || Number(p.n) !== t.n) return null;
      if (now && now >= t.until) return null; // انتهى الوقت: الخادم ينهي الدور
      const pl = p.playerId ? st.players?.[p.playerId] : null;
      if (t.participants && !t.participants.includes(p.playerId)) return null;
      if (p.playerId && (!pl || pl.team !== t.turn || (t.config.input === "spoken" && t.recorder !== p.playerId))) return null;
      if (typeof p.pick !== "boolean") return null;
      const item = t.item;
      const ok = p.pick === item.truth;
      // النقاط لا تنزل تحت الصفر
      const delta = ok ? 1 : t.score[t.turn] > 0 ? -1 : 0;
      t.score[t.turn] += delta;
      t.stats[t.turn][ok ? "right" : "wrong"] += 1;
      t.last = { kind: ok ? "right" : "wrong", team: t.turn, name: pl?.name || "", text: item.text, truth: item.truth, why: item.why, n: t.n, delta };
      if (t.queue.length) showNext(t);
      else turnDone(t);
      const verdict = item.truth ? "حقيقة" : "كذبة";
      const log = { text: `${ok ? "صح" : "خطأ"}${pl ? ` من ${pl.name}` : ""}: «${item.text}» ${verdict} · ${ok ? "+1" : delta ? "⁦-1⁩" : "0"} لـ ${name(t.last.team)}`, tone: ok ? t.last.team : "warn", icon: ok ? "check" : "close" };
      if (t.phase === "end") return matchResult(t, name);
      return log;
    }

    // دور الفريق الثاني
    case "truthNext": {
      if (t.phase !== "handoff") return null;
      t.turn = "b";
      t.recorder = p.recorder || null;
      t.queue = t.second;
      t.second = [];
      t.played = 0;
      t.phase = "turn";
      t.until = now + t.turnMs;
      showNext(t);
      if (!t.item) {
        finish(t);
        return matchResult(t, name);
      }
      return { text: `«كذبة ولا حقيقة؟»: دور ${name("b")}`, tone: "b", icon: "play" };
    }

    // الخادم: انتهى وقت الدور
    case "truthTick": {
      if (t.phase !== "turn" || t.pausedAt || now < t.until) return null;
      const team = t.turn;
      turnDone(t);
      if (t.phase === "end") return matchResult(t, name);
      return { text: `انتهى دور ${name(team)} · ${t.score[team]} نقطة`, tone: team, icon: "timer" };
    }

    case "truthPause": {
      if (t.pausedAt || t.phase !== "turn") return null;
      t.pausedAt = now;
      t.autoPause = !!p.quiet;
      return p.quiet ? null : { text: "أُوقفت «كذبة ولا حقيقة؟» مؤقتاً", tone: "info", icon: "pause" };
    }

    case "truthResume": {
      // العودة إلى اللعبة لا تلغي إيقافاً اختاره الحكم
      if (!t.pausedAt || (p.quiet && !t.autoPause)) return null;
      const delta = Math.max(0, now - t.pausedAt);
      if (p.recorder) t.recorder = p.recorder;
      Object.assign(t, shiftTruth(t, delta), { pausedAt: 0, autoPause: false });
      return p.quiet ? null : { text: "استؤنفت «كذبة ولا حقيقة؟»", tone: "info", icon: "play" };
    }

    // تعديل يدوي من الحكم (+١ / −١) أثناء المباراة أو بعد نهايتها (تُعاد النتيجة)
    case "truthAdjust": {
      if (t.phase === "setup") return null;
      const team = p.team === "b" ? "b" : "a";
      const d = Number(p.delta) > 0 ? 1 : -1;
      if (d < 0 && t.score[team] <= 0) return null;
      t.score[team] += d;
      if (t.phase === "end") t.winner = t.score.a === t.score.b ? null : t.score.a > t.score.b ? "a" : "b";
      return { text: `تعديل يدوي في «كذبة ولا حقيقة؟»: ${name(team)} ${d > 0 ? "+1" : "⁦-1⁩"}`, tone: "warn", icon: "pen" };
    }

    // العودة للإعداد (الإعدادات تبقى)
    case "truthReset": {
      st.truth = { ...createTruth(), config: t.config, n: t.n + 1 };
      return null;
    }

    default:
      return null;
  }
}
