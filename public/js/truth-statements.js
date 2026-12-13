/**
 * محرّر معلومات «كذبة ولا حقيقة؟»: بطاقة قابلة للطيّ لكل معلومة
 * (النص، الحكم، المستوى، السبب).
 */
import { icon, hydrateIcons, toast } from "/js/ds.js";
import { mountBack, readTextFile, baseName, downloadText, parseColumns } from "/js/admin.js";
import { TRUTH_LEVELS } from "/shared/truth.js";

const DEFAULT_ICON = "question";
const MAX = 220;
const $ = (id) => document.getElementById(id);
const state = { packs: [], icons: [], id: null, icon: DEFAULT_ICON, items: [], dirty: false, search: "" };
const LEVEL_KEYS = Object.keys(TRUTH_LEVELS);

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

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().replace(/[ًٌٍَُِّْـ]/g, "").replace(/[؟?.!،,«»"]/g, "").toLowerCase();
const blank = () => ({ text: "", truth: null, level: "easy", why: "" });
const isEmpty = (x) => ![x.text, x.why].some((v) => v.trim()) && x.truth == null;
const fromData = (x) => ({ text: x.text, truth: !!x.truth, level: x.level || "easy", why: x.why || "" });
const toBody = (items) => items.map((x) => ({ text: x.text.trim(), truth: x.truth, level: x.level, why: x.why.trim() }));
const toCells = (x) => [x.text.trim(), x.truth ? "حقيقة" : "كذبة", TRUTH_LEVELS[x.level], x.why.trim()];

const readTruth = (v) => {
  const s = String(v || "").trim();
  if (/^(حقيقة|حقيقه|صح|صحيح|true|1)$/i.test(s)) return true;
  if (/^(كذبة|كذبه|كذب|خطأ|خطا|خيال|false|0)$/i.test(s)) return false;
  return null;
};
const readLevel = (v) => {
  const s = String(v || "").trim();
  if (LEVEL_KEYS.includes(s)) return s;
  return Object.entries(TRUTH_LEVELS).find(([, ar]) => ar === s)?.[0] || "easy";
};

/** صف ملصوق ← معلومة. */
const fromCells = (c) => ({ text: (c[0] || "").slice(0, MAX), truth: readTruth(c[1]), level: readLevel(c[2]), why: (c[3] || "").slice(0, MAX) });
const readRows = (text) => {
  const parsed = parseColumns(text, { separators: /[;|]/, header: /^(المعلومة|معلومة|statement)$/i });
  return { icon: parsed.icon, items: parsed.rows.map(fromCells) };
};

/** مشاكل كل معلومة: خطأ يمنع الحفظ، وتنبيه لا يمنعه. */
function problems(items) {
  const seen = new Set();
  return items.map((x) => {
    if (isEmpty(x)) return {};
    const key = norm(x.text);
    if (!key) return { error: "ينقصها النص" };
    if (x.truth == null) return { error: "اختر حقيقة أو كذبة" };
    if (seen.has(key)) return { error: "معلومة مكرّرة" };
    seen.add(key);
    return x.why.trim() ? {} : { warn: "بلا سبب — يُستحسن سبب قصير يظهر بعد الجواب" };
  });
}

/* ------------------------------- الخادم ------------------------------- */

async function api(path, body) {
  const res = await fetch(`/api/truth${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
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
    const label = `${p.name} · ${p.total} معلومة${p.warnings ? ` · ${p.warnings} تنبيه` : ""}`;
    const b = button("ds-btn ds-btn--block", p.icon || DEFAULT_ICON, label, () => leaveOk() && open(p.id).catch(fail));
    b.setAttribute("aria-pressed", String(p.id === state.id));
    box.appendChild(b);
  }
}

function show(id, packIcon, items) {
  state.id = id;
  state.icon = packIcon || DEFAULT_ICON;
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
  show(id, data.icon, data.items.map(fromData));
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

/* ------------------------------ المعلومات ------------------------------ */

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

function seg(options, value, onChange) {
  const box = node("div", "ds-seg");
  const buttons = [];
  for (const [v, label, ic] of options) {
    const b = node("button");
    b.type = "button";
    b.append(icon(ic), document.createTextNode(label));
    b.setAttribute("aria-pressed", String(v === value));
    b.addEventListener("click", () => {
      for (const o of buttons) o.setAttribute("aria-pressed", String(o === b));
      onChange(v);
      setDirty(true);
      refreshNotes();
    });
    buttons.push(b);
    box.appendChild(b);
  }
  return box;
}

function card(x) {
  const box = node("details", "ds-card ds-card--sm ds-collapse");
  box.item = x;
  const head = node("summary", "ds-card-title");
  const title = node("span", "ds-text", x.text || "معلومة جديدة");
  const flags = node("span", "ds-cluster ds-cluster--tight");
  head.append(title, flags);

  const body = node("div", "ds-stack ds-stack--tight");
  const note = node("p", "ds-hint ds-hint--error");
  body.append(
    field("المعلومة", x.text, (v) => {
      x.text = v;
      title.textContent = v || "معلومة جديدة";
    }, MAX),
    node("span", "ds-label", "الحكم"),
    seg([[true, "حقيقة", "check"], [false, "كذبة", "close"]], x.truth, (v) => (x.truth = v)),
    node("span", "ds-label", "المستوى"),
    seg(LEVEL_KEYS.map((k) => [k, TRUTH_LEVELS[k], { easy: "star", medium: "bolt", hard: "target" }[k]]), x.level, (v) => (x.level = v)),
    field("السبب (يظهر بعد الجواب)", x.why, (v) => (x.why = v), MAX),
    note,
    button("ds-btn ds-btn--sm ds-btn--danger", "close", "حذف المعلومة", () => {
      if (!isEmpty(x) && !confirm("حذف هذه المعلومة؟")) return;
      state.items.splice(state.items.indexOf(x), 1);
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
  const box = $("items");
  box.replaceChildren();
  const find = norm(state.search);
  for (const x of state.items) {
    if (!find || norm(`${x.text} ${x.why}`).includes(find)) box.appendChild(card(x));
  }
  $("emptyMsg").hidden = box.children.length > 0;
  refreshNotes();
}

function refreshNotes() {
  const found = problems(state.items);
  for (const box of $("items").children) {
    const x = box.item;
    const p = found[state.items.indexOf(x)] || {};
    box.note.textContent = p.error || p.warn || "";
    box.flags.replaceChildren(
      ...(x.truth == null ? [] : [pill(x.truth ? "حقيقة" : "كذبة", x.truth ? "ds-pill--mint" : "ds-pill--coral", x.truth ? "check" : "close")]),
      pill(TRUTH_LEVELS[x.level], x.level === "hard" ? "ds-pill--sun" : "ds-pill--sky", "star"),
      ...(p.error ? [pill("ينقصها شيء", "ds-pill--coral", "warning")] : []),
    );
  }
  const filled = state.items.filter((x) => !isEmpty(x));
  const errors = found.filter((p) => p.error).length;
  const lv = (k) => filled.filter((x) => x.level === k).length;
  $("stats").replaceChildren(
    pill(`${filled.length} معلومة`, "", "scroll"),
    pill(`${filled.filter((x) => x.truth === true).length} حقيقة · ${filled.filter((x) => x.truth === false).length} كذبة`, "ds-pill--sky", "question"),
    pill(`سهل ${lv("easy")} · متوسط ${lv("medium")} · صعب ${lv("hard")}`, "ds-pill--sun", "star"),
    errors ? pill(`${errors} يحتاج إصلاحاً`, "ds-pill--coral", "warning") : pill("لا أخطاء", "ds-pill--mint", "check"),
  );
}

function addItem() {
  state.search = "";
  $("search").value = "";
  state.items.push(blank());
  setDirty(true);
  renderList();
  const last = $("items").lastElementChild;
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
  if (!name) return toast("اكتب اسم القسم", "warning");
  const bad = problems(state.items).filter((p) => p.error).length;
  if (bad) return toast(`أصلح المعلومات المعلّمة أو احذفها (${bad})`, "warning");
  const same = state.id && state.id.toLowerCase() === name.toLowerCase();
  if (!same && freeName(name) !== name && !confirm(`يوجد قسم باسم «${name}». هل تستبدله؟`)) return;
  try {
    await api("/save", { id: name, icon: state.icon, items: toBody(state.items.filter((x) => !isEmpty(x))) });
    if (state.id && !same) await api("/delete", { id: state.id });
    state.dirty = false;
    await open(name);
    toast("تم الحفظ", "check");
  } catch (err) {
    fail(err);
  }
});

$("deleteBtn").addEventListener("click", async () => {
  if (!state.id || !confirm(`حذف القسم «${state.id}» نهائياً؟`)) return;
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
  show(null, DEFAULT_ICON, []);
  loadList().catch(fail);
  addItem();
  $("name").focus();
});
$("addBtn").addEventListener("click", addItem);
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
      const good = parsed.items.filter((x, i) => !found[i].error && !isEmpty(x));
      if (!good.length) throw new Error(`«${file.name}»: لا توجد معلومة صالحة — راجع ترتيب الأعمدة`);
      await loadList();
      const name = freeName(baseName(file));
      await api("/save", { id: name, icon: parsed.icon || DEFAULT_ICON, items: toBody(good) });
      const skipped = parsed.items.length - good.length;
      toast(`استُورد «${name}»: ${good.length} معلومة${skipped ? ` — تُجوهل ${skipped}` : ""}`, "check", 6000);
      last = name;
    } catch (err) {
      fail(err);
    }
  }
  state.dirty = false;
  if (last) await open(last).catch(fail);
});

$("exportBtn").addEventListener("click", () => {
  const items = state.items.filter((x) => !isEmpty(x) && x.truth != null);
  if (!items.length) return toast("لا يوجد ما يُصدَّر", "warning");
  const lines = [`# أيقونة: ${state.icon}`, ["# المعلومة", "الحكم", "المستوى", "السبب"].join("\t"), ...items.map((x) => toCells(x).join("\t"))];
  downloadText(`${$("name").value.trim() || "معلومات"}.tsv`, lines.join("\n") + "\n");
});

let pasted = [];
const closePaste = () => $("pasteModal").classList.remove("is-open");

function previewPaste() {
  pasted = readRows($("pasteText").value).items;
  const found = problems(pasted);
  const body = $("pasteBody");
  body.replaceChildren();
  pasted.slice(0, 6).forEach((x, i) => {
    const tr = body.insertRow();
    tr.insertCell().textContent = x.text || "—";
    tr.insertCell().textContent = x.truth == null ? "—" : x.truth ? "حقيقة" : "كذبة";
    tr.insertCell().textContent = found[i].error || found[i].warn || "سليمة";
  });
  const good = found.filter((p) => !p.error).length;
  $("pastePreview").hidden = !pasted.length;
  $("pasteInfo").textContent = pasted.length ? `${good} معلومة صالحة من ${pasted.length}${pasted.length > 6 ? " (تظهر أول ست)" : ""}` : "";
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
  state.items = state.items.filter((x) => !isEmpty(x)).concat(pasted);
  setDirty(true);
  renderList();
  closePaste();
  toast(`أُضيف ${pasted.length} معلومة — اضغط «حفظ»`, "check");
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
