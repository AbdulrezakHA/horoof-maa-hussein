/* =========================================================================
   الجواب المخادع — جوال اللاعب
   ========================================================================= */
import { layoutOptions, rankBoard, replay } from "./ds.js";
import { FIB_ANSWER_MAX, fibNormalize } from "/shared/fib.js";
import { pauseText, readinessIssue } from "./role-ready.js";
import { fitWhileTyping, keepTyping } from "./draw-view.js";
import {
  el, withIcon, banner, pill, btn, questionPanel, timerBlock, paintTimer, chipOf,
  rankEntries, teamTotals, winnerText, goalText, questionLabel,
} from "./fib-ui.js";

let phone = null;
let view = null; // { key, node, timer }
let draft = ""; // ما يكتبه اللاعب (يبقى إن أُعيد بناء الشاشة)
let draftFor = ""; // السؤال الذي كُتب له
let lastRejected = "";
let lastSec = -1;
let ticking = null;
let resetTyping;

export function initFibPhone(context) {
  phone = context;
}

const myId = () => (typeof phone.me === "string" ? phone.me : phone.me?.id || "");

function send(message) {
  phone.sendRaw(message);
  phone.sfx?.play("click");
}

const wait = (iconName, heading, sub) => banner("info", iconName, heading, sub);

function writeView(state, box) {
  const f = state.fib;
  if (f.myText) {
    box.appendChild(banner("info", "check", `وصل جوابك: «${f.myText}»`, f.grace ? "انتهى الجميع — لا تعديل الآن." : "يمكنك تعديله ما دام الوقت جارياً ولم ينتهِ الجميع."));
    box.appendChild(
      btn("تعديل الجواب", "ds-btn--block", () => {
        draft = f.myText;
        send({ t: "fibUnsubmit", n: f.n });
      }, { iconName: "pen", disabled: !!f.grace || f.paused }),
    );
    return;
  }
  if (f.grace) {
    box.appendChild(wait("timer", "انتهى الجميع", "لم يُقدَّم جوابك — ستختار في الدور التالي."));
    return;
  }
  const rejected = f.myRejected;
  const hint = rejected && banner("success", "star", "هذا هو الجواب الصحيح!", "تذكّره لتختاره بعد قليل. الآن اكتب جواباً مزيفاً غيره.", true);
  if (hint) box.appendChild(hint);
  const input = el("input", "ds-input");
  input.type = "text";
  input.maxLength = FIB_ANSWER_MAX;
  input.placeholder = "اكتب جواباً يخدعهم";
  input.setAttribute("aria-label", "جوابك المزيف");
  input.enterKeyHint = "send";
  input.value = draft;
  input.disabled = f.paused;
  const submit = () => {
    const value = input.value.trim();
    if (!fibNormalize(value)) return replay(input, "ds-shake");
    // الجواب الصحيح نفسه مرة أخرى: لا يُقبل
    if (rejected && fibNormalize(value) === fibNormalize(rejected)) return replay(input, "ds-shake");
    send({ t: "fibSubmit", text: value, n: f.n });
  };
  const updateDraft = () => {
    draft = input.value;
    if (!hint) return;
    const same = fibNormalize(draft) === fibNormalize(rejected);
    input.classList.toggle("is-warn", same);
    hint.hidden = !same;
  };
  input.addEventListener("input", updateDraft);
  updateDraft();
  const form = el("form", "ds-stack ds-stack--tight");
  const sendButton = btn("قدّم الجواب", "ds-btn--primary", submit, { iconName: "check", disabled: f.paused });
  keepTyping(input, sendButton);
  form.onsubmit = e => {
    e.preventDefault();
    if (!sendButton.disabled) submit();
  };
  form.append(input, sendButton);
  box.appendChild(form);
  box.appendChild(withIcon("p", "ds-hint", "info", "لا يُحتسب جوابك إن لم تضغط «قدّم» قبل انتهاء الوقت."));
}

function voteView(state, box) {
  const f = state.fib;
  const list = el("div", "ds-options ds-options--list");
  f.options.forEach((o, i) => {
    const b = el("button", "ds-option");
    b.type = "button";
    b.style.setProperty("--i", i);
    b.setAttribute("aria-pressed", String(f.myVote === o.id));
    b.disabled = !!f.myVote || f.paused;
    b.appendChild(el("span", "ds-option-text", o.text));
    b.addEventListener("click", () => send({ t: "fibVote", optionId: o.id, n: f.n }));
    list.appendChild(b);
  });
  layoutOptions(list);
  const submitted = state.session?.mode === "host" ? "تم تثبيت اختيارك." : "اختيارك ثابت — إن أردت تغييره اطلب من الحكم إلغاءه.";
  box.appendChild(withIcon("p", "ds-hint", f.myVote ? "lock" : "hand", f.myVote ? submitted : "اختر الجواب الذي تظنه صحيحاً."));
  box.appendChild(list);
}

function revealView(state, box) {
  const f = state.fib;
  const me = myId();
  const picked = f.options.find((o) => o.id === f.votes?.[me]);
  const right = f.options.find((o) => o.kind === "right");
  if (!picked) box.appendChild(banner("info", "timer", "لم تختر هذه المرة", `الصحيح: ${right?.text || ""}`));
  else if (picked.kind === "right") box.appendChild(banner("success", "check", "أصبت الجواب الصحيح!", right.text));
  else {
    const who = picked.authors.includes(me)
      ? "اخترت جوابك أنت — بلا نقاط."
      : picked.kind === "trap"
        ? "خدعتك اللعبة نفسها."
        : `خدعك: ${picked.authors.map((id) => state.players?.[id]?.name || "لاعب").join(" و")}`;
    box.appendChild(banner("danger", "mask", who, `الصحيح: ${right?.text || ""}`));
  }
  const mine = f.options.find((o) => o.kind === "player" && o.authors.includes(me));
  if (mine) {
    const fooled = Object.keys(f.votes || {}).filter((id) => f.votes[id] === mine.id && !mine.authors.includes(id) && state.players?.[id]);
    const card = el("div", "ds-card ds-card--sm ds-stack ds-stack--tight");
    card.appendChild(el("div", "ds-card-title", `جوابك: «${mine.text}»`));
    if (fooled.length) {
      const chips = el("div", "ds-cluster ds-cluster--tight");
      chips.append(...fooled.map((id) => chipOf(state, id)));
      card.append(el("span", "ds-hint", "اختاره:"), chips);
    } else card.appendChild(el("span", "ds-hint", "لم يخدع أحداً هذه المرة."));
    box.appendChild(card);
  }
  const gain = f.gains?.[me] || 0;
  box.appendChild(pill(gain ? "mint" : "dark", "star", gain ? `+${gain} في هذا السؤال` : "بلا نقاط في هذا السؤال", true));
}

function rankView(state, box) {
  const f = state.fib;
  if (f.phase === "over") {
    box.append(el("h2", "ds-title ds-title--sm", winnerText(state)));
  } else if (f.extra) box.appendChild(banner("danger", "bolt", "تعادل! سؤال إضافي للحسم"));
  if (f.mode === "teams") box.appendChild(teamTotals(state, false));
  const list = el("ol", "ds-rank ds-rank--sm");
  box.appendChild(list);
  rankBoard(list, rankEntries(state), { meId: myId(), delay: 600 });
}

function keyOf(state) {
  const f = state.fib;
  const me = myId();
  return JSON.stringify([
    f.phase, f.n, f.question?.text, f.paused, !!f.grace, f.myText, f.myRejected, f.myVote,
    f.phase === "vote" ? f.options.map((o) => o.text) : 0,
    f.phase === "setup" ? [f.winMode, f.target, f.rounds] : 0,
    state.players?.[me]?.team, state.session?.readiness,
  ]);
}

function build(state) {
  const f = state.fib;
  const node = el("div", "ds-stack");
  const next = { key: keyOf(state), node, timer: null };
  const head = () => {
    const row = el("div", "ds-cluster ds-cluster--center ds-cluster--tight");
    row.appendChild(pill("sky", "hash", questionLabel(f)));
    if (f.isDouble) row.appendChild(pill("sun", "bolt", "مضاعف"));
    if (f.paused) row.appendChild(pill("coral", "pause", "متوقفة"));
    node.appendChild(row);
  };
  const timer = () => {
    next.timer = timerBlock();
    node.appendChild(next.timer);
  };

  const r = state.session?.readiness;
  if (r) {
    node.appendChild(f.paused ? wait("pause", pauseText(state)) : wait("mask", "الجواب المخادع", `${goalText(f)} · اكتب جواباً مخادعاً ثم اختر الجواب الصحيح`));
    const issue = readinessIssue(state);
    if (issue) node.appendChild(wait(r.issue ? "warning" : "users", issue));
    else if (r.waiting.includes(myId())) node.appendChild(btn(f.paused ? "مستعد للاستئناف" : "مستعد", "ds-btn--primary ds-btn--lg ds-btn--block", () => send({ t: "playerReady", game: "fib", n: f.n, phase: f.phase }), { iconName: "play" }));
    else node.appendChild(wait("timer", "بانتظار استعداد بقية اللاعبين"));
  } else if (f.participants && !f.participants.includes(myId())) node.appendChild(wait("tv", "تابع المباراة على التلفاز"));
  else if (f.phase === "setup") node.appendChild(wait("mask", "الجواب المخادع", `${goalText(f)}. بانتظار الحكم…`));
  else if (f.phase === "intro") {
    const box = el("div", "ds-center");
    box.append(el("span", "ds-x2 ds-x2--lg", "×2"), el("h2", "ds-title ds-title--sm", "سؤال مضاعف!"));
    node.appendChild(box);
    timer();
  } else if (f.phase === "write") {
    head();
    timer();
    node.appendChild(questionPanel(f, true));
    writeView(state, node);
  } else if (f.phase === "review") {
    head();
    node.append(questionPanel(f, true), wait("eye", "الحكم يراجع الأجوبة", "لحظات ويبدأ الاختيار."));
  } else if (f.phase === "vote") {
    head();
    timer();
    node.appendChild(questionPanel(f, true));
    voteView(state, node);
  } else if (f.phase === "reveal") {
    head();
    timer();
    node.appendChild(questionPanel(f, true));
    revealView(state, node);
  } else {
    if (f.phase === "score") timer();
    rankView(state, node);
  }

  return next;
}

function tick() {
  const state = phone?.getState?.();
  if (state?.game !== "fib" || !view?.timer || view.node.closest("[hidden]")) {
    clearInterval(ticking);
    ticking = null;
    return;
  }
  const secs = paintTimer(view.timer, state.fib, phone.remainingMs);
  if (secs !== lastSec) {
    lastSec = secs;
    const f = state.fib;
    const pending = (f.phase === "write" && !f.myText) || (f.phase === "vote" && !f.myVote);
    if (pending && f.timer.running && secs > 0 && secs <= 5) {
      phone.sfx?.play("tickUrgent");
      phone.sfx?.vibrate(30);
    }
  }
}

export function renderFibPhone(state) {
  const host = document.getElementById("fibPhone");
  if (!host || !state?.fib) return;
  resetTyping ||= fitWhileTyping(host, ".ds-cluster--timer");
  const f = state.fib;
  const question = `${f.n}:${f.question?.text || ""}`;
  if (f.phase !== "write") {
    draftFor = draft = lastRejected = "";
  } else if (!f.paused && draftFor !== question) {
    draftFor = question;
    draft = f.myRejected || "";
    lastRejected = "";
  }
  // لا تنسب ردّاً قديماً إلى مسودة أحدث، حتى عند وصول حالة من لاعب آخر.
  if (!f.paused) {
    if (f.myRejected && f.myRejected !== lastRejected) phone.sfx?.play("correct");
    lastRejected = f.myRejected;
  }
  if (!view || view.key !== keyOf(state) || !host.contains(view.node)) {
    const typing = document.activeElement?.matches?.("#fibPhone input");
    resetTyping();
    view = build(state);
    host.replaceChildren(view.node);
    if (typing) host.querySelector("input")?.focus();
  }
  tick();
  if (view.timer) ticking ||= setInterval(tick, 200);
}
