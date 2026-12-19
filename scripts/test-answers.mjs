// النسخ المؤقتة مهمة: حتى اعتماد الاقتراحات لا يغيّر بنك المستخدم.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { answerIndex, answerKey, conflicts, correctForms, displayAliases, fitsLetter, limitedAttempt, matchAnswer, photoForms, photoFormsText } from "../shared/answers.js";
import { letterOfAnswer } from "../shared/letters.js";
import { ROOT_DIR, buildBankFromPresets, parseSheet, serializeSheet } from "../server/presets.js";
import { loadDrawWords, parseDrawWords, serializeDraw } from "../server/draw-words.js";
import { photoAnswers } from "../server/photos-bank.js";
import { parseFib, serializeFib } from "../server/fib-questions.js";
import { fibIsCorrect, fibCleanAnswer } from "../shared/fib.js";
import { parseGhareeb, serializeGhareeb } from "../server/ghareeb-words.js";
import { PHOTO_ANSWER_LENGTH } from "../shared/photos.js";
import { createPhotosAdmin } from "../server/photos-admin.js";
import { photoCatalog, releasePhotos } from "./release-photos.mjs";

const expect = (answer, text, status, other = [], letter) => {
  const card = typeof answer === "string" ? { answer } : answer;
  const index = answerIndex([card, ...other.map(answer => ({ answer }))]);
  assert.equal(matchAnswer(card, text, { index, letter }).status, status, `${card.answer} ← ${text}`);
};
assert.equal(answerKey(" الـمَدينــةُ  ٥"), answerKey("مدينه5"));
expect("فاس", "فأس", "near", ["فأس"]);
expect("فأر", "فار", "near", ["فار"]);
expect("فاس", "الفَأْس", "near", ["فأس"]);
expect("فأس", "الفاس", "near", ["فاس"]);
expect("فأر", "الفار", "near", ["فار"]);
expect("فار", "الفأر", "near", ["فأر"]);
expect("فأر", "الفأر", "correct", ["فار"]);
expect("فار", "الفار", "correct", ["فأر"]);
expect("البقرة", "بقرة", "correct", ["بقرة"]);
expect("الثورة الصناعية", "ثورة صناعية", "correct", ["ثورة صناعية"], "ث");
expect("أديسون", "إديسون", "correct", ["إديسون"], "ا");
expect({ answer: "الزبير", aliases: ["الزبير بن العوام"] }, "زبير بن العوام", "correct", ["زبير بن العوام"], "ز");
expect("الكويت", "كويت", "correct", ["كويت"]);
expect({ answer: "ديرك كويت", aliases: ["كويت"] }, "الكويت", "near", ["الكويت"]);
expect({ answer: "أديداس", aliases: ["اديداس"] }, "الاديداس", "correct");
expect({ answer: "ظلال العيون", aliases: ["آيشادو", "أيشادو"] }, "الأيشادو", "correct");
expect({ answer: "روبيان", aliases: ["جمبري"] }, "جمبري", "near", [], "ر");
expect("كتاب", "كتال", "near");
expect("مكتبة", "مكتبه", "correct");
expect("كتابان", "كتاابن", "correct");
expect("كتابان", "كتابين", "wrong", ["كتابين"]);
expect("كتابان", "كتابين", "near", ["كتابان", "كتابهن"]);
expect({ answer: "كتابان", near: ["كتابين"] }, "كتابين", "near");
expect("مجموعة 5", "مجموعة 6", "wrong");
const fruit = { word: "فراولة", alts: ["فريزة"] };
const fridge = { word: "ثلاجة", near: ["فريزر"] };
const food = answerIndex([fruit, fridge]);
assert.equal(matchAnswer(fridge, "فريزر", { index: food }).status, "near");
assert.equal(matchAnswer(fruit, "فريزر", { index: food }).status, "wrong");
expect({ answer: "برج بيزا", aliases: ["برج بيزا المائل"] }, "برج بيزا المائل", "correct");
assert.equal(limitedAttempt("near", false), true);
assert.equal(limitedAttempt("near", true), false);
assert.equal(conflicts({ answer: "بطة", aliases: ["بطه", "طائر"], near: ["طائر"] }, answerIndex([{ answer: "طائر" }])).length, 3);
console.log("✓ الهمزات والتعريف والتشكيل والحرف والتباس الأسماء والأرقام وحدّ الاقتراب");

// البنوك الفعلية: لا تتحول «قريبة» من مدخل إلى نقطة بالتسامح الإملائي في مدخل ثانٍ.
const questions = Object.entries(buildBankFromPresets([])).flatMap(([letter, rows]) =>
  rows.filter(q => fitsLetter(q, letter)).map(q => ({ ...q, letter })));
const context = answerIndex(questions);
for (const [answer, text, expected] of [
  ["أبجدية أوغاريت", "مسمارية", "near"], ["مسماري", "مسمارية", "correct"],
  ["غابات الأمازون", "أمازون", "near"], ["أمازون", "غابات الأمازون", "near"],
  ["عرفات", "عرفة", "correct"], ["عرفات", "يوم عرفة", "near"], ["عرفة", "جبل عرفات", "near"],
  ["ولادة", "ولادة", "correct"], ["ولادة بنت المستكفي", "ولادة", "correct"],
  ["فاس", "الفأس", "near"], ["فأس", "الفاس", "near"], ["فار", "الفأر", "near"], ["فأر", "الفار", "near"],
  ["القاهرة", "قاهرة المعز", "correct"], ["قاهرة", "القاهرة المصرية", "correct"],
  ["بندقية", "البندقية الإيطالية", "correct"], ["الهلال", "الهلال السعودي", "correct"],
  ["الزهرة", "زهرة النبات", "near"], ["زهرة", "زهرة النبات", "correct"],
  ["بيزا المائل", "برج بيزا", "correct"], ["بيزا المائل", "بُرج بيزا المائل", "correct"],
  ["بيزا المائل", "برج مائل", "near"], ["بيزا المائل", "برج إيفل", "wrong"],
  ["أجاثا كريستي", "أغاثا كريستي", "correct"], ["أجاثا كريستي", "كريستي", "near"],
  ["غرافيت", "غرافين", "near"], ["جرافين", "جرافيت", "near"],
  ["غيغابايت", "غيغابيت", "near"], ["بطاطا", "بطاطس", "correct"],
]) {
  const cards = questions.filter(q => q.answer === answer);
  assert.ok(cards.length, answer);
  for (const card of cards) assert.equal(matchAnswer(card, text, { index: context, letter: card.letter }).status, expected, `${card.text} ← ${text}`);
}
for (const [answer, preset, text, expected] of [
  ["حمص", "طعام_ومطبخ", "حمص بالطحينة", "correct"],
  ["حمص", "معلومات_عامة", "حمص بالطحينة", "near"],
  ["حمص", "جغرافيا_وبلدان", "حمص بالطحينة", "wrong"],
  ["حمص", "تاريخ_سوريا", "حمص العدية", "correct"],
  ["حمص", "طعام_ومطبخ", "حمص حب", "near"],
  ["حمص", "معلومات_عامة", "حمص حب", "correct"],
  ["هاتف", "معلومات_ثقافية_عامة", "هاتف محمول", "near"],
  ["هاتف", "معلومات_عامة", "هاتف محمول", "correct"],
  ["هاتف", "علوم_وتكنولوجيا", "هاتف محمول", "near"],
  ["هاتف", "حياتنا_اليومية", "هاتف محمول", "correct"],
  ["ضغط", "علوم_وتكنولوجيا", "الضغط الجوي", "correct"],
  ["ضغط", "معلومات_عامة", "الضغط الجوي", "near"],
  ["غلاف جوي", "علوم_وتكنولوجيا", "الغلاف الغازي", "correct"],
  ["غلاف جوي", "معلومات_عامة", "غلاف الأرض الجوي", "correct"],
  ["أبو عصام", "مسلسلات_سورية", "عباس النوري", "near"],
  ["أبو عصام", "مسلسلات_سورية", "أبو عصام الحكيم", "correct"],
  ["عباس النوري", "مسلسلات_سورية", "أبو عصام", "near"],
  ["حصان", "رياضة_وألعاب", "حصان الشطرنج", "correct"],
  ["حصان", "حيوانات_ونباتات", "حصان الشطرنج", "wrong"],
  ["حصان", "علوم_وتكنولوجيا", "حصان عربي", "wrong"],
  ["نزار قباني", "أدب_ولغة", "نزار توفيق قباني", "correct"],
  ["نزار قباني", "مسلسلات_سورية", "نزار توفيق قباني", "near"],
  ["نزار قباني", "مسلسلات_سورية", "نزار قباني المسلسل", "correct"],
  ["ثريا", "معلومات_ثقافية_عامة", "ثريا السماء", "correct"],
  ["ثريا", "حياتنا_اليومية", "ثريا السماء", "near"],
  ["ثريا", "حياتنا_اليومية", "ثريا السقف", "correct"],
  ["ظفار", "جغرافيا_وبلدان", "ظفار العمانية", "correct"],
  ["ظفار", "شخصيات_وتاريخ", "ظفار العمانية", "near"],
  ["ظفار", "شخصيات_وتاريخ", "ظفار يريم", "correct"],
  ["ذرة", "علوم_وتكنولوجيا", "ذرة صفراء", "near"],
  ["ذرة", "طعام_ومطبخ", "ذرة صفراء", "correct"],
  ["ذرة", "طعام_ومطبخ", "ذرة كيميائية", "near"],
  ["ذرة", "علوم_وتكنولوجيا", "ذرة كيميائية", "correct"],
  ["ضوء", "حياتنا_اليومية", "ضوء الشمس", "near"],
  ["ضوء", "علوم_وتكنولوجيا", "ضوء الشمس", "correct"],
  ["وزن", "أدب_ولغة", "وزن الجسم", "near"],
  ["وزن", "علوم_وتكنولوجيا", "وزن الجسم", "correct"],
  ["وزن", "علوم_وتكنولوجيا", "كتلة الجسم", "near"],
  ["وزن", "أدب_ولغة", "وزن القصيدة", "correct"],
  ["ثابت بن قرة", "شخصيات_وتاريخ", "ثابت ابن قرة", "correct"],
  ["ثابت بن قرة", "معلومات_ثقافية_عامة", "ثابت بن قرة الحراني", "correct"],
  ["ذي قار", "شخصيات_وتاريخ", "معركة ذي قار", "near"],
  ["ذي قار", "جغرافيا_وبلدان", "ذي قار العراقية", "correct"],
  ["نابولي", "رياضة_وألعاب", "نابولي الإيطالي", "correct"],
  ["نابولي", "رياضة_وألعاب", "نابولي الإيطالية", "near"],
  ["نابولي", "جغرافيا_وبلدان", "نابولي الإيطالي", "near"],
  ["نابولي", "جغرافيا_وبلدان", "نابولي الإيطالية", "correct"],
  ["ثلاثية", "رياضة_وألعاب", "الثلاثية القارية", "correct"],
  ["ثلاثية", "رياضة_وألعاب", "ثلاثية سينمائية", "near"],
  ["ثلاثية", "معلومات_ثقافية_عامة", "الثلاثية القارية", "near"],
  ["ثلاثية", "معلومات_ثقافية_عامة", "ثلاثية سينمائية", "correct"],
  ["طرابلس", "جغرافيا_وبلدان", "طرابلس الغرب", "correct"],
  ["طرابلس", "جغرافيا_وبلدان", "طرابلس الشام", "near"],
  ["نور الدين", "شخصيات_وتاريخ", "نور الدين الأتاسي", "near"],
  ["نور الدين الأتاسي", "تاريخ_سوريا", "نور الدين زنكي", "near"],
  ["موزارت", "شخصيات_وتاريخ", "موتسارت", "correct"],
  ["موتسارت", "معلومات_ثقافية_عامة", "موزارت", "correct"],
  ["موتسارت", "معلومات_ثقافية_عامة", "Mozart", "near"],
]) {
  const card = questions.find(q => q.preset === preset && q.answer === answer);
  assert.ok(card, `${preset} · ${answer}`);
  assert.equal(matchAnswer(card, text, { index: context, letter: card.letter }).status, expected, `${card.text} ← ${text}`);
}
const yarmouk = questions.filter(q => answerKey(q.answer) === "يرموك");
assert.equal(yarmouk.length, 5);
for (const q of yarmouk) {
  const river = q.text.includes("نهر");
  const check = text => matchAnswer(q, text, { index: context, letter: q.letter });
  assert.equal(check("اليرموك").status, "correct");
  assert.equal(check("يوم اليرموك").status, river ? "near" : "correct");
  assert.equal(check("نهر اليرموك").reason, river ? "راعِ الحرف المطلوب" : "صيغة قريبة مسجّلة");
  assert.equal(check("معركة اليرموك").reason, river ? "صيغة قريبة مسجّلة" : "راعِ الحرف المطلوب");
}
for (const [bank, rows] of [["حروف", questions], ["خربشة", loadDrawWords()], ["الصور", photoAnswers()]]) {
  const index = answerIndex(rows);
  let accepted = 0, distinct = 0, close = 0;
  const reserved = new Set();
  for (const row of rows) {
    const max = row.letter ? 120 : row.word ? 60 : PHOTO_ANSWER_LENGTH;
    for (const text of [...correctForms(row), ...(row.near || [])]) assert.ok(text.length <= max, `تتجاوز سعة حقل اللاعب: ${text}`);
    if (bank === "الصور") for (const forms of [row.aliases, row.near]) {
      if (forms) assert.deepEqual(photoForms(photoFormsText(forms)), forms, row.answer);
    }
    const options = { index, letter: row.letter };
    const keys = new Set();
    const check = (text, status) => assert.equal(matchAnswer(row, text, options).status, status, `${bank}: ${row.answer || row.word} ← ${text}`);
    for (const text of correctForms(row)) {
      const valid = !row.letter || letterOfAnswer(text) === row.letter;
      check(text, valid ? "correct" : "near");
      if (bank === "الصور" && answerKey(`ال${text}`) === answerKey(text) && index.get(answerKey(text))?.size === 1) {
        check(`ال${text}`, "correct");
      }
      if (valid) {
        accepted++;
        keys.add(answerKey(text));
      }
    }
    distinct += keys.size;
    if (bank === "الصور") {
      const shown = [row.answer, ...displayAliases(row)].map(answerKey);
      assert.deepEqual(shown, [...keys], `ترتيب البدائل وتغطيتها على جوال المصحّح: ${row.answer}`);
      if (row.answer === "بيتر تشيك") check("التشيك", "near");
      if (row.answer === "ديرك كويت") check("الكويت", "near");
      if (["التشيك", "الكويت"].includes(row.answer)) check(row.answer.slice(2), "correct");
    }
    if (row.word) {
      assert.deepEqual(conflicts(row, index), [], row.word);
      // الأسماء القديمة مثل «الطبخ / طبخ» لا تعدّ بديلين مختلفين بعد التطبيع.
      check(row.word.replace(/^ال/, ""), "correct");
    }
    for (const text of row.near || []) {
      check(text, "near");
      close++;
      if (!index.has(answerKey(text))) reserved.add(text);
    }
  }
  for (const text of reserved) for (const row of rows) {
    assert.notEqual(matchAnswer(row, text, { index }).status, "correct", `${row.answer || row.word} ← ${text}`);
  }
  console.log(`✓ ${bank}: ${rows.length} مدخلاً · ${accepted} صيغة مقبولة (${distinct} بعد حذف التكرار داخل كل مدخل) · ${close} قريبة مسجّلة`);
}

const images = "presets/الصور/images/";
const shot = (file, license = "CC0") => ({ file, license });
const catalog = [
  { answer: "عام", variants: [shot("one.jpg"), shot("personal-test.jpg"), shot("extra.jpg")] },
  { answer: "خاص", variants: [shot("extra.jpg", "استخدام محلي شخصي"), shot("empty.jpg", ""), shot("missing.jpg")] },
];
const copy = structuredClone(catalog);
const shipped = releasePhotos(catalog, ["one.jpg", "personal-test.jpg", "extra.jpg", "empty.jpg", "unused.jpg"].map(x => images + x));
assert.deepEqual(shipped.files, [images + "one.jpg"]);
assert.deepEqual(shipped.answers, [{ answer: "عام", variants: [shot("one.jpg")] }]);
assert.deepEqual(catalog, copy);
// افحص المراجع الفعلية أيضاً، لا مجرد عينة الكتالوج المصغرة.
const rawCatalog = readFileSync(join(ROOT_DIR, photoCatalog), "utf8");
const local = JSON.parse(rawCatalog);
const assets = readdirSync(join(ROOT_DIR, images)).map(file => images + file);
const filtered = releasePhotos(local, assets);
const included = new Set(filtered.files);
const referenced = new Set();
for (const row of filtered.answers) {
  assert.ok(row.variants.length);
  for (const variant of row.variants) {
    assert.doesNotMatch(variant.file, /^personal-/i);
    assert.ok(variant.license.trim());
    assert.doesNotMatch(variant.license, /شخصي|لم يُتحقق من إذن التوزيع/);
    referenced.add(images + variant.file);
  }
}
assert.deepEqual(included, referenced);
assert.deepEqual(local, JSON.parse(rawCatalog));
assert.equal(readFileSync(join(ROOT_DIR, photoCatalog), "utf8"), rawCatalog);
console.log(`صور التوزيع: ${included.size} من ${assets.length} · الإجابات: ${filtered.answers.length} من ${local.length}`);
console.log("✓ فصل الصور الشخصية واللقطات غير المدرجة من حزمة التوزيع دون تعديل الأصل");

const sheet = parseSheet("سؤال\tجواب\tحرف\tنقاط\tثواني\tتلميح\tفئة\nشيء للكتابة؟\tقلم\t\t2\t15\tحبر\tأدوات").rows;
assert.equal(sheet.length, 1);
assert.deepEqual(parseSheet(serializeSheet(sheet)).rows, sheet);
const oldLong = parseSheet("سؤال\tجواب\nسؤال قديم؟\t" + "ق".repeat(121)).rows;
assert.equal(oldLong[0].answer.length, 121);
assert.deepEqual(parseSheet(serializeSheet(oldLong, { exporting: true })).rows, oldLong);
const words = parseDrawWords("شخص\t٢\tإنسان، آدمي\tبشر");
assert.equal(words.cards[0].alts.length, 3);
assert.deepEqual(parseDrawWords(serializeDraw(words)).cards, words.cards);
const aliases = Array.from({ length: 120 }, (_, i) => `قلم رقم ${i}`);
for (const [save, main, alt, limit] of [
  [r => serializeSheet([{ ...sheet[0], ...r }]), "answer", "aliases", 120],
  [r => serializeDraw({ cards: [{ ...words.cards[0], ...r }] }), "word", "alts", 60],
]) {
  for (const key of [main, alt, "near"]) {
    const pack = n => ({ [key]: key === main ? "ق".repeat(n) : [...aliases, "ق".repeat(n)] });
    assert.ok(save(pack(limit)).includes("ق".repeat(limit)));
    assert.throws(() => save(pack(limit + 1)), /الحد الأقصى/);
  }
}
const fibSheet = serializeFib({ questions: [{ text: "بم نكتب؟", answer: "قلم", alts: aliases, fakes: ["ورقة", aliases.at(-1)] }] });
const [fib] = parseFib(fibSheet).questions;
assert.deepEqual(fib.alts, aliases);
assert.ok(fibIsCorrect(fib, aliases.at(-1)));
assert.deepEqual(fib.fakes, ["ورقة"]);
const longFib = "ق".repeat(30);
assert.equal(fibCleanAnswer(longFib), longFib);
assert.equal(fibCleanAnswer(longFib + "م"), "");
for (const key of ["answer", "alts", "fakes"]) {
  const pack = s => ({ questions: [{ ...fib, [key]: key === "answer" ? s : [s] }] });
  assert.deepEqual(parseFib(serializeFib(pack(longFib))).questions, pack(longFib).questions);
  assert.throws(() => serializeFib(pack(longFib + "م")), /الحد الأقصى/);
}
const pair = base => ({ pairs: [{ base, stranger: "البحر" }] });
const lake = "ب".repeat(80);
assert.deepEqual(parseGhareeb(serializeGhareeb(pair(lake))).pairs, pair(lake).pairs);
assert.throws(() => serializeGhareeb(pair(lake + "م")), /الحد الأقصى/);
assert.throws(() => serializeGhareeb(pair("بَــحر")), /متطابقتان/);
sheet[0].aliases = aliases;
sheet[0].near = ["قلم رصاص"];
words.cards[0].near = ["ناس"];
assert.deepEqual(parseSheet(serializeSheet(sheet)).rows, sheet);
assert.deepEqual(parseDrawWords(serializeDraw(words)).cards, words.cards);
const dir = mkdtempSync(join(tmpdir(), "horoof-content-"));
try {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  for (const folder of ["server", "shared"]) {
    mkdirSync(join(dir, folder));
    for (const file of readdirSync(join(ROOT_DIR, folder)).filter(x => x.endsWith(".js"))) {
      writeFileSync(join(dir, folder, file), readFileSync(join(ROOT_DIR, folder, file)));
    }
  }
  const banks = join(dir, "presets");
  const f = await import(pathToFileURL(join(dir, "server", "fib-questions.js")));
  const g = await import(pathToFileURL(join(dir, "server", "ghareeb-words.js")));
  for (const folder of [f.FIB_DIR, g.GHAREEB_DIR]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(f.FIB_DIR, "قديم.tsv"), `قديم؟\t${longFib}م\tورقة\n` + fibSheet);
  writeFileSync(join(g.GHAREEB_DIR, "قديم.tsv"), `${lake}م\tنهر\nبَحر\tالبحر\nبحيرة\tنهر\n`);
  assert.equal(f.loadFib("قديم").questions[0].answer, longFib + "م");
  assert.equal(g.loadGhareeb("قديم").pairs[0].base, lake + "م");
  assert.deepEqual(f.buildFibDeck().map(q => q.answer), ["قلم"]);
  assert.deepEqual(g.buildGhareebPairs().map(q => q.base), ["بحيرة"]);
  console.log("✓ المخادع والغريب: قراءة النص القديم كاملاً ومنع اللعب بالصيغة المبتورة أو الكلمتين المتطابقتين");
  for (const bank of ["خربشة", "الصور"]) mkdirSync(join(banks, bank), { recursive: true });
  const h = join(banks, "تجربة.tsv"), d = join(banks, "خربشة", "تجربة.tsv"), p = join(banks, "الصور", "catalog.json");
  writeFileSync(h, serializeSheet(sheet));
  writeFileSync(d, serializeDraw(words));
  writeFileSync(p, JSON.stringify([{ id: "one", answer: "حقيبة", category: "أدوات", variants: [{ file: "one.webp" }] }]));
  const photos = createPhotosAdmin(join(banks, "الصور"));
  const names = [...aliases, 'Title, "the original"', 'اسم، آخر', 'س'.repeat(PHOTO_ANSWER_LENGTH)];
  const photo = photos.save({ ...photos.list().answers[0], aliases: photoFormsText(names), near: ["محفظة"] });
  assert.deepEqual(photo.aliases, names);
  assert.throws(() => photos.save({ ...photo, aliases: '"Title, missing' }), /الاقتباس/);
  for (const key of ["answer", "aliases", "near"]) assert.throws(() => photos.save({ ...photo, [key]: "س".repeat(PHOTO_ANSWER_LENGTH + 1) }), /حقل اللاعب/);
  assert.deepEqual(photos.list().answers[0].aliases, names);
  assert.throws(() => photos.save({ ...photo, near: ["الحقيبة"] }));
  console.log("✓ قراءة الصيغ القديمة وحفظ البدائل والصيغ القريبة في البنوك الثلاثة");
  const { createSuggestions } = await import(pathToFileURL(join(dir, "server", "suggestions.js")));
  const storage = join(dir, "choices.json");
  const reopen = () => createSuggestions(storage, photos, () => {});
  let queue = reopen();
  for (const [bank, source, answer, text, question = ""] of [
    ["draw", "تجربة", "شخص", "فرد"], ["photos", "one", "حقيبة", "شنطة، إصدار خاص"], ["huroof", "تجربة", "قلم", "قلم الحبر", sheet[0].text],
  ]) {
    const row = { bank, source, answer, text, question };
    queue.add(row); queue.add(row);
    queue = reopen();
    assert.equal(queue.list()[0].count, 2);
    queue.decide(queue.list()[0].id, true);
    assert.deepEqual(reopen().list(), []);
  }
  assert.ok(parseSheet(readFileSync(h, "utf8")).rows[0].aliases.includes("قلم الحبر"));
  assert.ok(parseDrawWords(readFileSync(d, "utf8")).cards[0].alts.includes("فرد"));
  assert.deepEqual(photos.list().answers[0].aliases, [...names, "شنطة، إصدار خاص"]);
  assert.equal(photos.list().answers[0].variants[0].file, "one.webp");
  queue.add({ bank: "photos", source: "one", answer: "حقيبة", text: "محفظة" });
  const id = queue.list()[0].id;
  assert.throws(() => queue.decide(id, true));
  queue.decide(id, false);
  assert.deepEqual(reopen().list(), []);
  assert.ok(!photos.list().answers[0].aliases.includes("محفظة"));
  console.log("✓ الاقتراحات المحلية: الجمع والحفظ وإعادة الفتح والاعتماد والرفض في نسخ معزولة");
} finally { rmSync(dir, { recursive: true, force: true }); }
