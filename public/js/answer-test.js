import { answerIndex, conflicts, matchAnswer, hasLongForm } from "/shared/answers.js";

// ترتيب المجموعات مهم: أول ظهور للسؤال أو الكلمة هو المستخدم في المباراة.
export function previewPool(others, rows, current, keyOf, valid, before = c => c.before) {
  const pool = new Map();
  const add = card => {
    const key = keyOf(card);
    if (key && !pool.has(key)) pool.set(key, card);
  };
  for (const c of others) if (before(c)) add(c);
  rows.forEach(add);
  for (const c of others) if (!before(c)) add(c);
  const warning = !valid(current) ? "هذا الصف غير صالح للعب · راجع البيانات والصيغ المطلوبة" :
    pool.get(keyOf(current)) !== current ? "سبق هذا الصف إدخال مكرّر · ستُستخدم النسخة الأولى في اللعب" : "";
  return { cards: [...pool.values()].filter(valid), warning };
}

export function answerTest(read, context, maxLength) {
  const box = document.createElement("div");
  box.className = "ds-stack ds-stack--tight";
  const field = document.createElement("input");
  field.className = "ds-input ds-input--sm";
  field.placeholder = "اختبر إجابة لاعب";
  const note = document.createElement("p");
  note.className = "ds-hint";
  note.setAttribute("aria-live", "polite");
  let index, warning;
  function update() {
    let card;
    try { card = read(); }
    catch (err) { note.textContent = err.message; return; }
    if (maxLength && (field.value.trim().length > maxLength || hasLongForm(card, maxLength))) {
      note.textContent = `غير مقبولة · الحد الأقصى لكل صيغة ${maxLength} حرفاً`;
      return;
    }
    if (!index) {
      const pool = context(card);
      index = answerIndex(pool.cards);
      warning = pool.warning;
    }
    const issues = conflicts(card, index);
    const result = matchAnswer(card, field.value, { index, letter: card.letter });
    const labels = { correct: "صحيحة", near: "اقتربت", wrong: "غير مقبولة" };
    if (field.value) issues.unshift(`${labels[result.status]} · ${result.reason}`);
    if (warning) issues.unshift(warning);
    note.textContent = issues.join(" — ");
  }
  field.onfocus = update;
  field.onblur = () => { index = null; };
  field.oninput = update;
  box.append(field, note);
  return box;
}
