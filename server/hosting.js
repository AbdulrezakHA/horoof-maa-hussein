import { createMatchConsent } from "./match-consent.js";
import { PHOTO_GAMES, PHOTO_LIMITS } from "../shared/photos.js";
import { runHuroof, unavailable } from "./host-huroof.js";
import { perTeamMinimum, individualMinimum } from "../shared/player-count.js";

/** الاستضافة صلاحية للاعب. لا نستخدم دور الحكم لإرسال حالته أو تنفيذ أوامره. */
export function betweenMatches(st) {
  // قد يترك الحكم مباراة موقوفة في الخلفية عندما يفتح لعبة أخرى.
  const games = [st.taboo, st.draw, st.codenames, st.fib, st.ghareeb, st.truth, ...Object.values(st.photos)];
  return games.every(g => ["setup", "end", "over"].includes(g.phase)) &&
    (st.winner || st.huroof?.phase === "end" || (!st.current.cellId && !st.current.timer.running && st.current.timer.remaining == null &&
      !["open", "answer", "team", "all"].includes(st.current.buzz.phase) &&
      !Object.values(st.cells).some(c => c.owner)));
}

export function createHosting(room, { onlineIds, apply, publish, rotatePairCode, grace = 30000, recover, rotation: previousRotation, checkContent }) {
  let timer = null;
  let transferAt = 0;
  let expired = false;
  // الاستعداد مرتبط بما رآه اللاعب على جواله، لا باسمه وحده.
  const ready = new Map();
  const assigned = (r, id) => r.recorder === id || r.corrector === id;
  let pausePending = false;
  let showJoinCode = false;
  let contentError;
  const hosted = () => room.mode === "host";
  const player = id => typeof id === "string" && Object.hasOwn(room.state.players, id) && !room.state.players[id].pseudo;
  const online = () => onlineIds(room).filter(id => player(id) && room.playerKeys.has(id));
  const current = (st = room.state) => st.photos?.[PHOTO_GAMES[st.game]] || st[st.game];
  const pauseType = () => PHOTO_GAMES[room.state.game] ? "photosPause" : `${room.state.game}Pause`;
  const rotation = new Map(previousRotation);
  const locked = () => hosted() && !!current() && !["setup", "rules", "end", "over"].includes(current().phase);
  const send = (conn, data) => conn.send(JSON.stringify(data));
  const notice = (conn, text) => send(conn, { t: "hostNotice", text });
  const act = (type, payload = {}) => apply(room, { type, payload });
  const hostOnline = () => onlineIds(room).includes(room.hostId);
  const inMatch = () => online().filter(id => !current()?.participants || current().participants.includes(id));
  const canPause = () => locked() && !room.review?.active() && !current().awaiting && !["turnEnd", "paused", "ready", "result", "handoff"].includes(current().phase) && !current().pausedAt && !current().paused && current().phase !== "trial";
  const decidingResult = () => room.review?.active() || current()?.phase === "trial";
  const consent = createMatchConsent({
    publish: () => publish(room),
    decide(op) {
      ready.clear();
      pausePending = false;
      const game = room.state.game;
      if (op === "pauseNow") act(pauseType());
      else act("setGame", { game: op === "restart" ? game : null, end: true });
    },
  });

  function vote(conn, msg) {
    const { role, playerId, playerKey } = conn.meta;
    if (role === "player" && locked() && !decidingResult() && room.playerKeys.get(playerId) === playerKey) consent.vote(playerId, msg);
  }

  function cancel() {
    clearTimeout(timer);
    timer = null;
    transferAt = 0;
    expired = false;
  }

  function assign(id) {
    cancel();
    room.hostId = id;
    publish(room);
  }

  // قد ينقطع صاحب الدور أثناء عرض نتيجة أو تصويت، قبل فتح الدور الذي يحتاجه.
  function missingRole() {
    if (!canPause()) return false;
    const game = room.state.game;
    const t = current();
    const ids = inMatch();
    const team = id => room.state.players[id].team;
    if (game === "huroof") {
      if (t.phase === "select") return false; // مهلة الاختيار تنتهي بقرعة حتى لو غاب صاحبها
      if (t.phase === "first") return !ids.includes(t.first);
      if (t.phase === "other") return !ids.some(id => team(id) !== team(t.first));
    }
    if (PHOTO_GAMES[game]) return (t.corrector && !ids.includes(t.corrector)) || (t.buzz && !ids.includes(t.buzz.id)) ||
      !ids.some(id => t.mode !== "rapid" || team(id) === t.turn);
    if (game === "taboo") return !ids.includes(t.describer.id) || !ids.some(id => id !== t.describer.id && team(id) === t.turnTeam);
    if (game === "draw") {
      const steal = t.phase === "steal";
      const required = steal && t.mode === "typing" ? t.answerer : t.drawer;
      return !ids.includes(required?.id) || !ids.some(id => id !== t.drawer.id && (team(id) !== t.turnTeam) === steal);
    }
    if (game === "truth") return t.recorder ? !ids.includes(t.recorder) : !ids.some(id => team(id) === t.turn);
    if (game === "codenames") return !roles(game, t).some(id => ids.includes(id));
    if (game === "ghareeb" && ["turn", "guess"].includes(t.phase)) return roles(game, t).some(id => !ids.includes(id));
    return !ids.length;
  }

  function presence() {
    if (!hosted() || !room.hostId) return;
    const present = online();
    const r = readiness();
    for (const [id, duty] of ready) {
      if (!present.includes(id) || !r || duty !== assigned(r, id)) ready.delete(id);
    }
    // إذا خرج آخر منتظَر، يجب ألا يبقى الباقون بلا زر للاستعداد.
    if (r && (r.missing.length || r.shortage || !r.waiting.length)) ready.clear();
    if (missingRole()) act(pauseType());
    if (hostOnline()) return cancel();
    if (expired) {
      const next = online()[0];
      if (next) assign(next);
    } else if (!timer) {
      transferAt = Date.now() + grace;
      timer = setTimeout(() => {
        timer = null;
        expired = true;
        presence();
      }, grace);
      timer.unref();
    }
  }

  function roles(game, t) {
    if (game === "codenames") {
      const spy = t.spies[t.turnTeam].id;
      return t.phase === "clue" ? [spy] : t.participants.filter(id => id !== spy && room.state.players[id].team === t.turnTeam);
    }
    if (t.phase === "turn") return [t.askerId, t.targetId];
    if (game === "ghareeb" && t.phase === "guess") return [t.odd.a];
    return t.participants;
  }

  function readiness() {
    const game = room.state.game;
    const t = current();
    if (!hosted() || !t || !(["setup", "rules", "ready", "paused", "handoff"].includes(t.phase) || t.pausedAt || t.paused || t.awaiting)) return null;
    const ids = inMatch();
    const teams = t.mode === "ffa" ? [] : t.phase === "handoff" ? ["b"] : t.pausedAt && (!PHOTO_GAMES[game] || t.mode === "rapid") ? [t.turn] : ["a", "b"];
    const perTeam = perTeamMinimum(game);
    const need = {};
    const absent = [];
    let eligible = ids.filter(id => !teams.length || teams.includes(room.state.players[id].team));
    let shortage = teams.length ? 0 : Math.max(0, individualMinimum(game) - ids.length);
    if (game === "draw" && t.participants) {
      if (t.pausedFrom === "steal") {
        const opponents = ids.filter(id => room.state.players[id].team !== t.turnTeam);
        const required = t.mode === "typing" ? [t.answerer?.id].filter(Boolean) : [...opponents, t.drawer.id];
        eligible = required.filter(id => ids.includes(id));
        absent.push(...required.filter(id => !ids.includes(id)));
        if (!opponents.length) need[t.turnTeam === "a" ? "b" : "a"] = 1;
        if (!required.length) eligible = opponents;
      } else {
        eligible = ids.filter(id => room.state.players[id].team === t.turnTeam);
        if (eligible.length < 2) need[t.turnTeam] = 2 - eligible.length;
        if (t.drawer && !ids.includes(t.drawer.id)) absent.push(t.drawer.id);
      }
      shortage = absent.length;
    } else if (game === "taboo" && t.participants) {
      eligible = ids.filter(id => room.state.players[id].team === t.turnTeam);
      if (eligible.length < 2) need[t.turnTeam] = 2 - eligible.length;
      if (t.describer && !ids.includes(t.describer.id)) absent.push(t.describer.id);
      shortage = absent.length;
    } else if (t.phase !== "setup" && ["codenames", "ghareeb"].includes(game)) {
      const required = roles(game, t);
      eligible = required.filter(id => ids.includes(id));
      if (!eligible.length || (game === "ghareeb" && t.phase === "turn")) absent.push(...required.filter(id => !ids.includes(id)));
      shortage = absent.length;
    } else {
      for (const team of teams) {
        const n = perTeam - ids.filter(id => room.state.players[id].team === team).length;
        if (n > 0) need[team] = n;
      }
    }
    const turn = t.phase === "handoff" ? "b" : t.turn;
    const recorder = game === "truth" && t.config.input === "spoken"
      ? eligible.filter(id => room.state.players[id].team === turn).sort()[0] || null : null;
    let corrector = null;
    if (game === "photoName" && t.config.input === "spoken") {
      const options = ids.filter(id => room.state.players[id].team !== turn);
      corrector = t.corrector || options.sort((a, b) => (rotation.get(a) || 0) - (rotation.get(b) || 0) || a.localeCompare(b))[0];
      if (corrector && !ids.includes(corrector)) absent.push(corrector);
      else if (corrector && !eligible.includes(corrector)) eligible.push(corrector);
      else if (!corrector) need[turn === "a" ? "b" : "a"] = 1;
    }
    if (PHOTO_GAMES[game] && t.buzz && !ids.includes(t.buzz.id)) absent.push(t.buzz.id);
    if (game === "huroof" && t.phase === "first" && !ids.includes(t.first)) absent.push(t.first);
    const missingLetters = game === "huroof" && t.phase === "setup" ? unavailable(room) : [];
    // افحص مرة عند دخول الاستعداد، لا عند كل بثّ أو انضمام لاعب.
    const issue = ["setup", "rules"].includes(t.phase) || game === "photoName" && t.phase === "handoff"
      ? (contentError ??= checkContent?.(game, t) || "") : "";
    // لا يمكن استنتاج العدد من shortage: قد تمنع مشكلة في البنك البدء حتى مع اكتمال اللاعبين.
    const individualNeed = t.mode === "ffa" && !absent.length ? shortage : 0;
    const r = { game, missingLetters, issue, phase: t.phase, corrector, n: t.n ?? t.turn, eligible, need, absent, missing: Object.keys(need), individualNeed,
      shortage: Math.max(shortage, absent.length, missingLetters.length, Number(!!issue)), recorder };
    return { ...r, waiting: eligible.filter(id => ready.get(id) !== assigned(r, id)) };
  }

  function view() {
    return {
      mode: room.mode, hostId: room.hostId, transferAt, locked: locked(), canPause: canPause(),
      canSwitch: !locked() && !!betweenMatches(room.state), pausePending, showJoinCode, readiness: readiness(),
    };
  }

  function choose(conn, msg) {
    if (!["organizer", "referee"].includes(conn.meta.role)) return;
    if (msg.mode === "referee" && !room.mode) {
      room.mode = "referee";
      for (const c of room.clients) if (c.meta.role === "organizer") c.meta.role = "referee";
      publish(room);
      return;
    }
    if (msg.mode !== "host" || (hosted() && room.hostId)) return;
    if (!hosted() && !betweenMatches(room.state)) return notice(conn, "أنهوا المباريات الجارية أولاً، بما فيها المتوقفة.");
    const { playerId: id, playerKey: key } = msg;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,40}$/.test(id) || id in Object.prototype || typeof key !== "string" || !/^[a-f0-9]{36}$/.test(key)) {
      return notice(conn, "تعذّر حفظ هوية اللاعب على هذا الجهاز.");
    }
    const bound = room.playerKeys.get(id);
    if ((bound && bound !== key) || [...room.clients].some(c => c.meta.playerId === id && c.meta.playerKey !== key)) {
      return notice(conn, "تعذّر ربط اللاعب بهذا الجوال.");
    }
    const restoring = hosted();
    if (restoring && locked() && (!player(id) || current().participants && !current().participants.includes(id))) {
      return notice(conn, "استأنف المباراة من جوال لاعب مشارك.");
    }
    room.playerKeys.set(id, key);
    room.mode = "host";
    room.hostId = id;
    room.undo.length = 0;
    if (restoring) recover?.();
    // لا يبقى أي حكم متصل ولو كانت لوحته مفتوحة في تبويب آخر.
    for (const c of room.clients) {
      if (!["organizer", "referee"].includes(c.meta.role)) continue;
      c.meta.role = "spectator";
      send(c, { t: "openPlayer" });
    }
    if (!restoring) act("setGame", { game: null, newSessionMode: true });
    if (!restoring) act("truthConfig", { packs: [] });
    act("screen", { lobby: !restoring || !room.state.game, qr: "both" });
    presence();
  }

  // قد تعود صورة إلى المجلد أو تُحذف منه خارج المحرّر أثناء الاستعداد.
  // نحدّث الشاشة عند تغيّر النقص فقط، ولا نورّث الاستعداد لمحتوى أصبح غير متاح.
  function refreshPhotos() {
    const game = room.state.game;
    if (!hosted() || !PHOTO_GAMES[game] || !["setup", "handoff"].includes(current()?.phase)) return false;
    const issue = checkContent?.(game, current()) || "";
    if (issue === contentError) return false;
    contentError = issue;
    ready.clear();
    publish(room);
    return true;
  }

  function playerReady(conn, msg) {
    const id = conn.meta.playerId;
    const r = readiness();
    const t = current();
    if (conn.meta.role !== "player" || !r || !room.hostId || msg.game !== r.game || msg.n !== r.n || msg.phase !== t.phase || !r.waiting.includes(id) || r.missing.length || r.shortage) return;
    // لا تبدأ ساعة البديل بضغطة سابقة لتكليفه بالتصحيح أو تسجيل الاختيار.
    if ((msg.assigned === true) !== assigned(r, id) || refreshPhotos()) return;
    ready.set(id, assigned(r, id));
    if (r.waiting.length > 1) return publish(room);
    ready.clear();
    if (r.game === "huroof") return act(t.paused ? "huroofResume" : "huroofStart", { participants: r.eligible });
    if (PHOTO_GAMES[r.game]) {
      if (t.pausedAt) return act("photosResume");
      act(t.phase === "handoff" ? "photosNext" : "photosStart", { participants: r.eligible, corrector: r.corrector });
      if (current().phase === "setup") notice(conn, "لا توجد صور كافية للعب.");
      else if (r.corrector) rotation.set(r.corrector, Date.now());
      return;
    }
    if (r.game === "draw") {
      if (t.phase === "rules") return act("drawBegin", { participants: r.eligible });
      if (t.phase === "paused") {
        if (t.pausedFrom === "steal" && t.mode === "typing" && !t.answerer) return act("drawAnswerer");
        return act("drawResume");
      }
      if (!t.drawer) return act("drawPick");
      return act("drawStartTurn");
    }
    if (r.game === "taboo") {
      if (t.phase === "rules") return act("tabooBegin", { participants: r.eligible });
      if (t.phase === "paused") return act("tabooResume");
      if (!t.describer) return act("tabooPick");
      return act("tabooStartTurn");
    }
    if (r.game === "codenames") {
      if (t.phase !== "setup") return act("codenamesResume");
      act("codenamesNew", { participants: r.eligible });
      if (!current().cards.length) notice(conn, "لا توجد كلمات كافية للخريطة.");
      return;
    }
    if (r.game === "ghareeb") {
      if (t.phase !== "setup") return act("ghareebResume");
      act("ghareebDeal", { participants: r.eligible });
      if (current().phase === "setup") notice(conn, "لا توجد كلمات متاحة لهذه الجولة.");
      return;
    }
    if (r.game === "fib") {
      act(t.paused ? "fibResume" : "fibStart", { participants: r.eligible });
      if (current().phase === "setup") notice(conn, "لا توجد أسئلة متاحة لهذه المباراة.");
      return;
    }
    act(t.pausedAt ? "truthResume" : t.phase === "handoff" ? "truthNext" : "truthStart", { recorder: r.recorder, participants: r.eligible });
    if (room.state.truth.phase === "setup") notice(conn, "لا توجد معلومات كافية. اختاروا مستوى آخر.");
  }

  function command(conn, msg) {
    const id = conn.meta.playerId;
    if (!hosted() || conn.meta.role !== "player" || id !== room.hostId || !player(id) || room.playerKeys.get(id) !== conn.meta.playerKey) return;
    const st = room.state;
    if (msg.op === "transfer" && online().includes(msg.id)) return assign(msg.id);
    if (msg.op === "sound" && typeof msg.on === "boolean") return act("screen", { sound: msg.on });
    if (msg.op === "fullscreen") return act("screenFullscreen");
    if (msg.op === "joinCode" && readiness()) {
      showJoinCode = msg.on === true;
      return publish(room);
    }
    if (locked() && ["pauseNow", "cancel", "restart"].includes(msg.op)) {
      if (decidingResult()) return notice(conn, "انتظر حسم التصويت على النتيجة أولاً.");
      if (msg.op === "pauseNow" && !canPause()) return;
      const ids = inMatch();
      const individual = current().mode === "ffa";
      const groups = individual ? [ids] : ["a", "b"].map(k => ids.filter(pid => st.players[pid].team === k));
      if (ids.length < 2 || groups.some(group => !group.length)) return notice(conn, individual ? "يلزم لاعبان للموافقة." : "يلزم حضور الفريقين للموافقة.");
      return consent.request(msg.op, groups);
    }
    if (msg.op === "pause" && canPause()) {
      pausePending = !!msg.on;
      return publish(room);
    }
    if (locked()) return;
    const photoMode = PHOTO_GAMES[msg.op];
    if (typeof photoMode === "string") {
      if (st.game && st.game !== msg.op) return;
      act("photosConfig", { mode: photoMode, packs: [] });
      act("setGame", { game: msg.op, end: true });
      if (st.screen.lobby) act("screen", { lobby: false });
      return;
    }
    if (!st.game && typeof msg.op === "string" && msg.op.endsWith("Config")) {
      const mode = PHOTO_GAMES[msg.op.slice(0, -6)];
      if (typeof mode === "string") {
        const config = { mode, input: msg.input, prompts: msg.prompts };
        for (const key of [...Object.keys(PHOTO_LIMITS), "rounds"]) if (Number.isFinite(Number(msg[key]))) config[key] = Number(msg[key]);
        return act("photosConfig", config);
      }
    }
    switch (msg.op) {
      case "referee": {
        if (!betweenMatches(st)) return;
        cancel();
        room.hostId = null;
        room.mode = "referee";
        room.undo.length = 0;
        rotatePairCode(room);
        send(conn, { t: "openReferee", code: room.pairCode });
        if (st.game) act("setGame", { game: null, end: true });
        act("playerRemove", { id });
        room.undo.length = 0;
        return act("screen", { lobby: true });
      }
      case "lobby": if (!st.game) act("screen", { lobby: !!msg.on }); return;
      case "move":
        if (player(msg.id) && ["a", "b"].includes(msg.team)) act("playerSetTeam", { id: msg.id, team: msg.team });
        return;
      case "shuffle": return act("playersShuffle");
      case "menu": return act("setGame", { game: null, end: true });
      case "huroofConfig": if (!st.game) act("huroofConfig", msg); return;
      case "huroof":
        if (st.game && st.game !== "huroof") return;
        act("presets", { active: [] });
        act("setGame", { game: "huroof", end: true });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "tabooConfig":
        if (!st.game) act("tabooConfig", { turnSeconds: msg.turnSeconds, skipsPerGame: msg.skipsPerGame, target: msg.target });
        return;
      case "drawConfig":
        if (!st.game) act("drawConfig", { mode: msg.mode, target: msg.target, drawSeconds: msg.drawSeconds, hintsOn: msg.hintsOn });
        return;
      case "draw":
        if (st.game && st.game !== "draw") return;
        act("drawConfig", { packs: [] });
        act("setGame", { game: "draw", end: true });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "taboo":
        if (st.game && st.game !== "taboo") return;
        act("tabooConfig", { packs: [] });
        act("setGame", { game: "taboo", end: true });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "codenamesConfig":
        if (!st.game) act("codenamesConfig", { clueMode: msg.clueMode, spySeconds: msg.spySeconds, linked: msg.linked });
        return;
      case "ghareebConfig":
        if (!st.game) act("ghareebConfig", { mode: msg.mode, voteSeconds: msg.voteSeconds });
        return;
      case "codenames":
      case "ghareeb":
        if (st.game && st.game !== msg.op) return;
        if (st[msg.op].phase === "over") act(`${msg.op}Reset`);
        if (msg.op === "codenames") act("codenamesConfig", { packs: [] });
        else act("ghareebConfig", { fields: [] });
        if (!st.game) act("setGame", { game: msg.op });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "fib":
        if (st.fib.phase === "over") act("fibReset");
        act("fibSettings", { review: false, packs: [] });
        if (st.game !== "fib") act("setGame", { game: "fib" });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "fibConfig":
        if (!st.game) act("fibSettings", {
          mode: msg.mode, winMode: msg.winMode, rounds: msg.rounds, target: msg.target,
          writeSecs: msg.writeSecs, voteSecs: msg.voteSecs, revealSecs: msg.revealSecs, scoreSecs: msg.scoreSecs,
        });
        return;
      case "truth":
        if (st.game === "truth" && st.truth.phase === "end") act("truthReset");
        if (st.game !== "truth") act("setGame", { game: "truth" });
        if (st.screen.lobby) act("screen", { lobby: false });
        return;
      case "truthConfig":
        if (!st.game) act("truthConfig", { seconds: msg.seconds, level: msg.level, input: msg.input });
        return;
    }
  }

  // أوقف اللعب عند الانتقال الآمن، قبل إرسال المادة الجديدة لأي جهاز.
  function afterAction(type, previous, reduce) {
    if (!hosted()) return;
    if (type === "setGame" || room.state.game === "photoName" && previous.photos.rapid.phase !== current().phase) contentError = undefined;
    // الرمز على التلفاز داخل الاستعداد فقط، لا يحجب أي محاولة أو اقتراع.
    if (showJoinCode && (type === "setGame" || !readiness())) showJoinCode = false;
    if (["playerJoin", "playerSetTeam", "playersShuffle", "setGame", "truthReset", "fibReset"].includes(type)) ready.clear();
    const game = room.state.game;
    const t = current();
    // الاستعداد نفسه فاصل آمن. لا توقف ساعة لم تبدأ بعد (خصوصاً تخمين الغريب).
    if (!locked() || ["handoff", "turnEnd", "paused"].includes(t.phase) || t.paused || t.pausedAt || t.awaiting) pausePending = false;
    const mode = PHOTO_GAMES[game];
    const photoBoundary = mode && (previous.photos[mode].played !== t.played ||
      previous.photos[mode].phase === "answer" && t.phase === "reveal");
    const boundary = type === "truthAnswer" && previous.truth.n !== t?.n || type === "fibTimerEnd" && previous.fib.phase !== t?.phase ||
      (game === "codenames" && (previous.codenames.turn !== t.turn || previous.codenames.phase !== t.phase || previous.codenames.reveals !== t.reveals)) ||
      (game === "ghareeb" && (previous.ghareeb.n !== t.n || previous.ghareeb.phase !== t.phase)) ||
      (game === "taboo" && (previous.taboo.cardNo !== t.cardNo || previous.taboo.phase !== t.phase && t.phase !== "trial")) ||
      (game === "draw" && previous.draw.phase !== t.phase) ||
      photoBoundary ||
      (game === "huroof" && t.phase !== previous.huroof.phase && ["preview", "ring", "select", "other", "open"].includes(t.phase));
    if (boundary || t?.paused !== previous[game]?.paused) ready.clear();
    if (boundary && (pausePending || missingRole())) {
      pausePending = false;
      ready.clear();
      // يبدأ الكشف وقفل الفريق معاً عند انتهاء المحاولة، لا عند تنفيذ مؤقّت الخادم المتأخر.
      const now = photoBoundary ? t.since : Date.now();
      room.state = game === "huroof" ? runHuroof(room, "huroofPause", {}) : reduce(room.state, room.board, { type: pauseType(), payload: { now, mode } });
    }
    if (!locked() || decidingResult() || (consent.view()?.op === "pauseNow" && (boundary || !canPause()))) consent.clear();
  }

  return { choose, command, playerReady, refreshPhotos, view, presence, locked, afterAction, vote, consentFor: consent.view, clearConsent: consent.clear,
    contentChanged() { contentError = undefined; ready.clear(); },
    rotation: () => [...rotation], cancel() { cancel(); consent.clear(); } };
}
