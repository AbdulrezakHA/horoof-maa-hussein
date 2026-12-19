import { cleanText, letterOfAnswer, toBaseLetter } from "./letters.js";

export const HUROOF_ANSWER_LENGTH = 120;
export const DRAW_ANSWER_LENGTH = 60;

export function variants(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[،,;؛\n]/);
  return [...new Set(list.map(x => String(x).trim()).filter(Boolean))];
}

// كتالوج الصور يحفظ مصفوفات. قد يتضمن اسم اللوحة نفسه فاصلة أو علامتي اقتباس.
export function photoFormsText(forms = []) {
  return forms.map(s => /[،,;؛"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s).join("، ");
}

export function photoForms(value) {
  if (Array.isArray(value)) return variants(value);
  const list = [];
  const s = String(value ?? "");
  let part = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && (quoted || !part.trim())) {
      if (quoted && s[i + 1] === '"') { part += ch; i++; }
      else quoted = !quoted;
    } else if (!quoted && /[،,;؛\n]/.test(ch)) {
      list.push(part);
      part = "";
    } else part += ch;
  }
  if (quoted) throw new Error("أغلق علامة الاقتباس حول الاسم الذي يحتوي على فاصلة");
  return variants([...list, part]);
}

export function answerKey(value) {
  return cleanText(String(value || "").normalize("NFKC").toLowerCase()).split(/[^\p{L}\p{N}]+/u)
    .map(word => word.replace(/^ال(?=[ء-ي]{2})/, ""))
    .map(word => Array.from(word, ch => toBaseLetter(ch) || ch).join(""))
    .join("").replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 1632));
}

export const correctForms = card => [card.answer || card.word, ...variants(card.aliases ?? card.alts)].filter(Boolean);
// للعرض السريع على جوال المصحّح فقط؛ احتفظ بكل الكتابات في البنك وفهرس المطابقة.
export function displayAliases(card) {
  const seen = new Set([answerKey(card.answer)]);
  return (card.aliases || []).filter(form => {
    const key = answerKey(form);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export const hasLongForm = (card, limit) => [...correctForms(card), ...variants(card.near)].some(x => x.length > limit);
export const fitsLetter = (card, letter) => !!letter && correctForms(card).some(form => letterOfAnswer(form) === letter);
const precise = text => cleanText(String(text).normalize("NFKC").toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, "");
// «أديسون/إديسون» و«الثورة الصناعية/ثورة صناعية» لا تشبهان «فأس/فاس».
// لا نجرّد لقباً مفرداً من «الـ» إذا كان اسماً مستقلاً في البنك (كويت/الكويت).
function equivalentSpelling(form, raw, main) {
  const spelling = s => precise(s).replace(/إ/g, "أ");
  if (spelling(form) === spelling(raw)) return true;
  if (!main && !/\s/.test(form)) return false;
  const bare = s => spelling(cleanText(s).replace(/(^|\s)ال(?=[ء-ي]{2})/g, "$1"));
  return bare(form) === bare(raw);
}
const bankForms = new WeakMap();

export function answerIndex(cards) {
  const index = new Map();
  const exact = new Map();
  const near = new Set();
  bankForms.set(index, { exact, near });
  for (const card of cards) {
    for (const form of variants(card.near)) near.add(answerKey(form));
    for (const form of correctForms(card)) {
      const key = answerKey(form);
      if (!key) continue;
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(card.answer || card.word);
      if (!exact.has(key)) exact.set(key, new Set());
      exact.get(key).add(form);
    }
  }
  return index;
}

export function conflicts(card, index) {
  const own = new Set();
  const issues = new Set();
  for (const form of correctForms(card)) {
    const key = answerKey(form);
    if (!key || own.has(key)) issues.add(`صيغة مكررة أو فارغة بعد التوحيد: «${form}»`);
    own.add(key);
    for (const other of index?.get(key) || []) {
      if (other !== (card.answer || card.word)) issues.add(`«${form}» مستخدمة أيضاً في «${other}»`);
    }
  }
  const near = new Set();
  for (const form of variants(card.near)) {
    const key = answerKey(form);
    if (own.has(key)) issues.add(`«${form}» قريبة وصحيحة في الوقت نفسه`);
    if (!key || near.has(key)) issues.add(`صيغة قريبة مكررة أو فارغة: «${form}»`);
    near.add(key);
  }
  return [...issues];
}

// مسافة التحرير داخل شريط ضيق مع احتساب تبديل حرفين متجاورين خطأً واحداً.
function distance(a, b, limit) {
  const m = b.length;
  if (Math.abs(a.length - m) > limit) return Infinity;
  let prev = Array.from({ length: m + 1 }, (_, j) => j), older;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = Math.max(1, i - limit); j <= Math.min(m, i + limit); j++) {
      row[j] = Math.min((prev[j] ?? Infinity) + 1, (row[j - 1] ?? Infinity) + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    older = prev;
    prev = row;
  }
  return prev[m] ?? Infinity;
}

export function matchAnswer(card, raw, { index, letter } = {}) {
  const key = answerKey(raw);
  const result = (status, reason) => ({ status, reason });
  const accepted = reason => letter && letterOfAnswer(raw) !== letter ? result("near", "راعِ الحرف المطلوب") : result("correct", reason);
  if (!key || !card) return result("wrong", "لم تُكتب إجابة");
  const original = correctForms(card);
  const forms = original.map(answerKey).filter(Boolean);
  if (forms.includes(key)) {
    // مثال: «فأس» و«فاس». لا تلغِ الهمزة أو أداة التعريف عندما تميّز اسمين فعلاً.
    const exact = bankForms.get(index)?.exact.get(key);
    // طابق كتابة المدخل المنافس حتى مع التعريف والتشكيل: «الفأر» ليس «الفار».
    // تعدّد الكتابات للجواب نفسه (أديداس/اديداس) لا يعني وجود جواب منافس.
    if (index?.get(key)?.size > 1 && exact?.size > 1 && [...exact].some(other => equivalentSpelling(other, raw, true)) &&
        !original.some((x, i) => answerKey(x) === key && equivalentSpelling(x, raw, i === 0))) {
      return result("near", "صيغة ملتبسة مع جواب آخر، دقّق الكتابة");
    }
    return accepted(key === forms[0] ? "مطابقة الجواب الأساسي" : "صيغة معتمدة");
  }
  if (variants(card.near).some(x => answerKey(x) === key)) return result("near", "صيغة قريبة مسجّلة");
  if (index?.has(key)) return result("wrong", "جواب آخر في البنك");
  // «فريزر» قريبة من «ثلاجة»؛ لا نحسبها خطأً مطبعياً في «فريز» (فراولة).
  if (bankForms.get(index)?.near.has(key)) return result("wrong", "صيغة قريبة لمدخل آخر في البنك");
  if (key.length < 3 || /\p{N}/u.test(key)) return result("wrong", "يلزم تطابق دقيق");
  let near = false;
  for (const form of forms) {
    if (/\p{N}/u.test(form)) continue;
    const len = Math.min(key.length, form.length);
    const d = distance(key, form, 3);
    if (len >= 5 && d <= (len >= 11 ? 2 : 1)) {
      const ambiguous = index && [...index.keys()].some(k => !forms.includes(k) && distance(key, k, d) <= d);
      if (!ambiguous) return accepted("خطأ مطبعي بسيط غير ملتبس");
    }
    if (len >= 3 && d <= (len >= 10 ? 3 : len >= 6 ? 2 : 1)) near = true;
  }
  return near ? result("near", "تقارب إملائي") : result("wrong", "لا تطابق");
}

export function limitedAttempt(status, retried) {
  return status === "near" && !retried;
}
