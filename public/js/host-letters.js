import { $, banner, btn, cluster, fitWhileTyping, keepTyping, withIcon } from "./draw-view.js";
import { createBoard } from "./board.js";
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
  return { preview: "استعدوا للسؤال", ring: "اضغط الجرس ثم اكتب الإجابة", first: `${name(h.first)} يكتب الإجابة`, other: `محاولات مفتوحة لـ ${st.teams[opponent].name}`,
    open: "اكتبوا إجاباتكم · الفرصة للجميع", select: `${name(h.correct)} يختار الحرف التالي`,
    result: h.correct ? `${name(h.correct)} أجاب صح!` : h.skipped ? "تخطّى الجميع السؤال · بلا نقطة" : "بلا نقطة · سؤال بديل للحرف نفسه",
    end: st.winner ? `فاز ${st.teams[st.winner].name}` : h.note }[h.phase];
}

let resetTyping, board;
export function hideLetters(root) {
  board?.destroy();
  board = null;
  resetTyping?.();
  root.dataset.key = "";
  root.replaceChildren();
}
export function renderLetters(root, st, ctx) {
  resetTyping ||= fitWhileTyping(root, ":scope > .ds-cluster");
  const h = st.huroof;
  const q = st.current.question;
  const send = (t, extra) => ctx.sendRaw({ t, n: h.n, ...extra });
  if (st.session.readiness) {
    hideLetters(root);
    root.replaceChildren(roleReady(st, ctx));
    return;
  }
  const success = h.phase === "result" && h.correct;
  const until = success ? 0 : phoneDeadline(st, h.until);
  const key = JSON.stringify([h.n, h.phase, h.correct, h.canWrite, until]);
  if (key !== root.dataset.key) {
    hideLetters(root);
    root.dataset.key = key;
    const title = success ? banner("success", "check", h.correct === ctx.me ? "إجابتك صحيحة!" : instruction(st)) : $("h2", "ds-title ds-title--sm", instruction(st));
    root.append(title);
    const playing = h.participants?.includes(ctx.me);
    const timer = until && deadlinePill(until, ctx.now, !!h.skip);
    if (h.phase === "preview") {
      root.append($("strong", "ds-title", `حرف ${q.letter}`), timer);
    } else if (q) {
      const letter = $("span", "ds-pill ds-pill--sun", `حرف ${q.letter}`);
      const info = cluster("ds-cluster--center ds-cluster--tight", timer, letter);
      if (playing && h.skip) {
        const skip = btn("", "ds-btn--sm", () => send("huroofSkip"));
        skip.dataset.skip = "";
        info.append(skip);
      }
      root.append(info, $("p", "ds-text", q.text));
    } else if (timer) root.append(timer);
    if (q?.answer) root.append($("div", "ds-answer", q.answer));
    if (h.participants && !playing) {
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
      const skip = root.querySelector("[data-skip]");
      if (skip) keepTyping(field, skip);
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
      const grid = $("div");
      root.append(grid);
      board = createBoard(grid, { cells: Object.values(st.cells) }, {
        interactive: true, onSelect: cellId => send("huroofCell", { cellId }),
      });
      board.update(st);
      for (const [id, { hex }] of board.cells) hex.disabled = !!st.cells[id].owner || h.correct !== ctx.me;
    }
    if (success || h.phase === "preview" || board) title.scrollIntoView({ block: "nearest" });
  }
  const skip = root.querySelector("[data-skip]");
  if (skip && h.skip) {
    skip.disabled = h.skip.voted;
    skip.textContent = `${h.skip.voted ? "تم التصويت" : "تخطي السؤال"} ${h.skip.count}/${h.skip.total}`;
  }
  const output = root.querySelector("output");
  if (output) output.textContent = h.feedback;
}
