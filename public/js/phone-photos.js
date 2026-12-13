/* ==================================================================
   جوال اللاعب — ألعاب الصور
   - «مين شافها أول؟» و«قطعة قطعة»: جرس الفريق، ومعه عدّ قفل الجرس بعد الخطأ
   - «سمّيها»: بلا جرس، يرى دور من والوقت، وفريق الدور له زر «تخطَّ»
   الصورة نفسها على التلفاز فقط.
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { PHOTO_GAMES, PHOTO_TITLES, PHOTO_RULES } from "/shared/photos.js";
import { icon } from "/js/ds.js";
import { $, withIcon, banner, center, btn } from "/js/draw-view.js";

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
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderPhotosPhone(st) {
  if (!root || !st) return;
  const mode = PHOTO_GAMES[st.game];
  if (!mode) return;
  const g = st.photos[mode];
  const team = ctx.myTeam();
  sounds(g, team);
  const key = JSON.stringify([mode, g.phase, g.n, g.score, g.turn, !!g.pausedAt, team, st.teams.a.name, st.teams.b.name]);
  if (key !== lastKey) {
    lastKey = key;
    live = draw(st, g, mode, team);
  }
  live?.(g, ctx.now());
  if (!tick) {
    tick = setInterval(() => {
      const s = ctx.getState();
      const m = PHOTO_GAMES[s?.game];
      if (!m) {
        clearInterval(tick);
        tick = null;
        return;
      }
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

function draw(st, g, mode, team) {
  const name = tName(st);
  const head = withIcon("h1", "ds-title ds-title--sm", ICONS[mode], PHOTO_TITLES[mode]);
  root.replaceChildren(head);
  const add = (...kids) => root.append(...kids.filter(Boolean));

  if (g.phase === "setup") {
    const list = $("div", "ds-list");
    for (const r of PHOTO_RULES[mode]) list.appendChild($("div", "ds-list-item", r));
    add(list, banner("info", "tv", "انظر إلى التلفاز", "الحكم سيبدأ المباراة"));
    return null;
  }
  add(scores(st, g));

  if (g.phase === "end") {
    const mine = g.winner === team;
    add(g.winner ? banner(mine ? "success" : "info", "trophy", `فاز ${name(g.winner)}!`, mine ? "نقطة لفريقك في السهرة" : "حظاً أوفر في اللعبة التالية") : banner("info", "trophy", "تعادل!"));
    return null;
  }

  if (mode === "rapid") {
    if (g.phase === "handoff") {
      add(banner("info", "play", `استعدّ يا ${name("b")}`, "الحكم يبدأ الدور الثاني"));
      return null;
    }
    const mine = g.turn === team;
    const clock = withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "timer");
    const num = $("span", "", "—");
    clock.appendChild(num);
    add(banner(mine ? "success" : "info", mine ? "megaphone" : "eye", mine ? "دور فريقك!" : `دور ${name(g.turn)}`, mine ? "سمّوا الصورة على التلفاز بصوت عالٍ" : "شاهدوا وانتظروا دوركم"), center(clock));
    if (g.pausedAt) add(banner("info", "pause", "متوقفة مؤقتاً"));
    // فريق الدور يتخطّى الصورة بنفسه (للسرعة)، والحكم يحسب «صح»
    if (mine && g.phase === "rapid" && !g.pausedAt) {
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
    ctx.sendRaw({ t: "photosRing" });
    ctx.sfx.vibrate(40);
  });
  const note = $("p", "ds-text ds-text--dim", "");

  if (g.phase === "answer" && g.buzz) {
    const me = g.buzz.id === ctx.me;
    add(banner(me ? "success" : g.buzz.team === team ? "info" : "danger", "bell", me ? "دورك! أجب بصوت عالٍ" : `${g.buzz.name} يجيب`, me ? "إجابة واحدة فقط" : g.buzz.team === team ? "من فريقك" : name(g.buzz.team)));
  }
  if (g.phase === "result") {
    const right = g.last?.kind === "right";
    add(banner(right && g.last.team === team ? "success" : "info", right ? "check" : "eye", g.photo?.answer || "", right ? `${g.last.name} · نقطة لـ ${name(g.last.team)}` : "بلا نقطة"));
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
      text = g1.pausedAt ? "الحكم أوقف اللعب" : lock ? "بعد إجابة خاطئة" : "اضغط متى عرفت الصورة";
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
