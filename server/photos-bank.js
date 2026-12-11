/**
 * بنك ألعاب الصور: presets/الصور/catalog.json وصوره في presets/الصور/images/
 * الكتالوج للخادم وحده؛ الجوالات والتلفاز تصلها الصورة الحالية فقط، والجواب بعد الكشف.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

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

const shotsFor = (a, audience) => a.variants.filter((v) => v.audience === audience);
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
  const list = photoAnswers().filter((a) => fits(a, mode) && shotsFor(a, audience).length);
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
  return out;
}

/** الأجوبة المتاحة للمباراة من الحزم المختارة (بالمجموعتين، بلا تكرار). */
export function photoPool(mode, packs = [], audience = "general") {
  const sel = photoSelection(mode, packs, audience);
  return photoAnswers().filter((a) => sel.has(a.id));
}

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * يرتّب طابور المباراة: ما لم يُعرض في السهرة أولاً (seen = أرقام الأجوبة المعروضة).
 * «سمّيها»: يدان متساويتان متوازنتان في الصعوبة والقسم.
 */
export function photoQueue(mode, packs, { rounds = 0, seen = new Set(), audience = "general" } = {}) {
  const pool = photoPool(mode, packs, audience);
  if (pool.length < minFor(mode)) return null;
  const fresh = shuffle(pool.filter((a) => !seen.has(a.id)));
  const old = shuffle(pool.filter((a) => seen.has(a.id)));
  if (fresh.length < minFor(mode)) for (const a of pool) seen.delete(a.id); // نفدت: تبدأ الدورة من جديد
  const ordered = fresh.length < minFor(mode) ? shuffle(pool) : [...fresh, ...old];
  if (mode !== "rapid") {
    const n = rounds > 0 ? Math.min(rounds, ordered.length) : ordered.length;
    return { queue: ordered.slice(0, n).map((a) => a.id), second: [] };
  }
  // يد لكل فريق: نرتّب بالصعوبة والقسم ثم نوزّع بالتناوب، فتتساوى اليدان
  const even = ordered.slice(0, ordered.length - (ordered.length % 2));
  even.sort((x, y) => String(x.difficulty).localeCompare(String(y.difficulty)) || String(x.category).localeCompare(String(y.category)));
  const first = crypto.randomInt(2);
  const hands = [first, 1 - first].map((parity) => shuffle(even.filter((_, i) => i % 2 === parity)).map((a) => a.id));
  return { queue: hands[0], second: hands[1] };
}

/**
 * يختار لقطة للجواب من المجموعات المسموحة (audiences): لقطة لم تُعرض في السهرة إن وُجدت
 * (history: id ← ملفات معروضة). يعيد الصورة كما تُخزَّن في الحالة (الجواب يُخفى عن غير الحكم في الخادم).
 */
export function photoPick(id, audiences, history = new Map()) {
  const a = photoAnswers().find((x) => x.id === id);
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
