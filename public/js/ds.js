/* ==================================================================
   نظام التصميم — دوال الحركة المشتركة (تُستعمل في كل الألعاب)
   import { toast, bump, replay, confetti, ring } from "/js/ds.js";
   ================================================================== */

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** يعيد تشغيل حركة CSS (صنف ds-*) على عنصر. */
export function replay(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // إعادة ضبط الحركة
  el.classList.add(cls);
  el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
}

/** نتيجة تقفز + «+1» يطير فوقها. */
export function bump(scoreEl, label = "+1") {
  if (!scoreEl) return;
  replay(scoreEl, "is-bump");
  if (reduced() || !label) return;
  const r = scoreEl.getBoundingClientRect();
  const f = document.createElement("div");
  f.className = "ds-float-up";
  f.textContent = label;
  f.style.left = `${r.left + r.width / 2 - 20 + window.scrollX}px`;
  f.style.top = `${r.top - 10 + window.scrollY}px`;
  document.body.appendChild(f);
  f.addEventListener("animationend", () => f.remove(), { once: true });
}

/** رسالة قصيرة أسفل الشاشة، مع أيقونة اختيارية: toast("صح +1", "check") */
export function toast(text, iconName = null, ms = 2200) {
  let host = document.querySelector(".ds-toasts");
  if (!host) {
    host = document.createElement("div");
    host.className = "ds-toasts";
    host.setAttribute("role", "status");
    host.setAttribute("aria-live", "polite");
    document.body.appendChild(host);
  }
  const t = document.createElement("div");
  t.className = "ds-toast";
  if (iconName) t.appendChild(icon(iconName));
  t.appendChild(document.createTextNode(text));
  host.appendChild(t);
  setTimeout(() => {
    t.classList.add("is-leaving");
    t.addEventListener("animationend", () => t.remove(), { once: true });
  }, ms);
}

/** قصاصات احتفال بألوان معيّنة (افتراضياً ألوان النظام). */
export function confetti(colors, count = 70) {
  if (reduced()) return;
  const css = getComputedStyle(document.documentElement);
  const palette = colors?.length
    ? colors
    : ["--sun", "--mint", "--coral", "--sky", "--bubble", "--grape"].map((v) => css.getPropertyValue(v).trim());
  for (let i = 0; i < count; i++) {
    const c = document.createElement("div");
    c.className = "ds-confetti";
    c.style.left = `${Math.random() * 100}vw`;
    c.style.background = palette[i % palette.length];
    c.style.setProperty("--dx", `${(Math.random() - 0.5) * 240}px`);
    c.style.setProperty("--rot", `${(Math.random() - 0.5) * 1440}deg`);
    c.style.setProperty("--fall", `${1400 + Math.random() * 1400}ms`);
    c.style.animationDelay = `${Math.random() * 400}ms`;
    document.body.appendChild(c);
    c.addEventListener("animationend", () => c.remove(), { once: true });
  }
}

/**
 * حلقة العدّاد: ring(el).start(seconds) / stop() / set(remaining, total)
 * el = .ds-ring فيها .ds-ring-fg و .ds-ring-num
 */
export function ring(el) {
  const fg = el.querySelector(".ds-ring-fg");
  const num = el.querySelector(".ds-ring-num");
  const LEN = 289; // 2π × 46
  let timer = null;
  const set = (remaining, total) => {
    const frac = Math.max(0, Math.min(1, remaining / total));
    if (fg) fg.style.strokeDashoffset = String(LEN * (1 - frac));
    const secs = Math.max(0, Math.ceil(remaining));
    if (num) num.textContent = String(secs);
    el.classList.toggle("is-urgent", secs <= 5 && secs > 0);
  };
  return {
    set,
    start(total, onEnd) {
      clearInterval(timer);
      const end = performance.now() + total * 1000;
      set(total, total);
      timer = setInterval(() => {
        const left = (end - performance.now()) / 1000;
        set(left, total);
        if (left <= 0) {
          clearInterval(timer);
          el.classList.remove("is-urgent");
          onEnd?.();
        }
      }, 100);
    },
    stop() {
      clearInterval(timer);
    },
  };
}

/** أزرار مقسّمة: يضبط aria-pressed ويستدعي onChange(value). */
export function segmented(root, onChange) {
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    for (const x of root.querySelectorAll("button[data-value]")) x.setAttribute("aria-pressed", String(x === b));
    onChange?.(b.dataset.value);
  });
}

/** أيقونة SVG من /icons.svg — لا إيموجي أبداً. */
export function icon(name, cls = "") {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", `ds-icon ${cls}`.trim());
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `/icons.svg#${name}`);
  svg.appendChild(use);
  return svg;
}

/** نص SVG لأيقونة (للاستعمال داخل innerHTML). */
export const iconHTML = (name, cls = "") =>
  `<svg class="ds-icon ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;

/** يحوّل كل <span data-i="play"></span> في الصفحة إلى أيقونة SVG. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll("[data-i]:not(svg)")) el.replaceWith(icon(el.dataset.i, el.className));
}

/**
 * يجعل حاوية .ds-scaled تعرض محتواها كأنه على شاشة عرضها `base` بكسل
 * (مثلاً معاينة شاشة التلفاز داخل صفحة). يتبع عرض الحاوية تلقائياً.
 */
export function fitScale(el, base = 1920, tvScale = 1.45) {
  if (!el) return;
  const apply = () => el.style.setProperty("--scale", ((el.clientWidth / base) * tvScale).toFixed(3));
  apply();
  if ("ResizeObserver" in window) new ResizeObserver(apply).observe(el);
  else addEventListener("resize", apply);
}

/** صورة اللاعب: الآن أول حرف من اسمه. هذا هو المكان الوحيد الذي يتغيّر حين يُضاف الأفاتار. */
export function avatar(name) {
  const a = document.createElement("span");
  a.className = "ds-avatar";
  a.textContent = (name || "؟").trim().charAt(0);
  return a;
}

/** رقاقة لاعب: playerChip({ name, team: "a"|"b", state: "done"|"waiting"|"offline", small }) */
export function playerChip({ name, team, state, small } = {}) {
  const chip = document.createElement("span");
  chip.className = "ds-player";
  if (team === "a" || team === "b") chip.classList.add(`ds-team-${team}`);
  if (small) chip.classList.add("ds-player--sm");
  if (state) chip.classList.add(`is-${state}`);
  const label = document.createElement("span");
  label.className = "ds-player-name";
  label.textContent = name || "";
  chip.append(avatar(name), label);
  if (state === "done") chip.appendChild(icon("check", "ds-player-mark"));
  if (state === "waiting") chip.appendChild(icon("pen", "ds-player-mark"));
  return chip;
}

/**
 * يوزّع بطاقات ds-options على صفوف متوازنة، «max» بطاقات كحد أقصى في الصف.
 * قائمة الجوال (ds-options--list) تصير عمودين حين تكثر الأجوبة كي تتسع في الشاشة.
 */
export function layoutOptions(box, max = 5) {
  const n = box.children.length;
  if (box.classList.contains("ds-options--list")) box.classList.toggle("is-grid", n > 6);
  else if (n) box.style.setProperty("--per", String(Math.ceil(n / Math.ceil(n / max))));
}

/**
 * يضمن اتساع محتوى شاشة التلفاز: إن زاد ارتفاع العنصر (.ds-fit) عن حاويته صُغِّر كله بالقدر اللازم.
 * يكفي استدعاؤه مرة؛ يتابع بعدها تغيّر المحتوى ومقاس الشاشة وحده.
 */
export function fitInside(el) {
  if (!el?.parentElement) return;
  const apply = () => {
    const box = el.parentElement;
    if (!box) return;
    const cs = getComputedStyle(box);
    const room = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const need = el.offsetHeight;
    const scale = room > 0 && need > room ? Math.floor((room / need) * 1000) / 1000 : 1;
    if (CSS.supports("scale", "1")) el.style.scale = scale < 1 ? String(scale) : "";
    else el.style.transform = scale < 1 ? `scale(${scale})` : "";
  };
  if (!el.dsFit && "ResizeObserver" in window) {
    el.dsFit = new ResizeObserver(apply);
    el.dsFit.observe(el);
    el.dsFit.observe(el.parentElement);
  }
  apply();
}

/** عدّاد يتحرّك من رقم إلى رقم. */
export function countUp(el, from, to, ms = 800) {
  clearTimeout(el.dsCount);
  if (reduced() || from === to) {
    el.textContent = String(to);
    return;
  }
  const start = Date.now();
  const step = () => {
    const t = Math.min(1, (Date.now() - start) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) el.dsCount = setTimeout(step, 30);
  };
  step();
}

/** يعيد ترتيب أبناء القائمة (داخل mutate) وينزلق كل عنصر من مكانه القديم إلى الجديد. */
export function reorder(list, mutate) {
  const before = new Map([...list.children].map((c) => [c, c.getBoundingClientRect().top]));
  mutate();
  if (reduced()) return;
  for (const [child, top] of before) {
    const delta = top - child.getBoundingClientRect().top;
    if (delta) child.animate?.([{ transform: `translateY(${delta}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }
}

/**
 * لوحة الترتيب (ds-rank): تعرض النقاط القديمة، ثم تضيف نقاط الجولة وتحرّك الأرقام والأشرطة،
 * ثم يتبدّل الترتيب ليصير الأعلى في القمة.
 * entries: [{ id, name, team, score (المجموع الجديد), gain (نقاط الجولة) }]
 */
export function rankBoard(list, entries, { meId, delay = 900 } = {}) {
  for (const t of list.dsTimers || []) clearTimeout(t);
  const max = Math.max(1, ...entries.map((e) => e.score));
  const old = (e) => e.score - (e.gain || 0);
  const part = (cls, text = "") => {
    const s = document.createElement("span");
    s.className = cls;
    s.textContent = text;
    return s;
  };
  // المراكز: المتعادلون يتشاركون المركز نفسه
  const place = (rows, value) => {
    let pos = 0;
    rows.forEach((r, i) => {
      if (!i || value(r.entry) !== value(rows[i - 1].entry)) pos = i + 1;
      r.pos.textContent = String(pos);
      r.node.classList.toggle("is-first", pos === 1 && value(r.entry) > 0);
    });
  };
  const rows = [...entries]
    .sort((x, y) => old(y) - old(x))
    .map((entry) => {
      const node = document.createElement("li");
      node.className = "ds-rank-row";
      if (entry.team === "a" || entry.team === "b") node.classList.add(`ds-team-${entry.team}`);
      if (meId && entry.id === meId) node.classList.add("is-me");
      node.style.setProperty("--p", String(old(entry) / max));
      const pos = part("ds-rank-pos");
      const bar = part("ds-rank-bar");
      bar.appendChild(part("ds-rank-fill"));
      const gain = part("ds-rank-gain");
      gain.dir = "ltr";
      const score = part("ds-score ds-rank-score", String(old(entry)));
      node.append(pos, playerChip(entry), bar, gain, score);
      return { entry, node, pos, gain, score };
    });
  place(rows, old);
  list.replaceChildren(...rows.map((r) => r.node));

  const add = () => {
    for (const r of rows) {
      if (r.entry.gain) r.gain.textContent = `+${r.entry.gain}`;
      countUp(r.score, old(r.entry), r.entry.score);
      r.node.style.setProperty("--p", String(r.entry.score / max));
    }
  };
  const sort = () => {
    const sorted = [...rows].sort((x, y) => y.entry.score - x.entry.score);
    reorder(list, () => list.append(...sorted.map((r) => r.node)));
    place(sorted, (e) => e.score);
  };
  list.dsTimers = [setTimeout(add, delay), setTimeout(sort, delay + 1100)];
}
