/**
 * كلمات «خربشة»
 * -------------
 * كل موضوع = ملف TSV داخل `presets/خربشة/` واسم الملف هو اسم الموضوع.
 *   السطر الأول (اختياري):  # أيقونة: paw
 *   كل سطر: الكلمة <TAB> الدرجة (1 | 2 | 3) <TAB> صيغ مقبولة (اختيارية، مفصولة بفاصلة أو TAB)
 *   الأسطر الفارغة وما يبدأ بـ # تُتجاهل.
 *
 * الكلمة التي رُسمت تُحفظ في data/draw-used.json (لكل جهاز) ولا تعود حتى تنفد درجتها.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT_DIR, safeId } from "./presets.js";
import { validIcon } from "./taboo-packs.js";
import { drawAnswerKey } from "../shared/draw.js";
import { variants, hasLongForm, DRAW_ANSWER_LENGTH } from "../shared/answers.js";

export const DRAW_DIR = path.join(ROOT_DIR, "presets", "خربشة");

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

const DEFAULT_ICON = "brush";

/** يحلّل نص موضوع إلى { icon, cards: [{ word, level, alts }], warnings }. */
export function parseDrawWords(text) {
  let icon = "";
  const cards = [];
  const warnings = [];
  const seen = new Set();
  String(text || "").replace(/^﻿/, "").split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    if (raw.trim().startsWith("#")) {
      const m = raw.trim().match(/^#\s*أيقونة\s*[:：]\s*(.+)$/);
      if (m) icon = validIcon(m[1]);
      return;
    }
    const [first, lv, ...rest] = raw.split("\t").map(clean);
    const level = Number(String(lv || "").replace(/[١٢٣]/, (d) => "١٢٣".indexOf(d) + 1));
    const key = drawAnswerKey(first);
    if (!key || ![1, 2, 3].includes(level)) return warnings.push(`السطر ${i + 1}: كلمة بلا درجة صحيحة (1 أو 2 أو 3)`);
    if (seen.has(key)) return warnings.push(`السطر ${i + 1}: «${first}» مكررة`);
    seen.add(key);
    const near = variants(rest.filter(x => x.startsWith("~")).map(x => x.slice(1)).join(","));
    const alts = variants(rest.filter(x => !x.startsWith("~")).join(","));
    cards.push({ word: first, level, alts, ...(near.length ? { near } : {}) });
  });
  return { icon, cards, warnings };
}

export function serializeDraw({ icon, cards }) {
  const out = [];
  if (icon) out.push(`# أيقونة: ${validIcon(icon)}`);
  out.push("# الكلمة\tالدرجة (1 سهلة · 2 متوسطة · 3 صعبة)\tصيغ مقبولة");
  for (const c of cards || []) {
    const word = clean(c.word);
    const level = Number(c.level);
    if (!word || ![1, 2, 3].includes(level)) continue;
    if (hasLongForm({ ...c, word }, DRAW_ANSWER_LENGTH)) {
      throw new Error(`السطر ${out.length + 1}: الحد الأقصى لكل صيغة ${DRAW_ANSWER_LENGTH} حرفاً`);
    }
    const alts = (c.alts || []).map(clean).filter(Boolean).join("، ");
    const near = variants(c.near).map(clean).join("، ");
    out.push([word, level, alts, near ? `~${near}` : ""].join("\t").trimEnd());
  }
  return out.join("\n") + "\n";
}

const fileOf = (id) => path.join(DRAW_DIR, safeId(id) + ".tsv");

export function loadDrawPack(id) {
  try {
    return { id, ...parseDrawWords(fs.readFileSync(fileOf(id), "utf8")) };
  } catch {
    return { id, icon: "", cards: [], warnings: [] };
  }
}

export function listDrawPacks() {
  fs.mkdirSync(DRAW_DIR, { recursive: true });
  return fs
    .readdirSync(DRAW_DIR)
    .filter((f) => f.endsWith(".tsv"))
    .map((f) => {
      const id = f.slice(0, -4);
      const { icon, cards, warnings } = loadDrawPack(id);
      const levels = [1, 2, 3].map((l) => cards.filter((c) => c.level === l).length);
      return { id, name: id, icon: icon || DEFAULT_ICON, total: cards.length, levels, warnings: warnings.length };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export function saveDrawPack(id, data) {
  fs.mkdirSync(DRAW_DIR, { recursive: true });
  fs.writeFileSync(fileOf(id), serializeDraw(data), "utf8");
  return loadDrawPack(id);
}

export function deleteDrawPack(id) {
  fs.rmSync(fileOf(id), { force: true });
}

/** كل كلمات المواضيع المختارة (فارغة = الكل)، بلا تكرار بين المواضيع. */
export function loadDrawWords(topics = [], exclude = null) {
  let files = [];
  try {
    files = fs.readdirSync(DRAW_DIR).filter((f) => f.endsWith(".tsv")).sort();
  } catch {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const file of files) {
    const topic = file.slice(0, -4);
    if (topic === exclude || topics.length && !topics.includes(topic)) continue;
    for (const c of parseDrawWords(fs.readFileSync(path.join(DRAW_DIR, file), "utf8")).cards) {
      const id = drawAnswerKey(c.word);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ ...c, id, topic });
    }
  }
  return out;
}

/**
 * موزّع الكلمات. file: ملف المستعمَل، أو null للذاكرة وحدها (--no-save).
 */
export function createDrawDealer({ file = null, load = loadDrawWords } = {}) {
  let used = new Set();
  if (file) {
    try {
      used = new Set(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {
      /* لا ملف بعد */
    }
  }
  const save = () => {
    if (!file) return;
    try {
      fs.writeFileSync(file, JSON.stringify([...used]));
    } catch (err) {
      console.log("  [!]  تعذّر حفظ كلمات «خربشة» المستعملة:", err.message);
    }
  };

  return {
    /** ثلاث كلمات، واحدة من كل درجة، دون ما في avoid. يعيد null إن نقصت درجة. */
    deal(topics = [], avoid = []) {
      const words = load(topics);
      const skip = new Set(avoid);
      const out = [];
      for (const level of [1, 2, 3]) {
        const all = words.filter((w) => w.level === level);
        let pool = all.filter((w) => !used.has(w.id) && !skip.has(w.id));
        if (!pool.length) {
          // نفدت الدرجة: تعود كلها
          for (const w of all) used.delete(w.id);
          pool = all.filter((w) => !skip.has(w.id));
          if (!pool.length) pool = all;
          save();
        }
        if (!pool.length) return null;
        out.push(pool[crypto.randomInt(pool.length)]);
      }
      return out;
    },
    markUsed(id) {
      if (!id || used.has(id)) return;
      used.add(id);
      save();
    },
    isUsed: (id) => used.has(id),
  };
}
