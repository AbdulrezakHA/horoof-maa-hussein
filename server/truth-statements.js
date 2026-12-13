/**
 * معلومات «كذبة ولا حقيقة؟»
 * -------------------------
 * كل قسم = ملف TSV داخل `presets/كذبة_ولا_حقيقة/` واسم الملف هو اسم القسم.
 *
 *   السطر الأول (اختياري):  # أيقونة: question
 *   كل سطر بعده (مفصول بـ Tab):
 *     المعلومة  الحكم («حقيقة» أو «كذبة»)  المستوى («سهل» / «متوسط» / «صعب»)  السبب (يظهر بعد الجواب)
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT_DIR, safeId } from "./presets.js";
import { validIcon } from "./ghareeb-words.js";
import { TRUTH_LEVELS, TRUTH_MIX } from "../shared/truth.js";

export const TRUTH_DIR = path.join(ROOT_DIR, "presets", "كذبة_ولا_حقيقة");
const EXT = ".tsv";
const DEFAULT_ICON = "question";
const LEVEL_KEYS = Object.keys(TRUTH_LEVELS);

function ensureDir() {
  if (!fs.existsSync(TRUTH_DIR)) fs.mkdirSync(TRUTH_DIR, { recursive: true });
}

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const keyOf = (text) => clean(text).replace(/[ًٌٍَُِّْـ]/g, "").replace(/[؟?.!،,«»"]/g, "").toLowerCase();

function readTruth(v) {
  if (typeof v === "boolean") return v;
  const s = clean(v);
  if (/^(حقيقة|حقيقه|صح|صحيح|true|1)$/i.test(s)) return true;
  if (/^(كذبة|كذبه|كذب|خطأ|خطا|خيال|false|0)$/i.test(s)) return false;
  return null;
}

function readLevel(v) {
  const s = clean(v);
  if (LEVEL_KEYS.includes(s)) return s;
  const found = Object.entries(TRUTH_LEVELS).find(([, ar]) => ar === s);
  return found ? found[0] : "easy";
}

/** ينظّف معلومة، ويعيد { item } أو { error }. */
function readItem(raw) {
  const text = clean(raw.text).slice(0, 220);
  if (!text) return { error: "معلومة بلا نص" };
  const truth = readTruth(raw.truth);
  if (truth == null) return { error: `«${text}» بلا حكم (حقيقة أو كذبة)` };
  return { item: { text, truth, level: readLevel(raw.level), why: clean(raw.why).slice(0, 220) } };
}

/** يحلّل نص قسم إلى { icon, items, warnings }. */
export function parseTruth(source) {
  let icon = "";
  const items = [];
  const warnings = [];
  const seen = new Set();
  String(source || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (!line) return;
      if (line.startsWith("#")) {
        const m = line.match(/^#\s*أيقونة\s*[::]\s*(.+)$/);
        if (m) icon = validIcon(m[1]);
        return;
      }
      const c = raw.split("\t").map(clean);
      if (!items.length && /^(المعلومة|معلومة|statement)$/i.test(c[0])) return;
      const { item, error } = readItem({ text: c[0], truth: c[1], level: c[2], why: c[3] });
      if (error) return warnings.push(`السطر ${i + 1}: ${error}`);
      const key = keyOf(item.text);
      if (seen.has(key)) return warnings.push(`السطر ${i + 1}: «${item.text}» مكرّرة`);
      seen.add(key);
      items.push(item);
    });
  return { icon, items, warnings };
}

export function serializeTruth({ icon, items }) {
  const out = [];
  if (icon) out.push(`# أيقونة: ${validIcon(icon)}`);
  out.push(["# المعلومة", "الحكم", "المستوى", "السبب"].join("\t"));
  for (const raw of items || []) {
    const { item: x } = readItem(raw);
    if (!x) continue;
    out.push([x.text, x.truth ? "حقيقة" : "كذبة", TRUTH_LEVELS[x.level], x.why].join("\t"));
  }
  return out.join("\n") + "\n";
}

const fileOf = (id) => path.join(TRUTH_DIR, safeId(id) + EXT);

export function loadTruth(id) {
  try {
    return { id, ...parseTruth(fs.readFileSync(fileOf(id), "utf8")) };
  } catch {
    return { id, icon: "", items: [], warnings: [] };
  }
}

export function listTruthPacks() {
  ensureDir();
  return fs
    .readdirSync(TRUTH_DIR)
    .filter((f) => f.toLowerCase().endsWith(EXT))
    .map((f) => {
      const id = f.slice(0, -EXT.length);
      const { icon, items, warnings } = loadTruth(id);
      const levels = Object.fromEntries(LEVEL_KEYS.map((k) => [k, items.filter((x) => x.level === k).length]));
      return { id, name: id, icon: icon || DEFAULT_ICON, total: items.length, truths: items.filter((x) => x.truth).length, levels, warnings: warnings.length };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export function saveTruth(id, data) {
  ensureDir();
  if (!clean(id)) throw new Error("اسم القسم مطلوب");
  fs.writeFileSync(fileOf(id), serializeTruth(data), "utf8");
  return loadTruth(id);
}

export function deleteTruth(id) {
  const f = fileOf(id);
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

/** كل معلومات الأقسام المفعّلة (فارغة = الكل)، ولكل معلومة معرّف ثابت من نصها. */
export function buildTruthDeck(activeIds = []) {
  const all = listTruthPacks().map((p) => p.id);
  const ids = activeIds.filter((id) => all.includes(id));
  const deck = new Map();
  for (const pack of ids.length ? ids : all) {
    for (const x of loadTruth(pack).items) {
      const id = keyOf(x.text);
      deck.set(id, { id, pack, ...x });
    }
  }
  return [...deck.values()];
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** كم معلومة في يد كل فريق: أكثر مما يُجاب عادةً في الوقت (جواب كل ثانيتين). */
export const truthHandSize = (seconds) => Math.max(12, Math.ceil(Number(seconds || 60) / 2));

/** مستويات خانات اليد بالخليط: النِّسب ثابتة، والبداية سهلة للإحماء. */
export function truthLevels(n, level = "mix") {
  if (LEVEL_KEYS.includes(level)) return Array(n).fill(level);
  const sum = Object.values(TRUTH_MIX).reduce((a, b) => a + b, 0);
  const out = [];
  let left = n;
  for (const k of LEVEL_KEYS.slice(1)) {
    const c = Math.round((n * TRUTH_MIX[k]) / sum);
    out.push(...Array(Math.min(c, left)).fill(k));
    left -= Math.min(c, left);
  }
  out.push(...Array(left).fill("easy"));
  shuffle(out);
  // أول خانتين سهلتان
  for (let i = 0; i < Math.min(2, n); i++) {
    if (out[i] === "easy") continue;
    const j = out.findIndex((x, k) => k >= 2 && x === "easy");
    if (j >= 0) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * يدا الفريقين بالعدد نفسه، والخانة N عند الفريقين بالمستوى نفسه.
 * ما لم يُعرض في السهرة أولاً (seen بترتيب العرض: الأقدم أولاً)، وإن نفد مستوى يُستعار من غيره.
 * يعيد { queue, second } أو null إن لم تكفِ المعلومات.
 */
export function truthHands({ packs = [], level = "mix", seconds = 60, seen = new Set() } = {}) {
  const deck = buildTruthDeck(packs);
  if (deck.length < 4) return null;
  const size = Math.min(truthHandSize(seconds), Math.floor(deck.length / 2));
  const order = new Map([...seen].map((id, i) => [id, i]));
  if (deck.filter((x) => !seen.has(x.id)).length < size * 2) for (const x of deck) seen.delete(x.id); // نفدت: دورة جديدة
  const pools = Object.fromEntries(
    LEVEL_KEYS.map((k) => {
      const of = deck.filter((x) => x.level === k);
      const fresh = shuffle(of.filter((x) => !seen.has(x.id)));
      const old = of.filter((x) => seen.has(x.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
      return [k, [...fresh, ...old]];
    })
  );
  // البديل حين ينفد مستوى: الأقرب إليه
  const near = { easy: ["easy", "medium", "hard"], medium: ["medium", "easy", "hard"], hard: ["hard", "medium", "easy"] };
  const take = (k) => {
    for (const l of near[k]) if (pools[l].length >= 2) return [pools[l].shift(), pools[l].shift()];
    return null;
  };
  const queue = [];
  const second = [];
  for (const k of truthLevels(size, level)) {
    const pair = take(k);
    if (!pair) break;
    const flip = crypto.randomInt(2);
    queue.push(pair[flip]);
    second.push(pair[1 - flip]);
  }
  if (!queue.length) return null;
  return { queue, second };
}
