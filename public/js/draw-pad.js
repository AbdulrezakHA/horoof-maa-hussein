/**
 * ورقة الرسّام: اللوحة والأدوات والأحجام والألوان، مع الزوم وحدود الممحاة، وبثّها حيّة.
 * تُنشأ مرة واحدة، و start() يفتح ورقة دور جديد.
 */
import { hydrateIcons, segmented } from "/js/ds.js";
import { createPainter, DRAW_W, DRAW_H, DRAW_SIZES } from "/shared/draw-canvas.js";
import { colorPicker, brushRing, zoomable } from "/js/draw-ui.js";
import { drawSender } from "/js/draw-link.js";
import { $, withIcon } from "/js/draw-view.js";

const tool = (value, name, label, pressed) =>
  `<button class="ds-tool" type="button" data-value="${value}" aria-pressed="${!!pressed}" aria-label="${label}"><span data-i="${name}"></span></button>`;
const COLOR_NAMES = ["أسود", "رمادي", "بني", "أحمر", "برتقالي", "أصفر", "أخضر", "سماوي", "أزرق", "بنفسجي", "وردي"];

const PAD = `
  <div class="ds-canvas ds-canvas--dots"><canvas aria-label="ورقة الرسم"></canvas></div>
  <div class="ds-tools" role="toolbar" aria-label="أدوات الرسم" data-tools>
    ${tool("brush", "brush", "فرشاة", true)}${tool("shape", "shapes", "أشكال")}${tool("fill", "bucket", "تعبئة")}${tool("erase", "eraser", "ممحاة")}
    <button class="ds-tool" type="button" data-undo aria-label="تراجع"><span data-i="undo"></span></button>
    <button class="ds-tool" type="button" data-clear aria-label="مسح الكل"><span data-i="trash"></span></button>
    <div class="ds-toolpop" data-pop hidden>
      <div class="ds-tools" data-shapes>
        ${tool("line", "shape-line", "خط")}${tool("circle", "shape-circle", "دائرة", true)}${tool("rect", "shape-rect", "مستطيل")}${tool("triangle", "shape-triangle", "مثلث")}
      </div>
    </div>
  </div>
  <div class="ds-tools" role="group" aria-label="حجم الفرشاة" data-sizes>
    ${[6, 12, 20, 30].map((d, i) => `<button class="ds-tool" type="button" data-value="${i + 1}" aria-pressed="${i === 1}" aria-label="حجم ${i + 1}"><i class="ds-nib" style="--d: ${d}px"></i></button>`).join("")}
  </div>
  <div class="ds-inks" role="group" aria-label="اللون" data-inks>
    ${COLOR_NAMES.map((n, i) => `<button class="ds-ink" type="button" data-value="${i + 1}" style="--sw: var(--draw-${i + 1})" aria-pressed="${i === 0}" aria-label="${n}"></button>`).join("")}
    <button class="ds-ink ds-ink--custom" type="button" data-value="custom" aria-pressed="false" aria-label="لون مخصص"><i><span data-i="plus"></span></i></button>
  </div>`;

const CONFIRM = `
  <div class="ds-card ds-stack">
    <h2 class="ds-card-title">مسح الرسمة كلها؟</h2>
    <div class="ds-duo">
      <button class="ds-btn ds-btn--danger" type="button" data-yes><span data-i="trash"></span>امسح</button>
      <button class="ds-btn" type="button" data-no>إلغاء</button>
    </div>
  </div>`;

const PICKER = `
  <div class="ds-card ds-stack">
    <h2 class="ds-card-title">لون مخصص</h2>
    <div class="ds-shade" data-shade tabindex="0" role="application" aria-label="درجة اللون"><i class="ds-shade-dot"></i></div>
    <input class="ds-hue" type="range" data-hue min="0" max="359" value="200" aria-label="اللون" />
    <div class="ds-duo">
      <button class="ds-btn ds-btn--primary" type="button" data-ok><i class="ds-swatch"></i>استعمله</button>
      <button class="ds-btn" type="button" data-cancel>إلغاء</button>
    </div>
  </div>`;

export function createDrawPad({ transport, feed }) {
  const node = $("div", "ds-stack ds-stack--tight");
  node.innerHTML = PAD;
  const modal = (html) => {
    const m = $("div", "ds-modal");
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.innerHTML = html;
    document.body.appendChild(m);
    hydrateIcons(m);
    return m;
  };
  const confirmBox = modal(CONFIRM);
  const pickerBox = modal(PICKER);
  hydrateIcons(node);

  const q = (sel) => node.querySelector(sel);
  const canvas = q("canvas");
  const paper = canvas.parentElement;
  const painter = createPainter(canvas);
  const note = withIcon("span", "ds-canvas-note ds-pill ds-pill--dark", "pause", "متوقف مؤقتاً");
  note.hidden = true;
  paper.appendChild(note);

  let ops = [];
  let out = null; // مرسل الدور الحالي
  let locked = false;
  let paused = false;
  let syncing = true;
  let live = null; // العملية الجارية تحت الإصبع
  const choice = { tool: "brush", shape: "circle", size: DRAW_SIZES[1], color: 1 };

  segmented(q("[data-shapes]"), (v) => (choice.shape = v));
  segmented(q("[data-sizes]"), (v) => (choice.size = DRAW_SIZES[v - 1]));

  // الزر المخصّص يفتح المنتقي ولا يصير مختاراً إلا بعد «استعمله»
  const inks = q("[data-inks]");
  const custom = inks.querySelector('[data-value="custom"]');
  function useColor(c, button) {
    choice.color = c;
    for (const b of inks.children) b.setAttribute("aria-pressed", String(b === button));
    if (choice.tool === "erase") pick("brush");
  }
  const picker = colorPicker(pickerBox, (hex) => {
    custom.style.setProperty("--sw", hex);
    custom.classList.add("has-color");
    useColor(hex, custom);
  });
  inks.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    if (b === custom) { if (!locked) picker.open(); }
    else useColor(Number(b.dataset.value), b);
  });

  const tools = q("[data-tools]");
  const pop = q("[data-pop]");
  function pick(name) {
    choice.tool = name;
    for (const b of tools.querySelectorAll(":scope > button[data-value]")) b.setAttribute("aria-pressed", String(b.dataset.value === name));
    for (const b of q("[data-sizes]").children) b.disabled = name === "fill";
  }
  tools.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    if (pop.contains(b)) {
      pop.hidden = true;
      return;
    }
    const open = b.dataset.value === "shape" && pop.hidden;
    pick(b.dataset.value);
    pop.hidden = !open;
  });

  const eraser = brushRing(paper);
  /** يُسقط ما تحت الإصبع دون أن يُحسب من الرسمة. */
  function abandon() {
    if (live?.op) {
      painter.redraw(ops);
      out?.cancel();
    }
    live = null;
    eraser.hide();
  }
  function updateLock() {
    const on = paused || syncing;
    note.lastChild.textContent = paused ? "متوقف مؤقتاً" : "جارٍ استعادة الرسم…";
    if (locked === on) return;
    locked = on;
    view.endGesture();
    note.hidden = !on;
    if (on) {
      abandon();
      closeConfirm();
      pickerBox.classList.remove("is-open");
    }
  }
  const view = zoomable(paper, canvas, {
    onPinch() {
      // الإصبع الثاني يأتي بعد الأول بلحظة: ما بدأه الأول ليس رسماً مقصوداً
      if (live && performance.now() - live.t > 350 && live.moved) return false;
      abandon();
      return true;
    },
  });
  function trackRing(e) {
    if (choice.tool === "erase" && !view.panning && !locked) eraser.show(e.clientX, e.clientY, choice.size);
    else eraser.hide();
  }

  function point(e) {
    // المستطيل يشمل الزوم، فتأتي النقطة في موضعها الصحيح من الرسمة
    const r = canvas.getBoundingClientRect();
    const round = (v) => Math.round(v * 10) / 10;
    return [round(((e.clientX - r.left) / r.width) * DRAW_W), round(((e.clientY - r.top) / r.height) * DRAW_H)];
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (live || locked || !out || e.button > 0) return;
    e.preventDefault();
    document.activeElement?.blur?.();
    pop.hidden = true;
    trackRing(e);
    const [x, y] = point(e);
    canvas.setPointerCapture(e.pointerId);
    const base = { id: e.pointerId, t: performance.now(), moved: false, from: [e.clientX, e.clientY] };
    // التعبئة عند رفع الإصبع، كي لا يعبّئ أول إصبع في حركة الزوم
    if (choice.tool === "fill") {
      live = { ...base, fill: [x, y] };
      return;
    }
    // حجم الفرشاة ثابت على الشاشة: يدقّ على الرسمة كلما كبّرت
    const w = choice.size / view.zoom;
    if (choice.tool === "shape") {
      painter.snapshot();
      live = { ...base, op: { k: "shape", s: choice.shape, c: choice.color, w, a: [x, y, x, y] } };
    } else {
      live = { ...base, op: { k: "stroke", c: choice.tool === "erase" ? 0 : choice.color, w, pts: [x, y] } };
      painter.strokeFrom(live.op);
      out.begin(live.op);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    // بالفأرة تظهر الحدود قبل الضغط أيضاً
    if (live ? e.pointerId === live.id : e.pointerType === "mouse") trackRing(e);
    if (!live || e.pointerId !== live.id) return;
    if (Math.hypot(e.clientX - live.from[0], e.clientY - live.from[1]) > 24) live.moved = true;
    const { op } = live;
    if (!op) return;
    if (op.k === "shape") {
      [op.a[2], op.a[3]] = point(e);
      painter.restore();
      painter.apply(op);
      out.preview(op);
      return;
    }
    const from = op.pts.length / 2;
    const batch = e.getCoalescedEvents?.() || [];
    for (const ev of batch.length ? batch : [e]) {
      const [x, y] = point(ev);
      const n = op.pts.length;
      if (x !== op.pts[n - 2] || y !== op.pts[n - 1]) op.pts.push(x, y);
    }
    painter.strokeFrom(op, from);
    if (op.pts.length > from * 2) out.points(op.pts.slice(from * 2));
  });

  function end(e) {
    if (!live || e.pointerId !== live.id) return;
    if (e.pointerType !== "mouse") eraser.hide();
    const { op, fill, moved } = live;
    live = null;
    if (fill) {
      if (moved || e.type === "pointercancel") return;
      const spans = painter.floodSpans(...fill);
      if (!spans) return;
      const done = { k: "fill", c: choice.color, s: spans };
      ops.push(done);
      painter.apply(done);
      return out.op(done);
    }
    if (op.k === "stroke") {
      painter.strokeEnd(op);
      out.end();
    } else if (Math.hypot(op.a[2] - op.a[0], op.a[3] - op.a[1]) * view.zoom < 8) {
      // نقرة بلا سحب لا تصنع شكلاً
      out.cancel();
      return painter.redraw(ops);
    } else out.op(op);
    ops.push(op);
  }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => {
    if (!live) eraser.hide();
  });

  q("[data-undo]").addEventListener("click", () => {
    if (locked || !ops.length) return;
    ops.pop();
    painter.redraw(ops);
    out?.undo();
  });
  const closeConfirm = () => confirmBox.classList.remove("is-open");
  q("[data-clear]").addEventListener("click", () => !locked && confirmBox.classList.add("is-open"));
  confirmBox.querySelector("[data-no]").addEventListener("click", closeConfirm);
  confirmBox.querySelector("[data-yes]").addEventListener("click", () => {
    closeConfirm();
    if (locked) return;
    const op = { k: "clear" };
    ops.push(op); // يمكن التراجع عن المسح أيضاً
    painter.apply(op);
    out?.op(op);
  });

  return {
    node,
    /** ورقة دور جديد: تُمسح المحلية، وتُستعاد ما في الخادم إن وُجد (بعد إعادة تحميل). */
    start() {
      live = null;
      ops = [];
      painter.redraw(ops);
      view.reset();
      pick("brush");
      pop.hidden = true;
      syncing = true;
      updateLock();
      out = drawSender(transport, {
        waiting() {
          syncing = true;
          updateLock();
        },
        adopt(list) {
          ops = list;
          painter.redraw(ops);
          syncing = false;
          updateLock();
        },
      });
      feed.use(out.receive, out.offline);
    },
    /** يعيد الورقة مستهلكاً للقناة دون مسحها. */
    resume() {
      if (out) feed.use(out.receive, out.offline);
    },
    lock(on) {
      if (on === paused) return;
      paused = on;
      updateLock();
    },
  };
}
