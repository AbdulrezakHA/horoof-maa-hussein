/* =========================================================================
   الجواب المخادع — قطع العرض المشتركة بين التلفاز وجوال اللاعب ولوحة الحكم
   ========================================================================= */
import { icon, playerChip } from "./ds.js";
import { fibPlayers, fibStandings } from "/shared/fib.js";
import { el, withIcon } from "./ghareeb-ui.js";

export { el, withIcon };

export function banner(tone, iconName, text, sub, small = false) {
  const node = el("div", `ds-banner ds-banner--${tone}${small ? " ds-banner--sm" : ""}`);
  node.appendChild(withIcon("span", "ds-banner-icon", iconName || "info"));
  const box = el("div", "ds-banner-text");
  box.appendChild(el("span", null, text));
  if (sub) box.appendChild(el("span", "ds-banner-sub", sub));
  node.appendChild(box);
  return node;
}

export const pill = (tone, iconName, text, large = false) =>
  withIcon("span", `ds-pill${large ? " ds-pill--lg" : ""}${tone ? ` ds-pill--${tone}` : ""}`, iconName, text);

export function btn(label, cls, onClick, { iconName, disabled, pressed } = {}) {
  const node = withIcon("button", ["ds-btn", cls].filter(Boolean).join(" "), iconName, label);
  node.type = "button";
  if (disabled) node.disabled = true;
  if (pressed != null) node.setAttribute("aria-pressed", String(pressed));
  node.addEventListener("click", onClick);
  return node;
}

/** لوحة السؤال (صفراء مع «×2» إن كان مضاعفاً). */
export function questionPanel(f, small = false) {
  const panel = el("div", `ds-qpanel ${small ? "ds-qpanel--sm" : "ds-qpanel--center"}${f.isDouble ? " is-double" : ""}`);
  if (f.isDouble) {
    const x2 = el("span", "ds-x2", "×2");
    panel.appendChild(x2);
  }
  panel.appendChild(el("span", "ds-qpanel-text", f.question?.text || ""));
  return panel;
}

/** مؤقّت المرحلة: شريط + ثوانٍ. يحدَّث بـ paintTimer(). */
export function timerBlock() {
  const box = el("div", "ds-cluster ds-cluster--center ds-cluster--tight ds-cluster--timer");
  const secs = pill("dark", "timer", "");
  const value = el("b", null, "0");
  secs.appendChild(value);
  const bar = el("div", "ds-timebar");
  bar.appendChild(el("div", "ds-timebar-fill"));
  box.append(secs, bar);
  box.fibTimer = { bar, value };
  return box;
}

export function msLeft(f, remainingMs) {
  const t = f?.timer;
  if (!t) return 0;
  return t.running ? remainingMs(t) : t.remaining || 0;
}

export function paintTimer(box, f, remainingMs) {
  if (!box?.fibTimer) return 0;
  const ms = msLeft(f, remainingMs);
  const secs = Math.ceil(ms / 1000);
  const frac = f.timer?.total ? Math.min(1, ms / f.timer.total) : 0;
  box.fibTimer.value.textContent = String(secs);
  box.fibTimer.bar.style.setProperty("--p", String(frac));
  box.fibTimer.bar.classList.toggle("is-urgent", secs <= 5 && secs > 0);
  return secs;
}

/** رقاقة لاعب بلون فريقه في وضع الفرق (وفي الكل ضد الكل بلون موحّد). */
export function chipOf(state, id, extra = {}) {
  const p = state.players?.[id];
  return playerChip({ name: p?.name || "لاعب", team: state.fib.mode === "teams" ? p?.team : null, small: true, ...extra });
}

/** صفوف لوحة الترتيب للاعبين. */
export function rankEntries(state) {
  const f = state.fib;
  return fibPlayers(state).map((p) => ({
    id: p.id,
    name: p.name,
    team: f.mode === "teams" ? p.team : null,
    score: f.scores[p.id] || 0,
    gain: ["reveal", "score"].includes(f.phase) ? f.gains[p.id] || 0 : 0,
  }));
}

/** مجموع كل فريق (وضع الفرق). */
export function teamTotals(state, large = true) {
  const duo = el("div", "ds-cluster ds-cluster--center");
  for (const row of [...fibStandings(state)].sort((a, b) => a.id.localeCompare(b.id))) {
    duo.appendChild(pill(`team ds-team-${row.id}`, "users", `${state.teams[row.id].name}: ${row.score}`, large));
  }
  return duo;
}

export function winnerText(state) {
  const f = state.fib;
  const names = (f.winners || []).map((id) => (f.mode === "teams" ? state.teams[id]?.name : state.players?.[id]?.name)).filter(Boolean);
  if (!names.length) return "انتهت اللعبة";
  return names.length === 1 ? `الفائز: ${names[0]}` : `تعادل: ${names.join(" و")}`;
}

export const goalText = (f) => (f.winMode === "points" ? `الفوز لمن يبلغ ${f.target} نقطة` : `${f.rounds} أسئلة، والفوز للأعلى نقاطاً`);
export const questionLabel = (f) => (f.winMode === "rounds" ? `السؤال ${f.n} من ${f.rounds}` : `السؤال ${f.n}`);

export { icon };
