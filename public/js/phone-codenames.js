/* ==================================================================
   جوال اللاعب — لعبة «الأسماء السرّية»
   - الجاسوس: المفتاح كاملاً، ويكتب التلميح وعدده (أو يقوله بصوت عالٍ)
   - فريق الدور: يرشّح بطاقة بالضغط عليها، ثم «اكشف» أو «نكتفي»
   - الفريق الآخر: الشبكة والتلميح، وينتظر دوره
   (الخادم لا يرسل المفتاح إلا للجاسوسين)
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { CODENAMES_RULES, codenamesLeft, codenamesMaxGuesses, codenamesClueError, isCodenamesSpy } from "/shared/codenames.js";
import { icon, confetti } from "/js/ds.js";
import { roleReady } from "/js/role-ready.js";
import { fitWhileTyping, keepTyping } from "/js/draw-view.js";
import { createSpyGrid, createNotice, votersByCard, createHistory } from "/js/codenames-ui.js";

let ctx = null; // { me, myTeam, sendRaw, sfx, remainingMs, getState }
let root = null;
let lastKey = "";
let tick = null;
let lastSec = -1;
let clockNum = null;
let resetTyping;
const seen = { phase: null, turnKey: null, winner: null, clue: null };

// الشبكة وإشعارها يبقيان عبر إعادة الرسم
let wrap = null;
let gridEl = null;
let grid = null;
let gridMode = "";
let notice = null;

// التلميح الذي يكتبه الجاسوس (يبقى إن أعيد الرسم)
let clueWord = "";
let clueCount = 1;
let clueTurn = -1;

const $ = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const withIcon = (tag, cls, iconName, text) => {
  const n = $(tag, cls);
  if (iconName) n.appendChild(icon(iconName));
  if (text != null) n.appendChild(document.createTextNode(text));
  return n;
};
function banner(tone, iconName, text, sub) {
  const b = $("div", `ds-banner${tone ? ` ds-banner--${tone}` : ""}`);
  const ic = $("span", "ds-banner-icon");
  ic.appendChild(icon(iconName));
  const t = $("span", "ds-banner-text");
  t.append($("span", "", text));
  if (sub) t.append($("span", "ds-banner-sub", sub));
  b.append(ic, t);
  return b;
}
function button(label, cls, iconName, onClick, disabled = false) {
  const b = withIcon("button", `ds-btn ${cls}`.trim(), iconName, label);
  b.type = "button";
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}
const center = (...kids) => {
  const c = $("div", "ds-center");
  c.append(...kids.filter(Boolean));
  return c;
};
const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

function clueEl(c) {
  const el = $("span", `ds-clue ds-clue--sm ds-clue--team ds-team-${c.turnTeam}`);
  if (c.clue.word) el.append($("span", "ds-clue-word", c.clue.word));
  el.append($("span", "ds-clue-count", String(c.clue.count)));
  return el;
}

export function initCodenamesPhone(context) {
  ctx = context;
  root = document.getElementById("codenamesPhone");
  resetTyping = fitWhileTyping(root, ":scope > .ds-cluster");
  wrap = $("div", "ds-spywrap");
  notice = createNotice(wrap, { small: true, onEnd: () => updateGrid(ctx.getState()) });
}

/** ما يراه هذا الجوال من الشبكة: مفتاح (جاسوس) · ترشيح (فريق الدور) · عرض. */
function viewOf(st) {
  const c = st.codenames;
  const team = ctx.myTeam();
  const spy = isCodenamesSpy(st, ctx.me);
  if (spy && c.phase !== "over") return "key";
  if (c.phase === "guess" && team === c.turnTeam && (!c.participants || c.participants.includes(ctx.me))) return "pick";
  return "view";
}

function submit(c, t, data = {}) {
  ctx.sendRaw({ t, turn: c.turn, n: c.reveals, ...data });
}

function ensureGrid(st) {
  const mode = viewOf(st);
  if (grid && mode === gridMode) return;
  gridMode = mode;
  gridEl?.remove();
  gridEl = $("div", "ds-spygrid ds-spygrid--sm");
  wrap.prepend(gridEl);
  grid = createSpyGrid(gridEl, {
    mode: mode === "key" ? "key" : "view",
    onPick: mode === "pick" ? (i) => submit(ctx.getState().codenames, "codenamesVote", { i }) : null,
  });
}

function updateGrid(st) {
  if (!st?.codenames?.cards.length || !grid) return;
  const c = st.codenames;
  const mine = c.votes[ctx.me];
  grid.update(c.cards, {
    picked: mine ?? null,
    voters: votersByCard(st),
    flash: notice.flash,
    disabled: gridMode === "pick" && c.phase !== "guess",
    reveal: c.phase === "over",
  });
}

export function renderCodenamesPhone(st) {
  if (!root || !st) return;
  const c = st.codenames;
  if (st.session?.readiness?.game === "codenames") {
    resetTyping();
    if (c.phase === "setup") clueTurn = -1;
    notice.sync(c.reveals);
    lastKey = "";
    clockNum = null;
    root.replaceChildren(roleReady(st, ctx));
    if (c.phase === "setup") root.append(...CODENAMES_RULES.map(rule => $("p", "ds-text", rule)));
    return;
  }
  const fresh = notice.check(c, tName(st));
  sounds(st, fresh);
  const spy = isCodenamesSpy(st, ctx.me);
  if (c.cards.length) ensureGrid(st);
  const key = JSON.stringify([c.phase, c.turnTeam, c.turn, c.clue, c.guesses, c.reveals, c.history?.length, c.winner, c.clueMode, c.spies, c.votes[ctx.me], ctx.myTeam(), spy, st.teams, codenamesLeft(c), c.timer.running, !!c.timer.total]);
  const typing = document.activeElement?.id === "cnPhoneClue" && c.phase === "clue";
  if (key !== lastKey && !typing) {
    lastKey = key;
    draw(st);
  }
  updateGrid(st);
  updateClock(st);
}

function scorePills(st) {
  const left = codenamesLeft(st.codenames);
  const row = $("div", "ds-cluster ds-cluster--between");
  for (const k of ["a", "b"]) row.appendChild($("span", `ds-pill ds-pill--team ds-team-${k}`, `${tName(st)(k)} ${left[k]}`));
  return row;
}

function clockPill(c) {
  if (!c.timer.total) return null;
  const pill = withIcon("span", "ds-pill ds-pill--dark", "timer");
  clockNum = $("span", "", "—");
  pill.appendChild(clockNum);
  return pill;
}

/** نموذج التلميح للجاسوس صاحب الدور. */
function clueForm(st) {
  const c = st.codenames;
  if (clueTurn !== c.turn) {
    clueTurn = c.turn;
    clueWord = "";
    clueCount = 1;
  }
  const max = Math.max(1, codenamesLeft(c)[c.turnTeam]);
  clueCount = Math.min(Math.max(1, clueCount), max);
  const box = $("form", "ds-stack ds-stack--tight");
  const label = $("label", "ds-label", "التلميح (كلمة واحدة)");
  label.htmlFor = "cnPhoneClue";
  const input = $("input", "ds-input");
  input.id = "cnPhoneClue";
  input.type = "text";
  input.maxLength = 32;
  input.autocomplete = "off";
  input.value = clueWord;
  const err = $("p", "ds-hint");
  const value = $("span", "ds-stepper-value", String(clueCount));
  const minus = button("", "ds-btn--icon ds-btn--sm", "minus", () => setCount(clueCount - 1));
  const plus = button("", "ds-btn--icon ds-btn--sm", "plus", () => setCount(clueCount + 1));
  minus.setAttribute("aria-label", "أقل");
  plus.setAttribute("aria-label", "أكثر");
  const step = $("div", "ds-stepper");
  step.style.justifyContent = "center";
  step.append(minus, value, plus);
  const spoken = c.clueMode === "voice";
  const send = button(spoken ? "سجّل العدد" : "أرسل التلميح", `ds-btn--team ds-team-${c.turnTeam} ds-btn--block`, "megaphone", () => {
    const e = !spoken && codenamesClueError(c, input.value);
    if (e) {
      err.textContent = e;
      ctx.sfx.play("wrong");
      ctx.sfx.vibrate(80);
      return;
    }
    submit(c, "codenamesClue", { word: spoken ? "" : input.value.trim(), count: clueCount });
    input.blur();
    send.disabled = true;
  });
  function setCount(n) {
    clueCount = Math.min(max, Math.max(1, n));
    value.textContent = String(clueCount);
    minus.disabled = clueCount <= 1;
    plus.disabled = clueCount >= max;
    ctx.sfx.play("click");
  }
  minus.disabled = clueCount <= 1;
  plus.disabled = clueCount >= max;
  input.addEventListener("input", () => {
    clueWord = input.value;
    err.textContent = input.value.trim() ? codenamesClueError(c, input.value) : "";
  });
  box.onsubmit = e => {
    e.preventDefault();
    send.click();
  };
  for (const control of [send, minus, plus]) keepTyping(input, control);
  if (!spoken) box.append(label, input, err);
  box.append($("span", "ds-label", spoken ? "قل التلميح بصوت عالٍ ثم سجّل العدد" : "كم كلمة يقصد؟"), step, send);
  return box;
}

let histOpen = false;
function draw(st) {
  resetTyping();
  root.replaceChildren();
  drawBody(st);
  // سجل الأدوار أسفل كل الحالات بعد بدء الخريطة
  const c = st.codenames;
  if (c.phase === "setup" || !c.cards.length || !ctx.myTeam()) return;
  const h = createHistory(c, tName(st), { open: histOpen });
  if (h) {
    h.addEventListener("toggle", () => (histOpen = h.open));
    root.appendChild(h);
  }
}

function drawBody(st) {
  const c = st.codenames;
  const name = tName(st);
  const team = ctx.myTeam();
  const spy = isCodenamesSpy(st, ctx.me);
  const myTurn = team === c.turnTeam;
  clockNum = null;
  const add = (...kids) => root.append(...kids.filter(Boolean));

  if (c.phase === "setup" || !c.cards.length) {
    const list = $("div", "ds-stack ds-stack--tight");
    for (const r of CODENAMES_RULES) list.appendChild($("p", "ds-text", r));
    const badge = $("span", "ds-badge-icon ds-badge-icon--lg ds-float");
    badge.appendChild(icon("lock"));
    add(
      center(badge, $("h2", "ds-title ds-title--sm", "الأسماء السرّية")),
      spy ? banner("info", "eye", "أنت جاسوس فريقك", "سترى المفتاح في جوالك، فلا تُره لأحد") : null,
      list,
      $("p", "ds-hint", "بانتظار الحكم لبدء الخريطة…"),
    );
    return;
  }

  if (!team) {
    add(banner("info", "users", "انضمّ لفريق لتلعب"), wrap);
    return;
  }

  if (c.phase === "over") {
    const won = c.winner === team;
    add(
      scorePills(st),
      banner(won ? "success" : "danger", won ? "trophy" : "close", won ? "فزتم!" : `فاز ${name(c.winner)}`, c.winReason === "black" ? "كُشفت البطاقة السوداء" : "كُشفت كل كلماته"),
      wrap,
      $("p", "ds-hint", "هذا المفتاح كاملاً. انتهت الخريطة."),
    );
    return;
  }

  if (c.participants && !c.participants.includes(ctx.me)) {
    add(scorePills(st), banner("info", "eye", `دور ${name(c.turnTeam)}`, "أنت تتابع هذه المباراة"), c.clue ? center(clueEl(c)) : null, wrap);
    return;
  }
  // الجاسوس
  if (spy) {
    const head = $("div", "ds-cluster ds-cluster--between");
    head.append(...[withIcon("span", `ds-pill ds-pill--team ds-team-${team}`, "eye", "أنت الجاسوس"), myTurn && c.phase === "clue" ? clockPill(c) : null].filter(Boolean));
    add(head);
    if (c.phase === "clue" && myTurn) {
      add(wrap);
      if (c.clueMode === "typed" || c.participants) add(clueForm(st));
      else add(banner("info", "megaphone", "قل التلميح بصوت عالٍ", "كلمة واحدة وعدداً، والحكم يسجّله"));
      return;
    }
    if (c.phase === "guess" && myTurn) {
      add(center(clueEl(c)), banner("info", "hush", "فريقك يخمّن", "لا تتكلّم ولا تُشِر"), wrap);
      return;
    }
    add(banner("info", "timer", `دور ${name(c.turnTeam)}`, c.phase === "guess" ? "راقب ما يكشفون" : "جاسوسهم يفكّر"), c.clue ? center(clueEl(c)) : null, wrap);
    return;
  }

  // فريق الدور يخمّن
  if (c.phase === "guess" && myTurn) {
    const left = codenamesMaxGuesses(c) - c.guesses;
    const mine = c.votes[ctx.me];
    add(
      scorePills(st),
      center(clueEl(c), $("p", "ds-hint", `باقي ${left} ${left === 1 ? "تخمين" : "تخمينات"} · اضغط بطاقة لترشيحها`)),
      wrap,
      mine != null
        ? button(`اكشف «${c.cards[mine]?.word || ""}»`, "ds-btn--success ds-btn--block", "check", (e) => {
          e.currentTarget.disabled = true;
          submit(c, "codenamesConfirm", { i: mine });
        })
        : button("اختر بطاقة", "ds-btn--success ds-btn--block", "check", () => {}, true),
      button("نكتفي هذا الدور", "ds-btn--ghost ds-btn--sm ds-btn--block", "hand", () => {
        if (confirm("إنهاء دوركم الآن؟")) submit(c, "codenamesPass");
      }, c.guesses < 1),
    );
    return;
  }

  if (c.phase === "clue" && myTurn) {
    const spyName = c.spies[team]?.name || "الجاسوس";
    add(scorePills(st), banner("info", "eye", `${spyName} يفكّر في تلميح`, c.clueMode === "voice" ? "سيقوله بصوت عالٍ" : "سيظهر هنا وعلى الشاشة"), wrap);
    return;
  }

  // الفريق الآخر
  add(
    scorePills(st),
    banner("info", "timer", `دور ${name(c.turnTeam)}`, "انتظروا دوركم، وراقبوا ما يكشفون"),
    c.clue ? center(clueEl(c)) : null,
    wrap,
  );
}

function updateClock(st) {
  const c = st.codenames;
  const live = st.game === "codenames" && c.phase === "clue" && c.timer.running;
  if (live && !tick) tick = setInterval(() => updateClock(ctx.getState()), 250);
  else if (!live && tick) {
    clearInterval(tick);
    tick = null;
  }
  if (!clockNum) return;
  const ms = c.timer.running ? ctx.remainingMs(c.timer) : c.timer.remaining;
  const secs = Math.max(0, Math.ceil((ms || 0) / 1000));
  clockNum.textContent = c.timer.running ? String(secs) : `${secs} (متوقف)`;
  if (live && secs !== lastSec) {
    lastSec = secs;
    if (secs > 0 && secs <= 5 && isCodenamesSpy(st, ctx.me) && ctx.myTeam() === c.turnTeam) {
      ctx.sfx.play("tickUrgent");
      ctx.sfx.vibrate(30);
    }
  }
}

function sounds(st, fresh) {
  const c = st.codenames;
  const team = ctx.myTeam();
  const first = seen.phase === null;
  if (fresh && c.last) {
    const mine = c.last.team === team;
    if (c.last.kind === "black") ctx.sfx.play("timeout");
    else ctx.sfx.play(c.last.ok ? (mine ? "correct" : "point") : "wrong");
    if (mine) ctx.sfx.vibrate(c.last.ok ? 40 : 150);
  }
  const turnKey = c.phase === "clue" ? `${c.turn}` : seen.turnKey;
  const clue = c.clue ? `${c.turn}:${c.clue.word}:${c.clue.count}` : null;
  if (!first) {
    if (c.phase === "clue" && turnKey !== seen.turnKey && seen.phase !== "setup" && !fresh) {
      ctx.sfx.play("turnSwitch");
      if (c.turnTeam === team) ctx.sfx.vibrate([30, 40, 30]);
    }
    if (c.phase === "clue" && seen.phase === "setup") ctx.sfx.play("open");
    if (c.phase === "guess" && clue !== seen.clue) {
      ctx.sfx.play("reveal");
      if (c.turnTeam === team) ctx.sfx.vibrate([30, 40, 30]);
    }
    if (c.phase === "over" && c.winner && c.winner !== seen.winner) {
      setTimeout(() => {
        const current = ctx.getState();
        if (current?.game !== "codenames" || current.codenames.phase !== "over" || current.codenames.turn !== c.turn || current.codenames.winner !== c.winner) return;
        const won = c.winner === team;
        ctx.sfx.play(won ? "celebrate" : "wrong");
        ctx.sfx.vibrate(won ? [60, 60, 160] : 200);
        if (won) confetti(null, 90);
      }, fresh ? 900 : 0);
    }
  }
  seen.phase = c.phase;
  seen.turnKey = turnKey;
  seen.winner = c.winner;
  seen.clue = clue;
}
