/* ==================================================================
   جوال اللاعب — «خربشة»
   - الرسّام: يختار كلمته من ثلاث، ثم ورقة الرسم والأدوات
   - زملاؤه: يخمّنون (بالصوت أو بالكتابة) ويطلبون التلميحات
   - الفريق الآخر: يراقب، ثم له جواب واحد
   الشاشة تُبنى عند تغيّر «التخطيط» وحده، وما يتغيّر داخله يُحدَّث في مكانه
   كي لا يضيع ما يُكتب ولا ما يُرسم.
   ================================================================== */
import { DRAW_RULES, DRAW_LEVELS, DRAW_HINT_NAMES, drawNextHint, drawPoints, drawStage } from "/shared/draw.js";
import { icon, confetti, replay } from "/js/ds.js";
import { createDrawPad } from "/js/draw-pad.js";
import { createDrawFeed } from "/js/draw-link.js";
import { roleReady, deadlinePill, phoneDeadline } from "./role-ready.js";
import { DRAW_ANSWER_LENGTH } from "/shared/answers.js";
import { $, withIcon, btn, banner, badge, center, cluster, teamPill, levelName, pointsText, resultText, hintsNode, guessChips, drawTime, timebar, createViewer, keepTyping, fitWhileTyping } from "/js/draw-view.js";

let ctx = null; // { me, myTeam, transport, sfx, remainingMs, getState }
let root = null;
let resetTyping;
let feed = null;
let pad = null;
let padTurn = -1;
let viewer = null;
let layout = null; // { key, update(st) }
let tick = null;
let lastSec = -1;
let armed = null; // تلميح ينتظر تأكيد الضغطة الثانية: { index, until }
const seen = { phase: null, turn: -1, winner: null, drawer: null };

const RULE_ICONS = ["hush", "hand", "no-letters", "phone", "target", "sparkle"];

export function initDrawPhone(context) {
  ctx = context;
  root = document.getElementById("drawPhone");
  resetTyping = fitWhileTyping(root, ".ds-canvas", 0.58);
  feed = createDrawFeed(ctx.transport);
  return feed;
}

/** يترك اللعبة: لا تُستقبل رسمة ولا يبقى عدّاد. */
export function hideDrawPhone() {
  if (!layout) return;
  layout = null;
  resetTyping();
  root.replaceChildren();
  pad?.lock(true);
  feed.use(null);
  clearInterval(tick);
  tick = null;
}

export function renderDrawPhone(st) {
  if (!root || !st) return;
  const d = st.draw;
  sounds(st);
  if (st.session?.readiness?.game === "draw") {
    hideDrawPhone();
    root.replaceChildren(roleReady(st, { me: ctx.me, sendRaw: m => ctx.transport.sendRaw(m) }));
    if (d.phase === "rules") root.append(...DRAW_RULES.map(rule => dim(rule)));
    return;
  }
  const stage = drawStage(d);
  const role = roleOf(st);
  const until = phoneDeadline(st, d.nextAt);
  const key = JSON.stringify([stage, role, d.mode, d.turn, until, d.drawer?.id, d.answerer?.id, d.phase === "paused" && stage !== "turn", d.winner, d.result, d.card?.word, d.choices.map((c) => c.id), d.swapUsed, d.score, st.teams.a.name, st.teams.b.name]);
  if (layout?.key !== key) {
    resetTyping();
    root.replaceChildren();
    layout = { key, update: build(st, stage, role, until) };
  }
  layout.update?.(st);
  const note = root.querySelector("form output");
  const last = d.guesses[d.guesses.length - 1];
  if (note) note.textContent = last?.status === "near" && last.stage === d.phase ? "اقتربت · حاول ضمن الوقت المتبقي" : "";
  if (!tick && d.timer.running) {
    tick = setInterval(() => {
      const now = ctx.getState();
      if (!now || now.game !== "draw" || !now.draw.timer.running) {
        clearInterval(tick);
        tick = null;
        return;
      }
      layout?.update?.(now);
    }, 200);
  }
  feed.tick();
}

function roleOf(st) {
  const d = st.draw;
  if (d.participants && !d.participants.includes(ctx.me)) return "watcher";
  if (d.drawer?.id === ctx.me) return "drawer";
  if (ctx.myTeam() === d.turnTeam) return "mate";
  return d.answerer?.id === ctx.me ? "answerer" : "foe";
}

const title = (text) => $("h2", "ds-title ds-title--xs ds-center", text);
const dim = (text) => $("p", "ds-text ds-text--dim ds-center", text);

/** العدّاد (شارة وشريط) ويعيد دالة تحديثه. */
function clock(urgentAt = 10) {
  const pill = withIcon("span", "ds-pill ds-pill--dark", "timer");
  const num = $("span", "", "—");
  pill.appendChild(num);
  const bar = timebar();
  return {
    pill,
    bar: bar.node,
    update(st) {
      const d = st.draw;
      const { secs, frac } = drawTime(d, ctx.remainingMs);
      num.textContent = String(secs);
      const urgent = d.timer.running && secs <= urgentAt;
      pill.classList.toggle("ds-pill--coral", urgent);
      pill.classList.toggle("ds-pill--dark", !urgent);
      bar.set(frac, urgent);
      if (d.timer.running && secs !== lastSec) {
        lastSec = secs;
        if (d.drawer?.id === ctx.me && secs > 0 && secs <= 5) {
          ctx.sfx.play("tickUrgent");
          ctx.sfx.vibrate(30);
        }
      }
    },
  };
}

function watch() {
  viewer ||= createViewer();
  feed.use(viewer.receive);
  return viewer;
}

/** نموذج جواب: حقل وزر. يبقى في مكانه ما دام التخطيط نفسه. */
function answerForm(placeholder, label) {
  const form = $("form", "ds-stack ds-stack--tight");
  form.autocomplete = "off";
  const input = $("input", "ds-input");
  input.maxLength = DRAW_ANSWER_LENGTH;
  input.placeholder = placeholder;
  input.setAttribute("aria-label", placeholder);
  input.enterKeyHint = "send";
  const send = btn(label, "ds-btn--primary ds-btn--block", null, { icon: "check" });
  send.type = "submit";
  keepTyping(input, send);
  form.append(input, send, $("output", "ds-hint"));
  const { turn, phase } = ctx.getState().draw;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    ctx.transport.sendRaw({ t: "drawGuess", text, turn, phase });
    input.value = "";
    ctx.sfx.play("toggleOff");
  });
  return form;
}

/** زر تلميح زملاء الرسّام: ضغطة ثم تأكيد. */
function hintButton() {
  let next = null;
  const b = btn("", "ds-btn--info ds-btn--block", () => {
    if (!next || next.unlockIn > 0) return;
    if (armed?.index !== next.taken || Date.now() > armed.until) {
      armed = { index: next.taken, until: Date.now() + 4000 };
    } else {
      armed = null;
      ctx.transport.sendRaw({ t: "drawHint", index: next.taken, turn: ctx.getState().draw.turn, phase: "turn" });
    }
    update(ctx.getState());
  });
  let shown = "";
  function update(st) {
    next = drawNextHint(st.draw, ctx.now());
    b.hidden = !next;
    if (!next) return;
    const confirming = armed?.index === next.taken && Date.now() <= armed.until;
    const [name, text] = next.unlockIn > 0
      ? ["lock", `تلميح بعد ${next.unlockIn} ثانية`]
      : confirming
        ? ["warning", "اضغط ثانية للتأكيد (−1)"]
        : ["bolt", `تلميح: ${DRAW_HINT_NAMES[next.kind]} (−1)`];
    b.disabled = next.unlockIn > 0 || st.draw.phase !== "turn";
    if (shown === name + text) return;
    shown = name + text;
    b.replaceChildren(icon(name), document.createTextNode(text));
  }
  return { node: b, update };
}

/** يملأ box بمحتوى make() عند تغيّر key فقط. */
function slot(box) {
  let last = null;
  return (key, make) => {
    if (key === last) return;
    last = key;
    box.replaceChildren(...[make()].flat().filter(Boolean));
  };
}

/* ---------------- التخطيطات ---------------- */

function scores(st) {
  const mine = ctx.myTeam();
  const head = $("div", "ds-stack ds-stack--tight");
  head.append(
    cluster("ds-cluster--between", ...["a", "b"].map((k) => teamPill(st, k, "", k === mine ? "user" : null))),
    cluster("ds-cluster--center", withIcon("span", "ds-pill ds-pill--dark", "target", `أول فريق يصل ${st.draw.target} يفوز`)),
  );
  return head;
}

/** يبني تخطيط المرحلة في root ويعيد دالة التحديث. */
function build(st, stage, role, until) {
  const d = st.draw;
  const tName = (k) => st.teams[k]?.name || "";
  const add = (...kids) => root.append(...kids.filter(Boolean));
  const mine = ctx.myTeam();
  armed = null;

  if (!["turn", "choose"].includes(stage)) pad?.lock(true);

  if (role === "watcher" && ["choose", "turn", "steal"].includes(stage)) {
    add(scores(st), dim("أنت تتابع هذه المباراة · يمكنك المشاركة في التالية"));
    if (d.mode === "typing" && stage !== "choose") add(watch().node);
    else feed.use(null);
    return null;
  }

  if (stage === "setup") {
    add(center(badge("brush", "ds-float"), title("خربشة"), dim("بانتظار الحكم…")));
    return null;
  }

  if (stage === "rules") {
    const card = $("div", "ds-card ds-stack ds-stack--tight");
    DRAW_RULES.forEach((r, i) => {
      const row = $("div", "ds-row");
      const b = $("span", "ds-badge-icon");
      b.appendChild(icon(RULE_ICONS[i] || "ban"));
      row.append(b, $("span", "ds-text", r));
      card.appendChild(row);
    });
    add(scores(st), title("القوانين"), card);
    return null;
  }

  if (stage === "ready") {
    add(scores(st));
    if (role === "drawer") add(center(badge("brush", "ds-glow-turn"), title("أنت الرسّام!"), dim("امسك جوالك واستعدّ، الحكم سيبدأ الدور")));
    else {
      add(center(
        title(`دور ${tName(d.turnTeam)}`),
        d.drawer ? withIcon("span", "ds-pill", "brush", `الرسّام: ${d.drawer.name}`) : dim("بانتظار القرعة…"),
        dim(role === "mate" ? "استعدّوا للتخمين!" : "راقبوا الرسّام: لا كلام ولا إشارات ولا حروف"),
      ));
    }
    return null;
  }

  const paused = () => banner("info", "pause", "متوقف مؤقتاً");

  if (stage === "choose") {
    const c = clock(3);
    if (role !== "drawer") {
      add(scores(st), c.bar, center(badge("brush", "ds-float"), title(`${d.drawer?.name || ""} يختار كلمته…`), dim(role === "mate" ? "استعدّوا للتخمين" : "استعدّوا للمراقبة")));
      return c.update;
    }
    add(cluster("ds-cluster--between", $("h2", "ds-title ds-title--xs", "اختر كلمتك"), c.pill), c.bar);
    const live = d.phase === "choose";
    if (!live) add(paused());
    const hints = { 1: "تلميح واحد", 2: "تلميحان", 3: "ثلاثة تلميحات" };
    for (const card of d.choices) {
      const b = $("button", `ds-pick${["", "", " ds-pick--medium", " ds-pick--hard"][card.level]}`);
      b.type = "button";
      b.disabled = !live;
      b.append($("span", "ds-pick-word", card.word), $("span", "ds-pick-meta", `${levelName(card.level)} · ${hints[card.level]}`), $("span", "ds-pick-points", String(DRAW_LEVELS[card.level].points)));
      b.addEventListener("click", () => ctx.transport.sendRaw({ t: "drawChoose", level: card.level, turn: d.turn }));
      add(b);
    }
    const used = d.swapUsed[d.turnTeam];
    add(btn(used ? "استعمل فريقك التبديل" : "بدّل الكلمات (مرة واحدة)", "ds-btn--block", () => ctx.transport.sendRaw({ t: "drawSwap", turn: d.turn }), { icon: "swap", disabled: used || !live }));
    return c.update;
  }

  if (stage === "turn") {
    const c = clock();
    const value = $("span", "ds-pill ds-pill--sun");
    const pausedBox = $("div", "ds-stack");
    const hintBox = $("div", "ds-stack ds-stack--tight");
    const fillPaused = slot(pausedBox);
    const fillHints = slot(hintBox);
    const common = (now) => {
      c.update(now);
      const n = now.draw;
      value.textContent = `${levelName(n.card?.level)} · ${pointsText(drawPoints(n.card, n.hints))}`;
    };

    if (role === "drawer") {
      pad ||= createDrawPad({ transport: ctx.transport, feed });
      add(cluster("ds-cluster--between", value, $("div", "ds-word", d.card?.word || "…"), c.pill), c.bar, pad.node, hintBox);
      if (d.participants && d.mode === "voice") add(btn("فريقي أجاب صح", "ds-btn--success ds-btn--block", () => ctx.transport.sendRaw({ t: "drawRight", turn: d.turn, phase: d.phase })));
      if (padTurn !== d.turn) {
        padTurn = d.turn;
        pad.start();
      } else pad.resume();
      let was = d.phase;
      return (now) => {
        common(now);
        const n = now.draw;
        pad.lock(n.phase !== "turn");
        // استعادة الخطوط التي ثبّتها الخادم عند التوقف
        if (was === "paused" && n.phase === "turn") feed.rewatch();
        was = n.phase;
        fillHints(String(n.hints.length), () => (n.hints.length ? [banner("info", "bolt", n.hints.length === 1 ? "كُشف لفريقك تلميح" : `كُشفت لفريقك ${n.hints.length} تلميحات`), hintsNode(n.hints)] : null));
      };
    }

    add(cluster("ds-cluster--between", value, c.pill), c.bar, pausedBox);
    const typing = d.mode === "typing";
    if (typing) add(watch().node);
    else feed.use(null);
    let hint = null;
    const guessBox = $("div", "ds-stack ds-stack--tight");
    const fillGuesses = slot(guessBox);
    if (role === "mate") {
      if (!typing) add(center(badge("megaphone", "ds-float"), title(`${d.drawer?.name || ""} يرسم، خمّنوا بصوت عالٍ!`)));
      if (typing) add(answerForm("اكتب تخمينك", "أرسل"), guessBox);
      add(hintBox);
      hint = hintButton();
      add(hint.node);
    } else {
      if (!typing) add(center(badge("eye", "ds-float"), title(`راقبوا ${d.drawer?.name || ""}!`), dim("إن تكلّم أو أشار أو كتب حرفاً اصرخوا: ممنوع!")));
      add(hintBox, typing ? dim("جهّزوا جوابكم: إن لم يعرفوها فلواحد منكم جواب واحد") : null);
    }
    return (now) => {
      common(now);
      const n = now.draw;
      fillPaused(n.phase, () => (n.phase === "paused" ? paused() : null));
      fillHints(String(n.hints.length), () => hintsNode(n.hints));
      hint?.update(now);
      if (typing && role === "mate") fillGuesses(JSON.stringify(n.guesses), () => guessChips(n.guesses.filter((g) => g.stage === "turn")));
      viewer?.stopped(false);
    };
  }

  if (stage === "steal") {
    const c = clock(15);
    const other = d.turnTeam === "a" ? "b" : "a";
    const typing = d.mode === "typing";
    const chance = mine === other;
    const head = chance
      ? banner("danger", "target", role === "answerer" ? "دورك: جواب واحد فقط" : "دوركم: جواب واحد فقط", "يساوي نقطة")
      : banner("info", "target", `الفرصة لـ ${tName(other)}`, role === "drawer" ? "انتهى دورك في الرسم" : "جواب واحد بنقطة");
    const foul = d.foul ? banner("danger", "ban", `مخالفة: ${d.foul.label}`) : null;
    const state = $("div", "ds-stack");
    const fillState = slot(state);
    const hintBox = $("div", "ds-stack ds-stack--tight");
    const fillHints = slot(hintBox);
    add(scores(st), foul, head, cluster("ds-cluster--center", c.pill), c.bar, state);
    if (typing && role !== "drawer") add(watch().node);
    else feed.use(null);
    if (typing && role === "answerer") add(answerForm("جوابكم", "أرسل الجواب"));
    else if (!typing && d.participants && role === "drawer") add(dim(`الجواب: ${d.card.word}`),
      btn("الخصم أجاب صح", "ds-btn--success", () => ctx.transport.sendRaw({ t: "drawRight", turn: d.turn, phase: d.phase })),
      btn("إجابة خاطئة", "ds-btn--danger", () => ctx.transport.sendRaw({ t: "drawWrong", turn: d.turn, phase: d.phase })));
    else if (typing && chance) add(dim(d.answerer ? `${d.answerer.name} يجيب عنكم` : "بانتظار الحكم ليعيّن المجيب"));
    else if (!typing && chance) add(dim("تشاوروا، ثم قولوا جواباً واحداً بصوت عالٍ"));
    add(hintBox);
    return (now) => {
      c.update(now);
      const n = now.draw;
      fillState(`${n.phase}|${n.stealOver}`, () => (n.phase === "paused" ? paused() : n.stealOver ? banner("info", "judge", "انتهت المهلة، بانتظار الحكم") : null));
      fillHints(String(n.hints.length), () => hintsNode(n.hints));
      viewer?.stopped(true);
    };
  }

  feed.use(null);

  if (stage === "turnEnd") {
    add(scores(st), until && deadlinePill(until, ctx.now));
    if (d.foul) add(banner("danger", "ban", `مخالفة: ${d.foul.label}`));
    add(center(
      badge(d.result?.team ? "check" : "timer"),
      withIcon("span", "ds-pill", "brush", "الكلمة"),
      $("div", "ds-word", d.result?.word || ""),
      withIcon("span", `ds-pill ds-pill--lg ${d.result?.team ? "ds-pill--mint" : "ds-pill--dark"}`, null, resultText(st)),
      d.tiebreak ? dim("تعادل! دور إضافي لكل فريق") : null,
    ));
    return null;
  }

  if (stage === "over") {
    const won = d.winner === mine;
    const box = center(
      won ? icon("trophy", "ds-trophy ds-float") : badge("star", "ds-float"),
      title(won ? "فاز فريقك!" : `فاز ${tName(d.winner)}`),
      withIcon("span", "ds-pill", null, `${d.score.a} : ${d.score.b}`),
      d.result?.word ? dim(`آخر كلمة: ${d.result.word}`) : null,
    );
    add(box);
    if (won) replay(box, "ds-pop-in");
  }
  return null;
}

function sounds(st) {
  const d = st.draw;
  const mine = ctx.myTeam();
  const iDraw = d.drawer?.id === ctx.me;
  if (d.phase === "ready" && iDraw && seen.drawer !== ctx.me) {
    ctx.sfx.play("win");
    ctx.sfx.vibrate([60, 60, 160]);
  }
  seen.drawer = DRAWING.includes(d.phase) ? d.drawer?.id || null : null;
  if (d.phase === seen.phase) return;
  if (d.phase === "turn" && seen.phase === "choose") ctx.sfx.play("turnSwitch");
  if (d.phase === "steal" && seen.phase !== "paused") {
    ctx.sfx.play(d.foul ? "wrong" : "timeout");
    if (mine !== d.turnTeam) ctx.sfx.vibrate([60, 40, 60]);
  }
  if (d.phase === "turnEnd" && seen.phase) ctx.sfx.play(d.result?.team === mine ? "point" : "timeout");
  if (d.phase === "over" && d.winner && d.winner !== seen.winner) {
    ctx.sfx.play(d.winner === mine ? "celebrate" : "wrong");
    if (d.winner === mine) confetti(null, 90);
  }
  seen.phase = d.phase;
  seen.winner = d.winner;
}
const DRAWING = ["ready", "choose", "turn", "paused"];
