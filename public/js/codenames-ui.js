/* ==================================================================
   «الأسماء السرّية» — قطع مشتركة بين التلفاز والحكم والجوال:
   - شبكة البطاقات (ds-spygrid) تُحدَّث في مكانها، فلا تُعاد حركة كشف بطاقة قديمة.
   - إشعار نتيجة الكشف (ds-spyresult) فوق الشبكة لثوانٍ، مع حلقة صح/خطأ على البطاقة.
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { icon } from "/js/ds.js";

export const NOTICE_MS = 2600;
const KIND_CLASS = { a: "ds-spycard--a", b: "ds-spycard--b", neutral: "ds-spycard--neutral", black: "ds-spycard--black" };
const MARK = { a: "check", b: "check", black: "ban" };

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** أول حرف من الاسم للوجه الصغير. */
const initial = (name) => [...String(name || "؟").trim()][0] || "؟";

/** من رشّح كل بطاقة: رقم البطاقة ← [{ name, team }]. */
export function votersByCard(st) {
  const out = {};
  for (const [pid, i] of Object.entries(st.codenames?.votes || {})) {
    const pl = st.players?.[pid];
    (out[i] ||= []).push({ name: pl?.name || "", team: pl?.team || "a" });
  }
  return out;
}

/**
 * شبكة بطاقات تُحدَّث في مكانها.
 *   mode: "view" (التلفاز) · "key" (مفتاح الجاسوس والحكم: الأنواع ظاهرة، والمكشوف باهت)
 *   onPick(i): إن وُجد تصير البطاقات أزراراً
 */
export function createSpyGrid(grid, { mode = "view", onPick = null } = {}) {
  let words = "";
  let wasOpen = [];

  function build(cards) {
    grid.replaceChildren();
    cards.forEach((_, i) => {
      const b = el(onPick ? "button" : "div", "ds-spycard");
      if (onPick) {
        b.type = "button";
        b.addEventListener("click", () => onPick(i));
      }
      grid.appendChild(b);
    });
    wasOpen = cards.map((k) => k.open);
  }

  /**
   * opts: picked (رقم بطاقتي المرشّحة) · voters (votersByCard) · flash { i, ok } · disabled (كل الأزرار)
   *       reveal: المفتاح كاملاً (نهاية اللعبة)
   */
  function update(cards, { picked = null, voters = {}, flash = null, disabled = false, reveal = false } = {}) {
    const key = cards.map((k) => k.word).join("|");
    if (key !== words || grid.children.length !== cards.length) {
      words = key;
      build(cards);
    }
    cards.forEach((k, i) => {
      const b = grid.children[i];
      const showKind = k.kind && (k.open || mode === "key" || reveal);
      const cls = ["ds-spycard"];
      if (showKind) cls.push(KIND_CLASS[k.kind]);
      if (k.open) cls.push(mode === "key" ? "is-gone" : "is-open");
      if (!onPick && picked === i) cls.push("is-picked");
      if (flash?.i === i) cls.push(flash.ok ? "is-right" : "is-wrong");
      const name = cls.join(" ");
      if (b.className !== name) b.className = name;
      // بطاقة كُشفت من قبل: لا تعيد حركة قلبها حين تتغيّر حالتها
      b.style.animation = k.open && wasOpen[i] && flash?.i !== i ? "none" : "";

      if (onPick) {
        b.disabled = disabled || k.open;
        b.setAttribute("aria-pressed", String(picked === i));
      }

      const vs = voters[i] || [];
      const content = JSON.stringify([k.word, showKind ? k.kind : null, vs]);
      if (b.dataset.c !== content) {
        b.dataset.c = content;
        const kids = [];
        if (showKind && MARK[k.kind]) {
          const m = el("span", "ds-spycard-mark");
          m.appendChild(icon(MARK[k.kind]));
          kids.push(m);
        }
        kids.push(el("span", "ds-spycard-word", k.word));
        if (vs.length) {
          const v = el("span", "ds-spycard-votes");
          for (const p of vs.slice(0, 5)) v.appendChild(el("span", `ds-avatar ds-team-${p.team}`, initial(p.name)));
          kids.push(v);
        }
        b.replaceChildren(...kids);
      }
    });
    wasOpen = cards.map((k) => k.open);
  }

  return { update };
}

/**
 * سجلّ أدوار الخريطة الحالية (الأحدث أولاً): لكل دور الفريق والتلميح وعدده، والكلمات المكشوفة بألوانها.
 * يعيد عنصر <details> قابلاً للطيّ، أو null إن لم يكتمل دور بعد.
 */
export function createHistory(c, name, { open = false } = {}) {
  const rows = (c.history || []).filter((h) => h.word || h.count || h.picks.length || h.end);
  if (!rows.length) return null;
  const box = el("details", "ds-card ds-collapse ds-stack");
  box.open = open;
  const sum = el("summary", "ds-card-title");
  sum.append(icon("scroll"), document.createTextNode(` سجل الأدوار (${rows.length})`));
  const list = el("div", "ds-list");
  for (const h of [...rows].reverse()) {
    const item = el("div", "ds-list-item");
    const body = el("div", "ds-stack ds-stack--tight");
    const head = el("div", "ds-cluster");
    head.appendChild(el("span", `ds-pill ds-pill--team ds-team-${h.team}`, name(h.team)));
    if (h.count) {
      const clue = el("span", `ds-clue ds-clue--sm ds-clue--team ds-team-${h.team}`);
      if (h.word) clue.append(el("span", "ds-clue-word", h.word));
      clue.append(el("span", "ds-clue-count", String(h.count)));
      head.appendChild(clue);
    } else head.appendChild(el("span", "ds-hint", h.end === "timeout" ? "انتهى الوقت بلا تلميح" : "بلا تلميح"));
    body.appendChild(head);
    const picks = el("div", "ds-cluster");
    for (const k of h.picks) {
      const cls = k.kind === "a" || k.kind === "b" ? `ds-pill ds-pill--team ds-team-${k.kind}` : k.kind === "black" ? "ds-pill ds-pill--dark" : "ds-pill";
      const pill = el("span", cls);
      pill.append(icon(k.kind === h.team ? "check" : k.kind === "black" ? "ban" : "close"), document.createTextNode(k.word));
      picks.appendChild(pill);
    }
    if (!h.picks.length) picks.appendChild(el("span", "ds-hint", c.phase === "guess" && h.turn === c.turn ? "يخمّنون الآن…" : "لم يكشفوا شيئاً"));
    if (h.count || h.picks.length) body.appendChild(picks);
    if (h.end === "pass" && h.picks.length) body.appendChild(el("span", "ds-hint", "اكتفوا بهذا القدر"));
    item.appendChild(body);
    list.appendChild(item);
  }
  box.append(sum, list);
  return box;
}

/** نص إشعار آخر كشف: [نبرة، رمز، عنوان، سطر ثانٍ]. */
export function resultInfo(c, name) {
  const l = c.last;
  const card = c.cards[l.i];
  const word = `«${card?.word || ""}»`;
  const end = c.winner ? `فاز ${name(c.winner)}` : null;
  if (l.ok) {
    const more = c.phase === "guess" && c.turnTeam === l.team;
    return ["success", "check", `صح! ${word} لـ ${name(l.team)}`, end || (more ? "تابعوا التخمين" : `انتهت تخمينات ${name(l.team)}`)];
  }
  if (l.kind === "black") return ["danger", "ban", `البطاقة السوداء! ${word}`, end || ""];
  const what = l.kind === "neutral" ? "محايدة" : `لـ ${name(l.kind)}`;
  return ["danger", "close", `خطأ! ${word} ${what}`, end || `انتهى دور ${name(l.team)}`];
}

/**
 * إشعار النتيجة فوق الشبكة. wrap = حاوية ds-spywrap.
 * check(c, name) يعيد true عند كشف جديد (لتشغيل الصوت)، ويعرض الإشعار NOTICE_MS ثم يستدعي onEnd.
 * أول حالة تصل (فتح الصفحة) لا تُعلَن.
 */
export function createNotice(wrap, { small = false, onEnd = null } = {}) {
  let seen;
  let timer = 0;
  let flash = null;

  function clear() {
    clearTimeout(timer);
    wrap.querySelector(":scope > .ds-spyresult")?.remove();
    flash = null;
  }

  function check(c, name) {
    const n = c?.last?.n ?? null;
    const first = seen === undefined;
    if (n === seen) return false;
    seen = n;
    if (first || n == null || !c.last || !c.cards[c.last.i]) {
      clear();
      return false;
    }
    clear();
    const [tone, ic, title, sub] = resultInfo(c, name);
    const box = el("div", `ds-spyresult${small ? " ds-spyresult--sm" : ""}`);
    const banner = el("div", `ds-banner ds-banner--${tone}`);
    const bi = el("span", "ds-banner-icon");
    bi.appendChild(icon(ic));
    const text = el("span", "ds-banner-text");
    text.append(el("span", "", title));
    if (sub) text.append(el("span", "ds-banner-sub", sub));
    banner.append(bi, text);
    box.appendChild(banner);
    wrap.appendChild(box);
    flash = { i: c.last.i, ok: c.last.ok };
    timer = setTimeout(() => {
      clear();
      onEnd?.();
    }, NOTICE_MS);
    return true;
  }

  return {
    check,
    clear,
    sync(reveals) { clear(); seen = reveals || null; },
    get flash() {
      return flash;
    },
  };
}
