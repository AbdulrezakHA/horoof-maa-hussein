import { icon } from "./ds.js";
import { GHAREEB_GUESS_MAX, validGhareebGuess } from "/shared/ghareeb.js";
import { roleReady, deadlinePill } from "./role-ready.js";
import { fitWhileTyping, keepTyping } from "./draw-view.js";
import {
  el, nameOf, otherTeam, playerTag, teamPill, historyEntry, historyOf, oddBanners, ffaWinner,
} from "./ghareeb-ui.js";

/* =========================================================================
   في بينا غريب — جوال اللاعب
   كل الجوالات متطابقة تماماً: كل لاعب يرى كلمته هو فقط، ولا يظهر على الشاشة
   أي شيء يدلّ على الغريب — ولا الغريب نفسه يعرف أنه غريب.
   ========================================================================= */

let phone = {};
let hidden = true;
let resetTyping;

function withIcon(tag, cls, name, text) {
  const node = el(tag, cls);
  const svg = name ? icon(name) : null;
  if (svg) node.appendChild(svg);
  if (text != null) node.appendChild(document.createTextNode(text));
  node.appendChild(document.createTextNode(""));
  return node;
}

function btn(label, cls, onClick, opts = {}) {
  const node = withIcon("button", ["ds-btn", cls].filter(Boolean).join(" "), opts.iconName || "", label);
  node.type = "button";
  if (opts.disabled) node.disabled = true;
  node.addEventListener("click", onClick);
  return node;
}

function banner(tone, name, text, sub) {
  const node = el("div", `ds-banner ds-banner--${tone}`);
  node.appendChild(withIcon("span", "ds-banner-icon", name || "info"));
  const box = el("div", "ds-banner-text");
  box.appendChild(el("span", null, text));
  if (sub) box.appendChild(el("span", "ds-banner-sub", sub));
  node.appendChild(box);
  return node;
}

function pill(tone, name, text) {
  return withIcon("span", `ds-pill ds-pill--${tone}`, name, text);
}

function myId() {
  const me = phone.me;
  return typeof me === "string" ? me : me?.id || "";
}

function myTeam(state, g) {
  const team = typeof phone.myTeam === "function" ? phone.myTeam() : phone.myTeam;
  if (team === "a" || team === "b") return team;
  if (g?.myTeam === "a" || g?.myTeam === "b") return g.myTeam;
  const me = myId();
  const teamFromState = state?.players?.[me]?.team;
  return teamFromState === "a" || teamFromState === "b" ? teamFromState : null;
}

function submit(t, g, fields = {}) {
  phone.sendRaw({ t, n: g.n, ballotId: g.ballotId, ...fields });
}

function send(type, targetId, g) {
  submit(type, g, { targetId: targetId || "" });
  phone?.sfx?.play?.("click");
}

function roster(state, team) {
  const ids = state.ghareeb.participants;
  return Object.values(state?.players || {}).filter(p => p && (!team || p.team === team) && (!ids || ids.includes(p.id)));
}

function hasVoted(state, g, team) {
  const me = myId();
  if (!me) return false;
  if (g.mode === "ffa") return Array.isArray(g.voted?.all) && g.voted.all.includes(me);
  if (!team) return false;
  return Array.isArray(g.voted?.[team]) && g.voted[team].includes(me);
}

/* ------------------------------ الرسم ------------------------------ */

export function initGhareebPhone(context) {
  phone = context || {};
}

/* زر «اطلب التصويت» أسفل الشاشة: ضغط مطوّل لثانية ونصف كي لا يُضغط بالخطأ */
const HOLD_MS = 1500;
let voteDock = null;
let holdTimer = null;

function ensureVoteDock() {
  if (voteDock) return voteDock;
  voteDock = el("button", "ds-btn ds-btn--primary ds-btn--lg ds-dock");
  voteDock.type = "button";
  voteDock.hidden = true;
  const label = el("span", null, "اطلب التصويت — اضغط مطوّلاً");
  voteDock.append(icon("target"), label);
  const start = (e) => {
    e.preventDefault();
    if (holdTimer) return;
    label.textContent = "استمر بالضغط…";
    voteDock.setAttribute("aria-pressed", "true");
    const round = phone.getState().ghareeb;
    holdTimer = setTimeout(() => {
      holdTimer = null;
      voteDock.removeAttribute("aria-pressed");
      label.textContent = "اطلب التصويت — اضغط مطوّلاً";
      submit("ghareebVoteRequest", round);
      phone?.sfx?.play?.("click");
      navigator.vibrate?.(40);
    }, HOLD_MS);
  };
  const stop = () => {
    clearTimeout(holdTimer);
    holdTimer = null;
    voteDock.removeAttribute("aria-pressed");
    label.textContent = "اطلب التصويت — اضغط مطوّلاً";
  };
  voteDock.addEventListener("pointerdown", start);
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) voteDock.addEventListener(ev, stop);
  voteDock.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.appendChild(voteDock);
  return voteDock;
}

export function hideGhareebDock() {
  if (!voteDock) return;
  if (holdTimer) voteDock.dispatchEvent(new Event("pointercancel"));
  voteDock.hidden = true;
}

export function renderGhareebPhone(state) {
  const host = document.getElementById("ghareebPhone");
  if (!host) return;
  const g = state?.ghareeb;
  const dock = ensureVoteDock();
  const watching = g?.participants && !g.participants.includes(myId());
  if (g && !watching && !g.awaiting && !g.paused && g.phase === "turn" && g.n >= 3) dock.hidden = false;
  else hideGhareebDock();
  const previous = host.querySelector("input");
  const typing = previous && previous === document.activeElement;
  resetTyping ||= fitWhileTyping(host, ":scope > .ds-pill--sun");
  resetTyping();
  host.replaceChildren();
  if (!g) return;

  const team = myTeam(state, g);
  if (["setup", "rules", "over", "result"].includes(g.phase)) hidden = true;
  if (state.session?.readiness?.game === "ghareeb") {
    hidden = true;
    host.appendChild(roleReady(state, phone));
    if (g.phase !== "setup") return;
  }
  if (g.until) host.appendChild(deadlinePill(g.until, phone.now));

  if (g.phase === "setup" || g.phase === "rules") {
    if (!state.session?.readiness) host.appendChild(banner("info", "timer", "انتظر الحكم…", "سيوزّع الكلمات بعد قليل."));
    const rules = el("div", "ds-card ds-stack ds-stack--tight");
    rules.appendChild(withIcon("h3", "ds-card-title", "scroll", " قوانين اللعبة"));
    for (const t of [
      "كل لاعب يرى كلمته على جواله، والغريب يرى كلمة قريبة مختلفة.",
      "لا أحد يعرف من الغريب — ولا الغريب نفسه.",
      "نسأل بعضنا بالدور: المسؤول يضغط «أجبت» ثم السائل «سألت».",
      "من الدور الثالث يُفتح التصويت، ولا تُكشف الاختيارات حتى تُحسم الجولة.",
      ...(g.mode === "ffa" ? ["صوّتوا لاكتشاف الغريب. إذا أخرجتم بريئاً يفوز الغريب."] : ["الأغلبية نصف الفريق + واحد. التصويت الخطأ يحرق إحدى محاولتين.", "من يكشف غريب الخصم يكسب النقطة."]),
    ]) rules.appendChild(el("p", "ds-text", t));
    host.appendChild(rules);
    return;
  }

  // حُسمت الجولة أو انتهت اللعبة: يُكشف للجميع الغريب وكل التصويتات
  if (g.phase === "over" || g.phase === "result") {
    renderRevealPhone(host, state, g);
    return;
  }

  // كلمة اللاعب — تظهر له وحده
  if (watching) {
    host.appendChild(banner("info", "eye", "تابع المباراة على التلفاز", "يمكنك المشاركة في المباراة التالية"));
    return;
  }
  host.appendChild(renderWordCard(state, g, team));

  if (g.phase === "deal") {
    host.appendChild(banner("info", "lock", "لا تُظهر جوالك لأحد", "اضغط على الكلمة لإخفائها في أي لحظة."));
    return;
  }

  if (g.phase === "turn") {
    renderTurnPhone(host, state, g);
    return;
  }

  if (g.phase === "vote") {
    host.appendChild(
      banner("danger", "lock", "التصويت مفتوح", "لا يرى اللاعبون اختيارك حتى تُحسم الجولة."),
    );
    host.appendChild(renderVoteStatus(state, g));
    const done = hasVoted(state, g, team);
    if (done) {
      host.appendChild(banner("success", "check", "تم تسجيل تصويتك", "لا يمكنك التغيير. انتظر بقية اللاعبين."));
      return;
    }
    const targets =
      g.mode === "ffa"
        ? roster(state).filter(p => p.id !== myId())
        : roster(state, otherTeam(team));
    host.appendChild(renderTargets(state, g, targets, "ghareebVote"));
    return;
  }

  if (g.phase === "p2") {
    if (g.voteReason) host.appendChild(el("p", "ds-text", g.voteReason));
    host.appendChild(
      banner("danger", "bolt", "المرحلة الثانية", "سمِّ الغريب الذي داخلكم — محاولة واحدة فقط، فاختاروا بحكمة."),
    );
    host.appendChild(renderVoteStatus(state, g));
    const done = hasVoted(state, g, team);
    if (done) {
      host.appendChild(banner("success", "check", "تم تسجيل تصويتك", "انتظر بقية الفريق."));
      return;
    }
    const targets = roster(state, team).filter((p) => p.id !== myId());
    host.appendChild(renderTargets(state, g, targets, "ghareebP2Vote"));
    return;
  }

  if (g.phase === "guess") {
    if (g.participants) {
      if (!g.canGuess) return host.appendChild(banner("info", "eye", "الغريب نجا هذه الجولة", "بانتظار تخمينه من جواله…"));
      const input = el("input", "ds-input");
      input.placeholder = "ما الكلمة الأساسية؟";
      input.maxLength = GHAREEB_GUESS_MAX;
      input.value = previous?.value || "";
      const sendGuess = btn("أرسل التخمين", "ds-btn--primary", () => {
        if (validGhareebGuess(input.value)) submit("ghareebGuess", g, { word: input.value });
      });
      input.oninput = () => { sendGuess.disabled = !validGhareebGuess(input.value); };
      input.oninput();
      const form = el("form", "ds-stack ds-stack--tight");
      keepTyping(input, sendGuess);
      form.onsubmit = e => {
        e.preventDefault();
        sendGuess.click();
      };
      form.append(input, sendGuess);
      host.append(banner("info", "eye", "أنت الغريب!", "لك محاولة واحدة"), form);
      if (typing) input.focus();
      return;
    }
    host.appendChild(banner("info", "eye", "الغريب نجا هذه الجولة", "الحكم يسجّل تخمينه الآن."));
  }
}

/* دوري: «أجبت» للمسؤول أولاً، ثم يُفتح «سألت» للسائل وينتقل الدور وحده */
function renderTurnPhone(host, state, g) {
  const me = myId();
  const asker = nameOf(state, g.askerId);
  const target = nameOf(state, g.targetId);
  const act = (t) => {
    submit(t, g);
    phone?.sfx?.play?.("click");
  };
  const bigBtn = (label, iconName, t, disabled = false) =>
    btn(label, "ds-btn--primary ds-btn--lg ds-btn--block", () => act(t), { iconName, disabled });

  if (g.askerId === me) {
    host.appendChild(banner("success", "chat", "دورك في السؤال!", `اسأل ${target} سؤالاً عن الكلمة.`));
    host.appendChild(bigBtn("سألت", "check", "ghareebAsked", !g.answered));
    host.appendChild(el("p", "ds-hint", g.answered ? `أجاب ${target} — اضغط «سألت» لينتقل الدور.` : `يُفتح الزر بعد أن يضغط ${target} «أجبت».`));
  } else if (g.targetId === me) {
    host.appendChild(banner("info", "chat", "دورك في الإجابة", `${asker} يسألك الآن.`));
    host.appendChild(bigBtn(g.answered ? "سُجّلت إجابتك" : "أجبت", "check", "ghareebAnswered", g.answered));
    if (g.answered) host.appendChild(el("p", "ds-hint", `بانتظار ${asker} ليضغط «سألت».`));
  } else {
    host.appendChild(banner("info", "timer", "استمع للأسئلة", `${asker} يسأل ${target}.`));
  }

  if (g.lastResult && !g.lastResult.winner) host.appendChild(banner("danger", "warning", g.lastResult.reason || "لم يكتمل أي تصويت"));
  if (g.n >= 3) {
    host.appendChild(el("p", "ds-hint", "يمكنك طلب التصويت من الزر أسفل الشاشة."));
    // مساحة تحت المحتوى كي لا يغطّي زر طلب التصويت شيئاً
    host.appendChild(el("div", "ds-dock-space"));
  }
}

function renderVoteStatus(state, g) {
  const box = el("div", "ds-cluster ds-cluster--tight");
  if (g.calledBy) {
    box.appendChild(el("span", "ds-hint", "طلب التصويت:"));
    box.appendChild(playerTag(g.calledBy.name, g.calledBy.team));
  }
  const everyone = g.participants || Object.values(state?.players || {}).filter((p) => p && !p.pseudo);
  const done = g.mode === "ffa" ? g.voted?.all?.length || 0 : (g.voted?.a?.length || 0) + (g.voted?.b?.length || 0);
  box.appendChild(pill("sun", "users", ` صوّت ${done} من ${everyone.length}`));
  return box;
}

function renderRevealPhone(host, state, g) {
  const over = g.phase === "over";
  const r = g.lastResult || {};
  if (!over || g.participants) host.appendChild(banner(r.winner ? "success" : "info", r.winner ? "trophy" : "info", r.reason || "انتهت الجولة"));
  host.appendChild(withIcon("h2", "ds-title ds-title--xs", "shapes", ` الكلمة كانت: ${g.word || "—"}`));
  host.appendChild(oddBanners(state, g));

  const winner = over ? g.winner : r.winner;
  if (g.mode === "ffa") host.appendChild(pill("coral", "crown", ` الفائز: ${ffaWinner(winner)}`));
  else {
    const score = el("div", "ds-cluster ds-cluster--tight");
    for (const team of ["a", "b"]) score.appendChild(teamPill(state, team, { iconName: "crown", text: String(g.points?.[team] ?? 0) }));
    host.appendChild(score);
  }

  const history = historyOf(g, over ? null : r.n);
  if (g.participants && history.length) {
    const details = el("details", "ds-card");
    details.appendChild(el("summary", "ds-label", `تفاصيل التصويت (${history.length})`));
    for (const h of history) details.appendChild(historyEntry(state, h));
    host.appendChild(details);
  } else for (const h of history) host.appendChild(historyEntry(state, h));
}

function renderWordCard(state, g, team) {
  const card = el("div", "ds-card ds-stack ds-stack--tight");
  card.appendChild(withIcon("span", "ds-pill ds-pill--dark", "eye", " كلمتك"));
  card.appendChild(el("div", "ds-word", hidden ? "•••" : g.myWord || "—"));
  card.appendChild(
    btn(hidden ? "أظهر كلمتي" : "أخفِ كلمتي", "ds-btn--sm", () => {
      hidden = !hidden;
      renderGhareebPhone(phone?.getState?.());
    }, { iconName: hidden ? "eye" : "hush" }),
  );
  if (team) card.appendChild(teamPill(state, team));
  return card;
}

function renderTargets(state, g, targets, type) {
  if (g.participants) targets = targets.filter(p => g.participants.includes(p.id));
  void state;
  const wrap = el("div", "ds-stack ds-stack--tight");
  if (!targets.length) {
    wrap.appendChild(banner("info", "warning", "لا يوجد من تصوّت عليه", "انتظر الحكم."));
    return wrap;
  }
  for (const p of targets) {
    wrap.appendChild(
      btn(` ${p.name || "لاعب"}`, `ds-btn--team ds-btn--block ds-team-${p.team}`, () => send(type, p.id, g), { iconName: "hand" }),
    );
  }
  wrap.appendChild(btn(" تخطّي", "ds-btn--sm", () => send(type, "", g), { iconName: "skip" }));
  return wrap;
}
