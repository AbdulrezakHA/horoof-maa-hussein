/* ==================================================================
   لوحة الحكم — «الأسماء السرّية»
   تُرسم داخل #codenamesCard حسب المرحلة: setup → clue ⇄ guess → over
   والإعدادات (طريقة التلميح، وقت الجاسوس، المجموعات، الجواسيس) في تبويبها (#codenamesSettings).
   الحكم يرى المفتاح كاملاً دائماً.
   ================================================================== */
import { CODENAMES_ACTIVE, CODENAMES_RULES, CODENAMES_SECONDS, codenamesLeft, codenamesMaxGuesses, codenamesClueError } from "/shared/codenames.js";
import { $, withIcon, btn, banner, cluster } from "/js/draw-view.js";
import { createSpyGrid, createNotice, votersByCard } from "/js/codenames-ui.js";

let ctx = null; // { act, toast, getState, getPeers, remainingMs, inGameView }
let packs = [];
let packsKey = "";
let setKey = "";
let cardKey = "";
let live = null;
let tick = null;
let picked = null; // بطاقة اختارها الحكم ليكشفها
let count = 1; // عدد التلميح الذي يدخله الحكم
let clueWord = "";

// الشبكة وإشعارها يبقيان عبر إعادة رسم البطاقة
let wrap = null;
let grid = null;
let notice = null;

const el = (id) => document.getElementById(id);
const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function initCodenames(context) {
  ctx = context;
  wrap = $("div", "ds-spywrap");
  const g = $("div", "ds-spygrid ds-spygrid--sm");
  wrap.appendChild(g);
  grid = createSpyGrid(g, {
    mode: "key",
    onPick: (i) => {
      picked = picked === i ? null : i;
      cardKey = "";
      renderCodenames();
    },
  });
  notice = createNotice(wrap, { small: true, onEnd: () => updateGrid(ctx.getState()) });
  loadPacks();
}

/* ---------------- الإعدادات ---------------- */

async function loadPacks() {
  try {
    packs = (await (await fetch("/api/codenames/packs")).json()).packs || [];
  } catch {
    packs = [];
  }
  packsKey = "";
  setKey = "";
  renderSettings();
}

function stepper(value, { min, max, step }, onChange, label) {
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

function seg(options, value, onChange) {
  const box = $("div", "ds-seg");
  for (const [v, label, ic] of options) {
    const b = withIcon("button", "", ic, label);
    b.type = "button";
    b.setAttribute("aria-pressed", String(v === value));
    b.addEventListener("click", () => v !== value && onChange(v));
    box.appendChild(b);
  }
  return box;
}

function spyPicker(st, team) {
  const c = st.codenames;
  const name = tName(st);
  const online = new Set(ctx.getPeers()?.players || []);
  const players = Object.values(st.players || {}).filter((p) => !p.pseudo && p.team === team);
  const row = $("div", "ds-cluster ds-cluster--between");
  const sel = $("select", "ds-select");
  sel.setAttribute("aria-label", `جاسوس ${name(team)}`);
  sel.append(new Option("— بلا جاسوس —", ""));
  for (const p of players) sel.append(new Option(`${p.name || "لاعب"}${online.has(p.id) ? "" : " (غير متصل)"}`, p.id));
  sel.value = c.spies[team]?.id || "";
  sel.addEventListener("change", () => ctx.act("codenamesSpy", { team, spy: sel.value ? { id: sel.value } : null }));
  const dice = btn("قرعة", "ds-btn--sm", () => ctx.act("codenamesSpy", { team, random: true }), { icon: "dice", disabled: !players.some((p) => online.has(p.id)) });
  row.append(withIcon("span", `ds-pill ds-pill--team ds-team-${team}`, "eye", name(team)), cluster("ds-cluster--tight", sel, dice));
  return row;
}

function renderSettings() {
  const box = el("codenamesSettings");
  const st = ctx?.getState();
  if (!box || !st?.codenames) return;
  const c = st.codenames;
  const key = JSON.stringify([c.clueMode, c.spySeconds, c.packs, c.linked, c.spies, c.phase, st.teams, st.players, ctx.getPeers()?.players, packs.map((p) => p.id + p.total)]);
  if (key === setKey && box.childElementCount) return;
  // لا تُعِد الرسم والحكم يختار من قائمة
  if (box.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
  setKey = key;
  const playing = CODENAMES_ACTIVE.includes(c.phase);

  const head = (ic, text) => {
    const h = $("div", "ds-section-head");
    h.appendChild(withIcon("h3", "ds-section-title", ic, text));
    return h;
  };

  const modeSec = $("section", "ds-section");
  modeSec.append(
    head("megaphone", "التلميح"),
    seg([["typed", "يُكتب على الجوال", "pen"], ["voice", "بالصوت", "megaphone"]], c.clueMode, (v) => {
      ctx.act("codenamesConfig", { clueMode: v });
      ctx.toast(v === "voice" ? "الجاسوس يقول التلميح وأنت تدخل العدد" : "الجاسوس يكتب التلميح في جواله", "sliders");
    }),
    $("p", "ds-hint", c.clueMode === "voice" ? "بالصوت: يقول الجاسوس الكلمة والعدد، وأنت تسجّل العدد (والكلمة إن شئت) من البطاقة أعلاه." : "بالكتابة: يرسل الجاسوس الكلمة والعدد من جواله، ويُرفض التلميح إن كان كلمة من الشبكة."),
    head("timer", "وقت الجاسوس بالثواني"),
    stepper(c.spySeconds, CODENAMES_SECONDS, (v) => ctx.act("codenamesConfig", { spySeconds: v }), "وقت الجاسوس"),
    $("p", "ds-hint", c.spySeconds ? "إذا انتهى الوقت قبل التلميح ينتقل الدور للفريق الآخر. يُطبَّق من الدور التالي." : "بلا وقت: الجاسوس يفكّر كما يشاء."),
  );

  const spySec = $("section", "ds-section");
  spySec.append(head("eye", "الجواسيس"), spyPicker(st, "a"), spyPicker(st, "b"), $("p", "ds-hint", playing ? "يمكنك تبديل الجاسوس أثناء اللعب إن انقطع جواله." : "جاسوس لكل فريق يرى المفتاح في جواله."));

  const packSec = $("section", "ds-section");
  const linkRow = $("label", "ds-list-item");
  const linkCb = $("input", "ds-switch");
  linkCb.type = "checkbox";
  linkCb.checked = c.linked !== false;
  linkCb.addEventListener("change", () => {
    ctx.act("codenamesConfig", { linked: linkCb.checked });
    ctx.toast(linkCb.checked ? "كلمات مترابطة: موضوعات مشتركة بين الفريقين" : "كلمات عشوائية تماماً", "sliders");
  });
  linkRow.append(linkCb, withIcon("span", "ds-text", "shapes", " كلمات مترابطة"));
  const linkList = $("div", "ds-list");
  linkList.appendChild(linkRow);
  packSec.append(
    head("shapes", "توزيع الكلمات"),
    linkList,
    $("p", "ds-hint", c.linked !== false ? "تأخذ الخريطة ٣ موضوعات وتوزّع كلماتها بين الفريقين، فقد يخطئ الفريق إلى كلمة خصمه إن ضعف التلميح. يُطبَّق من الخريطة التالية." : "الكلمات عشوائية تماماً. يُطبَّق من الخريطة التالية."),
    head("scroll", "مجموعات الكلمات"),
  );
  const list = $("div", "ds-list");
  const active = c.packs || [];
  const all = active.length === 0;
  for (const p of packs) {
    const row = $("label", "ds-list-item");
    const cb = $("input", "ds-switch");
    cb.type = "checkbox";
    cb.checked = all || active.includes(p.id);
    cb.addEventListener("change", () => {
      const next = new Set(active.length ? active : packs.map((x) => x.id));
      if (cb.checked) next.add(p.id);
      else next.delete(p.id);
      if (!next.size) {
        cb.checked = true;
        ctx.toast("لا بد من مجموعة واحدة على الأقل", "warning");
        return;
      }
      ctx.act("codenamesConfig", { packs: next.size >= packs.length ? [] : [...next] });
    });
    row.append(cb, withIcon("span", "ds-text", p.icon || "lock", ` ${p.name}`), $("span", "ds-hint", `${p.total} كلمة`));
    list.appendChild(row);
  }
  const chosen = all ? packs : packs.filter((p) => active.includes(p.id));
  const total = chosen.reduce((n, p) => n + p.total, 0);
  const link = withIcon("a", "ds-btn", "pen", "كلمات الأسماء السرّية");
  link.href = "/codenames-words?from=referee";
  packSec.append(
    list,
    $("p", "ds-hint", `المفعّل: ${chosen.length} مجموعة · ${total} كلمة${total < 25 ? " — تحتاج ٢٥ كلمة على الأقل" : ""}`),
    cluster("", link, btn("العودة للإعداد", "ds-btn--danger", () => {
      if (confirm("إيقاف الخريطة الحالية والعودة لشاشة الإعداد؟")) ctx.act("codenamesReset");
    }, { icon: "undo", disabled: c.phase === "setup" })),
  );

  box.replaceChildren(modeSec, spySec, packSec);
}

/* ---------------- البطاقة ---------------- */

function updateGrid(st) {
  const c = st?.codenames;
  if (!c || !grid) return;
  if (picked != null && (c.phase !== "guess" || c.cards[picked]?.open)) picked = null;
  grid.update(c.cards, { picked, voters: votersByCard(st), flash: notice.flash, disabled: c.phase !== "guess" });
}

function newMap(st) {
  const c = st.codenames;
  if (!c.spies.a || !c.spies.b) return ctx.toast("عيّن جاسوساً لكل فريق أولاً", "warning");
  const chosen = c.packs.length ? packs.filter((p) => c.packs.includes(p.id)) : packs;
  if (packs.length && chosen.reduce((n, p) => n + p.total, 0) < 25) return ctx.toast("الكلمات المفعّلة أقل من ٢٥", "warning");
  if (CODENAMES_ACTIVE.includes(c.phase) && !confirm("خريطة جديدة؟ تضيع الخريطة الحالية.")) return;
  ctx.act("codenamesNew");
}

export function renderCodenames() {
  const card = el("codenamesCard");
  const st = ctx?.getState();
  if (!card || !st || st.game !== "codenames") {
    cardKey = "";
    return;
  }
  renderSettings();
  const c = st.codenames;
  const fresh = notice.check(c, tName(st));
  if (fresh) picked = null;
  const key = JSON.stringify([c.phase, c.turnTeam, c.clue, c.guesses, c.winner, c.spies, c.clueMode, c.timer.running, !!c.timer.remaining, st.teams, picked, c.votes, c.cards.length && c.cards[0].word, ctx.getPeers()?.players]);
  // لا يُعاد الرسم والحكم يكتب التلميح (يضيع ما كتبه والتركيز)
  const typing = document.activeElement?.id === "cnClueWord" && c.phase === "clue";
  if (key !== cardKey && !typing) {
    cardKey = key;
    live = build(card, st);
  }
  updateGrid(st);
  live?.(st);
  if (!tick && c.timer.running) {
    tick = setInterval(() => {
      const now = ctx.getState();
      if (!now || now.game !== "codenames" || !now.codenames.timer.running) {
        clearInterval(tick);
        tick = null;
        return;
      }
      live?.(now);
    }, 250);
  }
}

function scoreboard(st) {
  const c = st.codenames;
  const left = codenamesLeft(c);
  const live = CODENAMES_ACTIVE.includes(c.phase);
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    box.classList.toggle("is-turn", live && c.turnTeam === k);
    box.classList.toggle("is-waiting", live && c.turnTeam !== k);
    box.append($("div", "ds-team-name", tName(st)(k)), $("div", "ds-score", String(left[k])), $("div", "ds-team-meta", c.spies[k] ? `الجاسوس: ${c.spies[k].name}` : "بلا جاسوس"));
    duo.appendChild(box);
  }
  return duo;
}

function clockPill() {
  const pill = withIcon("span", "ds-pill ds-pill--dark", "timer");
  const num = $("span", "", "—");
  pill.appendChild(num);
  return {
    node: pill,
    update(st) {
      const t = st.codenames.timer;
      const ms = t.running ? ctx.remainingMs(t) : t.remaining;
      const secs = Math.max(0, Math.ceil((ms || 0) / 1000));
      num.textContent = t.running ? String(secs) : `${secs} (متوقف)`;
      const urgent = t.running && secs <= 10;
      pill.classList.toggle("ds-pill--coral", urgent);
      pill.classList.toggle("ds-pill--dark", !urgent);
    },
  };
}

/** إدخال التلميح من الحكم: العدد دائماً، والكلمة اختيارية. */
function clueEntry(st) {
  const c = st.codenames;
  const max = Math.max(1, codenamesLeft(c)[c.turnTeam]);
  count = Math.min(Math.max(1, count), max);
  const box = $("div", "ds-stack ds-stack--tight");
  const label = $("label", "ds-label", "كلمة التلميح (اختيارية)");
  label.htmlFor = "cnClueWord";
  const input = $("input", "ds-input");
  input.id = "cnClueWord";
  input.maxLength = 32;
  input.value = clueWord;
  input.placeholder = "كما قالها الجاسوس";
  const err = $("p", "ds-hint");
  input.addEventListener("input", () => {
    clueWord = input.value;
    err.textContent = input.value.trim() ? codenamesClueError(c, input.value) : "";
  });
  const stepBox = $("div");
  const drawStep = () => stepBox.replaceChildren(stepper(count, { min: 1, max, step: 1 }, (v) => {
    count = v;
    drawStep();
  }, "عدد الكلمات"));
  drawStep();
  const send = btn("سجّل التلميح", `ds-btn--team ds-team-${c.turnTeam} ds-btn--block`, () => {
    const w = input.value.trim();
    const e = w ? codenamesClueError(c, w) : "";
    if (e) return ctx.toast(e, "warning");
    ctx.act("codenamesClue", { word: w, count });
    clueWord = "";
    count = 1;
  }, { icon: "megaphone" });
  box.append(label, input, err, $("span", "ds-label", "عدد الكلمات"), stepBox, send);
  return box;
}

function build(card, st) {
  const c = st.codenames;
  const name = tName(st);
  const body = $("div", "ds-stack");
  card.replaceChildren(withIcon("div", "ds-card-title", "lock", " الأسماء السرّية"), scoreboard(st), body);
  const add = (...kids) => body.append(...kids.filter(Boolean));

  if (c.phase === "setup" || !c.cards.length) {
    const list = $("div", "ds-list");
    for (const r of CODENAMES_RULES) list.appendChild($("div", "ds-list-item", r));
    const ready = c.spies.a && c.spies.b;
    add(
      banner("info", "scroll", "القوانين على الشاشة"),
      list,
      $("span", "ds-label", "الجواسيس"),
      spyPicker(st, "a"),
      spyPicker(st, "b"),
      ready ? null : banner("danger", "warning", "عيّن جاسوساً لكل فريق (يدوياً أو بالقرعة)"),
      btn("ابدأ خريطة جديدة", "ds-btn--primary ds-btn--lg ds-btn--block", () => newMap(st), { icon: "play", disabled: !ready }),
    );
    return null;
  }

  if (c.phase === "clue") {
    const spy = c.spies[c.turnTeam];
    const online = new Set(ctx.getPeers()?.players || []);
    const clock = c.timer.total ? clockPill() : null;
    add(
      cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${c.turnTeam}`, "eye", `${spy?.name || "الجاسوس"} يفكّر`), clock?.node),
      spy && !online.has(spy.id) && c.clueMode === "typed" ? banner("danger", "warning", "جوال الجاسوس غير متصل", "بدّله من تبويب الإعدادات، أو سجّل التلميح عنه") : null,
      c.clueMode === "voice"
        ? $("p", "ds-hint", "الجاسوس يقول التلميح بصوت عالٍ، فسجّله هنا:")
        : $("p", "ds-hint", "الجاسوس يكتب التلميح في جواله، ولك أن تسجّله عنه:"),
      clueEntry(st),
      cluster("",
        c.timer.total ? btn(c.timer.running ? "إيقاف الوقت" : "استئناف", "", () => ctx.act(c.timer.running ? "codenamesPause" : "codenamesResume"), { icon: c.timer.running ? "pause" : "play", disabled: !c.timer.running && !c.timer.remaining }) : null,
        btn("تخطَّ دورهم", "", () => ctx.act("codenamesPass"), { icon: "skip" }),
      ),
      wrap,
    );
    return clock ? clock.update : null;
  }

  if (c.phase === "guess") {
    const max = codenamesMaxGuesses(c);
    const voted = Object.keys(c.votes).length;
    const clue = $("span", `ds-clue ds-clue--sm ds-clue--team ds-team-${c.turnTeam}`);
    if (c.clue.word) clue.append($("span", "ds-clue-word", c.clue.word));
    clue.append($("span", "ds-clue-count", String(c.clue.count)));
    add(
      cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${c.turnTeam}`, "users", `${name(c.turnTeam)} يخمّنون`), clue),
      $("p", "ds-text", `كُشفت ${c.guesses} من ${max} · ${voted ? `${voted} ترشيح` : "لا ترشيحات بعد"}`),
      picked != null
        ? btn(`اكشف «${c.cards[picked].word}»`, "ds-btn--success ds-btn--lg ds-btn--block", () => {
          ctx.act("codenamesConfirm", { i: picked, n: c.reveals });
          picked = null;
        }, { icon: "check" })
        : $("p", "ds-hint", "اللاعبون يكشفون من جوالاتهم. للكشف عنهم: اضغط البطاقة ثم «اكشف»."),
      btn("إنهاء دورهم", "", () => ctx.act("codenamesPass"), { icon: "skip" }),
      wrap,
    );
    return null;
  }

  // over
  add(
    banner("success", "trophy", `فاز ${name(c.winner)}!`, c.winReason === "black" ? "الخصم كشف البطاقة السوداء · نقطة للسهرة" : "كشف كل كلماته · نقطة للسهرة"),
    btn("خريطة جديدة", "ds-btn--primary ds-btn--lg ds-btn--block", () => newMap(st), { icon: "undo" }),
    wrap,
  );
  return null;
}
