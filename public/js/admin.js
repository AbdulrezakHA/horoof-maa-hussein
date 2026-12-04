/* أدوات صفحات الأسئلة والكلمات: زر الرجوع، قراءة الملفات وحفظها، وتقسيم الأعمدة الملصوقة. */

/**
 * زر الرجوع: من لوحة الحكم (‎?from=referee) يعود إليها، وإلا يعود إلى صفحة الإعدادات.
 * لا يظهر طريق إلى لوحة الحكم لمن لم يأتِ منها.
 */
export function mountBack(link, label) {
  const params = new URLSearchParams(location.search);
  if (params.get("from") !== "referee") return;
  link.href = `/referee?${new URLSearchParams({ room: params.get("room") || "main" })}`;
  label.textContent = "رجوع إلى لوحة الحكم";
}

/**
 * يقرأ ملف كلمات نصياً. Excel يحفظ بأكثر من ترميز: UTF-8 أو UTF-16 أو العربي القديم (1256).
 */
export async function readTextFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    throw new Error("ملف Excel لا يُقرأ مباشرة: احفظه بصيغة «CSV UTF-8»، أو انسخ الأعمدة والصقها.");
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

/** اسم الملف بلا امتداد — يصير اسم المجموعة المستوردة. */
export const baseName = (file) => file.name.replace(/\.[^.]+$/, "").trim().slice(0, 56) || "مستورد";

export function downloadText(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/tab-separated-values;charset=utf-8" }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** يقسّم سطراً على الفاصل، مع احترام علامات الاقتباس التي يضيفها Excel إلى CSV. */
function splitLine(line, separators) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (separators.test(ch)) {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.replace(/\s+/g, " ").trim());
}

/**
 * نص ملصوق أو ملف ← صفوف من خلايا. الفاصل Tab (النسخ من الجداول)، وإلا فاصلة أو | أو فاصلة منقوطة.
 * يتجاهل الأسطر الفارغة وأسطر # وسطر العناوين، ويعيد أيقونة الملف إن وُجدت.
 */
export function parseColumns(text, { separators = /[|,،;؛]/, header = /^(ال)?(كلمة|أساسية|word)( الأساسية)?$/i } = {}) {
  let icon = "";
  const rows = [];
  for (const line of String(text || "").replace(/^﻿/, "").split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    if (line.trim().startsWith("#")) {
      icon = /^#\s*أيقونة\s*[:：]\s*([\w-]+)/.exec(line.trim())?.[1] || icon;
      continue;
    }
    const cells = splitLine(line, line.includes("\t") ? /\t/ : separators);
    if (!rows.length && header.test(cells[0])) continue;
    if (cells.some(Boolean)) rows.push(cells);
  }
  return { icon, rows };
}
