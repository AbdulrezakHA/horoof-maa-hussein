/**
 * بنك ألعاب الصور: presets/الصور/catalog.json وصوره في presets/الصور/images/
 * الكتالوج للخادم وحده؛ الجوالات والتلفاز تصلها الصورة الحالية فقط، والجواب بعد الكشف.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { answerKey } from "../shared/answers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PHOTOS_DIR = path.join(__dirname, "..", "presets", "الصور");
export const PHOTOS_IMAGES = path.join(PHOTOS_DIR, "images");
const CATALOG = path.join(PHOTOS_DIR, "catalog.json");

/** أقل عدد أجوبة مختلفة ليظهر القسم وحده في مجموعة الجمهور المختارة (1 = كل قسم وحده). */
export const PHOTO_PACK_MIN = 1;
/** أقل عدد لبدء مباراة: صورتان في «سمّيها» (يد لكل فريق)، وصورة في لعبتي الجرس. */
const minFor = (mode) => (mode === "rapid" ? 2 : 1);

let cache = { stamp: "", answers: [] };

/** يقرأ الكتالوج (ويعيد قراءته إن تغيّر الملف). */
export function photoAnswers() {
  try {
    const s = fs.statSync(CATALOG);
    const stamp = `${s.mtimeMs}/${s.size}`;
    if (stamp !== cache.stamp) {
      const list = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
      cache = { stamp, answers: Array.isArray(list) ? list.filter((a) => a?.id && a.answer && Array.isArray(a.variants)) : [] };
    }
  } catch {
    cache = { stamp: "", answers: [] };
  }
  return cache.answers;
}

// يظلّ الكتالوج كاملاً للمحرّر والمطابقة، لكن لا تدخل لقطة مفقودة في القرعة.
// نفهرس المجلد عند تغيّره فقط بدلاً من فحص كل ملف عند كل انتقال سريع في سمّيها.
let playable;
function playableAnswers() {
  const catalog = photoAnswers();
  try {
    const stamp = fs.statSync(PHOTOS_IMAGES, { bigint: true }).mtimeNs;
    if (playable?.catalog === catalog && playable.stamp === stamp) return playable.answers;
    const files = new Set(fs.readdirSync(PHOTOS_IMAGES, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name));
    const answers = [];
    const keys = new Map();
    for (const a of catalog) {
      const variants = a.variants.filter(v => files.has(v?.file));
      if (!variants.length || keys.has(a.id)) continue;
      const key = answerKey(a.answer);
      if (!key) continue;
      answers.push({ ...a, variants });
      keys.set(a.id, key);
    }
    playable = { catalog, stamp, answers, keys, packs: new Map() };
    return answers;
  } catch {
    playable = null;
    return [];
  }
}

const fits = (a, mode) => !a.modes || a.modes.includes(mode);

export const PHOTO_AUDIENCE_IDS = ["general", "enthusiast"];
/** معرّف الحزمة: المجموعة والقسم معاً، مثل «general|شخصيات حقيقية». */
const packKey = (audience, id) => `${audience}|${id}`;

/**
 * كل حزم اللعبة بالمجموعتين في قائمة واحدة، ولكل حزمة مجموعتها (audience) وأرقام أجوبتها (ids).
 * الحدّ الأدنى يُحسب داخل المجموعة نفسها: قسم فيه ٩٥ جواباً للمتمرسين و٥ للعادية لا يظهر للعادية.
 * الأقسام الصغيرة لا تضيع: تجتمع في عائلتها، ثم في «منوّعات»، حتى يكتمل كل منها.
 */
export function photoPacks(mode) {
  return PHOTO_AUDIENCE_IDS.flatMap((audience) => {
    const groups = new Map();
    for (const [id, p] of packMap(mode, audience)) {
      const g = groups.get(p.id) || { ...p, id: packKey(audience, p.id), audience, ids: [] };
      g.ids.push(id);
      groups.set(p.id, g);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, count: g.ids.length }))
      .sort((x, y) => (x.mixed ? 1 : y.mixed ? -1 : y.count - x.count));
  });
}

/**
 * الحزم المختارة ← لكل جواب: من أي مجموعة تؤخذ لقطاته.
 * packs فارغة = كل حزم `audience` (السلوك القديم)، والمعرّفات القديمة بلا مجموعة تُنسب لـ`audience`.
 */
export function photoSelection(mode, packs = [], audience = "general") {
  // حزم محفوظة لم تعد موجودة (تغيّر تقسيم الأقسام) تُتجاهل، وإن لم يبقَ منها شيء = الافتراضي
  const known = new Set(photoPacks(mode).map((p) => p.id));
  const kept = packs.map((x) => (x.includes("|") ? x : packKey(audience, x))).filter((x) => known.has(x));
  const want = kept.length ? new Set(kept) : null;
  const out = new Map();
  for (const aud of PHOTO_AUDIENCE_IDS) {
    if (!want && aud !== audience) continue;
    for (const [id, p] of packMap(mode, aud)) {
      if (want && !want.has(packKey(aud, p.id))) continue;
      out.set(id, [...(out.get(id) || []), aud]);
    }
  }
  return out;
}
const MIXED = "__mixed";

/**
 * لكل جواب متاح: إلى أي قسم يُعرض. بالتدرّج — القسم وحده إن بلغ الحد الأدنى،
 * وإلا عائلته (مثل «شخصيات حقيقية») إن بلغت بما بقي فيها، وإلا «منوّعات».
 */
function packMap(mode, audience) {
  const answers = playableAnswers();
  if (!answers.length) return new Map();
  const key = `${mode}:${audience}`;
  if (playable.packs.has(key)) return playable.packs.get(key);
  // قد يحتوي كتالوج قديم على معرّفين للجواب نفسه. الأولوية للأول المتاح لهذا الجمهور والقسم.
  const seen = new Set();
  const list = answers.filter(a => {
    if (!fits(a, mode) || !a.variants.some(v => v.audience === audience)) return false;
    const name = `${a.category}|${playable.keys.get(a.id)}`;
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const count = (key) => {
    const m = new Map();
    for (const a of list) m.set(key(a), (m.get(key(a)) || 0) + 1);
    return m;
  };
  const cats = count((a) => a.category);
  const bigCat = (a) => cats.get(a.category) >= PHOTO_PACK_MIN;
  const fams = count((a) => (bigCat(a) ? null : a.family));
  const out = new Map();
  for (const a of list) {
    if (bigCat(a)) out.set(a.id, { id: a.category, name: a.category });
    else if (fams.get(a.family) >= PHOTO_PACK_MIN) out.set(a.id, { id: `family:${a.family}`, name: a.family });
    else out.set(a.id, { id: MIXED, name: "منوّعات", mixed: true });
  }
  playable.packs.set(key, out);
  return out;
}

/** الأجوبة المتاحة للمباراة من الحزم المختارة (بالمجموعتين، بلا تكرار). */
export function photoPool(mode, packs = [], audience = "general") {
  const sel = photoSelection(mode, packs, audience);
  const seen = new Set();
  return playableAnswers().filter(a => {
    const key = playable.keys.get(a.id);
    if (!sel.has(a.id) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const LEVELS = { سهل: 0, متوسط: 1, صعب: 2 };
const level = (a) => LEVELS[a.difficulty] ?? 1;

/**
 * أزواج متكافئة: كل زوج صورتان بالصعوبة نفسها (ومن القسم نفسه إن أمكن)، بترتيب عشوائي.
 * ما تبقّى فرداً يُزاوَج مع أقرب صعوبة، والفرد الأخير يُترك في `rest`.
 */
function fairPairs(list) {
  const pairs = [];
  const take = (arr) => {
    const a = shuffle(arr);
    for (; a.length >= 2; ) pairs.push([a.pop(), a.pop()]);
    return a;
  };
  const byKey = new Map();
  for (const a of list) {
    const k = `${level(a)}|${a.category}`;
    byKey.set(k, [...(byKey.get(k) || []), a]);
  }
  const loose = new Map();
  for (const items of byKey.values()) for (const a of take(items)) loose.set(level(a), [...(loose.get(level(a)) || []), a]);
  const odd = [...loose.values()].flatMap((items) => take(items)).sort((x, y) => level(x) - level(y));
  for (; odd.length >= 2; ) pairs.push([odd.shift(), odd.shift()]);
  return { pairs: shuffle(pairs), rest: odd };
}

/**
 * يرتّب طابور المباراة: ما لم يُعرض في السهرة أولاً (seen = أرقام الأجوبة المعروضة).
 * «سمّيها»: يدان بالطول نفسه، والصورة رقم N في يد الفريق الأول بصعوبة الصورة رقم N في يد الثاني
 * (ومن قسمها غالباً)، فأيّاً كانت سرعة الفريقين تتساوى صعوبة ما رآه كلٌّ منهما. والجديد قبل المعروض.
 */
export function photoQueue(mode, packs, { rounds = 0, seen = new Set(), audience = "general" } = {}) {
  const pool = photoPool(mode, packs, audience);
  if (pool.length < minFor(mode)) return null;
  const fresh = pool.filter((a) => !seen.has(a.id));
  // المعروض سابقاً بعد الجديد، والأقدم عرضاً أولاً (seen بترتيب العرض)
  const order = new Map([...seen].map((id, i) => [id, i]));
  const old = pool.filter((a) => seen.has(a.id)).sort((x, y) => order.get(x.id) - order.get(y.id));
  if (fresh.length < minFor(mode)) for (const a of pool) seen.delete(a.id); // نفدت: تبدأ الدورة من جديد
  if (mode !== "rapid") {
    const ordered = [...shuffle(fresh), ...old];
    const n = rounds > 0 ? Math.min(rounds, ordered.length) : ordered.length;
    return { queue: ordered.slice(0, n).map((a) => a.id), second: [] };
  }
  const a = fairPairs(fresh);
  const b = fairPairs([...old, ...a.rest]);
  // أزواج المعروض: الأقدم عرضاً أولاً (ما لم يُعرض في السهرة يُعامل كالأقدم)
  const age = (pair) => Math.min(...pair.map((x) => order.get(x.id) ?? -1));
  b.pairs.sort((x, y) => age(x) - age(y));
  const hands = [[], []];
  for (const pair of [...a.pairs, ...b.pairs]) {
    const flip = crypto.randomInt(2);
    hands[0].push(pair[flip].id);
    hands[1].push(pair[1 - flip].id);
  }
  return { queue: hands[0], second: hands[1] };
}

/**
 * يختار لقطة للجواب من المجموعات المسموحة (audiences): لقطة لم تُعرض في السهرة إن وُجدت
 * (history: id ← ملفات معروضة). يعيد الصورة كما تُخزَّن في الحالة (الجواب يُخفى عن غير الحكم في الخادم).
 */
export function photoPick(id, audiences, history = new Map()) {
  const a = playableAnswers().find((x) => x.id === id);
  if (!a) return null;
  const allowed = [].concat(audiences || "general");
  const shots = a.variants.filter((v) => allowed.includes(v.audience));
  if (!shots.length) return null;
  const used = history.get(id) || [];
  const unseen = shots.filter((v) => !used.includes(v.file));
  const v = unseen.length ? unseen[crypto.randomInt(unseen.length)] : shots.find((s) => s.file === used[0]) || shots[0];
  history.set(id, [...used.filter((f) => f !== v.file), v.file]);
  return {
    id: a.id,
    answer: a.answer,
    aliases: a.aliases || [],
    near: a.near || [],
    prompt: a.prompt || "",
    src: `/photos/${encodeURIComponent(v.file)}`,
    focus: v.focus,
    author: v.author || "",
    license: v.license || "",
  };
}

/** ترتيب عشوائي لقطع الشبكة (القطعة الأولى يحدّدها المحرّك من focus). */
export function photoTileOrder(grid) {
  return shuffle(Array.from({ length: grid * grid }, (_, i) => i));
}

/** قائمة حقوق الصور لصفحة /photo-credits. */
export function photoCredits() {
  return photoAnswers().flatMap((a) =>
    a.variants.map((v) => ({
      file: v.file,
      answer: a.answer,
      category: a.category,
      title: v.title || "",
      author: v.author || "",
      license: v.license || "",
      source: v.source || v.url || "",
      deed: v.deed || "",
    }))
  );
}
