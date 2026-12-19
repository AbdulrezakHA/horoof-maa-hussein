import { $, btn, withIcon } from "/js/draw-view.js";
import { TRUTH_LEVELS, TRUTH_LIMITS } from "/shared/truth.js";
import { PHOTO_GAMES, PHOTO_LIMITS } from "/shared/photos.js";
import { getRoutes, drawQR } from "/js/qr.js";
import { minimumLabel } from "/shared/player-count.js";

export function createHostPanel(me, link) {
  const open = document.getElementById("hostOpen");
  const sheet = document.getElementById("hostSheet");
  const tools = document.getElementById("hostTools");
  const message = document.getElementById("hostNotice");
  const ballot = document.getElementById("matchRequest");
  let ballotKey = "";
  let countdown;
  let active = false;
  let lastGame, lastPhase;
  let selected = "truth";
  let current;
  let panelKey;
  const close = () => sheet.classList.remove("is-open");
  const send = (op, data = {}) => link.sendRaw({ t: "hostCommand", op, ...data });
  function notice(text) {
    message.hidden = !text;
    message.textContent = text;
  }
  function show() {
    panelKey = null;
    build(current);
    tools.scrollTop = 0;
    sheet.classList.add("is-open");
  }
  open.onclick = show;
  document.getElementById("hostClose").onclick = close;

  function renderRequest(req) {
    const key = req ? `${req.id}:${req.canVote}` : "";
    if (key === ballotKey) return;
    ballotKey = key;
    clearInterval(countdown);
    ballot.hidden = !req;
    ballot.replaceChildren();
    if (!req) return;
    const heading = $("strong");
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((req.until - Date.now() - link.serverOffset) / 1000));
      heading.textContent = `طلب ${req.label} · ${seconds} ث`;
      if (!seconds) clearInterval(countdown);
    };
    tick();
    countdown = setInterval(tick, 500);
    ballot.append(heading, $("p", "ds-hint", req.individual ? "يلزم موافقة أغلبية اللاعبين" : "يلزم موافقة أغلبية كل فريق"));
    if (req.canVote) {
      const buttons = $("div", "ds-duo");
      for (const agree of [true, false]) buttons.append(btn(agree ? "أوافق" : "أرفض", agree ? "ds-btn--success" : "ds-btn--danger", () => {
        link.sendRaw({ t: "matchVote", id: req.id, agree });
      }));
      ballot.append(buttons);
    } else ballot.append($("p", "ds-hint", "بانتظار القرار · يستمر اللعب كالمعتاد"));
  }

  function build({ state: st, peers, online: remote }) {
    const s = st.session;
    const online = new Set(peers.players);
    const players = Object.values(st.players).filter(p => !p.pseudo && online.has(p.id));
    // تبقى الأزرار ورمز الدخول ثابتة عند وصول تخمين أو استعداد أو تحديث للساعة.
    const config = !st.game && (st.photos[PHOTO_GAMES[selected]]?.config || st[selected].config || st[selected]);
    const key = JSON.stringify([selected, config, st.game, st.night, st.teams.a.name, st.teams.b.name,
      st.screen, s.locked, s.canPause, s.canSwitch, s.pausePending, !!s.readiness, s.showJoinCode, s.request?.id, s.review?.active, st.taboo.phase, peers.screenFullscreen,
      players.map(p => [p.id, p.name, p.team, p.avatar])]);
    if (key === panelKey) return;
    panelKey = key;
    tools.replaceChildren();
    const action = (label, icon, run, cls = "") => tools.append(btn(label, `ds-btn--block ${cls}`, run, { icon }));
    tools.append($("p", "ds-text", ["a", "b"].map(k => `${st.teams[k].name}: ${st.night[k]}`).join(" · ")));
    if (!st.game) {
      const games = $("div", "ds-grid ds-grid--2");
      for (const [game, title, icon] of [["huroof", "حروف مع حسين", "hexagon"], ["truth", "كذبة ولا حقيقة؟", "question"], ["fib", "الجواب المخادع", "mask"],
        ["ghareeb", "في بينا غريب", "eye"], ["codenames", "الأسماء السرّية", "lock"], ["taboo", "الكلمة الممنوعة", "hush"], ["draw", "خربشة", "brush"],
        ["photoName", "سمّيها", "timer"], ["photoBlur", "مين شافها أول؟", "sparkle"], ["photoPieces", "قطعة قطعة", "shapes"]]) {
        const tile = btn(null, selected === game ? "ds-btn--primary" : "", () => { selected = game; build(current); }, { icon });
        const label = $("span", "", title);
        const count = $("small", "", minimumLabel(game));
        label.append($("br"), count);
        tile.append(label);
        tile.setAttribute("aria-label", title);
        count.id = `min-${game}`;
        tile.setAttribute("aria-describedby", count.id);
        tile.setAttribute("aria-pressed", String(selected === game));
        games.append(tile);
      }
      tools.append(games);
      const fields = $("div", "ds-grid ds-grid--2");
      const select = (label, name, options) => {
        const field = $("label", "ds-stack ds-stack--tight", label);
        const input = $("select", "ds-input");
        for (const [key, text] of options) input.add(new Option(text, key));
        input.value = config[name];
        input.onchange = () => send(`${selected}Config`, { [name]: typeof config[name] === "boolean" ? input.value === "true" : input.value });
        field.append(input);
        fields.append(field);
      };
      if (selected === "huroof") {
        for (const [key, label] of Object.entries({ ring: "انتظار الجرس", first: "محاولة الضاغط", other: "محاولات الخصم", open: "محاولات الجميع", result: "عرض الحل", select: "اختيار الخلية" })) {
          select(label, key, [3, 4, 5, 8, 10, 15, 20, 25, 30, 45, 60, 90, 120].map(n => [n, `${n} ث`]));
        }
      } else if (PHOTO_GAMES[selected]) {
        if (selected === "photoName") select("الإجابة", "input", [["typing", "كتابية"], ["spoken", "شفهية بمصحح"]]);
        else select("عدد الصور", "rounds", [...new Set([1, 3, 5, 10, 15, 20, 30, 50, config.rounds])].map(n => [n, n || "الكل"]));
        for (const [key, label] of Object.entries({ rapid: "مدة الدور", blur: "توضيح الصورة", grid: "ضلع الشبكة", piece: "ظهور القطعة", answer: "مهلة الكتابة", penalty: "قفل الجرس", final: "الفرصة الأخيرة" })) {
          if (!(key in config)) continue;
          const [min, max, step] = PHOTO_LIMITS[key];
          select(label, key, Array.from({ length: (max-min)/step+1 }, (_, i) => [min+i*step, `${min+i*step}${key === "grid" ? "" : " ث"}`]));
        }
      } else if (selected === "truth") {
        const [min, max, step] = TRUTH_LIMITS.seconds;
        select("مدة الدور", "seconds", Array.from({ length: (max - min) / step + 1 }, (_, i) => [min + i * step, `${min + i * step} ثانية`]));
        select("المستوى", "level", Object.entries({ mix: "متنوع", ...TRUTH_LEVELS }));
        select("طريقة الإجابة", "input", [["phone", "من الجوال"], ["spoken", "شفهي"]]);
      } else if (selected === "draw") {
        select("طريقة الإجابة", "mode", [["voice", "شفهي"], ["typing", "كتابي"]]);
        select("حد الفوز", "target", Array.from({ length: 96 }, (_, i) => [i + 5, i + 5]));
        select("وقت الرسم", "drawSeconds", [...new Set([30, 45, 60, 75, 90, 120, 180, config.drawSeconds])].sort((a,b) => a-b).map(n => [n, `${n} ث`]));
        select("التلميحات", "hintsOn", [[true, "متاحة"], [false, "معطلة"]]);
      } else if (selected === "taboo") {
        select("حد الفوز", "target", Array.from({ length: 48 }, (_, i) => [i + 3, i + 3]));
        select("مدة الدور", "turnSeconds", [...new Set([20, 30, 45, 60, 75, 90, 120, 180, config.turnSeconds])].sort((a,b) => a-b).map(n => [n, `${n} ث`]));
        select("رصيد التخطي", "skipsPerGame", Array.from({ length: 12 }, (_, i) => [i - 1, i ? i - 1 : "بلا حد"]));
      } else if (selected === "codenames") {
        select("التلميح", "clueMode", [["typed", "كتابي"], ["voice", "شفهي مع تسجيل العدد"]]);
        select("وقت الجاسوس", "spySeconds", Array.from({ length: 21 }, (_, i) => [i * 15, i ? `${i * 15} ثانية` : "بلا مؤقت"]));
      } else if (selected === "ghareeb") {
        select("المنافسة", "mode", [["ffa", "فردي"], ["teams", "فريقان"]]);
        select("وقت التصويت", "voteSeconds", [15, 20, 30, 45, 60].map(n => [n, `${n} ثانية`]));
      } else {
        const numbers = (label, key, values) => select(label, key, [...new Set([...values, config[key]])].sort((a,b) => a-b).map(n => [n, n]));
        select("المنافسة", "mode", [["ffa", "فردي"], ["teams", "فريقان"]]);
        select("الفوز", "winMode", [["points", "بالنقاط"], ["rounds", "بعدد الأسئلة"]]);
        if (config.winMode === "rounds") numbers("عدد الأسئلة", "rounds", [1, 3, 5, 8, 10, 15, 20]);
        else numbers("النقاط المطلوبة", "target", [3, 5, 10, 15, 20, 30, 50]);
        numbers("الكتابة (ث)", "writeSecs", [20, 30, 45, 60, 90, 120]);
        numbers("التصويت (ث)", "voteSecs", [10, 15, 20, 30, 45, 60]);
      }
      tools.append(fields);
      const minimum = selected === "ghareeb" ? 3 : ["codenames", "taboo", "draw"].includes(selected) ? 2 : 1;
      const missing = config.mode === "ffa" ? [] : ["a", "b"].filter(k => players.filter(p => p.team === k).length < minimum);
      if (missing.length || players.length < Math.max(2, minimum)) tools.append($("p", "ds-hint", missing.length ? `الحد الأدنى لكل فريق: ${minimum} · بانتظار ${missing.map(k => st.teams[k].name).join(" و")}` : `الحد الأدنى للاعبين: ${Math.max(2, minimum)}`));
      action("الانتقال إلى الاستعداد", "play", () => send(selected), "ds-btn--primary ds-btn--lg");
    } else if (!s.locked) {
      if (["over", "end"].includes((st.photos[PHOTO_GAMES[st.game]] || st[st.game])?.phase)) action("مباراة أخرى", "play", () => send(st.game), "ds-btn--primary");
      action("العودة إلى قائمة الألعاب", "gamepad", () => send("menu"));
    } else if (s.canPause) {
      action(s.pausePending ? "إلغاء طلب الإيقاف" : st.game === "truth" ? "إيقاف بعد المعلومة الحالية" : "إيقاف بعد المرحلة الحالية", "pause", () => {
        send("pause", { on: !s.pausePending });
        close();
      });
    }
    if (s.locked && !s.request && !s.review?.active && st.taboo.phase !== "trial") {
      const ask = (op, text, icon) => action(text, icon, () => { send(op); close(); });
      if (s.canPause) ask("pauseNow", "طلب إيقاف فوري", "pause");
      ask("restart", "طلب إعادة المباراة من البداية", "undo");
      ask("cancel", "طلب إلغاء المباراة", "close");
    }
    if (!s.locked && !st.game) action(st.screen.lobby ? "إخفاء رموز الانضمام" : "عرض رموز الانضمام", "qr", () => send("lobby", { on: !st.screen.lobby }));
    if (st.game) {
      if (s.readiness) action(s.showJoinCode ? "إخفاء رمز الدخول عن التلفاز" : "عرض رمز الدخول على التلفاز", "qr", () => send("joinCode", { on: !s.showJoinCode }));
      const qr = $("div", "ds-stack");
      action("رمز دخول اللاعبين على جوالي", "qr", async () => {
        if (qr.childElementCount) return qr.replaceChildren();
        const routes = await getRoutes(current.room, "play");
        if (!qr.isConnected) return;
        if (!window.qrcode) await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "/js/vendor/qrcode.js";
          script.onload = resolve;
          script.onerror = reject;
          document.head.append(script);
        });
        for (const [route, label] of [[routes.lan, "نفس الواي فاي"], [routes.net, "عبر الإنترنت"]]) {
          if (!route) continue;
          const frame = $("div", "ds-qr-frame");
          const canvas = $("canvas");
          frame.append(canvas);
          qr.append($("p", "ds-hint", label), frame);
          drawQR(route.url, canvas);
        }
        if (!qr.childElementCount) qr.append($("p", "ds-hint", "لا يوجد رابط متاح حالياً"));
      });
      tools.append(qr);
    }
    action(st.screen.sound ? "كتم صوت التلفاز" : "تشغيل صوت التلفاز", "volume", () => send("sound", { on: !st.screen.sound }));
    if (!remote) action(peers.screenFullscreen ? "الخروج من ملء الشاشة" : "ملء الشاشة على التلفاز", "fullscreen", () => send("fullscreen"));
    tools.append(withIcon("h2", "ds-card-title", "users", "اللاعبون المتصلون"));
    for (const p of players) {
      const row = $("div", "ds-cluster ds-cluster--between");
      row.append(withIcon("span", `ds-pill ds-pill--team ds-team-${p.team}`, p.avatar || "user", `${p.name} · ${st.teams[p.team].name}`));
      if (!s.locked) row.append(btn("نقل للفريق الآخر", "ds-btn--sm", () => send("move", { id: p.id, team: p.team === "a" ? "b" : "a" })));
      if (p.id !== me) row.append(btn("نقل الاستضافة", "ds-btn--sm", () => {
        if (confirm(`نقل إدارة السهرة إلى ${p.name}؟`)) send("transfer", { id: p.id });
      }));
      tools.append(row);
    }
    if (!s.locked && players.length > 1) action("توزيع عشوائي للفريقين", "dice", () => send("shuffle"));
    if (s.canSwitch) action("الانتقال إلى نظام الحكم", "judge", () => {
      if (confirm("ستغادر فريقك لتصبح حكماً مستقلاً. هل تريد المتابعة؟")) send("referee");
    });
  }

  function render(snap, joining) {
    current = snap;
    const st = snap?.state;
    renderRequest(st?.players?.[me] ? st.session?.request : null);
    const enabled = st?.session?.hostId === me && !!st?.players?.[me] && !joining;
    open.hidden = !enabled;
    const phase = (st?.photos?.[PHOTO_GAMES[st?.game]] || st?.[st?.game])?.phase;
    if (!enabled || lastGame !== st.game || lastPhase !== phase || st.session?.review?.active) close();
    if (enabled && !st.game && (!active || lastGame)) show();
    else if (enabled && sheet.classList.contains("is-open")) build(snap);
    active = enabled;
    lastGame = st?.game;
    lastPhase = phase;
    notice("");
  }
  return { render, notice };
}
