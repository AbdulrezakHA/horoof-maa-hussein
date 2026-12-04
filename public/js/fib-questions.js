/**
 * محرّر أسئلة «الجواب المخادع»: بطاقة قابلة للطيّ لكل سؤال
 * (عشرة حقول لا تتّسع لها صفوف جدول كبقية الألعاب).
 */
import { icon, hydrateIcons, toast } from "/js/ds.js";
import { mountBack, readTextFile, baseName, downloadText, parseColumns } from "/js/admin.js";
import { fibNormalize, FIB_ANSWER_MAX } from "/shared/fib.js";

const FAKES = 6;
const $ = (id) => document.getElementById(id);
const state = { packs: [], icons: [], id: null, icon: "mask", items: [], dirty: false, search: "" };

const node = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const button = (cls, iconName, text, onClick) => {
  const b = node("button", cls);
  b.type = "button";
  b.append(icon(iconName), document.createTextNode(text));
  b.addEventListener("click", onClick);
  return b;
};
const pill = (text, tone, iconName) => {
  const s = node("span", `ds-pill ${tone}`);
  s.append(icon(iconName), document.createTextNode(text));
  return s;
};

const blank = () => ({ text: "", answer: "", fakes: Array(FAKES).fill(""), hard: false, alts: "" });
const isEmpty = (q) => ![q.text, q.answer, q.alts, ...q.fakes].some((v) => v.trim());
const fromData = (q) => ({ text: q.text, answer: q.answer, fakes: Array.from({ length: FAKES }, (_, i) => q.fakes[i] || ""), hard: !!q.hard, alts: (q.alts || []).join(" / ") });
const altList = (q) => q.alts.split("/").map((a) => a.trim()).filter(Boolean);
const toBody = (items) => items.map((q) => ({ text: q.text.trim(), answer: q.answer.trim(), fakes: q.fakes.map((f) => f.trim()).filter(Boolean), hard: q.hard, alts: altList(q) }));
const toCells = (q) => [q.text, q.answer, ...q.fakes, q.hard ? "صعب" : "", altList(q).join("/")].map((c) => c.trim());

/** صف ملصوق ← سؤال. */
const fromCells = (c) => ({
  text: c[0] || "",
  answer: (c[1] || "").slice(0, FIB_ANSWER_MAX),
  fakes: Array.from({ length: FAKES }, (_, i) => (c[2 + i] || "").slice(0, FIB_ANSWER_MAX)),
  hard: /^(صعب|hard|1)$/i.test(c[2 + FAKES] || ""),
  alts: c[3 + FAKES] || "",
});
const readRows = (text) => {
  const parsed = parseColumns(text, { separators: /[,;|]/, header: /^(السؤال|سؤال|question)$/i });
  return { icon: parsed.icon, items: parsed.rows.map(fromCells) };
};

/** مشاكل كل سؤال: خطأ يمنع الحفظ، وتنبيه لا يمنعه. */
function problems(items) {
  const seen = new Set();
  return items.map((q) => {
    if (isEmpty(q)) return {};
    const key = fibNormalize(q.text);
    if (!key) return { error: "ينقصه نص السؤال" };
    if (!fibNormalize(q.answer)) return { error: "ينقصه الجواب الصحيح" };
    if (seen.has(key)) return { error: "سؤال مكرّر" };
    seen.add(key);
    const taken = new Set([q.answer, ...altList(q)].map(fibNormalize));
    let good = 0;
    let clash = "";
    for (const f of q.fakes) {
      const k = fibNormalize(f);
      if (!k) continue;
      if (taken.has(k)) clash = f.trim();
      else {
        taken.add(k);
        good++;
      }
    }
    if (!good) return { error: "ينقصه جواب مزيف" };
    if (clash) return { warn: `«${clash}» مكرّر أو يطابق الصحيح — سيُهمل` };
    return good < FAKES ? { warn: `${good} أجوبة مزيفة من ${FAKES}` } : {};
  });
}

/* ------------------------------- الخادم ------------------------------- */

async function api(path, body) {
  const res = await fetch(`/api/fib${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "خطأ");
  return data;
}
const fail = (err) => toast(String(err.message || err), "warning", 6000);

function setDirty(value) {
  state.dirty = value;
  $("saveLabel").textContent = value ? "حفظ التعديلات" : "محفوظ";
  $("saveBtn").disabled = !value;
}
const leaveOk = () => !state.dirty || confirm("لديك تعديلات غير محفوظة. هل تريد تجاهلها؟");

async function loadList() {
  state.packs = (await api("/packs")).packs;
  const box = $("packs");
  box.replaceChildren();
  for (const p of state.packs) {
    const label = `${p.name} · ${p.total} سؤال · ${p.hard} صعب${p.warnings ? ` · ${p.warnings} تنبيه` : ""}`;
    const b = button("ds-btn ds-btn--block", p.icon || "mask", label, () => leaveOk() && open(p.id).catch(fail));
    b.setAttribute("aria-pressed", String(p.id === state.id));
    box.appendChild(b);
  }
}

function show(id, packIcon, items) {
  state.id = id;
  state.icon = packIcon || "mask";
  state.items = items;
  state.search = "";
  $("search").value = "";
  $("name").value = id || "";
  $("editor").hidden = false;
  $("deleteBtn").hidden = !id;
  renderPicker();
  renderList();
  setDirty(false);
}

async function open(id) {
  const data = await api(`/get?id=${encodeURIComponent(id)}`);
  show(id, data.icon, data.questions.map(fromData));
  await loadList();
  $("editor").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderPicker() {
  $("iconNow").replaceChildren(icon(state.icon));
  const box = $("iconPicker");
  box.replaceChildren();
  for (const id of state.icons) {
    const b = node("button", "ds-btn ds-btn--icon ds-btn--sm");
    b.type = "button";
    b.title = id;
    b.setAttribute("aria-label", id);
    b.setAttribute("aria-pressed", String(id === state.icon));
    b.appendChild(icon(id));
    b.addEventListener("click", () => {
      state.icon = id;
      $("iconBox").open = false;
      renderPicker();
      setDirty(true);
    });
    box.appendChild(b);
  }
}

/* ------------------------------ الأسئلة ------------------------------ */

function field(label, value, onInput, max) {
  const box = node("label", "ds-field");
  const input = node("input", "ds-input");
  input.value = value;
  if (max) input.maxLength = max;
  input.addEventListener("input", () => {
    onInput(input.value);
    setDirty(true);
    refreshNotes();
  });
  box.append(node("span", "ds-label", label), input);
  return box;
}

function card(q) {
  const box = node("details", "ds-card ds-card--sm ds-collapse");
  box.question = q;
  const head = node("summary", "ds-card-title");
  const title = node("span", "ds-text", q.text || "سؤال جديد");
  const flags = node("span", "ds-cluster ds-cluster--tight");
  head.append(title, flags);

  const body = node("div", "ds-stack ds-stack--tight");
  const note = node("p", "ds-hint ds-hint--error");
  const fakes = node("div", "ds-grid ds-grid--2");
  q.fakes.forEach((value, i) => fakes.appendChild(field(`مزيف ${i + 1}`, value, (v) => (q.fakes[i] = v), FIB_ANSWER_MAX)));
  const hard = node("input", "ds-switch");
  hard.type = "checkbox";
  hard.checked = q.hard;
  hard.addEventListener("change", () => {
    q.hard = hard.checked;
    setDirty(true);
    refreshNotes();
  });
  const hardRow = node("label", "ds-cluster ds-cluster--between");
  hardRow.append(node("span", "ds-label", "سؤال صعب (يصلح مضاعفاً)"), hard);
  body.append(
    field("السؤال", q.text, (v) => {
      q.text = v;
      title.textContent = v || "سؤال جديد";
    }, 200),
    field("الجواب الصحيح", q.answer, (v) => (q.answer = v), FIB_ANSWER_MAX),
    fakes,
    field("صيغ أخرى مقبولة (تفصلها /)", q.alts, (v) => (q.alts = v)),
    hardRow,
    note,
    button("ds-btn ds-btn--sm ds-btn--danger", "close", "حذف السؤال", () => {
      if (!isEmpty(q) && !confirm("حذف هذا السؤال؟")) return;
      state.items.splice(state.items.indexOf(q), 1);
      setDirty(true);
      renderList();
    }),
  );
  box.append(head, body);
  box.note = note;
  box.flags = flags;
  return box;
}

function renderList() {
  const box = $("questions");
  box.replaceChildren();
  const find = fibNormalize(state.search);
  for (const q of state.items) {
    if (!find || fibNormalize([q.text, q.answer, ...q.fakes].join(" ")).includes(find)) box.appendChild(card(q));
  }
  $("emptyMsg").hidden = box.children.length > 0;
  refreshNotes();
}

function refreshNotes() {
  const found = problems(state.items);
  for (const box of $("questions").children) {
    const p = found[state.items.indexOf(box.question)] || {};
    box.note.textContent = p.error || p.warn || "";
    box.flags.replaceChildren(
      ...(box.question.hard ? [pill("صعب", "ds-pill--sun", "bolt")] : []),
      ...(p.error ? [pill("ينقصه شيء", "ds-pill--coral", "warning")] : p.warn ? [pill("تنبيه", "ds-pill--sky", "info")] : []),
    );
  }
  const filled = state.items.filter((q) => !isEmpty(q));
  const errors = found.filter((p) => p.error).length;
  $("stats").replaceChildren(
    pill(`${filled.length} سؤال`, "", "scroll"),
    pill(`${filled.filter((q) => q.hard).length} صعب`, "ds-pill--sun", "bolt"),
    errors ? pill(`${errors} يحتاج إصلاحاً`, "ds-pill--coral", "warning") : pill("لا أخطاء", "ds-pill--mint", "check"),
  );
}

function addQuestion() {
  state.search = "";
  $("search").value = "";
  const q = blank();
  state.items.push(q);
  setDirty(true);
  renderList();
  const last = $("questions").lastElementChild;
  last.open = true;
  last.querySelector("input").focus();
}

/* --------------------------- الحفظ والملفات --------------------------- */

function freeName(wanted) {
  const taken = new Set(state.packs.map((p) => p.id.toLowerCase()));
  let name = wanted;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${wanted} ${i}`;
  return name;
}

$("saveBtn").addEventListener("click", async () => {
  const name = $("name").value.trim();
  if (!name) return toast("اكتب اسم المجموعة", "warning");
  const bad = problems(state.items).filter((p) => p.error).length;
  if (bad) return toast(`أصلح الأسئلة المعلّمة أو احذفها (${bad})`, "warning");
  const same = state.id && state.id.toLowerCase() === name.toLowerCase();
  if (!same && freeName(name) !== name && !confirm(`توجد مجموعة باسم «${name}». هل تستبدلها؟`)) return;
  try {
    await api("/save", { id: name, icon: state.icon, questions: toBody(state.items.filter((q) => !isEmpty(q))) });
    if (state.id && !same) await api("/delete", { id: state.id });
    state.dirty = false;
    await open(name);
    toast("تم الحفظ", "check");
  } catch (err) {
    fail(err);
  }
});

$("deleteBtn").addEventListener("click", async () => {
  if (!state.id || !confirm(`حذف المجموعة «${state.id}» نهائياً؟`)) return;
  try {
    await api("/delete", { id: state.id });
    state.id = null;
    state.dirty = false;
    $("editor").hidden = true;
    await loadList();
  } catch (err) {
    fail(err);
  }
});

$("newBtn").addEventListener("click", () => {
  if (!leaveOk()) return;
  show(null, "mask", []);
  loadList().catch(fail);
  addQuestion();
  $("name").focus();
});
$("addBtn").addEventListener("click", addQuestion);
$("search").addEventListener("input", () => {
  state.search = $("search").value;
  renderList();
});
$("name").addEventListener("input", () => setDirty(true));

$("importBtn").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", async () => {
  const files = [...$("fileInput").files];
  $("fileInput").value = "";
  if (!files.length || !leaveOk()) return;
  let last = null;
  for (const file of files) {
    try {
      const parsed = readRows(await readTextFile(file));
      const found = problems(parsed.items);
      const good = parsed.items.filter((_, i) => !found[i].error);
      if (!good.length) throw new Error(`«${file.name}»: لا يوجد سؤال صالح — راجع ترتيب الأعمدة`);
      await loadList();
      const name = freeName(baseName(file));
      await api("/save", { id: name, icon: parsed.icon || "mask", questions: toBody(good) });
      const skipped = parsed.items.length - good.length;
      toast(`استُوردت «${name}»: ${good.length} سؤال${skipped ? ` — تُجوهل ${skipped}` : ""}`, "check", 6000);
      last = name;
    } catch (err) {
      fail(err);
    }
  }
  state.dirty = false;
  if (last) await open(last).catch(fail);
});

$("exportBtn").addEventListener("click", () => {
  const items = state.items.filter((q) => !isEmpty(q));
  if (!items.length) return toast("لا يوجد ما يُصدَّر", "warning");
  const head = ["# السؤال", "الجواب", ...Array.from({ length: FAKES }, (_, i) => `مزيف ${i + 1}`), "المستوى", "صيغ مقبولة"];
  const lines = [`# أيقونة: ${state.icon}`, head.join("\t"), ...items.map((q) => toCells(q).join("\t"))];
  downloadText(`${$("name").value.trim() || "أسئلة"}.tsv`, lines.join("\n") + "\n");
});

let pasted = [];
const closePaste = () => $("pasteModal").classList.remove("is-open");

function previewPaste() {
  pasted = readRows($("pasteText").value).items;
  const found = problems(pasted);
  const body = $("pasteBody");
  body.replaceChildren();
  pasted.slice(0, 6).forEach((q, i) => {
    const tr = body.insertRow();
    tr.insertCell().textContent = q.text || "—";
    tr.insertCell().textContent = q.answer || "—";
    tr.insertCell().textContent = found[i].error || found[i].warn || "سليم";
  });
  const good = found.filter((p) => !p.error).length;
  $("pastePreview").hidden = !pasted.length;
  $("pasteInfo").textContent = pasted.length ? `${good} سؤال صالح من ${pasted.length}${pasted.length > 6 ? " (تظهر أول ستة)" : ""}` : "";
  $("pasteApply").disabled = !pasted.length;
}

$("pasteBtn").addEventListener("click", () => {
  $("pasteText").value = "";
  previewPaste();
  $("pasteModal").classList.add("is-open");
  setTimeout(() => $("pasteText").focus(), 50);
});
$("pasteText").addEventListener("input", previewPaste);
$("pasteCancel").addEventListener("click", closePaste);
$("pasteModal").addEventListener("click", (e) => e.target === $("pasteModal") && closePaste());
$("pasteApply").addEventListener("click", () => {
  state.items = state.items.filter((q) => !isEmpty(q)).concat(pasted);
  setDirty(true);
  renderList();
  closePaste();
  toast(`أُضيف ${pasted.length} سؤال — اضغط «حفظ»`, "check");
});

window.addEventListener("beforeunload", (e) => {
  if (!state.dirty) return;
  e.preventDefault();
  e.returnValue = "";
});

hydrateIcons();
mountBack($("backBtn"), $("backLabel"));
(async () => {
  const svg = await (await fetch("/icons.svg")).text();
  state.icons = [...svg.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]);
  await loadList();
})().catch(fail);
