/** عناصر «خربشة» المشتركة بين الجوال والتلفاز والحكم. كلها من مكتبة نظام التصميم. */
import { icon } from "/js/ds.js";
import { createPainter } from "/shared/draw-canvas.js";
import { drawWordLetters, DRAW_LEVELS } from "/shared/draw.js";
import { drawViewer } from "/js/draw-link.js";

export const $ = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** عنصر فيه رمز ثم نص. */
export const withIcon = (tag, cls, iconName, text) => {
  const n = $(tag, cls);
  if (iconName) n.appendChild(icon(iconName));
  if (text != null) n.appendChild(document.createTextNode(text));
  return n;
};

export function btn(label, cls, onClick, { icon: iconName = null, disabled = false } = {}) {
  const b = withIcon("button", `ds-btn ${cls || ""}`.trim(), iconName, label);
  b.type = "button";
  b.disabled = disabled;
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

export function banner(tone, iconName, text, sub) {
  const b = $("div", `ds-banner${tone ? ` ds-banner--${tone}` : ""}`);
  const ic = $("span", "ds-banner-icon");
  ic.appendChild(icon(iconName));
  const body = $("div", "ds-banner-text");
  body.appendChild($("span", "", text));
  if (sub) body.appendChild($("span", "ds-banner-sub", sub));
  b.append(ic, body);
  return b;
}

export function badge(iconName, extra = "") {
  const b = $("span", `ds-badge-icon ds-badge-icon--lg ${extra}`.trim());
  b.appendChild(icon(iconName));
  return b;
}

export const center = (...kids) => {
  const c = $("div", "ds-center");
  c.append(...kids.filter(Boolean));
  return c;
};

export const cluster = (cls, ...kids) => {
  const c = $("div", `ds-cluster ${cls}`.trim());
  c.append(...kids.filter(Boolean));
  return c;
};

export const teamPill = (st, k, extra = "", iconName = null) =>
  withIcon("span", `ds-pill ds-pill--team ds-team-${k} ${extra}`.trim(), iconName, `${st.teams[k].name} ${st.draw.score[k]}`);

export const levelName = (level) => DRAW_LEVELS[level]?.name || "";

export const pointsText = (n) => (n === 1 ? "نقطة" : n === 2 ? "نقطتان" : `${n} نقاط`);

/** «+3 للأولاد» أو «بلا نقاط». */
export function resultText(st) {
  const r = st.draw.result;
  if (!r?.team) return "لم يأخذ النقاط أحد";
  return `${pointsText(r.points)} لـ ${st.teams[r.team].name}${r.how === "steal" ? " (فرصة الخصم)" : ""}`;
}

/** خانات حروف الكلمة من التلميحات المكشوفة، أو null قبل تلميح العدد. */
export function lettersNode(hints) {
  const count = hints.find((h) => h.kind === "count");
  if (!count) return null;
  const open = hints.find((h) => h.kind === "letter");
  const box = $("div", "ds-letters");
  box.setAttribute("aria-label", `عدد الحروف: ${count.counts.join(" و")}`);
  count.counts.forEach((n, w) => {
    const word = $("div", "ds-letters-word");
    for (let i = 0; i < n; i++) {
      const hit = open && open.w === w && open.i === i;
      word.appendChild($("span", `ds-letterbox${hit ? " is-open" : ""}`, hit ? open.ch : ""));
    }
    box.appendChild(word);
  });
  return box;
}

/** ما كُشف من تلميحات: الموضوع ثم الخانات. */
export function hintsNode(hints) {
  const box = $("div", "ds-stack ds-stack--tight");
  const topic = hints.find((h) => h.kind === "topic");
  if (topic) box.appendChild(cluster("ds-cluster--center", withIcon("span", "ds-chip", "sparkle", topic.topic)));
  const letters = lettersNode(hints);
  if (letters) box.appendChild(letters);
  return box;
}

export function guessChips(guesses) {
  const box = cluster("ds-cluster--tight ds-cluster--center");
  for (const g of guesses) box.appendChild($("span", "ds-chip", g.text));
  return box;
}

/** الباقي من مؤقّت الدور: { secs, frac }. */
export function drawTime(d, remainingMs) {
  const t = d.timer;
  const ms = d.phase === "paused" ? t.remaining : t.running ? remainingMs(t) : 0;
  const total = Math.max(1, t.total || 1);
  return { secs: Math.max(0, Math.ceil(ms / 1000)), frac: Math.max(0, Math.min(1, ms / 1000 / total)) };
}

// إبقاء التركيز في الحقل يمنع تمدّد الرسم أو الصورة وتحريك الزر قبل اكتمال النقرة.
export function keepTyping(input, submit) {
  submit.addEventListener("mousedown", e => {
    if (e.button === 0 && document.activeElement === input) e.preventDefault();
  });
}

/** اعتمد المساحة الظاهرة فوق لوحة المفاتيح، حتى لو بقي ارتفاع الصفحة ثابتاً. */
export function fitWhileTyping(root, selector, ratio) {
  const reset = () => {
    delete root.dataset.typing;
    root.style.removeProperty("--typing-width");
  };
  const fit = () => {
    const field = document.activeElement;
    if (!root.contains(field) || !field.matches("form input")) return;
    const anchor = root.querySelector(selector);
    const height = window.visualViewport?.height || innerHeight;
    root.dataset.typing = "";
    if (ratio) root.style.setProperty("--typing-width", `${height * ratio}px`);
    (anchor || field).scrollIntoView({ block: anchor ? "start" : "center" });
  };
  root.addEventListener("focusin", () => requestAnimationFrame(fit));
  root.addEventListener("focusout", reset);
  (window.visualViewport || window).addEventListener("resize", fit);
  return reset;
}

export function timebar() {
  const bar = $("div", "ds-timebar");
  bar.appendChild($("div", "ds-timebar-fill"));
  return {
    node: bar,
    set(frac, urgent) {
      bar.style.setProperty("--p", String(frac));
      bar.classList.toggle("is-urgent", !!urgent);
    },
  };
}

/** ورقة للمشاهدة: عنصرها node، وتُغذّى برسائل القناة عبر receive. */
export function createViewer() {
  const node = $("div", "ds-canvas");
  const canvas = $("canvas");
  canvas.setAttribute("aria-label", "الرسمة");
  node.appendChild(canvas);
  const receive = drawViewer(createPainter(canvas));
  const note = withIcon("span", "ds-canvas-note ds-pill ds-pill--dark", "pause", "توقّف الرسم");
  note.hidden = true;
  node.appendChild(note);
  return {
    node,
    receive,
    stopped(on) {
      note.hidden = !on;
    },
  };
}
