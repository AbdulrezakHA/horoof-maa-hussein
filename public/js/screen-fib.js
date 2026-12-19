/* =========================================================================
   الجواب المخادع — شاشة التلفاز
   الجواب الصحيح وأصحاب الأجوبة لا يصلون لهذه الشاشة قبل الكشف (الخادم يحجبهم).
   ========================================================================= */
import { layoutOptions, fitInside, rankBoard } from "./ds.js";
import { fibPlayers } from "/shared/fib.js";
import { pauseText, readinessIssue } from "./role-ready.js";
import {
  el, withIcon, banner, pill, icon, questionPanel, timerBlock, paintTimer, chipOf,
  rankEntries, teamTotals, winnerText, goalText, questionLabel,
} from "./fib-ui.js";

let ctx = null;
let host = null;
let view = null; // { key, fit, timer, live }
let lastPhase = null;
let ticking = null;
let lastSec = -1;

export function initFibScreen(context) {
  ctx = context;
}

const title = (name, text, small = false) => withIcon("h1", `ds-title${small ? " ds-title--sm" : ""}`, name, text);
const text = (value) => el("p", "ds-text ds-text--dim", value);
const row = (...kids) => {
  const r = el("div", "ds-cluster ds-cluster--center");
  r.append(...kids);
  return r;
};

/** رقاقة لكل لاعب: من أنهى ومن بقي. */
function progress(state, done, doneWord) {
  const box = el("div", "ds-stack ds-stack--tight");
  const players = fibPlayers(state);
  const chips = row(...players.map((p) => chipOf(state, p.id, { state: done.includes(p.id) ? "done" : "waiting", small: false })));
  box.append(row(pill("sun", "users", `${doneWord} ${players.filter((p) => done.includes(p.id)).length} من ${players.length}`, true)), chips);
  return box;
}

function header(state) {
  const f = state.fib;
  const bits = [pill("sky", "hash", questionLabel(f), true)];
  if (f.isDouble) bits.push(pill("sun", "bolt", "نقاط مضاعفة", true));
  if (f.paused) bits.push(pill("coral", "pause", "متوقفة مؤقتاً", true));
  return row(...bits);
}

function optionCards(state, reveal) {
  const f = state.fib;
  const box = el("div", "ds-options");
  f.options.forEach((o, i) => {
    const slot = el("div", "ds-option-slot");
    const card = el("div", "ds-option");
    card.style.setProperty("--i", i);
    const voters = el("div", "ds-option-voters");
    card.appendChild(el("span", "ds-option-text", o.text));
    if (reveal) {
      card.classList.add(o.kind === "right" ? "is-right" : o.kind === "trap" ? "is-trap" : "is-fake");
      const by = el("span", "ds-option-by");
      if (o.kind === "right") by.appendChild(pill("", "check", "الجواب الصحيح"));
      else if (o.kind === "trap") by.appendChild(pill("", "mask", "من اللعبة"));
      else by.append(...o.authors.map((id) => chipOf(state, id)));
      card.appendChild(by);
      const picked = Object.keys(f.votes).filter((id) => f.votes[id] === o.id && state.players?.[id]);
      picked.forEach((id, k) => {
        const chip = chipOf(state, id);
        chip.style.setProperty("--i", k + 4);
        voters.appendChild(chip);
      });
      // نقاط الجواب لكل كاتب من كتّابه
      const gain = o.kind === "player" ? Math.max(0, ...o.authors.map((a) => authorGain(state, o, a))) : 0;
      if (gain) {
        const points = pill("sun", "", `+${gain}`);
        points.classList.add("ds-option-points");
        points.dir = "ltr";
        card.appendChild(points);
      }
    }
    slot.append(card, voters);
    box.appendChild(slot);
  });
  layoutOptions(box);
  return box;
}

function authorGain(state, option, author) {
  const f = state.fib;
  const fooled = Object.keys(f.votes).filter((v) => {
    if (f.votes[v] !== option.id || option.authors.includes(v) || !state.players?.[v]) return false;
    return !(f.mode === "teams" && state.players[v].team === state.players[author]?.team);
  });
  return fooled.length * (f.isDouble ? 2 : 1);
}

function rules() {
  const grid = el("div", "ds-rules");
  for (const [name, value] of [
    ["pen", "اكتب جواباً مزيفاً يخدعهم"],
    ["target", "ثم اختر الجواب الصحيح"],
    ["trophy", "نقطة للصحيح ونقطة عن كل مخدوع"],
  ]) {
    const card = el("div", "ds-rule");
    const art = el("span", "ds-rule-icon");
    art.appendChild(icon(name));
    card.append(art, el("span", "ds-rule-text", value));
    grid.appendChild(card);
  }
  return grid;
}

/** ما يتغيّر بتغيّره بناء الشاشة من جديد (وإلا حُدّثت الأجزاء الحيّة وحدها كي لا تتكرّر الحركات). */
function keyOf(state) {
  const f = state.fib;
  return JSON.stringify([f.phase, f.n, f.question?.text, f.paused, f.isDouble, f.phase === "vote" || f.phase === "reveal" ? f.options.map((o) => o.text) : 0, state.session?.readiness, state.session?.pausePending]);
}

function build(state) {
  const f = state.fib;
  const fit = el("div", "ds-fit");
  const next = { key: keyOf(state), fit, timer: null, live: null };
  const addTimer = () => {
    next.timer = timerBlock();
    next.timer.querySelector(".ds-pill").classList.add("ds-pill--lg");
    fit.appendChild(next.timer);
  };
  const addLive = (render) => {
    const slot = el("div", "ds-stack");
    fit.appendChild(slot);
    next.live = (s) => {
      const node = render(s);
      if (slot.dataset.sig === node.textContent + node.querySelectorAll(".is-done").length) return;
      slot.dataset.sig = node.textContent + node.querySelectorAll(".is-done").length;
      slot.replaceChildren(node);
    };
  };

  const ready = state.session?.readiness;
  if (ready) {
    fit.append(title("mask", "الجواب المخادع"));
    if (!f.paused) fit.append(rules(), text(goalText(f)));
    else fit.append(text(pauseText(state)));
    const issue = readinessIssue(state);
    if (issue) fit.append(text(issue));
    else fit.append(text("اضغطوا «مستعد» على الجوال"), row(...ready.waiting.map(id => chipOf(state, id))));
  } else if (f.phase === "setup") {
    fit.append(title("mask", "الجواب المخادع"), rules());
    addLive((s) => {
      const box = el("div", "ds-stack ds-stack--tight");
      const players = fibPlayers(s);
      box.append(text(`${goalText(s.fib)} — الحكم يبدأ من جواله`), row(...players.map((p) => chipOf(s, p.id))));
      if (!players.length) box.appendChild(text("بانتظار انضمام اللاعبين…"));
      return box;
    });
  } else if (f.phase === "intro") {
    const x2 = el("span", "ds-x2 ds-x2--lg", "×2");
    fit.append(x2, el("h1", "ds-winner ds-pop-in", "سؤال مضاعف!"), text("سؤال صعب… وكل نقاطه مضاعفة"));
    addTimer();
  } else if (f.phase === "write") {
    fit.appendChild(header(state));
    addTimer();
    fit.append(questionPanel(f), title("pen", "اكتبوا جواباً يخدعهم", true));
    addLive((s) => progress(s, s.fib.submitted || Object.keys(s.fib.writes), "كتب"));
  } else if (f.phase === "review") {
    fit.append(header(state), questionPanel(f), banner("info", "eye", "الحكم يراجع الأجوبة", "لحظات ويبدأ الاختيار"));
  } else if (f.phase === "vote") {
    fit.appendChild(header(state));
    addTimer();
    fit.append(questionPanel(f), optionCards(state, false));
    addLive((s) => progress(s, s.fib.voted || Object.keys(s.fib.votes), "اختار"));
  } else if (f.phase === "reveal") {
    fit.appendChild(header(state));
    addTimer();
    fit.append(questionPanel(f), optionCards(state, true));
  } else if (f.phase === "score" || f.phase === "over") {
    const over = f.phase === "over";
    if (over) {
      const cup = icon("trophy", "ds-trophy ds-float");
      fit.append(cup, el("h1", "ds-winner ds-pop-in", winnerText(state)));
    } else {
      fit.appendChild(title("trophy", "الترتيب", true));
      addTimer();
    }
    if (f.mode === "teams") fit.appendChild(teamTotals(state));
    const list = el("ol", "ds-rank");
    list.style.width = "80%";
    fit.appendChild(list);
    const entries = rankEntries(state);
    // في شاشة النهاية يضيق المكان بالكأس: أول ثمانية تكفي
    if (over) entries.sort((a, b) => b.score - a.score).splice(8);
    rankBoard(list, entries);
    if (!over && f.extra) fit.appendChild(banner("danger", "bolt", "تعادل! سؤال إضافي للحسم"));
    else if (!over && f.winners.length) fit.appendChild(row(pill("sun", "crown", winnerText(state), true)));
  }

  if (state.session?.pausePending) fit.append(text("تتوقف المباراة بعد هذه المرحلة"));
  view?.fit.dsFit?.disconnect();
  host.replaceChildren(fit);
  fitInside(fit);
  return next;
}

function sounds(state) {
  const f = state.fib;
  if (f.phase === lastPhase) return;
  const first = lastPhase === null;
  lastPhase = f.phase;
  if (first) return;
  const name = { intro: "celebrate", write: "open", vote: "reveal", reveal: "correct", score: "point", over: "gameWin" }[f.phase];
  if (name) ctx?.sfx?.play(name);
  if (f.phase === "over") ctx?.confetti?.();
}

function tick() {
  const state = ctx?.getState?.();
  if (state?.game !== "fib" || !view?.timer) {
    clearInterval(ticking);
    ticking = null;
    return;
  }
  const secs = paintTimer(view.timer, state.fib, ctx.remainingMs);
  if (secs !== lastSec) {
    lastSec = secs;
    if (["write", "vote"].includes(state.fib.phase) && state.fib.timer.running && secs > 0 && secs <= 5) ctx.sfx.play("tickUrgent");
  }
}

export function renderFibScreen(state) {
  host = document.getElementById("fibScreen");
  if (!host || !state?.fib) return;
  sounds(state);
  if (!view || view.key !== keyOf(state) || !host.contains(view.fit)) view = build(state);
  view.live?.(state);
  tick();
  if (view.timer) ticking ||= setInterval(tick, 200);
}
