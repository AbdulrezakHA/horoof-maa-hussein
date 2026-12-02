import { icon } from "./ds.js";

/* =========================================================================
   في بينا غريب — قطع العرض المشتركة بين الحكم وجوال اللاعب والتلفاز:
   أسماء الفرق وألوانها، صف «من صوّت على من»، وسجل التصويتات.
   ========================================================================= */

export const otherTeam = (t) => (t === "a" ? "b" : "a");
export const teamName = (state, t) => state?.teams?.[t]?.name || (t === "a" ? "الفريق الأول" : "الفريق الثاني");
export const nameOf = (state, id) => (id ? state?.players?.[id]?.name || "لاعب" : "—");
const isTeam = (t) => t === "a" || t === "b";

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function withIcon(tag, cls, name, text) {
  const node = el(tag, cls);
  const svg = name ? icon(name) : null;
  if (svg) node.appendChild(svg);
  if (text != null) node.appendChild(document.createTextNode(text));
  return node;
}

/** شارة لاعب بلون فريقه. */
export function playerTag(name, team, online = true) {
  const node = el("span", `ds-player${isTeam(team) ? ` ds-team-${team}` : ""}${online ? "" : " is-offline"}`);
  node.appendChild(el("span", "ds-avatar", (name || "؟").trim().charAt(0)));
  node.appendChild(el("span", null, name || "لاعب"));
  return node;
}

/** شارة باسم الفريق ولونه. */
export function teamPill(state, team, { iconName = "users", text = "", large = false } = {}) {
  const label = ` ${teamName(state, team)}${text ? ` ${text}` : ""}`;
  return withIcon("span", `ds-pill ds-pill--team ds-team-${team}${large ? " ds-pill--lg" : ""}`, iconName, label);
}

function banner(cls, iconName, text, sub) {
  const node = el("div", `ds-banner ds-banner--sm ${cls}`);
  node.appendChild(withIcon("span", "ds-banner-icon", iconName));
  const box = el("div", "ds-banner-text");
  box.appendChild(el("span", null, text));
  if (sub) box.appendChild(el("span", "ds-banner-sub", sub));
  node.appendChild(box);
  return node;
}

const MARKS = { right: "check", wrong: "close", skip: "skip", waiting: "timer" };

/**
 * صف تصويت واحد: المصوِّت ← من صوّت عليه.
 * status: right (أصاب الغريب) | wrong | skip (تخطّى) | waiting (لم يصوّت)
 */
export function voteRow({ voter, target, status }) {
  const row = el("div", `ds-vote ds-vote--${status}`);
  row.appendChild(playerTag(voter.name, voter.team));
  row.appendChild(withIcon("span", "ds-vote-arrow", "arrow"));
  if (target) row.appendChild(playerTag(target.name, target.team));
  else row.appendChild(el("span", "ds-vote-empty", status === "waiting" ? "لم يصوّت بعد" : "تخطّى"));
  row.appendChild(withIcon("span", "ds-vote-mark", MARKS[status]));
  return row;
}

/**
 * مجموعات التصويت: كل فريق على حدة (أو الطاولة كلها)، مع الهدف الصحيح لكل مجموعة.
 * المرحلة ١: الصحيح غريب الخصم. المرحلة ٢: الصحيح غريب الفريق نفسه.
 */
export function voteGroups({ mode, p2, odd, voters, ballots }) {
  if (mode === "ffa") return [{ team: null, voters, ballots: ballots?.all || {}, correct: odd?.a }];
  return ["a", "b"].map((team) => ({
    team,
    voters: voters.filter((v) => v.team === team),
    ballots: ballots?.[team] || {},
    correct: odd?.[p2 ? team : otherTeam(team)],
  }));
}

/** صفوف مجموعة. waiting: كيف نصف من لا ورقة له (أثناء التصويت ينتظر، وبعده تخطّى). */
export function voteRows(group, lookup, { open = false } = {}) {
  const box = el("div", "ds-stack ds-stack--tight");
  if (!group.voters.length) box.appendChild(el("span", "ds-hint", "لا يوجد لاعبون"));
  for (const voter of group.voters) {
    const has = Object.prototype.hasOwnProperty.call(group.ballots, voter.id);
    const targetId = group.ballots[voter.id] || "";
    let status = "skip";
    if (!has && open) status = "waiting";
    else if (targetId) status = targetId === group.correct ? "right" : "wrong";
    box.appendChild(voteRow({ voter, target: targetId ? lookup(targetId) : null, status }));
  }
  return box;
}

/** خلاصة مجموعة: هل تحققت الأغلبية؟ وعلى من؟ ومن السبب في الفشل أو الفوز؟ */
export function verdictOf(group, lookup) {
  const tally = {};
  for (const voter of group.voters) {
    const target = group.ballots[voter.id];
    if (target) tally[target] = (tally[target] || 0) + 1;
  }
  const [top, count] = Object.entries(tally).sort((x, y) => y[1] - x[1])[0] || [null, 0];
  const need = Math.floor(group.voters.length / 2) + 1;
  const passed = count >= need;
  const ok = passed && top === group.correct;
  const text = !passed
    ? `لم تتحقق الأغلبية (المطلوب ${need} من ${group.voters.length})`
    : `الأغلبية (${count} من ${group.voters.length}) على ${lookup(top).name} — ${ok ? "وهو الغريب" : "وليس الغريب"}`;
  const names = group.voters.filter((v) => (group.ballots[v.id] === group.correct) === ok).map((v) => v.name);
  const who = names.length ? `${ok ? "أصاب الغريب" : "سبب الفشل"}: ${names.join("، ")}` : "";
  return { ok, text, who };
}

/** بطاقة تصويت واحد من السجل. columns: الفريقان جنباً إلى جنب (للتلفاز). */
export function historyEntry(state, h, { columns = false } = {}) {
  const voters = h.voters || [];
  const lookup = (id) => voters.find((v) => v.id === id) || { name: nameOf(state, id), team: state?.players?.[id]?.team };

  const card = el("div", "ds-card ds-card--sm ds-stack ds-stack--tight");
  card.appendChild(
    withIcon("h4", "ds-card-title", "lock", ` الجولة ${h.round} · ${h.p2 ? "المرحلة الثانية" : `تصويت الدور ${h.turn}`}`),
  );
  if (h.calledBy) {
    const { name, team } = h.calledBy;
    const line = el("div", "ds-cluster ds-cluster--tight ds-cluster--center");
    const tone = isTeam(team) ? `ds-pill--team ds-team-${team}` : "ds-pill--sun";
    line.appendChild(withIcon("span", `ds-pill ${tone}`, "target", ` طلب التصويت: ${name}`));
    card.appendChild(line);
  }
  card.appendChild(banner(h.winner ? "ds-banner--success" : "ds-banner--danger", h.winner ? "trophy" : "warning", h.reason || "لم يكتمل التصويت"));

  const groups = el("div", columns ? "ds-grid ds-grid--2" : "ds-stack");
  for (const group of voteGroups({ ...h, voters })) {
    const box = el("div", "ds-stack ds-stack--tight");
    if (group.team) box.appendChild(teamPill(state, group.team));
    const verdict = verdictOf(group, lookup);
    box.appendChild(el("p", "ds-hint", verdict.text));
    box.appendChild(voteRows(group, lookup));
    if (verdict.who) box.appendChild(el("p", "ds-hint", verdict.who));
    groups.appendChild(box);
  }
  card.appendChild(groups);
  return card;
}

/** تصويتات جولة واحدة (أو كلها إن لم يُحدَّد رقم). */
export function historyOf(g, round) {
  const all = Array.isArray(g?.history) ? g.history : [];
  return round ? all.filter((h) => h.round === round) : all;
}

/** لافتات «من كان الغريب» بأسماء الفرق وألوانها. */
export function oddBanners(state, g, { columns = false } = {}) {
  const box = el("div", columns && g.mode !== "ffa" ? "ds-grid ds-grid--2" : "ds-stack ds-stack--tight");
  if (g.mode === "ffa") {
    box.appendChild(banner("ds-banner--info", "eye", `الغريب: ${nameOf(state, g.odd?.a)}`, `كلمته: ${g.oddWord?.a || "—"}`));
    return box;
  }
  for (const team of ["a", "b"]) {
    box.appendChild(
      banner(`ds-banner--team ds-team-${team}`, "eye", `غريب ${teamName(state, team)}: ${nameOf(state, g.odd?.[team])}`, `كلمته: ${g.oddWord?.[team] || "—"}`),
    );
  }
  return box;
}

export const ffaWinner = (w) => (w === "players" ? "اللاعبون" : w === "odd" ? "الغريب" : "بلا فائز");
