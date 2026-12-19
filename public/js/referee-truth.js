/* ==================================================================
   لوحة الحكم — «كذبة ولا حقيقة؟»
   تُرسم داخل #truthCard حسب المرحلة: setup → turn → handoff → turn → end
   والإعدادات (الأقسام، المستوى، مدة الدور) في تبويبها (#truthSettings).
   الحكم وحده يرى جواب المعلومة الحالية وسببها، واللاعبون يجيبون من جوالاتهم.
   ================================================================== */
import { TRUTH_LEVELS, TRUTH_LIMITS, truthRules, TRUTH_ACTIVE } from "/shared/truth.js";
import { $, withIcon, btn, banner, cluster } from "/js/draw-view.js";

let ctx = null; // { act, toast, getState, now }
let packs = { list: [], loaded: false, loading: false };
let setKey = "";
let cardKey = "";
let live = null;
let tick = null;

const el = (id) => document.getElementById(id);
const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");
const LEVEL_ICONS = { easy: "star", medium: "bolt", hard: "target" };

export function initTruth(context) {
  ctx = context;
}

async function loadPacks() {
  if (packs.loaded || packs.loading) return;
  packs.loading = true;
  try {
    const r = await (await fetch("/api/truth/packs")).json();
    packs = { list: r.packs || [], loaded: true, loading: false };
  } catch {
    packs = { list: [], loaded: true, loading: false };
  }
  setKey = "";
  cardKey = "";
  renderTruth();
}

function stepper(value, [min, max, step], onChange, label, disabled) {
  const box = $("div", "ds-stepper");
  const minus = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", "minus");
  const plus = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", "plus");
  minus.type = plus.type = "button";
  minus.setAttribute("aria-label", `${label}: أقل`);
  plus.setAttribute("aria-label", `${label}: أكثر`);
  minus.disabled = disabled || value <= min;
  plus.disabled = disabled || value >= max;
  minus.addEventListener("click", () => onChange(Math.max(min, value - step)));
  plus.addEventListener("click", () => onChange(Math.min(max, value + step)));
  box.append(minus, $("span", "ds-stepper-value", String(value)), plus);
  return box;
}

function seg(options, value, onChange, disabled = false) {
  const box = $("div", "ds-seg");
  for (const [v, label, ic] of options) {
    const b = withIcon("button", "", ic, label);
    b.type = "button";
    b.disabled = disabled;
    b.setAttribute("aria-pressed", String(v === value));
    b.addEventListener("click", () => v !== value && onChange(v));
    box.appendChild(b);
  }
  return box;
}

const head = (ic, text) => {
  const h = $("div", "ds-section-head");
  h.appendChild(withIcon("h3", "ds-section-title", ic, text));
  return h;
};

/* ---------------- الإعدادات ---------------- */

function renderSettings(st) {
  const box = el("truthSettings");
  if (!box) return;
  const t = st.truth;
  const cfg = t.config;
  loadPacks();
  const key = JSON.stringify([cfg, t.phase, packs.loaded, packs.list.length]);
  if (key === setKey && box.childElementCount) return;
  setKey = key;
  // أثناء المباراة: ثابتة كي يتساوى الفريقان
  const locked = TRUTH_ACTIVE.includes(t.phase);
  const set = (extra) => ctx.act("truthConfig", extra);

  const chosen = cfg.packs.filter((id) => packs.list.some((p) => p.id === id));
  const active = new Set(chosen.length ? chosen : packs.list.map((p) => p.id));

  const bank = $("section", "ds-section");
  bank.append(head("shapes", "الأقسام"));
  const list = $("div", "ds-list");
  for (const p of packs.list) {
    const r = $("label", "ds-list-item");
    const cb = $("input", "ds-switch");
    cb.type = "checkbox";
    cb.disabled = locked;
    cb.checked = active.has(p.id);
    cb.addEventListener("change", () => {
      const next = new Set(active);
      if (cb.checked) next.add(p.id);
      else next.delete(p.id);
      if (!next.size) {
        cb.checked = true;
        return ctx.toast("لا بد من قسم واحد على الأقل", "warning");
      }
      // كل الأقسام = القائمة الفارغة (تشمل الأقسام الجديدة تلقائياً)
      set({ packs: next.size === packs.list.length ? [] : [...next] });
    });
    r.append(cb, withIcon("span", "ds-text", p.icon, ` ${p.name}`), $("span", "ds-hint", `${p.total} معلومة`));
    list.appendChild(r);
  }
  const chosenPacks = packs.list.filter((p) => active.has(p.id));
  const count = (k) => chosenPacks.reduce((n, p) => n + (k ? p.levels?.[k] || 0 : p.total), 0);
  bank.append(
    list,
    $("p", "ds-hint", packs.loaded ? `المتاح: ${count()} معلومة (سهل ${count("easy")} · متوسط ${count("medium")} · صعب ${count("hard")})` : "جارٍ تحميل الأقسام…"),
  );
  const edit = withIcon("a", "ds-btn", "pen", "تعديل المعلومات");
  edit.href = `/truth-statements?from=referee${location.search.replace("?", "&")}`;
  bank.append(cluster("", edit));

  const play = $("section", "ds-section");
  play.append(
    head("sliders", "المباراة"),
    $("span", "ds-label", "طريقة الإجابة"),
    seg([["phone", "من الجوال", "phone"], ["spoken", "شفهي", "megaphone"]], cfg.input, input => set({ input }), locked),
    $("span", "ds-label", "المستوى"),
    seg(
      [["mix", "خليط", "dice"], ...Object.entries(TRUTH_LEVELS).map(([k, ar]) => [k, ar, LEVEL_ICONS[k]])],
      cfg.level,
      (v) => set({ level: v }),
      locked,
    ),
    $("p", "ds-hint", cfg.level === "mix" ? "الخليط: من كل عشر معلومات ستّ سهلة وثلاث متوسطة وواحدة صعبة." : `كل المعلومات من المستوى «${TRUTH_LEVELS[cfg.level]}» ما دامت تكفي.`),
    cluster("ds-cluster--between", $("span", "ds-label", "مدة دور الفريق (ث)"), stepper(cfg.seconds, TRUTH_LIMITS.seconds, (v) => set({ seconds: v }), "مدة الدور", locked)),
    $("p", "ds-hint", "الإعدادات نفسها للفريقين، والمعلومة رقم ١ عند الفريقين بالمستوى نفسه، وهكذا."),
  );

  const tail = $("section", "ds-section");
  tail.append(cluster("", btn("العودة للإعداد", "ds-btn--danger", () => {
    if (confirm("إيقاف المباراة الحالية والعودة لشاشة الإعداد؟")) ctx.act("truthReset");
  }, { icon: "undo", disabled: t.phase === "setup" })));

  box.replaceChildren(bank, play, tail);
}

/* ---------------- البطاقة ---------------- */

export function renderTruth() {
  const card = el("truthCard");
  const st = ctx?.getState();
  if (!card || st?.game !== "truth") {
    cardKey = "";
    return;
  }
  renderSettings(st);
  const t = st.truth;
  const key = JSON.stringify([t.phase, t.n, t.score, t.turn, !!t.pausedAt, st.teams.a.name, st.teams.b.name, packs.loaded, t.config.input]);
  if (key !== cardKey) {
    cardKey = key;
    live = build(card, st);
  }
  live?.(t, ctx.now());
  if (t.phase === "turn" && !tick) {
    tick = setInterval(() => {
      const s = ctx.getState();
      if (s?.game !== "truth" || s.truth.phase !== "turn") {
        clearInterval(tick);
        tick = null;
        return;
      }
      live?.(s.truth, ctx.now());
    }, 200);
  }
}

function scoreboard(st, t) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    if (TRUTH_ACTIVE.includes(t.phase)) {
      const turn = t.phase === "handoff" ? "b" : t.turn;
      box.classList.toggle("is-turn", turn === k);
      box.classList.toggle("is-waiting", turn !== k);
    }
    box.append($("div", "ds-team-name", tName(st)(k)), $("div", "ds-score", String(t.score[k])));
    if (t.phase !== "setup") {
      const small = (name, label, delta) => {
        const b = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", name);
        b.type = "button";
        b.setAttribute("aria-label", label);
        b.addEventListener("click", () => ctx.act("truthAdjust", { team: k, delta }));
        return b;
      };
      const minus = small("minus", "تقليل نقطة", -1);
      minus.disabled = t.score[k] <= 0;
      box.appendChild(cluster("ds-cluster--tight", minus, small("plus", "زيادة نقطة", 1)));
    }
    duo.appendChild(box);
  }
  return duo;
}

function clock() {
  const pill = withIcon("span", "ds-pill ds-pill--dark", "timer");
  const num = $("span", "", "—");
  pill.appendChild(num);
  return {
    node: pill,
    set(text, urgent) {
      if (num.textContent !== text) num.textContent = text;
      pill.classList.toggle("ds-pill--coral", urgent);
      pill.classList.toggle("ds-pill--dark", !urgent);
    },
  };
}

/** آخر جواب: صح أم خطأ، والحكم الصحيح وسببه. */
function lastBox(st, t) {
  const l = t.last;
  if (!l) return null;
  const who = l.name ? `${l.name} (${tName(st)(l.team)})` : tName(st)(l.team);
  return banner(l.kind === "right" ? "success" : "danger", l.kind === "right" ? "check" : "close", `${l.kind === "right" ? "صح" : "خطأ"} · ${who}`, `«${l.text}» ${l.truth ? "حقيقة" : "كذبة"}${l.why ? ` — ${l.why}` : ""}`);
}

function build(card, st) {
  const t = st.truth;
  const name = tName(st);
  const body = $("div", "ds-stack");
  card.replaceChildren(withIcon("div", "ds-card-title", "question", " كذبة ولا حقيقة؟"), scoreboard(st, t), body);
  const add = (...kids) => body.append(...kids.filter(Boolean));
  const n = t.n;

  if (t.phase === "setup") {
    const list = $("div", "ds-list");
    for (const r of truthRules(t)) list.appendChild($("div", "ds-list-item", r));
    add(
      banner("info", "scroll", "القوانين على الشاشة", "الأقسام والمستوى والمدة في تبويب «الإعدادات»"),
      list,
      btn("ابدأ «كذبة ولا حقيقة؟»", "ds-btn--primary ds-btn--lg ds-btn--block", () => ctx.act("truthStart"), { icon: "play", disabled: !packs.list.length }),
    );
    return null;
  }

  if (t.phase === "end") {
    add(
      t.winner ? banner("success", "trophy", `فاز ${name(t.winner)}!`, `${t.score[t.winner]}–${t.score[t.winner === "a" ? "b" : "a"]} · نقطة للسهرة`) : banner("info", "trophy", `تعادل ${t.score.a}–${t.score.b}`, "بلا نقطة للسهرة"),
      lastBox(st, t),
      btn("مباراة جديدة", "ds-btn--primary ds-btn--lg ds-btn--block", () => ctx.act("truthStart"), { icon: "play" }),
      btn("العودة للإعداد", "", () => ctx.act("truthReset"), { icon: "sliders" }),
    );
    return null;
  }

  if (t.phase === "handoff") {
    add(
      banner("info", "timer", `انتهى دور ${name("a")} · ${t.score.a} نقطة`, `${name("b")} يأخذ معلومات مختلفة بالعدد والمستوى نفسيهما`),
      lastBox(st, t),
      btn(`ابدأ دور ${name("b")}`, "ds-btn--team ds-team-b ds-btn--lg ds-btn--block", () => ctx.act("truthNext"), { icon: "play" }),
    );
    return null;
  }

  // الدور جارٍ
  const c = clock();
  const item = t.item;
  add(
    cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${t.turn}`, "megaphone", `دور ${name(t.turn)}`), c.node),
    t.pausedAt ? banner("info", "pause", "متوقفة مؤقتاً", "الوقت متوقف، والجوالات لا تقبل جواباً") : null,
  );
  if (item) {
    const box = $("div", "ds-stack ds-stack--tight");
    box.append(
      cluster("ds-cluster--tight", withIcon("span", "ds-pill ds-pill--dark", "hash", `${t.played} من ${t.total}`), withIcon("span", "ds-pill ds-pill--sky", LEVEL_ICONS[item.level], TRUTH_LEVELS[item.level] || "")),
      $("p", "ds-text", item.text),
      $("span", "ds-answer", `الجواب: ${item.truth ? "حقيقة" : "كذبة"}`),
    );
    if (item.why) box.appendChild($("p", "ds-hint", item.why));
    add(box);
  }
  add(
    $("p", "ds-hint", t.config.input === "spoken" ? "اضغط الإجابة التي قالها فريق الدور:" : "اللاعبون يجيبون من جوالاتهم. إن تعطّل جوال الفريق أجب نيابةً عنهم:"),
    cluster("",
      btn("حقيقة", "ds-btn--success", () => ctx.act("truthAnswer", { pick: true, n }), { icon: "check", disabled: !!t.pausedAt }),
      btn("كذبة", "ds-btn--danger", () => ctx.act("truthAnswer", { pick: false, n }), { icon: "close", disabled: !!t.pausedAt }),
    ),
    lastBox(st, t),
    cluster("", t.pausedAt ? btn("استئناف", "", () => ctx.act("truthResume"), { icon: "play" }) : btn("إيقاف مؤقت", "", () => ctx.act("truthPause"), { icon: "pause" })),
  );

  return (t1, now) => {
    const left = Math.max(0, Math.ceil((t1.until - (t1.pausedAt || now)) / 1000));
    c.set(String(left), left <= 10);
  };
}
