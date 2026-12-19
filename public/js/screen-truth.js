/* ==================================================================
   الشاشة الكبيرة — «كذبة ولا حقيقة؟»
   المعلومة كبيرة في الوسط، وفوقها النقاط والوقت، وتحتها حكم المعلومة السابقة وسببها.
   جواب المعلومة الحالية لا يصل التلفاز (الخادم يخفيه).
   ================================================================== */
import { truthRules, TRUTH_LEVELS } from "/shared/truth.js";
import { fitInside, icon } from "/js/ds.js";
import { $, withIcon } from "/js/draw-view.js";
import { pauseText, readinessIssue } from "./role-ready.js";

let ctx = null; // { sfx, getState, now, confetti(color) }
let root = null;
let lastKey = "";
let live = null;
let frame = 0;
const seen = { phase: null, n: -1, lastN: null, sec: -1 };
const RULE_ICONS = ["users", "question", "phone", "check", "trophy"];

export function initTruthScreen(context) {
  ctx = context;
  root = document.getElementById("truthScreen");
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderTruthScreen(st) {
  if (!root || !st) return;
  if (st.game !== "truth") return stop();
  const t = st.truth;
  sounds(t);
  const key = JSON.stringify([t.phase, t.n, t.score, t.turn, t.pausedAt, t.last?.n, st.teams.a.name, st.teams.b.name, st.teams.a.color, st.teams.b.color, waitingFor(st), st.session?.pausePending, t.config.input, t.config.seconds]);
  if (key !== lastKey) {
    lastKey = key;
    root.querySelector(".ds-fit")?.dsFit?.disconnect();
    live = draw(st, t);
  }
  if (!frame && live) loop();
}

function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
  lastKey = "";
}

function loop() {
  frame = requestAnimationFrame(() => {
    frame = 0;
    const st = ctx.getState();
    if (st?.game !== "truth" || !live) return;
    live?.(st.truth, ctx.now());
    loop();
  });
}

function scores(st, t) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    if (t.phase === "turn" || t.phase === "handoff") {
      const turn = t.phase === "handoff" ? "b" : t.turn;
      box.classList.toggle("is-turn", turn === k);
      box.classList.toggle("is-waiting", turn !== k);
    }
    box.append($("span", "ds-team-name", tName(st)(k)), $("span", "ds-score", String(t.score[k])));
    duo.appendChild(box);
  }
  return duo;
}

function timebar() {
  const bar = $("div", "ds-timebar");
  bar.appendChild($("div", "ds-timebar-fill"));
  return {
    node: bar,
    set(frac, urgent) {
      bar.style.setProperty("--p", Math.max(0, Math.min(1, frac)).toFixed(3));
      bar.classList.toggle("is-urgent", !!urgent);
    },
  };
}

function rules(t, hosted) {
  const box = $("div", "ds-rules");
  truthRules(t, hosted).forEach((text, i) => {
    const d = $("div", `ds-rule ds-pop-in${i === 3 ? " ds-rule--foul" : ""}`);
    d.style.setProperty("--i", i);
    const badge = $("span", "ds-rule-icon");
    badge.appendChild(icon(RULE_ICONS[i]));
    d.append(badge, $("span", "ds-rule-text", text));
    box.appendChild(d);
  });
  return box;
}

/** حكم المعلومة السابقة: صح أم خطأ، وهل كانت حقيقة أم كذبة، ولماذا. */
function lastBox(st, t) {
  const l = t.last;
  if (!l) return null;
  const right = l.kind === "right";
  const box = $("div", "ds-stack ds-stack--tight");
  const ans = $("span", `ds-answer ds-pop-in ${right ? `ds-answer--team ds-team-${l.team}` : "ds-answer--sun"}`);
  ans.append(icon(right ? "check" : "close"), $("span", "ds-answer-label", right ? "صح +1" : l.delta === 0 ? "خطأ" : "خطأ −1"), $("span", "", l.truth ? "كانت حقيقة" : "كانت كذبة"));
  box.append(ans);
  if (l.why) box.appendChild($("p", "ds-text ds-text--dim", l.why));
  return box;
}

function waitingFor(st) {
  const r = st.session?.readiness;
  if (!r) return "";
  const issue = readinessIssue(st);
  if (issue) return issue;
  const names = r.waiting.map(id => st.players[id]?.name).join("، ");
  const who = r.recorder ? ` · يسجّل الاختيار: ${st.players[r.recorder].name}` : "";
  return `اضغطوا «مستعد» على الجوال · ${names}${who}`;
}

function draw(st, t) {
  const name = tName(st);
  const title = withIcon("h1", "ds-title", "question", "كذبة ولا حقيقة؟");
  const main = $("div", "ds-tvbody");
  main.style.gridRow = "1 / -1";
  root.replaceChildren(main);

  if (t.phase === "setup") {
    main.append(title, rules(t, st.session?.mode === "host"), $("p", "ds-text ds-text--dim", `${t.config.seconds} ثانية لكل فريق · ${waitingFor(st) || "بانتظار الحكم لبدء المباراة…"}`));
    return null;
  }
  if (t.pausedAt) {
    main.append(title, scores(st, t), withIcon("p", "ds-text", "pause", pauseText(st)), $("p", "ds-text", waitingFor(st) || "بانتظار الحكم للاستئناف"));
    return null;
  }

  if (t.phase === "end") {
    main.append(
      icon("trophy", "ds-trophy ds-float"),
      $("h2", "ds-winner ds-pop-in", t.winner ? `فاز ${name(t.winner)}!` : "تعادل!"),
      scores(st, t),
      t.winner ? withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${t.winner}`, "star", "+1 نقطة للسهرة") : $("p", "ds-text ds-text--dim", "لا نقطة للسهرة في التعادل"),
      lastBox(st, t) || "",
    );
    return null;
  }

  if (t.phase === "handoff") {
    main.append(
      title,
      scores(st, t),
      lastBox(st, t) || "",
      withIcon("span", "ds-pill ds-pill--lg ds-pill--team ds-team-b", "play", `استعدّ يا ${name("b")}`),
      $("p", "ds-text ds-text--dim", waitingFor(st) || `معلومات مختلفة بالمستوى نفسه · ${t.turnMs / 1000} ثانية`),
    );
    return null;
  }

  // الدور جارٍ
  const bar = timebar();
  const top = $("div", "ds-cluster ds-cluster--center");
  top.append(
    withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${t.turn}`, "megaphone", `دور ${name(t.turn)}`),
    withIcon("span", "ds-pill ds-pill--dark", "hash", `معلومة ${t.played}`),
  );
  if (t.item?.level) top.append(withIcon("span", "ds-pill ds-pill--sky", "star", TRUTH_LEVELS[t.item.level]));
  const panel = $("div", "ds-qpanel ds-qpanel--center ds-pop-in");
  panel.appendChild($("span", "ds-qpanel-text", t.item?.text || ""));
  const secs = $("span", "", "—");
  const clock = withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "timer");
  clock.appendChild(secs);
  const timeRow = $("div", "ds-cluster ds-cluster--timer");
  timeRow.append(clock, bar.node);
  const fit = $("div", "ds-fit");
  const spoken = t.config.input === "spoken";
  const prompt = spoken ? `أجيبوا شفهياً · ${st.players[t.recorder]?.name || "الحكم"} يسجّل الاختيار` : "حقيقة أم كذبة؟ أجيبوا من الجوال";
  fit.append(scores(st, t), top, timeRow, panel, withIcon("p", "ds-text", spoken ? "megaphone" : "phone", st.session?.pausePending ? "تتوقف المباراة بعد هذه المعلومة" : prompt));
  const last = lastBox(st, t);
  if (last) fit.append(last);
  main.append(fit);
  fitInside(fit);

  return (t1, now) => {
    const left = Math.max(0, t1.until - (t1.pausedAt || now));
    bar.set(left / Math.max(1, t1.turnMs), left <= 10000);
    const sec = Math.ceil(left / 1000);
    if (secs.textContent !== String(sec)) secs.textContent = String(sec);
    if (sec !== seen.sec && !t1.pausedAt) {
      seen.sec = sec;
      if (sec > 0 && sec <= 5) ctx.sfx.play("tickUrgent");
    }
  };
}

function sounds(t) {
  if (seen.phase !== null && t.n !== seen.n) {
    const l = t.last;
    if (l && l.n !== seen.lastN) ctx.sfx.play(l.kind === "right" ? "point" : "wrong");
    if (t.phase === "handoff" && seen.phase === "turn") ctx.sfx.play("turnSwitch");
    if (t.phase === "turn" && (seen.phase === "setup" || seen.phase === "end" || seen.phase === "handoff")) ctx.sfx.play("open");
    if (t.phase === "end" && seen.phase !== "end") {
      setTimeout(() => {
        const current = ctx.getState();
        if (current?.game !== "truth" || current.truth.phase !== "end" || current.truth.n !== t.n || current.truth.winner !== t.winner) return;
        ctx.sfx.play("gameWin");
        if (t.winner) ctx.confetti?.(getComputedStyle(document.documentElement).getPropertyValue(`--team-${t.winner}`).trim());
      }, 500);
    }
  }
  seen.phase = t.phase;
  seen.n = t.n;
  seen.lastN = t.last?.n ?? null;
}
