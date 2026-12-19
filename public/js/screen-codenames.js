/* ==================================================================
   الشاشة الكبيرة — لعبة «الأسماء السرّية»
   التلفاز يراه الجميع: الشبكة بلا مفتاح (الخادم لا يرسله)، والمكشوف بلونه،
   وبجانبها الكلمات الباقية لكل فريق والتلميح ووقت الجاسوس.
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { codenamesLeft, codenamesMaxGuesses, CODENAMES_RULES } from "/shared/codenames.js";
import { icon, ring, fitInside } from "/js/ds.js";
import { roleReady } from "/js/role-ready.js";
import { createSpyGrid, createNotice, votersByCard } from "/js/codenames-ui.js";

let ctx = null; // { sfx, remainingMs, getState, confetti(color) }
let root = null;
let lastKey = "";
let tick = null;
let lastSec = -1;
let clockRing = null;
let grid = null;
let notice = null;
let wrapEl = null;
const seen = { phase: null, turn: -1, winner: null, clue: null };

const RULE_ICONS = ["megaphone", "ban", "close", "warning", "target", "trophy"];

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

export function initCodenamesScreen(context) {
  ctx = context;
  root = document.getElementById("codenamesScreen");
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderCodenamesScreen(st) {
  if (!root || !st) return;
  const c = st.codenames;
  const name = tName(st);
  if (st.session?.readiness?.game === "codenames") {
    lastKey = "";
    sideEl?.dsFit?.disconnect();
    clockRing = grid = layout = notice = null;
    root.replaceChildren(withIcon("h1", "ds-title", "lock", "الأسماء السرّية"), roleReady(st));
    return;
  }
  const fresh = notice?.check(c, name);
  sounds(st, fresh);
  const key = JSON.stringify([c.phase, c.turnTeam, c.clue, c.guesses, c.winner, st.teams, c.spies, c.cards.length && c.cards[0].word, c.clueMode]);
  if (key !== lastKey) {
    lastKey = key;
    draw(st);
  }
  updateGrid(st);
  updateClock(st);
}

function updateGrid(st) {
  if (!grid || st?.game !== "codenames") return;
  const c = st.codenames;
  grid.update(c.cards, { voters: votersByCard(st), flash: notice?.flash, reveal: c.phase === "over" });
}

function teamBox(st, k) {
  const c = st.codenames;
  const live = c.phase === "clue" || c.phase === "guess";
  const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
  box.classList.toggle("is-turn", live && c.turnTeam === k);
  box.classList.toggle("is-waiting", live && c.turnTeam !== k);
  box.append($("span", "ds-team-name", tName(st)(k)), $("span", "ds-score", String(codenamesLeft(c)[k])), $("span", "ds-team-meta", "كلمات باقية"));
  return box;
}

function banner(tone, iconName, text, sub) {
  const b = $("div", `ds-banner ds-banner--sm ds-banner--${tone}`);
  const ic = $("span", "ds-banner-icon");
  ic.appendChild(icon(iconName));
  const t = $("span", "ds-banner-text");
  t.append($("span", "", text));
  if (sub) t.append($("span", "ds-banner-sub", sub));
  b.append(ic, t);
  return b;
}

function clueEl(c) {
  const el = $("span", `ds-clue ds-clue--team ds-team-${c.turnTeam}`);
  if (c.clue.word) el.append($("span", "ds-clue-word", c.clue.word));
  el.append($("span", "ds-clue-count", String(c.clue.count)));
  return el;
}

/** الشبكة وإشعارها يبقيان عبر إعادة الرسم (كي لا يضيع إشعار كشفٍ أنهى الدور). */
let layout = null;
let sideEl = null;
function ensureLayout(st) {
  if (layout && root.contains(layout)) return;
  root.replaceChildren();
  layout = $("div", "ds-tvspy");
  layout.style.gridRow = "1 / -1";
  wrapEl = $("div", "ds-spywrap");
  const g = $("div", "ds-spygrid");
  wrapEl.appendChild(g);
  notice = createNotice(wrapEl, { onEnd: () => updateGrid(ctx.getState()) });
  notice.check(st.codenames, tName(st)); // ما كُشف قبل ظهور الشبكة لا يُعلَن
  grid = createSpyGrid(g);
  sideEl = $("div", "ds-tvspy-side ds-fit");
  layout.append(wrapEl, sideEl);
  root.appendChild(layout);
}

function draw(st) {
  const c = st.codenames;
  const name = tName(st);
  clockRing = null;

  if (c.phase === "setup" || !c.cards.length) {
    sideEl?.dsFit?.disconnect();
    root.replaceChildren();
    layout = null;
    grid = null;
    notice = null;
    const main = $("div", "ds-tvbody");
    main.style.gridRow = "1 / -1";
    const rules = $("div", "ds-rules");
    CODENAMES_RULES.forEach((text, i) => {
      const d = $("div", `ds-rule ds-pop-in${i === 3 ? " ds-rule--foul" : ""}`);
      d.style.setProperty("--i", i);
      const badge = $("span", "ds-rule-icon");
      badge.appendChild(icon(RULE_ICONS[i]));
      d.append(badge, $("span", "ds-rule-text", text));
      rules.appendChild(d);
    });
    const spies = $("div", "ds-cluster ds-cluster--center");
    for (const k of ["a", "b"]) {
      spies.appendChild(withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${k}`, "eye", c.spies[k] ? `جاسوس ${name(k)}: ${c.spies[k].name}` : `${name(k)}: بلا جاسوس بعد`));
    }
    main.append(withIcon("h1", "ds-title", "lock", "الأسماء السرّية"), rules, spies, $("p", "ds-text ds-text--dim", "بانتظار الحكم لبدء الخريطة…"));
    root.appendChild(main);
    return;
  }

  ensureLayout(st);
  const side = sideEl;
  side.replaceChildren();
  side.appendChild(withIcon("h3", "ds-title ds-title--sm", "lock", "الأسماء السرّية"));
  const duo = $("div", "ds-duo");
  duo.append(teamBox(st, "a"), teamBox(st, "b"));
  side.appendChild(duo);

  if (c.phase === "clue") {
    const spy = c.spies[c.turnTeam];
    side.appendChild(withIcon("span", `ds-pill ds-pill--team ds-team-${c.turnTeam}`, "eye", `${spy?.name || "الجاسوس"} يفكّر`));
    if (c.timer.total) {
      const r = $("div", "ds-ring");
      r.style.alignSelf = "center";
      r.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ds-ring-bg" cx="50" cy="50" r="46"></circle><circle class="ds-ring-fg" cx="50" cy="50" r="46"></circle></svg><span class="ds-ring-num">—</span>`;
      side.appendChild(r);
      clockRing = ring(r);
    }
    side.appendChild(
      c.clueMode === "voice"
        ? banner("info", "megaphone", `دور ${name(c.turnTeam)}`, c.participants ? "الجاسوس يقول التلميح ويسجّل العدد من جواله" : "الجاسوس يقول التلميح بصوت عالٍ")
        : banner("info", "pen", `دور ${name(c.turnTeam)}`, "الجاسوس يكتب التلميح في جواله")
    );
    if (!c.timer.running && c.timer.remaining) side.appendChild(banner("info", "pause", "متوقف مؤقتاً"));
  }

  if (c.phase === "guess") {
    if (c.clue.by) side.appendChild(withIcon("span", `ds-pill ds-pill--team ds-team-${c.turnTeam}`, "megaphone", `${c.clue.by} أعطى التلميح`));
    side.appendChild(clueEl(c));
    const left = codenamesMaxGuesses(c) - c.guesses;
    side.appendChild(withIcon("span", "ds-pill ds-pill--dark", "target", `باقي ${left} ${left === 1 ? "تخمين" : "تخمينات"}`));
    side.appendChild(banner("info", "users", `${name(c.turnTeam)} يتناقشون`, "رشّحوا من جوالاتكم"));
  }

  if (c.phase === "over") {
    side.appendChild(icon("trophy", "ds-trophy ds-float"));
    side.appendChild($("h2", "ds-title ds-pop-in", `فاز ${name(c.winner)}!`));
    side.appendChild($("p", "ds-hint", c.winReason === "black" ? "الخصم كشف البطاقة السوداء" : "كشف كل كلماته"));
    side.appendChild(withIcon("span", `ds-pill ds-pill--team ds-team-${c.winner}`, "star", "+1 نقطة للسهرة"));
  }
  fitInside(side);
}

function updateClock(st) {
  const c = st?.game === "codenames" && st.codenames;
  const live = c && c.phase === "clue" && c.timer.running;
  if (live && !tick) tick = setInterval(() => updateClock(ctx.getState()), 200);
  else if (!live && tick) {
    clearInterval(tick);
    tick = null;
  }
  if (!c || !clockRing) return;
  const ms = c.timer.running ? ctx.remainingMs(c.timer) : c.timer.remaining;
  const secs = Math.max(0, Math.ceil((ms || 0) / 1000));
  clockRing.set((ms || 0) / 1000, Math.max(1, c.timer.total));
  if (live && secs !== lastSec) {
    lastSec = secs;
    if (secs > 0 && secs <= 5) ctx.sfx.play("tickUrgent");
  }
}

function sounds(st, fresh) {
  const c = st.codenames;
  const first = seen.phase === null;
  if (fresh && c.last) {
    if (c.last.kind === "black") ctx.sfx.play("timeout");
    else ctx.sfx.play(c.last.ok ? "correct" : "wrong");
  }
  if (!first) {
    const clueKey = c.clue ? `${c.turn}:${c.clue.word}:${c.clue.count}` : null;
    if (c.phase === "guess" && clueKey !== seen.clue) ctx.sfx.play("reveal");
    if (c.phase === "clue" && c.turn !== seen.turn && seen.phase !== "setup" && !fresh) ctx.sfx.play("turnSwitch");
    if (c.phase === "clue" && seen.phase === "setup") ctx.sfx.play("open");
    if (c.phase === "over" && c.winner && c.winner !== seen.winner) {
      setTimeout(() => {
        const current = ctx.getState();
        if (current?.game !== "codenames" || current.codenames.phase !== "over" || current.codenames.turn !== c.turn || current.codenames.winner !== c.winner) return;
        ctx.sfx.play("gameWin");
        ctx.confetti?.(getComputedStyle(document.documentElement).getPropertyValue(`--team-${c.winner}`).trim());
      }, fresh ? 900 : 0);
    }
  }
  seen.phase = c.phase;
  seen.turn = c.turn;
  seen.winner = c.winner;
  seen.clue = c.clue ? `${c.turn}:${c.clue.word}:${c.clue.count}` : null;
}
