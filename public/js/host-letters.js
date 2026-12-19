import { $, btn, cluster, fitWhileTyping, keepTyping, withIcon } from "./draw-view.js";
import { roleReady, readinessIssue, deadlinePill, phoneDeadline } from "./role-ready.js";
import { HUROOF_ANSWER_LENGTH } from "/shared/answers.js";

export function instruction(st) {
  const h = st.huroof;
  const name = id => st.players[id]?.name;
  const opponent = st.players[h.first]?.team === "a" ? "b" : "a";
  if (st.session.readiness) {
    const r = st.session.readiness;
    return readinessIssue(st) || `الاستعداد من الجوال · ننتظر ${r.waiting.map(name).join("، ")}`;
  }
  return { ring: "اضغط الجرس ثم اكتب الإجابة", first: `${name(h.first)} يكتب الإجابة`, other: `محاولات مفتوحة لـ ${st.teams[opponent].name}`,
    open: "اكتبوا إجاباتكم · الفرصة للجميع", select: `${name(h.correct)} يختار الحرف التالي`,
    result: h.correct ? `الإجابة الصحيحة من ${name(h.correct)}` : "بلا نقطة · سؤال بديل للحرف نفسه",
    end: st.winner ? `فاز ${st.teams[st.winner].name}` : h.note }[h.phase];
}

let resetTyping;
export function renderLetters(root, st, ctx) {
  resetTyping ||= fitWhileTyping(root, ":scope > .ds-cluster");
  const h = st.huroof;
  const q = st.current.question;
  const send = (t, extra) => ctx.sendRaw({ t, n: h.n, ...extra });
  if (st.session.readiness) {
    resetTyping();
    root.dataset.key = "";
    root.replaceChildren(roleReady(st, ctx));
    return;
  }
  const until = phoneDeadline(st, h.until);
  const key = JSON.stringify([h.n, h.phase, h.correct, h.canWrite, until]);
  if (key !== root.dataset.key) {
    resetTyping();
    root.dataset.key = key;
    root.replaceChildren($("h2", "ds-title ds-title--sm", instruction(st)));
    const timer = until && deadlinePill(until, ctx.now);
    if (q) {
      const letter = $("span", "ds-pill ds-pill--sun", `حرف ${q.letter}`);
      root.append(timer ? cluster("ds-cluster--center ds-cluster--tight", timer, letter) : letter, $("p", "ds-text", q.text));
    } else if (timer) root.append(timer);
    if (q?.answer) root.append($("div", "ds-answer", q.answer));
    if (h.participants && !h.participants.includes(ctx.me)) {
      root.firstElementChild.textContent = "أنت تتابع هذه المباراة · يمكنك المشاركة في التالية";
    } else if (h.phase === "ring") {
      const bell = withIcon("button", `ds-buzzer ds-team-${ctx.myTeam()}`, "bell", "اضغط الجرس");
      bell.type = "button";
      bell.onclick = () => send("huroofRing");
      root.append(bell);
    }
    if (h.canWrite) {
      const form = $("form", "ds-stack ds-stack--tight");
      const field = $("input", "ds-input");
      field.placeholder = `إجابتك بحرف ${q.letter}`;
      field.maxLength = HUROOF_ANSWER_LENGTH;
      field.enterKeyHint = "send";
      field.autocomplete = "off";
      const submit = btn("إرسال الإجابة", "ds-btn--primary ds-btn--block");
      submit.type = "submit";
      keepTyping(field, submit);
      form.append(field, submit, $("output", "ds-hint"));
      form.onsubmit = e => {
        e.preventDefault();
        if (!field.value.trim()) return;
        send("huroofAnswer", { text: field.value });
        field.value = "";
      };
      root.append(form);
    }
    if (h.phase === "select" && Object.keys(st.cells).length) {
      const grid = $("div", "ds-letter-grid");
      for (const c of Object.values(st.cells).sort((a,b) => a.r - b.r || a.c - b.c)) {
        grid.append(btn(c.letter, c.owner ? `ds-team-${c.owner} ds-btn--team` : "", () => send("huroofCell", { cellId: c.id }), { disabled: !!c.owner || h.correct !== ctx.me }));
      }
      root.append(grid);
    }
  }
  const output = root.querySelector("output");
  if (output) output.textContent = h.feedback;
}
