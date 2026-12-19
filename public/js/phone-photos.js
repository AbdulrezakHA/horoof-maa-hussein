/* ==================================================================
   جوال اللاعب — ألعاب الصور
   - «مين شافها أول؟» و«قطعة قطعة»: جرس الفريق، ومعه عدّ قفل الجرس بعد الخطأ
   - «سمّيها»: بلا جرس، يرى دور من والوقت، وفريق الدور له زر «تخطَّ»
   العرض الاختياري على الجوال يتبع ما كشفه التلفاز.
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { PHOTO_GAMES, PHOTO_TITLES, PHOTO_RULES, PHOTO_ANSWER_LENGTH } from "/shared/photos.js";
import { displayAliases } from "/shared/answers.js";
import { icon } from "/js/ds.js";
import { $, withIcon, banner, center, btn, keepTyping, fitWhileTyping } from "/js/draw-view.js";
import { roleReady, deadlinePill, phoneDeadline } from "./role-ready.js";

let image, watched, resetTyping;
export function hidePhotosPhone() {
  if (!tick && !watched && !lastKey) return;
  if (watched) ctx.sendRaw({ t: "pictureWatch", mode: watched, on: false });
  clearInterval(tick);
  tick = live = image = null;
  root?.replaceChildren();
  if (root) {
    delete root.parentElement.dataset.photoView;
    resetTyping();
  }
  watched = undefined;
  lastKey = "";
}
const preference = mode => `horoof-picture-${mode}`;
const preferences = new Map();
function showPicture(mode) {
  if (!preferences.has(mode)) {
    try { preferences.set(mode, localStorage.getItem(preference(mode)) === "1"); }
    catch { preferences.set(mode, false); }
  }
  return preferences.get(mode);
}
export function photoFrame(msg) {
  const st = ctx.getState();
  const g = st?.photos[PHOTO_GAMES[st.game]];
  if (image?.isConnected && g?.mode === msg.mode && ["answer", "reveal", "result"].includes(g.phase) && !g.pausedAt &&
      g.n === msg.n && g.since === msg.since && image.getAttribute("src") !== msg.src) image.src = msg.src;
}

function answerForm(g) {
  const form = $("form", "ds-stack ds-stack--tight");
  const field = $("input", "ds-input");
  field.placeholder = "اكتب إجابتك";
  field.enterKeyHint = "send";
  field.autocomplete = "off";
  field.maxLength = PHOTO_ANSWER_LENGTH;
  const send = btn("إرسال", "ds-btn--primary ds-btn--block");
  send.type = "submit";
  keepTyping(field, send);
  form.append(field, send, $("output", "ds-hint"));
  form.onsubmit = event => {
    event.preventDefault();
    if (!field.value.trim()) return;
    ctx.sendRaw({ t: "photosAttempt", n: g.n, text: field.value });
    field.value = "";
  };
  return form;
}

let ctx = null; // { me, myTeam, sendRaw, sfx, getState, now }
let root = null;
let lastKey = "";
let live = null;
let tick = null;
const seen = { mode: null, phase: null, n: -1, lastN: null };
const ICONS = { rapid: "timer", blur: "sparkle", pieces: "shapes" };

export function initPhotosPhone(context) {
  ctx = context;
  root = document.getElementById("photosPhone");
  resetTyping = fitWhileTyping(root, ".ds-phone-picture", 0.36);
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderPhotosPhone(st) {
  if (!root || !st) return;
  const mode = PHOTO_GAMES[st.game];
  if (!mode) return;
  const g = st.photos[mode];
  const team = ctx.myTeam();
  sounds(g, team);
  const until = phoneDeadline(st, g.nextAt);
  const key = JSON.stringify([mode, g.phase, g.n, g.since, until, g.score, g.turn, !!g.pausedAt, team, st.teams.a.name, st.teams.b.name, st.session?.readiness, g.corrector === ctx.me && !!g.photo?.src]);
  if (key !== lastKey) {
    lastKey = key;
    live = draw(st, g, mode, team, until);
  }
  // وصول تأكيد التلفاز لا يعيد بناء حقل الإجابة أثناء الكتابة.
  if (image?.isConnected && g.photo?.src && image.getAttribute("src") !== g.photo.src) image.src = g.photo.src;
  live?.(g, ctx.now());
  const note = root.querySelector("output");
  if (note) note.textContent = g.feedback === "near" ? "اقتربت · حاول ضمن الوقت نفسه" : g.feedback === "wrong" ? "غير صحيحة، حاول مجدداً" : "";
  if (!live && tick) {
    clearInterval(tick);
    tick = null;
  } else if (live && !tick) {
    tick = setInterval(() => {
      const s = ctx.getState();
      const m = PHOTO_GAMES[s?.game];
      if (!m) return hidePhotosPhone();
      live?.(s.photos[m], ctx.now());
    }, 200);
  }
}

function scores(st, g) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    box.append($("span", "ds-team-name", tName(st)(k)), $("span", "ds-score", String(g.score[k])));
    duo.appendChild(box);
  }
  return duo;
}

function draw(st, g, mode, team, until) {
  const name = tName(st);
  const head = withIcon("h1", "ds-title ds-title--sm", ICONS[mode], PHOTO_TITLES[mode]);
  resetTyping();
  root.replaceChildren(head);
  const add = (...kids) => root.append(...kids.filter(Boolean));
  const judge = g.corrector === ctx.me && g.phase === "rapid" && !g.pausedAt;
  const on = showPicture(mode);
  // يظل الجرس والتصحيح في متناول اليد حتى على المتصفحات التي لا تدعم :has.
  const app = root.parentElement;
  if (judge) app.dataset.photoView = "judge";
  else if (on && g.photo && !g.pausedAt && !st.session?.readiness) app.dataset.photoView = "picture";
  else delete app.dataset.photoView;
  const subscription = on ? mode : null;
  if (watched !== subscription) {
    if (watched || subscription) ctx.sendRaw({ t: "pictureWatch", mode: subscription || watched, on: !!subscription });
    watched = subscription;
  }
  if (!judge) add(btn(on ? "إخفاء الصورة على جوالي" : "إظهار الصورة على جوالي", "ds-btn--sm", () => {
    preferences.set(mode, !on);
    try { localStorage.setItem(preference(mode), on ? "0" : "1"); } catch {}
    lastKey = "";
    renderPhotosPhone(ctx.getState());
  }));
  // قد يتغيّر العداد أو الرصيد أثناء المراجعة دون أن يرسل التلفاز لقطة جديدة.
  const stamp = `${mode}:${g.n}:${g.since}`;
  const previous = image?.dataset.stamp === stamp ? image : null;
  image = null;
  if (st.session?.readiness) {
    add(scores(st, g), roleReady(st, ctx));
    return null;
  }
  if (judge) {
    const box = $("div", "ds-photo-judge");
    const img = $("img");
    const shown = !!g.photo.src;
    if (shown) img.src = g.photo.src;
    img.alt = shown ? "صورة التحدي" : "";
    const actions = $("div", "ds-grid ds-grid--2");
    const decide = t => ctx.sendRaw({ t, n: g.n });
    actions.append(btn("صحيحة", "ds-btn--success ds-btn--lg", () => decide("photosRight"), { disabled: !shown }),
      btn("تخطّي", "ds-btn--lg", () => decide("photosSkip"), { disabled: !shown }));
    box.append(deadlinePill(g.until, ctx.now), $("span", "ds-label", `${name("a")} ${g.score.a} · ${name("b")} ${g.score.b}`), img,
      $("strong", "ds-label", shown ? g.photo.answer : "بانتظار عرض الصورة على التلفاز"), $("div", "ds-text", displayAliases(g.photo).join("، ")), actions);
    root.replaceChildren(box);
    return null;
  }
  if (on && g.photo && !g.pausedAt) {
    head.remove();
    image = previous || $("img", "ds-phone-picture");
    image.dataset.stamp = stamp;
    image.alt = "صورة التحدي على التلفاز";
    add(image);
  }

  if (g.phase === "setup") {
    const list = $("div", "ds-list");
    for (const r of PHOTO_RULES[mode]) list.appendChild($("div", "ds-list-item", r));
    add(list, banner("info", "tv", "انظر إلى التلفاز", "الحكم سيبدأ المباراة"));
    return null;
  }
  if (image && image.isConnected && ["rapid", "answer", "reveal"].includes(g.phase)) {
    add($("span", "ds-label ds-center", `${name("a")} ${g.score.a} · ${name("b")} ${g.score.b}`));
  } else add(scores(st, g));

  if (g.phase === "end") {
    const mine = g.winner === team;
    add(g.winner ? banner(mine ? "success" : "info", "trophy", `فاز ${name(g.winner)}!`, mine ? "نقطة لفريقك في السهرة" : "حظاً أوفر في اللعبة التالية") : banner("info", "trophy", "تعادل!"));
    return null;
  }

  if (g.participants && !g.participants.includes(ctx.me) && ["rapid", "reveal", "answer"].includes(g.phase)) {
    add(banner("info", "eye", "أنت تتابع هذه المباراة", "يمكنك المشاركة في التالية"));
    return null;
  }
  if (mode === "rapid") {
    if (g.phase === "result") {
      add(banner("info", "eye", "انتهى الدور"), until && deadlinePill(until, ctx.now));
      return null;
    }
    if (g.phase === "handoff") {
      add(banner("info", "play", `استعدّ يا ${name("b")}`, "الحكم يبدأ الدور الثاني"));
      return null;
    }
    const mine = g.turn === team;
    const clock = withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "timer");
    const num = $("span", "", "—");
    clock.appendChild(num);
    const typing = g.participants && !g.corrector;
    add(banner(mine ? "success" : "info", mine ? "megaphone" : "eye", mine ? "دور فريقك!" : `دور ${name(g.turn)}`, mine ? typing ? "اكتبوا اسم الصورة" : "سمّوا الصورة بصوت عالٍ" : "شاهدوا وانتظروا دوركم"), center(clock));
    if (typing && mine) add(answerForm(g));
    if (g.pausedAt) add(banner("info", "pause", "متوقفة مؤقتاً"));
    // فريق الدور يتخطّى الصورة بنفسه (للسرعة)، والحكم يحسب «صح»
    if (mine && !g.corrector && g.phase === "rapid" && !g.pausedAt) {
      const skip = btn("تخطَّ الصورة", "ds-btn--lg ds-btn--block", () => {
        skip.disabled = true; // حتى تصل الصورة التالية
        ctx.sendRaw({ t: "photosSkip", n: g.n });
        ctx.sfx.vibrate(30);
      }, { icon: "skip" });
      add(skip);
    }
    return (g1, now) => {
      const left = Math.max(0, Math.ceil((g1.until - (g1.pausedAt || now)) / 1000));
      num.textContent = String(left);
    };
  }

  // لعبتا الجرس
  const pad = $("button", `ds-buzzer ds-team-${team}`);
  pad.type = "button";
  const label = $("span", "", "جرس الفريق");
  pad.append(icon("bell"), label);
  pad.addEventListener("click", () => {
    if (pad.disabled) return;
    pad.disabled = true; // حتى يردّ الخادم
    ctx.sendRaw({ t: "photosRing", n: g.n });
    // إن لم يتغيّر الدور (ضغطة متقاربة أو فرق لحظي في الساعة) لا يعلق زر الجرس.
    setTimeout(() => { if (pad.isConnected && pad.dataset.open === "true") pad.disabled = false; }, 400);
    ctx.sfx.vibrate(40);
  });
  const note = $("p", "ds-text ds-text--dim", "");

  if (g.phase === "answer" && g.buzz) {
    const me = g.buzz.id === ctx.me;
    if (me && g.participants) {
      add(deadlinePill(g.until, ctx.now), answerForm(g));
      return null;
    }
    else add(banner(me ? "success" : g.buzz.team === team ? "info" : "danger", "bell", me ? "دورك! أجب بصوت عالٍ" : `${g.buzz.name} يجيب`, me ? "إجابة واحدة فقط" : g.buzz.team === team ? "من فريقك" : name(g.buzz.team)));
  }
  if (g.phase === "result") {
    const right = g.last?.kind === "right";
    add(banner(right && g.last.team === team ? "success" : "info", right ? "check" : "eye", g.photo?.answer || "", right ? `${g.last.name} · نقطة لـ ${name(g.last.team)}` : "بلا نقطة"));
    if (g.nextAt) {
      if (until) add(center(deadlinePill(until, ctx.now)));
      return null;
    }
  }
  if (g.pausedAt) add(banner("info", "pause", "متوقفة مؤقتاً"));
  // الجرس المغلق لا يظهر (كما في «حروف مع حسين»): شارة وعنوان مكانه
  const closed = $("div", "ds-center");
  const badge = $("span", "ds-badge-icon ds-badge-icon--lg");
  const title = $("h2", "ds-title ds-title--sm", "");
  closed.append(badge, title);
  add(center(pad, closed), center(note));
  let badgeIcon = "";

  return (g1, now) => {
    const t = g1.pausedAt || now;
    const lock = Math.max(0, Math.ceil(((g1.locks?.[team] || 0) - t) / 1000));
    const open = g1.phase === "reveal" && !g1.pausedAt && !lock;
    if (pad.dataset.open !== String(open)) {
      pad.dataset.open = String(open);
      pad.disabled = !open;
      pad.hidden = !open;
      closed.hidden = open;
    }
    let text;
    let head = "";
    let ic = "bell";
    if (g1.phase === "reveal") {
      const timeout = g1.last?.team === team && g1.last.kind === "timeout";
      text = g1.pausedAt ? "الحكم أوقف اللعب" : lock ? (timeout ? "انتهت مهلة الإجابة" : "جرس الفريق مقفول مؤقتاً") : "اضغط متى عرفت الصورة";
      head = g1.pausedAt ? "الجرس متوقف" : lock ? `جرس فريقك مقفول · ${lock}` : "";
      ic = g1.pausedAt ? "pause" : "lock";
    } else if (g1.phase === "answer") {
      text = `مهلة الإجابة · ${Math.max(0, Math.ceil((g1.until - t) / 1000))}`;
      head = "جاري الإجابة";
      ic = "timer";
    } else {
      text = "انظر إلى التلفاز";
      head = "بانتظار الصورة التالية";
      ic = "tv";
    }
    if (note.textContent !== text) note.textContent = text;
    if (title.textContent !== head) title.textContent = head;
    if (badgeIcon !== ic) {
      badgeIcon = ic;
      badge.replaceChildren(icon(ic));
    }
  };
}

function sounds(g, team) {
  const fresh = seen.mode === g.mode;
  if (fresh && g.n !== seen.n) {
    if (g.phase === "answer" && seen.phase === "reveal" && g.buzz) {
      if (g.buzz.id === ctx.me) {
        ctx.sfx.play("buzz");
        ctx.sfx.vibrate([60, 40, 60]);
      } else ctx.sfx.play("click");
    }
    const l = g.last;
    if (l && l.n !== seen.lastN) {
      const mine = l.team === team;
      if (l.kind === "right") ctx.sfx.play(mine ? "correct" : "point");
      else if (l.kind === "wrong" || l.kind === "timeout") {
        ctx.sfx.play("wrong");
        if (mine) ctx.sfx.vibrate(150);
      }
    }
    if (g.mode === "rapid" && g.phase === "rapid" && (seen.phase === "setup" || seen.phase === "handoff") && g.turn === team) ctx.sfx.vibrate([30, 40, 30]);
    if (g.phase === "end" && seen.phase !== "end") {
      const won = g.winner === team;
      ctx.sfx.play(won ? "celebrate" : g.winner ? "wrong" : "reveal");
      ctx.sfx.vibrate(won ? [60, 60, 160] : 200);
    }
  }
  seen.mode = g.mode;
  seen.phase = g.phase;
  seen.n = g.n;
  seen.lastN = g.last?.n ?? null;
}
