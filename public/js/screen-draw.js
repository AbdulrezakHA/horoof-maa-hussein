/* ==================================================================
   الشاشة الكبيرة — «خربشة»
   الكلمة لا تظهر قبل انتهاء الدور. أثناء الرسم: الورقة حيّة وبجانبها
   النتيجة والرسّام والعدّاد وما طُلب من تلميحات.
   ================================================================== */
import { DRAW_FOULS, drawNextHint, drawPoints, drawStage } from "/shared/draw.js";
import { icon, ring, fitInside } from "/js/ds.js";
import { createDrawFeed } from "/js/draw-link.js";
import { roleReady, deadlinePill } from "./role-ready.js";
import { $, withIcon, banner, badge, center, cluster, teamPill, levelName, pointsText, resultText, hintsNode, guessChips, drawTime, timebar, createViewer } from "/js/draw-view.js";

let ctx = null; // { sfx, transport, remainingMs, getState, confetti(color) }
let feed = null;
let intro = null; // الشاشات التي بلا ورقة
let board = null; // الورقة وعمودها
let side = null;
let viewer = null;
let layout = null; // { key, update(st) }
let tick = null;
let lastSec = -1;
const seen = { phase: null, winner: null, hints: 0, guesses: 0 };

/* قوانين التلفاز: أيقونة + كلمات قليلة (الجمل الكاملة على الجوالات وعند الحكم) */
const RULES = [
  ["hush", "لا تتكلّم"],
  ["hand", "لا إشارات"],
  ["no-letters", "لا حروف ولا أرقام"],
  ["phone", "لا تُرِ جوالك"],
  ["target", "للخصم جواب واحد"],
  ["bolt", "كل تلميح −1"],
];

export function initDrawScreen(context) {
  ctx = context;
  const root = document.getElementById("drawScreen");
  intro = $("div", "ds-stack ds-tvmain");
  board = $("div", "ds-tvdraw");
  viewer = createViewer();
  side = $("div", "ds-tvdraw-side ds-fit");
  board.append(viewer.node, side);
  board.hidden = true;
  root.append(intro, board);
  feed = createDrawFeed(ctx.transport);
  return feed;
}

export function renderDrawScreen(st) {
  if (!intro || !st) return;
  const d = st.draw;
  sounds(st);
  if (st.session?.readiness?.game === "draw") {
    feed.use(null);
    board.hidden = true;
    intro.hidden = false;
    layout = null;
    intro.replaceChildren(center(title("خربشة", "brush"), roleReady(st)));
    return;
  }
  feed.use(viewer.receive);
  const stage = drawStage(d);
  const key = JSON.stringify([stage, d.phase === "paused", d.turn, d.nextAt, st.session?.review?.active, d.drawer?.id, d.answerer?.id, d.score, d.winner, d.result, d.foul, d.stealOver, st.teams.a.name, st.teams.b.name, d.target, d.startTeam]);
  if (layout?.key !== key) layout = { key, update: build(st, stage) };
  layout.update?.(st);
  if (!board.hidden && !side.dsFit) fitInside(side);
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

function ringNode() {
  const r = $("div", "ds-ring");
  r.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ds-ring-bg" cx="50" cy="50" r="46"></circle><circle class="ds-ring-fg" cx="50" cy="50" r="46"></circle></svg><span class="ds-ring-num">—</span>`;
  return r;
}

/** عدّاد دائري يتحدّث من حالة الدور. */
function countdown() {
  const node = ringNode();
  const ctl = ring(node);
  return {
    node,
    update(st) {
      const { secs, frac } = drawTime(st.draw, ctx.remainingMs);
      const total = Math.max(1, st.draw.timer.total || 1);
      ctl.set(frac * total, total);
      if (st.draw.timer.running && secs !== lastSec) {
        lastSec = secs;
        if (secs > 0 && secs <= 5) ctx.sfx.play("tickUrgent");
      }
    },
  };
}

const title = (text, iconName) => withIcon("h1", "ds-title", iconName, text);
const dim = (text) => $("p", "ds-text ds-text--dim", text);

function build(st, stage) {
  const d = st.draw;
  const tName = (k) => st.teams[k]?.name || "";
  const withBoard = ["turn", "steal", "turnEnd"].includes(stage);
  intro.hidden = withBoard;
  board.hidden = !withBoard;
  viewer.stopped(stage === "steal" || d.phase === "paused");

  if (!withBoard) {
    intro.replaceChildren();
    const main = center();
    const top = cluster("ds-cluster--between", teamPill(st, "a", "ds-pill--lg"), withIcon("span", "ds-pill ds-pill--lg", "target", `الهدف ${d.target}`), teamPill(st, "b", "ds-pill--lg"));
    intro.append(top, main);

    if (stage === "setup") main.append(title("خربشة", "brush"), dim("بانتظار الحكم لبدء اللعبة…"));

    if (stage === "rules") {
      const grid = $("div", "ds-rules");
      RULES.forEach(([ic, text], i) => {
        const card = $("div", "ds-rule ds-pop-in");
        card.style.setProperty("--i", i);
        const b = $("span", "ds-rule-icon");
        b.appendChild(icon(ic));
        card.append(b, $("span", "ds-rule-text", text));
        grid.appendChild(card);
      });
      main.append(title("قوانين خربشة", "scroll"), grid, withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${d.startTeam}`, "dice", `القرعة: يبدأ ${tName(d.startTeam)}`));
    }

    if (stage === "ready") {
      main.append(
        withIcon("h2", `ds-pill ds-pill--lg ds-pill--team ds-team-${d.turnTeam}`, "users", `دور ${tName(d.turnTeam)}`),
        d.drawer ? title(`الرسّام: ${d.drawer.name}`, "brush") : title("بانتظار اختيار الرسّام…"),
        dim(d.tiebreak ? "تعادل! دور إضافي لكل فريق" : d.mode === "typing" ? "الإجابة بالكتابة من الجوالات" : "الإجابة بالصوت"),
      );
    }

    if (stage === "choose") {
      const c = countdown();
      main.append(title(`${d.drawer?.name || ""} يختار كلمته…`, "brush"), c.node);
      if (d.phase === "paused") main.append(banner("info", "pause", "متوقف مؤقتاً"));
      return c.update;
    }

    if (stage === "over") {
      main.append(
        icon("trophy", "ds-trophy ds-float"),
        $("div", "ds-winner ds-pop-in", `فاز ${tName(d.winner)}!`),
        withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${d.winner}`, "star", `${d.score.a} : ${d.score.b} · نقطة للسهرة`),
        dim(d.result?.word ? `آخر كلمة: ${d.result.word}` : ""),
      );
    }
    return null;
  }

  side.replaceChildren();
  const scores = cluster("ds-cluster--center ds-cluster--tight");
  for (const k of ["a", "b"]) scores.appendChild(teamPill(st, k, "", k === d.turnTeam ? "brush" : null));
  side.appendChild(scores);
  const hintBox = $("div", "ds-stack ds-stack--tight");
  const guessBox = $("div", "ds-stack ds-stack--tight");
  let hintKey = "";
  let guessKey = "";
  const lists = (now) => {
    const n = now.draw;
    if (hintKey !== String(n.hints.length)) {
      hintKey = String(n.hints.length);
      hintBox.replaceChildren(hintsNode(n.hints));
    }
    // الخاطئة وحدها، وآخر ثمانٍ كي لا يطول العمود
    const wrong = n.guesses.filter((g) => !g.ok).slice(-8);
    const key = wrong.map((g) => g.text).join("|");
    if (guessKey !== key) {
      guessKey = key;
      guessBox.replaceChildren(guessChips(wrong));
    }
  };

  if (stage === "turn") {
    const c = countdown();
    const value = withIcon("span", "ds-pill ds-pill--sun", "star");
    const valueText = $("span");
    value.appendChild(valueText);
    const locked = withIcon("span", "ds-pill ds-pill--dark", "bolt");
    const lockedText = $("span");
    locked.appendChild(lockedText);
    const head = $("div", "ds-stack ds-stack--tight");
    head.append($("h2", "ds-title ds-title--xs", `${d.drawer?.name || ""} يرسم`), value);
    if (d.participants) head.append(dim(d.mode === "typing" ? "اكتبوا تخميناتكم تحت الرسم على الجوال" : "خمّنوا بصوت عالٍ · الرسّام يؤكد الإجابة"));
    side.append(head, c.node, hintBox, guessBox, locked);
    if (d.phase === "paused") side.append(banner("info", "pause", "متوقف مؤقتاً"));
    return (now) => {
      c.update(now);
      lists(now);
      const n = now.draw;
      valueText.textContent = `${levelName(n.card?.level)}: الكلمة الآن ${pointsText(drawPoints(n.card, n.hints))}`;
      const next = drawNextHint(n, ctx.now());
      locked.hidden = !next;
      if (next) lockedText.textContent = next.unlockIn > 0 ? `تلميح بعد ${next.unlockIn}` : "التلميح متاح";
    };
  }

  if (stage === "steal") {
    const other = d.turnTeam === "a" ? "b" : "a";
    const num = $("div", "ds-winner");
    const bar = timebar();
    const sub = d.mode === "typing" && d.answerer ? `${d.answerer.name} يجيب: جواب واحد بنقطة` : "جواب واحد بنقطة";
    if (d.foul) side.append(banner("danger", "ban", "مخالفة!", DRAW_FOULS[d.foul.reason] || d.foul.label));
    side.append(banner("danger", "target", `فرصة ${tName(other)}`, sub), num, bar.node, hintBox, guessBox);
    if (d.phase === "paused") side.append(banner("info", "pause", "متوقف مؤقتاً"));
    return (now) => {
      lists(now);
      const { secs, frac } = drawTime(now.draw, ctx.remainingMs);
      num.textContent = now.draw.stealOver ? "؟" : String(secs);
      bar.set(frac, true);
      if (now.draw.timer.running && secs !== lastSec) {
        lastSec = secs;
        if (secs > 0 && secs <= 5) ctx.sfx.play("tickUrgent");
      }
    };
  }

  // نهاية الدور: تُكشف الكلمة
  const word = $("div", "ds-stack ds-stack--tight");
  word.append($("span", "ds-pill", "الكلمة"), $("div", "ds-word", d.result?.word || ""));
  const next = d.turnTeam === "a" ? "b" : "a";
  side.append(
    badge(d.result?.team ? "check" : "timer"),
    word,
    withIcon("span", `ds-pill ds-pill--lg ${d.result?.team ? "ds-pill--mint" : "ds-pill--dark"}`, null, resultText(st)),
    guessBox,
    dim(d.participants ? "يمكنكم طلب المراجعة من الجوال" : d.tiebreak ? "تعادل! دور إضافي لكل فريق" : `التالي: ${tName(next)}`),
  );
  if (d.nextAt && !st.session?.review?.active) side.append(deadlinePill(d.nextAt, ctx.now));
  return lists;
}

function sounds(st) {
  const d = st.draw;
  if (d.phase !== seen.phase) {
    if (d.phase === "rules") ctx.sfx.play("open");
    if (d.phase === "turn" && seen.phase === "choose") ctx.sfx.play("reveal");
    if (d.phase === "steal" && seen.phase !== "paused") ctx.sfx.play(d.foul ? "wrong" : "timeout");
    if (d.phase === "turnEnd" && seen.phase) ctx.sfx.play(d.result?.team ? "point" : "timeout");
    if (d.phase === "over" && d.winner && d.winner !== seen.winner) {
      ctx.sfx.play("gameWin");
      ctx.confetti?.(getComputedStyle(document.documentElement).getPropertyValue(`--team-${d.winner}`).trim());
    }
    seen.phase = d.phase;
    seen.winner = d.winner;
  }
  if (d.hints.length > seen.hints) ctx.sfx.play("reveal");
  seen.hints = d.hints.length;
  if (d.guesses.length > seen.guesses && d.phase === "turn") ctx.sfx.play("toggleOff");
  seen.guesses = d.guesses.length;
}
