/**
 * ألعاب الصور الثلاث — منطق خالص (pure) مشترك بين الخادم والمتصفح.
 *
 *  - «سمّيها» (rapid): لكل فريق دور بوقت واحد، يسمّي الصور بصوت عالٍ بلا جرس.
 *    صح = نقطة وصورة تالية، تخطٍّ = صورة تالية بلا نقطة. ثم دور الفريق الثاني بيد مختلفة مساوية.
 *  - «مين شافها أول؟» (blur): التغبيش يزول مع الوقت، وأول جرس يجيب.
 *  - «قطعة قطعة» (pieces): الصورة تنكشف قطعة بعد قطعة، وأول جرس يجيب.
 *
 * في لعبتي الجرس: كل ضغطة = إجابة واحدة. الخطأ أو انتهاء مهلة الإجابة يقفل جرس الفريق كله
 * بضع ثوانٍ (بلا خصم) ويستأنف الكشف. اكتمال الصورة ثم «فرصة الضغط الأخيرة» بلا جواب = بلا نقطة.
 * لكل لعبة نتيجتها: نقطة لكل إجابة صحيحة، والأعلى بعد آخر صورة يأخذ نقطة السهرة. التعادل ممكن.
 *
 * العشوائية (ترتيب الصور واللقطة وترتيب القطع) والوقت `now` يجهّزها الخادم ويمرّرها في payload.
 */

/** مفتاح اللعبة في السهرة ← طريقة اللعب. */
export const PHOTO_GAMES = { photoName: "rapid", photoBlur: "blur", photoPieces: "pieces" };
export const PHOTO_MODES = ["rapid", "blur", "pieces"];
// العناوين الأصلية لبعض اللوحات أطول من مئة حرف. نفس الحد في الجوال والخادم.
export const PHOTO_ANSWER_LENGTH = 160;
export const PHOTO_TITLES = { rapid: "سمّيها", blur: "مين شافها أول؟", pieces: "قطعة قطعة" };
export const PHOTO_AUDIENCES = { general: "عادية", enthusiast: "متمرسة" };

/** حدود الإعدادات بالثواني (والشبكة بعدد القطع في الضلع). */
export const PHOTO_LIMITS = {
  rapid: [15, 180, 15],
  blur: [5, 60, 5],
  piece: [1, 10, 1],
  answer: [3, 30, 1],
  penalty: [0, 30, 1],
  final: [3, 30, 1],
  grid: [3, 6, 1],
};

/** المراحل التي تكون فيها المباراة جارية والفرق مقفلة. */
export const PHOTO_ACTIVE = ["rapid", "handoff", "reveal", "answer", "result"];

export const PHOTO_RULES = {
  rapid: [
    "لكل فريق دور بالوقت نفسه",
    "سمِّ الصورة بصوت عالٍ، بلا جرس",
    "صح = نقطة، ويمكن تخطّي الصورة",
    "الفريق الثاني يأخذ صوراً مختلفة بالعدد نفسه",
    "الأكثر نقاطاً يفوز",
  ],
  blur: [
    "الصورة مغبّشة وتتضح شيئاً فشيئاً",
    "اضغط الجرس متى عرفتها، ولك إجابة واحدة",
    "الخطأ يقفل جرس فريقك بضع ثوانٍ",
    "صح = نقطة",
    "الأكثر نقاطاً بعد آخر صورة يفوز",
  ],
  pieces: [
    "الصورة تنكشف قطعة بعد قطعة",
    "اضغط الجرس متى عرفتها، ولك إجابة واحدة",
    "الخطأ يقفل جرس فريقك بضع ثوانٍ",
    "صح = نقطة",
    "الأكثر نقاطاً بعد آخر صورة يفوز",
  ],
};

const other = (t) => (t === "a" ? "b" : "a");

function defaults(mode) {
  const base = { audience: "general", packs: [], prompts: true }; // packs فارغة = كل الأقسام، prompts = السؤال على التلفاز
  if (mode === "rapid") return { ...base, rapid: 60, input: "typing" };
  const common = { ...base, rounds: 10, answer: 5, penalty: 6, final: 5 };
  return mode === "pieces" ? { ...common, piece: 2, grid: 4 } : { ...common, blur: 20 };
}

export function createPhotoGame(mode) {
  return {
    mode,
    config: defaults(mode),
    phase: "setup", // setup | rapid | handoff | reveal | answer | result | end
    participants: null, corrector: null, attempts: [], decisions: [], nextAt: 0, retried: false,
    score: { a: 0, b: 0 },
    turn: "a", // «سمّيها»: الفريق صاحب الدور
    queue: [], // أرقام الأجوبة الباقية (للحكم فقط)
    second: [], // «سمّيها»: يد الفريق الثاني
    total: 0, // عدد صور المباراة (لكل فريق في «سمّيها»)
    played: 0, // كم صورة عُرضت (للفريق الحالي في «سمّيها»)
    photo: null, // { id, answer, aliases, prompt, src, focus, author, license }
    tiles: [], // «قطعة قطعة»: ترتيب كشف القطع
    timing: null, // إعدادات الصورة الحالية (تعديل الوقت يسري على الصورة التالية)
    elapsed: 0, // ما مضى من الكشف (ms) حتى `since`
    since: 0, // متى استؤنف الكشف آخر مرة
    until: 0, // نهاية مهلة الإجابة أو دور «سمّيها»
    turnMs: 0,
    locks: { a: 0, b: 0 }, // متى يُفتح جرس كل فريق
    buzz: null, // من يجيب الآن: { id, name, team }
    pausedAt: 0, // متوقفة مؤقتاً منذ (0 = تجري)
    autoPause: false, // أوقفها الخروج منها (لا الحكم): تُستأنف وحدها عند العودة
    n: 0, // يزيد مع كل تغيير في الصورة أو الجرس (يمنع ضغطتين على قرار واحد)
    last: null, // آخر نتيجة: { kind: right|wrong|skip|timeout|none, team, name, n }
    winner: null, // a | b | null (تعادل أو لم تنتهِ)
  };
}

export function createPhotos() {
  return Object.fromEntries(PHOTO_MODES.map((m) => [m, createPhotoGame(m)]));
}

function cloneOne(g, mode) {
  const x = g || createPhotoGame(mode);
  return {
    ...createPhotoGame(mode),
    ...x,
    attempts: [...(x.attempts || [])], decisions: [...(x.decisions || [])],
    config: { ...defaults(mode), ...(x.config || {}), packs: [...(x.config?.packs || [])] },
    score: { a: 0, b: 0, ...(x.score || {}) },
    queue: [...(x.queue || [])],
    second: [...(x.second || [])],
    photo: x.photo ? { ...x.photo, aliases: [...(x.photo.aliases || [])] } : null,
    tiles: [...(x.tiles || [])],
    timing: x.timing ? { ...x.timing } : null,
    locks: { a: 0, b: 0, ...(x.locks || {}) },
    buzz: x.buzz ? { ...x.buzz } : null,
    last: x.last ? { ...x.last } : null,
  };
}

export function clonePhotos(p) {
  return Object.fromEntries(PHOTO_MODES.map((m) => [m, cloneOne(p?.[m], m)]));
}

/** مدة الكشف الكامل للصورة الحالية (ms) قبل فرصة الضغط الأخيرة. */
export function photoRevealMs(g) {
  const t = g.timing || g.config;
  if (g.mode === "blur") return (t.blur || 0) * 1000;
  // عند التوقف وعلى الجوال نعرف حجم الشبكة من دون ترتيب الكشف الخاص بالتلفاز.
  if (g.mode === "pieces") return Math.max(0, (g.tiles.length || t.grid ** 2) - 1) * (t.piece || 0) * 1000;
  return 0;
}

/** كم مضى من كشف الصورة عند `now` (ms). */
export function photoElapsed(g, now) {
  if (g.phase !== "reveal") return g.elapsed;
  return g.elapsed + Math.max(0, (g.pausedAt || now) - g.since);
}

/** موعد الحدث التالي الذي يحتاج تدخّل الخادم (0 = لا شيء). */
export function photoDeadline(g) {
  if (g.pausedAt) return 0;
  if (g.phase === "result") return g.nextAt || 0;
  if (g.phase === "answer" || g.phase === "rapid") return g.until;
  if (g.phase === "reveal") {
    const t = g.timing || g.config;
    return g.since + photoRevealMs(g) + (t.final || 0) * 1000 - g.elapsed;
  }
  return 0;
}

/** يزيح كل الأوقات (بعد إيقاف مؤقت أو تراجع) كي لا يضيع الوقت المتبقّي. */
export function shiftPhotoGame(g, delta) {
  if (!delta) return g;
  const at = (v) => (v ? v + delta : v);
  return { ...g, since: at(g.since), until: at(g.until), locks: { a: at(g.locks.a), b: at(g.locks.b) } };
}

/** ترتيب كشف القطع: القطعة الأهم أولاً (focus خانة في شبكة ٤×٤)، ثم الباقي بترتيب `order`. */
export function photoTiles(focus, grid, order) {
  const f = Number.isInteger(focus) && focus >= 0 && focus < 16 ? focus : 5;
  const row = Math.floor(((Math.floor(f / 4) + 0.5) * grid) / 4);
  const col = Math.floor((((f % 4) + 0.5) * grid) / 4);
  const first = row * grid + col;
  const rest = (order || []).filter((i) => Number.isInteger(i) && i >= 0 && i < grid * grid && i !== first);
  return [first, ...new Set(rest)];
}

/** هل الـ payload صورة صالحة للسؤال التالي في الطابور؟ */
function validPhoto(g, photo) {
  return !!photo && typeof photo.src === "string" && typeof photo.answer === "string" && photo.id === g.queue[0];
}

function showPhoto(g, p) {
  const now = Number(p.now) || 0;
  g.attempts = [];
  g.nextAt = 0;
  g.queue.shift();
  g.photo = {
    id: p.photo.id,
    answer: p.photo.answer,
    aliases: [...(p.photo.aliases || [])].map(String),
    near: [...(p.photo.near || [])],
    prompt: String(p.photo.prompt || ""),
    src: p.photo.src,
    focus: p.photo.focus,
    author: String(p.photo.author || ""),
    license: String(p.photo.license || ""),
  };
  g.timing = { ...g.config };
  g.elapsed = 0;
  g.since = now;
  g.buzz = null;
  g.locks = { a: 0, b: 0 };
  g.played += 1;
  g.n += 1;
  if (g.mode === "pieces") {
    const grid = g.timing.grid;
    const tiles = Array.isArray(p.tiles) && p.tiles.length === grid * grid ? p.tiles : photoTiles(g.photo.focus, grid, []);
    g.tiles = tiles.length === grid * grid ? [...tiles] : Array.from({ length: grid * grid }, (_, i) => i);
  } else g.tiles = [];
  if (g.mode !== "rapid") g.phase = "reveal";
}

function finishMatch(g) {
  g.phase = "end";
  g.photo = null;
  g.buzz = null;
  g.tiles = [];
  g.pausedAt = 0;
  g.autoPause = false;
  g.n += 1;
  g.winner = g.score.a === g.score.b ? null : g.score.a > g.score.b ? "a" : "b";
}

function matchResult(g, name, title) {
  return g.winner
    ? { text: `${name(g.winner)} فاز بـ «${title}» ${g.score[g.winner]}–${g.score[other(g.winner)]}`, tone: "win", icon: "trophy" }
    : { text: `«${title}»: تعادل ${g.score.a}–${g.score.b}`, tone: "info", icon: "trophy" };
}

/** نهاية دور فريق في «سمّيها». */
function rapidDone(g, now) {
  g.photo = null;
  g.n += 1;
  g.corrector = null;
  if (g.participants) {
    g.phase = "result";
    g.nextAt = now + 6000;
    return;
  }
  if (g.turn === "a") {
    g.phase = "handoff";
    g.pausedAt = 0;
    g.autoPause = false;
  } else finishMatch(g);
}

function wrong(g, at, kind) {
  const team = g.buzz.team;
  g.locks[team] = at + (g.timing?.penalty || 0) * 1000;
  g.last = { kind, team, name: g.buzz.name, n: g.n };
  g.buzz = null;
  g.since = at;
  g.phase = "reveal";
  g.n += 1;
}

const clampSetting = (key, v) => {
  const [min, max, step] = PHOTO_LIMITS[key];
  const n = Math.round(Number(v) / step) * step;
  return Math.max(min, Math.min(max, n));
};

/**
 * يطبّق إجراء ألعاب الصور على حالة السهرة `st` (يعدّلها مباشرة — الاستنساخ يتم قبلها).
 * p.mode يحدّد اللعبة، وp.now وقت الخادم. بلا playerId = الحكم (أو الخادم).
 * يعيد سجلّاً اختيارياً { text, tone, icon } أو null.
 */
export function applyPhotos(st, type, p = {}) {
  if (!st.photos) st.photos = createPhotos();
  const mode = PHOTO_MODES.includes(p.mode) ? p.mode : null;
  if (!mode) return null;
  const g = st.photos[mode];
  const now = Number(p.now) || 0;
  const name = (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");
  const title = PHOTO_TITLES[mode];
  // قرار الحكم على صورة/جرس قديم (ضغطتان سريعتان) يُتجاهل
  const stale = p.n != null && Number(p.n) !== g.n;

  switch (type) {
    case "photosConfig": {
      const playing = g.phase !== "setup" && g.phase !== "end";
      // «سمّيها» أثناء اللعب: اليدان والمدة ثابتة كي يتساوى الفريقان
      const fixed = playing && mode === "rapid";
      if (!fixed) {
        if (mode === "rapid" && ["typing", "spoken"].includes(p.input)) g.config.input = p.input;
        if (p.audience && PHOTO_AUDIENCES[p.audience]) g.config.audience = p.audience;
        if (Array.isArray(p.packs)) g.config.packs = p.packs.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
        if (mode !== "rapid" && Number.isFinite(Number(p.rounds))) {
          const max = Number.isFinite(Number(p.poolSize)) ? Number(p.poolSize) : 999;
          g.config.rounds = Math.max(0, Math.min(max, Math.round(Number(p.rounds))));
        }
        if (mode === "pieces" && p.grid != null) g.config.grid = clampSetting("grid", p.grid);
        if (mode === "rapid" && p.rapid != null) g.config.rapid = clampSetting("rapid", p.rapid);
        // أثناء لعبتي الجرس: تغيّر الأقسام أو العدد يعيد بناء الصور الباقية (من الخادم)
        if (playing && Array.isArray(p.queue)) {
          g.queue = p.queue.map(String).filter((id) => id !== g.photo?.id);
          g.total = g.played + g.queue.length;
        }
      }
      // الأوقات تُعدَّل أثناء اللعب أيضاً، وتسري على الصورة التالية
      for (const key of ["answer", "penalty", "final", "piece", "blur"]) {
        if (p[key] != null && key in g.config) g.config[key] = clampSetting(key, p[key]);
      }
      if (typeof p.prompts === "boolean") g.config.prompts = p.prompts;
      return null;
    }

    // بداية المباراة: الطابور والصورة الأولى من الخادم
    case "photosStart": {
      if (g.phase !== "setup" && g.phase !== "end") return null;
      const queue = Array.isArray(p.queue) ? p.queue.map(String) : [];
      const second = Array.isArray(p.second) ? p.second.map(String) : [];
      if (!queue.length || (mode === "rapid" && second.length !== queue.length)) return null;
      const keep = { config: g.config, n: g.n };
      st.photos[mode] = { ...createPhotoGame(mode), ...keep };
      const x = st.photos[mode];
      x.participants = p.participants || null;
      x.corrector = p.corrector || null;
      x.queue = queue;
      x.second = second;
      x.total = queue.length;
      if (!validPhoto(x, p.photo)) return null;
      showPhoto(x, p);
      if (mode === "rapid") {
        x.phase = "rapid";
        x.turnMs = x.config.rapid * 1000;
        x.until = now + x.turnMs;
        return { text: `«${title}»: دور ${name("a")}`, tone: "a", icon: "play" };
      }
      return { text: `بدأت «${title}» · ${x.total} صورة`, tone: "info", icon: "play" };
    }

    case "photosAttempt": {
      if (!g.participants || stale || g.pausedAt || now >= g.until || !["rapid", "answer"].includes(g.phase)) return null;
      const pl = st.players[p.playerId];
      g.attempts.push({ playerId: pl.id, team: pl.team, name: pl.name, text: p.text, at: now, status: p.status, n: g.n });
      if (p.status === "correct") return applyPhotos(st, "photosRight", p);
      if (g.phase === "rapid") return null;
      if (p.status === "near" && !g.retried) { g.retried = true; return null; }
      return applyPhotos(st, "photosWrong", p);
    }
    case "photosRing": {
      const pl = p.playerId ? st.players?.[p.playerId] : null;
      if (!pl || (pl.team !== "a" && pl.team !== "b")) return null;
      if (mode === "rapid" || g.phase !== "reveal" || g.pausedAt || now < (g.locks[pl.team] || 0)) return null;
      g.elapsed = photoElapsed(g, now);
      g.retried = false;
      g.buzz = { id: pl.id, name: pl.name || "لاعب", team: pl.team };
      g.phase = "answer";
      g.until = now + (g.timing?.answer || 5) * 1000;
      g.n += 1;
      return { text: `${g.buzz.name} ضغط الجرس (${name(pl.team)})`, tone: pl.team, icon: "bell" };
    }

    case "photosRight":
    case "photosSkip":
    case "photosWrong": {
      if (stale) return null;
      // موقوفة: الحكم يحسم الإجابة الجارية فقط (بعد تراجع مثلاً)، والباقي بعد الاستئناف
      if (g.pausedAt && !(g.phase === "answer" && type !== "photosSkip")) return null;
      if (g.phase === "rapid") {
        if (type === "photosWrong") return null;
        const answer = g.photo?.answer || "";
        if (g.participants) g.decisions.push({ answer, id: g.photo.id, src: g.photo.src, n: g.n, attempts: g.attempts, right: type === "photosRight", team: g.turn });
        if (type === "photosRight") g.score[g.turn] += 1;
        g.last = { kind: type === "photosRight" ? "right" : "skip", team: g.turn, name: "", n: g.n };
        if (g.queue.length && validPhoto(g, p.photo)) showPhoto(g, p);
        else rapidDone(g, now);
        return type === "photosRight"
          ? { text: `«${answer}» صح · نقطة لـ ${name(g.last.team)}`, tone: g.last.team, icon: "check" }
          : { text: `تخطّي «${answer}»${p.by ? ` (${String(p.by).slice(0, 30)})` : ""}`, tone: "info", icon: "skip" };
      }
      // الحكم يتخطّى الصورة في لعبتي الجرس: بلا نقطة، والتالية مباشرة
      if (type === "photosSkip") {
        if (g.phase !== "reveal" && g.phase !== "answer") return null;
        const answer = g.photo?.answer || "";
        g.last = { kind: "skip", team: null, name: "", n: g.n };
        if (g.queue.length && validPhoto(g, p.photo)) showPhoto(g, p);
        else {
          finishMatch(g);
          return { text: `تخطّي «${answer}» · ${matchResult(g, name, title).text}`, tone: "info", icon: "skip" };
        }
        return { text: `تخطّي «${answer}»`, tone: "info", icon: "skip" };
      }
      if (g.phase !== "answer" || !g.buzz) return null;
      if (type === "photosRight") {
        const b = g.buzz;
        g.score[b.team] += 1;
        g.last = { kind: "right", team: b.team, name: b.name, n: g.n };
        g.phase = "result";
        if (g.participants) g.nextAt = now + 5000;
        g.buzz = null;
        g.pausedAt = 0;
        g.autoPause = false;
        g.n += 1;
        return { text: `«${g.photo.answer}» صح من ${b.name} · نقطة لـ ${name(b.team)}`, tone: b.team, icon: "check" };
      }
      const b = g.buzz;
      // موقوفة: يُحسب الخطأ من لحظة الإيقاف، فيبقى الكشف والقفل كما كانا عند الاستئناف
      wrong(g, g.pausedAt || now, "wrong");
      return { text: `إجابة ${b.name} خطأ · جرس ${name(b.team)} مقفول`, tone: "warn", icon: "close" };
    }

    // الحكم يكشف الصورة بلا نقطة (لا أحد عرفها)
    case "photosReveal": {
      if (stale || (g.phase !== "reveal" && g.phase !== "answer")) return null;
      g.phase = "result";
      g.buzz = null;
      g.pausedAt = 0;
      g.autoPause = false;
      g.last = { kind: "none", team: null, name: "", n: g.n };
      g.n += 1;
      return { text: `«${g.photo.answer}» بلا نقطة`, tone: "info", icon: "eye" };
    }

    case "photosNext": {
      if (stale) return null;
      if (g.phase === "handoff") {
        if (!p.photo || p.photo.id !== g.second[0]) return null;
        g.turn = "b";
        g.corrector = p.corrector || null;
        g.decisions = [];
        g.queue = g.second;
        g.second = [];
        g.played = 0;
        if (!validPhoto(g, p.photo)) return null;
        showPhoto(g, p);
        g.phase = "rapid";
        g.until = now + g.turnMs;
        return { text: `«${title}»: دور ${name("b")}`, tone: "b", icon: "play" };
      }
      if (g.phase !== "result") return null;
      if (mode === "rapid" && g.participants) {
        g.nextAt = 0;
        if (g.turn === "a") g.phase = "handoff";
        else finishMatch(g);
        return null;
      }
      if (g.queue.length && validPhoto(g, p.photo)) {
        showPhoto(g, p);
        return null;
      }
      finishMatch(g);
      return matchResult(g, name, title);
    }

    // الخادم: انتهت مهلة الإجابة، أو دور «سمّيها»، أو فرصة الضغط الأخيرة
    case "photosTick": {
      if (g.pausedAt) return null;
      if (g.phase === "answer" && now >= g.until) {
        const b = g.buzz;
        wrong(g, g.until, "timeout");
        return { text: `انتهت مهلة ${b.name} · جرس ${name(b.team)} مقفول`, tone: "warn", icon: "timer" };
      }
      if (g.phase === "rapid" && now >= g.until) {
        const team = g.turn;
        if (g.participants && g.photo) g.decisions.push({ answer: g.photo.answer, id: g.photo.id, src: g.photo.src, n: g.n, attempts: g.attempts, right: false, team });
        rapidDone(g, now);
        if (g.phase === "end") return matchResult(g, name, title);
        return { text: `انتهى دور ${name(team)} · ${g.score[team]} نقطة`, tone: team, icon: "timer" };
      }
      if (g.phase === "reveal") {
        const t = g.timing || g.config;
        if (photoElapsed(g, now) >= photoRevealMs(g) + (t.final || 0) * 1000) {
          g.phase = "result";
          if (g.participants) g.nextAt = now + 5000;
          g.last = { kind: "none", team: null, name: "", n: g.n };
          g.n += 1;
          return { text: `«${g.photo.answer}» بلا نقطة · لم يضغط أحد`, tone: "info", icon: "eye" };
        }
      }
      return null;
    }

    case "photosPause": {
      if (g.pausedAt || !["rapid", "reveal", "answer"].includes(g.phase)) return null;
      g.pausedAt = now;
      g.autoPause = !!p.quiet;
      return p.quiet ? null : { text: `أُوقفت «${title}» مؤقتاً`, tone: "info", icon: "pause" };
    }

    case "photosResume": {
      // العودة إلى اللعبة لا تلغي إيقافاً اختاره الحكم
      if (!g.pausedAt || (p.quiet && !g.autoPause)) return null;
      const delta = Math.max(0, now - g.pausedAt);
      Object.assign(g, shiftPhotoGame(g, delta), { pausedAt: 0, autoPause: false });
      return p.quiet ? null : { text: `استؤنفت «${title}»`, tone: "info", icon: "play" };
    }

    // تعديل يدوي من الحكم (+١ / −١) أثناء المباراة أو بعد نهايتها (تُعاد النتيجة)
    case "photosAdjust": {
      if (g.phase === "setup") return null;
      const team = p.team === "b" ? "b" : "a";
      const d = Number(p.delta) > 0 ? 1 : -1;
      if (d < 0 && !g.score[team]) return null;
      g.score[team] += d;
      if (g.phase === "end") g.winner = g.score.a === g.score.b ? null : g.score.a > g.score.b ? "a" : "b";
      return { text: `تعديل يدوي في «${title}»: ${name(team)} ${d > 0 ? "+1" : "⁦-1⁩"}`, tone: "warn", icon: "pen" };
    }

    // العودة للإعداد (الإعدادات تبقى)
    case "photosReset": {
      st.photos[mode] = { ...createPhotoGame(mode), config: g.config, n: g.n + 1 };
      return null;
    }

    default:
      return null;
  }
}
