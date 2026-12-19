// أجزاء واجهة الرسم المشتركة: منتقي اللون المخصّص، وحدود الممحاة فوق الورقة.
import { DRAW_W } from "../shared/draw-canvas.js";
import { icon } from "./ds.js";

/** تدرّج (0…360) وتشبّع وسطوع (0…1) إلى #rrggbb. */
export function hsvHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    const x = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(x * 255).toString(16).padStart(2, "0");
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

/**
 * منتقي اللون داخل root: [data-shade] مربّع الدرجة، [data-hue] شريط الألوان،
 * [data-ok] / [data-cancel] زرّان (root نافذة ds-modal أو أي حاوية).
 */
export function colorPicker(root, onPick) {
  const shade = root.querySelector("[data-shade]");
  const hue = root.querySelector("[data-hue]");
  const hsv = { h: Number(hue.value), s: 0.7, v: 0.9 };
  const value = () => hsvHex(hsv.h, hsv.s, hsv.v);
  function paint() {
    shade.style.setProperty("--h", hsv.h);
    shade.style.setProperty("--x", `${hsv.s * 100}%`);
    shade.style.setProperty("--y", `${(1 - hsv.v) * 100}%`);
    root.style.setProperty("--sw", value());
  }
  function drag(e) {
    const r = shade.getBoundingClientRect();
    hsv.s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    hsv.v = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    paint();
  }
  shade.addEventListener("pointerdown", (e) => {
    shade.setPointerCapture?.(e.pointerId);
    drag(e);
  });
  shade.addEventListener("pointermove", (e) => {
    if (e.buttons) drag(e);
  });
  shade.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key];
    if (!d) return;
    e.preventDefault();
    hsv.s = Math.max(0, Math.min(1, hsv.s + d[0]));
    hsv.v = Math.max(0, Math.min(1, hsv.v + d[1]));
    paint();
  });
  hue.addEventListener("input", () => {
    hsv.h = Number(hue.value);
    paint();
  });
  const close = () => root.classList.remove("is-open");
  root.querySelector("[data-cancel]").addEventListener("click", close);
  root.querySelector("[data-ok]").addEventListener("click", () => {
    close();
    onPick(value());
  });
  paint();
  return { open: () => root.classList.add("is-open") };
}

/**
 * دائرة بحجم الممحاة فوق .ds-canvas، عند نقطة الشاشة (clientX, clientY).
 * size بمقاس الورقة غير المكبَّرة، فيبقى حجمها على الشاشة ثابتاً مع الزوم.
 */
export function brushRing(paper) {
  const el = document.createElement("i");
  el.className = "ds-brushring";
  el.hidden = true;
  paper.appendChild(el);
  return {
    show(clientX, clientY, size) {
      const r = paper.getBoundingClientRect();
      el.style.setProperty("--x", `${clientX - r.left - paper.clientLeft}px`);
      el.style.setProperty("--y", `${clientY - r.top - paper.clientTop}px`);
      el.style.setProperty("--d", `calc(${(size / DRAW_W) * paper.clientWidth}px - 2 * var(--line-thin))`);
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
  };
}

export const MAX_ZOOM = 4;

/**
 * زوم وتحريك للورقة وحدها: إصبعان على الجوال، ودولاب الفأرة، ومسطرة المسافة مع السحب.
 * لا يصغر عن الورقة كاملة ولا يخرج عن حدودها، ويظهر زر «الحجم الأصلي» ما دامت مكبّرة.
 * onPinch(): يُنادى حين يلمس إصبع ثانٍ؛ يلغي المستمعُ ما بدأه الإصبع الأول ويعيد true،
 * أو false إن كان خطاً طويلاً لا يصحّ إلغاؤه (فيُتجاهل الإصبع الثاني).
 */
export function zoomable(paper, target, { onPinch = () => true } = {}) {
  // x و y نسبةٌ من مقاس الورقة، فيبقى الموضع صحيحاً إن تغيّر عرض الشاشة
  const view = { z: 1, x: 0, y: 0 };
  const fingers = new Map();
  let pinching = false;
  let space = false;
  let panId = null;
  let last = null;

  const back = document.createElement("button");
  back.type = "button";
  back.className = "ds-btn ds-btn--sm ds-canvas-reset";
  back.setAttribute("aria-label", "الحجم الأصلي");
  const level = document.createElement("span");
  level.dir = "ltr";
  back.append(icon("fit"), level);
  back.hidden = true;
  paper.appendChild(back);

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  function apply() {
    view.x = clamp(view.x, 1 - view.z, 0);
    view.y = clamp(view.y, 1 - view.z, 0);
    target.style.transformOrigin = "0 0";
    target.style.transform = view.z === 1 ? "" : `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.z})`;
    back.hidden = view.z === 1;
    level.textContent = `×${Math.round(view.z * 10) / 10}`;
  }
  /** نقطة شاشة إلى نسبة من الورقة. */
  function at(clientX, clientY) {
    const r = paper.getBoundingClientRect();
    return [(clientX - r.left - paper.clientLeft) / paper.clientWidth, (clientY - r.top - paper.clientTop) / paper.clientHeight];
  }
  /** يغيّر الزوم مع تثبيت النقطة (px, py) مكانها. */
  function zoomAt(px, py, z) {
    z = clamp(z, 1, MAX_ZOOM);
    if (z < 1.02) z = 1;
    view.x = px - ((px - view.x) / view.z) * z;
    view.y = py - ((py - view.y) / view.z) * z;
    view.z = z;
    apply();
  }
  function reset() {
    Object.assign(view, { z: 1, x: 0, y: 0 });
    apply();
  }
  back.addEventListener("click", reset);

  const spread = () => {
    const [a, b] = [...fingers.values()];
    return { mid: at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  };
  const capture = (id) => {
    try {
      target.setPointerCapture(id);
    } catch {}
  };

  // مرحلة الالتقاط: تسبق مستمعي الرسم، فتحجب عنهم لمسات الزوم والتحريك
  paper.addEventListener(
    "pointerdown",
    (e) => {
      if (e.target === back || back.contains(e.target)) return;
      if (e.pointerType === "mouse") {
        if (!space || e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        panId = e.pointerId;
        last = at(e.clientX, e.clientY);
        capture(panId);
        paper.classList.add("is-panning");
        return;
      }
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size === 1) return;
      e.stopPropagation();
      e.preventDefault();
      if (fingers.size === 2 && (pinching || onPinch())) {
        pinching = true;
        last = spread();
        for (const id of fingers.keys()) capture(id);
      }
    },
    true
  );
  paper.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId === panId) {
        e.stopPropagation();
        const p = at(e.clientX, e.clientY);
        view.x += p[0] - last[0];
        view.y += p[1] - last[1];
        last = p;
        return apply();
      }
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (!pinching) return;
      e.stopPropagation();
      if (fingers.size !== 2) return;
      const now = spread();
      view.x += now.mid[0] - last.mid[0];
      view.y += now.mid[1] - last.mid[1];
      zoomAt(now.mid[0], now.mid[1], view.z * (last.d ? now.d / last.d : 1));
      last = now;
    },
    true
  );
  const lift = (e) => {
    if (e.pointerId === panId) {
      e.stopPropagation();
      panId = null;
      paper.classList.remove("is-panning");
      return;
    }
    if (!fingers.delete(e.pointerId) || !pinching) return;
    e.stopPropagation();
    // الإصبع الباقي لا يرسم: ينتهي الزوم حين تُرفع الأصابع كلها
    if (fingers.size === 0) pinching = false;
    else if (fingers.size === 2) last = spread();
  };
  paper.addEventListener("pointerup", lift, true);
  paper.addEventListener("pointercancel", lift, true);

  paper.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(...at(e.clientX, e.clientY), view.z * Math.exp(-dy * 0.0016));
    },
    { passive: false }
  );
  // سفاري على آيفون يكبّر الصفحة بإيماءته الخاصة
  paper.addEventListener("gesturestart", (e) => e.preventDefault());

  const typing = (e) => e.target.closest?.("input, textarea, select");
  const setSpace = (on) => {
    space = on;
    paper.classList.toggle("is-pan", on);
  };
  // قد تُفصل الورقة عن الصفحة قبل وصول pointerup. احتفظ بالتكبير نفسه، لا بالأصابع القديمة.
  function endGesture() {
    fingers.clear();
    pinching = false;
    panId = last = null;
    paper.classList.remove("is-panning");
    setSpace(false);
  }
  addEventListener("keydown", (e) => {
    if (e.code !== "Space" || typing(e) || !paper.isConnected) return;
    e.preventDefault();
    setSpace(true);
  });
  addEventListener("keyup", (e) => {
    if (e.code !== "Space" || !space) return;
    e.preventDefault();
    setSpace(false);
  });
  addEventListener("blur", () => setSpace(false));

  apply();
  return {
    reset,
    endGesture,
    get zoom() {
      return view.z;
    },
    get panning() {
      return space || pinching;
    },
  };
}
