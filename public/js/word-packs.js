/**
 * محرّر مجموعات الكلمات — تشترك فيه «الكلمة الممنوعة» و«في بينا غريب» (وأي لعبة كلمات لاحقة).
 * كل مجموعة جدول صفوفه خلايا نصية: العمود الأول الكلمة، وما بعده بحسب اللعبة.
 */
import { icon, hydrateIcons, toast } from "/js/ds.js";
import { mountBack, readTextFile, baseName, downloadText, parseColumns } from "/js/admin.js";

const $ = (id) => document.getElementById(id);

/**
 * @param {object} game
 *   api       مسار الواجهة، مثل "/api/taboo"
 *   noun      اسم المجموعة: "موضوع" / "مجال"
 *   unit      اسم الصف: "بطاقة" / "زوج"
 *   columns   عناوين الأعمدة
 *   slots     إن وُجد: العمود الثاني قائمة خانات { min, max }
 *   toRows(data)  بيانات الخادم ← صفوف
 *   toBody(rows)  صفوف ← حقل الحفظ
 *   fromCells(cells)  خلايا ملصوقة ← صف
 *   check(row) ← { error?, warn? }
 *   options   إن وُجد: أعمدة تُختار من قائمة { رقم العمود: [[قيمة، نصّها]] }
 *   keyOf(word)  مفتاح كشف التكرار (الافتراضي: الكلمة نفسها)
 *   stats(rows)  شارات إضافية فوق الجدول [{ text, tone?, icon }]
 */
export function initWordPacks(game) {
  hydrateIcons();
  mountBack($("backBtn"), $("backLabel"));

  const state = { packs: [], icons: [], id: null, icon: "shapes", rows: [], dirty: false, search: "" };
  const blank = () => (game.slots ? Array(1 + game.slots.min).fill("") : game.columns.map(() => ""));
  // قيمة القائمة وحدها لا تجعل الصف مكتوباً
  const isEmpty = (row) => !row.some((c, i) => !game.options?.[i] && c.trim());

  async function api(path, body) {
    const res = await fetch(game.api + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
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

  /* ---------------- قائمة المجموعات ---------------- */
  async function loadList() {
    state.packs = (await api("/packs")).packs;
    const box = $("packs");
    box.replaceChildren();
    for (const p of state.packs) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ds-btn ds-btn--block";
      b.setAttribute("aria-pressed", String(p.id === state.id));
      b.append(icon(p.icon || "shapes"), document.createTextNode(`${p.name} · ${p.total} ${game.unit}${p.warnings ? ` · ${p.warnings} تنبيه` : ""}`));
      b.addEventListener("click", () => leaveOk() && open(p.id).catch(fail));
      box.appendChild(b);
    }
  }

  function show(id, packIcon, rows) {
    state.id = id;
    state.icon = packIcon || "shapes";
    state.rows = rows;
    state.search = "";
    $("search").value = "";
    $("name").value = id || "";
    $("editor").hidden = false;
    $("deleteBtn").hidden = !id;
    renderPicker();
    renderTable();
    setDirty(false);
  }

  async function open(id) {
    const data = await api(`/get?id=${encodeURIComponent(id)}${game.test ? "&context=1" : ""}`);
    state.others = data.others || [];
    show(id, data.icon, game.toRows(data));
    await loadList();
    $("editor").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---------------- الأيقونة ---------------- */
  function renderPicker() {
    $("iconNow").replaceChildren(icon(state.icon));
    const box = $("iconPicker");
    box.replaceChildren();
    for (const id of state.icons) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ds-btn ds-btn--icon ds-btn--sm";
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

  /* ---------------- الجدول ---------------- */
  function select(row, col, label) {
    const field = document.createElement("select");
    field.className = "ds-select ds-select--sm";
    field.setAttribute("aria-label", label);
    field.append(new Option("—", ""), ...game.options[col].map(([value, text]) => new Option(text, value)));
    field.value = row[col] || "";
    field.addEventListener("change", () => {
      row[col] = field.value;
      setDirty(true);
      refreshNotes();
    });
    return field;
  }

  function input(row, col, placeholder) {
    if (game.options?.[col]) return select(row, col, placeholder);
    const field = document.createElement("input");
    field.className = "ds-input ds-input--sm";
    field.value = row[col] || "";
    field.placeholder = placeholder;
    field.setAttribute("aria-label", placeholder);
    field.addEventListener("input", () => {
      row[col] = field.value;
      setDirty(true);
      refreshNotes();
    });
    return field;
  }

  function buildRow(row, index) {
    const tr = document.createElement("tr");
    const num = tr.insertCell();
    num.textContent = String(index + 1);

    const first = tr.insertCell();
    const note = document.createElement("p");
    note.className = "ds-hint ds-hint--error";
    first.append(input(row, 0, game.columns[0]), note);
    if (game.test) first.append(game.test(row, state.rows, () => state.others || [], () => $("name").value.trim()));

    if (game.slots) {
      const cell = tr.insertCell();
      const slots = document.createElement("div");
      slots.className = "ds-slots";
      const count = Math.max(game.slots.min, row.length - 1);
      for (let i = 1; i <= count; i++) slots.appendChild(input(row, i, `ممنوعة ${i}`));
      if (count < game.slots.max) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "ds-btn ds-btn--sm";
        more.append(icon("plus"), document.createTextNode("خانة"));
        more.addEventListener("click", () => {
          while (row.length <= count + 1) row.push("");
          tr.replaceWith(buildRow(row, index));
          refreshNotes();
        });
        slots.appendChild(more);
      }
      cell.appendChild(slots);
    } else {
      for (let c = 1; c < game.columns.length; c++) tr.insertCell().appendChild(input(row, c, game.columns[c]));
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "ds-btn ds-btn--icon ds-btn--sm ds-btn--danger";
    del.title = `حذف ال${game.unit}`;
    del.setAttribute("aria-label", del.title);
    del.appendChild(icon("close"));
    del.addEventListener("click", () => {
      state.rows.splice(state.rows.indexOf(row), 1);
      setDirty(true);
      renderTable();
    });
    tr.insertCell().appendChild(del);
    tr.packRow = row;
    return tr;
  }

  function renderTable() {
    const body = $("tbody");
    body.replaceChildren();
    const q = state.search.trim();
    state.rows.forEach((row, i) => {
      if (!q || row.some((c) => c.includes(q))) body.appendChild(buildRow(row, i));
    });
    $("emptyMsg").hidden = body.children.length > 0;
    refreshNotes();
  }

  /** مشاكل كل صف: خطأ يمنع الحفظ، وتنبيه لا يمنعه. */
  function problems(rows) {
    const seen = new Set();
    return rows.map((row) => {
      if (isEmpty(row)) return {};
      const word = (row[0] || "").trim();
      if (!word) return { error: `${game.columns[0]} فارغة` };
      const key = game.keyOf ? game.keyOf(word) : word;
      if (seen.has(key)) return { error: "مكرّرة" };
      seen.add(key);
      return game.check(row);
    });
  }

  function refreshNotes() {
    const found = problems(state.rows);
    for (const tr of $("tbody").children) {
      const p = found[state.rows.indexOf(tr.packRow)] || {};
      tr.querySelector(".ds-hint--error").textContent = p.error || p.warn || "";
      tr.querySelector(".ds-input").classList.toggle("is-warn", !!p.error);
    }
    const filled = state.rows.filter((r) => !isEmpty(r)).length;
    const errors = found.filter((p) => p.error).length;
    const warns = found.filter((p) => p.warn).length;
    $("stats").replaceChildren(
      pill(`${filled} ${game.unit}`, "", "scroll"),
      errors ? pill(`${errors} صف يحتاج إصلاحاً`, "ds-pill--coral", "warning") : pill("لا أخطاء", "ds-pill--mint", "check"),
      ...(warns ? [pill(`${warns} تنبيه`, "ds-pill--sun", "info")] : []),
      ...(game.stats?.(state.rows.filter((r) => !isEmpty(r))) || []).map((s) => pill(s.text, s.tone || "", s.icon)),
    );
  }

  function pill(text, tone, name) {
    const s = document.createElement("span");
    s.className = `ds-pill ${tone}`;
    s.append(icon(name), document.createTextNode(text));
    return s;
  }

  /* ---------------- الحفظ والحذف ---------------- */
  function freeName(wanted) {
    const taken = new Set(state.packs.map((p) => p.id.toLowerCase()));
    let name = wanted;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${wanted} ${i}`;
    return name;
  }

  $("saveBtn").addEventListener("click", async () => {
    const name = $("name").value.trim();
    if (!name) return toast(`اكتب اسم ال${game.noun}`, "warning");
    const bad = problems(state.rows).filter((p) => p.error).length;
    if (bad) return toast(`أصلح الصفوف المعلّمة أو احذفها (${bad})`, "warning");
    const same = state.id && state.id.toLowerCase() === name.toLowerCase();
    if (!same && freeName(name) !== name && !confirm(`يوجد ${game.noun} باسم «${name}». هل تستبدله؟`)) return;
    try {
      const rows = state.rows.filter((r) => !isEmpty(r)).map((r) => r.map((c) => c.trim()));
      await api("/save", { id: name, icon: state.icon, ...game.toBody(rows) });
      if (state.id && !same) await api("/delete", { id: state.id });
      state.dirty = false;
      await open(name);
      toast("تم الحفظ", "check");
    } catch (err) {
      fail(err);
    }
  });

  $("deleteBtn").addEventListener("click", async () => {
    if (!state.id || !confirm(`حذف ال${game.noun} «${state.id}» نهائياً؟`)) return;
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

  $("newBtn").addEventListener("click", async () => {
    if (!leaveOk()) return;
    if (game.test) {
      try { state.others = (await api("/get?context=1")).others; }
      catch (err) { return fail(err); }
    }
    show(null, "shapes", [blank(), blank(), blank()]);
    loadList().catch(fail);
    $("name").focus();
  });

  $("addBtn").addEventListener("click", () => {
    state.search = "";
    $("search").value = "";
    state.rows.push(blank());
    setDirty(true);
    renderTable();
    $("tbody").lastElementChild.querySelector("input").focus();
  });

  $("search").addEventListener("input", () => {
    state.search = $("search").value;
    renderTable();
  });
  $("name").addEventListener("input", () => setDirty(true));

  /* ---------------- ملف: استيراد وتصدير ---------------- */
  $("importBtn").addEventListener("click", () => $("fileInput").click());
  $("fileInput").addEventListener("change", async () => {
    const files = [...$("fileInput").files];
    $("fileInput").value = "";
    if (!files.length || !leaveOk()) return;
    let last = null;
    for (const file of files) {
      try {
        const parsed = parseColumns(await readTextFile(file));
        const rows = parsed.rows.map(game.fromCells);
        const found = problems(rows);
        const good = rows.filter((_, i) => !found[i].error);
        if (!good.length) throw new Error(`«${file.name}»: لا يوجد صف صالح — راجع ترتيب الأعمدة`);
        await loadList();
        const name = freeName(baseName(file));
        await api("/save", { id: name, icon: parsed.icon || "shapes", ...game.toBody(good) });
        const skipped = rows.length - good.length;
        toast(`استُورد «${name}»: ${good.length} ${game.unit}${skipped ? ` — تُجوهل ${skipped}` : ""}`, "check", 6000);
        last = name;
      } catch (err) {
        fail(err);
      }
    }
    state.dirty = false;
    if (last) await open(last).catch(fail);
  });

  $("exportBtn").addEventListener("click", () => {
    const rows = state.rows.filter((r) => !isEmpty(r));
    if (!rows.length) return toast("لا يوجد ما يُصدَّر", "warning");
    const lines = rows.map((r) => (game.slots ? r.filter((c, i) => !i || c.trim()) : game.exportRow?.(r) || r).map((c) => c.trim()).join("\t"));
    downloadText(`${$("name").value.trim() || game.noun}.tsv`, [`# أيقونة: ${state.icon}`, ...lines].join("\n") + "\n");
  });

  /* ---------------- لصق من جدول ---------------- */
  let pasted = [];
  const closePaste = () => $("pasteModal").classList.remove("is-open");

  function previewPaste() {
    pasted = parseColumns($("pasteText").value).rows.map(game.fromCells);
    const found = problems(pasted);
    const body = $("pasteBody");
    body.replaceChildren();
    pasted.slice(0, 6).forEach((row, i) => {
      const tr = body.insertRow();
      tr.insertCell().textContent = row[0] || "—";
      tr.insertCell().textContent = row.slice(1).filter(Boolean).join("، ") || "—";
      tr.insertCell().textContent = found[i].error || found[i].warn || "سليم";
    });
    const good = found.filter((p) => !p.error).length;
    $("pastePreview").hidden = !pasted.length;
    $("pasteInfo").textContent = pasted.length
      ? `${good} صف صالح من ${pasted.length}${pasted.length > 6 ? " (تظهر أول ستة)" : ""}`
      : "";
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
    state.rows = state.rows.filter((r) => !isEmpty(r)).concat(pasted);
    setDirty(true);
    renderTable();
    closePaste();
    toast(`أُضيف ${pasted.length} صف — اضغط «حفظ»`, "check");
  });

  if (game.test) {
    document.addEventListener("beforeApproval", e => { if (state.dirty) e.preventDefault(); });
    document.addEventListener("answerApproved", () => (state.id ? open(state.id) : loadList()).catch(fail));
  }
  window.addEventListener("beforeunload", (e) => {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = "";
  });

  (async () => {
    const svg = await (await fetch("/icons.svg")).text();
    state.icons = [...svg.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]);
    await loadList();
  })().catch(fail);
}
