# -*- coding: utf-8 -*-
"""
يضيف صوراً جديدة إلى بنك ألعاب الصور (presets/الصور).

    npm run photos:add              # يضيف ما في مجلد «صور-جديدة»
    npm run photos:add -- --check   # يتحقق فقط ولا يكتب شيئاً
    python scripts/photos-add.py --template   # ينشئ المجلد وملف الجدول الفارغ

ضع الصور (jpg/png/webp…) في مجلد «صور-جديدة» بجانب المشروع، واكتب سطراً لكل صورة
في «صور-جديدة/صور.tsv» (الأعمدة في TEMPLATE تحت). الأداة تضغط الصور إلى WebP
بمقاس 800 بكسل، وتضيفها إلى catalog.json، ثم تنقل ما أضافته إلى «صور-جديدة/تمت».
اللعبة تقرأ الكتالوج من جديد تلقائياً — لا حاجة لإعادة التشغيل.

إن تطابق الجواب مع جواب موجود في البنك، تُضاف الصورة لقطةً أخرى له (لا جواباً مكرراً).
عند أي خطأ في أي سطر لا يُكتب شيء.

يحتاج Python و Pillow:  pip install pillow
"""
import csv
import datetime
import hashlib
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(ROOT, "presets", "الصور")
IMAGES = os.path.join(BANK, "images")
CATALOG = os.path.join(BANK, "catalog.json")
INBOX = os.path.join(ROOT, "صور-جديدة")
SHEET = os.path.join(INBOX, "صور.tsv")
SIZE, QUALITY = 800, 75

COLUMNS = ["ملف", "جواب", "أسماء أخرى", "قسم", "عائلة", "صعوبة", "جمهور", "سؤال", "أهم قطعة", "المصوّر", "الرخصة", "المصدر", "رابط الرخصة"]
REQUIRED = ["ملف", "جواب", "قسم", "عائلة", "صعوبة", "جمهور", "المصوّر", "الرخصة"]
DIFFICULTY = {"سهل", "متوسط", "صعب"}
AUDIENCE = {"عادي": "general", "عادية": "general", "general": "general", "متمرس": "enthusiast", "متمرسة": "enthusiast", "enthusiast": "enthusiast"}
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff")
TEMPLATE = (
    "\t".join(COLUMNS) + "\n"
    "مثال.jpg\tفأرة حاسوب\tماوس، فأرة\tإلكترونيات\tالأجهزة والأدوات\tسهل\tعادي\tما اسم أداة التحكّم بالمؤشر؟\t6\tاسم المصوّر\tCC BY-SA 4.0\thttps://commons.wikimedia.org/wiki/File:...\thttps://creativecommons.org/licenses/by-sa/4.0/\n"
)


def norm(s):
    """للمقارنة فقط: بلا تشكيل ولا مسافات زائدة، والهمزات والتاء المربوطة موحّدة."""
    s = re.sub(r"[\u0610-\u061A\u064B-\u065F\u0670\u0640]", "", str(s or ""))
    s = re.sub("[أإآ]", "ا", s).replace("ة", "ه").replace("ى", "ي")
    return re.sub(r"\s+", " ", s).strip().lower()


def read_sheet():
    with open(SHEET, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f, delimiter="\t"))
    if not rows:
        return []
    head = [h.strip() for h in rows[0]]
    unknown = [h for h in head if h and h not in COLUMNS]
    if unknown:
        sys.exit(f"[X] أعمدة غير معروفة في صور.tsv: {'، '.join(unknown)}\n    الأعمدة المعروفة: {'، '.join(COLUMNS)}")
    out = []
    for n, r in enumerate(rows[1:], start=2):
        if not any(c.strip() for c in r):
            continue
        out.append((n, {h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(head) if h}))
    return out


def main():
    args = sys.argv[1:]
    if "--template" in args or not os.path.exists(SHEET):
        os.makedirs(INBOX, exist_ok=True)
        if not os.path.exists(SHEET):
            with open(SHEET, "w", encoding="utf-8") as f:
                f.write(TEMPLATE)
            print(f"أنشأتُ {SHEET}\nضع الصور في المجلد نفسه، واكتب سطراً لكل صورة (احذف سطر المثال)، ثم شغّل الأداة من جديد.")
        return
    check_only = "--check" in args

    try:
        from PIL import Image
    except ImportError:
        sys.exit("[X] تحتاج مكتبة Pillow:  pip install pillow")

    with open(CATALOG, encoding="utf-8") as f:
        catalog = json.load(f)
    by_answer = {norm(a["answer"]): a for a in catalog}
    for a in catalog:
        for alias in a.get("aliases", []):
            by_answer.setdefault(norm(alias), a)
    ids = {a["id"] for a in catalog}
    used_titles = {norm(v.get("title")) for a in catalog for v in a["variants"] if v.get("title")}
    used_sources = {v.get("source") for a in catalog for v in a["variants"] if v.get("source")}
    existing_hashes = set()
    hash_file = os.path.join(BANK, ".hashes.json")  # بصمات الأصول المضافة بالأداة (لمنع التكرار)
    if os.path.exists(hash_file):
        with open(hash_file, encoding="utf-8") as f:
            existing_hashes = set(json.load(f))
    next_num = max([int(m.group(1)) for f in os.listdir(IMAGES) if (m := re.match(r"^(\d+)\.webp$", f))] + [0]) + 1

    rows = read_sheet()
    if not rows:
        sys.exit("[X] صور.tsv فارغ — اكتب سطراً لكل صورة.")

    errors, warnings, plan, seen_files, seen_hashes = [], [], [], set(), set()
    for n, r in rows:
        where = f"السطر {n}"
        missing = [c for c in REQUIRED if not r.get(c)]
        if missing:
            errors.append(f"{where}: ناقص {'، '.join(missing)}")
            continue
        src = os.path.join(INBOX, r["ملف"])
        if not r["ملف"].lower().endswith(IMAGE_EXT):
            errors.append(f"{where}: «{r['ملف']}» ليس صورة")
            continue
        if not os.path.isfile(src):
            errors.append(f"{where}: لا يوجد ملف «{r['ملف']}» في مجلد صور-جديدة")
            continue
        if r["ملف"] in seen_files:
            errors.append(f"{where}: الصورة «{r['ملف']}» مكتوبة مرتين")
            continue
        seen_files.add(r["ملف"])
        with open(src, "rb") as f:
            digest = hashlib.sha1(f.read()).hexdigest()
        if digest in existing_hashes or digest in seen_hashes:
            errors.append(f"{where}: هذه الصورة مضافة من قبل")
            continue
        seen_hashes.add(digest)
        try:
            with Image.open(src) as im:
                im.verify()
            with Image.open(src) as im:
                w, h = im.size
        except Exception:
            errors.append(f"{where}: تعذّر فتح «{r['ملف']}» — الملف تالف أو ليس صورة")
            continue
        if min(w, h) < 300:
            warnings.append(f"{where}: الصورة صغيرة ({w}×{h}) وستبدو باهتة على التلفاز")
        if r["صعوبة"] not in DIFFICULTY:
            errors.append(f"{where}: الصعوبة يجب أن تكون سهل أو متوسط أو صعب")
        audience = AUDIENCE.get(r["جمهور"])
        if not audience:
            errors.append(f"{where}: الجمهور يجب أن يكون «عادي» أو «متمرس»")
        focus = 5
        if r.get("أهم قطعة"):
            if not r["أهم قطعة"].isdigit() or not 1 <= int(r["أهم قطعة"]) <= 16:
                errors.append(f"{where}: «أهم قطعة» رقم من ١ إلى ١٦ (شبكة ٤×٤ تُعدّ كالكتابة الإنجليزية: ١ أعلى اليسار، ٤ أعلى اليمين، ١٦ أسفل اليمين)")
            else:
                focus = int(r["أهم قطعة"]) - 1
        if r.get("المصدر") and r["المصدر"] in used_sources:
            warnings.append(f"{where}: المصدر نفسه مستعمل في صورة أخرى في البنك")
        elif norm(r["ملف"]) in used_titles:
            warnings.append(f"{where}: صورة بالاسم نفسه موجودة في البنك")
        plan.append((n, r, src, digest, audience, focus))

    if errors:
        print("\n".join(["[X] لم يُكتب شيء. صحّح هذه الأسطر ثم أعد التشغيل:"] + ["  - " + e for e in errors]))
        sys.exit(1)

    added_answers, added_shots, report = [], 0, []
    new_by_answer = {}
    for n, r, src, digest, audience, focus in plan:
        key = norm(r["جواب"])
        entry = by_answer.get(key) or new_by_answer.get(key)
        if entry and norm(entry.get("category")) != norm(r["قسم"]):
            warnings.append(f"السطر {n}: «{r['جواب']}» موجود في قسم «{entry['category']}» فأُضيفت الصورة له هناك")
        if not entry:
            new_id = "u" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:8]
            while new_id in ids:
                new_id = "u" + hashlib.sha1((new_id + key).encode("utf-8")).hexdigest()[:8]
            ids.add(new_id)
            entry = {
                "id": new_id,
                "family": r["عائلة"],
                "category": r["قسم"],
                "answer": r["جواب"],
                "aliases": [x.strip() for x in re.split("[،,]", r.get("أسماء أخرى", "")) if x.strip()],
                "prompt": r.get("سؤال", ""),
                "difficulty": r["صعوبة"],
                "variants": [],
            }
            new_by_answer[key] = entry
            added_answers.append(entry)
        else:
            for x in re.split("[،,]", r.get("أسماء أخرى", "")):
                if x.strip() and norm(x) not in {norm(a) for a in entry["aliases"]} and norm(x) != norm(entry["answer"]):
                    entry["aliases"].append(x.strip())
        name = f"{next_num}.webp"
        next_num += 1
        # sha1 الأصل: صفحة بنك الصور تمحوه من .hashes.json عند حذف الصورة، فيمكن إضافتها من جديد
        variant = {"file": name, "audience": audience, "focus": focus, "title": r["ملف"], "author": r["المصوّر"], "license": r["الرخصة"], "sha1": digest}
        if r.get("المصدر"):
            variant["source"] = r["المصدر"]
        if r.get("رابط الرخصة"):
            variant["deed"] = r["رابط الرخصة"]
        entry["variants"].append(variant)
        added_shots += 1
        report.append((src, name, digest, r["جواب"]))

    if warnings:
        print("\n".join(["[!] تنبيهات:"] + ["  - " + w for w in warnings]))
    if check_only:
        print(f"[✓] كل شيء صحيح: {added_shots} صورة، منها {len(added_answers)} جواب جديد. (لم يُكتب شيء — شغّل بلا --check للإضافة)")
        return

    written = []
    try:
        for src, name, _, _ in report:
            im = Image.open(src)
            im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            if max(im.size) > SIZE:
                im.thumbnail((SIZE, SIZE), Image.LANCZOS)
            dst = os.path.join(IMAGES, name)
            im.save(dst, "WEBP", quality=QUALITY, method=6)
            written.append(dst)
        catalog.extend(added_answers)
        tmp = CATALOG + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(catalog, f, ensure_ascii=False, indent=1)
        os.replace(tmp, CATALOG)
    except Exception:
        for dst in written:
            os.remove(dst)
        raise

    with open(hash_file, "w", encoding="utf-8") as f:
        json.dump(sorted(existing_hashes | {d for _, _, d, _ in report}), f)
    done = os.path.join(INBOX, "تمت", datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S"))
    os.makedirs(done, exist_ok=True)
    for src, _, _, _ in report:
        shutil.move(src, os.path.join(done, os.path.basename(src)))
    shutil.move(SHEET, os.path.join(done, "صور.tsv"))
    with open(SHEET, "w", encoding="utf-8") as f:
        f.write("\t".join(COLUMNS) + "\n")
    print(f"[✓] أُضيفت {added_shots} صورة ({len(added_answers)} جواب جديد). الأصول والجدول نُقلت إلى {done}")


if __name__ == "__main__":
    main()
