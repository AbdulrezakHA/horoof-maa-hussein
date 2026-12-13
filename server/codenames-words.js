/**
 * كلمات «الأسماء السرّية»
 * -----------------------
 * كل مجموعة = ملف TSV داخل `presets/الأسماء_السرية/` واسم الملف هو اسم المجموعة.
 *   السطر الأول (اختياري):  # أيقونة: lock
 *   كل سطر:  الكلمة <TAB> موضوعات مفصولة بفاصلة (اختياري) <TAB> العائلة (اختياري)
 *     - الموضوع: صلة متوسطة (نسر: طيور، سماء) — نوزّع كلمات الموضوع الواحد بين الفريقين
 *     - العائلة: صلة شديدة تكاد تكون ترادفاً (صقر، نسر = جوارح) — كلمة واحدة منها في الخريطة
 *   الأسطر الفارغة وما يبدأ بـ # تُتجاهل.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT_DIR, safeId } from "./presets.js";
import { validIcon } from "./taboo-packs.js";
import { drawAnswerKey } from "../shared/draw.js";
import { CODENAMES_SIZE, codenamesKinds } from "../shared/codenames.js";

export const CODENAMES_DIR = path.join(ROOT_DIR, "presets", "الأسماء_السرية");

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const DEFAULT_ICON = "lock";
const MAX_WORD = 16;
const MAX_TAG = 24;

/** «طيور، سماء» ← ["طيور","سماء"] */
export function splitThemes(text) {
  const out = [];
  for (const t of String(text || "").split(/[،,;؛|]/)) {
    const v = clean(t).slice(0, MAX_TAG);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** يوحّد المدخل: نص أو { word, themes, family }. */
export function entryOf(x) {
  if (typeof x === "string") return { word: clean(x), themes: [], family: "" };
  return {
    word: clean(x?.word),
    themes: Array.isArray(x?.themes) ? splitThemes(x.themes.join("،")) : splitThemes(x?.themes),
    family: clean(x?.family).slice(0, MAX_TAG),
  };
}

/** يحلّل نص مجموعة إلى { icon, entries: [{word, themes, family}], words: [string], warnings }. */
export function parseCodenamesWords(text) {
  let icon = "";
  const entries = [];
  const warnings = [];
  const seen = new Set();
  String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    if (raw.trim().startsWith("#")) {
      const m = raw.trim().match(/^#\s*أيقونة\s*[:：]\s*(.+)$/);
      if (m) icon = validIcon(m[1]);
      return;
    }
    const cells = raw.split("\t");
    const e = entryOf({ word: cells[0], themes: cells[1], family: cells[2] });
    const key = drawAnswerKey(e.word);
    if (!key) return;
    if (e.word.length > MAX_WORD) return warnings.push(`السطر ${i + 1}: «${e.word}» طويلة (${MAX_WORD} حرفاً على الأكثر)`);
    if (seen.has(key)) return warnings.push(`السطر ${i + 1}: «${e.word}» مكررة`);
    seen.add(key);
    entries.push(e);
  });
  return { icon, entries, words: entries.map((e) => e.word), warnings };
}

export function serializeCodenames({ icon, entries, words }) {
  const out = [];
  if (icon) out.push(`# أيقونة: ${validIcon(icon)}`);
  out.push("# الكلمة <TAB> الموضوعات (بفاصلة) <TAB> العائلة");
  for (const x of entries || words || []) {
    const e = entryOf(x);
    if (!e.word) continue;
    const cells = [e.word, e.themes.join("، "), e.family];
    while (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
    out.push(cells.join("\t"));
  }
  return out.join("\n") + "\n";
}

const fileOf = (id) => path.join(CODENAMES_DIR, safeId(id) + ".tsv");

export function loadCodenamesPack(id) {
  try {
    return { id, ...parseCodenamesWords(fs.readFileSync(fileOf(id), "utf8")) };
  } catch {
    return { id, icon: "", entries: [], words: [], warnings: [] };
  }
}

export function listCodenamesPacks() {
  fs.mkdirSync(CODENAMES_DIR, { recursive: true });
  return fs
    .readdirSync(CODENAMES_DIR)
    .filter((f) => f.endsWith(".tsv"))
    .map((f) => {
      const id = f.slice(0, -4);
      const { icon, entries, warnings } = loadCodenamesPack(id);
      return { id, name: id, icon: icon || DEFAULT_ICON, total: entries.length, themed: entries.filter((e) => e.themes.length).length, warnings: warnings.length };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export function saveCodenamesPack(id, data) {
  fs.mkdirSync(CODENAMES_DIR, { recursive: true });
  fs.writeFileSync(fileOf(id), serializeCodenames(data), "utf8");
  return loadCodenamesPack(id);
}

export function deleteCodenamesPack(id) {
  fs.rmSync(fileOf(id), { force: true });
}

/** كل مدخلات المجموعات المختارة (فارغة = الكل)، بلا تكرار بينها. */
export function loadCodenamesWords(packs = []) {
  let files = [];
  try {
    files = fs.readdirSync(CODENAMES_DIR).filter((f) => f.endsWith(".tsv")).sort();
  } catch {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const file of files) {
    const id = file.slice(0, -4);
    if (packs.length && !packs.includes(id)) continue;
    for (const e of parseCodenamesWords(fs.readFileSync(path.join(CODENAMES_DIR, file), "utf8")).entries) {
      const key = drawAnswerKey(e.word);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
    }
  }
  return out;
}

function shuffled(list, rnd = crypto.randomInt) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** إعدادات التوزيع المترابط. */
export const LINKED = { themes: 3, perTheme: [4, 5] };

/**
 * يختار ٢٥ مدخلاً ويوزّع عليها الأنواع.
 * - لا كلمتان من عائلة واحدة.
 * - مترابط: ٣ موضوعات، من كل موضوع ٤–٥ كلمات موزّعة بين الفريقين (واحدة لكلٍّ على الأقل)،
 *   والسوداء داخل أحدها، والباقي عشوائي.
 * يعيد [{ word, kind }] أو null.
 */
export function pickCodenamesCards(pool, startTeam, { linked = true, rnd = crypto.randomInt } = {}) {
  if (pool.length < CODENAMES_SIZE) return null;
  const chosen = [];
  const keys = new Set();
  const families = new Set();
  const free = (e) => !keys.has(drawAnswerKey(e.word)) && !(e.family && families.has(e.family));
  const take = (e) => {
    keys.add(drawAnswerKey(e.word));
    if (e.family) families.add(e.family);
  };

  const kinds = shuffled(codenamesKinds(startTeam), rnd);
  const draw = (k) => {
    const i = kinds.indexOf(k);
    return i < 0 ? null : kinds.splice(i, 1)[0];
  };

  if (linked) {
    const byTheme = new Map();
    for (const e of pool) for (const t of e.themes) (byTheme.get(t) || byTheme.set(t, []).get(t)).push(e);
    const themes = shuffled([...byTheme.keys()].filter((t) => byTheme.get(t).length >= LINKED.perTheme[0]), rnd);
    const groups = [];
    for (const t of themes) {
      if (groups.length >= LINKED.themes) break;
      const [lo, hi] = LINKED.perTheme;
      const want = lo + rnd(hi - lo + 1);
      const got = [];
      for (const e of shuffled(byTheme.get(t), rnd)) {
        if (got.length >= want) break;
        if (!free(e)) continue;
        take(e);
        got.push(e);
      }
      if (got.length >= lo) groups.push(got);
      else for (const e of got) keys.delete(drawAnswerKey(e.word)), e.family && families.delete(e.family);
    }
    const blackAt = groups.length ? rnd(groups.length) : -1;
    groups.forEach((g, gi) => {
      // عدل بين الفريقين: من كل موضوع العدد نفسه لكلٍّ منهما (١ أو ٢)، والسوداء في موضوع واحد،
      // والفرد الباقي محايد — فلا يأخذ فريق كلمات متشابهة أكثر من الآخر
      const mine = [];
      if (gi === blackAt) mine.push(draw("black"));
      const each = Math.max(1, Math.floor((g.length - mine.length) / 2));
      for (let i = 0; i < each; i++) mine.push(draw("a"), draw("b"));
      while (mine.length < g.length) mine.push(draw("neutral") || draw("a") || draw("b"));
      shuffled(mine, rnd).forEach((kind, i) => chosen.push({ word: g[i].word, kind }));
    });
  }

  // الباقي عشوائي، ويُفضَّل ما لا يشارك موضوعات المجموعات (كي لا يزيد التشابه عند فريق دون آخر)
  const linkedThemes = new Set(chosen.flatMap((c) => pool.find((e) => e.word === c.word)?.themes || []));
  const rest = shuffled(pool, rnd);
  const fill = (ok) => {
    for (const e of rest) {
      if (!kinds.length) break;
      if (!free(e) || !ok(e)) continue;
      take(e);
      chosen.push({ word: e.word, kind: kinds.shift() });
    }
  };
  fill((e) => !e.themes.some((t) => linkedThemes.has(t)));
  fill(() => true);
  if (chosen.length < CODENAMES_SIZE) return null;
  return shuffled(chosen, rnd);
}

/**
 * خريطة جديدة: ٢٥ كلمة بأنواعها، والفريق البادئ.
 * seen: كلمات ظهرت في هذه السهرة (تُستبعد حتى تنفد الكلمات ثم تبدأ الدورة من جديد).
 * يعيد null إن قلّت الكلمات عن ٢٥.
 */
export function dealCodenames(packs = [], { linked = true, seen = null, load = loadCodenamesWords } = {}) {
  let pool = load(packs);
  if (pool.length < CODENAMES_SIZE && packs.length) pool = load([]);
  if (pool.length < CODENAMES_SIZE) return null;
  let fresh = seen ? pool.filter((e) => !seen.has(drawAnswerKey(e.word))) : pool;
  if (fresh.length < CODENAMES_SIZE) {
    seen?.clear();
    fresh = pool;
  }
  const startTeam = crypto.randomInt(2) === 0 ? "a" : "b";
  // عدّة خرائط مرشّحة، ونأخذ أعدلها: أقرب عدد «أزواج متشابهة» بين كلمات الفريقين
  const themes = new Map(fresh.map((e) => [e.word, e.themes || []]));
  const similar = (cards, kind) => {
    const w = cards.filter((c) => c.kind === kind).map((c) => themes.get(c.word) || []);
    let n = 0;
    for (let x = 0; x < w.length; x++) for (let y = x + 1; y < w.length; y++) if (w[x].some((t) => w[y].includes(t))) n++;
    return n;
  };
  let cards = null;
  let best = Infinity;
  for (let i = 0; i < 12 && best > 0; i++) {
    const c = pickCodenamesCards(fresh, startTeam, { linked });
    if (!c) break;
    const gap = Math.abs(similar(c, "a") - similar(c, "b"));
    if (gap < best) [cards, best] = [c, gap];
  }
  cards ||= pickCodenamesCards(fresh, startTeam, { linked: false });
  if (!cards) return null;
  for (const k of cards) seen?.add(drawAnswerKey(k.word));
  return { startTeam, cards };
}
