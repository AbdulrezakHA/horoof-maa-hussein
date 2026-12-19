/**
 * أسئلة «الجواب المخادع»
 * ----------------------
 * كل مجموعة = ملف TSV داخل `presets/الجواب_المخادع/` واسم الملف هو اسم المجموعة.
 *
 *   السطر الأول (اختياري):  # أيقونة: mask
 *   كل سطر بعده (مفصول بـ Tab):
 *     السؤال  الجواب  مزيف١ … مزيف٦  المستوى («صعب» أو فارغ)  صيغ أخرى مقبولة (تفصلها /)
 *
 * الأسئلة الصعبة وحدها تظهر كأسئلة مضاعفة.
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, safeId } from "./presets.js";
import { validIcon } from "./ghareeb-words.js";
import { fibNormalize, fibLengthIssue } from "../shared/fib.js";

export const FIB_DIR = path.join(ROOT_DIR, "presets", "الجواب_المخادع");
export const FIB_FAKES = 6;
const EXT = ".tsv";
const DEFAULT_ICON = "mask";

function ensureDir() {
  if (!fs.existsSync(FIB_DIR)) fs.mkdirSync(FIB_DIR, { recursive: true });
}

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

/** ينظّف سؤالاً، ويعيد { question } أو { error }. */
function readQuestion(raw) {
  const text = clean(raw.text);
  const answer = clean(raw.answer);
  if (!text) return { error: "سؤال بلا نص" };
  if (!fibNormalize(answer)) return { error: `«${text}» بلا جواب` };
  const alts = (Array.isArray(raw.alts) ? raw.alts : []).map(clean).filter(Boolean);
  const taken = new Set([answer, ...alts].map(fibNormalize));
  const fakes = [];
  for (const f of (Array.isArray(raw.fakes) ? raw.fakes : []).map(clean)) {
    const key = fibNormalize(f);
    if (!key || taken.has(key)) continue;
    taken.add(key);
    fakes.push(f);
  }
  if (!fakes.length) return { error: `«${text}» بلا أجوبة مزيفة` };
  return { question: { text, answer, alts, fakes: fakes.slice(0, FIB_FAKES), hard: !!raw.hard } };
}

/** يحلّل نص مجموعة إلى { icon, questions, warnings }. */
export function parseFib(source) {
  let icon = "";
  const questions = [];
  const warnings = [];
  const seen = new Set();
  String(source || "")
    .replace(/^﻿/, "")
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
      if (!questions.length && /^(السؤال|سؤال|question)$/i.test(c[0])) return;
      const { question, error } = readQuestion({
        text: c[0],
        answer: c[1],
        fakes: c.slice(2, 2 + FIB_FAKES),
        hard: /^(صعب|hard|1)$/i.test(c[2 + FIB_FAKES] || ""),
        alts: (c[3 + FIB_FAKES] || "").split("/"),
      });
      if (error) return warnings.push(`السطر ${i + 1}: ${error}`);
      const key = fibNormalize(question.text);
      if (seen.has(key)) return warnings.push(`السطر ${i + 1}: «${question.text}» مكرّر`);
      seen.add(key);
      if (question.fakes.length < FIB_FAKES) warnings.push(`السطر ${i + 1}: «${question.text}» فيه ${question.fakes.length} أجوبة مزيفة من ${FIB_FAKES}`);
      questions.push(question);
    });
  return { icon, questions, warnings };
}

export function serializeFib({ icon, questions }) {
  const out = [];
  if (icon) out.push(`# أيقونة: ${validIcon(icon)}`);
  out.push(["# السؤال", "الجواب", ...Array.from({ length: FIB_FAKES }, (_, i) => `مزيف ${i + 1}`), "المستوى", "صيغ مقبولة"].join("\t"));
  for (const raw of questions || []) {
    const { question: q } = readQuestion(raw);
    if (!q) continue;
    const issue = fibLengthIssue(q);
    if (issue) throw new Error(`«${q.text}»: ${issue}`);
    const fakes = Array.from({ length: FIB_FAKES }, (_, i) => q.fakes[i] || "");
    out.push([q.text, q.answer, ...fakes, q.hard ? "صعب" : "", q.alts.map((a) => a.replace(/\//g, " ")).join("/")].join("\t"));
  }
  return out.join("\n") + "\n";
}

const fileOf = (id) => path.join(FIB_DIR, safeId(id) + EXT);

export function loadFib(id) {
  try {
    return { id, ...parseFib(fs.readFileSync(fileOf(id), "utf8")) };
  } catch {
    return { id, icon: "", questions: [], warnings: [] };
  }
}

export function listFibPacks() {
  ensureDir();
  return fs
    .readdirSync(FIB_DIR)
    .filter((f) => f.toLowerCase().endsWith(EXT))
    .map((f) => {
      const id = f.slice(0, -EXT.length);
      const { icon, questions, warnings } = loadFib(id);
      return { id, name: id, icon: icon || DEFAULT_ICON, total: questions.length, hard: questions.filter((q) => q.hard).length, warnings: warnings.length };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export function saveFib(id, data) {
  ensureDir();
  fs.writeFileSync(fileOf(id), serializeFib(data), "utf8");
  return loadFib(id);
}

export function deleteFib(id) {
  const f = fileOf(id);
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

/** كل أسئلة المجموعات المفعّلة (فارغة = الكل)، ولكل سؤال معرّف ثابت من نصه. */
export function buildFibDeck(activeIds = []) {
  const all = listFibPacks().map((p) => p.id);
  const ids = activeIds.filter((id) => all.includes(id));
  const deck = new Map();
  for (const pack of ids.length ? ids : all) {
    for (const q of loadFib(pack).questions) {
      if (fibLengthIssue(q)) continue;
      const id = fibNormalize(q.text);
      deck.set(id, { id, pack, ...q });
    }
  }
  return [...deck.values()];
}
