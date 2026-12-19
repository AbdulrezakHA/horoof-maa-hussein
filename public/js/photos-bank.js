/**
 * صفحة بنك الصور (/photos-bank): كل جواب بصورة واحدة وشارة «+x» لصوره الأخرى.
 * داخل الجواب: تعديل نصوصه، وإضافة صور (قصّ مربّع، تصغير، ضغط WebP في المتصفح) أو حذفها، أو حذف الجواب كله.
 */
import { icon, hydrateIcons, toast, segmented } from "/js/ds.js";
import { mountBack } from "/js/admin.js";
import { answerTest } from "./answer-test.js";
import { photoForms, photoFormsText } from "/shared/answers.js";
import { PHOTO_ANSWER_LENGTH } from "/shared/photos.js";

hydrateIcons();
mountBack(document.getElementById("backBtn"), document.getElementById("backLabel"));

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const AUD = { general: "عادية", enthusiast: "متمرسة" };
const OUT = 800; // مقاس الصورة المحفوظة (مثل بقية البنك)
const PAGE = 120;
const src = (file) => `/photos/${encodeURIComponent(file)}`;
const fail = (err) => toast(String(err?.message || err), "warning", 6000);
const norm = (s) =>
  String(s || "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase();

async function api(path, body) {
  const res = await fetch(`/api/photos/bank${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.error || "تعذّر الاتصال بالخادم");
  return data;
}

const state = { answers: [], categories: [], shown: PAGE, current: null };

/* ---------------- القائمة ---------------- */
async function load() {
  const data = await api("");
  state.answers = data.answers;
  state.categories = data.categories;
  const cat = $("catFilter");
  const was = cat.value;
  cat.replaceChildren(new Option("كل الأقسام", ""), ...state.categories.map((c) => new Option(c, c)));
  cat.value = state.categories.includes(was) ? was : "";
  render();
}

/* قائمة الأقسام في نافذة الجواب: الأقسام الموجودة فقط، وفي آخرها «قسم جديد…» (يمنع أقساماً مكررة بخطأ كتابي). */
const NEW_CAT = "__new__";
function fillCategories(selected) {
  const sel = $("fCategory");
  const cats = selected && !state.categories.includes(selected) ? [...state.categories, selected] : state.categories;
  const ph = new Option("اختر القسم", "");
  ph.disabled = true;
  sel.replaceChildren(ph, ...cats.map((c) => new Option(c, c)), new Option("+ قسم جديد…", NEW_CAT));
  sel.value = selected || "";
  sel.dataset.last = sel.value;
}
$("fCategory").addEventListener("change", (e) => {
  const sel = e.target;
  if (sel.value !== NEW_CAT) {
    sel.dataset.last = sel.value;
    return;
  }
  const name = (prompt("اسم القسم الجديد:") || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) {
    sel.value = sel.dataset.last || "";
    return;
  }
  const same = state.categories.find((c) => norm(c).replace(/\s+/g, "") === norm(name).replace(/\s+/g, ""));
  if (same) toast(`القسم «${same}» موجود — اخترته لك`, "info", 4000);
  fillCategories(same || name);
});

function filtered() {
  const term = norm($("q").value.trim());
  const cat = $("catFilter").value;
  const aud = $("audFilter").value;
  return state.answers.filter((a) => {
    if (cat && a.category !== cat) return false;
    if (aud === "none" && a.variants.length) return false;
    if (aud && aud !== "none" && !a.variants.some((v) => v.audience === aud)) return false;
    return !term || [a.answer, ...(a.aliases || [])].some((x) => norm(x).includes(term));
  });
}

function tile(a) {
  const b = el("button", `ds-gallery-tile${a.variants.length ? "" : " ds-gallery-tile--empty"}`);
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  const pic = el("span", "ds-gallery-image");
  if (a.variants.length) {
    const img = el("img");
    img.loading = "lazy";
    img.alt = "";
    img.src = src(a.variants[0].file);
    pic.append(img);
    if (a.variants.length > 1) pic.append(el("span", "ds-gallery-count", `+${a.variants.length - 1}`));
  } else pic.append(icon("plus"));
  const n = a.variants.length;
  const auds = [...new Set(a.variants.map((v) => AUD[v.audience]))].join(" و");
  b.append(pic, el("strong", "ds-label", a.answer), el("span", "ds-hint", n ? `${a.category} · ${auds}` : "بلا صور: لا يظهر في اللعب"));
  b.addEventListener("click", () => openAnswer(a.id));
  return b;
}

function render() {
  const list = filtered();
  const empty = state.answers.filter((a) => !a.variants.length).length;
  const shots = state.answers.reduce((n, a) => n + a.variants.length, 0);
  $("count").textContent = `${list.length} جواب من ${state.answers.length} · ${shots} صورة${empty ? ` · ${empty} بلا صور` : ""}`;
  $("grid").replaceChildren(...list.slice(0, state.shown).map(tile));
  $("moreBtn").hidden = list.length <= state.shown;
}

for (const id of ["q", "catFilter", "audFilter"]) {
  $(id).addEventListener("input", () => {
    state.shown = PAGE;
    render();
  });
}
$("moreBtn").addEventListener("click", () => {
  state.shown += PAGE;
  render();
});

/* ---------------- الجواب ---------------- */
const dlg = $("answerDlg");
document.addEventListener("answerApproved", () => location.reload());
const find = (id) => state.answers.find((a) => a.id === id);

function replaceAnswer(a) {
  const i = state.answers.findIndex((x) => x.id === a.id);
  if (i >= 0) state.answers[i] = a;
  else state.answers.push(a);
  if (!state.categories.includes(a.category)) {
    state.categories = [...state.categories, a.category].sort((x, y) => x.localeCompare(y, "ar"));
    const cat = $("catFilter");
    const was = cat.value;
    cat.replaceChildren(new Option("كل الأقسام", ""), ...state.categories.map((c) => new Option(c, c)));
    cat.value = was;
  }
  render();
}

function openAnswer(id) {
  const a = id ? find(id) : null;
  state.current = a?.id || null;
  $("answerTitle").textContent = a ? a.answer : "جواب جديد";
  $("fAnswer").maxLength = PHOTO_ANSWER_LENGTH;
  $("fAnswer").value = a?.answer || "";
  fillCategories(a?.category || $("catFilter").value || "");
  $("fAliases").value = photoFormsText(a?.aliases);
  $("fNear").value = photoFormsText(a?.near);
  $("answerTest").replaceChildren(answerTest(() => ({ answer: $("fAnswer").value.trim(), aliases: photoForms($("fAliases").value), near: photoForms($("fNear").value) }),
    current => ({ cards: [...state.answers.filter(x => x !== a), current] }), PHOTO_ANSWER_LENGTH));
  $("fDifficulty").value = a?.difficulty || "متوسط";
  $("fPrompt").value = a?.prompt || "";
  $("answerDelete").hidden = !a;
  renderShots();
  if (!dlg.open) dlg.showModal();
  if (!a) $("fAnswer").focus();
}

function renderShots() {
  const a = find(state.current);
  $("shotsBox").hidden = !a;
  if (!a) return;
  $("shotsTitle").textContent = `الصور (${a.variants.length})`;
  $("noShots").hidden = a.variants.length > 0;
  $("shots").replaceChildren(
    ...a.variants.map((v) => {
      const b = el("button", "ds-gallery-tile");
      b.type = "button";
      const pic = el("span", "ds-gallery-image");
      const img = el("img");
      img.alt = "";
      img.src = src(v.file);
      pic.append(img);
      b.append(pic, el("span", "ds-hint", `${AUD[v.audience]}${v.author ? ` · ${v.author}` : ""}`));
      b.addEventListener("click", () => editShot(a, v));
      return b;
    }),
  );
}

$("answerClose").addEventListener("click", () => dlg.close());
$("answerSave").addEventListener("click", async () => {
  try {
    const { answer } = await api("/save", {
      id: state.current || undefined,
      answer: $("fAnswer").value,
      category: $("fCategory").value,
      aliases: $("fAliases").value,
      near: $("fNear").value,
      difficulty: $("fDifficulty").value,
      prompt: $("fPrompt").value,
    });
    const isNew = !state.current;
    replaceAnswer(answer);
    openAnswer(answer.id);
    toast(isNew ? "أُضيف الجواب — أضف له صورة الآن" : "حُفظ الجواب", "check");
    if (isNew) $("fileInput").click();
  } catch (err) {
    fail(err);
  }
});
$("answerDelete").addEventListener("click", async () => {
  const a = find(state.current);
  if (!a || !confirm(`حذف «${a.answer}» وكل صوره (${a.variants.length})؟\nالصور تنتقل إلى مجلد المحذوفات ولا تضيع.`)) return;
  try {
    await api("/delete", { id: a.id });
    state.answers = state.answers.filter((x) => x !== a);
    dlg.close();
    render();
    toast("حُذف الجواب", "trash");
  } catch (err) {
    fail(err);
  }
});
$("newBtn").addEventListener("click", () => openAnswer(null));
$("addShotBtn").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => {
  const files = [...e.target.files].filter((f) => f.type.startsWith("image/"));
  e.target.value = "";
  if (files.length) addShots(files);
});
// سحب الصور وإفلاتها على نافذة الجواب
dlg.addEventListener("dragover", (e) => state.current && e.preventDefault());
dlg.addEventListener("drop", (e) => {
  if (!state.current) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
  if (files.length) addShots(files);
});

/* ---------------- صورة: القص ثم التفاصيل ---------------- */
const shotDlg = $("shotDlg");
const crop = $("cropCanvas");
const cctx = crop.getContext("2d");
const S = crop.width;
const shot = { mode: "", img: null, url: "", zoom: 1, x: 0, y: 0, focus: 5, audience: "general", blob: null, sha1: "", file: "", resolve: null };

const focusGrid = $("focusGrid");
for (let i = 0; i < 16; i++) {
  const b = el("button");
  b.type = "button";
  b.setAttribute("aria-label", `القطعة ${i + 1}`);
  b.addEventListener("click", () => setFocus(i));
  focusGrid.append(b);
}
function setFocus(i) {
  shot.focus = i;
  [...focusGrid.children].forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
}
segmented($("audSeg"), (v) => (shot.audience = v));
function setAudience(v) {
  shot.audience = v;
  for (const b of $("audSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.value === v));
}

const base = () => S / Math.min(shot.img.naturalWidth, shot.img.naturalHeight);
function clamp() {
  const k = base() * shot.zoom;
  shot.x = Math.min(0, Math.max(S - shot.img.naturalWidth * k, shot.x));
  shot.y = Math.min(0, Math.max(S - shot.img.naturalHeight * k, shot.y));
}
function drawCrop() {
  const k = base() * shot.zoom;
  clamp();
  cctx.clearRect(0, 0, S, S);
  cctx.drawImage(shot.img, shot.x, shot.y, shot.img.naturalWidth * k, shot.img.naturalHeight * k);
  const side = Math.round(S / k);
  const out = Math.min(OUT, side);
  $("cropInfo").textContent = `الأصل ${shot.img.naturalWidth}×${shot.img.naturalHeight} · يُحفظ ${out}×${out}${out < 300 ? " — صغيرة وستبدو باهتة على التلفاز" : ""}`;
}
function zoomTo(z, cx = S / 2, cy = S / 2) {
  const before = base() * shot.zoom;
  shot.zoom = Math.min(4, Math.max(1, z));
  const after = base() * shot.zoom;
  shot.x = cx - ((cx - shot.x) * after) / before;
  shot.y = cy - ((cy - shot.y) * after) / before;
  $("zoom").value = String(shot.zoom);
  drawCrop();
}
$("zoom").addEventListener("input", (e) => zoomTo(Number(e.target.value)));
const toCanvas = (e) => {
  const r = crop.getBoundingClientRect();
  return [((e.clientX - r.left) * S) / r.width, ((e.clientY - r.top) * S) / r.height];
};
let drag = null;
crop.addEventListener("pointerdown", (e) => {
  drag = { p: toCanvas(e), x: shot.x, y: shot.y };
  crop.setPointerCapture(e.pointerId);
});
crop.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const [px, py] = toCanvas(e);
  shot.x = drag.x + px - drag.p[0];
  shot.y = drag.y + py - drag.p[1];
  drawCrop();
});
crop.addEventListener("pointerup", () => (drag = null));
crop.addEventListener("pointercancel", () => (drag = null));
crop.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const [cx, cy] = toCanvas(e);
    zoomTo(shot.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), cx, cy);
  },
  { passive: false },
);

/** يقصّ المربّع المختار ويصغّره ويضغطه WebP؛ ويخفض الجودة إن بقيت الصورة كبيرة. */
async function exportCrop() {
  const k = base() * shot.zoom;
  const side = S / k;
  const out = Math.max(1, Math.min(OUT, Math.round(side)));
  const c = document.createElement("canvas");
  c.width = c.height = out;
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(shot.img, -shot.x / k, -shot.y / k, side, side, 0, 0, out, out);
  for (const q of [0.75, 0.65, 0.5]) {
    const blob = await new Promise((r) => c.toBlob(r, "image/webp", q));
    if (!blob || blob.type !== "image/webp") throw new Error("المتصفح لا يحفظ صور WebP — استعمل Chrome أو Edge");
    if (blob.size <= 350 * 1024 || q === 0.5) return blob;
  }
}

function step(name) {
  const cropping = name === "crop";
  $("cropStep").hidden = !cropping;
  $("detailStep").hidden = cropping;
  $("shotBack").hidden = cropping || shot.mode !== "new";
  $("shotDelete").hidden = shot.mode !== "edit";
  $("shotNextLabel").textContent = cropping ? "التالي" : shot.mode === "new" ? "حفظ الصورة" : "حفظ";
}

function fillCredits(v = {}) {
  $("fAuthor").value = v.author || "";
  $("fLicense").value = v.license || "";
  $("fSource").value = v.source || v.url || "";
}

async function sha1(file) {
  const hash = await crypto.subtle.digest("SHA-1", await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** يفتح أداة القص لكل صورة بالدور؛ يعيد بعد آخر صورة. */
async function addShots(files) {
  const a = find(state.current);
  if (!a) return;
  let added = 0;
  for (const [i, file] of files.entries()) {
    try {
      const ok = await cropOne(a, file, files.length > 1 ? `${i + 1} من ${files.length}` : "");
      if (ok === "stop") break;
      if (ok) added++;
    } catch (err) {
      fail(`${file.name}: ${err.message || err}`);
    }
  }
  if (added) toast(`أُضيفت ${added} صورة`, "check");
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("تعذّر فتح الصورة — الملف تالف أو بصيغة لا يقرؤها المتصفح"));
    };
    img.src = url;
  });
}

async function cropOne(a, file, progress) {
  const [{ img, url }, hash] = await Promise.all([loadImage(file), sha1(file)]);
  Object.assign(shot, { mode: "new", img, url, zoom: 1, sha1: hash, blob: null, file: "" });
  const k = base();
  shot.x = (S - img.naturalWidth * k) / 2;
  shot.y = (S - img.naturalHeight * k) / 2;
  $("zoom").value = "1";
  $("shotTitle").textContent = `صورة لـ«${a.answer}»`;
  $("shotStep").textContent = progress;
  $("shotStep").hidden = !progress;
  setFocus(5);
  const previous = a.variants[a.variants.length - 1];
  setAudience(previous?.audience || "general");
  fillCredits(previous);
  step("crop");
  drawCrop();
  shotDlg.showModal();
  return new Promise((resolve) => (shot.resolve = resolve)).finally(() => {
    URL.revokeObjectURL(url);
    if ($("shotImg").src.startsWith("blob:")) URL.revokeObjectURL($("shotImg").src);
  });
}

function editShot(a, v) {
  Object.assign(shot, { mode: "edit", file: v.file, blob: null, resolve: null });
  $("shotTitle").textContent = `صورة لـ«${a.answer}»`;
  $("shotStep").hidden = true;
  $("shotImg").src = src(v.file);
  setFocus(v.focus ?? 5);
  setAudience(v.audience);
  fillCredits(v);
  step("detail");
  shotDlg.showModal();
}

const credits = () => ({ author: $("fAuthor").value, license: $("fLicense").value, source: $("fSource").value });
const finish = (value) => {
  shotDlg.close();
  const r = shot.resolve;
  shot.resolve = null;
  r?.(value);
};

$("shotNext").addEventListener("click", async () => {
  const btn = $("shotNext");
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    if (!$("cropStep").hidden) {
      shot.blob = await exportCrop();
      $("shotImg").src = URL.createObjectURL(shot.blob);
      step("detail");
      return;
    }
    const a = find(state.current);
    const body = { id: a.id, audience: shot.audience, focus: shot.focus, ...credits() };
    if (shot.mode === "new") {
      const image = await new Promise((r) => {
        const fr = new FileReader();
        fr.onload = () => r(fr.result);
        fr.readAsDataURL(shot.blob);
      });
      replaceAnswer((await api("/shot/add", { ...body, image, sha1: shot.sha1 })).answer);
    } else {
      replaceAnswer((await api("/shot/update", { ...body, file: shot.file })).answer);
      toast("حُفظت الصورة", "check");
    }
    renderShots();
    finish(true);
  } catch (err) {
    fail(err);
  } finally {
    btn.disabled = false;
  }
});
$("shotBack").addEventListener("click", () => step("crop"));
$("shotCancel").addEventListener("click", () => finish(false));
shotDlg.addEventListener("cancel", (e) => {
  e.preventDefault();
  finish(false);
});
$("shotDelete").addEventListener("click", async () => {
  const a = find(state.current);
  const last = a.variants.length === 1;
  if (!confirm(last ? "هذه آخر صورة للجواب: بعد حذفها لن يظهر في اللعب حتى تضيف صورة. حذف؟" : "حذف هذه الصورة؟ تنتقل إلى مجلد المحذوفات.")) return;
  try {
    replaceAnswer((await api("/shot/delete", { id: a.id, file: shot.file })).answer);
    renderShots();
    finish(false);
    toast("حُذفت الصورة", "trash");
  } catch (err) {
    fail(err);
  }
});

load().catch((err) => {
  $("count").textContent = "تعذّر تحميل البنك";
  fail(err);
});
