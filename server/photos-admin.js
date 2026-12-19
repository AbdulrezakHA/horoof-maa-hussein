/**
 * تحرير بنك ألعاب الصور من صفحة /photos-bank: الأجوبة ولقطاتها.
 * الكتالوج presets/الصور/catalog.json والصور في images/؛ والمحذوف يُنقل إلى .trash/ (لا يُحذف نهائياً).
 * الصورة تصل من المتصفح مقصوصة مربّعة ومضغوطة WebP؛ الخادم يتحقق منها ويحفظها كما هي.
 * الجواب بلا لقطات يبقى في الكتالوج، ولا تستعمله اللعبة حتى تُضاف له صورة.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { answerKey, photoForms } from "../shared/answers.js";
import { PHOTO_ANSWER_LENGTH } from "../shared/photos.js";

export const PHOTO_DIFFICULTIES = ["سهل", "متوسط", "صعب"];
const AUDIENCES = ["general", "enthusiast"];
const MAX_IMAGE = 2 * 1024 * 1024;

/** للمقارنة فقط (مثل أداة الإضافة): بلا تشكيل، والهمزات والتاء المربوطة والياء موحّدة. */
export function photoAnswerKey(s) {
  return String(s || "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const text = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isWebp = (buf) => buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP";
const fail = (msg) => {
  throw new Error(msg);
};

export function createPhotosAdmin(dir) {
  const catalogFile = path.join(dir, "catalog.json");
  const imagesDir = path.join(dir, "images");
  const trashDir = path.join(dir, ".trash");
  const hashFile = path.join(dir, ".hashes.json");

  let crlf = false;
  const read = () => {
    const raw = fs.readFileSync(catalogFile, "utf8");
    crlf = raw.includes("\r\n");
    return JSON.parse(raw);
  };
  // بنهايات الأسطر نفسها التي في الملف، فلا يظهر الملف كله معدّلاً في git
  const write = (list) => {
    const tmp = `${catalogFile}.tmp`;
    const out = JSON.stringify(list, null, 1);
    fs.writeFileSync(tmp, crlf ? out.replace(/\n/g, "\r\n") : out);
    fs.renameSync(tmp, catalogFile);
  };
  const readHashes = () => {
    try {
      return new Set(JSON.parse(fs.readFileSync(hashFile, "utf8")));
    } catch {
      return new Set();
    }
  };
  const writeHashes = (set) => fs.writeFileSync(hashFile, JSON.stringify([...set].sort()));
  const find = (list, id) => list.find((a) => a.id === id) || fail("الجواب غير موجود (ربما حُذف من صفحة أخرى)");
  const trash = (file) => {
    const src = path.join(imagesDir, file);
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(trashDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.renameSync(src, path.join(trashDir, `${stamp}-${file}`));
  };
  const forgetHash = (v) => {
    if (!v.sha1) return;
    const set = readHashes();
    if (set.delete(v.sha1)) writeHashes(set);
  };

  /** بيانات اللقطة القابلة للتعديل (الحقوق والمجموعة وأهم قطعة). */
  function shotFields(v, p) {
    if (p.audience !== undefined) v.audience = AUDIENCES.includes(p.audience) ? p.audience : fail("المجموعة: عادية أو متمرسة");
    if (p.focus !== undefined) {
      const f = Number(p.focus);
      v.focus = Number.isInteger(f) && f >= 0 && f < 16 ? f : fail("أهم قطعة: من ١ إلى ١٦");
    }
    for (const k of ["author", "license", "source", "deed", "title"]) {
      if (p[k] === undefined) continue;
      const val = text(p[k], k === "source" || k === "deed" ? 400 : 120);
      if ((k === "source" || k === "deed") && val && !/^https?:\/\//i.test(val)) fail("الرابط يبدأ بـ http:// أو https://");
      if (val) v[k] = val;
      else delete v[k];
    }
    return v;
  }

  return {
    list() {
      const answers = read();
      const sorted = (key) => [...new Set(answers.map((a) => a[key]).filter(Boolean))].sort((x, y) => x.localeCompare(y, "ar"));
      return { answers, categories: sorted("category"), families: sorted("family") };
    },

    /** جواب جديد (بلا id) أو تعديل نصوصه. */
    save(p) {
      const list = read();
      const answer = text(p.answer, PHOTO_ANSWER_LENGTH + 1) || fail("اكتب الجواب");
      const category = text(p.category, 40) || fail("اختر القسم أو اكتب قسماً جديداً");
      const difficulty = PHOTO_DIFFICULTIES.includes(p.difficulty) ? p.difficulty : "متوسط";
      const entry = p.id ? find(list, p.id) : null;
      const aliases = photoForms(p.aliases).filter(x => x !== answer);
      const near = photoForms(p.near ?? entry?.near);
      if ([answer, ...aliases, ...near].some(x => x.length > PHOTO_ANSWER_LENGTH)) {
        fail(`كل اسم أو صيغة يجب ألا يتجاوز ${PHOTO_ANSWER_LENGTH} حرفاً ليتسع له حقل اللاعب`);
      }
      const accepted = new Set([answer, ...aliases].map(answerKey));
      if (near.some(x => accepted.has(answerKey(x)))) fail("لا تضع الصيغة نفسها ضمن الإجابات المقبولة والقريبة");
      for (const other of list) {
        if (other === entry) continue;
        const keys = new Set([other.answer, ...(other.aliases || [])].map(answerKey));
        const clash = [answer, ...aliases].find(x => keys.has(answerKey(x)) && ![entry?.answer, ...(entry?.aliases || [])].includes(x));
        if (clash) fail(`«${clash}» موجود في جواب «${other.answer}» — افتحه وأضف الصورة له`);
      }
      const fields = { answer, aliases, category, family: text(p.family, 40) || list.find((a) => a !== entry && a.category === category)?.family || (entry?.category === category ? entry.family : "") || category, prompt: text(p.prompt, 120), difficulty };
      if (entry) {
        Object.assign(entry, fields, { near });
        write(list);
        return entry;
      }
      let id = `u${crypto.createHash("sha1").update(photoAnswerKey(answer)).digest("hex").slice(0, 8)}`;
      while (list.some((a) => a.id === id)) id = `u${crypto.randomBytes(4).toString("hex")}`;
      const created = { id, family: fields.family, category, answer, aliases, near, prompt: fields.prompt, difficulty, variants: [] };
      list.push(created);
      write(list);
      return created;
    },

    /** يحذف الجواب، وتنتقل صوره إلى سلة المحذوفات. */
    remove(id) {
      const list = read();
      const entry = find(list, id);
      for (const v of entry.variants) {
        trash(v.file);
        forgetHash(v);
      }
      write(list.filter((a) => a !== entry));
    },

    /** صورة جديدة للجواب: WebP مربّعة (base64)، و sha1 الملف الأصلي لكشف التكرار. */
    addShot(id, p) {
      const list = read();
      const entry = find(list, id);
      const buf = Buffer.from(String(p.image || "").replace(/^data:image\/webp;base64,/, ""), "base64");
      if (!isWebp(buf)) fail("الصورة لم تصل بصيغة WebP — جرّب متصفحاً آخر (Chrome أو Edge)");
      if (buf.length > MAX_IMAGE) fail("الصورة كبيرة بعد الضغط — صغّرها أكثر");
      const sha1 = /^[a-f0-9]{40}$/.test(p.sha1 || "") ? p.sha1 : "";
      const hashes = readHashes();
      if (sha1 && hashes.has(sha1)) fail("هذه الصورة مضافة من قبل إلى البنك");
      // اسم من محتوى الصورة: لا يتصادم مع صور تصل في تحديثات اللعبة
      const file = `h${crypto.createHash("sha1").update(buf).digest("hex").slice(0, 10)}.webp`;
      if (fs.existsSync(path.join(imagesDir, file))) fail("هذه الصورة موجودة في البنك");
      const v = shotFields({ file, audience: "general", focus: 5 }, { ...p, title: p.title || "" });
      if (sha1) v.sha1 = sha1;
      fs.mkdirSync(imagesDir, { recursive: true });
      fs.writeFileSync(path.join(imagesDir, file), buf);
      entry.variants.push(v);
      try {
        write(list);
      } catch (err) {
        fs.rmSync(path.join(imagesDir, file), { force: true });
        throw err;
      }
      if (sha1) writeHashes(hashes.add(sha1));
      return entry;
    },

    updateShot(id, file, p) {
      const list = read();
      const entry = find(list, id);
      const v = entry.variants.find((x) => x.file === file) || fail("الصورة غير موجودة");
      shotFields(v, p);
      write(list);
      return entry;
    },

    /** يحذف لقطة (إلى السلة). الجواب يبقى ولو صار بلا صور. */
    removeShot(id, file) {
      const list = read();
      const entry = find(list, id);
      const v = entry.variants.find((x) => x.file === file) || fail("الصورة غير موجودة");
      entry.variants = entry.variants.filter((x) => x !== v);
      write(list);
      trash(v.file);
      forgetHash(v);
      return entry;
    },
  };
}
