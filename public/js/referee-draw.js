/* ==================================================================
   لوحة الحكم — «خربشة»
   تُرسم داخل #drawCard حسب مرحلة اللعبة:
     rules → ready → choose → turn ⇄ paused → steal → turnEnd → ready … → over
   والإعدادات في تبويبها (#drawSettings).
   ================================================================== */
import { DRAW_FOULS, DRAW_RULES, DRAW_HINT_NAMES, DRAW_ACTIVE, drawNextHint, drawPoints, drawStage, pickDrawPlayer } from "/shared/draw.js";
import { icon } from "/js/ds.js";
import { createDrawFeed } from "/js/draw-link.js";
import { $, withIcon, btn, banner, cluster, levelName, pointsText, resultText, hintsNode, drawTime, createViewer } from "/js/draw-view.js";

let ctx = null; // { act, toast, transport, getState, getPeers, remainingMs, now, inGameView }
let feed = null;
let viewer = null;
let foulOpen = false;
let tick = null;
let packs = [];
let packsKey = "";
let cardKey = "";
let live = null; // تحديث ما يتغيّر مع الوقت

const el = (id) => document.getElementById(id);
const stageNow = () => {
  const st = ctx?.getState();
  return st?.game === "draw" ? drawStage(st.draw) : null;
};

export function initDraw(context) {
  ctx = context;
  feed = createDrawFeed(ctx.transport);
  viewer = createViewer();
  loadPacks();

  el("drawTarget")?.addEventListener("change", (e) => ctx.act("drawConfig", { target: Number(e.target.value) }));
  el("drawSeconds")?.addEventListener("change", (e) => ctx.act("drawConfig", { drawSeconds: Number(e.target.value) }));
  el("drawMode")?.addEventListener("change", (e) => {
    ctx.act("drawConfig", { mode: e.target.value });
    ctx.toast(e.target.value === "typing" ? "الإجابة بالكتابة من الجوالات" : "الإجابة بالصوت", "sliders");
  });
  el("drawHints")?.addEventListener("change", (e) => ctx.act("drawConfig", { hintsOn: e.target.checked }));
  el("drawNewBtn")?.addEventListener("click", () => {
    if (confirm("بدء لعبة «خربشة» جديدة؟ تُصفَّر النقاط.")) {
      ctx.act("drawNew");
      ctx.toast("لعبة جديدة — القوانين على الشاشة", "undo");
    }
  });

  // اختصارات لوحة المفاتيح: 1 صح · 2 خطأ أو مخالفة · مسافة إيقاف/استئناف
  document.addEventListener("keydown", (e) => {
    const stage = stageNow();
    if (!stage || !ctx.inGameView()) return;
    const tag = (e.target?.tagName || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "1" && (stage === "turn" || stage === "steal")) right();
    else if (e.key === "2" && stage === "steal") wrong();
    else if (e.key === "2" && stage === "turn") toggleFoul();
    else if (e.key === " " && ["choose", "turn", "steal"].includes(stage)) {
      e.preventDefault();
      pause();
    }
  });
  return feed;
}

function right() {
  ctx.act("drawRight");
  ctx.toast("صح!", "check");
}
function wrong() {
  ctx.act("drawWrong");
  ctx.toast("جواب خاطئ", "close");
}
function pause() {
  ctx.act(ctx.getState().draw.phase === "paused" ? "drawResume" : "drawPause");
}
function toggleFoul() {
  foulOpen = !foulOpen;
  renderDraw();
}

/* ---------------- الإعدادات ---------------- */

async function loadPacks() {
  try {
    packs = (await (await fetch("/api/draw/packs")).json()).packs || [];
  } catch {
    packs = [];
  }
  packsKey = "";
  renderSettings();
}

function renderSettings() {
  const d = ctx?.getState()?.draw;
  const list = el("drawPacks");
  if (!d || !list) return;
  const set = (id, value) => {
    const f = el(id);
    if (f && document.activeElement !== f) f.value = value;
  };
  set("drawTarget", d.target);
  set("drawSeconds", d.drawSeconds);
  set("drawMode", d.mode);
  el("drawMode").disabled = DRAW_ACTIVE.includes(d.phase);
  el("drawHints").checked = d.hintsOn;

  const active = d.packs || [];
  const key = JSON.stringify([packs.map((p) => p.id + p.total), active]);
  if (key === packsKey) return;
  packsKey = key;
  list.replaceChildren();
  const all = active.length === 0;
  for (const p of packs) {
    const row = $("label", "ds-list-item");
    const cb = $("input", "ds-switch");
    cb.type = "checkbox";
    cb.checked = all || active.includes(p.id);
    cb.addEventListener("change", () => {
      const next = new Set(active.length ? active : packs.map((x) => x.id));
      if (cb.checked) next.add(p.id);
      else next.delete(p.id);
      if (!next.size) {
        cb.checked = true;
        ctx.toast("لا بد من موضوع واحد على الأقل", "warning");
        return;
      }
      ctx.act("drawConfig", { packs: next.size >= packs.length ? [] : [...next] });
    });
    row.append(cb, withIcon("span", "ds-text", p.icon || "brush", ` ${p.name}`), $("span", "ds-hint", `${p.total} كلمة`));
    list.appendChild(row);
  }
  const chosen = all ? packs : packs.filter((p) => active.includes(p.id));
  el("drawPacksReadout").textContent = `المفعّل: ${chosen.length} موضوع · ${chosen.reduce((n, p) => n + p.total, 0)} كلمة`;
}

/* ---------------- البطاقة ---------------- */

function scoreboard(st) {
  const d = st.draw;
  const duo = $("div", "ds-duo");
  const playing = !["setup", "rules", "over"].includes(d.phase);
  for (const k of ["a", "b"]) {
    const box = $("div", `ds-team ds-team--stack ds-team-${k}`);
    box.classList.toggle("is-turn", playing && d.turnTeam === k);
    box.classList.toggle("is-waiting", playing && d.turnTeam !== k);
    const small = (name, label, delta) => {
      const b = withIcon("button", "ds-btn ds-btn--icon ds-btn--sm", name);
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => ctx.act("drawAdjust", { team: k, delta }));
      return b;
    };
    box.append(
      $("div", "ds-team-name", st.teams[k].name),
      $("div", "ds-score", String(d.score[k])),
      $("div", "ds-team-meta", d.swapUsed[k] ? "استعمل التبديل" : "له تبديل"),
      cluster("ds-cluster--tight", small("minus", "تقليل نقطة", -1), small("plus", "زيادة نقطة", 1)),
    );
    duo.appendChild(box);
  }
  return duo;
}

function onlineCount(st, team) {
  const on = new Set(ctx.getPeers()?.players || []);
  return Object.values(st.players || {}).filter((p) => !p.pseudo && p.team === team && on.has(p.id)).length;
}

function clockPill() {
  const pill = withIcon("span", "ds-pill ds-pill--dark", "timer");
  const num = $("span", "", "—");
  pill.appendChild(num);
  return {
    node: pill,
    update(st) {
      const { secs } = drawTime(st.draw, ctx.remainingMs);
      num.textContent = st.draw.phase === "paused" ? `${secs} (متوقف)` : String(secs);
      const urgent = st.draw.timer.running && secs <= 10;
      pill.classList.toggle("ds-pill--coral", urgent);
      pill.classList.toggle("ds-pill--dark", !urgent);
    },
  };
}

const pauseBtn = (d) => btn(d.phase === "paused" ? "استئناف" : "إيقاف", "", pause, { icon: d.phase === "paused" ? "play" : "pause", disabled: !d.timer.running && d.phase !== "paused" });

/** تخمينات الكتابة، ولكل خاطئ زر «اقبله». */
function guessList(d, canAccept) {
  if (!d.guesses.length) return null;
  const list = $("div", "ds-list");
  d.guesses.map((g, i) => [g, i]).slice(-8).reverse().forEach(([g, i]) => {
    const row = $("div", "ds-list-item");
    row.append(withIcon("span", `ds-pill ds-pill--team ds-team-${g.team}`, g.ok ? "check" : "close", g.name), $("span", "ds-text", g.text));
    if (!g.ok && canAccept(g)) row.append(btn("اقبله", "ds-btn--sm ds-btn--success", () => ctx.act("drawAccept", { index: i }), { icon: "check" }));
    list.appendChild(row);
  });
  return list;
}

export function renderDraw() {
  const card = el("drawCard");
  const st = ctx?.getState();
  if (!card || !st || st.game !== "draw") {
    cardKey = "";
    return;
  }
  renderSettings();
  const d = st.draw;
  const key = JSON.stringify([d, st.teams, ctx.getPeers()?.players, foulOpen]);
  if (key !== cardKey) {
    cardKey = key;
    live = build(card, st);
  }
  live?.(st);
  if (!tick && d.timer.running) {
    tick = setInterval(() => {
      const now = ctx.getState();
      if (!now || now.game !== "draw" || !now.draw.timer.running) {
        clearInterval(tick);
        tick = null;
        return;
      }
      live?.(now);
    }, 250);
  }
}

function build(card, st) {
  const d = st.draw;
  const stage = drawStage(d);
  const tName = (k) => st.teams[k]?.name || "";
  const other = d.turnTeam === "a" ? "b" : "a";
  const body = $("div", "ds-stack");
  card.replaceChildren(withIcon("div", "ds-card-title", "brush", " خربشة"), scoreboard(st), body);
  const add = (...kids) => body.append(...kids.filter(Boolean));
  if (stage !== "turn") foulOpen = false;
  const withPaper = ["turn", "steal", "turnEnd"].includes(stage);

  if (stage === "setup") {
    add($("p", "ds-text", "ابدأ لعبة جديدة لعرض القوانين على الشاشة."), btn("لعبة جديدة", "ds-btn--primary ds-btn--lg", () => ctx.act("drawNew"), { icon: "undo" }));
  }

  if (stage === "rules") {
    const list = $("div", "ds-list");
    for (const r of DRAW_RULES) list.appendChild($("div", "ds-list-item", r));
    add(
      banner("info", "scroll", `القوانين على الشاشة. القرعة: يبدأ ${tName(d.startTeam)}`),
      list,
      cluster("", btn("بالصوت", "", () => ctx.act("drawConfig", { mode: "voice" }), { icon: "megaphone" }), btn("بالكتابة", "", () => ctx.act("drawConfig", { mode: "typing" }), { icon: "pen" })),
      $("p", "ds-hint", d.mode === "typing" ? "الإجابة بالكتابة: تُطابَق تلقائياً، ولك قبول صيغة أخرى." : "الإجابة بالصوت: أنت تضغط «صح» أو «خطأ»."),
      btn("ابدأ اللعبة", "ds-btn--success ds-btn--lg", () => ctx.act("drawBegin"), { icon: "play" }),
    );
    for (const [i, b] of [...body.querySelectorAll(".ds-cluster > .ds-btn")].entries()) b.setAttribute("aria-pressed", String((i === 1) === (d.mode === "typing")));
  }

  if (stage === "ready") {
    add(
      withIcon("span", `ds-pill ds-pill--lg ds-pill--team ds-team-${d.turnTeam}`, "users", `دور ${tName(d.turnTeam)}`),
      d.drawer ? withIcon("div", "ds-card-title", "brush", ` الرسّام: ${d.drawer.name}`) : banner("danger", "warning", "لا يوجد لاعب متصل في هذا الفريق!"),
    );
    const n = onlineCount(st, d.turnTeam);
    if (n < 2) add(banner("danger", "warning", `${tName(d.turnTeam)} فيه ${n} لاعب متصل فقط، ويحتاج الرسّام زميلاً يخمّن.`));
    if (d.tiebreak) add(banner("info", "target", "تعادل! دور إضافي لكل فريق"));
    add(
      $("p", "ds-hint", "تأكّد أن الرسّام يمسك جواله، ثم ابدأ: تظهر له ثلاث كلمات."),
      cluster("", btn("قرعة أخرى", "", () => ctx.act("drawPick"), { icon: "dice" }), btn("ابدأ الدور", "ds-btn--success ds-btn--lg", () => ctx.act("drawStartTurn"), { icon: "play", disabled: !d.drawer })),
    );
  }

  if (stage === "choose") {
    const c = clockPill();
    add(cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--team ds-team-${d.turnTeam}`, "brush", `${d.drawer?.name || ""} يختار`), c.node), $("p", "ds-hint", "يختار الرسّام من جواله، ولك الاختيار عنه:"));
    for (const w of d.choices) {
      const b = $("button", `ds-pick${["", "", " ds-pick--medium", " ds-pick--hard"][w.level]}`);
      b.type = "button";
      b.disabled = d.phase !== "choose";
      b.append($("span", "ds-pick-word", w.word), $("span", "ds-pick-meta", `${levelName(w.level)} · ${w.topic}`), $("span", "ds-pick-points", String(w.level + 1)));
      b.addEventListener("click", () => ctx.act("drawChoose", { level: w.level }));
      add(b);
    }
    add(cluster("", btn("بدّل الكلمات", "", () => ctx.act("drawSwap"), { icon: "swap", disabled: d.swapUsed[d.turnTeam] || d.phase !== "choose" }), pauseBtn(d)));
    return c.update;
  }

  if (withPaper) {
    const c = clockPill();
    const answer = $("div", "ds-card ds-card--preview ds-center");
    answer.append(withIcon("span", "ds-chip", "sparkle", d.card ? `${d.card.topic} · ${levelName(d.card.level)}` : ""), $("div", "ds-word", d.card?.word || d.result?.word || ""));
    if (d.card?.alts?.length) answer.append($("p", "ds-hint", `يُقبل أيضاً: ${d.card.alts.join("، ")}`));

    if (stage === "turn") {
      add(
        cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--team ds-team-${d.turnTeam}`, "brush", `${d.drawer?.name || ""} · ${pointsText(drawPoints(d.card, d.hints))}`), c.node),
        d.phase === "paused" ? banner("info", "pause", "متوقف مؤقتاً") : null,
        answer,
      );
      if (foulOpen) {
        const grid = $("div", "ds-grid");
        for (const [reason, label] of Object.entries(DRAW_FOULS)) {
          grid.appendChild(btn(label, "ds-btn--danger ds-btn--sm", () => {
            foulOpen = false;
            ctx.act("drawFoul", { reason });
            ctx.toast(`${label} — الفرصة لـ ${tName(other)}`, "ban");
          }));
        }
        grid.appendChild(btn("إلغاء", "ds-btn--sm", toggleFoul, { icon: "close" }));
        add(withIcon("div", "ds-card-title", "ban", " سبب المخالفة؟"), grid);
      } else {
        add(cluster("", btn("صح", "ds-btn--success ds-btn--lg", right, { icon: "check" }), btn("مخالفة", "ds-btn--danger ds-btn--lg", toggleFoul, { icon: "ban" }), pauseBtn(d)));
      }
      const hintBtn = btn("", "ds-btn--info", () => ctx.act("drawHint"));
      add(d.hints.length ? hintsNode(d.hints) : null, viewer.node, hintBtn, d.mode === "typing" ? guessList(d, (g) => g.stage === "turn") : null);
      let shown = "";
      return (now) => {
        c.update(now);
        const next = drawNextHint(now.draw, ctx.now());
        hintBtn.hidden = !next;
        if (!next) return;
        const text = next.unlockIn > 0 ? `تلميح بعد ${next.unlockIn} ثانية` : `تلميح: ${DRAW_HINT_NAMES[next.kind]} (−1)`;
        hintBtn.disabled = next.unlockIn > 0 || now.draw.phase !== "turn";
        if (text === shown) return;
        shown = text;
        hintBtn.replaceChildren(icon("bolt"), document.createTextNode(text));
      };
    }

    if (stage === "steal") {
      const typing = d.mode === "typing";
      add(
        cluster("ds-cluster--between", withIcon("span", `ds-pill ds-pill--team ds-team-${other}`, "target", `فرصة ${tName(other)} · نقطة`), c.node),
        d.foul ? banner("danger", "ban", `مخالفة: ${d.foul.label}`) : null,
        d.phase === "paused" ? banner("info", "pause", "متوقف مؤقتاً") : null,
        d.stealOver ? banner("info", "judge", "انتهت المهلة: احكم على جوابهم") : null,
        typing ? (d.answerer ? withIcon("div", "ds-card-title", "pen", ` المجيب: ${d.answerer.name}`) : banner("danger", "warning", "لا مجيب متصل في الفريق")) : null,
        answer,
        cluster("", btn("صح", "ds-btn--success ds-btn--lg", right, { icon: "check" }), btn("خطأ", "ds-btn--danger ds-btn--lg", wrong, { icon: "close" }), pauseBtn(d)),
        typing ? btn("مجيب آخر", "", () => ctx.act("drawAnswerer"), { icon: "dice", disabled: !pickDrawPlayer(st, other, ctx.getPeers()?.players, "answered") }) : null,
        viewer.node,
        typing ? guessList(d, (g) => g.stage === "turn") : null,
      );
      return c.update;
    }

    const next = other;
    add(
      d.foul ? banner("danger", "ban", `مخالفة: ${d.foul.label}`) : null,
      banner(d.result?.team ? "success" : "info", d.result?.team ? "check" : "timer", resultText(st), `الكلمة: ${d.result?.word || ""}`),
      d.tiebreak ? banner("info", "target", "تعادل! دور إضافي لكل فريق") : null,
      btn(`الدور التالي: ${tName(next)}`, "ds-btn--primary ds-btn--lg", () => ctx.act("drawNextTurn"), { icon: "arrow" }),
      viewer.node,
      d.mode === "typing" ? guessList(d, () => !d.result?.team) : null,
    );
    return null;
  }

  if (stage === "over") {
    add(
      banner("success", "trophy", `فاز ${tName(d.winner)}!`, "نقطة لنقاط السهرة"),
      d.result?.word ? $("p", "ds-text", `آخر كلمة: ${d.result.word}`) : null,
      btn("لعبة جديدة", "ds-btn--primary ds-btn--lg", () => ctx.act("drawNew"), { icon: "undo" }),
    );
  }
  return null;
}

/** بعد كل حالة: الورقة تتابَع ما دام الحكم داخل اللعبة. */
export function watchDraw() {
  const st = ctx?.getState();
  if (st?.game !== "draw") return feed?.use(null);
  feed.use(viewer.receive);
  // الورقة يجب أن تكون في الصفحة قبل وصول الرسمة (منها تُقرأ الألوان)
  if (viewer.node.isConnected) feed.tick();
}
