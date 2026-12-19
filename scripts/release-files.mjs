import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isShippable } from "../server/updater.js";
import { photoCatalog, releasePhotos } from "./release-photos.mjs";

// في البناء المحلي فقط: أكمل وحدات التشغيل التي تستوردها الملفات المتتبعة مباشرةً أو بالتتابع.
// لا نمسح مجلد public بحثاً عن ملفات جديدة، فقد يضم تجارب ومحتوى شخصياً.
function includeModules(root, files, publish) {
  const local = [];
  for (const rel of files) {
    if (!/^(?:public|shared|server)\/.*\.(?:html|js)$/.test(rel)) continue;
    const source = fs.readFileSync(path.join(root, rel), "utf8");
    const web = rel.startsWith("public/");
    const base = path.posix.dirname(web ? rel.slice(7) : rel);
    const references = /(?:\bfrom\s+|\bimport\s*|<script\b[^>]*?\bsrc=[ \t]*)["']([./][\w./-]+\.js)["']/g;
    for (const [, ref] of source.matchAll(references)) {
      const target = path.posix.resolve("/", base, ref).slice(1);
      const file = web && !target.startsWith("shared/") ? `public/${target}` : target;
      if (files.has(file)) continue;
      if (publish || !/^(?:public\/js|server|shared)\/[\w-]+\.js$/.test(file) || !fs.lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`وحدة ناقصة في التوزيع: ${file} (من ${rel}). تأكّد من وجودها وإدراجها في Git.`);
      }
      files.add(file);
      local.push(file);
    }
  }
  if (local.length) console.log(`وحدات محلية مطلوبة للتجربة فقط (${local.length}): ${local.join("، ")}`);
}

/** نفس الملفات ونهايات الأسطر للمثبّت والتحديث واختبار التحديث. */
export function releaseFiles(root, { publish = false } = {}) {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0");
  const candidates = new Set(tracked.filter(rel => isShippable(rel) && fs.existsSync(path.join(root, rel))));
  includeModules(root, candidates, publish);
  const catalog = candidates.has(photoCatalog) ? JSON.parse(fs.readFileSync(path.join(root, photoCatalog), "utf8")) : [];
  const { files, answers } = releasePhotos(catalog, [...candidates]);
  function read(rel) {
    if (rel === photoCatalog) return Buffer.from(JSON.stringify(answers, null, 1) + "\n");
    const buf = fs.readFileSync(path.join(root, rel));
    if (!/\.(js|mjs|json|html|css|svg|tsv|txt|md|ps1)$/i.test(rel)) return buf;
    const text = buf.toString("utf8").replace(/\r\n/g, "\n");
    return Buffer.from(rel.endsWith(".ps1") ? text.replace(/\n/g, "\r\n") : text, "utf8");
  }
  return { files, read };
}
