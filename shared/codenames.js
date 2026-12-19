/**
 * لعبة «الأسماء السرّية» — منطق خالص (pure) مشترك بين الخادم والمتصفح.
 *
 * القواعد:
 *  - ٢٥ كلمة: ٩ للفريق البادئ و٨ للآخر و٧ محايدة وواحدة سوداء.
 *  - لكل فريق جاسوس يرى المفتاح، ويعطي تلميحاً من كلمة واحدة وعدداً.
 *  - لاعبو الفريق يرشّحون من جوالاتهم، وأي لاعب منهم يؤكّد الكشف (والحكم يكشف أيضاً).
 *  - كلمة الخصم أو المحايدة تنهي الدور، والسوداء خسارة فورية.
 *  - في الدور حتى «العدد + ١» تخمين، و«نكتفي» بعد تخمين صحيح واحد على الأقل.
 *  - من يكشف كل كلماته يفوز.
 *
 * العشوائية (الكلمات، الأنواع، الفريق البادئ، الجاسوس بالقرعة) يجهّزها الخادم ويمرّرها في payload.
 */
import { drawAnswerKey } from "./draw.js";

export const CODENAMES_SIZE = 25;
export const CODENAMES_SECONDS = { min: 0, max: 300, step: 15 };
/** المراحل التي تكون فيها اللعبة جارية والفرق مقفلة. */
export const CODENAMES_ACTIVE = ["clue", "guess"];
export const CODENAMES_RULES = [
  "الجاسوس يعطي كلمة واحدة وعدداً فقط، بلا إشارات",
  "ممنوع أن يكون التلميح كلمة من الشبكة",
  "كلمة الخصم أو المحايدة تنهي دوركم",
  "البطاقة السوداء خسارة فورية",
  "لكم حتى العدد + ١ تخمين في الدور",
  "يفوز أول فريق يكشف كل كلماته",
];

const IDLE = { running: false, total: 0, endsAt: 0, remaining: 0 };
const other = (t) => (t === "a" ? "b" : "a");

export function createCodenames() {
  return {
    phase: "setup", // setup | clue | guess | over
    clueMode: "typed", // typed: الجاسوس يكتب على جواله · voice: يقوله والحكم يدخل العدد
    spySeconds: 60, // ٠ = بلا وقت
    packs: [], // المجموعات المفعّلة (فارغة = الكل)
    linked: true, // كلمات مترابطة: موضوعات مشتركة بين الفريقين · false = عشوائية تماماً
    spies: { a: null, b: null }, // { id, name, team }
    cards: [], // { word, kind: 'a'|'b'|'neutral'|'black', open, by }
    startTeam: null,
    turnTeam: null,
    clue: null, // { word, count, by }
    guesses: 0, // ما كُشف في هذا الدور
    votes: {}, // playerId ← رقم البطاقة المرشّحة
    reveals: 0, // عدد مرات الكشف (يمنع تأكيدين متزامنين)
    last: null, // آخر كشف: { i, ok, kind, team, by, n }
    turn: 0,
    participants: null,
    paused: false,
    awaiting: false,
    history: [], // أدوار الخريطة: { team, word, count, picks: [{ word, kind }], end: pass|timeout|null }
    timer: { ...IDLE },
    winner: null,
    winReason: null, // words | black
  };
}

export function cloneCodenames(c) {
  const x = c || createCodenames();
  return {
    ...x,
    packs: [...(x.packs || [])],
    spies: { a: x.spies?.a ? { ...x.spies.a } : null, b: x.spies?.b ? { ...x.spies.b } : null },
    cards: (x.cards || []).map((k) => ({ ...k })),
    clue: x.clue ? { ...x.clue } : null,
    votes: { ...(x.votes || {}) },
    last: x.last ? { ...x.last } : null,
    history: (x.history || []).map((h) => ({ ...h, picks: (h.picks || []).map((k) => ({ ...k })) })),
    timer: { ...(x.timer || IDLE) },
  };
}

/** كم بقي لكل فريق من كلماته. */
export function codenamesLeft(c) {
  // من لا يرى المفتاح يصله العدد جاهزاً من الخادم
  if (c?.left) return { ...c.left };
  const left = { a: 0, b: 0 };
  for (const k of c?.cards || []) if (!k.open && (k.kind === "a" || k.kind === "b")) left[k.kind] += 1;
  return left;
}

/** أقصى عدد تخمينات في الدور الحالي (null = لا تلميح بعد). */
export const codenamesMaxGuesses = (c) => (c?.clue ? c.clue.count + 1 : null);

/** هل هذا اللاعب جاسوس فريقه الآن؟ */
export function isCodenamesSpy(st, playerId) {
  const pl = playerId ? st?.players?.[playerId] : null;
  return !!pl && (pl.team === "a" || pl.team === "b") && st.codenames?.spies?.[pl.team]?.id === playerId;
}

/** أنواع البطاقات لبداية جديدة: ٩ للبادئ و٨ للآخر و٧ محايدة وسوداء. */
export function codenamesKinds(startTeam) {
  return [
    ...Array(9).fill(startTeam),
    ...Array(8).fill(other(startTeam)),
    ...Array(7).fill("neutral"),
    "black",
  ];
}

/** التلميح كلمة واحدة: بلا مسافات، ولا تطابق كلمة مخفية في الشبكة. يعيد نص الخطأ أو "". */
export function codenamesClueError(c, word) {
  const w = String(word || "").trim();
  if (!w) return "اكتب كلمة التلميح";
  if (/\s/.test(w)) return "التلميح كلمة واحدة فقط";
  if (w.length > 32) return "التلميح طويل";
  const key = drawAnswerKey(w);
  if (!key) return "اكتب كلمة التلميح";
  if ((c?.cards || []).some((k) => !k.open && drawAnswerKey(k.word) === key)) return "التلميح كلمة من الشبكة";
  return "";
}

const validCards = (cards, startTeam) => {
  if (!Array.isArray(cards) || cards.length !== CODENAMES_SIZE) return false;
  const want = { a: 0, b: 0, neutral: 7, black: 1 };
  want[startTeam] = 9;
  want[other(startTeam)] = 8;
  const got = { a: 0, b: 0, neutral: 0, black: 0 };
  const words = new Set();
  for (const k of cards) {
    if (!k?.word || !(k.kind in got)) return false;
    got[k.kind] += 1;
    words.add(k.word);
  }
  return words.size === CODENAMES_SIZE && Object.keys(want).every((k) => want[k] === got[k]);
};

function startTimer(secs) {
  const total = Math.max(1, Number(secs) || 1);
  return { running: true, total, endsAt: Date.now() + total * 1000, remaining: 0 };
}

function beginClue(c, team) {
  c.turnTeam = team;
  c.phase = "clue";
  c.clue = null;
  c.guesses = 0;
  c.votes = {};
  c.turn += 1;
  c.awaiting = !!c.participants;
  c.timer = c.spySeconds > 0 && !c.awaiting ? startTimer(c.spySeconds) : { ...IDLE };
}

function finish(c, winner, reason) {
  c.winner = winner;
  c.winReason = reason;
  c.phase = "over";
  c.votes = {};
  c.timer = { ...IDLE };
}

/** سطر الدور الحالي في سجلّ الأدوار (يُنشأ عند أول حاجة إليه). */
function turnLog(c, team) {
  c.history ||= [];
  let h = c.history[c.history.length - 1];
  if (!h || h.turn !== c.turn) {
    h = { turn: c.turn, team, word: "", count: 0, picks: [], end: null };
    c.history.push(h);
  }
  return h;
}

/** يكشف البطاقة i لفريق الدور، ويعيد سجلّ الكشف. */
function reveal(c, i, by, name) {
  const card = c.cards[i];
  const team = c.turnTeam;
  card.open = true;
  card.by = team;
  c.guesses += 1;
  c.reveals += 1;
  c.votes = {};
  const ok = card.kind === team;
  c.last = { i, ok, kind: card.kind, team, by: by || "", n: c.reveals };
  turnLog(c, team).picks.push({ word: card.word, kind: card.kind });

  if (card.kind === "black") {
    finish(c, other(team), "black");
    return { text: `«${card.word}» البطاقة السوداء! ${name(c.winner)} فاز بـ «الأسماء السرّية»`, tone: "win", icon: "trophy" };
  }
  const left = codenamesLeft(c);
  if ((card.kind === "a" || card.kind === "b") && left[card.kind] === 0) {
    finish(c, card.kind, "words");
    return { text: `${name(c.winner)} كشف كل كلماته وفاز بـ «الأسماء السرّية»`, tone: "win", icon: "trophy" };
  }
  if (!ok) {
    const what = card.kind === "neutral" ? "محايدة" : `لـ ${name(card.kind)}`;
    beginClue(c, other(team));
    return { text: `«${card.word}» ${what} — الدور لـ ${name(c.turnTeam)}`, tone: "warn", icon: "close" };
  }
  if (c.guesses >= codenamesMaxGuesses(c)) {
    beginClue(c, other(team));
    return { text: `«${card.word}» صح، وانتهت تخميناتهم — الدور لـ ${name(c.turnTeam)}`, tone: team, icon: "check" };
  }
  return { text: `«${card.word}» صح لـ ${name(team)}`, tone: team, icon: "check" };
}

/**
 * يطبّق إجراء «الأسماء السرّية» على حالة السهرة `st` (يعدّلها مباشرة — الاستنساخ يتم قبلها).
 * الإجراءات القادمة من الجوال تحمل playerId ويُتحقَّق منها هنا؛ بلا playerId = الحكم.
 * يعيد سجلّاً اختيارياً { text, tone, icon } أو null.
 */
export function applyCodenames(st, type, p = {}) {
  if (!st.codenames) st.codenames = createCodenames();
  const c = st.codenames;
  const name = (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");
  const player = p.playerId ? st.players?.[p.playerId] : null;
  if (p.playerId && !player) return null;
  if (player && c.participants && (c.paused || c.awaiting || !c.participants.includes(player.id))) return null;

  switch (type) {
    case "codenamesConfig": {
      if (p.clueMode === "typed" || p.clueMode === "voice") c.clueMode = p.clueMode;
      if (Number.isFinite(Number(p.spySeconds))) {
        const s = Math.round(Number(p.spySeconds) / CODENAMES_SECONDS.step) * CODENAMES_SECONDS.step;
        c.spySeconds = Math.max(CODENAMES_SECONDS.min, Math.min(CODENAMES_SECONDS.max, s));
      }
      if (Array.isArray(p.packs)) c.packs = p.packs.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
      if (typeof p.linked === "boolean") c.linked = p.linked;
      return null;
    }

    // تعيين الجاسوس (يدوياً أو بالقرعة) أو إلغاؤه
    case "codenamesSpy": {
      // spy: null = إلغاء · undefined = القرعة لم تجد أحداً
      // (يُسمح أثناء اللعب: جاسوس انقطع جواله فيعيّن الحكم بديلاً)
      if (p.spy === undefined) return null;
      const team = p.team === "b" ? "b" : "a";
      const pl = p.spy?.id ? st.players?.[p.spy.id] : null;
      if (p.spy && (!pl || pl.team !== team)) return null;
      c.spies[team] = pl ? { id: pl.id, name: pl.name || "لاعب", team } : null;
      return pl ? { text: `جاسوس ${name(team)}: ${c.spies[team].name}`, tone: team, icon: "eye" } : null;
    }

    // خريطة جديدة: الكلمات وأنواعها والفريق البادئ من الخادم
    case "codenamesNew": {
      const start = p.startTeam === "b" ? "b" : "a";
      if (p.participants && p.spies) c.spies = p.spies;
      if (!c.spies.a || !c.spies.b || !validCards(p.cards, start)) return null;
      const keep = { clueMode: c.clueMode, spySeconds: c.spySeconds, packs: c.packs, linked: c.linked !== false, spies: c.spies, turn: c.turn, reveals: c.reveals };
      st.codenames = { ...createCodenames(), ...keep };
      const n = st.codenames;
      n.participants = p.participants || null;
      n.cards = p.cards.map((k) => ({ word: String(k.word), kind: k.kind, open: false, by: null }));
      n.startTeam = start;
      beginClue(n, start);
      return { text: `خريطة جديدة — يبدأ ${name(start)}`, tone: start, icon: "lock" };
    }

    case "codenamesClue": {
      if (c.phase !== "clue") return null;
      if (player && (c.spies[c.turnTeam]?.id !== p.playerId || (c.clueMode !== "typed" && !c.participants))) return null;
      if (c.participants && c.timer.running && Date.now() >= c.timer.endsAt) return null;
      const left = codenamesLeft(c)[c.turnTeam];
      if (c.participants && !Number.isInteger(p.count)) return null;
      const count = Math.round(Number(p.count));
      if (!Number.isFinite(count) || count < 1 || count > left) return null;
      let word = c.participants && c.clueMode === "voice" ? "" : String(p.word || "").trim();
      // بالصوت: الحكم قد يكتفي بالعدد
      if (word || (player && c.clueMode === "typed")) {
        if (codenamesClueError(c, word)) return null;
      }
      word = word.slice(0, 32);
      c.clue = { word, count, by: c.spies[c.turnTeam]?.name || "" };
      Object.assign(turnLog(c, c.turnTeam), { word, count });
      c.phase = "guess";
      c.awaiting = !!c.participants;
      c.guesses = 0;
      c.votes = {};
      c.timer = { ...IDLE };
      return { text: `تلميح ${name(c.turnTeam)}: ${word ? `«${word}» ` : ""}${count}`, tone: c.turnTeam, icon: "megaphone" };
    }

    // ترشيح بطاقة (أو سحب الترشيح بالضغط عليها ثانية)
    case "codenamesVote": {
      if (c.phase !== "guess" || !player || player.team !== c.turnTeam || c.spies[c.turnTeam]?.id === p.playerId) return null;
      const i = Number(p.i);
      if (!c.cards[i] || c.cards[i].open) return null;
      if (c.votes[p.playerId] === i) delete c.votes[p.playerId];
      else c.votes[p.playerId] = i;
      return null;
    }

    case "codenamesConfirm": {
      if (c.phase !== "guess") return null;
      const i = Number(p.i);
      if (!c.cards[i] || c.cards[i].open) return null;
      // رقم الكشف يمنع لاعبين من كشف بطاقتين بضغطتين متزامنتين
      if (p.n != null && Number(p.n) !== c.reveals) return null;
      if (player) {
        if (player.team !== c.turnTeam || c.spies[c.turnTeam]?.id === p.playerId) return null;
        if (!Object.values(c.votes).includes(i)) return null; // تُكشف البطاقة المرشّحة فقط
      }
      return reveal(c, i, player?.name || "", name);
    }

    // «نكتفي»: من الجوال بعد تخمين واحد على الأقل، والحكم متى شاء
    case "codenamesPass": {
      if (c.phase !== "guess" && !(c.phase === "clue" && !player)) return null;
      if (player && (player.team !== c.turnTeam || c.spies[c.turnTeam]?.id === p.playerId || c.guesses < 1)) return null;
      const from = c.turnTeam;
      turnLog(c, from).end = p.disputed ? "disputed" : "pass";
      c.disputedTurn = p.disputed ? c.turn : null;
      beginClue(c, other(from));
      return { text: `${name(from)} أنهى دوره — الدور لـ ${name(c.turnTeam)}`, tone: "info", icon: "swap" };
    }

    case "codenamesTimerEnd": {
      if (c.phase !== "clue" || !c.timer.running) return null;
      const from = c.turnTeam;
      turnLog(c, from).end = "timeout";
      beginClue(c, other(from));
      return { text: `انتهى وقت جاسوس ${name(from)} — الدور لـ ${name(c.turnTeam)}`, tone: "warn", icon: "timer" };
    }

    case "codenamesPause": {
      if (c.participants && CODENAMES_ACTIVE.includes(c.phase)) {
        c.paused = true;
        if (c.timer.running) c.timer = { ...IDLE, total: c.timer.total, remaining: Math.max(0, c.timer.endsAt - Date.now()) };
        return null;
      }
      if (!c.timer.running) return null;
      c.timer = { ...IDLE, total: c.timer.total, remaining: Math.max(1000, c.timer.endsAt - Date.now()) };
      return null;
    }

    case "codenamesResume": {
      if (c.participants && (c.paused || c.awaiting)) {
        if (c.phase === "clue" && c.spySeconds) {
          c.timer = c.awaiting ? startTimer(c.spySeconds) : { running: true, total: c.timer.total, endsAt: Date.now() + c.timer.remaining, remaining: 0 };
        }
        c.paused = c.awaiting = false;
        return null;
      }
      if (c.phase !== "clue" || c.timer.running || !c.timer.remaining) return null;
      c.timer = { running: true, total: c.timer.total, endsAt: Date.now() + c.timer.remaining, remaining: 0 };
      return null;
    }

    // العودة لشاشة الإعداد (الإعدادات والجواسيس تبقى)
    case "codenamesReset": {
      const keep = { clueMode: c.clueMode, spySeconds: c.spySeconds, packs: c.packs, linked: c.linked !== false, spies: c.spies, turn: c.turn, reveals: c.reveals };
      st.codenames = { ...createCodenames(), ...keep };
      return null;
    }

    default:
      return null;
  }
}
