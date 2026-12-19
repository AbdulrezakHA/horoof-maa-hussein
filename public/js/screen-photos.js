/* ==================================================================
   الشاشة الكبيرة — ألعاب الصور: «سمّيها» و«مين شافها أول؟» و«قطعة قطعة»
   الصورة في إطار مربّع، وبجانبها النقاط والسؤال والوقت.
   الجواب لا يصل التلفاز إلا بعد الكشف (الخادم يخفيه).
   كل العناصر من مكتبة نظام التصميم (ds-*)، والرموز من /icons.svg.
   ================================================================== */
import { PHOTO_GAMES, PHOTO_TITLES, PHOTO_RULES, photoElapsed, photoRevealMs } from "/shared/photos.js";
import { icon, fitInside } from "/js/ds.js";
import { $, withIcon } from "/js/draw-view.js";
import { createPhotoCanvas } from "/js/photos-picture.js";
import { roleReady, deadlinePill } from "./role-ready.js";

let ctx = null; // { sfx, getState, now, confetti(color) }
let root = null;
let lastKey = "";
let live = null;
let resultSide = null;
let frame = 0;
const pic = createPhotoCanvas();
const thumbnail = document.createElement("canvas");
thumbnail.width = thumbnail.height = 320;
let thumbnailFormat = "image/webp";

function encodeThumbnail() {
  const data = thumbnail.toDataURL(thumbnailFormat, 0.7);
  // المتصفح الذي لا يكتب WebP يعيد PNG تلقائياً. الخادم يقبل JPEG المضغوط أيضاً.
  if (data.startsWith(`data:${thumbnailFormat};`) && data.length <= 130000) return data;
  if (data.startsWith("data:image/png;")) thumbnailFormat = "image/jpeg";
  return thumbnail.toDataURL("image/jpeg", 0.55);
}
const seen = { mode: null, phase: null, n: -1, lastN: null, sec: -1 };

const RULE_ICONS = {
  rapid: ["users", "megaphone", "check", "shapes", "trophy"],
  blur: ["eye", "bell", "lock", "check", "trophy"],
  pieces: ["shapes", "bell", "lock", "check", "trophy"],
};
const ICONS = { rapid: "timer", blur: "sparkle", pieces: "shapes" };

export function initPhotosScreen(context) {
  ctx = context;
  root = document.getElementById("photosScreen");
}

const tName = (st) => (k) => st.teams?.[k]?.name || (k === "a" ? "الفريق الأول" : "الفريق الثاني");

export function renderPhotosScreen(st) {
  if (!root || !st) return;
  const mode = PHOTO_GAMES[st.game];
  if (!mode) return stop();
  const g = st.photos[mode];
  sounds(st, g);
  if (st.session?.readiness || mode === "rapid" && g.phase === "result") {
    stop();
    lastKey = "";
    live = null;
    const box = $("div", "ds-center ds-tvmain");
    box.append($("h1", "ds-title", PHOTO_TITLES[mode]), scores(st, g));
    if (st.session?.readiness) {
      box.append(roleReady(st));
      if (!g.pausedAt) box.append($("p", "ds-text", mode !== "rapid" ? "اضغطوا الجرس ثم اكتبوا الإجابة" : g.config.input === "spoken" ? "سمّوا الصور بصوت عالٍ" : "اكتبوا الإجابات من جوالاتكم"));
    } else {
      box.append($("h2", "ds-title", "انتهى الدور · راجعوا القرارات من الجوال"));
      if (!st.session?.review?.active) box.append(deadlinePill(g.nextAt, ctx.now));
    }
    root.replaceChildren(box);
    return;
  }
  const key = JSON.stringify([mode, g.phase, g.n, g.since, g.nextAt, st.session?.review?.active, g.config?.prompts, g.total, g.score, g.turn, g.pausedAt, g.last, st.teams.a.name, st.teams.b.name, st.teams.a.color, st.teams.b.color]);
  if (key !== lastKey) {
    releaseResult();
    lastKey = key;
    live = draw(st, g, mode);
  }
  if (live && !frame) loop();
}

function releaseResult() {
  resultSide?.dsFit?.disconnect();
  resultSide = null;
}

function stop() {
  releaseResult();
  cancelAnimationFrame(frame);
  frame = 0;
  lastKey = "";
}

function loop() {
  frame = requestAnimationFrame(() => {
    frame = 0;
    const st = ctx.getState();
    const mode = PHOTO_GAMES[st?.game];
    if (!mode || !live) return;
    live(st.photos[mode], ctx.now());
    loop();
  });
}

function scores(st, g) {
  const duo = $("div", "ds-duo");
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    if (g.mode === "rapid" && (g.phase === "rapid" || g.phase === "handoff")) {
      const turn = g.phase === "handoff" ? "b" : g.turn;
      box.classList.toggle("is-turn", turn === k);
      box.classList.toggle("is-waiting", turn !== k);
    }
    if (g.buzz) box.classList.toggle("is-turn", g.buzz.team === k);
    box.append($("span", "ds-team-name", tName(st)(k)), $("span", "ds-score", String(g.score[k])));
    duo.appendChild(box);
  }
  return duo;
}

function timebar() {
  const bar = $("div", "ds-timebar");
  const fill = $("div", "ds-timebar-fill");
  bar.appendChild(fill);
  return {
    node: bar,
    set(frac, urgent) {
      bar.style.setProperty("--p", Math.max(0, Math.min(1, frac)).toFixed(3));
      bar.classList.toggle("is-urgent", !!urgent);
    },
  };
}

function rules(mode) {
  const box = $("div", "ds-rules");
  PHOTO_RULES[mode].forEach((text, i) => {
    const d = $("div", `ds-rule ds-pop-in${i === 2 && mode !== "rapid" ? " ds-rule--foul" : ""}`);
    d.style.setProperty("--i", i);
    const badge = $("span", "ds-rule-icon");
    badge.appendChild(icon(RULE_ICONS[mode][i]));
    d.append(badge, $("span", "ds-rule-text", text));
    box.appendChild(d);
  });
  return box;
}

function draw(st, g, mode) {
  const name = tName(st);
  const title = withIcon("h1", "ds-title", ICONS[mode], PHOTO_TITLES[mode]);

  if (g.phase === "setup") {
    const main = $("div", "ds-tvbody");
    main.style.gridRow = "1 / -1";
    main.append(title, rules(mode), $("p", "ds-text ds-text--dim", "بانتظار الحكم لبدء المباراة…"));
    root.replaceChildren(main);
    return null;
  }

  if (g.phase === "end") {
    const main = $("div", "ds-tvbody");
    main.style.gridRow = "1 / -1";
    main.append(
      icon("trophy", "ds-trophy ds-float"),
      $("h2", "ds-winner ds-pop-in", g.winner ? `فاز ${name(g.winner)}!` : "تعادل!"),
      scores(st, g),
      g.winner ? withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${g.winner}`, "star", "+1 نقطة للسهرة") : $("p", "ds-text ds-text--dim", "لا نقطة للسهرة في التعادل"),
    );
    root.replaceChildren(main);
    return null;
  }

  if (g.phase === "handoff") {
    const main = $("div", "ds-tvbody");
    main.style.gridRow = "1 / -1";
    main.append(
      title,
      scores(st, g),
      withIcon("span", "ds-pill ds-pill--lg ds-pill--team ds-team-b", "play", `استعدّ يا ${name("b")}`),
      $("p", "ds-text ds-text--dim", `صور مختلفة بالعدد نفسه · ${g.turnMs / 1000} ثانية`),
    );
    root.replaceChildren(main);
    return null;
  }

  // الصورة وبجانبها النقاط والحالة
  const board = $("div", "ds-tvdraw");
  board.style.gridRow = "1 / -1";
  const frameBox = $("div", "ds-canvas ds-canvas--square");
  frameBox.appendChild(pic.canvas);
  const side = $("div", "ds-tvdraw-side");
  board.append(frameBox, side);
  root.replaceChildren(board);

  const head = $("div", "ds-stack");
  head.append(withIcon("h3", "ds-title ds-title--sm", ICONS[mode], PHOTO_TITLES[mode]), withIcon("span", "ds-pill ds-pill--dark", "shapes", progress(g)));
  side.append(head, scores(st, g));
  if (g.photo?.prompt && g.config?.prompts !== false) {
    const prompt = g.photo.prompt;
    side.appendChild($("h2", prompt.length > 45 ? "ds-title ds-title--xs" : "ds-title", prompt));
  }

  let bar = null;
  const clock = withIcon("span", "ds-pill ds-pill--dark", "timer");
  const seconds = $("span");
  clock.append(seconds);
  if (g.phase === "rapid") {
    side.appendChild(withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${g.turn}`, "megaphone", `دور ${name(g.turn)}`));
    if (g.participants) side.append($("p", "ds-text", g.corrector ? `المصحح: ${st.players[g.corrector]?.name}` : "اكتبوا الإجابة على الجوال"));
    bar = timebar();
    side.appendChild(bar.node);
  }
  if (g.phase === "reveal") {
    const note = withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "bell", "اضغطوا الجرس متى عرفتموها");
    bar = timebar();
    side.append(note, bar.node);
  }
  if (g.phase === "answer" && g.buzz) {
    side.appendChild(withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${g.buzz.team}`, "bell", `${g.buzz.name} ${g.participants ? "يكتب الإجابة على الجوال" : "يجيب"}`));
    bar = timebar();
    side.appendChild(bar.node);
  }
  if (bar) head.lastElementChild.replaceWith(withProgress());
  function withProgress() {
    const row = $("div", "ds-cluster ds-cluster--center");
    row.append(withIcon("span", "ds-pill ds-pill--dark", "shapes", progress(g)), clock);
    return row;
  }
  if (g.phase === "result") {
    side.classList.add("ds-photo-result", "ds-fit");
    const right = g.last?.kind === "right";
    const ans = $("span", `ds-answer ds-pop-in ${right ? `ds-answer--team ds-team-${g.last.team}` : "ds-answer--sun"}`);
    ans.append(icon(right ? "check" : "eye"), $("span", "ds-answer-label", "الجواب"), $("span", "", g.photo?.answer || ""));
    const result = $("div", "ds-cluster ds-cluster--center");
    result.append(right ? withIcon("span", `ds-pill ds-pill--team ds-team-${g.last.team}`, "check", `${g.last.name} · نقطة لـ ${name(g.last.team)}`) : withIcon("span", "ds-pill ds-pill--dark", "eye", "بلا نقطة"));
    if (g.nextAt && !st.session?.review?.active) result.append(deadlinePill(g.nextAt, ctx.now));
    side.append(ans, result);
    if (g.photo?.author) side.appendChild($("p", "ds-hint", `الصورة: ${g.photo.author} · ${g.photo.license}`));
  }
  const locks = $("div", "ds-cluster ds-cluster--center");
  if (g.phase === "reveal" || g.phase === "answer") side.appendChild(locks);
  if (g.pausedAt) side.appendChild(withIcon("span", "ds-pill ds-pill--lg ds-pill--dark", "pause", "متوقفة مؤقتاً"));
  if (g.phase === "result") {
    resultSide = side;
    fitInside(side);
  }

  let nextFrame = 0, pendingFrame = false;
  let lastPaint, sentPaint, encoded;
  return (g1, now) => {
    pic.paint(g1, now);
    const visible = g1.relay && !g1.pausedAt && ctx.visible() && pic.ready();
    // لا نرسل إلا لقطة الإطار السابق بعد إتاحة فرصة عرضه على التلفاز.
    if (visible && pendingFrame) {
      const stamp = { n: g1.n, since: g1.since };
      if (g1.phase === "rapid") ctx.send({ t: "pictureShown", ...stamp });
      else if (ctx.send({ t: "pictureFrame", mode, ...stamp, src: encoded })) sentPaint = lastPaint;
    }
    pendingFrame = visible && now >= nextFrame && (mode === "rapid" || sentPaint !== pic.revision());
    if (pendingFrame) {
      nextFrame = now + (mode === "blur" && g1.phase === "reveal" ? 300 : 500);
      // عند ثبات الصورة (خصوصاً أثناء الكتابة) نعيد استخدام النسخة المصغّرة.
      if (mode !== "rapid" && lastPaint !== pic.revision()) {
        const c = thumbnail.getContext("2d");
        c.clearRect(0, 0, 320, 320);
        c.drawImage(pic.canvas, 0, 0, 320, 320);
        encoded = encodeThumbnail();
        lastPaint = pic.revision();
      }
    }
    if (bar) {
      let left;
      if (g1.phase === "reveal") {
        const total = photoRevealMs(g1) + (g1.timing?.final || 0) * 1000;
        left = total - photoElapsed(g1, now);
        bar.set(left / Math.max(1, total), left <= (g1.timing?.final || 0) * 1000);
      } else {
        const total = g1.phase === "rapid" ? g1.turnMs : (g1.timing?.answer || 5) * 1000;
        left = Math.max(0, g1.until - (g1.pausedAt || now));
        bar.set(left / Math.max(1, total), left <= 5000);
        tickSound(g1, left);
      }
      const text = `${Math.max(0, Math.ceil(left / 1000))} ث`;
      if (seconds.textContent !== text) seconds.textContent = text;
    }
    // جرس فريق مقفول بعد خطأ: عدّ تنازلي ظاهر للجميع
    if (g1.phase === "reveal" || g1.phase === "answer") {
      const text = ["a", "b"]
        .filter((k) => (g1.locks[k] || 0) > (g1.pausedAt || now))
        .map((k) => `${tName(ctx.getState())(k)}: جرس مقفول ${Math.ceil((g1.locks[k] - (g1.pausedAt || now)) / 1000)}`)
        .join(" · ");
      if (locks.dataset.text !== text) {
        locks.dataset.text = text;
        locks.replaceChildren(...(text ? [withIcon("span", "ds-pill ds-pill--coral", "lock", text)] : []));
      }
    }
  };
}

function progress(g) {
  if (g.mode === "rapid") return `صورة ${g.played}`;
  return `صورة ${g.played} من ${g.total}`;
}

function tickSound(g, left) {
  const sec = Math.ceil(left / 1000);
  if (sec === seen.sec || g.pausedAt) return;
  seen.sec = sec;
  if (g.phase === "rapid" && sec > 0 && sec <= 5) ctx.sfx.play("tickUrgent");
  if (g.phase === "answer" && sec > 0 && sec <= 3) ctx.sfx.play("tick");
}

function sounds(st, g) {
  const fresh = seen.mode === g.mode;
  if (fresh && g.n !== seen.n) {
    if (g.phase === "answer" && seen.phase === "reveal") ctx.sfx.play("buzz");
    const l = g.last;
    if (l && l.n !== seen.lastN) {
      if (l.kind === "right") ctx.sfx.play(g.mode === "rapid" ? "point" : "correct");
      else if (l.kind === "wrong") ctx.sfx.play("wrong");
      else if (l.kind === "timeout") ctx.sfx.play("timeout");
      else if (l.kind === "none") ctx.sfx.play("reveal");
    }
    if (g.phase === "handoff" && seen.phase === "rapid") ctx.sfx.play("turnSwitch");
    if ((g.phase === "rapid" || g.phase === "reveal") && seen.phase === "setup") ctx.sfx.play("open");
    if (g.phase === "end" && seen.phase !== "end") {
      setTimeout(() => {
        const current = ctx.getState();
        if (PHOTO_GAMES[current?.game] !== g.mode || current.photos[g.mode].phase !== "end" || current.photos[g.mode].n !== g.n) return;
        ctx.sfx.play("gameWin");
        if (g.winner) ctx.confetti?.(getComputedStyle(document.documentElement).getPropertyValue(`--team-${g.winner}`).trim());
      }, 500);
    }
  }
  seen.mode = g.mode;
  seen.phase = g.phase;
  seen.n = g.n;
  seen.lastN = g.last?.n ?? null;
}
