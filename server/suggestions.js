import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { answerKey, answerIndex, correctForms, fitsLetter } from "../shared/answers.js";
import { letterOfAnswer } from "../shared/letters.js";
import { loadDrawPack, saveDrawPack, loadDrawWords } from "./draw-words.js";
import { loadPreset, savePreset, buildBankFromPresets } from "./presets.js";

export function createSuggestions(file, photos, refresh) {
  let items = [];
  let damaged = false;
  if (file && fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Array.isArray(data)) throw new Error();
      items = data;
    } catch { damaged = true; }
  }
  function write(next) {
    if (damaged) throw new Error("تعذّرت قراءة ملف الاقتراحات المحلي");
    if (file) {
      fs.writeFileSync(file + ".tmp", JSON.stringify(next));
      fs.renameSync(file + ".tmp", file);
    }
    items = next;
  }
  function add(item) {
    const same = x => x.bank === item.bank && x.source === item.source && x.question === item.question && x.answer === item.answer && answerKey(x.text) === answerKey(item.text);
    const row = items.find(same);
    try { write(row ? items.map(x => x === row ? { ...x, count: x.count + 1 } : x) : [...items, { ...item, id: randomUUID(), count: 1 }]); }
    catch (err) { console.warn("تعذّر تسجيل اقتراح محلي:", err.message); }
  }
  function approve({ bank, source, question, answer, text }) {
    if (/[\t\r\n]/.test(text) || (bank !== "photos" && /[,،;؛]|^~/.test(text))) throw new Error("تتضمن الصيغة فاصلاً محجوزاً. حرّرها يدوياً.");
    let row, save, all;
    if (bank === "huroof") {
      const pack = loadPreset(source);
      row = pack.rows.find(r => r.text === question && r.answer === answer);
      if (row && row.letter !== letterOfAnswer(text)) throw new Error("الصيغة لا تبدأ بالحرف المطلوب");
      all = Object.entries(buildBankFromPresets([])).flatMap(([letter, rows]) => rows.filter(q => fitsLetter(q, letter)));
      save = () => { savePreset(source, pack.rows); refresh(); };
    } else if (bank === "draw") {
      const pack = loadDrawPack(source);
      row = pack.cards.find(r => r.word === answer);
      all = loadDrawWords();
      save = () => saveDrawPack(source, pack);
    } else if (bank === "photos") {
      all = photos.list().answers;
      row = all.find(r => r.id === source && r.answer === answer);
      save = () => photos.save(row);
    }
    if (!row) throw new Error("تغيّر المدخل الأصلي، راجع البنك يدوياً");
    const key = answerKey(text);
    if (!key) throw new Error("صيغة غير صالحة");
    if (correctForms(row).some(x => answerKey(x) === key)) return;
    if ([...(answerIndex(all).get(key) || [])].some(x => x !== answer)) throw new Error("تعارض مع إجابة أخرى في البنك");
    if (row.near?.some(x => answerKey(x) === key)) throw new Error("الصيغة مدرجة كقريبة، حرّرها يدوياً أولاً");
    (row[bank === "draw" ? "alts" : "aliases"] ||= []).push(text);
    save();
  }
  function decide(id, accept) {
    const item = items.find(x => x.id === id);
    if (!item || typeof accept !== "boolean") throw new Error("الاقتراح غير متاح");
    if (accept) approve(item);
    write(items.filter(x => x !== item));
  }
  return { add, decide, list: () => items };
}
