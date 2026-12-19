/* ==================================================================
   جوال اللاعب — «كذبة ولا حقيقة؟»
   فريق الدور يرى المعلومة وزرّين كبيرين: حقيقة / كذبة. أول جواب يصل يُحسب.
   الفريق الآخر يتابع الدور والوقت.
   ================================================================== */
import { truthRules } from "/shared/truth.js";
import { $, withIcon, banner, btn, cluster } from "/js/draw-view.js";
import { pauseText, readinessIssue } from "./role-ready.js";

let ctx = null; // { me, myTeam, sendRaw, sfx, getState, now }
let root = null;
let lastKey = "";
let live = null;
let tick = null;
const seen = { phase: null, n: -1, lastN: null };

export function initTruthPhone(context) {
  ctx = context;
  root = document.getElementById("truthPhone");
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderTruthPhone(st) {
  if (!root || st?.game !== "truth") return;
  const t = st.truth;
  const team = ctx.myTeam();
  sounds(t, team);
  const key = JSON.stringify([t.phase, t.n, t.score, t.turn, !!t.pausedAt, team, st.teams.a.name, st.teams.b.name, st.session?.readiness, st.session?.pausePending, t.config.input, t.recorder]);
  if (key !== lastKey) {
    lastKey = key;
    live = draw(st, t, team);
  }
  live?.(t, ctx.now());
  if (!tick) {
    tick = setInterval(() => {
      const s = ctx.getState();
      if (s?.game !== "truth") {
        clearInterval(tick);
        tick = null;
        lastKey = "";
        return;
      }
      live?.(s.truth, ctx.now());
    }, 200);
  }
}

function scores(st, t) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    box.append($("span", "ds-team-name", tName(st)(k)), $("span", "ds-score", String(t.score[k])));
    duo.appendChild(box);
  }
  return duo;
}

function lastBanner(t, team) {
  const l = t.last;
  if (!l) return null;
  const right = l.kind === "right";
  return banner(right ? "success" : "danger", right ? "check" : "close", `${right ? "صح +1" : l.delta === 0 ? "خطأ" : "خطأ −1"} · ${l.truth ? "كانت حقيقة" : "كانت كذبة"}`, l.why || (l.team === team ? "" : "للفريق الآخر"));
}

function draw(st, t, team) {
  const name = tName(st);
  root.replaceChildren(withIcon("h1", "ds-title ds-title--sm", "question", "كذبة ولا حقيقة؟"));
  const add = (...kids) => root.append(...kids.filter(Boolean));
  const ready = st.session?.readiness;
  function readyControls() {
    const issue = readinessIssue(st);
    if (issue) return add(banner("info", ready.issue ? "warning" : "users", issue));
    if (ready.recorder) add(banner("info", "megaphone", ready.recorder === ctx.me ? "أنت تسجّل ما يقوله فريقك" : `يسجّل الاختيار: ${st.players[ready.recorder].name}`));
    if (ready.waiting.includes(ctx.me)) {
      add(btn(t.pausedAt ? "مستعد للاستئناف" : "مستعد", "ds-btn--primary ds-btn--lg ds-btn--block", () => {
        ctx.sendRaw({ t: "playerReady", game: "truth", n: t.n, phase: t.phase, assigned: ready.recorder === ctx.me });
      }, { icon: "play" }));
    } else add(banner("info", "timer", "بانتظار استعداد بقية اللاعبين"));
  }

  if (t.phase === "setup") {
    const list = $("div", "ds-list");
    for (const r of truthRules(t, !!ready)) list.appendChild($("div", "ds-list-item", r));
    add(list);
    if (ready) readyControls();
    else add(banner("info", "tv", "انظر إلى التلفاز", "الحكم سيبدأ المباراة"));
    return null;
  }
  if (t.phase !== "turn" || t.pausedAt) add(scores(st, t));

  if (t.phase === "end") {
    const mine = t.winner === team;
    add(t.winner ? banner(mine ? "success" : "info", "trophy", `فاز ${name(t.winner)}!`, mine ? "نقطة لفريقك في السهرة" : "حظاً أوفر في اللعبة التالية") : banner("info", "trophy", "تعادل!"), lastBanner(t, team));
    return null;
  }

  if (t.phase === "handoff") {
    add(lastBanner(t, team), banner(team === "b" ? "success" : "info", "play", `استعدّ يا ${name("b")}`, ready ? "يبدأ الدور بعد استعداد الفريق" : "الحكم يبدأ الدور الثاني"));
    if (ready && team === "b") readyControls();
    return null;
  }

  const mine = t.turn === team;
  if (t.pausedAt) {
    add(banner("info", "pause", pauseText(st)));
    if (ready) readyControls();
    add(lastBanner(t, team));
    return null;
  }
  const clock = withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "timer");
  const num = $("span", "", "—");
  clock.appendChild(num);
  const score = k => $("span", `ds-pill ds-pill--team ds-team-${k}`, `${name(k)} ${t.score[k]}`);
  add(cluster("ds-cluster--center ds-cluster--tight", score("a"), clock, score("b")));

  if (st.session?.pausePending) add(withIcon("span", "ds-hint", "pause", "تتوقف المباراة بعد هذه المعلومة"));
  if (t.item) {
    const panel = $("div", "ds-qpanel ds-qpanel--sm");
    panel.appendChild($("span", "ds-qpanel-text", t.item.text));
    add(panel);
  }
  if (t.participants && !t.participants.includes(ctx.me)) {
    add(banner("info", "eye", `دور ${name(t.turn)}`, "أنت تتابع هذه المباراة · يمكنك المشاركة في التالية"), lastBanner(t, team));
  } else if (!mine) {
    add(banner("info", "eye", `دور ${name(t.turn)}`, "انتظروا دوركم"), lastBanner(t, team));
  } else if (t.config.input === "spoken" && t.recorder !== ctx.me) {
    add(banner("info", "megaphone", "أجيبوا شفهياً: حقيقة أم كذبة؟", `${st.players[t.recorder]?.name || "الحكم"} يسجّل اختياركم`), lastBanner(t, team));
  } else {
    if (t.config.input === "spoken") add(withIcon("span", "ds-label", "megaphone", "سجّل ما قاله فريقك"));
    const n = t.n;
    const answer = (pick) => {
      yes.disabled = no.disabled = true; // حتى تصل المعلومة التالية
      // إن لم يتغيّر السؤال (مثلاً عند نقرتين متقاربتين) لا يبقى الزرّان معطّلين.
      setTimeout(() => {
        if (yes.isConnected && ctx.getState()?.truth?.n === n && ctx.now() < t.until) yes.disabled = no.disabled = false;
      }, 400);
      ctx.sendRaw({ t: "truthAnswer", pick, n });
      ctx.sfx.vibrate(30);
    };
    const off = !!t.pausedAt || !t.item;
    const yes = btn("حقيقة", "ds-btn--success ds-btn--lg ds-btn--block", () => answer(true), { icon: "check", disabled: off });
    const no = btn("كذبة", "ds-btn--danger ds-btn--lg ds-btn--block", () => answer(false), { icon: "close", disabled: off });
    const actions = $("div", "ds-duo");
    actions.append(yes, no);
    add(actions, lastBanner(t, team));
  }

  return (t1, now) => {
    const left = Math.max(0, Math.ceil((t1.until - (t1.pausedAt || now)) / 1000));
    if (num.textContent !== String(left)) num.textContent = String(left);
  };
}

function sounds(t, team) {
  if (seen.phase !== null && t.n !== seen.n) {
    const l = t.last;
    if (l && l.n !== seen.lastN && l.team === team) {
      ctx.sfx.play(l.kind === "right" ? "correct" : "wrong");
      if (l.kind !== "right") ctx.sfx.vibrate(150);
    }
    if (t.phase === "turn" && seen.phase !== "turn" && t.turn === team) ctx.sfx.vibrate([30, 40, 30]);
    if (t.phase === "end" && seen.phase !== "end") {
      const won = t.winner === team;
      ctx.sfx.play(won ? "celebrate" : t.winner ? "wrong" : "reveal");
      ctx.sfx.vibrate(won ? [60, 60, 160] : 200);
    }
  }
  seen.phase = t.phase;
  seen.n = t.n;
  seen.lastN = t.last?.n ?? null;
}
