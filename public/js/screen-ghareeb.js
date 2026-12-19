import {
  el, withIcon, nameOf, otherTeam, teamName, teamPill, historyEntry, historyOf, oddBanners, ffaWinner,
} from "./ghareeb-ui.js";
import { roleReady, deadlinePill } from "./role-ready.js";
import { fitInside } from "./ds.js";

/* =========================================================================
   في بينا غريب — شاشة التلفاز
   لا تُعرض الكلمة هنا أبداً أثناء اللعب: التلفاز يراه الجميع، والغريب لا يجب
   أن يعرف أنه غريب. الكشف الكامل يحدث فقط في شاشة النهاية.
   ========================================================================= */


function bigTitle(name, text) {
  return withIcon("h1", "ds-title", name, text);
}

function line(text, dim = false) {
  return el("p", `ds-text${dim ? " ds-text--dim" : ""}`, text);
}

function pill(tone, name, text, large = false) {
  return withIcon("span", `ds-pill${large ? " ds-pill--lg" : ""} ds-pill--${tone}`, name, text);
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

function members(state, team) {
  const ids = state.ghareeb.participants;
  return Object.values(state?.players || {}).filter((p) => p && p.team === team && (!ids || ids.includes(p.id)));
}

/* قوانين اللعبة: شرائح تتبدّل وحدها (ثلاث بطاقات في كل شريحة) */
const RULES = [
  ["eye", "كل لاعب يرى كلمته على جواله"],
  ["hush", "الغريب يرى كلمة قريبة مختلفة"],
  ["question", "لا أحد يعرف الغريب — ولا هو نفسه"],
  ["chat", "المسؤول يضغط «أجبت» ثم السائل «سألت»"],
  ["users", "السؤال يكون للفريق الآخر"],
  ["target", "التصويت يُفتح من الدور الثالث"],
  ["lock", "الاختيارات سرّية حتى تُحسم الجولة"],
  ["hash", "الأغلبية = نصف الفريق + واحد"],
  ["warning", "التصويت الخطأ يحرق محاولة"],
  ["bolt", "لكل فريق محاولتان"],
  ["swap", "إصابة الفريقين معاً = مرحلة ثانية"],
  ["trophy", "من يكشف الغريب يكسب النقطة"],
];
let rulesPage = 0;
let rulesTimer = null;

function showRulesPage() {
  const grid = document.getElementById("gbRules");
  const pager = document.getElementById("gbPager");
  if (!grid || !pager) return stopRules();
  grid.replaceChildren();
  RULES.slice(rulesPage * 3, rulesPage * 3 + 3).forEach(([ic, text], i) => {
    const card = el("div", "ds-rule ds-pop-in");
    card.style.setProperty("--i", i);
    card.appendChild(withIcon("span", "ds-rule-icon", ic));
    card.appendChild(el("span", "ds-rule-text", text));
    grid.appendChild(card);
  });
  [...pager.children].forEach((s, i) => s.classList.toggle("is-on", i === rulesPage));
  rulesPage = (rulesPage + 1) % (RULES.length / 3);
}

function stopRules() {
  clearInterval(rulesTimer);
  rulesTimer = null;
}

function renderRulesSlides(host) {
  const grid = el("div", "ds-rules");
  grid.id = "gbRules";
  const pager = el("div", "ds-pager");
  pager.id = "gbPager";
  for (let i = 0; i < RULES.length / 3; i++) pager.appendChild(el("span"));
  host.append(bigTitle("scroll", "قوانين «في بينا غريب»"), grid, pager);
  rulesPage = 0;
  showRulesPage();
  if (!rulesTimer) rulesTimer = setInterval(showRulesPage, 4000);
}

/* سجل التصويتات بعد الحسم: تصويت واحد في الصفحة، ويتبدّل وحده بحركة خروج ثم دخول */
const PAGE_MS = 9000;
const OUT_MS = 220; // مدة الخروج (--dur-2)
const IN_MS = 420; // مدة الدخول (--dur-3)
let historyPage = 0;
let historyKey = "";
let historyTimer = null;
let swapTimer = null;
let enteredAt = 0; // متى بدأ دخول الصفحة الحالية
let leftAt = 0; // متى بدأ خروجها (٠ = لا تخرج)
let historyCard = null;
let lastState = null;

function stopHistory() {
  clearInterval(historyTimer);
  clearTimeout(swapTimer);
  historyTimer = null;
  historyKey = "";
  historyCard = null;
  leftAt = 0;
}

/** يشغّل حركة على البطاقة، ويكملها من منتصفها إن أُعيد الرسم أثناءها. */
function animate(card, cls, since) {
  card.style.setProperty("--lag", `${since - Date.now()}ms`);
  card.classList.add(cls);
}

function turnPage() {
  const layer = document.getElementById("ghareebScreen");
  if (!layer || layer.hidden) return stopHistory();
  leftAt = Date.now();
  if (historyCard) {
    historyCard.classList.remove("ds-swap-in");
    animate(historyCard, "ds-swap-out", leftAt);
  }
  swapTimer = setTimeout(() => {
    historyPage += 1;
    leftAt = 0;
    enteredAt = Date.now();
    renderGhareebScreen(lastState);
  }, OUT_MS);
}

function renderHistory(host, state, list) {
  if (!list.length) return stopHistory();
  const key = `${state.ghareeb.phase}:${list.length}`;
  if (key !== historyKey) {
    stopHistory();
    historyKey = key;
    historyPage = 0;
    enteredAt = Date.now();
    if (list.length > 1) historyTimer = setInterval(turnPage, PAGE_MS);
  }
  const i = historyPage % list.length;
  historyCard = historyEntry(state, list[i], { columns: true });
  if (leftAt) animate(historyCard, "ds-swap-out", leftAt);
  else if (Date.now() - enteredAt < IN_MS) animate(historyCard, "ds-swap-in", enteredAt);
  host.appendChild(historyCard);
  if (list.length > 1) {
    const pager = el("div", "ds-pager");
    list.forEach((_, n) => pager.appendChild(el("span", n === i ? "is-on" : null)));
    host.appendChild(pager);
  }
}

export function hideGhareebScreen() {
  document.querySelector("#ghareebScreen .ds-fit")?.dsFit?.disconnect();
  stopRules();
  stopHistory();
  lastState = null;
}

export function renderGhareebScreen(state, now = Date.now) {
  lastState = state;
  const host = document.getElementById("ghareebScreen");
  if (!host) return;
  const g = state?.ghareeb;
  host.querySelector(".ds-fit")?.dsFit?.disconnect();
  host.replaceChildren();
  if (!g) return;

  if (g.phase !== "setup" && g.phase !== "rules") stopRules();
  if (g.phase !== "result" && g.phase !== "over") stopHistory();
  if (state.session?.readiness?.game === "ghareeb") {
    stopRules();
    host.append(bigTitle("eye", "في بينا غريب"), roleReady(state));
    return;
  }

  if (g.phase === "setup" || !g.phase) {
    renderRulesSlides(host);
    host.appendChild(line("الحكم يجهّز الجولة…", true));
    return;
  }

  // الترويسة في الصف الأول، وكل ما بعدها في جسم متوسّط يملأ الباقي
  host.appendChild(renderTop(state, g));
  const body = el("div", "ds-tvbody");
  host.appendChild(body);
  if (g.until) body.appendChild(deadlinePill(g.until, now));
  renderBody(body, state, g);
}

function renderBody(host, state, g) {
  if (g.phase === "rules") {
    renderRulesSlides(host);
    host.appendChild(line("اسألوا، لاحظوا، ثم صوّتوا في السرّ.", true));
    return;
  }

  if (g.phase === "deal") {
    host.appendChild(bigTitle("gift", "وُزّعت الكلمات"));
    host.appendChild(line("انظروا إلى جوالاتكم: كل واحد يرى كلمته وحده، ثم تختفي."));
    return;
  }

  if (g.phase === "turn") {
    host.appendChild(bigTitle("chat", `الدور ${g.n}`));
    host.appendChild(renderTurnPair(state, g));
    if (g.lastResult && !g.lastResult.winner) {
      host.appendChild(banner("danger", "warning", g.lastResult.reason || "لم يكتمل أي تصويت"));
    }
    host.appendChild(
      line(g.answered ? `أجاب ${nameOf(state, g.targetId)} — بانتظار «سألت»` : `بانتظار «أجبت» من ${nameOf(state, g.targetId)}`, true),
    );
    if (g.n < 3) host.appendChild(line("من الدور الثالث يُفتح التصويت.", true));
    else host.appendChild(line("لطلب التصويت اضغط مطوّلاً على الزر في جوالك.", true));
    return;
  }

  if (g.phase === "vote") {
    host.appendChild(bigTitle("lock", "التصويت مفتوح"));
    host.appendChild(renderCaller(state, g));
    host.appendChild(banner("danger", "lock", "صوّتوا في السرّ", "تُكشف الاختيارات حين تُحسم الجولة."));
    host.appendChild(renderVoteProgress(state, g));
    return;
  }

  if (g.phase === "guess") {
    host.appendChild(bigTitle("eye", "الغريب نجا!"));
    host.appendChild(line("له محاولة واحدة لتخمين الكلمة الحقيقية…"));
    return;
  }

  if (g.phase === "p2") {
    host.appendChild(bigTitle("bolt", "المرحلة الثانية"));
    if (g.voteReason) host.appendChild(line(g.voteReason));
    host.appendChild(
      banner("danger", "bolt", "كل فريق يسمّي الغريب الذي داخله هو", "محاولة واحدة فقط: من يصيب يكسب النقطة ومن يخطئ يخسرها."),
    );
    host.appendChild(renderVoteProgress(state, g));
    return;
  }

  if (g.phase === "result" || g.phase === "over") {
    const over = g.phase === "over";
    const r = g.lastResult || {};
    const wrap = el("div", "ds-fit");
    const info = el("div", "ds-cluster ds-cluster--center ds-cluster--tight");
    info.appendChild(
      withIcon("h1", "ds-title ds-title--xs", over || r.winner ? "trophy" : "info", over ? " انتهت اللعبة" : ` ${r.reason || "انتهت الجولة"}`),
    );
    info.appendChild(pill("dark", "shapes", ` الكلمة كانت: ${g.word || "—"}`, true));
    if (g.mode === "ffa") info.appendChild(pill("coral", "crown", ` الفائز: ${ffaWinner(over ? g.winner : r.winner)}`, true));
    wrap.appendChild(info);
    if (g.participants && r.reason) wrap.appendChild(line(r.reason));
    wrap.appendChild(oddBanners(state, g, { columns: true }));
    renderHistory(wrap, state, historyOf(g, over ? null : r.n));
    host.appendChild(wrap);
    fitInside(wrap);
  }
}

/** من طلب التصويت الجاري. */
function renderCaller(state, g) {
  const row = el("div", "ds-cluster ds-cluster--center ds-cluster--tight");
  if (!g.calledBy) {
    row.appendChild(pill("sun", "judge", " فتح الحكم التصويت", true));
    return row;
  }
  const { name, team } = g.calledBy;
  if (team === "a" || team === "b") {
    row.appendChild(withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${team}`, "target", ` طلب التصويت: ${name} (${teamName(state, team)})`));
  } else row.appendChild(pill("sun", "target", ` طلب التصويت: ${name}`, true));
  return row;
}

function renderTop(state, g) {
  const top = el("div", "ds-cluster ds-cluster--center ds-cluster--tight");
  top.appendChild(pill("sky", "eye", g.mode === "ffa" ? " الكل ضد الكل" : " بالفرق"));
  if (g.fieldName) top.appendChild(pill("dark", "shapes", ` ${g.fieldName}`));
  if (g.mode === "teams") {
    for (const team of ["a", "b"]) {
      const text = ["turn", "vote", "p2"].includes(g.phase) ? `· نقاط ${g.points?.[team] ?? 0} · محاولات ${g.chances?.[team] ?? 0}` : `· نقاط ${g.points?.[team] ?? 0}`;
      top.appendChild(teamPill(state, team, { iconName: "crown", text }));
    }
  }
  return top;
}

function renderTurnPair(state, g) {
  const row = el("div", "ds-cluster ds-cluster--center");
  const side = (id, team) => {
    const box = el("div", "ds-stack ds-stack--tight ds-center");
    box.appendChild(withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${team}`, "user", ` ${nameOf(state, id)}`));
    if (g.mode !== "ffa") box.appendChild(teamPill(state, team));
    return box;
  };
  row.appendChild(side(g.askerId, g.askTeam || "a"));
  row.appendChild(withIcon("span", "ds-title ds-title--sm", "arrow"));
  row.appendChild(side(g.targetId, state.players[g.targetId]?.team || otherTeam(g.askTeam || "a")));
  return row;
}

function renderVoteProgress(state, g) {
  const grid = el("div", "ds-cluster ds-cluster--center");
  const count = (list) => Array.isArray(list) ? list.length : Object.keys(list || {}).length;
  if (g.mode === "ffa") {
    const total = g.participants?.length ?? Object.values(state?.players || {}).filter((p) => !p.pseudo).length;
    grid.appendChild(pill("sky", "users", ` صوّت ${count(g.voted?.all)} من ${total}`, true));
    return grid;
  }
  for (const team of ["a", "b"]) {
    grid.appendChild(teamPill(state, team, { text: `: ${count(g.voted?.[team])} / ${members(state, team).length}`, large: true }));
  }
  return grid;
}
