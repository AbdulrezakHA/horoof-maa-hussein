import { icon } from "./ds.js";
import {
  el, withIcon, playerTag, teamPill, teamName, nameOf, otherTeam,
  voteGroups, voteRows, historyEntry, historyOf, oddBanners, ffaWinner,
} from "./ghareeb-ui.js";

/* =========================================================================
   في بينا غريب — لوحة الحكم
   القاعدة الذهبية: لا أحد يعرف من هو الغريب… ولا الغريب نفسه. الحكم وحده.
   لذلك هذا الملف هو المكان الوحيد الذي يُعرض فيه الغريب وكلمته.
   ========================================================================= */

const MODES = [
  ["teams", "بالفرق", "لكل فريق غريب خاص به — والنقاط تُحسب لسهرة الفرق"],
  ["ffa", "الكل ضد الكل", "غريب واحد فقط — للّعب والتسلية بلا نقاط"],
];

let ctx = null;
let packs = null;
let picked = null;
let modeDraft = "teams";
let revealOdd = false;
let guessDraft = "";
let votesOpen = false; // هل طيّة «تصويتات هذه الجولة» مفتوحة؟

/* ------------------------------- أدوات ------------------------------- */

function btn(label, cls, onClick, opts = {}) {
  const node = withIcon("button", ["ds-btn", cls].filter(Boolean).join(" "), opts.iconName || "", label);
  node.type = "button";
  if (opts.disabled) node.disabled = true;
  if (opts.pressed) node.setAttribute("aria-pressed", "true");
  node.addEventListener("click", onClick);
  return node;
}

function banner(tone, iconName, text, sub) {
  const node = el("div", `ds-banner ds-banner--${tone}`);
  node.appendChild(withIcon("span", "ds-banner-icon", iconName || "info"));
  const box = el("div", "ds-banner-text");
  box.appendChild(el("span", null, text));
  if (sub) box.appendChild(el("span", "ds-banner-sub", sub));
  node.appendChild(box);
  return node;
}

function pill(tone, iconName, text) {
  return withIcon("span", `ds-pill ds-pill--${tone}`, iconName, text);
}

function title(text, iconName) {
  return withIcon("h3", "ds-section-title", iconName, text);
}

function hint(iconName, text) {
  return withIcon("p", "ds-hint", iconName, text);
}

function chip(active, iconName, text) {
  return withIcon("span", `ds-chip${active ? " ds-chip--right" : " ds-chip--skip"}`, iconName, text);
}

/* --------------------------- المجالات --------------------------- */

function loadPacks(force = false) {
  if (packs && !force) return;
  fetch("/api/ghareeb/packs")
    .then((r) => r.json())
    .then((data) => {
      packs = Array.isArray(data?.packs) ? data.packs : [];
      renderGhareeb();
    })
    .catch(() => {
      packs = [];
      renderGhareeb();
    });
}

/* ------------------------------ الرسم ------------------------------ */

export function initGhareeb(context) {
  ctx = context;
}

export function renderGhareeb() {
  const host = document.getElementById("ghareebCard");
  if (!host) return;
  const state = ctx?.getState?.();
  const g = state?.ghareeb;
  host.replaceChildren();
  if (!g) return;

  loadPacks();

  if (g.phase === "setup") {
    host.appendChild(renderSetup(state, g));
    return;
  }

  host.appendChild(renderHeader(state, g));

  if (g.phase === "rules") host.appendChild(renderRules(state, g));
  else if (g.phase === "deal") host.appendChild(renderDeal(state, g));
  else if (g.phase === "turn") host.appendChild(renderTurn(state, g));
  else if (g.phase === "vote" || g.phase === "p2") host.appendChild(renderVote(state, g));
  else if (g.phase === "guess") host.appendChild(renderGuess(state, g));
  else if (g.phase === "result") host.appendChild(renderResult(state, g));
  else if (g.phase === "over") host.appendChild(renderOver(state, g));

  // تحت لوحة المرحلة كي يبقى الإجراء المطلوب ظاهراً أولاً على الجوال
  if (!["rules", "result", "over"].includes(g.phase)) host.appendChild(renderWords(state, g));

  host.appendChild(renderFooter(state, g));
}

/* ----------------------------- الإعداد ----------------------------- */

function renderSetup() {
  const wrap = el("div", "ds-stack");
  wrap.appendChild(
    banner(
      "info",
      "eye",
      "لعبة استنتاج: الجميع يأخذ نفس الكلمة، إلا الغريب فيأخذ كلمة قريبة منها.",
      "المطلوب: اكتشافه بالأسئلة ثم بالتصويت السرّي.",
    ),
  );

  wrap.appendChild(title("طريقة اللعب", "target"));
  const seg = el("div", "ds-seg");
  for (const [id, label] of MODES) {
    const option = withIcon("button", null, id === "teams" ? "users" : "target", label);
    option.type = "button";
    if (modeDraft === id) option.setAttribute("aria-pressed", "true");
    option.addEventListener("click", () => {
      modeDraft = id;
      renderGhareeb();
    });
    seg.appendChild(option);
  }
  wrap.appendChild(seg);
  const modeHint = MODES.find((m) => m[0] === modeDraft);
  if (modeHint) wrap.appendChild(hint("info", modeHint[2]));

  wrap.appendChild(title("المجالات", "sliders"));
  wrap.appendChild(hint("shapes", "اختر المجالات التي تُسحب منها الكلمات — كل مجال فيه أزواج كلمات قريبة من بعضها."));
  const chips = el("div", "ds-cluster ds-cluster--tight");
  const chosen = picked || new Set();
  for (const pack of packs || []) {
    const isOn = chosen.has(pack.id);
    chips.appendChild(
      btn(` ${pack.name} (${pack.total})`, "ds-btn--sm", () => {
        if (!picked) picked = new Set((packs || []).map((p) => p.id));
        if (picked.has(pack.id)) picked.delete(pack.id);
        else picked.add(pack.id);
        renderGhareeb();
      }, { iconName: pack.icon || "shapes", pressed: isOn }),
    );
  }
  if (!packs || !packs.length) chips.appendChild(el("span", "ds-hint", "لا توجد مجالات — أضِفها من صفحة كلمات اللعبة."));
  wrap.appendChild(chips);

  const actions = el("div", "ds-cluster");
  actions.appendChild(
    btn("توزيع الكلمات وبدء", "ds-btn--primary", () => {
      const fields = [...(picked || new Set((packs || []).map((p) => p.id)))];
      if (!fields.length) {
        ctx?.toast?.("اختر مجالاً واحداً على الأقل", "warning");
        return;
      }
      ctx.act("ghareebNew", { mode: modeDraft, fields });
    }, { iconName: "play" }),
  );
  actions.appendChild(
    btn("تعديل الكلمات", "", () => location.assign(`/ghareeb-words?from=referee${location.search.replace("?", "&")}`), { iconName: "pen" }),
  );
  wrap.appendChild(actions);
  return wrap;
}

/* ----------------------------- الترويسة ----------------------------- */

function renderHeader(state, g) {
  const head = el("div", "ds-cluster ds-cluster--tight");
  head.appendChild(pill("sky", "eye", g.mode === "ffa" ? " الكل ضد الكل" : " بالفرق"));
  head.appendChild(pill("sky", "hash", ` الدور ${g.n || 0}`));
  if (g.mode === "teams") {
    for (const team of ["a", "b"]) {
      head.appendChild(
        teamPill(state, team, { text: `· نقاط ${g.points?.[team] ?? 0} · محاولات ${g.chances?.[team] ?? 0} · طلبات ${g.requests?.[team] ?? 0}` }),
      );
    }
  }
  return head;
}

/* ------------- الغريب وكلمات اللاعبين (للحكم وحده، في كل المراحل) ------------- */

function renderWords(state, g) {
  const box = el("div", "ds-stack ds-stack--tight");
  box.appendChild(title("الغريب وكلمات اللاعبين (لك وحدك)", "eye"));
  if (g.word) box.appendChild(hint("shapes", `الكلمة المشتركة: ${g.word}${g.fieldName ? ` — المجال: ${g.fieldName}` : ""}`));
  const reqs = Object.entries(g.requestsBy || {});
  if (reqs.length) box.appendChild(hint("hand", "طلبات التصويت: " + reqs.map(([id, n]) => `${nameOf(state, id)} (${n})`).join("، ")));
  const teams = g.mode === "ffa" ? [["all", "كل اللاعبين"]] : [["a", teamName(state, "a")], ["b", teamName(state, "b")]];
  for (const [team, label] of teams) {
    const list = Object.values(state?.players || {}).filter((p) => p && !p.pseudo && (team === "all" || p.team === team));
    const group = el("div", "ds-stack ds-stack--tight");
    group.appendChild(team === "all" ? el("span", "ds-label", label) : teamPill(state, team));
    if (!list.length) group.appendChild(el("span", "ds-hint", "لا يوجد لاعبون"));
    for (const p of list) {
      const oddId = g.mode === "ffa" ? g.odd?.a : g.odd?.[p.team];
      const isOdd = !!oddId && oddId === p.id;
      const word = isOdd ? (g.mode === "ffa" ? g.oddWord?.a : g.oddWord?.[p.team]) : g.word;
      const row = el("div", "ds-row");
      row.appendChild(playerTag(p.name, p.team));
      row.appendChild(el("span", "ds-text", word || "—"));
      if (isOdd) row.appendChild(pill("coral", "eye", " الغريب"));
      group.appendChild(row);
    }
    box.appendChild(group);
  }
  return box;
}

/* ------------------------------ القواعد ------------------------------ */

function renderRules(state, g) {
  void state;
  void g;
  const wrap = el("div", "ds-stack");
  wrap.appendChild(banner("info", "info", "كلمة واحدة للجميع… وكلمة قريبة للغريب.", "لا أحد يعرف من هو الغريب — ولا الغريب نفسه."));

  wrap.appendChild(title("كيف نلعب", "question"));
  const items = [
    "كل لاعب يرى كلمته على هاتفه لثوانٍ ثم تختفي، فلا تبقى الكلمة أمام أحد.",
    "الأدوار تتبادل: لاعب عشوائي من فريق يسأل لاعباً عشوائياً من الفريق الآخر عن الكلمة.",
    "المسؤول يضغط «أجبت» على جواله، ثم السائل «سألت»، فيبدأ الدور التالي وحده.",
    "من الدور الثالث يمكن فتح تصويت. لا يرى اللاعبون اختيارات بعضهم حتى تُحسم الجولة، ويُغلق التصويت حين يصوّت الجميع.",
    "في وضع الفرق يصوّت كل فريق على غريب الفريق الآخر، والأغلبية = نصف الفريق + واحد.",
    "الإصابة تكسب النقطة. الخطأ يحرق محاولة من محاولتين، والثانية الخطأ تخسر النقطة فوراً.",
    "إذا كشف الفريقان غريب الخصم في جولة واحدة — أو أحرق كلاهما محاولته الثانية — تبدأ المرحلة الثانية.",
  ];
  const list = el("ul", "ds-list");
  for (const text of items) list.appendChild(el("li", "ds-list-item", text));
  wrap.appendChild(list);

  const actions = el("div", "ds-cluster");
  actions.appendChild(btn("توزيع الكلمات", "ds-btn--primary", () => ctx.act("ghareebDeal"), { iconName: "gift" }));
  actions.appendChild(btn("تغيير الإعدادات", "", () => ctx.act("ghareebReset"), { iconName: "undo" }));
  wrap.appendChild(actions);
  return wrap;
}

/* ------------------------------ التوزيع ------------------------------ */

function renderDeal(state, g) {
  const wrap = el("div", "ds-stack");
  wrap.appendChild(banner("success", "check", "تم توزيع الكلمات.", "كل لاعب يرى كلمته على هاتفه فقط."));
  if (g.fieldName) wrap.appendChild(hint("shapes", ` المجال: ${g.fieldName}`));

  wrap.appendChild(
    btn(revealOdd ? "إخفاء هوية الغريب" : "اكشف لي الغريب (الحكم فقط)", "", () => {
      revealOdd = !revealOdd;
      renderGhareeb();
    }, { iconName: revealOdd ? "hush" : "eye" }),
  );

  if (revealOdd) {
    const box = el("div", "ds-stack ds-stack--tight");
    box.appendChild(oddBanners(state, g));
    box.appendChild(hint("shapes", `الكلمة المشتركة: ${g.word || "—"}`));
    wrap.appendChild(box);
  }

  wrap.appendChild(btn("ابدأ الأدوار", "ds-btn--primary", () => ctx.act("ghareebBegin"), { iconName: "play" }));
  return wrap;
}

/* ------------------------------- الأدوار ------------------------------- */

function renderTurn(state, g) {
  const wrap = el("div", "ds-stack");
  const asker = nameOf(state, g.askerId);
  const target = nameOf(state, g.targetId);
  wrap.appendChild(banner("info", "chat", `دور ${g.n}: ${asker} يسأل ${target}`, `السؤال من ${teamName(state, g.askTeam)}`));

  const status = el("div", "ds-cluster ds-cluster--tight");
  status.appendChild(chip(g.answered, g.answered ? "check" : "timer", g.answered ? ` ${target}: أجاب` : ` ${target}: لم يضغط «أجبت»`));
  status.appendChild(chip(false, "timer", g.answered ? ` ${asker}: بانتظار «سألت»` : ` ${asker}: «سألت» مقفل`));
  wrap.appendChild(status);

  if (g.lastResult && !g.lastResult.winner) {
    wrap.appendChild(banner("danger", "warning", g.lastResult.reason || "لم يكتمل أي تصويت"));
  }

  wrap.appendChild(hint("info", "الدور ينتقل وحده من جوالي اللاعبين."));
  wrap.appendChild(btn("تجاوز الدور", "ds-btn--sm", () => ctx.act("ghareebNextTurn"), { iconName: "skip" }));
  wrap.appendChild(
    hint("target", g.n < 3 ? "التصويت يبدأ من جوالات اللاعبين ابتداءً من الدور 3." : "التصويت يبدأ حين يطلبه أحد اللاعبين من جواله (زر أسفل شاشته)."),
  );

  const past = historyOf(g, (g.rounds?.length || 0) + 1);
  if (past.length) {
    const fold = el("details", "ds-collapse");
    fold.open = votesOpen;
    fold.addEventListener("toggle", () => {
      votesOpen = fold.open;
    });
    fold.appendChild(withIcon("summary", null, "scroll", ` تصويتات هذه الجولة (${past.length})`));
    const list = el("div", "ds-stack");
    for (const h of past) list.appendChild(historyEntry(state, h));
    fold.appendChild(list);
    wrap.appendChild(fold);
  }
  return wrap;
}

/* ------------------------- التصويت (والمرحلة ٢) ------------------------- */

function renderVote(state, g) {
  const wrap = el("div", "ds-stack");
  const p2 = g.phase === "p2";
  const voters = Object.values(state?.players || {}).filter((p) => p && !p.pseudo && (g.mode === "ffa" || p.team === "a" || p.team === "b"));
  const groups = voteGroups({ mode: g.mode, p2, odd: g.odd, voters, ballots: g.ballots });
  const waiting = groups.flatMap((group) => group.voters.filter((v) => !Object.prototype.hasOwnProperty.call(group.ballots, v.id)));

  // الخلاصة أولاً: لا يحتاج الحكم أن يفتّش ليعرف من بقي
  wrap.appendChild(
    banner(
      waiting.length ? "danger" : "success",
      waiting.length ? "timer" : "check",
      `${p2 ? "المرحلة الثانية — " : ""}صوّت ${voters.length - waiting.length} من ${voters.length}`,
      waiting.length ? `ينتظر: ${waiting.map((v) => v.name).join("، ")}` : "صوّت الجميع",
    ),
  );
  if (g.calledBy) {
    const line = el("div", "ds-cluster ds-cluster--tight");
    line.appendChild(el("span", "ds-hint", "طلب التصويت:"));
    line.appendChild(playerTag(g.calledBy.name, g.calledBy.team));
    wrap.appendChild(line);
  }

  const lookup = (id) => ({ name: nameOf(state, id), team: state?.players?.[id]?.team });
  for (const group of groups) {
    const box = el("div", "ds-stack ds-stack--tight");
    const done = group.voters.filter((v) => Object.prototype.hasOwnProperty.call(group.ballots, v.id)).length;
    const count = `${done} / ${group.voters.length} (المطلوب ${Math.floor(group.voters.length / 2) + 1})`;
    box.appendChild(group.team ? teamPill(state, group.team, { text: `· ${count}` }) : pill("sky", "users", ` ${count}`));
    box.appendChild(voteRows(group, lookup, { open: true }));
    wrap.appendChild(box);
  }

  wrap.appendChild(hint("info", p2 ? "كل فريق يسمّي الغريب الذي داخله. يُغلق التصويت وحده حين يصوّت الجميع." : "يُغلق التصويت وحده حين يصوّت الجميع."));
  wrap.appendChild(
    btn("أغلق التصويت", "ds-btn--sm", () => ctx.act(p2 ? "ghareebP2Close" : "ghareebVoteClose"), { iconName: "check" }),
  );
  return wrap;
}

/* --------------------------- تخمين الغريب --------------------------- */

function renderGuess(state, g) {
  void state;
  void g;
  const wrap = el("div", "ds-stack");
  wrap.appendChild(
    banner("danger", "eye", "التصويت أخطأ… الغريب نجا وفاز بالجولة.", "له محاولة واحدة لتخمين الكلمة الحقيقية — يكتبها الحكم هنا فقط."),
  );
  const row = el("div", "ds-row");
  const input = el("input", "ds-input");
  input.type = "text";
  input.placeholder = "الكلمة الحقيقية";
  input.value = guessDraft;
  input.addEventListener("input", () => {
    guessDraft = input.value;
  });
  row.appendChild(input);
  row.appendChild(
    btn("تأكيد التخمين", "ds-btn--primary", () => {
      const value = (guessDraft || "").trim();
      if (!value) {
        ctx?.toast?.("اكتب الكلمة أولاً", "warning");
        return;
      }
      ctx.act("ghareebGuess", { word: value });
      guessDraft = "";
    }, { iconName: "hand" }),
  );
  wrap.appendChild(row);
  return wrap;
}

/* ------------------------------- النتيجة ------------------------------- */

function scorePills(state, g) {
  const score = el("div", "ds-cluster ds-cluster--tight");
  for (const team of ["a", "b"]) {
    score.appendChild(teamPill(state, team, { iconName: "crown", text: String(g.points?.[team] ?? 0) }));
    // تعديل يدوي (+١ / −١) — ينعكس على نقاط السهرة مباشرة
    const small = (name, label, delta) => {
      const b = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", name);
      b.type = "button";
      b.setAttribute("aria-label", `${label} — ${teamName(state, team)}`);
      b.disabled = delta < 0 && !g.points?.[team];
      b.addEventListener("click", () => ctx.act("ghareebAdjust", { team, delta }));
      return b;
    };
    score.append(small("minus", "تقليل نقطة", -1), small("plus", "زيادة نقطة", 1));
  }
  return score;
}

function historyList(state, list) {
  const box = el("div", "ds-stack");
  for (const h of list) box.appendChild(historyEntry(state, h));
  return box;
}

function renderResult(state, g) {
  const wrap = el("div", "ds-stack");
  const r = g.lastResult || {};
  wrap.appendChild(banner(r.winner ? "success" : "info", r.winner ? "trophy" : "info", r.reason || "انتهت الجولة"));
  if (g.mode === "teams") wrap.appendChild(scorePills(state, g));
  else wrap.appendChild(pill("coral", "crown", ` الفائز: ${ffaWinner(r.winner)}`));

  const actions = el("div", "ds-cluster");
  actions.appendChild(btn("جولة جديدة", "ds-btn--primary", () => ctx.act("ghareebDeal"), { iconName: "gift" }));
  actions.appendChild(btn("إنهاء اللعبة", "ds-btn--danger", () => ctx.act("ghareebEnd"), { iconName: "close" }));
  wrap.appendChild(actions);

  wrap.appendChild(oddBanners(state, g));
  wrap.appendChild(hint("shapes", `الكلمة المشتركة: ${g.word || "—"}`));
  const history = historyOf(g, r.n);
  if (history.length) {
    wrap.appendChild(title("من صوّت على من", "lock"));
    wrap.appendChild(historyList(state, history));
  }
  return wrap;
}

/* -------------------------------- النهاية -------------------------------- */

function renderOver(state, g) {
  const wrap = el("div", "ds-stack");
  wrap.appendChild(banner("success", "trophy", "انتهت اللعبة — الآن يُكشف كل شيء.", "الكلمة، الغريب، وكل تصويت جرى."));

  wrap.appendChild(oddBanners(state, g));
  wrap.appendChild(hint("shapes", `الكلمة المشتركة: ${g.word || "—"}`));
  wrap.appendChild(g.mode === "ffa" ? pill("coral", "crown", ` الفائز: ${ffaWinner(g.winner)}`) : scorePills(state, g));

  const actions = el("div", "ds-cluster");
  actions.appendChild(btn("لعبة جديدة", "ds-btn--primary", () => ctx.act("ghareebReset"), { iconName: "undo" }));
  actions.appendChild(btn("العودة للألعاب", "", () => ctx?.goHome?.(), { iconName: "arrow" }));
  wrap.appendChild(actions);

  const history = historyOf(g);
  if (history.length) {
    wrap.appendChild(title("كل التصويتات", "lock"));
    wrap.appendChild(historyList(state, history));
  }
  return wrap;
}

/* -------------------------------- التذييل -------------------------------- */

function renderFooter() {
  const foot = el("div", "ds-cluster");
  foot.appendChild(btn("تصفير اللعبة", "", () => ctx.act("ghareebReset"), { iconName: "undo" }));
  foot.appendChild(btn("العودة للألعاب", "", () => ctx?.goHome?.(), { iconName: "arrow" }));
  return foot;
}