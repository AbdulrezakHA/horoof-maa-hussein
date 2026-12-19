import { $, btn } from "/js/draw-view.js";
import { PHOTO_GAMES, photoDeadline } from "/shared/photos.js";

// وقت ثابت من لحظة الإيقاف، لا من ساعة الجهاز أو لحظة استلام الحالة.
export function pauseText(st) {
  const game = st.game;
  const mode = PHOTO_GAMES[game];
  const g = mode ? st.photos[mode] : st[game];
  if (!(g.paused || g.pausedAt || g.phase === "paused")) return "";
  const name = id => st.players[id]?.name;
  let ms = g.timer?.total ? g.timer.remaining : null;
  let role;
  if (mode) {
    ms = photoDeadline({ ...g, pausedAt: 0 }) - g.pausedAt;
    role = mode === "rapid" ? `دور ${st.teams[g.turn].name}` : g.buzz ? `${g.buzz.name} يكتب الإجابة` : "كشف الصورة والجرس";
  } else if (game === "truth") {
    ms = g.until - g.pausedAt;
    role = `دور ${st.teams[g.turn].name}`;
  } else if (game === "huroof") {
    ms = g.until - g.paused;
    const other = st.players[g.first]?.team === "a" ? "b" : "a";
    role = { preview: "الاستعداد للسؤال", ring: "انتظار الجرس", first: `إجابة ${name(g.first)}`, other: `إجابة ${st.teams[other].name}`,
      open: "الإجابة للجميع", select: `${name(g.correct)} يختار الحرف` }[g.phase];
  } else if (game === "ghareeb") {
    if (g.phase !== "turn") ms = g.remaining;
    role = { vote: "التصويت السري", p2: "التصويت داخل الفريق", guess: "تخمين الغريب" }[g.phase];
  } else if (game === "fib") {
    role = { intro: "بداية السؤال", write: "كتابة الأجوبة", vote: "اختيار الجواب", reveal: "كشف الجواب", score: "الترتيب" }[g.phase];
  } else if (game === "draw") {
    role = { choose: "اختيار الكلمة", turn: "الرسم" }[g.pausedFrom];
  }
  const time = Number.isFinite(ms) ? `تبقّى ${Math.max(0, Math.ceil(ms / 1000))} ث` : "";
  return ["توقّف مؤقت", role, time].filter(Boolean).join(" · ");
}

// قد ينقص اللاعبون والمحتوى معاً. لا تُفسّر نقص الأسئلة كعدد لاعبين.
export function readinessIssue(st) {
  const r = st.session.readiness;
  const issues = [];
  if (r.issue) issues.push(r.issue);
  if (r.missingLetters?.length) issues.push(`لا توجد أسئلة صالحة للحروف: ${r.missingLetters.join("، ")}`);
  if (r.absent.length) issues.push(`بانتظار عودة ${r.absent.map(id => st.players[id]?.name).filter(Boolean).join("، ")}`);
  for (const k of r.missing) issues.push(`${st.teams[k].name} · ينقصه ${r.need[k]}`);
  if (r.individualNeed) issues.push(`ينقصنا ${r.individualNeed} للبدء`);
  else if (!issues.length && r.shortage) issues.push(`ينقصنا ${r.shortage} للبدء`);
  return issues.join(" — ");
}

export function roleReady(st, phone) {
  const r = st.session.readiness;
  const g = st.photos[PHOTO_GAMES[r.game]] || st[r.game];
  const names = ids => ids.map(id => st.players[id]?.name).filter(Boolean).join("، ");
  const box = $("div", "ds-stack ds-stack--tight");
  // قبل أول استعداد للسرقة تكون الساعة كاملة ومجمّدة، ولم يبدأ الدور بعد.
  const newSteal = g.pausedFrom === "steal" && g.timer.remaining === g.timer.total * 1000;
  const pause = newSteal ? "" : pauseText(st);
  if (newSteal) box.append($("p", "ds-text", `مهلة الإجابة: ${g.timer.total} ث`));
  if (pause) box.append($("p", "ds-text", pause));
  if (r.game === "taboo" && g.phase === "paused" && g.verdict) {
    box.append($("p", "ds-text", g.verdict.split(" · ")[0]));
  }
  if (g.pausedAt && g.phase === "reveal" && PHOTO_GAMES[r.game]) {
    const last = g.last;
    if (last?.n === g.n - 1 && ["wrong", "timeout"].includes(last.kind)) {
      const outcome = last.kind === "timeout" ? "انتهت مهلة الإجابة" : "إجابة غير صحيحة";
      box.append($("p", "ds-text", `${last.name} · ${outcome}`));
    }
    for (const team of ["a", "b"]) {
      const seconds = Math.ceil((g.locks[team] - g.pausedAt) / 1000);
      if (seconds > 0) box.append($("p", "ds-text", `جرس ${st.teams[team].name} مقفول · ${seconds} ث بعد الاستئناف`));
    }
  }
  const readyButton = () => btn(pause ? "مستعد للاستئناف" : "مستعد", "ds-btn--primary ds-btn--lg ds-btn--block", () => {
    phone.sendRaw({ t: "playerReady", game: r.game, phase: r.phase, n: r.n, assigned: r.corrector === phone.me });
  }, { icon: "check" });
  if (r.game === "ghareeb" && r.phase === "guess") {
    const mine = r.waiting.includes(phone?.me);
    box.append($("h2", "ds-title ds-title--sm", mine ? "أنت الغريب · خمّن الكلمة الأساسية" : "بانتظار استعداد الغريب للتخمين من جواله"));
    if (mine) box.append(readyButton());
    return box;
  }
  if (r.game === "ghareeb" && g.voteReason) box.append($("p", "ds-text", g.voteReason));
  if (r.game === "codenames" && g.turnResult) {
    const { team, end, pick } = g.turnResult;
    const name = st.teams[team].name;
    let result = { disputed: "وافق الفريقان على مخالفة التلميح · انتقل الدور دون كشف", pass: `اكتفى ${name} بالتخمينات`, timeout: `انتهى وقت جاسوس ${name}` }[end];
    if (pick) {
      const what = pick.kind === team ? "صحيحة · انتهت التخمينات" : pick.kind === "neutral" ? "محايدة" : `لـ ${st.teams[pick.kind].name}`;
      result = `كشف ${name} «${pick.word}» · ${what}`;
    }
    if (result) box.append($("p", "ds-text", result));
  }
  const title = g.phase === "handoff" ? `دور ${st.teams.b.name}` : ["setup", "rules"].includes(g.phase) ? "استعدوا للعب" :
    g.pausedFrom === "steal" ? `فرصة السرقة · ${g.answerer?.name || "جواب واحد للخصم"}` :
    r.game === "draw" ? `الرسام: ${g.drawer?.name || "بانتظار القرعة"} · ${st.teams[g.turnTeam].name}` :
    r.game === "taboo" ? `الشارح: ${g.describer?.name || "بانتظار القرعة"} · ${st.teams[g.turnTeam].name}` :
    r.game === "codenames" ? (g.phase === "clue" ? `التلميح · ${g.spies[g.turnTeam].name}` : `التخمين · ${st.teams[g.turnTeam].name}`) :
    r.game === "ghareeb" && g.phase === "turn" ? `${names([g.askerId])} يسأل ${names([g.targetId])}` : "";
  if (title) box.append($("h2", "ds-title ds-title--sm", title));
  if (r.corrector) box.append($("p", "ds-text", r.corrector === phone?.me ? "أنت المصحّح · سجّل صح أو تخطٍّ لكل صورة" : `المصحّح: ${names([r.corrector])}`));
  const message = readinessIssue(st) || `اضغطوا «مستعد» على الجوال · ننتظر ${names(r.waiting)}`;
  box.append($("p", "ds-text", message));
  if (phone && !r.shortage && !r.missing.length && r.eligible.includes(phone.me)) {
    if (r.waiting.includes(phone.me)) box.append(readyButton());
    else box.append($("p", "ds-hint", "تم تسجيل استعدادك"));
  }
  return box;
}

// على الجوال تتولى لوحة المراجعة عرض المهلة حين تكون مفتوحة، وإلا تعرضها اللعبة.
export function phoneDeadline(st, until) {
  const review = st.session?.review;
  return review?.active || review?.message || review?.choices?.length ? 0 : until;
}

export function deadlinePill(until, now, compact = false) {
  const pill = $("span", "ds-pill ds-pill--sun");
  const update = () => {
    const seconds = Math.max(0, Math.ceil((until - now()) / 1000));
    pill.textContent = compact ? `${seconds} ث` : `الوقت المتبقي: ${seconds} ث`;
    // عند فقد الشبكة يُحجب التطبيق مؤقتاً وقد تعود المرحلة نفسها بعنصر العدّاد نفسه.
    if (seconds && !pill.closest("[hidden]:not(#app, #tvStage)")) setTimeout(() => { if (pill.isConnected) update(); }, 250);
  };
  update();
  return pill;
}
