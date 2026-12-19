// ابنِ كتالوج التوزيع في الذاكرة فقط. مجلد الصور المحلي قد يضم لقطات شخصية أو محذوفة.
export const photoCatalog = "presets/الصور/catalog.json";
const images = "presets/الصور/images/";
export function releasePhotos(catalog, files) {
  const available = new Set(files);
  const excluded = new Set();
  for (const row of catalog) for (const v of row.variants) {
    if (/^personal-/i.test(v.file) || !v.license?.trim() || /شخصي|لم يُتحقق من إذن التوزيع/.test(v.license)) excluded.add(v.file);
  }
  const used = new Set();
  const answers = [];
  for (const row of catalog) {
    const variants = row.variants.filter(v => !excluded.has(v.file) && available.has(images + v.file));
    if (!variants.length) continue;
    for (const shot of variants) used.add(images + shot.file);
    answers.push({ ...row, variants });
  }
  return { answers, files: files.filter(file => !file.startsWith(images) || used.has(file)) };
}
