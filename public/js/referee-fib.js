/* =========================================================================
   الجواب المخادع — لوحة الحكم
     #fibCard        «ماذا أفعل الآن»: المرحلة والمؤقّت والزر الرئيسي
     #fibMonitor     المتابعة: السؤال، وما كتب كل لاعب وما اختار
     #fibSettings    الإعدادات (في تبويب مستقل لأنها كثيرة)
   ========================================================================= */
import { icon } from "./ds.js";
import { FIB_ACTIVE, FIB_LIMITS, FIB_PHASE_LABEL, fibPlayers, fibDoubleOdds } from "/shared/fib.js";
import {
  el, withIcon, banner, pill, btn, timerBlock, paintTimer, chipOf, teamTotals, winnerText, goalText, questionLabel,
} from "./fib-ui.js";

let ctx = null;
let packs = null;
let hideAnswer = false;
let mergeFrom = ""; // الجواب المختار للدمج أثناء المراجعة
let cardTimer = null;
const keys = { card: "", monitor: "", settings: "" };

const PHASE_ICON = { setup: "mask", intro: "bolt", write: "pen", review: "eye", vote: "hand", reveal: "eye", score: "trophy", over: "crown" };

export function initFib(context) {
  ctx = context;
  loadPacks();
  setInterval(tick, 200);
}

function loadPacks() {
  fetch("/api/fib/packs", { cache: "no-store" })
    .then((r) => r.json())
    .then((data) => (packs = data?.packs || []))
    .catch(() => (packs = []))
    .finally(renderFib);
}

const section = (iconName, text) => {
  const box = el("section", "ds-section");
  const head = el("div", "ds-section-head");
  head.appendChild(withIcon("h3", "ds-section-title", iconName, text));
  box.appendChild(head);
  return box;
};
const line = (label, control) => {
  const row = el("div", "ds-cluster ds-cluster--between");
  row.append(el("span", "ds-label", label), control);
  return row;
};
const hint = (iconName, text) => withIcon("p", "ds-hint", iconName, text);
const online = () => new Set(ctx.getPeers()?.players || []);
const activePacks = (f) => (packs || []).filter((p) => !f.packs.length || f.packs.includes(p.id));

/* ------------------------------ «الآن» ------------------------------ */

function nowCard(state) {
  const f = state.fib;
  const players = fibPlayers(state);
  const nodes = [];
  const status = el("div", "ds-now-status");
  const label = f.phase === "setup" || f.phase === "over" ? FIB_PHASE_LABEL[f.phase] : `${questionLabel(f)} — ${FIB_PHASE_LABEL[f.phase]}`;
  status.append(icon(PHASE_ICON[f.phase] || "mask"), el("span", null, label));
  const body = el("div", "ds-now-body");
  const actions = el("div", "ds-now-actions");
  nodes.push(status, body, actions);

  const main = (text, iconName, onClick, disabled = false) =>
    actions.appendChild(btn(text, "ds-btn--primary ds-btn--lg ds-btn--block", onClick, { iconName, disabled }));

  cardTimer = null;
  if (f.timer.total && FIB_ACTIVE.includes(f.phase)) {
    cardTimer = timerBlock();
    body.appendChild(cardTimer);
  }
  if (f.isDouble && FIB_ACTIVE.includes(f.phase)) body.appendChild(pill("coral", "bolt", "نقاط هذا السؤال مضاعفة"));
  if (f.paused) body.appendChild(pill("dark", "pause", "متوقفة مؤقتاً"));

  if (f.phase === "setup") {
    const total = activePacks(f).reduce((n, p) => n + p.total, 0);
    body.appendChild(el("span", null, `${goalText(f)} · ${players.length} لاعب · ${total} سؤال`));
    if (players.length < 2) body.appendChild(el("span", "ds-hint", "تحتاج اللعبة إلى لاعبين اثنين على الأقل."));
    if (packs && !total) body.appendChild(el("span", "ds-hint", "لا توجد أسئلة مفعّلة — راجع الإعدادات."));
    main("ابدأ اللعبة", "play", () => {
      if (state.screen?.lobby !== false) ctx.act("screen", { lobby: false }); // التلفاز يترك رموز الدخول
      ctx.act("fibStart");
    }, players.length < 2 || !total);
  } else if (f.phase === "write") {
    const done = players.filter((p) => f.writes[p.id]).length;
    body.appendChild(el("span", null, `قدّم جوابه ${done} من ${players.length}`));
    main(f.review ? "أنهِ الكتابة وراجع" : "أنهِ الكتابة الآن", "check", () => ctx.act("fibAdvance"));
  } else if (f.phase === "review") {
    body.appendChild(el("span", null, "ادمج المتشابه من تبويب «المتابعة» ثم ابدأ الاختيار."));
    main("ابدأ الاختيار", "hand", () => ctx.act("fibAdvance"));
  } else if (f.phase === "vote") {
    const done = players.filter((p) => f.votes[p.id]).length;
    body.appendChild(el("span", null, `اختار ${done} من ${players.length}`));
    main("أنهِ الاختيار واكشف", "eye", () => ctx.act("fibAdvance"));
  } else if (f.phase === "intro") main("اعرض السؤال", "play", () => ctx.act("fibAdvance"));
  else if (f.phase === "reveal") main("اعرض الترتيب", "trophy", () => ctx.act("fibAdvance"));
  else if (f.phase === "score") {
    if (f.winners.length) body.appendChild(el("span", null, winnerText(state)));
    else if (f.extra) body.appendChild(el("span", null, "تعادل — القادم سؤال إضافي للحسم."));
    main(f.winners.length ? "أعلن النتيجة" : "السؤال التالي", f.winners.length ? "crown" : "skip", () => ctx.act("fibAdvance"));
  } else if (f.phase === "over") {
    body.appendChild(el("span", null, winnerText(state)));
    main("لعبة جديدة", "undo", () => ctx.act("fibReset"));
    actions.appendChild(btn("العودة للألعاب", "ds-btn--block", () => ctx.goHome(), { iconName: "arrow" }));
  }

  if (FIB_ACTIVE.includes(f.phase)) {
    const row = el("div", "ds-cluster ds-cluster--center ds-cluster--tight");
    row.appendChild(
      f.paused
        ? btn("استئناف", "ds-btn--sm", () => ctx.act("fibResume"), { iconName: "play" })
        : btn("إيقاف مؤقت", "ds-btn--sm", () => ctx.act("fibPause"), { iconName: "pause" }),
    );
    if (f.phase === "intro" || f.phase === "write") {
      row.appendChild(
        btn("سؤال آخر", "ds-btn--sm", () => {
          ctx.act("fibSwapQuestion");
          ctx.toast("بُدّل السؤال", "swap");
        }, { iconName: "swap" }),
      );
    }
    row.appendChild(
      btn("إنهاء اللعبة", "ds-btn--sm ds-btn--danger", () => {
        if (confirm("إنهاء اللعبة الآن وإعلان النتيجة؟")) ctx.act("fibEnd");
      }, { iconName: "close" }),
    );
    actions.appendChild(row);
  }
  return nodes;
}

/* ----------------------------- المتابعة ----------------------------- */

function questionSection(state) {
  const f = state.fib;
  const q = f.question;
  const box = section("question", "السؤال (لك وحدك)");
  if (!q || f.phase === "setup") {
    box.appendChild(hint("info", "يظهر هنا السؤال وجوابه بعد البدء."));
    return box;
  }
  box.appendChild(el("p", "ds-text", q.text));
  box.appendChild(hideAnswer ? banner("info", "hush", "الجواب مخفي", null, true) : banner("success", "check", q.answer, "الجواب الصحيح", true));
  box.appendChild(
    btn(hideAnswer ? "أظهر الجواب" : "أخفِ الجواب", "ds-btn--sm", () => {
      hideAnswer = !hideAnswer;
      renderFib();
    }, { iconName: hideAnswer ? "eye" : "hush" }),
  );
  return box;
}

function reviewSection(state) {
  const f = state.fib;
  const box = section("swap", "مراجعة الأجوبة");
  if (!f.options.some((o) => o.id === mergeFrom && o.kind === "player")) mergeFrom = "";
  box.appendChild(hint("info", mergeFrom ? "الآن اضغط الجواب الذي يحمل المعنى نفسه." : "اضغط «ادمج» على جواب لاعب يشبه غيره أو يطابق الصحيح بصيغة أخرى."));
  const list = el("div", "ds-list");
  for (const o of f.options) {
    const row = el("div", "ds-list-item");
    const text = el("div", "ds-stack ds-stack--tight");
    text.appendChild(el("span", "ds-text", o.text));
    const who = el("div", "ds-cluster ds-cluster--tight");
    if (o.kind === "right") who.appendChild(pill("mint", "check", "الصحيح"));
    else if (o.kind === "trap") who.appendChild(pill("dark", "mask", "من اللعبة"));
    else who.append(...o.authors.map((id) => chipOf(state, id)));
    text.appendChild(who);
    row.appendChild(text);
    if (!mergeFrom && o.kind === "player") {
      row.appendChild(
        btn("ادمج", "ds-btn--sm", () => {
          mergeFrom = o.id;
          renderFib();
        }, { iconName: "swap" }),
      );
    } else if (mergeFrom === o.id) {
      row.appendChild(
        btn("تراجع", "ds-btn--sm", () => {
          mergeFrom = "";
          renderFib();
        }, { iconName: "undo", pressed: true }),
      );
    } else if (mergeFrom && o.kind !== "trap") {
      row.appendChild(
        btn(o.kind === "right" ? "هذا هو الصحيح" : "ادمج هنا", "ds-btn--sm ds-btn--primary", () => {
          ctx.act("fibMerge", { from: mergeFrom, to: o.id });
          mergeFrom = "";
        }, { iconName: "check" }),
      );
    }
    list.appendChild(row);
  }
  box.appendChild(list);
  return box;
}

function playersSection(state) {
  const f = state.fib;
  const present = online();
  const box = section("users", "اللاعبون");
  const players = fibPlayers(state);
  if (!players.length) box.appendChild(hint("info", "لم ينضم أحد بعد — الرموز في تبويب «الفرق»."));
  if (f.mode === "teams") {
    box.appendChild(teamTotals(state, false));
    const a = players.filter((p) => p.team === "a").length;
    const b = players.length - a;
    if (a !== b) box.appendChild(banner("danger", "warning", "الفريقان غير متساويين", `${state.teams.a.name}: ${a} · ${state.teams.b.name}: ${b}`, true));
  }
  const list = el("div", "ds-list");
  for (const p of [...players].sort((x, y) => (f.scores[y.id] || 0) - (f.scores[x.id] || 0))) {
    const row = el("div", "ds-list-item");
    const text = el("div", "ds-stack ds-stack--tight");
    const head = el("div", "ds-cluster ds-cluster--tight");
    head.appendChild(chipOf(state, p.id, { state: present.has(p.id) ? null : "offline" }));
    head.appendChild(pill("sun", "star", String(f.scores[p.id] || 0)));
    if (f.gains[p.id] && (f.phase === "reveal" || f.phase === "score")) {
      const gain = pill("mint", "", `+${f.gains[p.id]}`);
      gain.dir = "ltr";
      head.appendChild(gain);
    }
    text.appendChild(head);
    if (f.phase === "write" || f.phase === "review") {
      const w = f.writes[p.id];
      if (w) text.appendChild(el("span", "ds-text", `كتب: «${w.text}»`));
      else text.appendChild(el("span", "ds-hint", f.found[p.id] ? "عرف الجواب الصحيح — يكتب غيره" : f.phase === "write" ? "لم يقدّم بعد" : "بلا جواب"));
      if (w && f.found[p.id]) text.appendChild(el("span", "ds-hint", "وعرف الجواب الصحيح"));
    }
    const pick = f.options.find((o) => o.id === f.votes[p.id]);
    if (f.phase === "vote" || f.phase === "reveal" || f.phase === "score") {
      if (!pick) text.appendChild(el("span", "ds-hint", f.phase === "vote" ? "لم يختر بعد" : "لم يختر"));
      else text.appendChild(el("span", "ds-text", `اختار: «${pick.text}»${pick.kind === "right" ? " (الصحيح)" : pick.authors.includes(p.id) ? " (جوابه)" : ""}`));
    }
    row.appendChild(text);
    if (f.phase === "vote" && pick) {
      row.appendChild(
        btn("إلغاء", "ds-btn--sm", () => {
          ctx.act("fibUnvote", { playerId: p.id });
          ctx.toast(`يمكن لـ${p.name} الاختيار من جديد`, "undo");
        }, { iconName: "undo" }),
      );
    }
    list.appendChild(row);
  }
  box.appendChild(list);
  return box;
}

function monitor(state) {
  const f = state.fib;
  const parts = [questionSection(state)];
  if (f.phase === "review") parts.push(reviewSection(state));
  parts.push(playersSection(state));
  return parts;
}

/* ----------------------------- الإعدادات ----------------------------- */

function stepper(f, key, step, format = String) {
  const [min, max] = FIB_LIMITS[key];
  const box = el("div", "ds-stepper");
  const side = (iconName, label, next) => {
    const b = btn("", "ds-btn--icon ds-btn--sm", () => ctx.act("fibSettings", { [key]: next }), { iconName, disabled: next === f[key] });
    b.setAttribute("aria-label", label);
    return b;
  };
  const value = el("span", "ds-stepper-value", format(f[key]));
  value.dir = "auto";
  box.append(side("minus", "أقل", Math.max(min, f[key] - step)), value, side("plus", "أكثر", Math.min(max, f[key] + step)));
  return box;
}

function seg(options, current, onPick, disabled = false) {
  const box = el("div", "ds-seg");
  for (const [value, label, iconName] of options) {
    const b = btn(label, "", () => onPick(value), { iconName, pressed: current === value, disabled });
    b.className = "";
    box.appendChild(b);
  }
  return box;
}

function toggle(label, checked, onChange) {
  const input = el("input", "ds-switch");
  input.type = "checkbox";
  input.checked = checked;
  input.setAttribute("aria-label", label);
  input.addEventListener("change", () => onChange(input.checked));
  return input;
}

function settings(state) {
  const f = state.fib;
  const active = FIB_ACTIVE.includes(f.phase);
  const set = (patch) => ctx.act("fibSettings", patch);

  const play = section("target", "طريقة اللعب والفوز");
  play.appendChild(seg([["ffa", "الكل ضد الكل", "user"], ["teams", "فرق", "users"]], f.mode, (mode) => set({ mode }), active));
  if (active) play.appendChild(hint("lock", "طريقة اللعب لا تتغيّر أثناء لعبة جارية."));
  else if (f.mode === "teams") play.appendChild(hint("info", "الزميل لا يكسب من زميله، ونقاط الفريق مجموع نقاط أعضائه."));
  play.appendChild(seg([["points", "الوصول إلى نقاط", "trophy"], ["rounds", "عدد أسئلة", "hash"]], f.winMode, (winMode) => set({ winMode })));
  play.appendChild(f.winMode === "points" ? line("النقاط المطلوبة", stepper(f, "target", 1)) : line("عدد الأسئلة", stepper(f, "rounds", 1)));

  const times = section("timer", "مدد الأدوار (ثوانٍ)");
  times.append(
    line("كتابة الجواب", stepper(f, "writeSecs", 10)),
    line("اختيار الجواب", stepper(f, "voteSecs", 5)),
    line("شاشة الكشف", stepper(f, "revealSecs", 5)),
    line("شاشة الترتيب", stepper(f, "scoreSecs", 5)),
  );

  const dbl = section("bolt", "السؤال المضاعف");
  dbl.append(
    line("احتمال ظهوره", stepper(f, "doubleChance", 5, (v) => `${v}%`)),
    line("أقصى عدد في اللعبة", stepper(f, "doubleMax", 1)),
  );
  const off = !f.doubleChance || !f.doubleMax;
  dbl.appendChild(hint("info", off ? "لن يظهر سؤال مضاعف." : "من الأسئلة الصعبة فقط، ويرتفع احتماله إلى 50% في الدور الأخير."));
  if (active && !off) dbl.appendChild(hint("hash", `ظهر ${f.doublesUsed} · احتمال أن يكون القادم مضاعفاً ${Math.round(fibDoubleOdds(state) * 100)}%`));

  const review = section("eye", "مراجعة الأجوبة");
  review.append(
    line("أراجع الأجوبة قبل الاختيار", toggle("مراجعة الأجوبة قبل الاختيار", f.review, (v) => set({ review: v }))),
    hint("info", "تتوقف اللعبة بعد الكتابة لتدمج الأجوبة المتشابهة في المعنى."),
  );

  const lib = section("scroll", "مجموعات الأسئلة");
  const list = el("div", "ds-list");
  for (const p of packs || []) {
    const row = el("label", "ds-list-item");
    const on = !f.packs.length || f.packs.includes(p.id);
    const input = toggle(p.name, on, (v) => {
      const base = new Set(f.packs.length ? f.packs : packs.map((x) => x.id));
      if (v) base.add(p.id);
      else base.delete(p.id);
      if (!base.size) {
        input.checked = true;
        return ctx.toast("لا بد من مجموعة واحدة على الأقل", "warning");
      }
      set({ packs: base.size >= packs.length ? [] : [...base] });
    });
    row.append(input, withIcon("span", "ds-text", p.icon || "mask", p.name), el("span", "ds-hint", `${p.total} سؤال · ${p.hard} صعب`));
    list.appendChild(row);
  }
  lib.appendChild(list);
  if (packs && !packs.length) lib.appendChild(hint("warning", "لا توجد مجموعات بعد."));
  const links = el("div", "ds-cluster");
  const manage = withIcon("a", "ds-btn", "pen", "إدارة الأسئلة");
  manage.href = `/fib-questions?from=referee${location.search.replace("?", "&")}`;
  links.append(
    manage,
    btn("لعبة جديدة", "ds-btn--danger", () => {
      if (confirm("بدء لعبة «الجواب المخادع» من جديد؟ تُصفَّر النقاط.")) {
        ctx.act("fibReset");
        ctx.toast("لعبة جديدة — الإعدادات محفوظة", "undo");
      }
    }, { iconName: "undo" }),
  );
  lib.appendChild(links);

  return [play, times, dbl, review, lib];
}

/* ------------------------------- الرسم ------------------------------- */

function tick() {
  const state = ctx?.getState?.();
  if (state?.game === "fib" && cardTimer) paintTimer(cardTimer, state.fib, ctx.remainingMs);
}

/** يعيد البناء فقط حين يتغيّر ما يعرضه الجزء، كي لا تضيع ضغطة زر. */
function paint(name, id, key, build) {
  const host = document.getElementById(id);
  if (!host) return;
  if (keys[name] === key && host.childElementCount) return;
  keys[name] = key;
  host.replaceChildren(...build());
}

export function renderFib() {
  const state = ctx?.getState?.();
  if (!state?.fib || state.game !== "fib") return;
  const f = state.fib;
  const people = [fibPlayers(state).map((p) => [p.id, p.name, p.team]), state.teams.a.name, state.teams.b.name];
  const packKey = packs?.map((p) => [p.id, p.total, p.hard]);
  paint("card", "fibCard", JSON.stringify([f.phase, f.n, f.paused, f.isDouble, f.timer.total, f.writes, f.votes, f.winners, f.extra, f.review, f.winMode, f.target, f.rounds, f.packs, people, packKey]), () => nowCard(state));
  paint("monitor", "fibMonitor", JSON.stringify([f, people, [...online()].sort(), hideAnswer, mergeFrom]), () => monitor(state));
  paint("settings", "fibSettings", JSON.stringify([f.mode, f.winMode, f.target, f.rounds, f.writeSecs, f.voteSecs, f.revealSecs, f.scoreSecs, f.doubleChance, f.doubleMax, f.doublesUsed, f.review, f.packs, FIB_ACTIVE.includes(f.phase), f.n, packKey]), () => settings(state));
  tick();
}
