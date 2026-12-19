/* ==================================================================
   لوحة الحكم — ألعاب الصور: «سمّيها» و«مين شافها أول؟» و«قطعة قطعة»
   تُرسم داخل #photosCard حسب المرحلة: setup → (rapid ⇄ handoff) | (reveal ⇄ answer → result) → end
   والإعدادات (المجموعة، الأقسام، عدد الصور، الأوقات) في تبويبها (#photosSettings).
   الحكم وحده يرى الجواب والصورة كاملة.
   ================================================================== */
import { PHOTO_GAMES, PHOTO_TITLES, PHOTO_RULES, PHOTO_LIMITS, PHOTO_AUDIENCES, PHOTO_ACTIVE } from "/shared/photos.js";
import { $, withIcon, btn, banner, cluster } from "/js/draw-view.js";
import { createPhotoCanvas } from "/js/photos-picture.js";

let ctx = null; // { act, toast, getState, now }
let packs = { key: "", list: [], loading: "" };
let setKey = "";
let cardKey = "";
let live = null;
let tick = null;
const pic = createPhotoCanvas({ size: 480, full: true, label: "الصورة كاملة (للحكم)" });

const ICONS = { rapid: "timer", blur: "sparkle", pieces: "shapes" };
const el = (id) => document.getElementById(id);
const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");
const modeOf = (st) => PHOTO_GAMES[st?.game] || null;

export function initPhotos(context) {
  ctx = context;
}

const send = (type, mode, extra = {}) => ctx.act(type, { mode, ...extra });

/* ---------------- الإعدادات ---------------- */

async function loadPacks(mode) {
  const key = mode;
  if (packs.key === key || packs.loading === key) return;
  packs.loading = key;
  try {
    const r = await (await fetch(`/api/photos/packs?mode=${mode}`)).json();
    packs = { key, list: r.packs || [], loading: "" };
  } catch {
    packs = { key, list: [], loading: "" };
  }
  setKey = "";
  renderPhotos();
}

function stepper(value, [min, max, step], onChange, label) {
  const box = $("div", "ds-stepper");
  const minus = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", "minus");
  const plus = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", "plus");
  minus.type = plus.type = "button";
  minus.setAttribute("aria-label", `${label}: أقل`);
  plus.setAttribute("aria-label", `${label}: أكثر`);
  minus.disabled = value <= min;
  plus.disabled = value >= max;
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

/** سطر إعداد: عنوان وعدّاد +/− */
function row(label, value, limits, onChange) {
  return cluster("ds-cluster--between", $("span", "ds-label", label), stepper(value, limits, onChange, label));
}

function renderSettings(st, mode) {
  const box = el("photosSettings");
  if (!box) return;
  const g = st.photos[mode];
  const cfg = g.config;
  loadPacks(mode);
  const key = JSON.stringify([mode, cfg, g.phase, packs.key, packs.list.length]);
  if (key === setKey && box.childElementCount) return;
  setKey = key;
  // «سمّيها» وحدها تُقفل أثناء اللعب (يدا الفريقين متساويتان)، ولعبتا الجرس تُعدَّلان من الصورة التالية
  const playing = PHOTO_ACTIVE.includes(g.phase);
  const locked = playing && mode === "rapid";
  const set = (extra) => send("photosConfig", mode, extra);

  // packs فارغة = كل حزم المجموعة العادية (الافتراضي)؛ والمعرّفات القديمة بلا مجموعة تُنسب لـ cfg.audience
  const norm = (id) => (id.includes("|") ? id : `${cfg.audience}|${id}`);
  const chosen = cfg.packs.map(norm).filter((id) => packs.list.some((p) => p.id === id));
  const active = new Set(chosen.length ? chosen : packs.list.filter((p) => p.audience === (cfg.audience || "general")).map((p) => p.id));

  const bank = $("section", "ds-section");
  bank.append(
    head("shapes", "الأقسام"),
    $("p", "ds-hint", "عادية: صور مألوفة يعرفها الجميع. متمرسة: صور تحتاج خبرة بالموضوع. اخلط بينها كما يناسب جمهورك."),
  );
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
      set({ packs: [...next] });
    });
    const enth = p.audience === "enthusiast";
    r.append(
      cb,
      withIcon("span", "ds-text", p.mixed ? "dice" : "shapes", ` ${p.name}`),
      withIcon("span", `ds-pill ${enth ? "ds-pill--sun" : "ds-pill--sky"}`, enth ? "star" : "users", PHOTO_AUDIENCES[p.audience]),
      $("span", "ds-hint", `${p.count} صورة`),
    );
    list.appendChild(r);
  }
  // الجواب الموجود في المجموعتين يُعدّ مرة واحدة
  const pool = new Set(packs.list.filter((p) => active.has(p.id)).flatMap((p) => p.ids || [])).size;
  bank.append(list, $("p", "ds-hint", packs.list.length ? `المتاح: ${pool} صورة${mode === "rapid" ? ` · ${Math.floor(pool / 2)} لكل فريق` : ""}` : "جارٍ تحميل الأقسام…"));

  const play = $("section", "ds-section");
  play.append(head("sliders", "المباراة"));
  if (mode === "rapid") {
    const r = row("مدة دور الفريق (ث)", cfg.rapid, PHOTO_LIMITS.rapid, (v) => set({ rapid: v }));
    if (locked) r.querySelectorAll("button").forEach((b) => (b.disabled = true));
    play.append(r);
  } else {
    const max = Math.max(1, pool || 1);
    const rounds = cfg.rounds && cfg.rounds <= max ? cfg.rounds : 0;
    // أثناء اللعب لا يقلّ العدد عمّا عُرض
    const min = playing ? Math.min(max, Math.max(1, g.played)) : 1;
    play.append(
      cluster("ds-cluster--between", $("span", "ds-label", "عدد الصور"), stepper(rounds || max, [min, max, 1], (v) => set({ rounds: v >= max ? 0 : v, poolSize: max }), "عدد الصور")),
      $("p", "ds-hint", (rounds ? `${rounds} صورة` : `كل المتاح (${max})`) + (playing ? ` · عُرض ${g.played}` : "")),
    );
    if (mode === "blur") play.append(row("زوال التغبيش (ث)", cfg.blur, PHOTO_LIMITS.blur, (v) => set({ blur: v })));
    if (mode === "pieces") {
      play.append(
        cluster("ds-cluster--between", $("span", "ds-label", "الشبكة"), seg([3, 4, 5, 6].map((n) => [n, `${n}×${n}`, null]), cfg.grid, (v) => set({ grid: v }), locked)),
        row("بين قطعة وأخرى (ث)", cfg.piece, PHOTO_LIMITS.piece, (v) => set({ piece: v })),
      );
    }
    play.append(
      row("مهلة الإجابة (ث)", cfg.answer, PHOTO_LIMITS.answer, (v) => set({ answer: v })),
      row("قفل جرس الفريق بعد الخطأ (ث)", cfg.penalty, PHOTO_LIMITS.penalty, (v) => set({ penalty: v })),
      row("فرصة الضغط بعد اكتمال الصورة (ث)", cfg.final, PHOTO_LIMITS.final, (v) => set({ final: v })),
    );
  }
  play.append($("p", "ds-hint", mode === "rapid" ? "المدة والأقسام نفسها للفريقين، وتُحدَّد عند بدء المباراة." : "التعديل أثناء اللعب (الأقسام والعدد والأوقات) يسري من الصورة التالية."));

  const q = $("label", "ds-list-item");
  const qs = $("input", "ds-switch");
  qs.type = "checkbox";
  qs.checked = cfg.prompts !== false;
  qs.addEventListener("change", () => set({ prompts: qs.checked }));
  q.append(qs, withIcon("span", "ds-text", "question", " إظهار السؤال على التلفاز"));
  const qList = $("div", "ds-list");
  qList.appendChild(q);
  play.append(qList, $("p", "ds-hint", "سؤال قصير عام مثل «من هذا؟». أطفئه ليخمّن اللاعبون من الصورة وحدها."));

  const tail = $("section", "ds-section");
  const credits = withIcon("a", "ds-btn", "scroll", "حقوق الصور");
  credits.href = "/photo-credits";
  credits.target = "_blank";
  const bankLink = withIcon("a", "ds-btn", "eye", "بنك الصور");
  bankLink.href = `/photos-bank?from=referee${location.search.replace("?", "&")}`;
  tail.append(cluster("", bankLink, credits, btn("العودة للإعداد", "ds-btn--danger", () => {
    if (confirm("إيقاف المباراة الحالية والعودة لشاشة الإعداد؟")) send("photosReset", mode);
  }, { icon: "undo", disabled: g.phase === "setup" })));

  box.replaceChildren(bank, play, tail);
}

/* ---------------- البطاقة ---------------- */

export function renderPhotos() {
  const card = el("photosCard");
  const st = ctx?.getState();
  const mode = modeOf(st);
  if (!card || !mode) {
    cardKey = "";
    return;
  }
  renderSettings(st, mode);
  const g = st.photos[mode];
  const key = JSON.stringify([mode, g.phase, g.n, g.score, g.turn, !!g.pausedAt, st.teams.a.name, st.teams.b.name, packs.key]);
  if (key !== cardKey) {
    cardKey = key;
    live = build(card, st, mode);
  }
  live?.(g, ctx.now());
  const running = ["rapid", "reveal", "answer"].includes(g.phase);
  if (running && !tick) {
    tick = setInterval(() => {
      const s = ctx.getState();
      const m = modeOf(s);
      if (!m || !["rapid", "reveal", "answer"].includes(s.photos[m].phase)) {
        clearInterval(tick);
        tick = null;
        return;
      }
      live?.(s.photos[m], ctx.now());
    }, 200);
  }
}

function scoreboard(st, g) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    if (g.mode === "rapid" && ["rapid", "handoff"].includes(g.phase)) {
      const turn = g.phase === "handoff" ? "b" : g.turn;
      box.classList.toggle("is-turn", turn === k);
      box.classList.toggle("is-waiting", turn !== k);
    }
    box.append($("div", "ds-team-name", tName(st)(k)), $("div", "ds-score", String(g.score[k])));
    // تعديل يدوي (+١ / −١) — يعمل بعد النهاية أيضاً ويُعيد الفائز ونقطة السهرة
    if (g.phase !== "setup") {
      const small = (name, label, delta) => {
        const b = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", name);
        b.type = "button";
        b.setAttribute("aria-label", label);
        b.disabled = delta < 0 && !g.score[k];
        b.addEventListener("click", () => ctx.act("photosAdjust", { mode: g.mode, team: k, delta }));
        return b;
      };
      box.appendChild(cluster("ds-cluster--tight", small("minus", "تقليل نقطة", -1), small("plus", "زيادة نقطة", 1)));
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

function answerBox(g) {
  const box = $("div", "ds-stack ds-stack--tight");
  if (!g.photo) return box;
  if (g.photo.prompt) box.appendChild($("p", "ds-text", g.photo.prompt));
  box.appendChild($("span", "ds-answer", `الجواب: ${g.photo.answer}`));
  if (g.photo.aliases?.length) box.appendChild($("p", "ds-hint", `يُقبل أيضاً: ${g.photo.aliases.join("، ")}`));
  return box;
}

function build(card, st, mode) {
  const g = st.photos[mode];
  const name = tName(st);
  const body = $("div", "ds-stack");
  card.replaceChildren(withIcon("div", "ds-card-title", ICONS[mode], ` ${PHOTO_TITLES[mode]}`), scoreboard(st, g), body);
  const add = (...kids) => body.append(...kids.filter(Boolean));
  const n = g.n;
  const pause = () =>
    g.pausedAt
      ? btn("استئناف", "", () => send("photosResume", mode), { icon: "play" })
      : btn("إيقاف مؤقت", "", () => send("photosPause", mode), { icon: "pause" });
  const frame = () => {
    const f = $("div", "ds-canvas ds-canvas--square");
    f.appendChild(pic.canvas);
    return f;
  };

  if (g.phase === "setup") {
    const list = $("div", "ds-list");
    for (const r of PHOTO_RULES[mode]) list.appendChild($("div", "ds-list-item", r));
    add(
      banner("info", "scroll", "القوانين على الشاشة", "الإعدادات والأقسام في تبويب «الإعدادات»"),
      list,
      btn(`ابدأ «${PHOTO_TITLES[mode]}»`, "ds-btn--primary ds-btn--lg ds-btn--block", () => send("photosStart", mode), { icon: "play", disabled: !packs.list.length }),
    );
    return null;
  }

  if (g.phase === "end") {
    add(
      g.winner ? banner("success", "trophy", `فاز ${name(g.winner)}!`, `${g.score[g.winner]}–${g.score[g.winner === "a" ? "b" : "a"]} · نقطة للسهرة`) : banner("info", "trophy", `تعادل ${g.score.a}–${g.score.b}`, "بلا نقطة للسهرة"),
      btn("مباراة جديدة", "ds-btn--primary ds-btn--lg ds-btn--block", () => send("photosStart", mode), { icon: "play" }),
      btn("العودة للإعداد", "", () => send("photosReset", mode), { icon: "sliders" }),
    );
    return null;
  }

  if (g.phase === "handoff") {
    add(
      banner("info", "timer", `انتهى دور ${name("a")} · ${g.score.a} نقطة`, `${name("b")} يأخذ صوراً مختلفة بالعدد نفسه`),
      btn(`ابدأ دور ${name("b")}`, "ds-btn--team ds-team-b ds-btn--lg ds-btn--block", () => send("photosNext", mode, { n }), { icon: "play" }),
    );
    return null;
  }

  const c = clock();
  const status =
    g.phase === "rapid"
      ? withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${g.turn}`, "megaphone", `دور ${name(g.turn)}`)
      : g.phase === "answer" && g.buzz
      ? withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${g.buzz.team}`, "bell", `${g.buzz.name} يجيب`)
      : g.phase === "result"
      ? withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", g.last?.kind === "right" ? "check" : "eye", g.last?.kind === "right" ? `${g.last.name} · نقطة لـ ${name(g.last.team)}` : "بلا نقطة")
      : withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "bell", "الأجراس مفتوحة");
  add(
    cluster("ds-cluster--between", status, g.phase === "result" ? null : c.node),
    g.pausedAt ? banner("info", "pause", "متوقفة مؤقتاً", "الوقت والكشف متوقفان على التلفاز") : null,
    answerBox(g),
  );

  if (g.phase === "rapid") {
    add(
      cluster("",
        btn("صح", "ds-btn--success ds-btn--lg", () => send("photosRight", mode, { n }), { icon: "check", disabled: !!g.pausedAt }),
        btn("تخطٍّ", "ds-btn--lg", () => send("photosSkip", mode, { n }), { icon: "skip", disabled: !!g.pausedAt }),
      ),
    );
  } else if (g.phase === "answer") {
    add(
      cluster("",
        btn("صح", "ds-btn--success ds-btn--lg", () => send("photosRight", mode, { n }), { icon: "check", disabled: !!g.pausedAt }),
        btn("خطأ", "ds-btn--danger ds-btn--lg", () => send("photosWrong", mode, { n }), { icon: "close", disabled: !!g.pausedAt }),
        btn("تخطَّ الصورة", "", () => send("photosSkip", mode, { n }), { icon: "skip", disabled: !!g.pausedAt }),
      ),
    );
  } else if (g.phase === "reveal") {
    add(
      $("p", "ds-hint", "تنتظر الجرس. إن عجز الجميع: اكشفها بلا نقطة، أو تخطَّها إلى التالية."),
      cluster("",
        btn("اكشف بلا نقطة", "", () => send("photosReveal", mode, { n }), { icon: "eye" }),
        btn("تخطَّ الصورة", "", () => send("photosSkip", mode, { n }), { icon: "skip", disabled: !!g.pausedAt }),
      ),
    );
  } else if (g.phase === "result") {
    const last = (g.queue?.length || 0) === 0;
    add(btn(last ? "اعرض النتيجة" : "الصورة التالية", "ds-btn--primary ds-btn--lg ds-btn--block", () => send("photosNext", mode, { n }), { icon: last ? "trophy" : "play" }));
  }
  if (g.phase !== "result") add(cluster("", pause()));
  add(frame(), g.photo?.author ? $("p", "ds-hint", `الصورة: ${g.photo.author} · ${g.photo.license}`) : null);

  return (g1, now) => {
    pic.paint(g1, now);
    const t = g1.pausedAt || now;
    if (g1.phase === "rapid" || g1.phase === "answer") {
      const left = Math.max(0, Math.ceil((g1.until - t) / 1000));
      c.set(String(left), left <= 5);
    } else if (g1.phase === "reveal") {
      const locks = ["a", "b"].filter((k) => (g1.locks[k] || 0) > t).map((k) => `${name(k)} مقفول ${Math.ceil((g1.locks[k] - t) / 1000)}`);
      c.set(locks.length ? locks.join(" · ") : "الكشف جارٍ", false);
    }
  };
}
